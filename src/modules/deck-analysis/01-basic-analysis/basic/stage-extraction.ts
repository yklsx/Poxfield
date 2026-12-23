import { PROTECTION_ATTACHMENT_PROJECTION_POLICY } from "../roles/modes/protection-modes";
import {
  projectDrawTriggerFactorsV4,
  projectDrawTriggerFactorsV3,
  projectDrawTriggerFactorsV2,
  projectDrawTriggerFactors,
  projectDrawScalingReferences,
  projectHandDrawMode,
  projectAdditionalRoleFacts,
  projectTopLibraryRoleFacts,
  projectStackInteractionModes,
  projectLifecycleRoleModes,
  isDescriptiveSearchQualifier,
} from "../roles/role-evidence";
import { isNonrestrictingSearchQualifier } from "../roles/search-pool-interpretation";
import { projectTutorUseFacts } from "../roles/tutor-use-facts";
import { z } from "zod";
import { projectInteractionModes } from "../roles/modes/interaction-modes";
import { ROLE_EFFECTIVENESS_V4_POLICY } from "../roles/role-effectiveness-policy";
import {
  projectResourceAccessModes,
  projectTopLibraryAccessModes,
} from "../roles/modes/resource-access-modes";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import { type CardFactProfile, type ResolvedDeckSnapshot } from "@/lib/workflow/contracts";
import { type ManaColor } from "@/lib/tier0/mana";
import {
  matchesSelectorOnCard,
  type SelectorAst,
} from "@/modules/data-foundation/semantics/selector-evaluator";
import {
  projectCardCapabilitiesV2,
  capabilityProjectionV2Version,
} from "@/modules/data-foundation/semantics/capability-projection-v2";
import {
  projectStaticCharacteristicsV2,
  staticCharacteristicsV2Schema,
} from "../static/static-characteristics-v2";
import {
  type ManaBattlefieldColorFixerInput,
  type ManaCostReductionInput,
  type ManaEarlyDrawInput,
  type ManaEntryUntapperHint,
  type ManaProducerInput,
} from "../mana-v2";
import { type BasicAnalysisHandoff, type IntrinsicCapabilitySet } from "../contracts";
import { extractFineRolesV3 } from "../roles/role-taxonomy-v3";
import {
  roleKind,
  basicRoleEntryV2Schema,
  basicCapabilityFeaturesV2Schema,
  basicCapabilityFeaturesV4Schema,
  type BoundSearchPoolInput,
} from "./basic-handoff-contracts";
import {
  inferSubject,
  extractLocationZones,
  escapeRegExp,
  stripReminderAndQuotes,
  parseManaSymbolsMv,
  parseSagaEarliestChapter,
  parseSpreeModeExtraMv,
  estimateOneShotDrawCount,
  extractActivationManaCost,
  isSelfOnlyCostReduction,
  isSelfOnlySacrifice,
  queryRefersToSource,
  abilityConsumesSelf,
  abilityReturnsSelfToHand,
  isOneShotSelfEtbAbility,
  isOneShotTriggeredOrLimitedAbility,
  isSelfOnlyUncounterable,
  classifyRoleV2,
  abilityPattern,
  isRepeatableRole,
  selectorOnlyBasicOrBasicSubtypes,
  selectorOnlyLands,
  PURE_BASIC_OR_TYPED_LAND_SEARCH_RX,
  estimateLandsToBattlefield,
  SUBTYPE_TO_COLOR,
  querySearchesLand,
} from "./role-classification";

export type BasicExtractedStageV2 = {
  drawPaymentScopes?: "DrawTriggerFactors@2";
  drawTriggerOpportunities?: "DrawTriggerOpportunityPolicy@1";
  protectionAttachmentReferences?: "ProtectionAttachmentProjectionPolicy@1";
  drawChoiceReferences?: "PerCardDrawChoicePolicy@1";
  searchPoolInterpretation?: "SearchPoolInterpretation@1";
  tutorUseFacts?: ReturnType<typeof projectTutorUseFacts>;
  drawTriggerFactors?:
    | ReturnType<typeof projectDrawTriggerFactors>
    | ReturnType<typeof projectDrawTriggerFactorsV2>
    | ReturnType<typeof projectDrawTriggerFactorsV3>
    | ReturnType<typeof projectDrawTriggerFactorsV4>;
  drawScalingReferences?: ReturnType<typeof projectDrawScalingReferences>;
  conditionalInteractionModes?: ReturnType<typeof projectInteractionModes>;
  lifecycleRoleModes?: ReturnType<typeof projectLifecycleRoleModes>;
  stackInteractionModes?: ReturnType<typeof projectStackInteractionModes>;
  resourceAccessModes?: ReturnType<typeof projectResourceAccessModes>;
  topLibraryAccessModes?: ReturnType<typeof projectTopLibraryAccessModes>;
  staticCharacteristics: z.infer<typeof staticCharacteristicsV2Schema>;
  capabilityFeatures:
    | z.infer<typeof basicCapabilityFeaturesV2Schema>
    | z.infer<typeof basicCapabilityFeaturesV4Schema>;
  staticSearchPools: BoundSearchPoolInput[];
  producerInputs: ManaProducerInput[];
  costReductionInputs: ManaCostReductionInput[];
  battlefieldColorFixers: ManaBattlefieldColorFixerInput[];
  entryUntappers: ManaEntryUntapperHint[];
  earlyDrawInputs: ManaEarlyDrawInput[];
  effectiveSubtypesByOracle: Map<string, string[]>;
};

/**
 * Pure deterministic stage (`B-01@2.0.0`) extracting static characteristics, generic capability projections,
 * roles, deduplicated mana/ramp producers, deck-wide cost reductions, battlefield color fixers, and search pools.
 */
