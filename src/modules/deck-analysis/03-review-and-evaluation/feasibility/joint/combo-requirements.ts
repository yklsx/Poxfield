import { type RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../../01-basic-analysis/basic-v2";
import { computeManaCostMv, getEffectiveCastableCost } from "../../../01-basic-analysis/mana-v2";
import {
  classifyComboPrerequisiteBucket,
  estimateComboComponentManaV2,
  type ComboPrerequisiteBucket,
} from "../../../02-advanced-analysis/combos/combo-v2";
import { type HelperTriggerKind } from "../../../02-advanced-analysis/combos/combo-feature-scoring";
import { type AdvancedAnalysisHandoffV4 } from "../../../02-advanced-analysis/workflow-v2";
import { boundDependentAccessUnion } from "../../kernel/slot-acquisition";
import {
  type ComboOutletCategory,
  type FeasibilityPolicy,
  type FinalLedgerV2,
} from "../../contracts";
import { hypergeometricAtLeast } from "@/lib/tier0/mana";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  clamp01,
  type SlotSpec,
  expectedManaAtTurn,
  estimateManaPaymentProbability,
} from "./slot-probability";

export type PileTutorProfile = {
  oracleId: string;
  quantity: number;
  castableMv: number;
  fetchCount: number;
  mode:
    | "direct-hand-or-battlefield"
    | "direct-graveyard"
    | "opponent-split-hand-gy"
    | "self-split-hand-gy";
  candidateOracleIds: ReadonlySet<string>;
  hasRecursionTargetInPool: boolean;
};

export const BASIC_LAND_ONLY_SEARCH_RX =
  /\bsearch\s+your\s+library\s+for\s+(?:up\s+to\s+)?(?:two|three|four|five|\d+)\s+basic\s+land\b/i;

export const MULTI_SEARCH_COUNT_PATTERNS: Array<{ rx: RegExp; count: number }> = [
  { rx: /\bsearch\s+your\s+library\s+for\s+(?:up\s+to\s+)?(?:five|5)\b/i, count: 5 },
  { rx: /\bsearch\s+your\s+library\s+for\s+(?:up\s+to\s+)?(?:four|4)\b/i, count: 4 },
  { rx: /\bsearch\s+your\s+library\s+for\s+(?:up\s+to\s+)?(?:three|3)\b/i, count: 3 },
  { rx: /\bsearch\s+your\s+library\s+for\s+(?:up\s+to\s+)?(?:two|2)\b/i, count: 2 },
];

export const RECURSION_ORACLE_RX =
  /\b(?:return\s+(?:up\s+to\s+\w+\s+)?target\s+[^.\n]*card\s+from\s+your\s+graveyard\s+to\s+(?:your\s+hand|the\s+battlefield|the\s+top\s+of\s+your\s+library)|put\s+target\s+[^.\n]*card\s+from\s+your\s+graveyard\s+onto\s+the\s+battlefield|you\s+may\s+cast\s+[^.\n]*from\s+your\s+graveyard|escape\b|flashback\b|unearth\b)\b/i;

export const GRAVEYARD_COMBO_TEXT_RX =
  /\b(?:escape|flashback|unearth|reanimate|from\s+your\s+graveyard|put\s+[^.\n]*from\s+your\s+graveyard\s+onto\s+the\s+battlefield|return\s+[^.\n]*from\s+your\s+graveyard)\b/i;

/**
 * General MTG multi-card pile tutor detector (e.g., Gifts Ungiven, Intuition, Buried Alive,
 * Final Parting, Tooth and Nail, Shared Summons) derived purely from staticSearchPools + oracle text.
 * Zero card-name hardcoding.
 */
export function detectPileTutors(basic: BasicAnalysisHandoffV7): PileTutorProfile[] {
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const manaCardByOracle = new Map(basic.manaAnalysis.cards.map((c) => [c.oracleId, c]));
  const fineRoles = basic.capabilityFeatures.fineRoles ?? [];
  const recursionOracles = new Set<string>(
    fineRoles.filter((fr) => fr.majorCategory === "recursion").map((fr) => fr.oracleId),
  );
  for (const fact of basic.cardFacts) {
    const text = fact.faces.map((f) => f.oracleText ?? "").join("\n");
    if (RECURSION_ORACLE_RX.test(text)) recursionOracles.add(fact.oracleId);
  }

  const byOracle = new Map<string, PileTutorProfile>();
  for (const pool of basic.staticSearchPools) {
    if (pool.status !== "exact" && pool.status !== "typed-upper-bound") continue;
    if (!pool.candidateOracleIds?.length) continue;
    const fact = factByOracle.get(pool.oracleId);
    if (!fact) continue;

    // Require at least 2 nonland targets in the search pool.
    const nonlandTargets = pool.candidateOracleIds.filter((id) => {
      const f = factByOracle.get(id);
      return Boolean(f && !f.faces[0]?.cardTypes.includes("Land"));
    });
    if (nonlandTargets.length < 2) continue;

    const fullText = fact.faces.map((f) => f.oracleText ?? "").join("\n");
    if (BASIC_LAND_ONLY_SEARCH_RX.test(fullText)) continue;

    let fetchCount = 0;
    for (const pat of MULTI_SEARCH_COUNT_PATTERNS) {
      if (pat.rx.test(fullText)) {
        fetchCount = pat.count;
        break;
      }
    }
    if (fetchCount < 2) continue;

    const isOpponentSplit =
      /\bopponent\s+chooses\s+(?:one|two)\b/i.test(fullText) && /\bgraveyard\b/i.test(fullText);
    const isSelfSplit =
      !isOpponentSplit &&
      /\binto\s+your\s+hand\b/i.test(fullText) &&
      /\binto\s+your\s+graveyard\b/i.test(fullText);
    const isGraveyardOnly =
      !isOpponentSplit &&
      !isSelfSplit &&
      /\binto\s+your\s+graveyard\b/i.test(fullText) &&
      !/\binto\s+your\s+hand\b|\bonto\s+the\s+battlefield\b/i.test(fullText);

    const mode: PileTutorProfile["mode"] = isOpponentSplit
      ? "opponent-split-hand-gy"
      : isSelfSplit
        ? "self-split-hand-gy"
        : isGraveyardOnly
          ? "direct-graveyard"
          : "direct-hand-or-battlefield";

    const castableMv = Math.max(
      1,
      Math.round(
        manaCardByOracle.get(pool.oracleId)?.effectiveManaSpentFloor ??
          getEffectiveCastableCost(fact).manaValue,
      ),
    );
    const candidateSet = new Set(pool.candidateOracleIds);
    const existing = byOracle.get(pool.oracleId);
    if (existing) {
      for (const id of candidateSet) (existing.candidateOracleIds as Set<string>).add(id);
      existing.fetchCount = Math.max(existing.fetchCount, fetchCount);
      existing.hasRecursionTargetInPool =
        existing.hasRecursionTargetInPool ||
        [...candidateSet].some((id) => recursionOracles.has(id));
    } else {
      byOracle.set(pool.oracleId, {
        oracleId: pool.oracleId,
        quantity: fact.quantity,
        castableMv,
        fetchCount,
        mode,
        candidateOracleIds: candidateSet,
        hasRecursionTargetInPool: [...candidateSet].some((id) => recursionOracles.has(id)),
      });
    }
  }
  return [...byOracle.values()].sort((a, b) => a.oracleId.localeCompare(b.oracleId));
}

