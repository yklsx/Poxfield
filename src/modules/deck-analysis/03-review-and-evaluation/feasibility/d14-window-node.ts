import {
  prepareD14TopSelectionReadiness,
  D14_TOP_SELECTION_READINESS_POLICY,
  D14_TOP_SELECTION_SUPPORT_POLICY,
} from "./d14-readiness-evaluation";
import {
  D14_EQUIPMENT_PROTECTION_READINESS_POLICY,
  D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY,
  prepareD14EquipmentProtectionReadiness,
} from "./d14-readiness-evaluation";
import {
  D14_ATTACHMENT_DRAW_READINESS_POLICY,
  D14_ATTACHMENT_DRAW_SUPPORT_POLICY,
  prepareD14AttachmentDrawReadiness,
} from "./d14-readiness-evaluation";
import {
  D14_SCHEDULED_DRAW_READINESS_POLICY,
  D14_SCHEDULED_DRAW_SUPPORT_POLICY,
  prepareD14ScheduledDrawReadiness,
} from "./d14-readiness-evaluation";
import {
  D14_MODAL_SELECTION_READINESS_POLICY,
  D14_MODAL_SELECTION_SUPPORT_POLICY,
  prepareD14ModalSelectionReadiness,
} from "./d14-readiness-evaluation";
import {
  D14_SELECTION_READINESS_POLICY,
  D14_SELECTION_SUPPORT_POLICY,
  prepareD14SelectionReadiness,
} from "./d14-readiness-evaluation";
import {
  D14_ADDITIONAL_READINESS_POLICY,
  D14_ADDITIONAL_SUPPORT_POLICY,
  prepareD14AdditionalTutorReadiness,
} from "./d14-readiness-evaluation";
import {
  D14_DEMANDED_READINESS_POLICY,
  D14_DEMANDED_SUPPORT_POLICY,
} from "./d14-readiness-evaluation";
import { D14_RANKED_READINESS_POLICY, D14_RANKED_SUPPORT_POLICY } from "./d14-readiness-evaluation";
import {
  prepareD14DynamicTutorReadiness,
  D14_DYNAMIC_TUTOR_READINESS_POLICY,
  D14_DYNAMIC_TUTOR_SUPPORT_POLICY,
} from "./d14-readiness-evaluation";
import { D14_BOUNDED_TUTOR_SUPPORT_POLICY } from "./d14-readiness-evaluation";
import { D14_BOUNDED_TUTOR_READINESS_POLICY } from "./d14-readiness-evaluation";
import {
  D14_COMPONENT_READINESS_POLICY,
  D14_COMPONENT_SUPPORT_POLICY,
  prepareD14ComponentReadiness,
} from "./d14-readiness-evaluation";
import { D14_PHYSICAL_RESPONSE_SUPPORT_POLICY } from "./d14-readiness-evaluation";
import { D14_PHYSICAL_RECOVERY_SUPPORT_POLICY } from "./d14-readiness-evaluation";
import {
  D14_STARTING_FRAME_READINESS_POLICY,
  D14_STARTING_FRAME_SUPPORT_POLICY,
  prepareD14StartingFrameReadiness,
} from "./d14-readiness-evaluation";
import {
  D14_PERMANENT_TUTOR_READINESS_POLICY,
  D14_PERMANENT_TUTOR_SUPPORT_POLICY,
  prepareD14PermanentTutorReadiness,
} from "./d14-readiness-evaluation";
import {
  D14_EXTENDED_TUTOR_READINESS_POLICY,
  D14_EXTENDED_TUTOR_SUPPORT_POLICY,
} from "./d14-readiness-evaluation";
import { D14_TUTOR_SUPPORT_POLICY } from "./d14-readiness-evaluation";
import { prepareD14TutorReadiness, D14_TUTOR_READINESS_POLICY } from "./d14-readiness-evaluation";
import {
  d14SupportSelectionSchema,
  conditionalSupportReadinessSchema,
} from "./d14-sampled-contracts";
import {
  evaluateD14SupportReadiness,
  prepareD14SupportReadiness,
  hashD14SupportInput,
} from "./d14-readiness-evaluation";
import {
  SOURCE_SUPPORT_OBSERVED_POLICY,
  SHARED_SUPPORT_TRANSITION_POLICY,
} from "../access/source-bound-access";
import { d14SamplingSelectionSchema, sampledReadinessSchema } from "./d14-sampled-contracts";
import {
  D14_SAMPLED_READINESS_POLICY,
  D14_PERMISSION_READINESS_POLICY,
  evaluateD14SampledReadiness,
  hashD14SampledInput,
  prepareD14Readiness,
  createD14SampledWindowFactory,
} from "./d14-readiness-evaluation";
import { z } from "zod";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { bindNodeCacheDependencies, defineDeterministicNode } from "@/lib/workflow/engine";
import { basicAnalysisHandoffV9Schema } from "../../01-basic-analysis/basic-v2";
import { finalLedgerV2Schema } from "../contracts";
import {
  pinnedRulesReferenceSchema,
  resolveAndVerifyPinnedRules,
  type PinnedRulesReference,
  type CompactArtifactReader,
} from "@/modules/data-foundation/semantics/compact-rules-reference";
import { D14_WINDOW_POLICY, evaluateD14Windows } from "./d14-window-evaluation";
import { jointWindowEvaluationSchema } from "./joint-window-contracts";
import { advancedAnalysisHandoffV4Schema } from "../../02-advanced-analysis/workflow-v2";
import {
  jointReadinessEvaluationSchema,
  knownComboWindowInputSchema,
} from "./d14-readiness-contracts";
import {
  D14_READINESS_POLICY,
  evaluateD14ReadinessWindows,
  hashD14ReadinessInput,
} from "./d14-readiness-evaluation";
import { compileComboReadiness } from "../access/combo-readiness";

