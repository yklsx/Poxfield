import { hypergeometricAtLeast } from "@/lib/tier0/mana";
import { analyzeCardFaces } from "@/modules/data-foundation/cr-rules";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../01-basic-analysis/basic-v2";
import { getCurveDisplayCost, isAlwaysTappedLandCard } from "../01-basic-analysis/mana-v2";
import type { AdvancedAnalysisHandoffV4 } from "../02-advanced-analysis/workflow-v2";
import type { ReviewEvaluationHandoff } from "../03-review-and-evaluation/contracts";
import { isFreeAlternativeCostCard } from "../03-review-and-evaluation/evaluation/feature-aggregate-v2";
import { computeManaHorizonV2 } from "../03-review-and-evaluation/evaluation/structural-power";
import {
  archetypeProfileSchema,
  cardDirectoryEntrySchema,
  openingHandProfileSchema,
  playExperienceProfileSchema,
  reportHighlightGroupSchema,
  velocityProfileSchema,
  vulnerabilityProfileSchema,
  type ArchetypeProfile,
  type CardDirectoryEntry,
  type FunctionalRoleBreakdown,
  type ManaBaseDeepDive,
  type OpeningHandProfile,
  type PlayExperienceCategory,
  type PlayExperienceProfile,
  type PlayerAnalysisReportV2,
  type ReportComboEntry,
  type ReportHighlightGroup,
  type ReportSynergyTheme,
  type ResolvedCardRef,
  type VelocityProfile,
  type VulnerabilityAxis,
  type VulnerabilityProfile,
} from "./contracts";

const COLOR_ORDER = ["W", "U", "B", "R", "G"] as const;

function logComb(n: number, k: number): number {
  if (k < 0 || k > n) return Number.NEGATIVE_INFINITY;
  if (k === 0 || k === n) return 0;
  const m = Math.min(k, n - k);
  let sum = 0;
  for (let i = 1; i <= m; i += 1) {
    sum += Math.log(n - m + i) - Math.log(i);
  }
  return sum;
}

/**
 * Exact multivariate hypergeometric probability of drawing at least `min1` cards from Group 1
 * AND at least `min2` cards from Group 2 in `drawSize` cards from a library of size `populationSize`,
 * accurately accounting for mutually exclusive cards (`only1`, `only2`) as well as dual-category cards (`both`, e.g. MDFC back lands whose front face is <=2 MV).
 */
export function hypergeometricTwoGroupsAtLeast(
  populationSize: number,
  only1: number,
  only2: number,
  both: number,
  drawSize: number,
  min1: number,
  min2: number,
): number {
  const N = Math.max(0, Math.round(populationSize));
  const k1 = Math.max(0, Math.round(only1));
  const k2 = Math.max(0, Math.round(only2));
  const k12 = Math.max(0, Math.round(both));
  const k0 = N - k1 - k2 - k12;
  const n = Math.min(N, Math.max(0, Math.round(drawSize)));
  if (N <= 0 || k0 < 0 || n <= 0) return 0;
  const denom = logComb(N, n);
  let prob = 0;
  const maxC = Math.min(k12, n);
  for (let c = 0; c <= maxC; c += 1) {
    const needA = Math.max(0, min1 - c);
    const maxA = Math.min(k1, n - c);
    for (let a = needA; a <= maxA; a += 1) {
      const needB = Math.max(0, min2 - c);
      const maxB = Math.min(k2, n - c - a);
      for (let b = needB; b <= maxB; b += 1) {
        const d = n - a - b - c;
        if (d < 0 || d > k0) continue;
        const lp = logComb(k1, a) + logComb(k2, b) + logComb(k12, c) + logComb(k0, d) - denom;
        prob += Math.exp(lp);
      }
    }
  }
  return Math.max(0, Math.min(1, prob));
}

function round4(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.max(0, Math.min(1, value)) * 10_000) / 10_000;
}

function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.max(0, value) * 100) / 100;
}

function withFreeMulligan(p: number): number {
  const clamped = Math.max(0, Math.min(1, p));
  return round4(1 - (1 - clamped) * (1 - clamped));
}

function isFreeAltCost(fact: BasicAnalysisHandoffV7["cardFacts"][number]): boolean {
  return isFreeAlternativeCostCard(fact);
}

const BASIC_LAND_SUBTYPES = new Set([
  "Plains",
  "Island",
  "Swamp",
  "Mountain",
  "Forest",
  "Locus",
  "Desert",
]);

