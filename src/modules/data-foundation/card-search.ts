import type Database from "better-sqlite3";
import type { CardRow } from "@/lib/cards";
import { parseCardQuery } from "@/modules/data-foundation/card-query";
import { normalizeName } from "@/lib/deck";
const literalLike = (value: string) => value.replace(/[\\%_]/g, "\\$&");
/** Parameterized SQL compiled from the same bounded grammar as the in-deck filter. */
export function searchCardQuery(
  db: Database.Database,
  input: string,
  limit = 20,
  offset = 0,
): CardRow[] {
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 50 ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > 10000
  )
    throw new RangeError("Invalid search page.");
  const query = parseCardQuery(input),
    args: (string | number)[] = [];
  const clauses = query.terms.map((term) => {
    const { field, operator, value } = term;
    let sql: string;
    if (field === "mana") {
      sql = `cards.cmc ${operator === ":" ? "=" : operator} ?`;
      args.push(Number(value));
    } else if (field === "color" || field === "identity") {
      const column = field === "color" ? "cards.colors" : "cards.color_identity";
      if (operator === "<=") {
        sql = `NOT EXISTS (SELECT 1 FROM json_each(${column}) color WHERE instr(?,color.value)=0)`;
        args.push(value);
      } else {
        sql =
          [...value]
            .map((color) => {
              args.push(color);
              return `EXISTS (SELECT 1 FROM json_each(${column}) color WHERE color.value=?)`;
            })
            .join(" AND ") || "1=1";
        if (operator === "=" || !value) {
          sql = `(${sql}) AND json_array_length(${column})=?`;
          args.push(value.length);
        }
      }
    } else if (field === "subtype") {
      const type = "json_extract(face.value,'$.type_line')";
      sql = `EXISTS (SELECT 1 FROM json_each(cards.face_data) face WHERE instr(${type},'—')>0 AND lower(' ' || replace(trim(substr(${type},instr(${type},'—')+1)),'Time Lord','Time_Lord') || ' ') LIKE ? ESCAPE '\\')`;
      args.push(`% ${literalLike(normalizeName(value).replace(/time lord/g, "time_lord"))} %`);
    } else {
      const column =
        field === "name"
          ? "cards.normalized_name"
          : field === "oracle"
            ? "lower(coalesce(cards.oracle_text,''))"
            : "lower(coalesce(cards.type_line,''))";
      const comparison = operator === "=" ? "= ?" : "LIKE ? ESCAPE '\\'",
        wanted = normalizeName(value),
        bound = operator === "=" ? wanted : `%${literalLike(wanted)}%`;
      sql = `${column} ${comparison}`;
      args.push(bound);
      if (field === "name") {
        // CROSS JOIN keeps the alias scan first; SQLite otherwise probes aliases for every card.
        sql = `cards.rowid IN (SELECT rowid FROM cards INDEXED BY idx_cards_normalized_name WHERE normalized_name ${comparison} UNION SELECT names.rowid FROM card_aliases alias CROSS JOIN cards names ON names.oracle_id=alias.oracle_id WHERE alias.normalized_alias ${comparison})`;
        args.push(bound);
      }
    }
    return term.negative ? `NOT (${sql})` : `(${sql})`;
  });
  return db
    .prepare(
      `SELECT cards.* FROM cards WHERE cards.legal_commander=1 ${clauses.length ? `AND ${clauses.join(" AND ")}` : ""} ORDER BY cards.edhrec_rank IS NULL,cards.edhrec_rank,cards.name,cards.oracle_id LIMIT ? OFFSET ?`,
    )
    .all(...args, limit, offset) as CardRow[];
}
