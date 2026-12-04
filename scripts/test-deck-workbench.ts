import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium, type Page } from "playwright-core";
import { verifyManagementInteractions } from "./workbench-management-scenarios";
import { verifyVisualGrid, verifyStackExpansion } from "./workbench-grid-scenario";
import { saved, verifyAutosave } from "./workbench-autosave-scenario";

const baseURL = process.env.POX_WORKBENCH_BASE_URL ?? "http://127.0.0.1:3210";
const executablePath = process.env.POX_CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const output = path.resolve(".runtime", "workbench-ui", new Date().toISOString().replace(/[:.]/g, "-"));
fs.mkdirSync(output, { recursive: true });
function report(result: object) {
  const record = { ...result, completedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(output, "result.json"), JSON.stringify(record, null, 2));
  console.log(JSON.stringify(record));
}

async function settled(page: Page) {
  await page.getByLabel("Deck name", { exact: true }).waitFor({ timeout: 45000 });
  await page.getByText("Resolving cards…", { exact: true }).waitFor({ state: "hidden", timeout: 45000 });
  await page.locator(".wb-save-state").waitFor();
}

async function historySafety(page: Page) {
  console.log("Checking navigation protection for unapplied bulk drafts");
  const url = page.url();
  const name = page.getByLabel("Deck name", { exact: true });
  await page.getByRole("link", { name: "Card search", exact: true }).click();
  await page.waitForURL("**/cards");
  await page.goBack();
  await name.waitFor();
  await settled(page);
  await page.getByRole("button", { name: "Bulk Edit", exact: true }).click();
  const forwardBulk = page.getByLabel("Section decklist", { exact: true });
  const forwardText = `${await forwardBulk.inputValue()}\n1 Mountain`;
  await forwardBulk.fill(forwardText);
  page.once("dialog", dialog => dialog.dismiss());
  await page.goForward();
  await page.waitForURL(url);
  assert.equal(await forwardBulk.inputValue(), forwardText);
  page.once("dialog", dialog => dialog.accept());
  await page.goForward();
  await page.waitForURL("**/cards");
  await page.goBack();
  await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[aria-label="Deck name"], #wb-deck-name')?.value === "Workbench acceptance");
  await settled(page);
  await page.getByRole("button", { name: "Bulk Edit", exact: true }).click();
  const bulk = page.getByLabel("Section decklist", { exact: true });
  const text = await bulk.inputValue();
  await bulk.fill(`${text}\n1 Mountain`);
  page.once("dialog", dialog => dialog.dismiss());
  await page.goBack();
  await page.waitForURL(url);
  assert.equal(await bulk.inputValue(), `${text}\n1 Mountain`);
  page.once("dialog", dialog => dialog.dismiss());
  await page.getByRole("link", { name: "Card search", exact: true }).click();
  assert.equal(page.url(), url);
  // beforeunload covers reload/close. The same listener protects both; cancel a real reload.
  const dialogEvent = page.waitForEvent("dialog");
  const reloading = page.reload({ waitUntil: "domcontentloaded", timeout: 3000 }).catch(() => null);
  const dialog = await dialogEvent;
  assert.equal(dialog.type(), "beforeunload");
  await dialog.dismiss(); await reloading;
  assert.equal(await bulk.inputValue(), `${text}\n1 Mountain`);
  await bulk.click(); // Renew user activation after the cancelled reload prompt.
  const [closeDialog] = await Promise.all([
    page.waitForEvent("dialog"),
    page.close({ runBeforeUnload: true }),
  ]);
  assert.equal(closeDialog.type(), "beforeunload");
  await closeDialog.dismiss();
  assert.equal(page.isClosed(), false);
  assert.equal(await bulk.inputValue(), `${text}\n1 Mountain`);
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

}

