import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import {
  capabilityProjectionRules,
  capabilityProjectionVersion,
} from "@/modules/data-foundation/semantics/capability-projection";
import { basicAnalysisHandoffInputSchema } from "../contracts";
import { classifyRole, deriveBasicCapabilityFeatures } from "../capability-features";

const fixtures = {
  enduring: "anikthea-target-timing-20261104/basic-evidence.json",
  keene: "nine-fingers-keene-20261105/basic-evidence-20261107-v2.json",
} as const;

function frozen(caseName: keyof typeof fixtures) {
  const directory = ".runtime/analysis-v2/";
  const packet = JSON.parse(readFileSync(directory + fixtures[caseName], "utf8"));
  const handoff = basicAnalysisHandoffInputSchema.parse(packet.handoff);
  const { projection, projectionHash } = JSON.parse(
    readFileSync(directory + `capability-projection-20261112/${caseName}-final.json`, "utf8"),
  );
  const selection = {
    schemaVersion: "BasicCapabilitySelection@1" as const,
    projectionVersion: capabilityProjectionVersion,
    ruleSourceSha256: capabilityProjectionRules.sha256,
    evidence: { path: "frozen-projection.json", sha256: "a".repeat(64) },
    projectionHash,
    cardsHash: hash(projection.cards),
    snapshotHash: projection.snapshotHash,
    semanticSelection: projection.semanticSelection,
  };
  return { handoff, selection };
}

describe("basic role policy", () => {
  it("keeps self sacrifice apart from an effect that forces opponents to sacrifice", () => {
    expect(classifyRole("sacrifice", "controller", [])).toEqual([]);
    expect(classifyRole("sacrifice", "opponent", [])).toEqual(["interaction"]);
    expect(classifyRole("destroy", "any", [])).toEqual(["interaction"]);
  });

  it("requires a known origin for recursion and keeps a targeted bounce separate", () => {
    expect(classifyRole("move-zone", "controller", ["graveyard"], "hand")).toEqual([
      "tutor-recursion",
    ]);
    expect(classifyRole("move-zone", "controller", ["graveyard"], "exile")).toEqual([]);
    expect(classifyRole("move-zone", "controller", ["hand"])).toEqual([]);
    expect(classifyRole("move-zone", "opponent", ["stack", "battlefield"])).toEqual([
      "interaction",
    ]);
  });

  it.each(["draw", "search", "add-mana"])(
    "excludes opponent-only %s from controller benefit roles",
    (operation) => {
      expect(classifyRole(operation, "opponent", [])).toEqual([]);
    },
  );
});

