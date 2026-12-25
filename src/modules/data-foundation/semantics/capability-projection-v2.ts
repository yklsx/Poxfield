import { z } from "zod";
import {
  intrinsicFactsSchema,
  type IntrinsicFacts,
} from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import {
  capabilityProjectionRules,
  projectCardCapabilities,
  projectFaceActions,
  projectModalModes,
  projectQuotedManaGrant,
} from "./capability-projection";
import type { IntrinsicCapabilitySet } from "../capability-contracts";

export const capabilityProjectionV2Version = "PreparedCapabilityProjection@2";
export { capabilityProjectionRules };

type ReadCard = IntrinsicCapabilitySet["cards"][number];
type CapabilityCard = Omit<ReadCard, "profileSchemaVersion" | "profile"> & {
  profileSchemaVersion: string;
  profile: ReadCard["profile"] | Record<string, unknown>;
};
type Face = IntrinsicFacts["faces"][number];

export type FaceActionV2 =
  | {
      kind: "cast";
      permission: "normal" | "alternative-cost-required" | "express-transformed-or-converted";
      manaCost: string | null;
      manaValueFromFace: number;
      timing: "instant" | "main-phase";
      normalZone: "hand" | null;
    }
  | { kind: "play-land"; permission: "normal"; normalZone: "hand" }
  | { kind: "transform-or-convert"; permission: "express-rule-or-effect"; fromFaceIndex: number }
  | {
      kind: "adventure-cast";
      permission: "normal";
      manaCost: string | null;
      manaValueFromFace: number;
      timing: "instant" | "main-phase";
      normalZone: "hand";
    }
  | {
      kind: "split-cast";
      permission: "normal";
      manaCost: string | null;
      manaValueFromFace: number;
      timing: "instant" | "main-phase";
      normalZone: "hand";
    };

function cardTypes(face: Face) {
  return face.typeLine.split("—")[0].trim().split(/\s+/);
}

/**
 * Project cast/land/transform actions for all standard Commander layouts,
 * adding `split`, `adventure`, `meld`, and `flip` support on top of v1's layouts.
 */
export function projectFaceActionsV2(rawFacts: IntrinsicFacts) {
  const facts = intrinsicFactsSchema.parse(rawFacts);
  if (facts.faces.some((face, index) => face.faceIndex !== index)) {
    throw new Error("Invalid face index in intrinsic facts.");
  }

  if (
    [
      "normal",
      "saga",
      "class",
      "leveler",
      "mutate",
      "prototype",
      "modal_dfc",
      "transform",
    ].includes(facts.layout)
  ) {
    return projectFaceActions(facts);
  }

  const nonpermanent = (types: string[]) => types.includes("Instant") || types.includes("Sorcery");
  const typeLists = facts.faces.map(cardTypes);

  if (
    facts.layout === "split" ||
    facts.layout === "adventure" ||
    facts.layout === "flip" ||
    facts.layout === "meld"
  ) {
    const faces = facts.faces.map((face, index) => {
      const types = typeLists[index];
      const actions: FaceActionV2[] = [];
      if (facts.layout === "split") {
        actions.push({
          kind: "split-cast",
          permission: "normal",
          manaCost: face.manaCost,
          manaValueFromFace: index,
          timing: types.includes("Instant") ? "instant" : "main-phase",
          normalZone: "hand",
        });
      } else if (facts.layout === "adventure") {
        const isAdventureFace = index === 1;
        actions.push({
          kind: isAdventureFace ? "adventure-cast" : "cast",
          permission: "normal",
          manaCost: face.manaCost,
          manaValueFromFace: index,
          timing: types.includes("Instant") ? "instant" : "main-phase",
          normalZone: "hand",
        });
      } else {
        // flip / meld: only face 0 is directly cast/played from hand; face 1 is transformed/melded on battlefield.
        const isFront = index === 0;
        if (types.includes("Land")) {
          if (isFront)
            actions.push({ kind: "play-land", permission: "normal", normalZone: "hand" });
        } else {
          actions.push({
            kind: "cast",
            permission: isFront
              ? face.manaCost
                ? "normal"
                : "alternative-cost-required"
              : "express-transformed-or-converted",
            manaCost: face.manaCost,
            manaValueFromFace: isFront ? 0 : index,
            timing: types.includes("Instant") ? "instant" : "main-phase",
            normalZone: isFront ? "hand" : null,
          });
        }
        if (facts.layout === "flip" && facts.faces.length === 2) {
          actions.push({
            kind: "transform-or-convert",
            permission: "express-rule-or-effect",
            fromFaceIndex: 1 - index,
          });
        }
      }
      return {
        faceIndex: index,
        name: face.name,
        typeLine: face.typeLine,
        factsLocators: [`face[${index}].typeLine`, `face[${index}].manaCost`],
        actions,
      };
    });

    return {
      status: "supported",
      layout: facts.layout,
      nonBattlefieldNonStackFace: 0,
      directEntry: nonpermanent(typeLists[0]) ? "stays-in-origin" : "front-face",
      stackCharacteristics:
        facts.layout === "split" || facts.layout === "adventure" ? "cast-face" : "front-face",
      battlefieldCharacteristics: facts.layout === "flip" ? "face-up" : "front-face",
      permanentSpellResolution: "front-face",
      rules:
        facts.layout === "split"
          ? ["117.1a", "118.6a", "601.2a", "709.2", "709.3"]
          : facts.layout === "adventure"
            ? ["117.1a", "118.6a", "601.2a", "715.2", "715.3"]
            : ["117.1a", "118.6a", "304.4", "305.1", "307.4", "601.2a"],
      faces,
    } as const;
  }

  return {
    status: "unprojected",
    reason: "layout-outside-projection",
    layout: facts.layout,
  } as const;
}

