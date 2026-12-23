import {
  SOURCE_TOP_SELECTION_OBSERVED_POLICY,
  SOURCE_EQUIPMENT_PROTECTION_OBSERVED_POLICY,
  SOURCE_ATTACHMENT_DRAW_OBSERVED_POLICY,
  SOURCE_SCHEDULED_DRAW_OBSERVED_POLICY,
  SOURCE_MODAL_SELECTION_OBSERVED_POLICY,
  SOURCE_SELECTION_OBSERVED_POLICY,
  SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY,
  SOURCE_DEMANDED_DYNAMIC_TUTOR_OBSERVED_POLICY,
  SOURCE_RANKED_DYNAMIC_TUTOR_OBSERVED_POLICY,
  SOURCE_DYNAMIC_TUTOR_OBSERVED_POLICY,
  SOURCE_COMPONENT_TUTOR_V2_OBSERVED_POLICY,
  SOURCE_PHYSICAL_SUPPORT_OBSERVED_POLICY,
  SOURCE_COMPONENT_SUPPORT_OBSERVED_POLICY,
  SOURCE_PHYSICAL_RECOVERY_OBSERVED_POLICY,
  SOURCE_STARTING_FRAME_V2_OBSERVED_POLICY,
  SOURCE_PERMANENT_TUTOR_OBSERVED_POLICY,
  SOURCE_TUTOR_SUPPORT_OBSERVED_POLICY,
  SOURCE_SUPPORT_OBSERVED_POLICY,
  SHARED_SUPPORT_TRANSITION_POLICY,
} from "../../access/source-bound-access";
import {
  evaluateReusableSeededPolicy,
  SHARED_POLICY_KERNEL_EXECUTION,
} from "../../kernel/shared-policy-kernel";
import {
  d14SupportSelectionSchema,
  conditionalSupportReadinessSchema,
} from "../d14-sampled-contracts";
import { evaluateSeededPolicy } from "../../kernel/seeded-policy-evaluation";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { type CompactArtifactReader } from "@/modules/data-foundation/semantics/compact-rules-reference";
import { type D14ReadinessRequest } from "./readiness-policies";
import { prepareD14SupportReadiness } from "./readiness-preparers";
import { hashD14SampledInput, createD14SampledWindowFactory } from "./sampled-readiness-evaluators";

