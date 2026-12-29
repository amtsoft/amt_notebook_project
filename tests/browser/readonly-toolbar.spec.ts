/**
 * Hiding the editor toolbar, and read-only panes (0.6).
 *
 *  - The toolbar hides and comes back from the tab row; the chosen tool, colour
 *    and width stay active; essentials stay reachable; the preference survives
 *    a reload; page position and zoom don't move when the toolbar height changes.
 *  - Read-only is per pane (split views, and the same notebook in two panes);
 *    every way of changing the notebook from that pane is refused (ink,
 *    keyboard, clipboard, undo/redo, touch, objects, page operations) while
 *    reading, navigating, zooming and pinching keep working.
 *  - Locking during a text, table or ink edit saves typed text and abandons the
 *    unfinished stroke.
 */
import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';

test.use({ hasTouch: true });

const NB = 'nb_research';
type P = { x: number; y: number };

async function boot(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('./');
  await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
  await page.locator('.tab', { hasText: 'Research' }).first().click();
  await page.waitForTimeout(300);
  return errors;
}

const pane = (page: Page, i = 0) => page.locator('section.pane[data-pane-id]').nth(i);
const paneId = (page: Page, i = 0) => pane(page, i).getAttribute('data-pane-id') as Promise<string>;
const strokes = (page: Page) => page.evaluate((nb) => (window as any).__notebook.getState().notebooks[nb].pages.reduce((n: number, p: any) => n + p.strokes.length, 0), NB);
const nbPages = (page: Page) => page.evaluate((nb) => (window as any).__notebook.getState().notebooks[nb].pages, NB);
const paneState = (page: Page, id: string) =>
  page.evaluate((pid) => {
    const s = (window as any).__notebook.getState();
    for (const t of s.workspace.tabs) for (const p of t.panes) if (p.id === pid) return p;
    return null;
  }, id);
const tools = (page: Page) => page.evaluate(() => (window as any).__notebook.getState().tools);
const toolbar = (page: Page) => page.locator('.toolbar[aria-label="Editor tools"]');
const showToolbar = (page: Page) => page.locator('.tabbar').getByRole('button', { name: 'Show toolbar' });
const makeReadOnly = (page: Page, i = 0) => pane(page, i).getByRole('button', { name: 'Make this pane read-only' }).click();
const enableEditing = (page: Page, i = 0) => pane(page, i).getByRole('button', { name: 'Enable editing in this pane' }).click();

/** Draw a mouse stroke across the visible part of a pane. */
async function drawIn(page: Page, i = 0, dy = 0) {
  const b = (await pane(page, i).locator('.pane-scroller').boundingBox())!;
  const y = b.y + b.height * 0.45 + dy;
  await page.mouse.move(b.x + b.width * 0.3, y);
  await page.mouse.down();
  for (let k = 1; k <= 10; k++) await page.mouse.move(b.x + b.width * (0.3 + 0.03 * k), y + (k % 2 ? 6 : -6));
  await page.mouse.up();
}

const visiblePage = (page: Page, i = 0) =>
  pane(page, i).evaluate((p) => {
    const sc = p.querySelector('.pane-scroller')!;
    const r = sc.getBoundingClientRect();
    const y = r.top + 40;
    return [...p.querySelectorAll('.page-slot')].findIndex((f) => {
      const b = f.getBoundingClientRect();
      return b.top <= y && b.bottom > y;
    }) + 1;
  });

const touch = (cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', pts: (P & { id: number })[]) =>
  cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p) => ({ x: p.x, y: p.y, id: p.id, radiusX: 5, radiusY: 5, force: 1 })) });