export const d14WindowNodeInputSchema = z.strictObject({
  basic: basicAnalysisHandoffV9Schema,
  finalLedger: finalLedgerV2Schema,
  ruleReference: pinnedRulesReferenceSchema,
});
const outputSchema = z.strictObject({ jointWindows: jointWindowEvaluationSchema });

/** Breaking node version. Old @1 reports and their consumers are not relabeled.
 * Full-review workflow selection requires consumers of the new contract. */
export function createInputValidator(options: {
  reference: PinnedRulesReference;
  reader: CompactArtifactReader;
}) {
  const selected = resolveAndVerifyPinnedRules(options.reference, options.reader).reference;
  return (raw: unknown) => {
    const input = d14WindowNodeInputSchema.parse(raw);
    if (hash(input.ruleReference) !== hash(selected))
      throw new Error("D-14 rule selection mismatch");
    resolveAndVerifyPinnedRules(input.ruleReference, options.reader);
    const { ledgerHash, ...ledgerBody } = input.finalLedger;
    if (hash(ledgerBody) !== ledgerHash) throw new Error("D-14 final ledger body hash mismatch");
    if (
      !input.basic.validation.validForAnalysis ||
      input.finalLedger.snapshotHash !== input.basic.snapshot.contentHash
    ) {
      throw new Error("D-14 requires a validated, matching snapshot");
    }
    const population = [...input.basic.snapshot.commanders, ...input.basic.snapshot.mainboard];
    const identities = new Map(population.map((card) => [card.oracleId, card]));
    if (
      identities.size !== population.length ||
      input.basic.cardFacts.length !== population.length ||
      input.basic.cardFacts.some((fact) => {
        const card = identities.get(fact.oracleId);
        return !card || card.quantity !== fact.quantity || card.zone !== fact.zone;
      })
    )
      throw new Error("D-14 fact population quantity/zone differs from snapshot");
    return input;
  };
}
export function createD14WindowNode(options: {
  reference: PinnedRulesReference;
  reader: CompactArtifactReader;
}) {
  const selected = resolveAndVerifyPinnedRules(options.reference, options.reader).reference;
  const validateInput = createInputValidator(options);
  return defineDeterministicNode({
    manifest: {
      nodeId: "D-14",
      version: "2.0.0",
      kind: "deterministic",
      responsibility:
        "Evaluate accepted component and declared-budget windows in a source-bound resource distribution; preserve unquantified route execution and exact provenance.",
      inputSchema: "BasicAnalysisHandoff@9 + FinalLedgerV2@1 + PinnedRulesReference@1",
      outputSchema: "JointFeasibilityReport@2",
      dependencies: ["M3-INPUT", "A-32"],
      cachePolicy: "snapshot + ledger + rules + policy content + node version",
      cacheDependencies: bindNodeCacheDependencies({
        [D14_WINDOW_POLICY.version]: D14_WINDOW_POLICY,
        PinnedWindowRules: selected,
      }),
      timeoutMs: 120000,
      failurePolicy: "abort-workflow",
      owner: "review-and-evaluation",
    },
    inputSchema: d14WindowNodeInputSchema,
    outputSchema,
    reads: {
      basic: "BasicAnalysisHandoff@9",
      finalLedger: "FinalLedgerV2@1",
      ruleReference: "PinnedRulesReference@1",
    },
    writes: { jointWindows: "JointFeasibilityReport@2" },
    execute: (raw) => {
      const input = validateInput(raw);
      return {
        jointWindows: evaluateD14Windows(
          { basic: input.basic, ledger: input.finalLedger, reference: input.ruleReference },
          options.reader,
        ),
      };
    },
    validateOutput: (raw, output) => {
      const input = validateInput(raw),
        report = outputSchema.parse(output).jointWindows;
      if (
        report.snapshotHash !== input.basic.snapshot.contentHash ||
        report.ledgerHash !== hash(input.finalLedger) ||
        hash(report.rules) !== hash(input.ruleReference) ||
        report.policyVersion !== D14_WINDOW_POLICY.version
      ) {
        throw new Error("D-14 window output provenance mismatch");
      }
      const expected = new Map(
        input.finalLedger.finalPlan.paths.map((path) => ["plan:" + path.claimId, path.verdict]),
      );
      for (const status of input.finalLedger.comboStatuses) {
        const key = "combo:" + (status.routeId ?? "unrouted-candidate:" + status.candidateId),
          prior = expected.get(key);
        expected.set(
          key,
          prior === "accepted" || status.finalVerdict === "accepted"
            ? "accepted"
            : prior === "unresolved" || status.finalVerdict === "unresolved"
              ? "unresolved"
              : "rejected",
        );
      }
      if (
        expected.size !== report.routes.length ||
        report.routes.some((route) => expected.get(route.eventId) !== route.rulesVerdict)
      ) {
        throw new Error("D-14 window output omits or changes ledger route decisions");
      }
    },
  });
}

/** Explicit source-readiness contract. Selection by the normal review workflow
 * requires its downstream consumers to support the new report version. */
