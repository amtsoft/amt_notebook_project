/**
 * Table cell input: real browser, real keyboard events. Runs against the dev
 * server (React Strict Mode) and the production build. Each test starts with a
 * fresh browser profile (seed notebooks) and a new 5×4 table on page 3 of
 * "Research".
 */
import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';

const NB = 'nb_research';

async function setup(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
  await page.locator('.tab', { hasText: 'Research' }).click();
  const pageId = await page.evaluate((nb) => (window as any).__notebook.getState().notebooks[nb].pages[2].id, NB);
  await page.locator('.tree-row', { hasText: 'Research' }).locator('.tree-toggle').click().catch(() => {});
  await page.evaluate((id) => document.querySelector(`.page-frame[data-page-id="${id}"]`)?.scrollIntoView(), pageId);
  await page.locator('[data-pane-id] .page-picker').first().click();
  await page.locator('.menu-item', { hasText: '3.' }).click();
  await page.locator('.toolbar button[title="Insert table"]').click();
  await page.locator('.dialog input[type=number]').nth(0).fill('5');
  await page.locator('.dialog input[type=number]').nth(1).fill('4');
  await page.locator('.dialog button', { hasText: 'Insert 5×4' }).click();
  const table = page.locator(`.page-frame[data-page-id="${pageId}"] .table-obj`).first();
  await expect(table).toBeVisible();
  // Leave the freshly inserted table's selection; tests click their own cells.
  await page.keyboard.press('Escape');
  return { table, pageId, errors };
}

const cell = (table: Locator, r: number, c: number) => table.locator(`[data-row="${r}"][data-col="${c}"]`);

/** Cell texts from the store, as { "r,c": text }. */
async function texts(page: Page, pageIndex = 2): Promise<Record<string, string>> {
  return page.evaluate(
    ([nb, pi]) => {
      const t = (window as any).__notebook.getState().notebooks[nb].pages[pi].objects.find((o: any) => o.type === 'table');
      return Object.fromEntries(t.cells.filter((c: any) => c.text).map((c: any) => [`${c.row},${c.col}`, c.text]));
    },
    [NB, pageIndex] as const,
  );
}

async function activeCell(table: Locator) {
  const el = table.locator('.tbl-cell.active');
  return `${await el.getAttribute('data-row')},${await el.getAttribute('data-col')}`;
}

const isEditing = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement)?.dataset?.cellInput === 'edit');

