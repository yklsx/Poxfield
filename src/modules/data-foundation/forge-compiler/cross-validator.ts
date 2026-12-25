/**
 * Stage 7: Dual Zero-LLM Quality Validation Gates.
 *
 * 1. CR-IR Mechanical Cross-Check (`runCrIrCrossCheck`):
 *    Cross-validates compiled `ForgeCardIR@1` against `src/modules/data-foundation/cr-rules/`
 *    and `data/cards.sqlite` (face count/names, mana production, enters-tapped replacements,
 *    and Oracle keyword cues like Counter / Search / Draw / Destroy all). Emits lint warnings
 *    rather than hard-blocking cards.
 *
 * 2. 4,164-Card Gold Benchmark Diff (`runGoldCatalogDiff`):
 *    Compares compiled `ForgeCardIR@1` macro-roles (mana-acceleration, draw-selection,
 *    interaction, tutor, recursion) against accepted legacy AI profiles in `catalog-v1.sqlite`
 *    to surface any systemic verb-lowering regressions in seconds.
 */
import Database from "better-sqlite3";
import { buildCardRulesProfile } from "../cr-rules/profile";
import type { ForgeCardIR } from "./contracts";
import type { LocalCardDbRow } from "./card-matcher";
import { normalizeForgeCardKey } from "./card-matcher";

export type CrCrossCheckCode =
  | "FACE_COUNT_MISMATCH"
  | "MANA_PRODUCER_MISSING"
  | "ENTERS_TAPPED_MISSING"
  | "COUNTERSPELL_MISSING"
  | "TUTOR_SEARCH_MISSING"
  | "DRAW_EFFECT_MISSING"
  | "MASS_DESTROY_MISSING";

export type CrCrossCheckWarning = {
  oracleId: string;
  cardName: string;
  code: CrCrossCheckCode;
  detail: string;
};

export type ForgeCrossCheckReport = {
  schemaVersion: "ForgeCrossCheckReport@1";
  checkedCards: number;
  cardsWithWarnings: number;
  totalWarnings: number;
  warningCountsByCode: Record<CrCrossCheckCode, number>;
  cleanRate: number;
  sampleWarnings: CrCrossCheckWarning[];
};

