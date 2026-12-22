import { describe, expect, it, vi } from "vitest";
import { readDeckFile } from "@/modules/deck-management/import/deck-file";
describe("local deck files", () => {
  it("reads UTF-8 CSV and UTF-16 deck exports without changing names", async () => {
    const utf8 = new TextEncoder().encode("Quantity,Name\n1,Sol Ring");
    const result = await readDeckFile({
      name: "deck.csv",
      size: utf8.length,
      arrayBuffer: async () => utf8.buffer,
    });
    expect(result.zones.mainboard[0].name).toBe("Sol Ring");
    const text = "Deck\r\n1 Æther Vial",
      bytes = new Uint8Array(2 + text.length * 2);
    bytes.set([255, 254]);
    for (let i = 0; i < text.length; i++) {
      bytes[2 + i * 2] = text.charCodeAt(i) & 255;
      bytes[3 + i * 2] = text.charCodeAt(i) >> 8;
    }
    expect(
      (
        await readDeckFile({
          name: "deck.txt",
          size: bytes.length,
          arrayBuffer: async () => bytes.buffer,
        })
      ).zones.mainboard[0].name,
    ).toBe("Æther Vial");
  });
  it("rejects oversized and invalidly encoded files before importing anything", async () => {
    const arrayBuffer = vi.fn();
    await expect(readDeckFile({ name: "deck.txt", size: 2000001, arrayBuffer })).rejects.toThrow(
      /2 MB/,
    );
    expect(arrayBuffer).not.toHaveBeenCalled();
    await expect(
      readDeckFile({
        name: "deck.txt",
        size: 1,
        arrayBuffer: async () => new Uint8Array([255]).buffer,
      }),
    ).rejects.toThrow(/encoding/i);
  });
});
