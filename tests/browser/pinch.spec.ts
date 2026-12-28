/**
 * Two-finger pinch zoom, driven with real touch events through the Chrome
 * DevTools Protocol (Input.dispatchTouchEvent): zoom direction and limits,
 * midpoint anchoring, two-finger panning, cancellation, per-pane independence,
 * persistence, and no stray ink when a finger stroke turns into a pinch.
 * An Apple Pencil cannot be emulated here; see the manual checklist.
 */
import { expect, test, type CDPSession, type Page } from '@playwright/test';

test.use({ hasTouch: true });

type P = { x: number; y: number };

async function boot(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
  const cdp = await page.context().newCDPSession(page);
  return { errors, cdp };
}

const touch = (cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', pts: (P & { id: number })[]) =>
  cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p) => ({ x: p.x, y: p.y, id: p.id, radiusX: 5, radiusY: 5, force: 1 })) });

/**
 * Pinch around `c`: fingers start `d0` apart (horizontally) and end `d1` apart,
 * with the midpoint moving by `pan`. `end: 'cancel'` cancels instead of lifting.
 */
async function pinch(cdp: CDPSession, c: P, d0: number, d1: number, opts: { pan?: P; steps?: number; end?: 'lift' | 'cancel' } = {}) {
  const steps = opts.steps ?? 8;
  const pan = opts.pan ?? { x: 0, y: 0 };
  const at = (t: number) => {
    const d = d0 + (d1 - d0) * t;
    const m = { x: c.x + pan.x * t, y: c.y + pan.y * t };
    return [
      { x: m.x - d / 2, y: m.y, id: 1 },
      { x: m.x + d / 2, y: m.y, id: 2 },
    ];
  };
  await touch(cdp, 'touchStart', [at(0)[0]]);
  await touch(cdp, 'touchStart', at(0));
  for (let k = 1; k <= steps; k++) await touch(cdp, 'touchMove', at(k / steps));
  await touch(cdp, opts.end === 'cancel' ? 'touchCancel' : 'touchEnd', []);
}

const paneSel = (i: number) => `section.pane[data-pane-id] >> nth=${i}`;
const zoomOf = (page: Page, i = 0) =>
  page.evaluate((idx) => {
    const id = document.querySelectorAll('section.pane[data-pane-id]')[idx].getAttribute('data-pane-id');
    const s = (window as any).__notebook.getState();
    for (const t of s.workspace.tabs) for (const p of t.panes) if (p.id === id) return p.zoom as number;
    return 0;
  }, i);

