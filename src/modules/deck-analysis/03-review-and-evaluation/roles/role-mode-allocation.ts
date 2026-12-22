import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { roleModeAllocationSchema, type RoleModeAllocation } from "./role-mode-contracts";
import { roleUseCoverageSchema, type RoleUseCoverage } from "../kernel/calculation-coverage";

export const ROLE_MODE_ALLOCATION_POLICY = Object.freeze({
  version: "RoleModeAllocationPolicy@1",
  grammar: "source-bullet-blocks-with-distinct-options",
  conditionalExpansion: "not-assumed",
  ambiguousInstruction: "unquantified",
  objective: "caller-selected-consumed-role-units",
  tieBreak: "canonical-choice-lines",
  maximumOptions: 12,
  maximumBundlesPerOracle: 4096,
  repeatUses: "not-modeled",
  potentialCapabilities: "retained-separately",
});

/** Only benefits reaching numeric features may absorb independent synergy.
 * Filtering and other-zone access remain capabilities pending their own consumer. */
export const ROLE_NUMERIC_CONSUMPTION_POLICY = Object.freeze({
  version: "RoleNumericConsumptionPolicy@1",
  consumedChannels: [
    "hand-replenishment",
    "sustained-ramp",
    "burst-ramp",
    "spot-removal",
    "board-wipe",
    "counterspell",
    "protection",
    "tutor",
    "stax",
    "recursion",
  ] as readonly string[],
  unconsumedChannelOwnership: "retain-independent-synergy",
  objective: "sum-deduplicated-consumed-equivalent-units",
  ownership: "positive-marginal-consumed-contribution-after-allocation",
});

export const ROLE_NUMERIC_CONSUMPTION_V2_POLICY = Object.freeze({
  ...ROLE_NUMERIC_CONSUMPTION_POLICY,
  version: "RoleNumericConsumptionPolicy@2",
  consumedChannels: [...ROLE_NUMERIC_CONSUMPTION_POLICY.consumedChannels, "filtering"],
  objective: "deduplicated-consumed-units-plus-positive-filtering-over-hand-replenishment",
});

export const ROLE_NUMERIC_CONSUMPTION_V3_POLICY = Object.freeze({
  ...ROLE_NUMERIC_CONSUMPTION_V2_POLICY,
  version: "RoleNumericConsumptionPolicy@3",
  consumedChannels: [...ROLE_NUMERIC_CONSUMPTION_V2_POLICY.consumedChannels, "resource-access"],
  objective: "deduplicated-role-units-and-two-distinct-consumed-resource-budgets",
});
export const ROLE_NUMERIC_CONSUMPTION_V4_POLICY = Object.freeze({
  ...ROLE_NUMERIC_CONSUMPTION_V3_POLICY,
  version: "RoleNumericConsumptionPolicy@4",
  topLibraryReference: "ordered-source-bound-cost-reference",
});

type Ability = {
  abilityKey: string;
  kind: string;
  origin: { faceIndex: number; lineIndexes: readonly number[] };
  instructions?: readonly unknown[];
};
type Input = {
  cardFacts: readonly {
    oracleId: string;
    faces: readonly {
      faceIndex: number;
      abilityLines: readonly {
        lineIndex: number;
        text: string;
        evidence: { evidenceId: string };
      }[];
    }[];
  }[];
  intrinsicCapabilities: {
    cards: readonly {
      oracleId: string;
      profileHash: string;
      semanticKey: string;
      profile: { abilities: readonly Ability[] };
      abilities: readonly { key: string; pointer: string; definitionId: string }[];
    }[];
  };
};
type Group = Omit<RoleModeAllocation["groups"][number], "selectedOptionLines">;
type Ref = { groupId: string; lineIndex: number };
type Node = {
  oracleId: string;
  definitionId: string;
  locator: string;
  refs: Ref[];
  reason: string | null;
};
type Row = {
  oracleId: string;
  definitionId: string;
  locator: string;
  channel: string;
  modeId?: string;
  instructionLocators?: string[];
};
export const roleModeUseKey = (row: Row) =>
  hash([row.oracleId, row.definitionId, row.locator, row.channel, row.modeId ?? null]);
const normal = (text: string) =>
  text.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