export type PileTutorEvaluationResult = {
  pileAssemblyProb: number;
  lineProbByTutorOracle: Map<string, number>;
};

/**
 * Compute probability that a multi-card pile tutor (directly drawn OR accessed via 1-step tutor chaining,
 * e.g. Mystical Tutor / Solve the Equation -> Gifts Ungiven) assembles ALL mainboard combo slots by `turn`.
 * Strictly respects destination-zone compatibility (opponent-split hand+gy piles require graveyard-enabled
 * combos or recursion) and records per-tutor probabilities so pairwise intersection never double-counts shared pile tutors.
 */
export function evaluatePileTutorAssemblyAtTurn(params: {
  basic: BasicAnalysisHandoffV7;
  pileTutors: readonly PileTutorProfile[];
  mainboardSlots: readonly SlotSpec[];
  allRouteOracleIds: readonly string[];
  requiredZones: readonly string[];
  librarySize: number;
  draws: number;
  turn: number;
  policy: FeasibilityPolicy;
}): PileTutorEvaluationResult {
  const {
    basic,
    pileTutors,
    mainboardSlots,
    allRouteOracleIds,
    requiredZones,
    librarySize,
    draws,
    turn,
    policy,
  } = params;
  const lineProbByTutorOracle = new Map<string, number>();
  if (pileTutors.length === 0 || mainboardSlots.length < 2 || librarySize <= 0 || draws <= 0) {
    return { pileAssemblyProb: 0, lineProbByTutorOracle };
  }

  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const manaCardByOracle = new Map(basic.manaAnalysis.cards.map((c) => [c.oracleId, c]));
  const comboIsGraveyardEnabled =
    requiredZones.includes("graveyard") ||
    allRouteOracleIds.some((oid) => {
      const f = factByOracle.get(oid);
      return Boolean(f && f.faces.some((fc) => GRAVEYARD_COMBO_TEXT_RX.test(fc.oracleText ?? "")));
    });

  const expectedManaNow = expectedManaAtTurn(basic, turn, policy.openingHandSize);
  let complement = 1;

  for (const pt of pileTutors) {
    if (pt.fetchCount < mainboardSlots.length) continue;
    // Every required mainboard slot must have at least one card inside this pile tutor's search pool.
    const coversAllSlots = mainboardSlots.every((slot) =>
      slot.oracleIds.some((oid) => pt.candidateOracleIds.has(oid)),
    );
    if (!coversAllSlots) continue;

    // Determine zone-compatibility assembly discount.
    let pileDiscount = 0;
    if (pt.mode === "direct-hand-or-battlefield") {
      pileDiscount = 0.88;
    } else if (pt.mode === "direct-graveyard" || pt.mode === "self-split-hand-gy") {
      pileDiscount = comboIsGraveyardEnabled ? 0.85 : 0;
    } else if (pt.mode === "opponent-split-hand-gy") {
      if (comboIsGraveyardEnabled) {
        // Opponent-split hand+graveyard (e.g. Gifts Ungiven / Intuition) into a graveyard-enabled combo
        // (e.g. Escape / Flashback / Reanimate): guaranteed if pool also includes recursion, still strong otherwise.
        pileDiscount = pt.hasRecursionTargetInPool ? 0.82 : 0.65;
      } else {
        pileDiscount = 0;
      }
    }
    if (pileDiscount <= 0) continue;

    // Gate pile tutor castability by turn and deck's real mana curve/fast mana.
    if (turn < Math.max(2, pt.castableMv - 2)) continue;
    const manaProbP = estimateManaPaymentProbability(
      basic,
      [pt.oracleId],
      pt.castableMv,
      turn,
      policy.openingHandSize,
    );
    if (manaProbP <= 0.02) continue;

    const pDrawP = hypergeometricAtLeast(librarySize, pt.quantity, draws, 1);

    // 1-step tutor chaining: find tutors T whose staticSearchPools include this pile tutor P.
    const seenChainTutors = new Set<string>();
    let chainCopies = 0;
    for (const pool of basic.staticSearchPools) {
      if (pool.status !== "exact" && pool.status !== "typed-upper-bound") continue;
      if (pool.oracleId === pt.oracleId || seenChainTutors.has(pool.oracleId)) continue;
      if (!pool.candidateOracleIds?.includes(pt.oracleId)) continue;
      const tFact = factByOracle.get(pool.oracleId);
      if (!tFact) continue;
      const tMv = Math.max(
        1,
        Math.round(
          manaCardByOracle.get(pool.oracleId)?.effectiveManaSpentFloor ??
            getEffectiveCastableCost(tFact).manaValue,
        ),
      );
      const castableEarlier = tMv <= Math.max(1, turn - 1);
      const castableSameTurn =
        tMv <= 2 && turn >= 2 && tMv + pt.castableMv <= expectedManaNow + 1.5;
      if (!castableEarlier && !castableSameTurn) continue;
      seenChainTutors.add(pool.oracleId);
      chainCopies += tFact.quantity;
    }

    const chainDraws = Math.max(policy.openingHandSize, draws - 1);
    const pChain =
      chainCopies > 0 ? hypergeometricAtLeast(librarySize, chainCopies, chainDraws, 1) : 0;
    const chainDiscount = policy.tutorAccessDiscount * 0.82;

    const pAccessP =
      basic.schemaVersion === "BasicAnalysisHandoff@9"
        ? boundDependentAccessUnion(pDrawP, pChain * chainDiscount).estimate
        : clamp01(pDrawP + (1 - pDrawP) * pChain * chainDiscount);
    const pLineP = clamp01(pAccessP * manaProbP * pileDiscount);
    if (pLineP > 0) {
      lineProbByTutorOracle.set(pt.oracleId, pLineP);
      complement *= 1 - pLineP;
    }
  }

  return {
    pileAssemblyProb:
      basic.schemaVersion === "BasicAnalysisHandoff@9"
        ? Math.max(0, ...lineProbByTutorOracle.values())
        : clamp01(1 - complement),
    lineProbByTutorOracle,
  };
}

