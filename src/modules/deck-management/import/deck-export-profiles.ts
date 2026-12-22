import type { DeckInputResult, InputFormat } from "@/modules/deck-management/import/deck-input";
import type { DeckEntry } from "@/lib/deck";
import { resolutionIdentity } from "@/modules/deck-management/card-resolution-cache";

export const EXPORT_PROFILE_VERSION = "deck-export-profiles@1";
/** Register source-specific export contracts here, separately from the generic syntax reader. */
export const EXPORT_PROFILES = [
  {
    id: "generic",
    label: "Auto / explicit sections and tags",
    formats: ["text", "mtgo", "names", "csv", "dek", "cod"],
    commanderRule: "explicit",
  },
  {
    id: "moxfield-copy",
    label: "Moxfield → Copy for Moxfield",
    formats: ["text"],
    commanderRule: "first-rows",
  },
  {
    id: "moxfield-plain",
    label: "Moxfield → Copy Plain Text",
    formats: ["text"],
    commanderRule: "last-block",
  },
  {
    id: "mtgch-english",
    label: "mtgch.com → English decklist",
    formats: ["text"],
    commanderRule: "first-block",
  },
  {
    id: "mtgso-text",
    label: "mtgso → Text decklist",
    formats: ["text"],
    commanderRule: "last-block",
  },
] as const;
export type ExportProfileId = (typeof EXPORT_PROFILES)[number]["id"];
export type ExportProfileSelection = {
  id: ExportProfileId;
  version: typeof EXPORT_PROFILE_VERSION;
  commanderCount: 1 | 2;
};
export type ImportTextBlock = { zone: keyof DeckInputResult["zones"]; entry: DeckEntry }[] & {
  hadExplicitHeader?: boolean;
};

const AUXILIARY_ZONES = new Set<keyof DeckInputResult["zones"]>([
  "sideboard",
  "maybeboard",
  "companions",
]);

export function applyExportProfile(
  result: DeckInputResult,
  id: ExportProfileId,
  commanderCount: 1 | 2,
  blocks: ImportTextBlock[] = [],
): void {
  const profile = EXPORT_PROFILES.find((profile) => profile.id === id);
  if (!profile) throw new Error("Unsupported export source.");
  if (!(profile.formats as readonly InputFormat[]).includes(result.format))
    throw new Error("The selected export source does not support this file format.");
  result.exportProfile = { id, version: EXPORT_PROFILE_VERSION, commanderCount };
  if (id === "moxfield-copy") {
    for (const entry of Object.values(result.zones).flat()) {
      if (entry.setCode?.toLowerCase() === "plist")
        entry.printingSource = { profileId: id, profileVersion: EXPORT_PROFILE_VERSION };
    }
    if (
      Object.values(result.zones)
        .flat()
        .some((entry) => entry.printingSource)
    )
      result.warnings.push(
        "PLIST is matched to The List (PLST). If the collector number is absent locally, the unique English printing or latest released English printing in that set is selected. The original input and matching rule remain visible.",
      );
  }
  // Headers and tags carry stronger information than a positional source contract.
  if (
    result.zones.commanders.length ||
    profile.commanderRule === "explicit" ||
    result.issues.length
  )
    return;
  if (profile.commanderRule === "first-block" || profile.commanderRule === "last-block") {
    const simpleTwoBlock =
      blocks.length === 2 &&
      !blocks[1].hadExplicitHeader &&
      blocks.flat().every((row) => row.zone === "mainboard");
    const lastBlockAfterAuxiliary =
      profile.commanderRule === "last-block" &&
      blocks.length >= 3 &&
      blocks[0].every((row) => row.zone === "mainboard") &&
      !blocks[blocks.length - 1].hadExplicitHeader &&
      blocks
        .slice(1, -1)
        .every(
          (block) => block.hadExplicitHeader && block.every((row) => AUXILIARY_ZONES.has(row.zone)),
        );
    if (!simpleTwoBlock && !lastBlockAfterAuxiliary)
      throw new Error(
        "This export requires exactly two card blocks separated by a blank line. Keep the original command-zone separator, or use explicit Commander and Deck headers.",
      );
    const selected =
      profile.commanderRule === "first-block" ? blocks[0] : blocks[blocks.length - 1];
    const commanders = selected.map((row) => row.entry);
    if (
      commanders.length < 1 ||
      commanders.length > 2 ||
      commanders.some((entry) => entry.quantity !== 1) ||
      new Set(commanders.map(resolutionIdentity)).size !== commanders.length
    )
      throw new Error(
        "The command-zone block must contain one or two different cards, one copy each.",
      );
    result.zones.commanders = commanders;
    for (const row of selected) {
      let remainingToRemove = row.entry.quantity;
      result.zones[row.zone] = result.zones[row.zone].flatMap((entry) => {
        if (remainingToRemove <= 0 || resolutionIdentity(entry) !== resolutionIdentity(row.entry))
          return [entry];
        const deducted = Math.min(entry.quantity, remainingToRemove);
        remainingToRemove -= deducted;
        const left = entry.quantity - deducted;
        return left ? [{ ...entry, quantity: left }] : [];
      });
    }
    result.exportProfile.commanderCount = commanders.length as 1 | 2;
    result.warnings.push(
      `Command zone read from the ${profile.commanderRule === "first-block" ? "first" : "last"} block using ${profile.label}. Verify the cards below.`,
    );
    return;
  }
  const commanders = result.zones.mainboard.slice(0, commanderCount);
  if (commanders.length !== commanderCount || commanders.some((entry) => entry.quantity !== 1))
    throw new Error(
      "This export needs one copy of each commander at the start. Check the export source and commander count.",
    );
  result.zones.commanders = commanders;
  result.zones.mainboard = result.zones.mainboard.slice(commanderCount);
  result.warnings.push(
    `Commander position read using ${profile.label}. Verify the command zone below.`,
  );
}
