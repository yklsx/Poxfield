import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  NodeRegistry,
  defineDeterministicNode,
  type NodeDefinition,
  type NodeExecutionContext,
  type WorkflowDefinition,
} from "@/lib/workflow/engine";
import type { BasicExtractedStageV2 } from "./basic-v2";
import {
  BASIC_WORKFLOW_V9_EQUIPMENT_PROTECTION,
  createBasicV9EquipmentProtectionRegistry,
} from "./workflow-v2";
import { buildWorkflowNumericRoleEvaluation } from "./roles/provisional-role-evaluation";

const ENCODING = "BasicStageEncoding@1";
const STAGE = "BasicExtractedStageV2@16";
type EncodedStage = Omit<BasicExtractedStageV2, "effectiveSubtypesByOracle"> & {
  stageEncoding: typeof ENCODING;
  effectiveSubtypesByOracle: {
    schemaVersion: "EffectiveSubtypeEntries@1";
    entries: [string, string[]][];
  };
};

// JSON checkpoints must never silently discard a runtime collection or coerce a value.
function jsonValue(value: unknown, ancestors = new Set<object>()): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "object" || ancestors.has(value))
    throw Error("Basic stage contains a non-JSON value");
  if (
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) !== Object.prototype &&
    Object.getPrototypeOf(value) !== null
  )
    throw Error("Basic stage contains an unencoded runtime object");
  ancestors.add(value);
  try {
    if (Array.isArray(value)) return Array.from(value, (item) => jsonValue(item, ancestors));
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .map(([key, item]) => [key, jsonValue(item, ancestors)]),
    );
  } finally {
    ancestors.delete(value);
  }
}

const subtypeEntriesSchema = z
  .strictObject({
    schemaVersion: z.literal("EffectiveSubtypeEntries@1"),
    entries: z.array(z.tuple([z.string().min(1), z.array(z.string().min(1))])),
  })
  .superRefine((value, context) => {
    for (let index = 1; index < value.entries.length; index++) {
      if (value.entries[index - 1][0] >= value.entries[index][0])
        context.addIssue({
          code: "custom",
          message: "Subtype entries require unique, canonically ordered Oracle identities",
        });
    }
  });