export function hashD14SupportInput(request: D14ReadinessRequest, selection: unknown) {
  const parsed = d14SupportSelectionSchema.parse(selection);
  return hash({
    parentInputHash: hashD14SampledInput(request, parsed.sampling),
    supportSelection: parsed,
    observedPolicy:
      parsed.schemaVersion === "D14SupportSelection@19"
        ? SOURCE_TOP_SELECTION_OBSERVED_POLICY
        : parsed.schemaVersion === "D14SupportSelection@18"
          ? SOURCE_EQUIPMENT_PROTECTION_OBSERVED_POLICY
          : parsed.schemaVersion === "D14SupportSelection@17"
            ? SOURCE_ATTACHMENT_DRAW_OBSERVED_POLICY
            : parsed.schemaVersion === "D14SupportSelection@16"
              ? SOURCE_SCHEDULED_DRAW_OBSERVED_POLICY
              : parsed.schemaVersion === "D14SupportSelection@15"
                ? SOURCE_MODAL_SELECTION_OBSERVED_POLICY
                : parsed.schemaVersion === "D14SupportSelection@14"
                  ? SOURCE_SELECTION_OBSERVED_POLICY
                  : parsed.schemaVersion === "D14SupportSelection@13"
                    ? SOURCE_ADDITIONAL_TUTOR_OBSERVED_POLICY
                    : parsed.schemaVersion === "D14SupportSelection@12"
                      ? SOURCE_DEMANDED_DYNAMIC_TUTOR_OBSERVED_POLICY
                      : parsed.schemaVersion === "D14SupportSelection@11"
                        ? SOURCE_RANKED_DYNAMIC_TUTOR_OBSERVED_POLICY
                        : parsed.schemaVersion === "D14SupportSelection@10"
                          ? SOURCE_DYNAMIC_TUTOR_OBSERVED_POLICY
                          : parsed.schemaVersion === "D14SupportSelection@9"
                            ? SOURCE_COMPONENT_TUTOR_V2_OBSERVED_POLICY
                            : parsed.schemaVersion === "D14SupportSelection@8"
                              ? SOURCE_COMPONENT_SUPPORT_OBSERVED_POLICY
                              : parsed.schemaVersion === "D14SupportSelection@7"
                                ? SOURCE_PHYSICAL_SUPPORT_OBSERVED_POLICY
                                : parsed.schemaVersion === "D14SupportSelection@6"
                                  ? SOURCE_PHYSICAL_RECOVERY_OBSERVED_POLICY
                                  : parsed.schemaVersion === "D14SupportSelection@5"
                                    ? SOURCE_STARTING_FRAME_V2_OBSERVED_POLICY
                                    : parsed.schemaVersion === "D14SupportSelection@4"
                                      ? SOURCE_PERMANENT_TUTOR_OBSERVED_POLICY
                                      : parsed.schemaVersion !== "D14SupportSelection@1"
                                        ? SOURCE_TUTOR_SUPPORT_OBSERVED_POLICY
                                        : SOURCE_SUPPORT_OBSERVED_POLICY,
    transitionPolicy: SHARED_SUPPORT_TRANSITION_POLICY,
    method:
      parsed.schemaVersion === "D14SupportSelection@19"
        ? "accepted-bound-top-selection-support@1"
        : parsed.schemaVersion === "D14SupportSelection@17"
          ? "accepted-bound-attachment-draw-support@1"
          : parsed.schemaVersion === "D14SupportSelection@16"
            ? "accepted-bound-scheduled-draw-support@1"
            : parsed.schemaVersion === "D14SupportSelection@15"
              ? "accepted-bound-modal-selection-support@1"
              : parsed.schemaVersion === "D14SupportSelection@14"
                ? "accepted-bound-selection-support@1"
                : parsed.schemaVersion === "D14SupportSelection@13"
                  ? "accepted-additional-casting-tutor-support@1"
                  : parsed.schemaVersion === "D14SupportSelection@12"
                    ? "accepted-sampled-chance-demand-support@1"
                    : parsed.schemaVersion === "D14SupportSelection@11"
                      ? "accepted-deferred-observed-support@1"
                      : parsed.schemaVersion === "D14SupportSelection@10"
                        ? "accepted-source-bound-dynamic-support@1"
                        : parsed.schemaVersion === "D14SupportSelection@9"
                          ? "accepted-source-bound-component-support@2"
                          : parsed.schemaVersion === "D14SupportSelection@8"
                            ? "accepted-source-bound-component-support@1"
                            : parsed.schemaVersion === "D14SupportSelection@7"
                              ? "accepted-source-bound-physical-response-support@1"
                              : parsed.schemaVersion === "D14SupportSelection@6"
                                ? "accepted-source-bound-physical-recovery-support@1"
                                : parsed.schemaVersion === "D14SupportSelection@5"
                                  ? "accepted-source-bound-starting-frame-support@1"
                                  : parsed.schemaVersion === "D14SupportSelection@4"
                                    ? "accepted-source-bound-shared-tutor-support@3"
                                    : parsed.schemaVersion === "D14SupportSelection@3"
                                      ? "accepted-source-bound-shared-tutor-support@2"
                                      : parsed.schemaVersion !== "D14SupportSelection@1"
                                        ? "accepted-source-bound-shared-tutor-support@1"
                                        : "accepted-source-bound-shared-support@1",
  });
}

export function evaluateD14SupportReadiness(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
  rawSelection: unknown,
) {
  return evaluateD14SupportExecution(request, reader, rawSelection).report;
}