const genericDeclarationShape = z.object({
  abilities: z.array(
    z
      .object({
        abilityKey: z.string(),
        origin: z.object({ faceIndex: z.number().int(), lineIndexes: z.array(z.number().int()) }),
        kind: z.enum(["static", "spell", "triggered", "activated"]),
        functionScope: z.object({ kind: z.string() }).passthrough(),
        ruleNumbers: z.array(z.string()),
        instructions: z.array(
          z
            .object({
              clauseKey: z.string(),
              operation: z.string(),
              statement: z.string(),
              queryKeys: z.array(z.string()),
              quantityKeys: z.array(z.string()).optional(),
              duration: z.string(),
              keyword: z.string().optional(),
            })
            .passthrough(),
        ),
        queries: z.array(
          z
            .object({
              queryKey: z.string(),
              kind: z.string(),
              selection: z.string().optional(),
              perspective: z.string().optional(),
              relation: z.string().optional(),
              qualifier: z.string().nullable().optional(),
              objects: z
                .object({
                  anyOf: z.array(
                    z.object({
                      allOf: z.array(z.object({ kind: z.string(), value: z.unknown().optional() })),
                    }),
                  ),
                })
                .optional(),
            })
            .passthrough(),
        ),
        conditions: z.array(
          z
            .object({
              kind: z.string(),
              statement: z.string(),
              queryKeys: z.array(z.string()).optional(),
            })
            .passthrough(),
        ),
      })
      .passthrough(),
  ),
});

type GenericAbility = z.infer<typeof genericDeclarationShape>["abilities"][number];
type GenericInstruction = GenericAbility["instructions"][number];

const DOUBLER_PATTERNS = [
  {
    pattern:
      /\bif\s+(?:an\s+effect\s+would\s+create\s+one\s+or\s+more\s+tokens|one\s+or\s+more\s+tokens\s+would\s+be\s+created)\b.*\btwice\s+that\s+many\b/i,
    target: "tokens" as const,
    factor: 2,
  },
  {
    pattern:
      /\bif\s+(?:an\s+effect\s+would\s+put\s+one\s+or\s+more\s+(?:[+-]?\d+\/[+-]?\d+\s+)?counters|one\s+or\s+more\s+(?:[+-]?\d+\/[+-]?\d+\s+)?counters\s+would\s+be\s+put)\b.*\btwice\s+that\s+many\b/i,
    target: "counters" as const,
    factor: 2,
  },
  {
    pattern:
      /\bwhenever you tap a (?:land|permanent) for mana\b.*\badds? (?:one additional|an additional)\b/i,
    target: "mana" as const,
    factor: 2,
  },
] as const;

