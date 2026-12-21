import {createBoundEquipmentProtectionExecutor,BOUND_EQUIPMENT_PROTECTION_POLICY,type EquipmentProtectionState} from './equipment-protection';
import{compileBoundAttachmentDrawProgram,BOUND_ATTACHMENT_DRAW_POLICY}from './attachment-draw-access';
import { z } from "zod";
import {compileBoundScheduledDrawProgram,BOUND_SCHEDULED_DRAW_POLICY} from './scheduled-draw-access';
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { resolveAndVerifyPinnedRules, type PinnedRulesReference, type CompactArtifactReader } from "@/modules/data-foundation/semantics/compact-rules-reference";
import { executeBoundAccessSequence, compileBoundPermanentTutorProgram, compileBoundPermanentTutorProgramV2, BOUND_PERMANENT_TUTOR_POLICY, type AccessWindowState } from "./access-window";
import {compileBoundComponentProgram,BOUND_COMPONENT_DEPLOYMENT_POLICY} from "./access-window";
import {compileBoundDynamicTutorProgram,compileBoundDynamicTutorEntryProgram,validateDynamicTutorState,reconcileDynamicTutorState,getDynamicTutorCharacteristics,BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY,type DynamicTutorState} from './dynamic-tutor';
import { payWindowCosts, validateWindowCostExpressions, payPermissionCastingCost, permissionCastingPaymentFlagsSchema, PERMISSION_CASTING_PAYMENT_POLICY } from "./plan-window-state";

type Basic = Parameters<typeof executeBoundAccessSequence>[0];
const colors = ["W", "U", "B", "R", "G", "C"] as const;
type Color = typeof colors[number];
type Pool = Record<Color, number>;
const zero = (): Pool => ({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
const natural = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const poolSchema = z.object({ W: natural, U: natural, B: natural, R: natural, G: natural, C: natural }).strict();
const productionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fixed"), mana: poolSchema }).strict(),
  z.object({ kind: z.literal("choose-color"), amount: z.string().min(1) }).strict(),
  z.object({ kind: z.literal("commander-colors"), amount: z.string().min(1) }).strict(),
]);
const productionSchemaV2 = z.union([productionSchema, z.object({ kind: z.literal("choose-one"), options: z.array(poolSchema).min(2).max(5) }).strict()]);
const permanentSchema = z.object({ faceIndex: natural, enteredTurn: natural, controllerSinceTurn: natural, tapped: z.boolean() }).strict();
export type ManaWindowState = AccessWindowState & {
  turn: number; landsPlayedThisTurn: number;
  permanents: Record<string, z.infer<typeof permanentSchema>>;
  drawRule: "multiplayer" | "duel-starting-player";
};
const actionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("deploy"), physicalId: z.string().min(1), faceIndex: natural }).strict(),
  z.object({ kind: z.literal("activate"), physicalId: z.string().min(1), modeId: z.string().min(1) }).strict(),
  z.object({ kind: z.literal("cast-ritual"), physicalId: z.string().min(1), faceIndex: natural }).strict(),
  z.object({ kind: z.literal("begin-next-turn"), discardPhysicalIds: z.array(z.string().min(1)) }).strict(),
]);
type Action = z.infer<typeof actionSchema>;
type RawAbility = {
  kind: string; abilityKey: string; ruleNumbers?: string[]; origin: { faceIndex: number; lineIndexes: number[] };
  functionScope: { kind: string; zones?: string[] }; conditions?: unknown[];
  costs?: Array<{ kind: string; generic?: number; pips?: Pool; queryKey?: string; count?: number }>;
  activationTiming?: string; resolution?: string; limit?: { kind: string };
  queries?: Array<{ queryKey: string; kind: string; selection?: string; perspective?: string; relation?: string;
    location?: { kind: string; zone?: string }; objects?: { anyOf: Array<{ allOf: Array<{ kind: string; value?: string }> }> } }>;
  quantities?: Array<{ quantityKey: string; kind: string; value?: number }>;
  instructions: Array<{ operation?: string; kind?: string; player?: string; keyword?: string;
    statement?: string; queryKeys?: string[]; production?: { kind: string; mana?: Pool; amount?: string } }>;
};
type Mode = { modeId: string; definitionId: string | null; evidenceIds: string[]; ruleNumbers: string[];
  factRefs: Array<{ field: "typeLine"; value: string; factHash: string }>;
  costStrings: string[]; tap: boolean; sacrifice: boolean; production: Pool[] };
