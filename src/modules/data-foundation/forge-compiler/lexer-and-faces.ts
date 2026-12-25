/**
 * Stage 1: Lexer & Multi-Face Splitter for Card-Forge declarative `.txt` card scripts.
 *
 * Splits `ALTERNATE` blocks cleanly into `ForgeFaceAst[]`, parses `A:` / `T:` / `S:` / `R:` / `K:`
 * pipe-delimited `Key$ Value` clauses, extracts `SVar:` maps and `DeckHas`/`DeckNeeds`/`DeckHints`.
 */
import {
  FORGE_CARD_AST_SCHEMA,
  type ForgeAlternateMode,
  type ForgeCardAst,
  type ForgeFaceAst,
  type ForgeRawAbilityEntry,
  type ForgeRawEntryKind,
} from "./contracts";

const ALTERNATE_MODE_MAP: Record<string, ForgeAlternateMode> = {
  Modal: "Modal",
  Split: "Split",
  Adventure: "Adventure",
  DoubleFaced: "DoubleFaced",
  Flip: "Flip",
  Meld: "Meld",
  Specialize: "Specialize",
};

const ENTRY_PREFIXES = new Set<ForgeRawEntryKind>(["A", "T", "S", "R", "K"]);

/**
 * Parse a Forge pipe-delimited clause string (e.g. `AB$ Mana | Cost$ T | Produced$ G`)
 * into its head key/value and parameter map.
 */
export function parseForgePipeParams(body: string): {
  headKey: string;
  headValue: string;
  params: Record<string, string>;
} {
  const segments = body.split("|").map((seg) => seg.trim()).filter(Boolean);
  if (segments.length === 0) {
    return { headKey: "", headValue: "", params: {} };
  }

  let headKey = "";
  let headValue = "";
  const params: Record<string, string> = {};

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    const dollarIdx = seg.indexOf("$");
    if (dollarIdx > 0) {
      const key = seg.slice(0, dollarIdx).trim();
      const value = seg.slice(dollarIdx + 1).trim();
      if (i === 0) {
        headKey = key;
        headValue = value;
      }
      // Keep first occurrence if duplicate key appears, or merge? Forge keys are unique per clause.
      params[key] = value;
    } else if (i === 0) {
      headKey = "Keyword";
      headValue = seg;
      params.Keyword = seg;
    } else {
      // Bare flag segment without `$`
      params[seg] = "True";
    }
  }

  return { headKey, headValue, params };
}

function createEmptyFace(faceIndex: number): ForgeFaceAst {
  return {
    faceIndex,
    name: "",
    manaCost: null,
    types: [],
    colors: [],
    pt: null,
    loyalty: null,
    defense: null,
    alternateMode: null,
    meldPair: null,
    oracle: null,
    entries: [],
    svars: {},
    deckHas: [],
    deckNeeds: [],
    deckHints: [],
  };
}

function normalizeForgeColorWord(word: string): string | null {
  switch (word.trim().toLowerCase()) {
    case "white":
    case "w":
      return "W";
    case "blue":
    case "u":
      return "U";
    case "black":
    case "b":
      return "B";
    case "red":
    case "r":
      return "R";
    case "green":
    case "g":
      return "G";
    case "colorless":
    case "c":
      return "C";
    default:
      return null;
  }
}

/**
 * Lex a single Forge `.txt` card script into a multi-face `ForgeCardAst@1`.
 */
export function lexForgeCardScript(rawText: string, relativePath: string): ForgeCardAst {
  const lines = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const faces: ForgeFaceAst[] = [];
  let current = createEmptyFace(0);

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNumber = idx + 1;
    const trimmed = lines[idx].trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    if (trimmed === "ALTERNATE") {
      if (current.name) {
        faces.push(current);
      }
      current = createEmptyFace(faces.length);
      continue;
    }

    const colonIdx = trimmed.indexOf(":");
    if (colonIdx <= 0) continue;

    const field = trimmed.slice(0, colonIdx).trim();
    const rest = trimmed.slice(colonIdx + 1).trim();

    if (field === "Name") {
      current.name = rest;
      continue;
    }
    if (field === "ManaCost") {
      current.manaCost = rest === "no cost" ? null : rest;
      continue;
    }
    if (field === "Types") {
      current.types = rest.split(/\s+/).filter(Boolean);
      continue;
    }
    if (field === "Colors") {
      current.colors = rest
        .split(/[,\s]+/)
        .map(normalizeForgeColorWord)
        .filter((c): c is string => c !== null);
      continue;
    }
    if (field === "PT") {
      current.pt = rest;
      continue;
    }
    if (field === "Loyalty") {
      current.loyalty = rest;
      continue;
    }
    if (field === "Defense") {
      current.defense = rest;
      continue;
    }
    if (field === "AlternateMode") {
      current.alternateMode = ALTERNATE_MODE_MAP[rest] ?? "Other";
      continue;
    }
    if (field === "MeldPair") {
      current.meldPair = rest;
      continue;
    }
    if (field === "Oracle") {
      current.oracle = rest.replace(/\\n/g, "\n");
      continue;
    }
    if (field === "DeckHas") {
      current.deckHas.push(rest);
      continue;
    }
    if (field === "DeckNeeds") {
      current.deckNeeds.push(rest);
      continue;
    }
    if (field === "DeckHints") {
      current.deckHints.push(rest);
      continue;
    }
    if (field === "SVar") {
      const svarColon = rest.indexOf(":");
      if (svarColon > 0) {
        const svarName = rest.slice(0, svarColon).trim();
        const svarBody = rest.slice(svarColon + 1).trim();
        current.svars[svarName] = svarBody;
      }
      continue;
    }

    if (ENTRY_PREFIXES.has(field as ForgeRawEntryKind)) {
      const kind = field as ForgeRawEntryKind;
      if (kind === "K") {
        // Keywords can be `K:Flying`, `K:Ward:2`, `K:Chapter:3:S1,S2,S3`, `K:Cycling:2`, `K:Equip:1`
        const kColon = rest.indexOf(":");
        const headKey = "Keyword";
        const headValue = kColon > 0 ? rest.slice(0, kColon).trim() : rest;
        const params: Record<string, string> = { Keyword: rest };
        if (kColon > 0) {
          params.KeywordArg = rest.slice(kColon + 1).trim();
        }
        const entry: ForgeRawAbilityEntry = {
          kind,
          lineNumber,
          rawLine: trimmed,
          headKey,
          headValue,
          params,
        };
        current.entries.push(entry);
      } else {
        const parsed = parseForgePipeParams(rest);
        const entry: ForgeRawAbilityEntry = {
          kind,
          lineNumber,
          rawLine: trimmed,
          headKey: parsed.headKey,
          headValue: parsed.headValue,
          params: parsed.params,
        };
        current.entries.push(entry);
      }
    }
  }

  if (current.name || current.entries.length > 0 || faces.length === 0) {
    faces.push(current);
  }

  return {
    schemaVersion: FORGE_CARD_AST_SCHEMA,
    relativePath,
    faces,
  };
}