export function buildArchetypeProfile(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV4;
  reviewHandoff: ReviewEvaluationHandoff;
  manaBase: ManaBaseDeepDive;
  functionalRoles: FunctionalRoleBreakdown;
  confirmedCombos: ReportComboEntry[];
}): ArchetypeProfile {
  const { basic, advanced, reviewHandoff, manaBase, functionalRoles, confirmedCombos } = params;
  const f = reviewHandoff.internal.featureVector.features;
  const bracket = reviewHandoff.publicSummary.bracketAssessment;
  const allCards = [...basic.snapshot.commanders, ...basic.snapshot.mainboard];
  const factByOracle = new Map(basic.cardFacts.map((c) => [c.oracleId, c]));

  const typeCounts = new Map<string, number>();
  const subtypeCounts = new Map<string, number>();
  let nonlandCount = 0;
  let gateCount = 0;

  for (const card of allCards) {
    const fact = factByOracle.get(card.oracleId);
    const frontTypes = fact?.faces[0]?.cardTypes ?? [];
    const frontSubtypes = fact?.faces[0]?.subtypes ?? [];
    const isLand = frontTypes.includes("Land");
    for (const t of frontTypes) typeCounts.set(t, (typeCounts.get(t) ?? 0) + card.quantity);
    if (frontSubtypes.includes("Gate")) gateCount += card.quantity;
    if (!isLand) {
      nonlandCount += card.quantity;
      for (const st of frontSubtypes) {
        if (!BASIC_LAND_SUBTYPES.has(st)) {
          subtypeCounts.set(st, (subtypeCounts.get(st) ?? 0) + card.quantity);
        }
      }
    }
  }

  const nonlandDenom = Math.max(1, nonlandCount);
  const topSub = [...subtypeCounts.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  )[0];
  const dominantSubtype =
    topSub && (topSub[1] / nonlandDenom >= 0.14 || topSub[1] >= 10)
      ? { subtype: topSub[0], count: topSub[1], share: round4(topSub[1] / nonlandDenom) }
      : gateCount >= 9
        ? {
            subtype: "Gate",
            count: gateCount,
            share: round4(gateCount / Math.max(1, manaBase.landSummary.totalLandSources)),
          }
        : null;

  const enchantCount = typeCounts.get("Enchantment") ?? 0;
  const artifactCount = typeCounts.get("Artifact") ?? 0;
  const planeswalkerCount = typeCounts.get("Planeswalker") ?? 0;
  const creatureCount = typeCounts.get("Creature") ?? 0;
  const instSorcCount = (typeCounts.get("Instant") ?? 0) + (typeCounts.get("Sorcery") ?? 0);

  const familyCounts = new Map<string, number>();
  for (const rel of advanced.mechanisms.relations) {
    if (rel.polarity === "synergy") {
      familyCounts.set(rel.family, (familyCounts.get(rel.family) ?? 0) + 1);
    }
  }
  const hasEarlyTwoCardCombo = bracket.hits.some((h) => h.rule === "two-card-combo-early");
  const isCedh = bracket.hits.some((h) => h.rule === "cedh-metagame-profile");
  const recursionCount = functionalRoles.tutorsAndRecursion.recursionCards.length;
  const gySupplyCount =
    (familyCounts.get("zone-supply") ?? 0) + (familyCounts.get("dies-trigger") ?? 0);
  const tokenCount =
    (familyCounts.get("token-to-payoff") ?? 0) + (familyCounts.get("token-to-sacrifice") ?? 0);
  const landfallCount = familyCounts.get("landfall-supply") ?? 0;

  let stormCardCount = 0;
  let creatureReanimatorCount = 0;
  let enchantressPayoffCount = 0;
  let creatureTokenSpellCopies = 0;
  for (const card of allCards) {
    const fact = factByOracle.get(card.oracleId);
    if (!fact) continue;
    const text = fact.faces.map((fc) => fc.oracleText ?? "").join("\n");
    const types = fact.faces[0]?.cardTypes ?? [];
    if (fact.keywords.some((k) => k.toLowerCase() === "storm") || /\bstorm\b/i.test(text)) {
      stormCardCount += card.quantity;
    }
    if (
      /\breturn\s+target\s+creature\s+card\s+from\s+(?:your|a)\s+graveyard\s+to\s+the\s+battlefield\b/i.test(
        text,
      )
    ) {
      creatureReanimatorCount += card.quantity;
    }
    if (
      /\bwhenever\s+you\s+cast\s+an\s+enchantment|\bwhenever\s+an\s+enchantment\s+.*enters\b|\bconstellation\b/i.test(
        text,
      )
    ) {
      enchantressPayoffCount += card.quantity;
    }
    if (
      !types.includes("Land") &&
      !types.includes("Creature") &&
      /\bcreate(?:s)?\s+(?:a|an|one|two|three|four|x|\d+)\s+[^.\n]*?\bcreature\s+tokens?\b/i.test(
        text,
      )
    ) {
      creatureTokenSpellCopies += card.quantity;
    }
  }
  const ritualBurstCount = manaBase.accelerationProfile.ritualBurstCount;
  const reviewedArchetype = reviewHandoff.publicSummary.archetype;
  const isStormShell = reviewedArchetype
    ? reviewedArchetype.primaryTheme === "storm" ||
      reviewedArchetype.secondaryThemes.some((theme) => theme.theme === "storm")
    : stormCardCount >= 2 || (instSorcCount >= 32 && ritualBurstCount >= 4);

  const scores: Array<{ label: string; score: number }> = [];
  if (isCedh) {
    scores.push({
      label: isStormShell
        ? "Storm / Spellslinger"
        : hasEarlyTwoCardCombo
          ? "Turbo Combo"
          : "Interactive Control",
      score: 100,
    });
  }
  if (enchantCount >= 22 && (enchantressPayoffCount >= 2 || enchantCount >= 28)) {
    const roomCount = subtypeCounts.get("Room") ?? 0;
    scores.push({
      label: roomCount >= 12 ? "Enchantress / Rooms" : "Enchantress / Constellation",
      score: 40 + enchantCount + (roomCount >= 12 ? 12 : 0),
    });
  }
  if (planeswalkerCount >= 12)
    scores.push({ label: "Superfriends (Planeswalkers)", score: 45 + planeswalkerCount * 2 });
  if (
    gateCount >= 9 ||
    (manaBase.landSummary.totalLandSources >= 40 &&
      (landfallCount >= 10 || f.earlyRampDensity >= 0.45))
  ) {
    scores.push({
      label: gateCount >= 9 ? "Gates / Big-Mana Lands" : "Lands Matter / Ramp",
      score: 50 + gateCount * 2 + Math.min(20, landfallCount),
    });
  }
  if (artifactCount >= 22)
    scores.push({ label: "Artifacts / Ramp Engine", score: 38 + artifactCount });
  if (recursionCount >= 5 && (gySupplyCount >= 15 || confirmedCombos.length >= 2)) {
    const isReanimator = creatureReanimatorCount >= 3;
    scores.push({
      label: isReanimator
        ? confirmedCombos.length >= 2
          ? "Graveyard / Reanimator Combo"
          : "Graveyard Value / Reanimator"
        : confirmedCombos.length >= 2
          ? "Graveyard Spell Recursion / Combo"
          : "Graveyard Recursion / Value",
      score: 45 + recursionCount * 3 + confirmedCombos.length * 4,
    });
  }
  if (confirmedCombos.length >= 2 && f.flexibleTutorCount >= 3) {
    scores.push({
      label: "Combo / Tutor Engine",
      score: 42 + confirmedCombos.length * 4 + f.flexibleTutorCount * 2,
    });
  }
  if (creatureTokenSpellCopies >= 12) {
    scores.push({
      label: "Token Swarm / Spell Copy",
      score: 44 + Math.min(26, creatureTokenSpellCopies),
    });
  }
  if (instSorcCount >= 26) {
    const spellLabel = isStormShell
      ? "Spellslinger Storm"
      : functionalRoles.interaction.instantOrFlashRatio >= 0.65 &&
          functionalRoles.interaction.totalOracles >= 14
        ? "Spellslinger / Tempo Control"
        : creatureTokenSpellCopies >= 8
          ? "Spellslinger / Token Swarm"
          : "Spellslinger / Sorcery Value";
    scores.push({ label: spellLabel, score: 35 + instSorcCount });
  }
  if (tokenCount >= 25)
    scores.push({ label: "Tokens / Sacrifice", score: 34 + Math.min(25, tokenCount / 2) });
  if (
    functionalRoles.interaction.totalOracles >= 18 &&
    functionalRoles.interaction.instantOrFlashRatio >= 0.65
  ) {
    scores.push({
      label: "Interactive Control",
      score: 36 + functionalRoles.interaction.totalOracles,
    });
  }
  if (creatureCount >= 30 && dominantSubtype && dominantSubtype.subtype !== "Gate") {
    scores.push({
      label: `${dominantSubtype.subtype} Typal / Creature Synergy`,
      score: 38 + dominantSubtype.count,
    });
  }
  scores.push({ label: "Synergy Value Engine", score: 20 });

  scores.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));

  // Prefer Module 2 ArchetypeClassification@2 (Option A: concrete theme pair without generic "Midrange" label).
  const finalArchetype = reviewHandoff.publicSummary.archetype;
  const archV2 = advanced.archetypeClassification;
  const primaryArchetype =
    finalArchetype?.primaryLabel ?? (archV2 ? archV2.primaryLabel : scores[0].label);
  const secondaryArchetypes = finalArchetype
    ? finalArchetype.secondaryThemes.map((t) => t.label)
    : archV2
      ? [
          ...new Set(
            archV2.topThemes
              .map((t) => t.label)
              .filter((lbl) => lbl !== primaryArchetype && !primaryArchetype.includes(lbl)),
          ),
        ].slice(0, 3)
      : scores
          .slice(1)
          .filter((s) => s.score >= 30 && s.label !== primaryArchetype)
          .slice(0, 3)
          .map((s) => s.label);

  const themeTags: string[] = [];
  if (isCedh) themeTags.push("cEDH Competitive Profile");
  if (enchantCount >= 18) themeTags.push(`Enchantment Core (${enchantCount})`);
  if (planeswalkerCount >= 10) themeTags.push(`Planeswalkers (${planeswalkerCount})`);
  if (gateCount >= 8) themeTags.push(`Gates Package (${gateCount})`);
  if (artifactCount >= 18) themeTags.push(`Artifact Density (${artifactCount})`);
  if (isStormShell)
    themeTags.push(`Storm / Ritual Engine (${stormCardCount} storm, ${ritualBurstCount} rituals)`);
  if (creatureTokenSpellCopies >= 10)
    themeTags.push(`Token-Generating Spells (${creatureTokenSpellCopies} copies)`);
  const reachabilityVerifiedCount =
    reviewHandoff.internal.jointFeasibility.deckWinLineReachability?.uniqueVerifiedRouteCount ?? 0;
  const reachabilityFamilyCount =
    reviewHandoff.internal.jointFeasibility.deckWinLineReachability?.mergedFamilyCount ?? 0;
  if (confirmedCombos.length > 0) themeTags.push(`${confirmedCombos.length} Active Combo Route(s)`);
  else if (reachabilityVerifiedCount > 0)
    themeTags.push(
      `${reachabilityVerifiedCount} Verified Combo Route(s) (${reachabilityFamilyCount} Families)`,
    );
  else themeTags.push("Non-Combo / Fair Win Lines");
  if (recursionCount >= 5) themeTags.push(`Graveyard Recursion (${recursionCount})`);
  if (manaBase.accelerationProfile.fastManaZeroOneMvCount >= 6) {
    themeTags.push(`Fast Mana (${manaBase.accelerationProfile.fastManaZeroOneMvCount})`);
  }
  if (dominantSubtype)
    themeTags.push(`${dominantSubtype.subtype} Subtype (${dominantSubtype.count})`);

  return archetypeProfileSchema.parse({
    primaryArchetype,
    ...(finalArchetype
      ? { primaryStyle: finalArchetype.primaryStyle }
      : archV2
        ? {
            primaryStyle: archV2.primaryStyle,
            clarity: archV2.clarity,
            styleShares: archV2.styleShares,
          }
        : {}),
    secondaryArchetypes,
    dominantSubtype,
    themeTags: [...new Set(themeTags)].slice(0, 8),
  });
}

