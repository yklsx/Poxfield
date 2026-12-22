import { z } from "zod";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../01-basic-analysis/basic-v2";
import { getCurveDisplayCost } from "../01-basic-analysis/mana-v2";
import type { FineRole } from "../01-basic-analysis/roles/role-taxonomy-v3";

export const archetypeStyleSchema = z.enum(["Aggro", "Engine", "Control", "Combo"]);
export type ArchetypeStyle = z.infer<typeof archetypeStyleSchema>;

export const archetypeClaritySchema = z.enum(["strong", "moderate", "mixed"]);
export type ArchetypeClarity = z.infer<typeof archetypeClaritySchema>;

export const archetypeThemeScoreSchema = z.strictObject({
  style: archetypeStyleSchema,
  theme: z.string().min(1),
  label: z.string().min(1),
  points: z.number().nonnegative(),
  supportingOracleIds: z.array(z.string().min(1)),
});

export const archetypeClassificationV2Schema = z.strictObject({
  schemaVersion: z.literal("ArchetypeClassification@2"),
  primaryStyle: archetypeStyleSchema,
  primaryTheme: z.string().min(1),
  primaryLabel: z.string().min(1),
  runnerUpStyle: archetypeStyleSchema.nullable(),
  runnerUpTheme: z.string().min(1).nullable(),
  runnerUpLabel: z.string().min(1).nullable(),
  clarity: archetypeClaritySchema,
  styleShares: z.strictObject({
    Aggro: z.number().min(0).max(1),
    Engine: z.number().min(0).max(1),
    Control: z.number().min(0).max(1),
    Combo: z.number().min(0).max(1),
  }),
  dominantCreatureType: z.string().min(1).nullable(),
  topThemes: z.array(archetypeThemeScoreSchema).max(6),
});
export type ArchetypeClassificationV2 = z.infer<typeof archetypeClassificationV2Schema>;

type ThemeSpec = {
  id: string;
  label: string;
  style: ArchetypeStyle;
};

const THEME_SPECS: readonly ThemeSpec[] = [
  // Engine (9) — thematic value/resource snowball engines (replaces vague "Midrange")
  { id: "enchantress", label: "Enchantress", style: "Engine" },
  { id: "rooms", label: "Rooms", style: "Engine" },
  { id: "tokens", label: "Token Swarm", style: "Engine" },
  { id: "plus-one-counters", label: "+1/+1 Counters", style: "Engine" },
  { id: "reanimator", label: "Reanimator", style: "Engine" },
  { id: "lands-matter", label: "Lands Matter", style: "Engine" },
  { id: "kindred", label: "Kindred", style: "Engine" },
  { id: "blink", label: "Blink", style: "Engine" },
  { id: "battlecruiser", label: "Battlecruiser", style: "Engine" },
  // Aggro (8) — proactive combat/pressure themes
  { id: "voltron", label: "Voltron", style: "Aggro" },
  { id: "combat", label: "Combat", style: "Aggro" },
  { id: "extra-combats", label: "Extra Combats", style: "Aggro" },
  { id: "anthems", label: "Anthems", style: "Aggro" },
  { id: "poison", label: "Poison", style: "Aggro" },
  { id: "stompy", label: "Stompy", style: "Aggro" },
  { id: "group-slug", label: "Group Slug", style: "Aggro" },
  { id: "exalted", label: "Exalted", style: "Aggro" },
  // Control (9) — standalone interaction roles (Spot Removal, Board Wipes, Counterspells) are folded into Control rather than emitted as standalone archetypes
  { id: "superfriends", label: "Superfriends", style: "Control" },
  { id: "stax", label: "Stax", style: "Control" },
  { id: "taxes", label: "Taxes", style: "Control" },
  { id: "control", label: "Control", style: "Control" },
  { id: "mld", label: "Mass Land Denial", style: "Control" },
  { id: "theft", label: "Theft", style: "Control" },
  { id: "pillow-fort", label: "Pillow Fort", style: "Control" },
  { id: "goad", label: "Goad", style: "Control" },
  { id: "group-hug", label: "Group Hug", style: "Control" },
  // Combo (8)
  { id: "combo", label: "Combo", style: "Combo" },
  { id: "storm", label: "Storm", style: "Combo" },
  { id: "spellslinger", label: "Spellslinger", style: "Combo" },
  { id: "spell-copy", label: "Spell Copy", style: "Combo" },
  { id: "aristocrats", label: "Aristocrats", style: "Combo" },
  { id: "wheels", label: "Wheels", style: "Combo" },
  { id: "mill", label: "Mill", style: "Combo" },
  { id: "extra-turns", label: "Extra Turns", style: "Combo" },
] as const;

