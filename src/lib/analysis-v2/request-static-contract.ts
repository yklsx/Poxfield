import path from "node:path";
import { createAgentGenerationContext } from "./agent-generation-context";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";
import { hashLuna6Bytes } from "@/lib/workflow/luna6-agent-artifacts";
import { emitResponseStaticType } from "./request-static-types-v2";
import { appendDeclarationAuthoringHelpers } from "./intrinsic-semantics/declaration-authoring-contract";

export const REQUEST_BOUND_GENERATION_PROTOCOL = {
  version: "request-bound-static-writer@1",
  instruction: "Author the sole response in generation/N.ts as a default function (context: AgentGenerationContext): Response. Import readTask and the request-specific Response type from ./contract-N; call readTask(context) for the frozen literal task. Copy card/face/line and evidence identities from that exact task. Compile the supplied tsconfig-N.json before the sole execution; static authoring checks may correct code compilation errors before any raw response exists. Do not bypass types with assertions other than as const, any, unknown casts, suppression directives or untyped escape paths. Invoke analysis:generate-agent-response once with the exact --request path; it derives all paths and serializes your original object once. Never write raw JSON or response paths yourself, rerun generation, use runtime output-schema feedback to revise a response, repair an existing raw response, or borrow identities from another card. Formal runtime validation remains mandatory; static compilation is not a Gate pass.",
} as const;

export function createRequestStaticContract(options: { workspaceRoot: string; requestPath: string; requestSerialized: string }) {
  const context = createAgentGenerationContext(options.requestPath, options.requestSerialized), types = emitResponseStaticType(context.request.outputSchemaVersion, context.request.outputJsonSchema);
  const contextImport = path.resolve(options.workspaceRoot, "src/lib/analysis-v2/agent-generation-context").replaceAll("\\", "/");
  const hashImport = path.resolve(options.workspaceRoot, "src/lib/workflow/semantic-cache").replaceAll("\\", "/");
  const taskHash = createSemanticArtifactHash(context.task);
  const baseSource = [
    "// Generated immutable input/type projection. No model output, schema repair or inference.",
    `import type { AgentGenerationContext } from ${JSON.stringify(contextImport)};`,
    `import { createSemanticArtifactHash } from ${JSON.stringify(hashImport)};`,
    types.source,
    `const taskData = ${JSON.stringify(context.task, null, 2)} as const;`,
    "function freeze(value: unknown): void { if (value !== null && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } }",
    "freeze(taskData);",
    "export function readTask(context: AgentGenerationContext): typeof taskData {",
    `  if (context.requestSha256 !== ${JSON.stringify(context.requestSha256)} || createSemanticArtifactHash(context.task) !== ${JSON.stringify(taskHash)}) throw new Error('Static contract does not match its exact immutable request/task.');`,
    "  return taskData;",
    "}",
    "",
  ].join("\n");
  const source = appendDeclarationAuthoringHelpers({ workspaceRoot: options.workspaceRoot, outputSchemaVersion: context.request.outputSchemaVersion, source: baseSource });
  return {
    schemaVersion: "RequestStaticContract@1" as const, compilerVersion: types.version,
    requestPath: context.requestPath, requestSha256: context.requestSha256,
    contractPath: path.posix.join(path.posix.dirname(context.generatorPath), `contract-${context.request.batchIndex}.ts`),
    source, sourceSha256: hashLuna6Bytes(source), taskHash, outputSchemaHash: createSemanticArtifactHash(context.request.outputJsonSchema),
  };
}
