import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Deck } from "@/lib/deck";
import { DeckAutosave, type AutosaveState } from "@/modules/deck-management/deck-autosave";

const original: Deck = {
  id: "autosave",
  name: "Original",
  source: "text",
  createdAt: "2026-10-28",
  updatedAt: "2026-10-28",
  commanders: [],
  mainboard: [],
  sideboard: [],
  maybeboard: [],
  companions: [],
};
async function create(
  write: (deck: Deck) => Promise<Deck>,
  changed: (state: AutosaveState) => void = () => {},
) {
  return new DeckAutosave(original, write, changed);
}
const pending = () => {
  let resolve!: (deck: Deck) => void;
  const promise = new Promise<Deck>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("deck autosave", () => {
  it("waits 500ms after the last edit and writes only the latest snapshot", async () => {
    const written: Deck[] = [];
    const controller = await create(async (deck) => {
      written.push(deck);
      return { ...deck, updatedAt: "saved" };
    });
    controller.update({ ...original, name: "First" });
    await vi.advanceTimersByTimeAsync(300);
    controller.update({ ...original, name: "Latest" });
    await vi.advanceTimersByTimeAsync(499);
    expect(written).toEqual([]);
    expect(controller.state.status).toBe("pending");
    await vi.advanceTimersByTimeAsync(1);
    expect(written.map((deck) => deck.name)).toEqual(["Latest"]);
    expect(controller.state.status).toBe("saved");
    controller.update({ ...original, name: "Latest", updatedAt: "another timestamp" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(written).toHaveLength(1);
  });

  it("serializes writes and saves newer edits after an older write completes", async () => {
    const first = pending(),
      second = pending();
    const written: Deck[] = [];
    const controller = await create((deck) => {
      written.push(deck);
      return written.length === 1 ? first.promise : second.promise;
    });
    controller.update({ ...original, name: "First" });
    await vi.advanceTimersByTimeAsync(500);
    controller.update({ ...original, name: "Middle" });
    controller.update({ ...original, name: "Newest" });
    await vi.advanceTimersByTimeAsync(600);
    expect(written.map((deck) => deck.name)).toEqual(["First"]);
    first.resolve(written[0]);
    await vi.advanceTimersByTimeAsync(1);
    expect(written.map((deck) => deck.name)).toEqual(["First", "Newest"]);
    expect(controller.state.status).toBe("saving");
    second.resolve(written[1]);
    await vi.advanceTimersByTimeAsync(1);
    expect(controller.state.status).toBe("saved");
  });

  it("keeps failed edits and pauses writes until an explicit retry of the latest draft", async () => {
    const written: Deck[] = [];
    const controller = await create(async (deck) => {
      written.push(deck);
      if (written.length === 1) throw new Error("Storage full");
      return deck;
    });
    controller.update({ ...original, name: "Failed" });
    await vi.advanceTimersByTimeAsync(500);
    expect(controller.state).toEqual({ status: "failed", error: "Storage full" });
    controller.update({ ...original, name: "Kept newer draft" });
    await vi.advanceTimersByTimeAsync(10000);
    expect(written).toHaveLength(1);
    expect(controller.state.status).toBe("failed");
    controller.retry();
    await vi.advanceTimersByTimeAsync(1);
    expect(written.map((deck) => deck.name)).toEqual(["Failed", "Kept newer draft"]);
    expect(controller.state.status).toBe("saved");
  });

  it("cancels a queued edit that has been reverted to the saved content", async () => {
    const written: Deck[] = [];
    const controller = await create(async (deck) => {
      written.push(deck);
      return deck;
    });
    controller.update({ ...original, name: "Temporary" });
    controller.update(original);
    await vi.advanceTimersByTimeAsync(1000);
    expect(written).toEqual([]);
    expect(controller.state.status).toBe("saved");
  });

  it("restores a reverted draft after an in-flight write of the temporary edit", async () => {
    const first = pending();
    const written: Deck[] = [];
    const controller = await create(async (deck) => {
      written.push(deck);
      return written.length === 1 ? first.promise : deck;
    });
    controller.update({ ...original, name: "Temporary" });
    await vi.advanceTimersByTimeAsync(500);
    controller.update(original);
    await vi.advanceTimersByTimeAsync(500);
    first.resolve(written[0]);
    await vi.advanceTimersByTimeAsync(1);
    expect(written.map((deck) => deck.name)).toEqual(["Temporary", "Original"]);
    expect(controller.state.status).toBe("saved");
  });

  it("cancels pending writes and notifications when the editor is disposed", async () => {
    const written: Deck[] = [];
    const changed = vi.fn();
    const first = pending();
    const controller = await create((deck) => {
      written.push(deck);
      return first.promise;
    }, changed);
    controller.update({ ...original, name: "First" });
    await vi.advanceTimersByTimeAsync(500);
    controller.update({ ...original, name: "Must not be written after leaving" });
    controller.dispose();
    changed.mockClear();
    first.resolve(written[0]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(written.map((deck) => deck.name)).toEqual(["First"]);
    expect(changed).not.toHaveBeenCalled();
  });
});
