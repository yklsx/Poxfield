import { describe, expect, it } from "vitest";
import { parseDeckInput } from "@/modules/deck-management/import/deck-input";
import fs from "node:fs";
import path from "node:path";
import { createImportedDeck } from "@/modules/deck-management/deck-store";

describe("declared export profiles", () => {
  it.each([
    [
      "moxfield-plain",
      "moxfield-plain-frodo-sam.txt",
      ["Frodo, Adventurous Hobbit", "Sam, Loyal Attendant"],
    ],
    ["mtgch-english", "mtgch-kraum-tymna.txt", ["Kraum, Ludevic's Opus", "Tymna the Weaver"]],
    ["mtgso-text", "mtgso-sefris.txt", ["Sefris of the Hidden Ways"]],
  ] as const)(
    "reads the owner-supplied %s command-zone block automatically",
    (profile, file, commanders) => {
      const raw = fs.readFileSync(
        path.join(process.cwd(), "src/lib/__tests__/fixtures", file),
        "utf8",
      );
      const result = parseDeckInput(raw, { profile });
      expect(result.issues).toEqual([]);
      expect(result.zones.commanders.map((entry) => entry.name)).toEqual(commanders);
      expect(result.zones.mainboard.reduce((sum, entry) => sum + entry.quantity, 0)).toBe(
        100 - commanders.length,
      );
      expect(result.exportProfile?.commanderCount).toBe(commanders.length);
    },
  );
  it("requires a real block separator and one or two singleton commanders", () => {
    for (const raw of [
      "1 Sol Ring\n1 Sam, Loyal Attendant",
      "1 Sol Ring\n\n2 Sam, Loyal Attendant",
      "1 Sol Ring\n\n1 A\n1 B\n1 C",
      "1 Sol Ring\n\n1 Forest\n\n1 Sam, Loyal Attendant",
    ]) {
      expect(parseDeckInput(raw, { profile: "moxfield-plain" }).issues.length).toBeGreaterThan(0);
    }
  });
  it("imports the complete owner-supplied 100-card export with source rule provenance", () => {
    const input = parseDeckInput(
      fs.readFileSync(
        path.join(process.cwd(), "src/lib/__tests__/fixtures/moxfield-nine-fingers.txt"),
        "utf8",
      ),
      { profile: "moxfield-copy" },
    );
    expect(input.issues).toEqual([]);
    const deck = createImportedDeck(input);
    expect(deck.commanders[0].name).toBe("Nine-Fingers Keene");
    expect(deck.mainboard.reduce((sum, entry) => sum + entry.quantity, 0)).toBe(99);
    expect(
      [...deck.commanders, ...deck.mainboard].every(
        (entry) => entry.setCode && entry.collectorNumber,
      ),
    ).toBe(true);
    expect(deck.importSource?.exportProfile?.version).toBe("deck-export-profiles@1");
  });
  const sample =
    "1 Nine-Fingers Keene (CLB) 435\n1 Abrupt Decay (OTP) 34\n1 Amphibian Downpour (MH3) 449\n2 Forest (UNF) 239\n1 Sink into Stupor / Soporific Springs (MH3) 241";
  it("reads the owner-provided Moxfield commander-first export and preserves exact printings", () => {
    const result = parseDeckInput(sample, { profile: "moxfield-copy" });
    expect(result.issues).toEqual([]);
    expect(result.zones.commanders).toEqual([
      { name: "Nine-Fingers Keene", quantity: 1, setCode: "clb", collectorNumber: "435" },
    ]);
    expect(result.zones.mainboard[0]).toMatchObject({
      name: "Abrupt Decay",
      setCode: "otp",
      collectorNumber: "34",
    });
    expect(result.zones.mainboard.at(-1)?.name).toBe("Sink into Stupor // Soporific Springs");
    expect(result.exportProfile).toMatchObject({
      id: "moxfield-copy",
      version: "deck-export-profiles@1",
      commanderCount: 1,
    });
    expect(result.warnings.some((value) => /No commander/.test(value))).toBe(false);
  });
  it("supports an explicitly declared two-card command zone without guessing from legendary creatures", () => {
    const result = parseDeckInput(
      "1 Tymna the Weaver (C16) 48\n1 Thrasios, Triton Hero (C16) 46\n1 Sol Ring (CMM) 410",
      { profile: "moxfield-copy", commanderCount: 2 },
    );
    expect(result.zones.commanders).toHaveLength(2);
    expect(result.zones.mainboard[0].name).toBe("Sol Ring");
  });
  it("honors explicit sections before a positional rule, including ManaBox trailing slashes", () => {
    const result = parseDeckInput("Deck\n1 Sol Ring\nCommander //\n1 Nine-Fingers Keene", {
      profile: "moxfield-copy",
    });
    expect(result.issues).toEqual([]);
    expect(result.zones.commanders[0].name).toBe("Nine-Fingers Keene");
    expect(result.zones.mainboard[0].name).toBe("Sol Ring");
  });
  it("does not guess a source or commander from shared printing syntax", () => {
    expect(parseDeckInput(sample).zones.commanders).toEqual([]);
    expect(parseDeckInput(sample).warnings.join(" ")).toMatch(/export source/i);
  });
  it("reads last-block commander in moxfield-plain when an explicit SIDEBOARD section precedes it", () => {
    const raw = [
      "1 Sol Ring",
      "1 Brainstorm",
      "",
      "SIDEBOARD:",
      "1 Rule of Law",
      "1 Ponder",
      "",
      "1 Elminster",
    ].join("\n");
    const result = parseDeckInput(raw, { profile: "moxfield-plain" });
    expect(result.issues).toEqual([]);
    expect(result.zones.commanders.map((e) => e.name)).toEqual(["Elminster"]);
    expect(result.zones.mainboard.map((e) => e.name)).toEqual(["Sol Ring", "Brainstorm"]);
    expect(result.zones.sideboard.map((e) => e.name)).toEqual(["Rule of Law", "Ponder"]);
    expect(result.exportProfile?.commanderCount).toBe(1);
    // Without a trailing blank-line command-zone block, an explicit SIDEBOARD block must still fail rather than guess.
    const noTrailingCmd = "1 Sol Ring\n\nSIDEBOARD:\n1 Elminster";
    expect(
      parseDeckInput(noTrailingCmd, { profile: "moxfield-plain" }).issues.length,
    ).toBeGreaterThan(0);
  });
  it("rejects incompatible formats and invalid positional commander quantities", () => {
    expect(
      parseDeckInput("2 Forest\n1 Sol Ring", { profile: "moxfield-copy" }).issues.length,
    ).toBeGreaterThan(0);
    expect(
      parseDeckInput("Name,Quantity\nSol Ring,1", { format: "csv", profile: "moxfield-copy" })
        .issues.length,
    ).toBeGreaterThan(0);
  });
});
