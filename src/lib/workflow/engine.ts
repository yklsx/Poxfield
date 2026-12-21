import { randomUUID } from "node:crypto";
import {
  END,
  ReducedValue,
  START,
  StateGraph,
  StateSchema,
} from "@langchain/langgraph";
import { z } from "zod";
import { createWorkflowContentHash } from "@/lib/workflow/content-hash";
import {
  NodeExecutionError,
  analysisIssueSchema,
  nodeManifestSchema,
  nodeCacheDependenciesSchema,
  nodeResultSchema,
  type AnalysisClaim,
  type AnalysisIssue,
  type NodeManifest,
  type NodeResult,
  type PlayerIntent,
} from "@/lib/workflow/contracts";
import type { ModelProvider } from "@/lib/workflow/model-provider-contracts";
import type { RecommendationConstraints } from "@/lib/workflow/phase6-contracts";
import {
  ScopedSemanticInvocationRuntime,
  type SemanticInvocationRuntime,
} from "@/lib/workflow/semantic-invocation-runtime";
import type { SemanticInvocationStore } from "@/lib/workflow/semantic-invocation-records";

export {
  MockModelProvider,
  ModelProviderError,
} from "@/lib/workflow/model-provider-contracts";
export type {
  ModelGenerateRequest,
  ModelGenerateResponse,
  ModelProvider,
  ModelProviderFailureCode,
} from "@/lib/workflow/model-provider-contracts";

export type WorkflowCondition = {
  path: string;
  operator: "equals" | "not-equals" | "exists";
  value?: unknown;
};

export type WorkflowDefinition = {
  workflowId: string;
  version: string;
  inputChannels: Record<string, string>;
  nodes: Array<{ nodeId: string; version: string }>;
  edges: Array<{
    from: string;
    to: string;
    condition?: WorkflowCondition;
    maxTraversals?: number;
  }>;
  parallelGroups: Array<{
    groupId: string;
    nodeIds: string[];
    joinNodeId?: string;
    joinSourceNodeIds?: string[];
  }>;
  entryNodeId: string;
  terminalNodeId: string;
  terminalNodeIds?: string[];
  budgets: {
    maxNodeExecutions: number;
    maxParallelism: number;
    maxDurationMs: number;
  };
};

export type NodeExecutionContext = {
  runId: string;
  attempt: number;
  clock: Clock;
  modelProvider?: ModelProvider;
  semanticRuntime?: SemanticInvocationRuntime;
};

export type NodeDefinition = {
  manifest: NodeManifest;
  inputSchema: z.ZodType<Record<string, unknown>>;
  outputSchema: z.ZodType<Record<string, unknown>>;
  reads: Record<string, string>;
  writes: Record<string, string>;
  execute: (
    input: Record<string, unknown>,
    context: NodeExecutionContext
  ) => Promise<Record<string, unknown>> | Record<string, unknown>;
  /** Pure deterministic relation check, also required for explicitly replayed output. */
  validateOutput?: (input: Record<string, unknown>, output: Record<string, unknown>) => void;
};

function defineNodeKind(
  expectedKind: NodeManifest["kind"],
  definition: NodeDefinition
): NodeDefinition {
  const parsedManifest = nodeManifestSchema.parse(definition.manifest);
  if (parsedManifest.kind !== expectedKind) {
    throw new WorkflowCompileError(
      "NODE_KIND_MISMATCH",
      `Node ${parsedManifest.nodeId} is ${parsedManifest.kind}, expected ${expectedKind}.`
    );
  }
  return { ...definition, manifest: parsedManifest };
}

export function defineDeterministicNode(definition: NodeDefinition): NodeDefinition {
  return defineNodeKind("deterministic", definition);
}

export function defineSemanticNode(definition: NodeDefinition): NodeDefinition {
  return defineNodeKind("semantic", definition);
}

export function defineRoutingNode(definition: NodeDefinition): NodeDefinition {
  return defineNodeKind("routing", definition);
}

export class NodeRegistry {
  readonly #nodes = new Map<string, NodeDefinition>();

  register(definition: NodeDefinition): this {
    const manifest = nodeManifestSchema.parse(definition.manifest);
    if (this.#nodes.has(manifest.nodeId)) {
      throw new WorkflowCompileError("NODE_DUPLICATE", `Node ${manifest.nodeId} is already registered.`);
    }
    this.#nodes.set(manifest.nodeId, { ...definition, manifest });
    return this;
  }

  get(nodeId: string): NodeDefinition | undefined {
    return this.#nodes.get(nodeId);
  }
}

export class WorkflowCompileError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "WorkflowCompileError";
    this.code = code;
  }
}

export class WorkflowExecutionError extends Error {
  readonly runId: string;
  readonly nodeId: string;
  readonly issue: AnalysisIssue;

