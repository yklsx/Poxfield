import { describe, expect, it } from "vitest";
import type { OracleTagRepository } from "@/lib/scryfall-oracle-tags";
import type { ResolvedDeckSnapshot } from "@/lib/workflow/contracts";
import { classifyOracleTags } from "@/lib/workflow/nodes/d11-rule-classification";

const snapshot: ResolvedDeckSnapshot = {
  snapshotId: "snapshot:d11-integrity",
  contentHash: "c".repeat(64),
  name: "D-11 integrity fixtures",
  commanders: [],
  mainboard: [{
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
  }],
  source: { kind: "manual" },
  cardDataVersion: "cards-v1",
  policyVersion: "policy-v1",
  dataVersions: { cardData: "cards-v1", commanderPolicy: "policy-v1" },
  createdAt: "2026-08-24T00:00:00.000Z",
};

const tag = {
  id: "tag-mana-rock",
  slug: "mana-rock",
  label: "mana rock",
  description: "An artifact that produces mana.",
  weight: "median",
  parentIds: [],
  childIds: [],
  aliases: ["mana rocks"],
};

describe("D-11 direct Oracle Tag integrity", () => {
  it("rejects a whitespace-only requested data version as missing", () => {
    const repository: OracleTagRepository = {
      version: "   ",
      getByOracleIds: () => new Map(),
    };

    expect(() => classifyOracleTags(snapshot, "   ", repository)).toThrow(
      expect.objectContaining({
        issue: expect.objectContaining({
          nodeId: "D-11",
          code: "ORACLE_TAG_VERSION_MISSING",
        }),
      })
    );
  });

  it("fails fast when a repository returns a duplicate direct tagging", () => {
    const repository: OracleTagRepository = {
      version: "oracle-tags-v1",
      getByOracleIds: () => new Map([["sol-ring-id", [tag, { ...tag }]]]),
    };

    expect(() => classifyOracleTags(snapshot, repository.version, repository)).toThrow(
      expect.objectContaining({
        issue: expect.objectContaining({
          nodeId: "D-11",
          code: "ORACLE_TAG_DUPLICATE",
          cardOracleId: "sol-ring-id",
        }),
      })
    );
  });

  it("detects a duplicate tag id even when damaged slugs sort it apart", () => {
    const repository: OracleTagRepository = {
      version: "oracle-tags-v1",
      getByOracleIds: () => new Map([["sol-ring-id", [
        { ...tag, slug: "a-slug" },
        { ...tag, id: "tag-between", slug: "m-slug" },
        { ...tag, slug: "z-slug" },
      ]]]),
    };

    expect(() => classifyOracleTags(snapshot, repository.version, repository)).toThrow(
      expect.objectContaining({
        issue: expect.objectContaining({
          nodeId: "D-11",
          code: "ORACLE_TAG_DUPLICATE",
          cardOracleId: "sol-ring-id",
        }),
      })
    );
  });

  it("wraps repository-layer damage as a typed node failure", () => {
    const repository: OracleTagRepository = {
      version: "oracle-tags-v1",
      getByOracleIds: () => {
        throw new Error("database disk image is malformed");
      },
    };

    expect(() => classifyOracleTags(snapshot, repository.version, repository)).toThrow(
      expect.objectContaining({
        issue: expect.objectContaining({
          nodeId: "D-11",
          code: "ORACLE_TAG_REPOSITORY_FAILED",
        }),
      })
    );
  });

  it("rejects a malformed official tag record as a typed node failure", () => {
    const repository = {
      version: "oracle-tags-v1",
      getByOracleIds: () => new Map([["sol-ring-id", [{ ...tag, weight: "" }]]]),
    } as OracleTagRepository;

    expect(() => classifyOracleTags(snapshot, repository.version, repository)).toThrow(
      expect.objectContaining({
        issue: expect.objectContaining({
          nodeId: "D-11",
          code: "ORACLE_TAG_RECORD_INVALID",
          cardOracleId: "sol-ring-id",
        }),
      })
    );
  });
});