export function createD14ReadinessNode(options: {
  reference: PinnedRulesReference;
  reader: CompactArtifactReader;
}) {
  const selected = resolveAndVerifyPinnedRules(options.reference, options.reader).reference;
  const baseValidator = createInputValidator(options);
  const inputSchema = d14WindowNodeInputSchema.extend({
    advanced: advancedAnalysisHandoffV4Schema,
  });
  const outputSchema = z.strictObject({ jointWindows: jointReadinessEvaluationSchema });
  function validateInput(raw: unknown) {
    const input = inputSchema.parse(raw);
    baseValidator({
      basic: input.basic,
      finalLedger: input.finalLedger,
      ruleReference: input.ruleReference,
    });
    if (
      input.advanced.snapshotHash !== input.basic.snapshot.contentHash ||
      input.advanced.basicHandoffHash !== hash(input.basic)
    ) {
      throw new Error("D-14 advanced handoff identity does not match the selected Basic@9");
    }
    const knownComboInput = knownComboWindowInputSchema.parse({
      schemaVersion: "KnownComboWindowInput@1",
      snapshotHash: input.advanced.snapshotHash,
      cardFactsHash: hash(input.basic.cardFacts),
      sourceHandoffHash: hash(input.advanced),
      evaluationMode: input.advanced.knownCombos.evaluationMode,
      retrieval: input.advanced.knownCombos.retrieval,
      routeGroups: input.advanced.knownCombos.routeGroups,
    });
    if (knownComboInput.retrieval.deckSnapshotHash !== input.basic.snapshot.contentHash)
      throw new Error("D-14 combo snapshot identity mismatch");
    return { ...input, knownComboInput };
  }
  return defineDeterministicNode({
    manifest: {
      nodeId: "D-14",
      version: "2.1.0",
      kind: "deterministic",
      responsibility:
        "Evaluate accepted original-source starting requirements under a shared resource policy, retaining unmodeled execution and source provenance.",
      inputSchema:
        "BasicAnalysisHandoff@9 + AdvancedAnalysisHandoff@4 + FinalLedgerV2@1 + PinnedRulesReference@1",
      outputSchema: "JointFeasibilityReport@3",
      dependencies: ["M3-INPUT", "A-32"],
      cachePolicy: "complete basic + advanced + ledger + rules + policy content + node version",
      cacheDependencies: bindNodeCacheDependencies({
        [D14_READINESS_POLICY.version]: D14_READINESS_POLICY,
        PinnedWindowRules: selected,
      }),
      timeoutMs: 120000,
      failurePolicy: "abort-workflow",
      owner: "review-and-evaluation",
    },
    inputSchema,
    outputSchema,
    reads: {
      basic: "BasicAnalysisHandoff@9",
      advanced: "AdvancedAnalysisHandoff@4",
      finalLedger: "FinalLedgerV2@1",
      ruleReference: "PinnedRulesReference@1",
    },
    writes: { jointWindows: "JointFeasibilityReport@3" },
    execute: (raw) => {
      const input = validateInput(raw);
      return {
        jointWindows: evaluateD14ReadinessWindows(
          {
            basic: input.basic,
            ledger: input.finalLedger,
            reference: input.ruleReference,
            knownComboInput: input.knownComboInput,
          },
          options.reader,
        ),
      };
    },
    validateOutput: (raw, output) => {
      const input = validateInput(raw),
        report = outputSchema.parse(output).jointWindows;
      if (
        report.snapshotHash !== input.basic.snapshot.contentHash ||
        report.ledgerHash !== hash(input.finalLedger) ||
        report.knownComboInputHash !== hash(input.knownComboInput) ||
        hash(report.rules) !== hash(input.ruleReference) ||
        report.policyVersion !== D14_READINESS_POLICY.version
      )
        throw new Error("D-14 source readiness output provenance mismatch");
      if (
        report.inputHash !==
        hashD14ReadinessInput({
          basic: input.basic,
          ledger: input.finalLedger,
          reference: input.ruleReference,
          knownComboInput: input.knownComboInput,
        })
      )
        throw new Error("D-14 selected input/policy fingerprint mismatch");
      if (
        hash(report.sharedTimeline.map((point) => point.turn)) !== hash(D14_WINDOW_POLICY.turns)
      ) {
        throw new Error("D-14 readiness window set differs from configured policy");
      }
      const expectedPrograms = input.knownComboInput.retrieval.candidates.flatMap((candidate) => {
        const decisions = input.finalLedger.comboStatuses.filter(
          (status) => status.candidateId === candidate.candidateId,
        );
        if (decisions.length !== 1)
          throw new Error("D-14 source candidate ledger binding mismatch");
        const decision = decisions[0];
        if (decision.routeId === null) {
          if (decision.finalVerdict === "accepted")
            throw new Error("D-14 accepted candidate has no source route binding");
          return [];
        }
        const route = input.knownComboInput.routeGroups.routes.find(
          (route) => route.routeId === decision.routeId,
        );
        if (!route) throw new Error("D-14 source route binding missing");
        return [
          compileComboReadiness({
            basic: input.basic,
            candidate,
            route,
            ledger: input.finalLedger,
          }),
        ];
      });
      const canonicalPrograms = (programs: typeof expectedPrograms) =>
        [...programs].sort((a, b) => a.candidateId.localeCompare(b.candidateId));
      if (
        hash(canonicalPrograms(expectedPrograms)) !==
        hash(canonicalPrograms(report.readinessPrograms))
      ) {
        throw new Error("D-14 retained source program binding mismatch");
      }
      const expected = new Map(
        input.finalLedger.finalPlan.paths.map((path) => ["plan:" + path.claimId, path.verdict]),
      );
      for (const status of input.finalLedger.comboStatuses) {
        const key = "combo:" + (status.routeId ?? "unrouted-candidate:" + status.candidateId),
          prior = expected.get(key);
        expected.set(
          key,
          prior === "accepted" || status.finalVerdict === "accepted"
            ? "accepted"
            : prior === "unresolved" || status.finalVerdict === "unresolved"
              ? "unresolved"
              : "rejected",
        );
      }
      if (
        expected.size !== report.routes.length ||
        report.routes.some((route) => expected.get(route.eventId) !== route.rulesVerdict)
      ) {
        throw new Error("D-14 readiness output omits or changes ledger route decisions");
      }
    },
  });
}