  constructor(runId: string, issue: AnalysisIssue, cause?: unknown) {
    super(`${issue.nodeId}:${issue.code}: ${issue.message}`, { cause });
    this.name = "WorkflowExecutionError";
    this.runId = runId;
    this.nodeId = issue.nodeId;
    this.issue = issue;
  }
}

export type CompiledWorkflow = {
  definition: WorkflowDefinition;
  registry: NodeRegistry;
  nodes: Map<string, NodeDefinition>;
  levels: string[][];
  ancestors: Map<string, Set<string>>;
};

function assertJsonSerializable(nodeId: string, value: unknown): void {
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) throw new TypeError("JSON serialization returned undefined.");
    JSON.parse(serialized);
  } catch (error) {
    throw new NodeExecutionError({
      nodeId,
      code: "NODE_OUTPUT_NOT_SERIALIZABLE",
      severity: "error",
      message: error instanceof Error ? error.message : "Node output is not JSON serializable.",
    });
  }
}

/** Hash declared immutable policies separately from caller-supplied versions. */
export function bindNodeCacheDependencies(contents: Record<string, unknown>) {
  return nodeCacheDependenciesSchema.parse({
    schemaVersion: "NodeCacheDependencies@1",
    contentHashes: Object.fromEntries(Object.entries(contents).map(([name, content]) =>
      [name, createWorkflowContentHash(content)])),
  });
}

export function createNodeCacheKey(input: {
  nodeId: string;
  nodeVersion: string;
  input: unknown;
  dependencies: Record<string, string>;
  contentDependencies?: NodeManifest["cacheDependencies"];
}): string {
  return createWorkflowContentHash(input);
}

function assertDefinition(definition: WorkflowDefinition): void {
  if (!definition.workflowId || !definition.version) {
    throw new WorkflowCompileError("WORKFLOW_VERSION_MISSING", "Workflow id and version are required.");
  }
  if (!definition.entryNodeId || !definition.terminalNodeId) {
    throw new WorkflowCompileError("WORKFLOW_BOUNDARY_MISSING", "Entry and terminal nodes are required.");
  }
  if (
    !Number.isInteger(definition.budgets.maxNodeExecutions)
    || definition.budgets.maxNodeExecutions < definition.nodes.length
    || !Number.isInteger(definition.budgets.maxParallelism)
    || definition.budgets.maxParallelism < 1
    || definition.budgets.maxDurationMs < 1
  ) {
    throw new WorkflowCompileError("BUDGET_INVALID", "Workflow budgets must cover the declared graph.");
  }
}

function configuredTerminalNodeIds(definition: WorkflowDefinition): string[] {
  return definition.terminalNodeIds?.length
    ? [...new Set(definition.terminalNodeIds)]
    : [definition.terminalNodeId];
}

function topologicalLevels(
  nodeIds: string[],
  edges: WorkflowDefinition["edges"]
): { levels: string[][]; ancestors: Map<string, Set<string>> } {
  const outgoing = new Map(nodeIds.map((nodeId) => [nodeId, [] as string[]]));
  const incoming = new Map(nodeIds.map((nodeId) => [nodeId, [] as string[]]));
  for (const edge of edges) {
    outgoing.get(edge.from)?.push(edge.to);
    incoming.get(edge.to)?.push(edge.from);
  }

  const remainingIncoming = new Map([...incoming].map(([key, value]) => [key, value.length]));
  let frontier = nodeIds.filter((nodeId) => remainingIncoming.get(nodeId) === 0).sort();
  const levels: string[][] = [];
  const visited: string[] = [];
  while (frontier.length > 0) {
    levels.push(frontier);
    visited.push(...frontier);
    const next: string[] = [];
    for (const nodeId of frontier) {
      for (const target of outgoing.get(nodeId) ?? []) {
        const remaining = (remainingIncoming.get(target) ?? 0) - 1;
        remainingIncoming.set(target, remaining);
        if (remaining === 0) next.push(target);
      }
    }
    frontier = [...new Set(next)].sort();
  }
  if (visited.length !== nodeIds.length) {
    throw new WorkflowCompileError("UNBOUNDED_CYCLE", "Workflow contains a cycle without a supported traversal bound.");
  }

  const ancestors = new Map(nodeIds.map((nodeId) => [nodeId, new Set<string>()]));
  for (const level of levels) {
    for (const nodeId of level) {
      for (const parent of incoming.get(nodeId) ?? []) {
        ancestors.get(nodeId)?.add(parent);
        for (const ancestor of ancestors.get(parent) ?? []) ancestors.get(nodeId)?.add(ancestor);
      }
    }
  }
  return { levels, ancestors };
}

