/**
 * Stage 3b: Forge `Cost$` and `Count$` / `SVar:X` Formula Parser.
 *
 * Parses compound Forge activation costs (`T`, `Q`, `2 G`, `PayLife<1>`, `Sac<1/Creature>`,
 * `Discard<1/Card>`, `ExileFromGrave<2/Card>`, `SubCounter<1/P1P1>`, `AddCounter<1/LOYALTY>`,
 * `Return<1/Land>`, `tapXType<1/Creature>`) and quantity expressions (`Count$Valid ...`,
 * `Count$CardCounters...`, `Targeted$CardPower`, etc.).
 */
import type { ForgeCostItem, ForgeCountExpr, ForgeParsedCost } from "./contracts";
import { parseForgeSelector } from "./selector-parser";

function parseNumericOrX(raw: string): number | "X" {
  const trimmed = raw.trim();
  if (/^X$/i.test(trimmed)) return "X";
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : 1;
}

/**
 * Split a Forge `Cost$` string into top-level space-separated tokens without splitting inside `<...>`.
 */
function tokenizeCostString(raw: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let angleDepth = 0;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === "<") {
      angleDepth += 1;
      current += ch;
    } else if (ch === ">") {
      angleDepth = Math.max(0, angleDepth - 1);
      current += ch;
    } else if (/\s/.test(ch) && angleDepth === 0) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

/**
 * Parse a Forge `Cost$` string into a structured `ForgeParsedCost`.
 */
export function parseForgeCost(rawCost: string): ForgeParsedCost {
  const raw = rawCost.trim();
  const tokens = tokenizeCostString(raw);
  const items: ForgeCostItem[] = [];
  let manaGeneric = 0;
  const manaPips = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
  let hasMana = false;
  let hasX = false;
  const manaTokens: string[] = [];
  let tapsSelf = false;
  let sacrificesSelf = false;
  let isLoyaltyCost = false;

  for (const token of tokens) {
    if (token === "T") {
      tapsSelf = true;
      items.push({ kind: "tap-source" });
      continue;
    }
    if (token === "Q") {
      items.push({ kind: "untap-source" });
      continue;
    }
    if (token === "0") {
      hasMana = true;
      manaTokens.push("0");
      continue;
    }
    if (/^\d+$/.test(token)) {
      hasMana = true;
      manaGeneric += Number.parseInt(token, 10);
      manaTokens.push(token);
      continue;
    }
    if (/^[WUBRGC]$/.test(token)) {
      hasMana = true;
      manaPips[token as keyof typeof manaPips] += 1;
      manaTokens.push(token);
      continue;
    }
    if (/^X+$/i.test(token)) {
      hasMana = true;
      hasX = true;
      manaTokens.push(token);
      continue;
    }
    // Hybrid / Phyrexian / Snow mana tokens (`WU`, `2G`, `GP`, `S`)
    if (/^(?:[WUBRG]{2}|2[WUBRG]|[WUBRG]P|S)$/.test(token)) {
      hasMana = true;
      manaTokens.push(token);
      if (token === "S") {
        manaGeneric += 1;
      } else if (token.startsWith("2")) {
        manaGeneric += 2;
      } else if (token.endsWith("P")) {
        const c = token[0] as keyof typeof manaPips;
        if (c in manaPips) manaPips[c] += 1;
      } else {
        // Hybrid: count as 1 generic-equivalent mana value
        manaGeneric += 1;
      }
      continue;
    }

    // Parameterized costs: `Kind<Arg1/Arg2/...>`
    const paramMatch = /^([A-Za-z]+)<(.+)>$/.exec(token);
    if (paramMatch) {
      const kind = paramMatch[1];
      const parts = paramMatch[2].split("/");

      if (kind === "PayLife") {
        items.push({ kind: "pay-life", amount: parseNumericOrX(parts[0] ?? "1") });
        continue;
      }
      if (kind === "Sac") {
        const count = parseNumericOrX(parts[0] ?? "1");
        const selRaw = parts[1] ?? "CARDNAME";
        const isSelf = selRaw === "CARDNAME" || selRaw === "Self";
        if (isSelf) sacrificesSelf = true;
        items.push({
          kind: "sacrifice",
          count,
          selectorRaw: selRaw,
          selector: parseForgeSelector(isSelf ? "Card.Self" : selRaw),
          isSelf,
        });
        continue;
      }
      if (kind === "Discard") {
        const count = parseNumericOrX(parts[0] ?? "1");
        const selRaw = parts[1] ?? "Card";
        const isSelf = selRaw === "CARDNAME" || selRaw === "Self";
        items.push({
          kind: "discard",
          count,
          selectorRaw: selRaw,
          selector: parseForgeSelector(isSelf ? "Card.Self" : selRaw),
          isSelf,
        });
        continue;
      }
      if (
        kind === "ExileFromGrave" ||
        kind === "ExileFromHand" ||
        kind === "Exile" ||
        kind === "ExileFromTop"
      ) {
        const count = parseNumericOrX(parts[0] ?? "1");
        const selRaw = parts[1] ?? "Card";
        const isSelf = selRaw === "CARDNAME" || selRaw === "Self";
        const fromZone =
          kind === "ExileFromGrave"
            ? "graveyard"
            : kind === "ExileFromHand"
              ? "hand"
              : kind === "ExileFromTop"
                ? "library"
                : "battlefield";
        items.push({
          kind: "exile",
          fromZone,
          count,
          selectorRaw: selRaw,
          selector: parseForgeSelector(isSelf ? "Card.Self" : selRaw),
          isSelf,
        });
        continue;
      }
      if (kind === "SubCounter" || kind === "AddCounter" || kind === "RemoveAnyCounter") {
        const count = parseNumericOrX(parts[0] ?? "1");
        const counterType = parts[1] ?? (kind === "RemoveAnyCounter" ? "ANY" : "P1P1");
        if (counterType === "LOYALTY") {
          isLoyaltyCost = true;
          const delta =
            count === "X" ? "X" : kind === "AddCounter" ? count : -count;
          items.push({ kind: "loyalty", delta });
        } else {
          const selRaw = kind === "RemoveAnyCounter" && parts[2] ? parts[2] : undefined;
          items.push({
            kind: kind === "AddCounter" ? "add-counters" : "remove-counters",
            count,
            counterType,
            ...(selRaw ? { selectorRaw: selRaw, selector: parseForgeSelector(selRaw) } : {}),
          });
        }
        continue;
      }
      if (kind === "Return") {
        const count = parseNumericOrX(parts[0] ?? "1");
        const selRaw = parts[1] ?? "CARDNAME";
        const isSelf = selRaw === "CARDNAME" || selRaw === "Self";
        items.push({ kind: "return-to-hand", count, selectorRaw: selRaw, isSelf });
        continue;
      }
      if (kind === "tapXType") {
        const count = parseNumericOrX(parts[0] ?? "1");
        const selRaw = parts[1] ?? "Creature";
        items.push({
          kind: "tap-object",
          count,
          selectorRaw: selRaw,
          selector: parseForgeSelector(selRaw),
        });
        continue;
      }
    }

    items.push({ kind: "other", raw: token });
  }

  if (hasMana) {
    items.unshift({
      kind: "mana",
      generic: manaGeneric,
      pips: manaPips,
      hasX,
      raw: manaTokens.join(" "),
    });
  }

  const totalManaValue =
    manaGeneric + manaPips.W + manaPips.U + manaPips.B + manaPips.R + manaPips.G + manaPips.C;

  return {
    raw,
    items,
    tapsSelf,
    sacrificesSelf,
    isLoyaltyCost,
    totalManaValue,
  };
}

