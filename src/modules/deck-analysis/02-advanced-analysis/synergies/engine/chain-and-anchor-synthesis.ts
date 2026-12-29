import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { SYNERGY_BASE_SCORE_POLICY_V1, scoreMechanismRelationsV2 } from "../synergy-scoring-v2";
import {
  MECHANISM_ENGINE_V2_VERSION,
  MECHANISM_POLICY_V2,
  DYNAMIC_LOOP_FAMILIES,
  canonicalizeCycle,
  candidateLoopSchema,
  equivalenceGroupSchema,
  mechanismChainV2Schema,
  mechanismsV2Schema,
  synergyAnchorSchema,
  type MechanismFamilyV2,
  type MechanismEngineContext,
  type MechanismsV2,
  type SynergyAnchorV2,
} from "./mechanism-contracts";

export function synthesizeChainsAndAnchors(ctx: MechanismEngineContext): MechanismsV2 {
  const { basic, oneShotDefIds, oncePerTurnDefIds, relationsByPair, spend, getComparisons } = ctx;

  const relationList = [...relationsByPair.values()].sort((a, b) =>
    a.relationId.localeCompare(b.relationId),
  );

  // ---------- Equivalence Folding ----------
  // Exclude `rel.to.oracleId` from `memberOracleIds` so a hub NEVER lists itself as its own enabler/payoff.
  const eqMap = new Map<string, z.infer<typeof equivalenceGroupSchema>>();
  for (const rel of relationList) {
    const partnerIds = [...new Set([rel.from.oracleId, ...rel.objectOracleIds])].filter(
      (id) => id !== rel.to.oracleId,
    );
    const existing = eqMap.get(rel.equivalenceKey);
    if (existing) {
      existing.relationCount += 1;
      existing.relationIds.push(rel.relationId);
      for (const id of partnerIds)
        if (!existing.memberOracleIds.includes(id)) existing.memberOracleIds.push(id);
    } else {
      eqMap.set(rel.equivalenceKey, {
        equivalenceKey: rel.equivalenceKey,
        family: rel.family,
        polarity: rel.polarity,
        to: rel.to,
        event: rel.event,
        relationCount: 1,
        memberOracleIds: partnerIds,
        relationIds: [rel.relationId],
      });
    }
  }
  const equivalenceGroups = [...eqMap.values()]
    .map((g) => ({
      ...g,
      memberOracleIds: g.memberOracleIds.sort(),
      relationIds: g.relationIds.sort(),
    }))
    .sort((a, b) => a.equivalenceKey.localeCompare(b.equivalenceKey));

  // ---------- Phase A & B: Causal Multi-Hop Chains & Repeatable Candidate Loops ----------
  const synergyEdges = relationList.filter((r) => r.polarity === "synergy");
  const outgoingByOracle = new Map<string, typeof synergyEdges>();
  for (const edge of synergyEdges) {
    const list = outgoingByOracle.get(edge.from.oracleId) ?? [];
    list.push(edge);
    outgoingByOracle.set(edge.from.oracleId, list);
  }

  const canContinueCausally = (
    prev: (typeof synergyEdges)[number],
    next: (typeof synergyEdges)[number],
  ): boolean => {
    if (next.relationId === prev.relationId) return false;
    if (next.from.definitionId === null || next.to.definitionId === null) return false;
    if (prev.to.definitionId === next.from.definitionId) return true;
    // Allow cross-ability handoff only when `prev` directly re-enables `next`'s permanent/ability (untap, flicker, copy-recovery).
    return (
      prev.family === "untap-ramp-synergy" ||
      prev.family === "copy-recovery" ||
      prev.family === "flicker-etb-synergy"
    );
  };

  // Phase A: Decoupled canonical 2-3 card causal cycle discovery over REPEATABLE dynamic ability-to-ability edges.
  const candidateLoops = new Map<string, z.infer<typeof candidateLoopSchema>>();
  const dynamicLoopEdges = synergyEdges.filter(
    (e) =>
      e.from.definitionId !== null &&
      e.to.definitionId !== null &&
      !oneShotDefIds.has(e.from.definitionId) &&
      !oneShotDefIds.has(e.to.definitionId) &&
      DYNAMIC_LOOP_FAMILIES.has(e.family),
  );
  const dynamicOutByOracle = new Map<string, typeof dynamicLoopEdges>();
  for (const edge of dynamicLoopEdges) {
    const list = dynamicOutByOracle.get(edge.from.oracleId) ?? [];
    list.push(edge);
    dynamicOutByOracle.set(edge.from.oracleId, list);
  }

  const cycleRespectsOncePerTurn = (edges: readonly (typeof dynamicLoopEdges)[number][]): boolean => {
    if (!oncePerTurnDefIds || oncePerTurnDefIds.size === 0) return true;
    const optOracles = new Set<string>();
    for (const edge of edges) {
      if (edge.from.definitionId && oncePerTurnDefIds.has(edge.from.definitionId)) {
        optOracles.add(edge.from.oracleId);
      }
      if (edge.to.definitionId && oncePerTurnDefIds.has(edge.to.definitionId)) {
        optOracles.add(edge.to.oracleId);
      }
    }
    if (optOracles.size === 0) return true;
    // Exception: allow cycle when a flicker-etb-synergy or copy-recovery edge resets the once-per-turn permanent.
    for (const optOracleId of optOracles) {
      const hasReset = edges.some(
        (e) =>
          (e.family === "flicker-etb-synergy" || e.family === "copy-recovery") &&
          (e.to.oracleId === optOracleId || e.from.oracleId === optOracleId),
      );
      if (!hasReset) return false;
    }
    return true;
  };

  for (const e1 of dynamicLoopEdges) {
    for (const e2 of dynamicOutByOracle.get(e1.to.oracleId) ?? []) {
      spend();
      if (!canContinueCausally(e1, e2)) continue;

      if (e2.to.oracleId === e1.from.oracleId && canContinueCausally(e2, e1)) {
        if (!cycleRespectsOncePerTurn([e1, e2])) continue;
        const canonical = canonicalizeCycle([e1, e2]);
        const oracleIds = [...new Set(canonical.map((e) => e.from.oracleId))].sort();
        const relationIds = canonical.map((e) => e.relationId);
        const families = canonical.map((e) => e.family);
        const dedupKey = `${oracleIds.join("|")}::${[...families].sort().join("|")}`;
        if (!candidateLoops.has(dedupKey)) {
          const loopId = `candidate-loop:${hash({ oracleIds, families: [...families].sort() })}`;
          candidateLoops.set(dedupKey, {
            loopId,
            oracleIds,
            relationIds,
            families,
            status: "candidate-loop-unverified",
            reason:
              "Directed 2-card repeatable causal cycle detected in deterministic synergy graph; requires mana, payment, and timing verification.",
          });
        }
        continue;
      }

      if (e2.to.oracleId === e1.from.oracleId) continue;
      for (const e3 of dynamicOutByOracle.get(e2.to.oracleId) ?? []) {
        spend();
        if (!canContinueCausally(e2, e3)) continue;
        if (e3.to.oracleId === e1.from.oracleId && canContinueCausally(e3, e1)) {
          if (!cycleRespectsOncePerTurn([e1, e2, e3])) continue;
          const canonical = canonicalizeCycle([e1, e2, e3]);
          const oracleIds = [...new Set(canonical.map((e) => e.from.oracleId))].sort();
          if (oracleIds.length === 3) {
            const relationIds = canonical.map((e) => e.relationId);
            const families = canonical.map((e) => e.family);
            const dedupKey = `${oracleIds.join("|")}::${[...families].sort().join("|")}`;
            if (!candidateLoops.has(dedupKey)) {
              const loopId = `candidate-loop:${hash({ oracleIds, families: [...families].sort() })}`;
              candidateLoops.set(dedupKey, {
                loopId,
                oracleIds,
                relationIds,
                families,
                status: "candidate-loop-unverified",
                reason:
                  "Directed 3-card repeatable causal cycle detected in deterministic synergy graph; requires mana, payment, and timing verification.",
              });
            }
          }
        }
      }
    }
  }

  // Phase B: Causal multi-hop chain collection (every hop verified with `canContinueCausally`!)
  const chains = new Map<string, z.infer<typeof mechanismChainV2Schema>>();
  const signatureCounts = new Map<string, number>();
  const prefixExpandCounts = new Map<string, number>();
  const MAX_CHAINS_PER_SIGNATURE = 40;
  const MAX_PREFIX_TRIPLE_EXPAND = 80;
  const MAX_CHAIN_POOL = MECHANISM_POLICY_V2.chains * 4;
  const tryAddChain = (edges: typeof synergyEdges) => {
    const oracleIds = [...new Set([edges[0].from.oracleId, ...edges.map((e) => e.to.oracleId)])];
    if (oracleIds.length !== edges.length + 1) return;
    const families = edges.map((e) => e.family);
    const sig = families.join("->");
    const used = signatureCounts.get(sig) ?? 0;
    if (used >= MAX_CHAINS_PER_SIGNATURE) return;
    const relationIds = edges.map((e) => e.relationId);
    const mechanismId = `mechanism-chain-v2:${hash({ relationIds, oracles: oracleIds })}`;
    if (chains.has(mechanismId)) return;
    signatureCounts.set(sig, used + 1);
    chains.set(mechanismId, { mechanismId, relationIds, oracleIds, families });
  };

  const abilitySynergies = synergyEdges.filter(
    (e) => e.from.definitionId !== null && e.to.definitionId !== null,
  );
  for (const e1 of abilitySynergies) {
    if (chains.size >= MAX_CHAIN_POOL) break;
    for (const e2 of outgoingByOracle.get(e1.to.oracleId) ?? []) {
      if (chains.size >= MAX_CHAIN_POOL) break;
      spend();
      if (e2.to.oracleId === e1.from.oracleId || !canContinueCausally(e1, e2)) continue;
      tryAddChain([e1, e2]);
      const prefixKey = `${e1.family}->${e2.family}`;
      const prefixUsed = prefixExpandCounts.get(prefixKey) ?? 0;
      if (prefixUsed >= MAX_PREFIX_TRIPLE_EXPAND) continue;
      prefixExpandCounts.set(prefixKey, prefixUsed + 1);
      for (const e3 of outgoingByOracle.get(e2.to.oracleId) ?? []) {
        if (chains.size >= MAX_CHAIN_POOL) break;
        spend();
        if (
          e3.to.oracleId === e1.from.oracleId ||
          e3.to.oracleId === e1.to.oracleId ||
          !canContinueCausally(e2, e3)
        )
          continue;
        tryAddChain([e1, e2, e3]);
      }
    }
  }

  const rankedChains = [...chains.values()]
    .sort((a, b) => {
      const distinctDiff = new Set(b.families).size - new Set(a.families).size;
      if (distinctDiff !== 0) return distinctDiff;
      const lenDiff = b.relationIds.length - a.relationIds.length;
      if (lenDiff !== 0) return lenDiff;
      return a.mechanismId.localeCompare(b.mechanismId);
    })
    .slice(0, MECHANISM_POLICY_V2.chains)
    .sort((a, b) => a.mechanismId.localeCompare(b.mechanismId));

  const scoredRelations = scoreMechanismRelationsV2(
    relationList,
    basic,
    SYNERGY_BASE_SCORE_POLICY_V1,
    ctx.forgeCardsByOracle,
  );

  // D1: Build bidirectional Synergy Anchors (CS Step 5.6: captures both incoming payoff hubs AND
  // outgoing replacement multipliers / cost-reducers / cheat engines like Parallel Lives / Doubling Season,
  // with copy-weighted deck partner coverage and zero numeric score fields exposed).
  const OUTGOING_ANCHOR_FAMILIES = new Set<MechanismFamilyV2>([
    "multiplier-synergy",
    "trigger-or-activation-multiplier",
    "cost-reduction-synergy",
    "untap-ramp-synergy",
    "copy-enter",
    "flicker-etb-synergy",
    "zone-supply",
  ]);
  const qtyByOracle = new Map(basic.cardFacts.map((f) => [f.oracleId, f.quantity]));
  const isLandOracle = new Set(
    basic.cardFacts
      .filter((f) => Boolean(f.faces[0]?.cardTypes.includes("Land")))
      .map((f) => f.oracleId),
  );
  type AnchorBucket = {
    inScores: number[];
    outEngineScores: number[];
    inPartners: Set<string>;
    outPartners: Set<string>;
    familyScore: Map<MechanismFamilyV2, number>;
    edgeCount: number;
  };
  const anchorBuckets = new Map<string, AnchorBucket>();
  const getAnchorBucket = (oracleId: string): AnchorBucket => {
    let b = anchorBuckets.get(oracleId);
    if (!b) {
      b = {
        inScores: [],
        outEngineScores: [],
        inPartners: new Set<string>(),
        outPartners: new Set<string>(),
        familyScore: new Map<MechanismFamilyV2, number>(),
        edgeCount: 0,
      };
      anchorBuckets.set(oracleId, b);
    }
    return b;
  };
  const harmonicSum = (scores: number[]) =>
    [...scores].sort((a, b) => b - a).reduce((acc, s, idx) => acc + s / Math.pow(idx + 1, 0.75), 0);

  for (const rel of scoredRelations) {
    if (rel.polarity !== "synergy") continue;
    const score = rel.candidateScore ?? 0.1;
    const toId = rel.to.oracleId;
    const fromId = rel.from.oracleId;
    if (!isLandOracle.has(toId)) {
      const tb = getAnchorBucket(toId);
      const fromQty = qtyByOracle.get(fromId) ?? 1;
      const copyBoost = fromQty > 1 ? 1 + 0.45 * Math.log(fromQty) : 1;
      tb.inScores.push(score * copyBoost);
      tb.inPartners.add(fromId);
      tb.edgeCount += 1;
      tb.familyScore.set(rel.family, (tb.familyScore.get(rel.family) ?? 0) + score * copyBoost);
    }
    if (!isLandOracle.has(fromId) && OUTGOING_ANCHOR_FAMILIES.has(rel.family)) {
      const fb = getAnchorBucket(fromId);
      const toQty = qtyByOracle.get(toId) ?? 1;
      const copyBoost = toQty > 1 ? 1 + 0.5 * Math.log(toQty) : 1;
      fb.outEngineScores.push(score * copyBoost);
      fb.outPartners.add(toId);
      fb.edgeCount += 1;
      fb.familyScore.set(rel.family, (fb.familyScore.get(rel.family) ?? 0) + score * copyBoost);
    }
  }

  const anchors: SynergyAnchorV2[] = [...anchorBuckets.entries()]
    .map(([oracleId, b]) => {
      const inMass = harmonicSum(b.inScores);
      const outMass = harmonicSum(b.outEngineScores);
      const totalMass = inMass + outMass;
      const allPartners = new Set([...b.inPartners, ...b.outPartners]);
      const weightedSupportCopies = [...allPartners].reduce(
        (sum, pid) => sum + (qtyByOracle.get(pid) ?? 1),
        0,
      );
      const anchorRole: SynergyAnchorV2["anchorRole"] =
        inMass > 0 && outMass > 0 && outMass >= 0.45 * inMass && inMass >= 0.45 * outMass
          ? "hybrid-anchor"
          : outMass > inMass
            ? "engine-multiplier"
            : "payoff-hub";
      const topFamilies = [...b.familyScore.entries()]
        .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
        .slice(0, 4)
        .map(([fam]) => fam);
      return {
        oracleId,
        anchorRole,
        activeEdgeCount: b.edgeCount,
        weightedSupportCopies: Math.max(1, weightedSupportCopies),
        topFamilies,
        _rankMass: totalMass,
      };
    })
    .filter((a) => a.activeEdgeCount >= 2 && a.topFamilies.length > 0 && a._rankMass >= 0.55)
    .sort(
      (a, b) =>
        b._rankMass - a._rankMass ||
        b.weightedSupportCopies - a.weightedSupportCopies ||
        a.oracleId.localeCompare(b.oracleId),
    )
    .slice(0, 20)
    .map(({ _rankMass: _unused, ...rest }) => synergyAnchorSchema.parse(rest));

  return mechanismsV2Schema.parse({
    schemaVersion: "MechanismsV2@1",
    nodeVersion: MECHANISM_ENGINE_V2_VERSION,
    policyVersion: MECHANISM_POLICY_V2.version,
    scoringPolicyVersion: SYNERGY_BASE_SCORE_POLICY_V1.schemaVersion,
    modelCalls: 0,
    comparisons: getComparisons(),
    relations: scoredRelations,
    equivalenceGroups,
    anchors,
    chains: rankedChains,
    candidateLoops: [...candidateLoops.values()].sort((a, b) => a.loopId.localeCompare(b.loopId)),
  });
}