async function center(l: Locator): Promise<P> {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/* ====================================================================== toolbar */

test.describe('hiding the toolbar', () => {
  test('hides and returns from the tab row; tools stay selected; essentials reachable; preference survives reload', async ({ page }) => {
    const errors = await boot(page);
    // Choose the highlighter, a colour and a width, then hide the toolbar
    await page.locator('.toolbar button[aria-label="Highlighter (H)"]').click();
    await page.locator('.toolbar .swatch').nth(2).click();
    await page.locator('.toolbar [aria-label^="Thickness"]').last().click();
    const chosen = await tools(page);
    const toolbarHeight = (await toolbar(page).boundingBox())!.height;
    const scrollerBefore = (await pane(page).locator('.pane-scroller').boundingBox())!.height;
    await toolbar(page).getByRole('button', { name: 'Hide toolbar' }).click();
    await expect(toolbar(page)).toHaveCount(0);
    await expect(showToolbar(page)).toBeVisible();
    // The notes gain the toolbar's height
    const scrollerAfter = (await pane(page).locator('.pane-scroller').boundingBox())!.height;
    expect(scrollerAfter - scrollerBefore).toBeGreaterThan(toolbarHeight - 2);
    // Drawing still works, with the tool, colour and width chosen before hiding
    const n = await strokes(page);
    await drawIn(page);
    expect(await strokes(page)).toBe(n + 1);
    const last = await page.evaluate((nb) => {
      const all = (window as any).__notebook.getState().notebooks[nb].pages.flatMap((p: any) => p.strokes);
      return all.sort((a: any, b: any) => a.createdAt - b.createdAt).pop();
    }, NB);
    expect(last).toMatchObject({ tool: 'highlighter', color: chosen.highlighterColor, width: chosen.highlighterWidth });
    // The compact menu: Undo works, sidebar toggles, Library opens
    await page.locator('.tabbar').getByRole('button', { name: 'More actions' }).click();
    await page.locator('.menu-item', { hasText: 'Undo' }).click();
    expect(await strokes(page)).toBe(n);
    const sidebarOpen = await page.evaluate(() => (window as any).__notebook.getState().sidebarOpen);
    await page.locator('.tabbar').getByRole('button', { name: 'More actions' }).click();
    await page.locator('.menu-item', { hasText: sidebarOpen ? 'Hide sidebar' : 'Show sidebar' }).click();
    expect(await page.evaluate(() => (window as any).__notebook.getState().sidebarOpen)).toBe(!sidebarOpen);
    // Search shows the toolbar again with the search box focused (Ctrl/⌘ K does the same)
    await page.locator('.tabbar').getByRole('button', { name: 'More actions' }).click();
    await page.locator('.menu-item', { hasText: 'Search' }).click();
    await expect(page.locator('#global-search')).toBeFocused();
    await page.keyboard.press('Escape');
    await toolbar(page).getByRole('button', { name: 'Hide toolbar' }).click();
    // Library from the menu, then back
    await page.locator('.tabbar').getByRole('button', { name: 'More actions' }).click();
    await page.locator('.menu-item', { hasText: 'Library' }).click();
    await expect(page.locator('.library')).toBeVisible();
    await page.getByRole('button', { name: 'Open Research' }).click();
    // Reload: still hidden; one tap shows it, tool settings unchanged; reload: visible
    await page.waitForTimeout(400);
    await page.reload();
    await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
    await expect(toolbar(page)).toHaveCount(0);
    await showToolbar(page).click();
    await expect(toolbar(page)).toBeVisible();
    await expect(page.locator('.toolbar button[aria-label="Highlighter (H)"]')).toHaveAttribute('aria-checked', 'true');
    const after = await tools(page);
    expect({ tool: after.tool, c: after.highlighterColor, w: after.highlighterWidth }).toEqual({ tool: 'highlighter', c: chosen.highlighterColor, w: chosen.highlighterWidth });
    await page.waitForTimeout(400);
    await page.reload();
    await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
    await expect(toolbar(page)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('changing the toolbar height keeps the page, position and zoom', async ({ page }) => {
    const errors = await boot(page);
    const id = await paneId(page);
    for (let i = 0; i < 3; i++) await pane(page).locator('.add-page-row button').click();
    await page.evaluate((pid) => (window as any).__notebook.updatePane(pid, { zoom: 1.5 }), id);
    await page.waitForTimeout(300);
    await pane(page).locator('.page-picker').click();
    await page.locator('.menu-item', { hasText: '3.' }).first().click();
    await pane(page).locator('.pane-scroller').evaluate((e) => e.scrollBy(0, 250));
    await page.waitForTimeout(500);
    const before = { top: await pane(page).locator('.pane-scroller').evaluate((e) => e.scrollTop), page: await visiblePage(page), state: await paneState(page, id) };
    await toolbar(page).getByRole('button', { name: 'Hide toolbar' }).click();
    await page.waitForTimeout(500);
    const hidden = { top: await pane(page).locator('.pane-scroller').evaluate((e) => e.scrollTop), page: await visiblePage(page), state: await paneState(page, id) };
    expect(hidden.top).toBe(before.top);
    expect(hidden.page).toBe(before.page);
    expect(hidden.state).toMatchObject({ zoom: 1.5, pageId: before.state.pageId });
    await showToolbar(page).click();
    await page.waitForTimeout(500);
    expect(await pane(page).locator('.pane-scroller').evaluate((e) => e.scrollTop)).toBe(before.top);
    expect(await paneState(page, id)).toMatchObject({ zoom: 1.5, pageId: before.state.pageId });
    // and after a reload with the toolbar hidden
    await toolbar(page).getByRole('button', { name: 'Hide toolbar' }).click();
    await page.waitForTimeout(400);
    await page.reload();
    await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
    await page.waitForTimeout(300);
    expect(await visiblePage(page)).toBe(before.page);
    expect((await paneState(page, id)).zoom).toBe(1.5);
    expect(errors).toEqual([]);
  });
});

/* ====================================================================== the four combinations */

test.describe('toolbar × read-only combinations', () => {
  for (const hidden of [false, true])
    for (const readOnly of [false, true]) {
      test(`toolbar ${hidden ? 'hidden' : 'visible'}, read-only ${readOnly ? 'on' : 'off'}`, async ({ page }) => {
        const errors = await boot(page);
        await page.locator('.toolbar button[aria-label="Pen (P)"]').click();
        if (hidden) await toolbar(page).getByRole('button', { name: 'Hide toolbar' }).click();
        if (readOnly) await makeReadOnly(page);
        // Indicator and controls
        if (readOnly) {
          await expect(pane(page).locator('.read-only-badge')).toContainText('Read-only');
          await expect(pane(page).getByRole('button', { name: 'Enable editing in this pane' })).toBeVisible();
          await expect(page.locator('.statusbar, .status-bar').first()).toContainText('Read-only');
        }
        if (!hidden) {
          const insertTable = toolbar(page).locator('button[title="Insert table"]');
          if (readOnly) await expect(insertTable).toBeDisabled();
          else await expect(insertTable).toBeEnabled();
          await expect(toolbar(page).getByRole('button', { name: 'Read-only (active pane)' })).toHaveAttribute('aria-pressed', String(readOnly));
        }
        // Ink
        const n = await strokes(page);
        await drawIn(page);
        expect(await strokes(page)).toBe(readOnly ? n : n + 1);
        // Navigation works in every combination
        const pages = await nbPages(page);
        await pane(page).getByRole('button', { name: 'Next page' }).click();
        await expect.poll(async () => (await paneState(page, await paneId(page))).pageId).toBe(pages[1].id);
        // Zoom (keyboard) works too
        const id = await paneId(page);
        const z = (await paneState(page, id)).zoom;
        await page.keyboard.press('ControlOrMeta+=');
        expect((await paneState(page, id)).zoom).toBeGreaterThan(z);
        // Read-only can be switched off from the pane header even with the toolbar hidden
        if (readOnly) {
          await enableEditing(page);
          await drawIn(page);
          expect(await strokes(page)).toBe(n + 1);
        }
        expect(errors).toEqual([]);
      });
    }
});

/* ====================================================================== independence */

test.describe('read-only per pane', () => {
  test('split view: one pane read-only, the other editable, also for the same notebook; undo follows the pane; state survives reload', async ({ page }) => {
    const errors = await boot(page);
    await page.locator('.toolbar button[aria-label="Pen (P)"]').click();
    // Second view of the same notebook
    await page.keyboard.press('ControlOrMeta+\\');
    await expect(page.locator('section.pane[data-pane-id]')).toHaveCount(2);
    const [left, right] = [await paneId(page, 0), await paneId(page, 1)];
    await makeReadOnly(page, 0);
    const n = await strokes(page);
    await drawIn(page, 0);
    expect(await strokes(page)).toBe(n); // refused in the read-only pane
    await drawIn(page, 1);
    expect(await strokes(page)).toBe(n + 1); // the editable view of the same notebook works…
    // …and the read-only view shows the new ink too (it is the same notebook)
    await expect.poll(() => pane(page, 0).locator('.ink-canvas').first().evaluate((c: HTMLCanvasElement) => c.width > 0)).toBe(true);
    // Undo from the read-only pane is refused; from the editable pane it works
    // Make the left (read-only) pane active
    await page.evaluate((id) => document.querySelector(`section.pane[data-pane-id="${id}"] .pane-scroller`)?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })), left);
    await expect.poll(async () => page.evaluate(() => { const s = (window as any).__notebook.getState(); return s.workspace.tabs.find((t: any) => t.id === s.workspace.activeTabId).activePaneId; })).toBe(left);
    await page.keyboard.press('ControlOrMeta+Z');
    expect(await strokes(page)).toBe(n + 1);
    await expect(page.locator('.toast')).toContainText('read-only');
    await page.evaluate((id) => document.querySelector(`section.pane[data-pane-id="${id}"] .pane-scroller`)?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })), right);
    await page.keyboard.press('ControlOrMeta+Z');
    expect(await strokes(page)).toBe(n);
    // Reload: each pane keeps its own mode
    await page.waitForTimeout(400);
    await page.reload();
    await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
    expect((await paneState(page, left)).locked).toBe(true);
    expect((await paneState(page, right)).locked).toBe(false);
    await expect(pane(page, 0).locator('.read-only-badge')).toBeVisible();
    await expect(pane(page, 1).locator('.read-only-badge')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

/* ====================================================================== bypasses */

test.describe('read-only blocks every kind of change', () => {
  test('keyboard, clipboard, undo/redo, touch, objects and page operations are refused; reading, copying text, pinch and navigation work', async ({ page }) => {
    const errors = await boot(page);
    const id = await paneId(page);
    // Content made before locking: a stroke, a text box and an image
    await page.locator('.toolbar button[aria-label="Pen (P)"]').click();
    await drawIn(page);
    await page.locator('.toolbar button[title="Insert text box"]').click();
    await page.keyboard.type('Reference text');
    await page.keyboard.press('Escape');
    const png = await page.evaluate(async () => {
      const c = new OffscreenCanvas(120, 80);
      const x = c.getContext('2d')!;
      x.fillStyle = '#4a90d9';
      x.fillRect(0, 0, 120, 80);
      const b = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
      let s = '';
      for (const v of b) s += String.fromCharCode(v);
      return btoa(s);
    });
    const pasteImage = () =>
      page.evaluate((b64) => {
        const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
        const dt = new DataTransfer();
        dt.items.add(new File([bytes], 'p.png', { type: 'image/png' }));
        document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      }, png);
    await pasteImage();
    await expect.poll(async () => (await nbPages(page)).flatMap((p: any) => p.objects).filter((o: any) => o.type === 'image').length).toBe(1);
    await page.keyboard.press('Escape');
    await page.locator('.toolbar button[aria-label="Select & navigate (V)"]').click();
    const snapshot = JSON.stringify(await nbPages(page));

    await makeReadOnly(page);
    const unchanged = async () => expect(JSON.stringify(await nbPages(page))).toBe(snapshot);

    // Undo / redo (keyboard and toolbar)
    await page.keyboard.press('ControlOrMeta+Z');
    await page.keyboard.press('ControlOrMeta+Shift+Z');
    await expect(toolbar(page).getByRole('button', { name: 'Undo (Ctrl+Z)' })).toBeDisabled();
    await unchanged();
    // Clipboard paste of an image file, and the toolbar's image controls
    await pasteImage();
    await page.waitForTimeout(300);
    await unchanged();
    await expect(toolbar(page).locator('button[title^="Insert image"]')).toBeDisabled();
    // Objects: the image cannot be selected, moved or deleted; the text cannot be edited
    const img = pane(page).locator('.page-frame .image-obj').first();
    const before = (await img.boundingBox())!;
    await page.mouse.move(before.x + 20, before.y + 20);
    await page.mouse.down();
    await page.mouse.move(before.x + 120, before.y + 90, { steps: 6 });
    await page.mouse.up();
    await expect(page.locator('[data-selected-image]')).toHaveCount(0);
    await page.keyboard.press('Delete');
    await unchanged();
    await expect(pane(page).locator('.text-obj textarea')).toHaveCount(0);
    // …but the text can still be selected and copied (non-mutating)
    const copied = await pane(page).locator('.text-static', { hasText: 'Reference text' }).evaluate((el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      const sel = getSelection()!;
      sel.removeAllRanges();
      sel.addRange(r);
      return sel.toString();
    });
    expect(copied).toContain('Reference text');
    // Pen, highlighter and both erasers (mouse)
    for (const t of ['Pen (P)', 'Highlighter (H)', 'Eraser (E)']) {
      await page.locator(`.toolbar button[aria-label="${t}"]`).click();
      await drawIn(page);
    }
    await page.getByRole('radiogroup', { name: 'Eraser mode' }).getByRole('radio', { name: 'Object' }).click();
    await drawIn(page);
    await unchanged();
    // Touch: a finger stroke with the pen tool is refused; a pinch still zooms; scrolling still works
    await page.locator('.toolbar button[aria-label="Pen (P)"]').click();
    const cdp = await page.context().newCDPSession(page);
    const c = await center(pane(page).locator('.pane-scroller'));
    await touch(cdp, 'touchStart', [{ ...c, id: 1 }]);
    for (let k = 1; k <= 8; k++) await touch(cdp, 'touchMove', [{ x: c.x + 15 * k, y: c.y + 4 * k, id: 1 }]);
    await touch(cdp, 'touchEnd', []);
    await unchanged();
    const z0 = (await paneState(page, id)).zoom;
    await touch(cdp, 'touchStart', [{ x: c.x - 40, y: c.y, id: 1 }]);
    await touch(cdp, 'touchStart', [{ x: c.x - 40, y: c.y, id: 1 }, { x: c.x + 40, y: c.y, id: 2 }]);
    for (let k = 1; k <= 8; k++) await touch(cdp, 'touchMove', [{ x: c.x - 40 - 8 * k, y: c.y, id: 1 }, { x: c.x + 40 + 8 * k, y: c.y, id: 2 }]);
    await touch(cdp, 'touchEnd', []);
    await expect.poll(async () => (await paneState(page, id)).zoom).toBeGreaterThan(z0);
    await unchanged();
    // Page operations: add-page button disabled, sidebar page menu items disabled, keyboard navigation still works
    await expect(pane(page).locator('.add-page-row button')).toBeDisabled();
    const thumbMenu = page.getByRole('button', { name: 'Options for page 1' });
    if (await thumbMenu.count()) {
      await thumbMenu.click();
      await expect(page.locator('.menu-item', { hasText: 'Delete page' })).toHaveAttribute('aria-disabled', 'true');
      await expect(page.locator('.menu-item', { hasText: 'Go to page' })).not.toHaveAttribute('aria-disabled', 'true');
      await page.keyboard.press('Escape');
    }
    await page.keyboard.press('PageDown');
    await expect.poll(async () => (await paneState(page, id)).pageId).toBe((await nbPages(page))[1].id);
    await unchanged();
    // Enabling editing again allows changes immediately
    await enableEditing(page);
    await drawIn(page);
    expect(JSON.stringify(await nbPages(page))).not.toBe(snapshot);
    expect(errors).toEqual([]);
  });
});

/* ====================================================================== switching during an edit */

test.describe('switching to read-only during an edit', () => {
  test('typed text box and table cell text are saved; an unfinished stroke is abandoned; saved ink stays', async ({ page }) => {
    const errors = await boot(page);
    // Text box being typed into, then the lock in the pane header is tapped
    await page.locator('.toolbar button[title="Insert text box"]').click();
    await page.keyboard.type('Typed before locking');
    await makeReadOnly(page);
    const texts = async () => (await nbPages(page)).flatMap((p: any) => p.objects).filter((o: any) => o.type === 'text').map((o: any) => o.text);
    expect(await texts()).toContain('Typed before locking');
    await enableEditing(page);
    // Table cell being edited
    await page.locator('.toolbar button[title="Insert table"]').click();
    await page.locator('.dialog button', { hasText: /^Insert / }).click();
    const table = pane(page).locator('.table-obj').last();
    await table.locator('[data-row="0"][data-col="0"]').click();
    await page.keyboard.type('cell text');
    await makeReadOnly(page);
    const cells = (await nbPages(page)).flatMap((p: any) => p.objects).filter((o: any) => o.type === 'table').flatMap((t: any) => t.cells.map((c: any) => c.text));
    expect(cells).toContain('cell text');
    await enableEditing(page);
    // An ink stroke in progress when L is pressed: nothing is added, saved ink is untouched
    await page.locator('.toolbar button[aria-label="Pen (P)"]').click();
    await drawIn(page, 0, 120);
    const saved = JSON.stringify((await nbPages(page)).map((p: any) => p.strokes));
    const b = (await pane(page).locator('.pane-scroller').boundingBox())!;
    await page.mouse.move(b.x + b.width * 0.3, b.y + b.height * 0.6);
    await page.mouse.down();
    for (let k = 1; k <= 5; k++) await page.mouse.move(b.x + b.width * (0.3 + 0.03 * k), b.y + b.height * 0.6 + k * 3);
    await page.keyboard.press('l');
    for (let k = 6; k <= 10; k++) await page.mouse.move(b.x + b.width * (0.3 + 0.03 * k), b.y + b.height * 0.6 + k * 3);
    await page.mouse.up();
    expect((await paneState(page, await paneId(page))).locked).toBe(true);
    expect(JSON.stringify((await nbPages(page)).map((p: any) => p.strokes))).toBe(saved);
    expect(errors).toEqual([]);
  });
});
