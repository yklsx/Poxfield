import type { Deck } from "@/lib/deck";

export type AutosaveState = {
  status: "saved" | "pending" | "saving" | "failed";
  error: string | null;
};
const signature = (deck: Deck) => JSON.stringify({ ...deck, updatedAt: undefined });

/** One writer per editor. Failed writes require an explicit retry; only the latest draft is queued. */
export class DeckAutosave {
  private latest: Deck;
  private saved: string;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private due = 0;
  private writing = false;
  private paused = false;
  private activeWritePromise: Promise<void> | null = null;
  private disposed = false;
  private value: AutosaveState = { status: "saved", error: null };

  constructor(
    initial: Deck,
    private write: (deck: Deck) => Promise<Deck>,
    private changed: (state: AutosaveState) => void,
  ) {
    this.latest = initial;
    this.saved = signature(initial);
  }

  get state() {
    return this.value;
  }

  update(deck: Deck) {
    if (this.disposed) return;
    this.latest = deck;
    if (this.paused) return;
    this.due = Date.now() + 500;
    this.schedule();
  }

  /**
   * Flush any pending debounced write and pause autosave while an atomic version
   * apply or version restore mutates IndexedDB directly.
   */
  async flushAndPause(): Promise<void> {
    if (this.disposed) return;
    clearTimeout(this.timer);
    this.paused = true;
    if (this.activeWritePromise) {
      await this.activeWritePromise;
    }
    if (signature(this.latest) !== this.saved && this.value.status !== "failed") {
      await this.persist();
    }
  }

  /** Resume autosave synchronized to an already-persisted deck record. */
  resume(syncedDeck: Deck): void {
    if (this.disposed) return;
    clearTimeout(this.timer);
    this.latest = syncedDeck;
    this.saved = signature(syncedDeck);
    this.paused = false;
    this.publish("saved");
  }

  retry() {
    if (this.disposed || this.value.status !== "failed") return;
    this.publish("pending");
    this.due = Date.now();
    this.schedule();
  }

  dispose() {
    this.disposed = true;
    this.paused = true;
    clearTimeout(this.timer);
  }

  private publish(status: AutosaveState["status"], error: string | null = null) {
    if (this.disposed || (this.value.status === status && this.value.error === error)) return;
    this.value = { status, error };
    this.changed(this.value);
  }

  private schedule() {
    clearTimeout(this.timer);
    if (this.disposed || this.paused || this.value.status === "failed") return;
    if (this.writing) {
      this.publish("saving");
      return;
    }
    if (signature(this.latest) === this.saved) {
      this.publish("saved");
      return;
    }
    this.publish("pending");
    this.timer = setTimeout(
      () => {
        void this.persist();
      },
      Math.max(0, this.due - Date.now()),
    );
  }

  private async persist() {
    if (this.disposed || this.writing) return;
    const snapshot = this.latest;
    this.writing = true;
    this.publish("saving");
    const run = (async () => {
      try {
        const saved = await this.write(snapshot);
        this.saved = signature(saved);
      } catch (cause) {
        this.publish(
          "failed",
          cause instanceof Error ? cause.message : "Local storage could not save this deck.",
        );
      } finally {
        this.writing = false;
        this.activeWritePromise = null;
        if (!this.paused) this.schedule();
      }
    })();
    this.activeWritePromise = run;
    await run;
  }
}
