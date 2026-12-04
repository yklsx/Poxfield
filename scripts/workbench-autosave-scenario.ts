import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import type { Deck } from "../src/lib/deck";

export async function saved(page: Page) {
  await page.getByText("Saved", { exact: true }).waitFor();
}

async function stored(page: Page): Promise<Deck> {
  return page.evaluate(async () => {
    const request = indexedDB.open("keyval-store");
    const db = await new Promise<IDBDatabase>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    try {
      const read = db.transaction("keyval").objectStore("keyval").get("pox/decks");
      const decks = await new Promise<Deck[]>((resolve, reject) => { read.onsuccess = () => resolve(read.result); read.onerror = () => reject(read.error); });
      return decks.find(deck => deck.id === location.pathname.split("/").pop())!;
    } finally { db.close(); }
  });
}

export async function verifyAutosave(page: Page) {
  console.log("Checking automatic save, failed writes and newer edits during a write");
  const name = page.getByLabel("Deck name", { exact: true });
  assert.equal(await page.getByRole("button", { name: "Save deck", exact: true }).count(), 0);
  await name.fill("Autosaved name");
  await saved(page);
  assert.equal((await stored(page)).name, "Autosaved name");
  await page.reload({ waitUntil: "networkidle" });
  await name.waitFor({ timeout: 45000 });
  assert.equal(await name.inputValue(), "Autosaved name");

  await page.getByRole("button", { name: "Bulk Edit", exact: true }).click();
  const bulk = page.getByLabel("Section decklist", { exact: true });
  const original = await bulk.inputValue(), originalDeck = await stored(page);
  await bulk.fill(`${original}\nbad row`);
  await page.getByRole("button", { name: "Apply changes", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "could not be parsed" }).waitFor();
  assert.deepEqual((await stored(page)).mainboard, originalDeck.mainboard);
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

  await page.evaluate(() => {
    const transaction = IDBDatabase.prototype.transaction;
    const state = { attempts: 0, restore() { IDBDatabase.prototype.transaction = transaction; } };
    (window as unknown as { writeFailure: typeof state }).writeFailure = state;
    IDBDatabase.prototype.transaction = function (...args: Parameters<IDBDatabase["transaction"]>) {
      if (args[1] === "readwrite") { state.attempts++; throw new DOMException("Test storage quota failure", "QuotaExceededError"); }
      return transaction.apply(this, args);
    };
  });
  await name.fill("Failed draft");
  await page.getByRole("alert").filter({ hasText: "Automatic save failed" }).waitFor();
  await name.fill("Newer draft kept after failure");
  await page.waitForTimeout(750); // A new edit must not implicitly retry a failed storage write.
  assert.equal(await page.evaluate(() => (window as unknown as { writeFailure: { attempts: number } }).writeFailure.attempts), 1);
  assert.equal((await stored(page)).name, "Autosaved name");
  assert.equal(await name.inputValue(), "Newer draft kept after failure");
  await page.evaluate(() => (window as unknown as { writeFailure: { restore: () => void } }).writeFailure.restore());
  await page.getByRole("button", { name: "Retry autosave", exact: true }).click();
  await saved(page);
  assert.equal((await stored(page)).name, "Newer draft kept after failure");

  // Deliver completion of a real IndexedDB write only after another edit has been entered.
  await page.evaluate(() => {
    const original = IDBDatabase.prototype.transaction;
    const completions: (() => void)[] = [];
    const state = { held: false, release() { IDBDatabase.prototype.transaction = original; completions.forEach(complete => complete()); } };
    (window as unknown as { heldSave: typeof state }).heldSave = state;
    IDBDatabase.prototype.transaction = function (...args: Parameters<IDBDatabase["transaction"]>) {
      const transaction = original.apply(this, args);
      if (args[1] === "readwrite") Object.defineProperty(transaction, "oncomplete", { set(handler: (event: Event) => void) {
        transaction.addEventListener("complete", event => { state.held = true; completions.push(() => handler.call(transaction, event)); });
      } });
      return transaction;
    };
  });
  await name.fill("Older write in flight");
  await page.waitForFunction(() => (window as unknown as { heldSave: { held: boolean } }).heldSave.held);
  await name.fill("Newest automatic snapshot");
  await page.evaluate(() => (window as unknown as { heldSave: { release: () => void } }).heldSave.release());
  assert.equal(await name.inputValue(), "Newest automatic snapshot");
  await saved(page);
  assert.equal((await stored(page)).name, "Newest automatic snapshot");
  await page.reload({ waitUntil: "networkidle" });
  await name.waitFor({ timeout: 45000 });
  assert.equal(await name.inputValue(), "Newest automatic snapshot");
  await name.fill("Workbench acceptance");
  await saved(page);
}