/** Explicit estimation selection; exact @2.1/@2.2 and old consumers retain their contracts. */
export function createD14SampledReadinessNode(options: {
  reference: PinnedRulesReference;
  reader: CompactArtifactReader;
  sampling: unknown;
}) {
  const selected = resolveAndVerifyPinnedRules(options.reference, options.reader).reference;
  const selection = d14SamplingSelectionSchema.parse(options.sampling),
    baseValidator = createInputValidator(options);
  const topSelection = selection.schemaVersion === "D14SamplingSelection@18",
    equipment = topSelection || selection.schemaVersion === "D14SamplingSelection@17",
    attachment = equipment || selection.schemaVersion === "D14SamplingSelection@16",
    scheduled = attachment || selection.schemaVersion === "D14SamplingSelection@15",
    modal = scheduled || selection.schemaVersion === "D14SamplingSelection@14",
    selecting = modal || selection.schemaVersion === "D14SamplingSelection@13",
    additional = selecting || selection.schemaVersion === "D14SamplingSelection@12",
    demanded = additional || selection.schemaVersion === "D14SamplingSelection@11",
    ranked = demanded || selection.schemaVersion === "D14SamplingSelection@10",
    dynamic = ranked || selection.schemaVersion === "D14SamplingSelection@9",
    bounded = dynamic || selection.schemaVersion === "D14SamplingSelection@8",
    components = bounded || selection.schemaVersion === "D14SamplingSelection@7",
    starting = components || selection.schemaVersion === "D14SamplingSelection@6",
    permanent = starting || selection.schemaVersion === "D14SamplingSelection@5",
    extended = permanent || selection.schemaVersion === "D14SamplingSelection@4",
    tutors = extended || selection.schemaVersion === "D14SamplingSelection@3",
    permissions = selection.schemaVersion !== "D14SamplingSelection@1",
    selectedPolicy = topSelection
      ? D14_TOP_SELECTION_READINESS_POLICY
      : equipment
        ? D14_EQUIPMENT_PROTECTION_READINESS_POLICY
        : attachment
          ? D14_ATTACHMENT_DRAW_READINESS_POLICY
          : scheduled
            ? D14_SCHEDULED_DRAW_READINESS_POLICY
            : modal
              ? D14_MODAL_SELECTION_READINESS_POLICY
              : selecting
                ? D14_SELECTION_READINESS_POLICY
                : additional
                  ? D14_ADDITIONAL_READINESS_POLICY
                  : demanded
                    ? D14_DEMANDED_READINESS_POLICY
                    : ranked
                      ? D14_RANKED_READINESS_POLICY
                      : dynamic
                        ? D14_DYNAMIC_TUTOR_READINESS_POLICY
                        : bounded
                          ? D14_BOUNDED_TUTOR_READINESS_POLICY
                          : components
                            ? D14_COMPONENT_READINESS_POLICY
                            : starting
                              ? D14_STARTING_FRAME_READINESS_POLICY
                              : permanent
                                ? D14_PERMANENT_TUTOR_READINESS_POLICY
                                : extended
                                  ? D14_EXTENDED_TUTOR_READINESS_POLICY
                                  : tutors
                                    ? D14_TUTOR_READINESS_POLICY
                                    : permissions
                                      ? D14_PERMISSION_READINESS_POLICY
                                      : D14_SAMPLED_READINESS_POLICY;
  const contract = topSelection
    ? "JointFeasibilityReport@21"
    : equipment
      ? "JointFeasibilityReport@20"
      : attachment
        ? "JointFeasibilityReport@19"
        : scheduled
          ? "JointFeasibilityReport@18"
          : modal
            ? "JointFeasibilityReport@17"
            : selecting
              ? "JointFeasibilityReport@16"
              : additional
                ? "JointFeasibilityReport@15"
                : demanded
                  ? "JointFeasibilityReport@14"
                  : ranked
                    ? "JointFeasibilityReport@13"
                    : dynamic
                      ? "JointFeasibilityReport@12"
                      : bounded
                        ? "JointFeasibilityReport@11"
                        : components
                          ? "JointFeasibilityReport@10"
                          : starting
                            ? "JointFeasibilityReport@9"
                            : permanent
                              ? "JointFeasibilityReport@8"
                              : extended
                                ? "JointFeasibilityReport@7"
                                : tutors
                                  ? "JointFeasibilityReport@6"
                                  : permissions
                                    ? "JointFeasibilityReport@5"
                                    : "JointFeasibilityReport@4";
  const inputSchema = d14WindowNodeInputSchema.extend({
    advanced: advancedAnalysisHandoffV4Schema,
  });
  const outputSchema = z.strictObject({ sampledReadiness: sampledReadinessSchema });
  function requestFor(raw: unknown) {
    const input = inputSchema.parse(raw);
    baseValidator({
      basic: input.basic,
      finalLedger: input.finalLedger,
      ruleReference: input.ruleReference,
    });
    if (
      input.advanced.snapshotHash !== input.basic.snapshot.contentHash ||
      input.advanced.basicHandoffHash !== hash(input.basic)
    ) {
      throw new Error("D-14 sampled advanced handoff parent identity mismatch");
    }
    const knownComboInput = knownComboWindowInputSchema.parse({
      schemaVersion: "KnownComboWindowInput@1",
      snapshotHash: input.advanced.snapshotHash,
      cardFactsHash: hash(input.basic.cardFacts),
      sourceHandoffHash: hash(input.advanced),
      evaluationMode: input.advanced.knownCombos.evaluationMode,
      retrieval: input.advanced.knownCombos.retrieval,
      routeGroups: input.advanced.knownCombos.routeGroups,
    });
    return {
      basic: input.basic,
      ledger: input.finalLedger,
      reference: input.ruleReference,
      knownComboInput,
    };
  }
  return defineDeterministicNode({
    manifest: {
      nodeId: "D-14",
      version: topSelection
        ? "2.70.0"
        : equipment
          ? "2.64.0"
          : attachment
            ? "2.61.0"
            : scheduled
              ? "2.58.0"
              : modal
                ? "2.54.0"
                : selecting
                  ? "2.50.0"
                  : additional
                    ? "2.46.0"
                    : demanded
                      ? "2.43.0"
                      : ranked
                        ? "2.40.0"
                        : dynamic
                          ? "2.37.0"
                          : bounded
                            ? "2.34.0"
                            : components
                              ? "2.25.0"
                              : starting
                                ? "2.18.0"
                                : permanent
                                  ? "2.15.0"
                                  : extended
                                    ? "2.12.0"
                                    : tutors
                                      ? "2.9.0"
                                      : permissions
                                        ? "2.5.0"
                                        : "2.3.0",
      kind: "deterministic",
      owner: "review-and-evaluation",
      responsibility:
        "Estimate accepted starting-frame event families under one declared observed policy per horizon; retain source coverage and separate sampling error from unmodeled execution.",
      inputSchema:
        "BasicAnalysisHandoff@9 + AdvancedAnalysisHandoff@4 + FinalLedgerV2@1 + PinnedRulesReference@1",
      outputSchema: contract,
      dependencies: ["M3-INPUT", "A-32"],
      cachePolicy:
        "complete parents + pinned rules + sampling selection + method policy + node version",
      cacheDependencies: bindNodeCacheDependencies({
        [selectedPolicy.version]: selectedPolicy,
        SamplingSelection: selection,
        PinnedWindowRules: selected,
      }),
      timeoutMs: 180000,
      failurePolicy: "abort-workflow",
    },
    inputSchema,
    outputSchema,
    reads: {
      basic: "BasicAnalysisHandoff@9",
      advanced: "AdvancedAnalysisHandoff@4",
      finalLedger: "FinalLedgerV2@1",
      ruleReference: "PinnedRulesReference@1",
    },
    writes: { sampledReadiness: contract },
    execute: (raw) => ({
      sampledReadiness: evaluateD14SampledReadiness(requestFor(raw), options.reader, selection),
    }),
    validateOutput: (raw, output) => {
      const request = requestFor(raw),
        report = outputSchema.parse(output).sampledReadiness;
      const setup = topSelection
        ? prepareD14TopSelectionReadiness(request, options.reader)
        : equipment
          ? prepareD14EquipmentProtectionReadiness(request, options.reader)
          : attachment
            ? prepareD14AttachmentDrawReadiness(request, options.reader)
            : scheduled
              ? prepareD14ScheduledDrawReadiness(request, options.reader)
              : modal
                ? prepareD14ModalSelectionReadiness(request, options.reader)
                : selecting
                  ? prepareD14SelectionReadiness(request, options.reader)
                  : additional
                    ? prepareD14AdditionalTutorReadiness(request, options.reader)
                    : dynamic
                      ? prepareD14DynamicTutorReadiness(request, options.reader)
                      : components
                        ? prepareD14ComponentReadiness(request, options.reader, bounded)
                        : starting
                          ? prepareD14StartingFrameReadiness(request, options.reader)
                          : permanent
                            ? prepareD14PermanentTutorReadiness(request, options.reader)
                            : tutors
                              ? prepareD14TutorReadiness(request, options.reader, extended)
                              : prepareD14Readiness(request, options.reader, {
                                  manaSourcePolicy: selection.manaSourcePolicy,
                                  resourcePermissions: permissions,
                                });
      for (const window of report.windows)
        if (window.estimate) {
          const { initial } = createD14SampledWindowFactory(
            setup,
            request,
            options.reader,
            selection,
            window.turn,
          );
          if (
            initial.modelHash !== window.sourceModelHash ||
            initial.policyHash !== window.estimate.policyHash ||
            hash(initial.programHashes) !== hash(window.programHashes)
          )
            throw new Error("D-14 sampled source model/program binding mismatch");
        }
      const routes = setup.routes.map((route) => ({
        routeId: route.routeId,
        eventId: route.eventId,
        rulesVerdict: route.rulesVerdict,
        requirementHash: route.requirementHash,
        reasonCodes: route.reasonCodes,
        measurementKind: route.measurementKind,
        status: setup.eventFamilies.some((family) => family.eventId === route.eventId)
          ? "estimated"
          : route.rulesVerdict === "accepted"
            ? "unquantified"
            : "not-accepted",
      }));
      if (
        report.inputHash !== hashD14SampledInput(request, selection) ||
        report.snapshotHash !== request.basic.snapshot.contentHash ||
        report.ledgerHash !== hash(request.ledger) ||
        report.knownComboInputHash !== hash(request.knownComboInput) ||
        hash(report.selection) !== hash(selection) ||
        hash(report.rules) !== hash(selected) ||
        hash(report.routes) !== hash(routes) ||
        hash(report.actionCatalog) !== hash(setup.actionCatalog) ||
        hash(report.readinessPrograms) !== hash(setup.readinessPrograms) ||
        hash(report.eventFamilies) !== hash(setup.eventFamilies) ||
        hash(report.windows.map((row) => row.turn)) !== hash(setup.turns)
      ) {
        throw new Error(
          "D-14 sampled output input, source, configuration or window binding mismatch",
        );
      }
    },
  });
}

