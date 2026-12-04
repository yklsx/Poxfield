import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright-core";
import type { Deck } from "../src/lib/deck";
import { parseDeckInput } from "../src/lib/import/deck-input";

async function ready(page: Page) {
  await page.getByLabel("Deck name", { exact: true }).waitFor();
  await page.getByText("Resolving cards…", { exact: true }).waitFor({ state: "hidden", timeout: 45000 });
  assert.equal(await page.getByRole("button", { name: "Resolve cards again", exact: true }).count(), 0);
}

async function storedDeck(page: Page): Promise<Deck> {
  return page.evaluate(async () => {
    const open = indexedDB.open("keyval-store");
    const db = await new Promise<IDBDatabase>((resolve, reject) => { open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
    try {
      const read = db.transaction("keyval").objectStore("keyval").get("pox/decks");
      const decks = await new Promise<Deck[]>((resolve, reject) => { read.onsuccess = () => resolve(read.result); read.onerror = () => reject(read.error); });
      return decks.find(deck => deck.id === location.pathname.split("/").pop())!;
    } finally { db.close(); }
  });
}

async function save(page: Page) {
  await page.getByText("Saved", { exact: true }).waitFor();
}

export async function verifyManagementInteractions(page: Page, baseURL: string, output: string, resolutions: string[]) {
  console.log("Checking printing picker, details and advanced search");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByLabel("View", { exact: true }).selectOption("text");
  await page.getByRole("button", { name: /^Considering \(/ }).click();
  await page.getByRole("button", { name: "Edit Arcane Signet", exact: true }).click();
  await page.getByRole("button", { name: "Move to Main Deck", exact: true }).click();
  await page.getByRole("button", { name: /^Main Deck \(/ }).click();
  await page.getByRole("button", { name: "Edit Arcane Signet", exact: true }).click();
  await page.getByLabel("Card tags", { exact: true }).fill("Ramp, Keep");
  await page.getByRole("button", { name: "Apply tags", exact: true }).click();
  await save(page);
  const before = (await storedDeck(page)).mainboard.find(entry => entry.name === "Arcane Signet")!;
  await page.getByRole("button", { name: "Edit Arcane Signet", exact: true }).click();
  await page.getByRole("button", { name: "Change printing / artwork", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Choose printing · Arcane Signet", exact: true });
  const choice = picker.locator('.wb-printing-grid > button[aria-pressed="false"]').first();
  await choice.waitFor();
  const selectedLabel = await choice.innerText();
  await page.screenshot({ path: path.join(output, "printing-picker.png") });
  await choice.click();
  await picker.waitFor({ state: "hidden" });
  await ready(page);
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Edit Arcane Signet");
  await save(page);
  const after = (await storedDeck(page)).mainboard.find(entry => entry.name === "Arcane Signet")!;
  assert(after.printingId, "Printing selection must persist an exact ID");
  assert.equal(after.quantity, before.quantity);
  assert.deepEqual(after.categories, before.categories);
  assert.equal(after.foil, before.foil);
  assert(selectedLabel.includes(after.setCode!.toUpperCase()));
  await page.getByRole("button", { name: "Edit Arcane Signet", exact: true }).click();
  await page.getByRole("button", { name: "Card details", exact: true }).click();
  const details = page.getByRole("dialog", { name: "Arcane Signet", exact: true });
  await details.getByText("Loading local card details…", { exact: true }).waitFor({ state: "hidden" });
  assert.equal(await details.getByRole("alert").count(), 0);
  await details.getByText("Local database fields", { exact: true }).click();
  await details.getByRole("heading", { name: "Selected printing record", exact: true }).waitFor();
  await page.screenshot({ path: path.join(output, "card-details.png") });
  await details.press("Escape");
  assert.equal(await page.getByRole("button", { name: "Edit Arcane Signet", exact: true }).evaluate(element => element === document.activeElement), true);

  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.getByLabel("Find and add cards", { exact: true }).fill('name:"Arcane Signet"');
  await page.getByLabel("Within commander identity", { exact: false }).check();
  await page.locator("[data-search-card]").filter({ hasText: "Arcane Signet" }).waitFor();
  await page.getByLabel("Type", { exact: true }).fill("Creature");
  await page.getByText("No matching cards.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Clear filters", exact: true }).click();
  await page.locator("[data-search-card]").filter({ hasText: "Arcane Signet" }).click();
  await page.getByRole("button", { name: "Edit Arcane Signet", exact: true }).click();
  await page.getByRole("button", { name: "Remove One", exact: true }).click();
  await page.getByLabel("Find and add cards", { exact: true }).fill("unsupported:example");
  await page.locator(".wb-search-results").getByRole("alert").waitFor();
  await page.getByLabel("Find and add cards", { exact: true }).press("Escape");
  assert.equal(await page.getByRole("button", { name: "Save deck", exact: true }).count(), 0);
  await save(page);

  console.log("Checking source profiles, files, URL policy and library operations");
  const sources = [
    { profile: "moxfield-plain", file: "moxfield-plain-frodo-sam.txt", commanders: 2 },
    { profile: "mtgch-english", file: "mtgch-kraum-tymna.txt", commanders: 2 },
    { profile: "mtgso-text", file: "mtgso-sefris.txt", commanders: 1 },
  ];
  for (const source of sources) {
    await page.getByRole("link", { name: "pox home", exact: true }).click();
    await page.getByRole("combobox", { name: "Export source", exact: true }).selectOption(source.profile);
    await page.getByLabel("Deck name (optional)", { exact: true }).fill(`Source test ${source.profile}`);
    await page.getByLabel("Decklist text", { exact: true }).fill(fs.readFileSync(`src/lib/__tests__/fixtures/${source.file}`, "utf8"));
    await page.getByLabel("Import preview", { exact: true }).getByText(`Commander (${source.commanders})`, { exact: true }).waitFor();
    await page.getByRole("button", { name: "Import deck", exact: true }).click();
    await ready(page);
    assert.equal((await storedDeck(page)).commanders.length, source.commanders);
  }

  await page.getByRole("link", { name: "pox home", exact: true }).click();
  await page.getByRole("tab", { name: "Upload file", exact: true }).click();
  await page.getByLabel("Decklist file", { exact: false }).setInputFiles({ name: "invalid.csv", mimeType: "text/csv", buffer: Buffer.from("Name,Quantity\nSol Ring,invalid") });
  await page.getByLabel("Import preview", { exact: true }).getByRole("alert").waitFor();
  assert.equal(await page.getByRole("button", { name: "Import deck", exact: true }).isDisabled(), true);
  const csv = 'Name,Quantity,Board,Set,Collector Number,Foil\n"Anikthea, Hand of Erebos",1,Commander,,,\nSol Ring,1,Mainboard,cmm,410,true\nSol Ring,2,Mainboard,who,245,false\nForest,1,Sideboard,,,\nDrannith Magistrate,1,Maybeboard,,,\n"Jegantha, the Wellspring",1,Companion,,,\n';
  await page.getByLabel("Decklist file", { exact: false }).setInputFiles({ name: "five-zones.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByLabel("Deck name (optional)", { exact: true }).fill("Five zone file");
  await page.getByLabel("Import preview", { exact: true }).getByText("Companion (1)", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Import deck", exact: true }).click();
  await ready(page);
  const imported = await storedDeck(page);
  assert.equal(imported.mainboard.length, 2);
  assert.equal(imported.mainboard[0].foil, true);
  assert.equal(imported.commanders.length, 1);
  assert.equal(imported.companions?.length, 1);
  await page.getByText("More ▾", { exact: true }).click();
  await page.getByRole("button", { name: "Export decklist", exact: true }).click();
  const exported = parseDeckInput(await page.getByLabel("Section decklist", { exact: true }).inputValue());
  assert.deepEqual(exported.issues, []);
  for (const zone of ["commanders", "mainboard", "sideboard", "maybeboard", "companions"] as const) {
    const identity = (entry: NonNullable<Deck[typeof zone]>[number]) => [entry.name, entry.quantity, entry.setCode ?? null, entry.collectorNumber ?? null, !!entry.foil];
    assert.deepEqual(exported.zones[zone].map(identity), (imported[zone] ?? []).map(identity));
  }
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByLabel("Deck name", { exact: true }).fill("Renamed five zone file");
  await save(page);
  await page.getByRole("link", { name: "pox home", exact: true }).click();
  await page.getByRole("link").filter({ has: page.getByRole("heading", { name: "Renamed five zone file", exact: true }) }).click();
  await ready(page);
  assert.equal((await storedDeck(page)).name, "Renamed five zone file");

  // A genuine transform card uses separate images; every view flips without resolving again.
  await page.getByRole("button", { name: "Bulk Edit", exact: true }).click();
  await page.getByLabel("Section decklist", { exact: true }).fill("1 Delver of Secrets");
  await page.getByRole("button", { name: "Apply changes", exact: true }).click();
  await ready(page);
  await save(page);
  const beforeFlips = resolutions.length;
  for (const view of ["text", "condensed", "grid", "stacks", "split", "spoiler"]) {
    await page.getByLabel("View", { exact: true }).selectOption(view);
    const flip = page.locator(".wb-card-canvas").getByRole("button", { name: "Flip Delver of Secrets // Insectile Aberration", exact: true });
    await flip.click();
    assert.equal(await flip.getAttribute("aria-pressed"), "true");
    const preview = page.locator(".wb-card-preview");
    await preview.getByRole("img", { name: "Insectile Aberration", exact: true }).waitFor({ state: "attached" });
    await flip.click();
    assert.equal(await page.getByText("Saved", { exact: true }).count(), 1);
  }
  assert.equal(resolutions.length, beforeFlips);
  await page.getByRole("link", { name: "pox home", exact: true }).click();
  page.once("dialog", dialog => dialog.dismiss());
  await page.getByRole("button", { name: "Delete Renamed five zone file", exact: true }).click();
  assert.equal(await page.getByRole("heading", { name: "Renamed five zone file", exact: true }).count(), 1);
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Delete Renamed five zone file", exact: true }).click();
  await page.getByRole("heading", { name: "Renamed five zone file", exact: true }).waitFor({ state: "hidden" });

  await page.getByRole("tab", { name: "Deck URL", exact: true }).click();
  await page.getByRole("textbox", { name: "Deck URL", exact: true }).fill("https://moxfield.com/decks/test");
  assert.equal(await page.getByRole("button", { name: "Load deck", exact: true }).isDisabled(), true);
  let importRequests = 0;
  await page.route("**/api/decks/import", async route => {
    importRequests++;
    if (importRequests === 1) { await route.fulfill({ status: 503, json: { error: "Test source unavailable. No deck saved." } }); return; }
    const request = route.request().postDataJSON();
    await route.fulfill({ json: { schemaVersion: "DeckUrlImport@1", sourcePolicyVersion: "deck-import-sources@1", name: "URL contract fixture", provider: "archidekt", url: request.url, fetchedAt: "2026-10-28T00:00:00.000Z", contentHash: "a".repeat(64), zones: { commanders: [{ name: "Anikthea, Hand of Erebos", quantity: 1 }], mainboard: [{ name: "Sol Ring", quantity: 1 }], sideboard: [], maybeboard: [], companions: [] }, warnings: [] } });
  });
  await page.getByRole("textbox", { name: "Deck URL", exact: true }).fill("https://archidekt.com/decks/123456");
  await page.getByRole("button", { name: "Load deck", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "Test source unavailable" }).waitFor();
  assert.equal(importRequests, 1);
  assert.equal(await page.getByRole("button", { name: "Import deck", exact: true }).isDisabled(), true);
  await page.getByRole("button", { name: "Load deck", exact: true }).click();
  await page.getByLabel("Import preview", { exact: true }).getByText("Commander (1)", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Import deck", exact: true }).click();
  await ready(page);
  assert.equal(importRequests, 2, "Only an explicit second click repeats the import");
  assert.equal((await storedDeck(page)).importSource?.sourcePolicyVersion, "deck-import-sources@1");
  await page.unroute("**/api/decks/import");
  assert.equal(new URL(page.url()).origin, new URL(baseURL).origin);
  await page.getByRole("link", { name: "pox home", exact: true }).click();
  await page.getByLabel("Deck name (optional)", { exact: true }).fill("Empty local draft");
  await page.getByRole("button", { name: "Create empty deck", exact: true }).click();
  await ready(page);
  await page.getByRole("button", { name: "Main Deck (0)", exact: true }).waitFor();
  assert.deepEqual((await storedDeck(page)).mainboard, []);
}
