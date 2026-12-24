import type Database from "better-sqlite3";
import { resolveCardNames } from "@/lib/cards";
import type { RichTextSegment } from "./contracts";

export type ShortRefEntry = {
  shortRef: string;
  oracleId: string;
  canonicalName: string;
  zone: "deck" | "candidate";
};

const TRADITIONAL_MARKERS = /[體國臺萬為這說與會學時們點後實對開關無經麼還個進過種當機業]/;
const SIMPLIFIED_MARKERS = /[体国台万为这说与会学时们点后实对开关无经么还个进过种当机业]/;
const CJK_RE = /[\u4e00-\u9fff]/;
const JAPANESE_KANA_RE = /[\u3040-\u30ff]/;
const KOREAN_HANGUL_RE = /[\uac00-\ud7af]/;
const CYRILLIC_RE = /[\u0400-\u04ff]/;

/**
 * Detect preferred Scryfall printing language code from user input text.
 * Supports zhs (Simplified Chinese), zht (Traditional Chinese), ja, ko, ru, and en fallback.
 */
export function detectPreferredLanguage(
  userPrompt: string,
  override?: string | null,
): string {
  const cleanOverride = override?.trim().toLowerCase();
  if (cleanOverride) {
    if (cleanOverride === "zh" || cleanOverride === "zh-cn" || cleanOverride === "zh-hans") {
      return "zhs";
    }
    if (cleanOverride === "zh-tw" || cleanOverride === "zh-hk" || cleanOverride === "zh-hant") {
      return "zht";
    }
    if (/^[a-z]{2,3}$/.test(cleanOverride)) return cleanOverride;
  }
  const text = userPrompt.trim();
  if (!text) return "en";
  if (JAPANESE_KANA_RE.test(text)) return "ja";
  if (KOREAN_HANGUL_RE.test(text)) return "ko";
  if (CYRILLIC_RE.test(text)) return "ru";
  if (CJK_RE.test(text)) {
    if (TRADITIONAL_MARKERS.test(text) && !SIMPLIFIED_MARKERS.test(text)) {
      return "zht";
    }
    return "zhs";
  }
  return "en";
}

export function languageDisplayName(langCode: string): string {
  const map: Record<string, string> = {
    en: "English",
    zhs: "Simplified Chinese (简体中文)",
    zht: "Traditional Chinese (繁體中文)",
    ja: "Japanese (日本語)",
    ko: "Korean (한국어)",
    de: "German (Deutsch)",
    fr: "French (Français)",
    es: "Spanish (Español)",
    it: "Italian (Italiano)",
    pt: "Portuguese (Português)",
    ru: "Russian (Русский)",
  };
  return map[langCode] ?? "English";
}

const MENTION_RE = /\[\[([^[\]|]{1,160})\|([dk]\d+)\]\]/g;

/**
 * Deterministically parse `[[Display Name|d12]]` / `[[Display Name|k5]]` mentions into
 * safe RichTextSegment arrays. Any unknown short ref is reported so development fail-fast
 * rejects hallucinated card references.
 */
export function parseRichCardMentions(
  text: string,
  refMap: ReadonlyMap<string, ShortRefEntry>,
): {
  segments: RichTextSegment[];
  referencedOracleIds: string[];
  unknownRefs: string[];
} {
  const segments: RichTextSegment[] = [];
  const referenced = new Set<string>();
  const unknownRefs: string[] = [];
  let cursor = 0;

  for (const match of text.matchAll(MENTION_RE)) {
    const start = match.index ?? 0;
    const [full, rawLabel, shortRef] = match;
    if (start > cursor) {
      segments.push({ type: "text", text: text.slice(cursor, start) });
    }
    const target = refMap.get(shortRef);
    if (!target) {
      unknownRefs.push(shortRef);
      segments.push({ type: "text", text: rawLabel });
    } else {
      referenced.add(target.oracleId);
      segments.push({
        type: "card-ref",
        displayText: rawLabel.trim() || target.canonicalName,
        oracleId: target.oracleId,
        zone: target.zone,
      });
    }
    cursor = start + full.length;
  }

  if (cursor < text.length) {
    segments.push({ type: "text", text: text.slice(cursor) });
  }
  if (segments.length === 0) {
    segments.push({ type: "text", text });
  }

  return {
    segments,
    referencedOracleIds: [...referenced],
    unknownRefs,
  };
}

