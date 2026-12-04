import { createHash } from "node:crypto";
import { z } from "zod";
import { cardFactProfileSchema, type CardFactProfile } from "@/lib/workflow/contracts";
import { semanticCardRoleSchema } from "@/lib/workflow/role-taxonomy";
import { ruleEvidenceSchema } from "./rule-evidence";

const text = z.string().min(1);
const references = z.array(text).refine((values) => new Set(values).size === values.length, "References must be unique.");
const cited = references.refine((values) => values.length > 0, "Evidence is required.");
const index = z.number().int().nonnegative();
const zone = z.enum(["library", "hand", "battlefield", "graveyard", "exile", "command", "stack", "outside-game"]);
const actor = z.enum(["source-controller", "source-owner", "opponent", "each-opponent", "each-player", "chosen-player", "other"]);
const resource = z.enum(["mana", "cards", "life", "creatures", "artifacts", "enchantments", "tokens", "counters", "lands", "spells", "abilities", "turns", "combat", "access", "other"]);
const quantity = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fixed"), value: z.number().int().nonnegative() }).strict(),
  z.object({ kind: z.literal("variable"), expression: text }).strict(),
  z.object({ kind: z.literal("unbounded") }).strict(),
]);
const additionalCost = z.object({ kind: z.enum(["tap-source", "untap-source", "sacrifice", "discard", "pay-life", "exile", "remove-counter", "mana", "other"]), description: text }).strict();

export const abilityDescriptionSchema = z.object({
  abilityKey: z.string().regex(/^a\d+$/), faceIndex: index, lineIndexes: z.array(index).min(1).refine((values) => new Set(values).size === values.length, "Line references must be unique."),
  kind: z.enum(["spell", "activated", "triggered", "static", "replacement", "special-action"]),
  actor, sourceZones: z.array(zone).min(1),
  targets: z.array(z.object({ controller: actor, selector: text, required: z.boolean() }).strict()),
  costs: z.object({ mana: text.nullable(), additional: z.array(additionalCost), optional: z.array(additionalCost) }).strict(),
  conditions: z.array(z.object({ kind: z.enum(["board-state", "combat-damage", "opponent-choice", "random", "resource-threshold", "zone", "trigger-event", "other"]), description: text }).strict()),
  timing: z.object({
    windows: z.array(z.enum(["priority", "sorcery", "combat", "beginning", "end-step", "upkeep", "draw-step", "replacement", "static", "custom"])).min(1),
    delay: z.enum(["immediate", "combat-damage", "next-turn", "condition", "custom"]), description: text,
  }).strict(),
  outputs: z.array(z.object({
    method: z.enum(["add-mana", "draw", "select", "search", "create-token", "deal-damage", "lose-life", "gain-life", "destroy", "exile", "return", "counter", "modify", "prevent", "restrict", "additional-turn", "extra-combat", "alternate-win", "untap", "tap", "cast", "play", "modify-cost", "reveal", "copy", "mill", "discard", "sacrifice", "move", "other"]),
    resource, amount: quantity, recipient: actor, object: text, fromZone: zone.nullable(), toZone: zone.nullable(),
    netChange: z.enum(["gain", "loss", "transfer", "conditional", "none"]),
  }).strict()).min(1),
  frequency: z.object({ kind: z.enum(["once", "once-per-turn", "repeatable", "conditional"]), restriction: text.nullable() }).strict(),
  modeGroup: text.nullable(), evidenceLocators: cited, ruleNumbers: references,
}).strict();

