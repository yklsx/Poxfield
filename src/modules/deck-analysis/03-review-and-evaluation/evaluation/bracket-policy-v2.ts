import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { readinessValueEvaluationSchema } from "../feasibility/readiness-value-contracts";
import type { CommanderBracketPolicySnapshot, NodeManifest } from "@/lib/workflow/contracts";
import type { RoleAwareBasicHandoff as BasicAnalysisHandoffV7 } from "../../01-basic-analysis/basic-v2";
import {
  classifyFastManaLand,
  getCurveDisplayCost,
  isTrueFastManaProducer,
} from "../../01-basic-analysis/mana-v2";
import { isFreeAlternativeCostCard } from "./feature-aggregate-v2";
import {
  bracketAssessmentV2Schema,
  type BracketAssessmentV2,
  type BracketRulePolicyV2,
  type DeckFeatureVectorV2,
  type FinalLedgerV2,
  type JointFeasibilityReport,
  type PlayerIntentDeclaration,
} from "../contracts";

export const BRACKET_READINESS_EVIDENCE_POLICY = {
  version: "BracketReadinessEvidencePolicy@1",
  executionClock: "not-established-by-conditional-setup",
  tempoReference: "accepted-winning-route-source-frame-only",
  catalogFloor: "preserve-approved-tags",
  unknownTiming: "retain-minimum-without-early-or-late-assertion",
} as const;

export const R42_BRACKET_V2_VERSION = "2.3.0";

export const R42_BRACKET_V2_MANIFEST: NodeManifest = {
  nodeId: "R-42",
  version: R42_BRACKET_V2_VERSION,
  kind: "deterministic",
  responsibility:
    "Assess official Commander Bracket rule floor AND independent gameplay-performance recommended Bracket from frozen Game Changers, verified combos + turn windows, extra turns, MLD, objective gameplay features, and optional explicit PlayerIntent — strictly independent from R-41 power scores.",
  inputSchema:
    "BasicAnalysisHandoff@7 + FinalLedgerV2@1 + JointFeasibilityReport@1 + DeckFeatureVector@2 + BracketRulePolicy@2 + CommanderBracketPolicySnapshot@1",
  outputSchema: "BracketAssessmentV2@1",
  dependencies: ["M3-INPUT", "A-32", "D-14", "R-40"],
  cachePolicy:
    "snapshot-hash + ledger-hash + feature-vector-hash + bracket-policy-snapshot + player-intent + node-version",
  timeoutMs: 10_000,
  failurePolicy: "abort-workflow",
  owner: "review-and-evaluation",
};

function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

function stripReminderText(text: string): string {
  let result = text;
  let prev = "";
  while (result !== prev) {
    prev = result;
    result = result.replace(/\([^()]*\)/g, " ");
  }
  return result;
}

const BRACKET_ELIGIBLE_COMBO_OUTLETS = new Set([
  "game-end",
  "sustained-restriction",
  "repeatable-resource",
]);

/**
 * Independent Commander Bracket evaluation.
 * Notice: deliberately takes NO PowerEstimateV2 input so Bracket can never be inferred from power score.
 */