const FLEX_MENTION_RE = /\[\[([^[\]|]{1,160})(?:\|([^[\]|]{1,40}))?\]\]/g;

/**
 * Best-effort card mention parser for free conversational turns (C-03 / C-04).
 * Resolves `[[Display|d#]]`, `[[Display|k#]]`, and bare `[[Card Name]]` against:
 *   1. Registered short refs (`refMap`),
 *   2. Deck cards by canonical name,
 *   3. Local SQLite `cards` & `card_aliases` (for cards outside the current deck).
 * Unresolved mentions degrade gracefully to plain text and NEVER crash a chat turn.
 */
export function parseRichCardMentionsBestEffort(
  text: string,
  refMap: ReadonlyMap<string, ShortRefEntry>,
  db?: Database.Database | null,
): {
  segments: RichTextSegment[];
  referencedOracleIds: string[];
  unresolvedMentions: string[];
} {
  const segments: RichTextSegment[] = [];
  const referenced = new Set<string>();
  const unresolvedMentions: string[] = [];

  const byLowerCanonical = new Map<string, ShortRefEntry>();
  const deckOracleIds = new Set<string>();
  for (const entry of refMap.values()) {
    byLowerCanonical.set(entry.canonicalName.toLowerCase(), entry);
    if (entry.zone === "deck") deckOracleIds.add(entry.oracleId);
  }

  // First pass: collect any mentions needing local DB lookup so we batch resolve once.
  const matches = [...text.matchAll(FLEX_MENTION_RE)];
  const namesToResolve = new Set<string>();
  for (const m of matches) {
    const rawLabel = (m[1] ?? "").trim();
    const rawRef = (m[2] ?? "").trim();
    if (rawRef && refMap.has(rawRef)) continue;
    if (rawLabel && byLowerCanonical.has(rawLabel.toLowerCase())) continue;
    if (rawLabel) namesToResolve.add(rawLabel);
  }

  const dbResolvedByLower = new Map<string, { oracleId: string; name: string }>();
  if (db && namesToResolve.size > 0) {
    try {
      const resolved = resolveCardNames([...namesToResolve], db);
      for (const item of resolved) {
        if (item.card) {
          dbResolvedByLower.set(item.inputName.toLowerCase(), {
            oracleId: item.card.oracle_id,
            name: item.card.name,
          });
        }
      }
    } catch {
      // Best-effort only: never crash conversational turns on lookup edge cases.
    }
  }

  let cursor = 0;
  for (const match of matches) {
    const start = match.index ?? 0;
    const [full, rawLabel = "", rawRef = ""] = match;
    if (start > cursor) {
      segments.push({ type: "text", text: text.slice(cursor, start) });
    }
    const label = rawLabel.trim();
    const ref = rawRef.trim();

    const byRef = ref ? refMap.get(ref) : undefined;
    const byName = !byRef && label ? byLowerCanonical.get(label.toLowerCase()) : undefined;
    const target = byRef ?? byName;

    if (target) {
      referenced.add(target.oracleId);
      segments.push({
        type: "card-ref",
        displayText: label || target.canonicalName,
        oracleId: target.oracleId,
        zone: target.zone,
      });
    } else {
      const dbHit = label ? dbResolvedByLower.get(label.toLowerCase()) : undefined;
      if (dbHit) {
        referenced.add(dbHit.oracleId);
        segments.push({
          type: "card-ref",
          displayText: label || dbHit.name,
          oracleId: dbHit.oracleId,
          zone: deckOracleIds.has(dbHit.oracleId) ? "deck" : "candidate",
        });
      } else {
        unresolvedMentions.push(ref ? `${label}|${ref}` : label);
        segments.push({ type: "text", text: label || full });
      }
    }
    cursor = start + full.length;
  }

  if (cursor < text.length) {
    segments.push({ type: "text", text: text.slice(cursor) });
  }
  if (segments.length === 0) {
    segments.push({ type: "text", text });
  }

  return {
    segments,
    referencedOracleIds: [...referenced],
    unresolvedMentions,
  };
}