export function buildPlayExperienceProfile(params: {
  basic: BasicAnalysisHandoffV7;
  reviewHandoff: ReviewEvaluationHandoff;
  manaBase: ManaBaseDeepDive;
  functionalRoles: FunctionalRoleBreakdown;
  confirmedCombos: ReportComboEntry[];
  resolveMany: (oracleIds: readonly string[], contextLabel: string) => ResolvedCardRef[];
}): PlayExperienceProfile {
  const { basic, reviewHandoff, manaBase, functionalRoles, confirmedCombos, resolveMany } = params;
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));

  const fastManaIdSet = new Set<string>(
    manaBase.accelerationProfile.fastManaCards.map((c) => c.oracleId),
  );
  const freeInteractionIdSet = new Set<string>(
    functionalRoles.interaction.freeInteractionCards.map((c) => c.oracleId),
  );
  const efficientTutorIds = functionalRoles.tutorsAndRecursion.searchPools
    .filter((sp) => sp.isFlexibleTutor && sp.manaValue <= 2 && (sp.activationManaCost ?? 0) <= 2)
    .map((sp) => sp.card.oracleId);

  const staxIds = new Set<string>();
  const theftIds = new Set<string>();
  const handDisruptIds = new Set<string>();
  const extraTurnIds = new Set<string>();
  const mldIds = new Set<string>();
  const boardWipeIds = new Set<string>();

  for (const r of basic.capabilityFeatures.roles) {
    if (r.role === "interaction" && r.subRole === "stax-lock") staxIds.add(r.oracleId);
    if (r.role === "interaction" && r.subRole === "board-wipe") boardWipeIds.add(r.oracleId);
    if (r.role === "interaction" && r.subRole === "theft-control") theftIds.add(r.oracleId);
  }
  // H2: Enrich zero-price Rule 0 Play-Experience profile with Module 1 8x56 fineRoles.
  for (const fr of basic.capabilityFeatures.fineRoles ?? []) {
    if (fr.fineRole === "stax" || fr.fineRole === "taxes") staxIds.add(fr.oracleId);
    if (fr.fineRole === "board-wipe") boardWipeIds.add(fr.oracleId);
    if (fr.fineRole === "theft") theftIds.add(fr.oracleId);
    if (fr.fineRole === "hand-disruption") handDisruptIds.add(fr.oracleId);
    if (fr.fineRole === "extra-turns") extraTurnIds.add(fr.oracleId);
    if (fr.fineRole === "mld") mldIds.add(fr.oracleId);
    if (fr.fineRole === "fast-mana") fastManaIdSet.add(fr.oracleId);
  }
  const freeSpellAttrIds = new Set(
    (basic.capabilityFeatures.cardAttributes ?? [])
      .filter((a) => a.attributes.includes("free-alt-cost"))
      .map((a) => a.oracleId),
  );
  for (const fr of basic.capabilityFeatures.fineRoles ?? []) {
    if (
      freeSpellAttrIds.has(fr.oracleId) &&
      (fr.majorCategory === "interaction" ||
        fr.fineRole === "spell-copy" ||
        fr.fineRole === "stack-redirect")
    ) {
      const fact = factByOracle.get(fr.oracleId);
      const isInstantOrFlash = Boolean(
        fact &&
        (fact.faces[0]?.cardTypes.includes("Instant") ||
          fact.keywords.some((k) => k.toLowerCase() === "flash")),
      );
      if (fr.majorCategory === "interaction" || isInstantOrFlash) {
        freeInteractionIdSet.add(fr.oracleId);
      }
    }
  }
  const fastManaIds = [...fastManaIdSet];
  const freeInteractionIds = [...freeInteractionIdSet];
  for (const hit of reviewHandoff.publicSummary.bracketAssessment.hits) {
    if (hit.rule === "extra-turn" || hit.rule === "extra-turn-chaining") {
      for (const id of hit.oracleIds) extraTurnIds.add(id);
    }
    if (hit.rule === "mass-land-denial") {
      for (const id of hit.oracleIds) mldIds.add(id);
    }
  }

  for (const fact of basic.cardFacts) {
    const text = fact.faces.map((f) => f.oracleText).join("\n");
    const nonSoftCounterLines = text
      .split(/\r?\n/)
      .filter((line) => !/\bcounter\s+target\s+(?:[^.\n]{0,40}\s+)?spell\s+unless\b/i.test(line))
      .join("\n");
    // Only specific stax/tax/lock clauses — strictly exclude life-gain prevention ("Players can't gain life", e.g. Sunspine Lynx),
    // self-only attack restrictions ("can't attack its owner", e.g. Alexios), and soft counterspells (e.g. Spell Stutter).
    if (
      /\bopponents? can't (?:cast|search|draw|activate)\b|\bplayers can't (?:cast|search|draw|activate|untap|play)\b|\bunless (?:that player|its controller) pays \{[1-9]\}\b|\b(?:that|the)\s+(?:player|opponent)\s+may\s+pay\s+\{[^}]+\}\.\s+if\s+(?:that|the)\s+(?:player|opponent)\s+doesn['’]t\b|\bwhenever an opponent casts\b[^.\n]*\bunless\b|\bactivated abilities\b[^.\n]*\bcan['’]t be activated\b|\bcosts? (?:at least )?three mana to cast\b|\bno colored mana was spent to cast it,\s*counter\b/i.test(
        nonSoftCounterLines,
      )
    ) {
      staxIds.add(fact.oracleId);
    }
    if (
      /(?<!(?:opponent|player)\s+)\bgain control of target\b|\bexile the top card of (?:that player's|each opponent's|an opponent's) library\b[^.\n]*\b(?:cast|play)\b/i.test(
        text,
      )
    ) {
      theftIds.add(fact.oracleId);
    }
    if (
      /\beach (?:opponent|player) discards\b|\bopponent can't draw more than one card\b|\bif an opponent would draw a card\b/i.test(
        text,
      )
    ) {
      handDisruptIds.add(fact.oracleId);
    }
  }

  const compactComboIds = new Set<string>();
  for (const combo of confirmedCombos) {
    if (combo.isTwoCardCombo) {
      for (const comp of combo.components) compactComboIds.add(comp.oracleId);
    }
  }

  const rawCategories: Array<{
    category: PlayExperienceCategory["category"];
    label: string;
    ids: string[];
  }> = [
    { category: "fast-mana-rocks", label: "Fast Mana & Rituals", ids: fastManaIds },
    {
      category: "free-interaction",
      label: "Free Alternative-Cost Interaction",
      ids: freeInteractionIds,
    },
    { category: "efficient-tutors", label: "Efficient Tutors (MV <= 2)", ids: efficientTutorIds },
    { category: "stax-and-taxes", label: "Stax, Taxes & Cast Locks", ids: [...staxIds] },
    { category: "compact-combos", label: "Active 2-Card Combo Pieces", ids: [...compactComboIds] },
    { category: "extra-turns", label: "Extra Turn Spells", ids: [...extraTurnIds] },
    { category: "mass-land-denial", label: "Mass Land Denial", ids: [...mldIds] },
    { category: "board-wipes", label: "Board Wipes", ids: [...boardWipeIds] },
    {
      category: "hand-disruption-and-discard",
      label: "Hand Disruption / Draw Restrictions",
      ids: [...handDisruptIds],
    },
    { category: "theft-and-clone", label: "Opponent Theft / Control Effects", ids: [...theftIds] },
  ];

  const categories: PlayExperienceCategory[] = rawCategories
    .map((entry) => {
      const validIds = [...new Set(entry.ids)].filter((id) => factByOracle.has(id));
      const cards = resolveMany(validIds, `play-experience:${entry.category}`);
      return {
        category: entry.category,
        label: entry.label,
        count: cards.length,
        cards,
      };
    })
    .filter((c) => c.count > 0);

  const allFlagged = new Set(categories.flatMap((c) => c.cards.map((card) => card.oracleId)));
  // Purely descriptive table-friction index for Rule 0 expectations (NEVER affects R-41 or R-42).
  const weightedFriction =
    fastManaIds.length * 1.1 +
    freeInteractionIds.length * 1.3 +
    efficientTutorIds.length * 1.0 +
    staxIds.size * 1.15 +
    compactComboIds.size * 1.4 +
    extraTurnIds.size * 1.5 +
    mldIds.size * 2.5 +
    handDisruptIds.size * 1.1 +
    boardWipeIds.size * 0.45 +
    theftIds.size * 0.7;

  const overallFrictionTier: PlayExperienceProfile["overallFrictionTier"] =
    weightedFriction >= 28
      ? "Extreme"
      : weightedFriction >= 14
        ? "High"
        : weightedFriction >= 5.5
          ? "Moderate"
          : "Low";

  return playExperienceProfileSchema.parse({
    disclaimer:
      "Descriptive table-friction (Rule 0) profile only; does not alter Heuristic Power or Commander Bracket.",
    overallFrictionTier,
    totalFlaggedCards: allFlagged.size,
    categories,
  });
}