export function hasGraveyardSupply(
  basic: BasicAnalysisHandoffV7,
  advanced: AdvancedAnalysisHandoffV4,
): boolean {
  if (
    advanced.mechanisms.relations.some(
      (r) => r.family === "zone-supply" && r.polarity === "synergy",
    )
  ) {
    return true;
  }
  return basic.cardFacts.some((fact) =>
    fact.faces.some((face) =>
      /\b(mill|discard|sacrifice|entomb|surveil)\b/i.test(face.oracleText ?? ""),
    ),
  );
}

export function antiSynergyClusterHash(family: string, fromOracleId: string): string {
  const isClique = family === "shared-graveyard-card";
  const clusterKey = isClique ? `${family}::clique` : `${family}::${fromOracleId}`;
  return hash({ clusterKey, family, sourceOracleId: isClique ? null : fromOracleId });
}

export function getRejectedAntiClusterHashes(ledger: FinalLedgerV2): Set<string> {
  return new Set(
    ledger.entries
      .filter((e) => e.kind === "anti-synergy-cluster" && e.finalVerdict === "rejected")
      .map((e) => e.sourceId),
  );
}

export function parseSpellbookManaNeeded(manaNeeded: string): number {
  const trimmed = manaNeeded.trim();
  if (!trimmed) return 0;
  let total = 0;
  const symbolRegex = /\{([^}]+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = symbolRegex.exec(trimmed)) !== null) {
    const token = match[1].trim().toUpperCase();
    if (/^\d+$/.test(token)) {
      total += Number.parseInt(token, 10);
    } else if (token === "X") {
      total += 2;
    } else if (/^2\/[WUBRG]$/.test(token)) {
      total += 2;
    } else if (token.length > 0) {
      total += 1;
    }
  }
  return total;
}

export const LIBRARY_CREATURE_CHEAT_ENABLER_RX =
  /\breveal\s+cards\s+from\s+the\s+top\s+of\s+your\s+library\s+until\s+you\s+reveal\b[^.\n]*\bcreature\b|\bsearch\s+your\s+library\s+for\s+[^.\n]*\bput\s+[^.\n]*\bonto\s+the\s+battlefield\b/i;

export const LIBRARY_RETURN_HELPER_RX =
  /\bput\s+[^.\n]*\bfrom\s+your\s+hand\s+on\s+top\s+of\s+your\s+library\b|\bexile\s+[^.\n]*\bfrom\s+your\s+hand\b[\s\S]*\bput\s+(?:them|those\s+cards|it)\s+on\s+top\s+of\s+your\s+library\b|\bput\s+a\s+card\s+from\s+your\s+hand\s+on\s+top\s+of\s+your\s+library\b/i;

export function computeLibraryZoneStayFactor(params: {
  librarySize: number;
  draws: number;
  libraryZoneCount: number;
  hasLibraryReturner: boolean;
}): number {
  const { librarySize, draws, libraryZoneCount, hasLibraryReturner } = params;
  if (libraryZoneCount <= 0) return 1;
  const effectiveDraws = Math.max(0, Math.min(librarySize, draws));
  if (effectiveDraws + libraryZoneCount > librarySize) return hasLibraryReturner ? 0.55 : 0.25;
  let pAllStillInLibrary = 1;
  for (let j = 0; j < libraryZoneCount; j += 1) {
    pAllStillInLibrary *= (librarySize - effectiveDraws - j) / Math.max(1, librarySize - j);
  }
  const recoveryShare = hasLibraryReturner ? 0.65 : 0.35;
  return clamp01(pAllStillInLibrary + (1 - pAllStillInLibrary) * recoveryShare);
}

export function deckHasLibraryReturner(basic: BasicAnalysisHandoffV7): boolean {
  return basic.cardFacts.some((fact) =>
    fact.faces.some((fc) => LIBRARY_RETURN_HELPER_RX.test(fc.oracleText ?? "")),
  );
}

export const EXTERNAL_ABILITY_GRANT_PREREQ_RX =
  /\byou\s+have\s+a\s+way\s+to\s+(?:give|grant)\b[^.\n]*\b(deathtouch|haste|lifelink|infect|trample|flying|indestructible|hexproof|vigilance|first\s+strike|double\s+strike)\b/i;

export function findDeckAbilityGranters(
  keyword: string,
  factByOracle: ReadonlyMap<string, BasicAnalysisHandoffV7["cardFacts"][number]>,
  excludeOracleIds: ReadonlySet<string>,
): string[] {
  const kwEsc = keyword.toLowerCase().replace(/\s+/g, "\\s+");
  const grantRx = new RegExp(
    `(?:equipped\\s+creature|enchanted\\s+creature|(?:other\\s+|attacking\\s+)?creatures?\\s+you\\s+control|target\\s+(?:[^.\\n]{0,40}\\s+)?creature|(?:your\\s+)?commanders?\\s+you\\s+control)\\b[^.\\n]{0,120}\\b(?:has|have|gains?|gets?[^.\\n]{0,60}\\band\\s+(?:has|have|gains?))\\b[^.\\n]{0,80}\\b${kwEsc}\\b|\\bput\\s+(?:a|an)\\s+${kwEsc}\\s+counter\\s+on\\b|\\b${kwEsc}\\s+counter\\s+on\\s+(?:target|it|that|a)\\b`,
    "i",
  );
  const matched: string[] = [];
  for (const fact of factByOracle.values()) {
    if (excludeOracleIds.has(fact.oracleId)) continue;
    const cleaned = stripReminderParensLocal(fact.faces.map((f) => f.oracleText ?? "").join("\n"));
    if (grantRx.test(cleaned)) {
      matched.push(fact.oracleId);
    }
  }
  return [...new Set(matched)].sort((a, b) => a.localeCompare(b));
}

