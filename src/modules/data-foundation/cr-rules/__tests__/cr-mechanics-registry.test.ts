import { describe, expect, it } from "vitest";
import { classifyAbilityLineV2 } from "../../card-facts-v2";
import {
  CR_MECHANICS_REGISTRY,
  extractCardMechanics,
  lookupCrMechanic,
} from "../cr-mechanics-registry";

describe("CR 702 / 701 / 207.2c declarative mechanics registry", () => {
  it("classifies keyword abilities (702), keyword actions (701), and ability words (207.2c) accurately", () => {
    expect(lookupCrMechanic("Cycling")).toMatchObject({
      ruleKind: "keyword-ability-702",
      ruleNumber: "702.29",
    });
    expect(lookupCrMechanic("Impending")).toMatchObject({
      ruleKind: "keyword-ability-702",
      ruleNumber: "702.176",
    });
    expect(lookupCrMechanic("Spree")).toMatchObject({
      ruleKind: "keyword-ability-702",
      ruleNumber: "702.172",
    });
    expect(lookupCrMechanic("Discover")).toMatchObject({
      ruleKind: "keyword-action-701",
      ruleNumber: "701.57",
    });
    expect(lookupCrMechanic("Surveil")).toMatchObject({
      ruleKind: "keyword-action-701",
      ruleNumber: "701.42",
    });
    expect(lookupCrMechanic("Scry")).toMatchObject({
      ruleKind: "keyword-action-701",
      ruleNumber: "701.18",
    });
    expect(lookupCrMechanic("Proliferate")).toMatchObject({
      ruleKind: "keyword-action-701",
      ruleNumber: "701.27",
    });
    expect(lookupCrMechanic("Channel")).toMatchObject({
      ruleKind: "ability-word-207.2c",
      ruleNumber: "207.2c",
    });
    expect(CR_MECHANICS_REGISTRY.length).toBeGreaterThanOrEqual(45);
  });

  it("prioritizes card.keywords and extracts parameterized costs without falsely triggering on granted keywords", () => {
    const overlord = extractCardMechanics({
      keywords: ["Impending"],
      oracleText: "Impending 4—{1}{G}{G}\nWhenever this permanent enters or attacks, create a land token.",
    });
    expect(overlord).toEqual([
      expect.objectContaining({
        id: "impending",
        ruleKind: "keyword-ability-702",
        ruleNumber: "702.176",
        source: "both",
        parameter: "{1}{G}{G}",
      }),
    ]);

    const boseiju = extractCardMechanics({
      keywords: ["Channel"],
      oracleText: "{T}: Add {G}.\nChannel — {1}{G}, Discard this card: Destroy target artifact, enchantment, or nonbasic land.",
    });
    expect(boseiju).toEqual([
      expect.objectContaining({
        id: "channel",
        ruleKind: "ability-word-207.2c",
        source: "both",
        parameter: "{1}{G}",
      }),
    ]);

    const triome = extractCardMechanics({
      keywords: ["Cycling"],
      oracleText: "This land enters tapped.\nCycling {3}",
    });
    expect(triome[0]).toMatchObject({
      id: "cycling",
      parameter: "{3}",
    });

    // Granted Convoke to other spells (Dazzling Theater) must NOT register innate Convoke
    const theater = extractCardMechanics({
      keywords: [],
      oracleText: "Creature spells you cast have convoke.",
    });
    expect(theater.find((m) => m.id === "convoke")).toBeUndefined();
  });

  it("keeps D-10 AbilityLineFact.kind 5-enum classification 100% aligned with the registry", () => {
    expect(classifyAbilityLineV2("Basic landcycling {2}", "Creature — Dragon")).toBe("activated");
    expect(classifyAbilityLineV2("Channel — {1}{G}, Discard this card: Destroy target artifact.", "Land")).toBe("activated");
    expect(classifyAbilityLineV2("Impending 4—{1}{G}{G}", "Enchantment Creature")).toBe("alternative-cost");
    expect(classifyAbilityLineV2("Evoke {W}", "Creature — Elemental")).toBe("alternative-cost");
    expect(classifyAbilityLineV2("Spree", "Sorcery")).toBe("static");
    expect(classifyAbilityLineV2("Convoke", "Instant")).toBe("static");
  });
});
