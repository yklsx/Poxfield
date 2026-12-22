import { describe, expect, it } from "vitest";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  projectRoleModeConstraints,
  selectRoleModeBundle,
  applyRoleModeCoverage,
} from "../roles/role-mode-allocation";

function source(
  header = "Choose one —",
  options = ["Destroy target artifact.", "Draw a card.", "Gain 3 life."],
) {
  const lines = [header, ...options.map((text) => "• " + text)];
  const profile = {
    abilities: lines.map((text, index) => ({
      abilityKey: "a" + index,
      kind: "spell",
      origin: { faceIndex: 0, lineIndexes: [index] },
      instructions: [
        {
          operation: index ? "synthetic-effect" : "choice",
          statement: index ? options[index - 1] : text,
        },
      ],
    })),
  };
  const profileHash = hash(profile),
    semanticKey = hash("synthetic-only");
  return {
    cardFacts: [
      {
        oracleId: "synthetic-oracle",
        faces: [
          {
            faceIndex: 0,
            abilityLines: lines.map((text, lineIndex) => ({
              text,
              lineIndex,
              evidence: { evidenceId: "line-" + lineIndex },
            })),
          },
        ],
      },
    ],
    intrinsicCapabilities: {
      cards: [
        {
          oracleId: "synthetic-oracle",
          profile,
          profileHash,
          semanticKey,
          abilities: profile.abilities.map((ability, index) => {
            const pointer = "/abilities/" + index,
              key = ability.abilityKey;
            return {
              key,
              pointer,
              definitionId: "intrinsic:" + hash({ semanticKey, profileHash, key, pointer }),
            };
          }),
        },
      ],
    },
  };
}
function rows(input: ReturnType<typeof source>) {
  return input.intrinsicCapabilities.cards[0].abilities.slice(1).map((binding, index) => ({
    oracleId: "synthetic-oracle",
    definitionId: binding.definitionId,
    locator: binding.pointer + "/instructions/0",
    channel: ["spot-removal", "resource-access", "protection"][index],
    evidenceIds: ["line-" + (index + 1)],
    baseEffectiveness: index + 1,
  }));
}
const value = (selected: ReturnType<typeof rows>) =>
  selected.reduce((sum, row) => sum + row.baseEffectiveness, 0);

