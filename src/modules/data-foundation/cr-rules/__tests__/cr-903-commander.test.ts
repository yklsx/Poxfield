import { describe, expect, it } from "vitest";
import {
  extractPartnerVariant,
  extractPartnerWithName,
  getCommanderCopyLimit,
  getCommanderCopyLimitDetail,
  isBasicLandSubtype,
  isCommanderEligible,
  isExactTimeLordDoctor,
  isValidCommanderPair,
} from "../cr-903-commander";

describe("CR 903 / 101.1 commander & copy-limit rules", () => {
  it("resolves basic lands, unlimited exceptions, bounded exceptions, and singletons identically across snake_case and camelCase inputs", () => {
    expect(getCommanderCopyLimit({ typeLine: "Basic Land — Forest", oracleText: "" })).toBe(
      Number.POSITIVE_INFINITY,
    );
    expect(getCommanderCopyLimit({ type_line: "Basic Snow Land — Island", oracle_text: "" })).toBe(
      Number.POSITIVE_INFINITY,
    );
    expect(
      getCommanderCopyLimit({
        typeLine: "Creature — Rat",
        oracleText: "A deck can have any number of cards named Relentless Rats.",
      }),
    ).toBe(Number.POSITIVE_INFINITY);
    expect(
      getCommanderCopyLimit({
        typeLine: "Creature — Dwarf",
        oracleText: "A deck can have up to seven cards named Seven Dwarves.",
      }),
    ).toBe(7);
    expect(
      getCommanderCopyLimit({
        type_line: "Creature — Wraith Knight",
        oracle_text: "Deathtouch\nA deck can have up to nine cards named Nazgûl.",
      }),
    ).toBe(9);
    expect(
      getCommanderCopyLimit({
        typeLine: "Creature — Construct",
        oracleText: "A deck can have up to twenty-five cards named Synthetic Swarm.",
      }),
    ).toBe(25);
    expect(getCommanderCopyLimit({ typeLine: "Artifact", oracleText: "{T}: Add {C}{C}." })).toBe(1);

    // Unparseable bounded copy text surfaces explicit unparsed-bounded-text detail
    const unparsed = getCommanderCopyLimitDetail({
      typeLine: "Creature",
      oracleText: "A deck can have up to eleventy cards named Weird Card.",
    });
    expect(unparsed.kind).toBe("unparsed-bounded-text");
    expect(unparsed.limit).toBeNull();
  });

  it("recognizes the 5 CR 205.3i basic land subtypes and rejects nonbasic subtypes", () => {
    for (const basic of ["Plains", "Island", "Swamp", "Mountain", "Forest"]) {
      expect(isBasicLandSubtype(basic)).toBe(true);
    }
    for (const nonbasic of ["Gate", "Desert", "Cave", "Locus", "Town", "Urza's"]) {
      expect(isBasicLandSubtype(nonbasic)).toBe(false);
    }
  });

  it("enforces commander eligibility and pairing rules including Partner with, typed Partner, Background, and Doctor's companion", () => {
    expect(
      isCommanderEligible({
        typeLine: "Legendary Artifact — Spacecraft",
        power: "4",
        toughness: "4",
      }),
    ).toBe(true);
    expect(
      isCommanderEligible({
        typeLine: "Legendary Artifact — Spacecraft",
        power: "4",
        toughness: null,
      }),
    ).toBe(false);
    expect(
      isCommanderEligible({
        typeLine: "Legendary Planeswalker — Teferi",
        oracleText: "Teferi can be your commander.",
      }),
    ).toBe(true);

    const pWithA = {
      name: "Partner Alpha",
      typeLine: "Legendary Creature — Human",
      oracleText: "Partner with Partner Beta",
    };
    const pWithB = {
      name: "Partner Beta",
      typeLine: "Legendary Creature — Elf",
      oracleText: "Partner with Partner Alpha",
    };
    expect(extractPartnerWithName(pWithA)).toBe("Partner Beta");
    expect(isValidCommanderPair(pWithA, pWithB)).toBe(true);

    const typedA = {
      name: "Hero A",
      typeLine: "Legendary Creature — Human",
      oracleText: "Partner—Character select",
    };
    const typedB = {
      name: "Hero B",
      typeLine: "Legendary Creature — Elf",
      oracleText: "Partner — Character select",
    };
    const typedC = {
      name: "Hero C",
      typeLine: "Legendary Creature — Elf",
      oracleText: "Partner — Survivors",
    };
    expect(extractPartnerVariant(typedA)).toBe("character select");
    expect(isValidCommanderPair(typedA, typedB)).toBe(true);
    expect(isValidCommanderPair(typedA, typedC)).toBe(false);

    const doctor = {
      name: "The Tenth Doctor",
      typeLine: "Legendary Creature — Time Lord Doctor",
      oracleText: "",
    };
    const changelingDoctor = {
      name: "Fake Doctor",
      typeLine: "Legendary Creature — Time Lord Doctor",
      oracleText: "Changeling",
      keywords: ["Changeling"],
    };
    const companion = {
      name: "Rose Tyler",
      typeLine: "Legendary Creature — Human",
      oracleText: "Doctor's companion",
      keywords: ["Doctor's companion"],
    };
    expect(isExactTimeLordDoctor(doctor)).toBe(true);
    expect(isExactTimeLordDoctor(changelingDoctor)).toBe(false);
    expect(isValidCommanderPair(doctor, companion)).toBe(true);
    expect(isValidCommanderPair(changelingDoctor, companion)).toBe(false);
  });
});
