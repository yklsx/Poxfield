import { describe, it, expect } from "vitest";
import { parseDeckInput } from "@/modules/deck-management/import/deck-input";
describe("management deck input formats", () => {
  it("handles bracketed printing suffixes and hash-prefixed collector numbers", () => {
    const result = parseDeckInput(
      "1 Sol Ring [CMM] 410\n1 Arcane Signet (CMM) #367\n1 Forest [Ramp]",
    );
    expect(result.issues).toEqual([]);
    expect(result.zones.mainboard[0]).toMatchObject({
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "410",
    });
    expect(result.zones.mainboard[1]).toMatchObject({
      name: "Arcane Signet",
      collectorNumber: "367",
    });
    expect(result.zones.mainboard[2]).toMatchObject({ name: "Forest", categories: ["Ramp"] });
  });
  it("does not silently discard cards nested under unsupported XML elements", () => {
    expect(
      parseDeckInput(
        '<Deck><Cards Quantity="1" Sideboard="false" Name="Sol Ring"/><Extra><Cards Quantity="1" Sideboard="true" Name="Forest"/></Extra></Deck>',
        { format: "dek" },
      ).issues.length,
    ).toBeGreaterThan(0);
    expect(
      parseDeckInput(
        '<cockatrice_deck><zone name="main"><card number="1" name="Sol Ring"/></zone><card number="1" name="Forest"/></cockatrice_deck>',
        { format: "cod" },
      ).issues.length,
    ).toBeGreaterThan(0);
  });
  it("preserves Arena metadata, five zones, printings, Unicode and explicit commanders", () => {
    const result = parseDeckInput(
      "\uFEFFAbout\r\nName My deck\r\nCommander\r\n1 Atraxa, Praetors' Voice (CMM) 327 *F*\r\nDeck\r\n1 Færie Mastermind (MOM) 58\r\nSideboard\r\n1 Sol Ring\r\nMaybeboard\r\n1 Forest\r\nCompanion\r\n1 Jegantha, the Wellspring",
    );
    expect(result.issues).toEqual([]);
    expect(result.name).toBe("My deck");
    expect(result.zones.commanders[0]).toMatchObject({
      name: "Atraxa, Praetors' Voice",
      setCode: "cmm",
      collectorNumber: "327",
      foil: true,
    });
    expect(result.zones.companions).toHaveLength(1);
    expect(result.zones.mainboard[0].name).toBe("Færie Mastermind");
  });
  it("reads Archidekt categories, TappedOut commander markers and XMage printings", () => {
    const result = parseDeckInput(
      "1x Atraxa, Praetors' Voice (2xm) 190 [Commander{top},Counters]\n1 [CMM:410] Sol Ring\n1x Command Tower #Ramp\n1 Tymna the Weaver *CMDR*\nSB: 2 Plains\n1 Forest",
    );
    expect(result.issues).toEqual([]);
    expect(result.zones.commanders).toHaveLength(2);
    expect(result.zones.commanders[0].categories).toEqual(["Commander", "Counters"]);
    expect(result.zones.mainboard.map((e) => e.name)).toEqual([
      "Sol Ring",
      "Command Tower",
      "Forest",
    ]);
    expect(result.zones.mainboard[0]).toMatchObject({ setCode: "cmm", collectorNumber: "410" });
    expect(result.zones.sideboard[0].quantity).toBe(2);
  });
  it("treats MTGO blank separators as sideboard only in the declared MTGO format", () => {
    expect(
      parseDeckInput("1 Sol Ring\n\n2 Plains", { format: "mtgo" }).zones.sideboard[0].quantity,
    ).toBe(2);
    expect(parseDeckInput("1 Sol Ring\n\n2 Plains").zones.mainboard).toHaveLength(2);
  });
  it("does not turn malformed quantity lines into implicit one-copy cards", () => {
    const result = parseDeckInput("Deck\n1 Sol Ring\nnot a quantity\n0 Forest");
    expect(result.issues.map((i) => i.line)).toEqual([3, 4]);
    expect(parseDeckInput("Sol Ring\nForest", { format: "names" }).zones.mainboard).toHaveLength(2);
  });
  it("merges exact printing identities but preserves different printings", () => {
    const result = parseDeckInput("1 Plains (ONE) 262\n2 Plains (DMU) 262\n3 Plains (ONE) 262");
    expect(result.zones.mainboard.map((e) => e.quantity)).toEqual([4, 2]);
  });
  it("reads quoted Moxfield/ManaBox CSV fields and preserves categories and foil", () => {
    const result = parseDeckInput(
      'Count,Name,Edition,Collector Number,Foil,Section,Tags\n1,"Atraxa, Praetors\' Voice",2XM,190,true,Commander,"Counters;Draw"\n2,Sol Ring,CMM,410,false,Mainboard,Ramp',
      { filename: "deck.csv" },
    );
    expect(result.issues).toEqual([]);
    expect(result.format).toBe("csv");
    expect(result.zones.commanders[0]).toMatchObject({
      name: "Atraxa, Praetors' Voice",
      foil: true,
      categories: ["Counters", "Draw"],
    });
    expect(result.zones.mainboard[0].quantity).toBe(2);
  });
  it("rejects broken CSV and unsupported explicit sections instead of dropping rows", () => {
    expect(
      parseDeckInput('Quantity,Name\n1,"Unclosed', { format: "csv" }).issues.length,
    ).toBeGreaterThan(0);
    expect(
      parseDeckInput("Quantity,Name,Section\n1,Sol Ring,Acquireboard", { format: "csv" }).issues[0]
        .reason,
    ).toMatch(/section/i);
  });
  it("locates a CSV syntax error after a multiline quoted record", () => {
    const result = parseDeckInput(
      'Quantity,Name,Tags\r\n1,Sol Ring,"first\r\nsecond"\r\n1,"Unclosed',
      { format: "csv" },
    );
    expect(result.issues).toEqual([
      { line: 4, text: '1,"Unclosed', reason: expect.stringMatching(/Unclosed CSV quote/) },
    ]);
  });
  it("shows the original CSV record for a row error", () => {
    const row = '0,"Atraxa, Praetors\' Voice","first\r\nsecond"';
    const result = parseDeckInput(`Quantity,Name,Tags\r\n${row}`, { format: "csv" });
    expect(result.issues).toEqual([
      { line: 2, text: row, reason: expect.stringMatching(/quantity/) },
    ]);
  });
  it("locates each bad MTGO card in the original document", () => {
    const invalidQuantity = '<Cards\r\n Quantity="0" Sideboard="false" Name="Sol Ring"/>';
    const invalidBoard = '<Cards Quantity="1" Sideboard="maybe" Name="Plains"/>';
    const result = parseDeckInput(
      [
        '<?xml version="1.0"?>',
        "<!-- export",
        "metadata -->",
        "<Deck>",
        invalidQuantity,
        '<Cards Quantity="1" Sideboard="false" Name="Forest"/>',
        invalidBoard,
        "</Deck>",
      ].join("\r\n"),
      { format: "dek" },
    );
    expect(result.issues).toEqual([
      { line: 5, text: invalidQuantity, reason: expect.stringMatching(/quantity/) },
      { line: 8, text: invalidBoard, reason: expect.stringMatching(/Sideboard/) },
    ]);
    expect(result.zones.mainboard).toEqual([{ name: "Forest", quantity: 1 }]);
  });
  it("locates the XML token that stops parsing after CDATA", () => {
    const result = parseDeckInput(
      [
        "<cockatrice_deck>",
        "<deckname><![CDATA[A & B",
        "<C>]]></deckname>",
        '<zone name="main">',
        "</wrong>",
        "</cockatrice_deck>",
      ].join("\n"),
      { format: "cod" },
    );
    expect(result.issues).toEqual([
      { line: 5, text: "</wrong>", reason: expect.stringMatching(/closing tag/) },
    ]);
    expect(result.zones.mainboard).toEqual([]);
  });
  it("locates an unsupported XML entity on its actual line in multiline text", () => {
    const line = "&badentity;</deckname>";
    const result = parseDeckInput(
      ["<cockatrice_deck>", "<deckname>Deck", line, "</cockatrice_deck>"].join("\n"),
      { format: "cod" },
    );
    expect(result.issues).toEqual([{ line: 3, text: line, reason: "Unsupported XML entity." }]);
  });
  it("locates an unsupported XML entity inside a multiline attribute value", () => {
    const line = "&badentity; Ring'/>";
    const result = parseDeckInput(
      [
        "<cockatrice_deck>",
        '<zone name="main">',
        "<card",
        " number='1' name='Sol",
        line,
        "</zone>",
        "</cockatrice_deck>",
      ].join("\r\n"),
      { format: "cod" },
    );
    expect(result.issues).toEqual([{ line: 5, text: line, reason: "Unsupported XML entity." }]);
  });
  it("reads MTGO DEK XML names, quantities and sideboard without using numeric IDs as names", () => {
    const result = parseDeckInput(
      '<?xml version="1.0"?><Deck><NetDeckID>0</NetDeckID><Cards CatID="1" Quantity="2" Sideboard="false" Name="Fire // Ice"/><Cards CatID="2" Quantity="1" Sideboard="true" Name="Swords to Plowshares"/></Deck>',
      { filename: "deck.dek" },
    );
    expect(result.issues).toEqual([]);
    expect(result.zones.mainboard[0]).toMatchObject({ name: "Fire // Ice", quantity: 2 });
    expect(result.zones.sideboard).toHaveLength(1);
  });
  it("reads Cockatrice zones, deck names and escaped XML names", () => {
    const result = parseDeckInput(
      '<cockatrice_deck version="1"><deckname>My &amp; Deck</deckname><zone name="main"><card number="1" name="Gix, Yawgmoth&apos;s Praetor"/></zone><zone name="side"><card number="2" name="Forest"/></zone></cockatrice_deck>',
      { filename: "deck.cod" },
    );
    expect(result.issues).toEqual([]);
    expect(result.name).toBe("My & Deck");
    expect(result.zones.mainboard[0].name).toBe("Gix, Yawgmoth's Praetor");
    expect(result.zones.sideboard[0].quantity).toBe(2);
  });
  it("reads tilde-wrapped section headers like ~~Commanders~~ and ~~Mainboard~~", () => {
    const result = parseDeckInput(
      "~~Commanders~~\n1 Dack Fayden, Helping Hand\n\n~~Mainboard~~\n1 Sol Ring\n5 Plains\n\n~~Sideboard~~\n1 Swords to Plowshares",
    );
    expect(result.issues).toEqual([]);
    expect(result.zones.commanders.map((e) => e.name)).toEqual(["Dack Fayden, Helping Hand"]);
    expect(result.zones.mainboard.map((e) => `${e.quantity} ${e.name}`)).toEqual([
      "1 Sol Ring",
      "5 Plains",
    ]);
    expect(result.zones.sideboard.map((e) => e.name)).toEqual(["Swords to Plowshares"]);
  });
  it("rejects malformed XML, external entities and empty imports", () => {
    expect(
      parseDeckInput('<Deck><Cards Quantity="1" Name="Sol Ring"></Deck>', { format: "dek" }).issues
        .length,
    ).toBeGreaterThan(0);
    expect(
      parseDeckInput('<!DOCTYPE Deck [<!ENTITY x SYSTEM "file:///etc/passwd">]><Deck/>', {
        format: "dek",
      }).issues.length,
    ).toBeGreaterThan(0);
    expect(parseDeckInput(" ").issues.length).toBeGreaterThan(0);
  });
});
