/**
 * Table cell alignment, checked in a real browser by measuring where the text
 * is drawn. Runs against the dev server (Strict Mode) and the production build.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';

const NB = 'nb_research';

async function setup(page: Page, rows = 4, cols = 3) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
  await page.locator('.tab', { hasText: 'Research' }).click();
  await page.locator('[data-pane-id] .page-picker').first().click();
  await page.locator('.menu-item', { hasText: '3.' }).click();
  await page.locator('.toolbar button[title="Insert table"]').click();
  await page.locator('.dialog input[type=number]').nth(0).fill(String(rows));
  await page.locator('.dialog input[type=number]').nth(1).fill(String(cols));
  await page.locator('.dialog button', { hasText: `Insert ${rows}×${cols}` }).click();
  const pageId = await page.evaluate((nb) => (window as any).__notebook.getState().notebooks[nb].pages[2].id, NB);
  const table = page.locator(`.page-frame[data-page-id="${pageId}"] .table-obj`).first();
  await expect(table).toBeVisible();
  await page.keyboard.press('Escape');
  await table.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  return { table, errors };
}

const cell = (table: Locator, r: number, c: number) => table.locator(`[data-row="${r}"][data-col="${c}"]`);
const tableModel = (page: Page) =>
  page.evaluate((nb) => (window as any).__notebook.getState().notebooks[nb].pages[2].objects.find((o: any) => o.type === 'table'), NB);
const zoom = (page: Page) => page.evaluate(() => { const s = (window as any).__notebook.getState(); const t = s.workspace.tabs.find((x: any) => x.id === s.workspace.activeTabId); return t.panes.find((p: any) => p.id === t.activePaneId).zoom; });

/** Make row 1 tall (120) and column 1 wide (300) through the app's own table action. */
async function enlarge(page: Page) {
  await page.evaluate((nb) => {
    const s = (window as any).__notebook.getState();
    const pg = s.notebooks[nb].pages[2];
    const t = pg.objects.find((o: any) => o.type === 'table');
    (window as any).__notebook.editTable(nb, pg.id, t.id, (cur: any) => ({ ...cur, rowHeights: cur.rowHeights.map((h: number, i: number) => (i === 1 ? 120 : h)), colWidths: cur.colWidths.map((w: number, i: number) => (i === 1 ? 300 : w)) }), 'Resize');
  }, NB);
}

/** Gaps (in page units) between the cell's content box and the drawn text lines. */
async function gaps(cellLoc: Locator, z: number) {
  return cellLoc.evaluate((el, zz) => {
    const text = el.querySelector('.cell-text')!;
    const range = document.createRange();
    range.selectNodeContents(text);
    // Line fragments; ignore the sliver browsers report for a space at a wrap point.
    const lines = [...range.getClientRects()].filter((r) => r.width > 6 * zz);
    // Vertical position is measured on line boxes (the text block), not glyph boxes,
    // which differ between Latin and CJK fonts.
    const block = text.getBoundingClientRect();
    const c = el.getBoundingClientRect();
    // content box: padding 5/7, 1px border on right and bottom
    const box = { left: c.left + 7 * zz, right: c.right - (7 + 1) * zz, top: c.top + 5 * zz, bottom: c.bottom - (5 + 1) * zz };
    const top = block.top;
    const bottom = block.bottom;
    return {
      lines: lines.map((l) => ({ left: (l.left - box.left) / zz, right: (box.right - l.right) / zz })),
      top: (top - box.top) / zz,
      bottom: (box.bottom - bottom) / zz,
    };
  }, z);
}

const bar = (page: Page) => page.locator('.table-bar');
const btn = (page: Page, name: string) => bar(page).getByRole('button', { name, exact: true });