async function main() {
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    page.setDefaultNavigationTimeout(45000);
    const errors: string[] = [];
    const workflowRequests: string[] = [];
    const resolutionRequests:string[]=[];
    page.on("pageerror", (error) => {
      errors.push(error.message);
      fs.appendFileSync(path.join(output, "page-errors.log"), `${page.url()}\n${error.stack ?? error.message}\n`);
    });
    page.on("request", (request) => { if (/\/api\/admin\/workflow\/(runs|node-tests)/.test(request.url())) workflowRequests.push(request.url()); });
    page.on("request",(request)=>{if(request.url().endsWith("/api/decks/resolve"))resolutionRequests.push(request.postData()??"");});
    await page.goto(baseURL, { waitUntil: "networkidle" });
    await page.getByLabel("Decklist text", { exact: true }).fill("Commander\n1 Anikthea, Hand of Erebos\nDeck\n1 Sol Ring\nbad row");
    assert.equal(await page.getByRole("button", { name: "Import deck", exact: true }).isDisabled(),true);
    assert.match(await page.locator("main").getByRole("alert").innerText(), /5/);
    assert.equal(new URL(page.url()).pathname, "/");
    await page.getByLabel("Deck name (optional)", { exact: true }).fill("Workbench acceptance");
    await page.getByLabel("Decklist text", { exact: true }).fill(fs.readFileSync("tests/deck-corpus/decks/official-precons/enduring-enchantments-cmm.txt", "utf8"));
    await page.getByRole("button", { name: "Import deck", exact: true }).click();
    await page.waitForURL("**/decks/**");
    await page.getByRole("button", { name: "Edit Sol Ring", exact: true }).waitFor();
    await page.getByText("Resolving cards…",{exact:true}).waitFor({state:"hidden",timeout:45000});
    await page.getByRole("button",{name:"Main Deck (100)",exact:true}).waitFor();
    if (process.env.POX_WORKBENCH_SCENARIO === "autosave") {
      await verifyAutosave(page);
      assert.deepEqual(errors, []);
      report({ status: "passed", scenario: "autosave", output, pageErrors: errors.length });
      return;
    }
    if (process.env.POX_WORKBENCH_SCENARIO === "stacks") {
      const stacks = await verifyStackExpansion(page, output);
      report({ status: "passed", scenario: "stacks", output, stacks });
      return;
    }
    if (process.env.POX_WORKBENCH_SCENARIO === "grid") {
      const grid = await verifyVisualGrid(page, output);
      assert.deepEqual(errors, []);
      assert.deepEqual(workflowRequests, []);
      report({ status: "passed", scenario: "grid", output, grid, pageErrors: errors.length, workflowRequests: workflowRequests.length });
      return;
    }
    if (process.env.POX_WORKBENCH_SCENARIO === "history") {
      await historySafety(page);
      assert.deepEqual(errors, []);
      assert.deepEqual(workflowRequests, []);
      report({ status: "passed", scenario: "history", output, workflowRequests: 0 });
      return;
    }
    if (process.env.POX_WORKBENCH_SCENARIO === "management") {
      await page.getByRole("button", { name: "Edit Arcane Signet", exact: true }).click();
      await page.getByRole("button", { name: "Move to Considering", exact: true }).click();
      await saved(page);
      await verifyManagementInteractions(page, baseURL, output, resolutionRequests);
      assert.deepEqual(errors, []);
      assert.deepEqual(workflowRequests, []);
      report({ status: "passed", scenario: "management", output, workflowRequests: 0, liveExternalImport: false });
      return;
    }
    const beforeEdits=resolutionRequests.length;
    await page.getByRole("button",{name:"Edit Sol Ring",exact:true}).click();
    await page.getByRole("button",{name:"Add One",exact:true}).click();
    await page.getByRole("button",{name:"Main Deck (101)",exact:true}).waitFor();
    await page.getByRole("button",{name:"Edit Sol Ring",exact:true}).click();
    await page.getByRole("button",{name:"Remove One",exact:true}).click();
    await page.getByRole("button",{name:"Edit Anikthea, Hand of Erebos",exact:true}).click();
    await page.getByRole("button",{name:"Move to Main Deck",exact:true}).click();
    await page.getByRole("button",{name:"Edit Anikthea, Hand of Erebos",exact:true}).click();
    await page.getByRole("button",{name:"Set as commander",exact:true}).click();
    assert.equal(resolutionRequests.length,beforeEdits,"Quantity and commander-zone edits must not refetch cards");
    assert.match(await page.getByLabel("Deck status bar").innerText(), /100 main deck/);
    assert.equal(await page.getByRole("button", { name: "Analyze deck", exact: true }).isDisabled(), true);
    for (const view of ["text", "condensed", "grid", "stacks", "split", "spoiler"]) {
      await page.getByLabel("View", { exact: true }).selectOption(view);
      await page.getByRole("button", { name: "Edit Sol Ring", exact: true }).waitFor();
    }
    await page.getByLabel("View", { exact: true }).selectOption("text");
    await page.getByLabel("Group",{exact:true}).selectOption("subtype");
    await page.locator("summary").filter({hasText:/^No Subtype/}).waitFor();
    await page.getByLabel("Group",{exact:true}).selectOption("set");
    assert.equal(await page.getByText("Unknown Set",{exact:false}).count(),0);
    await page.getByLabel("Group",{exact:true}).selectOption("type");
    await page.getByRole("button", { name: "Edit Sol Ring", exact: true }).click();
    await page.getByRole("button", { name: "Move to Sideboard", exact: true }).click();
    assert.match(await page.getByLabel("Deck status bar").innerText(), /99 main deck.*1 sideboard/);
    await saved(page);
    await page.reload({ waitUntil: "networkidle" });
    await page.getByText("Sideboard (1)", { exact: true }).waitFor();
    assert.match(await page.getByLabel("Deck status bar").innerText(), /99 main deck.*1 sideboard/);
    const drawerEdge = page.getByRole("button", { name: "Open analysis and assistant", exact: true });
    await drawerEdge.hover();
    const analysisTab = page.getByRole("tab", { name: "Analysis", exact: true });
    await analysisTab.waitFor();
    await analysisTab.focus();
    await page.mouse.move(20, 350);
    await page.waitForTimeout(400); // Exceed the declared pointer-leave delay while focus stays inside.
    assert.equal(await analysisTab.isVisible(), true);
    await analysisTab.press("ArrowRight");
    assert.equal(await page.getByRole("tab", { name: "Assistant", exact: true }).getAttribute("aria-selected"), "true");
    await page.getByRole("tab", { name: "Assistant", exact: true }).press("Escape");
    await drawerEdge.waitFor();
    assert.equal(await drawerEdge.evaluate((element) => element === document.activeElement), true);
    await drawerEdge.press("Enter");
    await page.getByRole("tab", { name: "Assistant", exact: true }).click();
    assert.equal(await page.getByLabel("What would you like to change?", { exact: true }).isDisabled(), true);
    await page.getByRole("button", { name: "Pin drawer", exact: true }).click();
    await page.getByRole("button", { name: "Close drawer", exact: true }).click();
    await page.getByRole("button", { name: "Bulk Edit", exact: true }).click();
    const editor = page.getByLabel("Section decklist", { exact: true });
    const original = await editor.inputValue();
    await editor.fill(`${original}\nbad row`);
    await page.getByRole("button", { name: "Apply changes", exact: true }).click();
    assert.match(await page.locator("main").getByRole("alert").innerText(), /could not be parsed/);
    page.once("dialog", dialog => dialog.dismiss());
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal(await editor.inputValue(), `${original}\nbad row`, "Cancelling discard must keep the bulk draft");
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("button", { name: "Mana Value 3, 16 cards", exact: true }).click();
    assert.equal(await page.locator(".wb-curve-cards").getByRole("button").count(), 16);
    await page.locator("summary").filter({hasText:"Mana Base Details"}).click();
    await page.getByRole("heading", { name: "Mana Runway", exact: true }).waitFor();
    await page.locator("summary").filter({hasText:"Mana Base Details"}).click();
    const currentURL = page.url();
    await verifyAutosave(page);
    let failedResolutionAttempts = 0;
    await page.route("**/api/decks/resolve", async (route) => {
      failedResolutionAttempts += 1;
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Intentional resolution failure" }) });
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Resolve cards again", exact: true }).waitFor();
    assert.equal(failedResolutionAttempts, 1);
    assert.match(await page.getByLabel("Deck status bar").innerText(), /Statistics pending/);
    await page.unroute("**/api/decks/resolve");
    await page.getByRole("button", { name: "Resolve cards again", exact: true }).click();
    await page.getByRole("button", { name: "Resolve cards again", exact: true }).waitFor({ state: "hidden" });
    await historySafety(page);
    await page.waitForFunction(() => { const image = document.querySelector<HTMLImageElement>(".wb-card-preview img"); return Boolean(image?.complete && image.naturalWidth); }, undefined, { timeout: 20000 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(output, "desktop-viewport.png") });
    await page.screenshot({ path: path.join(output, "desktop.png"), fullPage: true });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.screenshot({ path: path.join(output, "desktop-dark.png") });
    await page.emulateMedia({ colorScheme: "light" });
    const gridMetrics = await verifyVisualGrid(page, output);
    const stackMetrics = await verifyStackExpansion(page, output);
    for (const width of [1024, 851, 736, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      for (const view of ["text", "condensed", "grid", "stacks", "split", "spoiler"]) {
        await page.getByLabel("View", { exact: true }).selectOption(view);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Horizontal overflow at ${width}, ${view}`);
      }
    }
    await page.getByLabel("View", { exact: true }).selectOption("text");
    await page.getByRole("button", { name: "Edit Arcane Signet", exact: true }).click();
    const mobileMenu = page.getByRole("button", { name: "Move to Considering", exact: true });
    await mobileMenu.waitFor();
    const bounds = await mobileMenu.boundingBox();
    assert(bounds && bounds.y >= 0 && bounds.y + bounds.height <= 900, "Mobile card menu must be immediately reachable");
    await mobileMenu.click();
    await saved(page);
    await page.getByRole("button", { name: "Open analysis and assistant", exact: true }).click();
    await page.screenshot({ path: path.join(output, "mobile-drawer.png") });
    const touchContext = await browser.newContext({
      storageState: await page.context().storageState({ indexedDB: true }),
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    });
    const touchPage = await touchContext.newPage();
    touchPage.on("pageerror", (error) => errors.push(error.message));
    await touchPage.goto(currentURL, { waitUntil: "networkidle" });
    const touchEdge = touchPage.getByRole("button", { name: "Open analysis and assistant", exact: true });
    await touchEdge.tap();
    const touchDrawer = touchPage.getByRole("dialog", { name: "Analysis and assistant", exact: true });
    await touchDrawer.getByRole("tab", { name: "Analysis", exact: true }).tap();
    await touchDrawer.getByRole("tab", { name: "Assistant", exact: true }).tap();
    assert.equal(await touchDrawer.getByLabel("What would you like to change?", { exact: true }).isDisabled(), true);
    await touchDrawer.getByRole("tab", { name: "Assistant", exact: true }).focus();
    await touchPage.keyboard.press("Tab");
    assert.equal(await touchDrawer.evaluate((element) => element.contains(document.activeElement)), true);
    await touchPage.screenshot({ path: path.join(output, "mobile-touch.png") });
    await touchPage.keyboard.press("Escape");
    await touchEdge.waitFor();
    assert.equal(await touchEdge.evaluate((element) => element === document.activeElement), true);
    await touchContext.close();
    await verifyManagementInteractions(page, baseURL, output, resolutionRequests);
    assert.deepEqual(errors, []);
    assert.deepEqual(workflowRequests, []);
    report({ status: "passed", scenario: "full", output, browser: await browser.version(), views: 6, widths: [1024, 851, 736, 390, 320], grid: gridMetrics, stacks: stackMetrics, autosave: true, touch: true, historyBackAndForward: true, cancelReloadAndClose: true, concurrentEditDuringSave: true, printingAndDetailsFocus: true, sourceProfiles: 3, fiveZoneFileRoundTrip: true, urlImportContractFixture: true, liveExternalImport: false, pageErrors: errors.length, workflowRequests: workflowRequests.length });
  } catch (error) {
    const page = browser.contexts()[0]?.pages()[0];
    if (page) {
      await page.screenshot({ path: path.join(output, "failure.png"), fullPage: true });
      fs.writeFileSync(path.join(output, "failure.html"), await page.content());
      console.error(`Browser diagnostics: ${output}`);
    }
    throw error;
  } finally { await browser.close(); }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
