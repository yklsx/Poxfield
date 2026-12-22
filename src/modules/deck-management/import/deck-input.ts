import type { DeckEntry } from "@/lib/deck";
import { normalizeName } from "@/lib/deck";
import { readDeckXml } from "@/modules/deck-management/import/deck-xml";
import {
  applyExportProfile,
  type ExportProfileId,
  type ExportProfileSelection,
  type ImportTextBlock,
} from "@/modules/deck-management/import/deck-export-profiles";
export const INPUT_FORMATS = ["auto", "text", "mtgo", "names", "csv", "dek", "cod"] as const;
export type InputFormat = (typeof INPUT_FORMATS)[number];
export type ImportZone = "commanders" | "mainboard" | "sideboard" | "maybeboard" | "companions";
export type ImportZones = Record<ImportZone, DeckEntry[]>;
export type DeckInputResult = {
  schemaVersion: "DeckInput@1";
  format: Exclude<InputFormat, "auto">;
  name?: string;
  zones: ImportZones;
  issues: {
    line: number;
    text: string;
    reason: string;
  }[];
  warnings: string[];
  exportProfile?: ExportProfileSelection;
};
export const MAX_IMPORT_BYTES = 2000000;
const ZONES: Record<string, ImportZone> = {
  commander: "commanders",
  commanders: "commanders",
  command: "commanders",
  cmdr: "commanders",
  指挥官: "commanders",
  deck: "mainboard",
  main: "mainboard",
  mainboard: "mainboard",
  maindeck: "mainboard",
  "main deck": "mainboard",
  主牌: "mainboard",
  主牌库: "mainboard",
  side: "sideboard",
  sideboard: "sideboard",
  sb: "sideboard",
  备牌: "sideboard",
  considering: "maybeboard",
  maybeboard: "maybeboard",
  maybe: "maybeboard",
  备选: "maybeboard",
  companion: "companions",
  companions: "companions",
  行侣: "companions",
};
export function importZone(value: string): ImportZone | undefined {
  return ZONES[value.trim().toLowerCase()];
}
export function emptyImportZones(): ImportZones {
  return { commanders: [], mainboard: [], sideboard: [], maybeboard: [], companions: [] };
}
function add(result: DeckInputResult, zone: ImportZone, entry: DeckEntry) {
  if (
    !entry.name.trim() ||
    !Number.isSafeInteger(entry.quantity) ||
    entry.quantity < 1 ||
    entry.quantity > 999
  )
    throw new Error("Each card needs a name and a quantity between 1 and 999.");
  if (entry.setCode && !/^[a-z0-9]{2,10}$/i.test(entry.setCode))
    throw new Error("Use a set code, not a set name.");
  if (entry.collectorNumber && !entry.setCode)
    throw new Error("A collector number requires a set code.");
  const previous = result.zones[zone].find(
    (value) =>
      normalizeName(value.name) === normalizeName(entry.name) &&
      (value.setCode ?? "") === (entry.setCode ?? "") &&
      (value.collectorNumber ?? "") === (entry.collectorNumber ?? ""),
  );
  if (previous) {
    previous.quantity += entry.quantity;
    previous.categories = [
      ...new Set([...(previous.categories ?? []), ...(entry.categories ?? [])]),
    ];
    if (!!previous.foil !== !!entry.foil) {
      previous.foil = undefined;
      result.warnings.push(
        `Mixed finishes combined for ${entry.name}; the card count is preserved.`,
      );
    }
    if (previous.quantity > 999) throw new Error("Combined card quantity exceeds 999.");
  } else result.zones[zone].push(entry);
}
function selectedZone(categories: string[], explicit?: string): ImportZone | undefined {
  const tagged = [
    ...new Set(categories.map(importZone).filter((value): value is ImportZone => !!value)),
  ];
  const stated = explicit?.trim() ? importZone(explicit) : undefined;
  if (explicit?.trim() && !stated) throw new Error(`Unsupported section: ${explicit}.`);
  const candidates = [...new Set([...tagged, ...(stated ? [stated] : [])])];
  if (candidates.length > 1) throw new Error("Conflicting deck sections on the same card.");
  return candidates[0];
}
function textRows(text: string, result: DeckInputResult) {
  let zone: ImportZone = "mainboard",
    seenCard = false,
    about = false;
  const blocks: ImportTextBlock[] = [];
  let startBlock = true,
    blockHadHeader = false;
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    let line = raw.trim();
    if (!line) {
      startBlock = true;
      blockHadHeader = false;
      if (result.format === "mtgo" && seenCard) zone = "sideboard";
      continue;
    }
    const header = line
      .replace(/^~~\s*/, "")
      .replace(/\s*~~\s*$/, "")
      .replace(/^\/\/\s*/, "")
      .replace(/\s*\/\/\s*$/, "")
      .replace(/^\[|\]$/g, "")
      .replace(/[:：]\s*$/, "")
      .replace(/\s*\(\d+\)$/, "")
      .trim();
    const headerZone = importZone(header);
    if (headerZone) {
      zone = headerZone;
      about = false;
      startBlock = true;
      blockHadHeader = true;
      continue;
    }
    if (header.toLowerCase() === "about") {
      about = true;
      continue;
    }
    if (about && /^name\s+/i.test(line)) {
      result.name = line.replace(/^name\s+/i, "");
      continue;
    }
    if (/^\/\/|^#/.test(line)) continue;
    if (
      /^(creatures?|lands?|artifacts?|enchantments?|instants?|sorcer(?:y|ies)|planeswalkers?|battles?)$/i.test(
        header,
      )
    )
      continue;
    try {
      const prefix = line.match(/^(SB|CMDR|Commander|Companion):\s*/i);
      if (prefix) line = line.slice(prefix[0].length);
      const forced = /\*\s*(?:C|CMDR|Commander)\s*\*/i.test(line) ? "commanders" : undefined;
      line = line.replace(/\*\s*(?:C|CMDR|Commander)\s*\*/gi, "").trim();
      const categories: string[] = [];
      line = line.replace(/(\([a-z0-9]{2,10}\)|\[[a-z0-9]{2,10}\])\s+#(?=\d)/gi, "$1 ");
      line = line.replace(/\[([^\]]+)\]/g, (whole, content: string, offset: number) => {
        const printingPosition =
          /^\d{1,3}\s*[xX]?\s*$/.test(line.slice(0, offset)) ||
          /^\s+#?\d[^\s]*(?:\s+\*[A-Za-z]+\*)?\s*$/.test(line.slice(offset + whole.length));
        if (
          printingPosition &&
          /^[a-z0-9]{2,10}(?::[^\]]+)?$/i.test(content) &&
          !importZone(content)
        )
          return whole;
        categories.push(
          ...content
            .split(",")
            .map((value) => value.replace(/\{[^}]*\}/g, "").trim())
            .filter(Boolean),
        );
        return "";
      });
      line = line
        .replace(/\s+#(!?[^#]+?)(?=\s+#|$)/g, (_whole, tag: string) => {
          categories.push(tag.replace(/^!/, "").trim());
          return "";
        })
        .trim();
      const foil = /\*(?:F|FOIL|E|ETCHED)\*/i.test(line);
      line = line.replace(/\*(?:F|FOIL|E|ETCHED)\*/gi, "").trim();
      const first = line.match(/^(\d{1,3})\s*[xX]?\s*[:.]?\s+(.+)$/),
        last = first ? null : line.match(/^(.+?)\s+[xX]\s*(\d{1,3})$/);
      let quantity: number, name: string;
      if (first) {
        quantity = Number(first[1]);
        name = first[2];
      } else if (last) {
        quantity = Number(last[2]);
        name = last[1];
      } else if (result.format === "names") {
        quantity = 1;
        name = line;
      } else throw new Error("Expected a quantity and card name.");
      let setCode: string | undefined, collectorNumber: string | undefined;
      const before = name.match(/^\[([a-z0-9]{2,10})(?::([^\]]+))?\]\s*(.+)$/i),
        after = before
          ? null
          : (name.match(/\s+\(([a-z0-9]{2,10})\)(?:\s+#?([^\s]+))?\s*$/i) ??
            name.match(/\s+\[([a-z0-9]{2,10})\]\s+#?([^\s]+)\s*$/i));
      if (before) {
        setCode = before[1].toLowerCase();
        collectorNumber = before[2];
        name = before[3];
      } else if (after) {
        setCode = after[1].toLowerCase();
        collectorNumber = after[2];
        name = name.slice(0, after.index).trim();
      }
      name = name.trim().replace(/\s*\/{1,2}\s*/g, " // ");
      const target = selectedZone(categories, prefix?.[1]) ?? forced ?? zone;
      if (forced && target !== forced)
        throw new Error("Conflicting commander and section markers.");
      const entry = {
        name,
        quantity,
        ...(setCode ? { setCode } : {}),
        ...(collectorNumber ? { collectorNumber } : {}),
        ...(foil ? { foil: true } : {}),
        ...(categories.length ? { categories } : {}),
      };
      const sourceEntry = {
        ...entry,
        ...(entry.categories ? { categories: [...entry.categories] } : {}),
      };
      add(result, target, entry);
      if (startBlock) blocks.push(Object.assign([], { hadExplicitHeader: blockHadHeader }));
      blocks[blocks.length - 1].push({ zone: target, entry: sourceEntry });
      startBlock = false;
      blockHadHeader = false;
      seenCard = true;
    } catch (cause) {
      result.issues.push({
        line: index + 1,
        text: raw,
        reason: cause instanceof Error ? cause.message : "Invalid card row.",
      });
    }
  }
  return blocks;
}
type CsvRecord = {
  cells: string[];
  line: number;
  text: string;
};
/** RFC 4180 cells; quoted names, escaped quotes and embedded newlines remain literal. */
function csvRows(
  text: string,
): { rows: CsvRecord[] } | { issue: DeckInputResult["issues"][number] } {
  const rows: CsvRecord[] = [],
    cells: string[] = [];
  let cell = "",
    quoted = false,
    closed = false,
    line = 1,
    start = 1,
    recordOffset = 0;
  const fail = (line: number, reason: string) => ({
    issue: { line, text: text.split(/\r?\n/)[line - 1] ?? "", reason },
  });
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === undefined) return fail(start, "Unclosed CSV quote.");
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else {
        cell += ch;
        if (ch === "\n") line++;
      }
      continue;
    }
    if (ch === '"') {
      if (cell || closed) return fail(line, "Unexpected CSV quote.");
      quoted = true;
      continue;
    }
    if (ch === "," || ch === "\n" || ch === undefined) {
      cells.push(cell);
      cell = "";
      closed = false;
      if (ch !== ",") {
        if (cells.some((value) => value.trim())) {
          const end = ch === "\n" && text[i - 1] === "\r" ? i - 1 : i;
          rows.push({ cells: [...cells], line: start, text: text.slice(recordOffset, end) });
        }
        cells.length = 0;
        line++;
        start = line;
        recordOffset = i + 1;
      }
      continue;
    }
    if (ch === "\r" && text[i + 1] === "\n") continue;
    if (closed && !/\s/.test(ch)) return fail(line, "Unexpected text after CSV quote.");
    if (!closed) cell += ch;
  }
  return { rows };
}
function parseCsv(text: string, result: DeckInputResult) {
  const parsed = csvRows(text);
  if ("issue" in parsed) {
    result.issues.push(parsed.issue);
    return;
  }
  const [header, ...rows] = parsed.rows;
  const headers =
    header?.cells.map((value) =>
      value
        .trim()
        .toLowerCase()
        .replace(/[\s_-]+/g, ""),
    ) ?? [];
  const column = (...names: string[]) =>
    names.map((name) => headers.indexOf(name)).find((index) => index >= 0) ?? -1;
  const nameIndex = column("name", "cardname");
  if (nameIndex < 0) {
    result.issues.push({
      line: header?.line ?? 1,
      text: header?.text ?? "",
      reason: "CSV requires a Name or Card Name column.",
    });
    return;
  }
  for (const row of rows) {
    try {
      if (row.cells.length !== headers.length)
        throw new Error("CSV row has a different number of fields than the header.");
      const value = (...names: string[]) => row.cells[column(...names)]?.trim() ?? "";
      const quantityText = value("quantity", "count", "qty") || "1";
      if (!/^\d+$/.test(quantityText)) throw new Error("CSV quantity must be a positive integer.");
      const categories = value("categories", "tags", "category")
          .split(/[;,|]/)
          .map((value) => value.trim())
          .filter(Boolean),
        zone = selectedZone(categories, value("section", "board", "boardtype")) ?? "mainboard";
      const set = value("setcode", "edition", "set"),
        number = value("collectornumber", "cardnumber", "cn");
      const finish = value("foil", "isfoil", "finish").toLowerCase();
      if (
        finish &&
        ![
          "true",
          "false",
          "1",
          "0",
          "yes",
          "no",
          "foil",
          "nonfoil",
          "non-foil",
          "etched",
          "normal",
        ].includes(finish)
      )
        throw new Error("Unsupported foil/finish value.");
      add(result, zone, {
        name: row.cells[nameIndex].trim(),
        quantity: Number(quantityText),
        ...(set ? { setCode: set.toLowerCase() } : {}),
        ...(number ? { collectorNumber: number } : {}),
        foil: ["true", "1", "yes", "foil", "etched"].includes(finish),
        ...(categories.length ? { categories } : {}),
      });
    } catch (cause) {
      result.issues.push({
        line: row.line,
        text: row.text,
        reason: cause instanceof Error ? cause.message : "Invalid CSV row.",
      });
    }
  }
}
export function parseDeckInput(
  input: string,
  options: {
    format?: InputFormat;
    filename?: string;
    profile?: ExportProfileId;
    commanderCount?: 1 | 2;
  } = {},
): DeckInputResult {
  const text = input.replace(/^\uFEFF/, ""),
    requested = options.format ?? "auto",
    extension = options.filename?.split(".").pop()?.toLowerCase();
  const format =
    requested !== "auto"
      ? requested
      : extension === "dek" || /<Deck(?:\s|>)/.test(text)
        ? "dek"
        : extension === "cod" || /<cockatrice_deck(?:\s|>)/.test(text)
          ? "cod"
          : extension === "csv" ||
              (/^(?:[^\r\n]*,)(?:[^\r\n]*)$/m.test(text.split(/\r?\n/)[0]) &&
                /(?:^|,)\s*"?(?:name|card name)"?\s*(?:,|$)/i.test(text.split(/\r?\n/)[0]))
            ? "csv"
            : extension === "dec"
              ? "mtgo"
              : "text";
  const result: DeckInputResult = {
    schemaVersion: "DeckInput@1",
    format,
    zones: emptyImportZones(),
    issues: [],
    warnings: [],
  };
  let blocks: ImportTextBlock[] = [];
  try {
    if (new TextEncoder().encode(text).length > MAX_IMPORT_BYTES)
      throw new Error("Deck input exceeds the 2 MB limit.");
    if (text.split(/\r?\n/).length > 5000) throw new Error("Deck input exceeds 5,000 lines.");
    if (format === "csv") parseCsv(text, result);
    else if (format === "dek" || format === "cod") {
      const xml = readDeckXml(text, format);
      result.name = xml.name;
      result.issues.push(...xml.issues);
      if (xml.entries.length) {
        result.warnings.push(
          "Printing choices are not preserved by this XML import. Check the card versions after importing.",
        );
      }
      for (const row of xml.entries) {
        try {
          add(result, row.zone, row.entry);
        } catch (cause) {
          result.issues.push({
            line: row.line,
            text: row.text,
            reason: cause instanceof Error ? cause.message : "Invalid XML card.",
          });
        }
      }
      result.issues.sort((left, right) => left.line - right.line);
    } else blocks = textRows(text, result);
    applyExportProfile(result, options.profile ?? "generic", options.commanderCount ?? 1, blocks);
    const entries = Object.values(result.zones).flat();
    if (entries.length > 2000) throw new Error("Deck input exceeds 2,000 card entries.");
    if (!entries.length && !result.issues.length) throw new Error("The input contains no cards.");
    if (!result.zones.commanders.length && entries.length)
      result.warnings.push(
        "No commander was marked. Select the export source for positional commander rules, or choose your commander in the deck editor.",
      );
  } catch (cause) {
    result.issues.push({
      line: 1,
      text: "",
      reason: cause instanceof Error ? cause.message : "Invalid deck input.",
    });
  }
  result.warnings = [...new Set(result.warnings)];
  return result;
}
