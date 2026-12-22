import { afterEach, describe, expect, it } from "vitest";
import { closeDb, getDb } from "@/lib/cards";

afterEach(() => closeDb());

describe("card database lifecycle", () => {
  it("closes idempotently and reopens a fresh readable connection", () => {
    const first = getDb();
    expect(first?.open).toBe(true);

    closeDb();
    closeDb();
    expect(first?.open).toBe(false);

    const second = getDb();
    expect(second?.open).toBe(true);
    expect(second).not.toBe(first);
    expect(second?.prepare("SELECT count(*) AS count FROM cards").get()).toEqual(
      expect.objectContaining({ count: expect.any(Number) }),
    );
  });
});