export type BasicStageInput = {
  snapshot: ResolvedDeckSnapshot;
  cardFacts: CardFactProfile[];
  intrinsicCapabilities: IntrinsicCapabilitySet;
  semanticDependenciesBySource: Record<string, unknown>;
};
export function extractBasicStageV2(
  input: BasicStageInput,
): BasicExtractedStageV2 & { capabilityFeatures: z.infer<typeof basicCapabilityFeaturesV2Schema> };
export function extractBasicStageV2(
  input: BasicStageInput,
  drawPolicy:
    | "legacy"
    | "bound-hand-draw"
    | "bound-library-access"
    | "bound-stack-interactions"
    | "bound-lifecycle-roles"
    | "bound-conditional-roles"
    | "bound-draw-scaling"
    | "bound-draw-triggers"
    | "bound-tutor-facts"
    | "bound-tutor-targets"
    | "bound-draw-payments"
    | "bound-draw-opportunities"
    | "bound-draw-choices"
    | "bound-protection-equipment",
): BasicExtractedStageV2;
export function extractBasicStageV2(
  input: BasicStageInput,
  drawPolicy:
    | "legacy"
    | "bound-hand-draw"
    | "bound-library-access"
    | "bound-stack-interactions"
    | "bound-lifecycle-roles"
    | "bound-conditional-roles"
    | "bound-draw-scaling"
    | "bound-draw-triggers"
    | "bound-tutor-facts"
    | "bound-tutor-targets"
    | "bound-draw-payments"
    | "bound-draw-opportunities"
    | "bound-draw-choices"
    | "bound-protection-equipment" = "legacy",
): BasicExtractedStageV2 {
  const protectionAttachmentReferences = drawPolicy === "bound-protection-equipment";
  if (protectionAttachmentReferences) drawPolicy = "bound-draw-choices";
  const staticCharacteristics = projectStaticCharacteristicsV2(
    input.cardFacts,
    input.intrinsicCapabilities.cards,
    input.semanticDependenciesBySource,
  );

  // Merge intrinsic CDA subtypes onto front face for search pool evaluation.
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

  const factsById = new Map(effectiveFacts.map((f) => [f.oracleId, f]));
  const intrinsicFactsById = new Map(
    collectIntrinsicFacts(input.cardFacts).map((f) => [f.oracleId, f]),
  );
  const projections = input.intrinsicCapabilities.cards.map((card) => {
    const intrinsic = intrinsicFactsById.get(card.oracleId);
    if (!intrinsic) throw new Error(`Missing intrinsic facts for capability ${card.oracleId}.`);
    return projectCardCapabilitiesV2({ facts: intrinsic, card });
  });

  const deckIdentityColors = [
    ...new Set(input.snapshot.commanders.flatMap((c) => c.colorIdentity)),
  ].filter((c): c is ManaColor => ["W", "U", "B", "R", "G"].includes(c));
  const fallbackRampColors: ManaColor[] =
    deckIdentityColors.length > 0 ? deckIdentityColors : ["C"];
  const commanderFacts = effectiveFacts.filter((f) => f.zone === "command");
  const commanderMaxManaValue =
    commanderFacts.length > 0 ? Math.max(...commanderFacts.map((f) => f.manaValue)) : undefined;

  const roles: z.infer<typeof basicRoleEntryV2Schema>[] = [];
  const replacementDrawIds = new Set<string>();
  const producerByOracle = new Map<
    string,
    z.infer<typeof basicCapabilityFeaturesV2Schema>["manaProducers"][number]
  >();
  const upsertProducer = (
    entry: z.infer<typeof basicCapabilityFeaturesV2Schema>["manaProducers"][number],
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

  const entryUntappers: ManaEntryUntapperHint[] = [];
  const costReductionByOracle = new Map<
    string,
    z.infer<typeof basicCapabilityFeaturesV2Schema>["costReductions"][number]
  >();
  const staticSearchPools: BoundSearchPoolInput[] = [];
  const earlyDrawByOracle = new Map<string, ManaEarlyDrawInput>();

  const cleanAstStatementTokens = (raw: string): string =>
    raw
      .replace(/\s*\((?:[qv]\d+(?:\s*\/\s*[qv]\d+)*)\)/gi, "")
      .replace(/\bchosen\s+in\s+a\d+\b/gi, "chosen as it enters")
      .replace(/\s{2,}/g, " ")
      .trim();

  const refineSearchPoolByQualifier = (
    candidates: readonly CardFactProfile[],
    qualifier: string | null,
    sourceFact?: CardFactProfile,
    selector?: SelectorAst,
  ): { filtered: CardFactProfile[]; refinedExact: boolean } => {
    if (!qualifier) return { filtered: [...candidates], refinedExact: false };
    if (
      [
        "bound-tutor-targets",
        "bound-draw-payments",
        "bound-draw-opportunities",
        "bound-draw-choices",
      ].includes(drawPolicy) &&
      isNonrestrictingSearchQualifier(qualifier, selector)
    )
      return { filtered: [...candidates], refinedExact: true };
    if (drawPolicy !== "legacy" && isDescriptiveSearchQualifier(qualifier)) {
      return { filtered: [...candidates], refinedExact: true };
    }
    const cleanedQ = cleanAstStatementTokens(qualifier);
    const qLower = cleanedQ.toLowerCase();
    // Exact named-card searches (e.g. Kassandra, Eagle Bearer -> "a card named The Spear of Leonidas",
    // Gisela / Bruna / Squad / Partners With).
    const namedMatch =
      /\b(?:card|creature|artifact|enchantment|land|planeswalker)\s+named\s+([^.,;]+?)(?:\s+(?:in|from|and|onto|into|to)\b|$)/i.exec(
        cleanedQ,
      );
    if (namedMatch) {
      const targetName = namedMatch[1].trim().toLowerCase();
      const filtered = candidates.filter(
        (c) =>
          c.name.toLowerCase() === targetName ||
          c.faces.some((f) => f.name.toLowerCase() === targetName),
      );
      return { filtered, refinedExact: true };
    }
    // Transmute & same-MV searches (e.g. Netherborn Phalanx: "with the same mana value as this discarded card").
    // Must run BEFORE the dynamic "discarded" short-circuit below!
    if (
      sourceFact &&
      /\bsame\s+mana\s+value\s+as\s+(?:this|the)\s+(?:discarded\s+)?card\b/i.test(qLower)
    ) {
      const targetMv = sourceFact.manaValue;
      return { filtered: candidates.filter((c) => c.manaValue === targetMv), refinedExact: true };
    }
    // Keyword-restricted searches (e.g. Quiet Speculation "with flashback", Cycling, Madness, Mutate, Storm, Kicker, Buyback, Morph, Suspend)
    // Must match actual card keywords or standalone keyword ability lines, NEVER prose mentioning "cards with flashback" / "gain flashback".
    const kwMatch =
      /\bwith\s+(flashback|cycling|madness|mutate|storm|cascade|kicker|buyback|morph|suspend|rebound|overload|foretell|plot|adventure|escape|delve|convoke|affinity)\b/i.exec(
        qLower,
      );
    if (kwMatch) {
      const kw = kwMatch[1].toLowerCase();
      const standaloneKwRx = new RegExp(
        `(?:^|\\n)\\s*${escapeRegExp(kw)}(?:\\s*(?:\\{|\\d|[—–-]|$))`,
        "i",
      );
      const filtered = candidates.filter(
        (c) =>
          c.keywords.some((k) => k.toLowerCase() === kw) ||
          c.faces.some((f) => standaloneKwRx.test(stripReminderAndQuotes(f.oracleText ?? ""))),
      );
      return { filtered, refinedExact: true };
    }
    // Dynamic sacrificed-creature / variable-offset MV searches (e.g. Birthing Pod, Prime Speaker Vannifar,
    // Neoform: "mana value equal to 1 plus the sacrificed creature's mana value") must NOT be misparsed
    // as literal "mana value equal to 1". Filter only by the guaranteed lower bound (`>= offset`) as a typed upper bound.
    const mvPlusMatch = /\bmana\s+value\s+(?:equal\s+to\s+)?(\d+)\s+plus\b/i.exec(qLower);
    if (mvPlusMatch) {
      const minMv = Number(mvPlusMatch[1]);
      return { filtered: candidates.filter((c) => c.manaValue >= minMv), refinedExact: false };
    }
    if (/\bmana\s+value\b[^,.\n]*\b(?:plus|minus|sacrificed|exiled|discarded|x)\b/i.test(qLower)) {
      return { filtered: [...candidates], refinedExact: false };
    }
    const mvMax = /\bmana\s+value\s+(\d+)\s+or\s+less\b/i.exec(qLower);
    if (mvMax) {
      const cap = Number(mvMax[1]);
      return { filtered: candidates.filter((c) => c.manaValue <= cap), refinedExact: false };
    }
    const mvExact =
      /\bmana\s+value\s+(?:equal\s+to\s+)?(\d+)\b(?!\s+(?:or|plus|minus|more|less\s+than|greater\s+than)\b|\s*[+\-])/i.exec(
        qLower,
      );
    if (mvExact) {
      const exact = Number(mvExact[1]);
      return { filtered: candidates.filter((c) => c.manaValue === exact), refinedExact: false };
    }
    const powerMax = /\bpower\s+(\d+)\s+or\s+less\b/i.exec(qLower);
    if (powerMax) {
      const cap = Number(powerMax[1]);
      return {
        filtered: candidates.filter((c) => {
          const p = c.faces[0]?.power;
          if (p == null) return false;
          const n = Number(p);
          return Number.isFinite(n) && n <= cap;
        }),
        refinedExact: true,
      };
    }
    const toughnessMax = /\btoughness\s+(\d+)\s+or\s+less\b/i.exec(qLower);
    if (toughnessMax) {
      const cap = Number(toughnessMax[1]);
      return {
        filtered: candidates.filter((c) => {
          const t = c.faces[0]?.toughness;
          if (t == null) return false;
          const n = Number(t);
          return Number.isFinite(n) && n <= cap;
        }),
        refinedExact: true,
      };
    }
    return { filtered: [...candidates], refinedExact: false };
  };

  const totalCounts = new Map<
    z.infer<typeof roleKind>,
    Map<string, { qty: number; repeatable: boolean }>
  >();
  let expressionsCount = 0;
  let unprojectedCount = 0;

  for (const [cardIdx, projected] of projections.entries()) {
    const fact = factsById.get(projected.oracleId)!;
    const card = input.intrinsicCapabilities.cards[cardIdx];
    expressionsCount += projected.expressions.length;
    unprojectedCount += projected.coverage.filter((c) => c.status === "unprojected").length;

    const cardHasCopyOrCastFromLinked = card.profile.abilities.some(
      (ab) =>
        "instructions" in ab &&
        ab.instructions.some((inst) => {
          const op = "operation" in inst ? inst.operation : inst.kind;
          return op === "copy-spell" || op === "cast-permission";
        }) &&
        "queries" in ab &&
        ab.queries.some((q) => q.kind === "objects" && q.location?.kind === "linked-group"),
    );

    for (const expr of projected.expressions) {
      if (
        expr.kind === "entry-replacement" &&
        "sourceWindow" in expr &&
        expr.sourceWindow === "already-on-battlefield"
      ) {
        entryUntappers.push({
          oracleId: fact.oracleId,
          selectorKind: (expr.selector as { kind: "land" | "gate" }).kind,
        });
      }
      if (
        expr.kind === "cost-reduction" &&
        "genericAmount" in expr &&
        typeof expr.genericAmount === "number" &&
        expr.genericAmount > 0
      ) {
        if ("isSelfOnly" in expr && expr.isSelfOnly === true) continue;
        const defId = expr.evidence.definitionId;
        const abilityIdx = projected.abilities.findIndex((a) => a.definitionId === defId);
        const ability = abilityIdx >= 0 ? card.profile.abilities[abilityIdx] : undefined;
        const qKey =
          "spellQueryKey" in expr && typeof expr.spellQueryKey === "string"
            ? expr.spellQueryKey
            : null;
        const query =
          ability && "queries" in ability && qKey
            ? ability.queries.find((q) => q.queryKey === qKey && q.kind === "objects")
            : undefined;
        const rawStmt = "statement" in expr ? String(expr.statement) : "Cost reduction";
        const stmt = cleanAstStatementTokens(rawStmt);
        const qualText = `${rawStmt} ${query && "qualifier" in query ? String(query.qualifier ?? "") : ""}`;
        let matchedFacts = effectiveFacts
          .filter(
            (cand) => cand.oracleId !== fact.oracleId && !cand.faces[0].cardTypes.includes("Land"),
          )
          .filter((cand) => {
            if (query && "objects" in query && query.objects) {
              return (
                matchesSelectorOnCard(query.objects as SelectorAst, cand, {
                  sourceOracleId: fact.oracleId,
                  zone: "stack",
                  commanderMaxManaValue,
                }) === true
              );
            }
            const types = cand.faces[0]?.cardTypes ?? [];
            if (/\benchantment spells?\b/i.test(stmt)) return types.includes("Enchantment");
            if (/\binstant and sorcery spells?\b/i.test(stmt))
              return types.includes("Instant") || types.includes("Sorcery");
            if (/\bartifact spells?\b/i.test(stmt)) return types.includes("Artifact");
            if (/\bcreature spells?\b/i.test(stmt)) return types.includes("Creature");
            return false;
          });

        // Singleton-aware scoping for "same name as that spell in your graveyard" (e.g. Locket of Yesterdays):
        // only cards with >= 2 copies in the deck can ever have another same-named copy in your graveyard.
        if (/\bsame\s+name\s+as\s+that\s+spell\s+in\s+your\s+graveyard\b/i.test(qualText)) {
          matchedFacts = matchedFacts.filter((cand) => cand.quantity >= 2);
        }
        // Single-chosen-card-type reducers (e.g. Cloud Key): match only the deck's single largest eligible card type.
        else if (
          /\b(?:of\s+the\s+chosen\s+(?:card\s+)?type|card\s+type\s+chosen)\b/i.test(qualText)
        ) {
          const candidateTypes = ["Artifact", "Creature", "Enchantment", "Instant", "Sorcery"];
          let bestType: string | null = null;
          let bestCopies = 0;
          for (const ct of candidateTypes) {
            const copies = matchedFacts
              .filter((cand) => cand.faces[0]?.cardTypes.includes(ct))
              .reduce((sum, cand) => sum + cand.quantity, 0);
            if (copies > bestCopies) {
              bestCopies = copies;
              bestType = ct;
            }
          }
          if (bestType) {
            matchedFacts = matchedFacts.filter((cand) =>
              cand.faces[0]?.cardTypes.includes(bestType!),
            );
          }
        }

        const matchingOracleIds = matchedFacts.map((cand) => cand.oracleId);
        if (matchingOracleIds.length === 0) continue;
        // Deduplicate cost reducers by oracleId (e.g. Ral front static + back +1 loyalty should not double-count Ral).
        const prevRed = costReductionByOracle.get(fact.oracleId);
        if (
          !prevRed ||
          expr.genericAmount > prevRed.genericAmount ||
          matchingOracleIds.length > prevRed.matchingOracleIds.length
        ) {
          costReductionByOracle.set(fact.oracleId, {
            oracleId: fact.oracleId,
            quantity: fact.quantity,
            manaValue: fact.manaValue,
            genericAmount: expr.genericAmount,
            matchingOracleIds,
            statement: stmt,
          });
        }
      }
    }

    const frontFace = fact.faces[0];
    const frontOracleText = frontFace?.oracleText ?? "";
    for (const [abIdx, ability] of card.profile.abilities.entries()) {
      const origin = projected.abilities[abIdx];
      if (!("instructions" in ability)) continue;
      const abilityFace = fact.faces[origin.faceIndex] ?? frontFace;
      const faceTypes = abilityFace?.cardTypes ?? frontFace.cardTypes;
      const faceSubtypes = abilityFace?.subtypes ?? frontFace.subtypes;
      const originLineIndexes =
        "origin" in ability && ability.origin && "lineIndexes" in ability.origin
          ? (ability.origin.lineIndexes as readonly number[])
          : [];
      const sourceLineText =
        originLineIndexes
          .map((idx) => abilityFace?.abilityLines.find((l) => l.lineIndex === idx)?.text ?? "")
          .filter(Boolean)
          .join("\n") || frontOracleText;

      const abilityWithMeta = ability as {
        kind: string;
        costs?: ReadonlyArray<{ kind?: string; queryKey?: string }>;
        events?: ReadonlyArray<{ kind: string; statement: string; queryKeys: readonly string[] }>;
        queries?: ReadonlyArray<{
          queryKey: string;
          kind: string;
          selection?: string;
          qualifier?: string | null;
          objects?: unknown;
          location?: { kind: string; zone?: string; zones?: string[] };
        }>;
        functionScope?: { kind: string; zones?: readonly string[] };
      };
      const pattern = abilityPattern(abilityWithMeta, sourceLineText, fact.name);
      const isLand = faceTypes.includes("Land");
      const isOneShotSelfEtb = isOneShotSelfEtbAbility(abilityWithMeta, fact.name);
      const isOneShot = isOneShotTriggeredOrLimitedAbility(
        abilityWithMeta,
        fact.name,
        faceSubtypes,
        sourceLineText,
        frontOracleText,
      );
      const repeatable = isRepeatableRole(pattern, faceTypes, isOneShot);
      const activationManaCost =
        ability.kind === "activated" ? extractActivationManaCost(sourceLineText) : 0;
      const handDrawMode =
        drawPolicy !== "legacy" && ability.kind === "activated"
          ? projectHandDrawMode(ability)
          : null;
      const abilityHasSearch = ability.instructions.some(
        (inst) => ("operation" in inst ? inst.operation : inst.kind) === "search",
      );
      const abilityHasDraw = ability.instructions.some(
        (inst) => ("operation" in inst ? inst.operation : inst.kind) === "draw",
      );
      const hasSelfSacOrDiscardCost = abilityConsumesSelf(
        abilityWithMeta,
        sourceLineText,
        fact.name,
      );
      const hasSelfReturnCost = abilityReturnsSelfToHand(
        abilityWithMeta,
        sourceLineText,
        fact.name,
      );
      const isHandOnlyActivation =
        ability.kind === "activated" &&
        (/^(?:Channel|(?:Basic\s+land|[A-Za-z]*)cycling)\b/i.test(sourceLineText.trim()) ||
          /\b(?:exile|discard)\s+[^:.\n]*\bfrom\s+your\s+hand\b/i.test(
            stripReminderAndQuotes(sourceLineText),
          ) ||
          Boolean(
            abilityWithMeta.functionScope?.kind === "zones" &&
            abilityWithMeta.functionScope.zones?.includes("hand") &&
            !abilityWithMeta.functionScope.zones?.includes("battlefield"),
          ) ||
          Boolean(
            (abilityWithMeta.queries?.length ?? 0) > 0 &&
            abilityWithMeta.queries?.every(
              (q) =>
                q.kind === "objects" && q.location?.kind === "zone" && q.location.zone === "hand",
            ),
          ));
      const isTriggeredCastCounter =
        ability.kind === "triggered" &&
        Boolean(abilityWithMeta.events?.some((e) => e.kind === "spell-cast"));
      const abilityStatementsJoined = ability.instructions
        .map((i) => ("statement" in i ? i.statement : ""))
        .join(" ");
      const isWardOrSelfTargetCounter =
        ability.kind === "triggered" &&
        (/\bward(?:\s*[\{—–-]|\s+\d|\b)/i.test(`${sourceLineText} ${abilityStatementsJoined}`) ||
          (Boolean(
            abilityWithMeta.events?.some(
              (e) =>
                e.kind === "becomes-target" || /\bbecomes?\s+the\s+target\b/i.test(e.statement),
            ),
          ) &&
            /\bunless\s+(?:that\s+player|that\s+opponent|its\s+controller|the\s+opponent)\s+pays?\b/i.test(
              abilityStatementsJoined,
            )));
      const abilityExilesOwnLibrary = ability.instructions.some((inst) => {
        const op = "operation" in inst ? inst.operation : inst.kind;
        const st = "statement" in inst ? inst.statement : "";
        if (op !== "move-zone" && op !== "exile-linked") return false;
        const iKeys = "queryKeys" in inst ? (inst.queryKeys as readonly string[]) : [];
        const iQueries =
          "queries" in ability ? ability.queries.filter((q) => iKeys.includes(q.queryKey)) : [];
        const fromOpponentLib =
          iQueries.some(
            (q) =>
              q.kind === "objects" &&
              [
                "opponent",
                "each-opponent",
                "target-opponent",
                "target-controller",
                "event-player",
              ].includes(String(q.perspective ?? "")),
          ) || /\b(?:opponent['’]s|that\s+player['’]s)\s+library\b/i.test(st);
        if (fromOpponentLib) return false;
        const fromOwnLib =
          iQueries.some(
            (q) =>
              q.kind === "objects" &&
              q.perspective === "you" &&
              q.location &&
              (q.location.kind === "zone"
                ? q.location.zone === "library"
                : q.location.kind === "zones" && q.location.zones.includes("library")),
          ) || /\byour\s+library\b/i.test(st);
        return fromOwnLib && /\bexile\b/i.test(st);
      });
      const isTransformedMinusLoyalty =
        fact.layout === "transform" &&
        origin.faceIndex > 0 &&
        /^\[?[-\u2212]\d+\]?:/.test(sourceLineText.trim());
      const abilityFaceMv =
        fact.layout === "split" && abilityFace?.manaCost
          ? parseManaSymbolsMv(abilityFace.manaCost)
          : fact.manaValue;
      const impendingMatch = /\bimpending\s+\d+\s*[—–-]\s*((?:\{[^}]+\})+)/i.exec(
        stripReminderAndQuotes(abilityFace?.oracleText ?? frontOracleText),
      );
      const impendingMv = impendingMatch ? parseManaSymbolsMv(impendingMatch[1]) : null;
      const effectiveAbilityMv =
        impendingMv !== null ? Math.min(abilityFaceMv, impendingMv) : abilityFaceMv;

      const abilityHasLandToBattlefield = ability.instructions.some((inst) => {
        const instPlacements =
          "placements" in inst ? (inst.placements as ReadonlyArray<{ to?: string }>) : undefined;
        const instStmt = "statement" in inst ? inst.statement : "";
        return Boolean(
          instPlacements?.some((p) => p.to === "battlefield") ||
          /\bonto the battlefield\b/i.test(instStmt),
        );
      });
      const abilityFullText = ability.instructions
        .map((inst) => ("statement" in inst ? inst.statement : ""))
        .join(" ");

      for (const [clauseIdx, instruction] of ability.instructions.entries()) {
        const operation = "operation" in instruction ? instruction.operation : instruction.kind;
        const queryKeys = "queryKeys" in instruction ? instruction.queryKeys : [];
        const queries =
          "queries" in ability ? ability.queries.filter((q) => queryKeys.includes(q.queryKey)) : [];
        const statement = "statement" in instruction ? instruction.statement : "";
        const locator = `${origin.pointer}/instructions/${clauseIdx}`;
        const zones = [
          ...new Set(
            queries.flatMap((q) =>
              q.kind !== "objects"
                ? []
                : extractLocationZones(
                    q.location as
                      { kind: string; zone?: string; zones?: readonly string[] } | undefined,
                  ),
            ),
          ),
        ];
        const subject = inferSubject(operation, queries, statement);
        const placements =
          "placements" in instruction
            ? (instruction.placements as ReadonlyArray<{ to?: string }>)
            : undefined;
        const isSelfCostRed =
          operation === "cost-reduction" && isSelfOnlyCostReduction(statement, queries);
        const isSelfSac = operation === "sacrifice" && isSelfOnlySacrifice(statement, queries);
        const isSelfUncounterable =
          operation === "uncounterable" && isSelfOnlyUncounterable(statement, queries);
        const cardShortName = fact.name.split("//")[0].trim();
        const grantsToOthersOrPlayer =
          /\b(?:other\s+permanents|creatures?\s+you\s+control|permanents?\s+you\s+control|enchantments?\s+you\s+control|artifacts?\s+you\s+control|target\s+(?:creature|permanent)|you\s+(?:have|gain)\s+(?:hexproof|shroud|protection))\b/i.test(
            `${statement} ${sourceLineText}`,
          );
        const isStandaloneSelfProtectionLine =
          /^(?:hexproof|shroud|indestructible|protection\s+from\b|ward\b)/i.test(
            sourceLineText.trim(),
          ) && !grantsToOthersOrPlayer;
        const isSelfOnlyProtection =
          (operation === "grant-keyword" || operation === "change-characteristics") &&
          (isStandaloneSelfProtectionLine ||
            (queries.length === 0 && !grantsToOthersOrPlayer) ||
            (queries.length > 0 &&
              queries.every((q) => queryRefersToSource(q)) &&
              !grantsToOthersOrPlayer) ||
            ((/\b(?:this\s+(?:creature|permanent|artifact|enchantment|planeswalker|land|card)|it)\s+(?:has|gains?)\b/i.test(
              statement,
            ) ||
              new RegExp(`\\b${escapeRegExp(cardShortName)}\\s+(?:has|gains?)\\b`, "i").test(
                statement,
              )) &&
              !grantsToOthersOrPlayer));

        // Compute net mana production for nonland add-mana (deducting fixed activation mana cost like Signets {1},{T}: Add {U}{R}).
        let computedNetMana = 0;
        let computedProducedColors: ManaColor[] = fallbackRampColors;
        let isZeroNetMana = false;
        if (operation === "add-mana" && !isLand && "production" in instruction) {
          const prod = instruction.production as {
            kind: string;
            mana?: Partial<Record<ManaColor, number>>;
            options?: ReadonlyArray<Partial<Record<ManaColor, number>>>;
          };
          const cleanedStmt = cleanAstStatementTokens(statement);
          const cardProducedColors = fact.producedMana.filter((c): c is ManaColor =>
            ["W", "U", "B", "R", "G", "C"].includes(c),
          );
          computedProducedColors =
            (prod.kind === "fixed" || prod.kind === "scaled-fixed") && prod.mana
              ? Object.entries(prod.mana)
                  .filter(([, v]) => (v ?? 0) > 0)
                  .map(([k]) => k as ManaColor)
              : prod.kind === "colors-among" ||
                  prod.kind === "commander-color-identity" ||
                  prod.kind === "queried-land-mana-types"
                ? deckIdentityColors.length > 0
                  ? [...deckIdentityColors].sort()
                  : ["C"]
                : cardProducedColors.length > 0
                  ? cardProducedColors
                  : fallbackRampColors;
          const isVariableOrDoubler =
            prod.kind === "event-mana-type" ||
            prod.kind === "scaled-fixed" ||
            prod.kind === "colors-among" ||
            /\bfor each\b|\bwhere x is\b|\badditional mana\b|\badds? an additional\b/i.test(
              cleanedStmt,
            );
          const isOpponentHandRitual =
            /\bfor\s+each\s+card\s+in\s+(?:target\s+|an\s+)?opponent['’]s\s+hand\b/i.test(
              cleanedStmt,
            );
          const isStickerVowelBurst = /\bname\s+sticker\b[^.\n]*\bvowel\b/i.test(
            `${cleanedStmt} ${sourceLineText}`,
          );
          const isRepeatableLifeToMana =
            /\bpay\s+\d+\s+life\s*:\s*add\s+\{[WUBRGC]\}/i.test(sourceLineText) &&
            !/\{T\}/i.test(sourceLineText);
          const isPowerScaledMana = /\bwhere\s+x\s+is\s+the\s+greatest\s+power\b/i.test(
            `${cleanedStmt} ${sourceLineText}`,
          );
          const chooseOneMax =
            prod.kind === "choose-one" && Array.isArray(prod.options)
              ? prod.options.reduce((mx: number, opt: Record<string, number | undefined>) => {
                  const optSum = Object.values(opt ?? {}).reduce<number>(
                    (s, v) => s + (typeof v === "number" ? v : 0),
                    0,
                  );
                  return Math.max(mx, optSum);
                }, 0)
              : 0;
          const threeManaText = /\badd\s+three\s+mana\b/i.test(`${cleanedStmt} ${sourceLineText}`);
          const grossMana = isRepeatableLifeToMana
            ? 5
            : isStickerVowelBurst
              ? 4
              : isPowerScaledMana
                ? 4
                : chooseOneMax > 0
                  ? chooseOneMax
                  : threeManaText
                    ? 3
                    : prod.kind === "fixed" && prod.mana
                      ? Object.values(prod.mana).reduce((sum, v) => sum + (v ?? 0), 0)
                      : prod.kind === "colors-among"
                        ? Math.min(3, Math.max(1, deckIdentityColors.length))
                        : isOpponentHandRitual
                          ? 5
                          : isVariableOrDoubler
                            ? 2
                            : 1;
          computedNetMana = Math.max(0, grossMana - activationManaCost);
          isZeroNetMana = computedNetMana <= 0;
        }

        const abilityPutsIntoHand = /\b(?:into|to)\s+(?:your|its\s+owner['’]s)\s+hand\b/i.test(
          `${abilityFullText} ${sourceLineText}`,
        );
        const abilityDeploysTopdeckOnlyToBattlefield =
          (operation === "reveal-until" || operation === "reveal-select") &&
          abilityHasLandToBattlefield &&
          !abilityPutsIntoHand &&
          !/\b(?:on\s+top\s+of\s+your\s+library|scry|surveil|draw)\b/i.test(
            `${abilityFullText} ${sourceLineText}`,
          );

        const revealsOwnLibraryForLand =
          (operation === "reveal-until" || operation === "reveal-select") &&
          abilityHasLandToBattlefield &&
          subject === "controller" &&
          /\bland\s+card/i.test(`${abilityFullText} ${sourceLineText}`) &&
          !/\bcreature\s+card\b/i.test(`${abilityFullText} ${sourceLineText}`);

        const searchesOwnLibraryForLand =
          (operation === "search" &&
            abilityHasLandToBattlefield &&
            querySearchesLand(queries, instruction as { objects?: unknown }) &&
            subject === "controller" &&
            !queries.some(
              (q) =>
                "perspective" in q &&
                (q.perspective === "target-controller" ||
                  q.perspective === "opponent" ||
                  q.perspective === "each-opponent"),
            )) ||
          revealsOwnLibraryForLand;
        const landsToBattlefield = searchesOwnLibraryForLand
          ? estimateLandsToBattlefield(
              abilityFullText,
              sourceLineText,
              instruction as {
                placements?: ReadonlyArray<{ to?: string }>;
                queryKeys?: readonly string[];
              },
            )
          : 0;
        const landReplacesSelf = isLand && (hasSelfSacOrDiscardCost || hasSelfReturnCost);
        const netLandGain = landReplacesSelf
          ? Math.max(0, landsToBattlefield - 1)
          : landsToBattlefield;

        const libraryQueries = queries.filter(
          (q): q is Extract<(typeof queries)[number], { kind: "objects" }> =>
            q.kind === "objects" &&
            extractLocationZones(
              q.location as { kind: string; zone?: string; zones?: readonly string[] } | undefined,
            ).includes("library"),
        );
        const searchAsts: SelectorAst[] = [
          ...libraryQueries
            .map((q) => q.objects as SelectorAst | undefined)
            .filter((a): a is SelectorAst => Boolean(a)),
          ...("objects" in instruction && instruction.objects
            ? [instruction.objects as SelectorAst]
            : []),
        ];
        const textMentionsNonBasicTarget =
          /\b(?:gate|desert|cave|planet|creature|artifact|enchantment|planeswalker|instant|sorcery|nonbasic|any\s+land)\b/i.test(
            sourceLineText,
          );
        const isPureBasicOrTypedLandSearch =
          operation === "search" &&
          ((searchAsts.length > 0 &&
            searchAsts.every((ast) => selectorOnlyBasicOrBasicSubtypes(ast))) ||
            (PURE_BASIC_OR_TYPED_LAND_SEARCH_RX.test(sourceLineText) &&
              !textMentionsNonBasicTarget));
        const tutorSubRole: "nonland-tutor" | "utility-land-tutor" | "entomb-tutor" | null =
          operation !== "search"
            ? null
            : placements?.some((p) => p.to === "graveyard") ||
                (/\binto\s+your\s+graveyard\b/i.test(`${abilityFullText} ${sourceLineText}`) &&
                  !/\binto\s+your\s+hand\b|\bonto\s+the\s+battlefield\b/i.test(
                    `${abilityFullText} ${sourceLineText}`,
                  ))
              ? "entomb-tutor"
              : searchAsts.length > 0 && searchAsts.every((ast) => selectorOnlyLands(ast))
                ? "utility-land-tutor"
                : "nonland-tutor";

        const isFlashGrant =
          operation === "cast-permission" &&
          /\bas\s+though\s+(?:they|it)\s+had\s+flash\b/i.test(`${statement} ${sourceLineText}`);
        const isOpponentLibraryCast =
          (operation === "cast-permission" || operation === "play-permission") &&
          (queries.some(
            (q) =>
              q.kind === "objects" &&
              (q.perspective === "event-player" ||
                q.perspective === "opponent" ||
                q.perspective === "each-opponent"),
          ) ||
            /\bexile\s+the\s+top\s+card\s+of\s+(?:that|each\s+opponent|an\s+opponent|target\s+opponent)/i.test(
              `${abilityFullText} ${sourceLineText}`,
            ));
        const isRoomOrSplitRuleCastPermission =
          operation === "cast-permission" &&
          (/\b(?:either\s+half|split\s+card|room\s+split|castable\s+zone|reminder\s+text|709\.3a)\b/i.test(
            statement,
          ) ||
            (zones.includes("hand") &&
              queries.some((q) => queryRefersToSource(q)) &&
              (fact.layout === "split" || fact.faces.some((f) => f.subtypes.includes("Room")))));
        const isSelfFlashback =
          operation === "cast-permission" &&
          queries.some((q) => queryRefersToSource(q)) &&
          /\bflashback\b/i.test(`${abilityFullText} ${sourceLineText}`);
        const isSelfOnlyGraveyardOrExileReuse =
          (operation === "cast-permission" || operation === "move-zone") &&
          ((queries.length > 0 && queries.every((q) => queryRefersToSource(q))) ||
            /\b(?:plot\s+\{|foretell\s+\{|suspend\s+\d+|cast\s+(?:this\s+(?:card|spell)|it)\s+from\s+(?:exile|your\s+graveyard)|return\s+(?:this\s+card|it)\s+from\s+your\s+graveyard\s+to\s+your\s+hand)\b/i.test(
              `${statement} ${sourceLineText}`,
            )) &&
          !/\b(?:target\s+(?:card|creature|permanent|enchantment|artifact|instant|sorcery)|cards?\s+in\s+your\s+graveyard|other\s+cards?)\b/i.test(
            statement,
          );
        const isTopOfOwnLibraryPlay =
          (operation === "play-permission" || operation === "cast-permission") &&
          (zones.includes("library") ||
            /\bfrom\s+the\s+top\s+of\s+your\s+library\b/i.test(`${statement} ${sourceLineText}`)) &&
          !isOpponentLibraryCast;
        const isSpellCopyRedirect =
          (operation === "choice" || String(operation) === "change-target") &&
          !/\b(?:for\s+(?:target|that)\s+(?:spell|ability)|change\s+(?:a\s+|the\s+)?(?:single\s+)?target\s+of\s+target)\b/i.test(
            statement,
          ) &&
          (/\bfor\s+(?:any\s+of\s+)?the\s+cop(?:y|ies)\b/i.test(statement) ||
            /\bcopy\s+(?:target|this)\s+(?:instant|sorcery|spell)\b/i.test(
              `${abilityFullText} ${sourceLineText}`,
            ));

        const earlierInstructionExiles = ability.instructions
          .slice(0, clauseIdx)
          .some((prevInst) => {
            const pOp = "operation" in prevInst ? prevInst.operation : prevInst.kind;
            const pStmt = "statement" in prevInst ? prevInst.statement : "";
            const pPlacements =
              "placements" in prevInst
                ? (prevInst.placements as ReadonlyArray<{ to?: string }>)
                : undefined;
            return (
              (pOp === "move-zone" || pOp === "exile-linked") &&
              (Boolean(pPlacements?.some((p) => p.to === "exile")) || /\bexile\b/i.test(pStmt))
            );
          });
        const abilityExilesThenReturns =
          earlierInstructionExiles ||
          /\bexile\b[^.\n]*\bthen\s+(?:return|put)\b/i.test(
            `${abilityFullText} ${sourceLineText}`,
          ) ||
          /\bexile\b[^.\n]*\bfrom\s+your\s+hand\b[^.\n]*\bput\b[^.\n]*\bon\s+top\s+of\s+your\s+library\b/i.test(
            `${abilityFullText} ${sourceLineText}`,
          );
        const isSelfOnlyRestriction =
          queries.length > 0 && queries.every((q) => queryRefersToSource(q));
        const hasNonSourceCreatureOrPermTarget = queries.some((q) => {
          if (q.kind !== "objects" || queryRefersToSource(q) || q.selection !== "target")
            return false;
          const ast = q.objects as SelectorAst | undefined;
          if (!ast || ast.anyOf.length === 0) return true;
          return ast.anyOf.some((b) =>
            b.allOf.some(
              (p) =>
                p.kind === "card-type" &&
                ["Creature", "Planeswalker", "Battle"].includes(String(p.value)),
            ),
          );
        });
        const isSelfOnlyControlChange =
          queries.some((q) => queryRefersToSource(q)) &&
          !queries.some((q) => q.kind === "objects" && !queryRefersToSource(q));
        const hasAllObjectSelection = queries.some(
          (q) => q.kind === "objects" && q.selection === "all" && !queryRefersToSource(q),
        );
        const isSelfSourceCastPermission =
          operation === "cast-permission" &&
          queries.length > 0 &&
          queries.every((q) => queryRefersToSource(q));

        const classified = classifyRoleV2(operation, subject, statement, zones, placements, {
          isLand,
          frontOracleText,
          isSelfCostRed,
          isSelfSac,
          isOneShotSelfEtb,
          abilityHasSearch,
          isPureBasicOrTypedLandSearch,
          tutorSubRole,
          isSelfUncounterable,
          isZeroNetMana,
          abilityHasDraw,
          cardHasCopyOrCastFromLinked,
          isTriggeredCastCounter,
          isWardOrSelfTargetCounter,
          isFlashGrant,
          isOpponentLibraryCast,
          isRoomOrSplitRuleCastPermission,
          abilityExilesOwnLibrary,
          isSelfOnlyProtection,
          isSelfOnlyGraveyardOrExileReuse,
          isTopOfOwnLibraryPlay,
          isSpellCopyRedirect,
          sourceLineText,
          abilityExilesThenReturns,
          isSelfOnlyRestriction,
          hasNonSourceCreatureOrPermTarget,
          isSelfOnlyControlChange,
          abilityDeploysTopdeckOnlyToBattlefield,
          hasAllObjectSelection,
          isSelfSourceCastPermission,
        });

        // Land-token creation (e.g. Overlord of the Hauntwoods creating tapped 5-color Everywhere land tokens)
        // and controller Treasure-token creation (e.g. Storm-Kiln Artist, Ragavan, Tavern Scoundrel, Strike It Rich)
        // are genuine mana acceleration — excluding opponent-created Treasures (An Offer You Can't Refuse)
        // and net-negative one-shot cantrip/draw spells (Deadly Dispute: 2 MV + sac for 1 Treasure).
        if (operation === "create-token" && subject !== "opponent" && !isLand) {
          const oppCreatesToken =
            /\b(?:an\s+opponent|each\s+opponent|target\s+opponent|that\s+player|its\s+controller|that\s+(?:spell|creature|permanent)['’]s\s+controller)\s+creates?\b/i.test(
              statement,
            );
          if (!oppCreatesToken && /\bland\s+token\b/i.test(statement)) {
            classified.push({ role: "mana-acceleration", subRole: null });
            const landTokColors =
              /\bevery\s+basic\s+land\s+type|all\s+basic\s+land\s+types|any\s+color\b/i.test(
                statement,
              )
                ? fallbackRampColors
                : (Object.entries(SUBTYPE_TO_COLOR)
                    .filter(([sub]) => new RegExp(`\\b${sub}\\b`, "i").test(statement))
                    .map(([, col]) => col) as ManaColor[]);
            upsertProducer({
              oracleId: fact.oracleId,
              zone: fact.zone,
              quantity: fact.quantity,
              manaValue: effectiveAbilityMv,
              isCreature: false,
              hasHaste: true,
              consumesSource: false,
              producedColors: landTokColors.length > 0 ? landTokColors : fallbackRampColors,
              netManaAmount: 1,
            });
          } else if (!oppCreatesToken && /\btreasure\b/i.test(statement)) {
            const countMatch =
              /\bcreate(?:s)?\s+(a|an|one|two|three|four|five|\d+)\s+(?:tapped\s+)?(?:colorless\s+)?treasure\b/i.exec(
                statement,
              );
            const wordMap: Record<string, number> = {
              a: 1,
              an: 1,
              one: 1,
              two: 2,
              three: 3,
              four: 4,
              five: 5,
            };
            const treasureCount = countMatch
              ? (wordMap[countMatch[1].toLowerCase()] ?? Math.max(1, Number(countMatch[1]) || 1))
              : 1;
            const isRepeatableTreasure =
              repeatable && (pattern === "per-trigger" || pattern === "activation");
            const treasureConsumesCard =
              faceTypes.includes("Instant") ||
              faceTypes.includes("Sorcery") ||
              hasSelfSacOrDiscardCost;
            const isNetNegativeOneShotTreasureSpell =
              treasureConsumesCard && !isRepeatableTreasure && treasureCount < effectiveAbilityMv;
            if (!isNetNegativeOneShotTreasureSpell) {
              classified.push({ role: "mana-acceleration", subRole: null });
              if (isRepeatableTreasure || effectiveAbilityMv <= 2 || treasureCount >= 2) {
                upsertProducer({
                  oracleId: fact.oracleId,
                  zone: fact.zone,
                  quantity: fact.quantity,
                  manaValue: handDrawMode?.activationMana ?? effectiveAbilityMv,
                  ...(handDrawMode
                    ? { activationMana: handDrawMode.activationMana, consumesLandOption: isLand }
                    : {}),
                  isCreature: faceTypes.includes("Creature"),
                  hasHaste:
                    fact.keywords.some((k) => k.toLowerCase() === "haste") ||
                    isOneShotSelfEtb ||
                    /\bcast\s+or\s+copy\b|\bwhen(?:ever)?\s+you\s+cast\b/i.test(abilityFullText),
                  consumesSource: treasureConsumesCard,
                  producedColors: fallbackRampColors,
                  netManaAmount: treasureCount,
                });
              }
            }
          }
        }

        if (searchesOwnLibraryForLand && netLandGain > 0) {
          classified.push({ role: "mana-acceleration", subRole: null });
          const rampMv = isLand
            ? Math.max(1, activationManaCost + 1)
            : isHandOnlyActivation && activationManaCost > 0
              ? activationManaCost
              : !isLand && hasSelfSacOrDiscardCost && activationManaCost > 0
                ? effectiveAbilityMv + activationManaCost
                : effectiveAbilityMv;
          upsertProducer({
            oracleId: fact.oracleId,
            zone: fact.zone,
            quantity: fact.quantity,
            manaValue: rampMv,
            isCreature: false,
            hasHaste: true,
            consumesSource: false,
            producedColors: fallbackRampColors,
            netManaAmount: netLandGain,
          });
        }

        if (operation === "additional-land-play" && subject === "controller" && !isLand) {
          upsertProducer({
            oracleId: fact.oracleId,
            zone: fact.zone,
            quantity: fact.quantity,
            manaValue: effectiveAbilityMv,
            isCreature: false,
            hasHaste: true,
            consumesSource: false,
            producedColors: fallbackRampColors,
            netManaAmount: 1,
          });
        }

        const effectiveRepeatable = repeatable && !isSelfFlashback && !isTransformedMinusLoyalty;

        for (const item of classified) {
          const status =
            subject === "controller" ||
            item.role === "interaction" ||
            (item.role === "recursion" && /\bunder\s+your\s+control\b/i.test(statement)) ||
            (item.role === "draw-selection" &&
              item.subRole === "card-advantage" &&
              abilityExilesOwnLibrary) ||
            (item.role === "mana-acceleration" && operation === "create-token")
              ? ("confirmed" as const)
              : ("unresolved" as const);
          const roleId = hash({
            oracleId: fact.oracleId,
            locator,
            definitionId: origin.definitionId,
            role: item.role,
            subRole: item.subRole,
          });
          if (
            handDrawMode?.cardsToHand === 1 &&
            handDrawMode.netCards === 0 &&
            item.role === "draw-selection"
          )
            replacementDrawIds.add(roleId);
          roles.push({
            roleId,
            oracleId: fact.oracleId,
            zone: fact.zone,
            quantity: fact.quantity,
            faceIndex: origin.faceIndex,
            definitionId: origin.definitionId,
            locator,
            role: item.role,
            subRole: item.subRole,
            operation,
            subject,
            pattern,
            repeatable: effectiveRepeatable,
            status,
          });
          if (status === "confirmed") {
            const byOracle = totalCounts.get(item.role) ?? new Map();
            const prev = byOracle.get(fact.oracleId);
            // For draw-selection, count repeatableEntities strictly for true card-advantage (not pure scry/surveil selection).
            const countsAsRepeatableTotal =
              item.role === "draw-selection"
                ? effectiveRepeatable && item.subRole === "card-advantage"
                : effectiveRepeatable;
            byOracle.set(fact.oracleId, {
              qty: fact.quantity,
              repeatable: (prev?.repeatable ?? false) || countsAsRepeatableTotal,
            });
            totalCounts.set(item.role, byOracle);

            if (
              item.role === "draw-selection" &&
              item.subRole === "card-advantage" &&
              (!isLand || handDrawMode)
            ) {
              let readyTurn =
                handDrawMode?.earliestManaTurn ??
                (isHandOnlyActivation && activationManaCost > 0
                  ? Math.max(1, Math.ceil(activationManaCost))
                  : Math.max(1, Math.ceil(effectiveAbilityMv)));
              if (faceSubtypes.includes("Saga")) {
                const chapter = parseSagaEarliestChapter(sourceLineText);
                if (chapter && chapter > 1) readyTurn += chapter - 1;
              }
              const spreeExtra = parseSpreeModeExtraMv(sourceLineText);
              if (spreeExtra > 0) readyTurn += spreeExtra;

              const oneShotCards =
                handDrawMode?.cardsToHand ??
                (effectiveRepeatable ? 1 : estimateOneShotDrawCount(statement, sourceLineText));
              const existing = earlyDrawByOracle.get(fact.oracleId);
              if (!existing) {
                earlyDrawByOracle.set(fact.oracleId, {
                  oracleId: fact.oracleId,
                  zone: fact.zone,
                  quantity: fact.quantity,
                  manaValue: handDrawMode?.activationMana ?? effectiveAbilityMv,
                  ...(handDrawMode
                    ? { activationMana: handDrawMode.activationMana, consumesLandOption: isLand }
                    : {}),
                  repeatable: effectiveRepeatable,
                  readyTurn,
                  expectedOneShotCards: oneShotCards,
                });
              } else {
                const nextRepeatable = existing.repeatable || effectiveRepeatable;
                const prevReady = existing.readyTurn ?? Math.max(1, Math.ceil(existing.manaValue));
                const nextReady =
                  !existing.repeatable && effectiveRepeatable
                    ? readyTurn
                    : existing.repeatable && !effectiveRepeatable
                      ? prevReady
                      : Math.min(prevReady, readyTurn);
                earlyDrawByOracle.set(fact.oracleId, {
                  ...existing,
                  repeatable: nextRepeatable,
                  readyTurn: nextReady,
                  expectedOneShotCards: Math.max(existing.expectedOneShotCards ?? 1, oneShotCards),
                });
              }
            }
          }
        }

        if (
          operation === "add-mana" &&
          subject === "controller" &&
          !isLand &&
          "production" in instruction &&
          computedNetMana > 0
        ) {
          const effectiveMv = isHandOnlyActivation ? activationManaCost : effectiveAbilityMv;
          upsertProducer({
            oracleId: fact.oracleId,
            zone: fact.zone,
            quantity: fact.quantity,
            manaValue: effectiveMv,
            isCreature: faceTypes.includes("Creature"),
            hasHaste: fact.keywords.some((k) => k.toLowerCase() === "haste"),
            consumesSource: pattern === "consumes-source" || pattern === "per-cast",
            producedColors: computedProducedColors,
            netManaAmount: computedNetMana,
          });
        }

        if (operation === "search") {
          const bindingFor = (queryPointer: string) =>
            drawPolicy === "legacy"
              ? {}
              : {
                  searchBinding: {
                    ...([
                      "bound-tutor-targets",
                      "bound-draw-payments",
                      "bound-draw-opportunities",
                      "bound-draw-choices",
                    ].includes(drawPolicy)
                      ? { interpretationVersion: "SearchPoolInterpretation@1" as const }
                      : {}),
                    definitionId: origin.definitionId,
                    locator,
                    queryPointer,
                    faceIndex: ability.origin.faceIndex,
                    evidenceIds: ability.origin.lineIndexes.map((index) => {
                      const line = abilityFace.abilityLines.find(
                        (line) => line.lineIndex === index,
                      );
                      if (!line) throw new Error("Missing search evidence line");
                      return line.evidence.evidenceId;
                    }),
                  },
                };
          const isTargetControllerText =
            /\b(?:its|that\s+permanent['’]s|targeted\s+permanent\s+controller['’]?s?)\s+(?:controller\s+may\s+search|library)\b/i.test(
              `${statement} ${sourceLineText}`,
            );
          let pushedPool = false;
          for (const q of queries) {
            if (q.kind !== "objects") continue;
            const inLib = extractLocationZones(
              q.location as { kind: string; zone?: string; zones?: readonly string[] } | undefined,
            ).includes("library");
            if (!inLib) continue;
            pushedPool = true;
            const isTargetControllerQuery =
              q.perspective === "target-controller" ||
              q.perspective === "opponent" ||
              q.perspective === "each-opponent" ||
              isTargetControllerText ||
              /\btargeted\s+permanent\s+controller|opponent['’]s\s+library\b/i.test(
                q.qualifier ?? "",
              );
            if (isTargetControllerQuery) {
              staticSearchPools.push({
                ...bindingFor(
                  "/abilities/" +
                    abIdx +
                    "/queries/" +
                    ("queries" in ability
                      ? ability.queries.findIndex((query) => query.queryKey === q.queryKey)
                      : -1),
                ),
                oracleId: fact.oracleId,
                zone: fact.zone,
                qualifier: q.qualifier,
                status: "depends-on-target",
                count: null,
                candidateOracleIds: null,
              });
              continue;
            }
            const excludesSelfInSingleton =
              fact.quantity === 1 ||
              /\b(?:doesn['’]t\s+have\s+the\s+same\s+name\s+as|another|other\s+than)\b/i.test(
                `${statement} ${sourceLineText} ${q.qualifier ?? ""}`,
              );
            const rawCandidates = effectiveFacts
              .filter(
                (c) =>
                  c.zone === "main" && !(excludesSelfInSingleton && c.oracleId === fact.oracleId),
              )
              .filter(
                (c) =>
                  matchesSelectorOnCard(q.objects as SelectorAst, c, {
                    sourceOracleId: fact.oracleId,
                    zone: "library",
                    commanderMaxManaValue,
                  }) === true,
              );
            const hasUnknown = effectiveFacts
              .filter((c) => c.zone === "main")
              .some(
                (c) =>
                  matchesSelectorOnCard(q.objects as SelectorAst, c, {
                    sourceOracleId: fact.oracleId,
                    zone: "library",
                    commanderMaxManaValue,
                  }) === null,
              );
            const { filtered: candidates, refinedExact } = refineSearchPoolByQualifier(
              rawCandidates,
              q.qualifier ?? null,
              fact,
              q.objects as SelectorAst,
            );
            staticSearchPools.push({
              ...bindingFor(
                "/abilities/" +
                  abIdx +
                  "/queries/" +
                  ("queries" in ability
                    ? ability.queries.findIndex((query) => query.queryKey === q.queryKey)
                    : -1),
              ),
              oracleId: fact.oracleId,
              zone: fact.zone,
              qualifier: q.qualifier,
              status: hasUnknown
                ? "unsupported"
                : q.qualifier && !refinedExact
                  ? "typed-upper-bound"
                  : "exact",
              count: hasUnknown ? null : candidates.reduce((sum, c) => sum + c.quantity, 0),
              candidateOracleIds: hasUnknown ? null : candidates.map((c) => c.oracleId),
            });
          }
          // Legacy @2 search profile stores selector inline on `instruction.objects` with empty `queries`.
          if (!pushedPool && "objects" in instruction && instruction.objects) {
            const ast = instruction.objects as SelectorAst;
            const candidates = effectiveFacts
              .filter((c) => c.zone === "main")
              .filter(
                (c) =>
                  matchesSelectorOnCard(ast, c, {
                    sourceOracleId: fact.oracleId,
                    zone: "library",
                    commanderMaxManaValue,
                  }) === true,
              );
            const hasUnknown = effectiveFacts
              .filter((c) => c.zone === "main")
              .some(
                (c) =>
                  matchesSelectorOnCard(ast, c, {
                    sourceOracleId: fact.oracleId,
                    zone: "library",
                    commanderMaxManaValue,
                  }) === null,
              );
            staticSearchPools.push({
              ...bindingFor(locator + "/objects"),
              oracleId: fact.oracleId,
              zone: fact.zone,
              qualifier: null,
              status: hasUnknown ? "unsupported" : "exact",
              count: hasUnknown ? null : candidates.reduce((sum, c) => sum + c.quantity, 0),
              candidateOracleIds: hasUnknown ? null : candidates.map((c) => c.oracleId),
            });
          }
        }
      }
    }
  }

  const manaProducers = [...producerByOracle.values()];
  const costReductions = [...costReductionByOracle.values()];
  const roleTotals = roleKind.options.map((role) => {
    const entries = [...(totalCounts.get(role)?.values() ?? [])];
    return {
      role,
      entities: entries.reduce((sum, e) => sum + e.qty, 0),
      oracles: entries.length,
      repeatableEntities: entries.filter((e) => e.repeatable).reduce((sum, e) => sum + e.qty, 0),
      oneShotEntities: entries.filter((e) => !e.repeatable).reduce((sum, e) => sum + e.qty, 0),
    };
  });

  const producerInputs: ManaProducerInput[] = manaProducers.map((p) => ({
    ...p,
    manaCost: factsById.get(p.oracleId)?.faces[0]?.manaCost ?? null,
    producedColors: p.producedColors as ManaColor[],
  }));
  const effectiveSubtypesByOracle = new Map(
    staticCharacteristics.intrinsic.cards.map((c) => [c.oracleId, c.subtypes]),
  );
  const costReductionInputs: ManaCostReductionInput[] = costReductions.map((r) => ({
    oracleId: r.oracleId,
    quantity: r.quantity,
    manaValue: r.manaValue,
    genericAmount: r.genericAmount,
    matchingOracleIds: r.matchingOracleIds,
  }));
  const battlefieldColorFixers: ManaBattlefieldColorFixerInput[] =
    staticCharacteristics.battlefieldContinuousGrants
      .filter(
        (g) =>
          g.preserveExisting &&
          (g.affectedScope === "lands-you-control" || g.affectedScope === "all-lands"),
      )
      .map((g) => {
        const fact = factsById.get(g.sourceOracleId);
        const grantedColors = g.grantedSubtypes
          .map((sub) => SUBTYPE_TO_COLOR[sub])
          .filter((c): c is ManaColor => Boolean(c));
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
    boundEffects:
      drawPolicy === "legacy"
        ? undefined
        : [
            ...projectAdditionalRoleFacts(input),
            ...([
              "bound-library-access",
              "bound-stack-interactions",
              "bound-lifecycle-roles",
              "bound-conditional-roles",
              "bound-draw-scaling",
              "bound-draw-triggers",
              "bound-tutor-facts",
              "bound-tutor-targets",
              "bound-draw-payments",
              "bound-draw-opportunities",
              "bound-draw-choices",
            ].includes(drawPolicy)
              ? projectTopLibraryRoleFacts(input)
              : []),
          ],
    manaProducers,
    costReductions,
  });

  return {
    ...(protectionAttachmentReferences
      ? { protectionAttachmentReferences: PROTECTION_ATTACHMENT_PROJECTION_POLICY.version }
      : {}),
    ...(drawPolicy === "bound-draw-choices"
      ? { drawChoiceReferences: "PerCardDrawChoicePolicy@1" as const }
      : {}),
    ...(["bound-draw-opportunities", "bound-draw-choices"].includes(drawPolicy)
      ? { drawTriggerOpportunities: "DrawTriggerOpportunityPolicy@1" as const }
      : {}),
    ...(["bound-draw-payments", "bound-draw-opportunities", "bound-draw-choices"].includes(
      drawPolicy,
    )
      ? { drawPaymentScopes: "DrawTriggerFactors@2" as const }
      : {}),
    ...([
      "bound-tutor-targets",
      "bound-draw-payments",
      "bound-draw-opportunities",
      "bound-draw-choices",
    ].includes(drawPolicy)
      ? { searchPoolInterpretation: "SearchPoolInterpretation@1" as const }
      : {}),
    ...([
      "bound-tutor-facts",
      "bound-tutor-targets",
      "bound-draw-payments",
      "bound-draw-opportunities",
      "bound-draw-choices",
    ].includes(drawPolicy)
      ? {
          tutorUseFacts: projectTutorUseFacts({
            cardFacts: input.cardFacts,
            intrinsicCapabilities: input.intrinsicCapabilities,
          }),
        }
      : {}),
    ...([
      "bound-draw-triggers",
      "bound-tutor-facts",
      "bound-tutor-targets",
      "bound-draw-payments",
      "bound-draw-opportunities",
      "bound-draw-choices",
    ].includes(drawPolicy)
      ? {
          drawTriggerFactors: (drawPolicy === "bound-draw-choices"
            ? projectDrawTriggerFactorsV4
            : drawPolicy === "bound-draw-opportunities"
              ? projectDrawTriggerFactorsV3
              : drawPolicy === "bound-draw-payments"
                ? projectDrawTriggerFactorsV2
                : projectDrawTriggerFactors)({
            ...input,
            capabilityFeatures: { roles },
            staticSearchPools,
          }),
        }
      : {}),
    ...([
      "bound-draw-scaling",
      "bound-draw-triggers",
      "bound-tutor-facts",
      "bound-tutor-targets",
      "bound-draw-payments",
      "bound-draw-opportunities",
      "bound-draw-choices",
    ].includes(drawPolicy)
      ? { drawScalingReferences: projectDrawScalingReferences(input) }
      : {}),
    staticCharacteristics,
    ...([
      "bound-lifecycle-roles",
      "bound-conditional-roles",
      "bound-draw-scaling",
      "bound-draw-triggers",
      "bound-tutor-facts",
      "bound-tutor-targets",
      "bound-draw-payments",
      "bound-draw-opportunities",
      "bound-draw-choices",
    ].includes(drawPolicy)
      ? {
          lifecycleRoleModes: projectLifecycleRoleModes(
            input,
            [
              "bound-conditional-roles",
              "bound-draw-scaling",
              "bound-draw-triggers",
              "bound-tutor-facts",
              "bound-tutor-targets",
              "bound-draw-payments",
              "bound-draw-opportunities",
              "bound-draw-choices",
            ].includes(drawPolicy)
              ? { strictTargetReference: true }
              : undefined,
          ),
        }
      : {}),
    ...([
      "bound-conditional-roles",
      "bound-draw-scaling",
      "bound-draw-triggers",
      "bound-tutor-facts",
      "bound-tutor-targets",
      "bound-draw-payments",
      "bound-draw-opportunities",
      "bound-draw-choices",
    ].includes(drawPolicy)
      ? {
          conditionalInteractionModes: projectInteractionModes(input, {
            costReference: ROLE_EFFECTIVENESS_V4_POLICY.conditionalRemoval,
          }),
        }
      : {}),
    ...([
      "bound-stack-interactions",
      "bound-lifecycle-roles",
      "bound-conditional-roles",
      "bound-draw-scaling",
      "bound-draw-triggers",
      "bound-tutor-facts",
      "bound-tutor-targets",
      "bound-draw-payments",
      "bound-draw-opportunities",
      "bound-draw-choices",
    ].includes(drawPolicy)
      ? { stackInteractionModes: projectStackInteractionModes(input) }
      : {}),
    ...(drawPolicy !== "legacy" ? { resourceAccessModes: projectResourceAccessModes(input) } : {}),
    ...([
      "bound-library-access",
      "bound-stack-interactions",
      "bound-lifecycle-roles",
      "bound-conditional-roles",
      "bound-draw-scaling",
      "bound-draw-triggers",
      "bound-tutor-facts",
      "bound-tutor-targets",
      "bound-draw-payments",
      "bound-draw-opportunities",
      "bound-draw-choices",
    ].includes(drawPolicy)
      ? { topLibraryAccessModes: projectTopLibraryAccessModes(input) }
      : {}),
    capabilityFeatures: (drawPolicy === "legacy"
      ? basicCapabilityFeaturesV2Schema
      : basicCapabilityFeaturesV4Schema
    ).parse({
      schemaVersion:
        drawPolicy === "legacy" ? "BasicCapabilityFeatures@3" : "BasicCapabilityFeatures@4",
      projectionVersion: capabilityProjectionV2Version,
      rolePolicyVersion: drawPolicy === "legacy" ? "BasicRolePolicy@3" : "BasicRolePolicy@4",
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

/**
 * Shared B-02@2.1.0 handoff assembler enforcing construction gating, cross-stage snapshot alignment,
 * optional BasicCardScores@1 strict validation, and runtime BasicAnalysisHandoff@7 schema parsing.
 */