export function encodeBasicStage(stage: BasicExtractedStageV2): EncodedStage {
  if (!(stage.effectiveSubtypesByOracle instanceof Map) || "stageEncoding" in stage)
    throw Error("Expected the explicitly selected native basic stage");
  const { effectiveSubtypesByOracle, ...rest } = stage;
  const entries = [...effectiveSubtypesByOracle.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  const wire = jsonValue({
    ...rest,
    stageEncoding: ENCODING,
    effectiveSubtypesByOracle: subtypeEntriesSchema.parse({
      schemaVersion: "EffectiveSubtypeEntries@1",
      entries,
    }),
  }) as EncodedStage;
  return wire;
}

export function decodeBasicStage(raw: unknown): BasicExtractedStageV2 {
  const safe = jsonValue(raw);
  const parsed = z
    .object({ stageEncoding: z.literal(ENCODING), effectiveSubtypesByOracle: subtypeEntriesSchema })
    .passthrough()
    .parse(safe);
  const { stageEncoding: _encoding, effectiveSubtypesByOracle, ...rest } = parsed;
  return {
    ...rest,
    effectiveSubtypesByOracle: new Map(effectiveSubtypesByOracle.entries),
  } as BasicExtractedStageV2;
}

const wireSchema = z.custom<EncodedStage>((value) => {
  try {
    decodeBasicStage(value);
    return true;
  } catch {
    return false;
  }
});

function executeSync(
  node: NodeDefinition,
  input: Record<string, unknown>,
  context: NodeExecutionContext,
): Record<string, unknown> {
  const result = node.execute(input, context);
  if (result instanceof Promise)
    throw Error("Basic stage transport requires a synchronous deterministic producer");
  return result;
}

export const BASIC_WORKFLOW_V9_SERIALIZABLE: WorkflowDefinition = {
  ...BASIC_WORKFLOW_V9_EQUIPMENT_PROTECTION,
  version: "2.17.0",
  nodes: BASIC_WORKFLOW_V9_EQUIPMENT_PROTECTION.nodes.map((node) =>
    ["B-01", "B-02"].includes(node.nodeId)
      ? { ...node, version: "2.18.0" }
      : node.nodeId === "D-12"
        ? { ...node, version: "2.4.0" }
        : node,
  ),
};

/** Explicit transport revision; the native producers and mathematical policies retain their identities. */
export function createBasicV9SerializableRegistry(): NodeRegistry {
  const source = createBasicV9EquipmentProtectionRegistry(),
    registry = new NodeRegistry();
  for (const specification of BASIC_WORKFLOW_V9_SERIALIZABLE.nodes) {
    const node = source.get(specification.nodeId)!;
    if (!["B-01", "D-12", "B-02"].includes(specification.nodeId)) {
      registry.register(node);
      continue;
    }
    const isProducer = specification.nodeId === "B-01";
    const inputSchema = isProducer
      ? node.inputSchema
      : z.intersection(node.inputSchema, z.object({ basicStage: wireSchema }));
    const outputSchema = isProducer
      ? z.strictObject({ basicStage: wireSchema })
      : node.outputSchema;
    const decodeInput = (raw: Record<string, unknown>) => {
      const input = inputSchema.parse(raw);
      return isProducer ? input : { ...input, basicStage: decodeBasicStage(input.basicStage) };
    };
    const execute = (raw: Record<string, unknown>, context: NodeExecutionContext) => {
      const result = executeSync(node, decodeInput(raw), context);
      return isProducer
        ? { basicStage: encodeBasicStage(result.basicStage as BasicExtractedStageV2) }
        : result;
    };
    registry.register(
      defineDeterministicNode({
        ...node,
        manifest: {
          ...node.manifest,
          version: specification.version,
          inputSchema: isProducer
            ? node.manifest.inputSchema
            : specification.nodeId === "D-12"
              ? "ResolvedDeckSnapshot@1 + " +
                STAGE +
                " + ManaModel@1? + ManaPolicyVersion@1? + " +
                ENCODING
              : node.manifest.inputSchema.replace(/BasicExtractedStageV2@\d+/g, STAGE) +
                " + " +
                ENCODING,
          outputSchema: isProducer ? STAGE : node.manifest.outputSchema,
          cacheDependencies: {
            schemaVersion: "NodeCacheDependencies@1",
            contentHashes: {
              ...node.manifest.cacheDependencies?.contentHashes,
              [ENCODING]: hash({ encoding: ENCODING, stage: STAGE }),
            },
          },
        },
        inputSchema,
        outputSchema,
        reads: { ...node.reads, ...(!isProducer ? { basicStage: STAGE } : {}) },
        writes: { ...node.writes, ...(isProducer ? { basicStage: STAGE } : {}) },
        execute,
        validateOutput(raw, output) {
          const parsed = outputSchema.parse(output),
            input = decodeInput(raw);
          if (isProducer)
            node.validateOutput!(input, { basicStage: decodeBasicStage(parsed.basicStage) });
          else if (hash(parsed) !== hash(executeSync(node, input, {} as NodeExecutionContext)))
            throw Error(
              "Serialized basic consumer output differs from its deterministic source calculation",
            );
        },
      }),
    );
  }
  return registry;
}

export const BASIC_WORKFLOW_V9_NUMERIC: WorkflowDefinition = {
  ...BASIC_WORKFLOW_V9_SERIALIZABLE,
  version: "2.18.0",
  nodes: BASIC_WORKFLOW_V9_SERIALIZABLE.nodes.map((n) =>
    n.nodeId === "B-02" ? { ...n, version: "2.19.0" } : n,
  ),
};
export function createBasicV9NumericRegistry(): NodeRegistry {
  const source = createBasicV9SerializableRegistry(),
    registry = new NodeRegistry();
  for (const spec of BASIC_WORKFLOW_V9_NUMERIC.nodes) {
    const node = source.get(spec.nodeId)!;
    if (spec.nodeId !== "B-02") {
      registry.register(node);
      continue;
    }
    const execute = (raw: Record<string, unknown>, context: NodeExecutionContext) => {
      const result = executeSync(node, raw, context);
      return {
        ...result,
        numericRoleEvaluation: buildWorkflowNumericRoleEvaluation(
          result.basicHandoff as Parameters<typeof buildWorkflowNumericRoleEvaluation>[0],
        ),
      };
    };
    const outputSchema = z.object({
      basicHandoff: z.unknown(),
      numericRoleEvaluation: z.unknown(),
    });
    registry.register(
      defineDeterministicNode({
        ...node,
        manifest: {
          ...node.manifest,
          version: spec.version,
          outputSchema: "BasicAnalysisHandoff@9 + WorkflowNumericRoleEvaluation@1",
          cacheDependencies: {
            schemaVersion: "NodeCacheDependencies@1",
            contentHashes: {
              ...node.manifest.cacheDependencies?.contentHashes,
              numericRoleContract: hash({ contract: "WorkflowNumericRoleEvaluation@1" }),
            },
          },
        },
        outputSchema,
        writes: { ...node.writes, numericRoleEvaluation: "WorkflowNumericRoleEvaluation@1" },
        execute,
        validateOutput(raw, output) {
          if (hash(outputSchema.parse(output)) !== hash(execute(raw, {} as NodeExecutionContext)))
            throw Error("Numeric basic output differs from current sources");
        },
      }),
    );
  }
  return registry;
}
export const CURRENT_BASIC_WORKFLOW = BASIC_WORKFLOW_V9_NUMERIC;
export const createCurrentBasicRegistry = createBasicV9NumericRegistry;
