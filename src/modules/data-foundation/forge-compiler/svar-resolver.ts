/**
 * Stage 2: `SVar:` DAG Resolver & `tokenscripts` Preloader.
 *
 * - Preloads all ~865 `tokenscripts/*.txt` once (<50ms) into a `Map<scriptId, ForgeTokenSpec>`.
 * - Expands `Execute$`, `SubAbility$`, `ReplaceWith$`, `Abilities$`, `Choices$`, `RepeatSubAbility$`,
 *   `TrueSubAbility$`, `FalseSubAbility$`, `OtherwiseSubAbility$`, `WinSubAbility$`, `LoseSubAbility$`,
 *   and `K:Chapter:N:S1,S2,S3` references into an acyclic tree with cycle detection (`maxDepth = 8`).
 */
import fs from "node:fs";
import path from "node:path";
import type {
  ForgeFaceAst,
  ForgeRawAbilityEntry,
  ForgeResolvedNode,
  ForgeTokenSpec,
} from "./contracts";
import { lexForgeCardScript, parseForgePipeParams } from "./lexer-and-faces";

const SUPERTYPES = new Set(["Basic", "Legendary", "Snow", "World", "Ongoing"]);
const CARD_TYPES = new Set([
  "Artifact",
  "Battle",
  "Creature",
  "Enchantment",
  "Instant",
  "Kindred",
  "Land",
  "Planeswalker",
  "Sorcery",
  "Tribal",
]);

const SUB_ABILITY_KEYS = [
  "Execute",
  "SubAbility",
  "ReplaceWith",
  "RepeatSubAbility",
  "TrueSubAbility",
  "FalseSubAbility",
  "OtherwiseSubAbility",
  "WinSubAbility",
  "LoseSubAbility",
  "ChangeZoneTable",
  "RememberSubAbility",
] as const;

export const DEFAULT_SVAR_MAX_DEPTH = 8;

/**
 * Parse a single Forge token script file into a structured `ForgeTokenSpec`.
 */
export function parseForgeTokenScript(rawText: string, scriptId: string): ForgeTokenSpec {
  const ast = lexForgeCardScript(rawText, `tokenscripts/${scriptId}.txt`);
  const face = ast.faces[0];
  const supertypes: string[] = [];
  const cardTypes: string[] = [];
  const subtypes: string[] = [];

  for (const t of face.types) {
    if (SUPERTYPES.has(t)) supertypes.push(t);
    else if (CARD_TYPES.has(t)) cardTypes.push(t);
    else subtypes.push(t);
  }

  let power: string | null = null;
  let toughness: string | null = null;
  if (face.pt) {
    const parts = face.pt.split("/");
    power = parts[0]?.trim() ?? null;
    toughness = parts[1]?.trim() ?? null;
  }

  const keywords: string[] = [];
  let producesMana = false;
  const producedColors = new Set<string>();
  let hasDynamicPt = power === "*" || toughness === "*";

  for (const entry of face.entries) {
    if (entry.kind === "K") {
      keywords.push(entry.headValue);
    } else if (entry.kind === "A" && entry.headValue === "Mana") {
      producesMana = true;
      const prod = entry.params.Produced ?? "";
      if (/Any|Combo Any/i.test(prod)) {
        for (const c of ["W", "U", "B", "R", "G"]) producedColors.add(c);
      } else {
        for (const token of prod.split(/[\s,]+/)) {
          const upper = token.toUpperCase();
          if (["W", "U", "B", "R", "G", "C"].includes(upper)) {
            producedColors.add(upper);
          }
        }
      }
    } else if (
      entry.kind === "S" &&
      entry.headValue === "Continuous" &&
      (entry.params.AddPower === "X" ||
        entry.params.AddToughness === "X" ||
        entry.params.SetPower === "X" ||
        entry.params.SetToughness === "X")
    ) {
      hasDynamicPt = true;
    }
  }

  return {
    scriptId,
    name: face.name || scriptId,
    colors: face.colors,
    types: face.types,
    supertypes,
    cardTypes,
    subtypes,
    power,
    toughness,
    hasDynamicPt,
    keywords,
    producesMana,
    producedManaColors: [...producedColors],
    oracle: face.oracle,
  };
}

/**
 * Preload all `.txt` files inside Forge's `tokenscripts/` directory.
 */
