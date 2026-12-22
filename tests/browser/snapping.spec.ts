/**
 * Object snapping in a real browser: page-centre guides while dragging a table,
 * Alt to bypass, grid snapping, page alignment commands for tables and text
 * boxes, one undo step per move, persistence, and ink that never moves.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';

const NB = 'nb_research';

async function setup(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
  await page.locator('.tab', { hasText: 'Research' }).click();
  await page.locator('.toolbar button[title="Add page after current"]').click();
  const pageId: string = await page.evaluate(() => { const s = (window as any).__notebook.getState(); const t = s.workspace.tabs.find((x: any) => x.id === s.workspace.activeTabId); return t.panes.find((p: any) => p.id === t.activePaneId).pageId; });
  const content = page.locator(`.page-frame[data-page-id="${pageId}"] .page-content`);
  // A pen stroke that must never move with objects
  await settle(content);
  await page.locator('.toolbar button[aria-label="Pen (P)"]').click();
  const box = (await content.boundingBox())!;
  const z = await zoomOf(page);
  await page.mouse.move(box.x + 100 * z, box.y + 700 * z);
  await page.mouse.down();
  for (let k = 1; k <= 10; k++) await page.mouse.move(box.x + (100 + 40 * k) * z, box.y + 700 * z);
  await page.mouse.up();
  await page.locator('.toolbar button[aria-label="Select & navigate (V)"]').click();
  await page.locator('.toolbar button[title="Insert table"]').click();
  await page.locator('.dialog button', { hasText: /^Insert / }).click();
  await page.keyboard.press('Escape');
  const table = content.locator('.table-obj').first();
  await expect(table).toBeVisible();
  await table.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await settle(content);
  return { pageId, content, table, errors };
}

async function settle(l: Locator) {
  let last = '';
  for (let i = 0; i < 40; i++) {
    const b = JSON.stringify(await l.boundingBox());
    if (b === last) return;
    last = b;
    await l.page().waitForTimeout(80);
  }
}
const zoomOf = (page: Page) => page.evaluate(() => { const s = (window as any).__notebook.getState(); const t = s.workspace.tabs.find((x: any) => x.id === s.workspace.activeTabId); return t.panes.find((p: any) => p.id === t.activePaneId).zoom; });
const pageModel = (page: Page, id: string) => page.evaluate(([nb, pid]) => (window as any).__notebook.getState().notebooks[nb].pages.find((p: any) => p.id === pid), [NB, id] as const);
const tableModel = async (page: Page, id: string) => (await pageModel(page, id)).objects.find((o: any) => o.type === 'table');

/** Drag the table's move handle by (dx, dy) page units; optionally hold Alt; check guides before release. */
async function moveTable(page: Page, table: Locator, dx: number, dy: number, opts: { alt?: boolean; whileDragging?: () => Promise<void> } = {}) {
  await table.click({ position: { x: 20, y: 20 } }); // select a cell so the handles show
  const handle = table.locator('.move-handle');
  await expect(handle).toBeVisible();
  const h = (await handle.boundingBox())!;
  const z = await zoomOf(page);
  const sx = h.x + h.width / 2, sy = h.y + h.height / 2;
  if (opts.alt) await page.keyboard.down('Alt');
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  for (let k = 1; k <= 12; k++) await page.mouse.move(sx + (dx * z * k) / 12, sy + (dy * z * k) / 12);
  if (opts.whileDragging) await opts.whileDragging();
  await page.mouse.up();
  if (opts.alt) await page.keyboard.up('Alt');
}

