import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/cards";
import { SqliteOracleTagRepository } from "@/lib/scryfall-oracle-tags";
import type { ResolvedDeckSnapshot, SnapshotCard } from "@/lib/workflow/contracts";
import { classifyOracleTags } from "@/lib/workflow/nodes/d11-rule-classification";

const OFFICIAL_TAG_SNAPSHOT: Record<string, string[]> = {
  "6ad8011d-3471-4369-9d68-b264cc027487": [
    "activated-ability", "adds-multiple-mana", "full-refund", "mana-rock",
  ],
  "1cb9d94a-3039-4f2e-8fcc-6996f9a45f74": [
    "activated-ability", "cycle-rav-bounceland", "drawback", "triggered-ability",
  ],
  "62c15af0-40e1-407d-b056-7a3d909e3fdb": [
    "activated-ability", "cycle-pip-enemy-filterland",
  ],
  "33666a98-812f-4892-9f8d-33e0cbecc340": [
    "burn-any", "cast-trigger", "cycle-grn-guild-champion", "cycle-rvr-r-two-color-legend",
    "draw-engine", "draw-matters", "evasion", "hate-counterspell", "hate-instant",
    "hate-sorcery", "pinger", "repeatable-crime", "repeatable-pure-draw",
    "repeatable-removal", "spot-removal", "synergy-instant", "synergy-sorcery", "toll",
    "unique-mana-cost",
  ],
  "cfdd5dc6-593e-495a-8cfe-3a56b3c4c7df": [
    "activated-ability", "adds-multiple-mana", "land-count-matters", "ramp", "sol-land",
  ],
};

const NAMES: Record<string, string> = {
  "6ad8011d-3471-4369-9d68-b264cc027487": "Sol Ring",
  "1cb9d94a-3039-4f2e-8fcc-6996f9a45f74": "Izzet Boilerworks",
  "62c15af0-40e1-407d-b056-7a3d909e3fdb": "Ferrous Lake",
  "33666a98-812f-4892-9f8d-33e0cbecc340": "Niv-Mizzet, Parun",
  "cfdd5dc6-593e-495a-8cfe-3a56b3c4c7df": "Temple of the False God",
};

function card(oracleId: string): SnapshotCard {
  return {
    oracleId,
    name: NAMES[oracleId],
    quantity: 1,
    zone: "main",
    manaValue: 0,
    manaCost: null,
    colors: [],
    colorIdentity: [],
    producedMana: [],
    typeLine: "Fixture",
    oracleText: null,
    keywords: [],
    layout: "normal",
    power: null,
    toughness: null,
    loyalty: null,
    legalities: { commander: "legal" },
    faceData: [],
  };
}

describe("D-11 official Oracle Tags snapshot", () => {
  it("keeps all five official records exact and never creates fast_mana", () => {
    const database = getDb();
    expect(database).not.toBeNull();
    if (!database) return;
    const repository = new SqliteOracleTagRepository(database);
    const snapshot: ResolvedDeckSnapshot = {
      snapshotId: "official-oracle-tags",
      contentHash: "c".repeat(64),
      name: "Official Oracle Tags",
      commanders: [],
      mainboard: Object.keys(OFFICIAL_TAG_SNAPSHOT).map(card),
      source: { kind: "text" },
      cardDataVersion: "fixture",
      policyVersion: "fixture",
      dataVersions: { cardData: "fixture", commanderPolicy: "fixture" },
      createdAt: "2026-08-19T00:00:00.000Z",
    };

    const result = classifyOracleTags(snapshot, repository.version, repository);

    for (const classification of result.classifications) {
      expect(classification.tags.map(({ slug }) => slug)).toEqual(
        OFFICIAL_TAG_SNAPSHOT[classification.oracleId]
      );
      for (const tag of classification.tags) {
        const raw = database.prepare(`
          SELECT t.id, t.slug, t.label, t.description, t.parent_ids, t.child_ids, cot.weight
          FROM oracle_tags t
          JOIN card_oracle_tags cot ON cot.tag_id = t.id
          WHERE cot.oracle_id = ? AND t.id = ?
        `).get(classification.oracleId, tag.id) as {
          id: string;
          slug: string;
          label: string;
          description: string | null;
          parent_ids: string;
          child_ids: string;
          weight: string;
        };
        const aliases = database.prepare(`
          SELECT alias FROM oracle_tag_aliases WHERE tag_id = ? ORDER BY position
        `).pluck().all(tag.id) as string[];
        expect(tag).toMatchObject({
          id: raw.id,
          slug: raw.slug,
          label: raw.label,
          description: raw.description,
          weight: raw.weight,
          parentIds: JSON.parse(raw.parent_ids),
          childIds: JSON.parse(raw.child_ids),
          aliases,
        });
      }
    }
    expect(JSON.stringify(result)).not.toContain("fast_mana");
  });
});