const THEME_BY_ID = new Map(THEME_SPECS.map((t) => [t.id, t]));

/**
 * Deterministic 36-theme archetype classifier inspired by CommanderSalt Step 8 (Power Level Algorithm.pdf pp. 18-19):
 * - Consumes Module 1 8x56 fine roles, card types/subtypes, commander voting bonus, and verified combo routes.
 * - Enforces density thresholds (Kindred >=11, Superfriends >=5, Stax >=8, Enchantress/Rooms/Lands Matter >=10).
 * - Feeds both A-31 (read-only context) and Module 4 P-51/P-52 for consistent archetype labeling.
 */
function classifyArchetype(
  params: {
    basic: BasicAnalysisHandoffV7;
    comboRoutes?: ReadonlyArray<{
      components: readonly string[];
      maxConditionalValue: number | null;
    }>;
  },
  roleAware = false,
): ArchetypeClassificationV2 {
  const { basic, comboRoutes = [] } = params;
  const commanderIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));
  const fineRolesByOracle = new Map<string, Set<FineRole>>();
  for (const fr of basic.capabilityFeatures.fineRoles ?? []) {
    const set = fineRolesByOracle.get(fr.oracleId) ?? new Set<FineRole>();
    set.add(fr.fineRole);
    fineRolesByOracle.set(fr.oracleId, set);
  }

  const votes = new Map<string, { points: number; oracles: Set<string> }>();
  const addVote = (themeId: string, oracleId: string, pts: number) => {
    if (pts <= 0 || !THEME_BY_ID.has(themeId)) return;
    const cur = votes.get(themeId) ?? { points: 0, oracles: new Set<string>() };
    cur.points += pts;
    cur.oracles.add(oracleId);
    votes.set(themeId, cur);
  };

  // Pre-count structural densities for CS Step 8.3 threshold rules.
  let enchantmentCopies = 0;
  let roomCopies = 0;
  let planeswalkerCopies = 0;
  let staxTaxCopies = 0;
  let landsMatterCopies = 0;
  let instantSorceryCopies = 0;
  let cheapDrawCopies = 0;
  let fastManaCopies = 0;
  let counterspellCopies = 0;
  let boardWipeCopies = 0;
  let tutorCopies = 0;
  const creatureSubtypeCounts = new Map<string, number>();

  for (const fact of basic.cardFacts) {
    const qty = fact.quantity;
    const front = fact.faces[0];
    const allTypes = new Set(fact.faces.flatMap((f) => f.cardTypes));
    const allSubtypes = new Set(fact.faces.flatMap((f) => f.subtypes));
    const roles = fineRolesByOracle.get(fact.oracleId) ?? new Set<FineRole>();
    const fullText = fact.faces.map((f) => f.oracleText ?? "").join(" ");
    const castMv = front?.cardTypes.includes("Land") ? 0 : getCurveDisplayCost(fact).manaValue;

    if (allTypes.has("Enchantment")) enchantmentCopies += qty;
    if (allSubtypes.has("Room")) roomCopies += qty;
    if (allTypes.has("Planeswalker")) planeswalkerCopies += qty;
    if (roles.has("stax") || roles.has("taxes")) staxTaxCopies += qty;
    if (roles.has("counterspell")) counterspellCopies += qty;
    if (roles.has("board-wipe")) boardWipeCopies += qty;
    if (roles.has("nonland-tutor") || roles.has("entomb-tutor")) tutorCopies += qty;
    if (roles.has("lands-matter") || allSubtypes.has("Gate")) landsMatterCopies += qty;
    if (allTypes.has("Instant") || allTypes.has("Sorcery")) instantSorceryCopies += qty;
    if (
      castMv <= 2 &&
      (roles.has("card-draw") || roles.has("cantrip") || roles.has("impulse-draw"))
    ) {
      cheapDrawCopies += qty;
    }
    if (roles.has("fast-mana") || roles.has("ritual-burst")) fastManaCopies += qty;

    if (allTypes.has("Creature")) {
      for (const sub of front?.subtypes ?? []) {
        creatureSubtypeCounts.set(sub, (creatureSubtypeCounts.get(sub) ?? 0) + qty);
      }
    }

    // Per-card voting weight (commander vote counts extra: +14 on each theme it backs, CS Step 8.2).
    const isCmd = commanderIds.has(fact.oracleId);
    const copyWeight = qty > 1 ? 1 + Math.min(20, qty - 1) * 0.65 : 1;
    const base = (pts: number) => pts * copyWeight + (isCmd ? 14 : 0);

    // Midrange themes
    if (roles.has("enchantress") || allTypes.has("Enchantment")) {
      addVote("enchantress", fact.oracleId, base(roles.has("enchantress") ? 3.2 : 1.1));
    }
    if (
      allSubtypes.has("Room") ||
      /\bunlock\s+a\s+(?:locked\s+)?door\b|\bdoors?\b/i.test(fullText)
    ) {
      addVote("rooms", fact.oracleId, base(allSubtypes.has("Room") ? 2.4 : 4.0));
    }
    if (roles.has("tokens") || (roles.has("multipliers") && /\btoken/i.test(fullText))) {
      addVote("tokens", fact.oracleId, base(roles.has("multipliers") ? 4.5 : 2.6));
    }
    if (roles.has("plus-one-counters")) {
      addVote("plus-one-counters", fact.oracleId, base(roles.has("multipliers") ? 4.0 : 2.2));
    }
    if (roles.has("reanimator") || roles.has("graveyard-recursion")) {
      addVote("reanimator", fact.oracleId, base(roles.has("reanimator") ? 3.2 : 1.5));
    }
    if (roles.has("lands-matter") || allSubtypes.has("Gate")) {
      addVote("lands-matter", fact.oracleId, base(roles.has("lands-matter") ? 3.0 : 1.4));
    }
    if (roles.has("kindred")) {
      addVote("kindred", fact.oracleId, base(4.0));
    }
    if (roles.has("voltron")) addVote("voltron", fact.oracleId, base(2.8));
    if (roles.has("blink")) addVote("blink", fact.oracleId, base(3.0));
    if (roles.has("extra-combats")) addVote("extra-combats", fact.oracleId, base(3.5));
    if (roles.has("anthem")) addVote("anthems", fact.oracleId, base(2.8));
    if (roles.has("overrun")) addVote("combat", fact.oracleId, base(3.0));
    if (roles.has("poison")) addVote("poison", fact.oracleId, base(3.5));
    if (roles.has("group-slug")) addVote("group-slug", fact.oracleId, base(3.0));
    if (/\bexalted\b/i.test(fullText)) addVote("exalted", fact.oracleId, base(3.0));
    if (!front?.cardTypes.includes("Land") && castMv >= 5 && allTypes.has("Creature")) {
      addVote("battlecruiser", fact.oracleId, base(1.6));
      addVote("stompy", fact.oracleId, base(1.5));
    }

    // Control themes — fold counterspells, board wipes, and spot removal into Control (never standalone archetypes)
    if (roles.has("superfriends")) addVote("superfriends", fact.oracleId, base(3.6));
    if (roles.has("stax")) addVote("stax", fact.oracleId, base(3.4));
    if (roles.has("taxes")) {
      addVote("taxes", fact.oracleId, base(2.6));
      addVote("stax", fact.oracleId, base(2.2));
    }
    if (roles.has("counterspell")) addVote("control", fact.oracleId, base(1.6));
    if (roles.has("spot-removal")) addVote("control", fact.oracleId, base(0.6));
    if (roles.has("board-wipe")) addVote("control", fact.oracleId, base(1.8));
    if (roles.has("mld")) addVote("mld", fact.oracleId, base(4.0));
    if (roles.has("theft")) addVote("theft", fact.oracleId, base(3.0));
    if (roles.has("pillowfort")) addVote("pillow-fort", fact.oracleId, base(3.0));
    if (roles.has("goad-control")) addVote("goad", fact.oracleId, base(2.6));
    if (roles.has("politics-grouphug")) addVote("group-hug", fact.oracleId, base(2.6));

    // Combo themes
    if (roles.has("spell-copy")) addVote("spell-copy", fact.oracleId, base(3.8));
    if (roles.has("aristocrats")) addVote("aristocrats", fact.oracleId, base(2.6));
    if (roles.has("wheel")) addVote("wheels", fact.oracleId, base(3.6));
    if (roles.has("mill")) addVote("mill", fact.oracleId, base(3.2));
    if (roles.has("extra-turns")) addVote("extra-turns", fact.oracleId, base(4.0));
    if (
      /\bstorm\b/i.test(fullText) ||
      /\bwhenever\s+you\s+cast\s+(?:an\s+)?(?:instant\s+or\s+sorcery|noncreature)\s+spell\b/i.test(
        fullText,
      ) ||
      /\binstant\s+and\s+sorcery\s+spells\s+you\s+cast\s+cost\b/i.test(fullText)
    ) {
      addVote("spellslinger", fact.oracleId, base(3.4));
      if (/\bstorm\b/i.test(fullText) || roles.has("ritual-burst") || isCmd) {
        addVote("storm", fact.oracleId, base(/\bstorm\b/i.test(fullText) ? 5.5 : 3.2));
      }
    } else if (roles.has("spell-recursion")) {
      addVote("spellslinger", fact.oracleId, base(1.6));
    } else if (roles.has("ritual-burst")) {
      addVote("storm", fact.oracleId, base(1.4));
    }
  }

  // Count explicit Storm cards, Spellslinger payoffs, Kindred payoff cards, and Group Hug cards for precision gating.
  let stormKeywordCopies = 0;
  let spellslingerPayoffCopies = 0;
  let kindredPayoffCopies = 0;
  let groupHugCopies = 0;
  for (const fact of basic.cardFacts) {
    const roles = fineRolesByOracle.get(fact.oracleId) ?? new Set<FineRole>();
    const fullText = fact.faces.map((f) => f.oracleText ?? "").join("\n");
    if (fact.keywords.some((k) => k.toLowerCase() === "storm") || /\bstorm\b/i.test(fullText)) {
      stormKeywordCopies += fact.quantity;
    }
    if (
      /\bwhenever\s+you\s+cast\s+(?:an?\s+)?(?:instant\s+or\s+sorcery|instant|sorcery)\b/i.test(
        fullText,
      ) ||
      /\binstant\s+and\s+sorcery\s+spells?\s+you\s+cast\s+cost\b/i.test(fullText) ||
      /\bmagecraft\b/i.test(fullText)
    ) {
      spellslingerPayoffCopies += fact.quantity;
    }
    if (roles.has("kindred")) kindredPayoffCopies += fact.quantity;
    if (roles.has("politics-grouphug")) groupHugCopies += fact.quantity;
  }

  // CS Step 8.3 Storm shell rule: 12+ cheap draw/cantrip + 5+ fast mana/rituals + heavy instant/sorcery density.
  if (cheapDrawCopies >= 12 && fastManaCopies >= 5 && instantSorceryCopies >= 30) {
    const stormCmd =
      basic.snapshot.commanders[0]?.oracleId ?? basic.cardFacts[0]?.oracleId ?? "deck";
    addVote("storm", stormCmd, 28);
    addVote("spellslinger", stormCmd, 16);
  }

  // CS Step 8.3 Kindred subtype rule: >10 creatures of one type, STRICTLY gated against incidental utility subtypes
  // (e.g. 12-16 Humans in a Mardu Equipment or Esper Reanimator deck with 0 Human-tribal payoffs).
  const UBIQUITOUS_INCIDENTAL_SUBTYPES = new Set([
    "Human",
    "Wizard",
    "Warrior",
    "Soldier",
    "Cleric",
    "Rogue",
    "Advisor",
    "Shaman",
    "Druid",
    "Scout",
  ]);
  const topSubtype = [...creatureSubtypeCounts.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  )[0];
  const hasRealKindredShell = Boolean(
    topSubtype &&
    topSubtype[1] >= 11 &&
    (kindredPayoffCopies >= 3 ||
      (!UBIQUITOUS_INCIDENTAL_SUBTYPES.has(topSubtype[0]) &&
        (kindredPayoffCopies >= 1 || topSubtype[1] >= 18))),
  );
  const dominantCreatureType = hasRealKindredShell && topSubtype ? topSubtype[0] : null;
  if (dominantCreatureType && topSubtype) {
    const cmdId = basic.snapshot.commanders[0]?.oracleId ?? basic.cardFacts[0]?.oracleId ?? "deck";
    addVote("kindred", cmdId, topSubtype[1] * 2.0);
  }

  // CS Step 8.4 Combo boost — scale sensibly so incidental 1-route finishes don't hijack non-combo archetypes,
  // while commander-anchored or multi-route combo shells clearly surface as Combo.
  let winComboCount = 0;
  let helperComboCount = 0;
  let commanderInCombo = false;
  for (const route of comboRoutes) {
    if ((route.maxConditionalValue ?? 0) >= 3) winComboCount += 1;
    else if ((route.maxConditionalValue ?? 0) >= 1) helperComboCount += 1;
    if (route.components.some((id) => commanderIds.has(id))) commanderInCombo = true;
    for (const id of route.components) {
      addVote("combo", id, (route.maxConditionalValue ?? 0) >= 3 ? 4 : 2);
    }
  }
  if (winComboCount > 0 || helperComboCount > 0) {
    const anchorId =
      comboRoutes[0]?.components[0] ?? basic.snapshot.commanders[0]?.oracleId ?? "deck";
    const isDedicatedComboShell =
      commanderInCombo || winComboCount >= 2 || (winComboCount >= 1 && tutorCopies >= 4);
    const boost = isDedicatedComboShell
      ? winComboCount * 12 +
        (winComboCount >= 3 ? 18 : 0) +
        Math.min(18, helperComboCount * 3) +
        (commanderInCombo ? 22 : 0)
      : Math.min(14, winComboCount * 8 + helperComboCount * 2);
    addVote("combo", anchorId, boost);
  }

  // Enforce CS Step 8.3 threshold gates so incidental cards never hijack the deck's archetype!
  if (!dominantCreatureType) votes.delete("kindred");
  if (groupHugCopies < 4) votes.delete("group-hug");
  // Prevent turbo-ramp creature decks with rituals (e.g. cEDH Etali) from being misclassified as Storm / Spellslinger.
  if (
    roleAware
      ? stormKeywordCopies < 1 ||
        cheapDrawCopies < ARCHETYPE_POLICY_V3.minimumCheapDrawCopies ||
        fastManaCopies < ARCHETYPE_POLICY_V3.minimumBurstCopies
      : stormKeywordCopies < 2 && (instantSorceryCopies < 28 || cheapDrawCopies < 8)
  ) {
    votes.delete("storm");
  }
  if (
    instantSorceryCopies < 28 ||
    (spellslingerPayoffCopies < 3 && stormKeywordCopies < 2 && instantSorceryCopies < 34)
  ) {
    votes.delete("spellslinger");
  }
  if (planeswalkerCopies < 5) votes.delete("superfriends");
  if (staxTaxCopies < 8) votes.delete("stax");
  if (staxTaxCopies < 8 && votes.has("taxes")) {
    // Keep Taxes only when dedicated tax density exists; otherwise avoid thin taxes noise.
    if (staxTaxCopies < 5) votes.delete("taxes");
  }
  // Control archetype requires real control shell density (counters/wipes/locks), never just generic spot removal!
  if (
    counterspellCopies < 7 &&
    boardWipeCopies < 5 &&
    counterspellCopies + boardWipeCopies + staxTaxCopies < 12
  ) {
    votes.delete("control");
  }
  if (enchantmentCopies < 10) votes.delete("enchantress");
  if (roomCopies < 10) votes.delete("rooms");
  if (landsMatterCopies < 10) votes.delete("lands-matter");

  const scoredThemes = [...votes.entries()]
    .map(([id, data]) => {
      const spec = THEME_BY_ID.get(id)!;
      return {
        style: spec.style,
        theme: id,
        label: spec.label,
        points: Math.round(data.points * 100) / 100,
        supportingOracleIds: [...data.oracles].sort().slice(0, 12),
      };
    })
    .filter((t) => t.points > 0)
    .sort((a, b) => b.points - a.points || a.theme.localeCompare(b.theme));

  const styleTotals: Record<ArchetypeStyle, number> = { Aggro: 0, Engine: 0, Control: 0, Combo: 0 };
  for (const t of scoredThemes.slice(0, 10)) {
    styleTotals[t.style] += t.points;
  }
  const styleSum = styleTotals.Aggro + styleTotals.Engine + styleTotals.Control + styleTotals.Combo;
  const styleShares = {
    Aggro: styleSum > 0 ? Math.round((styleTotals.Aggro / styleSum) * 10_000) / 10_000 : 0,
    Engine: styleSum > 0 ? Math.round((styleTotals.Engine / styleSum) * 10_000) / 10_000 : 1,
    Control: styleSum > 0 ? Math.round((styleTotals.Control / styleSum) * 10_000) / 10_000 : 0,
    Combo: styleSum > 0 ? Math.round((styleTotals.Combo / styleSum) * 10_000) / 10_000 : 0,
  };

  const rankedStyles: ArchetypeStyle[] = (
    ["Aggro", "Engine", "Control", "Combo"] as ArchetypeStyle[]
  ).sort((a, b) => styleTotals[b] - styleTotals[a] || a.localeCompare(b));
  const topStyle = scoredThemes[0]?.style ?? rankedStyles[0];
  const topStyleThemes = scoredThemes.filter((t) => t.style === topStyle);
  let primary = topStyleThemes[0] ??
    scoredThemes[0] ?? {
      style: "Engine" as const,
      theme: "synergy-engine",
      label: "Synergy Engine",
      points: 1,
      supportingOracleIds: [],
    };
  if (primary.theme === "combo") {
    const specificCombo = topStyleThemes.find((t) => t.theme !== "combo" && t.points >= 35);
    if (specificCombo) primary = specificCombo;
  }
  const runnerUp =
    scoredThemes.find(
      (t) => t.theme !== primary.theme && !(primary.style === "Combo" && t.theme === "combo"),
    ) ??
    scoredThemes.find((t) => t.theme !== primary.theme) ??
    null;

  // Option A: Primary display label uses specific theme combination directly (no generic "Midrange /" prefix).
  const hasStrongRunnerUp =
    runnerUp !== null && (runnerUp.points >= primary.points * 0.35 || runnerUp.points >= 18);
  const runnerUpDisplay = runnerUp ? runnerUp.label : null;
  const primaryLabel =
    hasStrongRunnerUp &&
    runnerUpDisplay &&
    runnerUpDisplay.toLowerCase() !== primary.label.toLowerCase()
      ? `${primary.label} / ${runnerUpDisplay}`
      : primary.label;

  const styleLead = styleTotals[rankedStyles[0]] - styleTotals[rankedStyles[1]];
  const topShare = styleShares[rankedStyles[0]];
  const clarity: ArchetypeClarity =
    topShare >= 0.5 && styleLead >= 20 ? "strong" : styleLead >= 10 ? "moderate" : "mixed";

  return archetypeClassificationV2Schema.parse({
    schemaVersion: "ArchetypeClassification@2",
    primaryStyle: primary.style,
    primaryTheme: primary.theme,
    primaryLabel,
    runnerUpStyle: runnerUp ? runnerUp.style : null,
    runnerUpTheme: runnerUp ? runnerUp.theme : null,
    runnerUpLabel: runnerUpDisplay,
    clarity,
    styleShares,
    dominantCreatureType,
    topThemes: scoredThemes.slice(0, 6),
  });
}

