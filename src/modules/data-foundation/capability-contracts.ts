import { z } from "zod";
import { ruleAlignedProfileV2Schema } from "@/lib/analysis-v2/intrinsic-semantics/rules-grammar-v2";
import { ruleDeclarationProfileSchema } from "@/lib/analysis-v2/intrinsic-semantics/rules-declarations";
import { ruleDeclarationProfileV2Schema } from "@/lib/analysis-v2/intrinsic-semantics/rules-declarations-v2";
import { ruleDeclarationProfileV3Schema } from "@/lib/analysis-v2/intrinsic-semantics/rules-declarations-v3";
import { ruleDeclarationCdaProfileSchema } from "./semantics/rule-declarations-cda";
import { eventDeclarationProfileSchema } from "./semantics/rule-declarations-events";
import { effectDeclarationProfileSchema } from "./semantics/rule-declarations-effects";
import { variableCostProfileSchema } from "./semantics/rule-declarations-variable-cost";
import { extendedProfileSchema } from "./semantics/rule-declarations-extended";
import { drawProfileSchema } from "./semantics/rule-declarations-draw";
import { linkedChoiceProfileSchema } from "./semantics/rule-declarations-linked-choice";
import { v16ProfileSchema } from "./semantics/rule-declarations-v16";

const text = z.string().min(1);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const definition = z.strictObject({ definitionId: text, key: text, pointer: text });

const capabilityProfile = z.discriminatedUnion("schemaVersion", [
  ruleAlignedProfileV2Schema,
  ruleDeclarationProfileSchema,
  ruleDeclarationProfileV2Schema,
  ruleDeclarationProfileV3Schema,
  ruleDeclarationCdaProfileSchema,
  eventDeclarationProfileSchema,
  effectDeclarationProfileSchema,
  variableCostProfileSchema,
  extendedProfileSchema,
  drawProfileSchema,
  linkedChoiceProfileSchema,
  v16ProfileSchema,
]);

export const capabilitySetSchema = z.strictObject({
  schemaVersion: z.literal("IntrinsicCapabilitySet@1"),
  label: z.literal("Agent Fixture"),
  executionKind: z.literal("codex-agent-fixture"),
  semanticSnapshotId: sha256,
  receiptHash: sha256,
  executionProof: z.literal(false),
  productionPublished: z.literal(false),
  consumer: z.strictObject({ id: z.literal("basic-analysis"), version: z.enum(["1", "2"]) }),
  cards: z
    .array(
      z.strictObject({
        oracleId: text,
        sourceId: text,
        factsHash: sha256,
        semanticKey: sha256,
        profileHash: sha256,
        profile: capabilityProfile,
        profileSchemaVersion: text,
        grammarVersion: text,
        producerVersion: text,
        auditVersion: text,
        abilities: z.array(definition),
        ruleProcedures: z.array(definition),
      }),
    )
    .min(1),
});

export type IntrinsicCapabilitySet = z.infer<typeof capabilitySetSchema>;
