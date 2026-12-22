import { describe, expect, it } from "vitest";
import fixture from "../__fixtures__/role-mislabel-fixture.json";
import { extractBasicStageV2 } from "../basic-v2";
import { buildRoleEvidence, classifyBoundEffect } from "../roles/role-evidence";

type Input = Parameters<typeof extractBasicStageV2>[0];
const cases = fixture.cases as unknown as Record<
  string,
  {
    source: { oracleId: string; profileHash: string; sha256: string; printingBinding: string };
    input: Input;
    referencePrinting: {
      id: string;
      oracleId: string;
      lang: string;
      setCode: string;
      collectorNumber: string;
      datasetVersion: string;
      datasetSha256: string;
      faces: Array<{
        faceIndex: number;
        name: string;
        oracleText: string | null;
        manaCost: string | null;
        typeLine: string;
      }>;
    };
  }
>;
function inspect(name: string) {
  const entry = cases[name];
  if (!entry) throw new Error("Missing explicit role source fixture: " + name);
  const stage = extractBasicStageV2(entry.input, "bound-hand-draw");
  return { entry, stage, evidence: buildRoleEvidence({ ...entry.input, ...stage }) };
}

describe("source-bound regressions for the owner-specified role mistakes", () => {
  it("covers every required Oracle with a different-name mechanism comparison", () => {
    expect(fixture.requirements).toHaveLength(13);
    expect(new Set(fixture.requirements.map((row) => row.oracleId)).size).toBe(13);
    const groups = [
      fixture.handActivationCases.map((row) => row.name),
      fixture.revealCases,
      fixture.deathDrawCases,
      ...fixture.mechanismPairs.map((row) => [row.first, row.second]),
    ];
    for (const row of fixture.requirements) {
      expect(
        groups.some(
          (group) =>
            group.includes(row.name) &&
            group.some(
              (name) => name !== row.name && cases[name]?.source.oracleId !== row.oracleId,
            ),
        ),
      ).toBe(true);
    }
  });
  it.each(fixture.requirements)(
    "binds $name's reference printing to the same Oracle and face text",
    ({ name, oracleId }) => {
      const entry = cases[name];
      expect(entry.source.printingBinding).toBe("verified-reference-printing-same-dataset");
      expect(entry.referencePrinting).toBeDefined();
      const printing = entry.referencePrinting;
      expect(printing.oracleId).toBe(oracleId);
      expect(printing.id).toMatch(/^[a-f0-9-]{36}$/);
      expect(printing.datasetSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(printing.datasetVersion).toBe(entry.input.snapshot.cardDataVersion);
      expect(printing.lang).toBe("en");
      expect(printing.setCode.length).toBeGreaterThan(0);
      expect(printing.collectorNumber.length).toBeGreaterThan(0);
      for (const face of entry.input.cardFacts[0].faces) {
        expect(
          printing.faces.find((candidate) => candidate.faceIndex === face.faceIndex),
        ).toMatchObject({
          name: face.name,
          oracleText: face.oracleText,
          manaCost: face.manaCost,
          typeLine: face.typeLine,
        });
      }
    },
  );
  it.each(fixture.requirements)(
    "keeps $name bound to its Oracle, face, ability and fine-role exclusions",
    ({ name, oracleId, present, absent }) => {
      const { entry, stage, evidence } = inspect(name);
      expect(entry.source.oracleId).toBe(oracleId);
      expect(entry.input.cardFacts.map((card) => card.oracleId)).toEqual([oracleId]);
      const card = entry.input.intrinsicCapabilities.cards[0];
      expect(card.oracleId).toBe(oracleId);
      expect(card.profileHash).toBe(entry.source.profileHash);
      const roles = stage.capabilityFeatures
        .fineRoles!.filter((row) => row.oracleId === oracleId)
        .map((row) => row.fineRole);
      for (const role of present) expect(roles).toContain(role);
      for (const role of absent) expect(roles).not.toContain(role);
      for (const row of [
        ...evidence.roles,
        ...evidence.additionalRoleFacts,
        ...evidence.drawAccessModes,
      ]) {
        expect(row.oracleId).toBe(oracleId);
        const binding = card.abilities.find((ability) => ability.definitionId === row.definitionId);
        expect(binding).toBeDefined();
        expect(row.locator.startsWith(binding!.pointer + "/instructions/")).toBe(true);
        const ability = card.profile.abilities[Number(binding!.pointer.split("/")[2])];
        expect(row.faceIndex).toBe(ability.origin.faceIndex);
        const face = entry.input.cardFacts[0].faces.find(
          (face) => face.faceIndex === row.faceIndex,
        )!;
        const evidenceIds = new Set(face.abilityLines.map((line) => line.evidence.evidenceId));
        expect(row.evidenceIds.length).toBeGreaterThan(0);
        expect(row.evidenceIds.every((id) => evidenceIds.has(id))).toBe(true);
      }
    },
  );

  it.each(fixture.handActivationCases)(
    "uses $name's actual hand activation instead of its printed mana value",
    ({ name, mana, life, turn }) => {
      const { stage, evidence } = inspect(name);
      expect(evidence.roles.find((row) => row.handDrawMode)?.handDrawMode).toMatchObject({
        activationMana: mana,
        lifePaid: life,
        cardsSpent: 1,
        cardsToHand: 1,
        netCards: 0,
      });
      expect(stage.earlyDrawInputs).toEqual([
        expect.objectContaining({ activationMana: mana, readyTurn: turn }),
      ]);
      expect(evidence.drawAccessModes.find((row) => row.operation === "draw")).toMatchObject({
        firstResolutionHandNet: 0,
        leavesPermanent: false,
      });
    },
  );

  it.each(fixture.mechanismPairs)(
    "recognizes $first / $second from their own bound instructions",
    ({ first, second, effect }) => {
      const a = inspect(first),
        b = inspect(second);
      expect(a.entry.source.oracleId).not.toBe(b.entry.source.oracleId);
      for (const result of [a, b])
        expect(result.evidence.additionalRoleFacts.map((row) => row.effect)).toContain(effect);
    },
  );

  it("does not turn library-to-battlefield reveal effects into drawing cards", () => {
    for (const name of fixture.revealCases) {
      const { entry, evidence } = inspect(name);
      expect(
        entry.input.intrinsicCapabilities.cards[0].profile.abilities.some(
          (ability) =>
            "instructions" in ability &&
            ability.instructions.some(
              (instruction) => "operation" in instruction && instruction.operation === "move-zone",
            ),
        ),
      ).toBe(true);
      expect(evidence.roles.some((row) => row.operation === "draw")).toBe(false);
      expect(evidence.drawAccessModes.some((row) => row.operation === "draw")).toBe(false);
    }
  });
  it("keeps death-triggered draw attached to its own ability", () => {
    for (const name of fixture.deathDrawCases) {
      const { entry, evidence } = inspect(name);
      const draws = evidence.roles.filter((row) => row.operation === "draw");
      expect(draws.length).toBeGreaterThan(0);
      for (const draw of draws) {
        const binding = entry.input.intrinsicCapabilities.cards[0].abilities.find(
          (row) => row.definitionId === draw.definitionId,
        )!;
        const ability =
          entry.input.intrinsicCapabilities.cards[0].profile.abilities[
            Number(binding.pointer.split("/")[2])
          ];
        expect(ability.kind).toBe("triggered");
        expect(
          "events" in ability &&
            ability.events.some((event) =>
              /\bdies?\b|battlefield.*graveyard/i.test(event.statement),
            ),
        ).toBe(true);
        expect(draw.roleUseFactors.eventRefs.length).toBeGreaterThan(0);
        expect(
          draw.roleUseFactors.eventRefs.every((pointer) =>
            pointer.startsWith(binding.pointer + "/events/"),
          ),
        ).toBe(true);
        expect(draw.roleUseFactors.limit).toEqual("limit" in ability ? ability.limit : null);
      }
    }
  });
  it.each(["fact", "profile", "binding"])(
    "rejects a forged %s identity before role classification",
    (kind) => {
      const input = structuredClone(cases[fixture.forgerySource].input);
      if (kind === "fact") input.cardFacts[0].faces[0].oracleText = "Draw seven cards.";
      if (kind === "profile") input.intrinsicCapabilities.cards[0].profileHash = "0".repeat(64);
      if (kind === "binding")
        input.intrinsicCapabilities.cards[0].abilities[0].pointer = "/abilities/999";
      expect(() => extractBasicStageV2(input, "bound-hand-draw")).toThrow();
    },
  );
  it("does not borrow a stack source, battlefield target or copy's new targets for stack interaction", () => {
    const object = (zone: string, selection: string) => ({
      kind: "objects",
      location: { kind: "zone", zone },
      selection,
    });
    expect(
      classifyBoundEffect(
        "move-zone",
        [object("stack", "source")],
        "Put this spell on top of its owner's library.",
      ),
    ).toBeNull();
    expect(
      classifyBoundEffect(
        "move-zone",
        [object("battlefield", "target")],
        "Return target creature to its owner's hand.",
      ),
    ).toBeNull();
    expect(
      classifyBoundEffect(
        "choice",
        [object("stack", "target")],
        "You may choose new targets for the copy.",
      ),
    ).toBeNull();
    expect(
      classifyBoundEffect(
        "activation-restriction",
        [object("battlefield", "source")],
        "Activated abilities of this creature can't be activated.",
      ),
    ).toBeNull();
  });
  it("preserves unrestricted versus type-restricted stack coverage independently of mana cost", () => {
    const scope = (name: string) => {
      const { evidence } = inspect(name);
      const effect = evidence.additionalRoleFacts.find(
        (row) => row.effect === "stack-displacement",
      )!;
      return evidence.contributions.find(
        (row) =>
          row.channel === "counterspell" &&
          row.definitionId === effect.definitionId &&
          row.locator === effect.locator,
      )!.factors.scope;
    };
    expect(scope(fixture.stackScopeContrast.broad)).toBeGreaterThan(
      scope(fixture.stackScopeContrast.narrow)!,
    );
  });
  it("keeps evasion separate from quantified protection and action locks", () => {
    const pair = fixture.mechanismPairs.find((row) => row.effect === "evasion")!;
    for (const name of [pair.first, pair.second]) {
      expect(
        inspect(name).evidence.contributions.filter(
          (row) => row.channel === "protection" || row.channel === "stax",
        ),
      ).toEqual([]);
    }
  });
  it("records stack displacement as movement rather than a counter operation", () => {
    for (const name of [fixture.stackScopeContrast.broad, fixture.stackScopeContrast.narrow]) {
      const { evidence } = inspect(name);
      const effect = evidence.additionalRoleFacts.find(
        (row) => row.effect === "stack-displacement",
      )!;
      expect(effect.operation).toBe("move-zone");
      expect(
        evidence.roles
          .filter(
            (row) => row.definitionId === effect.definitionId && row.locator === effect.locator,
          )
          .every((row) => row.operation === "move-zone"),
      ).toBe(true);
    }
  });
});
