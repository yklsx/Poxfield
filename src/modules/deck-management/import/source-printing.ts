import type Database from "better-sqlite3";
import type { DeckEntry } from "@/lib/deck";
import { findBulkPrinting } from "@/modules/data-foundation/scryfall-card-data";
import { latestReleasedEnglishPrinting } from "@/modules/deck-management/editor-default-printing";
import { PLIST_PRINTING_POLICY } from "@/modules/data-foundation/printing-selection";
export const SOURCE_PRINTING_POLICY = PLIST_PRINTING_POLICY;
export type ImportedPrintingResult = {
  printing: ReturnType<typeof findBulkPrinting>;
  printingSelection?: ReturnType<typeof latestReleasedEnglishPrinting>["printingSelection"];
  printingResolution?: {
    policyVersion: typeof SOURCE_PRINTING_POLICY;
    profileId: string;
    profileVersion: string;
    rule: "unique-english-oracle-in-set" | "latest-english-oracle-in-set" | "exact-set-alias";
    sourceSet: string;
    sourceCollectorNumber: string;
    candidateCount?: number;
  };
};
/** Owner-approved PLIST compatibility policy. All queries remain in the pinned local snapshot. */
export function resolveImportedPrinting(
  db: Database.Database,
  oracleId: string,
  entry: DeckEntry,
  defaultId?: string,
): ImportedPrintingResult {
  const source = entry.printingSource;
  const isPlist = entry.setCode?.toLowerCase() === "plist";
  if (
    source &&
    !(
      isPlist &&
      source.profileId === "moxfield-copy" &&
      source.profileVersion === "deck-export-profiles@1"
    )
  )
    throw new RangeError("Unsupported source printing policy. Re-select a printing explicitly.");
  if (!entry.setCode && !entry.collectorNumber && !entry.printingId && !source)
    return latestReleasedEnglishPrinting(db, oracleId);
  if (!isPlist) {
    const identifier =
      entry.setCode || entry.printingId
        ? {
            ...(entry.printingId ? { id: entry.printingId } : {}),
            ...(entry.setCode ? { set: entry.setCode } : {}),
            ...(entry.collectorNumber ? { collector_number: entry.collectorNumber } : {}),
          }
        : { id: defaultId };
    return { printing: findBulkPrinting(db, oracleId, identifier) };
  }
  const proof = {
    policyVersion: SOURCE_PRINTING_POLICY,
    profileId: source?.profileId ?? "set-code-alias",
    profileVersion: source?.profileVersion ?? "plist@1",
    sourceSet: entry.setCode!,
    sourceCollectorNumber: entry.collectorNumber ?? "",
  } as const;
  if (entry.collectorNumber || entry.printingId) {
    const exact = findBulkPrinting(db, oracleId, {
      set: "plst",
      ...(entry.collectorNumber ? { collector_number: entry.collectorNumber } : {}),
      ...(entry.printingId ? { id: entry.printingId } : {}),
    });
    if (exact || entry.printingId)
      return {
        printing: exact,
        ...(exact ? { printingResolution: { ...proof, rule: "exact-set-alias" as const } } : {}),
      };
  }
  const rows = db
    .prepare(
      "SELECT id FROM card_printings WHERE oracle_id=? AND set_code='plst' AND lang='en' ORDER BY selection_rank,id",
    )
    .all(oracleId) as { id: string }[];
  if (!rows.length)
    throw new RangeError(
      `No English The List printing of ${entry.name} exists in this local snapshot.`,
    );
  if (rows.length === 1)
    return {
      printing: findBulkPrinting(db, oracleId, { id: rows[0].id, set: "plst" }),
      printingResolution: { ...proof, rule: "unique-english-oracle-in-set", candidateCount: 1 },
    };
  return {
    ...latestReleasedEnglishPrinting(db, oracleId, { setCode: "plst" }),
    printingResolution: {
      ...proof,
      rule: "latest-english-oracle-in-set",
      candidateCount: rows.length,
    },
  };
}