export function evaluateD14ReusableSupport(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
  selection: unknown,
  execution: { policyVersion: "SharedPolicyKernelExecution@1"; maximumObservedNodes: number },
) {
  if (execution.policyVersion !== SHARED_POLICY_KERNEL_EXECUTION.version)
    throw Error("Unknown D14 kernel reuse policy");
  const value = evaluateD14SupportExecution(request, reader, selection, execution),
    body = {
      schemaVersion: "D14ReusableSupportReport@1" as const,
      visibility: "internal" as const,
      execution,
      readiness: value.report,
      windowExecutions: value.receipts,
    };
  return { ...body, bindingHash: hash(body) };
}

export function evaluateD14SupportExecution(
  request: D14ReadinessRequest,
  reader: CompactArtifactReader,
  rawSelection: unknown,
  execution?: { maximumObservedNodes: number },
) {
  const receipts: Array<{
    turn: number;
    receipt: ReturnType<typeof evaluateReusableSeededPolicy>["execution"];
  }> = [];
  const { selection, setup, eventBindings } = prepareD14SupportReadiness(
      request,
      reader,
      rawSelection,
    ),
    sampling = selection.sampling;
  const windows = setup.turns.map((turn) => {
    let compilerOperations = 0,
      trials = 0;
    const { create, initial } = createD14SampledWindowFactory(
      setup,
      request,
      reader,
      sampling,
      turn,
      () => {
        if (++compilerOperations > sampling.budget.perWindowMaximumCompilerOperations)
          throw new Error("D-14 support aggregate compiler budget exceeded; no partial report");
      },
      selection.supportScenarios,
      selection.schemaVersion === "D14SupportSelection@19" ||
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
        selection.schemaVersion === "D14SupportSelection@17" ||
        selection.schemaVersion === "D14SupportSelection@18"
        ? selection.recoveryModel
        : undefined,
      selection.schemaVersion === "D14SupportSelection@19" ||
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
        selection.schemaVersion === "D14SupportSelection@17" ||
        selection.schemaVersion === "D14SupportSelection@18"
        ? selection.sharedSupportModel
        : undefined,
    );
    const samplingRequest = {
        schemaVersion: "SeededPolicyEvaluationInput@2",
        modelHash: initial.modelHash,
        policyHash: initial.policyHash,
        seed: sampling.seed,
        sampleCount: sampling.sampleCount,
        confidenceLevel: sampling.confidenceLevel,
        intervalMethod: sampling.intervalMethod,
        routeIds: initial.routeIds,
        objectiveRouteIds: initial.objectiveRouteIds,
        budget: { maximumTransitions: sampling.budget.perWindowMaximumTransitions },
      },
      kernelFactory = () => (trials++ ? create() : initial);
    const reused = execution
      ? evaluateReusableSeededPolicy(samplingRequest, kernelFactory, execution)
      : null;
    const estimate = reused?.estimate ?? evaluateSeededPolicy(samplingRequest, kernelFactory);
    if (reused) receipts.push({ turn, receipt: reused.execution });
    return {
      turn,
      estimate,
      sourceModelHash: initial.modelHash,
      compilerOperations,
      programHashes: initial.programHashes,
    };
  });
  const report = conditionalSupportReadinessSchema.parse({
    schemaVersion:
      selection.schemaVersion === "D14SupportSelection@19"
        ? "ConditionalSupportReadiness@19"
        : selection.schemaVersion === "D14SupportSelection@18"
          ? "ConditionalSupportReadiness@18"
          : selection.schemaVersion === "D14SupportSelection@17"
            ? "ConditionalSupportReadiness@17"
            : selection.schemaVersion === "D14SupportSelection@16"
              ? "ConditionalSupportReadiness@16"
              : selection.schemaVersion === "D14SupportSelection@15"
                ? "ConditionalSupportReadiness@15"
                : selection.schemaVersion === "D14SupportSelection@14"
                  ? "ConditionalSupportReadiness@14"
                  : selection.schemaVersion === "D14SupportSelection@13"
                    ? "ConditionalSupportReadiness@13"
                    : selection.schemaVersion === "D14SupportSelection@12"
                      ? "ConditionalSupportReadiness@12"
                      : selection.schemaVersion === "D14SupportSelection@11"
                        ? "ConditionalSupportReadiness@11"
                        : selection.schemaVersion === "D14SupportSelection@10"
                          ? "ConditionalSupportReadiness@10"
                          : selection.schemaVersion === "D14SupportSelection@9"
                            ? "ConditionalSupportReadiness@9"
                            : selection.schemaVersion === "D14SupportSelection@8"
                              ? "ConditionalSupportReadiness@8"
                              : selection.schemaVersion === "D14SupportSelection@7"
                                ? "ConditionalSupportReadiness@7"
                                : selection.schemaVersion === "D14SupportSelection@6"
                                  ? "ConditionalSupportReadiness@6"
                                  : selection.schemaVersion === "D14SupportSelection@5"
                                    ? "ConditionalSupportReadiness@5"
                                    : selection.schemaVersion === "D14SupportSelection@4"
                                      ? "ConditionalSupportReadiness@4"
                                      : selection.schemaVersion === "D14SupportSelection@3"
                                        ? "ConditionalSupportReadiness@3"
                                        : selection.schemaVersion === "D14SupportSelection@2"
                                          ? "ConditionalSupportReadiness@2"
                                          : "ConditionalSupportReadiness@1",
    nodeVersion:
      selection.schemaVersion === "D14SupportSelection@19"
        ? "2.71.0"
        : selection.schemaVersion === "D14SupportSelection@18"
          ? "2.65.0"
          : selection.schemaVersion === "D14SupportSelection@17"
            ? "2.62.0"
            : selection.schemaVersion === "D14SupportSelection@16"
              ? "2.59.0"
              : selection.schemaVersion === "D14SupportSelection@15"
                ? "2.55.0"
                : selection.schemaVersion === "D14SupportSelection@14"
                  ? "2.51.0"
                  : selection.schemaVersion === "D14SupportSelection@13"
                    ? "2.47.0"
                    : selection.schemaVersion === "D14SupportSelection@12"
                      ? "2.44.0"
                      : selection.schemaVersion === "D14SupportSelection@11"
                        ? "2.41.0"
                        : selection.schemaVersion === "D14SupportSelection@10"
                          ? "2.38.0"
                          : selection.schemaVersion === "D14SupportSelection@9"
                            ? "2.36.0"
                            : selection.schemaVersion === "D14SupportSelection@8"
                              ? "2.26.0"
                              : selection.schemaVersion === "D14SupportSelection@7"
                                ? "2.23.0"
                                : selection.schemaVersion === "D14SupportSelection@6"
                                  ? "2.21.0"
                                  : selection.schemaVersion === "D14SupportSelection@5"
                                    ? "2.19.0"
                                    : selection.schemaVersion === "D14SupportSelection@4"
                                      ? "2.16.0"
                                      : selection.schemaVersion === "D14SupportSelection@3"
                                        ? "2.13.0"
                                        : selection.schemaVersion === "D14SupportSelection@2"
                                          ? "2.10.0"
                                          : "2.7.0",
    visibility: "internal",
    scope: "accepted-starting-frame-with-declared-single-threat",
    snapshotHash: request.basic.snapshot.contentHash,
    ledgerHash: hash(request.ledger),
    knownComboInputHash: hash(request.knownComboInput),
    inputHash: hashD14SupportInput(request, selection),
    selection,
    rules: setup.rules,
    actionCatalog: setup.actionCatalog,
    eventBindings,
    windows,
    limitations: [
      "This conditional model declares one threat; it does not estimate opposing interference frequency, route execution or real-game win probability.",
      "Startup and support share arrival, physical cards, colored mana, life and source readiness under one observed policy.",
      "Recovery removes the declared battlefield component, resolves a bound recovery and reserves startup again; return to hand alone does not restore a battlefield slot.",
      "Only declared mana/access/permission actions are simulated; unsupported support rules fail instead of silently producing zero.",
      "Sampling intervals omit policy and model simplification gaps, which remain unquantified. Mandatory unsupported mechanisms still require implementation.",
    ],
  });
  return { report, receipts };
}