function matchesPrintedBranch(statement: string, printed: string, optionNumber: number) {
  let body = normal(statement)
    .replace(/\s*\(cr [^()]+\)\.?$/, "")
    .trim();
  const number = /^mode (\d+)(?: \(if chosen\))?:\s*/.exec(body);
  if (number) {
    if (Number(number[1]) !== optionNumber) return false;
    body = body.slice(number[0].length);
  }
  const label = /^(.+?)(?: mode:| —)\s*/.exec(body);
  if (label) {
    const printedLabel = /^\s*•\s*(.+?)\s*—\s*/.exec(normal(printed));
    if (!printedLabel || label[1] !== printedLabel[1]) return false;
    body = body.slice(label[0].length);
  }
  return body.length > 0 && normal(printed).includes(body);
}

/** Uses exact printed modal blocks and bound origin lines. Semantic paraphrases
 * may not create a mode edge when an origin spans more than one printed branch. */
export function projectRoleModeConstraints(input: Input) {
  const groups: Group[] = [],
    nodes: Node[] = [];
  const facts = new Map(input.cardFacts.map((fact) => [fact.oracleId, fact]));
  for (const card of input.intrinsicCapabilities.cards) {
    const fact = facts.get(card.oracleId);
    if (!fact || hash(card.profile) !== card.profileHash)
      throw new Error("Role mode profile binding mismatch");
    for (const face of fact.faces) {
      const lines = [...face.abilityLines].sort((a, b) => a.lineIndex - b.lineIndex);
      for (let index = 0; index < lines.length; index++) {
        if (!/^\s*•/.test(lines[index].text)) continue;
        const header = lines[index - 1],
          options = [];
        while (index < lines.length && /^\s*•/.test(lines[index].text))
          options.push(lines[index++]);
        index--;
        if (!header) throw new Error("Modal source block has no bound header");
        const text = normal(header.text),
          conditionalExpansion = /\bif\b|\bunless\b|\bwhile\b/.test(text);
        const match =
          /\bchoose (one or more|one or both|any number|up to two|one|two|three)\b/.exec(text);
        const ordinaryHeader =
          /\bchoose (?:one or more|one or both|any number|up to two|one|two|three)\s*[—–-]\s*$/.test(
            text,
          );
        const conditionalExtra =
          /\bchoose one\.\s+if [^.]+, you may choose (?:both|two) instead\s*[—–.-]\s*$/.test(text);
        let minimum = 0,
          maximum = 0,
          unsupportedReason: string | null = null;
        if (
          !match ||
          (!ordinaryHeader && !conditionalExtra) ||
          /same mode|more than once|at random|opponent chooses/.test(text)
        )
          unsupportedReason = "unsupported-modal-choice";
        else {
          const phrase = match[1];
          minimum =
            phrase === "any number" || phrase === "up to two"
              ? 0
              : phrase === "two"
                ? 2
                : phrase === "three"
                  ? 3
                  : 1;
          maximum =
            phrase === "one or more" || phrase === "any number"
              ? options.length
              : phrase === "one or both" || phrase === "up to two"
                ? 2
                : minimum;
          // A conditional permission for extra modes never establishes its condition.
          if (conditionalExpansion && phrase !== "one")
            unsupportedReason = "conditional-modal-cardinality";
          if (maximum > options.length) {
            minimum = 0;
            maximum = 0;
            unsupportedReason = "incomplete-modal-options";
          }
        }
        const body = {
          oracleId: card.oracleId,
          faceIndex: face.faceIndex,
          headerEvidenceId: header.evidence.evidenceId,
          optionLines: options.map((line) => line.lineIndex),
          minimum,
          maximum,
          conditionalExpansion,
          unsupportedReason,
        };
        groups.push({ ...body, groupId: hash({ profileHash: card.profileHash, ...body }) });
      }
    }
    card.profile.abilities.forEach((ability, ai) => {
      const pointer = "/abilities/" + ai,
        binding = card.abilities.find((binding) => binding.pointer === pointer);
      if (
        !binding ||
        binding.key !== ability.abilityKey ||
        binding.definitionId !==
          "intrinsic:" +
            hash({
              semanticKey: card.semanticKey,
              profileHash: card.profileHash,
              key: binding.key,
              pointer,
            })
      )
        throw new Error("Role mode ability binding mismatch");
      const face = fact.faces.find((face) => face.faceIndex === ability.origin.faceIndex);
      if (
        !face ||
        ability.origin.lineIndexes.some(
          (index) => !face.abilityLines.some((line) => line.lineIndex === index),
        )
      ) {
        throw new Error("Role mode source face or line binding mismatch");
      }
      for (const [ii, instruction] of (ability.instructions ?? []).entries()) {
        const refs: Ref[] = [];
        let reason: string | null = null;
        for (const group of groups.filter(
          (group) =>
            group.oracleId === card.oracleId && group.faceIndex === ability.origin.faceIndex,
        )) {
          const possible = group.optionLines.filter((line) =>
            ability.origin.lineIndexes.includes(line),
          );
          if (!possible.length) continue;
          const matches =
            possible.length === 1
              ? possible
              : possible.filter((index) => {
                  const printed = face.abilityLines.find((line) => line.lineIndex === index)!;
                  const statement =
                    typeof instruction === "object" &&
                    instruction !== null &&
                    "statement" in instruction &&
                    typeof instruction.statement === "string"
                      ? instruction.statement
                      : "";
                  return matchesPrintedBranch(
                    statement,
                    printed.text,
                    group.optionLines.indexOf(index) + 1,
                  );
                });
          if (group.unsupportedReason) reason = group.unsupportedReason;
          else if (matches.length !== 1) reason = "ambiguous-modal-instruction";
          else refs.push({ groupId: group.groupId, lineIndex: matches[0] });
        }
        nodes.push({
          oracleId: card.oracleId,
          definitionId: binding.definitionId,
          locator: pointer + "/instructions/" + ii,
          refs,
          reason,
        });
      }
    });
  }
  return {
    basisHash: hash(input),
    groups: groups.sort((a, b) => a.groupId.localeCompare(b.groupId)),
    nodes,
  };
}
type Projection = ReturnType<typeof projectRoleModeConstraints>;