export function loadForgeTokenScripts(tokenScriptsDir: string): Map<string, ForgeTokenSpec> {
  const map = new Map<string, ForgeTokenSpec>();
  if (!fs.existsSync(tokenScriptsDir)) return map;

  const walk = (dir: string) => {
    for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, dirent.name);
      if (dirent.isDirectory()) {
        walk(fullPath);
      } else if (dirent.isFile() && dirent.name.endsWith(".txt")) {
        const scriptId = dirent.name.slice(0, -4);
        const content = fs.readFileSync(fullPath, "utf8");
        map.set(scriptId, parseForgeTokenScript(content, scriptId));
      }
    }
  };
  walk(tokenScriptsDir);
  return map;
}

function resolveTokenSpecsFromParams(
  params: Record<string, string>,
  tokenMap?: ReadonlyMap<string, ForgeTokenSpec>,
): ForgeTokenSpec[] {
  const raw = params.TokenScript;
  if (!raw || !tokenMap) return [];
  const specs: ForgeTokenSpec[] = [];
  for (const part of raw.split(",")) {
    const id = part.trim();
    if (!id) continue;
    const spec = tokenMap.get(id);
    if (spec) specs.push(spec);
  }
  return specs;
}

function classifySvarHeadKind(headKey: string): ForgeResolvedNode["kind"] {
  if (headKey === "DB") return "DB";
  if (headKey === "AB") return "AB";
  if (headKey === "SP") return "SP";
  if (headKey === "ST") return "ST";
  return "SVAR";
}

function expandSvarRef(
  refName: string,
  svars: Readonly<Record<string, string>>,
  tokenMap: ReadonlyMap<string, ForgeTokenSpec> | undefined,
  visited: ReadonlySet<string>,
  depth: number,
  maxDepth: number,
): ForgeResolvedNode | null {
  const body = svars[refName];
  if (!body) return null;

  if (visited.has(refName) || depth >= maxDepth) {
    return {
      refName,
      kind: "SVAR",
      headKey: "CycleTruncated",
      headValue: refName,
      params: {},
      subAbilities: [],
      choices: [],
      grantedAbilities: [],
      cycleTruncated: true,
      unresolvedRefs: [],
      tokenSpecs: [],
    };
  }

  const nextVisited = new Set(visited);
  nextVisited.add(refName);

  const parsed = parseForgePipeParams(body);
  const node: ForgeResolvedNode = {
    refName,
    kind: classifySvarHeadKind(parsed.headKey),
    headKey: parsed.headKey,
    headValue: parsed.headValue,
    params: parsed.params,
    subAbilities: [],
    choices: [],
    grantedAbilities: [],
    unresolvedRefs: [],
    tokenSpecs: resolveTokenSpecsFromParams(parsed.params, tokenMap),
  };

  expandChildrenIntoNode(node, svars, tokenMap, nextVisited, depth + 1, maxDepth);
  return node;
}

function expandCommaRefList(
  rawList: string | undefined,
  svars: Readonly<Record<string, string>>,
  tokenMap: ReadonlyMap<string, ForgeTokenSpec> | undefined,
  visited: ReadonlySet<string>,
  depth: number,
  maxDepth: number,
  targetArray: ForgeResolvedNode[],
  unresolvedRefs: string[],
) {
  if (!rawList) return;
  for (const part of rawList.split(",")) {
    const ref = part.trim();
    if (!ref) continue;
    const child = expandSvarRef(ref, svars, tokenMap, visited, depth, maxDepth);
    if (child) targetArray.push(child);
    else unresolvedRefs.push(ref);
  }
}