/** Independently declared companion calculation. Starting-frame reports retain
 * their old identity; a conditional threat is never an unconditional survival rate. */
export function createD14SupportReadinessNode(options: {
  reference: PinnedRulesReference;
  reader: CompactArtifactReader;
  sampling: unknown;
  componentSupportModel?: "source-bound-components-with-physical-support@1";
  sharedSupportModel?: "physical-cost-objects@1";
  recoveryModel?: "physical-bound-restoration@1";
  supportScenarios: unknown;
  turns?: number[];
}) {
  const selected = resolveAndVerifyPinnedRules(options.reference, options.reader).reference;
  const response = options.sharedSupportModel === "physical-cost-objects@1";
  if (
    (options.sharedSupportModel !== undefined && !response) ||
    (response && !options.recoveryModel)
  )
    throw new Error("Invalid physical response method");
  const physical = options.recoveryModel === "physical-bound-restoration@1";
  if (options.recoveryModel !== undefined && !physical)
    throw new Error("Unknown physical recovery model");
  const parsedSampling = d14SamplingSelectionSchema.parse(options.sampling),
    topSelection = parsedSampling.schemaVersion === "D14SamplingSelection@18",
    equipment = topSelection || parsedSampling.schemaVersion === "D14SamplingSelection@17",
    attachment = equipment || parsedSampling.schemaVersion === "D14SamplingSelection@16",
    scheduled = attachment || parsedSampling.schemaVersion === "D14SamplingSelection@15",
    modal = scheduled || parsedSampling.schemaVersion === "D14SamplingSelection@14",
    selecting = modal || parsedSampling.schemaVersion === "D14SamplingSelection@13",
    additional = selecting || parsedSampling.schemaVersion === "D14SamplingSelection@12",
    demanded = additional || parsedSampling.schemaVersion === "D14SamplingSelection@11",
    ranked = demanded || parsedSampling.schemaVersion === "D14SamplingSelection@10",
    dynamic = ranked || parsedSampling.schemaVersion === "D14SamplingSelection@9",
    bounded = dynamic || parsedSampling.schemaVersion === "D14SamplingSelection@8",
    components = bounded || parsedSampling.schemaVersion === "D14SamplingSelection@7",
    starting = components || parsedSampling.schemaVersion === "D14SamplingSelection@6",
    permanent = starting || parsedSampling.schemaVersion === "D14SamplingSelection@5",
    extended = permanent || parsedSampling.schemaVersion === "D14SamplingSelection@4",
    tutors = extended || parsedSampling.schemaVersion === "D14SamplingSelection@3";
  if (
    components !==
      (options.componentSupportModel === "source-bound-components-with-physical-support@1") ||
    (options.componentSupportModel !== undefined && !components) ||
    (components && (!response || !physical))
  )
    throw new Error(
      "Component support requires its explicit execution and physical response selection",
    );
  if (physical && !starting)
    throw new Error("Physical recovery support requires the source-frame method");
  const contract = topSelection
    ? "ConditionalSupportReadiness@19"
    : equipment
      ? "ConditionalSupportReadiness@18"
      : attachment
        ? "ConditionalSupportReadiness@17"
        : scheduled
          ? "ConditionalSupportReadiness@16"
          : modal
            ? "ConditionalSupportReadiness@15"
            : selecting
              ? "ConditionalSupportReadiness@14"
              : additional
                ? "ConditionalSupportReadiness@13"
                : demanded
                  ? "ConditionalSupportReadiness@12"
                  : ranked
                    ? "ConditionalSupportReadiness@11"
                    : dynamic
                      ? "ConditionalSupportReadiness@10"
                      : bounded
                        ? "ConditionalSupportReadiness@9"
                        : components
                          ? "ConditionalSupportReadiness@8"
                          : response
                            ? "ConditionalSupportReadiness@7"
                            : physical
                              ? "ConditionalSupportReadiness@6"
                              : starting
                                ? "ConditionalSupportReadiness@5"
                                : permanent
                                  ? "ConditionalSupportReadiness@4"
                                  : extended
                                    ? "ConditionalSupportReadiness@3"
                                    : tutors
                                      ? "ConditionalSupportReadiness@2"
                                      : "ConditionalSupportReadiness@1";
  const selection = d14SupportSelectionSchema.parse({
    schemaVersion: topSelection
      ? "D14SupportSelection@19"
      : equipment
        ? "D14SupportSelection@18"
        : attachment
          ? "D14SupportSelection@17"
          : scheduled
            ? "D14SupportSelection@16"
            : modal
              ? "D14SupportSelection@15"
              : selecting
                ? "D14SupportSelection@14"
                : additional
                  ? "D14SupportSelection@13"
                  : demanded
                    ? "D14SupportSelection@12"
                    : ranked
                      ? "D14SupportSelection@11"
                      : dynamic
                        ? "D14SupportSelection@10"
                        : bounded
                          ? "D14SupportSelection@9"
                          : components
                            ? "D14SupportSelection@8"
                            : response
                              ? "D14SupportSelection@7"
                              : physical
                                ? "D14SupportSelection@6"
                                : starting
                                  ? "D14SupportSelection@5"
                                  : permanent
                                    ? "D14SupportSelection@4"
                                    : extended
                                      ? "D14SupportSelection@3"
                                      : tutors
                                        ? "D14SupportSelection@2"
                                        : "D14SupportSelection@1",
    sampling: options.sampling,
    ...(physical ? { recoveryModel: options.recoveryModel } : {}),
    ...(response ? { sharedSupportModel: options.sharedSupportModel } : {}),
    ...(components ? { componentSupportModel: options.componentSupportModel } : {}),
    supportScenarios: options.supportScenarios,
    turns: options.turns ?? [...D14_WINDOW_POLICY.turns],
  });
  const baseValidator = createInputValidator(options),
    inputSchema = d14WindowNodeInputSchema.extend({ advanced: advancedAnalysisHandoffV4Schema }),
    outputSchema = z.strictObject({ supportReadiness: conditionalSupportReadinessSchema });
  function requestFor(raw: unknown) {
    const input = inputSchema.parse(raw);
    baseValidator({
      basic: input.basic,
      finalLedger: input.finalLedger,
      ruleReference: input.ruleReference,
    });
    if (
      input.advanced.snapshotHash !== input.basic.snapshot.contentHash ||
      input.advanced.basicHandoffHash !== hash(input.basic)
    )
      throw new Error("D-14 support advanced handoff parent identity mismatch");
    const knownComboInput = knownComboWindowInputSchema.parse({
      schemaVersion: "KnownComboWindowInput@1",
      snapshotHash: input.advanced.snapshotHash,
      cardFactsHash: hash(input.basic.cardFacts),
      sourceHandoffHash: hash(input.advanced),
      evaluationMode: input.advanced.knownCombos.evaluationMode,
      retrieval: input.advanced.knownCombos.retrieval,
      routeGroups: input.advanced.knownCombos.routeGroups,
    });
    return {
      basic: input.basic,
      ledger: input.finalLedger,
      reference: input.ruleReference,
      knownComboInput,
      turns: selection.turns,
    };
  }
  return defineDeterministicNode({
    manifest: {
      nodeId: "D-14",
      version: topSelection
        ? "2.71.0"
        : equipment
          ? "2.65.0"
          : attachment
            ? "2.62.0"
            : scheduled
              ? "2.59.0"
              : modal
                ? "2.55.0"
                : selecting
                  ? "2.51.0"
                  : additional
                    ? "2.47.0"
                    : demanded
                      ? "2.44.0"
                      : ranked
                        ? "2.41.0"
                        : dynamic
                          ? "2.38.0"
                          : bounded
                            ? "2.36.0"
                            : components
                              ? "2.26.0"
                              : response
                                ? "2.23.0"
                                : physical
                                  ? "2.21.0"
                                  : starting
                                    ? "2.19.0"
                                    : permanent
                                      ? "2.16.0"
                                      : extended
                                        ? "2.13.0"
                                        : tutors
                                          ? "2.10.0"
                                          : "2.7.0",
      kind: "deterministic",
      responsibility:
        "Evaluate accepted source events with declared single-threat protection or recovery in the same observed arrival and payment state.",
      inputSchema:
        "BasicAnalysisHandoff@9 + AdvancedAnalysisHandoff@4 + FinalLedgerV2@1 + PinnedRulesReference@1",
      outputSchema: contract,
      dependencies: ["M3-INPUT", "A-32"],
      cachePolicy:
        "complete parents + rules + support declarations + sampling selection + method policy + node version",
      cacheDependencies: bindNodeCacheDependencies({
        ...(topSelection
          ? { [D14_TOP_SELECTION_SUPPORT_POLICY.version]: D14_TOP_SELECTION_SUPPORT_POLICY }
          : {}),
        ...(equipment
          ? {
              [D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY.version]:
                D14_EQUIPMENT_PROTECTION_SUPPORT_POLICY,
            }
          : {}),
        ...(attachment
          ? { [D14_ATTACHMENT_DRAW_SUPPORT_POLICY.version]: D14_ATTACHMENT_DRAW_SUPPORT_POLICY }
          : {}),
        ...(scheduled
          ? { [D14_SCHEDULED_DRAW_SUPPORT_POLICY.version]: D14_SCHEDULED_DRAW_SUPPORT_POLICY }
          : {}),
        ...(modal
          ? { [D14_MODAL_SELECTION_SUPPORT_POLICY.version]: D14_MODAL_SELECTION_SUPPORT_POLICY }
          : {}),
        ...(selecting
          ? { [D14_SELECTION_SUPPORT_POLICY.version]: D14_SELECTION_SUPPORT_POLICY }
          : {}),
        ...(additional
          ? { [D14_ADDITIONAL_SUPPORT_POLICY.version]: D14_ADDITIONAL_SUPPORT_POLICY }
          : {}),
        ...(demanded ? { [D14_DEMANDED_SUPPORT_POLICY.version]: D14_DEMANDED_SUPPORT_POLICY } : {}),
        ...(ranked ? { [D14_RANKED_SUPPORT_POLICY.version]: D14_RANKED_SUPPORT_POLICY } : {}),
        ...(dynamic
          ? { [D14_DYNAMIC_TUTOR_SUPPORT_POLICY.version]: D14_DYNAMIC_TUTOR_SUPPORT_POLICY }
          : {}),
        ...(bounded
          ? { [D14_BOUNDED_TUTOR_SUPPORT_POLICY.version]: D14_BOUNDED_TUTOR_SUPPORT_POLICY }
          : {}),
        ...(components
          ? { [D14_COMPONENT_SUPPORT_POLICY.version]: D14_COMPONENT_SUPPORT_POLICY }
          : response
            ? {
                [D14_PHYSICAL_RESPONSE_SUPPORT_POLICY.version]:
                  D14_PHYSICAL_RESPONSE_SUPPORT_POLICY,
              }
            : physical
              ? {
                  [D14_PHYSICAL_RECOVERY_SUPPORT_POLICY.version]:
                    D14_PHYSICAL_RECOVERY_SUPPORT_POLICY,
                }
              : starting
                ? { [D14_STARTING_FRAME_SUPPORT_POLICY.version]: D14_STARTING_FRAME_SUPPORT_POLICY }
                : permanent
                  ? {
                      [D14_PERMANENT_TUTOR_SUPPORT_POLICY.version]:
                        D14_PERMANENT_TUTOR_SUPPORT_POLICY,
                    }
                  : extended
                    ? {
                        [D14_EXTENDED_TUTOR_SUPPORT_POLICY.version]:
                          D14_EXTENDED_TUTOR_SUPPORT_POLICY,
                      }
                    : tutors
                      ? { [D14_TUTOR_SUPPORT_POLICY.version]: D14_TUTOR_SUPPORT_POLICY }
                      : {}),
        [SOURCE_SUPPORT_OBSERVED_POLICY.version]: SOURCE_SUPPORT_OBSERVED_POLICY,
        [SHARED_SUPPORT_TRANSITION_POLICY.version]: SHARED_SUPPORT_TRANSITION_POLICY,
        SupportSelection: selection,
        PinnedWindowRules: selected,
      }),
      timeoutMs: 180000,
      failurePolicy: "abort-workflow",
      owner: "review-and-evaluation",
    },
    inputSchema,
    outputSchema,
    reads: {
      basic: "BasicAnalysisHandoff@9",
      advanced: "AdvancedAnalysisHandoff@4",
      finalLedger: "FinalLedgerV2@1",
      ruleReference: "PinnedRulesReference@1",
    },
    writes: { supportReadiness: contract },
    execute: (raw) => ({
      supportReadiness: evaluateD14SupportReadiness(requestFor(raw), options.reader, selection),
    }),
    validateOutput: (raw, output) => {
      const request = requestFor(raw),
        report = outputSchema.parse(output).supportReadiness;
      const { setup, eventBindings } = prepareD14SupportReadiness(
        request,
        options.reader,
        selection,
      );
      if (
        report.inputHash !== hashD14SupportInput(request, selection) ||
        report.snapshotHash !== request.basic.snapshot.contentHash ||
        report.ledgerHash !== hash(request.ledger) ||
        report.knownComboInputHash !== hash(request.knownComboInput) ||
        hash(report.selection) !== hash(selection) ||
        hash(report.rules) !== hash(selected) ||
        hash(report.eventBindings) !== hash(eventBindings) ||
        hash(report.actionCatalog) !== hash(setup.actionCatalog)
      )
        throw new Error("D-14 conditional support parent, declaration or source binding mismatch");
      for (const window of report.windows) {
        const { initial } = createD14SampledWindowFactory(
          setup,
          request,
          options.reader,
          selection.sampling,
          window.turn,
          undefined,
          selection.supportScenarios,
          selection.schemaVersion === "D14SupportSelection@6" ||
            selection.schemaVersion === "D14SupportSelection@7" ||
            selection.schemaVersion === "D14SupportSelection@8" ||
            selection.schemaVersion === "D14SupportSelection@9" ||
            selection.schemaVersion === "D14SupportSelection@10" ||
            selection.schemaVersion === "D14SupportSelection@11" ||
            selection.schemaVersion === "D14SupportSelection@12" ||
            selection.schemaVersion === "D14SupportSelection@13" ||
            selection.schemaVersion === "D14SupportSelection@14" ||
            selection.schemaVersion === "D14SupportSelection@15" ||
            selection.schemaVersion === "D14SupportSelection@16" ||
            selection.schemaVersion === "D14SupportSelection@17"
            ? selection.recoveryModel
            : undefined,
          selection.schemaVersion === "D14SupportSelection@7" ||
            selection.schemaVersion === "D14SupportSelection@8" ||
            selection.schemaVersion === "D14SupportSelection@9" ||
            selection.schemaVersion === "D14SupportSelection@10" ||
            selection.schemaVersion === "D14SupportSelection@11" ||
            selection.schemaVersion === "D14SupportSelection@12" ||
            selection.schemaVersion === "D14SupportSelection@13" ||
            selection.schemaVersion === "D14SupportSelection@14" ||
            selection.schemaVersion === "D14SupportSelection@15" ||
            selection.schemaVersion === "D14SupportSelection@16" ||
            selection.schemaVersion === "D14SupportSelection@17"
            ? selection.sharedSupportModel
            : undefined,
        );
        if (
          initial.modelHash !== window.sourceModelHash ||
          initial.policyHash !== window.estimate.policyHash ||
          hash(initial.programHashes) !== hash(window.programHashes)
        )
          throw new Error("D-14 conditional support model or program binding mismatch");
      }
    },
  });
}