/** Deterministic structural allocation, not a play policy or a probability.
 * Unquantified rows remain explicit; the caller retains the complete source DTO. */
export function selectRoleModeBundle<T extends Row>(
  projection: Projection,
  rows: T[],
  valueOfBundle: (rows: T[]) => number,
) {
  const nodeByLocator = new Map(
    projection.nodes.map((node) => [node.oracleId + node.locator, node]),
  );
  const uses = rows.map((row) => {
    const anchor = nodeByLocator.get(row.oracleId + row.locator);
    if (!anchor || anchor.definitionId !== row.definitionId)
      throw new Error("Role mode contribution binding mismatch");
    const refs: Ref[] = [];
    let reason: string | null = null;
    for (const locator of new Set([row.locator, ...(row.instructionLocators ?? [])])) {
      const node = nodeByLocator.get(row.oracleId + locator);
      if (!node) throw new Error("Role mode instruction binding mismatch");
      if (node.reason) reason = node.reason;
      refs.push(...node.refs);
    }
    return { row, useKey: roleModeUseKey(row), refs, reason };
  });
  if (new Set(uses.map((use) => use.useKey)).size !== uses.length)
    throw new Error("Duplicate role mode contribution binding");
  const selectedKeys = new Set<string>(),
    choices = new Map<string, number[]>();
  const oracles = [
    ...new Set([
      ...uses.map((use) => use.row.oracleId),
      ...projection.groups.map((group) => group.oracleId),
    ]),
  ].sort();
  for (const oracleId of oracles) {
    const local = uses.filter((use) => use.row.oracleId === oracleId && !use.reason);
    const groups = projection.groups.filter(
      (group) => group.oracleId === oracleId && !group.unsupportedReason,
    );
    let bundles = 0,
      bestValue = -Infinity,
      bestSignature = "",
      bestKeys: string[] = [],
      bestChoice = new Map<string, number[]>();
    function visit(index: number, selected: Map<string, number[]>) {
      if (index === groups.length) {
        if (++bundles > ROLE_MODE_ALLOCATION_POLICY.maximumBundlesPerOracle)
          throw new Error("Role mode bundle budget exceeded");
        const eligible = local.filter((use) =>
          use.refs.every((ref) => selected.get(ref.groupId)?.includes(ref.lineIndex)),
        );
        const value = valueOfBundle(
          [...eligible].sort((a, b) => a.useKey.localeCompare(b.useKey)).map((use) => use.row),
        );
        if (!Number.isFinite(value) || value < 0) throw new Error("Invalid role bundle objective");
        const signature = JSON.stringify([...selected]);
        if (value > bestValue || (value === bestValue && signature < bestSignature)) {
          bestValue = value;
          bestSignature = signature;
          bestKeys = eligible.map((use) => use.useKey);
          bestChoice = new Map(selected);
        }
        return;
      }
      const group = groups[index];
      if (group.optionLines.length > ROLE_MODE_ALLOCATION_POLICY.maximumOptions)
        throw new Error("Role mode option budget exceeded");
      for (let mask = 0; mask < 2 ** group.optionLines.length; mask++) {
        const optionLines = group.optionLines.filter((_, bit) => mask & (2 ** bit));
        if (optionLines.length < group.minimum || optionLines.length > group.maximum) continue;
        selected.set(group.groupId, optionLines);
        visit(index + 1, selected);
      }
      selected.delete(group.groupId);
    }
    visit(0, new Map());
    for (const key of bestKeys) selectedKeys.add(key);
    for (const [group, lines] of bestChoice) choices.set(group, lines);
  }
  const receipt = roleModeAllocationSchema.parse({
    schemaVersion: "RoleModeAllocation@1",
    visibility: "internal",
    policyHash: hash(ROLE_MODE_ALLOCATION_POLICY),
    basisHash: projection.basisHash,
    contributionsHash: hash(
      [...rows].sort((a, b) => roleModeUseKey(a).localeCompare(roleModeUseKey(b))),
    ),
    scope: "single-use-structural-allocation",
    potentialUseKeys: uses.map((use) => use.useKey).sort(),
    selectedUseKeys: [...selectedKeys].sort(),
    inactiveUseKeys: uses
      .filter((use) => !use.reason && !selectedKeys.has(use.useKey))
      .map((use) => use.useKey)
      .sort(),
    unquantifiedUses: uses
      .filter((use) => use.reason)
      .map((use) => ({ useKey: use.useKey, oracleId: use.row.oracleId, reason: use.reason! }))
      .sort((a, b) => a.useKey.localeCompare(b.useKey)),
    groups: projection.groups.map((group) => ({
      ...group,
      selectedOptionLines: choices.get(group.groupId) ?? [],
    })),
  });
  return { contributions: rows.filter((row) => selectedKeys.has(roleModeUseKey(row))), receipt };
}

