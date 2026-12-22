import { z } from "zod";
import { createHash } from "node:crypto";
import { deckSourceInputSchema } from "@/lib/workflow/nodes/i01-deck-ingest";
import { commanderPolicySchema, resolvedDeckDraftSchema } from "@/lib/workflow/contracts";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import {
  NodeExecutionError,
  type AnalysisIssue,
  type CardFactProfile,
  type CommanderPolicy,
  type ResolvedDeckDraft,
  type ResolvedDeckSnapshot,
} from "@/lib/workflow/contracts";
import { createWorkflowContentHash } from "@/lib/workflow/content-hash";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";
import { validateCommanderDeck } from "@/lib/workflow/nodes/i03-deck-validate";
import {
  buildResolvedDeckSnapshot,
  type SnapshotBuildInput,
} from "@/lib/workflow/nodes/i04-snapshot-build";
import { extractCardFacts } from "@/lib/workflow/nodes/d10-card-facts";
import { manaAnalysisSchema } from "@/lib/workflow/nodes/d12-mana-analysis";
import type { PreparedSemanticRepository } from "@/modules/data-foundation/semantics/prepared-snapshot-v2";
import {
  capabilitySetSchema,
  constructionEvidenceSchema,
  manaFoundationSchema,
  semanticSelectionSchema,
  analysisCaseContextSchema,
  constructionEvidenceV2Schema,
  type IntrinsicCapabilitySet,
} from "./contracts";

export const developmentConstructionInputSchema = z.strictObject({
  resolvedDraft: resolvedDeckDraftSchema,
  commanderPolicy: commanderPolicySchema,
  evaluatedAt: z.string().datetime({ offset: true }),
  cardDataVersion: z.string().min(1),
  sourceInput: deckSourceInputSchema,
  caseContext: analysisCaseContextSchema,
});

export function validateDevelopmentConstruction(raw: unknown) {
  const input = developmentConstructionInputSchema.parse(raw);
  const { resolvedDraft: draft, caseContext: context } = input;
  const sourceHash = createHash("sha256").update(input.sourceInput.text).digest("hex");
  if (
    sourceHash !== context.source.sha256 ||
    context.cardDatabase.version !== input.cardDataVersion
  )
    throw new Error("Development construction case/source identity mismatch.");
  const authorized = context.ownerDecision?.decision;
  if (
    authorized &&
    (authorized.caseId !== context.caseId ||
      authorized.intakeSnapshotHash !== context.expectedSnapshotHash ||
      createWorkflowContentHash(authorized.source) !== createWorkflowContentHash(context.source) ||
      authorized.cardDatabase.sha256 !== context.cardDatabase.sha256 ||
      authorized.cardDatabase.path !== context.cardDatabase.path ||
      authorized.cardDatabase.version !== input.cardDataVersion ||
      Date.parse(authorized.exception.releasedAt) <= Date.parse(input.evaluatedAt))
  ) {
    throw new Error(
      "Development construction authorization differs from this case or release window.",
    );
  }
  const validation = validateCommanderDeck(draft, input.commanderPolicy, input.evaluatedAt);
  const errors = [...validation.errors];
  const developmentExceptions: z.infer<
    typeof constructionEvidenceV2Schema
  >["developmentExceptions"] = [];
  const commanderLegalities = (["command", "main"] as const).flatMap((zone) =>
    (zone === "command" ? draft.commanders : draft.mainboard).map((card) => {
      const status = card.legalities.commander;
      if (!["legal", "not_legal", "banned", "restricted"].includes(status))
        throw new NodeExecutionError({
          nodeId: "I-03",
          code: "COMMANDER_LEGALITY_DATA_INVALID",
          severity: "error",
          message: `Missing or unrecognized Commander legality for ${card.name}.`,
          cardOracleId: card.oracleId,
        });
      const exception = authorized?.exception;
      const allowed =
        status === "not_legal" &&
        exception?.oracleId === card.oracleId &&
        exception.name === card.name &&
        exception.zone === zone &&
        exception.quantity === card.quantity;
      if (allowed)
        developmentExceptions.push({
          oracleId: card.oracleId,
          decision: context.ownerDecision!.file,
          reason: exception.reason,
          releasedAt: exception.releasedAt,
        });
      if (status !== "legal" && !allowed)
        errors.push({
          nodeId: "I-03",
          code: "CARD_NOT_COMMANDER_LEGAL",
          severity: "error",
          message: `${card.name} has Commander status ${status} without an applicable development authorization.`,
          cardOracleId: card.oracleId,
          details: { status },
        });
      return {
        oracleId: card.oracleId,
        name: card.name,
        zone,
        quantity: card.quantity,
        status,
        locator: "legalities.commander",
        disposition: allowed ? "owner-authorized-development-exception" : "legal",
      };
    }),
  );
  if (errors.length || (authorized && developmentExceptions.length !== 1))
    throw new NodeExecutionError({
      nodeId: "I-03",
      code: "DECK_INVALID",
      severity: "error",
      message: "Construction errors or unused development authorization.",
      details: { errors },
    });
  return {
    validation,
    constructionEvidence: constructionEvidenceV2Schema.parse({
      schemaVersion: "ConstructionEvidence@2",
      caseId: context.caseId,
      snapshotHash: context.expectedSnapshotHash,
      cardDataVersion: input.cardDataVersion,
      structuralPolicyVersion: validation.policyVersion,
      commanderLegalities,
      developmentExceptions,
    }),
  };
}