test.describe('table cell alignment', () => {
  test('all nine combinations place the text correctly at two zoom levels', async ({ page }) => {
    const { table, errors } = await setup(page);
    await enlarge(page);
    await cell(table, 1, 1).click();
    await page.keyboard.type('Ab 學');
    await page.keyboard.press('Enter');
    for (const z of [1, 1.5]) {
      await page.evaluate((zz) => {
        const s = (window as any).__notebook.getState();
        const t = s.workspace.tabs.find((x: any) => x.id === s.workspace.activeTabId);
        (window as any).__notebook.updatePane(t.activePaneId, { zoom: zz });
      }, z);
      await table.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'center' }));
      expect(await zoom(page)).toBe(z);
      for (const [h, hName] of [['left', 'Align left'], ['center', 'Align centre'], ['right', 'Align right']] as const) {
        for (const [v, vName] of [['top', 'Align top'], ['middle', 'Align middle'], ['bottom', 'Align bottom']] as const) {
          await cell(table, 1, 1).click();
          await btn(page, hName).click();
          await btn(page, vName).click();
          await expect(btn(page, hName)).toHaveAttribute('aria-pressed', 'true');
          await expect(btn(page, vName)).toHaveAttribute('aria-pressed', 'true');
          const g = await gaps(cell(table, 1, 1), z);
          const l = g.lines[0];
          const tol = 1.5;
          if (h === 'left') expect(l.left).toBeLessThan(tol);
          if (h === 'right') expect(l.right).toBeLessThan(tol);
          if (h === 'center') expect(Math.abs(l.left - l.right)).toBeLessThan(tol * 2);
          if (v === 'top') expect(g.top).toBeLessThan(tol);
          if (v === 'bottom') expect(g.bottom).toBeLessThan(tol);
          if (v === 'middle') expect(Math.abs(g.top - g.bottom)).toBeLessThan(tol * 2);
          // the cell is genuinely larger than the text, so these are real tests
          expect(g.top + g.bottom).toBeGreaterThan(40);
          expect(l.left + l.right).toBeGreaterThan(100);
        }
      }
    }
    const t = await tableModel(page);
    const c = t.cells.find((x: any) => x.row === 1 && x.col === 1);
    expect([c.align, c.valign]).toEqual(['right', 'bottom']);
    expect(errors).toEqual([]);
  });

  test('wrapped and multiline text: every line is aligned; merged cells align across their area', async ({ page }) => {
    const { table } = await setup(page);
    await enlarge(page);
    await cell(table, 1, 1).click();
    await page.keyboard.type('A long sentence that has to wrap across several lines in this cell');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('社交恐懼症');
    await page.keyboard.press('Enter');
    await cell(table, 1, 1).click();
    await btn(page, 'Align centre').click();
    await btn(page, 'Align middle').click();
    const g = await gaps(cell(table, 1, 1), 1);
    expect(g.lines.length).toBeGreaterThanOrEqual(3);
    for (const l of g.lines) expect(Math.abs(l.left - l.right)).toBeLessThan(3);
    expect(Math.abs(g.top - g.bottom)).toBeLessThan(3);
    // merged: 3 columns × 2 rows
    await cell(table, 2, 0).click();
    await page.keyboard.type('merged');
    await page.keyboard.press('Enter');
    await cell(table, 2, 0).click();
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    await bar(page).getByRole('button', { name: 'Merge selected cells' }).click();
    await btn(page, 'Align right').click();
    await btn(page, 'Align bottom').click();
    const m = await gaps(cell(table, 2, 0), 1);
    expect(m.lines[0].right).toBeLessThan(1.5);
    expect(m.bottom).toBeLessThan(1.5);
    // split copies the alignment to every piece
    await bar(page).getByRole('button', { name: 'Split merged cells' }).click();
    const t = await tableModel(page);
    const pieces = t.cells.filter((c: any) => c.row >= 2 && c.row <= 3);
    expect(pieces.every((c: any) => c.align === 'right' && c.valign === 'bottom')).toBe(true);
  });

  test('range, whole table and mixed state affect only the intended cells', async ({ page }) => {
    const { table } = await setup(page);
    await cell(table, 0, 0).click();
    await page.keyboard.press('Shift+ArrowRight');
    await btn(page, 'Align centre').click();
    let t = await tableModel(page);
    expect(t.cells.filter((c: any) => c.align === 'center').map((c: any) => `${c.row},${c.col}`).sort()).toEqual(['0,0', '0,1']);
    // Range covering centred and default cells shows a mixed state
    await cell(table, 0, 1).click();
    await page.keyboard.press('Shift+ArrowRight');
    await expect(btn(page, 'Align centre (some selected cells)')).toHaveAttribute('aria-pressed', 'mixed');
    await expect(btn(page, 'Align left (some selected cells)')).toHaveAttribute('aria-pressed', 'mixed');
    await expect(bar(page).locator('.mixed-note')).toBeVisible();
    await expect(btn(page, 'Align top')).toHaveAttribute('aria-pressed', 'true');
    // Whole table with Ctrl/⌘+A
    await page.keyboard.press('ControlOrMeta+A');
    await btn(page, 'Align middle').click();
    t = await tableModel(page);
    expect(t.cells.every((c: any) => c.valign === 'middle')).toBe(true);
    expect(t.cells.filter((c: any) => c.align === 'center')).toHaveLength(2); // horizontal untouched
  });

  test('editor shows text exactly where the committed text sits', async ({ page }) => {
    const { table } = await setup(page);
    await enlarge(page);
    await cell(table, 1, 1).click();
    await page.keyboard.type('學習計畫 study plan, a fairly long entry that wraps');
    await page.keyboard.press('Enter');
    for (const [h, v] of [['Align centre', 'Align middle'], ['Align right', 'Align bottom'], ['Align left', 'Align top']] as const) {
      await cell(table, 1, 1).click();
      await btn(page, h).click();
      await btn(page, v).click();
      const committed = await cell(table, 1, 1).evaluate((el) => {
        const block = el.querySelector('.cell-text')!.getBoundingClientRect();
        return { top: block.top, align: getComputedStyle(el.querySelector('.cell-text')!).textAlign, width: (el as HTMLElement).clientWidth - 14 };
      });
      await page.keyboard.press('F2');
      const editor = await table.locator('textarea.cell-input.editing').evaluate((el: HTMLTextAreaElement) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        const scale = r.height / el.offsetHeight; // pane zoom (CSS px are in page units)
        return { top: r.top + parseFloat(cs.paddingTop) * scale, align: cs.textAlign, width: el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) };
      });
      expect(editor.align === 'start' ? 'left' : editor.align).toBe(committed.align === 'start' ? 'left' : committed.align);
      expect(Math.abs(editor.width - committed.width)).toBeLessThan(1);
      // first line box top vs editor content top (line box includes half-leading on both)
      expect(Math.abs(editor.top - committed.top)).toBeLessThan(1);
      await page.keyboard.press('Escape');
    }
  });

  test('changing alignment while typing keeps the text', async ({ page }) => {
    const { table } = await setup(page);
    await cell(table, 0, 0).click();
    await page.keyboard.type('still typing');
    await btn(page, 'Align right').click();
    const t = await tableModel(page);
    const c = t.cells.find((x: any) => x.row === 0 && x.col === 0);
    expect([c.text, c.align]).toEqual(['still typing', 'right']);
  });

  test('keyboard editing, IME and navigation still work after alignment', async ({ page, context }) => {
    const { table } = await setup(page);
    await cell(table, 0, 0).click();
    await page.keyboard.press('ControlOrMeta+A');
    await btn(page, 'Align centre').click();
    await btn(page, 'Align middle').click();
    await cell(table, 0, 0).click();
    await page.keyboard.type('one');
    await page.keyboard.press('Tab');
    await page.keyboard.type('two');
    await page.keyboard.press('Enter');
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: 'xuexi', selectionStart: 5, selectionEnd: 5 });
    await cdp.send('Input.insertText', { text: '學習' });
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('F2');
    await page.keyboard.type('!');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(table.locator('.tbl-cell.active')).toHaveAttribute('data-row', '0');
    const t = await tableModel(page);
    const txt = Object.fromEntries(t.cells.filter((c: any) => c.text).map((c: any) => [`${c.row},${c.col}`, c.text]));
    expect(txt).toEqual({ '0,0': 'one', '0,1': 'two', '1,1': '學習', '1,0': '!' });
    expect(t.cells.every((c: any) => c.align === 'center' && c.valign === 'middle')).toBe(true);
  });

  test('undo/redo, tab switch, refresh and older data', async ({ page }) => {
    const { table } = await setup(page);
    // older data: seed tables have no alignment and render left/top
    const seedAlign = await page.evaluate(() => [...document.querySelectorAll('.tbl-cell')].slice(0, 5).map((e) => [(e as HTMLElement).dataset.align, (e as HTMLElement).dataset.valign]));
    expect(seedAlign.every(([a, v]) => a === 'left' && v === 'top')).toBe(true);
    await cell(table, 0, 0).click();
    await page.keyboard.type('x');
    await page.keyboard.press('Enter');
    await cell(table, 0, 0).click();
    await btn(page, 'Align right').click();
    await btn(page, 'Align bottom').click();
    const get = async () => {
      const t = await tableModel(page);
      const c = t.cells.find((x: any) => x.row === 0 && x.col === 0);
      return [c.align ?? 'left', c.valign ?? 'top'];
    };
    expect(await get()).toEqual(['right', 'bottom']);
    await page.keyboard.press('ControlOrMeta+Z');
    expect(await get()).toEqual(['right', 'top']);
    await page.keyboard.press('ControlOrMeta+Z');
    expect(await get()).toEqual(['left', 'top']);
    await page.keyboard.press('ControlOrMeta+Shift+Z');
    await page.keyboard.press('ControlOrMeta+Shift+Z');
    expect(await get()).toEqual(['right', 'bottom']);
    await page.locator('.tab', { hasText: 'Reading Notes' }).click();
    await page.locator('.tab', { hasText: 'Research' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__notebook.getState().save.state)).toBe('saved');
    await page.reload();
    await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
    expect(await get()).toEqual(['right', 'bottom']);
    const pageId = await page.evaluate((nb) => (window as any).__notebook.getState().notebooks[nb].pages[2].id, NB);
    const c00 = page.locator(`.page-frame[data-page-id="${pageId}"] [data-row="0"][data-col="0"]`);
    await expect(c00).toHaveAttribute('data-align', 'right');
    await expect(c00).toHaveAttribute('data-valign', 'bottom');
  });

  test('alignment never moves ink', async ({ page }) => {
    const { table } = await setup(page);
    await cell(table, 0, 0).click();
    await page.keyboard.type('text under ink');
    await page.keyboard.press('Enter');
    await page.locator('.toolbar [aria-label="Pen (P)"]').click();
    const b = (await table.boundingBox())!;
    await page.mouse.move(b.x + 10, b.y + 10);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width - 10, b.y + b.height - 10, { steps: 10 });
    await page.mouse.up();
    const ink = () => page.evaluate((nb) => JSON.stringify((window as any).__notebook.getState().notebooks[nb].pages[2].strokes), NB);
    const before = await ink();
    expect(JSON.parse(before).length).toBe(1);
    await page.locator('.toolbar [aria-label="Select & navigate (V)"]').click();
    await cell(table, 0, 0).click();
    await page.keyboard.press('ControlOrMeta+A');
    await btn(page, 'Align centre').click();
    await btn(page, 'Align bottom').click();
    expect(await ink()).toBe(before);
  });
});