test.describe('table cell input', () => {
  test('A/B: select a cell and type; first character preserved', async ({ page }) => {
    const { table, errors } = await setup(page);
    await cell(table, 0, 0).click();
    await page.keyboard.type('hello');
    await page.keyboard.press('Enter');
    await page.keyboard.type('x'); // single character, committed immediately
    await page.keyboard.press('Tab');
    await page.keyboard.type('Wörter éà ñ');
    await page.keyboard.press('Enter');
    expect(await texts(page)).toEqual({ '0,0': 'hello', '1,0': 'x', '1,1': 'Wörter éà ñ' });
    expect(errors).toEqual([]);
  });

  test('typing letters that are tool shortcuts types them instead', async ({ page }) => {
    const { table } = await setup(page);
    await cell(table, 0, 0).click();
    await page.keyboard.type('phev');
    await page.keyboard.press('Enter');
    expect((await texts(page))['0,0']).toBe('phev');
    expect(await page.evaluate(() => (window as any).__notebook.getState().tools.tool)).toBe('select');
  });

  test('C: edit an existing value with F2, Enter-to-move, double-click', async ({ page }) => {
    const { table } = await setup(page);
    await cell(table, 0, 0).click();
    await page.keyboard.type('hello');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('F2');
    expect(await isEditing(page)).toBe(true);
    await page.keyboard.type(' world');
    await page.keyboard.press('Enter');
    expect((await texts(page))['0,0']).toBe('hello world');
    // In selected mode Enter moves; it does not open the editor.
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    expect(await activeCell(table)).toBe('1,0');
    expect(await isEditing(page)).toBe(false);
    await cell(table, 0, 0).dblclick();
    expect(await isEditing(page)).toBe(true);
    await page.keyboard.type('!');
    await page.keyboard.press('Tab');
    expect((await texts(page))['0,0']).toBe('hello world!');
  });

  test('D/E/F: Enter, Tab and Shift+Tab commit and move (wrapping rows)', async ({ page }) => {
    const { table } = await setup(page);
    await cell(table, 0, 0).click();
    for (const v of ['a1', 'b1', 'c1', 'd1']) {
      await page.keyboard.type(v);
      await page.keyboard.press('Tab');
    }
    expect(await activeCell(table)).toBe('1,0'); // wrapped
    await page.keyboard.type('a2');
    await page.keyboard.press('Shift+Tab');
    expect(await activeCell(table)).toBe('0,3'); // wrapped back
    await page.keyboard.press('Shift+Tab');
    expect(await activeCell(table)).toBe('0,2');
    await page.keyboard.press('Enter');
    expect(await activeCell(table)).toBe('1,2');
    await page.keyboard.press('Shift+Enter');
    expect(await activeCell(table)).toBe('0,2');
    expect(await texts(page)).toEqual({ '0,0': 'a1', '0,1': 'b1', '0,2': 'c1', '0,3': 'd1', '1,0': 'a2' });
    // Tab at the last cell stays there.
    await cell(table, 4, 3).click();
    await page.keyboard.press('Tab');
    expect(await activeCell(table)).toBe('4,3');
  });

  test('G: arrows move the selection without scrolling the pane; Shift+arrows extend', async ({ page }) => {
    const { table } = await setup(page);
    const scroller = page.locator('[data-pane-id] .pane-scroller').first();
    // Centre the table, then wait for any smooth scrolling to finish.
    await table.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    let prev = -1;
    await expect
      .poll(async () => {
        const now = await scroller.evaluate((e) => e.scrollTop);
        const settled = now === prev;
        prev = now;
        return settled;
      }, { intervals: [250] })
      .toBe(true);
    await cell(table, 2, 1).click();
    const before = await scroller.evaluate((e) => e.scrollTop);
    await page.keyboard.press('ArrowUp');
    expect(await activeCell(table)).toBe('1,1');
    await page.keyboard.press('ArrowRight');
    expect(await activeCell(table)).toBe('1,2');
    await page.keyboard.press('ArrowDown');
    expect(await activeCell(table)).toBe('2,2');
    await page.keyboard.press('ArrowLeft');
    expect(await activeCell(table)).toBe('2,1');
    expect(await scroller.evaluate((e) => e.scrollTop)).toBe(before);
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowDown');
    await expect(table.locator('.tbl-cell.in-range')).toHaveCount(4);
    // Moving to a cell outside the visible area scrolls just enough to show it.
    await scroller.evaluate((e, y) => (e.scrollTop = y + 400), before);
    await page.keyboard.press('ArrowDown');
    const box = (await table.locator('.tbl-cell.active').boundingBox())!;
    const view = (await scroller.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(view.y);
    expect(box.y + box.height).toBeLessThanOrEqual(view.y + view.height);
  });

  test('H: arrow keys move the caret while editing', async ({ page }) => {
    const { table } = await setup(page);
    await cell(table, 0, 0).click();
    await page.keyboard.type('abc');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.type('X');
    await page.keyboard.press('Shift+Enter'); // newline inside the cell
    await page.keyboard.type('line2');
    await page.keyboard.press('Enter');
    expect((await texts(page))['0,0']).toBe('aX\nline2bc');
  });

  test('I: Escape cancels and keeps the cell selected', async ({ page }) => {
    const { table } = await setup(page);
    await cell(table, 0, 0).click();
    await page.keyboard.type('keep');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('F2');
    await page.keyboard.type(' DISCARD');
    await page.keyboard.press('Escape');
    expect((await texts(page))['0,0']).toBe('keep');
    expect(await activeCell(table)).toBe('0,0');
    expect(await isEditing(page)).toBe(false);
    await page.keyboard.type('new'); // typing replaces after a cancel
    await page.keyboard.press('Escape');
    expect((await texts(page))['0,0']).toBe('keep');
  });

  test('J: clicking another cell (or outside the table) commits the edit', async ({ page, browserName }) => {
    void browserName;
    const { table } = await setup(page);
    await cell(table, 0, 0).click();
    await page.keyboard.type('first');
    await cell(table, 2, 2).click();
    expect(await activeCell(table)).toBe('2,2');
    await page.keyboard.type('second');
    await page.locator('.page-frame .paper').first().click({ position: { x: 20, y: 20 } });
    expect(await texts(page)).toEqual({ '0,0': 'first', '2,2': 'second' });
  });

  test('K: rapid typing across many cells', async ({ page }) => {
    const { table } = await setup(page);
    await cell(table, 0, 0).click();
    const expected: Record<string, string> = {};
    for (let i = 0; i < 20; i++) {
      const v = `v${i}-${'x'.repeat(i % 5)}`;
      await page.keyboard.type(v, { delay: 0 });
      await page.keyboard.press('Tab');
      expected[`${Math.floor(i / 4)},${i % 4}`] = v;
    }
    expect(await texts(page)).toEqual(expected);
    // Rapid repeated edits of the same cell
    for (let i = 0; i < 10; i++) {
      await cell(table, 0, 0).click();
      await page.keyboard.type(`r${i}`, { delay: 0 });
      await page.keyboard.press('Enter');
    }
    expect((await texts(page))['0,0']).toBe('r9');
  });

  test('L/M + success criteria: switch notebooks mid-edit, return, refresh', async ({ page }) => {
    const { table } = await setup(page);
    await cell(table, 0, 0).click();
    await page.keyboard.type('社交恐懼症');
    await page.keyboard.press('Tab');
    await page.keyboard.type('與人交流');
    await page.keyboard.press('Enter');
    await page.keyboard.type('學習計畫'); // not committed yet
    await page.locator('.tab', { hasText: 'Reading Notes' }).click(); // switch notebooks
    await page.locator('.tab', { hasText: 'Research' }).click(); // and back
    const want = { '0,0': '社交恐懼症', '0,1': '與人交流', '1,1': '學習計畫' };
    expect(await texts(page)).toEqual(want);
    await expect.poll(() => page.evaluate(() => (window as any).__notebook.getState().save.state)).toBe('saved');
    await page.reload();
    await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
    expect(await texts(page)).toEqual(want);
  });

  test('N: merged cells act as one cell during navigation', async ({ page }) => {
    const { table } = await setup(page);
    // Merge A1:B1 (horizontal) and A3:A4 (vertical) through the UI.
    await cell(table, 0, 0).click();
    await page.keyboard.press('Shift+ArrowRight');
    await page.locator('.table-bar button[aria-label="Merge selected cells"]').click();
    await cell(table, 2, 0).click();
    await page.keyboard.press('Shift+ArrowDown');
    await page.locator('.table-bar button[aria-label="Merge selected cells"]').click();
    await cell(table, 1, 1).click();
    await page.keyboard.press('ArrowUp');
    expect(await activeCell(table)).toBe('0,0'); // the merged A1:B1
    await page.keyboard.press('ArrowRight');
    expect(await activeCell(table)).toBe('0,2'); // skipped covered B1
    await page.keyboard.press('ArrowLeft');
    expect(await activeCell(table)).toBe('0,0');
    await page.keyboard.press('ArrowLeft');
    expect(await activeCell(table)).toBe('0,0'); // edge: stays
    await cell(table, 1, 0).click();
    await page.keyboard.press('ArrowDown');
    expect(await activeCell(table)).toBe('2,0');
    await page.keyboard.press('ArrowDown');
    expect(await activeCell(table)).toBe('4,0'); // skipped covered A4
    await page.keyboard.press('ArrowUp');
    expect(await activeCell(table)).toBe('2,0');
    await page.keyboard.type('merged');
    await page.keyboard.press('Tab');
    expect(await activeCell(table)).toBe('2,1');
    expect((await texts(page))['2,0']).toBe('merged');
    // Tab order visits the merged cell once
    await cell(table, 0, 0).click();
    await page.keyboard.press('Tab');
    expect(await activeCell(table)).toBe('0,2');
  });

  test('O: Chinese, Japanese and Korean IME composition', async ({ page, context }) => {
    const { table } = await setup(page);
    const cdp: CDPSession = await context.newCDPSession(page);
    const compose = async (pinyin: string, result: string) => {
      for (let i = 1; i <= pinyin.length; i++) {
        await cdp.send('Input.imeSetComposition', { text: pinyin.slice(0, i), selectionStart: i, selectionEnd: i });
      }
      // Enter while the candidate window is open selects the candidate; it must not commit the cell.
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
      await cdp.send('Input.insertText', { text: result });
    };
    await cell(table, 0, 0).click();
    await compose('shejiaokongjuzheng', '社交恐懼症'); // Traditional, typed into a *selected* cell
    expect(await isEditing(page)).toBe(true);
    expect(await activeCell(table)).toBe('0,0');
    await page.keyboard.press('Tab'); // composition completion followed by Tab
    await compose('xuexijihua', '学习计划'); // Simplified
    await page.keyboard.type(' plan'); // mixed Chinese + English
    await page.keyboard.press('Enter');
    await cell(table, 1, 0).click();
    await compose('nihongo', '日本語');
    await page.keyboard.press('Tab');
    await compose('hangug', '한국어');
    await cell(table, 3, 3).click(); // composition completion followed by clicking another cell
    await compose('yuren', '與人');
    await compose('jiaoliu', '交流'); // two compositions in one edit
    await page.keyboard.press('Enter');
    expect(await texts(page)).toEqual({ '0,0': '社交恐懼症', '0,1': '学习计划 plan', '1,0': '日本語', '1,1': '한국어', '3,3': '與人交流' });
  });

  test('paste Unicode text into a selected cell and inside the editor', async ({ page }) => {
    const { table } = await setup(page);
    await page.evaluate(() => navigator.clipboard.writeText('漢字 — émoji 📚'));
    await cell(table, 0, 0).click();
    await page.keyboard.press('ControlOrMeta+V');
    await page.keyboard.press('Enter');
    expect((await texts(page))['0,0']).toBe('漢字 — émoji 📚');
    // Copy a selected cell and paste it into another
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ControlOrMeta+C');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ControlOrMeta+V');
    await page.keyboard.press('Enter');
    expect((await texts(page))['0,1']).toBe('漢字 — émoji 📚');
  });

  test('P: undo and redo cell edits; Delete clears with undo', async ({ page }) => {
    const { table } = await setup(page);
    await cell(table, 0, 0).click();
    await page.keyboard.type('one');
    await page.keyboard.press('Enter');
    await page.keyboard.type('two');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ControlOrMeta+Z');
    expect(await texts(page)).toEqual({ '0,0': 'one' });
    await page.keyboard.press('ControlOrMeta+Z');
    expect(await texts(page)).toEqual({});
    await page.keyboard.press('ControlOrMeta+Shift+Z');
    expect(await texts(page)).toEqual({ '0,0': 'one' });
    // Ctrl+Z while typing is the textarea's own undo, not notebook undo
    await cell(table, 2, 2).click();
    await page.keyboard.type('abc');
    await page.keyboard.press('ControlOrMeta+Z');
    expect(await texts(page)).toEqual({ '0,0': 'one' });
    await page.keyboard.press('Escape');
    // Delete clears the selection and is undoable
    await cell(table, 0, 0).click();
    await page.keyboard.press('Delete');
    expect(await texts(page)).toEqual({});
    await page.keyboard.press('ControlOrMeta+Z');
    expect(await texts(page)).toEqual({ '0,0': 'one' });
  });

  test('Q: two panes showing the same table stay consistent', async ({ page }) => {
    const { pageId } = await setup(page);
    await page.locator('.pane-header').first().click();
    await page.keyboard.press('ControlOrMeta+Backslash');
    const panes = page.locator('[data-pane-id]');
    await expect(panes).toHaveCount(2);
    const right = panes.nth(1);
    await right.locator('.page-picker').click();
    await page.locator('.menu-item', { hasText: '3.' }).click();
    const leftTable = panes.nth(0).locator(`.page-frame[data-page-id="${pageId}"] .table-obj`);
    const rightTable = right.locator(`.page-frame[data-page-id="${pageId}"] .table-obj`);
    await cell(leftTable, 0, 0).click();
    await page.keyboard.type('left');
    await page.keyboard.press('Enter');
    await cell(rightTable, 0, 1).click();
    await page.keyboard.type('right');
    await page.keyboard.press('Enter');
    // Edit in the left pane while the right pane has an open editor on another cell
    await cell(rightTable, 2, 2).click();
    await page.keyboard.type('pending');
    await cell(leftTable, 3, 3).click(); // right editor commits on blur
    await page.keyboard.type('also');
    await page.keyboard.press('Enter');
    expect(await texts(page)).toEqual({ '0,0': 'left', '0,1': 'right', '2,2': 'pending', '3,3': 'also' });
    await expect(cell(rightTable, 0, 0)).toHaveText('left');
    await expect(cell(leftTable, 0, 1)).toHaveText('right');
    await expect(cell(leftTable, 2, 2)).toHaveText('pending');
  });

  test('R: autosave while another edit is in progress, then refresh', async ({ page }) => {
    const { table } = await setup(page);
    await cell(table, 0, 0).click();
    await page.keyboard.type('saved first');
    await page.keyboard.press('Enter');
    await page.keyboard.type('still typing');
    // Autosave runs (500 ms debounce) while the second cell is open; the editor must survive it.
    await expect.poll(() => page.evaluate(() => (window as any).__notebook.getState().save.state)).toBe('saved');
    expect(await isEditing(page)).toBe(true);
    await page.keyboard.type(' and done');
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => (window as any).__notebook.getState().save.state)).toBe('saved');
    await page.reload();
    await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
    expect(await texts(page)).toEqual({ '0,0': 'saved first', '1,0': 'still typing and done' });
  });

  test('table operations while editing keep the typed text and the new structure', async ({ page }) => {
    const { table } = await setup(page);
    await cell(table, 1, 1).click();
    await page.keyboard.type('typed');
    await page.locator('.table-bar button[aria-label="Insert row above"]').click();
    const t = await page.evaluate((nb) => (window as any).__notebook.getState().notebooks[nb].pages[2].objects.find((o: any) => o.type === 'table').rowHeights.length, NB);
    expect(t).toBe(6);
    expect(await texts(page)).toEqual({ '2,1': 'typed' });
  });

  test('read-only (reference) pane cannot edit tables', async ({ page }) => {
    const { table } = await setup(page);
    await page.locator('[data-pane-id] button[aria-label="Make this pane read-only"]').first().click();
    await cell(table, 0, 0).click();
    await page.keyboard.type('nope');
    await page.keyboard.press('Enter');
    expect(await texts(page)).toEqual({});
    await expect(table.locator('.cell-input')).toHaveCount(0);
  });
});