export const ARCHETYPE_POLICY_V3 = {
  version: "ArchetypePolicy@3",
  minimumCheapDrawCopies: 8,
  minimumBurstCopies: 3,
} as const;

export const archetypeClassificationV3Schema = archetypeClassificationV2Schema.extend({
  schemaVersion: z.literal("ArchetypeClassification@3"),
  policyVersion: z.literal(ARCHETYPE_POLICY_V3.version),
});
export type ArchetypeClassificationV3 = z.infer<typeof archetypeClassificationV3Schema>;

export function classifyDeckArchetypeV2(params: Parameters<typeof classifyArchetype>[0]) {
  return classifyArchetype(params);
}

export function classifyDeckArchetypeV3(params: Parameters<typeof classifyArchetype>[0]) {
  const byComponents = new Map<string, NonNullable<typeof params.comboRoutes>[number]>();
  for (const route of params.comboRoutes ?? []) {
    const key = [...new Set(route.components)].sort().join("|");
    const previous = byComponents.get(key);
    if (!previous || (route.maxConditionalValue ?? 0) > (previous.maxConditionalValue ?? 0))
      byComponents.set(key, route);
  }
  const candidate = classifyArchetype(
    {
      ...params,
      comboRoutes: [...byComponents.values()].sort((a, b) =>
        [...a.components]
          .sort()
          .join("|")
          .localeCompare([...b.components].sort().join("|")),
      ),
    },
    true,
  );
  return archetypeClassificationV3Schema.parse({
    ...candidate,
    schemaVersion: "ArchetypeClassification@3",
    policyVersion: ARCHETYPE_POLICY_V3.version,
  });
}