function compileEntryReplacement(
  ability: GenericAbility,
  instruction: GenericInstruction,
  faceLines: Face["abilityLines"],
) {
  const lineText = ability.origin.lineIndexes
    .map((idx) => faceLines.find((l) => l.lineIndex === idx)?.text ?? "")
    .join(" ");
  const st = `${instruction.statement} ${lineText}`;

  // Case 1: Battlefield continuous entry replacement ("Lands you control enter untapped" / "Gates you control enter untapped")
  if (ability.kind === "static" && /enter(?:s|ing)? (?:the battlefield )?untapped/i.test(st)) {
    const query = ability.queries.find(
      (q) => instruction.queryKeys.includes(q.queryKey) && q.kind === "objects",
    );
    const isSelf = query?.selection === "source" || /\bThis land enters\b/i.test(st);
    if (!isSelf && query && query.perspective === "you") {
      const hasGate =
        query.objects?.anyOf.some((b) =>
          b.allOf.some((p) => p.kind === "subtype" && p.value === "Gate"),
        ) || /\bGates you control\b/i.test(st);
      const hasLand =
        query.objects?.anyOf.some((b) =>
          b.allOf.some((p) => p.kind === "card-type" && p.value === "Land"),
        ) || /\blands you control\b/i.test(st);
      if (hasGate || hasLand) {
        return {
          rules: ["614.1d", "614.5", "614.12", "616.1", "616.1e", "616.1f"],
          body: {
            kind: "entry-replacement" as const,
            event: "enter-battlefield" as const,
            sourceWindow: "already-on-battlefield" as const,
            selector: {
              kind: hasGate ? ("gate" as const) : ("land" as const),
              controller: "source-controller" as const,
            },
            incoming: "any" as const,
            result: "untapped" as const,
            competingReplacements: "affected-controller-chooses" as const,
            reevaluateAfterEach: true as const,
            choice: null,
          },
        };
      }
    }
  }

  // Case 2: Self entry replacement ("As ~ enters, you may pay N life. If you don't, it enters tapped.",
  // conditional tapped check/reveal lands, or unconditional enters tapped)
  if (
    ability.kind === "static" &&
    (instruction.operation === "enter-tapped" || instruction.operation === "replacement-effect")
  ) {
    const lifeMatch = /pay (\d+) life.*enters tapped|enters tapped unless you pay (\d+) life/i.exec(
      st,
    );
    if (lifeMatch) {
      const amount = Number(lifeMatch[1] ?? lifeMatch[2]);
      return {
        rules: ["113.6h", "614.1c", "614.12a", "614.5", "614.12", "616.1", "616.1e", "616.1f"],
        body: {
          kind: "entry-replacement" as const,
          event: "enter-battlefield" as const,
          sourceWindow: "as-source-enters" as const,
          selector: { kind: "source-object" as const },
          incoming: "any" as const,
          result: "tapped-if-declined" as const,
          choice: {
            kind: "may-pay-life" as const,
            amount,
            chooser: "entering-object-controller" as const,
            timing: "before-entry" as const,
          },
          competingReplacements: "affected-controller-chooses" as const,
          reevaluateAfterEach: true as const,
        },
      };
    }

    if (/\benters(?: the battlefield)? tapped\b/i.test(st)) {
      const isConditional =
        /\bunless\b|\bif you control\b|\breveal a\b|\byou may reveal\b|\bif you don't\b/i.test(st);
      return {
        rules: ["614.1c", "614.5", "614.12", "616.1"],
        body: {
          kind: "entry-replacement" as const,
          event: "enter-battlefield" as const,
          sourceWindow: "as-source-enters" as const,
          selector: { kind: "source-object" as const },
          incoming: "any" as const,
          result: isConditional ? ("tapped-unless-condition" as const) : ("tapped" as const),
          ...(isConditional ? { conditionStatement: instruction.statement } : {}),
          choice: null,
          competingReplacements: "affected-controller-chooses" as const,
          reevaluateAfterEach: true as const,
        },
      };
    }
  }

  // Case 2b: Effect-embedded enter-tapped (e.g. Farseek, Rampant Growth, Circuitous Route)
  if (
    instruction.operation === "enter-tapped" &&
    /\benters?(?: the battlefield)? tapped\b/i.test(st)
  ) {
    return {
      rules: ["614.1c", "614.12"],
      body: {
        kind: "entry-replacement" as const,
        event: "enter-battlefield" as const,
        sourceWindow: "effect-resolution" as const,
        selector: { kind: "effect-put-object" as const },
        incoming: "any" as const,
        result: "tapped" as const,
        choice: null,
        competingReplacements: "affected-controller-chooses" as const,
        reevaluateAfterEach: true as const,
      },
    };
  }

  // Case 2c: Enter-with-counters replacement (Sagas, Planeswalkers, Hydra/counter permanents)
  if (
    instruction.operation === "replacement-effect" &&
    (/\benters?(?: the battlefield)? with\b.*\bcounters?\b/i.test(st) ||
      /\bas this saga(?:\s*\([^)]*\))?\s+enters\b.*\b(?:choose a number|lore counter)\b/i.test(st))
  ) {
    return {
      rules: ["614.1c", "714.3a"],
      body: {
        kind: "entry-with-counters" as const,
        statement: instruction.statement,
      },
    };
  }

  // Case 2d: Enter-as-a-copy replacement (Clones, Vesuva, Echoing Deeps, etc.)
  if (
    instruction.operation === "replacement-effect" &&
    /\benters?(?: the battlefield)? as a copy of\b/i.test(st)
  ) {
    return {
      rules: ["614.1c", "707.2", "707.5"],
      body: {
        kind: "entry-as-copy" as const,
        optional: /\bmay\b/i.test(st),
        statement: instruction.statement,
      },
    };
  }

  // Case 2e: Draw replacement effect (Abundance, Sylvan Library, Dredge, etc.)
  if (
    instruction.operation === "replacement-effect" &&
    /\bif (?:you|a player|an opponent) would draw\b.*\binstead\b/i.test(st)
  ) {
    return {
      rules: ["614.1a", "614.6", "121.6"],
      body: {
        kind: "draw-replacement" as const,
        optional: /\bmay\b/i.test(st),
        statement: instruction.statement,
      },
    };
  }

  // Case 3: Replacement doublers (tokens / counters / mana)
  for (const doubler of DOUBLER_PATTERNS) {
    if (doubler.pattern.test(st)) {
      return {
        rules: ability.ruleNumbers,
        body: {
          kind: "multiplier-replacement" as const,
          target: doubler.target,
          factor: doubler.factor,
          statement: instruction.statement,
        },
      };
    }
  }

  // Case 3b: Native v12 operations (rule-aligned-declarations@12) cleanly separated from replacement-effect / extra-turn
  if (instruction.operation === "trigger-multiplier") {
    return {
      rules: ability.ruleNumbers.length > 0 ? ability.ruleNumbers : ["603.2d"],
      body: {
        kind: "trigger-multiplier-replacement" as const,
        additionalTriggers: 1,
        statement: instruction.statement,
      },
    };
  }
  if (instruction.operation === "continuous-rule-modification") {
    return {
      rules: ability.ruleNumbers.length > 0 ? ability.ruleNumbers : ["611.1"],
      body: {
        kind: "rule-replacement" as const,
        statement: instruction.statement,
      },
    };
  }
  if (instruction.operation === "extra-phase") {
    return {
      rules: ability.ruleNumbers.length > 0 ? ability.ruleNumbers : ["500.8"],
      body: {
        kind: "extra-phase" as const,
        phase: /\bcombat\b/i.test(st) ? ("combat" as const) : ("other" as const),
        statement: instruction.statement,
      },
    };
  }
  if (instruction.operation === "room-procedure") {
    return {
      rules: ability.ruleNumbers.length > 0 ? ability.ruleNumbers : ["709.5a", "709.5e", "116.2m"],
      body: {
        kind: "rule-replacement" as const,
        statement: instruction.statement,
      },
    };
  }
  if (instruction.operation === "lose-game") {
    return {
      rules: ability.ruleNumbers.length > 0 ? ability.ruleNumbers : ["104.3e"],
      body: {
        kind: "lose-game" as const,
        statement: instruction.statement,
      },
    };
  }
  if (instruction.operation === "change-control") {
    return {
      rules: ability.ruleNumbers.length > 0 ? ability.ruleNumbers : ["613.1b"],
      body: {
        kind: "change-control" as const,
        statement: instruction.statement,
      },
    };
  }
  if (instruction.operation === "attach") {
    return {
      rules: ability.ruleNumbers.length > 0 ? ability.ruleNumbers : ["701.3a"],
      body: {
        kind: "attach" as const,
        statement: instruction.statement,
      },
    };
  }
  if (instruction.operation === "unattach") {
    return {
      rules: ability.ruleNumbers.length > 0 ? ability.ruleNumbers : ["701.3d"],
      body: {
        kind: "unattach" as const,
        statement: instruction.statement,
      },
    };
  }
  if (instruction.operation === "look-select") {
    return {
      rules: ability.ruleNumbers.length > 0 ? ability.ruleNumbers : ["701.20e"],
      body: {
        kind: "library-selection" as const,
        statement: instruction.statement,
      },
    };
  }
  if (instruction.operation === "reminder-text") {
    return {
      rules: ability.ruleNumbers.length > 0 ? ability.ruleNumbers : ["207.2a"],
      body: {
        kind: "reminder-text" as const,
        statement: instruction.statement,
      },
    };
  }
  if (instruction.operation === "create-emblem") {
    return {
      rules: ability.ruleNumbers.length > 0 ? ability.ruleNumbers : ["114.1"],
      body: {
        kind: "create-emblem" as const,
        statement: instruction.statement,
      },
    };
  }
  if (instruction.operation === "change-target") {
    return {
      rules: ability.ruleNumbers.length > 0 ? ability.ruleNumbers : ["115.7a"],
      body: {
        kind: "change-target" as const,
        statement: instruction.statement,
      },
    };
  }
  if (
    instruction.operation === "set-designation" ||
    instruction.operation === "fight" ||
    instruction.operation === "grant-ability" ||
    instruction.operation === "proliferate" ||
    instruction.operation === "phase-out" ||
    instruction.operation === "transform" ||
    instruction.operation === "prevent-damage" ||
    instruction.operation === "tap-or-untap" ||
    instruction.operation === "copy-card" ||
    instruction.operation === "end-turn" ||
    instruction.operation === "roll-die" ||
    instruction.operation === "flip-coin" ||
    instruction.operation === "exert" ||
    instruction.operation === "manifest" ||
    instruction.operation === "explore" ||
    instruction.operation === "connive" ||
    instruction.operation === "populate" ||
    instruction.operation === "investigate" ||
    instruction.operation === "incubate" ||
    instruction.operation === "cloak" ||
    instruction.operation === "suspect" ||
    instruction.operation === "forage" ||
    instruction.operation === "vote" ||
    instruction.operation === "venture" ||
    instruction.operation === "become-monarch" ||
    instruction.operation === "take-initiative" ||
    instruction.operation === "detain" ||
    instruction.operation === "activation-restriction" ||
    instruction.operation === "copy-ability" ||
    instruction.operation === "untap-restriction" ||
    instruction.operation === "pay-mana" ||
    instruction.operation === "airbend" ||
    instruction.operation === "end-phase" ||
    instruction.operation === "put-sticker"
  ) {
    return {
      rules: ability.ruleNumbers.length > 0 ? ability.ruleNumbers : ["608.2c"],
      body: {
        kind: instruction.operation,
        statement: instruction.statement,
      },
    };
  }

  // Case 4: General structured replacement effects (spell-copy amplification, zone/exile replacements,
  // entry choices, Room door unlock-on-entry, and legacy @1-@11 continuous rule modifications).
  if (instruction.operation === "replacement-effect") {
    if (
      /\bif\s+you\s+would\s+copy\s+a\s+spell\b.*\b(?:additional\s+time|plus\s+an\s+additional)\b/i.test(
        st,
      )
    ) {
      return {
        rules: ["614.1a", "707.10"],
        body: {
          kind: "spell-copy-replacement" as const,
          additionalCopies: 1,
          statement: instruction.statement,
        },
      };
    }
    if (
      /\bexile\s+(?:it|that\s+(?:card|permanent|spell)|this\s+(?:card|permanent|spell)|them)\s+instead\b/i.test(
        st,
      )
    ) {
      return {
        rules: ["614.1a", "614.6"],
        body: {
          kind: "exile-replacement" as const,
          statement: instruction.statement,
        },
      };
    }
    if (
      /\b(?:put|return)\s+(?:this\s+card|it)\s+(?:into|to)\s+(?:your|its\s+owner['’]s)\s+hand\s+instead\b/i.test(
        st,
      )
    ) {
      return {
        rules: ["614.1a", "702.27a"],
        body: {
          kind: "zone-replacement" as const,
          destination: "hand" as const,
          statement: instruction.statement,
        },
      };
    }
    if (/\bas\s+[^.\n]+\s+enters\b.*\bchoose\b/i.test(st)) {
      return {
        rules: ["614.1c", "614.12"],
        body: {
          kind: "entry-choice" as const,
          statement: instruction.statement,
        },
      };
    }
    if (/\btriggers?\s+an\s+additional\s+time\b/i.test(st)) {
      return {
        rules: ability.ruleNumbers.length > 0 ? ability.ruleNumbers : ["603.2d"],
        body: {
          kind: "trigger-multiplier-replacement" as const,
          additionalTriggers: 1,
          statement: instruction.statement,
        },
      };
    }
    if (
      /\b(?:no\s+maximum\s+hand\s+size|don't\s+lose\s+the\s+game|can't\s+gain\s+life|doesn't\s+untap|won't\s+untap|can't\s+be\s+removed|skip\s+your\s+draw\s+step|becomes?\s+unlocked\s+as\s+this|enters\s+(?:the\s+battlefield\s+)?unlocked|overload\s+cost\s+was\s+paid|change\s+"target"\s+in\s+its\s+text\s+to\s+"each"|unspent\s+[^.\n]*mana[^.\n]*(?:from\s+emptying|isn't\s+lost|doesn't\s+empty)|don't\s+lose\s+unspent\s+[^.\n]*mana|deck\s+can\s+have\s+any\s+number\s+of\s+cards\s+named|deck-construction\s+exception|instead)\b/i.test(
        st,
      )
    ) {
      return {
        rules: ability.ruleNumbers.length > 0 ? ability.ruleNumbers : ["614.1"],
        body: {
          kind: "rule-replacement" as const,
          statement: instruction.statement,
        },
      };
    }
  }
  return null;
}

