const reportedPercent = (value: number | null, digits = 1) =>
  value === null ? "unquantified" : `${(value * 100).toFixed(digits)}%`;
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { NodeManifest } from "@/lib/workflow/contracts";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../01-basic-analysis/basic-v2";
import {
  classifyFastManaLand,
  computeManaCostMv,
  getCurveDisplayCost,
  getEffectiveCastableCost,
  isAlwaysTappedLandCard,
  isTrueFastManaProducer,
} from "../01-basic-analysis/mana-v2";
import { computeMoxfieldCardTypeBreakdown } from "../01-basic-analysis/roles/role-taxonomy-v3";
import type {
  AdvancedAnalysisHandoffV4,
  AdvancedAnalysisHandoffAny,
} from "../02-advanced-analysis/workflow-v2";
import type {
  ReviewEvaluationHandoff,
  StructuralDiagnostic,
} from "../03-review-and-evaluation/contracts";
import {
  detectDecisiveNonComboClosers,
  isFreeAlternativeCostCard,
} from "../03-review-and-evaluation/evaluation/feature-aggregate-v2";
import { assertPlayerSafeProjection } from "../03-review-and-evaluation/handoff";
import {
  bracketAdjustmentLeverSchema,
  dimensionExplanationSchema,
  enrichedDiagnosticSchema,
  enrichedGamePlanPathSchema,
  enrichedGamePlanPhaseSchema,
  fineRoleSummaryEntrySchema,
  functionalRoleBreakdownSchema,
  manaBaseDeepDiveSchema,
  playerAnalysisReportV2Schema,
  reportAntiSynergyHighlightSchema,
  reportCandidateLoopSchema,
  reportComboEntrySchema,
  reportDeckWinLineReachabilitySchema,
  reportExcludedComboSchema,
  reportNarrativePackageSchema,
  reportSynergyAnchorSchema,
  reportSynergyChainSchema,
  reportSynergyThemeSchema,
  rule0BriefSchema,
  situationalCostSpellReportSchema,
  type BracketAdjustmentLever,
  type DimensionExplanation,
  type EnrichedDiagnostic,
  type EnrichedGamePlanPath,
  type EnrichedGamePlanPhase,
  type FineRoleSummaryEntry,
  type FunctionalRoleBreakdown,
  type FunctionalRoleCardEntry,
  type ManaBaseDeepDive,
  type PlayerAnalysisReportV2,
  type ReportAntiSynergyHighlight,
  type ReportCandidateLoop,
  type ReportComboEntry,
  type ReportDeckWinLineReachability,
  type ReportExcludedCombo,
  type ReportNarrativePackage,
  type ReportPolicyV2,
  type ReportSynergyAnchor,
  type ReportSynergyChain,
  type ReportSynergyTheme,
  type ResolvedCardRef,
  type Rule0Brief,
  type SituationalCostSpellReport,
  type TutorSearchPoolEntry,
} from "./contracts";
import {
  buildArchetypeProfile,
  buildCardDirectoryAndHighlights,
  buildOpeningHandProfile,
  buildPlayExperienceProfile,
  buildVelocityProfile,
  buildVulnerabilityProfile,
} from "./report-enrichers-v2";

export const P51_REPORT_V2_VERSION = "2.3.0";

export const P51_REPORT_V2_MANIFEST: NodeManifest = {
  nodeId: "P-51",
  version: P51_REPORT_V2_VERSION,
  kind: "deterministic",
  responsibility:
    "Compose comprehensive, player-safe PlayerAnalysisReportV2@1 (Option A archetype, Moxfield multi-type counts, merged T1-T6 mana timeline & M1 opening-hand risk, 3-tier CR MV profile, 8x56 fine roles, 3-bucket combos with collapsed Spellbook steps, bidirectional synergy anchors, 6-dimension rationales, Bracket levers, diagnostics, protected card directory, and zero-jargon English Markdown export) without mutating scores or leaking internal data.",
  inputSchema:
    "Module4AlignedInput@1 + BasicAnalysisHandoff@7|8 + AdvancedAnalysisHandoff@4|5 + ReviewEvaluationHandoff@1 + ReportPolicyV2@1",
  outputSchema: "PlayerAnalysisReportV2@1",
  dependencies: ["M4-INPUT"],
  cachePolicy:
    "snapshot-hash + review-handoff-hash + report-policy-version + optional-narrative-hash + node-version",
  timeoutMs: 10_000,
  failurePolicy: "abort-workflow",
  owner: "report",
};

const COLOR_ORDER = ["W", "U", "B", "R", "G"] as const;
const MANA_COLOR_ORDER = ["W", "U", "B", "R", "G", "C"] as const;

function round4(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10_000) / 10_000;
}

function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

function isFreeAltCost(fact: BasicAnalysisHandoffV7["cardFacts"][number]): boolean {
  return isFreeAlternativeCostCard(fact);
}

