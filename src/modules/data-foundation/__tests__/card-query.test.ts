import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { parseCardQuery, matchesCardQuery } from "@/modules/data-foundation/card-query";
import { searchCardQuery } from "@/modules/data-foundation/card-search";
import {
  createCardDataSchema,
  ingestCardBatch,
} from "@/modules/data-foundation/scryfall-card-data";

const angel = {
  name: "Test Angel",
  type_line: "Creature — Angel Warrior",
  oracle_text: "Flying. Draw a card.",
  colors: ["W"],
  color_identity: ["W", "B"],
  cmc: 3,
};
describe("shared advanced card queries", () => {
  it("combines quoted oracle text, type, subtype, mana and identity filters", () => {
    expect(
      matchesCardQuery(parseCardQuery('o:"draw a card" t:creature st:angel mv<=3 id<=WB'), angel),
    ).toBe(true);
    expect(matchesCardQuery(parseCardQuery("st:warrior -c:R c=W id=WB"), angel)).toBe(true);
    expect(matchesCardQuery(parseCardQuery("id<=W"), angel)).toBe(false);
    expect(matchesCardQuery(parseCardQuery("mv>3"), angel)).toBe(false);
    expect(matchesCardQuery(parseCardQuery("st:creature"), angel)).toBe(false);
  });
  it("does not match unresolved cards against semantic filters and handles colorless subsets", () => {
    expect(matchesCardQuery(parseCardQuery("test"), { name: "Test Angel" })).toBe(true);
    expect(matchesCardQuery(parseCardQuery("-t:land"), { name: "Test Angel" })).toBe(false);
    expect(
      matchesCardQuery(parseCardQuery("id<=WB c=C"), { ...angel, colors: [], color_identity: [] }),
    ).toBe(true);
    expect(
      matchesCardQuery(parseCardQuery('st:"Time Lord"'), {
        ...angel,
        type_line: "Legendary Creature — Time Lord Doctor",
      }),
    ).toBe(true);
  });
  it.each(['o:"unclosed', "unknown:foo", "mv:no", "id:purple", "c:CW", "a OR b", "mv=>3", "o:"])(
    "reports unsupported or malformed syntax: %s",
    (query) => {
      expect(() => parseCardQuery(query)).toThrow();
    },
  );
  it("keeps database search and local filtering consistent, including aliases and literal wildcards", () => {
    const db = new Database(":memory:");
    createCardDataSchema(db);
    const raw = {
      id: "print-a",
      oracle_id: "oracle-a",
      name: angel.name,
      lang: "en",
      set: "tst",
      set_name: "Test",
      collector_number: "1",
      rarity: "rare",
      layout: "normal",
      cmc: angel.cmc,
      type_line: angel.type_line,
      oracle_text: angel.oracle_text,
      colors: angel.colors,
      color_identity: angel.color_identity,
      legalities: { commander: "legal" },
    };
    ingestCardBatch(
      db,
      [
        raw,
        {
          ...raw,
          id: "print-b",
          oracle_id: "oracle-b",
          name: "Sol Ring",
          colors: [],
          color_identity: [],
          cmc: 1,
          type_line: "Artifact",
          oracle_text: "{T}: Add {C}{C}.",
        },
      ],
      "2026-10-26T00:00:00Z",
    );
    for (const query of [
      'o:"draw a card" t:creature st:warrior mv<=3 id<=WB',
      "c=C",
      "-t:land",
      "Test Angel",
      "st:creature",
      "o:%",
      "id<=W",
    ]) {
      const cards = [
        angel,
        {
          name: "Sol Ring",
          colors: [],
          color_identity: [],
          cmc: 1,
          type_line: "Artifact",
          oracle_text: "{T}: Add {C}{C}.",
        },
      ];
      expect(
        searchCardQuery(db, query)
          .map((card) => card.name)
          .sort(),
      ).toEqual(
        cards
          .filter((card) => matchesCardQuery(parseCardQuery(query), card))
          .map((card) => card.name)
          .sort(),
      );
    }
    db.prepare("INSERT INTO card_aliases VALUES (?,?,?,?)").run(
      "alternate name",
      "Alternate Name",
      "oracle-a",
      "flavor-name",
    );
    expect(searchCardQuery(db, "Alternate Name")[0]?.name).toBe(angel.name);
    expect(searchCardQuery(db, '" OR 1=1 --"')).toEqual([]);
    db.close();
  });
});
