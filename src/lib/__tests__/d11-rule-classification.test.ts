import { describe, expect, it } from "vitest";
import type { ResolvedDeckSnapshot } from "@/lib/workflow/contracts";

async function loadClassifier() {
  try {
    return await import("@/lib/workflow/nodes/d11-rule-classification");
  } catch {
    return null;
  }
}

const snapshot: ResolvedDeckSnapshot = {
  snapshotId: "snapshot-tags",
  contentHash: "a".repeat(64),
  name: "Oracle Tags Fixture",
  commanders: [],
  mainboard: [
    {
      oracleId: "sol-ring-id",
      name: "Sol Ring",
      quantity: 1,
      zone: "main",
      manaValue: 1,
      manaCost: "{1}",
      colors: [],
      colorIdentity: [],
      producedMana: ["C"],
      typeLine: "Artifact",
      oracleText: "{T}: Add {C}{C}.",
      keywords: [],
      layout: "normal",
      power: null,
      toughness: null,
      loyalty: null,
      legalities: { commander: "legal" },
      faceData: [],
    },
    {
      oracleId: "boilerworks-id",
      name: "Izzet Boilerworks",
      quantity: 1,
      zone: "main",
      manaValue: 0,
      manaCost: null,
      colors: [],
      colorIdentity: ["U", "R"],
      producedMana: ["U", "R"],
      typeLine: "Land",
      oracleText: "Izzet Boilerworks enters tapped.",
      keywords: [],
      layout: "normal",
      power: null,
      toughness: null,
      loyalty: null,
      legalities: { commander: "legal" },
      faceData: [],
    },
  ],
  source: { kind: "text" },
  cardDataVersion: "cards-v1",
  policyVersion: "policy-v1",
  dataVersions: { cardData: "cards-v1", commanderPolicy: "policy-v1" },
  createdAt: "2026-08-19T00:00:00.000Z",
};

describe("D-11@2 Oracle Tag Classification", () => {
  it("returns only direct Scryfall tags with their original metadata", async () => {
    const classifier = await loadClassifier();
    expect(classifier).not.toBeNull();
    if (!classifier) return;

    const repository = {
      version: "oracle-tags-fixture-v1",
      getByOracleIds: () => new Map([
        ["sol-ring-id", [
          {
            id: "tag-mana-rock",
            slug: "mana-rock",
            label: "mana rock",
            description: "An artifact that produces mana.",
            weight: "median",
            parentIds: ["tag-mana"],
            childIds: [],
            aliases: ["mana rocks"],
          },
          {
            id: "tag-full-refund",
            slug: "full-refund",
            label: "full refund",
            description: null,
            weight: "strong",
            parentIds: [],
            childIds: [],
            aliases: [],
          },
        ]],
        ["boilerworks-id", [{
          id: "tag-drawback",
          slug: "drawback",
          label: "drawback",
          description: "Has a drawback.",
          weight: "median",
          parentIds: [],
          childIds: [],
          aliases: [],
        }]],
      ]),
    };

    const result = classifier.classifyOracleTags(
      snapshot,
      "oracle-tags-fixture-v1",
      repository
    );

    expect(result.oracleTagDataVersion).toBe("oracle-tags-fixture-v1");
    expect(result.untaggedOracleIds).toEqual([]);
    expect(result.classifications[0]).toMatchObject({
      oracleId: "sol-ring-id",
      name: "Sol Ring",
      tags: [
        {
          id: "tag-full-refund",
          slug: "full-refund",
          label: "full refund",
          weight: "strong",
        },
        {
          id: "tag-mana-rock",
          slug: "mana-rock",
          label: "mana rock",
          weight: "median",
          parentIds: ["tag-mana"],
          aliases: ["mana rocks"],
        },
      ],
    });
    expect(result.classifications[0].tags[0].evidence).toMatchObject({
      sourceType: "scryfall_oracle_tag",
      sourceId: "tag-full-refund",
      relation: "supports",
    });
    expect(JSON.stringify(result)).not.toContain("fast_mana");
    expect(JSON.stringify(result)).not.toContain("rulesetVersion");
    expect(JSON.stringify(result)).not.toContain("ruleId");
    expect(JSON.stringify(result)).not.toContain("categories");
  });

  it("reports cards without direct taggings and never infers from Oracle text", async () => {
    const classifier = await loadClassifier();
    expect(classifier).not.toBeNull();
    if (!classifier) return;

    const result = classifier.classifyOracleTags(snapshot, "oracle-tags-fixture-v1", {
      version: "oracle-tags-fixture-v1",
      getByOracleIds: () => new Map(),
    });

    expect(result.classifications.every(({ tags }: { tags: unknown[] }) => tags.length === 0)).toBe(true);
    expect(result.untaggedOracleIds).toEqual(["sol-ring-id", "boilerworks-id"]);
  });

  it("fails fast when the requested data version differs from the repository", async () => {
    const classifier = await loadClassifier();
    expect(classifier).not.toBeNull();
    if (!classifier) return;

    expect(() => classifier.classifyOracleTags(snapshot, "requested-v2", {
      version: "loaded-v1",
      getByOracleIds: () => new Map(),
    })).toThrow(expect.objectContaining({
      issue: expect.objectContaining({ code: "ORACLE_TAG_VERSION_MISMATCH" }),
    }));
  });
});
