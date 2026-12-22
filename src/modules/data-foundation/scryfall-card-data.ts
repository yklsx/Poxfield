import type Database from "better-sqlite3";
import { z } from "zod";
import { normalizeName } from "@/lib/deck";
export const CARD_SCHEMA_VERSION = "2.0.0";
export const CARD_FACE_POLICY = "scryfall-faces@1";
export const DEFAULT_PRINTING_POLICY = "en-paper-standard-recent@1";
const urls = z.record(z.string(), z.string());
const faceSchema = z.object({
  name: z.string().min(1),
  mana_cost: z.string().optional(),
  type_line: z.string().optional(),
  oracle_text: z.string().optional(),
  colors: z.array(z.string()).optional(),
  color_indicator: z.array(z.string()).optional(),
  power: z.string().optional(),
  toughness: z.string().optional(),
  loyalty: z.string().optional(),
  image_uris: urls.optional(),
  printed_name: z.string().optional(),
  flavor_name: z.string().optional(),
});
const cardSchema = faceSchema.extend({
  id: z.string().min(1),
  oracle_id: z.string().min(1),
  lang: z.string(),
  set: z.string(),
  set_name: z.string(),
  collector_number: z.string(),
  rarity: z.string(),
  artist: z.string().optional(),
  layout: z.string(),
  cmc: z.number().finite().nonnegative(),
  color_identity: z.array(z.string()),
  produced_mana: z.array(z.string()).optional(),
  keywords: z.array(z.string()).optional(),
  card_faces: z.array(faceSchema).optional(),
  legalities: z.record(z.string(), z.string()).optional(),
  games: z.array(z.string()).optional(),
  promo: z.boolean().optional(),
  variation: z.boolean().optional(),
  oversized: z.boolean().optional(),
  digital: z.boolean().optional(),
  released_at: z.string().optional(),
  edhrec_rank: z.number().nullable().optional(),
  prices: z.object({ usd: z.string().nullable().optional() }).optional(),
});
type RawCard = z.infer<typeof cardSchema>;
export type StoredFace = {
  name: string;
  mana_cost: string | null;
  type_line: string;
  oracle_text: string | null;
  colors: string[];
  color_source: string;
  power: string | null;
  toughness: string | null;
  loyalty: string | null;
  image_normal: string | null;
  image_small: string | null;
  image_png: string | null;
  image_art_crop: string | null;
};
export type BulkPrinting = {
  schemaVersion: "BulkPrinting@1";
  id: string;
  oracleId: string;
  name: string;
  lang: string;
  setCode: string;
  setName: string;
  collectorNumber: string;
  rarity: string;
  artist: string | null;
  sourceUpdatedAt: string;
  imageStatus: "available" | "unavailable";
  image_normal: string | null;
  image_small: string | null;
  image_art_crop: string | null;
  faces: StoredFace[];
};
export const storedFaceSchema = z.object({
  name: z.string().min(1),
  mana_cost: z.string().nullable(),
  type_line: z.string(),
  oracle_text: z.string().nullable(),
  colors: z.array(z.string()),
  color_source: z.string(),
  power: z.string().nullable(),
  toughness: z.string().nullable(),
  loyalty: z.string().nullable(),
  image_normal: z.string().nullable(),
  image_small: z.string().nullable(),
  image_png: z.string().nullable(),
  image_art_crop: z.string().nullable(),
});
const bulkPrintingSchema = z.object({
  schemaVersion: z.literal("BulkPrinting@1"),
  id: z.string().min(1),
  oracleId: z.string().min(1),
  name: z.string().min(1),
  lang: z.string().min(1),
  setCode: z.string().min(1),
  setName: z.string(),
  collectorNumber: z.string(),
  rarity: z.string(),
  artist: z.string().nullable(),
  sourceUpdatedAt: z.string().min(1),
  imageStatus: z.enum(["available", "unavailable"]),
  image_normal: z.string().nullable(),
  image_small: z.string().nullable(),
  image_art_crop: z.string().nullable(),
  faces: z.array(storedFaceSchema).min(1),
});
function image(value: string | undefined): string | null {
  if (!value) return null;
  const parsed = new URL(value);
  if (parsed.protocol === "https:" && parsed.hostname === "errors.scryfall.com") return null;
  if (
    parsed.protocol !== "https:" ||
    !["cards.scryfall.io", "c1.scryfall.com"].includes(parsed.hostname)
  )
    throw new Error("Untrusted Scryfall image URL.");
  return value;
}
function facesFor(card: RawCard): StoredFace[] {
  return (card.card_faces?.length ? card.card_faces : [card]).map((face) => {
    let colors = face.colors,
      source = "scryfall";
    if (!colors) {
      if (face.color_indicator) {
        colors = face.color_indicator;
        source = "color-indicator";
      } else if (/\bDevoid\b/.test(face.oracle_text ?? "")) {
        colors = [];
        source = "devoid-rule";
      } else if (card.layout === "flip") {
        colors = card.colors ?? [];
        source = "flip-inheritance-rule";
      } else {
        colors = [
          ...new Set(
            (face.mana_cost?.match(/\{[^}]+\}/g) ?? []).flatMap((symbol) =>
              symbol
                .slice(1, -1)
                .split("/")
                .filter((part) => ["W", "U", "B", "R", "G"].includes(part)),
            ),
          ),
        ];
        source = "mana-cost-rule";
      }
    }
    const images = face.image_uris ?? {};
    return {
      name: face.name,
      mana_cost: face.mana_cost ?? null,
      type_line: face.type_line ?? "",
      oracle_text: face.oracle_text ?? null,
      colors,
      color_source: source,
      power: face.power ?? null,
      toughness: face.toughness ?? null,
      loyalty: face.loyalty ?? null,
      image_normal: image(images.normal),
      image_small: image(images.small),
      image_png: image(images.png),
      image_art_crop: image(images.art_crop),
    };
  });
}
export function defaultPrintingRank(card: RawCard): string {
  const date = Number((card.released_at ?? "0000-00-00").replaceAll("-", ""));
  return [
    card.lang === "en" ? "0" : "1",
    card.games?.includes("paper") ? "0" : "1",
    card.digital ? "1" : "0",
    card.oversized ? "1" : "0",
    card.promo ? "1" : "0",
    card.variation ? "1" : "0",
    String(99999999 - date).padStart(8, "0"),
    card.set,
    card.collector_number.replace(/\d+/g, (value) => value.padStart(10, "0")),
    card.lang,
    card.id,
  ].join("|");
}
export function normalizeBulkCard(value: unknown, updatedAt: string) {
  const raw = cardSchema.parse(value),
    faces = facesFor(raw),
    front = faces[0];
  const images = raw.image_uris ?? raw.card_faces?.[0]?.image_uris ?? {};
  const printing: BulkPrinting = {
    schemaVersion: "BulkPrinting@1",
    id: raw.id,
    oracleId: raw.oracle_id,
    name: raw.name,
    lang: raw.lang,
    setCode: raw.set,
    setName: raw.set_name,
    collectorNumber: raw.collector_number,
    rarity: raw.rarity,
    artist: raw.artist ?? null,
    sourceUpdatedAt: updatedAt,
    imageStatus: image(images.normal) ? "available" : "unavailable",
    image_normal: image(images.normal),
    image_small: image(images.small),
    image_art_crop: image(images.art_crop),
    faces,
  };
  const row = {
    oracle_id: raw.oracle_id,
    name: raw.name,
    normalized_name: normalizeName(raw.name),
    mana_cost: raw.mana_cost ?? front.mana_cost,
    cmc: raw.cmc,
    colors: JSON.stringify(raw.colors ?? front.colors),
    color_identity: JSON.stringify(raw.color_identity),
    produced_mana: JSON.stringify(raw.produced_mana ?? []),
    type_line: raw.type_line ?? front.type_line,
    oracle_text: raw.oracle_text ?? faces.map((face) => face.oracle_text ?? "").join("\n//\n"),
    keywords: JSON.stringify(raw.keywords ?? []),
    power: raw.power ?? front.power,
    toughness: raw.toughness ?? front.toughness,
    loyalty: raw.loyalty ?? front.loyalty,
    layout: raw.layout,
    edhrec_rank: raw.edhrec_rank ?? null,
    image_small: printing.image_small,
    image_normal: printing.image_normal,
    image_png: image(images.png),
    image_art_crop: printing.image_art_crop,
    price_usd: raw.prices?.usd ?? null,
    legal_commander: raw.legalities?.commander === "legal" ? 1 : 0,
    released_at: raw.released_at ?? null,
    updated_at: updatedAt,
    default_printing_id: raw.id,
    default_rank: defaultPrintingRank(raw),
    face_data: JSON.stringify(faces),
  };
  const aliases = new Map<
    string,
    {
      normalized_alias: string;
      alias: string;
      oracle_id: string;
      alias_kind: string;
    }
  >();
  const add = (alias: string | undefined, kind: string) => {
    if (alias && normalizeName(alias) !== normalizeName(raw.name))
      aliases.set(normalizeName(alias), {
        normalized_alias: normalizeName(alias),
        alias,
        oracle_id: raw.oracle_id,
        alias_kind: kind,
      });
  };
  add(raw.printed_name, "printed-name");
  add(raw.flavor_name, "flavor-name");
  for (const face of raw.card_faces ?? []) {
    add(face.printed_name, "face-printed-name");
    add(face.flavor_name, "face-flavor-name");
  }
  return { card: row, printing, rank: row.default_rank, aliases: [...aliases.values()] };
}
export function createCardDataSchema(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS cards (oracle_id TEXT PRIMARY KEY,name TEXT NOT NULL,normalized_name TEXT NOT NULL,mana_cost TEXT,cmc REAL NOT NULL,colors TEXT,color_identity TEXT,produced_mana TEXT,type_line TEXT,oracle_text TEXT,keywords TEXT,power TEXT,toughness TEXT,loyalty TEXT,layout TEXT,edhrec_rank INTEGER,image_small TEXT,image_normal TEXT,image_png TEXT,image_art_crop TEXT,price_usd TEXT,legal_commander INTEGER NOT NULL,released_at TEXT,updated_at TEXT NOT NULL,default_printing_id TEXT NOT NULL,default_rank TEXT NOT NULL,face_data TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS idx_cards_normalized_name ON cards(normalized_name);CREATE INDEX IF NOT EXISTS idx_cards_edhrec ON cards(edhrec_rank);
 CREATE TABLE IF NOT EXISTS card_printings(id TEXT PRIMARY KEY,oracle_id TEXT NOT NULL,lang TEXT NOT NULL,set_code TEXT NOT NULL,collector_number TEXT NOT NULL,selection_rank TEXT NOT NULL,payload TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS idx_printing_oracle ON card_printings(oracle_id,selection_rank);CREATE INDEX IF NOT EXISTS idx_printing_set_number ON card_printings(set_code,collector_number);
 CREATE TABLE IF NOT EXISTS card_aliases(normalized_alias TEXT NOT NULL,alias TEXT NOT NULL,oracle_id TEXT NOT NULL,alias_kind TEXT NOT NULL,PRIMARY KEY(normalized_alias,oracle_id));CREATE INDEX IF NOT EXISTS idx_card_aliases_oracle_id ON card_aliases(oracle_id);
 CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);`);
  const columns = db.prepare("PRAGMA table_info(cards)").all() as {
    name: string;
  }[];
  if (!columns.some((column) => column.name === "face_data"))
    throw new Error(
      "Card schema v1 cannot be upgraded without original bulk data; build a new staged database.",
    );
  const put = db.prepare("INSERT OR REPLACE INTO meta(key,value) VALUES (?,?)");
  put.run("cards_schema_version", CARD_SCHEMA_VERSION);
  put.run("card_face_policy", CARD_FACE_POLICY);
  put.run("default_printing_policy", DEFAULT_PRINTING_POLICY);
}
export function ingestCardBatch(db: Database.Database, values: unknown[], updatedAt: string): void {
  const rows = values.flatMap((value) => {
    const raw = value as Partial<RawCard>;
    return !raw.oracle_id ||
      raw.layout === "art_series" ||
      raw.type_line?.startsWith("Token") ||
      raw.type_line?.startsWith("Card // Card")
      ? []
      : [normalizeBulkCard(value, updatedAt)];
  });
  if (!rows.length) return;
  const fields = Object.keys(rows[0].card);
  const insert = db.prepare(
    `INSERT INTO cards (${fields.join(",")}) VALUES (${fields.map((field) => `@${field}`).join(",")}) ON CONFLICT(oracle_id) DO UPDATE SET ${fields
      .filter((field) => field !== "oracle_id")
      .map((field) => `${field}=excluded.${field}`)
      .join(",")} WHERE excluded.default_rank < cards.default_rank`,
  );
  const print = db.prepare(
    "INSERT INTO card_printings(id,oracle_id,lang,set_code,collector_number,selection_rank,payload) VALUES (?,?,?,?,?,?,?)",
  );
  const alias = db.prepare(
    "INSERT OR REPLACE INTO card_aliases(normalized_alias,alias,oracle_id,alias_kind) VALUES (@normalized_alias,@alias,@oracle_id,@alias_kind)",
  );
  db.transaction(() => {
    for (const row of rows) {
      insert.run(row.card);
      print.run(
        row.printing.id,
        row.printing.oracleId,
        row.printing.lang,
        row.printing.setCode,
        row.printing.collectorNumber,
        row.rank,
        JSON.stringify(row.printing),
      );
      for (const value of row.aliases) alias.run(value);
    }
  })();
}
export function cardDatasetVersion(db: Database.Database): string {
  const meta = Object.fromEntries(
    (
      db.prepare("SELECT key,value FROM meta").all() as {
        key: string;
        value: string;
      }[]
    ).map((row) => [row.key, row.value]),
  );
  if (!meta.bulk_updated_at) throw new Error("Card data version is missing.");
  if (meta.cards_schema_version !== CARD_SCHEMA_VERSION) return meta.bulk_updated_at;
  if (!/^[a-f0-9]{64}$/.test(meta.cards_content_hash ?? ""))
    throw new Error("Card data content hash is missing or invalid.");
  return `${meta.bulk_updated_at}|${meta.cards_content_hash}|${CARD_SCHEMA_VERSION}|${meta.card_face_policy}|${meta.default_printing_policy}`;
}
export function findBulkPrinting(
  db: Database.Database,
  oracleId: string,
  identifier: {
    id?: string;
    set?: string;
    collector_number?: string;
  },
): BulkPrinting | null {
  const where = ["oracle_id=?"],
    args = [oracleId];
  if (identifier.id) {
    where.push("id=?");
    args.push(identifier.id);
  }
  if (identifier.set) {
    where.push("set_code=?");
    args.push(identifier.set.toLowerCase());
  }
  if (identifier.collector_number) {
    if (!identifier.set) throw new Error("Collector number requires a set.");
    where.push("collector_number=?");
    args.push(identifier.collector_number);
  }
  const row = db
    .prepare(
      `SELECT id,oracle_id,set_code,collector_number,payload FROM card_printings WHERE ${where.join(" AND ")} ORDER BY selection_rank LIMIT 1`,
    )
    .get(...args) as
    | {
        id: string;
        oracle_id: string;
        set_code: string;
        collector_number: string;
        payload: string;
      }
    | undefined;
  if (!row) return null;
  const value = bulkPrintingSchema.parse(JSON.parse(row.payload));
  if (
    value.id !== row.id ||
    value.oracleId !== row.oracle_id ||
    value.setCode !== row.set_code ||
    value.collectorNumber !== row.collector_number
  )
    throw new Error("Local printing payload identity does not match its index.");
  for (const url of [
    value.image_normal,
    value.image_small,
    value.image_art_crop,
    ...value.faces.flatMap((face) => [
      face.image_normal,
      face.image_small,
      face.image_png,
      face.image_art_crop,
    ]),
  ])
    if (url && image(url) !== url) throw new Error("Local printing contains an invalid image URL.");
  if (
    value.schemaVersion !== "BulkPrinting@1" ||
    value.oracleId !== oracleId ||
    (identifier.id && value.id !== identifier.id) ||
    (identifier.set && value.setCode.toLowerCase() !== identifier.set.toLowerCase()) ||
    (identifier.collector_number && value.collectorNumber !== identifier.collector_number)
  )
    throw new Error("Local printing identity is inconsistent with its index.");
  return value;
}