describe("source-bound modal role bundles", () => {
  it("selects one legal mode across different channels and retains all potential uses", () => {
    const input = source(),
      contributions = rows(input),
      before = hash([input, contributions]);
    const result = selectRoleModeBundle(projectRoleModeConstraints(input), contributions, value);
    expect(result.contributions).toEqual([contributions[2]]);
    expect(result.receipt.potentialUseKeys).toHaveLength(3);
    expect(result.receipt.inactiveUseKeys).toHaveLength(2);
    expect(result.receipt.unquantifiedUses).toEqual([]);
    expect(hash([input, contributions])).toBe(before);
  });
  it.each([
    ["Choose two —", 2],
    ["Choose one or more —", 3],
    ["Choose one or both —", 2],
  ] as const)("retains the permitted combination for %s", (header, expected) => {
    const input = source(
      header,
      header.includes("both") ? ["Draw a card.", "Gain 3 life."] : undefined,
    );
    expect(
      selectRoleModeBundle(projectRoleModeConstraints(input), rows(input), value).contributions,
    ).toHaveLength(expected);
  });
  it("does not infer battlefield commander conditions from command-zone access", () => {
    const input = source(
      "Choose one. If you control a commander as you cast this spell, you may choose both instead —",
      ["Destroy target artifact.", "Draw a card."],
    );
    const projection = projectRoleModeConstraints(input);
    expect(projection.groups[0].conditionalExpansion).toBe(true);
    expect(selectRoleModeBundle(projection, rows(input), value).contributions).toHaveLength(1);
  });
  it("accepts a conditional extra-choice header ending in a period while retaining its base limit", () => {
    const input = source(
      "Choose one. If you control a commander as you cast this spell, you may choose both instead.",
      ["Destroy target artifact.", "Draw a card."],
    );
    const result = selectRoleModeBundle(projectRoleModeConstraints(input), rows(input), value);
    expect(result.contributions).toHaveLength(1);
    expect(result.receipt.unquantifiedUses).toEqual([]);
  });
  it("checks explicit mode-number annotations against the printed branch body", () => {
    const input = source(),
      ability = input.intrinsicCapabilities.cards[0].profile.abilities[1];
    ability.origin.lineIndexes = [0, 1, 2, 3];
    ability.instructions[0].statement = "Mode 1 (if chosen): Destroy target artifact. (CR 700.2a)";
    rebind(input);
    const valid = selectRoleModeBundle(projectRoleModeConstraints(input), rows(input), value);
    expect(valid.receipt.unquantifiedUses).toEqual([]);
    ability.instructions[0].statement = "Mode 2: Destroy target artifact.";
    rebind(input);
    expect(
      selectRoleModeBundle(projectRoleModeConstraints(input), rows(input), value).receipt
        .unquantifiedUses,
    ).toHaveLength(1);
  });
  it("binds named-mode annotations only after checking both label and printed effect text", () => {
    const input = source("Choose one —", [
      "Alpha — Discard two cards, then draw two cards.",
      "Beta — Draw two cards.",
    ]);
    const ability = input.intrinsicCapabilities.cards[0].profile.abilities[1];
    ability.origin.lineIndexes = [0, 1, 2];
    ability.instructions[0].statement = "Alpha mode: Then draw two cards.";
    rebind(input);
    expect(
      selectRoleModeBundle(projectRoleModeConstraints(input), rows(input), value).receipt
        .unquantifiedUses,
    ).toEqual([]);
    ability.instructions[0].statement = "Gamma mode: Then draw two cards.";
    rebind(input);
    expect(
      selectRoleModeBundle(projectRoleModeConstraints(input), rows(input), value).receipt
        .unquantifiedUses,
    ).toHaveLength(1);
  });
  it("allows multiple independent benefits inside the same chosen mode", () => {
    const input = source(),
      contributions = rows(input);
    contributions.push({ ...contributions[2], channel: "hand-replenishment" });
    const result = selectRoleModeBundle(projectRoleModeConstraints(input), contributions, value);
    expect(result.contributions).toEqual(contributions.slice(2));
  });
  it("keeps unrelated nonmodal abilities alongside the chosen spell mode", () => {
    const input = source(),
      card = input.intrinsicCapabilities.cards[0];
    // One already bound branch is outside the modal block and uses another source line.
    input.cardFacts[0].faces[0].abilityLines.push({
      text: "Unrelated ability.",
      lineIndex: 4,
      evidence: { evidenceId: "line-4" },
    });
    card.profile.abilities[3].origin.lineIndexes = [4];
    rebind(input);
    const contributions = rows(input),
      result = selectRoleModeBundle(projectRoleModeConstraints(input), contributions, value);
    expect(result.contributions).toEqual([contributions[1], contributions[2]]);
  });
  it("rejects mutated profiles and foreign ability definitions", () => {
    const input = source();
    input.intrinsicCapabilities.cards[0].profile.abilities[1].origin.faceIndex = 1;
    expect(() => projectRoleModeConstraints(input)).toThrow(/profile|binding/i);
    const bound = source(),
      contributions = rows(bound);
    contributions[0].definitionId = "foreign";
    expect(() =>
      selectRoleModeBundle(projectRoleModeConstraints(bound), contributions, value),
    ).toThrow(/binding/i);
  });
  it("keeps ambiguous per-instruction mode ownership unquantified", () => {
    const input = source(),
      card = input.intrinsicCapabilities.cards[0];
    card.profile.abilities[1].origin.lineIndexes = [1, 2];
    card.profile.abilities[1].instructions[0].statement =
      "A paraphrase without a unique printed branch.";
    rebind(input);
    const result = selectRoleModeBundle(projectRoleModeConstraints(input), rows(input), value);
    expect(result.receipt.unquantifiedUses).toHaveLength(1);
    expect(result.receipt.unquantifiedUses[0].reason).toBe("ambiguous-modal-instruction");
  });
  it("binds a multi-instruction contribution to every required selected branch", () => {
    const input = source("Choose two —"),
      contributions = rows(input);
    const combined = {
      ...contributions[0],
      baseEffectiveness: 100,
      instructionLocators: [contributions[0].locator, contributions[1].locator],
    };
    const result = selectRoleModeBundle(
      projectRoleModeConstraints(input),
      [combined, contributions[2]],
      value,
    );
    expect(result.contributions).toEqual([combined]);
  });
  it("preserves unknown repeated-mode grammar as a coverage boundary", () => {
    const input = source("Choose two. You may choose the same mode more than once —");
    const result = selectRoleModeBundle(projectRoleModeConstraints(input), rows(input), value);
    expect(result.contributions).toEqual([]);
    expect(result.receipt.unquantifiedUses).toHaveLength(3);
  });
  it("propagates unknown source binding into coverage without classifying inactive alternatives as unknown", () => {
    const input = source("Choose two. You may choose the same mode more than once —"),
      contributions = rows(input);
    const result = selectRoleModeBundle(projectRoleModeConstraints(input), contributions, value);
    const coverage = {
      schemaVersion: "RoleUseCoverage@1" as const,
      visibility: "internal" as const,
      expectedUseCount: 3,
      quantifiedUseCount: 3,
      unquantifiedUseCount: 0,
      quantificationCoverage: 1,
      uses: contributions.map((row, index) => ({
        oracleId: row.oracleId,
        definitionId: row.definitionId,
        locator: row.locator,
        evidenceIds: row.evidenceIds,
        useId: "synthetic-use-" + index,
        kind: "ordinary-role" as const,
        quantified: true,
        reasonCodes: [] as string[],
      })),
    };
    const next = applyRoleModeCoverage(coverage, result.receipt, contributions);
    expect(next.quantifiedUseCount).toBe(0);
    expect(next.unquantifiedUseCount).toBe(3);
    expect(coverage.quantifiedUseCount).toBe(3);
  });
  it.each(["Choose one that hasn't been chosen —", "Choose one or two —"])(
    "does not truncate unsupported header grammar: %s",
    (header) => {
      const input = source(header),
        result = selectRoleModeBundle(projectRoleModeConstraints(input), rows(input), value);
      expect(result.contributions).toEqual([]);
      expect(result.receipt.unquantifiedUses).toHaveLength(3);
    },
  );
  it("is invariant to contribution order and card names", () => {
    const input = source(),
      contributions = rows(input),
      projection = projectRoleModeConstraints(input);
    const forward = selectRoleModeBundle(projection, contributions, value);
    const reverse = selectRoleModeBundle(projection, [...contributions].reverse(), value);
    expect(reverse.receipt).toEqual(forward.receipt);
  });
  it("fails explicitly when legal bundle enumeration exceeds its declared budget", () => {
    const input = source(
      "Choose one or more —",
      Array.from({ length: 13 }, (_, index) => "Effect " + index + "."),
    );
    expect(() =>
      selectRoleModeBundle(projectRoleModeConstraints(input), rows(input), value),
    ).toThrow(/budget/i);
  });
});

function rebind(input: ReturnType<typeof source>) {
  const card = input.intrinsicCapabilities.cards[0];
  card.profileHash = hash(card.profile);
  for (const binding of card.abilities)
    binding.definitionId =
      "intrinsic:" +
      hash({
        semanticKey: card.semanticKey,
        profileHash: card.profileHash,
        key: binding.key,
        pointer: binding.pointer,
      });
}