export function buildOpeningHandProfile(params: {
  basic: BasicAnalysisHandoffV7;
  manaBase: ManaBaseDeepDive;
  functionalRoles: FunctionalRoleBreakdown;
  resolve: (oracleId: string, contextLabel: string) => ResolvedCardRef;
}): OpeningHandProfile {
  const { basic, manaBase, functionalRoles, resolve } = params;
  const librarySize = Math.max(
    1,
    basic.snapshot.mainboard.reduce((sum, c) => sum + c.quantity, 0),
  );
  const totalLands = Math.min(librarySize, manaBase.landSummary.totalLandSources);
  const tappedShare = totalLands > 0 ? manaBase.landSummary.alwaysTappedLands / totalLands : 0;

  const pAtLeast2Lands = hypergeometricAtLeast(librarySize, totalLands, 7, 2);
  const pAtLeast5Lands = hypergeometricAtLeast(librarySize, totalLands, 7, 5);
  const zeroToOne = round4(1 - pAtLeast2Lands);
  const fivePlus = round4(pAtLeast5Lands);
  const twoToFour = round4(Math.max(0, pAtLeast2Lands - pAtLeast5Lands));

  const mainOracleSet = new Set(basic.snapshot.mainboard.map((c) => c.oracleId));
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));

  const countInMain = (oracleIds: Iterable<string>): number => {
    let count = 0;
    const seen = new Set<string>();
    for (const id of oracleIds) {
      if (seen.has(id) || !mainOracleSet.has(id)) continue;
      seen.add(id);
      count += factByOracle.get(id)?.quantity ?? 1;
    }
    return Math.min(librarySize, count);
  };

  // Count true ramp / fast mana pieces for opening hands: mana producers, nonland land-search ramp,
  // and cheap (<=2 MV) broad cost reducers — excluding slow 3–4 MV combo engines.
  const trueRampOracleIds = new Set<string>(
    basic.capabilityFeatures.manaProducers.map((p) => p.oracleId),
  );
  for (const pool of basic.staticSearchPools) {
    const srcFact = factByOracle.get(pool.oracleId);
    if (!srcFact || srcFact.faces[0]?.cardTypes.includes("Land")) continue;
    const candidates = (pool.candidateOracleIds ?? [])
      .map((id) => factByOracle.get(id))
      .filter((f): f is NonNullable<typeof f> => Boolean(f));
    if (candidates.length > 0 && candidates.every((c) => c.faces[0]?.cardTypes.includes("Land"))) {
      trueRampOracleIds.add(pool.oracleId);
    }
  }
  for (const cr of basic.capabilityFeatures.costReductions) {
    const crFact = factByOracle.get(cr.oracleId);
    if (crFact && crFact.manaValue <= 2 && cr.matchingOracleIds.length >= 10) {
      trueRampOracleIds.add(cr.oracleId);
    }
  }
  const rampInMain = countInMain(trueRampOracleIds);
  const drawInMain = countInMain(
    functionalRoles.drawAndAdvantage.cards.map((c) => c.card.oracleId),
  );
  const earlyInteractionInMain = countInMain(
    functionalRoles.interaction.cards
      .filter((c) => c.manaValue <= 2 || c.isFreeAltCost)
      .map((c) => c.card.oracleId),
  );
  const flexibleTutorsInMain = countInMain(
    functionalRoles.tutorsAndRecursion.searchPools
      .filter((sp) => sp.isFlexibleTutor)
      .map((sp) => sp.card.oracleId),
  );
  const earlyPlayOracleSet = new Set(
    basic.cardFacts
      .filter(
        (f) =>
          f.zone === "main" &&
          !f.faces[0]?.cardTypes.includes("Land") &&
          (getCurveDisplayCost(f).manaValue <= 2 || isFreeAltCost(f)),
      )
      .map((f) => f.oracleId),
  );
  const earlyPlaysInMain = countInMain(earlyPlayOracleSet);

  // Partition mainboard library into mutually exclusive land-only, early-play-only, and dual (MDFC back land + <=2 MV front spell) sets
  // for exact multivariate hypergeometric 2+ lands AND 1+ early play probability.
  let landOnlyCopies = 0;
  let earlyOnlyCopies = 0;
  let bothLandAndEarlyCopies = 0;
  for (const card of basic.snapshot.mainboard) {
    const faceAnalysis = analyzeCardFaces(card);
    const isLandSource = faceAnalysis.frontIsLand || faceAnalysis.isMdfcBackLand;
    const isEarly = earlyPlayOracleSet.has(card.oracleId);
    if (isLandSource && isEarly) bothLandAndEarlyCopies += card.quantity;
    else if (isLandSource) landOnlyCopies += card.quantity;
    else if (isEarly) earlyOnlyCopies += card.quantity;
  }

  const p2LandsAndEarly = round4(
    hypergeometricTwoGroupsAtLeast(
      librarySize,
      landOnlyCopies,
      earlyOnlyCopies,
      bothLandAndEarlyCopies,
      7,
      2,
      1,
    ),
  );
  const pRamp = round4(hypergeometricAtLeast(librarySize, rampInMain, 7, 1));
  const pDraw = round4(hypergeometricAtLeast(librarySize, drawInMain, 7, 1));
  const pEarlyInt = round4(hypergeometricAtLeast(librarySize, earlyInteractionInMain, 7, 1));
  const pTutor = round4(hypergeometricAtLeast(librarySize, flexibleTutorsInMain, 7, 1));

  const keepableHandProbabilities = [
    {
      metric: "lands-2-to-4",
      label: "2–4 Lands (Balanced Mana Opening)",
      countInLibrary: totalLands,
      raw7CardProbability: twoToFour,
      withFreeMulliganProbability: withFreeMulligan(twoToFour),
    },
    {
      metric: "lands-and-early-play",
      label: "2+ Lands & Early Play (<=2 MV or Free)",
      countInLibrary: earlyPlaysInMain,
      raw7CardProbability: p2LandsAndEarly,
      withFreeMulliganProbability: withFreeMulligan(p2LandsAndEarly),
    },
    {
      metric: "ramp-or-fast-mana",
      label: "At Least 1 Ramp / Fast Mana Piece",
      countInLibrary: rampInMain,
      raw7CardProbability: pRamp,
      withFreeMulliganProbability: withFreeMulligan(pRamp),
    },
    {
      metric: "card-draw-engine",
      label: "At Least 1 Card Draw / Advantage Piece",
      countInLibrary: drawInMain,
      raw7CardProbability: pDraw,
      withFreeMulliganProbability: withFreeMulligan(pDraw),
    },
    {
      metric: "early-interaction",
      label: "At Least 1 Early Interaction (<=2 MV or Free)",
      countInLibrary: earlyInteractionInMain,
      raw7CardProbability: pEarlyInt,
      withFreeMulliganProbability: withFreeMulligan(pEarlyInt),
    },
    {
      metric: "flexible-tutor",
      label: "At Least 1 Flexible Tutor",
      countInLibrary: flexibleTutorsInMain,
      raw7CardProbability: pTutor,
      withFreeMulliganProbability: withFreeMulligan(pTutor),
    },
  ];

  // Expected available mana timeline Turns 1..6 using ManaHorizonPolicy@2 (separating turn number from available mana
  // by accounting for chained ramp, 0-MV rocks, rituals, fast-mana lands, and draw/selection velocity).
  const manaHorizon = computeManaHorizonV2(basic);
  const expectedManaTimeline = [1, 2, 3, 4, 5, 6].map((turn) => {
    const draws = Math.min(librarySize, 7 + turn);
    let expectedLands = 0;
    for (let k = 1; k <= turn; k += 1) {
      expectedLands += hypergeometricAtLeast(librarySize, totalLands, draws, k);
    }
    const effectiveLands = expectedLands * (1 - 0.3 * tappedShare);
    const snap = manaHorizon.turns[turn - 1];
    const expectedTotalMana = snap ? snap.expectedMana : effectiveLands;
    const fastManaBonus = Math.max(0, expectedTotalMana - effectiveLands);
    return {
      turn,
      expectedLands: round2(expectedLands),
      expectedFastManaBonus: round2(fastManaBonus),
      expectedTotalMana: round2(expectedTotalMana),
    };
  });

  // Commander castability windows across Turn 1 through T+2 (including early accelerated turns).
  const manaCardByOracle = new Map(basic.manaAnalysis.cards.map((c) => [c.oracleId, c]));
  const commanderCastTurns = basic.snapshot.commanders.map((cmd) => {
    const row = manaCardByOracle.get(cmd.oracleId);
    const targetTurn = row?.targetTurn ?? Math.max(1, Math.ceil(cmd.manaValue));
    const tl = row?.producerAwareTimeline ?? [];
    const at = (t: number) => {
      if (tl.length === 0) return 0;
      const idx = Math.min(tl.length - 1, Math.max(0, t));
      return round4(tl[idx] ?? 0);
    };
    const maxTurnToShow = Math.min(12, Math.max(targetTurn + 2, 4));
    const byTurn: Array<{ turn: number; probability: number }> = [];
    for (let t = 1; t <= maxTurnToShow; t += 1) {
      byTurn.push({ turn: t, probability: at(t) });
    }
    return {
      card: resolve(cmd.oracleId, "openingHand.commanderCastTurns"),
      manaCost: cmd.faceData[0]?.manaCost ?? cmd.manaCost ?? null,
      targetTurn,
      byTurnMinus1Probability: targetTurn > 1 ? at(targetTurn - 1) : null,
      onCurveProbability: row ? round4(row.producerAwareOnCurve) : at(targetTurn),
      byTurnPlus1Probability: at(targetTurn + 1),
      byTurnPlus2Probability: at(targetTurn + 2),
      byTurn,
    };
  });

  return openingHandProfileSchema.parse({
    librarySize,
    totalLandSources: totalLands,
    landBuckets: { zeroToOne, twoToFour, fivePlus },
    keepableHandProbabilities,
    expectedManaTimeline,
    commanderCastTurns,
  });
}

