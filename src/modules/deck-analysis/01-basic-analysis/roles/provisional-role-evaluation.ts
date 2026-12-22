import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { buildFiniteCloseoutRoleEvidence } from "./finite-closeout-reference";
import {
  ROLE_EFFECTIVENESS_POLICY,
  evaluateRoleUnits,
  type RoleChannel,
} from "./role-effectiveness-policy";
import { computeManaCostMv } from "../mana-v2";
type Basic = Parameters<typeof buildFiniteCloseoutRoleEvidence>[0];
export type RequestedRoleEvaluation = {
  oracleId: string;
  channel: RoleChannel;
  faceIndex?: number;
  printedSource?: {
    oracleId: string;
    manaCost: string | null;
    manaValue: number | null;
    typeLine: string;
    oracleText: string | null;
  };
};
export const PROVISIONAL_ROLE_EVALUATION_POLICY = Object.freeze({
  version: "ProvisionalRoleEvaluationPolicy@1",
  chosenX: 3,
  minimumPositiveUnits: 0.01,
  missingMana: "channel-anchor",
  hybridPayment: "full-mana-no-life-substitution",
  convoke: "zero-creatures-assumed",
  benefits: "one-conditional-effect-not-trigger-frequency",
  consumption: "numeric-with-explicit-provisional-status",
  ruleEvidence: "never-upgrade-provisional-score-to-a-verified-mechanism",
});
export type NumericRoleEvaluation = {
  oracleId: string;
  requestedChannel: RoleChannel;
  channel: RoleChannel;
  units: number;
  status: "rule-reference" | "provisional";
  methodVersion: string;
  sourceFactHash: string;
  assumptions: string[];
  reasonCodes: string[];
  factors: { mana: number; scope: number; quality: number; repeatable: boolean; instant: boolean };
  verifiedMechanismEvidence: false;
};
/** Explicit numeric scoring policy. Missing effectiveness coverage is not a rule verdict or a provider failure. */
export function buildNonBlockingRoleEvaluation(
  basic: Basic,
  requests: readonly RequestedRoleEvaluation[],
) {
  const evidence = buildFiniteCloseoutRoleEvidence(basic),
    excluded = evidence.contributions.filter((c) => {
      if (c.channel !== "sustained-ramp" && c.channel !== "burst-ramp") return false;
      const face = basic.cardFacts.find((f) => f.oracleId === c.oracleId)?.faces[0];
      return Boolean(
        face &&
        /(?:Exile|Destroy) target/i.test(face.oracleText ?? "") &&
        /Its controller may search[^.]*basic land/i.test(face.oracleText ?? ""),
      );
    }),
    effectiveContributions = evidence.contributions.filter((c) => !excluded.includes(c)),
    keys = new Set<string>();
  const scores: NumericRoleEvaluation[] = requests.map((request): NumericRoleEvaluation => {
    if (!request.oracleId || !Object.hasOwn(ROLE_EFFECTIVENESS_POLICY.channels, request.channel))
      throw Error("Invalid role evaluation identity");
    const key = JSON.stringify([request.oracleId, request.channel, request.faceIndex ?? 0]);
    if (keys.has(key)) throw Error("Duplicate requested role evaluation");
    keys.add(key);
    if (request.printedSource && request.printedSource.oracleId !== request.oracleId)
      throw Error("Printed source identity mismatch");
    const fact = basic.cardFacts.find((f) => f.oracleId === request.oracleId),
      face = fact?.faces.find((f) => f.faceIndex === (request.faceIndex ?? 0));
    if (!fact && !request.printedSource) throw Error("Unknown card evaluation identity");
    if (fact && !face) throw Error("Unknown face evaluation identity");
    const source = face
        ? {
            manaCost: face.manaCost,
            manaValue: fact!.manaValue,
            typeLine: face.typeLine,
            oracleText: face.oracleText,
          }
        : (request.printedSource ?? {
            manaCost: null,
            manaValue: null,
            typeLine: "",
            oracleText: null,
          }),
      text = source.oracleText ?? "",
      assumptions: string[] = [],
      reasonCodes: string[] = [];
    let channel = request.channel;
    if (
      channel === "spot-removal" &&
      /target (?:creature spell|.*planeswalker spell)/i.test(text) &&
      !/target (?:creature|permanent)\./i.test(text)
    ) {
      channel = "counterspell";
      reasonCodes.push("stack-object-not-battlefield-removal");
    }
    if (
      channel === "hand-replenishment" &&
      !/draw (?:a|one|two|three|\d+) cards?/i.test(text) &&
      /into your hand/i.test(text)
    ) {
      channel = "resource-access";
      reasonCodes.push("move-to-hand-not-card-draw");
    }
    const exact = effectiveContributions
      .filter((c) => c.oracleId === request.oracleId && c.channel === channel)
      .sort((a, b) => b.baseEffectiveness - a.baseEffectiveness)[0];
    if (exact)
      return {
        oracleId: request.oracleId,
        requestedChannel: request.channel,
        channel,
        units: exact.baseEffectiveness,
        status: "rule-reference",
        methodVersion: evidence.policyVersion,
        sourceFactHash: hash(source),
        assumptions: ["conditional-role-reference-not-realized-game-value"],
        reasonCodes,
        factors: exact.factors,
        verifiedMechanismEvidence: false,
      };
    reasonCodes.push(
      fact
        ? "effectiveness-expression-not-covered"
        : "printed-or-identity-only-no-prepared-profile",
    );
    let mana: number;
    if (source.manaCost) {
      const chosen = source.manaCost.replace(
        /\{X\}/g,
        "{" + PROVISIONAL_ROLE_EVALUATION_POLICY.chosenX + "}",
      );
      mana = computeManaCostMv(chosen);
      if (/\{X\}/.test(source.manaCost))
        assumptions.push("chosen-X=" + PROVISIONAL_ROLE_EVALUATION_POLICY.chosenX);
      if (/\/P\}/.test(source.manaCost)) assumptions.push("pay-phyrexian-symbol-with-mana");
    } else if (
      typeof source.manaValue === "number" &&
      Number.isFinite(source.manaValue) &&
      source.manaValue >= 0
    )
      mana = source.manaValue;
    else {
      mana = ROLE_EFFECTIVENESS_POLICY.channels[channel].anchor;
      assumptions.push("mana-unknown-use-channel-anchor");
    }
    if (/\bLand\b/.test(source.typeLine) && mana === 0) {
      mana = 1;
      assumptions.push("one-land-drop-opportunity-reference-not-a-mana-payment");
    }
    const activation = text
      .split("\n")
      .map((line) => /^\s*((?:\{[^}]+\})+)[^:\n]*:/.exec(line))
      .find(Boolean);
    if (activation) {
      mana += computeManaCostMv(
        activation[1].replace(/\{X\}/g, "{" + PROVISIONAL_ROLE_EVALUATION_POLICY.chosenX + "}"),
      );
      assumptions.push("first-use-includes-printed-activation-mana");
    }
    if (/convoke/i.test(text)) assumptions.push("no-convoke-discount-without-declared-creatures");
    if (/commander.*without paying/i.test(text) || /without paying.*commander/i.test(text))
      assumptions.push("commander-free-payment-not-assumed");
    if (/pay|unless|if |whenever|when /i.test(text))
      assumptions.push("conditions-are-not-proven-active");
    const quality =
      channel === "tutor"
        ? /battlefield/i.test(text)
          ? ROLE_EFFECTIVENESS_POLICY.quality.tutorBattlefield
          : /graveyard/i.test(text) && !/hand/i.test(text)
            ? ROLE_EFFECTIVENESS_POLICY.quality.tutorGraveyard
            : ROLE_EFFECTIVENESS_POLICY.quality.tutorHand
        : channel === "spot-removal"
          ? /\bexile\b/i.test(text)
            ? ROLE_EFFECTIVENESS_POLICY.quality.exile
            : ROLE_EFFECTIVENESS_POLICY.quality.destroy
          : channel === "recursion"
            ? /battlefield/i.test(text)
              ? ROLE_EFFECTIVENESS_POLICY.quality.reanimation
              : ROLE_EFFECTIVENESS_POLICY.quality.recursionHand
            : 1;
    const factors = {
      mana,
      scope: 1,
      quality,
      repeatable: false,
      instant: /\bInstant\b/.test(source.typeLine) || /^Flash\b/m.test(text),
    };
    assumptions.push(
      "one-conditional-use-no-estimate-of-actual-trigger-rate",
      "unknown-target-breadth-neutral-reference-not-full-coverage-proof",
    );
    const units = Math.max(
      PROVISIONAL_ROLE_EVALUATION_POLICY.minimumPositiveUnits,
      evaluateRoleUnits(channel, factors),
    );
    return {
      oracleId: request.oracleId,
      requestedChannel: request.channel,
      channel,
      units,
      status: "provisional",
      methodVersion: PROVISIONAL_ROLE_EVALUATION_POLICY.version,
      sourceFactHash: hash(source),
      assumptions,
      reasonCodes,
      factors,
      verifiedMechanismEvidence: false,
    };
  });
  const body = {
    schemaVersion: "NumericRoleEvaluation@1" as const,
    policyVersion: PROVISIONAL_ROLE_EVALUATION_POLICY.version,
    sourceEvidence: evidence,
    effectiveContributions,
    excludedContributions: excluded,
    scores,
    coverage: {
      requested: requests.length,
      numeric: scores.length,
      provisional: scores.filter((s) => s.status === "provisional").length,
    },
    policyHash: hash(PROVISIONAL_ROLE_EVALUATION_POLICY),
  };
  return { ...body, evaluationHash: hash(body) };
}
/** A downstream scoring boundary consumes every number while retaining provenance. No mechanism ledger is altered. */
export function consumeNumericRoleEvaluations(
  raw: ReturnType<typeof buildNonBlockingRoleEvaluation>,
) {
  const { evaluationHash, ...body } = raw;
  if (hash(body) !== evaluationHash) throw Error("Role evaluation binding mismatch");
  if (
    raw.scores.length !== raw.coverage.requested ||
    raw.scores.some((s) => !Number.isFinite(s.units) || s.units < 0)
  )
    throw Error("Incomplete numeric role evaluation");
  return raw.scores.map((s) => ({
    oracleId: s.oracleId,
    channel: s.channel,
    units: s.units,
    provisional: s.status === "provisional",
    methodVersion: s.methodVersion,
    evaluationHash,
  }));
}

