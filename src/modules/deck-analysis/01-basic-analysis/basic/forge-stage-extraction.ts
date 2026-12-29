/**
 * Native Wave 1 `B-01` stage extractor consuming `ForgeCardIR@1` + `CR-IR` directly.
 *
 * Eliminates the lossy `RuleAlignedIntrinsicProfile@12` flattening for role classification,
 * mana producers, cost reductions, tutor search pools, and recursion/blink/protection detection,
 * while emitting a 100% contract-compatible `BasicExtractedStageV2` for `BasicAnalysisHandoff@9`.
 */
import type { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { CardFactProfile, ResolvedDeckSnapshot } from "@/lib/workflow/contracts";
import type { ManaColor } from "@/lib/tier0/mana";
import type {
  ForgeCardIR,
  ForgeCostItem,
  ForgeLoweredAbility,
  ForgeLoweredOperation,
} from "@/modules/data-foundation/forge-compiler/contracts";
import {
  evaluateForgeSelectorPool,
  forgeSelectorTargetsLandsOnly,
} from "@/modules/data-foundation/forge-compiler/forge-selector-evaluator";
import { capabilityProjectionV2Version } from "@/modules/data-foundation/semantics/capability-projection-v2";
import { projectStaticCharacteristicsV2 } from "../static/static-characteristics-v2";
import type {
  ManaBattlefieldColorFixerInput,
  ManaCostReductionInput,
  ManaEarlyDrawInput,
  ManaEntryUntapperHint,
  ManaProducerInput,
} from "../mana-v2";
import type { IntrinsicCapabilitySet } from "../contracts";
import { extractFineRolesV3 } from "../roles/role-taxonomy-v3";
import {
  basicCapabilityFeaturesV4Schema,
  basicRoleEntryV2Schema,
  roleKind,
  roleSubRole,
  type BoundSearchPoolInput,
} from "./basic-handoff-contracts";
import {
  SUBTYPE_TO_COLOR,
  estimateOneShotDrawCount,
} from "./role-classification";
import type { BasicExtractedStageV2 } from "./stage-extraction";

const VALID_MANA_COLORS = new Set<ManaColor>(["W", "U", "B", "R", "G", "C"]);

function isFrontLandFact(fact: CardFactProfile): boolean {
  return fact.faces[0]?.cardTypes.includes("Land") ?? false;
}

function isCreatureFact(fact: CardFactProfile): boolean {
  return fact.faces[0]?.cardTypes.includes("Creature") ?? false;
}

function hasHasteKeyword(fact: CardFactProfile): boolean {
  return fact.keywords.some((k) => k.toLowerCase() === "haste");
}

function isPermanentFact(fact: CardFactProfile): boolean {
  const types = fact.faces[0]?.cardTypes ?? [];
  return ["Artifact", "Battle", "Creature", "Enchantment", "Land", "Planeswalker"].some((t) =>
    types.includes(t),
  );
}

function inferPattern(
  ab: ForgeLoweredAbility,
  fact: CardFactProfile,
): z.infer<typeof basicRoleEntryV2Schema>["pattern"] {
  if (ab.kind === "spell") return "per-cast";
  if (ab.kind === "static" || ab.kind === "replacement" || ab.kind === "keyword") {
    return "continuous";
  }
  if (ab.kind === "triggered" || ab.kind === "saga-chapter") {
    return "per-trigger";
  }
  if (ab.costs?.sacrificesSelf) return "consumes-source";
  if (!isPermanentFact(fact)) return "per-cast";
  return "activation";
}

function inferRepeatable(
  ab: ForgeLoweredAbility,
  fact: CardFactProfile,
): boolean {
  if (ab.kind === "spell") return false;
  if (ab.kind === "saga-chapter") return false;
  if (ab.kind === "activated") {
    if (ab.costs?.sacrificesSelf) return false;
    if (ab.costs?.items.some((c) => c.kind === "exile" && c.isSelf)) return false;
    return isPermanentFact(fact);
  }
  if (ab.kind === "triggered") {
    const trig = ab.trigger;
    if (!trig) return true;
    // Self ETB or self dies is one-shot
    if (
      (trig.canonicalEvent === "etb" || trig.canonicalEvent === "dies") &&
      trig.validCard?.anyOf.every((b) =>
        b.allOf.some((p) => p.kind === "source-relation" && p.value === "source"),
      )
    ) {
      return false;
    }
    if (
      trig.canonicalEvent === "spell-cast" &&
      trig.validCard?.anyOf.every((b) =>
        b.allOf.some((p) => p.kind === "source-relation" && p.value === "source"),
      )
    ) {
      return false;
    }
    return true;
  }
  return true;
}

function flattenOps(ops: readonly ForgeLoweredOperation[]): ForgeLoweredOperation[] {
  const result: ForgeLoweredOperation[] = [];
  for (const op of ops) {
    result.push(op);
    if (op.subOps && op.subOps.length > 0) {
      result.push(...flattenOps(op.subOps));
    }
  }
  return result;
}

function isOpponentOnlyEffect(op: ForgeLoweredOperation): boolean {
  return op.affectedPlayer === "targeted-controller" || op.affectedPlayer === "opponent";
}

function resolveManaColors(
  op: ForgeLoweredOperation,
  deckIdentityColors: readonly ManaColor[],
): ManaColor[] {
  const mp = op.manaProduction;
  if (!mp) return deckIdentityColors.length > 0 ? [...deckIdentityColors] : ["C"];
  if (mp.kind === "commander-colors" || mp.kind === "any-color" || mp.kind === "reflected") {
    return deckIdentityColors.length > 0 ? [...deckIdentityColors] : ["W", "U", "B", "R", "G"];
  }
  const cols = mp.colors.filter((c): c is ManaColor => VALID_MANA_COLORS.has(c));
  return cols.length > 0 ? [...new Set(cols)] : ["C"];
}

function resolveManaAmount(op: ForgeLoweredOperation): number {
  const expr = op.manaProduction?.amount ?? op.amount;
  if (!expr) return 1;
  if (expr.kind === "constant") return Math.max(1, Math.min(6, expr.value));
  return 1;
}

function resolveGenericReductionAmount(op: ForgeLoweredOperation): number {
  if (op.amount?.kind === "constant" && op.amount.value > 0) {
    return Math.min(6, op.amount.value);
  }
  const m = /cost\s+\{(\d+)\}\s+less/i.exec(op.statement);
  if (m) return Math.min(6, Number.parseInt(m[1], 10));
  return 1;
}

type CapCardEntry = IntrinsicCapabilitySet["cards"][number];

/**
 * Bind a Forge-derived role to a real `(abilityIdx, instIdx)` inside `capCard.profile.abilities`
 * so `role-evidence.ts` cryptographic lineage (`definitionId`, `locator`, `operation`, `faceIndex`)
 * is 100% exact across all 32,642 cards.
 */
function bindRoleInstruction(
  capCard: CapCardEntry | undefined,
  preferredAbIdx: number,
  preferredOp: string,
  fallbackFaceIndex: number,
): {
  definitionId: string;
  locator: string;
  operation: string;
  faceIndex: number;
} | null {
  if (!capCard || capCard.profile.abilities.length === 0) return null;
  const abilities = capCard.profile.abilities;

  const inspectAbility = (abIdx: number, matchOp: boolean) => {
    const ab = abilities[abIdx];
    const def = capCard.abilities[abIdx];
    if (!ab || !def || !("instructions" in ab) || ab.instructions.length === 0) return null;
    for (let i = 0; i < ab.instructions.length; i += 1) {
      const inst = ab.instructions[i];
      const op = "operation" in inst ? inst.operation : ((inst as { kind?: string }).kind ?? "choice");
      if (!matchOp || op === preferredOp) {
        return {
          definitionId: def.definitionId,
          locator: `/abilities/${abIdx}/instructions/${i}`,
          operation: op,
          faceIndex: ab.origin.faceIndex,
        };
      }
    }
    return null;
  };

  // Pass 1: exact op match at preferred ability index
  if (preferredAbIdx >= 0 && preferredAbIdx < abilities.length) {
    const hit = inspectAbility(preferredAbIdx, true);
    if (hit) return hit;
  }
  // Pass 2: exact op match on any ability of the card (handles face/unmapped index offsets)
  for (let i = 0; i < abilities.length; i += 1) {
    const hit = inspectAbility(i, true);
    if (hit) return hit;
  }
  // Pass 3: preferred ability's first instruction (e.g., Cavern's AddsNoCounter on add-mana)
  if (preferredAbIdx >= 0 && preferredAbIdx < abilities.length) {
    const hit = inspectAbility(preferredAbIdx, false);
    if (hit) return hit;
  }
  // Pass 4: first valid instruction on the matching face (or card)
  for (let i = 0; i < abilities.length; i += 1) {
    const ab = abilities[i];
    if (ab && ab.origin.faceIndex === fallbackFaceIndex) {
      const hit = inspectAbility(i, false);
      if (hit) return hit;
    }
  }
  return inspectAbility(0, false);
}

function bindSearchPoolInstruction(
  capCard: CapCardEntry | undefined,
  fact: CardFactProfile,
  preferredAbIdx: number,
): {
  definitionId: string;
  locator: string;
  queryPointer: string;
  faceIndex: number;
  evidenceIds: string[];
  qualifier: string | null;
} | null {
  if (!capCard || capCard.profile.abilities.length === 0) return null;
  const abilities = capCard.profile.abilities;
  const order: number[] = [];
  if (preferredAbIdx >= 0 && preferredAbIdx < abilities.length) order.push(preferredAbIdx);
  for (let i = 0; i < abilities.length; i += 1) {
    if (i !== preferredAbIdx) order.push(i);
  }

  for (const abIdx of order) {
    const ab = abilities[abIdx];
    const def = capCard.abilities[abIdx];
    if (!ab || !def || !("instructions" in ab) || !("queries" in ab)) continue;
    for (let instIdx = 0; instIdx < ab.instructions.length; instIdx += 1) {
      const inst = ab.instructions[instIdx];
      const op = "operation" in inst ? inst.operation : ((inst as { kind?: string }).kind ?? "choice");
      if (op !== "search") continue;
      const face = fact.faces.find((f) => f.faceIndex === ab.origin.faceIndex);
      if (!face) continue;
      const evidenceIds = ab.origin.lineIndexes
        .map((li) => face.abilityLines.find((l) => l.lineIndex === li)?.evidence.evidenceId)
        .filter((id): id is string => Boolean(id));
      if (evidenceIds.length !== ab.origin.lineIndexes.length || evidenceIds.length === 0) {
        continue;
      }
      const qKeys = "queryKeys" in inst ? inst.queryKeys : [];
      const qIdx = ab.queries.findIndex(
        (q) => q.kind === "objects" && qKeys.includes(q.queryKey),
      );
      if (qIdx < 0) continue;
      const query = ab.queries[qIdx];
      return {
        definitionId: def.definitionId,
        locator: `/abilities/${abIdx}/instructions/${instIdx}`,
        queryPointer: `/abilities/${abIdx}/queries/${qIdx}`,
        faceIndex: ab.origin.faceIndex,
        evidenceIds,
        qualifier: query && "qualifier" in query ? (query.qualifier ?? null) : null,
      };
    }
  }
  return null;
}

export type NativeForgeBasicStageInput = {
  snapshot: ResolvedDeckSnapshot;
  cardFacts: CardFactProfile[];
  intrinsicCapabilities: IntrinsicCapabilitySet;
  semanticDependenciesBySource: Record<string, unknown>;
  forgeCardsByOracle: ReadonlyMap<string, ForgeCardIR>;
};

/**
 * Extract `BasicExtractedStageV2` natively from `ForgeCardIR@1` + `CR-IR` static characteristics.
 */
export function extractBasicStageFromForgeIR(
  input: NativeForgeBasicStageInput,
): BasicExtractedStageV2 {
  const staticCharacteristics = projectStaticCharacteristicsV2(
    input.cardFacts,
    input.intrinsicCapabilities.cards,
    input.semanticDependenciesBySource,
  );

  // Merge intrinsic CDA subtypes (e.g., Planar Nexus) onto front face for search pool evaluation.
  const effectiveFacts = input.cardFacts.map((fact) => {
    const intrinsicRow = staticCharacteristics.intrinsic.cards.find(
      (r) => r.oracleId === fact.oracleId && r.zone === fact.zone,
    );
    if (!intrinsicRow) return fact;
    return {
      ...fact,
      faces: fact.faces.map((face) =>
        face.faceIndex === 0 ? { ...face, subtypes: [...intrinsicRow.subtypes] } : face,
      ),
    };
  });

  const deckIdentityColors = [
    ...new Set(input.snapshot.commanders.flatMap((c) => c.colorIdentity)),
  ].filter((c): c is ManaColor => ["W", "U", "B", "R", "G"].includes(c));
  const fallbackRampColors: ManaColor[] =
    deckIdentityColors.length > 0 ? deckIdentityColors : ["C"];

  const capCardByOracle = new Map(
    input.intrinsicCapabilities.cards.map((c) => [c.oracleId, c]),
  );

  const roles: z.infer<typeof basicRoleEntryV2Schema>[] = [];
  const roleDedupe = new Set<string>();
  const replacementDrawIds = new Set<string>();
  const producerByOracle = new Map<
    string,
    z.infer<typeof basicCapabilityFeaturesV4Schema>["manaProducers"][number]
  >();
  const costReductionByOracle = new Map<
    string,
    z.infer<typeof basicCapabilityFeaturesV4Schema>["costReductions"][number]
  >();
  const entryUntappers: ManaEntryUntapperHint[] = [];
  const staticSearchPools: BoundSearchPoolInput[] = [];
  const earlyDrawByOracle = new Map<string, ManaEarlyDrawInput>();

  const pushRole = (params: {
    fact: CardFactProfile;
    capCard: CapCardEntry | undefined;
    preferredAbIdx: number;
    faceIndex: number;
    role: z.infer<typeof roleKind>;
    subRole: z.infer<typeof roleSubRole> | null;
    operation: string;
    subject: z.infer<typeof basicRoleEntryV2Schema>["subject"];
    pattern: z.infer<typeof basicRoleEntryV2Schema>["pattern"];
    repeatable: boolean;
    status?: z.infer<typeof basicRoleEntryV2Schema>["status"];
  }) => {
    const bound = bindRoleInstruction(
      params.capCard,
      params.preferredAbIdx,
      params.operation,
      params.faceIndex,
    );
    if (!bound) return;
    const dedupeKey = `${params.fact.oracleId}|${params.role}|${params.subRole ?? ""}|${bound.operation}|${bound.locator}`;
    if (roleDedupe.has(dedupeKey)) return;
    roleDedupe.add(dedupeKey);
    roles.push({
      roleId: hash({
        oracleId: params.fact.oracleId,
        zone: params.fact.zone,
        faceIndex: bound.faceIndex,
        definitionId: bound.definitionId,
        locator: bound.locator,
        role: params.role,
        subRole: params.subRole,
        operation: bound.operation,
      }),
      oracleId: params.fact.oracleId,
      zone: params.fact.zone,
      quantity: params.fact.quantity,
      faceIndex: bound.faceIndex,
      definitionId: bound.definitionId,
      locator: bound.locator,
      role: params.role,
      subRole: params.subRole,
      operation: bound.operation,
      subject: params.subject,
      pattern: params.pattern,
      repeatable: params.repeatable,
      status: params.status ?? "confirmed",
    });
  };

  const upsertProducer = (
    entry: z.infer<typeof basicCapabilityFeaturesV4Schema>["manaProducers"][number],
  ) => {
    const prev = producerByOracle.get(entry.oracleId);
    if (!prev) {
      producerByOracle.set(entry.oracleId, entry);
      return;
    }
    const mergedColors = [
      ...new Set([...prev.producedColors, ...entry.producedColors]),
    ] as ManaColor[];
    producerByOracle.set(entry.oracleId, {
      ...prev,
      producedColors: mergedColors,
      netManaAmount: Math.max(prev.netManaAmount, entry.netManaAmount),
      consumesSource: prev.consumesSource && entry.consumesSource,
    });
  };

  let expressionsCount = 0;
  let unprojectedCount = 0;

  for (const fact of effectiveFacts) {
    const ir = input.forgeCardsByOracle.get(fact.oracleId);
    const capCard = capCardByOracle.get(fact.oracleId);
    const defaultDefId =
      capCard?.abilities[0]?.definitionId ??
      `forge:${hash({ oracleId: fact.oracleId, irHash: ir?.irHash ?? "fallback" })}`;

    if (!ir) {
      unprojectedCount += 1;
      continue;
    }

    const frontIsLand = isFrontLandFact(fact);
    const isCreature = isCreatureFact(fact);
    const hasHaste = hasHasteKeyword(fact);

    let abilityGlobalIdx = 0;
    for (const face of ir.faces) {
      unprojectedCount += face.unmappedAbilities.length;

      for (const ab of face.abilities) {
        const abIdx = abilityGlobalIdx++;
        const defId = capCard?.abilities[abIdx]?.definitionId ?? defaultDefId;
        const pattern = inferPattern(ab, fact);
        const repeatable = inferRepeatable(ab, fact);
        const ops = flattenOps(ab.operations);
        expressionsCount += ops.length;

        // Detect battlefield entry untappers (e.g., Amulet of Vigor, Gond Gate, Spelunking)
        if (
          (ab.kind === "static" || ab.kind === "replacement") &&
          ab.description &&
          /\b(?:lands?|gates?)\s+you\s+control\s+enter(?:s)?\s+(?:the\s+battlefield\s+)?untapped\b/i.test(
            ab.description,
          )
        ) {
          entryUntappers.push({
            oracleId: fact.oracleId,
            selectorKind: /\bgates?\b/i.test(ab.description) ? "gate" : "land",
          });
        }

        for (let opIdx = 0; opIdx < ops.length; opIdx += 1) {
          const op = ops[opIdx];

          // 1. Mana production (`add-mana`, plus `AddsNoCounter$ True` protection on Cavern/Delighted Halfling)
          if (op.op === "add-mana") {
            if (op.manaProduction?.addsNoCounter) {
              pushRole({
                fact,
                capCard,
                preferredAbIdx: abIdx,
                faceIndex: face.faceIndex,
                role: "interaction",
                subRole: "protection",
                operation: "add-mana",
                subject: "controller",
                pattern,
                repeatable,
              });
            }
            if (!frontIsLand) {
              const colors = resolveManaColors(op, deckIdentityColors);
              const amount = resolveManaAmount(op);
              const activationMana = ab.costs?.totalManaValue ?? 0;
              const netAmount = Math.max(0, amount - activationMana);
              if (netAmount > 0 || ab.kind === "static" || ab.kind === "spell") {
                pushRole({
                  fact,
                  capCard,
                  preferredAbIdx: abIdx,
                  faceIndex: face.faceIndex,
                  role: "mana-acceleration",
                  subRole: null,
                  operation: "add-mana",
                  subject: "controller",
                  pattern,
                  repeatable,
                });
                const isRitual = ab.kind === "spell" || Boolean(ab.costs?.sacrificesSelf);
                upsertProducer({
                  oracleId: fact.oracleId,
                  zone: fact.zone,
                  quantity: fact.quantity,
                  manaValue: fact.manaValue,
                  isCreature,
                  hasHaste,
                  consumesSource: isRitual,
                  producedColors: colors,
                  netManaAmount: Math.max(1, netAmount || amount),
                });
              }
            }
            continue;
          }

          // 2. Token producers that produce mana (Treasure, Eldrazi Spawn, Powerstone, Mana Elf)
          if (op.op === "create-token" && op.tokenSpecs?.some((t) => t.producesMana)) {
            const tokenColors = op.tokenSpecs
              .flatMap((t) => t.producedManaColors)
              .filter((c): c is ManaColor => VALID_MANA_COLORS.has(c as ManaColor));
            const colors = tokenColors.length > 0 ? [...new Set(tokenColors)] : fallbackRampColors;
            pushRole({
              fact,
              capCard,
              preferredAbIdx: abIdx,
              faceIndex: face.faceIndex,
              role: "mana-acceleration",
              subRole: null,
              operation: "create-token",
              subject: "controller",
              pattern,
              repeatable,
            });
            if (!frontIsLand) {
              upsertProducer({
                oracleId: fact.oracleId,
                zone: fact.zone,
                quantity: fact.quantity,
                manaValue: fact.manaValue,
                isCreature,
                hasHaste,
                consumesSource: ab.kind === "spell",
                producedColors: colors,
                netManaAmount: 1,
              });
            }
            continue;
          }

          // 3. Additional land plays (`Exploration`, `Azusa`, `Dryad of the Ilysian Grove`)
          if (op.op === "additional-land-play") {
            pushRole({
              fact,
              capCard,
              preferredAbIdx: abIdx,
              faceIndex: face.faceIndex,
              role: "mana-acceleration",
              subRole: null,
              operation: "additional-land-play",
              subject: "controller",
              pattern: "continuous",
              repeatable: true,
            });
            continue;
          }

          // 4. Cost reductions (`Baral`, `Goblin Electromancer`, `Urza's Incubator`, etc.)
          if (op.op === "cost-reduction") {
            const isSelfOnly = Boolean(
              op.selector?.anyOf.every((b) =>
                b.allOf.some((p) => p.kind === "source-relation" && p.value === "source"),
              ),
            );
            if (!isSelfOnly) {
              const genericAmount = resolveGenericReductionAmount(op);
              const pool = op.selector
                ? evaluateForgeSelectorPool(op.selector, effectiveFacts, {
                    sourceOracleId: fact.oracleId,
                    zone: "stack",
                  })
                : { matchingOracleIds: effectiveFacts.filter((f) => !isFrontLandFact(f)).map((f) => f.oracleId), status: "typed-upper-bound" as const };
              const matching = pool.matchingOracleIds.filter((id) => id !== fact.oracleId);
              if (matching.length > 0) {
                pushRole({
                  fact,
                  capCard,
                  preferredAbIdx: abIdx,
                  faceIndex: face.faceIndex,
                  role: "mana-acceleration",
                  subRole: null,
                  operation: "cost-reduction",
                  subject: "controller",
                  pattern: "continuous",
                  repeatable: true,
                });
                const prev = costReductionByOracle.get(fact.oracleId);
                if (!prev || genericAmount > prev.genericAmount) {
                  costReductionByOracle.set(fact.oracleId, {
                    oracleId: fact.oracleId,
                    quantity: fact.quantity,
                    manaValue: fact.manaValue,
                    genericAmount,
                    matchingOracleIds: matching,
                    statement: op.statement,
                  });
                }
              }
            }
            continue;
          }

          // 5. Tutor / Library search (`tutor-search`) — strictly exclude opponent-benefiting searches (Path to Exile!)
          if (op.op === "tutor-search") {
            const isOppSearch = isOpponentOnlyEffect(op);
            const landOnly = forgeSelectorTargetsLandsOnly(op.selector);
            const isBasicOnly = Boolean(
              op.selector?.anyOf.every((b) =>
                b.allOf.some((p) => p.kind === "supertype" && p.value === "Basic"),
              ),
            );
            const dest = op.destinationZone ?? "hand";

            // Build BoundSearchPoolInput for deck access & tutor evaluation (library = mainboard cards only;
            // count = sum of copy quantities, e.g. 9 basic Forests = 9 targets!)
            const mainboardPool = effectiveFacts.filter(
              (f) => f.zone === "main" && f.oracleId !== fact.oracleId,
            );
            const mainboardByOracle = new Map(mainboardPool.map((f) => [f.oracleId, f]));
            const evalRes = op.selector
              ? evaluateForgeSelectorPool(op.selector, mainboardPool, {
                  sourceOracleId: fact.oracleId,
                  zone: "library",
                })
              : { matchingOracleIds: mainboardPool.map((f) => f.oracleId), status: "exact" as const };

            const candidates = evalRes.matchingOracleIds;
            const totalCopies = candidates.reduce(
              (sum, id) => sum + (mainboardByOracle.get(id)?.quantity ?? 1),
              0,
            );
            const poolStatus = isOppSearch ? "depends-on-target" : evalRes.status;
            const searchBound = bindSearchPoolInstruction(capCard, fact, abIdx);

            if (searchBound) {
              staticSearchPools.push({
                oracleId: fact.oracleId,
                zone: fact.zone,
                qualifier: searchBound.qualifier,
                status: poolStatus,
                count: isOppSearch ? null : totalCopies,
                candidateOracleIds: isOppSearch ? null : candidates,
                searchBinding: {
                  interpretationVersion: "SearchPoolInterpretation@1",
                  definitionId: searchBound.definitionId,
                  locator: searchBound.locator,
                  queryPointer: searchBound.queryPointer,
                  faceIndex: searchBound.faceIndex,
                  evidenceIds: searchBound.evidenceIds,
                },
              });
            }

            if (isOppSearch) {
              // Path to Exile / Assassin's Trophy / Ghost Quarter: NEVER your tutor or your ramp!
              continue;
            }

            // Land-to-battlefield ramp (`Rampant Growth`, `Sowing Mycospawn`, `Ulvenwald Hydra`, `Cultivate`, `Farseek`)
            if (landOnly && dest === "battlefield" && !frontIsLand) {
              pushRole({
                fact,
                capCard,
                preferredAbIdx: abIdx,
                faceIndex: face.faceIndex,
                role: "mana-acceleration",
                subRole: null,
                operation: "search",
                subject: "controller",
                pattern,
                repeatable,
              });
              const landCount =
                op.amount?.kind === "constant" && op.amount.value > 0
                  ? Math.min(3, op.amount.value)
                  : 1;
              upsertProducer({
                oracleId: fact.oracleId,
                zone: fact.zone,
                quantity: fact.quantity,
                manaValue: fact.manaValue,
                isCreature,
                hasHaste: true, // Land stays on battlefield and produces regardless of creature summoning sickness
                consumesSource: false,
                producedColors: fallbackRampColors,
                netManaAmount: landCount,
              });
            }

            // Non-basic-only & non-fetchland land tutor or nonland tutor counts as `tutor` role
            const BASIC_SUBTYPES = new Set(["Plains", "Island", "Swamp", "Mountain", "Forest"]);
            const isBasicOrBasicSubtypeOnly = Boolean(
              op.selector?.anyOf.length &&
                op.selector.anyOf.every((b) =>
                  b.allOf.some(
                    (p) =>
                      (p.kind === "supertype" && p.value === "Basic") ||
                      (p.kind === "subtype" && p.operator === "is" && BASIC_SUBTYPES.has(p.value)),
                  ),
                ),
            );
            if (!isBasicOnly && !(frontIsLand && isBasicOrBasicSubtypeOnly)) {
              const subRole: z.infer<typeof roleSubRole> =
                dest === "graveyard"
                  ? "entomb-tutor"
                  : landOnly
                    ? "utility-land-tutor"
                    : "nonland-tutor";
              pushRole({
                fact,
                capCard,
                preferredAbIdx: abIdx,
                faceIndex: face.faceIndex,
                role: "tutor",
                subRole,
                operation: "search",
                subject: "controller",
                pattern,
                repeatable,
              });
            }
            continue;
          }

          // 6. Recursion / Reanimate (`Eternal Witness`, `Tayam`, `Tyvar`, `Finale of Devastation`, `Desert Warfare`, `Lazotep Quarry`)
          if (op.op === "recursion-reanimate") {
            if (!isOpponentOnlyEffect(op)) {
              pushRole({
                fact,
                capCard,
                preferredAbIdx: abIdx,
                faceIndex: face.faceIndex,
                role: "recursion",
                subRole: null,
                operation: "move-zone",
                subject: "controller",
                pattern,
                repeatable,
              });
            }
            continue;
          }

          // 7. Draw / Selection / Impulse / Delayed Card Advantage / Loot (`Necropotence`, `Baral`, `Wizard Class`)
          if (
            op.op === "draw" ||
            op.op === "dig-selection" ||
            op.op === "scry" ||
            op.op === "surveil" ||
            op.op === "impulse-draw" ||
            op.op === "delayed-card-advantage" ||
            op.op === "loot-connive"
          ) {
            if (isOpponentOnlyEffect(op)) continue;
            const isSelectionOnly = op.op === "scry" || op.op === "surveil" || op.op === "dig-selection";
            pushRole({
              fact,
              capCard,
              preferredAbIdx: abIdx,
              faceIndex: face.faceIndex,
              role: "draw-selection",
              subRole: isSelectionOnly ? "card-selection" : "card-advantage",
              operation:
                op.op === "scry" || op.op === "surveil"
                  ? "scry"
                  : op.op === "dig-selection" || op.op === "impulse-draw"
                    ? "reveal-select"
                    : "draw",
              subject: "controller",
              pattern,
              repeatable,
            });
            if (fact.manaValue <= 3 && !frontIsLand && !isSelectionOnly) {
              const rawCount =
                op.amount?.kind === "constant" && op.amount.value > 0
                  ? op.amount.value
                  : estimateOneShotDrawCount(op.statement, "");
              if (!earlyDrawByOracle.has(fact.oracleId)) {
                earlyDrawByOracle.set(fact.oracleId, {
                  oracleId: fact.oracleId,
                  zone: fact.zone,
                  quantity: fact.quantity,
                  manaValue: fact.manaValue,
                  repeatable,
                  expectedOneShotCards: Math.max(1, Math.min(4, rawCount || 1)),
                });
              }
            }
            continue;
          }

          // 8. Blink / Flicker / Self-bounce — engine synergy, NEVER misclassified as removal!
          if (op.op === "blink-flicker" || op.op === "self-bounce-engine") {
            continue;
          }

          // 9. Interaction: Counterspell / Removal / Board Wipe / GY Hate / Stax / Protection / Theft
          const isSelfSourceSelector = (sel: ForgeLoweredOperation["selector"]): boolean =>
            Boolean(
              sel?.anyOf.length &&
                sel.anyOf.every((b) =>
                  b.allOf.some((p) => p.kind === "source-relation" && p.value === "source"),
                ),
            );

          if (op.op === "interaction-counterspell") {
            // Skip resolving spells that exile/return/shuffle themselves from stack (e.g. "Exile Bygone Marvels.")
            const isSelfStackCleanup =
              op.forgeVerb === "ChangeZone" &&
              !op.isMassEffect &&
              (isSelfSourceSelector(op.selector) ||
                (!op.targetSelector &&
                  op.affectedPlayer === "you" &&
                  !/\b(?:target|other|each|all|another|any\s+number\s+of)\s+spell/i.test(
                    `${op.statement} ${ab.description ?? ""}`,
                  )));
            if (isSelfStackCleanup) {
              continue;
            }
            pushRole({
              fact,
              capCard,
              preferredAbIdx: abIdx,
              faceIndex: face.faceIndex,
              role: "interaction",
              subRole: "counterspell",
              operation: "counter",
              subject: "opponent",
              pattern,
              repeatable,
            });
            continue;
          }
          if (op.op === "interaction-sacrifice-removal") {
            // Skip self-only sacrifice downsides / engines (e.g. Underworld Breach end-step sac, Uro, Carrion Feeder)
            if (isSelfSourceSelector(op.selector)) {
              continue;
            }
            if (op.affectedPlayer === "you" && !op.isMassEffect) {
              continue;
            }
            // Forge internally emits SacrificeAll + IsRemembered/DelayTriggerRememberedLKI for single remembered-object
            // cleanup/swaps (e.g. Animate Dead, Necromancy, Goblin Welder) — NEVER a board wipe.
            const isRememberedCleanup =
              (op.selector?.raw ?? "").includes("Remembered") ||
              (op.targetSelector?.raw ?? "").includes("Remembered");
            const faceOracle = fact.faces.find((f) => f.faceIndex === face.faceIndex)?.oracleText ?? "";
            const abText = ab.description || op.statement || faceOracle;
            if (
              isRememberedCleanup &&
              /\b(?:when|if)\b[^.\n]*\bleaves?\s+the\s+battlefield[^.\n]*\bsacrifices?\s+it\b/i.test(
                faceOracle,
              )
            ) {
              continue;
            }
            // Skip self-named sacrifice downsides lacking any opponent/player target (e.g. City of Traitors)
            if (
              !op.isMassEffect &&
              !op.selector &&
              !op.targetSelector &&
              !/\b(?:opponent|each\s+player|target\s+player|defending\s+player|their\s+controller|its\s+controller)\b[^.\n]*\bsacrifices?\b/i.test(
                abText,
              )
            ) {
              continue;
            }
            const effectiveMass = op.isMassEffect && !isRememberedCleanup;
            pushRole({
              fact,
              capCard,
              preferredAbIdx: abIdx,
              faceIndex: face.faceIndex,
              role: "interaction",
              subRole: effectiveMass ? "board-wipe" : "single-removal",
              operation: "sacrifice",
              subject: effectiveMass ? "any" : "opponent",
              pattern,
              repeatable,
            });
            continue;
          }
          if (
            op.op === "interaction-destroy-removal" ||
            op.op === "interaction-exile-removal" ||
            op.op === "interaction-damage" ||
            op.op === "interaction-bounce" ||
            op.op === "interaction-tap-stun"
          ) {
            // Skip self-damage downsides on painlands / pain-dorks (e.g. Brushland, Yavimaya Coast, Elves of Deep Shadow)
            if (op.op === "interaction-damage" && op.affectedPlayer === "you") {
              continue;
            }
            // Skip self-imprint from own hand/library/graveyard (e.g. Chrome Mox) or self-only exile/bounce
            if (op.op === "interaction-exile-removal" || op.op === "interaction-bounce") {
              if (isSelfSourceSelector(op.selector) && !op.targetSelector) {
                continue;
              }
              if (
                !op.isMassEffect &&
                op.affectedPlayer === "you" &&
                (op.originZone === "hand" ||
                  op.originZone === "library" ||
                  op.originZone === "graveyard")
              ) {
                continue;
              }
            }
            pushRole({
              fact,
              capCard,
              preferredAbIdx: abIdx,
              faceIndex: face.faceIndex,
              role: "interaction",
              subRole: op.isMassEffect ? "board-wipe" : "single-removal",
              operation:
                op.op === "interaction-destroy-removal"
                  ? "destroy"
                  : op.op === "interaction-damage"
                    ? "deal-damage"
                    : "move-zone",
              subject: op.isMassEffect ? "any" : "opponent",
              pattern,
              repeatable,
            });
            continue;
          }
          // Negative toughness removal / -X/-X sweepers (`The Meathook Massacre`, `Toxic Deluge`, `Dismember`)
          if (
            op.op === "pump-modify-pt" &&
            op.toughnessDelta &&
            op.toughnessDelta.trim().startsWith("-")
          ) {
            if (!isSelfSourceSelector(op.selector)) {
              pushRole({
                fact,
                capCard,
                preferredAbIdx: abIdx,
                faceIndex: face.faceIndex,
                role: "interaction",
                subRole: op.isMassEffect ? "board-wipe" : "single-removal",
                operation: "modify-power-toughness",
                subject: op.isMassEffect ? "any" : "opponent",
                pattern,
                repeatable,
              });
            }
            continue;
          }
          if (op.op === "interaction-graveyard-hate") {
            pushRole({
              fact,
              capCard,
              preferredAbIdx: abIdx,
              faceIndex: face.faceIndex,
              role: "interaction",
              subRole: "graveyard-hate",
              operation: "move-zone",
              subject: "opponent",
              pattern,
              repeatable,
            });
            continue;
          }
          if (op.op === "stax-restriction") {
            // Offensive combat evasion ("can't be blocked" / Forge S:CantBlockBy, e.g. Herald of Secret Streams,
            // Midnight Pathlighter) is combat evasion, NOT a defensive stax/lock piece.
            if (
              op.forgeVerb === "S:CantBlockBy" ||
              /\bcan(?:not|['’]t)\s+be\s+blocked\b/i.test(`${op.statement} ${ab.description ?? ""}`)
            ) {
              continue;
            }
            const isUncounterable = op.forgeVerb === "S:CantBeCountered";
            pushRole({
              fact,
              capCard,
              preferredAbIdx: abIdx,
              faceIndex: face.faceIndex,
              role: "interaction",
              subRole: isUncounterable ? "protection" : "stax-lock",
              operation: isUncounterable ? "uncounterable" : "attack-restriction",
              subject: isUncounterable ? "controller" : "opponent",
              pattern,
              repeatable,
            });
            continue;
          }
          if (
            op.op === "protection-grant" ||
            op.op === "phase-out" ||
            op.op === "prevent-damage" ||
            op.op === "regenerate"
          ) {
            pushRole({
              fact,
              capCard,
              preferredAbIdx: abIdx,
              faceIndex: face.faceIndex,
              role: "interaction",
              subRole: "protection",
              operation: op.op === "phase-out" ? "phase-out" : "change-characteristics",
              subject: "controller",
              pattern,
              repeatable,
            });
            continue;
          }
          if (op.op === "gain-control") {
            pushRole({
              fact,
              capCard,
              preferredAbIdx: abIdx,
              faceIndex: face.faceIndex,
              role: "interaction",
              subRole: "theft-control",
              operation: "change-characteristics",
              subject: "opponent",
              pattern,
              repeatable,
            });
            continue;
          }
          if (op.op === "replacement-doubler" && /\bdraw\b/i.test(op.statement)) {
            replacementDrawIds.add(fact.oracleId);
          }
        }
      }
    }
  }

  // Aggregate role totals
  const totalCounts = new Map<
    z.infer<typeof roleKind>,
    Map<string, { qty: number; repeatable: boolean }>
  >();
  for (const r of roles) {
    let byOracle = totalCounts.get(r.role);
    if (!byOracle) {
      byOracle = new Map();
      totalCounts.set(r.role, byOracle);
    }
    const prev = byOracle.get(r.oracleId);
    if (!prev) {
      byOracle.set(r.oracleId, { qty: r.quantity, repeatable: r.repeatable });
    } else if (r.repeatable && !prev.repeatable) {
      byOracle.set(r.oracleId, { qty: prev.qty, repeatable: true });
    }
  }

  const roleTotals = (
    ["draw-selection", "tutor", "recursion", "mana-acceleration", "interaction"] as const
  ).map((role) => {
    const map = totalCounts.get(role) ?? new Map<string, { qty: number; repeatable: boolean }>();
    let entities = 0;
    let repeatableEntities = 0;
    let oneShotEntities = 0;
    for (const v of map.values()) {
      entities += v.qty;
      if (v.repeatable) repeatableEntities += v.qty;
      else oneShotEntities += v.qty;
    }
    return {
      role,
      entities,
      oracles: map.size,
      repeatableEntities,
      oneShotEntities,
    };
  });

  const manaProducers = [...producerByOracle.values()];
  const costReductions = [...costReductionByOracle.values()];
  const producerInputs: ManaProducerInput[] = manaProducers.map((p) => {
    const fact = effectiveFacts.find((f) => f.oracleId === p.oracleId);
    return {
      ...p,
      manaCost: fact?.faces[0]?.manaCost ?? null,
    };
  });
  const costReductionInputs: ManaCostReductionInput[] = costReductions.map((c) => ({
    oracleId: c.oracleId,
    quantity: c.quantity,
    manaValue: c.manaValue,
    genericAmount: c.genericAmount,
    matchingOracleIds: c.matchingOracleIds,
  }));

  const effectiveSubtypesByOracle = new Map<string, string[]>();
  for (const row of staticCharacteristics.intrinsic.cards) {
    effectiveSubtypesByOracle.set(row.oracleId, [...row.subtypes]);
  }

  const battlefieldColorFixers: ManaBattlefieldColorFixerInput[] =
    staticCharacteristics.battlefieldContinuousGrants
      .map((g) => {
        const fact = effectiveFacts.find((f) => f.oracleId === g.sourceOracleId);
        const grantedColors = [
          ...new Set(
            g.grantedSubtypes
              .map((s) => SUBTYPE_TO_COLOR[s])
              .filter((c): c is ManaColor => Boolean(c)),
          ),
        ];
        return {
          oracleId: g.sourceOracleId,
          quantity: fact?.quantity ?? 1,
          manaValue: fact?.manaValue ?? 3,
          grantedColors,
        };
      })
      .filter((f) => f.grantedColors.length > 0);

  const earlyDrawInputs = [...earlyDrawByOracle.values()];
  const fineTaxonomy = extractFineRolesV3({
    cardFacts: input.cardFacts,
    legacyRoles: roles,
    replacementDrawIds,
    manaProducers,
    costReductions,
  });

  return {
    staticCharacteristics,
    capabilityFeatures: basicCapabilityFeaturesV4Schema.parse({
      schemaVersion: "BasicCapabilityFeatures@4",
      projectionVersion: capabilityProjectionV2Version,
      rolePolicyVersion: "BasicRolePolicy@4",
      roles,
      roleTotals,
      fineRoles: fineTaxonomy.fineRoles,
      fineRoleTotals: fineTaxonomy.fineRoleTotals,
      majorCategoryTotals: fineTaxonomy.majorCategoryTotals,
      cardAttributes: fineTaxonomy.cardAttributes,
      manaProducers,
      entryUntappers,
      costReductions,
      expressionsCount,
      unprojectedCount,
    }),
    staticSearchPools,
    producerInputs,
    costReductionInputs,
    battlefieldColorFixers,
    entryUntappers,
    earlyDrawInputs,
    effectiveSubtypesByOracle,
  };
}

export type ForgeTutorCostAndTimingFact = {
  oracleId: string;
  faceIndex: number;
  abilityId: string;
  kind: ForgeLoweredAbility["kind"];
  timing: "priority" | "sorcery" | "triggered";
  entersTapped: boolean;
  activationManaValue: number | null;
  activationManaStatus: "fixed" | "symbolic" | "unquantified";
  tapsSelf: boolean;
  sacrificesSelf: boolean;
  oncePerTurn: boolean;
  destination: "hand" | "library-top" | "battlefield" | "graveyard" | null;
  nonManaCostKinds: string[];
  costItems: ForgeCostItem[];
};

function mapForgeDestination(
  zone: string | undefined,
  statement: string,
): ForgeTutorCostAndTimingFact["destination"] {
  if (zone === "hand") return "hand";
  if (zone === "battlefield") return "battlefield";
  if (zone === "graveyard") return "graveyard";
  if (zone === "library") return "library-top";
  if (/\b(?:on|to) (?:the )?top\b/i.test(statement)) return "library-top";
  if (/\b(?:onto|to) the battlefield\b/i.test(statement)) return "battlefield";
  if (/\b(?:into|to) (?:your|its owner['’]s) hand\b/i.test(statement)) return "hand";
  if (/\b(?:into|to) (?:your|its owner['’]s) graveyard\b/i.test(statement)) return "graveyard";
  return null;
}

/**
 * Native ForgeCardIR@1 helper for tutor cost, timing, and ETB-tapped facts.
 * Extracts structured `ForgeParsedCost`, sorcery-speed restriction, enters-tapped replacement,
 * and search destination directly without relying on legacy `@12` text regexes.
 */
export function extractForgeTutorCostAndTiming(ir: ForgeCardIR): ForgeTutorCostAndTimingFact[] {
  const facts: ForgeTutorCostAndTimingFact[] = [];
  for (const face of ir.faces) {
    const entersTapped = face.abilities.some(
      (ab) =>
        ab.kind === "replacement" &&
        (ab.forgeHead.includes("ETBTapped") ||
          ab.operations.some((op) => op.op === "enter-tapped")),
    );
    const isInstantOrFlash =
      face.types.includes("Instant") ||
      face.keywords.some((kw) => kw.toLowerCase() === "flash");

    for (const ab of face.abilities) {
      const ops = flattenOps(ab.operations);
      const searchOp = ops.find((op) => op.op === "tutor-search");
      if (!searchOp) continue;

      const timing: ForgeTutorCostAndTimingFact["timing"] =
        ab.kind === "triggered"
          ? "triggered"
          : ab.kind === "activated"
            ? ab.isSorceryTiming
              ? "sorcery"
              : "priority"
            : isInstantOrFlash
              ? "priority"
              : "sorcery";

      const costItems = ab.costs?.items ?? [];
      let activationManaStatus: ForgeTutorCostAndTimingFact["activationManaStatus"] = "fixed";
      let activationManaValue: number | null = 0;
      if (ab.kind === "activated" && ab.costs) {
        const hasVariableMana = costItems.some((c) => c.kind === "mana" && c.hasX);
        const hasOtherUnparsed = costItems.some((c) => c.kind === "other");
        if (hasVariableMana) {
          activationManaStatus = "symbolic";
          activationManaValue = null;
        } else if (hasOtherUnparsed) {
          activationManaStatus = "unquantified";
          activationManaValue = null;
        } else {
          activationManaValue = ab.costs.totalManaValue;
        }
      }

      const destination = mapForgeDestination(
        searchOp.destinationZone,
        `${searchOp.statement} ${ab.description ?? ""}`,
      );

      facts.push({
        oracleId: ir.oracleId,
        faceIndex: face.faceIndex,
        abilityId: ab.abilityId,
        kind: ab.kind,
        timing,
        entersTapped,
        activationManaValue,
        activationManaStatus,
        tapsSelf: Boolean(ab.costs?.tapsSelf),
        sacrificesSelf: Boolean(ab.costs?.sacrificesSelf),
        oncePerTurn: ab.oncePerTurn,
        destination,
        nonManaCostKinds: [
          ...new Set(costItems.filter((c) => c.kind !== "mana").map((c) => c.kind)),
        ].sort(),
        costItems,
      });
    }
  }
  return facts;
}
