import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../01-basic-analysis/basic-v2";
import { isFreeAlternativeCostCard } from "../../03-review-and-evaluation/evaluation/feature-aggregate-v2";
import { assertPlayerSafeProjection } from "../../03-review-and-evaluation/handoff";
import {
  reportNarrativePackageSchema,
  type PlayerAnalysisReportV2,
  type ReportNarrativePackage,
  type ReportSynergyAnchor,
  type ResolvedCardRef,
} from "../contracts";

export const reportedPercent = (value: number | null, digits = 1) =>
  value === null ? "unquantified" : `${(value * 100).toFixed(digits)}%`;

export const COLOR_ORDER = ["W", "U", "B", "R", "G"] as const;
export const MANA_COLOR_ORDER = ["W", "U", "B", "R", "G", "C"] as const;

export function round4(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10_000) / 10_000;
}

export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

export function isFreeAltCost(fact: BasicAnalysisHandoffV7["cardFacts"][number]): boolean {
  return isFreeAlternativeCostCard(fact);
}

export function sanitizePlayerProse(text: string): string {
  return text
    .replace(
      /\d+(?:\.\d+)?%\s+of\s+intrinsic\s+capability\s+expressions\s+were\s+not\s+projected\s+into\s+structured\s+features\.?/gi,
      "Some complex card interactions rely on partial automated modeling; verify intricate rules edges directly.",
    )
    .replace(
      /intrinsic\s+capability\s+expressions\s+were\s+not\s+projected/gi,
      "some complex card abilities are partially modeled",
    )
    .replace(/^\s*\[(?:opening|development|conversion|closing)\]\s*/gi, "")
    .replace(/\s*\(commander=(?:required|helps|independent),\s*zones=\[[^\]]*\]\)/gi, "")
    .replace(/,\s*max=\d+(?:\.\d+)?%/gi, "")
    .replace(/\bmechanism\s+analysis\s+Candidate\s+Loops\b/gi, "Candidate Loops")
    .replace(
      /\b(?:BasicAnalysisHandoff|AdvancedAnalysisHandoff|ReviewEvaluationHandoff|FinalLedgerV2|DeckFeatureVector|JointFeasibilityReport|SynergyBaseScorePolicy|RuleAlignedIntrinsicProfile|BasicRolePolicy|ArchetypeClassification|ManaAnalysisV2|ContributionAttribution)@\d+\b/g,
      "analysis data",
    )
    .replace(/\bD-14(?:@\d+\.\d+\.\d+)?\b/g, "joint feasibility analysis")
    .replace(/\bD-12(?:@\d+\.\d+\.\d+)?\b/g, "mana analysis")
    .replace(/\bD-13(?:@\d+\.\d+\.\d+)?\b/g, "combo lookup")
    .replace(
      /\bA-31(?:@\d+\.\d+\.\d+)?\s*(?:\/|&)\s*A-32(?:@\d+\.\d+\.\d+)?\b/g,
      "independent rules audit",
    )
    .replace(/\bA-31(?:@\d+\.\d+\.\d+)?\b/g, "consistency review")
    .replace(/\bA-32(?:@\d+\.\d+\.\d+)?\b/g, "rules audit")
    .replace(/\bS-23(?:@\d+\.\d+\.\d+)?\b/g, "combo verification")
    .replace(/\bS-24(?:@\d+\.\d+\.\d+)?\b/g, "game-plan analysis")
    .replace(
      /\bS-25(?:@\d+\.\d+\.\d+)?\s+discovered\s+engine\s+s25-engine:[a-f0-9]+\b/gi,
      "this discovered engine",
    )
    .replace(/\bS-25(?:@\d+\.\d+\.\d+)?\b/g, "engine discovery")
    .replace(/\bS-21(?:@\d+\.\d+\.\d+)?\b/g, "synergy analysis")
    .replace(/\bR-4[0-3](?:@\d+\.\d+\.\d+)?\b/g, "evaluation")
    .replace(/\bP-5[12](?:@\d+\.\d+\.\d+)?\b/g, "report")
    .replace(/\bModule\s+[1-4]\b/gi, "feasibility analysis")
    .replace(/\bcomboFeasibilities\b/g, "per-route combo timelines")
    .replace(/\bboardTemplates\b/g, "board state")
    .replace(/\breadOnlyComboSummary\b/g, "known combo analysis")
    .replace(/\breadOnlySynergySummary\b/g, "synergy network")
    .replace(/\bsupplementalPaths?\b/g, "supplemental strategy line")
    .replace(/\bactionableWatchouts\b/g, "strategy watchouts")
    .replace(/\bdeckPlaystyleSummary\b/g, "strategy overview")
    .replace(/\bcombo-candidate:[a-f0-9]+\b/g, "this combo candidate")
    .replace(/\bcombo-route-v2:[a-f0-9]+\b/g, "this combo route")
    .replace(/\bs25-engine:[a-f0-9]+\b/g, "this discovered engine")
    .replace(/\bxbatch:[a-f0-9]+\b/g, "cross-batch check")
    .replace(/\bdiag:[a-f0-9]+\b/g, "this diagnostic")
    .replace(/\b(discovered engine)(?:\s+\1)+\b/gi, "$1")
    .replace(/\s*\([qv]\d+\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatLeverCategoryLabel(category: string): string {
  switch (category) {
    case "game-changers":
      return "Game Changers";
    case "permanent-fast-mana":
      return "Permanent Fast Mana Game Changers";
    case "early-two-card-combos":
      return "2-Card Combos";
    case "late-two-card-combos":
      return "Late-Game 2-Card Combos";
    case "bracket-4-combos":
      return "Bracket 4 Combos (Multi-Card)";
    case "bracket-3-combos":
      return "Bracket 3 Combos (Multi-Card)";
    case "extra-turns":
      return "Extra Turns";
    case "mass-land-denial":
      return "Mass Land Denial";
    case "cedh-metagame-profile":
      return "cEDH Speed / Fast Mana Profile";
    default:
      return category.replace(/-/g, " ");
  }
}

export function formatBracketRuleLabel(rule: string): string {
  switch (rule) {
    case "game-changers-7-plus":
      return "7+ Official Game Changers";
    case "game-changers-4-to-6":
      return "4–6 Official Game Changers";
    case "game-changers-4-plus":
      return "4+ Official Game Changers";
    case "game-changers-1-to-3":
      return "1–3 Official Game Changers";
    case "permanent-fast-mana-4-plus":
      return "4+ Permanent Fast Mana Game Changers";
    case "permanent-fast-mana-1-to-3":
      return "1–3 Permanent Fast Mana Game Changers";
    case "two-card-combo":
      return "2-Card Infinite Combo";
    case "two-card-combo-early":
      return "Early 2-Card Infinite Combo";
    case "two-card-combo-setup-early":
      return "2-Card Combo (Conditional Early Setup)";
    case "two-card-combo-window-unquantified":
      return "2-Card Combo (Timing Unquantified)";
    case "two-card-combo-late":
      return "Late-Game 2-Card Infinite Combo";
    case "spellbook-combo-bracket-4":
      return "Bracket 4 Combo (Spellbook Ruthless)";
    case "spellbook-combo-bracket-3":
      return "Bracket 3 Combo (Spellbook Powerful/Spicy)";
    case "extra-turn":
      return "Extra-Turn Spell";
    case "extra-turn-chaining":
      return "Multiple / Chained Extra Turns";
    case "mass-land-denial":
      return "Mass Land Denial";
    case "cedh-metagame-profile":
      return "cEDH Competitive Profile";
    case "player-intent-declared":
      return "Declared Player Intent";
    default:
      return rule.replace(/-/g, " ");
  }
}

export function formatGoalLabel(goal: string): string {
  switch (goal) {
    case "lower-bracket-or-power":
      return "Bracket / Power Alignment";
    case "preserve-theme":
      return "Preserve Core Theme";
    case "increase-resilience":
      return "Increase Resilience";
    case "improve-consistency":
      return "Improve Consistency";
    case "mana-tempo":
      return "Mana & Tempo";
    case "combo-reliability":
      return "Combo Reliability";
    default:
      return goal.replace(/-/g, " ");
  }
}

export function formatSubRoleLabel(subRole: string): string {
  switch (subRole) {
    case "single-removal":
      return "Spot Removal";
    case "board-wipe":
      return "Board Wipe";
    case "counterspell":
      return "Counterspell";
    case "graveyard-hate":
      return "Graveyard Hate";
    case "stax-lock":
      return "Stax / Lock";
    case "protection":
      return "Protection";
    case "theft-control":
      return "Theft / Control";
    default:
      return subRole.replace(/-/g, " ");
  }
}

export function formatRoleLabel(role: string): string {
  switch (role) {
    case "draw-selection":
      return "Card Draw / Selection";
    case "mana-acceleration":
      return "Ramp / Mana";
    case "interaction":
      return "Interaction";
    case "tutor":
      return "Tutor";
    case "recursion":
      return "Recursion";
    default:
      return role.replace(/-/g, " ");
  }
}

export function formatFamilyLabel(family: string): string {
  switch (family) {
    case "cast-trigger":
      return "Cast Trigger";
    case "enter-trigger":
      return "ETB Trigger";
    case "dies-trigger":
      return "Death Trigger";
    case "token-to-sacrifice":
      return "Token → Sacrifice";
    case "token-to-payoff":
      return "Token Payoff";
    case "zone-supply":
      return "Graveyard Supply";
    case "copy-enter":
      return "Copy ETB";
    case "copy-recovery":
      return "Copy Recovery";
    case "multiplier-synergy":
      return "Token / Counter Multiplier";
    case "entry-replacement":
      return "Untapped Land Entry";
    case "payment-support":
      return "Sacrifice / Cost Fodder";
    case "count-support":
      return "Board / Theme Scaling";
    case "untap-ramp-synergy":
      return "Untap Ramp";
    case "draw-replacement":
      return "Draw Replacement";
    case "landfall-supply":
      return "Landfall Supply";
    case "counter-synergy":
      return "Counter Synergy";
    case "draw-or-life-payoff":
      return "Draw / Life Payoff";
    case "cost-reduction-synergy":
      return "Cost Reduction";
    case "flicker-etb-synergy":
      return "Flicker / Blink";
    case "trigger-or-activation-multiplier":
      return "Trigger / Loyalty Multiplier";
    case "opponent-action-enabler":
      return "Opponent-Action Payoff";
    case "flash-or-topdeck-synergy":
      return "Flash / Top-Deck";
    case "shared-graveyard-card":
      return "Graveyard Competition";
    case "stax-self-conflict":
      return "Self-Stax Conflict";
    case "symmetric-wipe-exposure":
      return "Symmetric Wipe Risk";
    default:
      return family.replace(/-/g, " ");
  }
}

/**
 * Format a granular S-21@7.0.0 sub-event label for player-facing reports and UI hubs,
 * falling back cleanly to `formatFamilyLabel(family)` for generic or legacy events.
 */
export function formatMechanismEventLabel(family: string, event?: string | null): string {
  const raw = (event ?? "").trim();
  if (!raw) return formatFamilyLabel(family);
  const primary = raw.split(",")[0]?.trim() ?? raw;

  switch (primary) {
    case "topdeck:filter-for-cast-permission":
      return "Top-Deck Cast Setup";
    case "topdeck:miracle-setup":
      return "Miracle Top-Deck Setup";
    case "topdeck:mv-setup":
    case "topdeck:mv-payoff":
      return "High-MV Top-Deck Payoff";
    case "topdeck:scry-trigger":
      return "Scry Payoff";
    case "topdeck:surveil-trigger":
      return "Surveil Payoff";
    case "topdeck:flash":
      return "Flash Tempo Unlock";
    case "opponent:forced-draw":
      return "Opponent Draw Payoff";
    case "opponent:forced-search":
      return "Opponent Search Punisher";
    case "opponent:forced-discard":
      return "Opponent Discard Payoff";
    case "cast-from:exile":
      return "Cast-from-Exile Trigger";
    case "cast-from:graveyard":
      return "Cast-from-Graveyard Trigger";
    case "cast-from:library":
      return "Cast-from-Library Trigger";
    case "ltb:blink":
      return "Blink / Leaves-Battlefield";
    case "ltb:self-bounce":
    case "ltb:return-cost":
      return "Self-Bounce / LTB Engine";
    case "life-lost:pay-or-lose":
      return "Life-Loss Payoff";
    case "discard:cycling":
    case "cycled:trigger":
      return "Cycling / Discard Payoff";
    case "lord:token-buff":
      return "Token Lord Buff";
    case "lord:creature-buff":
      return "Tribal / Keyword Lord";
    case "damage-x":
      return "Damage Multiplier";
    case "mana-x":
      return "Mana Multiplier";
    case "trigger-x:attacks":
      return "Attack Trigger Doubler";
    case "trigger-x:dies":
      return "Death Trigger Doubler";
    case "trigger-x:spell-cast":
      return "Cast Trigger Doubler";
    case "trigger-x:etb":
      return "ETB Trigger Doubler";
    case "counter:lore":
      return "Saga / Lore Counter Engine";
    case "counter:loyalty":
      return "Loyalty Counter Synergy";
    case "untap-lock":
      return "Symmetric Untap Lock";
    case "gy-exile-cost":
      return "Competing Graveyard Exile Costs";
  }

  if (primary.startsWith("discard:")) return "Discard Payoff";
  if (primary.startsWith("counter:proliferate-")) return "Proliferate Counter Engine";
  if (primary.startsWith("counter:")) {
    const kind = primary.slice("counter:".length);
    if (kind === "m1m1") return "-1/-1 Counter Synergy";
    if (kind === "p1p1") return "+1/+1 Counter Synergy";
    const titled = kind.charAt(0).toUpperCase() + kind.slice(1);
    return `${titled} Counter Synergy`;
  }
  if (primary.startsWith("gy:")) {
    if (primary.endsWith("-feeds-gy-exile-cost")) return "Graveyard Fuel (Exile Cost)";
    if (primary.endsWith("-feeds-gy-cast-permission")) return "Graveyard Fuel (Cast Permission)";
    if (primary.startsWith("gy:surveil-")) return "Surveil → Graveyard Supply";
    if (primary.startsWith("gy:mill-")) return "Mill → Graveyard Supply";
    if (primary.startsWith("gy:entomb-")) return "Graveyard Tutor Supply";
    return "Graveyard Supply";
  }

  return formatFamilyLabel(family);
}

export function formatFeasibilityStatusLabel(status: string): string {
  switch (status) {
    case "feasible":
      return "Reliable";
    case "conditional-feasible":
      return "Conditional";
    case "infeasible":
      return "Low Probability";
    case "inactive":
      return "Inactive";
    default:
      return status;
  }
}

export function formatCommanderDependenceLabel(dep: string): string {
  switch (dep) {
    case "required":
      return "Required";
    case "helps":
      return "Helpful";
    case "independent":
      return "Independent";
    default:
      return dep;
  }
}

export function formatSearchStatusLabel(status: string): string {
  switch (status) {
    case "exact":
      return "Exact Match";
    case "typed-upper-bound":
      return "Filtered Pool";
    case "depends-on-target":
      return "Target-Dependent";
    case "unsupported":
      return "Unverified";
    default:
      return status;
  }
}

export function formatCloserCategoryLabel(category: string): string {
  switch (category) {
    case "alternate-win":
      return "Alternate Win";
    case "scalable-x-finisher":
      return "Scalable X Finisher";
    case "extra-turn-haymaker":
      return "Extra Turn";
    case "mass-overrun":
      return "Mass Overrun";
    case "storm-finisher":
      return "Storm Finisher";
    case "polymorph-cheat-finisher":
      return "Polymorph Threat Finisher";
    case "asymmetric-reset-closer":
      return "Asymmetric Board-Reset Lock";
    default:
      return category.replace(/-/g, " ");
  }
}

export function formatVerdictLabel(verdict: string): string {
  switch (verdict) {
    case "accepted":
      return "Verified";
    case "unresolved":
      return "Conditional";
    case "rejected":
      return "Excluded";
    default:
      return verdict;
  }
}

export function formatSituationalScopeLabel(
  scope: "all-players" | "controller" | "opponents",
): string {
  switch (scope) {
    case "all-players":
      return "All Players (shared battlefield / table state)";
    case "controller":
      return "Your Board / Graveyard Only";
    case "opponents":
      return "Opponents Only";
  }
}

export function formatOutletCategoryLabel(cat: string | undefined): string {
  switch (cat) {
    case "direct-win":
      return "Direct Win / Lethal Outlet";
    case "repeatable-resource-needs-outlet":
      return "Repeatable Resource Loop (Needs Win Outlet)";
    case "sustained-lock":
      return "Sustained Board / Resource Lock";
    case "finite-benefit":
      return "Finite Resource / Value Burst";
    default:
      return "Combo Output";
  }
}

export function formatMajorCategoryLabel(cat: string): string {
  switch (cat) {
    case "mana-acceleration":
      return "Mana Acceleration";
    case "draw-selection":
      return "Card Draw & Selection";
    case "tutor":
      return "Tutors";
    case "recursion":
      return "Recursion";
    case "interaction":
      return "Interaction";
    case "win-condition":
      return "Win Conditions";
    case "engine-synergy":
      return "Engine & Synergy";
    case "utility-tempo":
      return "Utility & Tempo";
    default:
      return cat.replace(/-/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
  }
}

export function formatFineRoleLabel(fineRole: string): string {
  switch (fineRole) {
    case "fast-mana":
      return "Fast Mana";
    case "mana-rock":
      return "Mana Rocks";
    case "mana-dork":
      return "Mana Dorks";
    case "land-ramp":
      return "Land Ramp";
    case "ritual-burst":
      return "Rituals & Mana Bursts";
    case "cost-reduction":
      return "Cost Reducers";
    case "mana-doubler":
      return "Mana Doublers / Untappers";
    case "treasure-engine":
      return "Treasure Generators";
    case "mana-fixing":
      return "Mana Fixing";
    case "card-draw":
      return "Card Draw";
    case "cantrip":
      return "Cantrips";
    case "card-selection":
      return "Topdeck Selection (Scry / Surveil)";
    case "impulse-draw":
      return "Impulse Draw";
    case "wheel":
      return "Wheels";
    case "looting-rummage":
      return "Looting / Rummaging";
    case "tutor-unconditional":
      return "Unconditional Tutors";
    case "tutor-typed":
      return "Typed Tutors";
    case "tutor-land":
      return "Land Tutors";
    case "reanimation":
      return "Reanimation";
    case "graveyard-regrowth":
      return "Graveyard Regrowth";
    case "spell-recursion":
      return "Spell Recursion";
    case "artifact-enchantment-recursion":
      return "Artifact / Enchantment Recursion";
    case "spot-removal":
      return "Spot Removal";
    case "board-wipe":
      return "Board Wipes";
    case "counterspell":
      return "Counterspells";
    case "stack-redirect":
      return "Stack Redirects";
    case "protection-evasion":
      return "Protection & Evasion";
    case "graveyard-hate":
      return "Graveyard Hate";
    case "stax":
      return "Stax / Cast Locks";
    case "taxes":
      return "Taxes";
    case "hand-disruption":
      return "Hand Disruption";
    case "edict":
      return "Edicts / Forced Sacrifice";
    case "theft":
      return "Theft / Control";
    case "mld":
      return "Mass Land Denial";
    case "free-interaction":
      return "Free Alternative-Cost Interaction";
    case "alternate-win":
      return "Alternate Win";
    case "combo-piece":
      return "Combo Piece";
    case "storm-finisher":
      return "Storm Finisher";
    case "burn-drain":
      return "Burn / Life Drain";
    case "overrun-anthem":
      return "Overrun / Anthem";
    case "extra-turns":
      return "Extra Turns";
    case "extra-combat":
      return "Extra Combat";
    case "mill":
      return "Mill";
    case "infect-poison":
      return "Infect / Poison";
    case "token-generator":
      return "Token Generators";
    case "token-multiplier":
      return "Token / Counter Multipliers";
    case "counter-synergy":
      return "Counter Synergy";
    case "sacrifice-outlet":
      return "Sacrifice Outlets";
    case "death-payoff":
      return "Death Payoffs";
    case "blink-flicker":
      return "Blink / Flicker";
    case "spell-copy":
      return "Spell Copy";
    case "cast-payoff":
      return "Cast Payoffs";
    case "graveyard-enabler":
      return "Graveyard Enablers";
    case "lifegain-engine":
      return "Lifegain Engines";
    case "untap-engine":
      return "Untap Engines";
    case "clone-copy":
      return "Clones & Copies";
    case "fog-pillowfort":
      return "Fog / Pillowfort";
    case "goad-politics":
      return "Goad / Politics";
    default:
      return fineRole.replace(/-/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
  }
}

export function formatAnchorRoleLabel(role: ReportSynergyAnchor["anchorRole"]): string {
  switch (role) {
    case "engine-multiplier":
      return "Engine Multiplier";
    case "payoff-hub":
      return "Payoff Hub";
    case "hybrid-anchor":
      return "Hybrid Anchor";
  }
}

export function formatPrerequisiteBucketLabel(bucket: string | undefined): string {
  switch (bucket) {
    case "none":
      return "Unconditional (Self-Contained)";
    case "standard-resource-setup":
      return "Standard In-Game Resource Setup";
    case "incomplete-loop-needs-in-deck-outlet":
      return "Incomplete Mandatory Loop (Needs In-Deck Outlet / Breaker)";
    case "external-opponent-dependent":
      return "External / Opponent-Dependent Condition";
    default:
      return "Standard Setup";
  }
}

export function buildCardRefResolver(basic: BasicAnalysisHandoffV7): {
  resolve: (oracleId: string, contextLabel: string) => ResolvedCardRef;
  resolveMany: (oracleIds: readonly string[], contextLabel: string) => ResolvedCardRef[];
  deckOracleIds: Set<string>;
} {
  const byOracle = new Map<string, string>();
  for (const fact of basic.cardFacts) {
    byOracle.set(fact.oracleId, fact.name);
  }
  for (const cmd of basic.snapshot.commanders) {
    if (!byOracle.has(cmd.oracleId)) byOracle.set(cmd.oracleId, cmd.name);
  }
  for (const card of basic.snapshot.mainboard) {
    if (!byOracle.has(card.oracleId)) byOracle.set(card.oracleId, card.name);
  }

  const resolve = (oracleId: string, contextLabel: string): ResolvedCardRef => {
    const name = byOracle.get(oracleId);
    if (!name) {
      throw new Error(
        `P-51@2.0.0 unresolved oracleId "${oracleId}" referenced in ${contextLabel}.`,
      );
    }
    return { oracleId, name };
  };

  const resolveMany = (oracleIds: readonly string[], contextLabel: string): ResolvedCardRef[] => {
    const unique = [...new Set(oracleIds)].sort((a, b) => a.localeCompare(b));
    return unique
      .map((id) => resolve(id, contextLabel))
      .sort((a, b) => a.name.localeCompare(b.name) || a.oracleId.localeCompare(b.oracleId));
  };

  return { resolve, resolveMany, deckOracleIds: new Set(byOracle.keys()) };
}

export function formatDimensionLabel(key: string): string {
  switch (key) {
    case "speed":
      return "Speed";
    case "consistency":
      return "Consistency";
    case "interaction":
      return "Interaction";
    case "resilience":
      return "Resilience";
    case "winConditionQuality":
      return "Win Condition Quality";
    case "resourcePressure":
      return "Resource Pressure";
    default:
      return key;
  }
}

export function validateGroundedNarrative(
  report: Omit<PlayerAnalysisReportV2, "optionalNarrative">,
  rawNarrative: ReportNarrativePackage,
): void {
  const narrative = reportNarrativePackageSchema.parse(rawNarrative);
  assertPlayerSafeProjection(narrative);

  if (narrative.snapshotHash !== report.deckOverview.snapshotHash) {
    throw new Error(
      `P-51@2.0.0 narrative snapshotHash mismatch: expected ${report.deckOverview.snapshotHash}, received ${narrative.snapshotHash}.`,
    );
  }

  const validOracles = new Set(report.evidenceIndex.deckOracleIds);
  for (const oid of narrative.citedOracleIds) {
    if (!validOracles.has(oid)) {
      throw new Error(
        `P-51@2.0.0 ungrounded narrative oracleId "${oid}" not present in deck snapshot.`,
      );
    }
  }

  const validRoutes = new Set([
    ...report.evidenceIndex.confirmedComboRouteIds,
    ...report.evidenceIndex.excludedComboRouteIds,
  ]);
  for (const rid of narrative.citedRouteIds) {
    if (!validRoutes.has(rid)) {
      throw new Error(
        `P-51@2.0.0 ungrounded narrative routeId "${rid}" not present in audited combo routes.`,
      );
    }
  }

  const validDiagnostics = new Set(report.evidenceIndex.diagnosticIds);
  for (const did of narrative.citedDiagnosticIds) {
    if (!validDiagnostics.has(did)) {
      throw new Error(
        `P-51@2.0.0 ungrounded narrative diagnosticId "${did}" not present in D-14 diagnostics.`,
      );
    }
  }

  if (
    narrative.citedPowerPointEstimate !== undefined &&
    Math.abs(narrative.citedPowerPointEstimate - report.assessments.power.pointEstimate) > 0.01
  ) {
    throw new Error(
      `P-51@2.0.0 narrative power mismatch: cited ${narrative.citedPowerPointEstimate}, authoritative R-41 is ${report.assessments.power.pointEstimate}.`,
    );
  }

  if (
    narrative.citedRecommendedBracket !== undefined &&
    narrative.citedRecommendedBracket !== report.assessments.bracket.recommendedBracket
  ) {
    throw new Error(
      `P-51@2.0.0 narrative Bracket mismatch: cited ${narrative.citedRecommendedBracket}, authoritative R-42 is ${report.assessments.bracket.recommendedBracket}.`,
    );
  }
}

export function splitNonEmptyLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function parseManaPipCounts(cost: string): {
  generic: number;
  pips: Record<string, number>;
  otherSymbols: string[];
} {
  const pips: Record<string, number> = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
  const otherSymbols: string[] = [];
  let generic = 0;
  for (const m of cost.matchAll(/\{([^}]+)\}/g)) {
    const sym = m[1].toUpperCase();
    if (/^\d+$/.test(sym)) {
      generic += Number(sym);
    } else if (sym in pips) {
      pips[sym] += 1;
    } else {
      otherSymbols.push(`{${sym}}`);
    }
  }
  return { generic, pips, otherSymbols };
}

export function formatManaPipCounts(
  generic: number,
  pips: Record<string, number>,
  otherSymbols: readonly string[],
): string {
  const parts: string[] = [];
  if (generic > 0) parts.push(`{${generic}}`);
  for (const sym of otherSymbols) parts.push(sym);
  for (const color of ["W", "U", "B", "R", "G", "C"]) {
    for (let i = 0; i < (pips[color] ?? 0); i += 1) parts.push(`{${color}}`);
  }
  return parts.length > 0 ? parts.join("") : "{0}";
}

/**
 * General printed-cost sanity guard for upstream Spellbook combo step text:
 * When a step says "cast <CardName> [with buyback] by paying {cost}", verify the written colored pip counts
 * against the card's actual printed manaCost (+ printed Buyback mana cost when buyback is specified).
 * Corrects community typos where a colored pip is accidentally duplicated (e.g. "{3}{R}{R}{R}" or "{4}{R}{R}{R}"
 * for a {1}{R}{R} + Buyback {3} spell whose legal red pip count is strictly 2) without touching legitimate
 * multi-pip buyback or kicker costs.
 */

export function normalizeComboStepPrintedCosts(
  step: string,
  cardFacts: ReadonlyArray<{
    name: string;
    faces: ReadonlyArray<{ manaCost?: string | null; oracleText?: string | null }>;
  }>,
): string {
  if (!/\bcast\b[^.\n]*\bby\s+paying\s+\{/i.test(step)) return step;
  let out = step;
  for (const card of cardFacts) {
    const frontFace = card.faces[0];
    const printedCost = frontFace?.manaCost;
    if (!printedCost) continue;
    const shortName = card.name.split("//")[0].trim();
    if (!out.toLowerCase().includes(shortName.toLowerCase())) continue;

    const escaped = shortName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rx = new RegExp(
      `(\\bcast\\s+${escaped}(?:\\s+(with\\s+buyback))?\\s+by\\s+paying\\s+)((?:\\{[^}]+\\})+)`,
      "gi",
    );
    const oracleText = frontFace.oracleText ?? "";
    const buybackMatch = /\bbuyback\s+((?:\{[^}]+\})+)/i.exec(oracleText);

    out = out.replace(
      rx,
      (fullMatch, prefix: string, withBuyback: string | undefined, writtenCost: string) => {
        const baseParsed = parseManaPipCounts(printedCost);
        const legalPips = { ...baseParsed.pips };
        let legalGeneric = baseParsed.generic;
        if (withBuyback) {
          if (buybackMatch) {
            const bbParsed = parseManaPipCounts(buybackMatch[1]);
            legalGeneric += bbParsed.generic;
            for (const c of Object.keys(legalPips)) legalPips[c] += bbParsed.pips[c];
          }
        }
        const written = parseManaPipCounts(writtenCost);
        if (written.otherSymbols.length > 0 || baseParsed.otherSymbols.length > 0) return fullMatch;
        // Only correct strictly excessive colored pips when written generic cost is <= legalGeneric (consistent with exact cost or generic discount).
        if (written.generic > legalGeneric) return fullMatch;
        let changed = false;
        const fixedPips = { ...written.pips };
        for (const c of Object.keys(fixedPips)) {
          if (fixedPips[c] > legalPips[c] && legalPips[c] > 0) {
            fixedPips[c] = legalPips[c];
            changed = true;
          }
        }
        if (!changed) return fullMatch;
        return `${prefix}${formatManaPipCounts(written.generic, fixedPips, written.otherSymbols)}`;
      },
    );
  }
  return out;
}
