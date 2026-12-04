import assert from "node:assert/strict";
import path from "node:path";
import type { Page } from "playwright-core";

/** Verify rendered geometry: an aspect-ratio declaration alone cannot prove overlap. */
export async function verifyVisualGrid(page: Page, output: string) {
  await page.getByLabel("View", { exact: true }).selectOption("grid");
  await page.getByLabel("Group", { exact: true }).selectOption("none");
  const grid = page.locator(".wb-card-canvas > .wb-card-groups.view-grid .wb-overlap-grid").first();
  const results = [];
  for (const width of [1440, 1024, 851, 848, 736, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    // ResizeObserver recomputes both the columns and last-row markers.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const metrics = await grid.evaluate(element => {
      const style = getComputedStyle(element);
      const columns = style.gridTemplateColumns.split(" ").length;
      const cells = [...element.children];
      const first = cells[0].getBoundingClientRect();
      const next = cells[columns].getBoundingClientRect();
      const card = cells[0].querySelector(".wb-card-visual")!.getBoundingClientRect();
      const last = cells.at(-1)!;
      return {
        columns, cardHeight: card.height, slotHeight: first.height,
        rowStep: next.top - first.top, gap: parseFloat(style.rowGap),
        finalCardBottom: last.querySelector(".wb-card-visual")!.getBoundingClientRect().bottom,
        gridBottom: element.getBoundingClientRect().bottom,
        lastRowCount: cells.filter(cell => cell.classList.contains("wb-grid-last-row")).length,
        expectedLastRowCount: ((cells.length - 1) % columns) + 1,
      };
    });
    assert(Math.abs(metrics.slotHeight / metrics.cardHeight - 0.4) < 0.02, `At ${width}px, slot/card ratio must be 0.4, got ${metrics.slotHeight / metrics.cardHeight}`);
    assert(Math.abs(metrics.rowStep - metrics.slotHeight - metrics.gap) < 1, "Only the exposed slot and gap advance the next row");
    assert(metrics.gridBottom >= metrics.finalCardBottom - 1, "The last card must remain fully inside the grid's layout height");
    assert.equal(metrics.lastRowCount, metrics.expectedLastRowCount);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Grid overflow at ${width}px`);
    results.push({ width, ...metrics });
  }
  await page.setViewportSize({ width: 848, height: 719 });
  await page.getByLabel("Group", { exact: true }).selectOption("type");
  const firstCell = grid.locator(".wb-grid-cell").first();
  const firstCard = firstCell.locator(".wb-card-visual");
  await firstCell.scrollIntoViewIfNeeded();
  await firstCard.hover({ position: { x: 10, y: 10 } });
  const fullCardVisible = () => firstCell.evaluate(cell => {
    const rect = cell.querySelector(".wb-card-visual")!.getBoundingClientRect();
    const at = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height * 0.8);
    return at !== null && cell.contains(at);
  });
  assert(!(await fullCardVisible()), "Grid hover must preserve the overlap instead of lifting the entire face");
  await page.mouse.move(20, 20);
  await firstCard.focus();
  assert(!(await fullCardVisible()), "Grid focus preserves the overlap; the large preview shows the full face");
  await firstCard.blur();
  await page.waitForFunction(() => {
    const group = document.querySelector(".wb-card-canvas > .wb-card-groups.view-grid .wb-overlap-grid");
    return [...(group?.querySelectorAll<HTMLImageElement>("img") ?? [])].slice(0, 8).every(image => image.complete && image.naturalWidth > 0);
  }, undefined, { timeout: 30000 });
  await page.screenshot({ path: path.join(output, "visual-grid-overlap.png") });
  return results;
}

export async function verifyStackExpansion(page: Page, output: string) {
  const results = [];
  for (const view of ["stacks", "split"]) {
    await page.getByLabel("View", { exact: true }).selectOption(view);
    await page.getByLabel("Group", { exact: true }).selectOption("none");
    for (const width of [1440, 848, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const lane = page.locator(".wb-card-canvas > .wb-card-groups .wb-stack").first();
      const first = lane.locator(":scope > .wb-entry").first();
      await first.scrollIntoViewIfNeeded();
      await page.mouse.move(20, 20);
      const measure = () => lane.evaluate(element => {
        const cards = [...element.children];
        const first = cards[0].getBoundingClientRect(), next = cards[1].getBoundingClientRect();
        const face = cards[0].querySelector(".wb-card-visual")!.getBoundingClientRect();
        return { slot: first.height, face: face.height, next: next.top, bottom: face.bottom, nextOffset: next.top - first.top };
      });
      const before = await measure();
      await first.hover({ position: { x: 10, y: 10 } });
      const hovered = await measure();
      assert(hovered.slot >= hovered.face - 1, `${view} at ${width}px must reserve full card height on hover`);
      assert(hovered.next >= hovered.bottom - 1, "Expanded face must push the following card down");
      assert(hovered.nextOffset > before.nextOffset + 20, "Hover must move the next card instead of covering it");
      await page.mouse.move(20, 20);
      assert(Math.abs((await measure()).slot - before.slot) < 1, "Pointer leave restores the compact stack");
      await first.locator(".wb-entry-trigger").focus();
      const focused = await measure();
      assert(focused.next >= focused.bottom - 1, "Keyboard focus also pushes the next card down");
      await first.locator(".wb-entry-trigger").blur();
      results.push({ view, width, before, hovered });
    }
  }
  await page.setViewportSize({ width: 848, height: 719 });
  await page.getByLabel("View", { exact: true }).selectOption("stacks");
  const first = page.locator(".wb-card-canvas > .wb-card-groups .wb-stack > .wb-entry").first();
  await first.scrollIntoViewIfNeeded();
  await first.hover({ position: { x: 10, y: 10 } });
  await page.screenshot({ path: path.join(output, "visual-stacks-expanded.png") });
  return results;
}