const lineCoverageSchema = z.discriminatedUnion("status", [
  z.object({ faceIndex: index, lineIndex: index, status: z.literal("described"), abilityKeys: cited, reason: z.null() }).strict(),
  z.object({ faceIndex: index, lineIndex: index, status: z.literal("unmodeled"), abilityKeys: z.array(z.never()).length(0), reason: text }).strict(),
]);
export const cardAbilityProfileSchema = z.object({
  oracleId: text,
  roles: z.array(z.object({ role: semanticCardRoleSchema, importance: z.enum(["primary", "secondary"]), evidenceLocators: cited }).strict()).min(1).max(4),
  abilities: z.array(abilityDescriptionSchema).max(32), lineCoverage: z.array(lineCoverageSchema).max(64),
  commanderRoles: z.array(z.object({ role: z.enum(["resource-engine", "enabler", "payoff", "finisher", "fixed-entry", "color-identity"]), abilityKeys: references, evidenceLocators: cited }).strict()).max(6),
}).strict();
export const abilityBatchSchema = z.object({ schemaVersion: z.literal("S20AbilityBatch@1"), cards: z.array(cardAbilityProfileSchema).min(1).max(6) }).strict();
export const analysisCardFactSchema = cardFactProfileSchema.extend({ zone: z.enum(["command", "main", "companion"]) });
export const s20AbilityInputSchema = z.object({
  schemaVersion: z.literal("S20AbilityInput@1"), snapshotHash: z.string().regex(/^[a-f0-9]{64}$/), cardDataVersion: text,
  facts: z.array(analysisCardFactSchema).min(1).max(101),
  rules: z.object({ version: text, sourceSha256: z.string().regex(/^[a-f0-9]{64}$/), evidence: z.array(ruleEvidenceSchema) }).strict(),
}).strict();
export const s20AbilityOutputSchema = z.object({ schemaVersion: z.literal("S20AbilityOutput@1"), cards: z.array(cardAbilityProfileSchema).min(1) }).strict();
export type AbilityDescription = z.infer<typeof abilityDescriptionSchema>;
export type CardAbilityProfile = z.infer<typeof cardAbilityProfileSchema>;
export type S20AbilityInput = z.infer<typeof s20AbilityInputSchema>;
export type S20AbilityBatch = z.infer<typeof abilityBatchSchema>;
export type S20AbilityOutput = z.infer<typeof s20AbilityOutputSchema>;

function unique(values: string[], label: string): void { if (new Set(values).size !== values.length) throw new Error(`Duplicate ${label}.`); }
function fieldLocators(fact: Pick<CardFactProfile, "faces">): Set<string> {
  return new Set(fact.faces.flatMap((face) => ["typeLine", "manaCost", "power", "toughness", "loyalty"].map((field) => `face[${face.faceIndex}].${field}`).concat(face.abilityLines.map((line) => line.evidence.locator))));
}

export function validateAbilityInput(raw: unknown): S20AbilityInput {
  const input = s20AbilityInputSchema.parse(raw);
  unique(input.facts.map((fact) => fact.oracleId), "card identities");
  unique(input.rules.evidence.map((rule) => rule.ruleNumber), "rule evidence");
  for (const rule of input.rules.evidence) {
    if (rule.sourceVersion !== input.rules.version || rule.sourceSha256 !== input.rules.sourceSha256
      || createHash("sha256").update(rule.text, "utf8").digest("hex") !== rule.excerptSha256) throw new Error("Rule evidence provenance mismatch.");
  }
  for (const fact of input.facts) {
    if (fact.cardDataVersion !== input.cardDataVersion) throw new Error("Card data version mismatch.");
    unique(fact.faces.map((face) => String(face.faceIndex)), "face identities");
    for (const face of fact.faces) {
      unique(face.abilityLines.map((line) => String(line.lineIndex)), "ability line identities");
      for (const line of face.abilityLines) if (line.evidence.sourceId !== fact.oracleId || line.evidence.locator !== `face[${face.faceIndex}].oracleText#line:${line.lineIndex + 1}`) throw new Error("Ability line source identity mismatch.");
    }
  }
  return input;
}

/** Structural/evidence verification only. Factual quality is diagnosed by downstream auditing. */
export function validateAbilityBatch(rawInput: unknown, rawOutput: unknown, expectedEntityIds: string[]): S20AbilityBatch {
  const output = abilityBatchSchema.parse(rawOutput);
  validateAbilityReferences(rawInput, output.cards, expectedEntityIds);
  return output;
}