export function buildVelocityProfile(basic: BasicAnalysisHandoffV7): VelocityProfile {
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const spellRows = basic.manaAnalysis.cards.filter((c) => {
    const fact = factByOracle.get(c.oracleId);
    return fact ? !fact.faces[0]?.cardTypes.includes("Land") : true;
  });

  const totalSpellCopies = Math.max(
    1,
    spellRows.reduce((sum, c) => sum + c.quantity, 0),
  );
  let weightedTurnSum = 0;

  for (const row of spellRows) {
    const fact = factByOracle.get(row.oracleId);
    if (fact && isFreeAltCost(fact)) {
      weightedTurnSum += 1 * row.quantity;
      continue;
    }
    const tl = row.producerAwareTimeline;
    let firstReliableTurn = Math.max(1, row.targetTurn);
    let found = false;
    for (let t = 1; t < tl.length; t += 1) {
      if (tl[t] >= 0.7) {
        firstReliableTurn = t;
        found = true;
        break;
      }
    }
    if (!found) firstReliableTurn = Math.max(row.targetTurn + 1, 7);
    weightedTurnSum += firstReliableTurn * row.quantity;
  }

  const byTurn = [1, 2, 3, 4, 5].map((turn) => {
    let castableSpellCount = 0;
    let probSum = 0;
    for (const row of spellRows) {
      const fact = factByOracle.get(row.oracleId);
      const p = fact && isFreeAltCost(fact) ? 1.0 : (row.producerAwareTimeline[turn] ?? 0);
      probSum += p * row.quantity;
      if (p >= 0.7) castableSpellCount += row.quantity;
    }
    return {
      turn,
      castableSpellCount,
      castableShare: round4(castableSpellCount / totalSpellCopies),
      averageCastProbability: round4(probSum / totalSpellCopies),
    };
  });

  return velocityProfileSchema.parse({
    weightedAverageCastableTurn: round2(weightedTurnSum / totalSpellCopies),
    byTurn,
  });
}

