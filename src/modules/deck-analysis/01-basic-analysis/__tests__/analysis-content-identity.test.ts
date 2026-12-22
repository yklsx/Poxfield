import { describe, expect, it } from "vitest";
import type { ResolvedDeckCard, ResolvedDeckDraft } from "@/lib/workflow/contracts";
import { buildResolvedDeckSnapshot } from "@/lib/workflow/nodes/i04-snapshot-build";
import { projectAnalysisContentIdentity as project } from "../analysis-content-identity";

const card = (oracleId: string, quantity = 1) => ({ oracleId, quantity });
const contents = {
  commanders: [card("a")],
  mainboard: [card("c"), card("b"), card("b")],
};
const resolvedCard = (value: ReturnType<typeof card>): ResolvedDeckCard => ({
  ...value,
  name: value.oracleId,
  manaValue: 0,
  manaCost: null,
  colors: [],
  colorIdentity: [],
  producedMana: [],
  typeLine: "Fixture",
  oracleText: null,
  keywords: [],
  legalities: { commander: "legal" },
  layout: "normal",
  power: null,
  toughness: null,
  loyalty: null,
  faceData: [],
});
function snapshot(name: string, reference: string) {
  const draft: ResolvedDeckDraft = {
    name,
    source: { kind: "text", reference },
    commanders: contents.commanders.map(resolvedCard),
    mainboard: contents.mainboard.map(resolvedCard),
    unresolvedCardNames: [],
    ambiguousCardNames: [],
  };
  return buildResolvedDeckSnapshot({
    draft,
    validation: { validForAnalysis: true, errors: [], warnings: [], policyVersion: "fixture" },
    dataVersions: { cardData: "fixture-cards", commanderPolicy: "fixture" },
    createdAt: "2026-11-12T00:00:00Z",
  });
}

describe("analysis content identity", () => {
  it("fixes the version, sorted Oracle counts and digest of a reference input", () => {
    expect(project(contents)).toEqual({
      schemaVersion: "AnalysisContentIdentity@1",
      commanders: [card("a")],
      mainboard: [card("b", 2), card("c")],
      analysisContentHash: "84a83977ad1f1eea9b684aab1d742754b6645b2bf6ae143f501a92bfbff9d0cb",
    });
  });
  it("coexists with distinct legacy snapshot hashes after rename or same-content reimport", () => {
    const original = snapshot("Original deck", "text-export");
    const renamed = snapshot("Renamed deck", "text-export");
    const reimported = snapshot("Original deck", "other-export");
    expect(renamed.contentHash).not.toBe(original.contentHash);
    expect(reimported.contentHash).not.toBe(original.contentHash);
    expect(project(renamed)).toEqual(project(original));
    expect(project(reimported)).toEqual(project(original));
  });
  it("ignores ordering and changes to zones outside the scope", () => {
    const differentDisplay = {
      ...contents,
      mainboard: [card("b", 2), card("c")],
      sideboard: [card("d")],
      maybeboard: [card("e")],
      companions: [card("f")],
      dataVersions: { cardData: "another-snapshot" },
    };
    expect(project(differentDisplay)).toEqual(project(contents));
  });
  it.each([
    { ...contents, mainboard: [card("c"), card("b"), card("d")] },
    { ...contents, mainboard: [card("c"), card("b", 3)] },
    { ...contents, commanders: [card("d")] },
    { commanders: [card("c")], mainboard: [card("a"), card("b", 2)] },
  ])("changes identity when an Oracle, quantity, commander or role changes (%#)", (changed) => {
    expect(project(changed).analysisContentHash).not.toBe(project(contents).analysisContentHash);
  });
  it.each(
    [[card("b", 0)], [card("", 1)], [card("b", Number.MAX_SAFE_INTEGER), card("b")]].map(
      (mainboard) => ({ ...contents, mainboard }),
    ),
  )("rejects invalid Oracle counts (%#)", (invalid) => {
    expect(() => project(invalid)).toThrow();
  });
});