/** Coverage describes all potential uses, not just the scoring allocation.
 * Known inactive alternatives stay quantified; only unproven bindings change coverage. */
export function applyRoleModeCoverage(
  coverage: RoleUseCoverage,
  receipt: RoleModeAllocation,
  rows: Row[],
) {
  const byKey = new Map(rows.map((row) => [roleModeUseKey(row), row]));
  const reasons = new Map<string, Set<string>>();
  for (const unknown of receipt.unquantifiedUses) {
    const row = byKey.get(unknown.useKey);
    if (!row) throw new Error("Modal coverage has no source contribution");
    const modes = row.modeId
      ? new Set(
          ["interaction-mode", "protection-mode"].map(
            (kind) => "role-use:" + hash([kind, row.modeId]),
          ),
        )
      : null;
    const matches = coverage.uses.filter((use) =>
      modes
        ? modes.has(use.useId)
        : use.kind === "ordinary-role" &&
          use.oracleId === row.oracleId &&
          use.definitionId === row.definitionId &&
          use.locator === row.locator,
    );
    if (!matches.length) throw new Error("Modal use omitted from role coverage catalog");
    for (const use of matches) {
      const set = reasons.get(use.useId) ?? new Set<string>();
      set.add(unknown.reason);
      reasons.set(use.useId, set);
    }
  }
  const uses = coverage.uses.map((use) =>
    reasons.has(use.useId)
      ? {
          ...use,
          quantified: false,
          reasonCodes: [...new Set([...use.reasonCodes, ...reasons.get(use.useId)!])].sort(),
        }
      : use,
  );
  const quantifiedUseCount = uses.filter((use) => use.quantified).length;
  return roleUseCoverageSchema.parse({
    ...coverage,
    uses,
    quantifiedUseCount,
    unquantifiedUseCount: uses.length - quantifiedUseCount,
    quantificationCoverage: uses.length ? quantifiedUseCount / uses.length : 1,
  });
}