export function buildVulnerabilityProfile(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV4;
  reviewHandoff: ReviewEvaluationHandoff;
  functionalRoles: FunctionalRoleBreakdown;
  confirmedCombos: ReportComboEntry[];
  resolveMany: (oracleIds: readonly string[], contextLabel: string) => ResolvedCardRef[];
}): VulnerabilityProfile {
  const { basic, advanced, reviewHandoff, functionalRoles, confirmedCombos, resolveMany } = params;

  const canonicalAxes = [
    "single-removal",
    "board-wipe",
    "counterspell",
    "graveyard-hate",
    "stax-lock",
    "protection",
  ];
  const coveredSet = new Set(functionalRoles.interaction.coveredAxes);
  const missingInteractionAxes = canonicalAxes.filter((axis) => !coveredSet.has(axis));

  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));

  // 1. Graveyard Hate exposure — measure actual graveyard CONSUMERS & PAYOFFS (recursion, reanimation,
  // escape/delve/threshold/delirium/dredge, graveyard-dependent combos), NOT looting/discard/rummage suppliers.
  const gyConsumerIds = new Set<string>();
  for (const rel of advanced.mechanisms.relations) {
    if (
      rel.family === "zone-supply" ||
      rel.family === "copy-recovery" ||
      rel.family === "shared-graveyard-card"
    ) {
      // Only add the consumer (`to`), NOT the loot/discard supplier (`from`)!
      gyConsumerIds.add(rel.to.oracleId);
    }
  }
  for (const rec of functionalRoles.tutorsAndRecursion.recursionCards) {
    const f = factByOracle.get(rec.card.oracleId);
    const txt = f ? f.faces.map((fc) => fc.oracleText ?? "").join("\n") : "";
    if (/\bgraveyard\b/i.test(txt)) {
      gyConsumerIds.add(rec.card.oracleId);
    }
  }
  for (const fr of basic.capabilityFeatures.fineRoles ?? []) {
    if (
      fr.fineRole === "reanimator" ||
      fr.fineRole === "graveyard-recursion" ||
      fr.fineRole === "spell-recursion"
    ) {
      gyConsumerIds.add(fr.oracleId);
    }
  }
  for (const fact of basic.cardFacts) {
    const txt = fact.faces.map((fc) => fc.oracleText ?? "").join("\n");
    if (
      /\b(?:escape\s*[—–-]|delve\b|dredge\s+\d+|threshold\s*[—–-]|delirium\s*[—–-]|undergrowth\s*[—–-]|retrace\b|unearth\s+\{|embalm\s+\{|eternalize\s+\{|encore\s+\{|disturb\s+\{|for\s+each\s+[^.\n]*cards?\s+in\s+your\s+graveyard)\b/i.test(
        txt,
      )
    ) {
      gyConsumerIds.add(fact.oracleId);
    }
  }
  const gyComboCount = confirmedCombos.filter((c) => {
    const mentionsGy = [...c.prerequisites, ...c.steps].some((s) =>
      /\bgraveyard\b|\bescape\b|\breanimate\b/i.test(s),
    );
    if (!mentionsGy) return false;
    // Do not penalize exile-loop combos (e.g. Food Chain + Squee, the Immortal) whose piece can be cast
    // from exile and only mentions "graveyard" as an optional alternate starting zone.
    const runsFromExileInsteadOfGy =
      c.components.some((comp) => {
        const compText =
          factByOracle
            .get(comp.oracleId)
            ?.faces.map((f) => f.oracleText ?? "")
            .join("\n") ?? "";
        return /\bcast\s+[^.\n]*\bfrom\s+your\s+graveyard\s+or\s+from\s+exile\b/i.test(compText);
      }) &&
      [...c.steps].some((s) => /\bexile\b/i.test(s)) &&
      ![...c.steps].some((s) =>
        /\breturn\s+[^.\n]*\bfrom\s+your\s+graveyard\b|\bescape\b|\breanimate\b/i.test(s),
      );
    return !runsFromExileInsteadOfGy;
  }).length;
  const gyScore = gyConsumerIds.size * 1.5 + gyComboCount * 4;
  const gyRating: VulnerabilityAxis["rating"] =
    gyComboCount === 0 && gyConsumerIds.size <= 2
      ? "Low"
      : gyScore >= 18
        ? "Severe"
        : gyScore >= 10.5
          ? "High"
          : gyScore >= 4.5
            ? "Moderate"
            : "Low";

  // 2. Commander Removal exposure
  const cmdFrag = reviewHandoff.internal.jointFeasibility.commanderFragilityOverall;
  const cmdRequiredPaths = reviewHandoff.publicSummary.finalPlan.paths.filter(
    (p) => p.commanderDependence === "required",
  ).length;
  const cmdRating: VulnerabilityAxis["rating"] =
    cmdFrag >= 0.6
      ? "Severe"
      : cmdFrag >= 0.35
        ? "High"
        : cmdFrag >= 0.15 || cmdRequiredPaths >= 2
          ? "Moderate"
          : "Low";
  const cmdIds = basic.snapshot.commanders.map((c) => c.oracleId);

  // 3. Artifact / Enchantment Hate exposure
  const artEnchIds: string[] = [];
  for (const fact of basic.cardFacts) {
    const types = fact.faces[0]?.cardTypes ?? [];
    if (!types.includes("Land") && (types.includes("Artifact") || types.includes("Enchantment"))) {
      artEnchIds.push(fact.oracleId);
    }
  }
  const artEnchRating: VulnerabilityAxis["rating"] =
    artEnchIds.length >= 30
      ? "Severe"
      : artEnchIds.length >= 20
        ? "High"
        : artEnchIds.length >= 12
          ? "Moderate"
          : "Low";

  // 4. Stack / Rule-of-Law Stax exposure (multi-spell storm/combo/low-MV velocity).
  // Strictly exclude Prowess-only combat triggers and opponent-casting counterspells (e.g. Tibalt's Trickery),
  // and only treat combos that actually cast multiple spells in one turn as Rule-of-Law bottlenecks.
  const f = reviewHandoff.internal.featureVector.features;
  const reachability = reviewHandoff.internal.jointFeasibility.deckWinLineReachability;
  const isProwessOnlyCastTriggerCard = (oracleId: string): boolean => {
    const fact = factByOracle.get(oracleId);
    if (!fact) return false;
    const txt = fact.faces.map((fc) => fc.oracleText ?? "").join("\n");
    const hasProwess =
      fact.keywords.some((k) => k.toLowerCase() === "prowess") || /\bprowess\b/i.test(txt);
    if (!hasProwess) return false;
    const hasNonProwessCastTrigger = /\bwhenever\s+you\s+cast\b/i.test(
      txt.replace(/\([^()]*\)/g, " "),
    );
    return !hasNonProwessCastTrigger;
  };
  const isMultiSpellCombo = (combo: ReportComboEntry): boolean => {
    const combined = [...combo.steps, ...combo.results].join(" ");
    if (
      /\bstorm\b|\binfinite\s+cast|\bcast\s+[^.\n]*\bfrom\s+(?:your\s+graveyard|exile|top\s+of\s+your\s+library)\b/i.test(
        combined,
      )
    ) {
      return true;
    }
    const instantSorceryCount = combo.components.filter((c) => {
      const ft = factByOracle.get(c.oracleId)?.faces[0]?.cardTypes ?? [];
      return ft.includes("Instant") || ft.includes("Sorcery");
    }).length;
    return instantSorceryCount >= 2;
  };
  const multiSpellCombos = confirmedCombos.filter(isMultiSpellCombo);
  const verifiedMultiSpellComboCount = multiSpellCombos.length;

  const multiSpellCards = new Set<string>();
  for (const combo of multiSpellCombos) {
    for (const c of combo.components) multiSpellCards.add(c.oracleId);
  }
  if (multiSpellCards.size < 4 && verifiedMultiSpellComboCount > 0 && reachability) {
    for (const id of reachability.sharedBottleneckOracleIds) multiSpellCards.add(id);
  }
  for (const grp of advanced.mechanisms.equivalenceGroups) {
    if (
      grp.polarity === "synergy" &&
      grp.family === "cast-trigger" &&
      grp.relationCount >= 10 &&
      !isProwessOnlyCastTriggerCard(grp.to.oracleId)
    ) {
      multiSpellCards.add(grp.to.oracleId);
    }
  }
  // Multi-spell chaining engines (Ripple / Cascade / Discover / Storm / Self-free-cast / Graveyard-recast / Spell-copy engines)
  // Strictly excludes opponent-casting counterspells (e.g. Tibalt's Trickery) and once-per-turn triggers (e.g. Planetarium of Wan Shi Tong).
  let spellChainEngineCount = 0;
  for (const fact of basic.cardFacts) {
    const txt = fact.faces.map((fc) => fc.oracleText ?? "").join("\n");
    const oppCastsWithoutPaying =
      /\b(?:its\s+controller|that\s+player|an\s+opponent)\s+(?:may\s+)?cast(?:s)?\s+(?:it|that\s+card)\s+without\s+paying\b/i.test(
        txt,
      ) && !/\byou\s+may\s+cast\b/i.test(txt);
    if (oppCastsWithoutPaying) continue;
    const isOncePerTurnCapped =
      /\b(?:triggers?\s+only\s+once\s+each\s+turn|only\s+once\s+each\s+turn|for\s+the\s+first\s+time\s+each\s+turn)\b/i.test(
        txt,
      );
    if (isOncePerTurnCapped) continue;
    if (
      /\b(?:ripple|cascade|discover\s+\d+|storm)\b|\byou\s+may\s+cast\s+(?:the\s+copies?|copies\s+of|that\s+card|it|spells?\s+from)\b[^.\n]*\bwithout\s+paying\b|\byou\s+may\s+cast\s+a\s+card\s+with\s+the\s+same\s+name\b|\bgain(?:s)?\s+(?:escape|flashback)\b|\bexile\s+the\s+top\s+(?:two|three)\s+cards?\s+of\s+your\s+library\b[^.\n]*\byou\s+may\s+play\b/i.test(
        txt,
      )
    ) {
      spellChainEngineCount += 1;
      multiSpellCards.add(fact.oracleId);
    }
  }
  if (multiSpellCards.size < 6) {
    for (const fr of basic.capabilityFeatures.fineRoles ?? []) {
      if (
        fr.fineRole === "ritual-burst" ||
        fr.fineRole === "spell-copy" ||
        fr.fineRole === "cost-reduction" ||
        fr.fineRole === "cantrip" ||
        fr.fineRole === "extra-turns"
      ) {
        multiSpellCards.add(fr.oracleId);
      }
      if (multiSpellCards.size >= 8) break;
    }
  }
  const nonProwessCastTrigCount = advanced.mechanisms.relations.filter(
    (r) => r.family === "cast-trigger" && !isProwessOnlyCastTriggerCard(r.to.oracleId),
  ).length;
  const rolScore =
    (f.earlySpellDensity >= 0.62 ? 4 : f.earlySpellDensity >= 0.55 ? 2 : 0) +
    (verifiedMultiSpellComboCount >= 2 ? 4 : verifiedMultiSpellComboCount * 2) +
    (nonProwessCastTrigCount >= 120 ? 3 : nonProwessCastTrigCount >= 40 ? 2 : 0) +
    (spellChainEngineCount >= 4 ? 3 : spellChainEngineCount >= 2 ? 2 : 0);
  const rolRating: VulnerabilityAxis["rating"] =
    rolScore >= 9 ? "Severe" : rolScore >= 6 ? "High" : rolScore >= 3 ? "Moderate" : "Low";

  // 5. Board Wipes exposure (creature & planeswalker permanent density + creature-token-generating spells)
  const boardPermIds: string[] = [];
  let boardBodyCopies = 0;
  let tokenBodySpellCopies = 0;
  for (const fact of basic.cardFacts) {
    const types = fact.faces[0]?.cardTypes ?? [];
    if (types.includes("Creature") || types.includes("Planeswalker")) {
      boardPermIds.push(fact.oracleId);
      boardBodyCopies += fact.quantity;
    } else if (!types.includes("Land")) {
      const text = fact.faces.map((fc) => fc.oracleText ?? "").join(" ");
      if (
        /\bcreate(?:s)?\s+(?:a|an|one|two|three|four|x|\d+)\s+[^.\n]*?\bcreature\s+tokens?\b/i.test(
          text,
        )
      ) {
        boardPermIds.push(fact.oracleId);
        boardBodyCopies += fact.quantity;
        tokenBodySpellCopies += fact.quantity;
      }
    }
  }
  const wipeRating: VulnerabilityAxis["rating"] =
    boardBodyCopies >= 34
      ? "Severe"
      : boardBodyCopies >= 24
        ? "High"
        : boardBodyCopies >= 15
          ? "Moderate"
          : "Low";

  const hateAxes: VulnerabilityAxis[] = [
    {
      axis: "graveyard-hate",
      label: "Graveyard Hate (Rest in Peace / Leyline of the Void)",
      rating: gyRating,
      rationale: `${gyConsumerIds.size} card(s) rely on graveyard recursion/payoffs${gyComboCount > 0 ? ` and ${gyComboCount} active combo route(s) require the graveyard` : ""}.`,
      keyExposedCards: resolveMany([...gyConsumerIds], "vuln:gy").slice(0, 8),
    },
    {
      axis: "commander-removal",
      label: "Repeated Commander Removal & Tax",
      rating: cmdRating,
      rationale: `Overall commander recast fragility is ${(cmdFrag * 100).toFixed(1)}% with ${cmdRequiredPaths} commander-required plan path(s).`,
      keyExposedCards: resolveMany(cmdIds, "vuln:cmd"),
    },
    {
      axis: "artifact-enchantment-hate",
      label: "Mass Artifact / Enchantment Removal (Farewell / Collector Ouphe)",
      rating: artEnchRating,
      rationale: `${artEnchIds.length} nonland artifact/enchantment permanent(s) carry core engine or ramp density.`,
      keyExposedCards: resolveMany(artEnchIds, "vuln:art-ench").slice(0, 8),
    },
    {
      axis: "stack-and-rule-of-law",
      label: "Rule of Law / Stack Tax Effects",
      rating: rolRating,
      rationale: `${(f.earlySpellDensity * 100).toFixed(0)}% early spell density, ${verifiedMultiSpellComboCount} multi-spell combo route(s) (${confirmedCombos.length} total active), and ${nonProwessCastTrigCount} non-prowess cast-trigger synergies.`,
      keyExposedCards: resolveMany([...multiSpellCards], "vuln:rol").slice(0, 8),
    },
    {
      axis: "board-wipes",
      label: "Creature / Planeswalker Board Wipes",
      rating: wipeRating,
      rationale: `${boardBodyCopies} battlefield body source(s) (${boardBodyCopies - tokenBodySpellCopies} creature/planeswalker permanent(s)${tokenBodySpellCopies > 0 ? ` + ${tokenBodySpellCopies} token-generating spell copy/copies` : ""}) represent primary board presence.`,
      keyExposedCards: resolveMany(boardPermIds, "vuln:wipes").slice(0, 8),
    },
  ];

  const highRiskAxes = hateAxes
    .filter((a) => a.rating === "Severe" || a.rating === "High")
    .map((a) => a.label.split(" (")[0]);
  const overallExposureSummary =
    highRiskAxes.length > 0
      ? `Primary matchup sensitivities: ${highRiskAxes.join(", ")}.${missingInteractionAxes.length > 0 ? ` Missing interaction axes: ${missingInteractionAxes.join(", ")}.` : ""}`
      : `Balanced structural resilience across major hate axes.${missingInteractionAxes.length > 0 ? ` Missing interaction axes: ${missingInteractionAxes.join(", ")}.` : ""}`;

  return vulnerabilityProfileSchema.parse({
    overallExposureSummary,
    missingInteractionAxes,
    hateAxes,
  });
}

export function buildCardDirectoryAndHighlights(params: {
  basic: BasicAnalysisHandoffV7;
  advanced: AdvancedAnalysisHandoffV4;
  reviewHandoff: ReviewEvaluationHandoff;
  manaBase: ManaBaseDeepDive;
  functionalRoles: FunctionalRoleBreakdown;
  confirmedCombos: ReportComboEntry[];
  synergyThemes: ReportSynergyTheme[];
  playExperience: PlayExperienceProfile;
  vulnerability: VulnerabilityProfile;
  bracketAssessment: PlayerAnalysisReportV2["assessments"]["bracket"];
  resolve: (oracleId: string, contextLabel: string) => ResolvedCardRef;
}): {
  cardDirectory: CardDirectoryEntry[];
  highlightGroups: ReportHighlightGroup[];
} {
  const {
    basic,
    advanced,
    reviewHandoff,
    manaBase,
    functionalRoles,
    confirmedCombos,
    synergyThemes,
    playExperience,
    vulnerability,
    bracketAssessment,
    resolve,
  } = params;

  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));
  const manaCardByOracle = new Map(basic.manaAnalysis.cards.map((c) => [c.oracleId, c]));

  const rolesByOracle = new Map<string, Set<CardDirectoryEntry["roles"][number]>>();
  const subRolesByOracle = new Map<
    string,
    Set<CardDirectoryEntry["interactionSubRoles"][number]>
  >();
  const repeatableDrawOracles = new Set<string>();
  const repeatableSelectionOracles = new Set<string>();
  const INTERACTION_SUBROLES = new Set<string>([
    "single-removal",
    "board-wipe",
    "counterspell",
    "graveyard-hate",
    "stax-lock",
    "protection",
    "theft-control",
  ]);
  const fineRolesByOracle = new Map<string, Set<string>>();
  const pureTopdeckOnlyOracles = new Set<string>();
  const realHandDrawOracles = new Set<string>();
  const opponentDrivenDrawOracles = new Set<string>();
  for (const fr of basic.capabilityFeatures.fineRoles ?? []) {
    const fSet = fineRolesByOracle.get(fr.oracleId) ?? new Set<string>();
    fSet.add(fr.fineRole);
    fineRolesByOracle.set(fr.oracleId, fSet);
    if (fr.majorCategory === "draw-selection") {
      if (fr.structuralTraits?.drawQuality === "pure-topdeck-selection") {
        pureTopdeckOnlyOracles.add(fr.oracleId);
      } else {
        realHandDrawOracles.add(fr.oracleId);
        if (fr.structuralTraits?.agency === "opponent-driven" && fr.repeatable) {
          opponentDrivenDrawOracles.add(fr.oracleId);
        }
      }
    }
  }
  for (const oid of realHandDrawOracles) pureTopdeckOnlyOracles.delete(oid);

  for (const r of basic.capabilityFeatures.roles) {
    const rSet = rolesByOracle.get(r.oracleId) ?? new Set();
    rSet.add(r.role);
    rolesByOracle.set(r.oracleId, rSet);
    if (r.role === "draw-selection" && r.repeatable) {
      if (r.subRole === "card-advantage" && !pureTopdeckOnlyOracles.has(r.oracleId)) {
        repeatableDrawOracles.add(r.oracleId);
      } else {
        repeatableSelectionOracles.add(r.oracleId);
      }
    }
    if (r.role === "interaction" && r.subRole && INTERACTION_SUBROLES.has(r.subRole)) {
      const sSet = subRolesByOracle.get(r.oracleId) ?? new Set();
      sSet.add(r.subRole as CardDirectoryEntry["interactionSubRoles"][number]);
      subRolesByOracle.set(r.oracleId, sSet);
    }
  }
  for (const oid of opponentDrivenDrawOracles) repeatableDrawOracles.add(oid);

  const bracketFlagsByOracle = new Map<string, Set<CardDirectoryEntry["bracketFlags"][number]>>();
  const addFlag = (oid: string, flag: CardDirectoryEntry["bracketFlags"][number]) => {
    const set = bracketFlagsByOracle.get(oid) ?? new Set();
    set.add(flag);
    bracketFlagsByOracle.set(oid, set);
  };
  for (const hit of reviewHandoff.publicSummary.bracketAssessment.hits) {
    if (hit.rule === "game-changers-1-to-3" || hit.rule === "game-changers-4-plus") {
      for (const id of hit.oracleIds) addFlag(id, "game-changer");
    } else if (hit.rule === "extra-turn" || hit.rule === "extra-turn-chaining") {
      for (const id of hit.oracleIds) addFlag(id, "extra-turn");
    } else if (hit.rule === "mass-land-denial") {
      for (const id of hit.oracleIds) addFlag(id, "mass-land-denial");
    } else if (
      hit.rule === "two-card-combo-early" ||
      hit.rule === "two-card-combo-late" ||
      hit.rule === "two-card-combo-window-unquantified" ||
      hit.rule === "two-card-combo-setup-early"
    ) {
      for (const id of hit.oracleIds) addFlag(id, "active-two-card-combo");
    }
  }

  const comboCountByOracle = new Map<string, number>();
  for (const combo of confirmedCombos) {
    for (const c of combo.components) {
      comboCountByOracle.set(c.oracleId, (comboCountByOracle.get(c.oracleId) ?? 0) + 1);
    }
  }

  const synergyCountByOracle = new Map<string, number>();
  for (const rel of advanced.mechanisms.relations) {
    if (rel.polarity !== "synergy") continue;
    synergyCountByOracle.set(
      rel.from.oracleId,
      (synergyCountByOracle.get(rel.from.oracleId) ?? 0) + 1,
    );
    synergyCountByOracle.set(rel.to.oracleId, (synergyCountByOracle.get(rel.to.oracleId) ?? 0) + 1);
  }

  const topHubSet = new Set(synergyThemes.slice(0, 6).map((t) => t.target.oracleId));
  const fastManaSet = new Set(manaBase.accelerationProfile.fastManaCards.map((c) => c.oracleId));
  const flexibleTutorSet = new Set(
    functionalRoles.tutorsAndRecursion.searchPools
      .filter((s) => s.isFlexibleTutor)
      .map((s) => s.card.oracleId),
  );
  const closerSet = new Set(functionalRoles.decisiveNonComboClosers.map((c) => c.card.oracleId));
  const anchorByOracle = new Map((advanced.mechanisms.anchors ?? []).map((a) => [a.oracleId, a]));
  const multiplierSet = new Set<string>();
  for (const rel of advanced.mechanisms.relations) {
    if (
      rel.polarity === "synergy" &&
      (rel.family === "multiplier-synergy" || rel.family === "trigger-or-activation-multiplier")
    ) {
      multiplierSet.add(rel.from.oracleId);
    }
  }
  for (const anchor of advanced.mechanisms.anchors ?? []) {
    if (anchor.anchorRole === "engine-multiplier") multiplierSet.add(anchor.oracleId);
  }

  const cardDirectory: CardDirectoryEntry[] = [
    ...basic.snapshot.commanders,
    ...basic.snapshot.mainboard,
  ]
    .map((card) => {
      const fact = factByOracle.get(card.oracleId);
      const frontType = card.faceData[0]?.typeLine ?? card.typeLine;
      const isLand = /\bLand\b/.test(frontType.split("—")[0]);
      const isAlwaysTappedLand = isAlwaysTappedLandCard(card);
      const freeAlt = Boolean(fact && isFreeAltCost(fact));
      const roles = [...(rolesByOracle.get(card.oracleId) ?? [])].sort();
      const fineRoles = [...(fineRolesByOracle.get(card.oracleId) ?? [])].sort();
      const subRoles = [...(subRolesByOracle.get(card.oracleId) ?? [])].sort();
      const flags = [...(bracketFlagsByOracle.get(card.oracleId) ?? [])].sort();
      const manaRow = manaCardByOracle.get(card.oracleId);
      const colors = COLOR_ORDER.filter((c) => card.colorIdentity.includes(c));
      const displayCost = !isLand ? getCurveDisplayCost(fact ?? card) : null;
      const formattedDisplayManaCost = displayCost
        ? displayCost.impendingCost && displayCost.manaCost
          ? `${displayCost.manaCost} (Imp. ${displayCost.impendingCost})`
          : displayCost.manaCost
        : (card.faceData[0]?.manaCost ?? card.manaCost ?? null);

      const tags: string[] = [];
      if (card.zone === "command") tags.push("Commander");
      if (flags.includes("game-changer")) tags.push("Game Changer");
      if (flags.includes("active-two-card-combo")) tags.push("2-Card Combo");
      if (closerSet.has(card.oracleId)) tags.push("Win Closer");
      if (multiplierSet.has(card.oracleId)) tags.push("Theme Multiplier");
      else if (anchorByOracle.has(card.oracleId)) tags.push("Core Synergy Anchor");
      if (!isLand && card.quantity >= 4) tags.push("Core Multi-Copy Engine");
      if (fastManaSet.has(card.oracleId)) tags.push("Fast Mana");
      if (flexibleTutorSet.has(card.oracleId)) tags.push("Flexible Tutor");
      if (repeatableDrawOracles.has(card.oracleId)) tags.push("Repeatable Draw");
      else if (
        repeatableSelectionOracles.has(card.oracleId) ||
        pureTopdeckOnlyOracles.has(card.oracleId)
      ) {
        tags.push("Topdeck Selection");
      }
      if (freeAlt) tags.push("Free Alt-Cost");
      if (manaRow?.situationalCost) tags.push("Situational Cost");
      if (topHubSet.has(card.oracleId) && !tags.includes("Core Synergy Anchor"))
        tags.push("Core Synergy Hub");
      if (isAlwaysTappedLand) tags.push("Always-Tapped Land");

      const sit = manaRow?.situationalCost;
      const bestScenario =
        sit && sit.examples.length > 0 ? sit.examples[sit.examples.length - 1] : null;
      const situationalCostNote =
        sit && bestScenario
          ? `Printed MV ${sit.printedManaValue}; ${sit.ruleSnippet} (${sit.scope === "all-players" ? "all players" : sit.scope === "controller" ? "your board/GY" : "opponents"}); floor ${bestScenario.effectiveManaCostLabel} (${(bestScenario.producerAwareProbability * 100).toFixed(0)}% at T${bestScenario.targetTurn})`
          : null;

      return cardDirectoryEntrySchema.parse({
        card: resolve(card.oracleId, "cardDirectory"),
        zone: card.zone,
        quantity: card.quantity,
        manaCost: formattedDisplayManaCost,
        manaValue: displayCost ? displayCost.manaValue : (fact?.manaValue ?? card.manaValue),
        typeLine: card.typeLine,
        colorIdentity: colors,
        isLand,
        isAlwaysTappedLand,
        isFreeAltCost: freeAlt,
        roles,
        ...(fineRoles.length > 0 ? { fineRoles } : {}),
        interactionSubRoles: subRoles,
        bracketFlags: flags,
        confirmedComboCount: comboCountByOracle.get(card.oracleId) ?? 0,
        synergyConnectionCount: synergyCountByOracle.get(card.oracleId) ?? 0,
        onCurveCastability: !isLand && manaRow ? round4(manaRow.producerAwareOnCurve) : null,
        ...(situationalCostNote ? { situationalCostNote } : {}),
        categoryTags: tags,
      });
    })
    .sort(
      (a, b) =>
        a.zone.localeCompare(b.zone) ||
        a.manaValue - b.manaValue ||
        a.card.name.localeCompare(b.card.name),
    );

  // Build interactive highlight groups for Workbench hover/focus decklist highlighting.
  const highlightGroups: ReportHighlightGroup[] = [];
  const pushGroup = (
    groupId: string,
    section: ReportHighlightGroup["section"],
    label: string,
    description: string,
    ids: readonly string[],
  ) => {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return;
    highlightGroups.push(
      reportHighlightGroupSchema.parse({ groupId, section, label, description, oracleIds: unique }),
    );
  };

  pushGroup(
    "role:draw",
    "roles",
    "Card Draw & Advantage",
    "All deck cards providing draw or card selection.",
    functionalRoles.drawAndAdvantage.cards.map((c) => c.card.oracleId),
  );
  pushGroup(
    "role:ramp",
    "roles",
    "Mana Acceleration",
    "Ramp, fast mana rocks, rituals, and cost reducers.",
    functionalRoles.manaAcceleration.cards.map((c) => c.card.oracleId),
  );
  pushGroup(
    "role:interaction",
    "roles",
    "Interaction Suite",
    "All removal, counterspells, stax, and protection.",
    functionalRoles.interaction.cards.map((c) => c.card.oracleId),
  );
  for (const sub of functionalRoles.interaction.bySubRole) {
    pushGroup(
      `role:interaction:${sub.subRole}`,
      "roles",
      `Interaction: ${sub.subRole}`,
      `${sub.count} card(s) covering ${sub.subRole}.`,
      sub.cards.map((c) => c.oracleId),
    );
  }
  pushGroup(
    "role:flexible-tutors",
    "roles",
    "Flexible Tutors",
    "Nonland or utility-land library search cards.",
    functionalRoles.tutorsAndRecursion.searchPools
      .filter((s) => s.isFlexibleTutor)
      .map((s) => s.card.oracleId),
  );
  pushGroup(
    "role:recursion",
    "roles",
    "Graveyard / Exile Recursion",
    "Cards returning or re-casting resources from graveyard/exile.",
    functionalRoles.tutorsAndRecursion.recursionCards.map((c) => c.card.oracleId),
  );

  pushGroup(
    "mana:fast-mana",
    "mana",
    "Fast Mana & Rituals",
    "Mana-positive immediate spells, rituals, 1-MV dorks, and fast mana lands.",
    manaBase.accelerationProfile.fastManaCards.map((c) => c.oracleId),
  );
  pushGroup(
    "mana:always-tapped",
    "mana",
    "Always-Tapped Lands",
    "Lands that unconditionally enter tapped.",
    manaBase.landSummary.alwaysTappedLandCards.map((c) => c.oracleId),
  );
  pushGroup(
    "mana:bottlenecks",
    "mana",
    "Castability Bottlenecks",
    "Spells with the lowest on-curve producer-aware castability.",
    manaBase.castabilityBottlenecks.map((c) => c.card.oracleId),
  );
  pushGroup(
    "mana:free-spells",
    "mana",
    "Free Alternative-Cost Spells",
    "Spells castable without paying their mana cost.",
    manaBase.freeAlternativeCostSpells.map((c) => c.oracleId),
  );

  pushGroup(
    "bracket:game-changers",
    "bracket",
    "Official Game Changers",
    "Cards on the official Commander Game Changers list.",
    bracketAssessment.gameChangerCards.map((c) => c.oracleId),
  );
  for (const combo of confirmedCombos) {
    pushGroup(
      `combo:${combo.routeId}`,
      "combos",
      `Combo: ${combo.components.map((c) => c.name).join(" + ")}`,
      `${combo.feasibilityStatus} combo route (${combo.results.slice(0, 2).join(", ") || "combo output"}).`,
      combo.components.map((c) => c.oracleId),
    );
  }
  for (const theme of synergyThemes.slice(0, 8)) {
    pushGroup(
      `synergy:${theme.target.oracleId}:${theme.family}`,
      "synergy",
      `Synergy Hub: ${theme.target.name} (${theme.family})`,
      `${theme.activeSupportCount} active support relation(s).`,
      [theme.target.oracleId, ...theme.sampleMembers.map((m) => m.oracleId)],
    );
  }
  for (const cat of playExperience.categories) {
    pushGroup(
      `play-exp:${cat.category}`,
      "play-experience",
      cat.label,
      "Descriptive Rule 0 play-experience category.",
      cat.cards.map((c) => c.oracleId),
    );
  }
  for (const axis of vulnerability.hateAxes) {
    if (axis.rating === "High" || axis.rating === "Severe") {
      pushGroup(
        `vuln:${axis.axis}`,
        "vulnerability",
        `Exposed to ${axis.label.split(" (")[0]}`,
        axis.rationale,
        axis.keyExposedCards.map((c) => c.oracleId),
      );
    }
  }

  return { cardDirectory, highlightGroups };
}