/** Normal declaration selection comes only from this run's facts; never from owner ranking files. */
export function buildWorkflowNumericRoleEvaluation(basic: Basic) {
  const evidence = buildFiniteCloseoutRoleEvidence(basic),
    requests = new Map<string, RequestedRoleEvaluation>(),
    excluded = new Set(
      buildNonBlockingRoleEvaluation(basic, []).excludedContributions.map(
        (c) => c.oracleId + ":" + c.channel,
      ),
    );
  const add = (oracleId: string, channel: RoleChannel, faceIndex = 0) => {
    const key = oracleId + ":" + channel;
    if (!excluded.has(key) && !requests.has(key))
      requests.set(key, { oracleId, channel, faceIndex });
  };
  for (const c of evidence.contributions) add(c.oracleId, c.channel);
  const family: Record<string, RoleChannel> = {
    "draw-selection": "hand-replenishment",
    ramp: "sustained-ramp",
    "spot-removal": "spot-removal",
    "board-wipe": "board-wipe",
    counterspell: "counterspell",
    protection: "protection",
    stax: "stax",
    tutor: "tutor",
    recursion: "recursion",
  };
  for (const role of evidence.roles) {
    const channel = family[role.family];
    if (
      channel &&
      !evidence.contributions.some(
        (c) =>
          c.oracleId === role.oracleId &&
          (c.channel === channel ||
            (role.family === "draw-selection" &&
              ["filtering", "resource-access"].includes(c.channel))),
      )
    )
      add(role.oracleId, channel, role.faceIndex);
  }
  const result = buildNonBlockingRoleEvaluation(
    basic,
    [...requests.values()].sort((a, b) =>
      (a.oracleId + ":" + a.channel).localeCompare(b.oracleId + ":" + b.channel),
    ),
  );
  const body = { ...result, sourceInputHash: hash(basic) };
  return { ...body, workflowBindingHash: hash(body) };
}
export function assertWorkflowNumericRoleEvaluation(
  basic: Basic,
  raw: ReturnType<typeof buildWorkflowNumericRoleEvaluation>,
) {
  if (hash(raw) !== hash(buildWorkflowNumericRoleEvaluation(basic)))
    throw Error("Numeric roles differ from current workflow source or policy");
  const { sourceInputHash: _input, workflowBindingHash: _binding, ...numeric } = raw;
  return consumeNumericRoleEvaluations(numeric);
}