function normalizeClauseTokens(text: string): Set<string> {
  const stop = new Set([
    "a",
    "an",
    "the",
    "you",
    "your",
    "to",
    "of",
    "and",
    "or",
    "in",
    "on",
    "that",
    "it",
    "this",
  ]);
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9+/\s-]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stop.has(w));
  return new Set(words);
}

function compileModalFromLines(ability: GenericAbility, faceLines: Face["abilityLines"]) {
  const modeLines = ability.origin.lineIndexes
    .map((idx) => faceLines.find((l) => l.lineIndex === idx)?.text ?? "")
    .filter((text) => /^•\s+/.test(text));
  if (!modeLines.length) return null;

  const headerLine =
    ability.origin.lineIndexes
      .map((idx) => faceLines.find((l) => l.lineIndex === idx)?.text ?? "")
      .find((text) => /\bchoose\b/i.test(text)) ?? "";
  const minimum = /\bchoose one or both\b|\bchoose one or more\b|\bchoose one\b/i.test(headerLine)
    ? 1
    : /\bchoose two\b/i.test(headerLine)
      ? 2
      : 1;
  const maximum = /\bchoose one or both\b/i.test(headerLine)
    ? modeLines.length
    : /\bchoose one or more\b/i.test(headerLine)
      ? modeLines.length
      : /\bchoose two\b/i.test(headerLine)
        ? 2
        : 1;
  const repeat = /\bmore than once\b/i.test(headerLine);

  const nonChoice = ability.instructions.filter((item) => item.operation !== "choice");
  const modeTokens = modeLines.map((line) =>
    normalizeClauseTokens(line.replace(/^•\s+(?:\+\s+\{[^}]+\}\s+—\s+)?/, "")),
  );
  const assignedClauses: string[][] = modeLines.map(() => []);
  const assignedTargets: Set<string>[] = modeLines.map(() => new Set<string>());

  const addClauseToMode = (modeIdx: number, item: GenericInstruction) => {
    assignedClauses[modeIdx].push(item.clauseKey);
    for (const qKey of item.queryKeys) {
      const q = ability.queries.find((cand) => cand.queryKey === qKey);
      if (q && q.kind === "objects" && q.selection === "target") {
        assignedTargets[modeIdx].add(q.queryKey);
      }
    }
  };

  if (nonChoice.length === modeLines.length) {
    nonChoice.forEach((item, idx) => addClauseToMode(idx, item));
  } else {
    let cursor = 0;
    for (const item of nonChoice) {
      const instTokens = normalizeClauseTokens(item.statement);
      let bestMode = cursor;
      let bestScore = -1;
      for (let m = cursor; m < modeLines.length; m += 1) {
        let overlap = 0;
        for (const tok of instTokens) {
          if (modeTokens[m].has(tok)) overlap += 1;
        }
        const score = instTokens.size > 0 ? overlap / instTokens.size : 0;
        if (score > bestScore) {
          bestScore = score;
          bestMode = m;
        }
      }
      addClauseToMode(bestMode, item);
      cursor = bestMode;
    }
  }

  const modes = projectModalModes(
    modeLines.map((sourceLine, index) => ({
      id: `mode-${index + 1}`,
      sourceLine,
      clauses: assignedClauses[index],
      targets: [...assignedTargets[index]],
    })),
  );
  return {
    rules: ["603.3c", "700.2", "700.2b", "700.2c", "700.2h"],
    body: {
      kind: "modal" as const,
      choose: {
        minimum,
        maximum,
        repeat,
        timing: ability.kind === "spell" ? "cast-spell" : "put-trigger-on-stack",
      },
      modes,
    },
  };
}

