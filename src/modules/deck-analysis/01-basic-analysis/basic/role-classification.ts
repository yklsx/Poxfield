import { z } from "zod";
import { type ManaColor } from "@/lib/tier0/mana";
import { type SelectorAst } from "@/modules/data-foundation/semantics/selector-evaluator";
import { roleKind, roleSubRole, patternKind, subjectKind } from "./basic-handoff-contracts";

export const DIRECT_ROLES: Readonly<Record<string, z.infer<typeof roleKind>>> = {
  draw: "draw-selection",
  scry: "draw-selection",
  surveil: "draw-selection",
  "reveal-select": "draw-selection",
  "reveal-until": "draw-selection",
  search: "tutor",
  "add-mana": "mana-acceleration",
  "additional-land-play": "mana-acceleration",
  "cost-reduction": "mana-acceleration",
};

export const INTERACTION_OPS = new Set([
  "counter",
  "destroy",
  "exile-linked",
  "goad",
  "attack-restriction",
  "block-restriction",
  "cast-restriction",
  "draw-restriction",
  "activation-restriction",
  "phase-out",
  "sacrifice",
  "discard",
]);

export const CONTROLLER_DEFAULT_OPS = new Set([
  "add-mana",
  "additional-land-play",
  "cost-reduction",
  "search",
  "draw",
  "scry",
  "surveil",
  "reveal-select",
  "reveal-until",
]);

export const DRAW_SELECTION_OPS = new Set([
  "draw",
  "scry",
  "surveil",
  "reveal-select",
  "reveal-until",
]);
export const SELF_RESOURCE_OPS = new Set(["add-mana", "additional-land-play", "cost-reduction"]);

export function effectiveObjectPerspective(
  q: { perspective?: string; relation?: string; selection?: string },
  statement?: string,
): string | undefined {
  if (!q.perspective) return undefined;
  if (
    q.perspective === "you" &&
    (q.relation === "not-controlled-by" || q.relation === "not-owned-by")
  ) {
    return "opponent";
  }
  if (
    q.perspective === "you" &&
    q.relation === "any" &&
    (q.selection === "target" || q.selection === "up-to") &&
    statement &&
    !/\b(?:you\s+control|you\s+own|your\s+(?:graveyard|hand|library))\b/i.test(statement)
  ) {
    return "any";
  }
  return q.perspective;
}