export function deriveComboRouteRequirements(
  route: AdvancedAnalysisHandoffV4["knownCombos"]["routeGroups"]["routes"][number],
  advanced: AdvancedAnalysisHandoffV4,
  factByOracle: ReadonlyMap<string, BasicAnalysisHandoffV7["cardFacts"][number]>,
  allowLegacyLibraryInference = true,
): {
  manaThreshold: number;
  fullDeploymentMana: number;
  battlefieldSumMv: number;
  maxBattlefieldMv: number;
  explicitTurnMana: number;
  requiredZones: string[];
  libraryZoneOracleIds: string[];
  optionalLibraryStackerOracleIds: string[];
  templatePools: Array<{ templateId: number; matchedOracleIds: string[] }>;
  externalAbilityGrantNote: string | null;
  missingExternalAbilityGrant: string | null;
} {
  const candidates = advanced.knownCombos.retrieval.candidates.filter((c) =>
    route.candidateIds.includes(c.candidateId),
  );
  const fallbackSum = Math.min(
    20,
    Math.max(
      2,
      route.components.reduce(
        (sum, id) => sum + Math.round(factByOracle.get(id)?.manaValue ?? 3),
        0,
      ),
    ),
  );
  if (candidates.length === 0) {
    return {
      manaThreshold: fallbackSum,
      fullDeploymentMana: fallbackSum,
      battlefieldSumMv: 0,
      maxBattlefieldMv: 0,
      explicitTurnMana: fallbackSum,
      requiredZones: [],
      libraryZoneOracleIds: [],
      optionalLibraryStackerOracleIds: [],
      templatePools: [],
      externalAbilityGrantNote: null,
      missingExternalAbilityGrant: null,
    };
  }

  let mainboardCreatureCount = 0;
  for (const f of factByOracle.values()) {
    if (f.zone === "main" && f.faces[0]?.cardTypes.includes("Creature")) {
      mainboardCreatureCount += f.quantity;
    }
  }

  let bestManaThreshold = Infinity;
  let bestFullDeploymentMana = fallbackSum;
  let bestBattlefieldSumMv = 0;
  let bestMaxBattlefieldMv = 0;
  let bestExplicitTurnMana = fallbackSum;
  let bestLibraryZoneOracleIds: string[] = [];
  let bestOptionalLibraryStackerOracleIds: string[] = [];
  let chosenCandidate = candidates[0];

  for (const cand of candidates) {
    const proc = cand.sourceProcedure;
    const explicitMana =
      proc.manaNeeded.status === "present" ? parseSpellbookManaNeeded(proc.manaNeeded.value) : 0;

    // Identify strictly Library-zone (L) components first so constrained library-creature-pile combos
    // (e.g. Dack Fayden, Polymorph, Oath of Druids, Godo, Protean Hulk) never demand drawing or casting L-zone pieces!
    const candLibraryZoneIds: string[] = [];
    const candNonLibraryComps: Array<{
      oracleId: string;
      fact?: BasicAnalysisHandoffV7["cardFacts"][number];
      zones: string[];
      mv: number;
      isLand: boolean;
    }> = [];

    for (let i = 0; i < cand.components.length; i += 1) {
      const comp = cand.components[i];
      const use = proc.uses[i];
      const fact = factByOracle.get(comp.oracleId);
      const isLand = Boolean(fact?.faces[0]?.cardTypes.includes("Land"));
      let mv = isLand ? 0 : Math.round(fact ? getEffectiveCastableCost(fact).manaValue : 3);
      if (!isLand && fact && fact.layout === "split" && fact.faces.length >= 2) {
        const stateHints = [
          use?.battlefieldCardState.status === "present" ? use.battlefieldCardState.value : "",
          use?.graveyardCardState.status === "present" ? use.graveyardCardState.value : "",
          proc.description.status === "present" ? proc.description.value : "",
        ].join(" ");
        const namedFace = fact.faces.find(
          (fc) =>
            fc.name &&
            new RegExp(`\\b${fc.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(
              stateHints,
            ),
        );
        if (namedFace?.manaCost) {
          mv = Math.round(computeManaCostMv(namedFace.manaCost));
        }
      }
      const zones =
        use?.zoneLocations.status === "present"
          ? use.zoneLocations.value.map((z) => z.toUpperCase())
          : [];
      const startsLibraryOnly =
        zones.includes("L") &&
        !zones.includes("H") &&
        !zones.includes("B") &&
        !zones.includes("C") &&
        !zones.includes("G");
      if (startsLibraryOnly) {
        candLibraryZoneIds.push(comp.oracleId);
      } else {
        candNonLibraryComps.push({ oracleId: comp.oracleId, fact, zones, mv, isLand });
      }
    }

    // In a constrained low-creature deck (<= 9 mainboard creatures) with a library-creature reveal/cheat enabler
    // (e.g., Dack Fayden, Polymorph, Oath), a pure topdeck-stacking helper (e.g. Scroll Rack) listed in Spellbook
    // to guard against arbitrary 30-creature decks is optional for library-stay recovery rather than a mandatory draw gate.
    // Note: Spellbook often encodes such combos with the creatures in `H` + Scroll Rack in `B` ("put them on top of
    // your library... Note: if those are the only creature cards in your library due to deck construction, omit this step").
    const descText = proc.description.status === "present" ? proc.description.value : "";
    const hasLibraryCreatureEnabler = candNonLibraryComps.some((c) =>
      c.fact?.faces.some((fc) => LIBRARY_CREATURE_CHEAT_ENABLER_RX.test(fc.oracleText ?? "")),
    );
    const hasTopdeckStackerComp = candNonLibraryComps.some((c) => {
      const isEnabler = Boolean(
        c.fact?.faces.some((fc) => LIBRARY_CREATURE_CHEAT_ENABLER_RX.test(fc.oracleText ?? "")),
      );
      const isCreature = Boolean(c.fact?.faces[0]?.cardTypes.includes("Creature"));
      return (
        !isEnabler &&
        !isCreature &&
        Boolean(c.fact?.faces.some((fc) => LIBRARY_RETURN_HELPER_RX.test(fc.oracleText ?? "")))
      );
    });
    const descMentionsLibraryReveal =
      /\b(?:top\s+of\s+your\s+library|due\s+to\s+deck\s+construction|encountered\s+by|reveal\s+cards?\s+from\s+the\s+top)\b/i.test(
        descText,
      );

    if (
      allowLegacyLibraryInference &&
      candLibraryZoneIds.length === 0 &&
      hasLibraryCreatureEnabler &&
      hasTopdeckStackerComp &&
      descMentionsLibraryReveal &&
      mainboardCreatureCount <= 9
    ) {
      // Promote non-enabler Creature components into library-zone targets revealed directly from library!
      for (let idx = candNonLibraryComps.length - 1; idx >= 0; idx -= 1) {
        const c = candNonLibraryComps[idx];
        const isEnabler = Boolean(
          c.fact?.faces.some((fc) => LIBRARY_CREATURE_CHEAT_ENABLER_RX.test(fc.oracleText ?? "")),
        );
        const isCreature = Boolean(c.fact?.faces[0]?.cardTypes.includes("Creature"));
        if (!isEnabler && isCreature) {
          candLibraryZoneIds.push(c.oracleId);
          candNonLibraryComps.splice(idx, 1);
        }
      }
    }

    const allLibraryPiecesAreCreatures =
      candLibraryZoneIds.length >= 2 &&
      candLibraryZoneIds.every((id) =>
        Boolean(factByOracle.get(id)?.faces[0]?.cardTypes.includes("Creature")),
      );
    const candOptionalStackerIds: string[] = [];
    if (
      allowLegacyLibraryInference &&
      allLibraryPiecesAreCreatures &&
      hasLibraryCreatureEnabler &&
      mainboardCreatureCount <= 9
    ) {
      for (const c of candNonLibraryComps) {
        const isEnabler = Boolean(
          c.fact?.faces.some((fc) => LIBRARY_CREATURE_CHEAT_ENABLER_RX.test(fc.oracleText ?? "")),
        );
        const isCreature = Boolean(c.fact?.faces[0]?.cardTypes.includes("Creature"));
        const isTopdeckStacker = Boolean(
          c.fact?.faces.some((fc) => LIBRARY_RETURN_HELPER_RX.test(fc.oracleText ?? "")),
        );
        if (!isEnabler && !isCreature && isTopdeckStacker) {
          candOptionalStackerIds.push(c.oracleId);
        }
      }
    }
    const optionalStackerSet = new Set(candOptionalStackerIds);

    let maxBattlefieldMv = 0;
    let battlefieldSumMv = 0;
    let handCastSumMv = 0;
    let graveyardNonlandSetupCount = 0;

    for (const c of candNonLibraryComps) {
      if (optionalStackerSet.has(c.oracleId)) continue;
      const startsBattlefield = c.zones.includes("B") && !c.zones.includes("H");
      const startsGraveyard =
        c.zones.includes("G") && !c.zones.includes("H") && !c.zones.includes("B");
      if (startsBattlefield) {
        maxBattlefieldMv = Math.max(maxBattlefieldMv, c.mv);
        battlefieldSumMv += c.mv;
      } else if (startsGraveyard) {
        if (!c.isLand) graveyardNonlandSetupCount += 1;
      } else {
        handCastSumMv += c.mv;
      }
    }

    const castableComponentFacts = candNonLibraryComps
      .filter((c) => !optionalStackerSet.has(c.oracleId))
      .map((c) => c.fact)
      .filter((f): f is NonNullable<typeof f> => Boolean(f));
    const exactComponentMana = estimateComboComponentManaV2(castableComponentFacts, {
      manaNeeded: proc.manaNeeded.status === "present" ? proc.manaNeeded.value : null,
      description: proc.description.status === "present" ? proc.description.value : null,
      uses: proc.uses.map((u) => ({
        cardName:
          u.battlefieldCardState.status === "present" ? u.battlefieldCardState.value : undefined,
      })),
    });

    const effectiveExplicitMana =
      candOptionalStackerIds.length > 0 && explicitMana > 0
        ? Math.max(handCastSumMv, maxBattlefieldMv, explicitMana - candOptionalStackerIds.length)
        : explicitMana;
    const peakTurnMana =
      effectiveExplicitMana > 0
        ? Math.min(20, Math.max(2, effectiveExplicitMana, maxBattlefieldMv))
        : Math.min(
            20,
            Math.max(
              2,
              exactComponentMana,
              handCastSumMv + battlefieldSumMv,
              handCastSumMv,
              maxBattlefieldMv,
            ),
          );

    // Full-component deployment cost explicitly accounts for B-zone permanent casting costs,
    // H/S/C-zone spell casting costs, plus a modest 1-mana graveyard setup increment per nonland G-zone piece
    // (strictly excluding L-zone library pieces cheated onto the battlefield).
    const effectiveHandOrActivationMana = Math.max(effectiveExplicitMana, handCastSumMv);
    const fullDeploymentMana = Math.min(
      24,
      Math.max(
        peakTurnMana,
        battlefieldSumMv + effectiveHandOrActivationMana + graveyardNonlandSetupCount,
      ),
    );
    const candMana = peakTurnMana;

    if (
      candMana < bestManaThreshold ||
      (candMana === bestManaThreshold && fullDeploymentMana < bestFullDeploymentMana)
    ) {
      bestManaThreshold = candMana;
      bestFullDeploymentMana = fullDeploymentMana;
      bestBattlefieldSumMv = battlefieldSumMv;
      bestMaxBattlefieldMv = maxBattlefieldMv;
      bestExplicitTurnMana = effectiveHandOrActivationMana;
      bestLibraryZoneOracleIds = candLibraryZoneIds;
      bestOptionalLibraryStackerOracleIds = candOptionalStackerIds;
      chosenCandidate = cand;
    }
  }

  const requiresGraveyard = chosenCandidate.sourceProcedure.uses.some(
    (u) =>
      u.zoneLocations.status === "present" &&
      u.zoneLocations.value.some((z) => z.toUpperCase() === "G" || z.toLowerCase() === "graveyard"),
  );
  const templatePools = chosenCandidate.templateBindings
    .filter((tb) => tb.bindingStatus === "matched" && tb.matchedOracleIds.length > 0)
    .flatMap((tb) =>
      Array.from({ length: Math.min(2, tb.requiredQuantity) }, (_, q) => ({
        templateId: tb.templateId * 10 + q,
        matchedOracleIds: tb.matchedOracleIds,
      })),
    );

  // Detect hidden external ability-grant prerequisites (e.g. "You have a way to give Kelsien deathtouch")
  // that Spellbook lists in notable/easy prerequisites rather than as a formal template slot.
  // Adding the matching in-deck granter pool as an explicit slot gives accurate 3-card probability
  // and prevents 3-card locks from being misclassified as unconditional 2-card combos.
  const prereqText = [
    chosenCandidate.sourceProcedure.notablePrerequisites.status === "present"
      ? chosenCandidate.sourceProcedure.notablePrerequisites.value
      : "",
    chosenCandidate.sourceProcedure.easyPrerequisites.status === "present"
      ? chosenCandidate.sourceProcedure.easyPrerequisites.value
      : "",
  ].join("\n");
  let externalAbilityGrantNote: string | null = null;
  let missingExternalAbilityGrant: string | null = null;
  const grantMatch = EXTERNAL_ABILITY_GRANT_PREREQ_RX.exec(prereqText);
  if (grantMatch) {
    const reqKeyword = grantMatch[1].toLowerCase().replace(/\s+/g, " ");
    const excludeIds = new Set(route.components);
    const granters = findDeckAbilityGranters(reqKeyword, factByOracle, excludeIds);
    if (granters.length > 0) {
      templatePools.push({ templateId: 998001, matchedOracleIds: granters });
      const minGranterMv = Math.min(
        ...granters.map((oid) =>
          Math.round(
            factByOracle.get(oid) ? getEffectiveCastableCost(factByOracle.get(oid)!).manaValue : 2,
          ),
        ),
      );
      bestFullDeploymentMana = Math.min(24, bestFullDeploymentMana + Math.max(0, minGranterMv));
      const sampleNames = granters.slice(0, 3).map((oid) => factByOracle.get(oid)?.name ?? oid);
      const extra = granters.length - sampleNames.length;
      externalAbilityGrantNote = `Requires external ${reqKeyword} granter slot (${sampleNames.join(", ")}${extra > 0 ? `, +${extra} more` : ""}).`;
    } else {
      missingExternalAbilityGrant = `Requires an external ${reqKeyword} granter not found in this decklist.`;
    }
  }

  return {
    manaThreshold: Number.isFinite(bestManaThreshold) ? bestManaThreshold : fallbackSum,
    fullDeploymentMana: bestFullDeploymentMana,
    battlefieldSumMv: bestBattlefieldSumMv,
    maxBattlefieldMv: bestMaxBattlefieldMv,
    explicitTurnMana: bestExplicitTurnMana,
    requiredZones: requiresGraveyard ? ["graveyard"] : [],
    libraryZoneOracleIds: [...new Set(bestLibraryZoneOracleIds)].sort(),
    optionalLibraryStackerOracleIds: [...new Set(bestOptionalLibraryStackerOracleIds)].sort(),
    templatePools,
    externalAbilityGrantNote,
    missingExternalAbilityGrant,
  };
}

export function stripReminderParensLocal(textValue: string): string {
  let out = textValue;
  let prev = "";
  while (out !== prev) {
    prev = out;
    out = out.replace(/\([^()]*\)/g, " ");
  }
  return out;
}

export const ONCE_PER_TURN_CAP_RX =
  /\b(?:triggers?\s+only\s+once\s+each\s+turn|only\s+once\s+each\s+turn|for\s+the\s+first\s+time\s+each\s+turn|do\s+this\s+only\s+once\s+each\s+turn)\b/i;

export const HELPER_TRIGGER_PATTERNS: Record<HelperTriggerKind, RegExp> = {
  "creature-etb":
    /\b(?:whenever\s+(?:another|a|an|one\s+or\s+more|[^,\n.;]{1,50}\s+or\s+another)\s+(?:nontoken\s+|nonartifact\s+|other\s+)?creatures?\b[^.\n]*\benters\b|alliance\s*[—–-]\s*whenever\s+another\s+creature\s+enters)\b/i,
  "creature-ltb":
    /\bwhenever\s+(?:another|a|an|one\s+or\s+more|[^,\n.;]{1,50}\s+or\s+another)\s+(?:nontoken\s+)?creatures?\b[^.\n]*\bleaves\s+the\s+battlefield\b/i,
  "death-trigger":
    /\bwhenever\s+(?:another|a|an|one\s+or\s+more|[^,\n.;]{1,50}\s+or\s+another)\s+(?:nontoken\s+)?creatures?\b[^.\n]*\bdies\b/i,
  "creature-sac":
    /\bwhenever\s+you\s+sacrifice\s+(?:a|an|another|one\s+or\s+more)\s+[^.\n]*creatures?\b/i,
  "artifact-etb": /\bwhenever\s+(?:another|an?)\s+(?:nontoken\s+)?artifacts?\b[^.\n]*\benters\b/i,
  "artifact-ltb":
    /\bwhenever\s+(?:another|an?)\s+(?:nontoken\s+)?artifacts?\b[^.\n]*\b(?:leaves\s+the\s+battlefield|is\s+put\s+into\s+a\s+graveyard)\b/i,
  storm: /\bstorm\b/i,
  magecraft: /\b(?:magecraft\b|whenever\s+you\s+cast\s+or\s+copy\s+an?\s+(?:instant|sorcery))\b/i,
  landfall: /\b(?:landfall\b|whenever\s+a\s+land\b[^.\n]*\benters)\b/i,
  "draw-trigger": /\bwhenever\s+(?:you|a\s+player|an\s+opponent)\s+draws?\s+a\s+card\b/i,
  "discard-trigger": /\bwhenever\s+you\s+discard\s+a\s+card\b/i,
  "lifegain-trigger": /\bwhenever\s+you\s+gain\s+life\b/i,
};

export const PAYOFF_WIN_EFFECT_RX =
  /\b(?:deals?\s+(?:\d+|x|damage)\b[^.\n]*\b(?:opponent|each\s+player|any\s+target)|(?:each\s+|target\s+)?opponents?\s+loses?\s+(?:\d+|x)\s+life|mills?\s+(?:a|two|three|\d+|x)\s+cards?\b[^.\n]*(?:opponent|target\s+player)|venture\s+into\s+the\s+dungeon|take\s+the\s+initiative|poison\s+counter|you\s+win\s+the\s+game)\b/i;

export const PAYOFF_VALUE_EFFECT_RX =
  /\b(?:draw\s+(?:a|an|two|\d+)\s+cards?|create\s+(?:a|an|two|\d+|x)\s+[^.\n]*token|add\s+\{|exile\s+target\s+[^.\n]*opponent|destroy\s+target\s+[^.\n]*opponent|return\s+target\s+[^.\n]*from\s+your\s+graveyard)\b/i;

export const PAYOFF_MINOR_EFFECT_RX =
  /\b(?:gain\s+\d+\s+life|scry\s+\d+|surveil\s+\d+|put\s+(?:a|\d+)\s+\+1\/\+1\s+counters?|untap\s+target)\b/i;

/**
 * General deterministic in-deck payoff discovery for pure helper/trigger loops
 * (e.g. `Infinite creature ETB` / `Infinite creature LTB` / `Infinite death triggers`).
 * Scans non-component deck cards via reminder-stripped Oracle trigger clauses, excluding
 * once-per-turn caps, with zero card-name hardcoding.
 */
export function discoverHelperComboPayoffs(
  basic: BasicAnalysisHandoffV7,
  triggerKinds: readonly HelperTriggerKind[],
  excludeOracleIds: ReadonlySet<string>,
): {
  tier: "win-payoff" | "value-payoff" | "minor-payoff" | "none";
  payoffOracleIds: string[];
  allMatchedOracleIds: string[];
} {
  if (triggerKinds.length === 0) {
    return { tier: "none", payoffOracleIds: [], allMatchedOracleIds: [] };
  }

  const winIds: string[] = [];
  const valueIds: string[] = [];
  const minorIds: string[] = [];

  for (const fact of basic.cardFacts) {
    if (excludeOracleIds.has(fact.oracleId)) continue;
    const rawText = fact.faces.map((f) => f.oracleText ?? "").join("\n");
    const cleaned = stripReminderParensLocal(rawText);
    const paragraphs = cleaned
      .split(/\r?\n/)
      .map((p) => p.trim())
      .filter((p) => p.length > 0);

    let cardBestTier: "win-payoff" | "value-payoff" | "minor-payoff" | null = null;
    for (const para of paragraphs) {
      if (ONCE_PER_TURN_CAP_RX.test(para)) continue;
      const matchesTrigger = triggerKinds.some((kind) => {
        if (kind === "storm") {
          return (
            fact.keywords.some((k) => k.toLowerCase() === "storm") ||
            HELPER_TRIGGER_PATTERNS.storm.test(para)
          );
        }
        return HELPER_TRIGGER_PATTERNS[kind].test(para);
      });
      if (!matchesTrigger) continue;

      if (PAYOFF_WIN_EFFECT_RX.test(para)) {
        cardBestTier = "win-payoff";
        break;
      } else if (PAYOFF_VALUE_EFFECT_RX.test(para)) {
        cardBestTier = "value-payoff";
      } else if (PAYOFF_MINOR_EFFECT_RX.test(para)) {
        if (cardBestTier === null) cardBestTier = "minor-payoff";
      }
    }

    if (cardBestTier === "win-payoff") winIds.push(fact.oracleId);
    else if (cardBestTier === "value-payoff") valueIds.push(fact.oracleId);
    else if (cardBestTier === "minor-payoff") minorIds.push(fact.oracleId);
  }

  const sortUniq = (arr: string[]) => [...new Set(arr)].sort((a, b) => a.localeCompare(b));
  const sortedWin = sortUniq(winIds);
  const sortedValue = sortUniq(valueIds);
  const sortedMinor = sortUniq(minorIds);
  const allMatchedOracleIds = sortUniq([...sortedWin, ...sortedValue, ...sortedMinor]);

  if (sortedWin.length > 0) {
    return { tier: "win-payoff", payoffOracleIds: sortedWin, allMatchedOracleIds };
  }
  if (sortedValue.length > 0) {
    return { tier: "value-payoff", payoffOracleIds: sortedValue, allMatchedOracleIds };
  }
  if (sortedMinor.length > 0) {
    return { tier: "minor-payoff", payoffOracleIds: sortedMinor, allMatchedOracleIds };
  }
  return { tier: "none", payoffOracleIds: [], allMatchedOracleIds: [] };
}

export const OPPONENT_OR_TABLE_GAP_RX =
  /\b(?:opponent(?:['’]s|[\s-]+dependent|\s+(?:with|to\s+have|to\s+control|to\s+hold|controls?|has|have|holding|hand|must|owns?|casts?|plays?))|opponents?['’]?\s+(?:hand|board|battlefield|graveyard|creatures?|permanents?|artifacts?|enchantments?|life)|table[\s-]+dependent)\b/i;

export const INCOMPLETE_MANDATORY_LOOP_GAP_RX =
  /\b(?:mandatory\s+(?:infinite\s+)?loop|loop[\s-]+breaker|ends?\s+the\s+game\s+in\s+a\s+draw|avoid\s+drawing\s+the\s+game|unstoppable\s+trigger\s+loop|CR\s*104\.4b|CR\s*729\.4|stack[\s-]+speed\s+payoff)\b/i;

export const UNVERIFIED_EXTERNAL_GAP_RX =
  /\b(?:external\s+(?:condition|state)|missing\s+evidence|cannot\s+be\s+verified)\b/i;

export function classifyComboOutletCategory(
  outletKinds: readonly string[],
  produces: readonly string[],
): ComboOutletCategory {
  if (outletKinds.includes("game-end")) return "direct-win";
  const producesText = produces.join(" ; ");
  // Direct opponent mill / damage / life-loss / explicit win (strictly excluding self-mill-only or storm-only loops)
  if (
    /\b(?:infinite|near-infinite)\s+(?:damage|life\s+loss|mill)\b(?!\s+self)/i.test(producesText) ||
    /\b(?:opponents?\s+lose|each\s+opponent\s+loses|you\s+win\s+the\s+game)\b/i.test(producesText)
  ) {
    return "direct-win";
  }
  if (outletKinds.includes("sustained-restriction")) return "sustained-lock";
  if (outletKinds.includes("repeatable-resource")) return "repeatable-resource-needs-outlet";
  if (outletKinds.includes("finite-benefit")) return "finite-benefit";
  return "unspecified";
}

export function evaluateComboResolutionAndOutlet(
  route: AdvancedAnalysisHandoffV4["knownCombos"]["routeGroups"]["routes"][number],
  advanced: AdvancedAnalysisHandoffV4,
  ledger: FinalLedgerV2,
): {
  rulesAccepted: boolean;
  rulesRejected: boolean;
  resolvedInModule3: boolean;
  unresolvedGaps: string[];
  resolutionNote: string | null;
  outletCategory: ComboOutletCategory;
  prerequisiteBucket: ComboPrerequisiteBucket;
} {
  const matchingStatuses = ledger.comboStatuses.filter((c) => c.routeId === route.routeId);
  const assessments = advanced.knownCombos.assessments.filter((a) =>
    route.candidateIds.includes(a.candidateId),
  );
  const candidates = advanced.knownCombos.retrieval.candidates.filter((c) =>
    route.candidateIds.includes(c.candidateId),
  );
  const outletKinds = [...new Set(assessments.flatMap((a) => a.outletKinds ?? []))];
  const produces = candidates.flatMap((c) =>
    c.sourceProcedure.produces.status === "present"
      ? c.sourceProcedure.produces.value.map((p) => p.name)
      : [],
  );
  const outletCategory = classifyComboOutletCategory(outletKinds, produces);

  const upstreamBuckets = assessments
    .map((a) => a.prerequisiteBucket)
    .filter((b): b is ComboPrerequisiteBucket => Boolean(b && b !== "none"));
  const acceptedExternalBucket: ComboPrerequisiteBucket =
    outletCategory !== "direct-win" &&
    upstreamBuckets.includes("incomplete-loop-needs-in-deck-outlet")
      ? "incomplete-loop-needs-in-deck-outlet"
      : upstreamBuckets.includes("external-opponent-dependent")
        ? "external-opponent-dependent"
        : "none";

  if (matchingStatuses.some((c) => c.finalVerdict === "accepted")) {
    return {
      rulesAccepted: true,
      rulesRejected: false,
      resolvedInModule3: acceptedExternalBucket === "none",
      unresolvedGaps: [],
      resolutionNote:
        acceptedExternalBucket === "external-opponent-dependent"
          ? "External opponent or table-state prerequisite cannot be proven from the 100-card decklist alone."
          : acceptedExternalBucket === "incomplete-loop-needs-in-deck-outlet"
            ? "Incomplete mandatory loop: requires an additional in-deck win outlet or instant-speed loop-breaker to avoid drawing the game."
            : null,
      outletCategory,
      prerequisiteBucket: acceptedExternalBucket,
    };
  }
  if (matchingStatuses.length > 0 && matchingStatuses.every((c) => c.finalVerdict === "rejected")) {
    return {
      rulesAccepted: false,
      rulesRejected: true,
      resolvedInModule3: false,
      unresolvedGaps: [],
      resolutionNote: "Rejected during rules and consistency audit.",
      outletCategory,
      prerequisiteBucket: "none",
    };
  }

  // Unresolved upstream: consume unified E1 3-bucket classification from S-23 (or derive deterministically for @4 fixtures).
  const allGaps = [...new Set(assessments.flatMap((a) => a.gaps))];
  const derivedBucket = classifyComboPrerequisiteBucket({ gaps: allGaps, produces });
  const opponentGaps = allGaps.filter((g) => OPPONENT_OR_TABLE_GAP_RX.test(g));
  const incompleteLoopGaps = allGaps.filter((g) => INCOMPLETE_MANDATORY_LOOP_GAP_RX.test(g));
  const otherUnverifiedGaps = allGaps.filter((g) => UNVERIFIED_EXTERNAL_GAP_RX.test(g));

  const prerequisiteBucket: ComboPrerequisiteBucket =
    incompleteLoopGaps.length > 0 ||
    (outletCategory !== "direct-win" &&
      upstreamBuckets.includes("incomplete-loop-needs-in-deck-outlet"))
      ? "incomplete-loop-needs-in-deck-outlet"
      : upstreamBuckets.includes("external-opponent-dependent") || opponentGaps.length > 0
        ? "external-opponent-dependent"
        : derivedBucket;

  const hasResolvableSeverity = matchingStatuses.some(
    (c) => c.finalVerdict === "unresolved" && c.gapSeverity === "resolvable-in-module3",
  );
  if (
    hasResolvableSeverity &&
    prerequisiteBucket !== "external-opponent-dependent" &&
    prerequisiteBucket !== "incomplete-loop-needs-in-deck-outlet" &&
    otherUnverifiedGaps.length === 0
  ) {
    return {
      rulesAccepted: false,
      rulesRejected: false,
      resolvedInModule3: true,
      unresolvedGaps: [],
      resolutionNote:
        allGaps.length > 0
          ? "Deck-internal prerequisites evaluated by joint mana/zone feasibility."
          : null,
      outletCategory,
      prerequisiteBucket: allGaps.length > 0 ? "standard-resource-setup" : "none",
    };
  }
  const blockingGaps =
    prerequisiteBucket === "external-opponent-dependent"
      ? opponentGaps.length > 0
        ? opponentGaps
        : allGaps
      : prerequisiteBucket === "incomplete-loop-needs-in-deck-outlet"
        ? incompleteLoopGaps.length > 0
          ? incompleteLoopGaps
          : allGaps
        : otherUnverifiedGaps.length > 0
          ? otherUnverifiedGaps
          : allGaps;
  const resolutionNote =
    prerequisiteBucket === "external-opponent-dependent"
      ? "Depends on opponent-controlled or table-state condition(s) that cannot be proven from the 100-card decklist alone."
      : prerequisiteBucket === "incomplete-loop-needs-in-deck-outlet"
        ? "Incomplete mandatory loop: requires an additional in-deck win outlet or instant-speed loop-breaker to avoid drawing the game (not an opponent-controlled prerequisite)."
        : "Unresolved prerequisite(s) require manual or deck-specific rules verification before counting as an unconditional active combo.";
  return {
    rulesAccepted: false,
    rulesRejected: false,
    resolvedInModule3: false,
    unresolvedGaps: blockingGaps,
    resolutionNote,
    outletCategory,
    prerequisiteBucket,
  };
}

export function detectDeckComboWinOutlets(basic: BasicAnalysisHandoffV7): string[] {
  const outlets: string[] = [];
  for (const fact of basic.cardFacts) {
    const fullText = fact.faces.map((f) => f.oracleText ?? "").join("\n");
    const manaCost = fact.faces.map((f) => f.manaCost ?? "").join("");
    const hasStorm =
      fact.keywords.some((k) => k.toLowerCase() === "storm") || /\bstorm\b/i.test(fullText);
    const stormCloser =
      hasStorm &&
      /\b(?:deals?\s+\d+\s+damage|mills?\s+(?:three|\d+)\s+cards?|loses?\s+\d+\s+life|exile\s+the\s+top\s+card\s+of\s+your\s+library[^.\n]*without\s+paying)\b/i.test(
        fullText,
      );
    const altWin = /\byou\s+win\s+the\s+game\b/i.test(fullText);
    const scalableBurn =
      /\{X\}/i.test(manaCost) &&
      /\b(?:each\s+opponent|target\s+opponent|any\s+target)\b/i.test(fullText) &&
      /\b(?:deals?\s+X\s+damage|loses?\s+X\s+life)\b/i.test(fullText);
    const castDamagePayoff =
      /\bwhenever\s+you\s+cast\s+(?:an?\s+(?:instant|sorcery|noncreature|spell)|a\s+spell)\b[^.\n]*\bdeals?\s+\d+\s+damage\s+to\s+each\s+opponent\b/i.test(
        fullText,
      );
    const commanderUltCastBurst =
      fact.zone === "command" &&
      (/\bexile\s+the\s+top\s+(?:eight|\d+)\s+cards?\s+of\s+your\s+library\b[^\n]{0,120}\bwithout\s+paying\b/i.test(
        fullText,
      ) ||
        /\beach\s+player\s+exiles?\s+cards?\s+from\s+the\s+top\s+of\s+their\s+library\b[^\n]{0,180}\byou\s+may\s+cast\b[^\n]{0,120}\bwithout\s+paying\b/i.test(
          fullText,
        ));
    if (stormCloser || altWin || scalableBurn || castDamagePayoff || commanderUltCastBurst) {
      outlets.push(fact.oracleId);
    }
  }
  return [...new Set(outlets)].sort((a, b) => a.localeCompare(b));
}
