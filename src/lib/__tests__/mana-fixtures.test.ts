import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getCardsByNames } from "@/lib/cards";
import {
  analyzeManaBase,
  normalizeName,
  parseDeckText,
  type DeckEntry,
  type ManaCard,
} from "@/lib/deck";

function resolveFixture(fileName: string): { commanders: ManaCard[]; mainboard: ManaCard[] } {
  const parsed = parseDeckText(fs.readFileSync(
    path.join(process.cwd(), "src", "lib", "__tests__", "fixtures", fileName),
    "utf8"
  ));
  const entries = [...parsed.commanders, ...parsed.mainboard];
  const cards = getCardsByNames(entries.map((entry) => entry.name));
  const byName = new Map<string, (typeof cards)[number]>();
  for (const card of cards) {
    const normalized = normalizeName(card.name);
    byName.set(normalized, card);
    byName.set(normalized.split(" // ")[0], card);
  }

  const convert = (list: DeckEntry[]): ManaCard[] => list.flatMap((entry) => {
    const card = byName.get(normalizeName(entry.name));
    return card ? [{ ...card, type_line: card.type_line ?? "", quantity: entry.quantity }] : [];
  });
  return { commanders: convert(parsed.commanders), mainboard: convert(parsed.mainboard) };
}

describe.each(["plain-text-sample.txt", "moxfield-sample.txt"])("Mana analysis fixture: %s", (fileName) => {
  it("produces finite, bounded and monotonic probabilities", () => {
    const fixture = resolveFixture(fileName);
    const analysis = analyzeManaBase(fixture.commanders, fixture.mainboard);

    expect(analysis.landCount).toBeGreaterThan(0);
    expect(analysis.cards.length).toBeGreaterThan(0);
    for (const value of [
      ...analysis.landDrops.map((point) => point.probability),
      ...analysis.cards.flatMap((card) => card.timeline),
    ]) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
    for (const card of analysis.cards) {
      expect(
        card.timeline.every((value, index) => index === 0 || value >= card.timeline[index - 1]),
        `${card.name} should have a monotonic casting timeline: ${JSON.stringify(card.timeline)}`
      ).toBe(true);
    }
  });
});