/** The middle of a pane's scroller on screen. */
async function paneCenter(page: Page, i = 0): Promise<P> {
  const b = (await page.locator(paneSel(i)).locator('.pane-scroller').boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Which page and which page-unit point is under a screen point. */
const contentAt = (page: Page, p: P, i = 0) =>
  page.evaluate(
    ([x, y, idx]) => {
      const pane = document.querySelectorAll('section.pane[data-pane-id]')[idx];
      const id = pane.getAttribute('data-pane-id');
      const s = (window as any).__notebook.getState();
      let zoom = 1;
      for (const t of s.workspace.tabs) for (const q of t.panes) if (q.id === id) zoom = q.zoom;
      // The slot holding the point (label and gap included), measured from its page's top-left.
      for (const f of pane.querySelectorAll('.page-slot')) {
        const sr = f.getBoundingClientRect();
        if (y < sr.top || y >= sr.bottom) continue;
        const fr = (f.querySelector('.page-frame, .page-placeholder') as HTMLElement).getBoundingClientRect();
        return { page: [...f.parentElement!.children].indexOf(f), ux: (x - fr.left) / zoom, uy: (y - fr.top) / zoom };
      }
      return null;
    },
    [p.x, p.y, i] as const,
  );

async function openResearch(page: Page) {
  await page.locator('.tab', { hasText: 'Research' }).first().click();
  // Make sure the notebook is long enough to scroll in every direction.
  for (let k = 0; k < 2; k++) await page.locator(paneSel(0)).locator('.add-page-row button').click();
  await page.locator(paneSel(0)).locator('.pane-scroller').evaluate((e) => e.scrollTo(0, 600));
  await page.waitForTimeout(200);
}

test.describe('pinch zoom', () => {
  test('pinching out zooms in and in zooms out, about the fingers’ midpoint, within the limits', async ({ page }) => {
    const { errors, cdp } = await boot(page);
    await openResearch(page);
    const z0 = await zoomOf(page);
    const c = await paneCenter(page);
    const before = (await contentAt(page, c))!;
    await pinch(cdp, c, 120, 240);
    await expect.poll(() => zoomOf(page)).toBeCloseTo(Math.min(3, z0 * 2), 1);
    const after = (await contentAt(page, c))!;
    expect(after.page).toBe(before.page);
    expect(Math.abs(after.ux - before.ux)).toBeLessThan(3);
    expect(Math.abs(after.uy - before.uy)).toBeLessThan(3);
    await pinch(cdp, c, 240, 120);
    await expect.poll(() => zoomOf(page)).toBeCloseTo(z0, 1);
    const back = (await contentAt(page, c))!;
    expect(Math.abs(back.uy - before.uy)).toBeLessThan(4);
    // Limits
    await pinch(cdp, c, 40, 900);
    await expect.poll(() => zoomOf(page)).toBe(3);
    await pinch(cdp, c, 900, 20);
    await expect.poll(() => zoomOf(page)).toBe(0.25);
    // No transform is left behind on the page column
    expect(await page.locator(paneSel(0)).locator('.pages').evaluate((e) => (e as HTMLElement).style.transform)).toBe('');
    expect(errors).toEqual([]);
  });

  test('two-finger panning moves with the fingers; a cancelled pinch changes nothing; the zoom is saved', async ({ page }) => {
    const { errors, cdp } = await boot(page);
    await openResearch(page);
    const c = await paneCenter(page);
    const z0 = await zoomOf(page);
    // Same finger distance, midpoint moves up 120 px: content follows the fingers, zoom unchanged
    const before = (await contentAt(page, c))!;
    const moved = { x: c.x, y: c.y - 120 };
    await pinch(cdp, c, 150, 150, { pan: { x: 0, y: -120 } });
    expect(await zoomOf(page)).toBe(z0);
    const atNew = (await contentAt(page, moved))!;
    expect(atNew.page).toBe(before.page);
    expect(Math.abs(atNew.uy - before.uy)).toBeLessThan(3);
    // Cancelled mid-gesture: zoom and scroll stay as they were, no transform left
    const sc = page.locator(paneSel(0)).locator('.pane-scroller');
    const top = await sc.evaluate((e) => e.scrollTop);
    await pinch(cdp, c, 100, 260, { end: 'cancel' });
    expect(await zoomOf(page)).toBe(z0);
    expect(await sc.evaluate((e) => e.scrollTop)).toBe(top);
    expect(await page.locator(paneSel(0)).locator('.pages').evaluate((e) => (e as HTMLElement).style.transform)).toBe('');
    // Zoom by pinching, then reload: the zoom and the place are kept
    await pinch(cdp, c, 100, 160);
    const z1 = await zoomOf(page);
    expect(z1).toBeGreaterThan(z0);
    const spot = (await contentAt(page, c))!;
    await page.reload();
    await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
    await page.waitForTimeout(300);
    expect(await zoomOf(page)).toBe(z1);
    const again = (await contentAt(page, c))!;
    expect(again.page).toBe(spot.page);
    expect(Math.abs(again.uy - spot.uy)).toBeLessThan(4);
    expect(errors).toEqual([]);
  });

  test('in split view each pane zooms on its own, and only from pinches that start in it', async ({ page }) => {
    const { errors, cdp } = await boot(page);
    await page.locator('.tab', { hasText: 'Reading Notes' }).first().click();
    await expect(page.locator('section.pane[data-pane-id]')).toHaveCount(2);
    const [l0, r0] = [await zoomOf(page, 0), await zoomOf(page, 1)];
    await pinch(cdp, await paneCenter(page, 0), 100, 180);
    await expect.poll(() => zoomOf(page, 0)).toBeGreaterThan(l0);
    expect(await zoomOf(page, 1)).toBe(r0);
    await pinch(cdp, await paneCenter(page, 1), 200, 120);
    await expect.poll(() => zoomOf(page, 1)).toBeLessThan(r0);
    const l1 = await zoomOf(page, 0);
    expect(l1).toBeGreaterThan(l0);
    expect(errors).toEqual([]);
  });

  test('a finger stroke that becomes a pinch leaves no ink; pen and Ctrl+wheel zoom work as before', async ({ page }) => {
    const { errors, cdp } = await boot(page);
    await openResearch(page);
    const strokes = () => page.evaluate(() => (window as any).__notebook.getState().notebooks.nb_research.pages.reduce((n: number, p: any) => n + p.strokes.length, 0));
    const n0 = await strokes();
    await page.locator('.toolbar button[aria-label="Pen (P)"]').click();
    const c = await paneCenter(page);
    // One finger starts drawing…
    await touch(cdp, 'touchStart', [{ ...c, id: 1 }]);
    for (let k = 1; k <= 6; k++) await touch(cdp, 'touchMove', [{ x: c.x + k * 10, y: c.y + k * 4, id: 1 }]);
    // …then a second finger lands: it is a pinch, not a stroke
    const f1 = { x: c.x + 60, y: c.y + 24, id: 1 };
    await touch(cdp, 'touchStart', [f1, { x: c.x + 200, y: c.y + 24, id: 2 }]);
    for (let k = 1; k <= 6; k++) await touch(cdp, 'touchMove', [{ ...f1, x: f1.x - k * 10 }, { x: c.x + 200 + k * 10, y: c.y + 24, id: 2 }]);
    await touch(cdp, 'touchEnd', []);
    await page.waitForTimeout(150);
    expect(await strokes()).toBe(n0);
    // The mouse/pen path still draws one stroke
    const b = (await page.locator(paneSel(0)).locator('.pane-scroller').boundingBox())!;
    await page.mouse.move(b.x + 200, b.y + 200);
    await page.mouse.down();
    for (let k = 1; k <= 10; k++) await page.mouse.move(b.x + 200 + k * 12, b.y + 200 + k * 3);
    await page.mouse.up();
    expect(await strokes()).toBe(n0 + 1);
    // Ctrl + wheel still zooms the pane
    const z = await zoomOf(page);
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -200);
    await page.keyboard.up('Control');
    await expect.poll(() => zoomOf(page)).toBeGreaterThan(z);
    expect(errors).toEqual([]);
  });
});
