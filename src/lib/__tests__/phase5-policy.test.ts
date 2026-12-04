import { describe, expect, it } from "vitest";
import {
  COMMANDER_BRACKET_POLICY_SNAPSHOT,
  hashPolicySourceDocument,
  loadCommanderBracketPolicySnapshot,
} from "@/lib/workflow/phase5-policy";

describe("fixed Commander Bracket policy snapshot", () => {
  it("loads a manually updated repository snapshot without network access", () => {
    const snapshot = loadCommanderBracketPolicySnapshot();

    expect(snapshot).toEqual(COMMANDER_BRACKET_POLICY_SNAPSHOT);
    expect(snapshot.updateMode).toBe("manual-only");
    expect(snapshot.brackets.map(({ bracket }) => bracket)).toEqual([1, 2, 3, 4, 5]);
    expect(snapshot.gameChangers).toContain("Farewell");
    expect(snapshot.gameChangers).toContain("Biorhythm");
    expect(snapshot.sourceDocument).toBe("config/policies/COMMANDER_BRACKETS_2026-02-09.md");
    expect(snapshot.sourceDocumentSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("preserves the current Game Changer and barometer limits", () => {
    const snapshot = loadCommanderBracketPolicySnapshot();
    const bracket3 = snapshot.brackets.find(({ bracket }) => bracket === 3);
    const bracket4 = snapshot.brackets.find(({ bracket }) => bracket === 4);

    expect(bracket3).toMatchObject({
      gameChangers: "up-to-three",
      twoCardCombos: "no-early-game-ending",
      extraTurns: "no-chaining",
      massLandDenial: "excluded",
    });
    expect(bracket4).toMatchObject({
      gameChangers: "unlimited",
      twoCardCombos: "unrestricted",
      extraTurns: "unrestricted",
      massLandDenial: "unrestricted",
    });
  });

  it("keeps the exported policy snapshot deeply immutable", () => {
    expect(Object.isFrozen(COMMANDER_BRACKET_POLICY_SNAPSHOT)).toBe(true);
    expect(Object.isFrozen(COMMANDER_BRACKET_POLICY_SNAPSHOT.brackets)).toBe(true);
    expect(Object.isFrozen(COMMANDER_BRACKET_POLICY_SNAPSHOT.brackets[0])).toBe(true);
    expect(Object.isFrozen(COMMANDER_BRACKET_POLICY_SNAPSHOT.gameChangers)).toBe(true);
  });

  it("uses a line-ending-stable source document hash", () => {
    expect(hashPolicySourceDocument("line one\nline two\n")).toBe(
      hashPolicySourceDocument("line one\r\nline two\r\n"),
    );
  });
});
