import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { retrieveComboCandidatesV2 } from "./combo-retrieval-v2";
import * as http from "./spellbook-procedure-http";
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const deck = { schemaVersion: "D13DeckIdentityInput@1", snapshotHash: "a".repeat(64), cards: [{ oracleId: "source-a", name: "Synthetic A", quantity: 1, zone: "command" }, { oracleId: "source-b", name: "Synthetic B", quantity: 2, zone: "main" }] };
function body(included: unknown[] = []) { return { count: included.length, next: null, previous: null, results: { identity: "G", included, includedByChangingCommanders: [], almostIncluded: [], almostIncludedByAddingColors: [], almostIncludedByChangingCommanders: [], almostIncludedByAddingColorsAndChangingCommanders: [] } }; }
function variant() { return { id: "synthetic", description: "Derived-mutation original source text.", manaNeeded: "", easyPrerequisites: "Synthetic condition.", notablePrerequisites: "", notes: "", requires: [], produces: [{ quantity: 1, feature: { name: "Synthetic result" } }], uses: [
  { card: { oracleId: "source-a", name: "Synthetic A" }, quantity: 1, usedFace: null, zoneLocations: ["C"], mustBeCommander: true, battlefieldCardState: "", graveyardCardState: "", exileCardState: "", libraryCardState: "" },
  { card: { oracleId: "source-b", name: "Synthetic B" }, quantity: 2, usedFace: 1, zoneLocations: ["B"], mustBeCommander: false, battlefieldCardState: "untapped", graveyardCardState: "", exileCardState: "", libraryCardState: "" },
] }; }
const settings = { apiContractVersion: "7.3.4", apiSchemaSha256: "231273dc43b683e210454fd678d1fc75cedc9e5dfc0859b27dd879596eaea00c", userAgent: "pox/0.1.0 (Commander deck analysis)", timeoutMs: 30000, maximumResponseBytes: 65536, maximumIncludedRecords: 128 } as const;
describe("single-request original-procedure API capture", () => {
  it("posts the exact deck once, preserves original fields/hashes and credits the restricted source", async () => {
    const raw = JSON.stringify(body([variant()])), fetcher = vi.fn(async () => new Response(raw, { headers: { "Content-Type": "application/json" } }));
    const source = http.createSpellbookProcedureHttpSource({ ...settings, fetch: fetcher, now: () => new Date("2026-10-30T00:00:00.000Z") });
    const captured = await source.capture(deck); expect(fetcher).toHaveBeenCalledTimes(1);
    const call = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(call[1].body as string)).toEqual({ commanders: [{ card: "Synthetic A", quantity: 1 }], main: [{ card: "Synthetic B", quantity: 2 }] });
    expect(call[1].redirect).toBe("error"); expect(captured.sourceQuery.responseHash).toBe(sha256(raw));
    expect(captured.license.redistribution).toBe("prohibited"); expect(captured.license.attribution).toContain("Commander Spellbook");
    const result = retrieveComboCandidatesV2(deck, captured); expect(result[0].sourceProcedure.description).toEqual({ status: "present", value: variant().description });
    expect(result[0].components[1].requiredQuantity).toBe(2); expect(result[0].verification).toBe("candidate-not-rule-verified");
  });
  it("captures an explicitly complete empty result without inventing candidates", async () => {
    const captured = await http.createSpellbookProcedureHttpSource({ ...settings, fetch: async () => new Response(JSON.stringify(body())) }).capture(deck);
    expect(captured.procedures).toEqual([]); expect(retrieveComboCandidatesV2(deck, captured)).toEqual([]);
  });
  it.each([429, 503])("fails HTTP %s after exactly one call without retry or another endpoint", async (status) => {
    const fetcher = vi.fn(async () => new Response("Unavailable", { status }));
    await expect(http.createSpellbookProcedureHttpSource({ ...settings, fetch: fetcher }).capture(deck)).rejects.toThrow(/429|503/);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("rejects pagination and malformed source envelopes instead of claiming complete candidates", async () => {
    const paged = { ...body(), next: "https://backend.commanderspellbook.com/find-my-combos?offset=128" }, fetcher = vi.fn(async () => new Response(JSON.stringify(paged)));
    await expect(http.createSpellbookProcedureHttpSource({ ...settings, fetch: fetcher }).capture(deck)).rejects.toThrow(/pagination|complete/i);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await expect(http.createSpellbookProcedureHttpSource({ ...settings, fetch: async () => new Response('{"results":{"included":[]}}') }).capture(deck)).rejects.toThrow(/contract|invalid|schema/i);
  });
  it("enforces body and record budgets before a normalized snapshot is returned", async () => {
    await expect(http.createSpellbookProcedureHttpSource({ ...settings, maximumResponseBytes: 1024, fetch: async () => new Response("x".repeat(1025)) }).capture(deck)).rejects.toThrow(/byte|budget/i);
    const records = [variant(), { ...variant(), id: "another" }];
    await expect(http.createSpellbookProcedureHttpSource({ ...settings, maximumIncludedRecords: 1, fetch: async () => new Response(JSON.stringify(body(records))) }).capture(deck)).rejects.toThrow(/record|budget/i);
  });
  it("refuses an unpinned API contract and invalid deck before contacting the source", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(body())));
    // @ts-expect-error Deliberately unsupported contract tests the runtime boundary too.
    expect(() => http.createSpellbookProcedureHttpSource({ ...settings, apiContractVersion: "latest", fetch: fetcher })).toThrow();
    await expect(http.createSpellbookProcedureHttpSource({ ...settings, fetch: fetcher }).capture({ ...deck, cards: [] })).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
