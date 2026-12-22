/**
 * Eraser modes in a real browser: partial (stroke) erasing splits ink, object
 * erasing removes whole strokes, tables are never touched, one undo step per
 * gesture, and the result survives a reload.
 */
import { expect, test, type Page } from '@playwright/test';

const NB = 'nb_research';

async function openBlankPage(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
  await page.locator('.tab', { hasText: 'Research' }).click();
  // A fresh blank page at the end, so seeded ink does not interfere.
  await page.locator('.toolbar button[title="Add page after current"]').click();
  const pageId = await page.evaluate(() => { const s = (window as any).__notebook.getState(); const t = s.workspace.tabs.find((x: any) => x.id === s.workspace.activeTabId); return t.panes.find((p: any) => p.id === t.activePaneId).pageId; });
  const content = page.locator(`.page-frame[data-page-id="${pageId}"] .page-content`);
  await content.evaluate((e) => e.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(150);
  return { pageId, content, errors };
}

const pageModel = (page: Page, pageId: string) =>
  page.evaluate(([nb, id]) => (window as any).__notebook.getState().notebooks[nb].pages.find((p: any) => p.id === id), [NB, pageId] as const);

async function zoomOf(page: Page) {
  return page.evaluate(() => { const s = (window as any).__notebook.getState(); const t = s.workspace.tabs.find((x: any) => x.id === s.workspace.activeTabId); return t.panes.find((p: any) => p.id === t.activePaneId).zoom; });
}

/** Wait until the page has stopped moving (e.g. the smooth scroll after inserting an object). */
export async function settle(content: ReturnType<Page['locator']>) {
  let last = '';
  for (let i = 0; i < 40; i++) {
    const b = JSON.stringify(await content.boundingBox());
    if (b === last) return;
    last = b;
    await content.page().waitForTimeout(80);
  }
}

/** Drag with the mouse between page-unit coordinates on the page. */
async function stroke(page: Page, content: ReturnType<Page['locator']>, pts: [number, number][]) {
  await settle(content);
  const box = (await content.boundingBox())!;
  const z = await zoomOf(page);
  const at = ([x, y]: [number, number]) => [box.x + x * z, box.y + y * z] as const;
  await page.mouse.move(...at(pts[0]));
  await page.mouse.down();
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    for (let k = 1; k <= 12; k++) await page.mouse.move(...at([ax + ((bx - ax) * k) / 12, ay + ((by - ay) * k) / 12]));
  }
  await page.mouse.up();
}

const tool = (page: Page, name: string) => page.locator(`.toolbar button[aria-label="${name}"]`).click();
const eraserMode = (page: Page, mode: 'Stroke' | 'Object') => page.getByRole('radiogroup', { name: 'Eraser mode' }).getByRole('radio', { name: mode }).click();

test.describe('eraser', () => {
  test('stroke eraser cuts a line in two, leaves the table alone, undoes in one step and persists', async ({ page }) => {
    const { pageId, content, errors } = await openBlankPage(page);
    // A table under the eraser path
    await page.locator('.toolbar button[title="Insert table"]').click();
    await page.locator('.dialog button', { hasText: /^Insert / }).click();
    await page.keyboard.press('Escape');
    await tool(page, 'Pen (P)');
    await stroke(page, content, [[100, 400], [600, 400]]);
    const drawn = await pageModel(page, pageId);
    expect(drawn.strokes).toHaveLength(1);
    const tableBefore = JSON.stringify(drawn.objects.find((o: any) => o.type === 'table'));

    await tool(page, 'Eraser (E)');
    await eraserMode(page, 'Stroke');
    // Vertical sweep through the middle of the line…
    const table = drawn.objects.find((o: any) => o.type === 'table');
    // …then round the left end of the line (x < 100) and up across the table
    await stroke(page, content, [[350, 330], [350, 470], [table.x + 12, 470], [table.x + 12, table.y + 15]]);
    const erased = await pageModel(page, pageId);
    expect(erased.strokes).toHaveLength(2);
    const xs = erased.strokes.map((s: any) => s.points.filter((_: number, i: number) => i % 3 === 0));
    const [left, right] = xs[0][0] < xs[1][0] ? xs : [xs[1], xs[0]];
    expect(Math.max(...left)).toBeLessThan(350);
    expect(Math.min(...right)).toBeGreaterThan(350);
    expect(JSON.stringify(erased.objects.find((o: any) => o.type === 'table'))).toBe(tableBefore);

    await page.keyboard.press('Control+z');
    expect((await pageModel(page, pageId)).strokes).toHaveLength(1);
    await page.keyboard.press('Control+Shift+z');
    expect((await pageModel(page, pageId)).strokes).toHaveLength(2);

    await page.waitForTimeout(900); // autosave debounce
    await page.reload();
    await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
    expect((await pageModel(page, pageId)).strokes).toHaveLength(2);
    // The eraser mode preference persisted too
    expect(await page.evaluate(() => (window as any).__notebook.getState().tools.eraserMode)).toBe('stroke');
    expect(errors).toEqual([]);
  });

  test('object eraser removes whole strokes; highlighter included; a missed sweep changes nothing', async ({ page }) => {
    const { pageId, content, errors } = await openBlankPage(page);
    await tool(page, 'Pen (P)');
    await stroke(page, content, [[100, 300], [600, 300]]);
    await tool(page, 'Highlighter (H)');
    await stroke(page, content, [[100, 500], [600, 500]]);
    expect((await pageModel(page, pageId)).strokes).toHaveLength(2);

    await tool(page, 'Eraser (E)');
    await eraserMode(page, 'Object');
    await stroke(page, content, [[100, 700], [600, 700]]); // touches nothing
    expect((await pageModel(page, pageId)).strokes).toHaveLength(2);
    await stroke(page, content, [[580, 290], [585, 310]]); // the end of the pen line
    const after = (await pageModel(page, pageId)).strokes;
    expect(after).toHaveLength(1);
    expect(after[0].tool).toBe('highlighter');
    expect(after[0].points.length).toBeGreaterThan(15); // untouched, not shortened
    await stroke(page, content, [[300, 490], [300, 510]]);
    expect((await pageModel(page, pageId)).strokes).toHaveLength(0);
    await page.keyboard.press('Control+z');
    expect((await pageModel(page, pageId)).strokes).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  test('the eraser cursor matches the eraser size at different zoom levels', async ({ page }) => {
    const { content, pageId } = await openBlankPage(page);
    await tool(page, 'Eraser (E)');
    await page.getByRole('radiogroup', { name: 'Eraser size' }).getByRole('radio', { name: 'Eraser diameter 36' }).click();
    for (const z of [1, 1.5]) {
      await page.evaluate((zz) => { const s = (window as any).__notebook.getState(); const t = s.workspace.tabs.find((x: any) => x.id === s.workspace.activeTabId); (window as any).__notebook.updatePane(t.activePaneId, { zoom: zz }); }, z);
      await page.waitForTimeout(150);
      const box = (await content.boundingBox())!;
      await page.mouse.move(box.x + 200 * z, box.y + 200 * z);
      await page.mouse.move(box.x + 210 * z, box.y + 205 * z);
      const cursor = page.locator(`.page-frame[data-page-id="${pageId}"] .eraser-cursor`);
      await expect(cursor).toBeVisible();
      const cb = (await cursor.boundingBox())!;
      expect(Math.abs(cb.width - 36 * z)).toBeLessThan(2.5);
    }
  });
});
