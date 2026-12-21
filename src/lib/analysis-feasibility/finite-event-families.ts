import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { sourceBoundDecisionSchema } from "./finite-decision";

const id = z.string().min(1).max(160), sha = z.string().regex(/^[a-f0-9]{64}$/);
const familiesSchema = z.array(z.strictObject({ eventId: id, memberEventIds: z.array(id).min(1).max(32),
  requirementHashes: z.array(sha).min(1) })).min(1).max(16);

/** Add exact unions as terminal event memberships. Objective equivalence is
 * required because the upstream compiler may have pruned already-successful
 * states. No product of marginals, rescaling or independent family policy. */
export function compileObservedEventFamilies(rawGraph: unknown, rawFamilies: unknown) {
  const graph = sourceBoundDecisionSchema.parse(rawGraph), families = familiesSchema.parse(rawFamilies);
  if (new Set(families.map(family => family.eventId)).size !== families.length) throw new Error("Duplicate family identity");
  const members = new Set<string>();
  for (const family of families) {
    if (graph.routeIds.includes(family.eventId)) throw new Error("Family identity collision with source event");
    if (new Set(family.memberEventIds).size !== family.memberEventIds.length) throw new Error("Duplicate family member event");
    if (new Set(family.requirementHashes).size !== family.requirementHashes.length) throw new Error("Duplicate requirement identity");
    for (const member of family.memberEventIds) {
      if (!graph.routeIds.includes(member)) throw new Error("Unknown family member event");
      members.add(member);
    }
    family.memberEventIds.sort(); family.requirementHashes.sort();
  }
  if (members.size !== graph.objectiveRouteIds.length || graph.objectiveRouteIds.some(id => !members.has(id))) {
    throw new Error("Family members must exactly cover the original union objective");
  }
  families.sort((a, b) => a.eventId.localeCompare(b.eventId));
  return sourceBoundDecisionSchema.parse({ ...graph,
    compilerVersion: "ObservedEventFamilyCompiler@1",
    compilerInputHash: hash({ upstreamInputHash: graph.compilerInputHash, upstreamGraphHash: hash(graph), families }),
    programHashes: [...new Set([...graph.programHashes, ...families.flatMap(family => family.requirementHashes)])].sort(),
    routeIds: [...graph.routeIds, ...families.map(family => family.eventId)], objectiveRouteIds: families.map(family => family.eventId),
    nodes: graph.nodes.map(node => node.kind !== "terminal" ? node : { ...node, achievedRouteIds: [
      ...node.achievedRouteIds, ...families.filter(family => family.memberEventIds.some(member => node.achievedRouteIds.includes(member))).map(family => family.eventId),
    ] }),
  });
}