function validateParallelGroups(
  definition: WorkflowDefinition,
  nodes: Map<string, NodeDefinition>,
  levels: string[][]
): void {
  for (const group of definition.parallelGroups) {
    if (group.nodeIds.length < 2 || group.nodeIds.length > definition.budgets.maxParallelism) {
      throw new WorkflowCompileError("PARALLEL_GROUP_INVALID", `Parallel group ${group.groupId} has an invalid size.`);
    }
    const levelIndexes = group.nodeIds.map((nodeId) => levels.findIndex((level) => level.includes(nodeId)));
    if (levelIndexes.some((index) => index < 0) || new Set(levelIndexes).size !== 1) {
      throw new WorkflowCompileError("PARALLEL_GROUP_INVALID", `Parallel group ${group.groupId} is not one fan-out level.`);
    }
    if (group.joinSourceNodeIds) {
      const sources = new Set(group.joinSourceNodeIds);
      const incoming = definition.edges.filter((edge) => edge.to === group.joinNodeId);
      if (!group.joinNodeId || sources.size !== group.nodeIds.length || sources.size !== group.joinSourceNodeIds.length ||
          incoming.length !== sources.size || new Set(incoming.map((edge) => edge.from)).size !== sources.size ||
          incoming.some((edge) => !sources.has(edge.from) || edge.condition || edge.maxTraversals !== undefined)) {
        throw new WorkflowCompileError("PARALLEL_GROUP_INVALID", `Parallel group ${group.groupId} requires one unconditional join edge per branch.`);
      }
    }
    const writers = new Map<string, string>();
    for (const nodeId of group.nodeIds) {
      const definitionNode = nodes.get(nodeId);
      if (!definitionNode) continue;
      for (const channel of Object.keys(definitionNode.writes)) {
        const existing = writers.get(channel);
        if (existing) {
          throw new WorkflowCompileError(
            "PARALLEL_WRITE_CONFLICT",
            `${existing} and ${nodeId} both write ${channel} in ${group.groupId}.`
          );
        }
        writers.set(channel, nodeId);
      }
    }
  }
}

function validateChannels(
  definition: WorkflowDefinition,
  nodes: Map<string, NodeDefinition>,
  levels: string[][],
  ancestors: Map<string, Set<string>>
): void {
  const producers = new Map<string, Array<{ nodeId: string; schema: string }>>();
  for (const [nodeId, node] of nodes) {
    for (const [channel, schema] of Object.entries(node.writes)) {
      const entries = producers.get(channel) ?? [];
      entries.push({ nodeId, schema });
      producers.set(channel, entries);
    }
  }

  for (const level of levels) {
    for (const nodeId of level) {
      const node = nodes.get(nodeId);
      if (!node) continue;
      for (const [channel, expectedSchema] of Object.entries(node.reads)) {
        if (definition.inputChannels[channel]) {
          if (definition.inputChannels[channel] !== expectedSchema) {
            throw new WorkflowCompileError("SCHEMA_INCOMPATIBLE", `${nodeId} expects ${channel}:${expectedSchema}.`);
          }
          continue;
        }
        const candidates = (producers.get(channel) ?? []).filter(({ nodeId: producerId }) =>
          ancestors.get(nodeId)?.has(producerId)
        );
        if (candidates.length === 0 || candidates.some(({ schema }) => schema !== expectedSchema)) {
          throw new WorkflowCompileError("SCHEMA_INCOMPATIBLE", `${nodeId} cannot read ${channel}:${expectedSchema}.`);
        }
      }
    }
  }
}