function parseJsonStringArray(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function parseFaceData(raw: string | null): Array<{
  name: string;
  type_line?: string;
  oracle_text?: string;
  mana_cost?: string;
}> {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/**
 * Cross-validate a set of compiled `ForgeCardIR@1` cards against `cards.sqlite` and `CR-IR`.
 */
export function runCrIrCrossCheck(
  pairs: ReadonlyArray<{ card: LocalCardDbRow; ir: ForgeCardIR }>,
  maxSampleWarnings = 50,
): ForgeCrossCheckReport {
  const counts: Record<CrCrossCheckCode, number> = {
    FACE_COUNT_MISMATCH: 0,
    MANA_PRODUCER_MISSING: 0,
    ENTERS_TAPPED_MISSING: 0,
    COUNTERSPELL_MISSING: 0,
    TUTOR_SEARCH_MISSING: 0,
    DRAW_EFFECT_MISSING: 0,
    MASS_DESTROY_MISSING: 0,
  };
  const samples: CrCrossCheckWarning[] = [];
  let cardsWithWarnings = 0;

  const pushWarning = (w: CrCrossCheckWarning, cardWarned: { flag: boolean }) => {
    counts[w.code] += 1;
    if (!cardWarned.flag) {
      cardWarned.flag = true;
      cardsWithWarnings += 1;
    }
    if (samples.length < maxSampleWarnings) {
      samples.push(w);
    }
  };

  for (const { card, ir } of pairs) {
    const cardWarned = { flag: false };
    const storedFaces = parseFaceData(card.face_data);
    const producedMana = parseJsonStringArray(card.produced_mana);
    const oracleText = [
      card.oracle_text ?? "",
      ...storedFaces.map((f) => f.oracle_text ?? ""),
    ]
      .join("\n")
      .trim();

    // 1. Multi-face count check (ignoring meld single-front records)
    if (storedFaces.length > 1 && card.layout !== "meld" && ir.faces.length < storedFaces.length) {
      pushWarning(
        {
          oracleId: card.oracle_id,
          cardName: card.name,
          code: "FACE_COUNT_MISMATCH",
          detail: `Scryfall has ${storedFaces.length} faces (${card.layout}) but Forge IR has ${ir.faces.length}.`,
        },
        cardWarned,
      );
    }

    // 2. Mana producer check (lands / mana rocks with explicit `{T}: Add` in Oracle text)
    if (
      producedMana.length > 0 &&
      /\{T\}[^.\n]*:\s*Add\b/i.test(oracleText) &&
      !ir.summary.hasManaProduction &&
      !(card.type_line ?? "").includes("Basic Land") &&
      !/\b(Plains|Island|Swamp|Mountain|Forest)\b/.test(card.type_line ?? "")
    ) {
      pushWarning(
        {
          oracleId: card.oracle_id,
          cardName: card.name,
          code: "MANA_PRODUCER_MISSING",
          detail: `Oracle text has "{T}: Add ..." (produced_mana=${producedMana.join(",")}) but Forge IR lacks add-mana.`,
        },
        cardWarned,
      );
    }

    // 3. CR-IR static land-entry tapped cross-check
    const crProfile = buildCardRulesProfile({
      oracleId: card.oracle_id,
      name: card.name,
      layout: card.layout,
      typeLine: card.type_line ?? "",
      oracleText: card.oracle_text ?? "",
      manaCost: card.mana_cost ?? "",
      manaValue: card.cmc,
      keywords: parseJsonStringArray(card.keywords),
      faces: storedFaces.map((f, idx) => ({
        faceIndex: idx,
        name: f.name,
        typeLine: f.type_line ?? "",
        oracleText: f.oracle_text ?? "",
        manaCost: f.mana_cost ?? "",
      })),
    });

    if (
      crProfile.landEntry?.speed === "always-tapped" &&
      !ir.summary.entersTapped
    ) {
      pushWarning(
        {
          oracleId: card.oracle_id,
          cardName: card.name,
          code: "ENTERS_TAPPED_MISSING",
          detail: `CR-IR classifies land entry as unconditional-tapped, but Forge IR lacks enter-tapped.`,
        },
        cardWarned,
      );
    }

    // 4. Oracle lexical cues vs compiled canonical ops (strip reminder text in parentheses first)
    const strippedOracle = oracleText.replace(/\([^()]*\)/g, " ");
    const allOps = ir.faces.flatMap((f) =>
      f.abilities.flatMap((a) => [
        ...a.operations,
        ...a.operations.flatMap((o) => o.subOps ?? []),
      ]),
    );
    if (
      /\bcounter target (?:spell|activated|triggered|noncreature|creature|instant|sorcery)/i.test(
        strippedOracle,
      ) &&
      !allOps.some((o) => o.op === "interaction-counterspell")
    ) {
      pushWarning(
        {
          oracleId: card.oracle_id,
          cardName: card.name,
          code: "COUNTERSPELL_MISSING",
          detail: `Oracle contains "counter target ..." but Forge IR lacks interaction-counterspell.`,
        },
        cardWarned,
      );
    }
    if (
      /\bsearch your library for\b/i.test(strippedOracle) &&
      !ir.summary.hasTutor &&
      !allOps.some((o) => o.op === "keyword-ability" && /cycling/i.test(o.grantedKeyword ?? ""))
    ) {
      pushWarning(
        {
          oracleId: card.oracle_id,
          cardName: card.name,
          code: "TUTOR_SEARCH_MISSING",
          detail: `Oracle contains "search your library for" but Forge IR lacks tutor-search.`,
        },
        cardWarned,
      );
    }
    // Check non-trigger imperative draw effects (skip "Whenever ... draw", "If ... would draw", "can't draw")
    const nonTriggerDrawLines = strippedOracle
      .split(/\n+/)
      .filter(
        (line) =>
          /\bdraws? (?:a|two|three|four|X|\d+) cards?\b/i.test(line) &&
          !/^\s*(?:whenever|when|if)\b[^,]*\bdraws?\b/i.test(line) &&
          !/\b(?:would draw|can't draw|cannot draw|instead of drawing|opponents? draws?)\b/i.test(line),
      );
    if (
      nonTriggerDrawLines.length > 0 &&
      !ir.summary.hasDraw &&
      !allOps.some((o) => o.op === "keyword-ability" && /cycling/i.test(o.grantedKeyword ?? ""))
    ) {
      pushWarning(
        {
          oracleId: card.oracle_id,
          cardName: card.name,
          code: "DRAW_EFFECT_MISSING",
          detail: `Oracle contains imperative draw effect but Forge IR lacks draw/selection op.`,
        },
        cardWarned,
      );
    }
    if (
      /\bdestroy all (?:creatures|artifacts|enchantments|permanents|nonland)\b/i.test(strippedOracle) &&
      !allOps.some((o) => o.op === "interaction-destroy-removal" && o.isMassEffect)
    ) {
      pushWarning(
        {
          oracleId: card.oracle_id,
          cardName: card.name,
          code: "MASS_DESTROY_MISSING",
          detail: `Oracle contains "destroy all ..." but Forge IR lacks mass interaction-destroy-removal.`,
        },
        cardWarned,
      );
    }
  }

  const totalWarnings = Object.values(counts).reduce((a, b) => a + b, 0);
  const checkedCards = pairs.length;
  return {
    schemaVersion: "ForgeCrossCheckReport@1",
    checkedCards,
    cardsWithWarnings,
    totalWarnings,
    warningCountsByCode: counts,
    cleanRate: checkedCards === 0 ? 1 : Number(((checkedCards - cardsWithWarnings) / checkedCards).toFixed(4)),
    sampleWarnings: samples,
  };
}

export type RoleComparisonMetric = {
  role: "mana" | "tutor" | "draw" | "interaction" | "recursion";
  goldPositive: number;
  forgePositive: number;
  bothPositive: number;
  agreementRate: number;
  recallVsGold: number;
  precisionVsGold: number;
  sampleFalseNegatives: string[];
  sampleFalsePositives: string[];
};

export type ForgeGoldDiffReport = {
  schemaVersion: "ForgeGoldDiffReport@1";
  legacyCatalogPath: string;
  goldCardsTotal: number;
  goldCardsMatchedInForge: number;
  metrics: RoleComparisonMetric[];
};

/**
 * Extract macro-role flags from legacy `catalog-v1.sqlite` `card_tags` (`tag_kind = 'operation'`).
 */
function extractLegacyRolesFromOps(ops: readonly string[]): Record<RoleComparisonMetric["role"], boolean> {
  const set = new Set(ops);
  const hasAny = (list: readonly string[]) => list.some((t) => set.has(t));
  return {
    mana: hasAny(["add-mana", "additional-land-play", "cost-reduction"]),
    tutor: hasAny(["search"]),
    draw: hasAny(["draw", "scry", "surveil", "reveal-select", "reveal-until", "look-select"]),
    interaction: hasAny([
      "counter",
      "destroy",
      "deal-damage",
      "exile-linked",
      "sacrifice",
      "discard",
      "phase-out",
      "attack-restriction",
      "blocking-restriction",
      "goad",
    ]),
    recursion: hasAny(["move-zone"]),
  };
}

function extractForgeRoles(ir: ForgeCardIR): Record<RoleComparisonMetric["role"], boolean> {
  const allOps = ir.faces.flatMap((f) =>
    f.abilities.flatMap((a) => [
      ...a.operations,
      ...a.operations.flatMap((o) => o.subOps ?? []),
    ]),
  );
  const hasCostReductionOrLandPlay = allOps.some(
    (o) => o.op === "cost-reduction" || o.op === "additional-land-play",
  );
  const hasAnyMoveZone = allOps.some((o) =>
    [
      "recursion-reanimate",
      "interaction-exile-removal",
      "interaction-bounce",
      "blink-flicker",
      "self-bounce-engine",
      "interaction-graveyard-hate",
    ].includes(o.op),
  );
  return {
    mana: ir.summary.hasManaProduction || hasCostReductionOrLandPlay,
    tutor: ir.summary.hasTutor,
    draw: ir.summary.hasDraw,
    interaction: ir.summary.hasInteraction,
    recursion: ir.summary.hasRecursion || hasAnyMoveZone,
  };
}

/**
 * Compare compiled `ForgeCardIR@1` cards against the 4,164+ eligible gold cards in `catalog-v1.sqlite`.
 */
export function runGoldCatalogDiff(
  legacyCatalogPath: string,
  forgeByOracleId: ReadonlyMap<string, ForgeCardIR>,
  maxSamples = 12,
): ForgeGoldDiffReport {
  const db = new Database(legacyCatalogPath, { readonly: true, fileMustExist: true });
  try {
    const rows = db
      .prepare(
        `SELECT c.oracle_id, GROUP_CONCAT(DISTINCT ct.tag_value) AS ops_csv
         FROM cards c
         LEFT JOIN card_tags ct
           ON ct.manifest_sha = c.manifest_sha
          AND ct.oracle_id = c.oracle_id
          AND ct.tag_kind = 'operation'
         WHERE c.eligible = 1
         GROUP BY c.oracle_id`,
      )
      .all() as Array<{ oracle_id: string; ops_csv: string | null }>;

    const roles: Array<RoleComparisonMetric["role"]> = [
      "mana",
      "tutor",
      "draw",
      "interaction",
      "recursion",
    ];
    const stats = Object.fromEntries(
      roles.map((r) => [
        r,
        {
          goldPos: 0,
          forgePos: 0,
          bothPos: 0,
          agree: 0,
          fn: [] as string[],
          fp: [] as string[],
        },
      ]),
    ) as Record<
      RoleComparisonMetric["role"],
      {
        goldPos: number;
        forgePos: number;
        bothPos: number;
        agree: number;
        fn: string[];
        fp: string[];
      }
    >;

    let matched = 0;
    for (const row of rows) {
      const ir = forgeByOracleId.get(row.oracle_id);
      if (!ir) continue;
      matched += 1;

      const ops = row.ops_csv ? row.ops_csv.split(",").filter(Boolean) : [];
      const gold = extractLegacyRolesFromOps(ops);
      const forge = extractForgeRoles(ir);

      for (const r of roles) {
        const g = gold[r];
        const f = forge[r];
        if (g) stats[r].goldPos += 1;
        if (f) stats[r].forgePos += 1;
        if (g && f) stats[r].bothPos += 1;
        if (g === f) stats[r].agree += 1;
        else if (g && !f && stats[r].fn.length < maxSamples) stats[r].fn.push(ir.cardName);
        else if (!g && f && stats[r].fp.length < maxSamples) stats[r].fp.push(ir.cardName);
      }
    }

    const metrics: RoleComparisonMetric[] = roles.map((role) => {
      const s = stats[role];
      return {
        role,
        goldPositive: s.goldPos,
        forgePositive: s.forgePos,
        bothPositive: s.bothPos,
        agreementRate: matched === 0 ? 1 : Number((s.agree / matched).toFixed(4)),
        recallVsGold: s.goldPos === 0 ? 1 : Number((s.bothPos / s.goldPos).toFixed(4)),
        precisionVsGold: s.forgePos === 0 ? 1 : Number((s.bothPos / s.forgePos).toFixed(4)),
        sampleFalseNegatives: s.fn,
        sampleFalsePositives: s.fp,
      };
    });

    return {
      schemaVersion: "ForgeGoldDiffReport@1",
      legacyCatalogPath,
      goldCardsTotal: rows.length,
      goldCardsMatchedInForge: matched,
      metrics,
    };
  } finally {
    db.close();
  }
}

export { normalizeForgeCardKey };