function expandChildrenIntoNode(
  node: ForgeResolvedNode,
  svars: Readonly<Record<string, string>>,
  tokenMap: ReadonlyMap<string, ForgeTokenSpec> | undefined,
  visited: ReadonlySet<string>,
  depth: number,
  maxDepth: number,
) {
  for (const key of SUB_ABILITY_KEYS) {
    const refVal = node.params[key];
    if (!refVal) continue;
    // Skip non-SVar inline values like ReplaceWith$ ETBTapped? No, ETBTapped is often an SVar!
    // If it exists in svars, expand it; if not, only record unresolved for structural sub-ability keys.
    for (const part of refVal.split(",")) {
      const ref = part.trim();
      if (!ref) continue;
      if (svars[ref]) {
        const child = expandSvarRef(ref, svars, tokenMap, visited, depth, maxDepth);
        if (child) node.subAbilities.push(child);
      } else if (key === "Execute" || key === "SubAbility" || key === "ReplaceWith") {
        node.unresolvedRefs.push(ref);
      }
    }
  }

  expandCommaRefList(
    node.params.Choices,
    svars,
    tokenMap,
    visited,
    depth,
    maxDepth,
    node.choices,
    node.unresolvedRefs,
  );
  expandCommaRefList(
    node.params.Abilities,
    svars,
    tokenMap,
    visited,
    depth,
    maxDepth,
    node.grantedAbilities,
    node.unresolvedRefs,
  );
  // `S:Mode$ Continuous | AddAbility$ <SVar>`
  if (node.params.AddAbility) {
    for (const part of node.params.AddAbility.split("&").flatMap((s) => s.split(","))) {
      const ref = part.trim();
      if (!ref || ref === "Any") continue;
      if (svars[ref]) {
        const child = expandSvarRef(ref, svars, tokenMap, visited, depth, maxDepth);
        if (child) node.grantedAbilities.push(child);
      }
    }
  }
  // `AddTrigger$` / `Trigger$` on static abilities (e.g. Bear Umbra, The Reaver Cleaver, Combat Celebrant)
  for (const trigKey of ["AddTrigger", "Trigger"] as const) {
    const rawTrig = node.params[trigKey];
    if (!rawTrig) continue;
    for (const part of rawTrig.split("&").flatMap((s) => s.split(","))) {
      const ref = part.trim();
      if (!ref) continue;
      if (svars[ref]) {
        const child = expandSvarRef(ref, svars, tokenMap, visited, depth, maxDepth);
        if (child) node.grantedAbilities.push(child);
      }
    }
  }
}

/**
 * Resolve one top-level ability entry (`A:` / `T:` / `S:` / `R:` / `K:`) against the face's `SVar:` map.
 */
export function resolveEntrySvarTree(
  entry: ForgeRawAbilityEntry,
  face: ForgeFaceAst,
  tokenMap?: ReadonlyMap<string, ForgeTokenSpec>,
  maxDepth = DEFAULT_SVAR_MAX_DEPTH,
): ForgeResolvedNode {
  const node: ForgeResolvedNode = {
    refName: null,
    kind: entry.kind,
    headKey: entry.headKey,
    headValue: entry.headValue,
    params: entry.params,
    subAbilities: [],
    choices: [],
    grantedAbilities: [],
    unresolvedRefs: [],
    tokenSpecs: resolveTokenSpecsFromParams(entry.params, tokenMap),
  };

  // Special handling for `K:Chapter:3:S1,S2,S3`
  if (entry.kind === "K" && entry.headValue === "Chapter" && entry.params.KeywordArg) {
    const colonIdx = entry.params.KeywordArg.indexOf(":");
    const chapterList = colonIdx >= 0 ? entry.params.KeywordArg.slice(colonIdx + 1) : "";
    expandCommaRefList(
      chapterList,
      face.svars,
      tokenMap,
      new Set<string>(),
      0,
      maxDepth,
      node.subAbilities,
      node.unresolvedRefs,
    );
    return node;
  }

  // Special handling for `K:Class:2:2 U:AddTrigger$ SVar` / `AddAbility$ SVar` / `AddStatic$ SVar`
  if (entry.kind === "K" && entry.headValue === "Class" && entry.params.KeywordArg) {
    const refMatches = entry.params.KeywordArg.matchAll(
      /\b(?:AddTrigger|AddAbility|AddStatic)\$\s*([A-Za-z0-9_]+)/g,
    );
    for (const m of refMatches) {
      const refName = m[1];
      const child = expandSvarRef(refName, face.svars, tokenMap, new Set<string>(), 0, maxDepth);
      if (child) node.grantedAbilities.push(child);
      else node.unresolvedRefs.push(refName);
    }
    return node;
  }

  // Special handling for `K:ETBReplacement:Other:<SVarName>:Mandatory:Battlefield:<Selector>` (e.g. Tayam AddExtraCounter!)
  if (entry.kind === "K" && entry.headValue === "ETBReplacement" && entry.params.KeywordArg) {
    const parts = entry.params.KeywordArg.split(":");
    const svarRef = parts[1]?.trim();
    if (svarRef && face.svars[svarRef]) {
      const child = expandSvarRef(svarRef, face.svars, tokenMap, new Set<string>(), 0, maxDepth);
      if (child) node.subAbilities.push(child);
    }
    return node;
  }

  expandChildrenIntoNode(node, face.svars, tokenMap, new Set<string>(), 0, maxDepth);
  return node;
}