export function compileWorkflow(definition: WorkflowDefinition, registry: NodeRegistry): CompiledWorkflow {
  assertDefinition(definition);
  const nodeIds = definition.nodes.map(({ nodeId }) => nodeId);
  if (new Set(nodeIds).size !== nodeIds.length) {
    throw new WorkflowCompileError("NODE_DUPLICATE", "Workflow node ids must be unique.");
  }
  const nodes = new Map<string, NodeDefinition>();
  for (const configured of definition.nodes) {
    const implementation = registry.get(configured.nodeId);
    if (!implementation) {
      throw new WorkflowCompileError("NODE_NOT_REGISTERED", `Node ${configured.nodeId} is not registered.`);
    }
    if (implementation.manifest.version !== configured.version) {
      throw new WorkflowCompileError("NODE_VERSION_MISMATCH", `Node ${configured.nodeId} version does not match.`);
    }
    nodes.set(configured.nodeId, implementation);
  }
  const configuredTerminals = configuredTerminalNodeIds(definition);
  if (
    !nodes.has(definition.entryNodeId)
    || !nodes.has(definition.terminalNodeId)
    || configuredTerminals.some((nodeId) => !nodes.has(nodeId))
  ) {
    throw new WorkflowCompileError("WORKFLOW_BOUNDARY_INVALID", "Entry and terminal nodes must be registered in the workflow.");
  }
  for (const edge of definition.edges) {
    if (!nodes.has(edge.from) || !nodes.has(edge.to)) {
      throw new WorkflowCompileError("EDGE_NODE_UNKNOWN", `Edge ${edge.from} -> ${edge.to} references an unknown node.`);
    }
  }

  const { levels, ancestors } = topologicalLevels(nodeIds, definition.edges);
  for (const [nodeId, node] of nodes) {
    for (const dependency of node.manifest.dependencies) {
      if (!nodes.has(dependency)) {
        throw new WorkflowCompileError(
          "DEPENDENCY_NOT_CONFIGURED",
          `${nodeId} requires ${dependency}, which is absent from the workflow.`
        );
      }
      if (!ancestors.get(nodeId)?.has(dependency)) {
        throw new WorkflowCompileError(
          "DEPENDENCY_EDGE_MISSING",
          `${nodeId} requires ${dependency}, but the dependency is not upstream.`
        );
      }
    }
  }
  const reachable = new Set([definition.entryNodeId]);
  for (const level of levels) {
    for (const nodeId of level) {
      if (nodeId === definition.entryNodeId || ancestors.get(nodeId)?.has(definition.entryNodeId)) reachable.add(nodeId);
    }
  }
  if (reachable.size !== nodeIds.length) {
    throw new WorkflowCompileError("NODE_UNREACHABLE", "Every workflow node must be reachable from the entry node.");
  }
  validateParallelGroups(definition, nodes, levels);
  validateChannels(definition, nodes, levels, ancestors);

  const terminals = nodeIds.filter((nodeId) => !definition.edges.some((edge) => edge.from === nodeId));
  if (
    terminals.length !== configuredTerminals.length
    || terminals.some((nodeId) => !configuredTerminals.includes(nodeId))
  ) {
    throw new WorkflowCompileError(
      "MULTIPLE_TERMINALS",
      "Every workflow terminal must be declared by the workflow definition."
    );
  }
  if (levels.some((level) => level.length > definition.budgets.maxParallelism)) {
    throw new WorkflowCompileError("PARALLELISM_EXCEEDED", "A workflow level exceeds the declared parallelism budget.");
  }
  return { definition, registry, nodes, levels, ancestors };
}

export interface Clock {
  now(): string;
  elapsedMs(startedAt: string, finishedAt: string): number;
}

export class FrozenClock implements Clock {
  readonly #now: string;

  constructor(now: string) {
    if (!Number.isFinite(Date.parse(now))) throw new Error("FrozenClock requires an ISO timestamp.");
    this.#now = now;
  }

  now(): string {
    return this.#now;
  }

  elapsedMs(startedAt: string, finishedAt: string): number {
    return Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt));
  }
}

export class SystemClock implements Clock {
  now(): string {
    return new Date().toISOString();
  }

  elapsedMs(startedAt: string, finishedAt: string): number {
    return Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt));
  }
}

export type NodeCheckpoint = {
  runId: string;
  sequence: number;
  result: NodeResult<Record<string, unknown>>;
};

export interface CheckpointStore {
  put(checkpoint: NodeCheckpoint): Promise<void>;
  list(runId: string): Promise<NodeCheckpoint[]>;
}

export class InMemoryCheckpointStore implements CheckpointStore {
  readonly #items: NodeCheckpoint[] = [];

  async put(checkpoint: NodeCheckpoint): Promise<void> {
    this.#items.push(structuredClone(checkpoint));
  }

  async list(runId: string): Promise<NodeCheckpoint[]> {
    return this.#items
      .filter((item) => item.runId === runId)
      .sort((left, right) => left.sequence - right.sequence)
      .map((item) => structuredClone(item));
  }
}

export type WorkflowRunRecord = {
  runId: string;
  workflowId: string;
  workflowVersion: string;
  mode: "full" | "node-test";
  targetNodeId?: string;
  sourceKind: "text" | "public-corpus";
  status: "running" | "success" | "failed";
  startedAt: string;
  finishedAt?: string;
  failedNodeId?: string;
  playerIntent?: PlayerIntent;
  recommendationConstraints?: RecommendationConstraints;
};

export interface RunStore {
  start(record: WorkflowRunRecord): Promise<void>;
  finish(runId: string, update: Pick<WorkflowRunRecord, "status" | "finishedAt" | "failedNodeId">): Promise<void>;
  get(runId: string): Promise<WorkflowRunRecord | null>;
}

export class InMemoryRunStore implements RunStore {
  readonly #runs = new Map<string, WorkflowRunRecord>();

  async start(record: WorkflowRunRecord): Promise<void> {
    this.#runs.set(record.runId, structuredClone(record));
  }