export function validateFixedConstruction(
  draft: ResolvedDeckDraft,
  policy: CommanderPolicy,
  evaluatedAt: string,
  cardDataVersion: string,
) {
  const validation = validateCommanderDeck(draft, policy, evaluatedAt);
  const errors: AnalysisIssue[] = [...validation.errors];
  const commanderLegalities = (["command", "main"] as const).flatMap((zone) =>
    (zone === "command" ? draft.commanders : draft.mainboard).flatMap((card, index) => {
      const locator = "legalities.commander" as const;
      const path = `${zone === "command" ? "commanders" : "mainboard"}[${index}].${locator}`;
      const status = card.legalities.commander;
      const evidence = {
        oracleId: card.oracleId,
        name: card.name,
        zone,
        quantity: card.quantity,
        status,
        locator,
      };
      if (!["legal", "not_legal", "banned", "restricted"].includes(status)) {
        throw new NodeExecutionError({
          nodeId: "I-03",
          code: "COMMANDER_LEGALITY_DATA_INVALID",
          severity: "error",
          message: `Missing or unrecognized Commander legality for ${card.name}.`,
          cardOracleId: card.oracleId,
          path,
          details: { cardDataVersion, status: status ?? null },
        });
      }
      if (status === "legal") return [{ ...evidence, status }];
      errors.push({
        nodeId: "I-03",
        code: "CARD_NOT_COMMANDER_LEGAL",
        severity: "error",
        message: `${card.name} has Commander status ${status} in the selected card data.`,
        cardOracleId: card.oracleId,
        policyVersion: policy.version,
        path,
        details: { cardDataVersion, status },
      });
      return [];
    }),
  );
  if (errors.length)
    throw new NodeExecutionError({
      nodeId: "I-03",
      code: "DECK_INVALID",
      severity: "error",
      message: "Fixed deck does not satisfy Commander construction checks.",
      policyVersion: validation.policyVersion,
      details: { errors },
    });
  return {
    validation,
    constructionEvidence: constructionEvidenceSchema.parse({
      schemaVersion: "ConstructionEvidence@1",
      cardDataVersion,
      structuralPolicyVersion: policy.version,
      commanderLegalities,
    }),
  };
}

export function buildFixedSnapshot(input: SnapshotBuildInput, expectedSnapshotHash: string) {
  const snapshot = buildResolvedDeckSnapshot(input);
  if (snapshot.contentHash !== expectedSnapshotHash)
    throw new NodeExecutionError({
      nodeId: "I-04",
      code: "FIXED_SNAPSHOT_MISMATCH",
      severity: "error",
      message: "Rebuilt deck snapshot differs from the fixed case.",
      details: { expectedSnapshotHash, actualSnapshotHash: snapshot.contentHash },
    });
  return snapshot;
}

