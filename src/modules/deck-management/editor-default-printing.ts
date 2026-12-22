import type Database from "better-sqlite3";
import {
  DEFAULT_PRINTING_POLICY,
  findBulkPrinting,
} from "@/modules/data-foundation/scryfall-card-data";
import { EDITOR_DEFAULT_PRINTING_POLICY } from "@/modules/data-foundation/printing-selection";

/** Date slots are part of en-paper-standard-recent@1; canonical snapshots stay immutable. */
export function latestReleasedEnglishPrinting(
  db: Database.Database,
  oracleId: string,
  options: { setCode?: string } = {},
) {
  const meta = Object.fromEntries(
    (
      db
        .prepare(
          "SELECT key,value FROM meta WHERE key IN ('bulk_updated_at','default_printing_policy')",
        )
        .all() as { key: string; value: string }[]
    ).map((row) => [row.key, row.value]),
  );
  if (meta.default_printing_policy !== DEFAULT_PRINTING_POLICY)
    throw new Error("Unsupported stored printing rank policy.");
  const asOfDate = meta.bulk_updated_at?.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfDate ?? ""))
    throw new Error("The card snapshot date is missing.");
  const minimumRankDate = String(99999999 - Number(asOfDate.replaceAll("-", ""))).padStart(8, "0");
  // Rank slots preserve all_cards games.includes('paper') and digital, under the checked policy.
  const row = db
    .prepare(
      "SELECT id,selection_rank FROM card_printings WHERE oracle_id=? AND lang='en' AND substr(selection_rank,3,1)='0' AND substr(selection_rank,5,1)='0' AND substr(selection_rank,13,8)>=? AND substr(selection_rank,13,8)<'99999999' AND (? IS NULL OR set_code=?) ORDER BY substr(selection_rank,13,8),selection_rank,id LIMIT 1",
    )
    .get(
      oracleId,
      minimumRankDate,
      options.setCode?.toLowerCase() ?? null,
      options.setCode?.toLowerCase() ?? null,
    ) as { id: string; selection_rank: string } | undefined;
  if (!row)
    throw new RangeError(
      "No released English paper printing with a known release date exists in this card snapshot. Select a printing explicitly.",
    );
  const dateSlot = row.selection_rank.split("|")[6];
  if (!/^\d{8}$/.test(dateSlot)) throw new Error("Invalid date in stored printing rank.");
  const date = String(99999999 - Number(dateSlot)).padStart(8, "0");
  const releasedAt = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
  if (
    !Number.isFinite(Date.parse(releasedAt)) ||
    new Date(releasedAt).toISOString().slice(0, 10) !== releasedAt
  )
    throw new Error("Invalid stored printing release date.");
  return {
    printing: findBulkPrinting(db, oracleId, { id: row.id }),
    printingSelection: { policyVersion: EDITOR_DEFAULT_PRINTING_POLICY, releasedAt, asOfDate },
  };
}