test.describe('object snapping', () => {
  test('dragging near the page centre snaps exactly and shows a guide; ink does not move; one undo step', async ({ page }) => {
    const { pageId, content, table, errors } = await setup(page);
    const inkBefore = JSON.stringify((await pageModel(page, pageId)).strokes);
    const t0 = await tableModel(page, pageId);
    const w = await table.evaluate((e) => (e as HTMLElement).offsetWidth);
    const pageW = await content.evaluate((e) => (e as HTMLElement).offsetWidth);
    const centredX = (pageW - w) / 2;
    await moveTable(page, table, centredX + 3 - t0.x, 0, {
      whileDragging: async () => {
        await expect(content.locator('.guide-layer .guide').first()).toBeVisible();
      },
    });
    const t1 = await tableModel(page, pageId);
    expect(Math.abs(t1.x - centredX)).toBeLessThan(0.02);
    await expect(content.locator('.guide-layer .guide')).toHaveCount(0); // guides clear on release
    expect(JSON.stringify((await pageModel(page, pageId)).strokes)).toBe(inkBefore);

    await page.keyboard.press('Control+z');
    expect((await tableModel(page, pageId)).x).toBe(t0.x);
    await page.keyboard.press('Control+Shift+z');
    expect(Math.abs((await tableModel(page, pageId)).x - centredX)).toBeLessThan(0.02);
    expect(errors).toEqual([]);
  });

  test('holding Alt moves freely; grid snapping rounds to the grid when guides are off', async ({ page }) => {
    const { pageId, content, table, errors } = await setup(page);
    const t0 = await tableModel(page, pageId);
    const w = await table.evaluate((e) => (e as HTMLElement).offsetWidth);
    const pageW = await content.evaluate((e) => (e as HTMLElement).offsetWidth);
    const centredX = (pageW - w) / 2;
    await moveTable(page, table, centredX + 3 - t0.x, 0, { alt: true });
    const t1 = await tableModel(page, pageId);
    expect(Math.abs(t1.x - (centredX + 3))).toBeLessThan(1.5); // not snapped

    await page.evaluate(() => (window as any).__notebook.setTools({ smartGuides: false }));
    await page.locator('.toolbar button[aria-label="Snap to grid"]').click();
    expect(await page.evaluate(() => (window as any).__notebook.getState().tools.snapToGrid)).toBe(true);
    await moveTable(page, table, 31, 17);
    const t2 = await tableModel(page, pageId);
    expect(t2.x % 12).toBeCloseTo(0, 5);
    expect(t2.y % 12).toBeCloseTo(0, 5);

    // Show grid draws an overlay that is not part of the saved page
    await page.evaluate(() => (window as any).__notebook.setTools({ showGrid: true }));
    await expect(content.locator('.snap-grid')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('page alignment commands centre tables and text boxes using their real size, and persist', async ({ page }) => {
    const { pageId, content, table, errors } = await setup(page);
    const inkBefore = JSON.stringify((await pageModel(page, pageId)).strokes);
    await table.click({ position: { x: 20, y: 20 } });
    await page.locator('.table-bar button[aria-label="Position table on page"]').click();
    await page.locator('.menu-item', { hasText: 'Centre on page' }).click();
    const size = await table.evaluate((e) => [(e as HTMLElement).offsetWidth, (e as HTMLElement).offsetHeight]);
    const pg = await content.evaluate((e) => [(e as HTMLElement).offsetWidth, (e as HTMLElement).offsetHeight]);
    let t = await tableModel(page, pageId);
    expect(Math.abs(t.x - (pg[0] - size[0]) / 2)).toBeLessThan(0.02);
    expect(Math.abs(t.y - (pg[1] - size[1]) / 2)).toBeLessThan(0.02);

    await page.locator('.table-bar button[aria-label="Position table on page"]').click();
    await page.locator('.menu-item', { hasText: 'Align to page right' }).click();
    t = await tableModel(page, pageId);
    expect(Math.abs(t.x + size[0] - pg[0])).toBeLessThan(0.02);

    // Text box: insert, type, then align to the bottom
    await page.locator('.toolbar button[title="Insert text box"]').click();
    await page.keyboard.type('Caption');
    const tb = content.locator('.text-obj').last();
    await page.getByRole('button', { name: 'Position text box on page' }).click();
    await page.locator('.menu-item', { hasText: 'Align to page bottom' }).click();
    const tbh = await tb.evaluate((e) => (e as HTMLElement).offsetHeight);
    const txt = (await pageModel(page, pageId)).objects.find((o: any) => o.type === 'text');
    expect(Math.abs(txt.y + tbh - pg[1])).toBeLessThan(0.02);
    expect(JSON.stringify((await pageModel(page, pageId)).strokes)).toBe(inkBefore);

    await page.waitForTimeout(900);
    await page.reload();
    await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
    const after = await tableModel(page, pageId);
    expect(Math.abs(after.x + size[0] - pg[0])).toBeLessThan(0.02);
    expect(errors).toEqual([]);
  });
});