export function inferSubject(
  operation: string,
  queries: ReadonlyArray<{
    kind: string;
    perspective?: string;
    relation?: string;
    selection?: string;
    players?: string;
  }>,
  statement: string,
): z.infer<typeof subjectKind> {
  const isControllerDefault = CONTROLLER_DEFAULT_OPS.has(operation);
  const playerVals = new Set(
    queries
      .filter((q) => q.kind === "players")
      .map((q) => q.players)
      .filter(Boolean),
  );
  const rawObjectQueries = queries.filter((q) => q.kind === "objects");
  // Ignore self-source references (e.g. "This creature deals damage to each opponent", "exile ... until Abdel leaves")
  // when non-source object queries or player queries already identify the affected targets.
  const nonSourceObjectQueries = rawObjectQueries.filter((q) => q.selection !== "source");
  const effectiveObjectQueries =
    nonSourceObjectQueries.length > 0 ||
    (playerVals.size > 0 && rawObjectQueries.every((q) => q.selection === "source"))
      ? nonSourceObjectQueries
      : rawObjectQueries;
  const objectPerspectives = new Set(
    effectiveObjectQueries
      .map((q) => effectiveObjectPerspective(q, statement))
      .filter((p): p is string => Boolean(p)),
  );

  // Symmetric draw & player-chosen draw ("You and target opponent each draw", "Target player draws 4", "Each player draws")
  // still count as draw for the controller.
  if (DRAW_SELECTION_OPS.has(operation)) {
    if (
      playerVals.has("you") ||
      playerVals.has("each-player") ||
      playerVals.has("any") ||
      playerVals.has("chosen-player") ||
      playerVals.has("target-player")
    ) {
      return "controller";
    }
    if (
      playerVals.has("opponent") ||
      playerVals.has("each-opponent") ||
      playerVals.has("target-opponent") ||
      playerVals.has("chosen-opponent") ||
      playerVals.has("target-controller")
    ) {
      return "opponent";
    }
    if (
      /\b(?:target player|each player|all players|you and (?:each|target) opponent)\b/i.test(
        statement,
      )
    ) {
      return "controller";
    }
  }

  // Mana/ramp/cost-reduction: do not downgrade to "opponent"/"any" merely because a color source or count clause
  // mentions an opponent (e.g. Fellwar Stone "a land an opponent controls could produce",
  // Jeska's Will "Add {R} for each card in target opponent's hand").
  if (SELF_RESOURCE_OPS.has(operation)) {
    const oppGetsBenefit =
      /\b(?:its controller|that player|target opponent|each opponent|opponents?)\s+(?:adds?|creates?|may play|casts?|gets?)\b/i.test(
        statement,
      ) || /\b(?:an|each|target)\s+opponent['’]s\s+mana\s+pool\b/i.test(statement);
    if (oppGetsBenefit) return "opponent";
    if (
      playerVals.has("each-player") &&
      /\beach\s+player\s+(?:adds?|may\s+play|casts?)\b/i.test(statement)
    )
      return "any";
    return "controller";
  }

  if (operation === "search") {
    if (
      /\b(?:its|that permanent['’]s)\s+controller\s+may\s+search\b/i.test(statement) ||
      objectPerspectives.has("target-controller") ||
      objectPerspectives.has("opponent") ||
      objectPerspectives.has("each-opponent")
    ) {
      return "opponent";
    }
    if (
      objectPerspectives.has("chosen-player") ||
      playerVals.has("each-player") ||
      playerVals.has("any")
    ) {
      return "any";
    }
    if (playerVals.has("you") || objectPerspectives.has("you")) return "controller";
    return "controller";
  }

  // Non-controller-default operations (interaction, move-zone, etc.): inspect both player queries and relation-adjusted object perspectives.
  const vals = new Set([...playerVals, ...objectPerspectives]);
  const opp =
    vals.has("opponent") ||
    vals.has("each-opponent") ||
    vals.has("target-opponent") ||
    vals.has("chosen-opponent") ||
    vals.has("target-controller") ||
    vals.has("opponents-of-event-player");
  if (
    vals.has("any") ||
    vals.has("each-player") ||
    vals.has("event-player") ||
    vals.has("other-player") ||
    (opp && vals.has("you"))
  ) {
    return "any";
  }
  if (opp) return "opponent";
  if (vals.has("you")) return "controller";

  const mentionsOtherPlayer =
    /\b(?:target player|each player|all players|opponents?|its controller|that player)\b/i.test(
      statement,
    );
  const mentionsYou = /\byou\b|\byour\b/i.test(statement);
  if (mentionsOtherPlayer && !mentionsYou) return "any";
  if (isControllerDefault) return "controller";
  if (
    /\b(?:you (?:may )?(?:draw|add|search)|draw (?:a|one|x|\d+) cards?|controller draws)\b/i.test(
      statement,
    ) &&
    !mentionsOtherPlayer
  ) {
    return "controller";
  }
  return "unresolved";
}

export function extractLocationZones(
  location: { kind: string; zone?: string; zones?: readonly string[] } | null | undefined,
): string[] {
  if (!location) return [];
  if (
    (location.kind === "zone" || location.kind === "zone-or-outside-game") &&
    typeof location.zone === "string"
  ) {
    return [location.zone];
  }
  if (location.kind === "zones" && Array.isArray(location.zones)) {
    return [...location.zones];
  }
  return [];
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function stripReminderAndQuotes(text: string): string {
  let result = text;
  let prev = "";
  while (result !== prev) {
    prev = result;
    result = result.replace(/\([^()]*\)/g, " ");
  }
  return result
    .replace(/"[^"]*"/g, " ")
    .replace(/“[^”]*”/g, " ")
    .trim();
}

export function parseManaSymbolsMv(text: string): number {
  const symbols = text.match(/\{[^}]+\}/g) ?? [];
  let mv = 0;
  for (const sym of symbols) {
    const inner = sym.slice(1, -1).toUpperCase();
    if (inner === "T" || inner === "Q" || inner === "X" || inner === "Y" || inner === "Z") continue;
    if (/^\d+$/.test(inner)) {
      mv += Number(inner);
    } else if (/^2\/[WUBRG]$/.test(inner)) {
      mv += 2;
    } else {
      mv += 1;
    }
  }
  return mv;
}

export function parseSagaEarliestChapter(sourceLineText: string): number | null {
  const m = sourceLineText.trim().match(/^([IVX]+)(?:,\s*[IVX]+)*\s*[—–-]/i);
  if (!m) return null;
  const roman = m[1].toUpperCase();
  const map: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6 };
  return map[roman] ?? null;
}

export function parseSpreeModeExtraMv(sourceLineText: string): number {
  const m = stripReminderAndQuotes(sourceLineText)
    .trim()
    .match(/^\+\s*((?:\{[^}]+\})+)\s*[—–-]/);
  if (!m) return 0;
  return parseManaSymbolsMv(m[1]);
}

export function estimateOneShotDrawCount(statement: string, sourceLineText: string): number {
  const combined = `${statement} ${sourceLineText}`;
  const m = combined.match(
    /\bdraws?\s+(two|three|four|five|six|seven|eight|nine|ten|\d+)\s+cards?\b/i,
  );
  if (m) {
    const raw = m[1].toLowerCase();
    const words: Record<string, number> = {
      two: 2,
      three: 3,
      four: 4,
      five: 5,
      six: 6,
      seven: 7,
      eight: 8,
      nine: 9,
      ten: 10,
    };
    return words[raw] ?? Math.max(1, Number(raw) || 1);
  }
  if (/\bdraws?\s+cards?\s+equal\s+to\b|\bdraws?\s+X\s+cards?\b/i.test(combined)) return 2;
  return 1;
}

export function extractActivationManaCost(sourceLineText: string): number {
  const cleaned = stripReminderAndQuotes(sourceLineText);
  const colonIdx = cleaned.indexOf(":");
  if (colonIdx >= 0) {
    return parseManaSymbolsMv(cleaned.slice(0, colonIdx));
  }
  // Cycling / Channel / Transmute / Encore without expanded colon outside reminder text
  const kwCost =
    /^(?:(?:Basic\s+land|[A-Za-z]*)cycling|Channel|Transmute|Encore|Unearth)\s*[—–-]?\s*([^\n.(]+)/i.exec(
      cleaned,
    );
  return kwCost?.[1] ? parseManaSymbolsMv(kwCost[1]) : 0;
}

export function isSelfOnlyCostReduction(
  statement: string,
  queries: ReadonlyArray<{ kind: string; selection?: string }>,
): boolean {
  return (
    /\bthis (?:spell|ability) costs?\b|\bcast this spell\b|\bactivate this ability\b|\bundaunted\b/i.test(
      statement,
    ) || queries.some((q) => q.kind === "objects" && q.selection === "source")
  );
}

export function isSelfOnlySacrifice(
  statement: string,
  queries: ReadonlyArray<{ kind: string; selection?: string; objects?: unknown }>,
): boolean {
  if (/\bsacrifice (?:this|~|it)\b/i.test(statement)) return true;
  if (queries.length === 0) return false;
  return queries.every((q) => {
    if (q.kind !== "objects") return false;
    if (q.selection === "source") return true;
    const ast = q.objects as SelectorAst | undefined;
    return Boolean(
      ast?.anyOf.every((b) =>
        b.allOf.some((p) => p.kind === "source-relation" && p.value === "source"),
      ),
    );
  });
}

export function queryRefersToSource(
  q: { kind: string; selection?: string; objects?: unknown } | undefined,
): boolean {
  if (!q || q.kind !== "objects") return false;
  if (q.selection === "source") return true;
  const ast = q.objects as SelectorAst | undefined;
  return Boolean(
    ast?.anyOf.every((b) =>
      b.allOf.some((p) => p.kind === "source-relation" && p.value === "source"),
    ),
  );
}

export function abilityConsumesSelf(
  ability: {
    kind: string;
    costs?: ReadonlyArray<{ kind?: string; queryKey?: string }>;
    queries?: ReadonlyArray<{
      queryKey?: string;
      kind: string;
      selection?: string;
      objects?: unknown;
    }>;
  },
  sourceLineText: string,
  cardName: string,
): boolean {
  if (ability.kind !== "activated") return false;
  const costs = ability.costs ?? [];
  const queries = ability.queries ?? [];
  for (const c of costs) {
    if (c.kind === "sacrifice-source" || c.kind === "exile-source") return true;
    if (c.kind === "sacrifice" || c.kind === "exile" || c.kind === "discard") {
      if (c.queryKey) {
        const q = queries.find((cand) => cand.queryKey === c.queryKey);
        if (queryRefersToSource(q)) return true;
      }
    }
  }
  const cleaned = stripReminderAndQuotes(sourceLineText);
  if (
    /^(?:(?:Basic\s+land|[A-Za-z]*)cycling|Channel|Transmute|Encore|Unearth|Embalm|Eternalize)\b/i.test(
      cleaned,
    )
  ) {
    return true;
  }
  const colonIdx = cleaned.indexOf(":");
  const costText = colonIdx >= 0 ? cleaned.slice(0, colonIdx) : cleaned;
  const selfNameRx =
    cardName.length > 0
      ? new RegExp(`\\b(?:sacrifice|discard|exile)\\s+${escapeRegExp(cardName)}\\b`, "i")
      : null;
  return (
    /\b(?:sacrifice|discard|exile)\s+(?:this(?:\s+(?:card|creature|artifact|enchantment|land|permanent|planeswalker|spell))?|it|~)\b/i.test(
      costText,
    ) || Boolean(selfNameRx?.test(costText))
  );
}

export function abilityReturnsSelfToHand(
  ability: {
    costs?: ReadonlyArray<{ kind?: string; queryKey?: string }>;
    queries?: ReadonlyArray<{
      queryKey?: string;
      kind: string;
      selection?: string;
      objects?: unknown;
    }>;
  },
  sourceLineText: string,
  cardName: string,
): boolean {
  const costs = ability.costs ?? [];
  const queries = ability.queries ?? [];
  for (const c of costs) {
    if (c.kind === "return-to-hand") {
      if (!c.queryKey) return true;
      const q = queries.find((cand) => cand.queryKey === c.queryKey);
      if (queryRefersToSource(q)) return true;
    }
  }
  const cleaned = stripReminderAndQuotes(sourceLineText);
  const colonIdx = cleaned.indexOf(":");
  const costText = colonIdx >= 0 ? cleaned.slice(0, colonIdx) : cleaned;
  const selfNameRx =
    cardName.length > 0
      ? new RegExp(`\\breturn\\s+${escapeRegExp(cardName)}\\s+to\\s+its\\s+owner`, "i")
      : null;
  return (
    /\breturn\s+(?:this(?:\s+(?:land|permanent|creature|artifact|enchantment))?|it|~)\s+to\s+its\s+owner['’]s\s+hand\b/i.test(
      costText,
    ) || Boolean(selfNameRx?.test(costText))
  );
}

export function isOneShotSelfEtbAbility(
  ability: {
    kind: string;
    events?: ReadonlyArray<{ kind: string; statement: string; queryKeys: readonly string[] }>;
    queries?: ReadonlyArray<{
      queryKey: string;
      kind: string;
      selection?: string;
      qualifier?: string | null;
      objects?: unknown;
    }>;
  },
  cardName: string,
): boolean {
  if (ability.kind !== "triggered" || !ability.events || ability.events.length === 0) return false;
  return ability.events.every((event) => {
    if (event.kind !== "zone-change" || !/\benters?\b/i.test(event.statement)) return false;
    const triggerHead = event.statement.split(/[,.]/)[0] ?? event.statement;
    if (/\bwhenever\b|\banother\b|\bother\b/i.test(triggerHead)) return false;
    const eventQueries = (ability.queries ?? []).filter(
      (q) => event.queryKeys.includes(q.queryKey) && q.kind === "objects",
    );
    if (
      eventQueries.length > 0 &&
      eventQueries.every((q) => {
        if (q.selection === "source") return true;
        if (
          q.qualifier &&
          /\bthis\s+(?:source|land|permanent|creature|artifact|enchantment|planeswalker|card)\s+enters\b/i.test(
            q.qualifier,
          )
        )
          return true;
        const ast = q.objects as SelectorAst | undefined;
        return Boolean(
          ast?.anyOf.every((b) =>
            b.allOf.some((p) => p.kind === "source-relation" && p.value === "source"),
          ),
        );
      })
    ) {
      return true;
    }
    const lowerHead = triggerHead.trim().toLowerCase();
    const lowerName = cardName.toLowerCase();
    return (
      /^(?:when\s+)?(?:this(?:\s+(?:source|land|permanent|creature|artifact|enchantment|planeswalker|card))?|~|it)\s+enters?\b/i.test(
        lowerHead,
      ) ||
      (lowerName.length > 0 &&
        (lowerHead.includes(`when ${lowerName} enters`) ||
          lowerHead.startsWith(`${lowerName} enters`)))
    );
  });
}

export function isOneShotTriggeredOrLimitedAbility(
  ability: {
    kind: string;
    events?: ReadonlyArray<{ kind: string; statement: string; queryKeys: readonly string[] }>;
    queries?: ReadonlyArray<{
      queryKey: string;
      kind: string;
      selection?: string;
      qualifier?: string | null;
      objects?: unknown;
    }>;
  },
  cardName: string,
  faceSubtypes: readonly string[],
  sourceLineText: string,
  frontOracleText = "",
): boolean {
  if (isOneShotSelfEtbAbility(ability, cardName)) return true;
  // Saga chapter abilities are bounded one-shot steps (I -> II -> III -> sacrifice), not repeatable engines.
  if (ability.events?.some((e) => e.kind === "chapter-reached")) return true;
  if (
    faceSubtypes.includes("Saga") &&
    ability.kind === "triggered" &&
    /^[IVX]+(?:,\s*[IVX]+)*\s+—/.test(sourceLineText.trim())
  ) {
    return true;
  }
  // Self dies / leaves-battlefield trigger ("When this creature dies, ...") is one-shot per permanence, not a repeatable engine.
  if (ability.kind === "triggered") {
    const trimmedLine = sourceLineText.trim();
    const shortName = cardName.split("//")[0].trim();
    if (
      /^When\s+(?:this(?:\s+(?:creature|permanent|artifact|enchantment|planeswalker|land))?|it|~)\s+(?:dies|leaves\s+the\s+battlefield)\b/i.test(
        trimmedLine,
      ) ||
      (shortName.length > 0 &&
        new RegExp(
          `^When\\s+${escapeRegExp(shortName)}\\s+(?:dies|leaves\\s+the\\s+battlefield)\\b`,
          "i",
        ).test(trimmedLine))
    ) {
      return true;
    }
  }
  // Self spell-cast trigger ("When you cast this spell, ...") is one-shot per cast.
  if (ability.kind === "triggered") {
    if (/^When\s+you\s+cast\s+this\s+spell\b/i.test(sourceLineText.trim())) return true;
    if (
      ability.events &&
      ability.events.length > 0 &&
      ability.events.every((e) => {
        if (e.kind !== "spell-cast") return false;
        const eq = (ability.queries ?? []).filter(
          (q) => e.queryKeys.includes(q.queryKey) && q.kind === "objects",
        );
        return eq.length > 0 && eq.every((q) => queryRefersToSource(q));
      })
    ) {
      return true;
    }
  }
  // Room single-door unlock trigger ("When you unlock this door" / "When you unlock the <Name> door") is one-shot
  // (unlike repeatable "Whenever you unlock a door" or "Whenever you fully unlock a Room").
  if (
    ability.kind === "triggered" &&
    (/^When\s+you\s+unlock\s+(?:this\s+door|the\s+[^.,\n]+\s+door)\b/i.test(
      sourceLineText.trim(),
    ) ||
      Boolean(
        ability.events &&
        ability.events.length > 0 &&
        ability.events.every(
          (e) =>
            e.kind === "rule-event" &&
            /\bunlock\b/i.test(e.statement) &&
            !/\bwhenever\b|\bfully\s+unlock\b|\banother\b/i.test(e.statement) &&
            /\b(?:this\s+door|door\s+of\s+this\s+room|the\s+[^.,\n]+\s+door)\b/i.test(e.statement),
        ),
      ))
  ) {
    return true;
  }
  // Exhaust / "Activate only once" / modal once-per-game ("choose one that hasn't been chosen") are one-shot per mode.
  if (
    (ability.kind === "activated" &&
      (/^Exhaust\s*[—–-]/i.test(sourceLineText.trim()) ||
        /\bactivate\s+(?:this\s+ability|each\s+exhaust\s+ability)\s+only\s+once\b|\bonly\s+once\s+per\s+game\b/i.test(
          sourceLineText,
        ))) ||
    /\bchoose\s+(?:one|two)\s+that\s+hasn['’]t\s+been\s+chosen\b|\bonly\s+once\s+each\s+game\b/i.test(
      `${sourceLineText}\n${frontOracleText}`,
    )
  ) {
    return true;
  }
  return false;
}

export function isBigManaNonBounceLand(statement: string, frontOracleText: string): boolean {
  if (/\breturn a land you control to its owner['’]s hand\b/i.test(frontOracleText)) return false;
  return /\bfor each\b|\badd \{[WUBRGC]\}\{[WUBRGC]\}\{[WUBRGC]\}\b|\badd three mana\b/i.test(
    statement,
  );
}

export const BOARD_WIPE_RX =
  /(?<!\bfor\s+)\b(?:all|each|every)\s+(?:other\s+)?(?:(?:non[a-z]+|tapped|untapped|attacking|blocking|multicolored|monocolored|enchanted|equipped|modified|legendary|token|nontoken|basic|nonbasic|artifact|enchantment|creature)\s+)*(?:creatures?|permanents?|artifacts?|enchantments?|lands?|planeswalkers?)\b/i;

export function isSelfOnlyUncounterable(
  statement: string,
  queries: ReadonlyArray<{ kind: string; selection?: string; objects?: unknown }>,
): boolean {
  if (/\bthis\s+(?:spell|ability|card)\s+can(?:not|'t)\s+be\s+countered\b/i.test(statement))
    return true;
  if (queries.length === 0)
    return (
      /\bcan(?:not|'t)\s+be\s+countered\b/i.test(statement) &&
      !/\b(?:spells?|creatures?|enchantments?|abilities)\s+you\s+control\b|\bother\b|\bnext\s+spell\b|\btarget\b/i.test(
        statement,
      )
    );
  return queries.every((q) => queryRefersToSource(q));
}

export function classifyRoleV2(
  operation: string,
  subject: z.infer<typeof subjectKind>,
  statement: string,
  zones: readonly string[],
  placements?: ReadonlyArray<{ to?: string }>,
  context?: {
    isLand: boolean;
    frontOracleText: string;
    isSelfCostRed: boolean;
    isSelfSac: boolean;
    isOneShotSelfEtb: boolean;
    abilityHasSearch: boolean;
    isPureBasicOrTypedLandSearch: boolean;
    tutorSubRole: "nonland-tutor" | "utility-land-tutor" | "entomb-tutor" | null;
    isSelfUncounterable: boolean;
    isZeroNetMana: boolean;
    abilityHasDraw?: boolean;
    cardHasCopyOrCastFromLinked?: boolean;
    isTriggeredCastCounter?: boolean;
    isWardOrSelfTargetCounter?: boolean;
    isFlashGrant?: boolean;
    isOpponentLibraryCast?: boolean;
    isRoomOrSplitRuleCastPermission?: boolean;
    abilityExilesOwnLibrary?: boolean;
    isSelfOnlyProtection?: boolean;
    isSelfOnlyGraveyardOrExileReuse?: boolean;
    isTopOfOwnLibraryPlay?: boolean;
    isSpellCopyRedirect?: boolean;
    sourceLineText?: string;
    abilityExilesThenReturns?: boolean;
    isSelfOnlyRestriction?: boolean;
    hasNonSourceCreatureOrPermTarget?: boolean;
    isSelfOnlyControlChange?: boolean;
    abilityDeploysTopdeckOnlyToBattlefield?: boolean;
    hasAllObjectSelection?: boolean;
    isSelfSourceCastPermission?: boolean;
  },
): Array<{ role: z.infer<typeof roleKind>; subRole: z.infer<typeof roleSubRole> | null }> {
  if (operation === "cost-reduction" && context?.isSelfCostRed) return [];
  if (operation === "sacrifice" && context?.isSelfSac) return [];
  if (operation === "add-mana" && context?.isZeroNetMana) return [];
  if (
    operation === "add-mana" &&
    context?.isLand &&
    !isBigManaNonBounceLand(statement, context.frontOracleText)
  ) {
    return [];
  }
  // One-shot land ETB scry/surveil (e.g., Temples, surveil lands) are mana-base smoothing, not draw-selection slots.
  if (
    context?.isLand &&
    context.isOneShotSelfEtb &&
    (operation === "scry" || operation === "surveil" || operation === "reveal-select")
  ) {
    return [];
  }
  // Reveal-select paired with a library search in the same ability is legality reveal ("reveal it, put it into your hand"), not card selection.
  if (operation === "reveal-select" && context?.abilityHasSearch) {
    return [];
  }
  // Pure basic / basic-land-subtype search (Rampant Growth, Farseek, Kodama's Reach, Polluted Delta, Krosan Verge)
  // is mana ramp or mana fixing, not a true tutor slot.
  if (operation === "search" && context?.isPureBasicOrTypedLandSearch) {
    return [];
  }
  // Self-library exile-until abilities:
  // - Named-card / free-choice exile tutors (Demonic Consultation / Tainted Pact) are tutors (`reveal-until`).
  // - Random polymorph / cascade / mutate top-deck exiles (Illuna, Auspicious Starrix, Discover, Cascade) are NOT tutors AND NOT graveyard/exile recursion.
  if (
    (operation === "reveal-until" || operation === "exile-linked" || operation === "move-zone") &&
    subject !== "opponent" &&
    /\bexile\b[^.\n]*\byour library\b|\byour library\b[^.\n]*\bexile\b|\bname a card\b/i.test(
      `${statement} ${context?.frontOracleText ?? ""}`,
    ) &&
    zones.every((z) => z === "library" || z === "exile" || z === "hand" || z === "battlefield")
  ) {
    const isNamedCardTutor =
      /\b(?:name\s+a\s+card|choose\s+a\s+card\s+name|with\s+the\s+same\s+name\s+as\s+a\s+card|two\s+cards\s+with\s+the\s+same\s+name)\b/i.test(
        `${statement} ${context?.frontOracleText ?? ""}`,
      );
    if (operation === "reveal-until" && isNamedCardTutor) {
      return [{ role: "tutor", subRole: "nonland-tutor" }];
    }
    return [];
  }

  const direct = DIRECT_ROLES[operation];
  if (direct) {
    if (subject === "opponent") return [];
    if (direct === "draw-selection") {
      // Reveal-until / reveal-select that strictly puts revealed lands/creatures/permanents onto the battlefield
      // and bottoms the rest (Open the Way, Skyserpent Seeker, Clifftop Lookout, Aurora Awakener, Ojer Kaslem,
      // Raph & Mikey) is ramp or cheat-into-play — NOT card draw / selection.
      if (
        (operation === "reveal-until" || operation === "reveal-select") &&
        context?.abilityDeploysTopdeckOnlyToBattlefield
      ) {
        return [];
      }
      return [
        {
          role: "draw-selection",
          subRole: operation === "draw" ? "card-advantage" : "card-selection",
        },
      ];
    }
    if (direct === "tutor") {
      return [{ role: "tutor", subRole: context?.tutorSubRole ?? "nonland-tutor" }];
    }
    return [{ role: direct, subRole: null }];
  }

  if (operation === "move-zone") {
    const dests = new Set(placements?.map((p) => p.to).filter(Boolean) ?? []);
    if (/\b(?:to|into) (?:your|its owner['’]s) hand\b/i.test(statement)) dests.add("hand");
    if (/\b(?:to|onto) the battlefield\b/i.test(statement)) dests.add("battlefield");
    if (
      /\bon top of (?:your|its owner['’]s) library\b|\binto (?:its owner['’]s|their owners?['’]) librar(?:y|ies)\b/i.test(
        statement,
      )
    )
      dests.add("library");
    if (/\bexile\b/i.test(statement) && !/\bfrom exile\b/i.test(statement)) dests.add("exile");
    if (/\binto (?:your|its owner['’]s|a) graveyard\b/i.test(statement)) dests.add("graveyard");

    const returnsToOwnControl =
      subject === "controller" ||
      /\bonto\s+the\s+battlefield\s+under\s+your\s+control\b/i.test(statement);
    if (
      returnsToOwnControl &&
      (zones.includes("graveyard") || zones.includes("exile")) &&
      (dests.has("hand") || dests.has("battlefield") || dests.has("library"))
    ) {
      // Same-ability exile-then-return (Cloudshift, Ephemerate, Scroll Rack) is blink or library filtering, not recursion.
      if (context?.abilityExilesThenReturns && !zones.includes("graveyard")) return [];
      // Pure wish/exile-only recovery ("from outside the game or in exile", e.g. Karn -2) without graveyard is not GY recursion.
      if (!zones.includes("graveyard") && /\boutside\s+the\s+game\b/i.test(statement)) return [];
      // Strictly reserve recursion for cards that recover OTHER cards from graveyard/exile (exclude self-only return/plot).
      if (context?.isSelfOnlyGraveyardOrExileReuse) return [];
      return [{ role: "recursion", subRole: null }];
    }
    if (subject === "opponent" || subject === "any") {
      const onlyDeploysToBattlefield =
        dests.has("battlefield") &&
        !dests.has("exile") &&
        !dests.has("graveyard") &&
        !dests.has("hand") &&
        !dests.has("library");
      // Moving cards strictly onto the battlefield (e.g. Dack Fayden, Enduring Courage, Oath of Druids, Polymorph)
      // is deployment or reanimation — never spot removal and never graveyard hate.
      if (onlyDeploysToBattlefield) return [];
      // Death-to-exile replacement clauses (e.g. Ravenloft Adventurer: "Exile that creature instead of putting it into its owner's graveyard")
      // are graveyard hate, NEVER battlefield spot removal.
      if (
        /\binstead\s+of\s+putting\s+(?:it|that\s+(?:card|creature))\s+into\s+[^.\n]*graveyard\b|\bwould\s+die[^.\n]*\bexile\b/i.test(
          statement,
        )
      ) {
        return [{ role: "interaction", subRole: "graveyard-hate" }];
      }
      if (zones.includes("graveyard")) {
        // Returning a card from a graveyard to battlefield or hand is recursion/reanimation, not graveyard hate.
        if (
          (dests.has("battlefield") || dests.has("hand")) &&
          !dests.has("exile") &&
          !dests.has("library")
        ) {
          return [];
        }
        return [{ role: "interaction", subRole: "graveyard-hate" }];
      }
      if (zones.includes("stack") && !zones.includes("battlefield")) {
        // Removing/bouncing/exiling a spell on the stack (Reprieve, Aven Interrupter, Mindbreak Trap,
        // Summary Dismissal, Unsubstantiate, Delay) is stack countermagic, not battlefield spot removal.
        return [{ role: "interaction", subRole: "counterspell" }];
      }
      if (zones.some((z) => z === "stack" || z === "battlefield")) {
        const wipe = BOARD_WIPE_RX.test(statement);
        return [{ role: "interaction", subRole: wipe ? "board-wipe" : "single-removal" }];
      }
    }
    return [];
  }

  if (operation === "copy-token" && zones.includes("graveyard") && subject !== "opponent") {
    return [{ role: "recursion", subRole: null }];
  }

  // Impulse card advantage & top-of-library play/cast advantage (e.g. Reckless Impulse, Jeska's Will,
  // Charred Foyer, Painter's Studio, Greenhouse // Rickety Gazebo, Future Sight, Bolas's Citadel).
  // Strictly exclude flash grants (Necromancy: "You may cast this spell as though it had flash") and self-only cast permissions.
  if (
    (operation === "play-permission" || operation === "cast-permission") &&
    (context?.abilityExilesOwnLibrary || context?.isTopOfOwnLibraryPlay) &&
    !context?.isFlashGrant &&
    !context?.isSelfSourceCastPermission &&
    !context?.isOpponentLibraryCast &&
    !context?.isRoomOrSplitRuleCastPermission &&
    subject !== "opponent"
  ) {
    return [{ role: "draw-selection", subRole: "card-advantage" }];
  }

  if (
    operation === "cast-permission" &&
    zones.some((z) => z === "graveyard" || z === "exile") &&
    subject === "controller"
  ) {
    // Flash-grant spells, opponent-library theft (Ragavan), split/Room casting reminder rules (CR 709.3a),
    // and self-only exile/graveyard reuse (Plot, Foretell, Suspend, self-Flashback like Strike It Rich / Lava Dart)
    // are NOT graveyard/exile recursion engines.
    if (
      context?.isFlashGrant ||
      context?.isOpponentLibraryCast ||
      context?.isRoomOrSplitRuleCastPermission ||
      context?.isSelfOnlyGraveyardOrExileReuse
    )
      return [];
    return [{ role: "recursion", subRole: null }];
  }

  // Graveyard-hate & stax replacement effects (e.g. Leyline of the Void, Rest in Peace, Dauthi Voidwalker,
  // Ravenloft Adventurer, Damping Sphere mana restriction, Blind Obedience opponent tap lock).
  // Strictly exclude self-only flashback/escape exile replacements ("into your graveyard").
  if (operation === "replacement-effect") {
    if (
      /\bwould\s+be\s+put\s+into\s+(?:a|an\s+opponent['’]s|any)\s+graveyard\b[^.\n]*\bexile\s+(?:it|that\s+card)\s+instead\b/i.test(
        statement,
      ) ||
      /\b(?:would\s+die|replace\s+the\s+event\s+of\s+[^.\n]*dying)\b[^.\n]*\bexile\b/i.test(
        `${statement} ${context?.sourceLineText ?? ""}`,
      )
    ) {
      return [{ role: "interaction", subRole: "graveyard-hate" }];
    }
    if (
      /\bproduces?\s+\{C\}\s+instead\b/i.test(statement) ||
      /\b(?:creatures?|artifacts?|lands?|permanents?)\s+your\s+opponents\s+control\s+enter\s+tapped\b/i.test(
        statement,
      )
    ) {
      return [{ role: "interaction", subRole: "stax-lock" }];
    }
  }

  // Spell & ability taxing effects (e.g. Damping Sphere, Defense Grid, Disruptor Flute, Paladin Class, Thalia,
  // Sphere of Resistance), strictly excluding self-only additional casting costs ("As an additional cost to cast this spell").
  if (
    operation === "additional-cost" &&
    !/\bas\s+an\s+additional\s+cost\s+to\s+cast\s+this\s+spell\b|\bthis\s+spell\s+costs?\b/i.test(
      statement,
    ) &&
    /\bcost(?:s)?\s+(?:an\s+additional\s+)?\{[^}]+\}\s+more\b|\bcost(?:s)?\s+\{[^}]+\}\s+more\s+to\s+(?:cast|activate)\b/i.test(
      statement,
    )
  ) {
    return [{ role: "interaction", subRole: "stax-lock" }];
  }

  // Continuous stax/lock rule modifications (e.g. Karn the Great Creator, Pithing Needle, Trinisphere,
  // Winter Orb, Drannith Magistrate, Grafdigger's Cage, Torpor Orb, Aven Mindcensor).
  // Explicitly excludes life-gain prevention ("Players can't gain life", e.g. Sunspine Lynx -> group-slug).
  if (operation === "continuous-rule-modification") {
    if (
      /\bactivated\s+abilities\b[^.\n]*\bcan['’]t\s+be\s+activated\b/i.test(statement) ||
      /\bcosts?\s+(?:at\s+least\s+)?three\s+mana\s+to\s+cast\b/i.test(statement) ||
      /\b(?:players?|opponents?)\s+can['’]t\s+search\s+librar(?:y|ies)\b/i.test(statement) ||
      /\b(?:don['’]t|doesn['’]t)\s+untap\s+during\s+(?:their|its)\s+controllers?['’]?\s+untap\s+steps?\b/i.test(
        statement,
      ) ||
      /\bcan['’]t\s+untap\s+more\s+than\b/i.test(statement) ||
      /\b(?:opponents?|players?)\s+can['’]t\s+cast\b/i.test(statement) ||
      /\bcan['’]t\s+enter\s+the\s+battlefield\s+from\s+(?:graveyards?|librar(?:y|ies))\b/i.test(
        statement,
      ) ||
      /\bdon['’]t\s+cause\s+abilities\s+to\s+trigger\b/i.test(statement)
    ) {
      return [{ role: "interaction", subRole: "stax-lock" }];
    }
  }

  // Neutralization / transformation removal Auras (Imprisoned in the Moon, Amphibian Downpour, Darksteel Mutation,
  // Song of the Dryads, Kenrith's Transformation, Oubliette) strip all abilities from an opponent's permanent.
  if (
    operation === "change-characteristics" &&
    (subject === "opponent" || subject === "any") &&
    /\blose(?:s)?\s+all\s+(?:other\s+)?(?:card\s+types\s+and\s+)?abilities\b/i.test(statement)
  ) {
    return [{ role: "interaction", subRole: "single-removal" }];
  }

  // Controller-targeted phasing protection (Clever Concealment, Teferi's Protection, March of Swirling Mist).
  if (operation === "phase-out" && subject === "controller" && !context?.isSelfOnlyProtection) {
    return [{ role: "interaction", subRole: "protection" }];
  }

  // Protective grants — strictly exclude anti-protection removal ("opponents' permanents lose hexproof and indestructible",
  // e.g. Shadowspear, Shay Cormac, Detection Tower).
  if (
    (operation === "uncounterable" && !context?.isSelfUncounterable) ||
    ((operation === "grant-keyword" || operation === "change-characteristics") &&
      subject !== "opponent" &&
      !context?.isSelfOnlyProtection &&
      !/\blose(?:s)?\b[^.\n]*\b(?:hexproof|indestructible|shroud|protection|ward)\b/i.test(
        statement,
      ) &&
      /\b(?:hexproof|indestructible|shroud|protection\s+from)\b/i.test(statement))
  ) {
    return [{ role: "interaction", subRole: "protection" }];
  }

  // Stack target redirection (e.g. Deflecting Swat, Bolt Bend, Redirect Lightning, Untimely Malfunction, Return the Favor, Spellskite).
  // Strictly exclude spell-copy abilities that only "choose new targets for the copy" (e.g. Reiterate, Storm copies).
  if (
    (operation === "choice" || operation === "change-target") &&
    !context?.isSpellCopyRedirect &&
    /\b(?:choose\s+new\s+targets?|change\s+(?:a\s+|the\s+)?(?:single\s+)?target)\b/i.test(
      statement,
    ) &&
    (zones.includes("stack") || /\b(?:spell|ability)\b/i.test(statement))
  ) {
    return [{ role: "interaction", subRole: "protection" }];
  }

  // Negative P/T removal must actually reduce toughness (exclude `-1/-0` on Animate Dead!).
  if (
    operation === "modify-power-toughness" &&
    /(?:-\d+\/-[1-9]\d*|-X\/-X|\+\d+\/-[1-9]\d*)/i.test(statement) &&
    (subject === "opponent" || subject === "any")
  ) {
    const wipe = BOARD_WIPE_RX.test(statement) || Boolean(context?.hasAllObjectSelection);
    return [{ role: "interaction", subRole: wipe ? "board-wipe" : "single-removal" }];
  }

  if (
    (operation === "damage" || operation === "deal-damage") &&
    (subject === "opponent" || subject === "any")
  ) {
    if (
      /\beach creature\b|\ball creatures\b|\beach nonland permanent\b|\beach creature and each planeswalker\b/i.test(
        statement,
      )
    ) {
      return [{ role: "interaction", subRole: "board-wipe" }];
    }
    // Exclude blocker-only combat-trick damage (e.g. Tinder Wall: "deals 2 damage to target creature it's blocking").
    if (/\btarget\s+creature\s+it['’]s\s+blocking\b/i.test(statement)) {
      return [];
    }
    // Damage removal must actually be able to target/damage a creature, planeswalker, battle, or any target —
    // never match "This creature deals damage to each opponent" (Fanatic of Mogis) or player-only burn (Combustible Gearhulk).
    const damagesCreatureOrPermanent =
      Boolean(context?.hasNonSourceCreatureOrPermTarget) ||
      /\bdamage\s+(?:(?:equal\s+to\s+[^.\n]+?\s+)?to|divided\s+as\s+you\s+choose\s+among)\s+[^.\n]*\b(?:creature|planeswalker|battle|any\s+target)\b/i.test(
        statement,
      );
    if (damagesCreatureOrPermanent) {
      return [{ role: "interaction", subRole: "single-removal" }];
    }
  }

  // Reflexive / delayed removal triggers (e.g. Grist, the Hunger Tide -2: "When you sacrifice a creature this way, destroy target creature or planeswalker").
  if (
    operation === "delayed-trigger" &&
    (subject === "opponent" || subject === "any") &&
    /\b(?:destroy|exile)\s+(?:up\s+to\s+\w+\s+)?target\s+(?:creature|planeswalker|artifact|enchantment|permanent|nonland\s+permanent)\b/i.test(
      statement,
    )
  ) {
    return [{ role: "interaction", subRole: "single-removal" }];
  }

  // Permanent/temporary theft & control-exchange effects (e.g. Domineering Will, Volatile Stormdrake,
  // Control Magic), strictly excluding donate/pass-around gifts where an opponent gains control (Dack Fayden,
  // Alexios, Slicer, Harmless Offering, Zedruu).
  if (operation === "change-control" && (subject === "opponent" || subject === "any")) {
    const opponentGainsControl =
      /\b(?:an\s+opponent|target\s+opponent|each\s+(?:chosen\s+)?opponent|chosen\s+opponent|that\s+player)\s+gains?\s+control\b/i.test(
        statement,
      );
    const controllerStealsOrExchanges = /\byou\s+gain\s+control\b|\bexchange\s+control\b/i.test(
      statement,
    );
    if (
      !context?.isSelfOnlyControlChange &&
      (!opponentGainsControl || controllerStealsOrExchanges)
    ) {
      return [{ role: "interaction", subRole: "theft-control" }];
    }
  }

  if (INTERACTION_OPS.has(operation) && (subject === "opponent" || subject === "any")) {
    if (operation === "counter") {
      // Ward / self-targeted triggered counter ("Whenever this permanent becomes the target... counter unless pays {N}")
      // is innate self-protection, NOT a counterspell or global stax lock.
      if (context?.isWardOrSelfTargetCounter) return [];
      return context?.isTriggeredCastCounter
        ? [{ role: "interaction", subRole: "stax-lock" }]
        : [{ role: "interaction", subRole: "counterspell" }];
    }
    if (operation === "goad") {
      // Goad is tracked distinctly as `goad-control` in RoleTaxonomyV3, not as a Stax/Tax/Cast Lock piece.
      return [];
    }
    if (
      operation === "attack-restriction" ||
      operation === "block-restriction" ||
      operation === "cast-restriction" ||
      operation === "draw-restriction" ||
      operation === "activation-restriction"
    ) {
      // Self-only restrictions (e.g. Alexios "can't attack its owner", Juggernaut, Slicer) are NOT stax locks.
      if (context?.isSelfOnlyRestriction) return [];
      // Offensive evasion grants ("can't be blocked" / "cannot be blocked", e.g. The Black Gate, Midnight Pathlighter)
      // are combat evasion, NEVER stax/lock pieces.
      if (/\bcan(?:not|'t)\s+be\s+blocked\b/i.test(statement)) {
        return [];
      }
      // Offensive own-token / self forced-attack clauses (Encore, Myriad, Decayed, Blitz:
      // "Each token copy attacks that opponent this turn if able") are NOT defensive stax locks.
      if (
        operation === "attack-restriction" &&
        (/\b(?:token|copy|copies|this\s+creature|it)\b[^.\n]*\battacks?\b[^.\n]*\bif\s+able\b/i.test(
          statement,
        ) ||
          /^(?:encore|myriad)\b/i.test(context?.sourceLineText?.trim() ?? ""))
      ) {
        return [];
      }
      // Combat-trick / lure blocking requirements ("blocks ... this turn/combat if able", e.g. Domineering Will, Fighter Class)
      // are NOT persistent stax/lock pieces.
      if (
        operation === "block-restriction" &&
        /\bblocks?\b[^.\n]*\bthis\s+(?:turn|combat)\s+if\s+able\b/i.test(statement) &&
        !/\bcan['’]t\s+block\b|\bunless\b/i.test(statement)
      ) {
        return [];
      }
      return [{ role: "interaction", subRole: "stax-lock" }];
    }
    if (operation === "discard") {
      // Symmetrical wheel effects (discard hand + draw cards in the same ability) are card draw/wheels, not single-target removal.
      if (
        context?.abilityHasDraw ||
        /\bdiscards?\s+(?:their|all\s+cards\s+in\s+their)\s+hand\b/i.test(statement)
      ) {
        return [];
      }
      return [];
    }
    if (operation === "exile-linked") {
      if (zones.length > 0 && zones.every((z) => z === "library")) return [];
      // Self-imprint spell-copy artifacts (e.g., Spellweaver Helix) exile sorceries to copy them, not as graveyard hate.
      if (context?.cardHasCopyOrCastFromLinked) return [];
      if (zones.includes("graveyard")) return [{ role: "interaction", subRole: "graveyard-hate" }];
    }
    const massSacrificeWipe =
      operation === "sacrifice" &&
      /\beach\s+player\s+sacrifices?\s+(?:[2-9]|\d{2,}|two|three|four|five|six|seven|eight|nine|ten|thirteen|all|half)\b/i.test(
        statement,
      );
    const wipe = BOARD_WIPE_RX.test(statement) || massSacrificeWipe;
    return [{ role: "interaction", subRole: wipe ? "board-wipe" : "single-removal" }];
  }

  return [];
}

export function abilityPattern(
  ability: {
    kind: string;
    costs?: ReadonlyArray<{ kind?: string; queryKey?: string }>;
    queries?: ReadonlyArray<{
      queryKey?: string;
      kind: string;
      selection?: string;
      objects?: unknown;
    }>;
  },
  sourceLineText: string,
  cardName: string,
): z.infer<typeof patternKind> {
  if (ability.kind !== "activated") {
    return (
      ({ spell: "per-cast", triggered: "per-trigger", static: "continuous" } as const)[
        ability.kind as "spell" | "triggered" | "static"
      ] ?? "continuous"
    );
  }
  return abilityConsumesSelf(ability, sourceLineText, cardName) ? "consumes-source" : "activation";
}

export function isRepeatableRole(
  pattern: z.infer<typeof patternKind>,
  cardTypes: readonly string[],
  isOneShot = false,
): boolean {
  if (isOneShot) return false;
  if (pattern === "per-trigger" || pattern === "activation" || pattern === "continuous")
    return true;
  if (pattern === "per-cast")
    return !cardTypes.includes("Instant") && !cardTypes.includes("Sorcery");
  return false;
}

export const BASIC_LAND_SUBTYPE_SET = new Set(["Plains", "Island", "Swamp", "Mountain", "Forest"]);
export const LAND_ONLY_SUBTYPE_SET = new Set([
  "Plains",
  "Island",
  "Swamp",
  "Mountain",
  "Forest",
  "Gate",
  "Desert",
  "Cave",
  "Lair",
  "Locus",
  "Mine",
  "Power-Plant",
  "Tower",
  "Urza's",
  "Sphere",
  "Planet",
  "Town",
]);

export function selectorOnlyBasicOrBasicSubtypes(ast: SelectorAst | undefined): boolean {
  if (!ast || ast.anyOf.length === 0) return false;
  return ast.anyOf.every((branch) =>
    branch.allOf.some(
      (p) =>
        (p.kind === "supertype" && (p.operator ?? "is") === "is" && p.value === "Basic") ||
        (p.kind === "subtype" &&
          (p.operator ?? "is") === "is" &&
          BASIC_LAND_SUBTYPE_SET.has(String(p.value))),
    ),
  );
}

export function selectorOnlyLands(ast: SelectorAst | undefined): boolean {
  if (!ast || ast.anyOf.length === 0) return false;
  return ast.anyOf.every((branch) =>
    branch.allOf.some(
      (p) =>
        (p.kind === "card-type" && (p.operator ?? "is") === "is" && p.value === "Land") ||
        (p.kind === "subtype" &&
          (p.operator ?? "is") === "is" &&
          LAND_ONLY_SUBTYPE_SET.has(String(p.value))),
    ),
  );
}

export const PURE_BASIC_OR_TYPED_LAND_SEARCH_RX =
  /\bsearch\s+your\s+library\s+for\s+(?:up\s+to\s+(?:two|three|four|x|\d+)\s+|a|an)?\s*(?:basic\s+land|(?:basic\s+)?(?:Plains|Island|Swamp|Mountain|Forest)(?:\s*(?:,|or|and)\s*(?:a\s+|an\s+)?(?:Plains|Island|Swamp|Mountain|Forest))*)\s+cards?\b/i;

export function estimateLandsToBattlefield(
  abilityFullText: string,
  frontOracleText: string,
  instruction: { placements?: ReadonlyArray<{ to?: string }>; queryKeys?: readonly string[] },
): number {
  const combined = `${abilityFullText} ${frontOracleText}`;
  // Explicit 1-to-battlefield + 1-to-hand split (Kodama's Reach, Cultivate) -> 1 land to battlefield.
  if (
    /\bput\s+one\s+onto\s+the\s+battlefield\b[^.\n]*\band\s+the\s+other\s+into\s+your\s+hand\b/i.test(
      combined,
    )
  ) {
    return 1;
  }
  if (instruction.placements && instruction.placements.length > 0) {
    const bfCount = instruction.placements.filter((p) => p.to === "battlefield").length;
    if (bfCount > 0) return bfCount;
  }
  // Distinct named pair to battlefield (Krosan Verge: "a Forest card and a Plains card, put them onto the battlefield").
  if (
    /\ba\s+(?:Plains|Island|Swamp|Mountain|Forest)\s+card\s+and\s+a\s+(?:Plains|Island|Swamp|Mountain|Forest)\s+card\b[^.\n]*\bonto\s+the\s+battlefield\b/i.test(
      combined,
    )
  ) {
    return 2;
  }
  if (
    /\b(?:two|up to two)\b[^.\n]*\bonto\s+the\s+battlefield\b|\bput\s+(?:two|both|up to two|them)\b[^.\n]*\bonto\s+the\s+battlefield\b/i.test(
      combined,
    )
  ) {
    return 2;
  }
  return 1;
}

export const SUBTYPE_TO_COLOR: Readonly<Record<string, ManaColor>> = {
  Plains: "W",
  Island: "U",
  Swamp: "B",
  Mountain: "R",
  Forest: "G",
};

export function selectorMatchesLand(ast: SelectorAst | undefined): boolean {
  if (!ast || ast.anyOf.length === 0) return false;
  return ast.anyOf.some((b) =>
    b.allOf.some(
      (p) =>
        (p.kind === "card-type" && p.value === "Land") ||
        (p.kind === "subtype" &&
          ["Plains", "Island", "Swamp", "Mountain", "Forest", "Gate"].includes(String(p.value))),
    ),
  );
}

export function querySearchesLand(
  queries: ReadonlyArray<{ kind: string; objects?: unknown }>,
  instruction?: { objects?: unknown },
): boolean {
  if (
    queries.some(
      (q) => q.kind === "objects" && selectorMatchesLand(q.objects as SelectorAst | undefined),
    )
  ) {
    return true;
  }
  return Boolean(
    instruction &&
    "objects" in instruction &&
    selectorMatchesLand(instruction.objects as SelectorAst | undefined),
  );
}