export function assessBracketV2(
  basic: BasicAnalysisHandoffV7,
  ledger: FinalLedgerV2,
  feasibility: JointFeasibilityReport,
  policy: BracketRulePolicyV2,
  bracketSnapshot: CommanderBracketPolicySnapshot,
  playerIntent: PlayerIntentDeclaration | null,
  featureVector?: DeckFeatureVectorV2 | null,
  conditionalReadiness = false,
): BracketAssessmentV2 {
  if (policy.policySnapshotId !== bracketSnapshot.snapshotId) {
    throw new Error(
      `R-42@2.1.0 policySnapshotId mismatch: policy=${policy.policySnapshotId}, snapshot=${bracketSnapshot.snapshotId}.`,
    );
  }

  if (conditionalReadiness && !featureVector?.readinessConsumption)
    throw new Error("Bracket readiness requires its explicit source receipt");
  const readiness = conditionalReadiness
    ? readinessValueEvaluationSchema.parse(featureVector?.readinessConsumption)
    : null;
  if (
    readiness &&
    (readiness.source.snapshotHash !== basic.snapshot.contentHash ||
      readiness.source.ledgerHash !== hash(ledger))
  )
    throw new Error("Bracket readiness ledger/source binding mismatch");
  if (
    readiness?.routes.some(
      (route) =>
        route.verdict === "accepted" &&
        !ledger.comboStatuses.some(
          (status) => status.routeId === route.routeId && status.finalVerdict === "accepted",
        ),
    )
  )
    throw new Error("Bracket readiness and accepted ledger disagree");
  const hits: BracketAssessmentV2["hits"] = [];
  const factByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f]));

  // 1. Official Game Changers check against frozen snapshot (match both full name and DFC/MDFC front face name,
  // e.g. "Tergrid, God of Fright // Tergrid's Lantern" vs snapshot entry "Tergrid, God of Fright").
  const gcNames = new Set(bracketSnapshot.gameChangers.map(normalizeName));
  const gcCards = basic.cardFacts.filter((card) => {
    if (gcNames.has(normalizeName(card.name))) return true;
    const frontName = card.faces[0]?.name;
    return Boolean(frontName && gcNames.has(normalizeName(frontName)));
  });
  const gameChangerCount = gcCards.reduce((sum, c) => sum + c.quantity, 0);
  const gameChangerOracleIds = [...new Set(gcCards.map((c) => c.oracleId))].sort((a, b) =>
    a.localeCompare(b),
  );

  const isDec2026Policy =
    policy.minimumBrackets.sevenOrMoreGameChangers !== undefined ||
    policy.minimumBrackets.permanentFastManaOneToThree !== undefined ||
    policy.minimumBrackets.anyTwoCardCombo !== undefined;

  const pfmNames = new Set(
    (bracketSnapshot.permanentFastManaGameChangers ?? []).map(normalizeName),
  );
  const pfmCards =
    pfmNames.size > 0
      ? basic.cardFacts.filter((card) => {
          if (pfmNames.has(normalizeName(card.name))) return true;
          const frontName = card.faces[0]?.name;
          return Boolean(frontName && pfmNames.has(normalizeName(frontName)));
        })
      : [];
  const permanentFastManaGameChangerCount = pfmCards.reduce((sum, c) => sum + c.quantity, 0);
  const permanentFastManaGameChangerOracleIds = [...new Set(pfmCards.map((c) => c.oracleId))].sort(
    (a, b) => a.localeCompare(b),
  );

  if (isDec2026Policy) {
    if (gameChangerCount >= 7) {
      const minB = policy.minimumBrackets.sevenOrMoreGameChangers ?? 5;
      hits.push({
        rule: "game-changers-7-plus",
        minimumBracket: minB,
        description: `${gameChangerCount} official Game Changer(s) detected (>= 7 exceeds Bracket 4 cap of 6 -> Bracket ${minB} Unlimited).`,
        oracleIds: gameChangerOracleIds,
        evidence: [],
      });
    } else if (gameChangerCount >= 4) {
      const minB =
        policy.minimumBrackets.fourToSixGameChangers ??
        policy.minimumBrackets.fourOrMoreGameChangers;
      hits.push({
        rule: "game-changers-4-to-6",
        minimumBracket: minB,
        description: `${gameChangerCount} official Game Changer(s) detected (4–6 -> Bracket ${minB}+ High-Power).`,
        oracleIds: gameChangerOracleIds,
        evidence: [],
      });
    } else if (gameChangerCount >= 1) {
      hits.push({
        rule: "game-changers-1-to-3",
        minimumBracket: policy.minimumBrackets.oneToThreeGameChangers,
        description: `${gameChangerCount} official Game Changer(s) detected (1–3 -> Bracket ${policy.minimumBrackets.oneToThreeGameChangers}+ Clash).`,
        oracleIds: gameChangerOracleIds,
        evidence: [],
      });
    }

    if (permanentFastManaGameChangerCount >= 4) {
      const minB = policy.minimumBrackets.permanentFastManaFourOrMore ?? 5;
      hits.push({
        rule: "permanent-fast-mana-4-plus",
        minimumBracket: minB,
        description: `${permanentFastManaGameChangerCount} Permanent Fast Mana Game Changer(s) detected (>= 4 exceeds Bracket 4 cap of 3 -> Bracket ${minB} Unlimited).`,
        oracleIds: permanentFastManaGameChangerOracleIds,
        evidence: [],
      });
    } else if (permanentFastManaGameChangerCount >= 1) {
      const minB = policy.minimumBrackets.permanentFastManaOneToThree ?? 4;
      hits.push({
        rule: "permanent-fast-mana-1-to-3",
        minimumBracket: minB,
        description: `${permanentFastManaGameChangerCount} Permanent Fast Mana Game Changer(s) detected (banned in Bracket 3 Clash; 1–3 -> Bracket ${minB}+ High-Power).`,
        oracleIds: permanentFastManaGameChangerOracleIds,
        evidence: [],
      });
    }
  } else if (gameChangerCount >= 4) {
    hits.push({
      rule: "game-changers-4-plus",
      minimumBracket: policy.minimumBrackets.fourOrMoreGameChangers,
      description: `${gameChangerCount} official Game Changer(s) detected (threshold >= 4 -> Bracket ${policy.minimumBrackets.fourOrMoreGameChangers}+).`,
      oracleIds: gameChangerOracleIds,
      evidence: [],
    });
  } else if (gameChangerCount >= 1) {
    hits.push({
      rule: "game-changers-1-to-3",
      minimumBracket: policy.minimumBrackets.oneToThreeGameChangers,
      description: `${gameChangerCount} official Game Changer(s) detected (1-3 -> Bracket ${policy.minimumBrackets.oneToThreeGameChangers}+).`,
      oracleIds: gameChangerOracleIds,
      evidence: [],
    });
  }

  // 2. Active combo Bracket floor:
  //    - When Commander Spellbook V2 `bracketTag` is present (S-23@5.0.0+), apply the approved S2 policy:
  //        R (Ruthless) -> Floor 4
  //        S (Spicy)    -> Default Floor 3; Floor 4 if true 2-card combo AND D-14 full-component deployment turn <= T6
  //        P (Powerful) -> Floor 3
  //        O / C / E / B -> Do NOT lift to Bracket 3/4
  //      Pure `helperOnly` loops and `mandatoryDraw` loops NEVER lift Bracket.
  //    - When `bracketTag` is absent (legacy fixtures), fall back cleanly to the legacy 2-card feasibility rule.
  const feasByRouteId = new Map(feasibility.comboFeasibilities.map((f) => [f.targetId, f]));
  const conditionalSetupReferences = (readiness?.routes ?? []).flatMap((route) => {
    const feasibilityRow = feasByRouteId.get(route.routeId),
      accepted = ledger.comboStatuses.filter(
        (status) => status.routeId === route.routeId && status.finalVerdict === "accepted",
      );
    return route.verdict === "accepted" &&
      route.basis === "modeled-readiness-reference" &&
      route.referenceTurn !== null &&
      accepted.some((status) => !status.helperOnly && !status.mandatoryDraw) &&
      feasibilityRow?.outletCategory === "direct-win" &&
      !["unresolved-condition", "rules-rejected"].includes(feasibilityRow.comboDisposition ?? "") &&
      feasibilityRow.prerequisiteBucket !== "external-opponent-dependent"
      ? [{ routeId: route.routeId, turn: route.referenceTurn }]
      : [];
  });
  const setupTurnByRouteId = new Map(
    conditionalSetupReferences.map((row) => [row.routeId, row.turn]),
  );
  const activeTwoCardRoutes = new Map<
    string,
    {
      components: string[];
      earliestTurn: number | null;
      minimumBracket: number;
      rule:
        | "two-card-combo"
        | "two-card-combo-early"
        | "two-card-combo-late"
        | "two-card-combo-window-unquantified"
        | "two-card-combo-setup-early";
      description: string;
    }
  >();
  const spellbookMultiCardHits = new Map<
    string,
    {
      components: string[];
      minimumBracket: number;
      rule: "spellbook-combo-bracket-4" | "spellbook-combo-bracket-3";
      description: string;
    }
  >();

  for (const status of ledger.comboStatuses) {
    if (!status.routeId) continue;
    const feas = feasByRouteId.get(status.routeId);
    if (!feas) continue;
    if (
      conditionalReadiness ? status.finalVerdict !== "accepted" : status.finalVerdict === "rejected"
    )
      continue;
    if (status.helperOnly || status.mandatoryDraw) continue;
    if (
      feas.comboDisposition === "unresolved-condition" ||
      feas.comboDisposition === "rules-rejected" ||
      feas.prerequisiteBucket === "external-opponent-dependent" ||
      feas.prerequisiteBucket === "incomplete-loop-needs-in-deck-outlet"
    ) {
      continue;
    }

    const templateCount = status.templateOracleIds?.length ?? 0;
    const isTrueTwoCard =
      feas.slotCount === 2 && status.components.length === 2 && templateCount === 0;
    const hasOfficialBracketTag = status.bracketTag !== undefined && status.bracketTag !== null;

    if (hasOfficialBracketTag) {
      const tag = status.bracketTag!;
      if (tag === "E" || tag === "C" || tag === "O" || tag === "B") {
        continue;
      }

      const deployTurn = conditionalReadiness
        ? (setupTurnByRouteId.get(status.routeId) ?? null)
        : (feas.fullDeploymentTurn ?? feas.earliestViableTurn ?? feas.manaCapableTurn ?? null);

      if (tag === "R") {
        const minBracket = isDec2026Policy
          ? (policy.minimumBrackets.anyTwoCardCombo ?? 4)
          : policy.minimumBrackets.earlyTwoCardCombo;
        if (isTrueTwoCard) {
          const prev = activeTwoCardRoutes.get(status.routeId);
          if (!prev || minBracket > prev.minimumBracket) {
            activeTwoCardRoutes.set(status.routeId, {
              components: status.components,
              earliestTurn: deployTurn,
              minimumBracket: minBracket,
              rule: conditionalReadiness
                ? "two-card-combo-window-unquantified"
                : isDec2026Policy
                  ? "two-card-combo"
                  : "two-card-combo-early",
              description: conditionalReadiness
                ? `Official Commander Spellbook Ruthless (R) 2-card classification retains Bracket ${minBracket} floor; completion timing is unquantified.`
                : isDec2026Policy
                  ? `Official Commander Spellbook Ruthless (R) 2-card combo route ${status.routeId} sets Bracket ${minBracket} floor (2-card combos are prohibited in Brackets 1–3).`
                  : `Official Commander Spellbook Ruthless (R) 2-card combo route ${status.routeId} sets Bracket ${minBracket} floor (estimated deployment turn ${deployTurn ?? "unknown"}).`,
            });
          }
        } else {
          const prev = spellbookMultiCardHits.get(status.routeId);
          if (!prev || minBracket > prev.minimumBracket) {
            spellbookMultiCardHits.set(status.routeId, {
              components: status.components,
              minimumBracket: minBracket,
              rule: "spellbook-combo-bracket-4",
              description: `Official Commander Spellbook Ruthless (R) combo route ${status.routeId} sets Bracket ${minBracket} floor.`,
            });
          }
        }
      } else if (tag === "S") {
        const isFastTwoCardSpicy =
          isTrueTwoCard && deployTurn !== null && deployTurn <= policy.earlyComboTurnCutoff;
        if (isTrueTwoCard) {
          const minBracket = isDec2026Policy
            ? (policy.minimumBrackets.anyTwoCardCombo ?? 4)
            : isFastTwoCardSpicy
              ? policy.minimumBrackets.earlyTwoCardCombo
              : policy.minimumBrackets.lateTwoCardCombo;
          const rule = conditionalReadiness
            ? isFastTwoCardSpicy
              ? "two-card-combo-setup-early"
              : "two-card-combo-window-unquantified"
            : isDec2026Policy
              ? "two-card-combo"
              : isFastTwoCardSpicy
                ? "two-card-combo-early"
                : "two-card-combo-late";
          const prev = activeTwoCardRoutes.get(status.routeId);
          if (!prev || minBracket > prev.minimumBracket) {
            activeTwoCardRoutes.set(status.routeId, {
              components: status.components,
              earliestTurn: deployTurn,
              minimumBracket: minBracket,
              rule,
              description:
                conditionalReadiness && isFastTwoCardSpicy
                  ? `Official Commander Spellbook Spicy (S) 2-card route has a conditional source-frame setup reference at T${deployTurn}; the deployment criterion sets Bracket ${minBracket}. This is not a measured completion or win probability.`
                  : conditionalReadiness
                    ? `Official Commander Spellbook Spicy (S) 2-card classification retains Bracket ${minBracket} minimum; completion timing is unquantified and an early timing adjustment is not established.`
                    : isDec2026Policy
                      ? `Official Commander Spellbook Spicy (S) 2-card combo route ${status.routeId} sets Bracket ${minBracket} floor (2-card combos are prohibited in Brackets 1–3 regardless of turn window).`
                      : isFastTwoCardSpicy
                        ? `Official Commander Spellbook Spicy (S) 2-card combo route ${status.routeId} is deployable by turn ${deployTurn} (<= T${policy.earlyComboTurnCutoff}, full deployment cost ${feas.fullDeploymentMana ?? feas.manaThreshold} MV) -> Bracket ${minBracket}.`
                        : `Official Commander Spellbook Spicy (S) 2-card combo route ${status.routeId} deploys after turn ${policy.earlyComboTurnCutoff} (estimated turn ${deployTurn ?? "late"}, full deployment cost ${feas.fullDeploymentMana ?? feas.manaThreshold} MV) -> Bracket ${minBracket}.`,
            });
          }
        } else {
          const minBracket = 3;
          const prev = spellbookMultiCardHits.get(status.routeId);
          if (!prev || minBracket > prev.minimumBracket) {
            spellbookMultiCardHits.set(status.routeId, {
              components: status.components,
              minimumBracket: minBracket,
              rule: "spellbook-combo-bracket-3",
              description: `Official Commander Spellbook Spicy (S) multi-card combo route ${status.routeId} sets Bracket ${minBracket} floor.`,
            });
          }
        }
      } else if (tag === "P") {
        if (isTrueTwoCard) {
          const minBracket = isDec2026Policy
            ? (policy.minimumBrackets.anyTwoCardCombo ?? 4)
            : policy.minimumBrackets.lateTwoCardCombo;
          const prev = activeTwoCardRoutes.get(status.routeId);
          if (!prev || minBracket > prev.minimumBracket) {
            activeTwoCardRoutes.set(status.routeId, {
              components: status.components,
              earliestTurn: deployTurn,
              minimumBracket: minBracket,
              rule: conditionalReadiness
                ? "two-card-combo-window-unquantified"
                : isDec2026Policy
                  ? "two-card-combo"
                  : "two-card-combo-late",
              description: isDec2026Policy
                ? `Official Commander Spellbook Powerful (P) 2-card combo route ${status.routeId} sets Bracket ${minBracket} floor (2-card combos are prohibited in Brackets 1–3).`
                : `Official Commander Spellbook Powerful (P) 2-card combo route ${status.routeId} sets Bracket ${minBracket} floor.`,
            });
          }
        } else {
          const minBracket = 3;
          const prev = spellbookMultiCardHits.get(status.routeId);
          if (!prev || minBracket > prev.minimumBracket) {
            spellbookMultiCardHits.set(status.routeId, {
              components: status.components,
              minimumBracket: minBracket,
              rule: "spellbook-combo-bracket-3",
              description: `Official Commander Spellbook Powerful (P) combo route ${status.routeId} sets Bracket ${minBracket} floor.`,
            });
          }
        }
      }
      continue;
    }

    // Legacy fallback when official Spellbook `bracketTag` is absent.
    if (feas.status !== "feasible" && feas.status !== "conditional-feasible") continue;
    if (!isTrueTwoCard) continue;
    if (
      status.outletKinds &&
      status.outletKinds.length > 0 &&
      !status.outletKinds.some((k) => BRACKET_ELIGIBLE_COMBO_OUTLETS.has(k))
    ) {
      continue;
    }
    const effectiveEarliestTurn = conditionalReadiness
      ? (setupTurnByRouteId.get(status.routeId) ?? null)
      : (feas.earliestViableTurn ?? feas.manaCapableTurn ?? null);
    const isEarly =
      effectiveEarliestTurn !== null && effectiveEarliestTurn <= policy.earlyComboTurnCutoff;
    const minBracket = isDec2026Policy
      ? (policy.minimumBrackets.anyTwoCardCombo ?? 4)
      : isEarly
        ? policy.minimumBrackets.earlyTwoCardCombo
        : policy.minimumBrackets.lateTwoCardCombo;
    activeTwoCardRoutes.set(status.routeId, {
      components: status.components,
      earliestTurn: effectiveEarliestTurn,
      minimumBracket: minBracket,
      rule: conditionalReadiness
        ? isEarly
          ? "two-card-combo-setup-early"
          : "two-card-combo-window-unquantified"
        : isDec2026Policy
          ? "two-card-combo"
          : isEarly
            ? "two-card-combo-early"
            : "two-card-combo-late",
      description:
        conditionalReadiness && isEarly
          ? `Accepted 2-card route has a conditional source-frame setup reference at T${effectiveEarliestTurn}; the deployment criterion sets Bracket ${minBracket}. Completion timing and win probability remain unquantified.`
          : conditionalReadiness
            ? `Accepted 2-card combo retains Bracket ${minBracket} minimum; completion timing is unquantified, with no early or late completion claim.`
            : isDec2026Policy
              ? `Active 2-card combo route ${status.routeId} sets Bracket ${minBracket} floor (2-card combos are prohibited in Brackets 1–3).`
              : isEarly
                ? `Active 2-card combo route ${status.routeId} is deployable by turn ${effectiveEarliestTurn} (<= T${policy.earlyComboTurnCutoff}).`
                : `Active 2-card combo route ${status.routeId} is deployable in the late game (earliest turn ${effectiveEarliestTurn ?? "unknown"}).`,
    });
  }

  for (const [, info] of activeTwoCardRoutes.entries()) {
    hits.push({
      rule: info.rule,
      minimumBracket: info.minimumBracket,
      description: info.description,
      oracleIds: info.components,
      evidence: [],
    });
  }
  for (const [, info] of spellbookMultiCardHits.entries()) {
    hits.push({
      rule: info.rule,
      minimumBracket: info.minimumBracket,
      description: info.description,
      oracleIds: info.components,
      evidence: [],
    });
  }

  // 3. Extra turns & Mass Land Denial patterns on reminder-stripped official Oracle text + S-20 structured semantics.
  const extraTurnRegexes = policy.oracleTextPatterns.extraTurn.map((p) => new RegExp(p, "i"));
  const extraTurnPreventionRx =
    /\bwould\s+take\s+an\s+extra\s+turn\b|\bcan['’]t\s+take\s+extra\s+turns?\b|\bskip\b[^.\n]*\bextra\s+turn\b/i;
  const opponentOnlyExtraTurnRx =
    /\b(?:target\s+opponent|an\s+opponent|each\s+opponent|its\s+controller|defending\s+player|that\s+player)\b[^.\n]*\btakes?\s+an\s+extra\s+turn\b/i;
  const selfOrChoiceExtraTurnRx =
    /\b(?:you|target\s+player|chosen\s+player|its\s+owner)\s+(?:may\s+)?takes?\s+an\s+extra\s+turn\b|\btake\s+an\s+extra\s+turn\b/i;
  const loseAtExtraTurnEndRx =
    /\b(?:at\s+the\s+beginning\s+of\s+)?that\s+turn['’]s\s+end\s+step,\s*you\s+lose\s+the\s+game\b|\byou\s+lose\s+the\s+game\s+at\s+the\s+beginning\s+of\s+that\s+turn['’]s\s+end\s+step\b/i;
  const mldRegexes = policy.oracleTextPatterns.massLandDenial.map((p) => new RegExp(p, "i"));

  const structuredExtraTurnOracles = new Set<string>();
  const additionalPhaseOnlyRx =
    /\badditional\s+(?:combat|main|beginning|ending|upkeep|untap)\s+phase\b/i;
  for (const cap of basic.intrinsicCapabilities.cards) {
    const profile = cap.profile as {
      abilities?: Array<{ instructions?: Array<{ operation?: string; statement?: string }> }>;
    };
    for (const ability of profile.abilities ?? []) {
      for (const inst of ability.instructions ?? []) {
        if (inst.operation === "extra-turn") {
          const stmt = inst.statement ?? "";
          // Exclude extra-phase effects (CR 500.8, e.g. Fear of Missing Out "additional combat phase") that S-20 maps to the extra-turn op.
          if (additionalPhaseOnlyRx.test(stmt) && !/\b(?:extra|additional)\s+turn\b/i.test(stmt)) {
            continue;
          }
          if (stmt.length > 0 && !/\b(?:extra|additional)\s+turn\b/i.test(stmt)) {
            continue;
          }
          structuredExtraTurnOracles.add(cap.oracleId);
        }
      }
    }
  }

  const extraTurnOracles: string[] = [];
  const repeatableExtraTurnOracles: string[] = [];
  const mldOracles: string[] = [];

  for (const card of basic.cardFacts) {
    const fullText = stripReminderText(card.faces.map((f) => f.oracleText ?? "").join("\n"));
    const isPrevented = extraTurnPreventionRx.test(fullText);
    const isOpponentOnlyExtraTurn =
      opponentOnlyExtraTurnRx.test(fullText) && !selfOrChoiceExtraTurnRx.test(fullText);
    const matchesExtraTurn =
      !isPrevented &&
      !isOpponentOnlyExtraTurn &&
      (structuredExtraTurnOracles.has(card.oracleId) ||
        extraTurnRegexes.some((rx) => rx.test(fullText)));
    if (matchesExtraTurn) {
      extraTurnOracles.push(card.oracleId);
      const escapedName = card.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const selfExiles = new RegExp(`\\bexile\\s+(?:this\\s+spell|~|${escapedName})\\b`, "i").test(
        fullText,
      );
      const losesGameAfterTurn = loseAtExtraTurnEndRx.test(fullText);
      const isNonSpellPermanent = card.faces.some(
        (f) => !f.cardTypes.includes("Instant") && !f.cardTypes.includes("Sorcery"),
      );
      if (!losesGameAfterTurn && (!selfExiles || isNonSpellPermanent)) {
        repeatableExtraTurnOracles.push(card.oracleId);
      }
    }
    if (mldRegexes.some((rx) => rx.test(fullText))) {
      mldOracles.push(card.oracleId);
    }
  }

  const uniqueExtraTurns = [...new Set(extraTurnOracles)].sort((a, b) => a.localeCompare(b));
  const uniqueRepeatableExtraTurns = [...new Set(repeatableExtraTurnOracles)].sort((a, b) =>
    a.localeCompare(b),
  );
  // Only count repeatable recursion capable of recurring instants/sorceries/any-card (not creature-only or land-only recursion).
  const repeatableRecursionOracles = new Set(
    basic.capabilityFeatures.roles
      .filter((r) => r.role === "recursion" && r.repeatable)
      .map((r) => r.oracleId),
  );
  const spellRecursionRx =
    /(?<!\b(?:creature|land|artifact|enchantment|planeswalker|battle|permanent)\s+)\bcards?\s+from\s+(?:your|a)\s+graveyard\b|\b(?:instant|sorcery)\b[^.\n]*\bgraveyard\b|\bcast\b[^.\n]*\bfrom\s+(?:your|a)\s+graveyard\b/i;
  const hasSpellRecursion = [...repeatableRecursionOracles].some((oracleId) => {
    const fact = factByOracle.get(oracleId);
    if (!fact) return false;
    const text = stripReminderText(fact.faces.map((f) => f.oracleText ?? "").join("\n"));
    return spellRecursionRx.test(text);
  });
  const isExtraTurnChaining = isDec2026Policy
    ? uniqueExtraTurns.length >= 2 || (uniqueRepeatableExtraTurns.length >= 1 && hasSpellRecursion)
    : uniqueRepeatableExtraTurns.length >= 3 ||
      (uniqueRepeatableExtraTurns.length >= 2 && hasSpellRecursion);

  if (uniqueExtraTurns.length > 0 && policy.minimumBrackets.extraTurn > 1) {
    hits.push({
      rule: "extra-turn",
      minimumBracket: policy.minimumBrackets.extraTurn,
      description: `${uniqueExtraTurns.length} extra-turn effect(s) detected (prohibited in Bracket 1 -> Floor >= Bracket ${policy.minimumBrackets.extraTurn}).`,
      oracleIds: uniqueExtraTurns,
      evidence: [],
    });
  }

  if (isExtraTurnChaining) {
    const chainingOracles = isDec2026Policy ? uniqueExtraTurns : uniqueRepeatableExtraTurns;
    hits.push({
      rule: "extra-turn-chaining",
      minimumBracket: policy.minimumBrackets.extraTurnChaining,
      description: isDec2026Policy
        ? `${chainingOracles.length} extra-turn effect(s)${hasSpellRecursion ? " with repeatable spell recursion" : ""} indicate intent to take multiple extra turns (max 1 standalone extra turn in Brackets 1–3 -> Floor >= Bracket ${policy.minimumBrackets.extraTurnChaining}).`
        : `${uniqueRepeatableExtraTurns.length} non-self-exiling extra-turn source(s) indicate extra-turn chaining potential (Floor >= Bracket ${policy.minimumBrackets.extraTurnChaining}).`,
      oracleIds: chainingOracles,
      evidence: [],
    });
  }

  if (mldOracles.length > 0) {
    hits.push({
      rule: "mass-land-denial",
      minimumBracket: policy.minimumBrackets.massLandDenial,
      description: isDec2026Policy
        ? `${mldOracles.length} mass land denial effect(s) detected (restricted strictly to Bracket ${policy.minimumBrackets.massLandDenial} Unlimited).`
        : `${mldOracles.length} mass land denial effect(s) detected in deck Oracle text.`,
      oracleIds: [...new Set(mldOracles)].sort((a, b) => a.localeCompare(b)),
      evidence: [],
    });
  }

  // 4. Objective cEDH (Bracket 5) metagame profile: strictly from deck construction facts, official Game Changers,
  // and D-14 feasibility (never reads R-41 power score).
  const nonlands = basic.cardFacts.filter((f) => !f.faces[0]?.cardTypes.includes("Land"));
  const nonlandCopies = nonlands.reduce((sum, f) => sum + f.quantity, 0);
  const averageNonlandManaValue =
    nonlandCopies > 0
      ? nonlands.reduce((sum, f) => sum + getCurveDisplayCost(f).manaValue * f.quantity, 0) /
        nonlandCopies
      : 4;
  const mainboardNonlands = nonlands.filter((f) => f.zone !== "command");
  const mainboardNonlandCopies = mainboardNonlands.reduce((sum, f) => sum + f.quantity, 0);
  const mainboardAvgNonlandMv =
    mainboardNonlandCopies > 0
      ? mainboardNonlands.reduce(
          (sum, f) => sum + getCurveDisplayCost(f).manaValue * f.quantity,
          0,
        ) / mainboardNonlandCopies
      : averageNonlandManaValue;
  const fastManaNonlandCount = basic.capabilityFeatures.manaProducers
    .filter((p) => {
      const fact = factByOracle.get(p.oracleId);
      return fact ? isTrueFastManaProducer(p, fact) : p.manaValue <= 1;
    })
    .reduce((sum, p) => sum + p.quantity, 0);
  const fastManaLandCount = basic.cardFacts
    .filter((f) => f.faces[0]?.cardTypes.includes("Land") && classifyFastManaLand(f) !== null)
    .reduce((sum, f) => sum + f.quantity, 0);
  const fastManaProducerCount = fastManaNonlandCount + fastManaLandCount;
  const interactionOracleIds = new Set(
    basic.capabilityFeatures.roles.filter((r) => r.role === "interaction").map((r) => r.oracleId),
  );
  // Also count free instant-speed spell-copy / stack-redirect spells (e.g. Flare of Duplication) as cheap/free interaction.
  for (const fr of basic.capabilityFeatures.fineRoles ?? []) {
    if (fr.fineRole === "spell-copy" || fr.fineRole === "stack-redirect") {
      const fact = factByOracle.get(fr.oracleId);
      if (
        fact &&
        isFreeAlternativeCostCard(fact) &&
        (fact.faces[0]?.cardTypes.includes("Instant") ||
          fact.keywords.some((k) => k.toLowerCase() === "flash"))
      ) {
        interactionOracleIds.add(fr.oracleId);
      }
    }
  }
  let cheapInteractionCount = 0;
  for (const oracleId of interactionOracleIds) {
    const fact = factByOracle.get(oracleId);
    if (!fact) continue;
    const isFree = isFreeAlternativeCostCard(fact);
    if (getCurveDisplayCost(fact).manaValue <= 2 || isFree) cheapInteractionCount += fact.quantity;
  }
  const hasEarlyTwoCardCombo = hits.some(
    (h) =>
      h.rule === "two-card-combo-early" ||
      (h.rule === "two-card-combo" &&
        [...activeTwoCardRoutes.values()].some(
          (r) => r.earliestTurn !== null && r.earliestTurn <= policy.earlyComboTurnCutoff,
        )),
  );
  const hasFeasibleEarlyTwoCardCombo = conditionalReadiness
    ? conditionalSetupReferences.some((row) => row.turn <= policy.earlyComboTurnCutoff)
    : [...activeTwoCardRoutes.entries()].some(([routeId, info]) => {
        const isEarlyHit =
          info.rule === "two-card-combo-early" ||
          (info.rule === "two-card-combo" &&
            info.earliestTurn !== null &&
            info.earliestTurn <= policy.earlyComboTurnCutoff);
        if (!isEarlyHit) return false;
        const feas = feasByRouteId.get(routeId);
        return Boolean(
          feas && (feas.status === "feasible" || feas.status === "conditional-feasible"),
        );
      });
  const hasFastWinClock = conditionalReadiness
    ? conditionalSetupReferences.some((row) => row.turn <= policy.earlyComboTurnCutoff)
    : feasibility.planSpeedTier === "fast" || hasEarlyTwoCardCombo;
  const t = policy.cedhProfileThresholds;
  // Allow high-MV cEDH turbo commanders (e.g. 7-MV Etali, 6-MV Tivit/Godo) when the 99's curve is low and fast mana is dense.
  const cedhCurveQualifies =
    averageNonlandManaValue <= t.maxAverageNonlandManaValue ||
    (mainboardAvgNonlandMv <= t.maxAverageNonlandManaValue + 0.25 && fastManaProducerCount >= 12);

  if (
    gameChangerCount >= t.minGameChangers &&
    hasFastWinClock &&
    cedhCurveQualifies &&
    fastManaProducerCount >= t.minFastManaProducers &&
    cheapInteractionCount >= t.minCheapInteraction
  ) {
    hits.push({
      rule: "cedh-metagame-profile",
      minimumBracket: policy.minimumBrackets.cedhMetagameProfile,
      description: conditionalReadiness
        ? `Structural competitive profile indicated (${gameChangerCount} Game Changers, avg MV ${averageNonlandManaValue.toFixed(2)}, ${fastManaProducerCount} Fast Mana sources, ${cheapInteractionCount} cheap/free interaction spells, and accepted winning-route conditional setup references). Bracket ${policy.minimumBrackets.cedhMetagameProfile}; route completion and game-win odds are not measured.`
        : `cEDH competitive metagame profile confirmed (${gameChangerCount} Game Changers, avg MV ${averageNonlandManaValue.toFixed(2)}, ${fastManaProducerCount} Fast Mana sources, ${cheapInteractionCount} cheap/free interaction spells, and fast verified win clock -> Bracket ${policy.minimumBrackets.cedhMetagameProfile}).`,
      oracleIds: gameChangerOracleIds,
      evidence: [],
    });
  }

  // Floor bracket is strictly the maximum official WotC rule minimum (at least 1).
  const hardRuleFloor = hits.reduce((max, hit) => Math.max(max, hit.minimumBracket), 1);

  // 5. Option A Gameplay-Performance Bracket (strictly from objective gameplay facts — NEVER reads R-41 power score).
  // Separates "what table tier this deck actually plays like" from "what official deckbuilding rule floor it triggered".
  const f = featureVector?.features;
  const totalLands = Math.max(1, basic.manaAnalysis.quantities.totalLandSources);
  const tappedLandShare =
    f?.tappedLandShare ??
    (basic.manaAnalysis.quantities.alwaysTappedLands +
      0.5 * basic.manaAnalysis.quantities.conditionalTappedLands) /
      totalLands;
  const flexibleTutorCount = f?.flexibleTutorCount ?? 0;
  const interactionEfficiency =
    f?.interactionEfficiency ??
    (cheapInteractionCount >= 8 ? 0.72 : cheapInteractionCount >= 5 ? 0.6 : 0.35);
  const effectiveComboPressure =
    f?.effectiveComboPressure ?? (activeTwoCardRoutes.size > 0 ? 0.5 : 0);
  const decisiveNonComboCloserScore = f?.decisiveNonComboCloserScore ?? 0;
  const bestPlanTypicalTurn = conditionalReadiness ? null : (f?.bestPlanTypicalTurn ?? null);
  const bestPlanTurn7JointProbability = conditionalReadiness
    ? 0
    : (f?.bestPlanTurn7JointProbability ?? 0);
  const earliestWinTurn = conditionalReadiness
    ? conditionalSetupReferences.length
      ? Math.min(...conditionalSetupReferences.map((row) => row.turn))
      : null
    : (feasibility.deckWinLineReachability?.earliestAnyWinLineTurn ??
      f?.bestComboEarliestTurn ??
      null);

  const isCedhQualified = hits.some((h) => h.rule === "cedh-metagame-profile");
  const hasEliteFastCombo =
    earliestWinTurn !== null &&
    earliestWinTurn <= 4 &&
    effectiveComboPressure >= 0.65 &&
    fastManaProducerCount >= t.minFastManaProducers &&
    cheapInteractionCount >= t.minCheapInteraction &&
    cedhCurveQualifies;

  const hasFastVerifiedCombo =
    hasFeasibleEarlyTwoCardCombo ||
    (effectiveComboPressure >= 0.45 &&
      earliestWinTurn !== null &&
      earliestWinTurn <= policy.earlyComboTurnCutoff);
  const hasCoherentDisruptiveLock =
    (isExtraTurnChaining || mldOracles.length > 0) &&
    (averageNonlandManaValue <= 3.3 || flexibleTutorCount >= 3);
  const b4OptimizedPillarCount =
    (flexibleTutorCount >= 5 ? 1 : 0) +
    (interactionEfficiency >= 0.72 && cheapInteractionCount >= 8 ? 1 : 0) +
    (decisiveNonComboCloserScore >= 0.7 && bestPlanTypicalTurn !== null && bestPlanTypicalTurn <= 6
      ? 1
      : 0);
  const hasHighPowerNonComboEngine =
    averageNonlandManaValue <= 2.85 && tappedLandShare <= 0.2 && b4OptimizedPillarCount >= 2;

  const b3FocusedPillarCount =
    (flexibleTutorCount >= 3 ? 1 : 0) +
    (interactionEfficiency >= 0.6 && cheapInteractionCount >= 5 ? 1 : 0) +
    (decisiveNonComboCloserScore >= 0.5 ? 1 : 0) +
    (averageNonlandManaValue <= 2.95 && tappedLandShare <= 0.15 && fastManaProducerCount >= 2
      ? 1
      : 0) +
    (bestPlanTypicalTurn !== null &&
    bestPlanTypicalTurn <= 6 &&
    bestPlanTurn7JointProbability >= 0.55 &&
    interactionEfficiency >= 0.55
      ? 1
      : 0);

  let gameplayBracket: 1 | 2 | 3 | 4 | 5 = 2;
  if (isCedhQualified || hasEliteFastCombo) {
    gameplayBracket = 5;
  } else if (hasFastVerifiedCombo || hasCoherentDisruptiveLock || hasHighPowerNonComboEngine) {
    gameplayBracket = 4;
  } else if (
    activeTwoCardRoutes.size > 0 ||
    effectiveComboPressure >= 0.3 ||
    (!conditionalReadiness && feasibility.planSpeedTier === "fast") ||
    b3FocusedPillarCount >= 2
  ) {
    gameplayBracket = 3;
  }

  // Option A: recommendedBracket reflects true gameplay performance (even when lower than technical rule floor).
  let recommendedBracket: 1 | 2 | 3 | 4 | 5 = gameplayBracket;

  let playerIntentNote: string | null = null;
  if (playerIntent) {
    const intentBracket = policy.gameIntentBrackets[playerIntent.intent];
    hits.push({
      rule: "player-intent-declared",
      minimumBracket: intentBracket,
      description: `Player explicitly declared "${playerIntent.intent}" intent (target Bracket ${intentBracket}).`,
      oracleIds: [],
      evidence: [],
    });
    if (playerIntent.intent === "exhibition" && hardRuleFloor === 1 && gameplayBracket <= 2) {
      playerIntentNote = `Declared intent "exhibition" (Bracket 1) aligns with zero hard-rule restrictions and casual gameplay profile.`;
      recommendedBracket = 1;
    } else if (intentBracket < Math.max(hardRuleFloor, gameplayBracket)) {
      const blockingTier = Math.max(hardRuleFloor, gameplayBracket);
      playerIntentNote = `Declared intent "${playerIntent.intent}" (Bracket ${intentBracket}) is below the objective rule floor (Bracket ${hardRuleFloor}) or gameplay tier (Bracket ${gameplayBracket}); rule floor takes precedence.`;
      recommendedBracket = blockingTier as 1 | 2 | 3 | 4 | 5;
    } else {
      playerIntentNote = `Declared intent "${playerIntent.intent}" aligns with Bracket ${intentBracket} (gameplay tier: Bracket ${gameplayBracket}, objective rule floor: Bracket ${hardRuleFloor}).`;
      recommendedBracket = Math.max(gameplayBracket, intentBracket) as 1 | 2 | 3 | 4 | 5;
    }
  }

  const formatRuleHitName = (rule: BracketAssessmentV2["hits"][number]["rule"]): string => {
    switch (rule) {
      case "game-changers-1-to-3":
        return "1–3 Official Game Changers";
      case "game-changers-4-plus":
        return "4+ Official Game Changers";
      case "game-changers-4-to-6":
        return "4–6 Official Game Changers";
      case "game-changers-7-plus":
        return "7+ Official Game Changers";
      case "permanent-fast-mana-1-to-3":
        return "1–3 Permanent Fast Mana Game Changers";
      case "permanent-fast-mana-4-plus":
        return "4+ Permanent Fast Mana Game Changers";
      case "two-card-combo":
        return "2-Card Infinite Combo";
      case "two-card-combo-early":
        return "Early-Game 2-Card Combo";
      case "two-card-combo-late":
        return "Late-Game 2-Card Combo";
      case "two-card-combo-setup-early":
        return "2-Card Combo (Conditional Early Setup)";
      case "two-card-combo-window-unquantified":
        return "Accepted 2-Card Combo (Timing Unquantified)";
      case "spellbook-combo-bracket-4":
        return "Bracket 4 Combo (Spellbook Ruthless)";
      case "spellbook-combo-bracket-3":
        return "Bracket 3 Combo (Spellbook Powerful/Spicy)";
      case "extra-turn":
        return "Extra Turn Effect";
      case "extra-turn-chaining":
        return "Multiple / Chained Extra Turns";
      case "mass-land-denial":
        return "Mass Land Denial";
      case "cedh-metagame-profile":
        return "cEDH Metagame Profile";
      case "player-intent-declared":
        return "Declared Player Intent";
    }
  };

  let ruleFloorMismatchNote: string | null = null;
  if (recommendedBracket < hardRuleFloor) {
    const elevatingHits = hits
      .filter((h) => h.rule !== "player-intent-declared" && h.minimumBracket > recommendedBracket)
      .map((h) => {
        const names = h.oracleIds
          .map((id) => factByOracle.get(id)?.name)
          .filter((n): n is string => Boolean(n));
        const label = formatRuleHitName(h.rule);
        return names.length > 0 ? `${label} (${names.join(", ")})` : label;
      });
    ruleFloorMismatchNote =
      `Gameplay performance aligns with Bracket ${recommendedBracket}, while official Bracket rules set a technical floor of Bracket ${hardRuleFloor}` +
      (elevatingHits.length > 0 ? ` due to ${elevatingHits.join("; ")}` : "") +
      `. Disclose this in Rule 0 or swap out the triggering card(s) for strict Bracket ${recommendedBracket} compliance.`;
  }

  return bracketAssessmentV2Schema.parse({
    schemaVersion: "BracketAssessmentV2@1",
    nodeVersion: conditionalReadiness ? "2.4.0" : R42_BRACKET_V2_VERSION,
    ...(readiness
      ? {
          bracketTimingEvidence: {
            policyVersion: BRACKET_READINESS_EVIDENCE_POLICY.version,
            readinessEvaluationHash: readiness.evaluationHash,
            ledgerHash: hash(ledger),
            scope: "conditional-setup-does-not-prove-execution",
            conditionalSetupReferences,
            unquantifiedRouteIds: readiness.routes
              .filter(
                (route) => route.verdict === "accepted" && !setupTurnByRouteId.has(route.routeId),
              )
              .map((route) => route.routeId)
              .sort(),
          },
        }
      : {}),
    policyVersion: policy.version,
    policySnapshotId: bracketSnapshot.snapshotId,
    independentFromPowerScore: true,
    floorBracket: hardRuleFloor,
    gameplayBracket,
    recommendedBracket,
    ruleFloorMismatchNote,
    gameChangerCount,
    gameChangerOracleIds,
    ...(bracketSnapshot.permanentFastManaGameChangers
      ? { permanentFastManaGameChangerCount, permanentFastManaGameChangerOracleIds }
      : {}),
    activeTwoCardComboCount: activeTwoCardRoutes.size,
    hits,
    playerIntent,
    playerIntentNote,
  });
}
