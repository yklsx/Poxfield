/**
 * Stage 4: Tier 1 & Tier 2 Verb & Mechanic Lowering (`ForgeCardAst@1` -> `ForgeCardIR@1`).
 *
 * Deterministically lowers Forge `A:`/`T:`/`S:`/`R:`/`K:` + resolved `SVar:` trees into
 * clean `ForgeCardIR@1` canonical operations.
 *
 * - Covers Tier 1 core (~55 high-frequency APIs, including the `ChangeZone` zone matrix)
 *   and Tier 2 mechanics (~40 medium-frequency APIs + `K:` keyword macros).
 * - Tier 3 long-tail/custom verbs are preserved in `unmappedAbilities[]` without schema inflation.
 */
import crypto from "node:crypto";
import {
  FORGE_CARD_IR_SCHEMA,
  FORGE_COMPILER_VERSION,
  type ForgeAffectedPlayer,
  type ForgeCardAst,
  type ForgeCardIR,
  type ForgeFaceAst,
  type ForgeFaceIR,
  type ForgeLoweredAbility,
  type ForgeLoweredOperation,
  type ForgeLoweredTrigger,
  type ForgeManaProduction,
  type ForgeResolvedNode,
  type ForgeSelectorAst,
  type ForgeTokenSpec,
  type ForgeUnmappedAbility,
} from "./contracts";
import { parseForgeCost, parseForgeCountExpr } from "./count-and-cost-parser";
import { normalizeForgeCardKey } from "./card-matcher";
import { parseForgeSelector } from "./selector-parser";
import { resolveEntrySvarTree } from "./svar-resolver";

const BOOKKEEPING_VERBS = new Set([
  "Cleanup",
  "StoreSVar",
  "ImmediateTrigger",
  "Bookkeeping",
  "TargetOnly",
  "DamageResolve",
]);

