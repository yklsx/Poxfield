import type { DeckEntry } from "@/lib/deck";
import type { DeckInputResult, ImportZone } from "@/modules/deck-management/import/deck-input";
type XmlNode = {
  tag: string;
  line: number;
  openingTag: string;
  attributes: Record<string, string>;
  children: XmlNode[];
  text: string;
};
class XmlSyntaxError extends Error {
  constructor(
    readonly line: number,
    message: string,
  ) {
    super(message);
  }
}

function decode(value: string, line: number, token = value, valueOffset = 0): string {
  return value.replace(/&([^;]+);/g, (_whole, entity: string, entityOffset: number) => {
    const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", apos: "'", quot: '"' };
    if (Object.hasOwn(named, entity)) return named[entity];
    const number = /^#x[0-9a-f]+$/i.test(entity)
      ? parseInt(entity.slice(2), 16)
      : /^#\d+$/.test(entity)
        ? Number(entity.slice(1))
        : NaN;
    if (
      !Number.isSafeInteger(number) ||
      number <= 0 ||
      number > 0x10ffff ||
      (number >= 0xd800 && number <= 0xdfff)
    ) {
      const precedingLines = token.slice(0, valueOffset + entityOffset).match(/\n/g)?.length ?? 0;
      throw new XmlSyntaxError(line + precedingLines, "Unsupported XML entity.");
    }
    return String.fromCodePoint(number);
  });
}
/** Deliberately bounded deck-file XML subset: no DTD, entity declarations or external resources. */
function tree(input: string): XmlNode {
  const forbidden = /<!DOCTYPE|<!ENTITY/i.exec(input);
  if (forbidden) {
    throw new XmlSyntaxError(
      input.slice(0, forbidden.index).split("\n").length,
      "XML DTDs and entity declarations are not supported.",
    );
  }
  const declaration = /^\s*<\?xml[^?]*\?>/.exec(input)?.[0] ?? "";
  const root: XmlNode = {
      tag: "root",
      line: 1,
      openingTag: "",
      attributes: {},
      children: [],
      text: "",
    },
    stack = [root];
  let offset = declaration.length,
    line = declaration.split("\n").length,
    count = 0;
  // Match comments and CDATA in place so token locations refer to the original file.
  const token =
    /(<!--[\s\S]*?-->)|<!\[CDATA\[([\s\S]*?)\]\]>|<(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+/gy;
  while (offset < input.length) {
    token.lastIndex = offset;
    const match = token.exec(input);
    if (!match) throw new XmlSyntaxError(line, "Malformed XML.");
    offset = token.lastIndex;
    const part = match[0];
    const startLine = line;
    line += part.match(/\n/g)?.length ?? 0;
    if (match[1]) continue;
    if (match[2] !== undefined) {
      stack[stack.length - 1].text += match[2];
      continue;
    }
    if (!part.startsWith("<")) {
      stack[stack.length - 1].text += decode(part, startLine);
      continue;
    }
    const close = part.match(/^<\/([\w:.-]+)\s*>$/);
    if (close) {
      if (stack.length === 1 || stack.pop()!.tag !== close[1])
        throw new XmlSyntaxError(startLine, "Mismatched XML closing tag.");
      continue;
    }
    const open = part.match(/^<([\w:.-]+)((?:\s+[\s\S]*?)?)\s*(\/?)>$/);
    if (!open) throw new XmlSyntaxError(startLine, "Unsupported XML construct.");
    const attributes: Record<string, string> = {},
      source = open[2].trimEnd();
    const attributeStart = 1 + open[1].length;
    let at = 0;
    const attribute = /\s*([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gy;
    while (at < source.length) {
      attribute.lastIndex = at;
      const field = attribute.exec(source);
      if (!field || field[1] in attributes)
        throw new XmlSyntaxError(startLine, "Malformed or duplicate XML attribute.");
      const valueStart = attributeStart + field.index + field[0].search(/["']/) + 1;
      attributes[field[1]] = decode(field[2] ?? field[3], startLine, part, valueStart);
      at = attribute.lastIndex;
    }
    const node: XmlNode = {
      tag: open[1],
      line: startLine,
      openingTag: part,
      attributes,
      children: [],
      text: "",
    };
    stack[stack.length - 1].children.push(node);
    if (++count > 10000 || stack.length > 16)
      throw new XmlSyntaxError(startLine, "XML exceeds the deck-file size/depth limit.");
    if (!open[3]) stack.push(node);
  }
  if (stack.length !== 1 || root.children.length !== 1 || root.text.trim()) {
    throw new XmlSyntaxError(
      stack[1]?.line ?? root.children[1]?.line ?? 1,
      "Incomplete XML deck document.",
    );
  }
  return root.children[0];
}
type XmlDeck = {
  name?: string;
  entries: { zone: ImportZone; entry: DeckEntry; line: number; text: string }[];
  issues: DeckInputResult["issues"];
};
export function readDeckXml(text: string, format: "dek" | "cod"): XmlDeck {
  const result: XmlDeck = { entries: [], issues: [] };
  const report = (node: XmlNode, reason: string) => {
    result.issues.push({ line: node.line, text: node.openingTag, reason });
  };
  let root: XmlNode;
  try {
    root = tree(text);
  } catch (cause) {
    if (!(cause instanceof XmlSyntaxError)) throw cause;
    result.issues.push({
      line: cause.line,
      text: text.split(/\r?\n/)[cause.line - 1] ?? "",
      reason: cause.message,
    });
    return result;
  }

  const card = (
    node: XmlNode,
    zone: ImportZone,
    quantity: string,
    name: string,
    categories: string[] = [],
  ) => {
    if (!/^\d+$/.test(quantity) || !name) {
      report(node, "XML card requires a name and positive quantity.");
      return;
    }
    result.entries.push({
      zone,
      entry: { name, quantity: Number(quantity), ...(categories.length ? { categories } : {}) },
      line: node.line,
      text: node.openingTag,
    });
  };
  if (format === "dek") {
    if (root.tag !== "Deck") {
      report(root, "Expected an MTGO Deck document.");
      return result;
    }
    for (const child of root.children) {
      if (child.tag !== "Cards") {
        if (
          !["NetDeckID", "PreconstructedDeckID", "DeckName", "NetDeckName"].includes(child.tag) ||
          child.children.length
        ) {
          report(child, `Unsupported MTGO element: ${child.tag}.`);
        }
        continue;
      }
      if (child.children.length) {
        report(child, "Nested MTGO card elements are unsupported.");
        continue;
      }
      const a = child.attributes;
      if (!["true", "false"].includes(a.Sideboard)) {
        report(child, "MTGO Sideboard must be true or false.");
        continue;
      }
      card(
        child,
        a.Sideboard === "true" ? "sideboard" : "mainboard",
        a.Quantity ?? "",
        a.Name ?? "",
      );
    }
    return result;
  }
  if (root.tag !== "cockatrice_deck") {
    report(root, "Expected a Cockatrice deck document.");
    return result;
  }
  const boards: Record<string, ImportZone> = {
    main: "mainboard",
    side: "sideboard",
    commander: "commanders",
    command: "commanders",
    companion: "companions",
    maybe: "maybeboard",
  };
  const walk = (node: XmlNode, inherited: ImportZone, tags: string[] = []) => {
    if (node.tag === "card") {
      card(node, inherited, node.attributes.number ?? "", node.attributes.name ?? "", tags);
      return;
    }
    if (node.tag !== "zone") {
      report(node, "Unsupported Cockatrice zone content.");
      return;
    }
    const name = node.attributes.name ?? "";
    const board = Object.hasOwn(boards, name) ? boards[name] : undefined;
    for (const child of node.children)
      walk(child, board ?? inherited, board ? tags : [...tags, name]);
  };
  for (const child of root.children) {
    if (child.tag === "zone") {
      const name = child.attributes.name ?? "";
      if (!Object.hasOwn(boards, name)) {
        report(child, `Unsupported Cockatrice zone: ${name}.`);
        continue;
      }
      for (const row of child.children) walk(row, boards[name]);
    } else if (!["deckname", "comments"].includes(child.tag) || child.children.length) {
      report(child, `Unsupported Cockatrice element: ${child.tag}.`);
    }
  }
  result.name = root.children.find((node) => node.tag === "deckname")?.text.trim() || undefined;
  return result;
}