function sanitizePlayerProse(text: string): string {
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

function formatLeverCategoryLabel(category: string): string {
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

function formatBracketRuleLabel(rule: string): string {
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

function formatGoalLabel(goal: string): string {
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

function formatSubRoleLabel(subRole: string): string {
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

function formatRoleLabel(role: string): string {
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

function formatFamilyLabel(family: string): string {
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

function formatFeasibilityStatusLabel(status: string): string {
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

function formatCommanderDependenceLabel(dep: string): string {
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

function formatSearchStatusLabel(status: string): string {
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

function formatCloserCategoryLabel(category: string): string {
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

function formatVerdictLabel(verdict: string): string {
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

function formatSituationalScopeLabel(scope: "all-players" | "controller" | "opponents"): string {
  switch (scope) {
    case "all-players":
      return "All Players (shared battlefield / table state)";
    case "controller":
      return "Your Board / Graveyard Only";
    case "opponents":
      return "Opponents Only";
  }
}

function formatOutletCategoryLabel(cat: string | undefined): string {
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

function formatMajorCategoryLabel(cat: string): string {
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

function formatFineRoleLabel(fineRole: string): string {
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

function formatAnchorRoleLabel(role: ReportSynergyAnchor["anchorRole"]): string {
  switch (role) {
    case "engine-multiplier":
      return "Engine Multiplier";
    case "payoff-hub":
      return "Payoff Hub";
    case "hybrid-anchor":
      return "Hybrid Anchor";
  }
}

function formatPrerequisiteBucketLabel(bucket: string | undefined): string {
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

export function mapDiagnosticGoalTags(
  category: StructuralDiagnostic["category"],
): EnrichedDiagnostic["goalFocusTags"] {
  switch (category) {
    case "mana-bottleneck":
      return ["mana-tempo", "improve-consistency"];
    case "commander-fragility":
      return ["increase-resilience", "improve-consistency"];
    case "role-adequacy":
      return ["improve-consistency"];
    case "target-scarcity":
      return ["improve-consistency"];
    case "anti-synergy-exposure":
      return ["increase-resilience", "preserve-theme"];
    case "zone-supply-gap":
      return ["improve-consistency", "combo-reliability"];
    case "combo-feasibility-gap":
      return ["combo-reliability", "improve-consistency"];
    case "board-dependency":
      return ["preserve-theme", "increase-resilience"];
  }
}

export function enrichDiagnostics(
  diagnostics: readonly StructuralDiagnostic[],
  resolveMany: (oracleIds: readonly string[], contextLabel: string) => ResolvedCardRef[],
): EnrichedDiagnostic[] {
  return diagnostics.map((diag) => {
    const affectedCards = resolveMany(diag.affectedOracleIds, `diagnostic:${diag.diagnosticId}`);
    const cardLabel = affectedCards.map((c) => c.name).join(" + ");
    const rawTitle =
      diag.category === "combo-feasibility-gap" && cardLabel.length > 0
        ? diag.title.replace(/combo-route-v2:[a-f0-9]+/g, cardLabel)
        : diag.title;
    const rawSummary =
      diag.category === "combo-feasibility-gap" && cardLabel.length > 0
        ? diag.summary.replace(/combo-route-v2:[a-f0-9]+/g, cardLabel)
        : diag.summary;
    return enrichedDiagnosticSchema.parse({
      diagnosticId: diag.diagnosticId,
      category: diag.category,
      severity: diag.severity,
      title: sanitizePlayerProse(rawTitle),
      summary: sanitizePlayerProse(rawSummary),
      affectedCards,
      goalFocusTags: mapDiagnosticGoalTags(diag.category),
    });
  });
}

export function buildEnrichedGamePlanPaths(
  reviewHandoff: ReviewEvaluationHandoff,
  resolveMany: (oracleIds: readonly string[], contextLabel: string) => ResolvedCardRef[],
): EnrichedGamePlanPath[] {
  const conditionalSetup = Boolean(reviewHandoff.internal.featureVector.readinessConsumption);
  const feasById = new Map(
    reviewHandoff.internal.jointFeasibility.pathFeasibilities.map((p) => [p.targetId, p]),
  );
  return reviewHandoff.publicSummary.finalPlan.paths
    .filter((p) => p.verdict !== "rejected")
    .map((path) => {
      const feas = feasById.get(path.claimId);
      if (!feas) {
        throw new Error(
          `P-51@2.0.0 missing D-14 feasibility record for plan path "${path.claimId}".`,
        );
      }
      return enrichedGamePlanPathSchema.parse({
        claimId: path.claimId,
        summary: sanitizePlayerProse(path.description),
        verdict: path.verdict as "accepted" | "unresolved",
        commanderDependence: path.commanderDependence,
        requiredZones: [...path.requiredZones],
        actions: [...path.actions],
        interruptions: [...path.interruptions],
        recovery: path.recovery,
        manaThreshold: path.manaThreshold,
        keySlots: resolveMany(path.keySlotOracleIds, `plan-path:keySlots:${path.claimId}`),
        evidenceCards: resolveMany(path.evidenceOracleIds, `plan-path:evidence:${path.claimId}`),
        feasibility: {
          status: conditionalSetup
            ? path.verdict === "accepted"
              ? "conditional-feasible"
              : "inactive"
            : feas.status,
          earliestViableTurn: conditionalSetup ? null : feas.earliestViableTurn,
          typicalViableTurn: conditionalSetup ? null : feas.typicalViableTurn,
          turn5JointProbability: conditionalSetup ? null : feas.turn5JointProbability,
          turn7JointProbability: conditionalSetup ? null : feas.turn7JointProbability,
          turn10JointProbability: conditionalSetup ? null : feas.turn10JointProbability,
          commanderTaxFragility: conditionalSetup ? null : feas.commanderTaxImpact.fragilityScore,
          commanderTaxBaseline: conditionalSetup
            ? null
            : feas.commanderTaxImpact.baselineTurnOnCurve,
          commanderTaxAfterOneRemoval: conditionalSetup
            ? null
            : feas.commanderTaxImpact.afterOneRemoval,
          commanderTaxAfterTwoRemovals: conditionalSetup
            ? null
            : feas.commanderTaxImpact.afterTwoRemovals,
          blockingFactors: conditionalSetup
            ? [
                "Setup access is assessed conditionally; full route execution and disruption frequency are not quantified.",
              ]
            : [...feas.blockingFactors],
          timeline: conditionalSetup
            ? []
            : feas.timeline.map((pt) => ({
                turn: pt.turn,
                acquisitionProbability: pt.acquisitionProbability,
                manaProbability: pt.manaProbability,
                zoneTimingFactor: pt.zoneTimingFactor,
                jointProbability: pt.jointProbability,
              })),
        },
      });
    });
}

export function computeBracketAdjustmentLevers(
  reviewHandoff: ReviewEvaluationHandoff,
  resolveMany: (oracleIds: readonly string[], contextLabel: string) => ResolvedCardRef[],
): BracketAdjustmentLever[] {
  const bracket = reviewHandoff.publicSummary.bracketAssessment;
  const objectiveHits = bracket.hits.filter((h) => h.rule !== "player-intent-declared");
  if (objectiveHits.length === 0) return [];

  const currentFloor = bracket.floorBracket;
  const levers: BracketAdjustmentLever[] = [];

  type LeverGroup = {
    category: BracketAdjustmentLever["category"];
    rules: readonly string[];
    label: string;
  };
  const hasEarlyTwoCardRule = objectiveHits.some(
    (h) =>
      h.rule === "two-card-combo" ||
      h.rule === "two-card-combo-early" ||
      h.rule === "two-card-combo-setup-early",
  );
  const hasLateTwoCardRule = objectiveHits.some((h) => h.rule === "two-card-combo-late");
  const groups: LeverGroup[] = [
    {
      category: "game-changers",
      rules: [
        "game-changers-1-to-3",
        "game-changers-4-plus",
        "game-changers-4-to-6",
        "game-changers-7-plus",
      ],
      label: "Game Changer(s)",
    },
    {
      category: "permanent-fast-mana",
      rules: ["permanent-fast-mana-1-to-3", "permanent-fast-mana-4-plus"],
      label: "Permanent Fast Mana Game Changer(s)",
    },
    {
      category: hasEarlyTwoCardRule ? "early-two-card-combos" : "bracket-4-combos",
      rules: [
        "two-card-combo",
        "two-card-combo-early",
        "two-card-combo-setup-early",
        "spellbook-combo-bracket-4",
      ],
      label: hasEarlyTwoCardRule
        ? "Bracket 4 combo piece(s)"
        : "Bracket 4 multi-card combo piece(s)",
    },
    {
      category: hasLateTwoCardRule ? "late-two-card-combos" : "bracket-3-combos",
      rules: ["two-card-combo-late", "spellbook-combo-bracket-3"],
      label: hasLateTwoCardRule
        ? "Bracket 3 combo piece(s)"
        : "Bracket 3 multi-card combo piece(s)",
    },
    ...(objectiveHits.some((hit) => hit.rule === "two-card-combo-window-unquantified")
      ? [
          {
            category: (objectiveHits.some(
              (hit) => hit.rule === "two-card-combo-window-unquantified" && hit.minimumBracket >= 4,
            )
              ? "bracket-4-combos"
              : "bracket-3-combos") as LeverGroup["category"],
            rules: ["two-card-combo-window-unquantified"],
            label: "classified combo piece(s); completion timing unquantified",
          },
        ]
      : []),
    {
      category: "extra-turns",
      rules: ["extra-turn", "extra-turn-chaining"],
      label: "extra-turn card(s)",
    },
    {
      category: "mass-land-denial",
      rules: ["mass-land-denial"],
      label: "mass land denial card(s)",
    },
    {
      category: "cedh-metagame-profile",
      rules: ["cedh-metagame-profile"],
      label: "cEDH fast-mana / Game Changer core",
    },
  ];

  for (const group of groups) {
    const matching = objectiveHits.filter((h) => group.rules.includes(h.rule));
    if (matching.length === 0) continue;
    if (
      group.category === "cedh-metagame-profile" &&
      objectiveHits.some(
        (h) =>
          h.rule === "game-changers-4-plus" ||
          h.rule === "game-changers-4-to-6" ||
          h.rule === "game-changers-7-plus" ||
          h.rule === "game-changers-1-to-3",
      )
    ) {
      continue;
    }
    const affectedIds = [...new Set(matching.flatMap((h) => h.oracleIds))];
    if (affectedIds.length === 0) continue;

    const remainingHits = objectiveHits.filter((h) => {
      if (group.rules.includes(h.rule)) return false;
      if (
        group.category === "game-changers" &&
        (h.rule === "permanent-fast-mana-1-to-3" || h.rule === "permanent-fast-mana-4-plus")
      ) {
        return false;
      }
      if (
        (group.category === "game-changers" || group.category === "early-two-card-combos") &&
        h.rule === "cedh-metagame-profile"
      ) {
        return false;
      }
      return true;
    });
    const projectedFloor = remainingHits.reduce((mx, h) => Math.max(mx, h.minimumBracket), 1);
    const tiesForCurrentFloor = matching.some((h) => h.minimumBracket === currentFloor);
    if (
      projectedFloor >= currentFloor &&
      !tiesForCurrentFloor &&
      group.category !== "game-changers" &&
      group.category !== "early-two-card-combos"
    ) {
      continue;
    }

    const affectedCards = resolveMany(affectedIds, `bracket-lever:${group.category}`);
    const previewNames = affectedCards
      .slice(0, 4)
      .map((c) => c.name)
      .join(", ");
    const suffix = affectedCards.length > 4 ? ` (+${affectedCards.length - 4} more)` : "";
    const floorImpact =
      projectedFloor < currentFloor
        ? `lowers the objective Bracket floor from ${currentFloor} to ${projectedFloor}`
        : `reduces Bracket ${currentFloor} triggers (other rules still hold the floor at ${projectedFloor})`;

    levers.push(
      bracketAdjustmentLeverSchema.parse({
        schemaVersion: "BracketAdjustmentLever@1",
        leverId: `lever:${group.category}:${hash({ category: group.category, affectedIds }).slice(0, 12)}`,
        category: group.category,
        currentFloorBracket: currentFloor,
        projectedFloorIfRemoved: projectedFloor,
        affectedCards,
        summary: `Removing ${affectedCards.length} ${group.label} (${previewNames}${suffix}) ${floorImpact}.`,
      }),
    );
  }

  return levers.sort(
    (a, b) =>
      b.currentFloorBracket -
        b.projectedFloorIfRemoved -
        (a.currentFloorBracket - a.projectedFloorIfRemoved) ||
      a.affectedCards.length - b.affectedCards.length ||
      a.leverId.localeCompare(b.leverId),
  );
}

export function buildAntiSynergyHighlights(
  advanced: AdvancedAnalysisHandoffV4,
  reviewHandoff: ReviewEvaluationHandoff,
  resolve: (oracleId: string, contextLabel: string) => ResolvedCardRef,
  resolveMany: (oracleIds: readonly string[], contextLabel: string) => ResolvedCardRef[],
  maxSampleMembers: number,
): ReportAntiSynergyHighlight[] {
  const verdictByClusterId = new Map<string, "accepted" | "rejected" | "unresolved">();
  for (const entry of reviewHandoff.internal.finalLedger.entries) {
    if (entry.kind === "anti-synergy-cluster") {
      verdictByClusterId.set(entry.sourceId, entry.finalVerdict);
    }
  }

  const clusters = new Map<
    string,
    {
      family: AdvancedAnalysisHandoffV4["mechanisms"]["relations"][number]["family"];
      sourceOracleId: string | null;
      affectedOracleIds: Set<string>;
      relationCount: number;
    }
  >();

  for (const rel of advanced.mechanisms.relations) {
    if (rel.polarity !== "anti-synergy") continue;
    const isClique = rel.family === "shared-graveyard-card";
    const clusterKey = isClique ? `${rel.family}::clique` : `${rel.family}::${rel.from.oracleId}`;
    const existing = clusters.get(clusterKey) ?? {
      family: rel.family,
      sourceOracleId: isClique ? null : rel.from.oracleId,
      affectedOracleIds: new Set<string>(),
      relationCount: 0,
    };
    existing.affectedOracleIds.add(rel.from.oracleId);
    existing.affectedOracleIds.add(rel.to.oracleId);
    existing.relationCount += 1;
    clusters.set(clusterKey, existing);
  }

  const highlights: ReportAntiSynergyHighlight[] = [];
  for (const [clusterKey, cluster] of clusters.entries()) {
    const clusterHash = hash({
      clusterKey,
      family: cluster.family,
      sourceOracleId: cluster.sourceOracleId,
    });
    const verdict = verdictByClusterId.get(clusterHash) ?? "unresolved";
    if (verdict === "rejected") continue;

    const allAffected = resolveMany([...cluster.affectedOracleIds], `anti-synergy:${clusterHash}`);
    highlights.push(
      reportAntiSynergyHighlightSchema.parse({
        family: cluster.family,
        source: cluster.sourceOracleId
          ? resolve(cluster.sourceOracleId, `anti-synergy-source:${clusterHash}`)
          : null,
        affectedCardCount: allAffected.length,
        relationCount: cluster.relationCount,
        verdict,
        sampleAffectedCards: allAffected.slice(0, maxSampleMembers),
      }),
    );
  }

  return highlights.sort(
    (a, b) => b.relationCount - a.relationCount || a.family.localeCompare(b.family),
  );
}

export function buildManaBaseDeepDive(
  basic: BasicAnalysisHandoffV7,
  reviewHandoff: ReviewEvaluationHandoff,
  policy: ReportPolicyV2,
  resolve: (oracleId: string, contextLabel: string) => ResolvedCardRef,
  resolveMany: (oracleIds: readonly string[], contextLabel: string) => ResolvedCardRef[],
): ManaBaseDeepDive {
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const allCards = [...basic.snapshot.commanders, ...basic.snapshot.mainboard];
  const totalDeckCards = allCards.reduce((sum, c) => sum + c.quantity, 0);

  // Mana curve histogram (nonlands) + median MV + free alt-cost spells.
  const buckets = new Map<ManaBaseDeepDive["manaCurve"][number]["bucket"], number>([
    ["0", 0],
    ["1", 0],
    ["2", 0],
    ["3", 0],
    ["4", 0],
    ["5", 0],
    ["6", 0],
    ["7+", 0],
  ]);
  const nonlandMvs: number[] = [];
  const freeSpellIds: string[] = [];
  const typeCounts = new Map<string, number>();
  const primaryTypeOrder = [
    "Creature",
    "Instant",
    "Sorcery",
    "Artifact",
    "Enchantment",
    "Planeswalker",
    "Battle",
    "Land",
  ];

  for (const card of allCards) {
    const fact = factByOracle.get(card.oracleId);
    const frontTypes =
      fact?.faces[0]?.cardTypes ??
      (card.faceData[0]?.typeLine ?? card.typeLine).split("—")[0].split(/\s+/);
    const isLand = frontTypes.includes("Land");

    for (const t of primaryTypeOrder) {
      if (frontTypes.includes(t)) {
        typeCounts.set(t, (typeCounts.get(t) ?? 0) + card.quantity);
      }
    }

    if (!isLand) {
      const castMv = getCurveDisplayCost(fact ?? card).manaValue;
      const mv = Math.max(0, Math.round(castMv));
      const key = (mv >= 7 ? "7+" : String(mv)) as ManaBaseDeepDive["manaCurve"][number]["bucket"];
      buckets.set(key, (buckets.get(key) ?? 0) + card.quantity);
      for (let i = 0; i < card.quantity; i += 1) nonlandMvs.push(castMv);
      if (fact && isFreeAltCost(fact)) freeSpellIds.push(card.oracleId);
    }
  }

  nonlandMvs.sort((a, b) => a - b);
  const nonlandTotal = Math.max(1, nonlandMvs.length);
  const medianNonlandManaValue =
    nonlandMvs.length === 0
      ? 0
      : nonlandMvs.length % 2 === 1
        ? nonlandMvs[(nonlandMvs.length - 1) / 2]
        : (nonlandMvs[nonlandMvs.length / 2 - 1] + nonlandMvs[nonlandMvs.length / 2]) / 2;

  const manaCurve = [...buckets.entries()].map(([bucket, count]) => ({
    bucket,
    count,
    share: round4(count / nonlandTotal),
  }));

  const moxTypes = computeMoxfieldCardTypeBreakdown(basic.cardFacts);
  const typeBreakdown = primaryTypeOrder
    .filter((t) => (moxTypes.counts[t] ?? typeCounts.get(t) ?? 0) > 0)
    .map((cardType) => {
      const count = moxTypes.counts[cardType] ?? typeCounts.get(cardType) ?? 0;
      return { cardType, count, share: round4(count / Math.max(1, totalDeckCards)) };
    });

  // Color pip demand vs. source supply.
  const totalPips = MANA_COLOR_ORDER.reduce(
    (sum, c) => sum + (basic.manaAnalysis.pipDemand[c] ?? 0),
    0,
  );
  const identitySet = new Set(basic.snapshot.commanders.flatMap((c) => c.colorIdentity));
  const colorBreakdown = MANA_COLOR_ORDER.filter(
    (c) =>
      identitySet.has(c) ||
      (basic.manaAnalysis.pipDemand[c] ?? 0) > 0 ||
      (basic.manaAnalysis.landSources[c] ?? 0) > 0,
  ).map((color) => {
    const pipDemand = round2(basic.manaAnalysis.pipDemand[color] ?? 0);
    const landSources = Math.round(basic.manaAnalysis.landSources[color] ?? 0);
    const producerSources = Math.round(basic.manaAnalysis.producerSources[color] ?? 0);
    return {
      color,
      pipDemand,
      pipShare: totalPips > 0 ? round4(pipDemand / totalPips) : 0,
      landSources,
      producerSources,
      totalSources: landSources + producerSources,
    };
  });

  // Always-tapped land cards (unified with D-12 classifyLandEntryProfile so summary count and card list always match).
  const alwaysTappedIds = basic.snapshot.mainboard
    .filter((card) => isAlwaysTappedLandCard(card))
    .map((c) => c.oracleId);

  const untapperIds = basic.capabilityFeatures.entryUntappers.map((u) => u.oracleId);
  const battlefieldLandGrants = basic.staticCharacteristics.battlefieldContinuousGrants.map(
    (g) => ({
      source: resolve(g.sourceOracleId, "manaBase.battlefieldLandGrants"),
      effectKind: g.effectKind,
      grantedSubtypes: [...g.grantedSubtypes],
      statement: g.statement,
    }),
  );

  // Situational self-cost-reduction spells (e.g. Blasphemous Act, Treasure Cruise, The Great Henge)
  // analyzed across empty / moderate / crowded scenarios with colored-pip floors preserved.
  const situationalCostSpells: SituationalCostSpellReport[] = basic.manaAnalysis.cards
    .filter((c) => Boolean(c.situationalCost))
    .map((c) => {
      const fact = factByOracle.get(c.oracleId);
      const sit = c.situationalCost!;
      return situationalCostSpellReportSchema.parse({
        card: resolve(c.oracleId, "manaBase.situationalCostSpells"),
        printedCost: fact?.faces[0]?.manaCost ?? null,
        printedManaValue: sit.printedManaValue,
        scope: sit.scope,
        scopeLabel: formatSituationalScopeLabel(sit.scope),
        reductionTarget: sit.ruleSnippet,
        minColoredMana: sit.minColoredMana,
        unconditionalOnCurveProbability: round4(c.producerAwareOnCurve),
        scenarios: sit.examples.map((s) => ({
          label: s.label,
          assumedCount: s.assumedUnits,
          effectiveManaCost: s.effectiveManaCostLabel,
          effectiveManaValue: Math.round(s.effectiveManaValue),
          targetTurn: s.targetTurn,
          producerAwareProbability: round4(s.producerAwareProbability),
        })),
      });
    })
    .sort(
      (a, b) => b.printedManaValue - a.printedManaValue || a.card.name.localeCompare(b.card.name),
    );

  // Castability bottlenecks (lowest producerAwareOnCurve non-free castable spells).
  // Exclude high-MV self-cost-reduction spells (e.g. Vanquish the Horde, Blasphemous Act, Treasure Cruise)
  // whose reduced floor is significantly cheaper than printed MV — they are shown in the dedicated Situational Cost table instead.
  const castabilityBottlenecks = basic.manaAnalysis.cards
    .filter((c) => {
      const fact = factByOracle.get(c.oracleId);
      if (fact && isFreeAltCost(fact) && fact.manaValue >= 3) return false;
      if (
        c.situationalCost &&
        c.situationalCost.printedManaValue >= 5 &&
        (c.situationalCost.examples.some(
          (s) => s.assumedUnits > 0 && s.producerAwareProbability >= 0.7,
        ) ||
          c.situationalCost.minColoredMana <= c.situationalCost.printedManaValue - 3)
      ) {
        return false;
      }
      return c.targetTurn >= 2 && c.producerAwareOnCurve < 0.85;
    })
    .sort((a, b) => a.producerAwareOnCurve - b.producerAwareOnCurve || a.name.localeCompare(b.name))
    .slice(0, policy.maxCastabilityBottlenecks)
    .map((c) => {
      const fact = factByOracle.get(c.oracleId);
      const effCast = fact ? getEffectiveCastableCost(fact) : null;
      return {
        card: resolve(c.oracleId, "manaBase.castabilityBottlenecks"),
        manaCost: effCast?.manaCost ?? fact?.faces[0]?.manaCost ?? null,
        targetTurn: c.targetTurn,
        landOnlyOnCurve: round4(c.landOnlyOnCurve),
        tappedAdjustedOnCurve: round4(c.tappedAdjustedOnCurve),
        producerAwareOnCurve: round4(c.producerAwareOnCurve),
      };
    });

  // Acceleration profile — unified Fast Mana (mana-positive or 0-MV immediate spells/rocks/rituals of any MV + Fast Mana Lands).
  const fastManaProducers = basic.capabilityFeatures.manaProducers.filter((p) => {
    const fact = factByOracle.get(p.oracleId);
    return fact ? isTrueFastManaProducer(p, fact) : p.manaValue <= 1;
  });
  const fastManaLandFacts = basic.cardFacts.filter(
    (f) => f.faces[0]?.cardTypes.includes("Land") && classifyFastManaLand(f) !== null,
  );
  const fastManaOracleSet = new Set([
    ...fastManaProducers.map((p) => p.oracleId),
    ...fastManaLandFacts.map((f) => f.oracleId),
  ]);
  const twoMvProducers = basic.capabilityFeatures.manaProducers.filter(
    (p) => !fastManaOracleSet.has(p.oracleId) && p.manaValue > 1 && p.manaValue <= 2,
  );
  const threePlusProducers = basic.capabilityFeatures.manaProducers.filter(
    (p) => !fastManaOracleSet.has(p.oracleId) && p.manaValue > 2,
  );
  const rituals = basic.capabilityFeatures.manaProducers.filter((p) => p.consumesSource);
  const turn4Drop = basic.manaAnalysis.landDrops.find((l) => l.turn === 4)?.probability ?? 0;

  // M1 opening-hand & mana-screw profile (combining D-12 openingManaProfile + D-14 manaScrewProfile).
  const rawOpen = basic.manaAnalysis.openingManaProfile;
  const screw = reviewHandoff.internal.jointFeasibility.manaScrewProfile;
  const openingManaProfile =
    rawOpen || screw
      ? {
          totalLandSources: screw?.totalLandSources ?? rawOpen!.totalLandSources,
          weightedFastManaSources: round2(
            screw?.weightedFastManaSources ?? rawOpen!.weightedFastManaSources,
          ),
          effectiveOpeningManaSources: round2(
            screw?.effectiveOpeningManaSources ?? rawOpen!.effectiveOpeningManaSources,
          ),
          mulliganAdjustedUnkeepableProb: round4(
            screw?.mulliganAdjustedUnkeepableProb ??
              rawOpen!.withOneFreeMulligan.underTwoManaProbability,
          ),
          mulliganAdjustedZeroLandProb: round4(
            screw?.mulliganAdjustedZeroLandProb ?? rawOpen!.withOneFreeMulligan.zeroLandProbability,
          ),
          screwRiskLevel: screw?.riskLevel ?? "none",
          effectiveScrewRisk: round4(
            screw?.effectiveScrewRisk ?? rawOpen!.withOneFreeMulligan.underTwoManaProbability,
          ),
          landDiscardFrictionCards: resolveMany(
            screw?.landDiscardFrictionOracleIds ?? rawOpen?.landDiscardFrictionOracleIds ?? [],
            "manaBase.landDiscardFriction",
          ),
        }
      : undefined;

  // 3-tier CR Mana Value profile (Non-Stack Rules MV / Spell Stack MV / Actual Mana Spent Floor).
  const rawMvProf = basic.manaAnalysis.manaValueProfile;
  let manaValueProfile: ManaBaseDeepDive["manaValueProfile"];
  if (rawMvProf) {
    const nonlandManaCards = basic.manaAnalysis.cards.filter((c) => {
      const f = factByOracle.get(c.oracleId);
      return Boolean(f && !f.faces[0]?.cardTypes.includes("Land"));
    });
    const nlCopies = Math.max(
      1,
      nonlandManaCards.reduce((s, c) => s + c.quantity, 0),
    );
    const spellStackAvgMv = round2(
      nonlandManaCards.reduce(
        (s, c) => s + (c.spellStackManaValue ?? c.castableManaValue ?? 0) * c.quantity,
        0,
      ) / nlCopies,
    );
    const effectiveSpentAvgMv = round2(
      nonlandManaCards.reduce(
        (s, c) => s + (c.effectiveManaSpentFloor ?? c.castableManaValue ?? 0) * c.quantity,
        0,
      ) / nlCopies,
    );
    manaValueProfile = {
      castableAvgMv: round2(rawMvProf.averageCastableNonlandMv),
      rulesAvgMv: round2(rawMvProf.averageRulesNonlandMv),
      spellStackAvgMv,
      effectiveSpentAvgMv,
      highRulesMvCount: rawMvProf.highRulesMvCardCount,
      zeroSpentSpellCount: rawMvProf.freeOrZeroManaSpentSpellCount,
      caresAboutCardRulesMvCards: resolveMany(
        rawMvProf.caresAboutCardRulesMvOracleIds,
        "manaBase.caresRulesMv",
      ),
      caresAboutSpellStackMvCards: resolveMany(
        rawMvProf.caresAboutSpellStackMvOracleIds,
        "manaBase.caresStackMv",
      ),
      caresAboutManaSpentCards: resolveMany(
        rawMvProf.caresAboutManaSpentOracleIds,
        "manaBase.caresSpentMv",
      ),
    };
  }

  return manaBaseDeepDiveSchema.parse({
    manaCurve,
    averageNonlandManaValue: reviewHandoff.internal.featureVector.features.averageNonlandManaValue,
    medianNonlandManaValue: round2(medianNonlandManaValue),
    earlySpellDensity: reviewHandoff.internal.featureVector.features.earlySpellDensity,
    freeAlternativeCostSpells: resolveMany(freeSpellIds, "manaBase.freeAlternativeCostSpells"),
    typeBreakdown,
    landDropTimeline: basic.manaAnalysis.landDrops.map((l) => ({
      turn: l.turn,
      probability: round4(l.probability),
    })),
    colorBreakdown,
    landSummary: {
      totalLandSources: basic.manaAnalysis.quantities.totalLandSources,
      frontLandCount: basic.manaAnalysis.quantities.frontLandCount,
      mdfcBackLandCount: basic.manaAnalysis.quantities.mdfcBackLandCount,
      untappedLands: basic.manaAnalysis.quantities.untappedLands,
      conditionalTappedLands: basic.manaAnalysis.quantities.conditionalTappedLands,
      alwaysTappedLands: basic.manaAnalysis.quantities.alwaysTappedLands,
      bounceLands: basic.manaAnalysis.quantities.bounceLands,
      fetchLands: basic.manaAnalysis.quantities.fetchLands,
      nonlandProducers: basic.manaAnalysis.quantities.nonlandProducers,
      turn4LandDropProbability: round4(turn4Drop),
      alwaysTappedLandCards: resolveMany(alwaysTappedIds, "manaBase.alwaysTappedLandCards"),
      entryUntappers: resolveMany(untapperIds, "manaBase.entryUntappers"),
      battlefieldLandGrants,
    },
    castabilityBottlenecks,
    ...(situationalCostSpells.length > 0 ? { situationalCostSpells } : {}),
    ...(openingManaProfile ? { openingManaProfile } : {}),
    ...(manaValueProfile ? { manaValueProfile } : {}),
    accelerationProfile: {
      fastManaZeroOneMvCount:
        fastManaProducers.reduce((sum, p) => sum + p.quantity, 0) +
        fastManaLandFacts.reduce((sum, f) => sum + f.quantity, 0),
      twoMvRampCount: twoMvProducers.reduce((sum, p) => sum + p.quantity, 0),
      threePlusMvRampCount: threePlusProducers.reduce((sum, p) => sum + p.quantity, 0),
      ritualBurstCount: rituals.reduce((sum, p) => sum + p.quantity, 0),
      costReductionCount: basic.capabilityFeatures.costReductions.reduce(
        (sum, c) => sum + c.quantity,
        0,
      ),
      fastManaCards: resolveMany([...fastManaOracleSet], "manaBase.fastManaCards"),
      costReductionSummaries: basic.capabilityFeatures.costReductions.map((cr) => {
        const matchingCopyCount = cr.matchingOracleIds.reduce(
          (sum, id) => sum + (factByOracle.get(id)?.quantity ?? 1),
          0,
        );
        return {
          card: resolve(cr.oracleId, "manaBase.costReductions"),
          genericAmount: cr.genericAmount,
          matchingCardCount: cr.matchingOracleIds.length,
          matchingCopyCount,
          statement: sanitizePlayerProse(cr.statement),
        };
      }),
    },
  });
}

export function buildFunctionalRoles(
  basic: BasicAnalysisHandoffV7,
  reviewHandoff: ReviewEvaluationHandoff,
  resolve: (oracleId: string, contextLabel: string) => ResolvedCardRef,
  resolveMany: (oracleIds: readonly string[], contextLabel: string) => ResolvedCardRef[],
): FunctionalRoleBreakdown {
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const commanderIds = new Set(basic.snapshot.commanders.map((c) => c.oracleId));
  const fineRolesRaw = basic.capabilityFeatures.fineRoles ?? [];

  const fineEntriesByRoleAndOracle = new Map<string, typeof fineRolesRaw>();
  for (const fr of fineRolesRaw) {
    const k = `${fr.majorCategory}::${fr.oracleId}`;
    const arr = fineEntriesByRoleAndOracle.get(k) ?? [];
    arr.push(fr);
    fineEntriesByRoleAndOracle.set(k, arr);
  }

  const buildRoleCards = (
    roleName: "draw-selection" | "mana-acceleration" | "interaction" | "tutor" | "recursion",
  ): FunctionalRoleCardEntry[] => {
    const byOracle = new Map<
      string,
      {
        repeatable: boolean;
        subRoles: Set<string>;
        fineRoles: Set<string>;
        agency?: "self-contained" | "opponent-driven" | "setup-dependent";
        drawQuality?:
          | "selection-plus-draw"
          | "blind-draw"
          | "pure-topdeck-selection"
          | "impulse-or-topdeck-play";
      }
    >();
    for (const r of basic.capabilityFeatures.roles) {
      if (r.role !== roleName) continue;
      if (r.status === "unresolved") continue;
      const prev = byOracle.get(r.oracleId) ?? {
        repeatable: false,
        subRoles: new Set<string>(),
        fineRoles: new Set<string>(),
      };
      // For draw-selection, mark repeatable ★ strictly for repeatable hand-replenishing draw (not pure topdeck scry/surveil).
      const fineForCard = fineEntriesByRoleAndOracle.get(`${roleName}::${r.oracleId}`) ?? [];
      const isPureTopdeckOnly =
        roleName === "draw-selection" &&
        fineForCard.length > 0 &&
        fineForCard.every((fr) => fr.structuralTraits?.drawQuality === "pure-topdeck-selection");
      const countsAsRepeatable =
        roleName === "draw-selection"
          ? r.repeatable && r.subRole === "card-advantage" && !isPureTopdeckOnly
          : r.repeatable;
      prev.repeatable = prev.repeatable || countsAsRepeatable;
      if (r.subRole) prev.subRoles.add(r.subRole);
      byOracle.set(r.oracleId, prev);
    }
    for (const fr of fineRolesRaw) {
      if (fr.majorCategory !== roleName) continue;
      // Keep dual/fixing lands in Detailed Role Breakdown ("Mana Fixing") rather than bloating Mana Acceleration.
      if (roleName === "mana-acceleration" && fr.fineRole === "mana-fixing") continue;
      const prev = byOracle.get(fr.oracleId) ?? {
        repeatable: false,
        subRoles: new Set<string>(),
        fineRoles: new Set<string>(),
      };
      prev.fineRoles.add(fr.fineRole);
      if (roleName === "draw-selection") {
        if (fr.repeatable && fr.structuralTraits?.drawQuality !== "pure-topdeck-selection") {
          prev.repeatable = true;
        }
        const dq = fr.structuralTraits?.drawQuality;
        if (dq) {
          // Prefer hand-replenishing quality over pure-topdeck if a card has both.
          if (!prev.drawQuality || prev.drawQuality === "pure-topdeck-selection") {
            prev.drawQuality = dq;
          }
        }
      } else if (fr.repeatable) {
        prev.repeatable = true;
      }
      const ag = fr.structuralTraits?.agency;
      if (ag) {
        if (!prev.agency || prev.agency === "setup-dependent" || ag === "opponent-driven") {
          prev.agency = ag;
        }
      }
      byOracle.set(fr.oracleId, prev);
    }

    return [...byOracle.entries()]
      .filter(([, info]) => {
        if (roleName !== "draw-selection") return true;
        // Pure topdeck scry/surveil cards with 0 cards drawn (e.g. Twilight Diviner, Crystal Ball, Faerie Seer)
        // belong in Detailed Functional Role Breakdown ("Card Selection"), not "Card Draw & Advantage".
        if (
          info.drawQuality === "pure-topdeck-selection" &&
          !info.subRoles.has("card-advantage") &&
          ![...info.fineRoles].some((fr) => fr !== "card-selection")
        ) {
          return false;
        }
        return true;
      })
      .map(([oracleId, info]) => {
        const fact = factByOracle.get(oracleId);
        const displayCost =
          fact && !fact.faces[0]?.cardTypes.includes("Land") ? getCurveDisplayCost(fact) : null;
        const isInstantOrFlash = Boolean(
          fact?.faces.some(
            (face) =>
              face.cardTypes.includes("Instant") || /\bflash\b/i.test(face.oracleText ?? ""),
          ),
        );
        return {
          card: resolve(oracleId, `functionalRoles:${roleName}`),
          manaValue: displayCost ? displayCost.manaValue : (fact?.manaValue ?? 0),
          manaCost: displayCost?.manaCost ?? fact?.faces[0]?.manaCost ?? null,
          repeatable: info.repeatable,
          isCommander: commanderIds.has(oracleId),
          isInstantOrFlash,
          isFreeAltCost: Boolean(fact && isFreeAltCost(fact)),
          subRoles: [...info.subRoles].sort(),
          ...(info.fineRoles.size > 0 ? { fineRoles: [...info.fineRoles].sort() } : {}),
          ...(info.agency ? { agency: info.agency } : {}),
          ...(info.drawQuality ? { drawQuality: info.drawQuality } : {}),
        };
      })
      .sort((a, b) => a.manaValue - b.manaValue || a.card.name.localeCompare(b.card.name));
  };

  const drawCards = buildRoleCards("draw-selection");
  const rampCards = buildRoleCards("mana-acceleration");
  const interactionCards = buildRoleCards("interaction");
  const tutorCards = buildRoleCards("tutor");
  const recursionCards = buildRoleCards("recursion");

  const subRoleMap = new Map<string, Set<string>>();
  for (const r of basic.capabilityFeatures.roles) {
    if (r.role === "interaction" && r.subRole) {
      const set = subRoleMap.get(r.subRole) ?? new Set<string>();
      set.add(r.oracleId);
      subRoleMap.set(r.subRole, set);
    }
  }
  for (const fr of fineRolesRaw) {
    if (fr.majorCategory !== "interaction") continue;
    const mapped =
      fr.fineRole === "stack-redirect" || fr.fineRole === "protection-evasion"
        ? "protection"
        : fr.fineRole === "spot-removal" || fr.fineRole === "edict"
          ? "single-removal"
          : fr.fineRole === "board-wipe"
            ? "board-wipe"
            : fr.fineRole === "counterspell"
              ? "counterspell"
              : fr.fineRole === "graveyard-hate"
                ? "graveyard-hate"
                : fr.fineRole === "stax" || fr.fineRole === "taxes" || fr.fineRole === "mld"
                  ? "stax-lock"
                  : fr.fineRole === "theft"
                    ? "theft-control"
                    : null;
    if (mapped) {
      const set = subRoleMap.get(mapped) ?? new Set<string>();
      set.add(fr.oracleId);
      subRoleMap.set(mapped, set);
    }
  }
  const bySubRole = [...subRoleMap.entries()]
    .map(([subRole, ids]) => ({
      subRole,
      count: ids.size,
      cards: resolveMany([...ids], `interaction-subrole:${subRole}`),
    }))
    .sort((a, b) => b.count - a.count || a.subRole.localeCompare(b.subRole));

  // Build 8x56 structured fine-role summary for Section 4 & P-52 Assistant Pack.
  const fineGroupMap = new Map<
    string,
    {
      majorCategory: FineRoleSummaryEntry["majorCategory"];
      fineRole: string;
      oracleIds: Set<string>;
      repeatableIds: Set<string>;
      setupDependentCount: number;
      opponentDrivenCount: number;
      selectionPlusDrawCount: number;
      pureTopdeckCount: number;
    }
  >();
  for (const fr of fineRolesRaw) {
    const key = `${fr.majorCategory}::${fr.fineRole}`;
    const entry = fineGroupMap.get(key) ?? {
      majorCategory: fr.majorCategory,
      fineRole: fr.fineRole,
      oracleIds: new Set<string>(),
      repeatableIds: new Set<string>(),
      setupDependentCount: 0,
      opponentDrivenCount: 0,
      selectionPlusDrawCount: 0,
      pureTopdeckCount: 0,
    };
    const isNewOracle = !entry.oracleIds.has(fr.oracleId);
    entry.oracleIds.add(fr.oracleId);
    if (fr.repeatable && fr.structuralTraits?.drawQuality !== "pure-topdeck-selection") {
      entry.repeatableIds.add(fr.oracleId);
    }
    if (isNewOracle) {
      if (
        fr.structuralTraits?.agency === "setup-dependent" ||
        fr.efficiencyHint === "passive-engine"
      )
        entry.setupDependentCount += 1;
      if (fr.structuralTraits?.agency === "opponent-driven" && fr.repeatable)
        entry.opponentDrivenCount += 1;
      if (fr.structuralTraits?.drawQuality === "selection-plus-draw")
        entry.selectionPlusDrawCount += 1;
      if (fr.structuralTraits?.drawQuality === "pure-topdeck-selection")
        entry.pureTopdeckCount += 1;
    }
    fineGroupMap.set(key, entry);
  }
  const majorOrder: Record<FineRoleSummaryEntry["majorCategory"], number> = {
    "mana-acceleration": 0,
    "draw-selection": 1,
    tutor: 2,
    recursion: 3,
    interaction: 4,
    "win-condition": 5,
    "engine-synergy": 6,
    "utility-tempo": 7,
  };
  const fineRoleSummary: FineRoleSummaryEntry[] = [...fineGroupMap.values()]
    .map((g) => {
      const notes: string[] = [];
      if (g.opponentDrivenCount > 0)
        notes.push(`${g.opponentDrivenCount} opponent-driven repeatable engine(s)`);
      if (g.selectionPlusDrawCount > 0) notes.push(`${g.selectionPlusDrawCount} selection+draw`);
      if (g.pureTopdeckCount > 0)
        notes.push(`${g.pureTopdeckCount} topdeck-only (not hand replenishment)`);
      if (g.majorCategory === "interaction" && g.setupDependentCount > 0) {
        notes.push(`${g.setupDependentCount} setup-dependent incidental trigger(s)`);
      }
      return fineRoleSummaryEntrySchema.parse({
        majorCategory: g.majorCategory,
        majorLabel: formatMajorCategoryLabel(g.majorCategory),
        fineRole: g.fineRole,
        fineLabel: formatFineRoleLabel(g.fineRole),
        count: g.oracleIds.size,
        repeatableCount: g.repeatableIds.size,
        cards: resolveMany([...g.oracleIds], `fineRole:${g.fineRole}`),
        ...(notes.length > 0 ? { traitsNote: notes.join("; ") } : {}),
      });
    })
    .sort(
      (a, b) =>
        majorOrder[a.majorCategory] - majorOrder[b.majorCategory] ||
        b.count - a.count ||
        a.fineLabel.localeCompare(b.fineLabel),
    );

  // Tutor / search pools with flexible flag, activation cost (for land tutors), multi-ability labels, and sample targets.
  const searchPoolOracleIds = new Set<string>();
  const tutorableOracleSet = new Set<string>();
  const searchPools: TutorSearchPoolEntry[] = [];
  const poolCountByOracle = new Map<string, number>();
  for (const pool of basic.staticSearchPools) {
    poolCountByOracle.set(pool.oracleId, (poolCountByOracle.get(pool.oracleId) ?? 0) + 1);
  }
  const seenMultiPoolIndex = new Map<string, number>();

  const extractLandSearchActivationCost = (oracleText: string): number | undefined => {
    for (const line of oracleText.split(/\r?\n/)) {
      const colonIdx = line.indexOf(":");
      if (colonIdx <= 0) continue;
      const effectPart = line.slice(colonIdx + 1);
      if (!/\bsearch\s+your\s+library\b/i.test(effectPart)) continue;
      const costPart = line.slice(0, colonIdx);
      const manaTokens =
        costPart.match(/\{[^}]+\}/g)?.filter((tok) => !/^\{[TQ]\}$/i.test(tok)) ?? [];
      if (manaTokens.length === 0) return 0;
      return Math.round(computeManaCostMv(manaTokens.join("")));
    }
    return undefined;
  };

  const deriveMultiSearchAbilityLabel = (
    pool: BasicAnalysisHandoffV7["staticSearchPools"][number],
    candidates: ReadonlyArray<BasicAnalysisHandoffV7["cardFacts"][number]>,
    idx: number,
  ): string => {
    const q = (pool.qualifier ?? "").trim();
    if (q.length > 0) {
      const clean = q
        .replace(/^search\s+(?:your\s+)?library\s+for\s+(?:up\s+to\s+\w+\s+|a|an)?\s*/i, "")
        .replace(/\s+cards?$/i, "")
        .trim();
      if (clean.length > 0 && clean.length <= 36) {
        return clean.charAt(0).toUpperCase() + clean.slice(1);
      }
    }
    if (candidates.length > 0) {
      const allLands = candidates.every((c) => c.faces[0]?.cardTypes.includes("Land"));
      if (allLands) {
        const allBasicOrPlanet = candidates.every(
          (c) =>
            c.faces[0]?.supertypes.includes("Basic") ||
            (c.faces[0]?.subtypes ?? []).includes("Planet"),
        );
        const hasPlanet = candidates.some((c) => (c.faces[0]?.subtypes ?? []).includes("Planet"));
        const allGates = candidates.every((c) => (c.faces[0]?.subtypes ?? []).includes("Gate"));
        if (allGates) return "Gate";
        if (allBasicOrPlanet && hasPlanet) return "Basic / Planet";
        if (allBasicOrPlanet) return "Basic Land";
        return "Any Land";
      }
      const sharedTypes = [
        "Creature",
        "Artifact",
        "Enchantment",
        "Instant",
        "Sorcery",
        "Planeswalker",
      ].filter((t) => candidates.every((c) => c.faces[0]?.cardTypes.includes(t)));
      if (sharedTypes.length > 0) return sharedTypes.join(" / ");
    }
    return `Ability ${idx + 1}`;
  };

  for (const pool of basic.staticSearchPools) {
    const sourceFact = factByOracle.get(pool.oracleId);
    const qual = (pool.qualifier ?? "").toLowerCase();
    const combinedOracleText = (sourceFact?.faces ?? []).map((f) => f.oracleText ?? "").join("\n");
    const hasOwnLibrarySearch = /\bsearch(?:es)?\s+your\s+library\b/i.test(combinedOracleText);
    const hasOpponentCompensationSearch =
      /\btargeted permanent controller|opponent's library\b/i.test(qual) ||
      (!hasOwnLibrarySearch &&
        /\b(?:its\s+controller|that\s+player|that\s+(?:creature|permanent|land)'s\s+controller|each\s+player\s+(?:whose|who\s+controlled)|an\s+opponent)\b[^.\n]*\bsearch(?:es)?\s+their\s+library\b/i.test(
          combinedOracleText,
        )) ||
      (!hasOwnLibrarySearch &&
        pool.status === "depends-on-target" &&
        /\b(?:destroy|exile)\s+target\b/i.test(combinedOracleText) &&
        /\bsearch(?:es)?\s+their\s+library\b/i.test(combinedOracleText));
    // Opponent-compensation removal spells (e.g. Assassin's Trophy, Boseiju, Who Endures, Path to Exile,
    // Sundering Eruption) give the targeted permanent's controller a land search — never list them as player tutors.
    if (hasOpponentCompensationSearch) continue;
    searchPoolOracleIds.add(pool.oracleId);
    const isOpponentOnly = false;
    const candidateIds = pool.candidateOracleIds ?? [];
    const candidates = candidateIds
      .map((id) => factByOracle.get(id))
      .filter((f): f is NonNullable<typeof f> => Boolean(f));
    const hasNonlandTarget = candidates.some((c) => !c.faces[0]?.cardTypes.includes("Land"));
    const isLandSource = Boolean(sourceFact?.faces[0]?.cardTypes.includes("Land"));
    const isBasicFetchland =
      isLandSource &&
      /\b(?:plains|island|swamp|mountain|forest)\b/i.test(sourceFact?.faces[0]?.oracleText ?? "") &&
      !hasNonlandTarget;
    const hasUtilityNonBasicLand = candidates.some(
      (c) =>
        c.faces[0]?.cardTypes.includes("Land") &&
        !c.faces[0]?.supertypes.includes("Basic") &&
        !(c.faces[0]?.subtypes ?? []).every((st) =>
          ["Plains", "Island", "Swamp", "Mountain", "Forest"].includes(st),
        ),
    );
    const isFlexibleTutor =
      (pool.status === "exact" || pool.status === "typed-upper-bound") &&
      candidateIds.length > 0 &&
      !isOpponentOnly &&
      !isBasicFetchland &&
      (hasNonlandTarget || hasUtilityNonBasicLand);
    if (isFlexibleTutor) {
      for (const id of candidateIds) tutorableOracleSet.add(id);
    }
    const poolDisplayMv =
      sourceFact && !isLandSource
        ? getEffectiveCastableCost(sourceFact).manaValue
        : (sourceFact?.manaValue ?? 0);
    const activationManaCost =
      isLandSource && sourceFact
        ? extractLandSearchActivationCost(
            sourceFact.faces.map((f) => f.oracleText ?? "").join("\n"),
          )
        : undefined;
    let abilityLabel: string | undefined;
    if ((poolCountByOracle.get(pool.oracleId) ?? 0) > 1) {
      const idx = seenMultiPoolIndex.get(pool.oracleId) ?? 0;
      seenMultiPoolIndex.set(pool.oracleId, idx + 1);
      abilityLabel = deriveMultiSearchAbilityLabel(pool, candidates, idx);
    }
    searchPools.push({
      card: resolve(pool.oracleId, `searchPool:${pool.oracleId}`),
      manaValue: poolDisplayMv,
      ...(activationManaCost !== undefined ? { activationManaCost } : {}),
      ...(abilityLabel ? { abilityLabel } : {}),
      qualifier: pool.qualifier,
      status: pool.status,
      targetCount: pool.count,
      isFlexibleTutor,
      sampleTargets: resolveMany(candidateIds, `searchPool-targets:${pool.oracleId}`).slice(0, 6),
    });
  }
  searchPools.sort(
    (a, b) =>
      Number(b.isFlexibleTutor) - Number(a.isFlexibleTutor) ||
      a.manaValue + (a.activationManaCost ?? 0) - (b.manaValue + (b.activationManaCost ?? 0)) ||
      a.card.name.localeCompare(b.card.name) ||
      (a.abilityLabel ?? "").localeCompare(b.abilityLabel ?? ""),
  );

  const tutorAndRecursionOracleCount = new Set([
    ...tutorCards.map((c) => c.card.oracleId),
    ...recursionCards.map((c) => c.card.oracleId),
  ]).size;

  // Decisive non-combo closers (shared deterministic detector with R-40, exposed transparently by card name).
  const factByOracleId = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const decisiveNonComboClosers: FunctionalRoleBreakdown["decisiveNonComboClosers"] =
    detectDecisiveNonComboClosers(basic.cardFacts).map((closer) => ({
      card: resolve(closer.oracleId, "closers"),
      category: closer.category,
      manaCost: factByOracleId.get(closer.oracleId)?.faces[0]?.manaCost ?? null,
      tutorableInDeck: tutorableOracleSet.has(closer.oracleId),
    }));
  decisiveNonComboClosers.sort((a, b) => a.card.name.localeCompare(b.card.name));

  const freeInteractionMap = new Map<string, ResolvedCardRef>();
  for (const c of interactionCards) {
    if (c.isFreeAltCost) freeInteractionMap.set(c.card.oracleId, c.card);
  }
  for (const fr of fineRolesRaw) {
    if (fr.fineRole !== "spell-copy" && fr.fineRole !== "stack-redirect") continue;
    const fact = factByOracle.get(fr.oracleId);
    if (!fact || !isFreeAlternativeCostCard(fact)) continue;
    const isInstantOrFlash =
      fact.faces[0]?.cardTypes.includes("Instant") ||
      fact.keywords.some((k) => k.toLowerCase() === "flash");
    if (isInstantOrFlash) {
      freeInteractionMap.set(fr.oracleId, resolve(fr.oracleId, "interaction.freeInteractionCards"));
    }
  }
  const freeInteractionCards = [...freeInteractionMap.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  const features = reviewHandoff.internal.featureVector.features;
  return functionalRoleBreakdownSchema.parse({
    drawAndAdvantage: {
      totalOracles: drawCards.length,
      repeatableOracles: drawCards.filter((c) => c.repeatable).length,
      oneShotOracles: drawCards.filter((c) => !c.repeatable).length,
      commandZoneDrawEngines: drawCards.filter((c) => c.isCommander).map((c) => c.card),
      cards: drawCards,
    },
    manaAcceleration: {
      totalOracles: rampCards.length,
      cards: rampCards,
    },
    interaction: {
      totalOracles: interactionCards.length,
      instantOrFlashRatio: features.interactionInstantRatio,
      averageEffectiveManaValue: round2(features.interactionAvgManaValue),
      coveredAxes: bySubRole.map((s) => s.subRole),
      bySubRole,
      freeInteractionCards,
      cards: interactionCards,
    },
    tutorsAndRecursion: {
      totalRoleOracles: tutorAndRecursionOracleCount,
      flexibleTutorCount: features.flexibleTutorCount,
      exactSearchPoolCount: features.exactTutorPoolCount,
      searchPools,
      recursionCards,
    },
    decisiveNonComboClosers,
    ...(fineRoleSummary.length > 0 ? { fineRoleSummary } : {}),
  });
}

function buildDimensionExplanations(
  reviewHandoff: ReviewEvaluationHandoff,
  manaBase: ManaBaseDeepDive,
  roles: FunctionalRoleBreakdown,
  confirmedCombosCount: number,
  roleAware: boolean,
): DimensionExplanation[] {
  const f = reviewHandoff.internal.featureVector.features;
  const dims = reviewHandoff.publicSummary.powerAssessment.dimensions;
  const protectionCardCount = roles.interaction.cards.filter(
    (c) => c.subRoles.includes("counterspell") || c.subRoles.includes("protection"),
  ).length;
  const reach = reviewHandoff.internal.featureVector.readinessConsumption
    ? undefined
    : reviewHandoff.internal.jointFeasibility.deckWinLineReachability;
  const reachDriver =
    reach && reach.mergedFamilyCount > 0
      ? `; whole-deck verified win-line reachability: ${reach.earliestAnyWinLineTurn ? `earliest T${reach.earliestAnyWinLineTurn}` : "late"}${reach.typicalAnyWinLineTurn ? ` / typical T${reach.typicalAnyWinLineTurn}` : ""} across ${reach.mergedFamilyCount} merged family/families`
      : "";

  const list: DimensionExplanation[] = [
    {
      dimension: "speed",
      label: "Speed",
      score: dims.speed,
      drivers: [
        `Average nonland mana value: ${f.averageNonlandManaValue.toFixed(2)} (median ${manaBase.medianNonlandManaValue.toFixed(2)})`,
        `Early spell density (<=2 MV or free): ${(f.earlySpellDensity * 100).toFixed(1)}%`,
        `Fast mana / acceleration: ${manaBase.accelerationProfile.fastManaZeroOneMvCount} card(s), effective tapped-land share: ${(f.tappedLandShare * 100).toFixed(1)}%`,
        `Fastest viable clock: plan typical ${f.bestPlanTypicalTurn ? `T${f.bestPlanTypicalTurn}` : "late"}, combo earliest ${f.bestComboEarliestTurn ? `T${f.bestComboEarliestTurn}` : "none"}${f.bestComboTypicalTurn ? ` / typical T${f.bestComboTypicalTurn}` : ""}`,
      ],
    },
    {
      dimension: "consistency",
      label: "Consistency",
      score: dims.consistency,
      drivers: [
        `Curve mana readiness: ${(f.curveManaReadiness * 100).toFixed(1)}% (color stability ${(f.manaColorStability * 100).toFixed(1)}%, T4 land drop ${(f.landDropTurn4Probability * 100).toFixed(1)}%)`,
        `Card draw/selection suite: ${roles.drawAndAdvantage.totalOracles} cards (${roles.drawAndAdvantage.repeatableOracles} repeatable, ${roles.drawAndAdvantage.commandZoneDrawEngines.length} in command zone)`,
        `Flexible tutors: ${f.flexibleTutorCount}${f.utilityLandTutorCount > 0 ? ` (includes discounted share of ${f.utilityLandTutorCount} utility-land tutor(s))` : ""} (exact/typed search pools: ${f.exactTutorPoolCount})`,
        `Best plan Turn-7 joint probability: ${(f.bestPlanTurn7JointProbability * 100).toFixed(1)}%`,
      ],
    },
    {
      dimension: "interaction",
      label: "Interaction",
      score: dims.interaction,
      drivers: [
        `Total interaction cards: ${roles.interaction.totalOracles} (average effective MV ${roles.interaction.averageEffectiveManaValue.toFixed(2)})`,
        `Instant / Flash ratio: ${(roles.interaction.instantOrFlashRatio * 100).toFixed(1)}% (${roles.interaction.freeInteractionCards.length} free alt-cost piece(s))`,
        `Covered interaction axes (${roles.interaction.coveredAxes.length}): ${roles.interaction.coveredAxes.map(formatSubRoleLabel).join(", ") || "none"}`,
      ],
    },
    {
      dimension: "resilience",
      label: "Resilience",
      score: dims.resilience,
      drivers: [
        `Commander resilience: ${(f.commanderResilience * 100).toFixed(1)}% (overall recast fragility ${(reviewHandoff.internal.jointFeasibility.commanderFragilityOverall * 100).toFixed(1)}%)`,
        `Counterspell / protection suite: ${protectionCardCount} card(s) (${(f.protectionCounterDensity * 100).toFixed(0)}% coverage index)`,
        `Recursion & tutor recovery pool: ${roles.tutorsAndRecursion.totalRoleOracles} card(s)`,
        `Self-conflict / anti-synergy exposure: ${(f.antiSynergyExposure * 100).toFixed(1)}%`,
      ],
    },
    {
      dimension: "winConditionQuality",
      label: "Win Condition Quality",
      score: dims.winConditionQuality,
      drivers: [
        `Confirmed active combos: ${confirmedCombosCount} (earliest ${f.bestComboEarliestTurn ? `T${f.bestComboEarliestTurn}` : "n/a"}, typical ${f.bestComboTypicalTurn ? `T${f.bestComboTypicalTurn}` : "n/a"})${reachDriver}`,
        `Decisive non-combo closers: ${roles.decisiveNonComboClosers.length > 0 ? roles.decisiveNonComboClosers.map((c) => c.card.name).join(", ") : "none detected"}`,
        `Synergy engine profile: ${(f.deduplicatedSynergyDensity * 100).toFixed(1)}% deck density, ${(f.synergyCoreStrength * 100).toFixed(1)}% core engine strength (${(f.synergyParticipationRatio * 100).toFixed(0)}% nonland participation)`,
      ],
    },
    {
      dimension: "resourcePressure",
      label: "Resource Pressure",
      score: dims.resourcePressure,
      drivers: [
        `Draw efficiency score: ${(f.drawEfficiencyScore * 100).toFixed(1)}% (${roles.drawAndAdvantage.repeatableOracles} repeatable engines)`,
        `Early mana acceleration density: ${(f.earlyRampDensity * 100).toFixed(1)}% (${manaBase.landSummary.nonlandProducers} nonland mana producers)`,
        `Resource conversion: ${(f.deduplicatedSynergyDensity * 100).toFixed(1)}% synergy density / ${(f.synergyCoreStrength * 100).toFixed(1)}% core strength + ${f.flexibleTutorCount} flexible tutor(s) at ${f.averageNonlandManaValue.toFixed(2)} avg MV`,
      ],
    },
  ];

  if (roleAware) {
    const protectionNeedsContext =
      reviewHandoff.internal.featureVector.roleSummary?.roleCoverage?.uses.some(
        (use) => use.kind === "protection-mode" && !use.quantified,
      ) ?? true;
    const playerDrivers: Record<DimensionExplanation["dimension"], string[]> = {
      speed: [
        `Average nonland mana value: ${manaBase.averageNonlandManaValue.toFixed(2)} (median ${manaBase.medianNonlandManaValue.toFixed(2)})`,
        `Fast mana / acceleration: ${manaBase.accelerationProfile.fastManaZeroOneMvCount} card(s)`,
      ],
      consistency: [
        `Card draw/selection suite: ${roles.drawAndAdvantage.totalOracles} cards (${roles.drawAndAdvantage.repeatableOracles} repeatable, ${roles.drawAndAdvantage.commandZoneDrawEngines.length} in command zone)`,
        `Tutor and recovery cards: ${roles.tutorsAndRecursion.totalRoleOracles}; each ability retains its target, cost and destination requirements.`,
      ],
      interaction: [
        `Interaction cards: ${roles.interaction.totalOracles}`,
        `Identified interaction types: ${roles.interaction.coveredAxes.map(formatSubRoleLabel).join(", ") || "none identified"}`,
      ],
      resilience: [
        `Counterspell / protection suite: ${protectionCardCount} card(s)`,
        `Recursion & tutor recovery pool: ${roles.tutorsAndRecursion.totalRoleOracles} card(s)`,
        ...(protectionNeedsContext
          ? [
              "Some protection abilities require target or battlefield context before their benefit can be assessed; this does not establish an absence of protection.",
            ]
          : []),
      ],
      winConditionQuality: [
        `Confirmed active combos: ${confirmedCombosCount}${reachDriver}`,
        `Decisive non-combo closers: ${roles.decisiveNonComboClosers.map((card) => card.card.name).join(", ") || "none detected"}`,
      ],
      resourcePressure: [
        `Repeatable draw/selection cards: ${roles.drawAndAdvantage.repeatableOracles}; repeated benefits still depend on their costs and trigger conditions.`,
        `Nonland mana producers: ${manaBase.landSummary.nonlandProducers}; one-shot and ongoing resources have different uses.`,
      ],
    };
    return list.map((d) =>
      dimensionExplanationSchema.parse({ ...d, drivers: playerDrivers[d.dimension] }),
    );
  }
  return list.map((d) => dimensionExplanationSchema.parse(d));
}

function formatDimensionLabel(key: string): string {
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

function buildRule0Brief(params: {
  deckName: string;
  commanders: ResolvedCardRef[];
  planSpeedTier: "fast" | "midrange" | "late";
  paths: EnrichedGamePlanPath[];
  confirmedCombos: ReportComboEntry[];
  infeasibleOrExcludedCombos: ReportExcludedCombo[];
  deckWinLineReachability?: ReportDeckWinLineReachability;
  bracket: PlayerAnalysisReportV2["assessments"]["bracket"];
  power: PlayerAnalysisReportV2["assessments"]["power"];
  diagnostics: EnrichedDiagnostic[];
  maxWatchouts: number;
  conditionalSetup?: boolean;
}): Rule0Brief {
  const {
    deckName,
    commanders,
    planSpeedTier,
    paths,
    confirmedCombos,
    infeasibleOrExcludedCombos,
    deckWinLineReachability,
    bracket,
    power,
    diagnostics,
    maxWatchouts,
  } = params;
  const cmdLabel = commanders.map((c) => c.name).join(" & ");
  const headline = `${deckName} (${cmdLabel}) — ${planSpeedTier} cadence, Bracket ${bracket.recommendedBracket} (floor ${bracket.floorBracket}), heuristic power ${power.pointEstimate.toFixed(2)} (${power.interval.low.toFixed(2)}–${power.interval.high.toFixed(2)}).`;

  const viablePathTurns = paths
    .map((p) => p.feasibility.typicalViableTurn ?? p.feasibility.earliestViableTurn)
    .filter((t): t is number => t !== null);
  const viableComboTurns = confirmedCombos
    .map((c) => c.earliestViableTurn)
    .filter((t): t is number => t !== null);
  if (deckWinLineReachability?.earliestAnyWinLineTurn != null) {
    viableComboTurns.push(deckWinLineReachability.earliestAnyWinLineTurn);
  }

  const fastestPlanTurn = viablePathTurns.length > 0 ? Math.min(...viablePathTurns) : null;
  const fastestComboTurn = viableComboTurns.length > 0 ? Math.min(...viableComboTurns) : null;
  const effectiveOnlineTurn =
    fastestPlanTurn !== null && fastestComboTurn !== null
      ? Math.min(fastestPlanTurn, fastestComboTurn)
      : (fastestComboTurn ?? fastestPlanTurn);

  const planTurnText =
    effectiveOnlineTurn !== null
      ? `primary game-plan / closing window comes online around Turn ${effectiveOnlineTurn}`
      : "primary game plan builds gradually across the mid-to-late game";
  const reachTurnNote =
    deckWinLineReachability &&
    deckWinLineReachability.mergedFamilyCount > 0 &&
    deckWinLineReachability.earliestAnyWinLineTurn !== null
      ? ` (whole-deck winning-line reachability crosses 25% by T${deckWinLineReachability.earliestAnyWinLineTurn}${deckWinLineReachability.typicalAnyWinLineTurn ? ` and 50% by T${deckWinLineReachability.typicalAnyWinLineTurn}` : ""})`
      : "";
  const comboTurnText =
    confirmedCombos.length > 0 ||
    (deckWinLineReachability && deckWinLineReachability.uniqueVerifiedRouteCount > 0)
      ? viableComboTurns.length > 0
        ? `with ${confirmedCombos.length} individually active combo route(s) and ${deckWinLineReachability?.uniqueVerifiedRouteCount ?? confirmedCombos.length} total rules-verified route(s)${reachTurnNote}`
        : `with ${confirmedCombos.length} individually active combo route(s)`
      : "with no active infinite/deterministic combo routes";
  const winWindowSummary = params.conditionalSetup
    ? "Setup access is assessed conditionally; full route completion timing and game-win odds are unquantified."
    : `${planSpeedTier[0].toUpperCase()}${planSpeedTier.slice(1)} deck pace: ${planTurnText}, ${comboTurnText}.`;

  const primaryPlanSummaries = paths.slice(0, 3).map((p) => {
    const turnNote =
      p.feasibility.typicalViableTurn !== null
        ? `typical T${p.feasibility.typicalViableTurn}`
        : p.feasibility.earliestViableTurn !== null
          ? `earliest T${p.feasibility.earliestViableTurn}`
          : `T7 ${reportedPercent(p.feasibility.turn7JointProbability, 0)}`;
    return `${p.summary} [${formatFeasibilityStatusLabel(p.feasibility.status)}, ${turnNote}]`;
  });

  const bracketReasons = bracket.hits.map((h) => {
    const cardSample = h.cards
      .slice(0, 3)
      .map((c) => c.name)
      .join(", ");
    const cardSuffix = h.cards.length > 3 ? ` (+${h.cards.length - 3} more)` : "";
    const ruleLabel = formatBracketRuleLabel(h.rule);
    return cardSample ? `${ruleLabel} (${cardSample}${cardSuffix})` : ruleLabel;
  });
  const mismatchSuffix = bracket.ruleFloorMismatchNote
    ? ` Rule 0 note: ${bracket.ruleFloorMismatchNote}`
    : bracket.recommendedBracket > bracket.floorBracket && bracket.floorBracket >= 2
      ? ` Elevated above technical floor (${bracket.floorBracket}) by objective gameplay performance.`
      : "";
  const bracketSummary =
    bracketReasons.length > 0
      ? `Recommended Bracket ${bracket.recommendedBracket} (objective rule floor ${bracket.floorBracket}; ${bracket.gameChangerCount} Game Changer(s), ${bracket.activeTwoCardComboCount} active 2-card combo(s)): ${bracketReasons.join("; ")}.${mismatchSuffix}`
      : `Recommended Bracket ${bracket.recommendedBracket} (objective rule floor ${bracket.floorBracket}): no Game Changers, active 2-card combos, extra turns, or mass land denial detected.${mismatchSuffix}`;

  const confirmedComboSummaries = confirmedCombos.map((c) => {
    const names = c.components.map((x) => x.name).join(" + ");
    const window =
      c.earliestViableTurn !== null
        ? c.typicalViableTurn !== null
          ? `earliest T${c.earliestViableTurn} / typical T${c.typicalViableTurn}`
          : `earliest T${c.earliestViableTurn}`
        : `T10 ${reportedPercent(c.turn10JointProbability, 0)}`;
    const outletTag =
      c.outletCategory === "repeatable-resource-needs-outlet"
        ? ", resource loop — needs outlet"
        : "";
    return `${names} (${formatFeasibilityStatusLabel(c.feasibilityStatus)}, ${window}${outletTag})`;
  });

  const sortedDims = Object.entries(power.dimensions)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2);
  const keyStrengths = sortedDims.map(
    ([key, val]) => `${formatDimensionLabel(key)}: ${val.toFixed(2)}/10`,
  );

  const severityRank: Record<EnrichedDiagnostic["severity"], number> = {
    critical: 0,
    warning: 1,
    info: 2,
  };
  const nonComboGaps = diagnostics.filter((d) => d.category !== "combo-feasibility-gap");
  const keyWatchouts = [
    ...new Set(
      [...nonComboGaps]
        .sort(
          (a, b) =>
            severityRank[a.severity] - severityRank[b.severity] || a.title.localeCompare(b.title),
        )
        .map((d) => `[${d.severity}] ${d.title}: ${d.summary}`),
    ),
  ];

  // Exact route-level summary matching Section 6 counts (no discrepancy with diagnostic rollup counts).
  const lowProbRoutes = infeasibleOrExcludedCombos.filter(
    (c) =>
      c.comboDisposition === "low-probability-in-window" ||
      c.exclusionReason === "low-probability-in-window" ||
      c.exclusionReason === "infeasible-in-feasibility",
  );
  const unresolvedRoutes = infeasibleOrExcludedCombos.filter(
    (c) =>
      c.comboDisposition === "unresolved-condition" ||
      c.exclusionReason === "unresolved-condition" ||
      c.exclusionReason === "unresolved-outside-module3",
  );
  const rejectedRoutes = infeasibleOrExcludedCombos.filter(
    (c) => c.comboDisposition === "rules-rejected" || c.exclusionReason === "rejected-in-review",
  );
  if (lowProbRoutes.length > 0) {
    keyWatchouts.push(
      `[info] ${lowProbRoutes.length} additional rules-verified combo route(s) have low isolated single-route probability (see Section 6 for per-route details and whole-deck reachability).`,
    );
  }
  if (unresolvedRoutes.length > 0) {
    const incompleteLoopCount = unresolvedRoutes.filter((r) =>
      Boolean(r.resolutionNote && /incomplete mandatory loop/i.test(r.resolutionNote)),
    ).length;
    const oppCount = unresolvedRoutes.length - incompleteLoopCount;
    const parts: string[] = [];
    if (oppCount > 0)
      parts.push(`${oppCount} combo route(s) depend on unresolved external/opponent prerequisites`);
    if (incompleteLoopCount > 0)
      parts.push(
        `${incompleteLoopCount} mandatory loop route(s) require an additional in-deck outlet or instant-speed loop-breaker`,
      );
    keyWatchouts.push(
      `[info] ${parts.join(" and ")} and are not counted as unconditional active combos (see Section 6).`,
    );
  }
  if (rejectedRoutes.length > 0) {
    keyWatchouts.push(
      `[info] ${rejectedRoutes.length} candidate combo route(s) were rejected in rules review (see Section 6).`,
    );
  }
  const trimmedWatchouts = keyWatchouts.slice(0, maxWatchouts);

  return rule0BriefSchema.parse({
    schemaVersion: "Rule0Brief@1",
    headline,
    planSpeedTier,
    winWindowSummary,
    primaryPlanSummaries,
    bracketSummary,
    confirmedComboSummaries,
    keyStrengths,
    keyWatchouts: trimmedWatchouts,
    caveat:
      "Heuristic, uncalibrated power estimate for pre-game Rule 0 discussion; Bracket is evaluated independently from objective deck rules and feasibility.",
  });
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

function splitNonEmptyLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function parseManaPipCounts(cost: string): {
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

function formatManaPipCounts(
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

export function composePlayerReportV2(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffAny;
  reviewHandoff: ReviewEvaluationHandoff;
  policy: ReportPolicyV2;
  optionalNarrative?: ReportNarrativePackage | null;
}): PlayerAnalysisReportV2 {
  const { basic, advanced, reviewHandoff, policy, optionalNarrative } = params;
  const { resolve, resolveMany, deckOracleIds } = buildCardRefResolver(basic);
  const pub = reviewHandoff.publicSummary;
  const internal = reviewHandoff.internal;
  const conditionalSetup = Boolean(internal.featureVector.readinessConsumption);

  const commanders = pub.commanders.map((c) => resolve(c.oracleId, "deckOverview.commanders"));
  const colorSet = new Set<string>();
  for (const cmd of basic.snapshot.commanders) {
    for (const c of cmd.colorIdentity) colorSet.add(c);
  }
  const colorIdentity = COLOR_ORDER.filter((c) => colorSet.has(c));

  const totalCards =
    basic.snapshot.commanders.reduce((sum, c) => sum + c.quantity, 0) +
    basic.snapshot.mainboard.reduce((sum, c) => sum + c.quantity, 0);

  const roleTotalsByRole = new Map(
    basic.capabilityFeatures.roleTotals.map((r) => [r.role, r.oracles]),
  );
  const turn4Drop = basic.manaAnalysis.landDrops.find((l) => l.turn === 4)?.probability ?? 0;

  const manaBaseAnalysis = buildManaBaseDeepDive(
    basic,
    reviewHandoff,
    policy,
    resolve,
    resolveMany,
  );
  const functionalRoles = buildFunctionalRoles(basic, reviewHandoff, resolve, resolveMany);

  const phases: EnrichedGamePlanPhase[] = pub.finalPlan.phases.map((p) =>
    enrichedGamePlanPhaseSchema.parse({
      claimId: p.claimId,
      phase: p.phase,
      description: sanitizePlayerProse(p.description),
      verdict: p.verdict,
      evidenceCards: resolveMany(p.evidenceOracleIds, `plan-phase:${p.phase}`),
    }),
  );
  const paths = buildEnrichedGamePlanPaths(reviewHandoff, resolveMany);
  const diagnostics = enrichDiagnostics(
    basic.schemaVersion === "BasicAnalysisHandoff@9"
      ? pub.diagnostics
      : internal.jointFeasibility.diagnostics,
    resolveMany,
  );

  // Index D-13 procedure details & overlap bottlenecks per route.
  const candidateById = new Map(
    advanced.knownCombos.retrieval.candidates.map((c) => [c.candidateId, c]),
  );
  const overlapByRouteId = new Map<string, Set<string>>();
  for (const ov of advanced.knownCombos.routeGroups.overlaps) {
    const [leftRouteId, rightRouteId] = ov.routes;
    const leftSet = overlapByRouteId.get(leftRouteId) ?? new Set<string>();
    const rightSet = overlapByRouteId.get(rightRouteId) ?? new Set<string>();
    for (const oid of ov.sharedOracleIds) {
      leftSet.add(oid);
      rightSet.add(oid);
    }
    overlapByRouteId.set(leftRouteId, leftSet);
    overlapByRouteId.set(rightRouteId, rightSet);
  }

  const comboFeasById = new Map(
    internal.jointFeasibility.comboFeasibilities.map((c) => [c.targetId, c]),
  );
  const statusByRouteId = new Map<string, (typeof internal.finalLedger.comboStatuses)[number]>();
  for (const st of internal.finalLedger.comboStatuses) {
    if (st.routeId) statusByRouteId.set(st.routeId, st);
  }

  const confirmedCombos: ReportComboEntry[] = [];
  const infeasibleOrExcludedCombos: ReportExcludedCombo[] = [];

  for (const route of advanced.knownCombos.routeGroups.routes) {
    const components = resolveMany(route.components, `combo-route:${route.routeId}`);
    const feas = comboFeasById.get(route.routeId);
    const status = statusByRouteId.get(route.routeId);
    const repCandidate = route.candidateIds
      .map((id) => candidateById.get(id))
      .find((c): c is NonNullable<typeof c> => Boolean(c));
    const proc = repCandidate?.sourceProcedure;
    const manaNeededText =
      proc?.manaNeeded.status === "present" && proc.manaNeeded.value.trim().length > 0
        ? proc.manaNeeded.value.trim()
        : null;
    const prerequisites = [
      ...(proc?.easyPrerequisites.status === "present"
        ? splitNonEmptyLines(proc.easyPrerequisites.value)
        : []),
      ...(proc?.notablePrerequisites.status === "present"
        ? splitNonEmptyLines(proc.notablePrerequisites.value)
        : []),
    ];
    const steps =
      proc?.description.status === "present"
        ? splitNonEmptyLines(proc.description.value).map((s) =>
            normalizeComboStepPrintedCosts(s, basic.cardFacts),
          )
        : [];
    const results =
      proc?.produces.status === "present" ? proc.produces.value.map((p) => p.name) : [];
    const isTrueTwoCard = Boolean(
      !status?.helperOnly &&
      !status?.mandatoryDraw &&
      (feas ? feas.slotCount === 2 : true) &&
      route.components.length === 2 &&
      route.templateOracleIds.length === 0,
    );
    const disposition = feas?.comboDisposition;
    const outletCategory = feas?.outletCategory;
    const prerequisiteBucket = feas?.prerequisiteBucket;

    if (
      status?.finalVerdict !== "rejected" &&
      (conditionalSetup || disposition !== "unresolved-condition") &&
      disposition !== "rules-rejected" &&
      feas &&
      (conditionalSetup
        ? status?.finalVerdict === "accepted"
        : feas.status === "feasible" || feas.status === "conditional-feasible")
    ) {
      const t3 = feas.timeline.find((pt) => pt.turn === 3)?.jointProbability ?? 0;
      const sharedIds = [...(overlapByRouteId.get(route.routeId) ?? [])];
      confirmedCombos.push(
        reportComboEntrySchema.parse({
          routeId: route.routeId,
          components,
          isTwoCardCombo: isTrueTwoCard,
          ...(disposition ? { comboDisposition: disposition } : {}),
          ...(outletCategory ? { outletCategory } : {}),
          ...(prerequisiteBucket ? { prerequisiteBucket } : {}),
          ...(feas.resolutionNote
            ? { resolutionNote: sanitizePlayerProse(feas.resolutionNote) }
            : {}),
          manaThreshold: feas.manaThreshold,
          tutorAssistedSlots: feas.tutorAssistedSlots,
          manaNeededText,
          prerequisites,
          steps,
          results,
          sharedBottleneckCards: resolveMany(sharedIds, `combo-bottlenecks:${route.routeId}`),
          feasibilityStatus: conditionalSetup ? "conditional-feasible" : feas.status,
          earliestViableTurn: conditionalSetup ? null : feas.earliestViableTurn,
          typicalViableTurn: conditionalSetup ? null : feas.typicalViableTurn,
          turn3JointProbability: conditionalSetup ? null : round4(t3),
          turn5JointProbability: conditionalSetup ? null : feas.turn5JointProbability,
          turn7JointProbability: conditionalSetup ? null : feas.turn7JointProbability,
          turn10JointProbability: conditionalSetup ? null : feas.turn10JointProbability,
          blockingFactors: conditionalSetup
            ? [
                "Rules are accepted; setup access does not establish a route execution probability or completion turn.",
              ]
            : feas.blockingFactors.map(sanitizePlayerProse),
          timeline: conditionalSetup
            ? []
            : feas.timeline.map((pt) => ({
                turn: pt.turn,
                acquisitionProbability: pt.acquisitionProbability,
                manaProbability: pt.manaProbability,
                zoneTimingFactor: pt.zoneTimingFactor,
                jointProbability: pt.jointProbability,
              })),
        }),
      );
    } else {
      const exclusionReason: ReportExcludedCombo["exclusionReason"] =
        status?.finalVerdict === "rejected" || disposition === "rules-rejected"
          ? "rejected-in-review"
          : disposition === "unresolved-condition"
            ? "unresolved-condition"
            : disposition === "low-probability-in-window" || feas?.status === "infeasible"
              ? "low-probability-in-window"
              : "unresolved-outside-module3";
      const unresolvedGaps = (feas?.unresolvedGaps ?? []).map(sanitizePlayerProse);
      const detail = conditionalSetup
        ? "The route is not accepted as a positive mechanism; no route execution odds are assigned."
        : exclusionReason === "rejected-in-review"
          ? "Rejected during rules and consistency review; excluded from active win lines."
          : exclusionReason === "unresolved-condition"
            ? sanitizePlayerProse(
                feas?.resolutionNote ??
                  "Depends on opponent-controlled or external table-state prerequisite(s) that cannot be proven from the 100-card decklist alone.",
              )
            : exclusionReason === "low-probability-in-window"
              ? `Rules interaction is verified, but isolated single-route draw and mana probability is ${((feas?.turn7JointProbability ?? 0) * 100).toFixed(1)}% by T7 and ${((feas?.turn10JointProbability ?? 0) * 100).toFixed(1)}% by T10 (still contributes to whole-deck winning-line reachability across shared pieces).`
              : "Remained unresolved outside deterministic verification scope; not counted as an active combo.";
      infeasibleOrExcludedCombos.push(
        reportExcludedComboSchema.parse({
          routeId: route.routeId,
          components,
          exclusionReason,
          ...(disposition ? { comboDisposition: disposition } : {}),
          ...(outletCategory ? { outletCategory } : {}),
          ...(prerequisiteBucket ? { prerequisiteBucket } : {}),
          isTwoCardCombo: isTrueTwoCard,
          ...(feas ? { manaThreshold: feas.manaThreshold } : {}),
          manaNeededText,
          ...(feas
            ? {
                earliestViableTurn: conditionalSetup ? null : feas.earliestViableTurn,
                typicalViableTurn: conditionalSetup ? null : feas.typicalViableTurn,
              }
            : {}),
          prerequisites,
          steps,
          results,
          ...(unresolvedGaps.length > 0 ? { unresolvedGaps } : {}),
          ...(feas?.resolutionNote
            ? { resolutionNote: sanitizePlayerProse(feas.resolutionNote) }
            : {}),
          turn7JointProbability: !conditionalSetup && feas ? feas.turn7JointProbability : null,
          turn10JointProbability: !conditionalSetup && feas ? feas.turn10JointProbability : null,
          blockingFactors: feas ? feas.blockingFactors.map(sanitizePlayerProse) : [],
          detail,
        }),
      );
    }
  }

  // Resolve whole-deck winning-line reachability into player-safe card names.
  const rawReachability = conditionalSetup
    ? undefined
    : internal.jointFeasibility.deckWinLineReachability;
  const deckWinLineReachability: ReportDeckWinLineReachability | undefined = rawReachability
    ? reportDeckWinLineReachabilitySchema.parse({
        precisionNote: rawReachability.precisionNote,
        uniqueVerifiedRouteCount: rawReachability.uniqueVerifiedRouteCount,
        mergedFamilyCount: rawReachability.mergedFamilyCount,
        sharedBottleneckCards: resolveMany(
          rawReachability.sharedBottleneckOracleIds,
          "reachability:bottlenecks",
        ),
        deckOutletCards: resolveMany(rawReachability.deckOutletOracleIds, "reachability:outlets"),
        families: rawReachability.families.map((fam) => ({
          familyId: fam.familyId,
          outletCategory: fam.outletCategory,
          routeCount: fam.routeIds.length,
          coreCards: resolveMany(fam.coreOracleIds, `reachability:family:${fam.familyId}:core`),
          interchangeableSlots: fam.interchangeableSlotGroups.map((slot, idx) =>
            resolveMany(slot, `reachability:family:${fam.familyId}:slot:${idx}`),
          ),
          needsOutletToWin: fam.requiresSeparateOutlet,
          manaThreshold: fam.manaThreshold,
          turn5EngineProbability: fam.turn5EngineProbability,
          turn7EngineProbability: fam.turn7EngineProbability,
          turn10EngineProbability: fam.turn10EngineProbability,
          turn5WinProbability: fam.turn5WinConvertedProbability,
          turn7WinProbability: fam.turn7WinConvertedProbability,
          turn10WinProbability: fam.turn10WinConvertedProbability,
        })),
        timeline: rawReachability.timeline.map((pt) => ({
          turn: pt.turn,
          anyEngineLowerBound: pt.engineLowerBound,
          anyEngineEstimate: pt.engineEstimate,
          anyEngineUpperBound: pt.engineUpperBound,
          anyWinLineLowerBound: pt.winConvertedLowerBound,
          anyWinLineEstimate: pt.winConvertedEstimate,
          anyWinLineUpperBound: pt.winConvertedUpperBound,
        })),
        earliestAnyEngineTurn: rawReachability.earliestAnyEngineTurn,
        typicalAnyEngineTurn: rawReachability.typicalAnyEngineTurn,
        earliestAnyWinLineTurn: rawReachability.earliestAnyWinLineTurn,
        typicalAnyWinLineTurn: rawReachability.typicalAnyWinLineTurn,
      })
    : undefined;

  // Exclude candidate loops already rejected during consistency review (prevents Section 5 vs Section 6 contradiction).
  const rejectedCandidateLoopIds = new Set(
    internal.finalLedger.entries
      .filter((e) => e.kind === "candidate-loop" && e.finalVerdict === "rejected")
      .map((e) => e.sourceId),
  );
  const unverifiedCandidateLoops: ReportCandidateLoop[] = advanced.mechanisms.candidateLoops
    .filter((loop) => !rejectedCandidateLoopIds.has(loop.loopId))
    .map((loop) =>
      reportCandidateLoopSchema.parse({
        loopId: loop.loopId,
        cards: resolveMany(loop.oracleIds, `candidate-loop:${loop.loopId}`),
        families: [...loop.families],
        status: "candidate-loop-unverified",
        reason: sanitizePlayerProse(loop.reason),
      }),
    );

  // Mechanism summary & family distribution breakdown.
  const familyCounts = new Map<
    string,
    {
      family: AdvancedAnalysisHandoffV4["mechanisms"]["relations"][number]["family"];
      polarity: "synergy" | "anti-synergy";
      relationCount: number;
    }
  >();
  for (const rel of advanced.mechanisms.relations) {
    const key = `${rel.polarity}:${rel.family}`;
    const existing = familyCounts.get(key) ?? {
      family: rel.family,
      polarity: rel.polarity,
      relationCount: 0,
    };
    existing.relationCount += 1;
    familyCounts.set(key, existing);
  }
  const familyBreakdown = [...familyCounts.values()].sort(
    (a, b) => b.relationCount - a.relationCount || a.family.localeCompare(b.family),
  );

  // Enrich top deduplicated active synergy themes (1 primary row per hub card, skipping 100%-combo-absorbed groups),
  // strictly excluding self-references from sampleMembers and prioritizing nonland/distinctive partners.
  const eqGroupByKey = new Map(
    advanced.mechanisms.equivalenceGroups.map((g) => [g.equivalenceKey, g]),
  );
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const seenHubOracles = new Set<string>();
  const activeSynergyGroupCredits = internal.featureVector.attribution.synergyGroupCredits.filter(
    (credit) => {
      if (credit.activeRelations <= 0) return false;
      if (seenHubOracles.has(credit.targetOracleId)) return false;
      seenHubOracles.add(credit.targetOracleId);
      return true;
    },
  );
  const memberFreq = new Map<string, number>();
  for (const credit of activeSynergyGroupCredits.slice(0, policy.maxSynergyThemesInReport)) {
    const rawGroup = eqGroupByKey.get(credit.equivalenceKey);
    if (!rawGroup) continue;
    for (const id of rawGroup.memberOracleIds) {
      if (id === credit.targetOracleId) continue;
      memberFreq.set(id, (memberFreq.get(id) ?? 0) + 1);
    }
  }
  const synergyThemes: ReportSynergyTheme[] = activeSynergyGroupCredits
    .slice(0, policy.maxSynergyThemesInReport)
    .map((credit) => {
      const rawGroup = eqGroupByKey.get(credit.equivalenceKey);
      const partnerIds = rawGroup
        ? rawGroup.memberOracleIds.filter((id) => id !== credit.targetOracleId)
        : [];
      const rawMembers =
        partnerIds.length > 0
          ? resolveMany(partnerIds, `synergy-theme:${credit.equivalenceKey}`)
          : [];
      const sortedMembers = [...rawMembers].sort((a, b) => {
        const fa = factByOracle.get(a.oracleId);
        const fb = factByOracle.get(b.oracleId);
        const aLand = Number(Boolean(fa?.faces[0]?.cardTypes.includes("Land")));
        const bLand = Number(Boolean(fb?.faces[0]?.cardTypes.includes("Land")));
        if (aLand !== bLand) return aLand - bLand;
        const aFreq = memberFreq.get(a.oracleId) ?? 0;
        const bFreq = memberFreq.get(b.oracleId) ?? 0;
        if (aFreq !== bFreq) return aFreq - bFreq;
        return a.name.localeCompare(b.name);
      });
      return reportSynergyThemeSchema.parse({
        family: credit.family,
        target: resolve(credit.targetOracleId, `synergy-target:${credit.equivalenceKey}`),
        event: rawGroup?.event ?? "mechanism-support",
        activeSupportCount: credit.activeRelations,
        absorbedIntoComboCount: credit.absorbedRelations,
        sampleMembers: sortedMembers.slice(0, policy.maxSampleMembersPerTheme),
      });
    });

  // Featured diverse multi-hop synergy chains: exclude chains containing combo-absorbed edges and rank internally
  // by mean edge candidateScore (without exposing any numeric score to the player report).
  const absorbedRelationIds = new Set(
    internal.featureVector.attribution.absorbedSynergyRelations.map((r) => r.relationId),
  );
  const relScoreById = new Map(
    advanced.mechanisms.relations.map((r) => [r.relationId, r.candidateScore ?? 0]),
  );
  const rankedChains = advanced.mechanisms.chains
    .filter((chain) => !chain.relationIds.some((rid) => absorbedRelationIds.has(rid)))
    .map((chain) => {
      const meanEdgeScore =
        chain.relationIds.length > 0
          ? chain.relationIds.reduce((s, rid) => s + (relScoreById.get(rid) ?? 0), 0) /
            chain.relationIds.length
          : 0;
      return { chain, meanEdgeScore };
    })
    .sort(
      (a, b) =>
        b.meanEdgeScore - a.meanEdgeScore || a.chain.mechanismId.localeCompare(b.chain.mechanismId),
    );

  const seenChainSignatures = new Set<string>();
  const seenCoreMid = new Set<string>();
  const topSynergyChains: ReportSynergyChain[] = [];
  for (const { chain } of rankedChains) {
    const sig = `${chain.families.join(">")}:${chain.oracleIds[0]}:${chain.oracleIds[chain.oracleIds.length - 1]}`;
    const coreKey = `${chain.families.join(">")}:${chain.oracleIds[Math.floor(chain.oracleIds.length / 2)]}`;
    if (seenChainSignatures.has(sig) || seenCoreMid.has(coreKey)) continue;
    seenChainSignatures.add(sig);
    seenCoreMid.add(coreKey);
    topSynergyChains.push(
      reportSynergyChainSchema.parse({
        mechanismId: chain.mechanismId,
        cards: chain.oracleIds.map((oid) => resolve(oid, `synergy-chain:${chain.mechanismId}`)),
        families: [...chain.families],
      }),
    );
    if (topSynergyChains.length >= Math.min(5, policy.maxSynergyChainsInReport)) break;
  }

  // D1: Player-safe bidirectional synergy anchors (strictly zero internal edge scores).
  const synergyAnchors: ReportSynergyAnchor[] = (advanced.mechanisms.anchors ?? [])
    .slice(0, 10)
    .map((a) =>
      reportSynergyAnchorSchema.parse({
        card: resolve(a.oracleId, `synergy-anchor:${a.oracleId}`),
        anchorRole: a.anchorRole,
        activeEdgeCount: a.activeEdgeCount,
        weightedSupportCopies: a.weightedSupportCopies,
        topFamilies: [...a.topFamilies],
      }),
    );

  const antiSynergyHighlights = buildAntiSynergyHighlights(
    advanced,
    reviewHandoff,
    resolve,
    resolveMany,
    policy.maxSampleMembersPerTheme,
  );

  // Full Bracket audit with complete Game Changer list & cEDH profile criteria.
  const adjustmentLevers = computeBracketAdjustmentLevers(reviewHandoff, resolveMany);
  const gameChangerCards = resolveMany(
    internal.bracketAssessment.gameChangerOracleIds,
    "bracket.gameChangerCards",
  );
  const cheapOrFreeInteractionCount = functionalRoles.interaction.cards.filter(
    (c) => c.manaValue <= 2 || c.isFreeAltCost,
  ).length;
  const hasFastWinClock =
    internal.jointFeasibility.planSpeedTier === "fast" ||
    pub.bracketAssessment.hits.some(
      (h) =>
        h.rule === "two-card-combo" ||
        h.rule === "two-card-combo-early" ||
        h.rule === "two-card-combo-setup-early",
    );

  const bracketAssessment: PlayerAnalysisReportV2["assessments"]["bracket"] = {
    policySnapshotId: pub.bracketAssessment.policySnapshotId,
    floorBracket: pub.bracketAssessment.floorBracket,
    ...(pub.bracketAssessment.gameplayBracket !== undefined
      ? { gameplayBracket: pub.bracketAssessment.gameplayBracket }
      : {}),
    recommendedBracket: pub.bracketAssessment.recommendedBracket,
    ...(pub.bracketAssessment.ruleFloorMismatchNote !== undefined
      ? { ruleFloorMismatchNote: pub.bracketAssessment.ruleFloorMismatchNote }
      : {}),
    gameChangerCount: pub.bracketAssessment.gameChangerCount,
    gameChangerCards,
    activeTwoCardComboCount: pub.bracketAssessment.activeTwoCardComboCount,
    cedhProfileMetrics: {
      qualified: pub.bracketAssessment.hits.some((h) => h.rule === "cedh-metagame-profile"),
      gameChangers: pub.bracketAssessment.gameChangerCount,
      averageNonlandManaValue: manaBaseAnalysis.averageNonlandManaValue,
      fastManaZeroOneMvCount: manaBaseAnalysis.accelerationProfile.fastManaZeroOneMvCount,
      cheapOrFreeInteractionCount,
      hasFastWinClock,
    },
    hits: pub.bracketAssessment.hits.map((h) => {
      const cards = resolveMany(h.oracleIds, `bracket-hit:${h.rule}`);
      const cardLabel = cards.map((c) => c.name).join(" + ");
      const description =
        cardLabel.length > 0
          ? h.description.replace(/combo-route-v2:[a-f0-9]+/g, cardLabel)
          : h.description;
      return {
        rule: h.rule,
        minimumBracket: h.minimumBracket,
        description,
        cards,
      };
    }),
    playerIntentNote: pub.bracketAssessment.playerIntentNote,
    adjustmentLevers,
  };

  const dimensionExplanations = buildDimensionExplanations(
    reviewHandoff,
    manaBaseAnalysis,
    functionalRoles,
    confirmedCombos.length,
    basic.schemaVersion === "BasicAnalysisHandoff@9",
  );

  const powerAssessment: PlayerAnalysisReportV2["assessments"]["power"] = {
    calibrationStatus: "uncalibrated",
    evaluationMode:
      internal.powerEstimate.mode === "structural-only-degraded"
        ? "structural-only-degraded"
        : "full-evaluation",
    pointEstimate: pub.powerAssessment.pointEstimate,
    interval: { ...pub.powerAssessment.interval },
    ...(pub.powerAssessment.rangeDrivers
      ? {
          rangeDrivers: {
            framing: pub.powerAssessment.rangeDrivers.framing,
            upside: pub.powerAssessment.rangeDrivers.upside.map((d) => ({
              code: d.code,
              summary: sanitizePlayerProse(d.summary),
            })),
            downside: pub.powerAssessment.rangeDrivers.downside.map((d) => ({
              code: d.code,
              summary: sanitizePlayerProse(d.summary),
            })),
          },
        }
      : {}),
    dimensions: { ...pub.powerAssessment.dimensions },
    dimensionExplanations,
  };

  const confComp = internal.evidenceConfidence.components;
  const confPlayerSummary = internal.evidenceConfidence.playerSummary
    ? sanitizePlayerProse(internal.evidenceConfidence.playerSummary)
    : undefined;
  const confidenceAssessment: PlayerAnalysisReportV2["assessments"]["confidence"] = {
    calibrationStatus: "uncalibrated",
    level: pub.evidenceConfidence.level,
    score: pub.evidenceConfidence.score,
    ...(confPlayerSummary ? { playerSummary: confPlayerSummary } : {}),
    pillars: {
      auditResolution: confComp.auditResolution,
      projectionCoverage: confComp.projectionCoverage,
      feasibilitySupport: confComp.feasibilitySupport,
      perturbationStability: confComp.perturbationStability,
    },
    auditCounts: {
      totalItems: internal.finalLedger.entries.length,
      accepted: internal.finalLedger.acceptedItemIds.length,
      rejected: internal.finalLedger.rejectedItemIds.length,
      unresolved: internal.finalLedger.unresolvedItemIds.length,
    },
    limitations: pub.evidenceConfidence.limitations.map(sanitizePlayerProse),
  };

  const rule0Brief = buildRule0Brief({
    conditionalSetup,
    deckName: pub.deckName,
    commanders,
    planSpeedTier: internal.jointFeasibility.planSpeedTier,
    paths,
    confirmedCombos,
    infeasibleOrExcludedCombos,
    deckWinLineReachability,
    bracket: bracketAssessment,
    power: powerAssessment,
    diagnostics,
    maxWatchouts: policy.maxRule0Watchouts,
  });

  // Player-readable tuning highlights preview (strictly structural — zero card scores).
  const tuningHighlights: PlayerAnalysisReportV2["tuningHighlights"] = [];
  if (
    manaBaseAnalysis.landSummary.totalLandSources < 34 &&
    manaBaseAnalysis.landSummary.turn4LandDropProbability < 0.65 &&
    manaBaseAnalysis.averageNonlandManaValue >= 2.5
  ) {
    tuningHighlights.push({
      goal: "mana-tempo",
      title: `Strengthen early mana consistency (${manaBaseAnalysis.landSummary.totalLandSources} lands for ${manaBaseAnalysis.averageNonlandManaValue.toFixed(2)} avg MV)`,
      detail: `Turn-4 land-drop probability is ${(manaBaseAnalysis.landSummary.turn4LandDropProbability * 100).toFixed(1)}%. Adding untapped lands or cheap ramp will smooth mid-curve deployment.`,
      cards: commanders,
    });
  }
  const gateLandCount = basic.cardFacts
    .filter(
      (f) =>
        f.faces[0]?.cardTypes.includes("Land") && (f.faces[0]?.subtypes ?? []).includes("Gate"),
    )
    .reduce((sum, f) => sum + f.quantity, 0);
  const isDedicatedGateDeckWithUntappers =
    gateLandCount >= 9 && manaBaseAnalysis.landSummary.entryUntappers.length > 0;
  if (manaBaseAnalysis.landSummary.alwaysTappedLandCards.length >= 3) {
    if (isDedicatedGateDeckWithUntappers) {
      tuningHighlights.push({
        goal: "preserve-theme",
        title: `Protect land/Gate entry untappers (${manaBaseAnalysis.landSummary.entryUntappers.map((u) => u.name).join(", ")})`,
        detail: `This Gate mana base runs ${gateLandCount} Gates (${manaBaseAnalysis.landSummary.alwaysTappedLands} always-tapped); prioritize finding ${manaBaseAnalysis.landSummary.entryUntappers.map((u) => u.name).join(" / ")} early rather than cutting core Gate payoffs.`,
        cards: manaBaseAnalysis.landSummary.entryUntappers.slice(0, 6),
      });
    } else {
      tuningHighlights.push({
        goal: "mana-tempo",
        title: `Trim ${manaBaseAnalysis.landSummary.alwaysTappedLandCards.length} always-tapped lands to speed up curve`,
        detail: `Always-tapped lands currently make up ${((manaBaseAnalysis.landSummary.alwaysTappedLands / Math.max(1, manaBaseAnalysis.landSummary.totalLandSources)) * 100).toFixed(1)}% of the mana base.`,
        cards: manaBaseAnalysis.landSummary.alwaysTappedLandCards.slice(0, 6),
      });
    }
  }
  for (const lever of adjustmentLevers.slice(0, 2)) {
    tuningHighlights.push({
      goal: "lower-bracket-or-power",
      title: `Bracket adjustment option (${formatLeverCategoryLabel(lever.category)})`,
      detail: lever.summary,
      cards: lever.affectedCards.slice(0, 6),
    });
  }
  if (synergyThemes.length > 0) {
    tuningHighlights.push({
      goal: "preserve-theme",
      title: "Protect core deck synergy anchors when making cuts",
      detail: `Top mechanical hubs drive the deck's primary synergy density (${synergyThemes
        .slice(0, 4)
        .map((t) => t.target.name)
        .join(", ")}).`,
      cards: synergyThemes.slice(0, 4).map((t) => t.target),
    });
  }
  if (antiSynergyHighlights.length > 0) {
    const topAnti = antiSynergyHighlights[0];
    tuningHighlights.push({
      goal: "increase-resilience",
      title: `Watch self-conflict exposure (${formatFamilyLabel(topAnti.family)})`,
      detail: `${topAnti.source ? topAnti.source.name : "Shared graveyard consumers"} interacts negatively with ${topAnti.affectedCardCount} deck card(s) across ${topAnti.relationCount} interaction(s).`,
      cards: topAnti.source
        ? [topAnti.source, ...topAnti.sampleAffectedCards.slice(0, 4)]
        : topAnti.sampleAffectedCards.slice(0, 5),
    });
  }
  if (manaBaseAnalysis.castabilityBottlenecks.length > 0) {
    const hardest = manaBaseAnalysis.castabilityBottlenecks.slice(0, 4);
    tuningHighlights.push({
      goal: "improve-consistency",
      title: "Address hardest-to-cast on-curve color bottlenecks",
      detail: `Lowest on-curve producer-aware castability: ${hardest.map((b) => `${b.card.name} (${(b.producerAwareOnCurve * 100).toFixed(0)}%)`).join(", ")}.`,
      cards: hardest.map((b) => b.card),
    });
  }

  const archetypeProfile = buildArchetypeProfile({
    basic,
    advanced,
    reviewHandoff,
    manaBase: manaBaseAnalysis,
    functionalRoles,
    confirmedCombos,
  });

  const playExperienceProfile = buildPlayExperienceProfile({
    basic,
    reviewHandoff,
    manaBase: manaBaseAnalysis,
    functionalRoles,
    confirmedCombos,
    resolveMany,
  });

  const openingHandProfile = buildOpeningHandProfile({
    basic,
    manaBase: manaBaseAnalysis,
    functionalRoles,
    resolve,
  });

  const velocityProfile = buildVelocityProfile(basic);

  const vulnerabilityProfile = buildVulnerabilityProfile({
    basic,
    advanced,
    reviewHandoff,
    functionalRoles,
    confirmedCombos,
    resolveMany,
  });

  const { cardDirectory, highlightGroups } = buildCardDirectoryAndHighlights({
    basic,
    advanced,
    reviewHandoff,
    manaBase: manaBaseAnalysis,
    functionalRoles,
    confirmedCombos,
    synergyThemes,
    playExperience: playExperienceProfile,
    vulnerability: vulnerabilityProfile,
    bracketAssessment,
    resolve,
  });

  const crossBranchCaveats = (internal.reviewResult.crossBranchNotes ?? [])
    .map((note) => sanitizePlayerProse(`${note.topic}: ${note.finding}`))
    .filter((note) => note.length > 0);
  const revisionNotes = pub.finalPlan.paths
    .map((p) =>
      typeof p.revisionRationale === "string" ? sanitizePlayerProse(p.revisionRationale) : null,
    )
    .filter((r): r is string => Boolean(r && r.length > 0));

  const playstyleSummary = pub.finalPlan.deckPlaystyleSummary
    ? sanitizePlayerProse(pub.finalPlan.deckPlaystyleSummary)
    : undefined;
  const mulliganGuide = pub.finalPlan.mulliganGuide
    ? {
        keepCriteria: pub.finalPlan.mulliganGuide.keepCriteria.map(sanitizePlayerProse),
        shipCriteria: pub.finalPlan.mulliganGuide.shipCriteria.map(sanitizePlayerProse),
        evidenceCards: resolveMany(
          pub.finalPlan.mulliganGuide.evidenceOracleIds,
          "gamePlan.mulliganGuide",
        ),
      }
    : undefined;
  const sequencingTips =
    pub.finalPlan.sequencingTips && pub.finalPlan.sequencingTips.length > 0
      ? pub.finalPlan.sequencingTips.map((t, idx) => ({
          tip: sanitizePlayerProse(t.tip),
          evidenceCards: resolveMany(t.evidenceOracleIds, `gamePlan.sequencingTips[${idx}]`),
        }))
      : undefined;
  const actionableWatchouts =
    pub.finalPlan.actionableWatchouts && pub.finalPlan.actionableWatchouts.length > 0
      ? pub.finalPlan.actionableWatchouts.map((w, idx) => ({
          title: sanitizePlayerProse(w.title),
          detail: sanitizePlayerProse(w.detail),
          category: w.category,
          severity: w.severity,
          cards: resolveMany(w.evidenceOracleIds, `gamePlan.actionableWatchouts[${idx}]`),
        }))
      : undefined;

  const hasDiscoveredEnginesSection = pub.acceptedDiscoveredEngines !== undefined;
  const discoveredEngines = hasDiscoveredEnginesSection
    ? (pub.acceptedDiscoveredEngines ?? []).map((eng) => ({
        engineId: eng.engineId,
        title: sanitizePlayerProse(eng.title),
        engineKind: eng.engineKind,
        members: resolveMany(eng.memberOracleIds, `report-discovered-engine:${eng.engineId}`),
        enablingConditions: eng.enablingConditions.map(sanitizePlayerProse),
        payoffSummary: sanitizePlayerProse(eng.payoffSummary),
        outletKind: eng.outletKind,
        requiresSeparateWinOutlet: eng.requiresSeparateWinOutlet,
        interruptionPoints: eng.interruptionPoints.map(sanitizePlayerProse),
        reachabilitySummary: sanitizePlayerProse(eng.reachabilitySummary),
        conditionalCaveat: sanitizePlayerProse(eng.conditionalCaveat),
      }))
    : undefined;

  const baseReport: Omit<PlayerAnalysisReportV2, "optionalNarrative"> = {
    schemaVersion: "PlayerAnalysisReportV2@1",
    nodeVersion: hasDiscoveredEnginesSection
      ? "2.6.0"
      : conditionalSetup
        ? "2.5.0"
        : basic.schemaVersion === "BasicAnalysisHandoff@9"
          ? "2.4.0"
          : P51_REPORT_V2_VERSION,
    reportVersion: hasDiscoveredEnginesSection
      ? "2.6.0"
      : conditionalSetup
        ? "2.5.0"
        : basic.schemaVersion === "BasicAnalysisHandoff@9"
          ? "2.4.0"
          : "2.3.0",
    visibility: "player-safe",
    locale: policy.locale,
    deckOverview: {
      snapshotId: basic.snapshot.snapshotId,
      snapshotHash: basic.snapshot.contentHash,
      deckName: pub.deckName,
      commanders,
      colorIdentity,
      totalCards,
      landSummary: {
        totalLandSources: basic.manaAnalysis.quantities.totalLandSources,
        frontLandCount: basic.manaAnalysis.quantities.frontLandCount,
        mdfcBackLandCount: basic.manaAnalysis.quantities.mdfcBackLandCount,
        untappedLands: basic.manaAnalysis.quantities.untappedLands,
        conditionalTappedLands: basic.manaAnalysis.quantities.conditionalTappedLands,
        alwaysTappedLands: basic.manaAnalysis.quantities.alwaysTappedLands,
        fetchLands: basic.manaAnalysis.quantities.fetchLands,
        nonlandProducers: basic.manaAnalysis.quantities.nonlandProducers,
        turn4LandDropProbability: round4(turn4Drop),
      },
      averageNonlandManaValue: internal.featureVector.features.averageNonlandManaValue,
      roleCounts: {
        drawSelection: roleTotalsByRole.get("draw-selection") ?? 0,
        manaAcceleration: roleTotalsByRole.get("mana-acceleration") ?? 0,
        interaction: roleTotalsByRole.get("interaction") ?? 0,
        tutorRecursion:
          (roleTotalsByRole.get("tutor") ?? 0) + (roleTotalsByRole.get("recursion") ?? 0),
      },
    },
    archetypeProfile,
    playExperienceProfile,
    rule0Brief,
    manaBaseAnalysis,
    openingHandProfile,
    velocityProfile,
    functionalRoles,
    gamePlan: {
      planSpeedTier: internal.jointFeasibility.planSpeedTier,
      commanderFragilityOverall: internal.jointFeasibility.commanderFragilityOverall,
      acceptedPathCount: pub.finalPlan.acceptedPathCount,
      ...(playstyleSummary ? { playstyleSummary } : {}),
      phases,
      paths,
      ...(mulliganGuide ? { mulliganGuide } : {}),
      ...(sequencingTips ? { sequencingTips } : {}),
      ...(actionableWatchouts ? { actionableWatchouts } : {}),
      revisionNotes,
      ...(crossBranchCaveats.length > 0 ? { crossBranchCaveats } : {}),
    },
    mechanismsAndCombos: {
      summary: {
        totalSynergyRelations: internal.featureVector.attribution.totals.rawSynergyRelationCount,
        absorbedSynergyRelations:
          internal.featureVector.attribution.totals.absorbedSynergyRelationCount,
        totalAntiSynergyRelations: advanced.mechanisms.relations.filter(
          (r) => r.polarity === "anti-synergy",
        ).length,
        totalEquivalenceGroups: advanced.mechanisms.equivalenceGroups.length,
        totalMultiHopChains: advanced.mechanisms.chains.length,
        familyBreakdown,
      },
      ...(deckWinLineReachability ? { deckWinLineReachability } : {}),
      confirmedCombos,
      infeasibleOrExcludedCombos,
      unverifiedCandidateLoops,
      ...(synergyAnchors.length > 0 ? { synergyAnchors } : {}),
      synergyThemes,
      topSynergyChains,
      antiSynergyHighlights,
    },
    vulnerabilityProfile,
    assessments: {
      power: powerAssessment,
      bracket: bracketAssessment,
      confidence: confidenceAssessment,
    },
    diagnostics,
    tuningHighlights,
    cardDirectory,
    highlightGroups,
    ...(discoveredEngines !== undefined ? { discoveredEngines } : {}),
    evidenceIndex: {
      deckOracleIds: [...deckOracleIds].sort((a, b) => a.localeCompare(b)),
      confirmedComboRouteIds: confirmedCombos
        .map((c) => c.routeId)
        .sort((a, b) => a.localeCompare(b)),
      excludedComboRouteIds: infeasibleOrExcludedCombos
        .map((c) => c.routeId)
        .sort((a, b) => a.localeCompare(b)),
      planClaimIds: paths.map((p) => p.claimId).sort((a, b) => a.localeCompare(b)),
      diagnosticIds: diagnostics.map((d) => d.diagnosticId).sort((a, b) => a.localeCompare(b)),
      versions: pub.versions,
      reportPolicyVersion: policy.version,
    },
    limitations: {
      powerIsHeuristic: true,
      confidenceIsUncalibrated: true,
      modificationsRequireReanalysis: true,
      notes: pub.evidenceConfidence.limitations.map(sanitizePlayerProse),
    },
  };

  let narrativeSection: PlayerAnalysisReportV2["optionalNarrative"] = {
    mode: "deterministic-structured",
    executiveSummary: null,
    playPatternNotes: [],
    authorLabel: null,
  };

  if (optionalNarrative) {
    validateGroundedNarrative(baseReport, optionalNarrative);
    narrativeSection = {
      mode: "grounded-narrative",
      executiveSummary: optionalNarrative.executiveSummary,
      playPatternNotes: [...optionalNarrative.playPatternNotes],
      authorLabel: `${optionalNarrative.provenance.modelLabel} (${optionalNarrative.provenance.executionKind})`,
    };
  }

  const parsed = playerAnalysisReportV2Schema.parse({
    ...baseReport,
    optionalNarrative: narrativeSection,
  });

  assertPlayerSafeProjection(JSON.parse(JSON.stringify(parsed)));
  return parsed;
}

export function renderReportMarkdownV2(report: PlayerAnalysisReportV2): string {
  const lines: string[] = [];
  const cmdNames = report.deckOverview.commanders.map((c) => c.name).join(" & ");
  const { power, bracket, confidence } = report.assessments;
  const mana = report.manaBaseAnalysis;
  const roles = report.functionalRoles;

  lines.push(`# ${report.deckOverview.deckName} — Comprehensive Commander Analysis Report`);
  lines.push("");
  lines.push(
    `**Commander(s):** ${cmdNames} | **Colors:** ${report.deckOverview.colorIdentity.join("") || "C"} | **Cards:** ${report.deckOverview.totalCards} | **Avg Nonland MV:** ${mana.averageNonlandManaValue.toFixed(2)} (Median ${mana.medianNonlandManaValue.toFixed(2)}) | **Early Spells (<=2 MV / Free):** ${(mana.earlySpellDensity * 100).toFixed(1)}%`,
  );
  lines.push("");

  // 1. Rule 0 Pre-Game Summary, Archetype & Play-Experience Profile
  lines.push("## 1. Rule 0 Pre-Game Summary, Archetype & Play Experience");
  lines.push("");
  lines.push(`> ${report.rule0Brief.headline}`);
  lines.push("");
  lines.push(
    `- **Archetype:** **${report.archetypeProfile.primaryArchetype}**${report.archetypeProfile.primaryStyle ? ` *(${report.archetypeProfile.primaryStyle})*` : ""}${report.archetypeProfile.secondaryArchetypes.length > 0 ? ` · Secondary: ${report.archetypeProfile.secondaryArchetypes.join(", ")}` : ""}${report.archetypeProfile.dominantSubtype ? ` | Dominant Subtype: ${report.archetypeProfile.dominantSubtype.subtype} (${report.archetypeProfile.dominantSubtype.count}, ${(report.archetypeProfile.dominantSubtype.share * 100).toFixed(0)}%)` : ""}`,
  );
  if (report.archetypeProfile.themeTags.length > 0) {
    lines.push(`- **Theme Tags:** ${report.archetypeProfile.themeTags.join(" · ")}`);
  }
  lines.push(`- **Pace & Win Window:** ${report.rule0Brief.winWindowSummary}`);
  lines.push(`- **Bracket:** ${report.rule0Brief.bracketSummary}`);
  if (report.rule0Brief.confirmedComboSummaries.length > 0) {
    lines.push(
      `- **Confirmed Active Combos (${report.rule0Brief.confirmedComboSummaries.length}):** ${report.rule0Brief.confirmedComboSummaries.join("; ")}`,
    );
  } else if (
    report.mechanismsAndCombos.deckWinLineReachability &&
    report.mechanismsAndCombos.deckWinLineReachability.uniqueVerifiedRouteCount > 0
  ) {
    const r = report.mechanismsAndCombos.deckWinLineReachability;
    lines.push(
      `- **Confirmed Individually Active Combos:** None above single-route threshold (${r.uniqueVerifiedRouteCount} rules-verified route(s) across ${r.mergedFamilyCount} overlapping family/families contribute to whole-deck reachability — see Section 6).`,
    );
  } else {
    lines.push("- **Confirmed Active Combos:** None active.");
  }
  lines.push(`- **Top Strengths:** ${report.rule0Brief.keyStrengths.join(" | ")}`);
  if (report.rule0Brief.keyWatchouts.length > 0) {
    lines.push("- **Key Watchouts:**");
    for (const w of report.rule0Brief.keyWatchouts) lines.push(`  - ${w}`);
  }
  lines.push("");

  lines.push(
    `### Rule 0 Play-Experience & Table Friction Profile (**${report.playExperienceProfile.overallFrictionTier}** — ${report.playExperienceProfile.totalFlaggedCards} Flagged Card(s))`,
  );
  lines.push("");
  lines.push(`> *${report.playExperienceProfile.disclaimer}*`);
  lines.push("");
  if (report.playExperienceProfile.categories.length > 0) {
    lines.push("| Category | Count | Cards |");
    lines.push("|---|---:|---|");
    for (const cat of report.playExperienceProfile.categories) {
      lines.push(
        `| **${cat.label}** | ${cat.count} | ${cat.cards.map((c) => c.name).join(", ")} |`,
      );
    }
  } else {
    lines.push(
      "- No high-friction table mechanics (fast mana rocks, free spells, efficient tutors, stax locks, extra turns, MLD, or 2-card combos) detected.",
    );
  }
  lines.push("");

  // 2. Power, Six-Dimension Drivers, Bracket Audit & Confidence
  lines.push("## 2. Power Estimate, Commander Bracket & Evidence Confidence");
  lines.push("");
  const evalModeLabel =
    power.evaluationMode === "full-evaluation"
      ? "Full structural analysis"
      : "Degraded structural analysis";
  lines.push("| Metric | Result | Details |");
  lines.push("|---|---|---|");
  lines.push(
    `| **Heuristic Power** | **${power.pointEstimate.toFixed(2)}** (${power.interval.low.toFixed(2)}–${power.interval.high.toFixed(2)}) | Uncalibrated heuristic (${evalModeLabel}) |`,
  );
  lines.push(
    `| **Commander Bracket** | **Bracket ${bracket.recommendedBracket}** (Objective Floor ${bracket.floorBracket}) | Official Commander Bracket Rules — ${bracket.gameChangerCount} Game Changer(s), ${bracket.activeTwoCardComboCount} active 2-card combo(s) |`,
  );
  const confDetails = confidence.playerSummary
    ? confidence.playerSummary
    : `Rules clarity ${(confidence.pillars.auditResolution * 100).toFixed(0)}% · Card coverage ${(confidence.pillars.projectionCoverage * 100).toFixed(0)}% · Plan support ${(confidence.pillars.feasibilitySupport * 100).toFixed(0)}% · Estimate stability ${(confidence.pillars.perturbationStability * 100).toFixed(0)}%`;
  lines.push(
    `| **Evidence Confidence** | **${confidence.level.toUpperCase()}** (${(confidence.score * 100).toFixed(1)}%) | ${confDetails} |`,
  );
  lines.push("");

  if (power.rangeDrivers) {
    lines.push("### Performance Range Drivers (Structural, Uncalibrated)");
    lines.push("");
    lines.push(
      `- **Upside (${power.pointEstimate.toFixed(2)} → ${power.interval.high.toFixed(2)}):** ${power.rangeDrivers.upside.map((d) => d.summary).join(" ")}`,
    );
    lines.push(
      `- **Downside (${power.pointEstimate.toFixed(2)} → ${power.interval.low.toFixed(2)}):** ${power.rangeDrivers.downside.map((d) => d.summary).join(" ")}`,
    );
    lines.push("");
  }

  lines.push("### Six-Dimension Profile & Quantitative Drivers");
  lines.push("");
  lines.push("| Dimension | Score (/10) | Key Analytical Drivers |");
  lines.push("|---|---:|---|");
  for (const exp of power.dimensionExplanations) {
    lines.push(`| **${exp.label}** | **${exp.score.toFixed(2)}** | ${exp.drivers.join("; ")} |`);
  }
  lines.push("");

  lines.push("### Official Commander Bracket Audit");
  lines.push("");
  if (bracket.ruleFloorMismatchNote) {
    lines.push(`- **Rule 0 Floor vs. Gameplay Notice:** ${bracket.ruleFloorMismatchNote}`);
  } else if (bracket.recommendedBracket > bracket.floorBracket && bracket.floorBracket >= 2) {
    lines.push(
      `- **Gameplay Performance Elevation:** Recommended **Bracket ${bracket.recommendedBracket}** based on objective gameplay pace, tutoring, interaction, and closing pressure (above official rule floor Bracket ${bracket.floorBracket}).`,
    );
  }
  if (bracket.gameChangerCards.length > 0) {
    lines.push(
      `- **Official Game Changers (${bracket.gameChangerCount}):** ${bracket.gameChangerCards.map((c) => c.name).join(", ")}`,
    );
  } else {
    lines.push("- **Official Game Changers (0):** None detected.");
  }
  lines.push(
    `- **cEDH (Bracket 5) Structural Profile:** ${bracket.cedhProfileMetrics.qualified ? "**QUALIFIED (Bracket 5)**" : "Not qualified"} — ${bracket.cedhProfileMetrics.gameChangers} Game Changers, avg MV ${bracket.cedhProfileMetrics.averageNonlandManaValue.toFixed(2)}, ${bracket.cedhProfileMetrics.fastManaZeroOneMvCount} Fast Mana sources, ${bracket.cedhProfileMetrics.cheapOrFreeInteractionCount} cheap/free interaction spells, fast win clock: ${bracket.cedhProfileMetrics.hasFastWinClock ? "yes" : "no"}`,
  );
  if (bracket.hits.length > 0) {
    lines.push("- **Triggered Bracket Rules:**");
    for (const hit of bracket.hits) {
      const cardNames = hit.cards.length > 0 ? ` — ${hit.cards.map((c) => c.name).join(", ")}` : "";
      lines.push(
        `  - **${formatBracketRuleLabel(hit.rule)}** (Floor >= ${hit.minimumBracket}): ${hit.description}${cardNames}`,
      );
    }
  }
  if (bracket.adjustmentLevers.length > 0) {
    lines.push("- **Bracket Adjustment Levers:**");
    for (const lever of bracket.adjustmentLevers) {
      lines.push(`  - ${lever.summary}`);
    }
  }
  lines.push("");

  // 3. Mana Base, Curve, Color Balance & Castability Deep-Dive
  lines.push("## 3. Mana Base, Curve, Color Balance & Castability Deep-Dive");
  lines.push("");
  lines.push("### Deck Composition & Mana Curve");
  lines.push("");
  const typeCountSum = mana.typeBreakdown.reduce((s, t) => s + t.count, 0);
  const multiTypeNote =
    typeCountSum > report.deckOverview.totalCards
      ? " *(multi-type cards counted under each card type, matching Moxfield conventions)*"
      : "";
  lines.push(
    `- **Card Types:** ${mana.typeBreakdown.map((t) => `${t.cardType}: ${t.count} (${(t.share * 100).toFixed(0)}%)`).join(" | ")}${multiTypeNote}`,
  );
  const hasSplitOrRoomCards = report.cardDirectory.some(
    (c) => !c.isLand && c.card.name.includes(" // ") && /Room|Split/i.test(c.typeLine),
  );
  const curveMvNote = hasSplitOrRoomCards
    ? " *(Split/Room cards plotted by cheaper castable half)*"
    : "";
  lines.push(
    `- **Mana Curve (Nonlands):** ${mana.manaCurve.map((b) => `MV ${b.bucket}: ${b.count}`).join(" | ")}${curveMvNote}`,
  );
  if (mana.manaValueProfile) {
    const mvp = mana.manaValueProfile;
    const mvNotes: string[] = [];
    if (Math.abs(mvp.rulesAvgMv - mvp.castableAvgMv) >= 0.2) {
      mvNotes.push(
        `Castable Avg MV **${mvp.castableAvgMv.toFixed(2)}** vs Official Rules Avg MV **${mvp.rulesAvgMv.toFixed(2)}** (CR 709.4/715.4/712.8a; ${mvp.highRulesMvCount} card(s) with rules MV >= 6)`,
      );
    }
    if (mvp.zeroSpentSpellCount > 0) {
      mvNotes.push(`**${mvp.zeroSpentSpellCount}** spell(s) castable for 0 mana spent`);
    }
    if (mvp.caresAboutCardRulesMvCards.length > 0) {
      mvNotes.push(
        `Card-MV payoffs: ${mvp.caresAboutCardRulesMvCards.map((c) => c.name).join(", ")}`,
      );
    }
    if (mvp.caresAboutSpellStackMvCards.length > 0) {
      mvNotes.push(
        `Spell-MV payoffs: ${mvp.caresAboutSpellStackMvCards.map((c) => c.name).join(", ")}`,
      );
    }
    if (mvp.caresAboutManaSpentCards.length > 0) {
      mvNotes.push(
        `Mana-spent sensitive: ${mvp.caresAboutManaSpentCards.map((c) => c.name).join(", ")}`,
      );
    }
    if (mvNotes.length > 0) {
      lines.push(`- **Rules vs. Castable Mana Value:** ${mvNotes.join(" · ")}`);
    }
  }
  if (mana.freeAlternativeCostSpells.length > 0) {
    lines.push(
      `- **Free Alternative-Cost Spells (${mana.freeAlternativeCostSpells.length}):** ${mana.freeAlternativeCostSpells.map((c) => c.name).join(", ")}`,
    );
  }
  lines.push("");

  const oh = report.openingHandProfile;
  lines.push("### Turns 1–6 Land Drops & Expected Mana Timeline");
  lines.push("");
  const nonManaLandDiff =
    mana.landSummary.frontLandCount +
    mana.landSummary.mdfcBackLandCount -
    mana.landSummary.totalLandSources;
  const nonManaLandNote =
    nonManaLandDiff > 0 ? ` − ${nonManaLandDiff} non-mana utility land(s)` : "";
  lines.push(
    `- **Land Breakdown:** ${mana.landSummary.totalLandSources} mana-producing land sources (${mana.landSummary.frontLandCount} front lands + ${mana.landSummary.mdfcBackLandCount} MDFC backs${nonManaLandNote}) — **${mana.landSummary.untappedLands} untapped**, ${mana.landSummary.conditionalTappedLands} conditional-tapped, **${mana.landSummary.alwaysTappedLands} always-tapped**, ${mana.landSummary.fetchLands} fetchlands, ${mana.landSummary.bounceLands} bounce lands, ${mana.landSummary.nonlandProducers} nonland mana producers.`,
  );
  if (mana.openingManaProfile) {
    const omp = mana.openingManaProfile;
    const riskLabel =
      omp.screwRiskLevel === "none"
        ? "Contained"
        : omp.screwRiskLevel === "warning"
          ? "Moderate"
          : "High";
    const frictionNote =
      omp.landDiscardFrictionCards.length > 0
        ? ` · Land-discard friction: ${omp.landDiscardFrictionCards.map((c) => c.name).join(", ")}`
        : "";
    lines.push(
      `- **Opening Mana & M1 Mulligan Risk (${riskLabel}):** **${omp.effectiveOpeningManaSources.toFixed(1)}** effective opening sources (${omp.totalLandSources} lands + ${omp.weightedFastManaSources.toFixed(2)} weighted fast mana) · Keepable rate with 1 free mulligan: **${((1 - omp.mulliganAdjustedUnkeepableProb) * 100).toFixed(1)}%** (effective screw risk ${(omp.effectiveScrewRisk * 100).toFixed(1)}%)${frictionNote}.`,
    );
  }
  if (mana.landSummary.alwaysTappedLandCards.length > 0) {
    lines.push(
      `- **Always-Tapped Lands (${mana.landSummary.alwaysTappedLandCards.length}):** ${mana.landSummary.alwaysTappedLandCards.map((c) => c.name).join(", ")}`,
    );
  }
  if (mana.landSummary.entryUntappers.length > 0) {
    lines.push(
      `- **Entry Untappers Active:** ${mana.landSummary.entryUntappers.map((c) => c.name).join(", ")}`,
    );
  }
  if (mana.landSummary.battlefieldLandGrants.length > 0) {
    lines.push(
      `- **Battlefield Land-Type Grants:** ${mana.landSummary.battlefieldLandGrants.map((g) => `${g.source.name} (${g.grantedSubtypes.join("/")})`).join("; ")}`,
    );
  }
  lines.push("");

  // H1-a: Single merged Turns 1–6 Land Drops & Expected Mana Timeline table.
  const landDropByTurn = new Map(mana.landDropTimeline.map((l) => [l.turn, l.probability]));
  lines.push(
    "| Turn | Land Drop % | Expected Lands | Fast Mana Bonus | Expected Total Mana | Commander / Curve Window |",
  );
  lines.push("|---|---:|---:|---:|---:|---|");
  const fmtCmdPct = (p: number, decimals = 1, allowZeroPlus = false): string => {
    const pct = p * 100;
    const base = `${pct.toFixed(decimals)}%`;
    if (pct >= 99.95) return base;
    if (!allowZeroPlus && pct <= 0.04) return base;
    return `${base}+`;
  };
  for (const m of oh.expectedManaTimeline) {
    const ldProb = landDropByTurn.get(m.turn);
    const ldText = ldProb !== undefined ? `${(ldProb * 100).toFixed(1)}%` : "-";
    const cmdMilestones = oh.commanderCastTurns
      .filter((cmd) => cmd.targetTurn === m.turn)
      .map(
        (cmd) => `${cmd.card.name} on curve (**${fmtCmdPct(cmd.onCurveProbability, 0, true)}**)`,
      );
    lines.push(
      `| **Turn ${m.turn}** | ${ldText} | ${m.expectedLands.toFixed(2)} | +${m.expectedFastManaBonus.toFixed(2)} | **${m.expectedTotalMana.toFixed(2)}** | ${cmdMilestones.join("; ") || "-"} |`,
    );
  }
  lines.push("");
  if (oh.commanderCastTurns.length > 0) {
    lines.push("| Commander | Cost | On-Curve Turn | By T-1 | On-Curve % | By T+1 | By T+2 |");
    lines.push("|---|---|---:|---:|---:|---:|---:|");
    for (const cmd of oh.commanderCastTurns) {
      const minus1Prob =
        cmd.byTurnMinus1Probability !== undefined
          ? cmd.byTurnMinus1Probability
          : cmd.targetTurn > 1
            ? (cmd.byTurn?.find((pt) => pt.turn === cmd.targetTurn - 1)?.probability ?? null)
            : null;
      const minus1Text = minus1Prob !== null ? fmtCmdPct(minus1Prob, 1, true) : "—";
      lines.push(
        `| **${cmd.card.name}** | \`${cmd.manaCost ?? "-"}\` | T${cmd.targetTurn} | ${minus1Text} | **${fmtCmdPct(cmd.onCurveProbability, 1, true)}** | ${fmtCmdPct(cmd.byTurnPlus1Probability, 1, true)} | ${fmtCmdPct(cmd.byTurnPlus2Probability, 1, true)} |`,
      );
    }
    for (const cmd of oh.commanderCastTurns) {
      if (cmd.byTurn && cmd.byTurn.length > 0) {
        const turnSummary = cmd.byTurn
          .map(
            (pt) =>
              `T${pt.turn}: **${fmtCmdPct(pt.probability, 1, pt.turn >= Math.max(1, cmd.targetTurn - 1))}**`,
          )
          .join(" | ");
        lines.push(`- **${cmd.card.name} Cast Probability by Turn:** ${turnSummary}`);
      }
    }
    lines.push(
      "> *Note: Commander cast probabilities marked with `+` are conservative baselines; actual odds in real games are typically slightly higher because land-search ramp spells and fetchland color fixing are not fully modeled in the base mana curve.*",
    );
    lines.push("");
  }

  lines.push("### Color Pip Demand vs. Mana Source Supply");
  lines.push("");
  lines.push(
    "| Color | Pip Demand | Pip Share | Land Sources | Nonland Producers | Total Sources |",
  );
  lines.push("|---|---:|---:|---:|---:|---:|");
  for (const col of mana.colorBreakdown) {
    lines.push(
      `| **${col.color}** | ${col.pipDemand.toFixed(1)} | ${(col.pipShare * 100).toFixed(1)}% | ${col.landSources} | ${col.producerSources} | **${col.totalSources}** |`,
    );
  }
  lines.push("");

  lines.push("### Mana Acceleration & Cost Reduction Profile");
  lines.push("");
  lines.push(
    `- **Producers by Speed:** Fast Mana (Mana-Positive / 0-MV / Fast Lands): **${mana.accelerationProfile.fastManaZeroOneMvCount}** | 2 MV Ramp: **${mana.accelerationProfile.twoMvRampCount}** | 3+ MV Ramp: **${mana.accelerationProfile.threePlusMvRampCount}** | One-Shot Rituals/Bursts: **${mana.accelerationProfile.ritualBurstCount}** | Cost Reducers: **${mana.accelerationProfile.costReductionCount}**`,
  );
  if (mana.accelerationProfile.fastManaCards.length > 0) {
    lines.push(
      `- **Fast Mana Cards:** ${mana.accelerationProfile.fastManaCards.map((c) => c.name).join(", ")}`,
    );
  }
  if (mana.accelerationProfile.costReductionSummaries.length > 0) {
    const crText = mana.accelerationProfile.costReductionSummaries
      .map((cr) => {
        const countStr =
          cr.matchingCopyCount !== undefined && cr.matchingCopyCount !== cr.matchingCardCount
            ? `${cr.matchingCopyCount} copies / ${cr.matchingCardCount} unique card(s)`
            : `${cr.matchingCardCount} card(s)`;
        return `${cr.card.name} (-{${cr.genericAmount}} across ${countStr})`;
      })
      .join("; ");
    lines.push(`- **Cost Reducers:** ${crText}`);
  }
  lines.push("");

  // B3: Compact Situational Self-Cost-Reduction summary table.
  if (mana.situationalCostSpells && mana.situationalCostSpells.length > 0) {
    lines.push("### Situational Self-Cost-Reduction Spells");
    lines.push("");
    lines.push("| Card | Printed | Discount Condition & Scope | Typical Reduced Floor |");
    lines.push("|---|---|---|---|");
    for (const sc of mana.situationalCostSpells) {
      const bestScen = sc.scenarios[sc.scenarios.length - 1];
      const floorText = bestScen
        ? `\`${bestScen.effectiveManaCost}\` (**${(bestScen.producerAwareProbability * 100).toFixed(0)}%** by T${bestScen.targetTurn})`
        : `${(sc.unconditionalOnCurveProbability * 100).toFixed(0)}%`;
      lines.push(
        `| **${sc.card.name}** | \`${sc.printedCost ?? "-"}\` (MV ${sc.printedManaValue}) | ${sc.reductionTarget} *(${sc.scopeLabel})* | ${floorText} |`,
      );
    }
    lines.push("");
  }

  // B4-a: Single producer-aware On-Curve % column for castability bottlenecks.
  if (mana.castabilityBottlenecks.length > 0) {
    lines.push("### Hardest-to-Cast On-Curve Spells (Castability Bottlenecks)");
    lines.push("");
    lines.push("| Card | Cost | Target Turn | On-Curve % |");
    lines.push("|---|---|---:|---:|");
    for (const b of mana.castabilityBottlenecks) {
      lines.push(
        `| ${b.card.name} | \`${b.manaCost ?? "-"}\` | T${b.targetTurn} | **${(b.producerAwareOnCurve * 100).toFixed(1)}%** |`,
      );
    }
    lines.push("");
  }

  lines.push("### Opening Hand Simulator (7-Card & 1 Free Commander London Mulligan)");
  lines.push("");
  lines.push(
    `- **Opening 7-Card Land Distribution (${oh.totalLandSources}/${oh.librarySize} library):** 0–1 Lands (Screw): **${(oh.landBuckets.zeroToOne * 100).toFixed(1)}%** | **2–4 Lands (Keepable): ${(oh.landBuckets.twoToFour * 100).toFixed(1)}%** | 5+ Lands (Flood): **${(oh.landBuckets.fivePlus * 100).toFixed(1)}%**`,
  );
  lines.push("");
  lines.push(
    "| Opening Hand Condition | Copies in Library | Raw 7-Card Prob | With 1 Free Mulligan |",
  );
  lines.push("|---|---:|---:|---:|");
  for (const row of oh.keepableHandProbabilities) {
    lines.push(
      `| ${row.label} | ${row.countInLibrary} | ${(row.raw7CardProbability * 100).toFixed(1)}% | **${(row.withFreeMulliganProbability * 100).toFixed(1)}%** |`,
    );
  }
  lines.push("");

  // Compressed single-line Early-Game Spell Velocity summary.
  const vel = report.velocityProfile;
  const velParts = [2, 3, 4]
    .map((t) => vel.byTurn.find((v) => v.turn === t))
    .filter((v): v is NonNullable<typeof v> => Boolean(v))
    .map((v) => `**T${v.turn}:** ${v.castableSpellCount} (${(v.castableShare * 100).toFixed(0)}%)`);
  lines.push(
    `### Early-Game Spell Velocity (Weighted Avg Reliable Cast Turn: **T${vel.weightedAverageCastableTurn.toFixed(2)}**)`,
  );
  lines.push("");
  lines.push(`- Reliably castable (>=70%) nonland spells: ${velParts.join(" · ")}.`);
  lines.push("");

  // 4. Functional Roles, Interaction Matrix, Tutors & Closers
  lines.push("## 4. Functional Roles, Interaction Suite, Tutors & Closers");
  lines.push("");
  lines.push(
    `- **Card Draw & Advantage (${roles.drawAndAdvantage.totalOracles} total — ${roles.drawAndAdvantage.repeatableOracles} repeatable draw, ${roles.drawAndAdvantage.oneShotOracles} one-shot / selection${roles.drawAndAdvantage.commandZoneDrawEngines.length > 0 ? `, Command Zone: ${roles.drawAndAdvantage.commandZoneDrawEngines.map((c) => c.name).join(", ")}` : ""}):** ${roles.drawAndAdvantage.cards.map((c) => `${c.card.name} (${c.manaValue}${c.repeatable ? "★" : ""})`).join(", ") || "None"}`,
  );
  lines.push(
    `- **Mana Acceleration (${roles.manaAcceleration.totalOracles}):** ${roles.manaAcceleration.cards.map((c) => `${c.card.name} (${c.manaValue})`).join(", ") || "None"}`,
  );
  lines.push(
    `- **Interaction Suite (${roles.interaction.totalOracles} — ${(roles.interaction.instantOrFlashRatio * 100).toFixed(1)}% Instant/Flash, avg effective MV ${roles.interaction.averageEffectiveManaValue.toFixed(2)}):**`,
  );
  for (const sub of roles.interaction.bySubRole) {
    lines.push(
      `  - **${formatSubRoleLabel(sub.subRole)}** (${sub.count}): ${sub.cards.map((c) => c.name).join(", ")}`,
    );
  }
  if (roles.interaction.freeInteractionCards.length > 0) {
    lines.push(
      `  - *Free Alt-Cost Interaction:* ${roles.interaction.freeInteractionCards.map((c) => c.name).join(", ")}`,
    );
  }
  if (roles.decisiveNonComboClosers.length > 0) {
    lines.push(
      `- **Decisive Non-Combo Closers (${roles.decisiveNonComboClosers.length}):** ${roles.decisiveNonComboClosers.map((c) => `${c.card.name} (${formatCloserCategoryLabel(c.category)}${c.tutorableInDeck ? ", tutorable" : ""})`).join(", ")}`,
    );
  }
  lines.push("");

  if (roles.tutorsAndRecursion.searchPools.length > 0) {
    lines.push("### Tutors & Library Search Target Pools");
    lines.push("");
    lines.push("| Card | MV | Type | Match Scope | Valid Targets | Sample Targets |");
    lines.push("|---|---:|---|---|---:|---|");
    for (const sp of roles.tutorsAndRecursion.searchPools) {
      const sample = sp.sampleTargets.map((t) => t.name).join(", ");
      const targetLabel =
        sp.targetCount === null
          ? "dynamic"
          : sp.targetCount >= report.openingHandProfile.librarySize
            ? "any card"
            : String(sp.targetCount);
      const cardDisplay = sp.abilityLabel ? `${sp.card.name} *(${sp.abilityLabel})*` : sp.card.name;
      const mvDisplay =
        sp.manaValue === 0 && sp.activationManaCost !== undefined && sp.activationManaCost > 0
          ? `0 (act. ${sp.activationManaCost})`
          : String(sp.manaValue);
      lines.push(
        `| ${cardDisplay} | ${mvDisplay} | ${sp.isFlexibleTutor ? "Flexible Tutor" : "Land / Narrow"} | ${formatSearchStatusLabel(sp.status)} | ${targetLabel} | ${sample || "-"} |`,
      );
    }
    lines.push("");
  }
  if (roles.tutorsAndRecursion.recursionCards.length > 0) {
    lines.push(
      `- **Graveyard / Exile Recursion (${roles.tutorsAndRecursion.recursionCards.length}):** ${roles.tutorsAndRecursion.recursionCards.map((c) => `${c.card.name} (${c.manaValue})`).join(", ")}`,
    );
    lines.push("");
  }

  if (roles.fineRoleSummary && roles.fineRoleSummary.length > 0) {
    lines.push("### Detailed Functional Role Breakdown");
    lines.push("");
    lines.push("| Category | Role | Cards | Notes |");
    lines.push("|---|---|---:|---|");
    for (const entry of roles.fineRoleSummary) {
      const sample = entry.cards
        .slice(0, 6)
        .map((c) => c.name)
        .join(", ");
      const more = entry.cards.length > 6 ? `, +${entry.cards.length - 6} more` : "";
      const noteText = [sample + more, entry.traitsNote ? `*(${entry.traitsNote})*` : ""]
        .filter(Boolean)
        .join(" ");
      lines.push(`| ${entry.majorLabel} | **${entry.fineLabel}** | ${entry.count} | ${noteText} |`);
    }
    lines.push("");
  }

  // 5. Four-Phase Game Plan & Feasibility Timelines (standalone T6 Board Presence table removed; contextual notes integrated only where relevant)
  lines.push("## 5. Game Plan & Feasibility Timelines");
  lines.push("");
  if (report.gamePlan.playstyleSummary) {
    lines.push("### Strategic Playstyle Overview");
    lines.push("");
    lines.push(report.gamePlan.playstyleSummary);
    lines.push("");
  }
  lines.push("### Four-Phase Progression");
  lines.push("");
  for (const ph of report.gamePlan.phases) {
    const ev = ph.evidenceCards.map((c) => c.name).join(", ");
    lines.push(
      `- **${ph.phase.toUpperCase()}**: ${ph.description}${ev ? ` *(Key cards: ${ev})*` : ""}`,
    );
  }
  lines.push("");

  lines.push("### Primary Win / Value Paths & Joint Feasibility");
  lines.push("");
  lines.push(
    "> *Window note: Turn numbers below measure when the primary game-plan engine and key role pieces are jointly assembled and castable (earliest = >=25% chance, typical = >=50% chance; distinct from assembling a specific multi-card combo line in Section 6).*",
  );
  lines.push("");
  for (const path of report.gamePlan.paths) {
    const turnStr =
      path.feasibility.typicalViableTurn !== null
        ? `Typical T${path.feasibility.typicalViableTurn} (Earliest T${path.feasibility.earliestViableTurn ?? "?"})`
        : path.feasibility.earliestViableTurn !== null
          ? `Earliest T${path.feasibility.earliestViableTurn}`
          : "Late / Conditional";
    lines.push(`#### ${path.summary}`);
    lines.push(
      `- **Status:** ${formatFeasibilityStatusLabel(path.feasibility.status)} | **Window:** ${turnStr} | **T5:** ${reportedPercent(path.feasibility.turn5JointProbability, 1)} | **T7:** ${reportedPercent(path.feasibility.turn7JointProbability, 1)} | **T10:** ${reportedPercent(path.feasibility.turn10JointProbability, 1)} | **Commander:** ${formatCommanderDependenceLabel(path.commanderDependence)} (Fragility ${reportedPercent(path.feasibility.commanderTaxFragility, 1)}, after 1/2 removals: ${reportedPercent(path.feasibility.commanderTaxAfterOneRemoval, 0)} / ${reportedPercent(path.feasibility.commanderTaxAfterTwoRemovals, 0)})`,
    );
    if (path.keySlots.length > 0) {
      const manaSuffix =
        path.manaThreshold !== null ? ` *(Est. Mana Threshold: ~${path.manaThreshold})*` : "";
      lines.push(
        `- **Modeled Anchor Pieces:** ${path.keySlots.map((c) => c.name).join(", ")}${manaSuffix}`,
      );
    }
    if (path.evidenceCards.length > 0) {
      lines.push(`- **Key Cards:** ${path.evidenceCards.map((c) => c.name).join(", ")}`);
    }
    if (path.actions.length > 0) lines.push(`- **Core Actions:** ${path.actions.join(" → ")}`);
    if (path.interruptions.length > 0)
      lines.push(`- **Vulnerabilities:** ${path.interruptions.join("; ")}`);
    lines.push(`- **Recovery Plan:** ${path.recovery}`);
    if (path.feasibility.blockingFactors.length > 0) {
      lines.push(
        `- **Feasibility Notes:** ${path.feasibility.blockingFactors.map((bf) => bf.replace(/\bstax self-conflict edge\(s\)/g, "self-stax conflict(s)").replace(/\bsymmetric wipe edge\(s\)/g, "symmetric board-wipe risk(s)")).join(" ")}`,
      );
    }
    lines.push("");
  }

  if (report.gamePlan.mulliganGuide || (report.gamePlan.sequencingTips?.length ?? 0) > 0) {
    lines.push("### Mulligan & Piloting Guidance");
    lines.push("");
    if (report.gamePlan.mulliganGuide) {
      lines.push("**Keepable Opening Hands:**");
      for (const item of report.gamePlan.mulliganGuide.keepCriteria) {
        lines.push(`- ${item}`);
      }
      lines.push("**Hands to Mulligan (Traps):**");
      for (const item of report.gamePlan.mulliganGuide.shipCriteria) {
        lines.push(`- ${item}`);
      }
      if (report.gamePlan.mulliganGuide.evidenceCards.length > 0) {
        lines.push(
          `- *Key Referenced Cards:* ${report.gamePlan.mulliganGuide.evidenceCards.map((c) => c.name).join(", ")}`,
        );
      }
      lines.push("");
    }
    if (report.gamePlan.sequencingTips && report.gamePlan.sequencingTips.length > 0) {
      lines.push("**Key Sequencing & Play-Order Tips:**");
      for (const tip of report.gamePlan.sequencingTips) {
        const refNames = tip.evidenceCards.map((c) => c.name).join(", ");
        lines.push(`- ${tip.tip}${refNames ? ` *(${refNames})*` : ""}`);
      }
      lines.push("");
    }
  }

  if (report.gamePlan.actionableWatchouts && report.gamePlan.actionableWatchouts.length > 0) {
    lines.push("### Actionable Deckbuilding & Play Watchouts");
    lines.push("");
    for (const w of report.gamePlan.actionableWatchouts) {
      const refNames = w.cards.map((c) => c.name).join(", ");
      lines.push(
        `- **[${w.severity.toUpperCase()} · ${w.category}] ${w.title}:** ${w.detail}${refNames ? ` *(${refNames})*` : ""}`,
      );
    }
    lines.push("");
  }

  if (
    report.gamePlan.revisionNotes.length > 0 ||
    (report.gamePlan.crossBranchCaveats?.length ?? 0) > 0
  ) {
    lines.push("### Strategy Caveats & Interaction Notes");
    lines.push("");
    for (const note of report.gamePlan.revisionNotes) {
      lines.push(`- **Plan Note:** ${note}`);
    }
    for (const caveat of report.gamePlan.crossBranchCaveats ?? []) {
      lines.push(`- **Key Interaction Caveat:** ${caveat}`);
    }
    lines.push("");
  }

  if (report.discoveredEngines !== undefined) {
    lines.push("## Core Discovered Engines");
    lines.push("");
    if (report.discoveredEngines.length === 0) {
      lines.push(
        "No additional multi-card deck engines beyond the standard synergy and known-combo networks were accepted for this snapshot.",
      );
      lines.push("");
    } else {
      for (const eng of report.discoveredEngines) {
        const memberNames = eng.members.map((m) => m.name).join(", ");
        lines.push(`### ${eng.title} *(${eng.engineKind.replace(/-/g, " ")})*`);
        lines.push(`- **Participating Cards:** ${memberNames}`);
        lines.push(`- **Enabling Conditions:** ${eng.enablingConditions.join("; ")}`);
        lines.push(
          `- **Payoff / Outlet:** ${eng.payoffSummary} *(Outlet: ${eng.outletKind.replace(/-/g, " ")}${eng.requiresSeparateWinOutlet ? " — requires a separate win condition" : ""})*`,
        );
        lines.push(`- **Interruption / Failure Points:** ${eng.interruptionPoints.join("; ")}`);
        lines.push(`- **Conditional Reachability:** ${eng.reachabilitySummary}`);
        lines.push(`- *Note:* ${eng.conditionalCaveat}`);
        lines.push("");
      }
    }
  }

  // 6. Combos, Synergy Network, Chains & Anti-Synergies
  lines.push("## 6. Combos, Synergy Network & Anti-Synergy Analysis");
  lines.push("");
  const mechSum = report.mechanismsAndCombos.summary;
  lines.push(
    `**Synergy Overview:** ${mechSum.totalSynergyRelations} card synergies${mechSum.absorbedSynergyRelations > 0 ? ` (${mechSum.absorbedSynergyRelations} overlapping with combo lines)` : ""}, ${mechSum.totalAntiSynergyRelations} self-conflict interaction(s), ${mechSum.totalEquivalenceGroups} synergy hub group(s)${mechSum.totalMultiHopChains > 0 ? `, ${mechSum.totalMultiHopChains} multi-card engine chain(s)` : ""}.`,
  );
  if (mechSum.familyBreakdown.length > 0) {
    lines.push(
      `- **Top Synergy Patterns:** ${mechSum.familyBreakdown
        .slice(0, 10)
        .map((f) => `${formatFamilyLabel(f.family)} (${f.relationCount})`)
        .join(" | ")}`,
    );
  }
  lines.push("");

  const reach = report.mechanismsAndCombos.deckWinLineReachability;
  if (reach && reach.uniqueVerifiedRouteCount > 0) {
    lines.push(
      `### Whole-Deck Winning-Line Reachability (${reach.uniqueVerifiedRouteCount} Rules-Verified Route(s) → ${reach.mergedFamilyCount} Deduplicated Family/Families)`,
    );
    lines.push("");
    lines.push(
      `> *Evaluates the chance that **at least one** rules-verified combo line is assembled and castable by a given turn — deduplicating shared cores, merging interchangeable pieces, enforcing single-use tutor limits, and separating repeatable resource loops from direct-win or outlet-converted lines. Threshold definitions: "Earliest" = first turn reaching >=25% probability; "Typical" = first turn reaching >=50% probability. ${reach.precisionNote}*`,
    );
    lines.push("");
    const engTurn =
      reach.earliestAnyEngineTurn !== null
        ? `T${reach.earliestAnyEngineTurn} (>=25%)${reach.typicalAnyEngineTurn ? ` / T${reach.typicalAnyEngineTurn} (>=50%)` : ""}`
        : "Below 25% through T10";
    const winTurn =
      reach.earliestAnyWinLineTurn !== null
        ? `T${reach.earliestAnyWinLineTurn} (>=25%)${reach.typicalAnyWinLineTurn ? ` / T${reach.typicalAnyWinLineTurn} (>=50%)` : ""}`
        : "Below 25% through T10";
    lines.push(
      `- **Any Verified Combo Engine Online:** ${engTurn} | **Any Winning Line (Direct Win or Engine + Outlet):** ${winTurn}`,
    );
    if (reach.sharedBottleneckCards.length > 0) {
      lines.push(
        `- **Shared Structural Bottleneck Piece(s) (removing severs multiple lines):** ${reach.sharedBottleneckCards.map((c) => c.name).join(", ")}`,
      );
    }
    if (reach.deckOutletCards.length > 0) {
      lines.push(
        `- **Detected Deck Win Outlets (for resource loops):** ${reach.deckOutletCards.map((c) => c.name).join(", ")}`,
      );
    }
    lines.push("");

    const keyTurns = [3, 5, 7, 10]
      .map((t) => reach.timeline.find((pt) => pt.turn === t))
      .filter((pt): pt is NonNullable<typeof pt> => Boolean(pt));
    if (keyTurns.length > 0) {
      lines.push(
        "| Turn | Any Engine [Lower / Est / Upper] | Any Winning Line (incl. Outlet) [Lower / Est / Upper] |",
      );
      lines.push("|---|---:|---:|");
      for (const pt of keyTurns) {
        lines.push(
          `| **Turn ${pt.turn}** | ${(pt.anyEngineLowerBound * 100).toFixed(1)}% / **${(pt.anyEngineEstimate * 100).toFixed(1)}%** / ${(pt.anyEngineUpperBound * 100).toFixed(1)}% | ${(pt.anyWinLineLowerBound * 100).toFixed(1)}% / **${(pt.anyWinLineEstimate * 100).toFixed(1)}%** / ${(pt.anyWinLineUpperBound * 100).toFixed(1)}% |`,
        );
      }
      lines.push("");
    }

    if (reach.families.length > 0) {
      lines.push(
        "| Deduplicated Family (Core + Interchangeable Slots) | Routes | Output Type | Mana | T7 Engine % | T7 Win % | T10 Win % |",
      );
      lines.push("|---|---:|---|---:|---:|---:|---:|");
      for (const fam of reach.families) {
        const coreStr = fam.coreCards.map((c) => c.name).join(" + ");
        const altStr = fam.interchangeableSlots
          .map((slot) => `(${slot.map((c) => c.name).join(" / ")})`)
          .join(" + ");
        const label = [coreStr, altStr].filter((s) => s.length > 0).join(" + ");
        lines.push(
          `| **${label}** | ${fam.routeCount} | ${formatOutletCategoryLabel(fam.outletCategory)} | ~${fam.manaThreshold} | ${(fam.turn7EngineProbability * 100).toFixed(1)}% | ${(fam.turn7WinProbability * 100).toFixed(1)}% | **${(fam.turn10WinProbability * 100).toFixed(1)}%** |`,
        );
      }
      lines.push("");
    }
  }

  const pushCollapsedSpellbookSteps = (steps: readonly string[]) => {
    if (steps.length === 0) return;
    lines.push("  <details><summary>Community Spellbook reference steps (unedited)</summary>");
    lines.push("");
    lines.push(
      "  > *Steps below are unedited community notes from Commander Spellbook for player reference; combo status, prerequisites, and turn probabilities above are evaluated independently.*",
    );
    lines.push("");
    for (const step of steps) lines.push(`  - ${step}`);
    lines.push("");
    lines.push("  </details>");
  };

  if (report.mechanismsAndCombos.confirmedCombos.length > 0) {
    lines.push(
      `### Confirmed Active Combos (${report.mechanismsAndCombos.confirmedCombos.length})`,
    );
    lines.push("");
    for (const combo of report.mechanismsAndCombos.confirmedCombos) {
      const title = combo.components.map((c) => c.name).join(" + ");
      const turnText =
        combo.earliestViableTurn !== null
          ? `Earliest T${combo.earliestViableTurn}${combo.typicalViableTurn ? ` / Typical T${combo.typicalViableTurn}` : ""}`
          : `T10 ${reportedPercent(combo.turn10JointProbability, 1)}`;
      const outletLabel = formatOutletCategoryLabel(combo.outletCategory);
      const bucketLabel =
        combo.prerequisiteBucket && combo.prerequisiteBucket !== "none"
          ? ` | **Prerequisite Class:** ${formatPrerequisiteBucketLabel(combo.prerequisiteBucket)}`
          : "";
      lines.push(`#### ${title}${combo.isTwoCardCombo ? " *(2-Card Combo)*" : ""}`);
      lines.push(
        `- **Status:** ${formatFeasibilityStatusLabel(combo.feasibilityStatus)} | **Output Type:** ${outletLabel}${bucketLabel} | ${turnText} | **T3:** ${reportedPercent(combo.turn3JointProbability, 1)} | **T5:** ${reportedPercent(combo.turn5JointProbability, 1)} | **T7:** ${reportedPercent(combo.turn7JointProbability, 1)} | **T10:** ${reportedPercent(combo.turn10JointProbability, 1)} | **Mana:** ${combo.manaNeededText ?? `~${combo.manaThreshold}`} | **Tutor-Assisted Slots:** ${combo.tutorAssistedSlots}/${combo.components.length}`,
      );
      if (combo.resolutionNote) lines.push(`- **Note:** ${combo.resolutionNote}`);
      if (combo.results.length > 0) lines.push(`- **Results:** ${combo.results.join(", ")}`);
      if (combo.sharedBottleneckCards.length > 0) {
        lines.push(
          `- **Shared Bottleneck Piece(s):** ${combo.sharedBottleneckCards.map((c) => c.name).join(", ")}`,
        );
      }
      if (combo.prerequisites.length > 0)
        lines.push(`- **Prerequisites:** ${combo.prerequisites.join(" ")}`);
      pushCollapsedSpellbookSteps(combo.steps);
      lines.push("");
    }
  }

  const lowProbExcluded = report.mechanismsAndCombos.infeasibleOrExcludedCombos.filter(
    (e) =>
      e.comboDisposition === "low-probability-in-window" ||
      e.exclusionReason === "low-probability-in-window" ||
      e.exclusionReason === "infeasible-in-feasibility",
  );
  const unresolvedExcluded = report.mechanismsAndCombos.infeasibleOrExcludedCombos.filter(
    (e) =>
      e.comboDisposition === "unresolved-condition" ||
      e.exclusionReason === "unresolved-condition" ||
      e.exclusionReason === "unresolved-outside-module3",
  );
  const rejectedExcluded = report.mechanismsAndCombos.infeasibleOrExcludedCombos.filter(
    (e) => e.comboDisposition === "rules-rejected" || e.exclusionReason === "rejected-in-review",
  );

  if (lowProbExcluded.length > 0) {
    lines.push(
      `### Rules-Verified Combos with Low Isolated Single-Route Probability (${lowProbExcluded.length})`,
    );
    lines.push("");
    lines.push(
      "> *The rules interaction for each route below is verified, but assembling that exact combination in isolation has low odds inside Turn 10. Overlapping pieces still contribute smoothly to the Whole-Deck Winning-Line Reachability table above.*",
    );
    lines.push("");
    for (const exc of lowProbExcluded) {
      const outletLabel = formatOutletCategoryLabel(exc.outletCategory);
      const t7 =
        exc.turn7JointProbability !== null
          ? `${(exc.turn7JointProbability * 100).toFixed(1)}%`
          : "n/a";
      const t10 =
        exc.turn10JointProbability !== null
          ? `${(exc.turn10JointProbability * 100).toFixed(1)}%`
          : "n/a";
      const manaText =
        exc.manaNeededText ?? (exc.manaThreshold !== undefined ? `~${exc.manaThreshold}` : "n/a");
      lines.push(
        `- **${exc.components.map((c) => c.name).join(" + ")}** — *${outletLabel}* | Mana: ${manaText} | Isolated T7: ${t7}, T10: ${t10}`,
      );
      if (exc.results && exc.results.length > 0)
        lines.push(`  - **Results:** ${exc.results.join(", ")}`);
      if (exc.prerequisites && exc.prerequisites.length > 0)
        lines.push(`  - **Prerequisites:** ${exc.prerequisites.join(" ")}`);
      if (exc.steps && exc.steps.length > 0) pushCollapsedSpellbookSteps(exc.steps);
    }
    lines.push("");
  }

  if (unresolvedExcluded.length > 0) {
    const hasIncompleteLoop = unresolvedExcluded.some(
      (e) =>
        e.prerequisiteBucket === "incomplete-loop-needs-in-deck-outlet" ||
        Boolean(e.resolutionNote && /incomplete mandatory loop/i.test(e.resolutionNote)),
    );
    const hasOpponentDep = unresolvedExcluded.some(
      (e) =>
        e.prerequisiteBucket === "external-opponent-dependent" ||
        (e.prerequisiteBucket !== "incomplete-loop-needs-in-deck-outlet" &&
          (!e.resolutionNote || !/incomplete mandatory loop/i.test(e.resolutionNote))),
    );
    const heading =
      hasIncompleteLoop && !hasOpponentDep
        ? `### Incomplete / Conditional Mandatory Loop Combos (${unresolvedExcluded.length} — Requires Additional In-Deck Outlet or Loop-Breaker)`
        : hasOpponentDep && !hasIncompleteLoop
          ? `### Unresolved External / Opponent-Dependent Combos (${unresolvedExcluded.length} — Not Counted as Unconditional Active Combos)`
          : `### Conditional / Unresolved Combos (${unresolvedExcluded.length} — Not Counted as Unconditional Active Combos)`;
    const intro =
      hasIncompleteLoop && !hasOpponentDep
        ? "> *These lines form a mandatory loop that ends the game in a draw unless paired with an additional in-deck win outlet or instant-speed loop-breaker. They are excluded from unconditional 2-card active combo counts and Bracket triggers.*"
        : "> *These lines require an opponent-controlled condition, an additional in-deck outlet/loop-breaker, or unverified prerequisites. They are excluded from unconditional active combo counts and Bracket triggers.*";
    lines.push(heading);
    lines.push("");
    lines.push(intro);
    lines.push("");
    for (const exc of unresolvedExcluded) {
      const outletLabel = formatOutletCategoryLabel(exc.outletCategory);
      const manaText =
        exc.manaNeededText ?? (exc.manaThreshold !== undefined ? `~${exc.manaThreshold}` : "n/a");
      const isIncomplete =
        exc.prerequisiteBucket === "incomplete-loop-needs-in-deck-outlet" ||
        Boolean(exc.resolutionNote && /incomplete mandatory loop/i.test(exc.resolutionNote));
      const condTurn =
        exc.earliestViableTurn !== null && exc.earliestViableTurn !== undefined
          ? `conditional earliest T${exc.earliestViableTurn}${exc.typicalViableTurn ? ` / typical T${exc.typicalViableTurn}` : ""}`
          : exc.turn10JointProbability !== null
            ? `conditional T10 ${(exc.turn10JointProbability * 100).toFixed(1)}%`
            : "unverified";
      const condPrefix = isIncomplete
        ? "If paired with an in-deck outlet/breaker"
        : "If external condition holds";
      lines.push(
        `- **${exc.components.map((c) => c.name).join(" + ")}**${exc.isTwoCardCombo ? " *(Conditional 2-Card)*" : ""} — *${outletLabel}* | Mana: ${manaText} | ${condPrefix}: ${condTurn}`,
      );
      if (exc.prerequisiteBucket && exc.prerequisiteBucket !== "none") {
        lines.push(
          `  - **Prerequisite Class:** ${formatPrerequisiteBucketLabel(exc.prerequisiteBucket)}`,
        );
      }
      if (exc.resolutionNote) {
        lines.push(`  - **Classification:** ${exc.resolutionNote}`);
      }
      if (exc.unresolvedGaps && exc.unresolvedGaps.length > 0) {
        lines.push(`  - **Required Condition(s):** ${exc.unresolvedGaps.join(" ")}`);
      } else if (!exc.resolutionNote) {
        lines.push(`  - **Reason:** ${exc.detail}`);
      }
      if (exc.results && exc.results.length > 0)
        lines.push(`  - **Results (if condition holds):** ${exc.results.join(", ")}`);
      if (exc.steps && exc.steps.length > 0) pushCollapsedSpellbookSteps(exc.steps);
    }
    lines.push("");
  }

  if (rejectedExcluded.length > 0) {
    lines.push(`### Excluded Candidate Combos (${rejectedExcluded.length})`);
    lines.push("");
    for (const exc of rejectedExcluded) {
      lines.push(`- **${exc.components.map((c) => c.name).join(" + ")}** — ${exc.detail}`);
    }
    lines.push("");
  }

  if (report.mechanismsAndCombos.unverifiedCandidateLoops.length > 0) {
    lines.push(
      `### Unverified Candidate Loops (${report.mechanismsAndCombos.unverifiedCandidateLoops.length} — Not Counted as Active Combos)`,
    );
    lines.push("");
    for (const loop of report.mechanismsAndCombos.unverifiedCandidateLoops) {
      lines.push(
        `- **${loop.cards.map((c) => c.name).join(" ↔ ")}** (${loop.families.map(formatFamilyLabel).join(" → ")}): ${loop.reason}`,
      );
    }
    lines.push("");
  }

  if (
    report.mechanismsAndCombos.synergyAnchors &&
    report.mechanismsAndCombos.synergyAnchors.length > 0
  ) {
    lines.push(
      `### Core Synergy Anchors (Top ${report.mechanismsAndCombos.synergyAnchors.length})`,
    );
    lines.push("");
    lines.push(
      "| Anchor Card | Structural Role | Active Connections | Weighted Support Copies | Primary Patterns |",
    );
    lines.push("|---|---|---:|---:|---|");
    for (const anchor of report.mechanismsAndCombos.synergyAnchors) {
      lines.push(
        `| **${anchor.card.name}** | ${formatAnchorRoleLabel(anchor.anchorRole)} | ${anchor.activeEdgeCount} | ${anchor.weightedSupportCopies} | ${anchor.topFamilies.map(formatFamilyLabel).join(", ") || "-"} |`,
      );
    }
    lines.push("");
  }

  if (report.mechanismsAndCombos.synergyThemes.length > 0) {
    lines.push(`### Core Synergy Hubs (Top ${report.mechanismsAndCombos.synergyThemes.length})`);
    lines.push("");
    lines.push(
      "| Hub Card | Synergy Pattern | Active Supports | Combo Overlap | Sample Enablers / Payoffs |",
    );
    lines.push("|---|---|---:|---:|---|");
    for (const theme of report.mechanismsAndCombos.synergyThemes) {
      const sample = theme.sampleMembers.map((m) => m.name).join(", ");
      lines.push(
        `| **${theme.target.name}** | ${formatFamilyLabel(theme.family)} | ${theme.activeSupportCount} | ${theme.absorbedIntoComboCount} | ${sample || "-"} |`,
      );
    }
    lines.push("");
  }

  if (report.mechanismsAndCombos.topSynergyChains.length > 0) {
    lines.push(
      `### Featured Multi-Hop Synergy Chains (Top ${report.mechanismsAndCombos.topSynergyChains.length})`,
    );
    lines.push("");
    for (const ch of report.mechanismsAndCombos.topSynergyChains) {
      lines.push(
        `- ${ch.cards.map((c) => c.name).join(" → ")} *(${ch.families.map(formatFamilyLabel).join(" → ")})*`,
      );
    }
    lines.push("");
  }

  if (report.mechanismsAndCombos.antiSynergyHighlights.length > 0) {
    lines.push(
      `### Self-Conflict / Anti-Synergy Exposure (${report.mechanismsAndCombos.antiSynergyHighlights.length} Cluster(s))`,
    );
    lines.push("");
    for (const anti of report.mechanismsAndCombos.antiSynergyHighlights) {
      const src = anti.source ? `**${anti.source.name}**` : "**Shared Graveyard Consumers**";
      const remaining = Math.max(0, anti.affectedCardCount - anti.sampleAffectedCards.length);
      const moreSuffix = remaining > 0 ? `, +${remaining} more` : "";
      lines.push(
        `- ${src} (${formatFamilyLabel(anti.family)}, ${formatVerdictLabel(anti.verdict)}, ${anti.relationCount} interaction(s) across ${anti.affectedCardCount} cards): ${anti.sampleAffectedCards.map((c) => c.name).join(", ")}${moreSuffix}`,
      );
    }
    lines.push("");
  }

  // 7. Matchup Vulnerabilities, Structural Diagnostics & Goal-Conditioned Tuning Focus
  lines.push("## 7. Matchup Vulnerabilities, Structural Diagnostics & Tuning Focus");
  lines.push("");
  const vuln = report.vulnerabilityProfile;
  const humanizedVulnSummary = vuln.overallExposureSummary.replace(
    /Missing interaction axes:\s*([^.]+)\./,
    (_, list: string) =>
      `Missing interaction axes: ${list
        .split(",")
        .map((s) => formatSubRoleLabel(s.trim()))
        .join(", ")}.`,
  );
  lines.push(`> ${humanizedVulnSummary}`);
  lines.push("");
  lines.push("| Matchup / Hate Axis | Exposure | Structural Rationale | Key Exposed Cards |");
  lines.push("|---|---|---|---|");
  for (const ax of vuln.hateAxes) {
    const sample =
      ax.keyExposedCards
        .slice(0, 5)
        .map((c) => c.name)
        .join(", ") || "-";
    lines.push(`| **${ax.label}** | **${ax.rating}** | ${ax.rationale} | ${sample} |`);
  }
  lines.push("");
  if (vuln.missingInteractionAxes.length > 0) {
    lines.push(
      `- **Missing Interaction Axes:** ${vuln.missingInteractionAxes.map(formatSubRoleLabel).join(", ")}`,
    );
    lines.push("");
  }

  lines.push("### Structural Diagnostics");
  lines.push("");
  if (report.diagnostics.length > 0) {
    for (const diag of report.diagnostics) {
      const remainingDiag = Math.max(0, diag.affectedCards.length - 6);
      const diagMore = remainingDiag > 0 ? `, +${remainingDiag} more` : "";
      const affected =
        diag.affectedCards.length > 0
          ? ` *(Affected: ${diag.affectedCards
              .slice(0, 6)
              .map((c) => c.name)
              .join(", ")}${diagMore})*`
          : "";
      lines.push(
        `- **[${diag.severity.toUpperCase()}] ${diag.title}**: ${diag.summary}${affected}`,
      );
    }
    lines.push("");
  } else {
    lines.push("- No structural bottlenecks or conflicts flagged.");
    lines.push("");
  }

  if (report.tuningHighlights.length > 0) {
    lines.push("### Actionable Tuning Takeaways (Goal-Conditioned)");
    lines.push("");
    for (const th of report.tuningHighlights) {
      lines.push(`- **[${formatGoalLabel(th.goal)}] ${th.title}:** ${th.detail}`);
    }
    lines.push("");
  }

  // 8. Full Player-Safe Card Directory (Strict Zero-Leak — Structural Roles, Castability & Synergy Only)
  lines.push("## 8. Full Deck Analytical Directory (Player-Safe)");
  lines.push("");
  const planAnchorOracles = new Set<string>();
  for (const path of report.gamePlan.paths) {
    for (const ref of path.keySlots) planAnchorOracles.add(ref.oracleId);
    for (const ref of path.evidenceCards) planAnchorOracles.add(ref.oracleId);
  }
  const verifiedComboOracles = new Set<string>();
  for (const fam of report.mechanismsAndCombos.deckWinLineReachability?.families ?? []) {
    for (const ref of fam.coreCards) verifiedComboOracles.add(ref.oracleId);
    for (const slot of fam.interchangeableSlots) {
      for (const ref of slot) verifiedComboOracles.add(ref.oracleId);
    }
  }
  const anchorOracleIds = new Set(
    (report.mechanismsAndCombos.synergyAnchors ?? []).map((a) => a.card.oracleId),
  );
  const protectedCoreTags = new Set([
    "Commander",
    "Game Changer",
    "2-Card Combo",
    "Theme Multiplier",
    "Core Synergy Anchor",
    "Core Multi-Copy Engine",
    "Win Closer",
    "Core Synergy Hub",
    "Fast Mana",
    "Flexible Tutor",
    "Repeatable Draw",
  ]);
  const keyPillars = [...report.cardDirectory]
    .filter((c) => !c.isLand)
    .sort(
      (a, b) =>
        b.confirmedComboCount * 20 +
          b.synergyConnectionCount +
          b.roles.length * 8 +
          (planAnchorOracles.has(b.card.oracleId) ? 10 : 0) +
          (anchorOracleIds.has(b.card.oracleId) ? 18 : 0) -
          (a.confirmedComboCount * 20 +
            a.synergyConnectionCount +
            a.roles.length * 8 +
            (planAnchorOracles.has(a.card.oracleId) ? 10 : 0) +
            (anchorOracleIds.has(a.card.oracleId) ? 18 : 0)) ||
        a.card.name.localeCompare(b.card.name),
    )
    .slice(0, 8);
  const flexSlots = report.cardDirectory
    .filter(
      (c) =>
        c.zone === "main" &&
        !c.isLand &&
        c.quantity < 4 &&
        !planAnchorOracles.has(c.card.oracleId) &&
        !verifiedComboOracles.has(c.card.oracleId) &&
        !anchorOracleIds.has(c.card.oracleId) &&
        !c.categoryTags.some((tag) => protectedCoreTags.has(tag)) &&
        c.roles.length === 0 &&
        c.confirmedComboCount === 0 &&
        c.synergyConnectionCount <= 2,
    )
    .sort((a, b) => b.manaValue - a.manaValue || a.card.name.localeCompare(b.card.name))
    .slice(0, 8);
  if (keyPillars.length > 0) {
    lines.push(
      `- **Key Structural Pillars:** ${keyPillars.map((c) => `${c.card.name} (${c.categoryTags.slice(0, 2).join("/") || c.roles.map(formatRoleLabel).join("/") || "Synergy"})`).join(", ")}`,
    );
  }
  if (flexSlots.length > 0) {
    lines.push(
      `- **Potential Flex / Trim Slots (No Core Role, No Combo, Low Synergy):** ${flexSlots.map((c) => `${c.card.name} (MV ${c.manaValue})`).join(", ")}`,
    );
  }
  lines.push("");
  lines.push(
    `<details><summary>Expand Full ${report.deckOverview.totalCards}-Card Analytical Table (${report.cardDirectory.length} Unique Cards — Zone, Qty, Cost, MV, Roles, Tags, On-Curve %, Synergies)</summary>`,
  );
  lines.push("");
  lines.push("| Card | Zone | Qty | Cost | MV | Roles | Bracket / Tags | On-Curve | Synergies |");
  lines.push("|---|---|---:|---|---:|---|---|---:|---:|");
  for (const row of report.cardDirectory) {
    const roleText =
      row.roles.length > 0
        ? row.roles
            .map((r) =>
              r === "interaction" && row.interactionSubRoles.length > 0
                ? `Interaction (${row.interactionSubRoles.map(formatSubRoleLabel).join(" / ")})`
                : formatRoleLabel(r),
            )
            .join(", ")
        : "-";
    const tagText = row.categoryTags.join(", ") || "-";
    const castText =
      row.onCurveCastability !== null
        ? row.situationalCostNote
          ? `${(row.onCurveCastability * 100).toFixed(0)}% *(Situational)*`
          : `${(row.onCurveCastability * 100).toFixed(0)}%`
        : "-";
    lines.push(
      `| ${row.card.name} | ${row.zone === "command" ? "Command" : "Main"} | ${row.quantity} | \`${row.manaCost ?? "-"}\` | ${row.manaValue} | ${roleText} | ${tagText} | ${castText} | ${row.synergyConnectionCount} |`,
    );
  }
  lines.push("");
  lines.push("</details>");
  lines.push("");

  if (
    report.optionalNarrative.mode === "grounded-narrative" &&
    report.optionalNarrative.executiveSummary
  ) {
    lines.push("## 9. Narrative Commentary");
    lines.push("");
    lines.push(report.optionalNarrative.executiveSummary);
    lines.push("");
    for (const note of report.optionalNarrative.playPatternNotes) {
      lines.push(`- ${note}`);
    }
    lines.push("");
  }

  lines.push("## Notes & Analytical Limitations");
  lines.push("");
  lines.push(
    "- Heuristic power and evidence confidence are uncalibrated; editing cards requires re-running analysis.",
  );
  const playerSafeLimitationNotes = report.limitations.notes
    .map(sanitizePlayerProse)
    .filter((note) => !/\b\d+\s+review\s+item\(s\)\s+remained\s+unresolved\b/i.test(note));
  for (const note of [...new Set(playerSafeLimitationNotes)]) {
    lines.push(`- ${note}`);
  }
  lines.push("");

  return lines.join("\n");
}