function compileCostReduction(ability: GenericAbility, instruction: GenericInstruction) {
  if (instruction.operation !== "cost-reduction") return null;
  const st = instruction.statement;
  const spellQuery =
    ability.queries.find(
      (q) => instruction.queryKeys.includes(q.queryKey) && q.kind === "objects",
    ) ?? null;
  const braceMatch = /\{(\d+)\}\s+less/i.exec(st);
  const digitMatch = /\bcosts?\s+(\d+)\s+less\b/i.exec(st);
  const wordMatch = /\bcosts?\s+(one|two|three|four)\s+less\b/i.exec(st);
  const wordNums: Record<string, number> = { one: 1, two: 2, three: 3, four: 4 };
  const genericAmount = braceMatch
    ? Number(braceMatch[1])
    : digitMatch
      ? Number(digitMatch[1])
      : wordMatch
        ? (wordNums[wordMatch[1].toLowerCase()] ?? 1)
        : /\b(?:x|variable)\b/i.test(st)
          ? null
          : 1;

  const isSelfOnly =
    /\bthis (?:spell|ability) costs?\b|\bcast this spell\b|\bactivate this ability\b|\bundaunted\b/i.test(
      st,
    ) || spellQuery?.selection === "source";

  return {
    rules: ["118.7", "118.7a", "601.2f"],
    body: {
      kind: "cost-reduction" as const,
      genericAmount,
      spellQueryKey: spellQuery?.queryKey ?? null,
      isSelfOnly,
      duration: instruction.duration,
      statement: st,
    },
  };
}

function compileGrantLandTypes(
  ability: GenericAbility,
  instruction: GenericInstruction,
  faceLines: Face["abilityLines"],
) {
  if (instruction.operation !== "grant-land-types") return null;
  const lineText = ability.origin.lineIndexes
    .map((idx) => faceLines.find((l) => l.lineIndex === idx)?.text ?? "")
    .join(" ");
  const st = `${instruction.statement} ${lineText}`;
  const allBasic = /\bevery basic land type\b|\ball basic land types\b/i.test(st);
  const allNonbasic = /\bevery nonbasic land type\b/i.test(st);
  const subtypes = allBasic
    ? ["Plains", "Island", "Swamp", "Mountain", "Forest"]
    : allNonbasic
      ? ["nonbasic-land-types"]
      : ["Plains", "Island", "Swamp", "Mountain", "Forest"].filter((t) =>
          new RegExp(`\\b${t}s?\\b`, "i").test(st),
        );
  const preserveExisting = /\bin addition to\b/i.test(st);
  const scope = /\blands you control\b/i.test(st)
    ? ("lands-you-control" as const)
    : /\beach land\b|\ball lands\b/i.test(st)
      ? ("all-lands" as const)
      : /\bnonbasic lands\b/i.test(st)
        ? ("nonbasic-lands" as const)
        : ("source-object" as const);
  return {
    rules: ["305.7", "613.1d"],
    body: {
      kind: "grant-land-types" as const,
      scope,
      subtypes: subtypes.length > 0 ? subtypes : ["chosen-basic-land-type"],
      preserveExisting,
      statement: instruction.statement,
    },
  };
}