export type AbilityReferenceProfile = Pick<CardAbilityProfile, "oracleId" | "roles" | "lineCoverage" | "commanderRoles"> & {
  abilities: Array<Pick<AbilityDescription, "abilityKey" | "faceIndex" | "lineIndexes" | "evidenceLocators" | "ruleNumbers">>;
};

/** Shared reference invariants are independent from a versioned semantic method vocabulary. */
export function validateAbilityReferences(rawInput: unknown, cards: AbilityReferenceProfile[], expectedEntityIds: string[]): void {
  const input = validateAbilityInput(rawInput);
  unique(expectedEntityIds, "expected batch identities");
  unique(cards.map((card) => card.oracleId), "output card identities");
  const expected = new Set(expectedEntityIds);
  if (cards.length !== expected.size || cards.some((card) => !expected.has(card.oracleId))) throw new Error("Output cards do not match the exact expected batch identities.");
  const ruleNumbers = new Set(input.rules.evidence.map((rule) => rule.ruleNumber));
  for (const card of cards) {
    const fact = input.facts.find((fact) => fact.oracleId === card.oracleId);
    if (!fact) throw new Error("Output card is absent from the full node input.");
    if (card.roles.filter((role) => role.importance === "primary").length !== 1) throw new Error("Exactly one primary card role is required.");
    unique(card.roles.map((role) => role.role), "card roles");
    unique(card.abilities.map((ability) => ability.abilityKey), "ability keys");
    unique(card.commanderRoles.map((role) => role.role), "commander roles");
    if (fact.zone === "command" ? card.commanderRoles.length === 0 : card.commanderRoles.length !== 0) throw new Error("Commander roles must match the card's command/main zone.");
    const allowed = fieldLocators(fact);
    const checkLocators = (locators: string[]) => { if (locators.some((locator) => !allowed.has(locator))) throw new Error(`Unknown evidence locator for ${card.oracleId}.`); };
    for (const role of card.roles) checkLocators(role.evidenceLocators);
    for (const role of card.commanderRoles) {
      checkLocators(role.evidenceLocators);
      if (role.role !== "color-identity" && !role.abilityKeys.length || role.abilityKeys.some((key) => !card.abilities.some((ability) => ability.abilityKey === key))) throw new Error("Commander role refers to a missing ability.");
    }
    for (const ability of card.abilities) {
      const face = fact.faces.find((face) => face.faceIndex === ability.faceIndex);
      if (!face || ability.lineIndexes.some((index) => !face.abilityLines.some((line) => line.lineIndex === index))) throw new Error("Ability refers to an unknown face or Oracle line.");
      checkLocators(ability.evidenceLocators);
      if (face.abilityLines.filter((line) => ability.lineIndexes.includes(line.lineIndex)).some((line) => !ability.evidenceLocators.includes(line.evidence.locator))) throw new Error("Ability evidence does not cover its referenced Oracle lines.");
      if (ability.ruleNumbers.some((number) => !ruleNumbers.has(number))) throw new Error("Ability refers to rule evidence absent from the fixed input.");
    }
    const lines = fact.faces.flatMap((face) => face.abilityLines.map((line) => `${face.faceIndex}:${line.lineIndex}`));
    const covered = card.lineCoverage.map((line) => `${line.faceIndex}:${line.lineIndex}`);
    unique(covered, "line coverage identities");
    if (covered.length !== lines.length || covered.some((key) => !lines.includes(key))) throw new Error("Every source ability line needs an explicit described/unmodeled coverage record.");
    for (const line of card.lineCoverage) {
      if (line.abilityKeys.some((key) => !card.abilities.some((ability) => ability.abilityKey === key && ability.faceIndex === line.faceIndex && ability.lineIndexes.includes(line.lineIndex)))) throw new Error("Line coverage refers to a missing or unrelated ability.");
      if (line.status === "unmodeled" && card.abilities.some((ability) => ability.faceIndex === line.faceIndex && ability.lineIndexes.includes(line.lineIndex))) throw new Error("An unmodeled line cannot simultaneously claim a described ability.");
    }
  }
}