function sha256Json(value: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function cleanDescription(raw: string | undefined, cardName: string): string {
  if (!raw) return "";
  return raw
    .replace(/\bCARDNAME\b/g, cardName)
    .replace(/\bNICKNAME\b/g, cardName)
    .replace(/\\n/g, " ")
    .trim();
}

function inferAffectedPlayer(params: Record<string, string>): ForgeAffectedPlayer {
  const raw = (
    params.DefinedPlayer ??
    params.Defined ??
    params.ValidPlayer ??
    params.SearchPlayer ??
    ""
  ).trim();
  if (!raw) return "you";
  if (/TargetedController|TriggeredController|TriggeredPlayer|RememberedController/i.test(raw)) {
    return "targeted-controller";
  }
  if (/Opponent/i.test(raw)) return "opponent";
  if (/^(?:Player|EachPlayer|AllPlayers|Player\.Other)$/i.test(raw)) return "each-player";
  if (/^You$/i.test(raw)) return "you";
  return "any";
}

function parseManaProduction(
  params: Record<string, string>,
  svars: Readonly<Record<string, string>>,
): ForgeManaProduction {
  const produced = (params.Produced ?? "C").trim();
  const amount = parseForgeCountExpr(params.Amount, svars);
  const restrictValid = params.RestrictValid;
  const addsNoCounter = params.AddsNoCounter === "True" ? true : undefined;

  if (/^Commander$/i.test(produced) || /CommanderColor/i.test(produced)) {
    return {
      kind: "commander-colors",
      colors: ["W", "U", "B", "R", "G"],
      amount,
      ...(restrictValid ? { restrictValid } : {}),
      ...(addsNoCounter ? { addsNoCounter } : {}),
    };
  }
  if (/^(?:Any|Chosen|Combo Any)$/i.test(produced)) {
    return {
      kind: "any-color",
      colors: ["W", "U", "B", "R", "G"],
      amount,
      ...(restrictValid ? { restrictValid } : {}),
      ...(addsNoCounter ? { addsNoCounter } : {}),
    };
  }
  if (/^Combo\s+/i.test(produced)) {
    const rest = produced.replace(/^Combo\s+/i, "").trim();
    const colors = rest
      .split(/[\s,]+/)
      .map((t) => t.toUpperCase())
      .filter((t): t is "W" | "U" | "B" | "R" | "G" | "C" =>
        ["W", "U", "B", "R", "G", "C"].includes(t),
      );
    return {
      kind: colors.length > 1 ? "choose-one" : "fixed",
      colors: colors.length > 0 ? colors : ["C"],
      amount,
      ...(restrictValid ? { restrictValid } : {}),
      ...(addsNoCounter ? { addsNoCounter } : {}),
    };
  }

  const tokens = produced
    .split(/[\s,]+/)
    .map((t) => t.toUpperCase())
    .filter((t): t is "W" | "U" | "B" | "R" | "G" | "C" =>
      ["W", "U", "B", "R", "G", "C"].includes(t),
    );
  const uniqueColors = [...new Set(tokens)];
  return {
    kind: "fixed",
    colors: uniqueColors.length > 0 ? uniqueColors : ["C"],
    amount:
      params.Amount !== undefined
        ? amount
        : { kind: "constant", value: Math.max(1, tokens.length) },
    ...(restrictValid ? { restrictValid } : {}),
    ...(addsNoCounter ? { addsNoCounter } : {}),
  };
}

function hasDelayedReturnToZone(node: ForgeResolvedNode, destination: string): boolean {
  for (const sub of node.subAbilities) {
    if (sub.headValue === "DelayedTrigger") {
      for (const exec of sub.subAbilities) {
        if (
          (exec.headValue === "ChangeZone" || exec.headValue === "ChangeZoneAll") &&
          exec.params.Destination?.toLowerCase() === destination.toLowerCase()
        ) {
          return true;
        }
      }
    }
    const subOrigin = sub.params.Origin?.toLowerCase() ?? "";
    if (
      (sub.headValue === "ChangeZone" || sub.headValue === "ChangeZoneAll") &&
      (subOrigin === "exile" || subOrigin === "all" || subOrigin === "any") &&
      sub.params.Destination?.toLowerCase() === destination.toLowerCase()
    ) {
      return true;
    }
  }
  return false;
}

function selectorTargetsSelfOrYouOnly(sel: ForgeSelectorAst | undefined, params: Record<string, string>): boolean {
  if (params.Defined === "Self" || params.Defined === "TriggeredCard") return true;
  if (!sel || sel.anyOf.length === 0) return false;
  return sel.anyOf.every(
    (b) =>
      b.perspective === "you" ||
      b.allOf.some((p) => p.kind === "source-relation" && p.value === "source"),
  );
}

/**
 * Lower `ChangeZone` / `ChangeZoneAll` using the CR 400 `(Origin, Destination, Selector)` matrix.
 */
function lowerChangeZone(
  node: ForgeResolvedNode,
  svars: Readonly<Record<string, string>>,
  cardName: string,
): ForgeLoweredOperation[] {
  const isMass = node.headValue === "ChangeZoneAll";
  const origin = (node.params.Origin ?? "").trim();
  const originAlt = (node.params.OriginAlternative ?? "").trim().toLowerCase();
  const destination = (node.params.Destination ?? "").trim();
  const originLow = origin.toLowerCase();
  const destLow = destination.toLowerCase();
  const selRaw = node.params.ChangeType ?? node.params.ValidTgts ?? node.params.ValidCards ?? "";
  const selector = selRaw ? parseForgeSelector(selRaw) : undefined;
  const amount = parseForgeCountExpr(node.params.ChangeNum ?? node.params.Amount, svars);
  const affectedPlayer = inferAffectedPlayer(node.params);
  const entersTapped = node.params.Tapped === "True" ? true : undefined;
  const statement =
    cleanDescription(node.params.SpellDescription, cardName) ||
    `${isMass ? "Move all" : "Move"} from ${origin || "Any"} to ${destination || "Any"}`;

  // 1. Library -> Hand / Battlefield / Graveyard / TopOfLibrary (with ChangeType / Search) => tutor-search
  if (
    originLow === "library" &&
    ["hand", "battlefield", "graveyard", "library", "exile"].includes(destLow)
  ) {
    // Impulse draw / Necropotence-style top-of-library exile
    if (
      destLow === "exile" &&
      (node.params.Defined === "TopOfLibrary" || !node.params.ChangeType)
    ) {
      const returnsToHand = hasDelayedReturnToZone(node, "hand");
      return [
        {
          op: returnsToHand ? "delayed-card-advantage" : "impulse-draw",
          forgeVerb: node.headValue,
          tier: 1,
          isMassEffect: isMass,
          affectedPlayer,
          originZone: "library",
          destinationZone: "exile",
          selector,
          amount,
          statement,
        },
      ];
    }
    if (node.params.ChangeType || /search/i.test(statement)) {
      const ops: ForgeLoweredOperation[] = [
        {
          op: "tutor-search",
          forgeVerb: node.headValue,
          tier: 1,
          isMassEffect: isMass,
          affectedPlayer,
          originZone: "library",
          destinationZone: destLow === "library" ? "top-of-library" : destLow,
          ...(entersTapped ? { entersTapped } : {}),
          selector: selector ?? parseForgeSelector("Card"),
          amount,
          statement,
        },
      ];
      // Finale of Devastation: `Origin$ Library | OriginAlternative$ Graveyard` -> also recursion!
      if (originAlt === "graveyard" && ["battlefield", "hand"].includes(destLow)) {
        ops.push({
          op: "recursion-reanimate",
          forgeVerb: `${node.headValue}(OriginAlternative$Graveyard)`,
          tier: 1,
          isMassEffect: isMass,
          affectedPlayer,
          originZone: "graveyard",
          destinationZone: destLow,
          ...(entersTapped ? { entersTapped } : {}),
          selector: selector ?? parseForgeSelector("Card"),
          amount,
          statement,
        });
      }
      return ops;
    }
  }

  // 2. Graveyard -> Battlefield / Hand / Library => recursion-reanimate
  if (
    originLow === "graveyard" &&
    ["battlefield", "hand", "library"].includes(destLow)
  ) {
    return [
      {
        op: "recursion-reanimate",
        forgeVerb: node.headValue,
        tier: 1,
        isMassEffect: isMass,
        affectedPlayer,
        originZone: "graveyard",
        destinationZone: destLow,
        ...(entersTapped ? { entersTapped } : {}),
        selector,
        amount,
        statement,
      },
    ];
  }

  // 3. Graveyard -> Exile => interaction-graveyard-hate
  if (originLow === "graveyard" && destLow === "exile") {
    return [
      {
        op: "interaction-graveyard-hate",
        forgeVerb: node.headValue,
        tier: 1,
        isMassEffect: isMass,
        affectedPlayer,
        originZone: "graveyard",
        destinationZone: "exile",
        selector,
        amount,
        statement,
      },
    ];
  }

  // 4. Battlefield -> Exile: blink-flicker vs interaction-exile-removal
  if (originLow === "battlefield" && destLow === "exile") {
    const returnsToBf = hasDelayedReturnToZone(node, "battlefield");
    return [
      {
        op: returnsToBf ? "blink-flicker" : "interaction-exile-removal",
        forgeVerb: node.headValue,
        tier: 1,
        isMassEffect: isMass,
        affectedPlayer,
        originZone: "battlefield",
        destinationZone: "exile",
        selector,
        targetSelector: node.params.ValidTgts ? parseForgeSelector(node.params.ValidTgts) : selector,
        amount,
        statement,
      },
    ];
  }

  // 5. Battlefield -> Hand / Library: self-bounce-engine vs interaction-bounce
  if (originLow === "battlefield" && (destLow === "hand" || destLow === "library")) {
    const selfOnly = selectorTargetsSelfOrYouOnly(selector, node.params);
    return [
      {
        op: selfOnly ? "self-bounce-engine" : "interaction-bounce",
        forgeVerb: node.headValue,
        tier: 1,
        isMassEffect: isMass,
        affectedPlayer,
        originZone: "battlefield",
        destinationZone: destLow,
        selector,
        targetSelector: node.params.ValidTgts ? parseForgeSelector(node.params.ValidTgts) : selector,
        amount,
        statement,
      },
    ];
  }

  // 6. Exile / All -> Hand / Battlefield (e.g., delayed return or blink return sub-ability)
  if (
    (originLow === "exile" || originLow === "all" || originLow === "any") &&
    (destLow === "hand" || destLow === "battlefield")
  ) {
    return [
      {
        op: destLow === "hand" ? "delayed-card-advantage" : "blink-flicker",
        forgeVerb: node.headValue,
        tier: 1,
        isMassEffect: isMass,
        affectedPlayer,
        originZone: originLow,
        destinationZone: destLow,
        selector,
        amount,
        statement,
      },
    ];
  }

  // 7. Hand -> Battlefield (cheat into play / put land onto battlefield)
  if (originLow === "hand" && destLow === "battlefield") {
    return [
      {
        op: "cast-or-play-permission",
        forgeVerb: node.headValue,
        tier: 1,
        isMassEffect: isMass,
        affectedPlayer,
        originZone: "hand",
        destinationZone: "battlefield",
        ...(entersTapped ? { entersTapped } : {}),
        selector,
        amount,
        statement,
      },
    ];
  }

  // 8. Stack -> Exile / Hand / Library (counter-like stack exile/bounce)
  if (originLow === "stack" && ["exile", "hand", "library"].includes(destLow)) {
    return [
      {
        op: "interaction-counterspell",
        forgeVerb: node.headValue,
        tier: 1,
        isMassEffect: isMass,
        affectedPlayer,
        originZone: "stack",
        destinationZone: destLow,
        selector,
        targetSelector: node.params.ValidTgts ? parseForgeSelector(node.params.ValidTgts) : selector,
        amount,
        statement,
      },
    ];
  }

  // Generic ChangeZone (e.g., Any -> Exile, Hand -> Library/Exile)
  return [
    {
      op: destLow === "exile" ? "interaction-exile-removal" : "interaction-bounce",
      forgeVerb: node.headValue,
      tier: 2,
      isMassEffect: isMass,
      affectedPlayer,
      originZone: originLow || undefined,
      destinationZone: destLow || undefined,
      selector,
      amount,
      statement,
    },
  ];
}

/**
 * Lower a resolved effect/ability node (`A:` / `DB$` / `AB$` / `SP$`) and its sub-abilities.
 */
function lowerEffectNode(
  node: ForgeResolvedNode,
  svars: Readonly<Record<string, string>>,
  cardName: string,
  outOps: ForgeLoweredOperation[],
  unmappedVerbs: string[],
): void {
  if (node.cycleTruncated) return;
  const verb = node.headValue;
  if (!verb || BOOKKEEPING_VERBS.has(verb)) {
    for (const sub of node.subAbilities) lowerEffectNode(sub, svars, cardName, outOps, unmappedVerbs);
    return;
  }

  const p = node.params;
  const statement = cleanDescription(p.SpellDescription ?? p.Description, cardName);
  const tgtSel = p.ValidTgts ? parseForgeSelector(p.ValidTgts) : undefined;
  const validSel = p.ValidCards
    ? parseForgeSelector(p.ValidCards)
    : p.Affected
      ? parseForgeSelector(p.Affected)
      : tgtSel;

  switch (verb) {
    case "ChangeZone":
    case "ChangeZoneAll":
      outOps.push(...lowerChangeZone(node, svars, cardName));
      break;

    case "Mana":
      outOps.push({
        op: "add-mana",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: false,
        manaProduction: parseManaProduction(p, svars),
        amount: parseForgeCountExpr(p.Amount, svars),
        statement: statement || `Add ${p.Produced ?? "mana"}`,
      });
      break;

    case "ManaReflected":
      outOps.push({
        op: "add-mana",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: false,
        manaProduction: {
          kind: "reflected",
          colors: ["W", "U", "B", "R", "G"],
          amount: parseForgeCountExpr(p.Amount, svars),
          ...(p.RestrictValid ? { restrictValid: p.RestrictValid } : {}),
        },
        selector: p.Valid ? parseForgeSelector(p.Valid) : undefined,
        statement: statement || "Add reflected mana",
      });
      break;

    case "Draw":
      outOps.push({
        op: "draw",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: p.Defined === "Player" || p.Defined === "EachPlayer",
        affectedPlayer: inferAffectedPlayer(p),
        selector: p.Defined ? parseForgeSelector(p.Defined) : tgtSel,
        amount: parseForgeCountExpr(p.NumCards, svars),
        statement: statement || "Draw a card.",
      });
      break;

    case "Dig":
    case "DigUntil":
      outOps.push({
        op: "dig-selection",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: false,
        selector: p.ChangeValid ? parseForgeSelector(p.ChangeValid) : validSel,
        amount: parseForgeCountExpr(p.DigNum, svars),
        destinationZone: p.DestinationZone?.toLowerCase() ?? "hand",
        statement: statement || "Look at top cards and select.",
      });
      break;

    case "Scry":
      outOps.push({
        op: "scry",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: false,
        amount: parseForgeCountExpr(p.ScryNum, svars),
        statement: statement || `Scry ${p.ScryNum ?? "1"}.`,
      });
      break;

    case "Surveil":
      outOps.push({
        op: "surveil",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: false,
        amount: parseForgeCountExpr(p.Amount ?? p.SurveilNum, svars),
        statement: statement || `Surveil ${p.Amount ?? "1"}.`,
      });
      break;

    case "Mill":
      outOps.push({
        op: "mill",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: p.Defined === "Player" || p.Defined === "Player.Opponent",
        selector: p.Defined ? parseForgeSelector(p.Defined) : tgtSel,
        amount: parseForgeCountExpr(p.NumCards, svars),
        statement: statement || `Mill ${p.NumCards ?? "1"} card(s).`,
      });
      break;

    case "Discard":
      // Forge idiom for looting ("you may draw N cards; if you do, discard M"): `AB$ Discard | Cost$ Draw<N/You>`
      if (p.Cost && /\bDraw<(\d+|X)\//i.test(p.Cost)) {
        const m = /\bDraw<(\d+|X)\//i.exec(p.Cost);
        outOps.push({
          op: "loot-connive",
          forgeVerb: "Discard(Cost$Draw)",
          tier: 1,
          isMassEffect: false,
          selector: p.Defined ? parseForgeSelector(p.Defined) : tgtSel,
          amount: parseForgeCountExpr(m?.[1], svars),
          statement: statement || "Draw and discard (loot).",
        });
      } else {
        outOps.push({
          op: "discard",
          forgeVerb: verb,
          tier: 1,
          isMassEffect: p.Defined === "Player" || p.Defined === "Player.Opponent",
          selector: p.Defined ? parseForgeSelector(p.Defined) : tgtSel,
          amount: parseForgeCountExpr(p.NumCards, svars),
          statement: statement || "Discard card(s).",
        });
      }
      break;

    case "Connive":
    case "Explore":
    case "Loot":
      outOps.push({
        op: "loot-connive",
        forgeVerb: verb,
        tier: 2,
        isMassEffect: false,
        selector: validSel,
        amount: parseForgeCountExpr(p.ConniveNum ?? p.Amount, svars),
        statement: statement || `${verb}.`,
      });
      break;

    case "Destroy":
    case "DestroyAll":
      outOps.push({
        op: "interaction-destroy-removal",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: verb === "DestroyAll",
        selector: validSel,
        targetSelector: tgtSel,
        statement: statement || (verb === "DestroyAll" ? "Destroy all matching permanents." : "Destroy target permanent."),
      });
      break;

    case "Counter":
      outOps.push({
        op: "interaction-counterspell",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: false,
        selector: tgtSel ?? parseForgeSelector("Spell"),
        targetSelector: tgtSel ?? parseForgeSelector("Spell"),
        statement: statement || "Counter target spell.",
      });
      break;

    case "Sacrifice":
    case "SacrificeAll":
      outOps.push({
        op: "interaction-sacrifice-removal",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: verb === "SacrificeAll" || p.Defined === "Player" || p.Defined === "Player.Opponent",
        affectedPlayer: p.Defined ? inferAffectedPlayer(p) : "any",
        selector: p.SacValid ? parseForgeSelector(p.SacValid) : validSel,
        targetSelector: p.Defined ? parseForgeSelector(p.Defined) : tgtSel,
        amount: parseForgeCountExpr(p.Amount, svars),
        statement: statement || "Sacrifice permanent(s).",
      });
      break;

    case "DealDamage":
    case "DamageAll":
    case "DamageEach":
    case "Fight":
      outOps.push({
        op: "interaction-damage",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: verb === "DamageAll" || verb === "DamageEach",
        affectedPlayer: p.Defined ? inferAffectedPlayer(p) : "any",
        selector: validSel,
        targetSelector: tgtSel,
        amount: parseForgeCountExpr(p.NumDmg, svars),
        statement: statement || `Deal ${p.NumDmg ?? "X"} damage.`,
      });
      break;

    case "Pump":
    case "PumpAll": {
      const grantsProtectiveKw =
        Boolean(p.KW) &&
        /\b(?:Hexproof|Indestructible|Shroud|Protection)\b/i.test(p.KW) &&
        !(p.NumDef && p.NumDef.trim().startsWith("-"));
      outOps.push({
        op: grantsProtectiveKw ? "protection-grant" : "pump-modify-pt",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: verb === "PumpAll",
        selector: validSel,
        targetSelector: tgtSel,
        powerDelta: p.NumAtt,
        toughnessDelta: p.NumDef,
        grantedKeyword: p.KW,
        duration: p.Duration ?? "end-of-turn",
        statement: statement || `Modify P/T (${p.NumAtt ?? "+0"}/${p.NumDef ?? "+0"}).`,
      });
      break;
    }

    case "Tap":
    case "TapAll":
    case "TapOrUntap":
    case "TapOrUntapAll":
      outOps.push({
        op: "interaction-tap-stun",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: verb === "TapAll" || verb === "TapOrUntapAll",
        selector: validSel,
        targetSelector: tgtSel,
        statement: statement || "Tap target permanent.",
      });
      break;

    case "Untap":
    case "UntapAll":
      outOps.push({
        op: "untap",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: verb === "UntapAll",
        selector: validSel,
        targetSelector: tgtSel,
        statement: statement || "Untap permanent(s).",
      });
      break;

    case "Token":
    case "Investigate":
    case "Populate":
    case "Incubate":
    case "Manifest":
    case "ManifestDread":
    case "Cloak":
    case "Amass":
      outOps.push({
        op: "create-token",
        forgeVerb: verb,
        tier: verb === "Token" ? 1 : 2,
        isMassEffect: false,
        amount: parseForgeCountExpr(p.TokenAmount ?? p.Amount ?? p.Num, svars),
        tokenSpecs: node.tokenSpecs.length > 0 ? node.tokenSpecs : undefined,
        statement:
          statement ||
          (node.tokenSpecs.length > 0
            ? `Create ${node.tokenSpecs.map((t) => t.name).join(", ")}.`
            : `Create token (${verb}).`),
      });
      break;

    case "PutCounter":
    case "PutCounterAll":
    case "MoveCounter":
    case "MultiplyCounter":
      outOps.push({
        op: "put-counter",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: verb === "PutCounterAll",
        selector: validSel,
        targetSelector: tgtSel,
        counterType: p.CounterType,
        amount: parseForgeCountExpr(p.CounterNum, svars),
        statement: statement || `Put ${p.CounterType ?? "counter"}(s).`,
      });
      break;

    case "RemoveCounter":
    case "RemoveCounterAll":
      outOps.push({
        op: "remove-counter",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: verb === "RemoveCounterAll",
        selector: validSel,
        targetSelector: tgtSel,
        counterType: p.CounterType,
        amount: parseForgeCountExpr(p.CounterNum, svars),
        statement: statement || `Remove ${p.CounterType ?? "counter"}(s).`,
      });
      break;

    case "Proliferate":
      outOps.push({
        op: "proliferate",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: true,
        statement: statement || "Proliferate.",
      });
      break;

    case "GainLife":
      outOps.push({
        op: "gain-life",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: false,
        selector: p.Defined ? parseForgeSelector(p.Defined) : tgtSel,
        amount: parseForgeCountExpr(p.LifeAmount, svars),
        statement: statement || `Gain ${p.LifeAmount ?? "life"} life.`,
      });
      break;

    case "LoseLife":
    case "SetLife":
      outOps.push({
        op: "lose-life",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: p.Defined === "Player.Opponent" || p.Defined === "Player",
        selector: p.Defined ? parseForgeSelector(p.Defined) : tgtSel,
        amount: parseForgeCountExpr(p.LifeAmount, svars),
        statement: statement || `Lose ${p.LifeAmount ?? "X"} life.`,
      });
      break;

    case "Drain":
      outOps.push({
        op: "drain-life",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: false,
        selector: tgtSel,
        amount: parseForgeCountExpr(p.DrainAmount ?? p.LifeAmount, svars),
        statement: statement || "Drain life.",
      });
      break;

    case "CopyPermanent":
    case "Clone":
      outOps.push({
        op: "copy-permanent",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: false,
        selector: validSel,
        targetSelector: tgtSel,
        statement: statement || "Create a token copy of a permanent.",
      });
      break;

    case "CopySpellAbility":
      outOps.push({
        op: "copy-spell",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: false,
        selector: validSel,
        targetSelector: tgtSel,
        statement: statement || "Copy target spell or ability.",
      });
      break;

    case "GainControl":
      outOps.push({
        op: "gain-control",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: false,
        selector: validSel,
        targetSelector: tgtSel,
        duration: p.LoseControl ? "conditional" : "permanent",
        statement: statement || "Gain control of target permanent.",
      });
      break;

    case "AddTurn":
      outOps.push({
        op: "extra-turn",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: false,
        amount: parseForgeCountExpr(p.NumTurns, svars),
        statement: statement || "Take an extra turn.",
      });
      break;

    case "AddPhase":
      outOps.push({
        op: "extra-phase",
        forgeVerb: verb,
        tier: 2,
        isMassEffect: false,
        statement: statement || "Additional phase.",
      });
      break;

    case "WinsGame":
      outOps.push({
        op: "win-game",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: false,
        statement: statement || "You win the game.",
      });
      break;

    case "LosesGame":
      outOps.push({
        op: "lose-game",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: false,
        selector: tgtSel,
        statement: statement || "Target player loses the game.",
      });
      break;

    case "PreventDamage":
    case "Fog":
      outOps.push({
        op: "prevent-damage",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: verb === "Fog",
        selector: validSel,
        amount: parseForgeCountExpr(p.Amount, svars),
        statement: statement || "Prevent damage.",
      });
      break;

    case "Regenerate":
    case "RegenerateAll":
      outOps.push({
        op: "regenerate",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: verb === "RegenerateAll",
        selector: validSel,
        statement: statement || "Regenerate permanent.",
      });
      break;

    case "Phases":
    case "Phase":
      outOps.push({
        op: "phase-out",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: Boolean(p.ValidCards),
        selector: validSel,
        targetSelector: tgtSel,
        statement: statement || "Phase out permanent(s).",
      });
      break;

    case "Protection":
    case "ProtectionAll":
      outOps.push({
        op: "protection-grant",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: verb === "ProtectionAll",
        selector: validSel,
        targetSelector: tgtSel,
        statement: statement || "Grant protection.",
      });
      break;

    case "Animate":
    case "AnimateAll": {
      const grantedOps: ForgeLoweredOperation[] = [];
      for (const granted of node.grantedAbilities) {
        lowerEffectNode(granted, svars, cardName, grantedOps, unmappedVerbs);
      }
      outOps.push({
        op: "grant-ability",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: verb === "AnimateAll",
        selector: validSel,
        grantedTypes: p.Types ? p.Types.split(",").map((t) => t.trim()) : undefined,
        grantedKeyword: p.Keywords,
        duration: p.Duration ?? "end-of-turn",
        statement: statement || "Animate / grant abilities.",
        ...(grantedOps.length > 0 ? { subOps: grantedOps } : {}),
      });
      break;
    }

    case "Charm": {
      const choiceOps: ForgeLoweredOperation[] = [];
      for (const ch of node.choices) {
        lowerEffectNode(ch, svars, cardName, choiceOps, unmappedVerbs);
      }
      outOps.push({
        op: "modal-charm",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: false,
        amount: parseForgeCountExpr(p.CharmNum, svars),
        statement: statement || "Choose one or more modes.",
        ...(choiceOps.length > 0 ? { subOps: choiceOps } : {}),
      });
      break;
    }

    case "Play":
    case "PlayLandVariant":
      outOps.push({
        op: "cast-or-play-permission",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: false,
        selector: validSel,
        statement: statement || "Cast or play card.",
      });
      break;

    case "Attach":
      outOps.push({
        op: "attach-equip",
        forgeVerb: verb,
        tier: 2,
        isMassEffect: false,
        selector: validSel,
        targetSelector: tgtSel,
        statement: statement || "Attach to target.",
      });
      break;

    case "SetState":
    case "FlipOntoBattlefield":
      outOps.push({
        op: "transform-flip",
        forgeVerb: verb,
        tier: 2,
        isMassEffect: false,
        selector: validSel,
        statement: statement || "Transform or flip.",
      });
      break;

    case "Shuffle":
      outOps.push({
        op: "shuffle",
        forgeVerb: verb,
        tier: 2,
        isMassEffect: false,
        statement: statement || "Shuffle library.",
      });
      break;

    case "DelayedTrigger": {
      // Lower the delayed trigger's executed action so downstream sees delayed draw / blink / return!
      for (const sub of node.subAbilities) {
        lowerEffectNode(sub, svars, cardName, outOps, unmappedVerbs);
      }
      return;
    }

    case "Repeat":
    case "RepeatEach":
    case "Branch":
    case "UnlessCost":
    case "Effect": {
      // Structural control flow wrappers — lower their child abilities transparently.
      for (const sub of node.subAbilities) {
        lowerEffectNode(sub, svars, cardName, outOps, unmappedVerbs);
      }
      for (const ch of node.choices) {
        lowerEffectNode(ch, svars, cardName, outOps, unmappedVerbs);
      }
      if (node.subAbilities.length === 0 && node.choices.length === 0) {
        outOps.push({
          op: "choice",
          forgeVerb: verb,
          tier: 2,
          isMassEffect: false,
          statement: statement || `${verb}.`,
        });
      }
      return;
    }

    case "ChooseColor":
    case "ChooseType":
    case "ChooseCardName":
    case "NameCard":
    case "ChoosePlayer":
    case "ChooseCard":
    case "GenericChoice":
    case "ChooseNumber":
    case "ChooseEvenOdd":
    case "TwoPiles":
    case "RollDice":
    case "FlipACoin":
    case "FlipCoin":
    case "Vote":
    case "Clash":
    case "ScryOrSurveil":
    case "Discover":
    case "Cascade":
    case "Venture":
    case "BecomeMonarch":
    case "TakeInitiative":
    case "RingTemptsYou":
    case "Goad":
    case "Detain":
    case "Suspect":
    case "Forage":
    case "ChangeTargets":
    case "MustAttack":
    case "MustBlock":
    case "ControlPlayer":
    case "PeekAndReveal":
    case "Reveal":
    case "RevealHand":
    case "RearrangeTopOfLibrary":
    case "EndTurn":
    case "Poison":
    case "Energy":
    case "Unattach":
    case "UnattachAll":
    case "Debuff":
    case "DebuffAll":
    case "BecomesBlocked":
    case "RemoveFromCombat":
    case "ChangeColor":
    case "ChangeText":
    case "AlterAttribute":
    case "DayTime":
    case "MakeCard":
    case "Seek":
    case "Conjure":
    case "Balance":
    case "ExchangeLife":
    case "ExchangeControl":
    case "ExchangeZone":
    case "SkipTurn":
    case "SkipPhase":
    case "EndCombatPhase":
    case "Abandon":
    case "Meld":
    case "Mutate":
    case "Adapt":
    case "Monstrosity":
    case "Support":
    case "Bolster":
    case "Exert":
    case "Blight":
    case "Earthbend":
    case "Empower":
    case "PutSticker":
    case "TimeTravel":
    case "OpenAttraction":
    case "RollPlanarDice":
    case "Planeswalk":
    case "ChooseSource": {
      const choiceOps: ForgeLoweredOperation[] = [];
      for (const ch of node.choices) {
        lowerEffectNode(ch, svars, cardName, choiceOps, unmappedVerbs);
      }
      const mappedOp =
        verb === "Discover" || verb === "Cascade" || verb === "Seek"
          ? "cast-or-play-permission"
          : verb === "Goad" || verb === "Detain" || verb === "MustAttack" || verb === "MustBlock"
            ? "stax-restriction"
            : verb === "Debuff" || verb === "DebuffAll"
              ? "pump-modify-pt"
              : verb === "ExchangeControl"
                ? "gain-control"
                : verb === "Reveal" || verb === "PeekAndReveal" || verb === "RearrangeTopOfLibrary"
                  ? "scry"
                  : verb === "Adapt" || verb === "Monstrosity" || verb === "Support" || verb === "Bolster"
                    ? "put-counter"
                    : "choice";
      outOps.push({
        op: mappedOp,
        forgeVerb: verb,
        tier: 2,
        isMassEffect: false,
        selector: validSel,
        targetSelector: tgtSel,
        statement: statement || `${verb}.`,
        ...(choiceOps.length > 0 ? { subOps: choiceOps } : {}),
      });
      break;
    }

    case "EachDamage":
      outOps.push({
        op: "interaction-damage",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: true,
        selector: validSel,
        amount: parseForgeCountExpr(p.NumDmg, svars),
        statement: statement || "Each matching creature deals damage",
      });
      break;

    case "AddOrRemoveCounter":
      outOps.push({
        op: "put-counter",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: false,
        selector: validSel,
        counterType: p.CounterType ?? "Any",
        amount: parseForgeCountExpr(p.CounterNum ?? "1", svars),
        statement: statement || "Add or remove a counter",
      });
      break;

    case "DigMultiple":
      outOps.push({
        op: "dig-selection",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: false,
        affectedPlayer: inferAffectedPlayer(p),
        selector: validSel,
        amount: parseForgeCountExpr(p.DigNum ?? "3", svars),
        statement: statement || "Look at top cards and put matching cards into hand/battlefield",
      });
      break;

    case "Endure":
      outOps.push({
        op: "put-counter",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: false,
        selector: validSel,
        counterType: "P1P1",
        amount: parseForgeCountExpr(p.Num ?? "1", svars),
        statement: statement || "Endure (put +1/+1 counters or create Spirit token)",
      });
      break;

    case "Radiation":
      outOps.push({
        op: "put-counter",
        forgeVerb: verb,
        tier: 2,
        isMassEffect: Boolean(p.Defined && /Player|Opponent/i.test(p.Defined)),
        affectedPlayer: inferAffectedPlayer(p),
        counterType: "RAD",
        amount: parseForgeCountExpr(p.Num ?? "1", svars),
        statement: statement || "Get rad counters",
      });
      break;

    case "Learn":
      outOps.push({
        op: "loot-connive",
        forgeVerb: verb,
        tier: 2,
        isMassEffect: false,
        affectedPlayer: "you",
        statement: statement || "Learn (may discard a card to draw a card)",
      });
      break;

    case "PermanentCreature":
      outOps.push({
        op: "cost-reduction",
        forgeVerb: verb,
        tier: 2,
        isMassEffect: false,
        selector: validSel,
        statement: statement || "Alternative or reduced casting cost",
      });
      break;

    case "GainControlVariant":
    case "ControlSpell":
      outOps.push({
        op: "gain-control",
        forgeVerb: verb,
        tier: 1,
        isMassEffect: verb === "GainControlVariant" && Boolean(p.AllValid),
        selector: validSel,
        statement: statement || "Gain control of permanent or spell",
      });
      break;

    case "VillainousChoice": {
      const choiceOps: ForgeLoweredOperation[] = [];
      for (const ch of node.choices) {
        lowerEffectNode(ch, svars, cardName, choiceOps, unmappedVerbs);
      }
      outOps.push({
        op: "choice",
        forgeVerb: verb,
        tier: 2,
        isMassEffect: false,
        affectedPlayer: inferAffectedPlayer(p),
        statement: statement || "Opponent faces a villainous choice",
        ...(choiceOps.length > 0 ? { subOps: choiceOps } : {}),
      });
      break;
    }

    case "Airbend":
      outOps.push({
        op: "interaction-exile-removal",
        forgeVerb: verb,
        tier: 2,
        isMassEffect: false,
        selector: validSel,
        statement: statement || "Airbend (exile and allow recast)",
      });
      break;

    case "Recruit":
    case "Assimilate":
    case "ChangeCombatants":
    case "EndOfTurn":
    case "Nothing":
      outOps.push({
        op: "keyword-ability",
        forgeVerb: verb,
        tier: 2,
        isMassEffect: false,
        selector: validSel,
        statement: statement || `Forge effect: ${verb}`,
      });
      break;

    default:
      unmappedVerbs.push(verb);
      outOps.push({
        op: "unmapped",
        forgeVerb: verb,
        tier: 3,
        isMassEffect: false,
        selector: validSel,
        statement: statement || `Unmapped Forge verb: ${verb}`,
      });
      break;
  }

  for (const sub of node.subAbilities) {
    lowerEffectNode(sub, svars, cardName, outOps, unmappedVerbs);
  }
}

function lowerTriggerHeader(node: ForgeResolvedNode, cardName: string): ForgeLoweredTrigger {
  const mode = node.headValue;
  const p = node.params;
  const origin = p.Origin?.toLowerCase();
  const destination = p.Destination?.toLowerCase();
  const statement = cleanDescription(p.TriggerDescription, cardName) || `Trigger: ${mode}`;

  let canonicalEvent: ForgeLoweredTrigger["canonicalEvent"] = "other";
  if (mode === "ChangesZone" || mode === "ChangesZoneAll") {
    if (destination === "battlefield") canonicalEvent = "etb";
    else if (origin === "battlefield" && destination === "graveyard") canonicalEvent = "dies";
    else if (origin === "battlefield") canonicalEvent = "ltb";
    else canonicalEvent = "zone-change";
  } else if (mode === "SpellCast" || mode === "SpellCastOrCopy" || mode === "SpellAbilityCast") {
    canonicalEvent = "spell-cast";
  } else if (mode === "Attacks" || mode === "AttackersDeclared" || mode === "AttackersDeclaredOneTarget") {
    canonicalEvent = "attacks";
  } else if (mode === "Blocks" || mode === "BlockersDeclared") {
    canonicalEvent = "blocks";
  } else if (mode === "DamageDone" || mode === "DamageDoneOnce" || mode === "DamageDealtOnce") {
    canonicalEvent = "damage-done";
  } else if (mode === "Drawn") {
    canonicalEvent = "drawn";
  } else if (mode === "Discarded" || mode === "DiscardedAll") {
    canonicalEvent = "discarded";
  } else if (mode === "Sacrificed" || mode === "SacrificedOnce") {
    canonicalEvent = "sacrificed";
  } else if (mode === "CounterAdded" || mode === "CounterAddedOnce") {
    canonicalEvent = "counter-added";
  } else if (mode === "Phase") {
    canonicalEvent = "phase-step";
  } else if (mode === "TapsForMana") {
    canonicalEvent = "tap-for-mana";
  } else if (mode === "LifeGained") {
    canonicalEvent = "life-gained";
  } else if (mode === "LifeLost" || mode === "LifeLostAll") {
    canonicalEvent = "life-lost";
  } else if (mode === "BecomesTarget" || mode === "BecomesTargetOnce") {
    canonicalEvent = "becomes-target";
  }

  return {
    mode,
    canonicalEvent,
    ...(p.ValidCard ? { validCard: parseForgeSelector(p.ValidCard) } : {}),
    ...(p.ValidSource ? { validSource: parseForgeSelector(p.ValidSource) } : {}),
    ...(p.ValidTarget ? { validTarget: parseForgeSelector(p.ValidTarget) } : {}),
    ...(origin ? { originZone: origin } : {}),
    ...(destination ? { destinationZone: destination } : {}),
    ...(p.Phase ? { phase: p.Phase } : {}),
    ...(p.CombatDamage === "True" ? { combatDamageOnly: true } : {}),
    optional: Boolean(p.OptionalDecider),
    statement,
  };
}

function lowerStaticNode(
  node: ForgeResolvedNode,
  svars: Readonly<Record<string, string>>,
  cardName: string,
  unmappedVerbs: string[],
): ForgeLoweredOperation[] {
  const mode = node.headValue;
  const p = node.params;
  const statement = cleanDescription(p.Description, cardName) || `Static: ${mode}`;
  const affected = p.Affected
    ? parseForgeSelector(p.Affected)
    : p.ValidCard
      ? parseForgeSelector(p.ValidCard)
      : undefined;

  if (mode === "ReduceCost") {
    return [
      {
        op: "cost-reduction",
        forgeVerb: `S:${mode}`,
        tier: 1,
        isMassEffect: true,
        selector: affected,
        amount: parseForgeCountExpr(p.Amount, svars),
        statement,
      },
    ];
  }

  if (
    mode === "RaiseCost" ||
    mode.startsWith("Cant") ||
    mode === "MustAttack" ||
    mode === "MustBlock" ||
    mode === "Prevent" ||
    mode === "DisableTriggers" ||
    mode === "SkipPhase"
  ) {
    return [
      {
        op: "stax-restriction",
        forgeVerb: `S:${mode}`,
        tier: 1,
        isMassEffect: true,
        selector: affected,
        statement,
      },
    ];
  }

  if (mode === "Panharmonicon" || mode === "ModifyPt") {
    return [
      {
        op: mode === "Panharmonicon" ? "replacement-doubler" : "pump-modify-pt",
        forgeVerb: `S:${mode}`,
        tier: 1,
        isMassEffect: true,
        selector: affected,
        statement,
      },
    ];
  }

  if (mode === "ETBTapped") {
    return [
      {
        op: "enter-tapped",
        forgeVerb: `S:${mode}`,
        tier: 1,
        isMassEffect: Boolean(affected),
        selector: affected,
        statement,
      },
    ];
  }

  if (mode === "UntapOtherPlayer") {
    return [
      {
        op: "untap",
        forgeVerb: `S:${mode}`,
        tier: 1,
        isMassEffect: true,
        selector: affected,
        statement,
      },
    ];
  }

  if (mode === "IgnoreLegendRule") {
    return [
      {
        op: "replacement-skip-or-modify",
        forgeVerb: `S:${mode}`,
        tier: 1,
        isMassEffect: true,
        selector: affected,
        statement,
      },
    ];
  }

  if (mode === "AttackRestrict") {
    return [
      {
        op: "stax-restriction",
        forgeVerb: `S:${mode}`,
        tier: 1,
        isMassEffect: true,
        selector: affected,
        statement,
      },
    ];
  }

  if (
    mode === "ManaConvert" ||
    mode === "ActivateAbilityAsIfHaste" ||
    mode === "CombatDamageToughness" ||
    mode === "AssignCombatDamageAsUnblocked" ||
    mode === "UnspentMana" ||
    mode === "IgnoreLandWalk" ||
    mode === "TapPowerValue"
  ) {
    return [
      {
        op: "grant-ability",
        forgeVerb: `S:${mode}`,
        tier: mode === "ManaConvert" || mode === "ActivateAbilityAsIfHaste" ? 1 : 2,
        isMassEffect: true,
        selector: affected,
        statement,
      },
    ];
  }

  if (mode === "OptionalAttackCost") {
    const grantedOps: ForgeLoweredOperation[] = [];
    for (const g of node.grantedAbilities) {
      if (g.headKey === "Mode") {
        for (const sub of g.subAbilities) {
          lowerEffectNode(sub, svars, cardName, grantedOps, unmappedVerbs);
        }
      } else {
        lowerEffectNode(g, svars, cardName, grantedOps, unmappedVerbs);
      }
    }
    return [
      {
        op: "grant-ability",
        forgeVerb: `S:${mode}`,
        tier: 2,
        isMassEffect: false,
        selector: affected,
        statement,
        ...(grantedOps.length > 0 ? { subOps: grantedOps } : {}),
      },
    ];
  }

  if (mode === "Continuous") {
    const ops: ForgeLoweredOperation[] = [];
    if (p.AdjustLandPlays) {
      ops.push({
        op: "additional-land-play",
        forgeVerb: "S:Continuous:AdjustLandPlays",
        tier: 1,
        isMassEffect: false,
        amount: parseForgeCountExpr(p.AdjustLandPlays, svars),
        statement,
      });
    }
    if (p.AddType || p.AddAllCreatureTypes === "True") {
      const types = p.AddType
        ? p.AddType.split(/[&,]/).map((t) => t.trim()).filter(Boolean)
        : ["AllCreatureTypes"];
      ops.push({
        op: "grant-type",
        forgeVerb: "S:Continuous:AddType",
        tier: 1,
        isMassEffect: true,
        selector: affected,
        grantedTypes: types,
        statement,
      });
    }
    if (node.grantedAbilities.length > 0) {
      const grantedOps: ForgeLoweredOperation[] = [];
      for (const g of node.grantedAbilities) {
        if (g.headKey === "Mode") {
          for (const sub of g.subAbilities) {
            lowerEffectNode(sub, svars, cardName, grantedOps, unmappedVerbs);
          }
        } else {
          lowerEffectNode(g, svars, cardName, grantedOps, unmappedVerbs);
        }
      }
      ops.push({
        op: "grant-ability",
        forgeVerb: "S:Continuous:AddAbility",
        tier: 1,
        isMassEffect: true,
        selector: affected,
        statement,
        ...(grantedOps.length > 0 ? { subOps: grantedOps } : {}),
      });
    }
    if (p.AddPower || p.AddToughness || p.SetPower || p.SetToughness) {
      const dynamicRaw = [p.AddPower, p.AddToughness, p.SetPower, p.SetToughness].find(
        (v) => v && !/^[+-]?\d+$/.test(v.trim()),
      );
      const dynamicAmount = dynamicRaw
        ? parseForgeCountExpr(dynamicRaw.replace(/^[+-]/, ""), svars)
        : undefined;
      ops.push({
        op: "pump-modify-pt",
        forgeVerb: "S:Continuous:PT",
        tier: 1,
        isMassEffect: true,
        selector: affected,
        ...(dynamicAmount && dynamicAmount.kind !== "constant" && dynamicAmount.kind !== "unknown"
          ? { amount: dynamicAmount }
          : {}),
        powerDelta: p.AddPower ?? p.SetPower,
        toughnessDelta: p.AddToughness ?? p.SetToughness,
        grantedKeyword: p.AddKeyword,
        statement,
      });
    } else if (p.AddKeyword) {
      ops.push({
        op: "protection-grant",
        forgeVerb: "S:Continuous:AddKeyword",
        tier: 1,
        isMassEffect: true,
        selector: affected,
        grantedKeyword: p.AddKeyword,
        statement,
      });
    }
    if (p.MayPlay || p.MayLookAt) {
      ops.push({
        op: "cast-or-play-permission",
        forgeVerb: "S:Continuous:MayPlay",
        tier: 1,
        isMassEffect: false,
        selector: affected,
        statement,
      });
    }
    if (p.GainControl === "True") {
      ops.push({
        op: "gain-control",
        forgeVerb: "S:Continuous:GainControl",
        tier: 1,
        isMassEffect: false,
        selector: affected,
        statement,
      });
    }
    if (ops.length === 0) {
      ops.push({
        op: "grant-ability",
        forgeVerb: "S:Continuous",
        tier: 2,
        isMassEffect: true,
        selector: affected,
        statement,
      });
    }
    return ops;
  }

  // Known Tier 2 static modes
  if (
    [
      "CastWithFlash",
      "MayPlay",
      "AlternativeCost",
      "OptionalCost",
      "CanAttackDefender",
      "MinMaxBlocker",
      "AssignNoCombatDamage",
      "AttackingCost",
      "BlockingCost",
      "MaxHandSize",
      "NoMaxHandSize",
      "ShareLandType",
      "SetCost",
    ].includes(mode)
  ) {
    return [
      {
        op:
          mode === "MayPlay" || mode === "CastWithFlash" || mode === "AlternativeCost"
            ? "cast-or-play-permission"
            : "stax-restriction",
        forgeVerb: `S:${mode}`,
        tier: 2,
        isMassEffect: true,
        selector: affected,
        statement,
      },
    ];
  }

  unmappedVerbs.push(`S:${mode}`);
  return [
    {
      op: "unmapped",
      forgeVerb: `S:${mode}`,
      tier: 3,
      isMassEffect: false,
      selector: affected,
      statement,
    },
  ];
}

function lowerReplacementNode(
  node: ForgeResolvedNode,
  cardName: string,
): ForgeLoweredOperation[] {
  const event = node.headValue;
  const p = node.params;
  const statement = cleanDescription(p.Description, cardName) || `Replacement: ${event}`;
  const validCard = p.ValidCard ? parseForgeSelector(p.ValidCard) : undefined;
  const replaceWith = p.ReplaceWith ?? "";

  if (
    event === "Moved" &&
    (/ETBTapped|Tapped/i.test(replaceWith) ||
      p.Tap === "True" ||
      /\benters?(?: the battlefield)? tapped\b/i.test(statement))
  ) {
    return [
      {
        op: "enter-tapped",
        forgeVerb: `R:${event}`,
        tier: 1,
        isMassEffect: false,
        selector: validCard,
        statement,
      },
    ];
  }

  if (
    /Double|Twice|AddOne|Additional/i.test(replaceWith) ||
    /\btwice that many\b|\badditional\b/i.test(statement)
  ) {
    return [
      {
        op: "replacement-doubler",
        forgeVerb: `R:${event}`,
        tier: 1,
        isMassEffect: true,
        selector: validCard,
        statement,
      },
    ];
  }

  return [
    {
      op: "replacement-skip-or-modify",
      forgeVerb: `R:${event}`,
      tier: 1,
      isMassEffect: false,
      selector: validCard,
      statement,
    },
  ];
}

function lowerFace(
  face: ForgeFaceAst,
  tokenMap?: ReadonlyMap<string, ForgeTokenSpec>,
): ForgeFaceIR {
  const abilities: ForgeLoweredAbility[] = [];
  const unmappedAbilities: ForgeUnmappedAbility[] = [];
  const keywords: string[] = [];
  let abilityCounter = 0;

  for (const entry of face.entries) {
    const tree = resolveEntrySvarTree(entry, face, tokenMap);

    // 1. Keywords (`K:`)
    if (entry.kind === "K") {
      const kw = entry.headValue;
      keywords.push(entry.params.Keyword ?? kw);

      // Saga chapters: `K:Chapter:3:S1,S2,S3`
      if (kw === "Chapter" && tree.subAbilities.length > 0) {
        for (let i = 0; i < tree.subAbilities.length; i += 1) {
          const chNode = tree.subAbilities[i];
          const ops: ForgeLoweredOperation[] = [];
          const unmappedVerbs: string[] = [];
          lowerEffectNode(chNode, face.svars, face.name, ops, unmappedVerbs);
          const desc = cleanDescription(chNode.params.SpellDescription, face.name) || null;
          abilities.push({
            abilityId: `f${face.faceIndex}_a${abilityCounter++}`,
            faceIndex: face.faceIndex,
            kind: "saga-chapter",
            forgeSourceLine: entry.lineNumber,
            forgeHead: `K:Chapter:${i + 1}`,
            description: desc,
            operations: ops,
            chapterNumber: i + 1,
            isManaAbility: false,
            isSorceryTiming: false,
            oncePerTurn: false,
            fullyMapped: unmappedVerbs.length === 0,
          });
          if (unmappedVerbs.length > 0) {
            unmappedAbilities.push({
              faceIndex: face.faceIndex,
              lineNumber: entry.lineNumber,
              forgeVerb: unmappedVerbs.join(","),
              description: desc,
              rawLine: entry.rawLine,
            });
          }
        }
        continue;
      }

      // `K:Class:2:2 U:AddTrigger$ SVar` -> lower class level granted abilities/triggers!
      if (kw === "Class" && tree.grantedAbilities.length > 0) {
        for (const granted of tree.grantedAbilities) {
          const ops: ForgeLoweredOperation[] = [];
          const unmappedVerbs: string[] = [];
          if (granted.headKey === "Mode" && granted.subAbilities.length > 0) {
            for (const sub of granted.subAbilities) {
              lowerEffectNode(sub, face.svars, face.name, ops, unmappedVerbs);
            }
          } else {
            lowerEffectNode(granted, face.svars, face.name, ops, unmappedVerbs);
          }
          const desc =
            cleanDescription(
              granted.params.TriggerDescription ?? granted.params.SpellDescription ?? granted.params.Description,
              face.name,
            ) || entry.params.Keyword;
          abilities.push({
            abilityId: `f${face.faceIndex}_a${abilityCounter++}`,
            faceIndex: face.faceIndex,
            kind: granted.headKey === "Mode" ? "triggered" : "activated",
            forgeSourceLine: entry.lineNumber,
            forgeHead: `K:Class:${granted.refName ?? kw}`,
            description: desc,
            ...(granted.headKey === "Mode" ? { trigger: lowerTriggerHeader(granted, face.name) } : {}),
            operations: ops,
            isManaAbility: false,
            isSorceryTiming: true,
            oncePerTurn: false,
            fullyMapped: unmappedVerbs.length === 0,
          });
        }
        continue;
      }

      // `K:Transmute:<cost>` or `K:TypeCycling:<type>:<cost>` -> tutor-search keyword macro!
      if (kw === "Transmute" || kw === "TypeCycling") {
        const argParts = (entry.params.KeywordArg ?? "").split(":");
        const typeSelector = kw === "TypeCycling" && argParts[0] ? argParts[0].trim() : "Card";
        abilities.push({
          abilityId: `f${face.faceIndex}_a${abilityCounter++}`,
          faceIndex: face.faceIndex,
          kind: "activated",
          forgeSourceLine: entry.lineNumber,
          forgeHead: `K:${kw}`,
          description: entry.params.Keyword ?? kw,
          operations: [
            {
              op: "tutor-search",
              forgeVerb: `K:${kw}`,
              tier: 1,
              isMassEffect: false,
              originZone: "library",
              destinationZone: "hand",
              selector: parseForgeSelector(typeSelector),
              statement:
                kw === "Transmute"
                  ? "Transmute: Search your library for a card with the same mana value and put it into your hand."
                  : `Typecycling: Search your library for a ${typeSelector} card and put it into your hand.`,
            },
          ],
          isManaAbility: false,
          isSorceryTiming: kw === "Transmute",
          oncePerTurn: false,
          fullyMapped: true,
        });
        continue;
      }

      // `K:Cycling:<cost>` -> draw keyword macro!
      if (kw === "Cycling") {
        abilities.push({
          abilityId: `f${face.faceIndex}_a${abilityCounter++}`,
          faceIndex: face.faceIndex,
          kind: "activated",
          forgeSourceLine: entry.lineNumber,
          forgeHead: `K:${kw}`,
          description: entry.params.Keyword ?? kw,
          operations: [
            {
              op: "draw",
              forgeVerb: "K:Cycling",
              tier: 2,
              isMassEffect: false,
              amount: { kind: "constant", value: 1 },
              statement: `Cycling: Discard ${face.name} and draw a card.`,
            },
          ],
          isManaAbility: false,
          isSorceryTiming: false,
          oncePerTurn: false,
          fullyMapped: true,
        });
        continue;
      }

      // `K:ETBReplacement:Other:LandTapped` OR `K:ETBReplacement:Other:<SVar>:Mandatory:Battlefield:<Selector>` (e.g. Tayam!)
      if (kw === "ETBReplacement") {
        const kwArg = entry.params.KeywordArg ?? "";
        if (/Tapped/i.test(kwArg)) {
          abilities.push({
            abilityId: `f${face.faceIndex}_a${abilityCounter++}`,
            faceIndex: face.faceIndex,
            kind: "replacement",
            forgeSourceLine: entry.lineNumber,
            forgeHead: entry.rawLine,
            description: `${face.name} enters tapped.`,
            operations: [
              {
                op: "enter-tapped",
                forgeVerb: "K:ETBReplacement",
                tier: 1,
                isMassEffect: false,
                statement: `${face.name} enters tapped.`,
              },
            ],
            isManaAbility: false,
            isSorceryTiming: false,
            oncePerTurn: false,
            fullyMapped: true,
          });
          continue;
        }
        if (tree.subAbilities.length > 0) {
          const argParts = kwArg.split(":");
          const affectedRaw = argParts.length >= 5 ? argParts.slice(4).join(":").trim() : "";
          const affectedSel = affectedRaw ? parseForgeSelector(affectedRaw) : undefined;
          const ops: ForgeLoweredOperation[] = [];
          const unmappedVerbs: string[] = [];
          for (const sub of tree.subAbilities) {
            lowerEffectNode(sub, face.svars, face.name, ops, unmappedVerbs);
          }
          if (affectedSel) {
            for (const o of ops) {
              if (!o.selector) o.selector = affectedSel;
            }
          }
          const desc =
            cleanDescription(tree.subAbilities[0]?.params.SpellDescription, face.name) ||
            entry.params.Keyword;
          abilities.push({
            abilityId: `f${face.faceIndex}_a${abilityCounter++}`,
            faceIndex: face.faceIndex,
            kind: "replacement",
            forgeSourceLine: entry.lineNumber,
            forgeHead: `K:ETBReplacement:${argParts[1] ?? "Other"}`,
            description: desc,
            operations: ops,
            isManaAbility: false,
            isSorceryTiming: false,
            oncePerTurn: false,
            fullyMapped: unmappedVerbs.length === 0,
          });
          continue;
        }
      }

      // Standard keyword ability
      abilities.push({
        abilityId: `f${face.faceIndex}_a${abilityCounter++}`,
        faceIndex: face.faceIndex,
        kind: "keyword",
        forgeSourceLine: entry.lineNumber,
        forgeHead: `K:${kw}`,
        description: entry.params.Keyword ?? kw,
        operations: [
          {
            op: "keyword-ability",
            forgeVerb: `K:${kw}`,
            tier: 2,
            isMassEffect: false,
            grantedKeyword: kw,
            statement: entry.params.Keyword ?? kw,
          },
        ],
        isManaAbility: false,
        isSorceryTiming: false,
        oncePerTurn: false,
        fullyMapped: true,
      });
      continue;
    }

    // 2. Activated / Spell abilities (`A:`)
    if (entry.kind === "A") {
      const isSpell = entry.headKey === "SP";
      const ops: ForgeLoweredOperation[] = [];
      const unmappedVerbs: string[] = [];
      lowerEffectNode(tree, face.svars, face.name, ops, unmappedVerbs);
      const costs = entry.params.Cost ? parseForgeCost(entry.params.Cost) : undefined;
      const desc = cleanDescription(entry.params.SpellDescription, face.name) || null;
      const isManaAbility =
        !isSpell && (entry.headValue === "Mana" || entry.headValue === "ManaReflected");

      abilities.push({
        abilityId: `f${face.faceIndex}_a${abilityCounter++}`,
        faceIndex: face.faceIndex,
        kind: isSpell ? "spell" : "activated",
        forgeSourceLine: entry.lineNumber,
        forgeHead: `${entry.headKey}$ ${entry.headValue}`,
        description: desc,
        ...(costs ? { costs } : {}),
        operations: ops,
        isManaAbility,
        isSorceryTiming: entry.params.SorcerySpeed === "True" || Boolean(costs?.isLoyaltyCost),
        oncePerTurn: entry.params.ActivationLimit === "1",
        fullyMapped: unmappedVerbs.length === 0,
      });

      if (unmappedVerbs.length > 0) {
        unmappedAbilities.push({
          faceIndex: face.faceIndex,
          lineNumber: entry.lineNumber,
          forgeVerb: unmappedVerbs.join(","),
          description: desc,
          rawLine: entry.rawLine,
        });
      }
      continue;
    }

    // 3. Triggered abilities (`T:`)
    if (entry.kind === "T") {
      const trigger = lowerTriggerHeader(tree, face.name);
      const ops: ForgeLoweredOperation[] = [];
      const unmappedVerbs: string[] = [];
      for (const sub of tree.subAbilities) {
        lowerEffectNode(sub, face.svars, face.name, ops, unmappedVerbs);
      }
      const desc = cleanDescription(entry.params.TriggerDescription, face.name) || null;
      abilities.push({
        abilityId: `f${face.faceIndex}_a${abilityCounter++}`,
        faceIndex: face.faceIndex,
        kind: "triggered",
        forgeSourceLine: entry.lineNumber,
        forgeHead: `T:${entry.headValue}`,
        description: desc,
        trigger,
        operations: ops,
        isManaAbility: false,
        isSorceryTiming: false,
        oncePerTurn: entry.params.ActivationLimit === "1" || /once each turn/i.test(desc ?? ""),
        fullyMapped: unmappedVerbs.length === 0,
      });
      if (unmappedVerbs.length > 0) {
        unmappedAbilities.push({
          faceIndex: face.faceIndex,
          lineNumber: entry.lineNumber,
          forgeVerb: unmappedVerbs.join(","),
          description: desc,
          rawLine: entry.rawLine,
        });
      }
      continue;
    }

    // 4. Static abilities (`S:`)
    if (entry.kind === "S") {
      const unmappedVerbs: string[] = [];
      const ops = lowerStaticNode(tree, face.svars, face.name, unmappedVerbs);
      const desc = cleanDescription(entry.params.Description, face.name) || null;
      abilities.push({
        abilityId: `f${face.faceIndex}_a${abilityCounter++}`,
        faceIndex: face.faceIndex,
        kind: "static",
        forgeSourceLine: entry.lineNumber,
        forgeHead: `S:${entry.headValue}`,
        description: desc,
        operations: ops,
        isManaAbility: false,
        isSorceryTiming: false,
        oncePerTurn: false,
        fullyMapped: unmappedVerbs.length === 0,
      });
      if (unmappedVerbs.length > 0) {
        unmappedAbilities.push({
          faceIndex: face.faceIndex,
          lineNumber: entry.lineNumber,
          forgeVerb: unmappedVerbs.join(","),
          description: desc,
          rawLine: entry.rawLine,
        });
      }
      continue;
    }

    // 5. Replacement effects (`R:`)
    if (entry.kind === "R") {
      const ops = lowerReplacementNode(tree, face.name);
      const desc = cleanDescription(entry.params.Description, face.name) || null;
      abilities.push({
        abilityId: `f${face.faceIndex}_a${abilityCounter++}`,
        faceIndex: face.faceIndex,
        kind: "replacement",
        forgeSourceLine: entry.lineNumber,
        forgeHead: `R:${entry.headValue}`,
        description: desc,
        operations: ops,
        isManaAbility: false,
        isSorceryTiming: false,
        oncePerTurn: false,
        fullyMapped: true,
      });
    }
  }

  // CR 305.6: Lands with basic land subtypes (Plains/Island/Swamp/Mountain/Forest) intrinsically have
  // "{T}: Add {W/U/B/R/G}" even when Forge omits an explicit `A:AB$ Mana` line.
  if (face.types.includes("Land")) {
    const basicSubtypeColors: Array<"W" | "U" | "B" | "R" | "G"> = [];
    if (face.types.includes("Plains")) basicSubtypeColors.push("W");
    if (face.types.includes("Island")) basicSubtypeColors.push("U");
    if (face.types.includes("Swamp")) basicSubtypeColors.push("B");
    if (face.types.includes("Mountain")) basicSubtypeColors.push("R");
    if (face.types.includes("Forest")) basicSubtypeColors.push("G");
    const hasExplicitMana = abilities.some((a) =>
      a.operations.some((o) => o.op === "add-mana"),
    );
    if (basicSubtypeColors.length > 0 && !hasExplicitMana) {
      abilities.push({
        abilityId: `f${face.faceIndex}_a${abilityCounter++}`,
        faceIndex: face.faceIndex,
        kind: "activated",
        forgeSourceLine: 0,
        forgeHead: "CR:305.6:BasicLandMana",
        description: `{T}: Add ${basicSubtypeColors.map((c) => `{${c}}`).join(" or ")}.`,
        costs: parseForgeCost("T"),
        operations: [
          {
            op: "add-mana",
            forgeVerb: "CR:305.6",
            tier: 1,
            isMassEffect: false,
            manaProduction: {
              kind: basicSubtypeColors.length > 1 ? "choose-one" : "fixed",
              colors: basicSubtypeColors,
              amount: { kind: "constant", value: 1 },
            },
            amount: { kind: "constant", value: 1 },
            statement: `{T}: Add ${basicSubtypeColors.map((c) => `{${c}}`).join(" or ")}.`,
          },
        ],
        isManaAbility: true,
        isSorceryTiming: false,
        oncePerTurn: false,
        fullyMapped: true,
      });
    }
  }

  return {
    faceIndex: face.faceIndex,
    name: face.name,
    manaCost: face.manaCost,
    types: face.types,
    oracle: face.oracle,
    keywords,
    abilities,
    unmappedAbilities,
    forgeHints: {
      deckHas: face.deckHas,
      deckNeeds: face.deckNeeds,
      deckHints: face.deckHints,
    },
  };
}

function collectAllOps(ops: readonly ForgeLoweredOperation[]): ForgeLoweredOperation[] {
  const flat: ForgeLoweredOperation[] = [];
  for (const op of ops) {
    flat.push(op);
    if (op.subOps && op.subOps.length > 0) {
      flat.push(...collectAllOps(op.subOps));
    }
  }
  return flat;
}

/**
 * Compile a matched `ForgeCardAst@1` into a deterministic `ForgeCardIR@1`.
 */
export function compileForgeCardAstToIR(params: {
  oracleId: string;
  cardName: string;
  layout: string;
  forgeCommitSha: string;
  ast: ForgeCardAst;
  tokenMap?: ReadonlyMap<string, ForgeTokenSpec>;
}): ForgeCardIR {
  const faces = params.ast.faces.map((f) => lowerFace(f, params.tokenMap));

  let totalAbilities = 0;
  let mappedAbilities = 0;
  let unmappedAbilities = 0;
  let tier1Ops = 0;
  let tier2Ops = 0;
  let tier3Ops = 0;
  let hasManaProduction = false;
  let hasTutor = false;
  let hasDraw = false;
  let hasInteraction = false;
  let hasRecursion = false;
  let hasProtection = false;
  let hasBlink = false;
  let entersTapped = false;
  let entersTappedConditional = false;

  const INTERACTION_SET = new Set([
    "interaction-exile-removal",
    "interaction-destroy-removal",
    "interaction-sacrifice-removal",
    "interaction-counterspell",
    "interaction-damage",
    "interaction-bounce",
    "interaction-tap-stun",
    "interaction-graveyard-hate",
    "stax-restriction",
    "phase-out",
  ]);
  const DRAW_SET = new Set([
    "draw",
    "dig-selection",
    "scry",
    "surveil",
    "impulse-draw",
    "delayed-card-advantage",
    "loot-connive",
  ]);

  for (const face of faces) {
    totalAbilities += face.abilities.length;
    unmappedAbilities += face.unmappedAbilities.length;
    for (const ab of face.abilities) {
      if (ab.fullyMapped) mappedAbilities += 1;
      for (const op of collectAllOps(ab.operations)) {
        if (op.tier === 1) tier1Ops += 1;
        else if (op.tier === 2) tier2Ops += 1;
        else tier3Ops += 1;

        if (op.op === "add-mana") {
          hasManaProduction = true;
          if (op.manaProduction?.addsNoCounter) hasProtection = true;
        }
        if (
          op.op === "tutor-search" &&
          op.affectedPlayer !== "targeted-controller" &&
          op.affectedPlayer !== "opponent"
        ) {
          hasTutor = true;
        }
        if (
          DRAW_SET.has(op.op) &&
          op.affectedPlayer !== "targeted-controller" &&
          op.affectedPlayer !== "opponent"
        ) {
          hasDraw = true;
        }
        if (INTERACTION_SET.has(op.op)) hasInteraction = true;
        if (op.op === "recursion-reanimate") hasRecursion = true;
        if (
          op.op === "protection-grant" ||
          op.op === "prevent-damage" ||
          op.op === "regenerate" ||
          op.op === "phase-out" ||
          op.forgeVerb === "S:CantBeCountered"
        ) {
          hasProtection = true;
        }
        if (op.op === "blink-flicker") hasBlink = true;
        if (op.op === "enter-tapped") {
          entersTapped = true;
          if (/\bunless\b|\bif you control\b|\bpay \d+ life\b|\breveal\b/i.test(op.statement)) {
            entersTappedConditional = true;
          }
        }
        if (op.op === "create-token" && op.tokenSpecs?.some((t) => t.producesMana)) {
          hasManaProduction = true;
        }
      }
    }
  }

  const body = {
    schemaVersion: FORGE_CARD_IR_SCHEMA,
    compilerVersion: FORGE_COMPILER_VERSION,
    oracleId: params.oracleId,
    cardName: params.cardName,
    normalizedName: normalizeForgeCardKey(params.cardName),
    layout: params.layout,
    source: "forge-ir" as const,
    forgeCommitSha: params.forgeCommitSha,
    forgeScriptPath: params.ast.relativePath,
    alternateMode: params.ast.faces[0]?.alternateMode ?? null,
    faces,
    summary: {
      totalAbilities,
      mappedAbilities,
      unmappedAbilities,
      tier1Ops,
      tier2Ops,
      tier3Ops,
      hasManaProduction,
      hasTutor,
      hasDraw,
      hasInteraction,
      hasRecursion,
      hasProtection,
      hasBlink,
      entersTapped,
      entersTappedConditional,
    },
  };

  return {
    ...body,
    irHash: sha256Json(body),
  };
}
