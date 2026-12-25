import { z } from "zod";
import {
  intrinsicFactsSchema,
  type IntrinsicFacts,
} from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import { declarationScopeSchema } from "@/lib/analysis-v2/intrinsic-semantics/rules-declarations";
import { ruleAlignedProfileV2Schema } from "@/lib/analysis-v2/intrinsic-semantics/rules-grammar-v2";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import type { IntrinsicCapabilitySet } from "../capability-contracts";

export const capabilityProjectionVersion = "PreparedCapabilityProjection@1";
export const capabilityProjectionRules = {
  version: "2026-09-25",
  sha256: "8d860e451f20f38865b725b42d82feb714c725373dd8f3b32b8652b3eeb070ca",
} as const;

type ReadCard = IntrinsicCapabilitySet["cards"][number];
type CapabilityCard = Omit<ReadCard, "profileSchemaVersion" | "profile"> & {
  profileSchemaVersion: string;
  profile: ReadCard["profile"] | Record<string, unknown>;
};
type Face = IntrinsicFacts["faces"][number];
type FaceAction =
  | {
      kind: "cast";
      permission: "normal" | "alternative-cost-required" | "express-transformed-or-converted";
      manaCost: string | null;
      manaValueFromFace: number;
      timing: "instant" | "main-phase";
      normalZone: "hand" | null;
    }
  | { kind: "play-land"; permission: "normal"; normalZone: "hand" }
  | { kind: "transform-or-convert"; permission: "express-rule-or-effect"; fromFaceIndex: number };

function cardTypes(face: Face) {
  return face.typeLine.split("—")[0].trim().split(/\s+/);
}