  async finish(runId: string, update: Pick<WorkflowRunRecord, "status" | "finishedAt" | "failedNodeId">): Promise<void> {
    const current = this.#runs.get(runId);
    if (!current) throw new Error(`Unknown run ${runId}.`);
    this.#runs.set(runId, { ...current, ...update });
  }

  async get(runId: string): Promise<WorkflowRunRecord | null> {
    const record = this.#runs.get(runId);
    return record ? structuredClone(record) : null;
  }
}

export type WorkflowServices = {
  clock: Clock;
  checkpoints: CheckpointStore;
  runs: RunStore;
  modelProvider?: ModelProvider;
  modelProviderName?: string;
  semanticInvocations?: SemanticInvocationStore;
  dependencyVersions?: Record<string, string>;
};

export type WorkflowRunResult = {
  runId: string;
  status: "success";
  values: Record<string, unknown>;
  nodeResults: Record<string, NodeResult<Record<string, unknown>>>;
};

type RuntimeState = {
  values: Record<string, unknown>;
  nodeResults: Record<string, NodeResult<Record<string, unknown>>>;
  executionCount: number;
};

type DynamicStateGraph = {
  addNode(
    nodeId: string,
    action: (state: RuntimeState) => Promise<Partial<RuntimeState>>
  ): DynamicStateGraph;
  addEdge(from: string | string[], to: string): DynamicStateGraph;
  addConditionalEdges(
    from: string,
    router: (state: RuntimeState) => string[]
  ): DynamicStateGraph;
  compile(options: { name: string }): {
    invoke(input: RuntimeState): Promise<RuntimeState>;
  };
};

const RuntimeStateSchema = new StateSchema({
  values: new ReducedValue(
    z.record(z.string(), z.unknown()).default({}),
    { reducer: (current, next) => ({ ...current, ...next }) }
  ),
  nodeResults: new ReducedValue(
    z.record(z.string(), z.unknown()).default({}),
    { reducer: (current, next) => ({ ...current, ...next }) }
  ),
  executionCount: new ReducedValue(
    z.number().int().nonnegative().default(0),
    { reducer: (current, next) => current + next }
  ),
});

function inputForNode(node: NodeDefinition, values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.keys(node.reads).map((channel) => [channel, values[channel]]));
}

function conditionValue(values: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((current, key) => {
    if (current === null || typeof current !== "object") return undefined;
    return (current as Record<string, unknown>)[key];
  }, values);
}

function conditionMatches(condition: WorkflowCondition, values: Record<string, unknown>): boolean {
  const actual = conditionValue(values, condition.path);
  if (condition.operator === "exists") return actual !== undefined;
  if (condition.operator === "equals") return Object.is(actual, condition.value);
  return !Object.is(actual, condition.value);
}

function issueFromError(nodeId: string, error: unknown): AnalysisIssue {
  if (error instanceof NodeExecutionError) return error.issue;
  return analysisIssueSchema.parse({
    nodeId,
    code: error instanceof z.ZodError ? "NODE_SCHEMA_INVALID" : "NODE_EXECUTION_FAILED",
    severity: "error",
    message: error instanceof Error ? error.message : String(error),
  });
}

function semanticEvidenceReferences(output: unknown): Array<{ sourceId: string; locator: string }> {
  const references = new Map<string, { sourceId: string; locator: string }>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const child of value) visit(child);
      return;
    }
    if (value === null || typeof value !== "object") return;
    const candidate = value as Record<string, unknown>;
    if (typeof candidate.sourceId === "string" && typeof candidate.locator === "string") {
      references.set(`${candidate.sourceId}\u0000${candidate.locator}`, {
        sourceId: candidate.sourceId,
        locator: candidate.locator,
      });
    }
    for (const child of Object.values(candidate)) visit(child);
  };
  visit(output);
  return [...references.values()].sort((left, right) =>
    left.sourceId.localeCompare(right.sourceId) || left.locator.localeCompare(right.locator));
}