type Program = {
  schemaVersion: "BoundManaSourceProgram@1" | "BoundManaSourceProgram@2" | "BoundManaSourceProgram@3"; oracleId: string; faceIndex: number; profileHash: string; semanticKey: string;
  sourceKind: "land" | "permanent" | "ritual"; deploymentCost: string | null;
  entersTapped: boolean; creature: boolean; haste: boolean; instant: boolean;
  rules: { version: string; sourceSha256: string; selectedRulesHash: string; ruleNumbers: readonly string[] };
  modes: Mode[]; excludedAlternatives: Array<{ definitionId: string; reason: string }>;
};
class UnsupportedMana extends Error {}
const requiredRules = ["103.8a", "103.8c", "106.4", "302.6", "305.2", "305.2a", "305.2b", "305.6", "502.3", "514.1", "702.10c"];

/** Explicit source and rules are verified before compiling. No card-name rules,
 * score inputs, database writes, or implicit current-rule selection. This kernel
 * models only the declared solitaire resources and ordered natural draws. */
export function createBoundManaExecutor(options: { basic: Basic; reference: PinnedRulesReference; reader: CompactArtifactReader;
  sourcePolicy?: "BoundManaSourcePolicy@1" | "BoundManaSourcePolicy@2" | "BoundManaSourcePolicy@3";
  permanentTutorPolicy?:"BoundPermanentTutorPolicy@2";
  dynamicTutorPolicy?:'BoundDynamicTutorExecutionPolicy@1';dynamicTutorSources?:Array<{oracleId:string;definitionId:string}>;dynamicEntryOracleIds?:string[];
  equipmentProtectionPolicy?:'BoundEquipmentProtectionPolicy@1';equipmentProtectionSources?:Array<{oracleId:string;definitionId:string}>;equipmentCompanionSources?:Array<{oracleId:string;definitionId:string}>;permanentTutorSources?:Array<{oracleId:string;definitionId:string}>;componentSources?:Array<{oracleId:string;faceIndex:number}>;attachmentDrawPolicy?:'BoundAttachmentDrawPolicy@1';attachmentDrawSources?:Array<{oracleId:string;definitionId:string}>;scheduledDrawPolicy?:'BoundScheduledDrawPolicy@1';scheduledDrawSources?:Array<{oracleId:string;definitionId:string}> }) {
  const sourcePolicy = z.enum(["BoundManaSourcePolicy@1", "BoundManaSourcePolicy@2", "BoundManaSourcePolicy@3"]).parse(options.sourcePolicy ?? "BoundManaSourcePolicy@1");
  if(options.permanentTutorPolicy!==undefined&&options.permanentTutorPolicy!=="BoundPermanentTutorPolicy@2")throw new Error("Unknown permanent tutor compiler policy");
  if(options.dynamicTutorPolicy!==undefined&&options.dynamicTutorPolicy!==BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY.version||!options.dynamicTutorPolicy&&(options.dynamicTutorSources||options.dynamicEntryOracleIds))throw new Error('Dynamic resources require their explicit policy');
  if(options.dynamicTutorPolicy&&sourcePolicy!=='BoundManaSourcePolicy@3')throw new Error('Dynamic resources require explicit source policy @3');
  if(options.attachmentDrawPolicy!==undefined&&options.attachmentDrawPolicy!==BOUND_ATTACHMENT_DRAW_POLICY.version||!options.attachmentDrawPolicy&&options.attachmentDrawSources)throw Error('Attachment bodies require their explicit policy');
  if(options.attachmentDrawPolicy&&sourcePolicy!=='BoundManaSourcePolicy@3')throw Error('Attachment sources require source policy @3');
  if(options.scheduledDrawPolicy!==undefined&&options.scheduledDrawPolicy!==BOUND_SCHEDULED_DRAW_POLICY.version||!options.scheduledDrawPolicy&&options.scheduledDrawSources)throw Error('Scheduled draw bodies require their explicit resource policy');
  if(options.scheduledDrawPolicy&&sourcePolicy!=='BoundManaSourcePolicy@3')throw Error('Scheduled draw bodies require source policy @3');
  if(options.equipmentProtectionPolicy!==undefined&&options.equipmentProtectionPolicy!==BOUND_EQUIPMENT_PROTECTION_POLICY.version||!options.equipmentProtectionPolicy&&(options.equipmentProtectionSources||options.equipmentCompanionSources))throw Error('Equipment protection requires its explicit resource policy');
  const basic = structuredClone(options.basic);
  const equipment=options.equipmentProtectionPolicy?createBoundEquipmentProtectionExecutor(basic,options.equipmentProtectionSources??[],{reference:options.reference,reader:options.reader,sourceRuntime:'SourceEquipmentProtectionRuntime@1',companionSources:options.equipmentCompanionSources}):null;
  const resolved = resolveAndVerifyPinnedRules(options.reference, options.reader);
  if(options.permanentTutorSources && sourcePolicy!=="BoundManaSourcePolicy@3")throw new Error("Permanent tutor lifecycle requires its explicit resource policy");
  if(options.componentSources&&sourcePolicy!=="BoundManaSourcePolicy@3")throw new Error("Component lifecycle requires its explicit resource policy");
  const selectedRequiredRules = [...(sourcePolicy === "BoundManaSourcePolicy@3" ? [...requiredRules, "105.1", "106.1b", "118.9", "118.9d", "601.2f", "609.4b"] : requiredRules),
    ...(options.permanentTutorSources ? BOUND_PERMANENT_TUTOR_POLICY.rules : []),...(options.componentSources?BOUND_COMPONENT_DEPLOYMENT_POLICY.rules:[]),...(options.dynamicTutorPolicy?BOUND_DYNAMIC_TUTOR_EXECUTION_POLICY.resolution.rules:[]),...(options.scheduledDrawPolicy?BOUND_SCHEDULED_DRAW_POLICY.rules:[]),...(options.attachmentDrawPolicy?BOUND_ATTACHMENT_DRAW_POLICY.rules:[])];
  for (const rule of selectedRequiredRules) if (!resolved.allowedRuleSet.has(rule)) throw new Error("Mana rule basis is incomplete: " + rule);
  const rules = Object.freeze({ version: resolved.reference.version, sourceSha256: resolved.reference.sourceSha256,
    selectedRulesHash: resolved.reference.selectedRulesHash, ruleNumbers: Object.freeze([...selectedRequiredRules]) });
  const facts = new Map(basic.cardFacts.map(fact => [fact.oracleId, fact]));
  if (facts.size !== basic.cardFacts.length || new Set(basic.intrinsicCapabilities.cards.map(card => card.oracleId)).size !== basic.intrinsicCapabilities.cards.length) {
    throw new Error("Duplicate mana source fact or capability identity");
  }
  const permanentTutors=new Set<string>();
  const dynamicTutors=new Set<string>(),dynamicBodies=new Map<string,string>();
  for(const ref of options.dynamicTutorSources??[]){const c=compileBoundDynamicTutorProgram(basic,ref);if(!c.supported)throw new Error('Unsupported dynamic source lifecycle: '+c.reason);if(c.program.sourceMode==='activated')dynamicTutors.add(ref.oracleId+':'+c.program.faceIndex);}
  for(const oracleId of options.dynamicEntryOracleIds??[]){const c=compileBoundDynamicTutorEntryProgram(basic,oracleId);if(!c.supported)throw new Error('Unsupported dynamic entry lifecycle: '+c.reason);dynamicBodies.set(oracleId,c.program.programHash);}
  const components=new Set<string>();for(const ref of options.componentSources??[]){const compiled=compileBoundComponentProgram(basic,ref);if(!compiled.supported)throw new Error("Unsupported declared component lifecycle: "+compiled.reason);components.add(ref.oracleId+":"+ref.faceIndex);}
  const attachmentBodies=new Set<string>();for(const ref of options.attachmentDrawSources??[]){const compiled=compileBoundAttachmentDrawProgram(basic,ref);if(!compiled.supported)throw Error('Unsupported attachment body: '+compiled.reason);attachmentBodies.add(ref.oracleId+':'+compiled.program.source.faceIndex);}
  const scheduledBodies=new Set<string>();for(const ref of options.scheduledDrawSources??[]){const compiled=compileBoundScheduledDrawProgram(basic,ref);if(!compiled.supported)throw Error('Unsupported scheduled body lifecycle: '+compiled.reason);scheduledBodies.add(ref.oracleId+':'+compiled.program.source.faceIndex);}
  for(const ref of options.permanentTutorSources??[]){
    const compiled=(options.permanentTutorPolicy?compileBoundPermanentTutorProgramV2:compileBoundPermanentTutorProgram)(basic,ref);
    if(!compiled.supported)throw new Error("Unsupported declared permanent tutor lifecycle: "+compiled.reason);
    permanentTutors.add(ref.oracleId+":"+compiled.program.faceIndex);
  }
  const compiled = new Map<string, ReturnType<typeof compileUncached>>();

  function compileUncached(ref: { oracleId: string; faceIndex: number }) {
    const fact = facts.get(ref.oracleId), card = basic.intrinsicCapabilities.cards.find(card => card.oracleId === ref.oracleId);
    const face = fact?.faces.find(face => face.faceIndex === ref.faceIndex);
    if (!fact || !card || !face || card.profile.oracleId !== fact.oracleId || hash(card.profile) !== card.profileHash) {
      throw new Error("Invalid mana source binding");
    }
    const sourceKind = face.cardTypes.includes("Land") ? "land"
      : face.cardTypes.some(type => type === "Instant" || type === "Sorcery") ? "ritual" : "permanent";
    const modes: Mode[] = [], excludedAlternatives: Program["excludedAlternatives"] = [];
    const program: Program = { schemaVersion: sourcePolicy === "BoundManaSourcePolicy@1" ? "BoundManaSourceProgram@1" : sourcePolicy === "BoundManaSourcePolicy@2" ? "BoundManaSourceProgram@2" : "BoundManaSourceProgram@3", oracleId: fact.oracleId, faceIndex: face.faceIndex,
      profileHash: card.profileHash, semanticKey: card.semanticKey, sourceKind,
      deploymentCost: sourceKind === "land" ? null : face.manaCost,
      entersTapped: false, creature: face.cardTypes.includes("Creature"), haste: false,
      instant: face.cardTypes.includes("Instant"), rules, modes, excludedAlternatives };
    const coveredLines = new Set<number>();
    try {
      if (face.faceIndex !== 0 && fact.layout !== "modal_dfc") throw new UnsupportedMana("The selected back face has no established direct casting or land-play permission");
      if (sourceKind !== "land" && (!face.manaCost || !validateWindowCostExpressions([face.manaCost]).supported)) {
        throw new UnsupportedMana("Printed deployment payment is absent or unsupported");
      }
      const basicTypes: Record<string, Color> = { Plains: "W", Island: "U", Swamp: "B", Mountain: "R", Forest: "G" };
      if (sourceKind === "land") for (const type of face.subtypes) if (basicTypes[type]) {
        const production = { ...zero(), [basicTypes[type]]: 1 };
        const mode = { definitionId: null, evidenceIds: [] as string[], ruleNumbers: ["305.6"],
          factRefs: [{ field: "typeLine" as const, value: face.typeLine, factHash: hash(fact) }],
          costStrings: [], tap: true, sacrifice: false, production: [production] };
        modes.push({ ...mode, modeId: "mana-rule:" + hash({ oracleId: fact.oracleId, faceIndex: face.faceIndex, type, rules }) });
      }
      for (let index = 0; index < card.profile.abilities.length; index++) {
        const ability = card.profile.abilities[index] as unknown as RawAbility;
        if (ability.origin.faceIndex !== face.faceIndex) continue;
        const pointer = "/abilities/" + index;
        const binding = card.abilities.find(binding => binding.pointer === pointer);
        if (!binding || binding.key !== ability.abilityKey || binding.definitionId !== "intrinsic:" + hash({
          semanticKey: card.semanticKey, profileHash: card.profileHash, key: binding.key, pointer,
        })) throw new Error("Invalid mana ability binding");
        const evidenceIds = ability.origin.lineIndexes.map(index => {
          const line = face.abilityLines.find(line => line.lineIndex === index);
          if (!line) throw new Error("Missing mana source evidence binding");
          coveredLines.add(index); return line.evidence.evidenceId;
        });
        if (!evidenceIds.length) throw new Error("Missing mana ability evidence binding");
        const operations = ability.instructions.map(instruction => instruction.operation ?? instruction.kind);
        if (ability.functionScope.kind === "zones" && ability.functionScope.zones?.every(zone => zone !== "battlefield" && zone !== "stack")) {
          excludedAlternatives.push({ definitionId: binding.definitionId, reason: "Outside selected battlefield or hand-cast mode" }); continue;
        }
        if (ability.kind === "static" && operations.every(operation => operation === "reminder-text") && modes.length) continue;
        if (ability.kind === "static" && operations.every(operation => operation === "keyword")
          && !(ability.conditions?.length) && ability.instructions.every(instruction => ["flying", "haste"].includes(instruction.keyword ?? ""))) {
          if (ability.instructions.some(instruction => instruction.keyword === "haste")) program.haste = true;
          continue;
        }
        if (ability.kind === "static" && operations.length === 1 && operations[0] === "enter-tapped"
          && ability.origin.lineIndexes.length === 1
          && ["This land", "This artifact", "This creature", "This permanent", face.name].some(subject =>
            [subject + " enters tapped.", subject + " enters the battlefield tapped."].includes(
              face.abilityLines.find(line => line.lineIndex === ability.origin.lineIndexes[0])!.text.trim()))) {
          // Only the entire printed unconditional line is recognized. Conditional
          // entry, land-discard choices and other replacement effects fail below.
          program.entersTapped = true; continue;
        }
        if (ability.conditions?.length || operations.length !== 1 || operations[0] !== "add-mana") {
          throw new UnsupportedMana("Additional entry, restriction, trigger or lifecycle operation needs a state transition");
        }
        if (sourcePolicy === "BoundManaSourcePolicy@3" && sourceKind === "ritual" && ability.costs?.length) {
          throw new UnsupportedMana("Additional ritual casting obligations require a complete cost program");
        }
        if (sourceKind === "ritual" ? ability.kind !== "spell" : ability.kind !== "activated") {
          throw new UnsupportedMana("The mana instruction does not belong to the selected source mode");
        }
        if (sourceKind !== "ritual" && (ability.activationTiming !== "mana-ability-windows" || ability.resolution !== "mana-ability"
          || ability.limit?.kind !== "none-stated" || ability.functionScope.kind !== "zones"
          || ability.functionScope.zones?.length !== 1 || ability.functionScope.zones[0] !== "battlefield")) {
          throw new UnsupportedMana("Mana activation timing, scope or limit needs state");
        }
        const rawLine = face.abilityLines.find(line => line.lineIndex === ability.origin.lineIndexes[0])!.text.trim();
        const printedLine = sourceKind === "land" && rawLine.startsWith("(") && rawLine.endsWith(")") ? rawLine.slice(1, -1) : rawLine;
        const printedEffect = sourceKind === "ritual" ? printedLine : printedLine.slice(printedLine.indexOf(":") + 1).trim();
        // A profile can repeat each CR 305.6 intrinsic ability against one
        // parenthesized dual-land reminder line. Accept only exact subtype,
        // printed alternatives, tap payment and fixed singleton agreement.
        // This is not permission to choose arbitrary mana or ignore a clause.
        const intrinsicColors = [...new Set(face.subtypes.map(type => basicTypes[type]).filter(Boolean))].sort();
        const alternativeMatch = /^\{T\}: Add (\{[WUBRG]\}(?: or \{[WUBRG]\})+)\.$/.exec(printedLine);
        const printedColors = alternativeMatch ? [...alternativeMatch[1].matchAll(/\{([WUBRG])\}/g)].map(match => match[1]).sort() : [];
        const singleton = (sourcePolicy !== "BoundManaSourcePolicy@1" ? productionSchemaV2 : productionSchema).safeParse(ability.instructions[0].production);
        const fixedIntrinsicMana = singleton.success && singleton.data.kind === "fixed" ? singleton.data.mana : null;
        const isIntrinsicPool = (pool: Pool) => colors.reduce((sum, color) => sum + pool[color], 0) === 1
          && intrinsicColors.some(color => pool[color] === 1);
        const intrinsicProduction = fixedIntrinsicMana !== null ? isIntrinsicPool(fixedIntrinsicMana)
          : singleton.success && singleton.data.kind === "choose-one"
            && singleton.data.options.length === intrinsicColors.length && singleton.data.options.every(isIntrinsicPool)
            && new Set(singleton.data.options.map(pool => hash(pool))).size === intrinsicColors.length;
        const intrinsicAlternative = sourcePolicy !== "BoundManaSourcePolicy@1" && sourceKind === "land"
          && rawLine.startsWith("(") && rawLine.endsWith(")") && ability.ruleNumbers?.includes("305.6")
          && intrinsicColors.length > 1 && hash(printedColors) === hash(intrinsicColors)
          && ability.costs?.length === 1 && ability.costs[0].kind === "tap-source"
          && intrinsicProduction;
        if (ability.origin.lineIndexes.length !== 1 || (!intrinsicAlternative
          && !/^Add (?:(?:\{[WUBRGC]\})+|one mana of any color(?: in your commander's color identity)?)\.$/.test(printedEffect))) {
          throw new UnsupportedMana("Printed mana instruction includes an unmodeled choice, restriction or additional effect");
        }
        const instruction = ability.instructions[0];
        if (instruction.player && instruction.player !== "you") throw new UnsupportedMana("Mana beneficiary is unsupported");
        for (const key of instruction.queryKeys ?? []) {
          const query = ability.queries?.find(query => query.queryKey === key);
          if (!query || query.kind !== "players" || !("players" in query) || query.players !== "you") {
            throw new UnsupportedMana("Mana beneficiary or target query needs state");
          }
        }
        const parsedProduction = (sourcePolicy !== "BoundManaSourcePolicy@1" ? productionSchemaV2 : productionSchema).safeParse(instruction.production);
        if (!parsedProduction.success) throw new UnsupportedMana("Unknown production fields or mana restrictions need a transition");
        const production = parsedProduction.data;
        const choices: Pool[] = [];
        if (production?.kind === "fixed") {
          if (!production.mana || Object.keys(production.mana).some(color => !colors.includes(color as Color))
            || colors.some(color => !Number.isSafeInteger(production.mana![color]) || production.mana![color] < 0)) {
            throw new UnsupportedMana("Malformed fixed mana production");
          }
          choices.push({ ...production.mana });
        } else if (production && (production.kind === "choose-color" || production.kind === "commander-colors")) {
          const quantity = ability.quantities?.find(quantity => quantity.quantityKey === production.amount);
          if (!quantity || quantity.kind !== "constant" || !Number.isSafeInteger(quantity.value) || quantity.value! < 0) {
            throw new UnsupportedMana("Variable mana amount needs state");
          }
          const available = production.kind === "choose-color" ? colors.slice(0, 5)
            : colors.slice(0, 5).filter(color => basic.cardFacts.some(card => card.zone === "command" && card.colorIdentity.includes(color)));
          for (const color of available) choices.push({ ...zero(), [color]: quantity.value! });
          if (!choices.length) choices.push(zero());
        } else if (production.kind === "choose-one" && intrinsicAlternative) {
          choices.push(...production.options.map(pool => ({ ...pool })));
        } else throw new UnsupportedMana("Mana production alternatives or restrictions are unsupported");
        const mode: Omit<Mode, "modeId"> = { definitionId: binding.definitionId, evidenceIds, ruleNumbers: [], factRefs: [],
          costStrings: [], tap: false, sacrifice: false, production: choices };
        for (const cost of ability.costs ?? []) {
          if (cost.kind === "tap-source" && !mode.tap) mode.tap = true;
          else if (cost.kind === "sacrifice" && !mode.sacrifice && cost.count === 1) {
            const query = ability.queries?.find(query => query.queryKey === cost.queryKey);
            if (!query || query.kind !== "objects" || query.selection !== "source" || query.perspective !== "you"
              || query.relation !== "controlled-by" || query.location?.kind !== "zone" || query.location.zone !== "battlefield"
              || !query.objects?.anyOf.length || query.objects.anyOf.some(branch =>
                !branch.allOf.some(predicate => predicate.kind === "source-relation" && predicate.value === "source"))) {
              throw new UnsupportedMana("Sacrifice payment is not bound to the physical mana source");
            }
            mode.sacrifice = true;
          } else if (cost.kind === "mana" && Number.isSafeInteger(cost.generic) && cost.generic! >= 0 && cost.pips
            && colors.every(color => Number.isSafeInteger(cost.pips![color]) && cost.pips![color] >= 0)) {
            const expression = (cost.generic ? "{" + cost.generic + "}" : "")
              + colors.map(color => {
                if (cost.pips![color] > 1024) throw new Error("Mana program symbol budget exceeded");
                return ("{" + color + "}").repeat(cost.pips![color]);
              }).join("");
            mode.costStrings.push(expression || "{0}");
          } else throw new UnsupportedMana("Activation payment needs an additional transition");
        }
        if (sourceKind !== "ritual" && !mode.tap && !mode.sacrifice) throw new UnsupportedMana("Non-consuming mana activation needs a finite loop model");
        if (sourceKind === "land" && mode.tap && !mode.sacrifice && !mode.costStrings.length
          && (modes.some(existing => hash(existing.production) === hash(mode.production))
            || (sourcePolicy !== "BoundManaSourcePolicy@1" && choices.every(choice => modes.some(existing =>
              existing.tap && !existing.sacrifice && !existing.costStrings.length && existing.production.length === 1
              && hash(existing.production[0]) === hash(choice)))))) continue;
        modes.push({ ...mode, modeId: "mana:" + hash({ oracleId: fact.oracleId, faceIndex: face.faceIndex, profileHash: card.profileHash, mode, rules }) });
      }
      if (face.abilityLines.some(line => !coveredLines.has(line.lineIndex))) throw new UnsupportedMana("A printed source clause has no bound transition or alternative");
      if (!modes.length || (sourceKind === "ritual" && modes.length !== 1)) throw new UnsupportedMana("No unique usable mana program is established");
      return { supported: true as const, program };
    } catch (error) {
      if (error instanceof UnsupportedMana) return { supported: false as const, reason: error.message };
      throw error;
    }
  }
  function compile(ref: { oracleId: string; faceIndex: number }) {
    const key = hash(ref);
    if (!compiled.has(key)) compiled.set(key, compileUncached(ref));
    return structuredClone(compiled.get(key)!);
  }
  function validateState(state: ManaWindowState) {
    if(!equipment&&('physicalProtectionCounters'in state||'physicalProtectionHexproofUntilTurn'in state||'protectionAttachments'in state||'protectionPreparationHistory'in state))throw Error('Equipment state requires explicit resource policy');
    if(!options.dynamicTutorPolicy&&('tutorContinuousEffects'in state||'dynamicEntryReceipts'in state))throw new Error('Dynamic state requires its explicit resource policy');
    if(options.dynamicTutorPolicy&&!(state.turn===0&&!state.battlefield.length&&!(state as DynamicTutorState).tutorContinuousEffects?.length&&!Object.keys((state as DynamicTutorState).dynamicEntryReceipts??{}).length))validateDynamicTutorState(basic,state as DynamicTutorState);
    executeBoundAccessSequence(basic, state, []);
    if (!Number.isSafeInteger(state.turn) || state.turn < 0 || ![0, 1].includes(state.landsPlayedThisTurn)
      || !["multiplayer", "duel-starting-player"].includes(state.drawRule)
      || state.battlefield.length !== Object.keys(state.permanents).length
      || Object.keys(state.permanents).some(id => !state.battlefield.includes(id))) throw new Error("Invalid mana window state");
    for (const id of state.battlefield) {
      const permanent = permanentSchema.parse(state.permanents[id]);
      const oracleId = state.cards.find(card => card.physicalId === id)!.oracleId;
      if (!state.turn || permanent.enteredTurn < 1 || permanent.enteredTurn > permanent.controllerSinceTurn
        || permanent.controllerSinceTurn > state.turn || !facts.get(oracleId)!.faces.some(face => face.faceIndex === permanent.faceIndex)) {
        throw new Error("Invalid permanent resource state");
      }
    }
  }
  function battlefieldReason(state:ManaWindowState):string|null {

    for (const id of state.battlefield) {
      const check = compile({ oracleId: state.cards.find(card => card.physicalId === id)!.oracleId, faceIndex: state.permanents[id].faceIndex });
      const oracleId=state.cards.find(card=>card.physicalId===id)!.oracleId;
      const receipt=(state as DynamicTutorState).dynamicEntryReceipts?.[id],dynamicBody=options.dynamicTutorPolicy&&receipt&&dynamicBodies.get(oracleId)===receipt.entryProgramHash;
      if (!check.supported && !permanentTutors.has(oracleId+":"+state.permanents[id].faceIndex)&&!components.has(oracleId+":"+state.permanents[id].faceIndex)&&!dynamicTutors.has(oracleId+':'+state.permanents[id].faceIndex)&&!attachmentBodies.has(oracleId+':'+state.permanents[id].faceIndex)&&!scheduledBodies.has(oracleId+':'+state.permanents[id].faceIndex)&&!Boolean(equipment?.programs.some(p=>p.source.oracleId===oracleId&&p.source.faceIndex===state.permanents[id].faceIndex))&&!dynamicBody) return check.reason;
    }
    return null;
  }
  function execute(initial: ManaWindowState, rawAction: Action, deferNaturalDraw = false, castingPermission?: z.infer<typeof permissionCastingPaymentFlagsSchema>) {
    validateState(initial);
    const action = actionSchema.parse(rawAction);
    const state = structuredClone(initial);
    const result = (transitions: ManaWindowState[], unsupported = false, reason: string | null = null, pendingNaturalDraws = 0) => ({
      schemaVersion: castingPermission ? "BoundManaResolution@2" as const : "BoundManaResolution@1" as const,
      ...(castingPermission ? { castingPaymentPolicyVersion: PERMISSION_CASTING_PAYMENT_POLICY.version, castingPayment: castingPermission } : {}), scope: "ordered-solitaire-mana-window" as const,
      transitions:options.dynamicTutorPolicy?transitions.map(next=>reconcileDynamicTutorState(basic,initial,next)):transitions, unsupported, reason, rules, pendingNaturalDraws,
      assumptions: ["No outside continuous effects, replacement effects, opponent actions or extra turns", "Only compiled source lifecycle and alternative modes", "Declared ordered library and ordinary maximum hand size"],
    });
    const closedBattlefieldReason=battlefieldReason(state);if(closedBattlefieldReason!==null)return result([],true,closedBattlefieldReason);
    if (action.kind === "begin-next-turn") {
      if (state.phase !== "main") return result([], true, "Advancing a response window needs its enclosing turn sequence");
      const required = state.turn ? Math.max(0, state.hand.length - 7) : 0;
      if (action.discardPhysicalIds.length !== required) return result([], true, "Cleanup requires the declared hand-size discard choice");
      if (new Set(action.discardPhysicalIds).size !== required || action.discardPhysicalIds.some(id => !state.hand.includes(id))) return result([]);
      if (!state.turn && state.hand.length > 7) return result([], true, "Opening hand and mulligan setup is not established");
      for (const id of action.discardPhysicalIds) { state.hand = state.hand.filter(value => value !== id); state.graveyard.push(id); }
      if (state.turn >= Number.MAX_SAFE_INTEGER) throw new Error("Mana turn counter overflow");
      state.turn++; state.mana = zero(); state.landsPlayedThisTurn = 0;
      Object.values(state.permanents).forEach(permanent => { permanent.tapped = false; });
      if (state.drawRule === "multiplayer" || state.turn > 1) {
        // A probability compiler must create chance AFTER cleanup and untapping.
        // It consumes this pending draw before exposing another decision.
        if (deferNaturalDraw) return result([state], false, null, 1);
        const drawn = state.library.shift();
        if (!drawn) return result([], false, "Mandatory natural draw cannot complete");
        state.hand.push(drawn); if (!state.knownPhysicalIds.includes(drawn)) state.knownPhysicalIds.push(drawn);
      }
      return result([state]);
    }
    const physical = state.cards.find(card => card.physicalId === action.physicalId);
    if (!physical) throw new Error("Unknown physical mana source");
    if (!state.turn) return result([]);
    const permanent = state.permanents[physical.physicalId];
    if (action.kind === "activate" && !permanent) return result([]);
    const compiled = compile({ oracleId: physical.oracleId, faceIndex: action.kind === "activate" ? permanent.faceIndex : action.faceIndex });
    if (!compiled.supported) return result([], true, compiled.reason);
    const program = compiled.program;
    if (action.kind === "deploy") {
      if (program.sourceKind === "ritual" || !state.hand.includes(physical.physicalId) || state.phase !== "main") return result([]);
      if (program.sourceKind === "land" && state.landsPlayedThisTurn) return result([]);
      const paid = program.sourceKind === "land" ? [state] : castingPermission ? payCasting(state, program.deploymentCost!, castingPermission) : pay(state, [program.deploymentCost!]);
      return result(paid.map(next => {
        next.hand = next.hand.filter(id => id !== physical.physicalId); next.battlefield.push(physical.physicalId);
        next.permanents[physical.physicalId] = { faceIndex: program.faceIndex, enteredTurn: next.turn, controllerSinceTurn: next.turn, tapped: program.entersTapped };
        if (program.sourceKind === "land") next.landsPlayedThisTurn++;
        return next;
      }));
    }
    const mode = action.kind === "activate" ? program.modes.find(mode => mode.modeId === action.modeId) : program.modes[0];
    if (!mode) throw new Error("Invalid mana activation mode binding");
    if (action.kind === "activate") {
      if (program.sourceKind === "ritual" || (mode.tap && (permanent.tapped
        || (program.creature && !(program.haste||options.dynamicTutorPolicy&&getDynamicTutorCharacteristics(basic,state,physical.physicalId).haste||Boolean(equipment?.programs.length&&equipment.keywordsFor(state as EquipmentProtectionState,physical.physicalId).includes('haste'))) && permanent.controllerSinceTurn >= state.turn)))) return result([]);
    } else if (program.sourceKind !== "ritual" || !state.hand.includes(physical.physicalId)
      || (state.phase === "response" && !program.instant)) return result([]);
    const costs = action.kind === "cast-ritual" ? [program.deploymentCost!] : mode.costStrings;
    const nextStates: ManaWindowState[] = [];
    for (const paid of castingPermission ? payCasting(state, program.deploymentCost!, castingPermission) : pay(state, costs)) for (const production of mode.production) {
      const next = structuredClone(paid);
      if (action.kind === "cast-ritual") next.hand = next.hand.filter(id => id !== physical.physicalId);
      else if (mode.tap) next.permanents[physical.physicalId].tapped = true;
      if (action.kind === "cast-ritual" || mode.sacrifice) {
        next.battlefield = next.battlefield.filter(id => id !== physical.physicalId);
        delete next.permanents[physical.physicalId]; next.graveyard.push(physical.physicalId);
      }
      for (const color of colors) {
        next.mana[color] += production[color];
        if (!Number.isSafeInteger(next.mana[color])) throw new Error("Mana resource overflow");
      }
      nextStates.push(next);
    }
    return result([...new Map(nextStates.map(next => [hash(next), next])).values()]);
  }
  function payCasting(state: ManaWindowState, printedManaCost: string, flags: z.infer<typeof permissionCastingPaymentFlagsSchema>) {
    const result = payPermissionCastingCost({ hand: {}, battlefield: {}, graveyard: {}, command: {}, tapped: {}, mana: state.mana, life: state.life }, printedManaCost, [], flags);
    return result.states.map(payment => ({ ...structuredClone(state), mana: payment.mana, life: payment.life }));
  }
  function pay(state: ManaWindowState, costs: string[]): ManaWindowState[] {
    const payments = payWindowCosts({ hand: {}, battlefield: {}, graveyard: {}, command: {}, tapped: {}, mana: state.mana, life: state.life }, costs.length ? costs : ["{0}"]);
    return payments.map(payment => ({ ...structuredClone(state), mana: payment.mana, life: payment.life }));
  }
  return { compile, validateState, validateBattlefield:(state:ManaWindowState)=>{validateState(state);const reason=battlefieldReason(state);return{supported:reason===null,reason};},
    executeWithCastingPermission: (state: ManaWindowState, rawAction: Action, rawFlags: unknown) => {
      if (sourcePolicy !== "BoundManaSourcePolicy@3") throw new Error("Casting permissions require the explicit source policy @3");
      const flags = permissionCastingPaymentFlagsSchema.parse(rawFlags), action = actionSchema.parse(rawAction);
      if (action.kind !== "deploy" && action.kind !== "cast-ritual") throw new Error("A casting permission does not change activation or turn costs");
      return execute(state, action, false, flags);
    }, execute: (state: ManaWindowState, action: Action) => execute(state, action), rules,
    prepareNextTurn: (state: ManaWindowState, discardPhysicalIds: string[]) =>
      execute(state, { kind: "begin-next-turn", discardPhysicalIds }, true) };
}