export function projectFaceActions(rawFacts: IntrinsicFacts) {
  const facts = intrinsicFactsSchema.parse(rawFacts);
  if (facts.faces.some((face, index) => face.faceIndex !== index))
    throw new Error("Invalid face index in intrinsic facts.");
  const modal = facts.layout === "modal_dfc";
  const nonmodal = facts.layout === "transform";
  const single = ["normal", "saga", "class", "leveler", "mutate", "prototype"].includes(
    facts.layout,
  );
  if (!modal && !nonmodal && !single) {
    return {
      status: "unprojected",
      reason: "layout-outside-projection",
      layout: facts.layout,
    } as const;
  }
  if (facts.faces.length !== (single ? 1 : 2))
    throw new Error("Face count does not match the intrinsic layout.");
  const typeLists = facts.faces.map(cardTypes);
  const nonpermanent = (types: string[]) => types.includes("Instant") || types.includes("Sorcery");
  const faces = facts.faces.map((face, index) => {
    const types = typeLists[index];
    const actions: FaceAction[] = [];
    const explicitBack = nonmodal && index === 1;
    if (types.includes("Land")) {
      if (!explicitBack)
        actions.push({ kind: "play-land", permission: "normal", normalZone: "hand" });
    } else {
      actions.push({
        kind: "cast",
        permission: explicitBack
          ? "express-transformed-or-converted"
          : face.manaCost
            ? "normal"
            : "alternative-cost-required",
        manaCost: face.manaCost,
        manaValueFromFace: explicitBack ? 0 : index,
        timing: types.includes("Instant") ? "instant" : "main-phase",
        normalZone: explicitBack ? null : "hand",
      });
    }
    if (!single && typeLists.every((list) => !nonpermanent(list))) {
      actions.push({
        kind: "transform-or-convert",
        permission: "express-rule-or-effect",
        fromFaceIndex: 1 - index,
      });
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
    stackCharacteristics: single ? "front-face" : "cast-face",
    battlefieldCharacteristics: single ? "front-face" : "face-up",
    permanentSpellResolution: single ? "front-face" : "cast-face",
    rules: single
      ? ["117.1a", "118.6a", "304.4", "305.1", "307.4", "601.2a"]
      : [
          "117.1a",
          "118.6a",
          "304.4",
          "305.1",
          "307.4",
          "601.2a",
          "712.8a",
          "712.8c",
          "712.8e",
          "712.8f",
          "712.9",
          "712.10",
          "712.11a",
          "712.11b",
          "712.11c",
          "712.11d",
          "712.12",
          "712.13",
          "712.14",
          "712.14a",
          "712.14b",
          "712.18",
        ],
    faces,
  } as const;
}

const replacementOrder = ["614.5", "614.12", "616.1", "616.1e", "616.1f"];
function fieldEntryReplacement(kind: "land" | "gate") {
  return {
    kind: "entry-replacement",
    event: "enter-battlefield",
    sourceWindow: "already-on-battlefield",
    selector: { kind, controller: "source-controller" },
    incoming: "any",
    result: "untapped",
    competingReplacements: "affected-controller-chooses",
    reevaluateAfterEach: true,
    choice: null,
  } as const;
}

function keywordGrant(
  recipient:
    | { kind: "query"; queryKey: string }
    | { kind: "objects-affected-by-clause"; clauseKey: string; queryKey: string },
  keyword: string,
  duration: "end-of-turn" | "while-source-battlefield",
) {
  return {
    kind: "grant-ability",
    recipient,
    granted: { kind: "keyword", keyword },
    duration,
    recipientSet: duration === "end-of-turn" ? "fixed-on-resolution" : "dynamic",
  } as const;
}

export function projectQuotedManaGrant(
  source: string,
  reviewedStatement: string,
  queryKey: string,
) {
  if (
    source !== 'Creatures you control have "{T}: Add one mana of any color."' ||
    reviewedStatement !== source
  )
    return null;
  return {
    kind: "grant-ability",
    recipient: { kind: "query", queryKey },
    recipientSet: "dynamic",
    duration: "while-source-battlefield",
    granted: {
      kind: "activated",
      functionScope: { kind: "zones", zones: ["battlefield"] },
      costs: [{ kind: "tap-source", source: "granted-object" }],
      production: { kind: "choose-color", amount: 1 },
      resolution: "mana-ability",
      creatureTapRestriction: true,
    },
  } as const;
}

type Mode = {
  id: string;
  sourceLine: string;
  clauses: readonly string[];
  targets: readonly string[];
};
export function projectModalModes(modes: readonly Mode[]) {
  return modes.map(({ id, sourceLine, clauses, targets }) => {
    if (!/^•\s+/.test(sourceLine)) throw new Error("Expected a source mode line.");
    const cost = /^•\s+\+\s+((?:\{[^{}]+\})+)\s+—\s+/.exec(sourceLine);
    if (!cost && /^•\s+\+/.test(sourceLine)) throw new Error("Unsupported mode additional cost.");
    const symbols = cost?.[1].match(/\{[^{}]+\}/g);
    if (
      symbols?.some(
        (symbol) => !/^\{(?:\d+|[WUBRGCXS]|[2WUBRGC]\/[WUBRGC](?:\/P)?|[WUBRG]\/P)\}$/.test(symbol),
      )
    ) {
      throw new Error("Unsupported mana symbol in mode additional cost.");
    }
    return {
      id,
      clauses,
      targets,
      additionalCosts: symbols ? [{ kind: "mana" as const, symbols }] : [],
    };
  });
}

/** Exact transcriptions of already-reviewed clauses. A different profile needs
 * its own reviewed source or a separately verified projection. */
const reviewedBindings = {
  "8cabee9146741d2225ae552dafa5a69d1155246539a628984943605269d462e4": {
    "a1/c0": { rules: ["614.1d", ...replacementOrder], body: fieldEntryReplacement("land") },
  },
  ce35e720907e42597d29cb96179eff7590b88de1940a7c5562b281c60ae52248: {
    "a0/c0": { rules: ["614.1d", ...replacementOrder], body: fieldEntryReplacement("gate") },
  },
  "9fbae74b1cb8d9103d4711777db04301fd366e108bc3b4e4113c0d6f90eece97": {
    "a1/c0": {
      rules: ["113.6h", "614.1c", "614.12a", ...replacementOrder],
      body: {
        kind: "entry-replacement",
        event: "enter-battlefield",
        sourceWindow: "as-source-enters",
        selector: { kind: "source-object" },
        incoming: "any",
        result: "tapped-if-declined",
        choice: {
          kind: "may-pay-life",
          amount: 3,
          chooser: "entering-object-controller",
          timing: "before-entry",
        },
        competingReplacements: "affected-controller-chooses",
        reevaluateAfterEach: true,
      },
    },
  },
  "91428aa6cd2304ec3887fc09cf511d483ff9f624ba08de32f333396a4603dedc": {
    "a0/c0": {
      rules: ["603.3c", "700.2", "700.2b", "700.2c", "700.2h"],
      body: {
        kind: "modal",
        choose: { minimum: 1, maximum: 1, repeat: false, timing: "put-trigger-on-stack" },
        modes: projectModalModes([
          {
            id: "tokens",
            sourceLine: "• Create a 2/2 white Cat Beast creature token.",
            clauses: ["c1"],
            targets: [],
          },
          {
            id: "counters",
            sourceLine:
              "• Put a +1/+1 counter on each creature you control. Those creatures gain vigilance until end of turn.",
            clauses: ["c2", "c3"],
            targets: [],
          },
        ]),
      },
    },
    "a0/c3": {
      rules: ["113.10", "611.2a", "611.2c"],
      body: keywordGrant(
        { kind: "objects-affected-by-clause", clauseKey: "c2", queryKey: "q2" },
        "vigilance",
        "end-of-turn",
      ),
    },
  },
  aafebf3d1040d41c5652c3b94bc5d0b1752c37706411b346d33537d6d453b430: {
    "a1/c0": {
      rules: ["118.9", "118.9a", "118.9c", "118.9d", "601.2b", "601.2f"],
      body: {
        kind: "alternative-cast-cost",
        spellQueryKey: "q0",
        window: "your-turn",
        maximumPerTurn: 1,
        limitScope: "source-object",
        cost: { kind: "life", amount: "spell-mana-value" },
        optional: true,
        timing: "announce-on-cast",
      },
    },
  },
  dca8068df21d39290b33b825bb8f000824c862509eaecdd7509c76d325d5de90: {
    "a1/c0": {
      rules: ["113.10", "611.3a", "611.3b"],
      body: keywordGrant({ kind: "query", queryKey: "q0" }, "menace", "while-source-battlefield"),
    },
    "a2/c0": {
      rules: ["603.3d", "608.2b", "707.2"],
      body: {
        kind: "linked-exile-copy",
        target: { queryKey: "q1", minimum: 0, maximum: 1, timing: "put-trigger-on-stack" },
        resolution: {
          requireLegalTarget: true,
          order: ["exile-target", "copy-exiled-card"],
          noTarget: "no-copy",
        },
      },
    },
  },
  c1c1ed8d7bba81aea22794205397dbd425d16b6f357885699148f7b3c68052b5: {
    "a0/conditions/0": {
      rules: ["603.4", "608.3a", "608.3f"],
      body: {
        kind: "cast-history-condition",
        object: "entering-source",
        caster: "ability-controller",
        checks: ["trigger", "resolution"],
      },
    },
    "a1/c1": {
      rules: ["113.10", "611.2a", "611.2c"],
      body: keywordGrant({ kind: "query", queryKey: "q1" }, "menace", "end-of-turn"),
    },
    "a1/c2": {
      rules: ["113.10", "611.2a", "611.2c"],
      body: keywordGrant({ kind: "query", queryKey: "q1" }, "deathtouch", "end-of-turn"),
    },
  },
} as const;

type Values<T> = T[keyof T];
type ExactBinding = {
  [K in keyof typeof reviewedBindings]: Values<(typeof reviewedBindings)[K]>;
}[keyof typeof reviewedBindings];
type Binding =
  | ExactBinding
  | { rules: readonly string[]; body: NonNullable<ReturnType<typeof projectQuotedManaGrant>> };
type Expression = Binding["body"];
type Evidence = {
  oracleId: string;
  semanticKey: string;
  profileHash: string;
  definitionId: string;
  abilityKey: string;
  faceIndex: number;
  locator: string;
  sourceLines: string[];
  ruleNumbers: readonly string[];
};

const shape = z.object({
  abilities: z.array(
    z.object({
      abilityKey: z.string(),
      origin: z.object({ faceIndex: z.number().int(), lineIndexes: z.array(z.number().int()) }),
      kind: z.enum(["static", "spell", "triggered", "activated"]),
      functionScope: declarationScopeSchema,
      ruleNumbers: z.array(z.string()),
      instructions: z.array(
        z.object({
          clauseKey: z.string(),
          operation: z.string(),
          statement: z.string(),
          queryKeys: z.array(z.string()),
          duration: z.string(),
        }),
      ),
      queries: z.array(z.object({ queryKey: z.string() })),
      conditions: z.array(z.object({ kind: z.string() })),
    }),
  ),
});

type SourceAbility = z.infer<typeof shape>["abilities"][number];

function verifyExpressionLinks(expression: Expression, ability: SourceAbility) {
  const queries = new Set(ability.queries.map(({ queryKey }) => queryKey));
  const clauses = new Set(ability.instructions.map(({ clauseKey }) => clauseKey));
  let queryKeys: readonly string[] = [];
  let clauseKeys: readonly string[] = [];
  switch (expression.kind) {
    case "grant-ability":
      queryKeys = [expression.recipient.queryKey];
      if (expression.recipient.kind === "objects-affected-by-clause")
        clauseKeys = [expression.recipient.clauseKey];
      break;
    case "modal":
      queryKeys = expression.modes.flatMap((mode) => mode.targets);
      clauseKeys = expression.modes.flatMap((mode) => mode.clauses);
      break;
    case "linked-exile-copy":
      queryKeys = [expression.target.queryKey];
      break;
    case "alternative-cast-cost":
      queryKeys = [expression.spellQueryKey];
      break;
  }
  if (queryKeys.some((key) => !queries.has(key)) || clauseKeys.some((key) => !clauses.has(key))) {
    throw new Error("Capability expression refers to an unknown local query or clause.");
  }
}

export function projectCardCapabilities({
  facts,
  card,
}: {
  facts: IntrinsicFacts;
  card: CapabilityCard;
}) {
  if (facts.oracleId !== card.oracleId || hash(facts) !== card.factsHash)
    throw new Error("Capability source facts differ from the reviewed record.");
  if (
    card.profile.oracleId !== card.oracleId ||
    hash(card.profile) !== card.profileHash ||
    card.profile.schemaVersion !== card.profileSchemaVersion
  ) {
    throw new Error("Capability profile differs from the reviewed record.");
  }
  const profile =
    card.profileSchemaVersion === "RuleAlignedIntrinsicProfile@2"
      ? ruleAlignedProfileV2Schema.parse(card.profile)
      : shape.parse(card.profile);
  if (card.abilities.length !== profile.abilities.length)
    throw new Error("Capability reference count mismatch.");
  const bindings: Readonly<Record<string, ExactBinding>> =
    reviewedBindings[card.profileHash as keyof typeof reviewedBindings] ?? {};
  const usedBindings = new Set<string>();
  const expressions: Array<Expression & { evidence: Evidence; grantedAbilityId?: string }> = [];
  const coverage: Array<{ kind: string; status: "projected" | "unprojected"; evidence: Evidence }> =
    [];
  const abilities = profile.abilities.map((ability, index) => {
    const ref = card.abilities[index];
    const pointer = `/abilities/${index}`;
    const definitionId = `intrinsic:${hash({ semanticKey: card.semanticKey, profileHash: card.profileHash, key: ability.abilityKey, pointer })}`;
    if (
      ref.key !== ability.abilityKey ||
      ref.pointer !== pointer ||
      ref.definitionId !== definitionId
    )
      throw new Error("Capability reference identity mismatch.");
    const face = facts.faces.find(({ faceIndex }) => faceIndex === ability.origin.faceIndex);
    if (!face) throw new Error("Capability reference uses an unknown face.");
    const sourceLines = ability.origin.lineIndexes.map((lineIndex) => {
      const line = face.abilityLines.find((candidate) => candidate.lineIndex === lineIndex);
      if (!line) throw new Error("Capability reference uses an unknown source line.");
      return line.locator;
    });
    const base = {
      oracleId: card.oracleId,
      semanticKey: card.semanticKey,
      profileHash: card.profileHash,
      definitionId,
      abilityKey: ability.abilityKey,
      faceIndex: face.faceIndex,
      sourceLines,
    };
    const add = (
      suffix: string,
      locator: string,
      kind: string,
      relevant: boolean,
      projected?: Binding,
    ) => {
      const key = `${ability.abilityKey}/${suffix}`;
      const exact = bindings[key];
      const binding = exact ?? projected;
      if (!binding && !relevant) return;
      const evidence = { ...base, locator, ruleNumbers: binding?.rules ?? ability.ruleNumbers };
      coverage.push({ kind, status: binding ? "projected" : "unprojected", evidence });
      if (!binding) return;
      if (!("conditions" in ability))
        throw new Error("New capability expression requires a declaration source.");
      verifyExpressionLinks(binding.body, ability);
      if (exact) usedBindings.add(key);
      const granted =
        binding.body.kind === "grant-ability"
          ? { grantedAbilityId: `grant:${hash({ definitionId, locator })}` }
          : {};
      expressions.push({ ...binding.body, ...granted, evidence });
    };
    if ("conditions" in ability) {
      ability.instructions.forEach((instruction, position) => {
        const quote =
          face.abilityLines.find(({ lineIndex }) => lineIndex === ability.origin.lineIndexes[0])
            ?.text ?? "";
        const grant =
          ability.kind === "static" &&
          ability.origin.lineIndexes.length === 1 &&
          instruction.operation === "change-characteristics" &&
          instruction.duration === "while-source-battlefield" &&
          instruction.queryKeys.length === 1
            ? projectQuotedManaGrant(quote, instruction.statement, instruction.queryKeys[0])
            : null;
        add(
          instruction.clauseKey,
          `${pointer}/instructions/${position}`,
          instruction.operation,
          [
            "alternative-cost",
            "replacement-effect",
            "enter-tapped",
            "choice",
            "grant-keyword",
            "grant-land-types",
          ].includes(instruction.operation),
          grant
            ? {
                body: grant,
                rules: ["113.10", "113.10a", "302.6", "605.1a", "605.3b", "611.3a", "611.3b"],
              }
            : undefined,
        );
      });
      ability.conditions.forEach((condition, position) => {
        const suffix = `conditions/${position}`;
        add(suffix, `${pointer}/${suffix}`, condition.kind, condition.kind === "intervening-if");
      });
    } else if (ability.kind === "static" && ability.effect.kind === "grant-keyword") {
      add("legacy/effect", `${pointer}/effect`, "grant-keyword", true);
    }
    return {
      ...base,
      pointer,
      kind: ability.kind,
      functionScope: ability.functionScope,
      ruleNumbers: ability.ruleNumbers,
    };
  });
  if (usedBindings.size !== Object.keys(bindings).length)
    throw new Error("Reviewed projection refers to a missing source clause.");
  return {
    oracleId: card.oracleId,
    sourceId: card.sourceId,
    factsHash: card.factsHash,
    semanticKey: card.semanticKey,
    profileHash: card.profileHash,
    profileSchemaVersion: card.profileSchemaVersion,
    grammarVersion: card.grammarVersion,
    producerVersion: card.producerVersion,
    auditVersion: card.auditVersion,
    actions: projectFaceActions(facts),
    abilities,
    expressions,
    coverage,
  };
}
