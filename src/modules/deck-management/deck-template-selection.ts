import type { LoadedDeckCorpusEntry } from "@/lib/deck-corpus";

export function selectOfficialTemplateDecks(
  entries: readonly LoadedDeckCorpusEntry[],
): LoadedDeckCorpusEntry[] {
  return entries.filter((entry) => entry.origin.kind === "official-precon");
}
