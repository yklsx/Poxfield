import Database from "better-sqlite3";
import path from "node:path";
import {CardDatabasePool} from "@/lib/card-dataset-location";
import {cardDatasetVersion,type StoredFace} from "@/lib/scryfall-card-data";

const databasePool=new CardDatabasePool(path.join(process.cwd(),"data"),process.env.POX_CARD_DATASET_PATH);

export type CardRow = {
  oracle_id: string;
  name: string;
  normalized_name: string;
  mana_cost: string | null;
  cmc: number;
  colors: string | null;
  color_identity: string | null;
  produced_mana: string | null;
  type_line: string | null;
  oracle_text: string | null;
  keywords: string | null;
  power: string | null;
  toughness: string | null;
  loyalty: string | null;
  layout: string;
  edhrec_rank: number | null;
  image_small: string | null;
  image_normal: string | null;
  image_png: string | null;
  image_art_crop: string | null;
  price_usd: string | null;
  legal_commander: number;
  released_at: string | null;
  updated_at: string;
  default_printing_id?:string;
  face_data?:string;
};

export type Card = Omit<CardRow, "colors" | "color_identity" | "produced_mana" | "keywords" | "face_data"> & {
  colors: string[];
  color_identity: string[];
  produced_mana: string[];
  keywords: string[];
  faces:StoredFace[];
};

export type CardNameResolution = {
  inputName: string;
  card: Card | null;
  matchedBy: "oracle-name" | "alias" | null;
};

function normalizeLookupName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/Æ/g, "Ae")
    .toLowerCase()
    .trim();
}

function parseJsonArray(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function toCard(row: CardRow): Card {
  const {face_data,...fields}=row;
  return {
    ...fields,
    colors: parseJsonArray(row.colors),
    color_identity: parseJsonArray(row.color_identity),
    produced_mana: parseJsonArray(row.produced_mana),
    keywords: parseJsonArray(row.keywords),
    faces:face_data?JSON.parse(face_data) as StoredFace[]:[],
  };
}

/** dev/prod share one connection; build-time (no DB) returns null so pages can render a hint. */
export function getDb(): Database.Database | null {
  return databasePool.current();
}

export function closeDb(): void {
  databasePool.close();
}
export function currentCardDataVersion():string {const db=getDb();if(!db)throw new Error("The local card dataset is unavailable.");return cardDatasetVersion(db);}

export function searchCards(query: string, limit = 20): Card[] {
  const db = getDb();
  if (!db) return [];
  const normalized = normalizeLookupName(query);
  if (!normalized) return [];
  const rows = db
    .prepare(
      `WITH matches AS (
         SELECT rowid AS card_rowid, normalized_name AS matched_name
         FROM cards INDEXED BY idx_cards_normalized_name WHERE normalized_name LIKE ? OR normalized_name LIKE ?
         UNION ALL
         SELECT cards.rowid, card_aliases.normalized_alias FROM card_aliases
         JOIN cards ON cards.oracle_id = card_aliases.oracle_id
         WHERE card_aliases.normalized_alias LIKE ? OR card_aliases.normalized_alias LIKE ?
       ), ranked AS (
         SELECT card_rowid, MIN(CASE WHEN matched_name = ? THEN 0 ELSE 1 END) AS exact_rank,
                MIN(CASE WHEN matched_name LIKE ? THEN 0 ELSE 1 END) AS prefix_rank
         FROM matches GROUP BY card_rowid
       )
       SELECT cards.* FROM ranked JOIN cards ON cards.rowid = ranked.card_rowid
       WHERE cards.legal_commander = 1
       ORDER BY ranked.exact_rank, ranked.prefix_rank, cards.edhrec_rank IS NULL, cards.edhrec_rank ASC
       LIMIT ?`
    )
    .all(
      `${normalized}%`,
      `% ${normalized}%`,
      `${normalized}%`,
      `% ${normalized}%`,
      normalized,
      `${normalized}%`,
      limit
    ) as CardRow[];
  return rows.map(toCard);
}

export function getCardsByNames(names: string[]): Card[] {
  const seen = new Set<string>();
  return resolveCardNames(names).flatMap(({ card }) => {
    if (!card || seen.has(card.oracle_id)) return [];
    seen.add(card.oracle_id);
    return [card];
  });
}

export function resolveCardNames(names: string[],database?:Database.Database): CardNameResolution[] {
  const db = database??getDb();
  if (!db) return names.map((inputName) => ({ inputName, card: null, matchedBy: null }));
  const exactStatement=db.prepare("SELECT * FROM cards WHERE normalized_name = ? LIMIT 1");
  const frontStatement = db.prepare(
    `SELECT * FROM cards
     WHERE normalized_name >= ? AND normalized_name < ?
       AND normalized_name LIKE ? ESCAPE '\\'
     ORDER BY edhrec_rank IS NULL, edhrec_rank ASC
     LIMIT 1`
  );
  let aliasStatement: Database.Statement | null = null;

  const resolveSingle = (normalized: string, originalInput: string): CardNameResolution => {
    const escaped = normalized.replace(/[\\%_]/g, "\\$&");
    const direct = (exactStatement.get(normalized) ??
      frontStatement.get(`${normalized} // `, `${normalized} //!`, `${escaped} // %`)) as
      | CardRow
      | undefined;
    if (direct) return { inputName: originalInput, card: toCard(direct), matchedBy: "oracle-name" };

    aliasStatement ??= db.prepare(
      `SELECT cards.*
       FROM card_aliases
       JOIN cards ON cards.oracle_id = card_aliases.oracle_id
       WHERE card_aliases.normalized_alias = ?
       ORDER BY cards.oracle_id`
    );
    const aliasRows = aliasStatement.all(normalized) as CardRow[];
    const oracleIds = new Set(aliasRows.map((row) => row.oracle_id));
    if (oracleIds.size > 1) throw new Error(`Ambiguous card alias: ${originalInput}`);
    const alias = aliasRows[0];
    return alias
      ? { inputName: originalInput, card: toCard(alias), matchedBy: "alias" }
      : { inputName: originalInput, card: null, matchedBy: null };
  };

  return names.map((inputName): CardNameResolution => {
    const normalized = normalizeLookupName(inputName);
    const primary = resolveSingle(normalized, inputName);
    if (primary.card) return primary;

    // Support reversible Secret Lair cards (`Card // Card`) and MTGJSON/Moxfield Meld full names
    // (`Front // MeldResult`, where both faces exist with `layout = 'meld'`).
    if (normalized.includes(" // ")) {
      const parts = normalized.split(" // ").map((p) => p.trim()).filter(Boolean);
      if (parts.length === 2) {
        if (parts[0] === parts[1]) {
          const rev = resolveSingle(parts[0], inputName);
          if (rev.card) return rev;
        } else {
          const frontRow = exactStatement.get(parts[0]) as CardRow | undefined;
          const backRow = exactStatement.get(parts[1]) as CardRow | undefined;
          if (
            frontRow &&
            backRow &&
            frontRow.layout === "meld" &&
            backRow.layout === "meld" &&
            frontRow.oracle_id !== backRow.oracle_id
          ) {
            return { inputName, card: toCard(frontRow), matchedBy: "oracle-name" };
          }
        }
      }
    }

    return primary;
  });
}
