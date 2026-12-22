import type { DeckEntry } from "@/lib/deck";
import { normalizeName } from "@/lib/deck";
import type { ResolutionMap, ResolvedCard } from "@/modules/deck-management/deck-cards";
import {
  EDITOR_DEFAULT_PRINTING_POLICY,
  PLIST_PRINTING_POLICY,
} from "@/modules/data-foundation/printing-selection";

export function resolutionIdentity(
  entry: Pick<
    DeckEntry,
    "name" | "setCode" | "collectorNumber" | "printingId" | "printingSource"
  > & { quantity?: number },
): string {
  return [
    normalizeName(entry.name),
    entry.setCode?.toLowerCase() ?? "",
    entry.collectorNumber ?? "",
    ...(entry.printingId ? [entry.printingId] : []),
    ...(entry.printingSource
      ? [`source:${entry.printingSource.profileId}@${entry.printingSource.profileVersion}`]
      : []),
    ...(entry.setCode?.toLowerCase() === "plist" ? [PLIST_PRINTING_POLICY] : []),
    ...(!entry.setCode && !entry.collectorNumber && !entry.printingId && !entry.printingSource
      ? [`default:${EDITOR_DEFAULT_PRINTING_POLICY}`]
      : []),
  ].join("|");
}
export function cardForEntry(map: ResolutionMap, entry: DeckEntry): ResolvedCard | undefined {
  const exact = map[resolutionIdentity(entry)];
  if (exact) return exact;
  const card = map[normalizeName(entry.name)];
  if (entry.printingId && card?.printing?.id !== entry.printingId) return undefined;
  if (
    entry.setCode &&
    card?.printing &&
    card.printing.setCode.toLowerCase() !== entry.setCode.toLowerCase()
  )
    return undefined;
  if (
    entry.collectorNumber &&
    card?.printing &&
    card.printing.collectorNumber !== entry.collectorNumber
  )
    return undefined;
  return card;
}
type Result = { map: ResolutionMap; missing: string[]; dataVersion?: string };
type Loader = (entries: DeckEntry[]) => Promise<Result>;

/** Editor-session cache only. Never used by workflow nodes or as a failure fallback. */
export class CardResolutionCache {
  private cards = new Map<string, ResolvedCard | null>();
  private requests = new Map<string, Promise<void>>();
  private generation = 0;
  private version: string | undefined;
  constructor(private loader: Loader) {}
  reset() {
    this.generation += 1;
    this.cards.clear();
    this.requests.clear();
    this.version = undefined;
  }
  get dataVersion() {
    return this.version;
  }
  read(entries: DeckEntry[]): Result & { complete: boolean } {
    const map: ResolutionMap = {},
      missing: string[] = [];
    for (const entry of entries) {
      const card = this.cards.get(resolutionIdentity(entry));
      if (card) {
        map[resolutionIdentity(entry)] = card;
        map[normalizeName(entry.name)] = card;
        map[normalizeName(card.name)] ??= card;
        if (card.printing) map[card.printing.id] = card;
      } else if (card === null) missing.push(entry.name);
    }
    return {
      map,
      missing: [...new Set(missing)],
      complete: entries.every((entry) => this.cards.has(resolutionIdentity(entry))),
    };
  }
  async resolve(entries: DeckEntry[]): Promise<void> {
    const needed = [
      ...new Map(
        entries
          .filter((entry) => !this.cards.has(resolutionIdentity(entry)))
          .map((entry) => [resolutionIdentity(entry), entry]),
      ).values(),
    ];
    if (!needed.length) return;
    const key = needed.map(resolutionIdentity).sort().join("\n");
    if (!this.requests.has(key)) {
      const generation = this.generation;
      this.requests.set(
        key,
        this.loader(needed).then((result) => {
          if (generation !== this.generation) return;
          if (this.version && result.dataVersion !== this.version)
            throw new Error(
              "Card data version changed. Resolve cards again to use the new snapshot.",
            );
          for (const entry of needed) {
            const card = cardForEntry(result.map, entry);
            if (!card && !result.missing.includes(entry.name))
              throw new Error(`Incomplete resolution for ${entry.name}.`);
          }
          this.version = result.dataVersion;
          for (const entry of needed)
            this.cards.set(resolutionIdentity(entry), cardForEntry(result.map, entry) ?? null);
        }),
      );
    }
    await this.requests.get(key);
  }
}
