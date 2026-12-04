import { reportPolicyV2Schema, type ReportPolicyV2 } from "./contracts";

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export const REPORT_POLICY_V2: ReportPolicyV2 = deepFreeze(
  reportPolicyV2Schema.parse({
    schemaVersion: "ReportPolicyV2@1",
    version: "2.1.0",
    locale: "en-US",
    maxSynergyThemesInReport: 16,
    maxSynergyChainsInReport: 10,
    maxCastabilityBottlenecks: 10,
    maxRule0Watchouts: 5,
    maxSampleMembersPerTheme: 8,
    maxGoalTargetsPerCategory: 12,
    enforceStrictNarrativeGrounding: true,
  }),
);