async function withTimeout<T>(operation: Promise<T>, timeoutMs: number, nodeId: string): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => reject(new NodeExecutionError({
      nodeId,
      code: "NODE_TIMEOUT",
      severity: "error",
      message: `Node exceeded its ${timeoutMs}ms timeout.`,
    })), timeoutMs);
  });
  try {
    return await Promise.race([operation, deadline]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export async function executeWorkflow(
  compiled: CompiledWorkflow,
  initialValues: Record<string, unknown>,
  services: WorkflowServices,
  options?: {
    replayFrom?: { runId: string; nodeId: string };
    runMetadata?: Pick<WorkflowRunRecord, "mode" | "targetNodeId" | "sourceKind" | "playerIntent" | "recommendationConstraints">;
  }
): Promise<WorkflowRunResult> {
  for (const channel of Object.keys(compiled.definition.inputChannels)) {
    if (!(channel in initialValues)) {
      throw new WorkflowCompileError("WORKFLOW_INPUT_MISSING", `Initial channel ${channel} is required.`);
    }
  }
  const runId = randomUUID();
  const startedAt = services.clock.now();
  await services.runs.start({
    runId,
    workflowId: compiled.definition.workflowId,
    workflowVersion: compiled.definition.version,
    mode: options?.runMetadata?.mode ?? "full",
    ...(options?.runMetadata?.targetNodeId
      ? { targetNodeId: options.runMetadata.targetNodeId }
      : {}),
    sourceKind: options?.runMetadata?.sourceKind ?? "text",
    ...(options?.runMetadata?.playerIntent ? { playerIntent: options.runMetadata.playerIntent } : {}),
    ...(options?.runMetadata?.recommendationConstraints
      ? { recommendationConstraints: options.runMetadata.recommendationConstraints }
      : {}),
    status: "running",
    startedAt,
  });

  const replayResults = new Map<string, NodeResult<Record<string, unknown>>>();
  const replayAncestors = new Set<string>();
  if (options?.replayFrom) {
    const target = options.replayFrom.nodeId;
    if (!compiled.nodes.has(target)) {
      throw new WorkflowCompileError("REPLAY_NODE_UNKNOWN", `Replay node ${target} is not in the workflow.`);
    }
    for (const ancestor of compiled.ancestors.get(target) ?? []) replayAncestors.add(ancestor);
    for (const checkpoint of await services.checkpoints.list(options.replayFrom.runId)) {
      if (checkpoint.result.status === "success") replayResults.set(checkpoint.result.nodeId, checkpoint.result);
    }
    for (const ancestor of replayAncestors) {
      if (!replayResults.has(ancestor)) {
        throw new WorkflowCompileError("REPLAY_CHECKPOINT_MISSING", `Replay checkpoint for ${ancestor} is missing.`);
      }
    }
  }

  let sequence = 0;
  const persistCheckpoint = async (checkpoint: NodeCheckpoint, nodeId: string): Promise<void> => {
    try {
      await services.checkpoints.put(checkpoint);
    } catch (error) {
      throw new WorkflowExecutionError(runId, analysisIssueSchema.parse({
        nodeId,
        code: "CHECKPOINT_WRITE_FAILED",
        severity: "error",
        message: "The node result could not be persisted to the checkpoint store.",
        details: {
          dependencyVersions: { ...(services.dependencyVersions ?? {}) },
          reason: error instanceof Error ? error.message : String(error),
        },
      }), error);
    }
  };
  // Node names come from a validated versioned definition, so the graph's
  // compile-time node-name union is necessarily dynamic at this boundary.
  const graph = new StateGraph(RuntimeStateSchema) as unknown as DynamicStateGraph;
  for (const [nodeId, node] of compiled.nodes) {
    graph.addNode(nodeId, async (state: RuntimeState) => {
      const rawInput = inputForNode(node, state.values);
      const dependencies = { ...(services.dependencyVersions ?? {}) };
      const inputHash = createNodeCacheKey({
        nodeId,
        nodeVersion: node.manifest.version,
        input: rawInput,
        dependencies,
        ...(node.manifest.cacheDependencies ? { contentDependencies: node.manifest.cacheDependencies } : {}),
      });
      const started = services.clock.now();
      const cached = replayAncestors.has(nodeId) ? replayResults.get(nodeId) : undefined;
      let semanticRuntime: ScopedSemanticInvocationRuntime | undefined;
      try {
        const input = node.inputSchema.parse(rawInput);
        if (cached?.status === "success") {
          if (cached.runId !== options?.replayFrom?.runId || cached.nodeId !== nodeId) {
            throw new NodeExecutionError({
              nodeId, code: "REPLAY_SOURCE_MISMATCH", severity: "error",
              message: "Replay checkpoint does not belong to the explicitly selected run and node.",
              details: { selectedRunId: options?.replayFrom?.runId, checkpointRunId: cached.runId, checkpointNodeId: cached.nodeId },
            });
          }
          if (cached.nodeVersion !== node.manifest.version || cached.inputHash !== inputHash) {
            throw new NodeExecutionError({
              nodeId,
              code: "REPLAY_INPUT_MISMATCH",
              severity: "error",
              message: "Replay requires the same node version, input, and dependency versions.",
              details: {
                cachedNodeVersion: cached.nodeVersion,
                currentNodeVersion: node.manifest.version,
                cachedInputHash: cached.inputHash,
                currentInputHash: inputHash,
              },
            });
          }
          if (createWorkflowContentHash(cached.contentDependencies ?? null)
            !== createWorkflowContentHash(node.manifest.cacheDependencies ?? null)) {
            throw new NodeExecutionError({
              nodeId, code: "REPLAY_POLICY_IDENTITY_MISMATCH", severity: "error",
              message: "Replay policy content receipt differs from the current node's declared dependencies.",
            });
          }
          const replay = nodeResultSchema(node.outputSchema).safeParse(cached);
          if (!replay.success || replay.data.status !== "success") {
            throw new NodeExecutionError({
              nodeId, code: "REPLAY_OUTPUT_INVALID", severity: "error",
              message: "Selected replay checkpoint does not satisfy the current node result/output contract.",
            });
          }
          assertJsonSerializable(nodeId, replay.data.output);
          if (createWorkflowContentHash(replay.data.output) !== cached.outputHash) {
            throw new NodeExecutionError({
              nodeId, code: "REPLAY_OUTPUT_HASH_MISMATCH", severity: "error",
              message: "Selected replay output differs from its recorded content hash.",
            });
          }
          node.validateOutput?.(input, replay.data.output);
          const finished = services.clock.now();
          const result: NodeResult<Record<string, unknown>> = {
            ...replay.data,
            runId,
            attempt: cached.attempt + 1,
            metrics: {
              ...cached.metrics,
              startedAt: started,
              finishedAt: finished,
              durationMs: services.clock.elapsedMs(started, finished),
              cache: "hit",
            },
          };
          sequence += 1;
          await persistCheckpoint({ runId, sequence, result }, nodeId);
          return { values: result.output, nodeResults: { [nodeId]: result }, executionCount: 1 };
        }
        if (node.manifest.kind === "semantic" && !services.modelProvider) {
          throw new NodeExecutionError({
            nodeId,
            code: "MODEL_PROVIDER_UNAVAILABLE",
            severity: "error",
            message: "Semantic node requires an available model provider.",
          });
        }
        semanticRuntime = node.manifest.kind === "semantic" && services.modelProvider
          ? new ScopedSemanticInvocationRuntime({
            scope: {
              nodeId,
              nodeVersion: node.manifest.version,
              runId,
              attempt: 1,
              providerName: services.modelProviderName ?? services.modelProvider.modelFamily,
            },
            provider: services.modelProvider,
          })
          : undefined;
        const output = node.outputSchema.parse(await withTimeout(
          Promise.resolve(node.execute(input, {
            runId,
            attempt: 1,
            clock: services.clock,
            modelProvider: node.manifest.kind === "semantic" ? undefined : services.modelProvider,
            semanticRuntime,
          })),
          node.manifest.timeoutMs,
          nodeId
        ));
        assertJsonSerializable(nodeId, output);
        node.validateOutput?.(input, output);
        const finished = services.clock.now();
        const result = nodeResultSchema(node.outputSchema).parse({
          nodeId,
          nodeVersion: node.manifest.version,
          runId,
          attempt: 1,
          status: "success",
          inputHash,
          outputHash: createWorkflowContentHash(output),
          output,
          claims: [] satisfies AnalysisClaim[],
          issues: [],
          metrics: {
            startedAt: started,
            finishedAt: finished,
            durationMs: services.clock.elapsedMs(started, finished),
            cache: "miss",
          },
          dependencies,
          ...(node.manifest.cacheDependencies ? { contentDependencies: node.manifest.cacheDependencies } : {}),
        }) as NodeResult<Record<string, unknown>>;
        sequence += 1;
        await persistCheckpoint({ runId, sequence, result }, nodeId);
        const invocationTraces = semanticRuntime?.snapshot() ?? [];
        const successfulTraces = invocationTraces.filter((trace) => trace.status === "success" && trace.response);
        if (successfulTraces.length > 0 && services.semanticInvocations) {
          const promptVersion = [...new Set(successfulTraces.map((trace) => trace.request.promptVersion))]
            .sort().join("+");
          const modelSnapshot = [...new Set(successfulTraces.map((trace) => trace.request.modelSnapshot))]
            .sort().join("+");
          const policyVersion = [...new Set(successfulTraces.map((trace) => trace.request.policyVersion))]
            .sort().join("+");
          await services.semanticInvocations.putSemanticSuccess({
            executionKind: "provider-api",
            nodeId,
            nodeVersion: node.manifest.version,
            runId,
            attempt: 1,
            input: structuredClone(input),
            inputHash,
            provider: semanticRuntime!.scope.providerName,
            modelFamily: successfulTraces[0].response!.modelFamily,
            modelSnapshot,
            promptVersion,
            schemaVersion: node.manifest.outputSchema,
            policyVersion,
            rawOutputs: successfulTraces.map((trace) => structuredClone(trace.response!.rawOutput)),
            parsedOutput: structuredClone(output),
            evidenceReferences: semanticEvidenceReferences(output),
            completedAt: finished,
          });
        }
        return { values: output, nodeResults: { [nodeId]: result }, executionCount: 1 };
      } catch (error) {
        if (error instanceof WorkflowExecutionError && error.issue.code === "CHECKPOINT_WRITE_FAILED") {
          throw error;
        }
        const issue = issueFromError(nodeId, error);
        const finished = services.clock.now();
        const result = nodeResultSchema(node.outputSchema).parse({
          nodeId,
          nodeVersion: node.manifest.version,
          runId,
          attempt: 1,
          status: "failed",
          inputHash,
          claims: [],
          issues: [issue],
          metrics: {
            startedAt: started,
            finishedAt: finished,
            durationMs: services.clock.elapsedMs(started, finished),
            cache: "bypass",
          },
          dependencies,
          ...(node.manifest.cacheDependencies ? { contentDependencies: node.manifest.cacheDependencies } : {}),
        }) as NodeResult<Record<string, unknown>>;
        sequence += 1;
        await persistCheckpoint({ runId, sequence, result }, nodeId);
        if (
          node.manifest.kind === "semantic"
          && services.semanticInvocations
          && semanticRuntime
          && semanticRuntime.snapshot().length > 0
        ) {
          const invocationTraces = semanticRuntime.snapshot();
          const promptVersion = [...new Set(invocationTraces.map((trace) => trace.request.promptVersion))]
            .sort().join("+");
          const modelSnapshot = [...new Set(invocationTraces.map((trace) => trace.request.modelSnapshot))]
            .sort().join("+");
          const policyVersion = [...new Set(invocationTraces.map((trace) => trace.request.policyVersion))]
            .sort().join("+");
          await services.semanticInvocations.putSemanticFailure({
            executionKind: "provider-api",
            nodeId,
            nodeVersion: node.manifest.version,
            runId,
            attempt: 1,
            inputHash,
            provider: semanticRuntime.scope.providerName,
            modelFamily: services.modelProvider!.modelFamily,
            modelSnapshot,
            promptVersion,
            schemaVersion: node.manifest.outputSchema,
            policyVersion,
            code: issue.code,
            message: issue.message,
            ...(issue.details ? { details: issue.details } : {}),
            failedAt: finished,
          });
        }
        throw new WorkflowExecutionError(runId, issue, error);
      }
    });
  }

  graph.addEdge(START, compiled.definition.entryNodeId);
  const joinEdges = new Set<string>();
  for (const group of compiled.definition.parallelGroups) {
    if (!group.joinNodeId) continue;
    const sources = group.joinSourceNodeIds ?? group.nodeIds;
    graph.addEdge(sources, group.joinNodeId);
    for (const nodeId of sources) joinEdges.add(`${nodeId}->${group.joinNodeId}`);
  }
  const conditionalBySource = new Map<string, WorkflowDefinition["edges"]>();
  for (const edge of compiled.definition.edges) {
    if (joinEdges.has(`${edge.from}->${edge.to}`)) continue;
    if (edge.condition) {
      const entries = conditionalBySource.get(edge.from) ?? [];
      entries.push(edge);
      conditionalBySource.set(edge.from, entries);
    } else {
      graph.addEdge(edge.from, edge.to);
    }
  }
  for (const [source, edges] of conditionalBySource) {
    graph.addConditionalEdges(source, (state: RuntimeState) =>
      edges.filter((edge) => edge.condition && conditionMatches(edge.condition, state.values)).map((edge) => edge.to)
    );
  }
  for (const terminalNodeId of configuredTerminalNodeIds(compiled.definition)) {
    graph.addEdge(terminalNodeId, END);
  }

  try {
    const state = await graph.compile({ name: `${compiled.definition.workflowId}@${compiled.definition.version}` }).invoke({
      values: initialValues,
      nodeResults: {},
      executionCount: 0,
    }) as RuntimeState;
    if (state.executionCount > compiled.definition.budgets.maxNodeExecutions) {
      throw new WorkflowExecutionError(runId, {
        nodeId: compiled.definition.terminalNodeId,
        code: "EXECUTION_BUDGET_EXCEEDED",
        severity: "error",
        message: "Workflow exceeded its node execution budget.",
      });
    }
    await services.runs.finish(runId, { status: "success", finishedAt: services.clock.now() });
    return { runId, status: "success", values: state.values, nodeResults: state.nodeResults };
  } catch (error) {
    const workflowError = error instanceof WorkflowExecutionError
      ? error
      : new WorkflowExecutionError(runId, issueFromError(compiled.definition.terminalNodeId, error), error);
    await services.runs.finish(runId, {
      status: "failed",
      finishedAt: services.clock.now(),
      failedNodeId: workflowError.nodeId,
    });
    throw workflowError;
  }
}