function compileAlternativeCost(ability: GenericAbility, instruction: GenericInstruction) {
  if (instruction.operation !== "alternative-cost") return null;
  const st = instruction.statement.replace(/[\u2018\u2019]/g, "'");
  const spellQuery = ability.queries.find(
    (q) => instruction.queryKeys.includes(q.queryKey) && q.kind === "objects",
  );
  if (/pay life equal to (?:its|the spell's) mana value/i.test(st) && spellQuery) {
    return {
      rules: ["118.9", "118.9a", "118.9c", "118.9d", "601.2b", "601.2f"],
      body: {
        kind: "alternative-cast-cost" as const,
        spellQueryKey: spellQuery.queryKey,
        window: "your-turn" as const,
        maximumPerTurn: /\bonce each of your turns\b/i.test(st) ? 1 : 99,
        limitScope: "source-object" as const,
        cost: { kind: "life" as const, amount: "spell-mana-value" as const },
        optional: true as const,
        timing: "announce-on-cast" as const,
      },
    };
  }
  if (/spend mana as though it were mana of any (?:color|type)/i.test(st)) {
    return {
      rules: ["118.9", "601.2f"],
      body: {
        kind: "mana-spending-permission" as const,
        anyColor: true as const,
        statement: instruction.statement,
      },
    };
  }
  if (
    /rather than (?:pay(?:ing)? )?(?:this (?:spell|card)'s|its|the) mana cost|without paying (?:its|their|the) mana cost|\balternative cost\b|\b(?:escape|flashback|overload|mutate|impending|dash|plot|foretell|spectacle|madness|miracle|prototype|bestow|cleave|evoke)\b/i.test(
      st,
    )
  ) {
    return {
      rules: ["118.9", "118.9a", "601.2b", "601.2f"],
      body: {
        kind: "alternative-cast-cost" as const,
        spellQueryKey: spellQuery?.queryKey ?? null,
        cost: { kind: "declared-alternative" as const, statement: instruction.statement },
        optional: true as const,
        timing: "announce-on-cast" as const,
      },
    };
  }
  return null;
}

function compileGeneralChoice(ability: GenericAbility, instruction: GenericInstruction) {
  if (instruction.operation !== "choice") return null;
  const st = instruction.statement.replace(/[\u2018\u2019]/g, "'");

  if (/\bx\b.*\b(?:cannot|can't)\s+be\s+(?:greater|less|more)\s+than\b|\bvalue of x\b/i.test(st)) {
    return {
      rules: ["107.3a", "601.2b"],
      body: {
        kind: "variable-x-constraint" as const,
        statement: instruction.statement,
      },
    };
  }

  // Intrinsic keyword statement occasionally placed under choice operation
  const kwMatch =
    /\b(?:this creature|this source|it) has (deathtouch|defender|double strike|first strike|flash|flying|haste|hexproof|indestructible|lifelink|menace|reach|shroud|trample|vigilance|ward)\b/i.exec(
      st,
    );
  if (kwMatch) {
    return {
      rules: ["113.10", "702.1"],
      body: {
        kind: "grant-ability" as const,
        recipient: { kind: "source-object" as const },
        recipientSet: "dynamic" as const,
        duration: "while-source-battlefield" as const,
        granted: { kind: "keyword" as const, keyword: kwMatch[1].toLowerCase() },
      },
    };
  }

  if (/\bsurveil\b|\bscry\b|\blook at the top\b/i.test(st)) {
    return {
      rules: ["701.18", "701.42"],
      body: {
        kind: "library-selection" as const,
        statement: instruction.statement,
      },
    };
  }

  if (/\bas\s+[^.\n]+\benters\b.*\bchoose\b/i.test(st)) {
    return {
      rules: ["614.1c", "614.12"],
      body: {
        kind: "entry-choice" as const,
        statement: instruction.statement,
      },
    };
  }

  if (/\bchoose\b.*\bmodes?\b/i.test(st)) {
    return {
      rules: ["700.2", "700.2a"],
      body: {
        kind: "modal-choice" as const,
        statement: instruction.statement,
      },
    };
  }

  if (/\bflip\s+a\s+coin\b/i.test(st)) {
    return {
      rules: ["705.1"],
      body: {
        kind: "player-choice" as const,
        optional: false,
        statement: instruction.statement,
      },
    };
  }

  if (/\block\s+or\s+unlock\b|\bunlock\s+a\s+(?:locked\s+)?door\b/i.test(st)) {
    return {
      rules: ["709.5e"],
      body: {
        kind: "player-choice" as const,
        optional: /\bmay\b/i.test(st),
        statement: instruction.statement,
      },
    };
  }

  if (/\bphyrexian\b|\bpaid\s+with\s+either\b|\bpay\s+2\s+life\b/i.test(st)) {
    return {
      rules: ["107.4f"],
      body: {
        kind: "player-choice" as const,
        optional: true,
        statement: instruction.statement,
      },
    };
  }

  if (/\bchange\s+(?:the\s+)?(?:single\s+)?targets?\b|\bchoose\s+new\s+targets?\b/i.test(st)) {
    return {
      rules: ability.ruleNumbers.length > 0 ? ability.ruleNumbers : ["115.7"],
      body: {
        kind: "player-choice" as const,
        optional: /\bmay\b/i.test(st),
        statement: instruction.statement,
      },
    };
  }

  if (
    /\brecord\s+the\s+chosen\b|\bchosen\s+(?:card\s+type|creature\s+type|color|name)\b/i.test(st)
  ) {
    return {
      rules: ability.ruleNumbers.length > 0 ? ability.ruleNumbers : ["607.2d"],
      body: {
        kind: "entry-choice" as const,
        statement: instruction.statement,
      },
    };
  }

  if (/\bchoose\b|\bchooses\b|\byou may\b|\brepeat\b/i.test(st)) {
    return {
      rules: ["608.2d"],
      body: {
        kind: "player-choice" as const,
        optional: /\bmay\b/i.test(st),
        statement: instruction.statement,
      },
    };
  }

  return null;
}

function compileKeywordGrant(ability: GenericAbility, instruction: GenericInstruction) {
  if (instruction.operation !== "grant-keyword") return null;
  const inferredKw =
    instruction.keyword ??
    /\b(?:have|has|gain|gains)\s+(deathtouch|defender|double strike|first strike|flash|flying|haste|hexproof|indestructible|lifelink|menace|reach|shroud|trample|vigilance|ward)\b/i
      .exec(instruction.statement)?.[1]
      ?.toLowerCase() ??
    null;
  if (!inferredKw) return null;
  const finiteResolutionDurations = new Set([
    "end-of-turn",
    "until-end-of-next-turn",
    "end-of-combat",
    "until-your-next-turn",
  ]);
  const isFiniteDuration = finiteResolutionDurations.has(instruction.duration);
  const duration = isFiniteDuration
    ? (instruction.duration as
        "end-of-turn" | "until-end-of-next-turn" | "end-of-combat" | "until-your-next-turn")
    : ability.kind === "static" ||
        [
          "while-source-battlefield",
          "while-attached",
          "indefinite",
          "as-long-as",
          "until-leaves",
          "permanent",
          "intrinsic",
          "static",
        ].includes(instruction.duration)
      ? ("while-source-battlefield" as const)
      : null;
  if (!duration) return null;

  const targetQueryKey = instruction.queryKeys.find((k) =>
    ability.queries.some((q) => q.queryKey === k && q.kind === "objects"),
  );
  const recipient = targetQueryKey
    ? { kind: "query" as const, queryKey: targetQueryKey }
    : { kind: "source-object" as const };
  return {
    rules: isFiniteDuration ? ["113.10", "611.2a", "611.2c"] : ["113.10", "611.3a", "611.3b"],
    body: {
      kind: "grant-ability" as const,
      recipient,
      recipientSet: isFiniteDuration ? ("fixed-on-resolution" as const) : ("dynamic" as const),
      duration,
      granted: { kind: "keyword" as const, keyword: inferredKw },
    },
  };
}

function compileLinkedExileCopy(ability: GenericAbility, instruction: GenericInstruction) {
  if (instruction.operation !== "copy-token") return null;
  const hasExile = ability.instructions.some((c) => c.operation === "exile-linked");
  const targetQuery = ability.queries.find(
    (q) =>
      instruction.queryKeys.includes(q.queryKey) &&
      q.kind === "objects" &&
      q.selection === "target",
  );
  if (!hasExile || !targetQuery) return null;
  return {
    rules: ["603.3d", "608.2b", "707.2"],
    body: {
      kind: "linked-exile-copy" as const,
      target: {
        queryKey: targetQuery.queryKey,
        minimum: 0,
        maximum: 1,
        timing: "put-trigger-on-stack" as const,
      },
      resolution: {
        requireLegalTarget: true as const,
        order: ["exile-target", "copy-exiled-card"] as const,
        noTarget: "no-copy" as const,
      },
    },
  };
}

function compileCastHistoryCondition(
  _ability: GenericAbility,
  condition: GenericAbility["conditions"][number],
) {
  if (condition.kind !== "intervening-if") return null;
  if (/\bwas cast\b/i.test(condition.statement)) {
    return {
      rules: ["603.4", "608.3a", "608.3f"],
      body: {
        kind: "cast-history-condition" as const,
        object: "entering-source" as const,
        caster: "ability-controller" as const,
        checks: ["trigger", "resolution"] as const,
      },
    };
  }
  return {
    rules: ["603.4"],
    body: {
      kind: "intervening-if-condition" as const,
      statement: condition.statement,
      checks: ["trigger", "resolution"] as const,
    },
  };
}

function v1LineKind(
  line: string,
  typeLine: string,
): IntrinsicFacts["faces"][number]["abilityLines"][number]["kind"] {
  if (
    /rather than pay|without paying|alternative cost/i.test(line) ||
    /^(?:Bestow|Cleave|Dash|Disturb|Escape|Evoke|Flashback|Foretell|Madness|Miracle|Mutate|Overload|Plot|Prototype|Spectacle)\b/i.test(
      line,
    )
  )
    return "alternative-cost";
  if (/^(?:[^\n—:]+\s+—\s+)?(?:When|Whenever|At)\b/i.test(line)) return "triggered";
  if (
    /:/.test(line) ||
    /^(?:Cycling|[A-Za-z]+cycling|Channel|Crew|Equip|Forecast|Level up|Ninjutsu|Reconfigure|Reinforce|Scavenge|Transmute|Unearth)\b/i.test(
      line,
    )
  )
    return "activated";
  if (/\b(Instant|Sorcery)\b/.test(typeLine)) return "spell";
  return "static";
}

function v12LineKind(
  line: string,
  typeLine: string,
): "static" | "triggered" | "activated" | "spell" | "alternative-cost" {
  const trimmed = line.trim();
  if (
    /rather than pay|without paying|alternative cost/i.test(trimmed) ||
    /^(?:Bestow|Cleave|Dash|Disturb|Escape|Evoke|Flashback|Foretell|Madness|Miracle|Mutate|Overload|Plot|Prototype|Spectacle)\b/i.test(
      trimmed,
    )
  )
    return "alternative-cost";
  if (/^•\s+/.test(trimmed)) return /\b(Instant|Sorcery)\b/.test(typeLine) ? "spell" : "static";
  if (/^\[[+-]?\d+\]:/.test(trimmed)) return "activated";
  if (/^(?:[^\n—:]+\s+—\s+)?(?:When|Whenever|At)\b/i.test(trimmed)) return "triggered";
  const outer = trimmed
    .replace(/\([^()]*\)/g, " ")
    .replace(/"[^"]*"/g, " ")
    .replace(/“[^”]*”/g, " ");
  if (/^(?:As |If [^.\n]+ would )/i.test(trimmed) && !/:/.test(outer)) return "static";
  if (
    /:/.test(outer) ||
    /^(?:Cycling|[A-Za-z]+cycling|Channel|Crew|Equip|Forecast|Level up|Ninjutsu|Reconfigure|Reinforce|Scavenge|Transmute|Unearth)\b/i.test(
      trimmed,
    )
  )
    return "activated";
  if (/\b(Instant|Sorcery)\b/.test(typeLine)) return "spell";
  return "static";
}

function resolveFactsForReviewedCard(facts: IntrinsicFacts, card: CapabilityCard): IntrinsicFacts {
  if (facts.oracleId !== card.oracleId || hash(facts) === card.factsHash) return facts;
  // Allow D-10@1.3.0+ line-classification upgrades when every field except `abilityLines[].kind` matches D-10@1.2.0 or V1's factsHash.
  for (const classifier of [v12LineKind, v1LineKind]) {
    const compat: IntrinsicFacts = {
      ...facts,
      faces: facts.faces.map((face) => ({
        ...face,
        abilityLines: face.abilityLines.map((line) => ({
          ...line,
          kind: classifier(line.text, face.typeLine),
        })),
      })),
    };
    if (hash(compat) === card.factsHash) return compat;
  }
  return facts;
}

/**
 * Generic AST capability projection (`PreparedCapabilityProjection@2`).
 * Reuses v1 exact reviewed projections when present, and falls back to AST compilation
 * across any card profile without requiring hardcoded `profileHash` entries.
 */
export function projectCardCapabilitiesV2({
  facts,
  card,
}: {
  facts: IntrinsicFacts;
  card: CapabilityCard;
}) {
  const verifiedFacts = resolveFactsForReviewedCard(facts, card);
  const base = projectCardCapabilities({ facts: verifiedFacts, card });
  const actions = projectFaceActionsV2(facts);

  const parsed = genericDeclarationShape.safeParse(card.profile);
  if (!parsed.success) {
    // Handle legacy RuleAlignedIntrinsicProfile@2 static `grant-keyword` effects (e.g. Archon of Sun's Grace)
    const legacyAbilities = (card.profile as { abilities?: Array<Record<string, unknown>> } | null)
      ?.abilities;
    if (Array.isArray(legacyAbilities)) {
      const legacyExtra: Array<
        Record<string, unknown> & { evidence: (typeof base.expressions)[number]["evidence"] }
      > = [];
      const legacyCoverage = [...base.coverage];
      for (const [abilityIndex, ability] of legacyAbilities.entries()) {
        const effect = ability?.effect as
          { kind?: string; keyword?: string; objects?: unknown } | undefined;
        const origin = base.abilities[abilityIndex];
        if (
          !origin ||
          ability?.kind !== "static" ||
          effect?.kind !== "grant-keyword" ||
          typeof effect.keyword !== "string"
        )
          continue;
        const locator = `${origin.pointer}/effect`;
        const covIdx = legacyCoverage.findIndex(
          (c) => c.evidence.locator === locator && c.status === "unprojected",
        );
        if (covIdx >= 0) {
          const evidence = legacyCoverage[covIdx].evidence;
          legacyExtra.push({
            kind: "keyword-grant",
            keyword: effect.keyword,
            ...(effect.objects ? { objects: effect.objects } : {}),
            rules: Array.isArray(ability.ruleNumbers) ? ability.ruleNumbers : ["604.1", "613.1f"],
            evidence,
          });
          legacyCoverage[covIdx] = { ...legacyCoverage[covIdx], status: "projected" };
        }
      }
      if (legacyExtra.length > 0) {
        return {
          ...base,
          projectionVersion: capabilityProjectionV2Version,
          actions,
          expressions: [...base.expressions, ...legacyExtra],
          coverage: legacyCoverage,
        };
      }
    }
    return { ...base, projectionVersion: capabilityProjectionV2Version, actions };
  }

  const existingByLocator = new Set(base.expressions.map((e) => e.evidence.locator));
  const extraExpressions: Array<
    Record<string, unknown> & {
      evidence: (typeof base.expressions)[number]["evidence"];
      grantedAbilityId?: string;
    }
  > = [];
  const nextCoverage = [...base.coverage];

  const markProjected = (
    locator: string,
    kind: string,
    evidence: (typeof base.expressions)[number]["evidence"],
  ) => {
    let found = false;
    for (let i = 0; i < nextCoverage.length; i += 1) {
      if (nextCoverage[i].evidence.locator === locator) {
        found = true;
        if (nextCoverage[i].status === "unprojected") {
          nextCoverage[i] = { ...nextCoverage[i], status: "projected" };
        }
      }
    }
    if (!found) {
      nextCoverage.push({ kind, status: "projected", evidence });
    }
  };

  for (const [abilityIndex, ability] of parsed.data.abilities.entries()) {
    const origin = base.abilities[abilityIndex];
    const face = facts.faces.find((f) => f.faceIndex === ability.origin.faceIndex);
    if (!origin || !face) continue;

    for (const [pos, instruction] of ability.instructions.entries()) {
      const locator = `${origin.pointer}/instructions/${pos}`;
      if (existingByLocator.has(locator)) continue;

      const compiled =
        compileEntryReplacement(ability, instruction, face.abilityLines) ??
        (instruction.operation === "choice"
          ? (compileModalFromLines(ability, face.abilityLines) ??
            compileGeneralChoice(ability, instruction))
          : null) ??
        compileCostReduction(ability, instruction) ??
        compileGrantLandTypes(ability, instruction, face.abilityLines) ??
        compileAlternativeCost(ability, instruction) ??
        compileKeywordGrant(ability, instruction) ??
        compileLinkedExileCopy(ability, instruction) ??
        (ability.kind === "static" &&
        instruction.operation === "change-characteristics" &&
        instruction.queryKeys.length === 1
          ? (() => {
              const lineText =
                face.abilityLines.find((l) => l.lineIndex === ability.origin.lineIndexes[0])
                  ?.text ?? "";
              const grant = projectQuotedManaGrant(
                lineText,
                instruction.statement,
                instruction.queryKeys[0],
              );
              return grant
                ? {
                    rules: ["113.10", "113.10a", "302.6", "605.1a", "605.3b", "611.3a", "611.3b"],
                    body: grant,
                  }
                : null;
            })()
          : null);

      if (!compiled) continue;
      const evidence = {
        oracleId: card.oracleId,
        semanticKey: card.semanticKey,
        profileHash: card.profileHash,
        definitionId: origin.definitionId,
        abilityKey: ability.abilityKey,
        faceIndex: face.faceIndex,
        locator,
        sourceLines: origin.sourceLines,
        ruleNumbers: compiled.rules,
      };
      markProjected(locator, instruction.operation, evidence);
      extraExpressions.push({
        ...compiled.body,
        ...(compiled.body.kind === "grant-ability"
          ? { grantedAbilityId: `grant:${hash({ definitionId: origin.definitionId, locator })}` }
          : {}),
        evidence,
      });
    }

    for (const [pos, condition] of ability.conditions.entries()) {
      const locator = `${origin.pointer}/conditions/${pos}`;
      if (existingByLocator.has(locator)) continue;
      const compiled = compileCastHistoryCondition(ability, condition);
      if (!compiled) continue;
      const evidence = {
        oracleId: card.oracleId,
        semanticKey: card.semanticKey,
        profileHash: card.profileHash,
        definitionId: origin.definitionId,
        abilityKey: ability.abilityKey,
        faceIndex: face.faceIndex,
        locator,
        sourceLines: origin.sourceLines,
        ruleNumbers: compiled.rules,
      };
      markProjected(locator, condition.kind, evidence);
      extraExpressions.push({
        ...compiled.body,
        evidence,
      });
    }
  }

  return {
    ...base,
    projectionVersion: capabilityProjectionV2Version,
    actions,
    expressions: [...base.expressions, ...extraExpressions],
    coverage: nextCoverage,
  };
}
