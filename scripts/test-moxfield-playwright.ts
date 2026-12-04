/**
 * Verify the Export-modal automation: open a Moxfield deck page, click
 * "Share Deck Download", read the textboxes in the Export Options dialog,
 * and read commander names from the page's Commander group.
 *
 * Usage: npx tsx scripts/test-moxfield-playwright.ts [deck-url]
 */
import { chromium } from "playwright-core";

const CHROME_PATH = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const url = process.argv[2] ?? "https://www.moxfield.com/decks/hI_8gGovV0afwyaCTuYBDA";

async function main() {
  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
  const page = await browser.newPage();
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });

  // Commander names from the page's Commander group (button "Commander (N)" + card links)
  const commanderButton = page.getByRole("button", { name: /^Commander \(\d+\)/ });
  await commanderButton.waitFor({ state: "visible", timeout: 15_000 });
  const commanderList = commanderButton.locator("xpath=..");
  const commanderNames = (
    await commanderList.getByRole("link").allTextContents()
  ).map((t) => t.replace(/\s+Foil$/i, "").trim());

  // Open the Export Options modal
  const shareButton = page.getByRole("button", { name: "Share Deck Download" });
  await shareButton.click();
  const dialog = page.getByRole("dialog", { name: "Export Options" });
  await dialog.waitFor({ state: "visible", timeout: 10_000 });

  const boxes = dialog.getByRole("textbox");
  const boxCount = await boxes.count();
  const values: string[] = [];
  for (let i = 0; i < boxCount; i++) {
    values.push(await boxes.nth(i).inputValue());
  }

  console.log("commanders:", commanderNames);
  console.log("textbox count:", boxCount);
  values.forEach((v, i) => {
    const lines = v.split(/\r?\n/);
    console.log(`\n--- textbox[${i}]: ${lines.length} lines, ${v.length} chars`);
    console.log("first 3:", lines.slice(0, 3).join(" | "));
    console.log("last 2:", lines.slice(-2).join(" | "));
  });

  await browser.close();
}

main().catch((err) => {
  console.error("FAILED:", err.message);
  process.exit(1);
});
