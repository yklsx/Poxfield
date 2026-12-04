import { z } from "zod";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";

const text = z.string().min(1), sha = z.string().regex(/^[a-f0-9]{64}$/);
const presence = <T extends z.ZodType>(schema: T) => z.discriminatedUnion("status", [z.object({ status: z.literal("present"), value: schema }).strict(), z.object({ status: z.literal("missing") }).strict()]);
const sourceProvenanceSchema = z.object({ apiVersion: text, apiSchemaSha256: sha, responseSha256: sha, responsePointer: z.string().regex(/^\/(?:results\/(?:included|results)|results)\/\d+$/) }).strict();
const sourceComponentSchema = z.object({
  quantity: z.number().int().positive().max(1024), zoneLocations: presence(z.array(text)), mustBeCommander: presence(z.boolean()),
  battlefieldCardState: presence(z.string()), graveyardCardState: presence(z.string()), exileCardState: presence(z.string()), libraryCardState: presence(z.string()),
}).strict();
const usedCardSchema = sourceComponentSchema.extend({ name: text, oracleId: presence(text), usedFace: presence(z.number().int().min(1).max(32767).nullable()) });
const templateSchema = sourceComponentSchema.extend({ templateId: z.number().int().positive(), name: text, scryfallQuery: presence(z.string().nullable()) });
const producedSchema = z.array(z.object({ name: text, quantity: z.number().int().positive() }).strict());
const bodySchema = z.object({ schemaVersion: z.literal("ExternalComboProcedure@1"), recordId: text, description: presence(z.string()), manaNeeded: presence(z.string()),
  easyPrerequisites: presence(z.string()), notablePrerequisites: presence(z.string()), notes: presence(z.string()), uses: z.array(usedCardSchema).min(1),
  requires: presence(z.array(templateSchema)), produces: presence(producedSchema),
}).strict();
export const comboSourceProcedureSchema = bodySchema.extend({ provenance: sourceProvenanceSchema, recordContentHash: sha, sourceEvidenceHash: sha, contentHash: sha });
export type ComboSourceProcedure = z.infer<typeof comboSourceProcedureSchema>;
type Json = z.infer<ReturnType<typeof z.json>>;
function object(raw: unknown): Record<string, Json> { return z.record(z.string(), z.json()).parse(raw); }
function field<T extends z.ZodType>(raw: Record<string, Json>, key: string, schema: T): z.infer<ReturnType<typeof presence<T>>> {
  return presence(schema).parse(Object.hasOwn(raw, key) ? { status: "present", value: raw[key] } : { status: "missing" });
}
function component(raw: Record<string, Json>) {
  return { quantity: z.number().int().positive().max(1024).parse(raw.quantity), zoneLocations: field(raw, "zoneLocations", z.array(text)), mustBeCommander: field(raw, "mustBeCommander", z.boolean()),
    battlefieldCardState: field(raw, "battlefieldCardState", z.string()), graveyardCardState: field(raw, "graveyardCardState", z.string()), exileCardState: field(raw, "exileCardState", z.string()), libraryCardState: field(raw, "libraryCardState", z.string()) };
}
/** Source transport only. No inferred steps, raw-zone mapping, template query, card lookup or verification. */
export function captureComboSourceProcedure(rawSource: unknown, rawProvenance: unknown): ComboSourceProcedure {
  const source = object(rawSource), provenance = sourceProvenanceSchema.parse(rawProvenance);
  const uses = z.array(z.json()).min(1).parse(source.uses).map((value) => { const use = object(value), card = object(use.card); return { ...component(use), name: text.parse(card.name), oracleId: field(card, "oracleId", text), usedFace: field(use, "usedFace", z.number().int().min(1).max(32767).nullable()) }; });
  const requirements = Object.hasOwn(source, "requires") ? { status: "present" as const, value: z.array(z.json()).parse(source.requires).map((value) => { const requirement = object(value), template = object(requirement.template); return { ...component(requirement), templateId: z.number().int().positive().parse(template.id), name: text.parse(template.name), scryfallQuery: field(template, "scryfallQuery", z.string().nullable()) }; }) } : { status: "missing" as const };
  const produced = Object.hasOwn(source, "produces") ? { status: "present" as const, value: z.array(z.json()).parse(source.produces).map((value) => { const production = object(value), feature = object(production.feature); return { name: text.parse(feature.name), quantity: z.number().int().positive().parse(production.quantity) }; }) } : { status: "missing" as const };
  const body = bodySchema.parse({ schemaVersion: "ExternalComboProcedure@1", recordId: text.parse(source.id), description: field(source, "description", z.string()), manaNeeded: field(source, "manaNeeded", z.string()),
    easyPrerequisites: field(source, "easyPrerequisites", z.string()), notablePrerequisites: field(source, "notablePrerequisites", z.string()), notes: field(source, "notes", z.string()), uses, requires: requirements, produces: produced });
  const recordContentHash = hash(source), sourceEvidenceHash = hash({ ...provenance, recordContentHash });
  return comboSourceProcedureSchema.parse({ ...body, provenance, recordContentHash, sourceEvidenceHash, contentHash: hash(body) });
}
export function validateComboSourceProcedure(raw: unknown): ComboSourceProcedure {
  const procedure = comboSourceProcedureSchema.parse(raw);
  const { provenance, recordContentHash, sourceEvidenceHash, contentHash, ...body } = procedure;
  if (hash(body) !== contentHash || hash({ ...provenance, recordContentHash }) !== sourceEvidenceHash) throw new Error("Combo source procedure content/provenance hash mismatch.");
  return procedure;
}