describe.runIf(process.env.POX_FROZEN_CAPABILITY_TESTS === "1")(
  "frozen module one features",
  () => {
    it("binds both Sink faces to one physical card and preserves conditional Gate production", () => {
      const { handoff, selection } = frozen("keene");
      const result = deriveBasicCapabilityFeatures(handoff, selection);
      const find = (name: string) => handoff.cardFacts.find((fact) => fact.name === name)!.oracleId;
      const sink = find("Sink into Stupor // Soporific Springs");
      const gond = find("Gond Gate");
      expect(result.costOptions.filter((option) => option.oracleId === sink)).toMatchObject([
        { kind: "cast", faceIndex: 0, manaCost: "{1}{U}{U}", quantity: 1, exclusivityGroup: sink },
        { kind: "play-land", faceIndex: 1, quantity: 1, exclusivityGroup: sink },
      ]);
      expect(result.manaSources.filter((source) => source.oracleId === sink)).toMatchObject([
        {
          faceIndex: 1,
          quantity: 1,
          entry: { kind: "entry-replacement", result: "tapped-if-declined" },
          production: { kind: "fixed", mana: { U: 1 } },
        },
      ]);
      expect(result.manaSources.filter((source) => source.oracleId === gond)).toMatchObject([
        { production: { kind: "fixed", mana: { C: 1 } } },
        {
          production: { kind: "queried-land-colors", queryKey: "q0" },
          conditions: { sourceObjectQueries: ["q0"] },
        },
      ]);
      expect(
        result.roles
          .filter((role) => role.oracleId === sink)
          .map(({ role, faceIndex }) => [role, faceIndex]),
      ).toEqual([
        ["interaction", 0],
        ["mana-acceleration", 1],
      ]);
    });

    it("retains the mana symbols and life alternative, and distinguishes cycling from a repeatable ability", () => {
      const { handoff, selection } = frozen("enduring");
      const result = deriveBasicCapabilityFeatures(handoff, selection);
      const find = (name: string) => handoff.cardFacts.find((fact) => fact.name === name)!.oracleId;
      const demon = find("Demon of Fate's Design");
      const castOut = find("Cast Out");
      expect(result.costOptions).toContainEqual(
        expect.objectContaining({ kind: "cast", oracleId: demon, manaCost: "{4}{B}{B}" }),
      );
      expect(result.costAlternatives).toContainEqual(
        expect.objectContaining({
          oracleId: demon,
          kind: "alternative-cast-cost",
          cost: { kind: "life", amount: "spell-mana-value" },
          limitScope: "source-object",
        }),
      );
      expect(result.roles.filter((role) => role.oracleId === castOut)).toMatchObject([
        { role: "interaction", pattern: "per-trigger" },
        { role: "draw-selection", pattern: "consumes-source", subject: "controller" },
      ]);
      expect(result.roleTotals.every((total) => total.entities <= 100)).toBe(true);
    });

    it("separates the mana recipient from an opponent-land query and exposes the activation window", () => {
      const { handoff, selection } = frozen("enduring");
      const result = deriveBasicCapabilityFeatures(handoff, selection);
      const find = (name: string) => handoff.cardFacts.find((fact) => fact.name === name)!.oracleId;
      const orchard = find("Exotic Orchard");
      const ritual = find("Culling Ritual");
      expect(
        result.roles.find((role) => role.oracleId === orchard && role.operation === "add-mana"),
      ).toMatchObject({ subject: "controller" });
      expect(
        result.roles.find((role) => role.oracleId === ritual && role.operation === "add-mana"),
      ).toMatchObject({ subject: "controller", pattern: "per-cast" });
      expect(result.manaSources.find((source) => source.oracleId === orchard)).toMatchObject({
        sourceKind: "land",
        resolution: "mana-ability",
        activationTiming: "mana-ability-windows",
        conditions: { sourceObjectQueries: ["q0"] },
      });
      expect(result.manaSources.find((source) => source.oracleId === ritual)).toMatchObject({
        sourceKind: "nonpermanent",
        pattern: "per-cast",
        activationTiming: null,
      });
    });

    it("rejects a wrong snapshot or capability projection before returning features", () => {
      const { handoff, selection } = frozen("enduring");
      expect(() =>
        deriveBasicCapabilityFeatures(handoff, { ...selection, snapshotHash: "b".repeat(64) }),
      ).toThrow(/snapshot/i);
      expect(() =>
        deriveBasicCapabilityFeatures(handoff, { ...selection, cardsHash: "b".repeat(64) }),
      ).toThrow(/projection/i);
    });

    it("keeps target-controller search conditional and excludes it from confirmed totals", () => {
      const { handoff, selection } = frozen("enduring");
      const result = deriveBasicCapabilityFeatures(handoff, selection);
      const oracle = (name: string) =>
        handoff.cardFacts.find((card) => card.name === name)!.oracleId;
      expect(
        result.roles.find(
          (role) => role.oracleId === oracle("Path to Exile") && role.operation === "search",
        ),
      ).toMatchObject({
        role: "tutor-recursion",
        status: "conditional",
        recipientCondition: { kind: "controls-effect-target", queryKey: "q0" },
      });
      expect(
        result.roles.find(
          (role) => role.oracleId === oracle("Kodama's Reach") && role.role === "tutor-recursion",
        ),
      ).toMatchObject({ status: "confirmed" });
      const confirmed = result.roles.filter(
        (role) => role.role === "tutor-recursion" && role.status === "confirmed",
      );
      const unique = new Map(confirmed.map((role) => [role.oracleId, role.quantity]));
      expect(unique.has(oracle("Path to Exile"))).toBe(false);
      expect(result.roleTotals.find((total) => total.role === "tutor-recursion")?.entities).toBe(
        [...unique.values()].reduce((sum, quantity) => sum + quantity, 0),
      );
    });

    it("excludes Trophy's opponent search and a Gate search's dependent reveal", () => {
      const { handoff, selection } = frozen("keene");
      const result = deriveBasicCapabilityFeatures(handoff, selection);
      const oracle = (name: string) =>
        handoff.cardFacts.find((card) => card.name === name)!.oracleId;
      expect(
        result.roles
          .filter((role) => role.oracleId === oracle("Assassin's Trophy"))
          .map((role) => role.role),
      ).toEqual(["interaction"]);
      expect(result.coverage).toContainEqual(
        expect.objectContaining({
          oracleId: oracle("Assassin's Trophy"),
          reason: "opponent-beneficiary",
          queryKeys: ["q0", "q1"],
        }),
      );
      expect(
        result.roles
          .filter((role) => role.oracleId === oracle("Gatecreeper Vine"))
          .map(({ role, status }) => [role, status]),
      ).toEqual([["tutor-recursion", "confirmed"]]);
    });

    it("keeps friend-only searches conditional and leaves evasion outside the interaction role", () => {
      const { handoff, selection } = frozen("keene");
      const result = deriveBasicCapabilityFeatures(handoff, selection);
      const oracle = (name: string) =>
        handoff.cardFacts.find((card) => card.name === name)!.oracleId;
      expect(
        result.roles.find(
          (role) => role.oracleId === oracle("Pir's Whim") && role.operation === "search",
        ),
      ).toMatchObject({
        status: "conditional",
        recipientCondition: { kind: "friend-designation", queryKey: "q1" },
      });
      expect(
        result.roles.some(
          (role) =>
            role.oracleId === oracle("Sandman, Shifting Scoundrel") &&
            role.operation === "blocking-restriction",
        ),
      ).toBe(false);
    });
  },
);