/**
 * Parse a Forge numeric or SVar-backed quantity expression (`NumCards$`, `Amount$`, `NumDmg$`,
 * `LifeAmount$`, `CounterNum$`, etc.).
 */
export function parseForgeCountExpr(
  rawValue: string | undefined,
  svars: Readonly<Record<string, string>>,
): ForgeCountExpr {
  if (!rawValue) return { kind: "constant", value: 1 };
  const trimmed = rawValue.trim();

  if (/^-?\d+$/.test(trimmed)) {
    return { kind: "constant", value: Number.parseInt(trimmed, 10) };
  }

  // Look up SVar if symbol like `X`, `Y`, `Z`, `Amount`
  const expr = svars[trimmed] ?? trimmed;

  if (/^-?\d+$/.test(expr)) {
    return { kind: "constant", value: Number.parseInt(expr, 10) };
  }
  if (/^Count\$xPaid$/i.test(expr) || /^X$/i.test(expr)) {
    return { kind: "x-cost" };
  }

  // `Count$Valid Artifact.YouCtrl` / `Count$ValidGraveyard Creature.YouOwn`
  const validMatch = /^Count\$Valid(?:[A-Za-z]+)?\s+(.+)$/.exec(expr);
  if (validMatch) {
    const selRaw = validMatch[1].split("/")[0].trim();
    return {
      kind: "valid-count",
      selectorRaw: selRaw,
      selector: parseForgeSelector(selRaw),
    };
  }

  // `Count$CardCounters.SOUL`
  const counterMatch = /^Count\$CardCounters\.([A-Za-z0-9_+-]+)/.exec(expr);
  if (counterMatch) {
    return { kind: "counter-count", counterType: counterMatch[1], onSelf: true };
  }

  // `Count$Devotion.Black` or `Count$DevotionDual.White.Blue`
  const devMatch = /^Count\$Devotion(?:Dual)?\.([A-Za-z.]+)/.exec(expr);
  if (devMatch) {
    const colorMap: Record<string, string> = {
      White: "W",
      Blue: "U",
      Black: "B",
      Red: "R",
      Green: "G",
    };
    const colors = devMatch[1]
      .split(".")
      .map((c) => colorMap[c])
      .filter((c): c is string => Boolean(c));
    return { kind: "devotion", colors };
  }

  // `Targeted$CardPower`, `Triggered$CardManaCost`, `Count$CardPower`
  const statMatch = /^(Targeted|Triggered|Remembered|Count)\$(?:Card)?(Power|Toughness|ManaCost|CMC|Life)/i.exec(
    expr,
  );
  if (statMatch) {
    const subjRaw = statMatch[1].toLowerCase();
    const subject =
      subjRaw === "targeted"
        ? "targeted"
        : subjRaw === "triggered"
          ? "triggered"
          : subjRaw === "remembered"
            ? "remembered"
            : "self";
    const statRaw = statMatch[2].toLowerCase();
    const stat =
      statRaw === "power"
        ? "power"
        : statRaw === "toughness"
          ? "toughness"
          : statRaw === "life"
            ? "life"
            : "cmc";
    return { kind: "stat-ref", subject, stat };
  }

  if (expr.startsWith("Count$ThisTurn")) {
    return { kind: "event-count", raw: expr };
  }

  return { kind: "unknown", raw: expr };
}