const colored = ["W", "U", "B", "R", "G"] as const;
const emptyColors = () => ({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
const quantity = (cards: ResolvedDeckSnapshot["mainboard"]) =>
  cards.reduce((sum, card) => sum + card.quantity, 0);

export function buildManaFoundation(
  snapshot: ResolvedDeckSnapshot,
  legacy: z.infer<typeof manaAnalysisSchema>,
) {
  const cards = [...snapshot.commanders, ...snapshot.mainboard];
  const byName = new Map<string, typeof cards>();
  const actualColors = emptyColors(),
    colorIdentities = emptyColors(),
    curve = new Map<number, number>();
  let lands = 0;
  for (const card of cards) {
    const matches = byName.get(card.name) ?? [];
    matches.push(card);
    byName.set(card.name, matches);
    for (const [values, counts] of [
      [card.colors, actualColors],
      [card.colorIdentity, colorIdentities],
    ] as const) {
      if (values.length === 0) counts.C += card.quantity;
      for (const color of colored) if (values.includes(color)) counts[color] += card.quantity;
    }
    const frontTypes = (card.faceData[0]?.typeLine ?? card.typeLine).split("//")[0].split("—")[0];
    if (/\bLand\b/.test(frontTypes)) lands += card.quantity;
    else curve.set(card.manaValue, (curve.get(card.manaValue) ?? 0) + card.quantity);
  }
  const castability = legacy.cards.map((row) => {
    const matches = byName.get(row.name)?.filter((card) => card.quantity === row.quantity) ?? [];
    if (matches.length !== 1)
      throw new NodeExecutionError({
        nodeId: "D-12",
        code: "CASTABILITY_IDENTITY_MISMATCH",
        severity: "error",
        message: `Could not bind the legacy mana result for ${row.name} to one snapshot card and zone.`,
      });
    return { ...row, oracleId: matches[0].oracleId, zone: matches[0].zone };
  });
  const commanders = quantity(snapshot.commanders),
    mainboard = quantity(snapshot.mainboard);
  return manaFoundationSchema.parse({
    schemaVersion: "ManaFoundation@1",
    quantities: {
      commanders,
      mainboard,
      total: commanders + mainboard,
      uniqueOracles: new Set(cards.map((card) => card.oracleId)).size,
      lands,
      nonlands: commanders + mainboard - lands,
    },
    actualColors,
    colorIdentities,
    commanderColorIdentity: colored.filter((color) =>
      snapshot.commanders.some((card) => card.colorIdentity.includes(color)),
    ),
    nonlandCurve: [...curve]
      .sort(([a], [b]) => a - b)
      .map(([manaValue, quantity]) => ({ manaValue, quantity })),
    castability,
  });
}

export const capabilityConsumer = {
  id: "basic-analysis",
  version: "1",
  supportedProfileSchemas: [
    "RuleAlignedIntrinsicProfile@2",
    "RuleAlignedIntrinsicProfile@3",
    "RuleAlignedIntrinsicProfile@4",
    "RuleAlignedIntrinsicProfile@5",
  ],
  supportedGrammarVersions: [
    "rule-aligned-intrinsic@2",
    "rule-aligned-declarations@1",
    "rule-aligned-declarations@2",
    "rule-aligned-declarations@3",
  ],
};
export const generalCapabilityConsumer = {
  ...capabilityConsumer,
  version: "2",
  supportedProfileSchemas: [
    ...capabilityConsumer.supportedProfileSchemas,
    "RuleAlignedIntrinsicProfile@6",
    "RuleAlignedIntrinsicProfile@7",
    "RuleAlignedIntrinsicProfile@8",
    "RuleAlignedIntrinsicProfile@9",
    "RuleAlignedIntrinsicProfile@10",
    "RuleAlignedIntrinsicProfile@11",
    "RuleAlignedIntrinsicProfile@12",
    "RuleAlignedIntrinsicProfile@13",
    "RuleAlignedIntrinsicProfile@14",
    "RuleAlignedIntrinsicProfile@15",
    "RuleAlignedIntrinsicProfile@16",
    "RuleAlignedIntrinsicProfile@17",
    "RuleAlignedIntrinsicProfile@18",
    "RuleAlignedIntrinsicProfile@19",
    "RuleAlignedIntrinsicProfile@20",
    "RuleAlignedIntrinsicProfile@21",
    "RuleAlignedIntrinsicProfile@22",
    "RuleAlignedIntrinsicProfile@23",
    "RuleAlignedIntrinsicProfile@24",
    "RuleAlignedIntrinsicProfile@25",
    "RuleAlignedIntrinsicProfile@26",
    "RuleAlignedIntrinsicProfile@27",
    "RuleAlignedIntrinsicProfile@28",
    "RuleAlignedIntrinsicProfile@29",
    "RuleAlignedIntrinsicProfile@30",
    "RuleAlignedIntrinsicProfile@31",
    "RuleAlignedIntrinsicProfile@32",
    "RuleAlignedIntrinsicProfile@33",
    "RuleAlignedIntrinsicProfile@34",
    "RuleAlignedIntrinsicProfile@35",
    "RuleAlignedIntrinsicProfile@36",
    "RuleAlignedIntrinsicProfile@37",
    "RuleAlignedIntrinsicProfile@38",
    "RuleAlignedIntrinsicProfile@39",
    "RuleAlignedIntrinsicProfile@40",
    "RuleAlignedIntrinsicProfile@41",
  ],
  supportedGrammarVersions: [
    ...capabilityConsumer.supportedGrammarVersions,
    "rule-aligned-declarations@4",
    "rule-aligned-declarations@5",
    "rule-aligned-declarations@6",
    "rule-aligned-declarations@7",
    "rule-aligned-declarations@8",
    "rule-aligned-declarations@9",
    "rule-aligned-declarations@10",
    "rule-aligned-declarations@11",
    "rule-aligned-declarations@12",
    "rule-aligned-declarations@13",
    "rule-aligned-declarations@14",
    "rule-aligned-declarations@15",
    "rule-aligned-declarations@16",
    "rule-aligned-declarations@17",
    "rule-aligned-declarations@18",
    "rule-aligned-declarations@19",
    "rule-aligned-declarations@20",
    "rule-aligned-declarations@21",
    "rule-aligned-declarations@22",
    "rule-aligned-declarations@23",
    "rule-aligned-declarations@24",
    "rule-aligned-declarations@25",
    "rule-aligned-declarations@26",
    "rule-aligned-declarations@27",
    "rule-aligned-declarations@28",
    "rule-aligned-declarations@29",
    "rule-aligned-declarations@30",
    "rule-aligned-declarations@31",
    "rule-aligned-declarations@32",
    "rule-aligned-declarations@33",
    "rule-aligned-declarations@34",
    "rule-aligned-declarations@35",
    "rule-aligned-declarations@36",
    "rule-aligned-declarations@37",
    "rule-aligned-declarations@38",
    "rule-aligned-declarations@39",
  ],
};
type SemanticSelection = z.infer<typeof semanticSelectionSchema>;
type CapabilityInput = {
  snapshot: ResolvedDeckSnapshot;
  cardFacts: CardFactProfile[];
  cardFactExtractorVersion: string;
  semanticSelection: SemanticSelection;
};
export type CapabilityReader = Pick<PreparedSemanticRepository, "readForConsumer">;

export function validateCapabilityBinding(
  input: CapabilityInput,
  output: IntrinsicCapabilitySet,
  supportedGrammarVersions = capabilityConsumer.supportedGrammarVersions,
) {
  const fail = (message: string): never => {
    throw new NodeExecutionError({
      nodeId: "B-01",
      code: "CAPABILITY_BINDING_INVALID",
      severity: "error",
      message,
    });
  };
  if (
    output.semanticSnapshotId !== input.semanticSelection.snapshotId ||
    output.receiptHash !== input.semanticSelection.receiptHash
  ) {
    fail("Semantic snapshot or audit receipt identity differs from its explicit selection.");
  }
  const canonical = extractCardFacts(input.snapshot, input.cardFactExtractorVersion);
  if (createWorkflowContentHash(input.cardFacts) !== createWorkflowContentHash(canonical))
    fail("D-10 facts do not match the bound deck snapshot.");
  const expected = collectIntrinsicFacts(canonical);
  if (output.cards.length !== expected.length)
    fail("Capability coverage differs from the active Oracle identities.");
  for (const [index, card] of output.cards.entries()) {
    const fact = expected[index];
    const definition = (key: string, pointer: string) => ({
      definitionId: `intrinsic:${createSemanticArtifactHash({ semanticKey: card.semanticKey, profileHash: card.profileHash, key, pointer })}`,
      key,
      pointer,
    });
    const abilities = card.profile.abilities.map((ability, index) =>
      definition(ability.abilityKey, `/abilities/${index}`),
    );
    const procedures =
      "ruleProcedures" in card.profile
        ? card.profile.ruleProcedures.map((procedure, index) =>
            definition(procedure.procedureKey, `/ruleProcedures/${index}`),
          )
        : [];
    if (
      fact.oracleId !== card.oracleId ||
      card.profile.oracleId !== card.oracleId ||
      card.factsHash !== createSemanticArtifactHash(fact) ||
      card.profileHash !== createSemanticArtifactHash(card.profile) ||
      card.profileSchemaVersion !== card.profile.schemaVersion ||
      !supportedGrammarVersions.includes(card.grammarVersion) ||
      createWorkflowContentHash(card.abilities) !== createWorkflowContentHash(abilities) ||
      createWorkflowContentHash(card.ruleProcedures) !== createWorkflowContentHash(procedures)
    ) {
      fail(`Capability facts or definition identity mismatch for ${card.oracleId}.`);
    }
  }
}

export function bindFixedCapabilities(
  input: CapabilityInput,
  source: {
    selection: SemanticSelection;
    reader: CapabilityReader;
    dependenciesBySource: Record<string, unknown>;
  },
  consumer = capabilityConsumer,
) {
  try {
    if (
      createWorkflowContentHash(input.semanticSelection) !==
      createWorkflowContentHash(source.selection)
    ) {
      throw new Error("Requested semantic selection differs from the opened repository.");
    }
    const output = capabilitySetSchema.parse(
      source.reader.readForConsumer({
        consumer,
        readInput: {
          facts: collectIntrinsicFacts(input.cardFacts),
          dependenciesBySource: source.dependenciesBySource,
        },
      }),
    );
    validateCapabilityBinding(input, output, consumer.supportedGrammarVersions);
    return output;
  } catch (error) {
    if (error instanceof NodeExecutionError) throw error;
    throw new NodeExecutionError({
      nodeId: "B-01",
      code: "CAPABILITY_READ_FAILED",
      severity: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
