import { z } from "zod";
import { luna6ArtifactPathSchema, parseLuna6GateRequestArtifact } from "@/lib/workflow/luna6-agent-artifacts";

function freeze(value: unknown): void {
  if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); }
}
/** Tool transport only. The model still owns every semantic field in its returned object. */
export function createAgentGenerationContext(requestPath: string, serialized: string) {
  luna6ArtifactPathSchema.parse(requestPath);
  const { artifact: request, artifactHash: requestSha256 } = parseLuna6GateRequestArtifact(serialized);
  const base = `.runtime/agent-gates/${request.nodeId}/${request.nodeVersion}/${request.runId}/attempt-${request.attempt}`;
  if (requestPath !== `${base}/requests/${request.batchIndex}.json`) throw new Error("Generation request path does not match its immutable identity.");
  const messages = request.messages.filter((message) => message.role === "user");
  if (messages.length !== 1) throw new Error("Generation requires exactly one declared user-task payload.");
  const task = z.record(z.string(), z.unknown()).parse(JSON.parse(messages[0].content));
  freeze(request); freeze(task);
  return Object.freeze({ requestPath, requestSha256, request, task, responsePath: `${base}/responses/${request.batchIndex}.json`, generatorPath: `${base}/generation/${request.batchIndex}.ts` });
}
export type AgentGenerationContext = ReturnType<typeof createAgentGenerationContext>;
