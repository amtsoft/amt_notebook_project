/**
 * Image objects in a real browser (dev server with Strict Mode, and the
 * production build): import, paste, move, resize, rotate, crop, stacking order,
 * duplicate, cut/copy/paste across pages, undo/redo, persistence, backups,
 * split view, and ink/eraser independence.
 *
 * Test images are drawn in the page with OffscreenCanvas and encoded by the
 * browser itself, so real JPEG, PNG (with transparency) and WebP files are used.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';

const NB = 'nb_research';

// Node Buffer at runtime (no @types/node in this project).
type FilePayload = { name: string; mimeType: string; buffer: any };

/** Encode a test picture in the browser and hand it back as a file for the file chooser. */
async function makeImage(page: Page, w: number, h: number, type: 'image/jpeg' | 'image/png' | 'image/webp', name: string, alpha = false): Promise<FilePayload> {
  const b64: string = await page.evaluate(
    async ([w, h, type, alpha]) => {
      const c = new OffscreenCanvas(w, h);
      const x = c.getContext('2d')!;
      if (!alpha) {
        const g = x.createLinearGradient(0, 0, w, h);
        g.addColorStop(0, '#f6b26b');
        g.addColorStop(1, '#6fa8dc');
        x.fillStyle = g;
        x.fillRect(0, 0, w, h);
      }
      x.fillStyle = '#c0392b';
      x.beginPath();
      x.arc(w / 2, h / 2, Math.min(w, h) / 3, 0, Math.PI * 2);
      x.fill();
      const blob = await c.convertToBlob({ type, quality: 0.9 });
      const buf = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return btoa(s);
    },
    [w, h, type, alpha] as const,
  );
  return { name, mimeType: type, buffer: (globalThis as any).Buffer.from(b64, "base64") };
}

const raw = (name: string, bytes: number[] | string, mimeType = 'application/octet-stream'): FilePayload => ({
  name,
  mimeType,
  buffer: (globalThis as any).Buffer.from(typeof bytes === 'string' ? bytes : Uint8Array.from(bytes)),
});

async function setup(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
  await page.locator('.tab', { hasText: 'Research' }).click();
  // Two fresh pages: images go on the first, the second receives pastes.
  const addPage = async () => {
    const before = await currentPageId(page);
    const n = await page.evaluate((nb) => (window as any).__notebook.getState().notebooks[nb].pages.length, NB);
    await page.locator('.toolbar button[title="Add page after current"]').click();
    await expect.poll(() => page.evaluate((nb) => (window as any).__notebook.getState().notebooks[nb].pages.length, NB)).toBe(n + 1);
    await expect.poll(() => currentPageId(page)).not.toBe(before);
    return currentPageId(page);
  };
  const p2 = await addPage();
  const p3 = await addPage();
  expect(p3).not.toBe(p2);
  await goToPage(page, p2);
  return { p2, p3, errors };
}

const currentPageId = (page: Page): Promise<string> =>
  page.evaluate(() => { const s = (window as any).__notebook.getState(); const t = s.workspace.tabs.find((x: any) => x.id === s.workspace.activeTabId); return t.panes.find((p: any) => p.id === t.activePaneId).pageId; });

async function goToPage(page: Page, pageId: string) {
  const idx: number = await page.evaluate(([nb, id]) => (window as any).__notebook.getState().notebooks[nb].pages.findIndex((p: any) => p.id === id), [NB, pageId] as const);
  await page.locator('[data-pane-id] .page-picker').first().click();
  await page.locator('.menu-item', { hasText: `${idx + 1}.` }).first().click();
  await expect.poll(() => currentPageId(page)).toBe(pageId);
  const content = pageContent(page, pageId);
  await content.evaluate((e) => e.scrollIntoView({ block: 'start' }));
  await settle(content);
}

const pageContent = (page: Page, pageId: string) => page.locator(`.page-frame[data-page-id="${pageId}"] .page-content`);
const pageModel = (page: Page, pageId: string) => page.evaluate(([nb, id]) => (window as any).__notebook.getState().notebooks[nb].pages.find((p: any) => p.id === id), [NB, pageId] as const);
const images = async (page: Page, pageId: string) => (await pageModel(page, pageId)).objects.filter((o: any) => o.type === 'image');
const imageEl = (page: Page, pageId: string, id: string) => page.locator(`.page-frame[data-page-id="${pageId}"] [data-object-id="${id}"]`);
const zoomOf = (page: Page): Promise<number> =>
  page.evaluate(() => { const s = (window as any).__notebook.getState(); const t = s.workspace.tabs.find((x: any) => x.id === s.workspace.activeTabId); return t.panes.find((p: any) => p.id === t.activePaneId).zoom; });
const toast = (page: Page) => page.locator('.toast');

async function settle(l: Locator) {
  let last = '';
  for (let i = 0; i < 40; i++) {
    const b = JSON.stringify(await l.boundingBox());
    if (b === last) return;
    last = b;
    await l.page().waitForTimeout(80);
  }
}

async function insertFiles(page: Page, files: FilePayload[]) {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.toolbar button[title^="Insert image"]').click();
  await (await chooser).setFiles(files);
}

/** Drag by (dx, dy) page units from the centre of an element. */
async function dragBy(page: Page, el: Locator, dx: number, dy: number, opts: { shift?: boolean; steps?: number } = {}) {
  const b = (await el.boundingBox())!;
  const z = await zoomOf(page);
  const sx = b.x + b.width / 2, sy = b.y + b.height / 2;
  if (opts.shift) await page.keyboard.down('Shift');
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  const n = opts.steps ?? 12;
  for (let k = 1; k <= n; k++) await page.mouse.move(sx + (dx * z * k) / n, sy + (dy * z * k) / n);
  await page.mouse.up();
  if (opts.shift) await page.keyboard.up('Shift');
}

/** The rotated bounding box of an image model. */
function aabb(o: any) {
  const a = (o.rotation * Math.PI) / 180;
  const w = o.width * Math.abs(Math.cos(a)) + o.height * Math.abs(Math.sin(a));
  const h = o.width * Math.abs(Math.sin(a)) + o.height * Math.abs(Math.cos(a));
  return { x: o.x + o.width / 2 - w / 2, y: o.y + o.height / 2 - h / 2, w, h };
}

async function select(page: Page, pageId: string, id: string) {
  // Near the top-left corner: clear of the corner handle, and of copies placed 16 units down and right.
  await imageEl(page, pageId, id).click({ position: { x: 10, y: 10 } });
  await expect(page.locator(`[data-selected-image="${id}"]`)).toBeVisible();
}
const toolbarButton = (page: Page, label: string) => page.locator('.img-toolbar').getByRole('button', { name: label });

/** The image is drawn: its <img> has decoded pixels. */
const rendered = (page: Page, pageId: string, id: string) =>
  imageEl(page, pageId, id).locator('img').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0).catch(() => false);

test.describe('images', () => {
  test('imports JPEG, transparent PNG and WebP; keeps aspect ratio, fits oversized images; several on one page', async ({ page }) => {
    const { p2, errors } = await setup(page);
    const jpg = await makeImage(page, 3200, 2000, 'image/jpeg', 'photo.jpg'); // larger than the page
    const pngA = await makeImage(page, 240, 160, 'image/png', 'logo.png', true); // transparent, small
    const webp = await makeImage(page, 600, 900, 'image/webp', 'scan.webp');
    await insertFiles(page, [jpg, pngA, webp]);
    await expect.poll(async () => (await images(page, p2)).length).toBe(3);
    const [a, b, c] = await images(page, p2);
    const pageW = await pageContent(page, p2).evaluate((e) => (e as HTMLElement).offsetWidth);
    // Oversized: fitted inside the page margins, aspect kept
    expect(a.width).toBeLessThanOrEqual(pageW - 96 + 0.01);
    expect(Math.abs(a.width / a.height - 1.6)).toBeLessThan(0.01);
    expect([a.sourceWidth, a.sourceHeight]).toEqual([3200, 2000]);
    // Small: actual size
    expect([b.width, b.height]).toEqual([240, 160]);
    expect(Math.abs(c.width / c.height - 600 / 900)).toBeLessThan(0.01);
    // Not stacked exactly on top of each other
    expect(new Set([a, b, c].map((o) => `${o.x},${o.y}`)).size).toBe(3);
    // All three render; the PNG kept its transparency (stored byte-for-byte as PNG)
    for (const o of [a, b, c]) await expect.poll(() => rendered(page, p2, o.id)).toBe(true);
    const stored = await page.evaluate(async (id) => {
      const db: IDBDatabase = await new Promise((res, rej) => { const r = indexedDB.open('amt-notebook'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const rec: any = await new Promise((res) => { const q = db.transaction('images').objectStore('images').get(id); q.onsuccess = () => res(q.result); });
      db.close();
      return { mime: rec.mime, size: rec.size, hasDisplay: !!rec.display };
    }, b.assetId);
    expect(stored.mime).toBe('image/png');
    expect(stored.size).toBe(pngA.buffer.length);
    // The large JPEG got a reduced display copy; the original is kept too
    const big = await page.evaluate(async (id) => {
      const db: IDBDatabase = await new Promise((res) => { const r = indexedDB.open('amt-notebook'); r.onsuccess = () => res(r.result); });
      const rec: any = await new Promise((res) => { const q = db.transaction('images').objectStore('images').get(id); q.onsuccess = () => res(q.result); });
      db.close();
      return { w: rec.width, displayW: rec.display?.width };
    }, a.assetId);
    expect(big).toEqual({ w: 3200, displayW: 2048 });
    expect(errors).toEqual([]);
  });

  test('refuses unsupported and corrupt files with a clear message, and inserts nothing', async ({ page }) => {
    const { p2 } = await setup(page);
    const jpg = await makeImage(page, 400, 300, 'image/jpeg', 'good.jpg');
    const cases: [FilePayload, RegExp][] = [
      [raw('anim.gif', 'GIF89a\x01\x00\x01\x00\x00\x00\x00;'), /GIF/],
      [raw('scan.tiff', [0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 0, 0, 0, 0]), /TIFF/],
      [raw('notes.jpg', 'definitely not an image file'), /isn't a supported image/],
      [{ ...jpg, name: 'broken.jpg', buffer: jpg.buffer.subarray(0, 200) }, /could not be read|damaged/],
    ];
    for (const [file, msg] of cases) {
      await insertFiles(page, [file]);
      await expect(toast(page)).toContainText(msg);
      expect(await images(page, p2)).toHaveLength(0);
    }
  });

  test('pastes an image from the system clipboard (e.g. a screenshot) onto the current page', async ({ page }) => {
    const { p2, errors } = await setup(page);
    const shot = await makeImage(page, 500, 300, 'image/png', 'screenshot.png');
    await page.evaluate(async (b64) => {
      const bin = atob(b64);
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, shot.buffer.toString('base64'));
    await expect.poll(async () => (await images(page, p2)).length).toBe(1);
    const [o] = await images(page, p2);
    expect([o.width, o.height]).toEqual([500, 300]);
    await expect(page.locator(`[data-selected-image="${o.id}"]`)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('moves only within its own page; other pages are unaffected; the position survives scrolling away', async ({ page }) => {
    const { p2, p3, errors } = await setup(page);
    await insertFiles(page, [await makeImage(page, 300, 200, 'image/jpeg', 'a.jpg')]);
    await expect.poll(async () => (await images(page, p2)).length).toBe(1);
    const [o] = await images(page, p2);
    const el = imageEl(page, p2, o.id);
    const pageSize = await pageContent(page, p2).evaluate((e) => [(e as HTMLElement).offsetWidth, (e as HTMLElement).offsetHeight]);
    // A plain drag moves it (one undo step)
    await dragBy(page, el, 60, 40);
    let m = (await images(page, p2))[0];
    expect(Math.abs(m.x - (o.x + 60))).toBeLessThan(2);
    expect(Math.abs(m.y - (o.y + 40))).toBeLessThan(2);
    // Dragging far right and far down (towards the next page) stops at the page edges
    await dragBy(page, el, 2000, 3000, { steps: 20 });
    m = (await images(page, p2))[0];
    expect(m.x + m.width).toBeLessThanOrEqual(pageSize[0] + 0.01);
    expect(m.y + m.height).toBeLessThanOrEqual(pageSize[1] + 0.01);
    expect((await pageModel(page, p3)).objects).toHaveLength(0);
    // Scroll to page 3 and back: same place
    await goToPage(page, p3);
    await goToPage(page, p2);
    expect((await images(page, p2))[0]).toEqual(m);
    // Undo the two moves
    await page.keyboard.press('ControlOrMeta+Z');
    await page.keyboard.press('ControlOrMeta+Z');
    expect((await images(page, p2))[0]).toMatchObject({ x: o.x, y: o.y });
    expect(errors).toEqual([]);
  });

  test('resizes with the aspect ratio kept (free with Shift) and rotates by button and handle, staying on the page', async ({ page }) => {
    const { p2, errors } = await setup(page);
    await insertFiles(page, [await makeImage(page, 400, 200, 'image/jpeg', 'wide.jpg')]);
    await expect.poll(async () => (await images(page, p2)).length).toBe(1);
    const [o] = await images(page, p2);
    await select(page, p2, o.id);
    await dragBy(page, page.locator('.img-handle.se'), 100, 10);
    let m = (await images(page, p2))[0];
    expect(m.width).toBeGreaterThan(o.width + 50);
    expect(Math.abs(m.width / m.height - 2)).toBeLessThan(0.01);
    expect([m.x, m.y]).toEqual([o.x, o.y]);
    await dragBy(page, page.locator('.img-handle.se'), 0, 80, { shift: true });
    m = (await images(page, p2))[0];
    expect(m.width / m.height).toBeLessThan(1.9);
    // Rotate right by 90° with the button
    await toolbarButton(page, 'Rotate right 90°').click();
    m = (await images(page, p2))[0];
    expect(m.rotation).toBe(90);
    // Rotate with the handle: drag the knob a quarter turn back, which snaps to 0°
    const knob = page.locator('.img-rotate');
    const kb = (await knob.boundingBox())!;
    const ib = (await imageEl(page, p2, o.id).boundingBox())!;
    const cx = ib.x + ib.width / 2, cy = ib.y + ib.height / 2;
    const r = Math.hypot(kb.x + kb.width / 2 - cx, kb.y + kb.height / 2 - cy);
    await page.mouse.move(kb.x + kb.width / 2, kb.y + kb.height / 2);
    await page.mouse.down();
    for (let k = 1; k <= 10; k++) {
      const ang = Math.atan2(kb.y + kb.height / 2 - cy, kb.x + kb.width / 2 - cx) - ((Math.PI / 2) * k) / 10 + 0.02;
      await page.mouse.move(cx + r * Math.cos(ang), cy + r * Math.sin(ang));
    }
    await page.mouse.up();
    m = (await images(page, p2))[0];
    expect(m.rotation).toBe(0);
    // Then a free 30° turn (Shift = 15° steps)
    await page.keyboard.down('Shift');
    const kb2 = (await knob.boundingBox())!;
    await page.mouse.move(kb2.x + kb2.width / 2, kb2.y + kb2.height / 2);
    await page.mouse.down();
    const a0 = Math.atan2(kb2.y + kb2.height / 2 - cy, kb2.x + kb2.width / 2 - cx);
    const r2 = Math.hypot(kb2.x + kb2.width / 2 - cx, kb2.y + kb2.height / 2 - cy);
    for (let k = 1; k <= 6; k++) await page.mouse.move(cx + r2 * Math.cos(a0 + (Math.PI / 6) * (k / 6)), cy + r2 * Math.sin(a0 + (Math.PI / 6) * (k / 6)));
    await page.mouse.up();
    await page.keyboard.up('Shift');
    m = (await images(page, p2))[0];
    expect(m.rotation).toBe(30);
    const pageSize = await pageContent(page, p2).evaluate((e) => [(e as HTMLElement).offsetWidth, (e as HTMLElement).offsetHeight]);
    const b = aabb(m);
    expect(b.x).toBeGreaterThanOrEqual(-0.01);
    expect(b.x + b.w).toBeLessThanOrEqual(pageSize[0] + 0.01);
    // Each gesture was one undo step: undo the rotation, then the 90° button
    await page.keyboard.press('ControlOrMeta+Z');
    expect((await images(page, p2))[0].rotation).toBe(0);
    await page.keyboard.press('ControlOrMeta+Z');
    expect((await images(page, p2))[0].rotation).toBe(90);
    expect(errors).toEqual([]);
  });

  test('crops without discarding the original; the crop can be changed or reset later', async ({ page }) => {
    const { p2, errors } = await setup(page);
    await insertFiles(page, [await makeImage(page, 400, 200, 'image/png', 'crop.png')]);
    await expect.poll(async () => (await images(page, p2)).length).toBe(1);
    const [o] = await images(page, p2);
    await select(page, p2, o.id);
    await toolbarButton(page, 'Crop image').click();
    await expect(page.locator('.img-crop-window')).toBeVisible();
    // Trim a quarter from the right and from the left
    await dragBy(page, page.locator('.crop-handle.e'), -o.width * 0.25, 0);
    await dragBy(page, page.locator('.crop-handle.w'), o.width * 0.25, 0);
    await page.locator('.img-toolbar').getByRole('button', { name: 'Done' }).click();
    let m = (await images(page, p2))[0];
    expect(Math.abs(m.crop.w - 0.5)).toBeLessThan(0.02);
    expect(Math.abs(m.crop.x - 0.25)).toBeLessThan(0.02);
    expect(Math.abs(m.width - o.width / 2)).toBeLessThan(3);
    expect(Math.abs(m.x - (o.x + o.width / 4))).toBeLessThan(3); // the kept part did not move
    // Reopen: the whole picture is still there; reset restores it
    await select(page, p2, o.id);
    await toolbarButton(page, 'Crop image').click();
    await page.locator('.img-toolbar').getByRole('button', { name: 'Reset' }).click();
    await page.keyboard.press('Enter');
    m = (await images(page, p2))[0];
    expect(m.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect(Math.abs(m.width - o.width)).toBeLessThan(1);
    // Escape cancels the editor without changes
    await select(page, p2, o.id);
    await toolbarButton(page, 'Crop image').click();
    await dragBy(page, page.locator('.crop-handle.e'), -50, 0);
    await page.keyboard.press('Escape');
    expect((await images(page, p2))[0].crop).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    // Undo brings the half crop back
    await page.keyboard.press('ControlOrMeta+Z');
    expect(Math.abs((await images(page, p2))[0].crop.w - 0.5)).toBeLessThan(0.02);
    expect(errors).toEqual([]);
  });

  test('stacking order is shared by images, tables and text boxes', async ({ page }) => {
    const { p2, errors } = await setup(page);
    await page.locator('.toolbar button[title="Insert table"]').click();
    await page.locator('.dialog button', { hasText: /^Insert / }).click();
    await page.keyboard.press('Escape');
    await insertFiles(page, [await makeImage(page, 300, 200, 'image/jpeg', 'over.jpg')]);
    await expect.poll(async () => (await images(page, p2)).length).toBe(1);
    const order = async () => (await pageModel(page, p2)).objects.map((o: any) => o.type);
    expect(await order()).toEqual(['table', 'image']);
    const [o] = await images(page, p2);
    await select(page, p2, o.id);
    await toolbarButton(page, 'Arrange (stacking order)').click();
    await page.locator('.menu-item', { hasText: 'Send to back' }).click();
    expect(await order()).toEqual(['image', 'table']);
    // The DOM order follows, so the table is drawn over the image
    const domOrder = await pageContent(page, p2).evaluate((e) => [...e.querySelectorAll('[data-object-id]')].map((x) => (x.classList.contains('image-obj') ? 'image' : 'table')));
    expect(domOrder).toEqual(['image', 'table']);
    await page.keyboard.press('ControlOrMeta+]');
    expect(await order()).toEqual(['table', 'image']);
    // Tables have the same commands in their Position menu
    const table = pageContent(page, p2).locator('.table-obj').first();
    await table.click({ position: { x: 10, y: 10 } });
    await page.locator('.table-bar button[aria-label="Position table on page"]').click();
    await page.locator('.menu-item', { hasText: 'Bring to front' }).click();
    expect(await order()).toEqual(['image', 'table']);
    await page.keyboard.press('Escape');
    await page.keyboard.press('ControlOrMeta+Z');
    expect(await order()).toEqual(['table', 'image']);
    expect(errors).toEqual([]);
  });

  test('duplicate, copy, cut and paste across pages reuse the stored file; every step undoes', async ({ page }) => {
    const { p2, p3, errors } = await setup(page);
    await insertFiles(page, [await makeImage(page, 300, 200, 'image/jpeg', 'copyme.jpg')]);
    await expect.poll(async () => (await images(page, p2)).length).toBe(1);
    const [o] = await images(page, p2);
    const storedCount = () => page.evaluate(async () => {
      const db: IDBDatabase = await new Promise((res) => { const r = indexedDB.open('amt-notebook'); r.onsuccess = () => res(r.result); });
      const n: number = await new Promise((res) => { const q = db.transaction('images').objectStore('images').count(); q.onsuccess = () => res(q.result); });
      db.close();
      return n;
    });
    expect(await storedCount()).toBe(1);
    // Duplicate (Ctrl/⌘ D): offset copy of the same file
    await select(page, p2, o.id);
    await page.keyboard.press('ControlOrMeta+D');
    let list = await images(page, p2);
    expect(list).toHaveLength(2);
    expect(list[1].assetId).toBe(o.assetId);
    expect([list[1].x, list[1].y]).toEqual([o.x + 16, o.y + 16]);
    // Copy, go to page 3, paste: same place, same file
    await page.keyboard.press('ControlOrMeta+C');
    await expect(toast(page)).toContainText('copied');
    await goToPage(page, p3);
    await page.keyboard.press('ControlOrMeta+V');
    await expect.poll(async () => (await images(page, p3)).length).toBe(1);
    const pasted = (await images(page, p3))[0];
    expect(pasted.assetId).toBe(o.assetId);
    expect([pasted.x, pasted.y]).toEqual([list[1].x, list[1].y]);
    expect(pasted.id).not.toBe(list[1].id);
    // Cut on page 3, paste back on page 2
    await select(page, p3, pasted.id);
    await page.keyboard.press('ControlOrMeta+X');
    expect(await images(page, p3)).toHaveLength(0);
    await goToPage(page, p2);
    await page.keyboard.press('ControlOrMeta+V');
    await expect.poll(async () => (await images(page, p2)).length).toBe(3);
    expect(await storedCount()).toBe(1);
    // Copy and paste do nothing to typed text: Ctrl/⌘ V in a text box pastes text only
    await page.evaluate(() => navigator.clipboard.writeText('plain words'));
    await page.locator('.toolbar button[title="Insert text box"]').click();
    await page.keyboard.press('ControlOrMeta+V');
    await expect(pageContent(page, p2).locator('.text-obj textarea').last()).toHaveValue('plain words');
    expect(await images(page, p2)).toHaveLength(3);
    // Undo, newest first: the typed text, the text box, the paste, then the cut on page 3
    await page.keyboard.press('Escape'); // leave the text box (commits its text)
    await page.keyboard.press('ControlOrMeta+Z'); // text box text
    await page.keyboard.press('ControlOrMeta+Z'); // text box insert
    await page.keyboard.press('ControlOrMeta+Z'); // paste on page 2
    expect(await images(page, p2)).toHaveLength(2);
    await page.keyboard.press('ControlOrMeta+Z'); // cut on page 3
    expect(await images(page, p3)).toHaveLength(1);
    await page.keyboard.press('ControlOrMeta+Shift+Z');
    expect(await images(page, p3)).toHaveLength(0);
    // Delete with the keyboard, undo
    await select(page, p2, o.id);
    await page.keyboard.press('Delete');
    expect(await images(page, p2)).toHaveLength(1);
    await page.keyboard.press('ControlOrMeta+Z');
    expect(await images(page, p2)).toHaveLength(2);
    expect(errors).toEqual([]);
  });

  test('persists after refresh and in split view; backup and restore in a fresh browser', async ({ page, browser }) => {
    const { p2, errors } = await setup(page);
    await insertFiles(page, [await makeImage(page, 360, 240, 'image/webp', 'keep.webp')]);
    await expect.poll(async () => (await images(page, p2)).length).toBe(1);
    const [o] = await images(page, p2);
    await select(page, p2, o.id);
    await toolbarButton(page, 'Rotate right 90°').click();
    const before = (await images(page, p2))[0];
    await page.waitForTimeout(900);
    await page.reload();
    await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
    expect((await images(page, p2))[0]).toEqual(before);
    await goToPage(page, p2);
    await expect.poll(() => rendered(page, p2, o.id)).toBe(true);
    // Split view: the same page in two panes shows the image in both
    await page.keyboard.press('ControlOrMeta+\\');
    await expect(page.locator(`.page-frame[data-page-id="${p2}"] [data-object-id="${o.id}"]`)).toHaveCount(2);
    // Export this notebook and restore it in a fresh browser profile
    await page.locator('.toolbar .btn[title="Back to library"]').click();
    await page.getByRole('button', { name: 'Options for Research' }).click();
    const dl = page.waitForEvent('download');
    await page.locator('.menu-item', { hasText: 'Export backup' }).click();
    const file = await (await dl).path();
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    await p.goto('/');
    await p.waitForFunction(() => (window as any).__notebook?.getState().ready);
    if (await p.locator('.toolbar .btn[title="Back to library"]').count()) await p.locator('.toolbar .btn[title="Back to library"]').click();
    const chooser = p.waitForEvent('filechooser');
    await p.locator('.btn[title="Import a PDF or a notebook backup"]').click();
    await p.locator('.menu-item', { hasText: 'Restore notebook backup' }).click();
    await (await chooser).setFiles(file);
    await expect(p.locator('.toast')).toContainText('Imported');
    const restored = await p.evaluate(() => Object.values((window as any).__notebook.getState().notebooks).find((n: any) => n.title === 'Research (imported)'));
    const img = (restored as any).pages.flatMap((pg: any) => pg.objects).find((x: any) => x.type === 'image');
    expect(img).toMatchObject({ assetId: o.assetId, rotation: 90, width: before.width });
    await p.getByRole('button', { name: 'Open Research (imported)' }).click();
    const pid = (restored as any).pages.find((pg: any) => pg.objects.some((x: any) => x.type === 'image')).id;
    await p.locator('[data-pane-id] .page-picker').first().click();
    const idx = (restored as any).pages.findIndex((pg: any) => pg.id === pid);
    await p.locator('.menu-item', { hasText: `${idx + 1}.` }).first().click();
    await expect.poll(() => rendered(p, pid, img.id)).toBe(true);
    await ctx.close();
    expect(errors).toEqual([]);
  });

  test('pen and highlighter write over images; both eraser modes leave images unchanged; moving an image never moves ink', async ({ page }) => {
    const { p2, errors } = await setup(page);
    await insertFiles(page, [await makeImage(page, 400, 300, 'image/jpeg', 'under.jpg')]);
    await expect.poll(async () => (await images(page, p2)).length).toBe(1);
    const [o] = await images(page, p2);
    const content = pageContent(page, p2);
    await settle(content);
    const draw = async (pts: [number, number][]) => {
      const b = (await content.boundingBox())!;
      const z = await zoomOf(page);
      await page.mouse.move(b.x + pts[0][0] * z, b.y + pts[0][1] * z);
      await page.mouse.down();
      for (let i = 1; i < pts.length; i++) for (let k = 1; k <= 10; k++) await page.mouse.move(b.x + (pts[i - 1][0] + ((pts[i][0] - pts[i - 1][0]) * k) / 10) * z, b.y + (pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * k) / 10) * z);
      await page.mouse.up();
    };
    const midY = o.y + o.height / 2;
    await page.locator('.toolbar button[aria-label="Pen (P)"]').click();
    await draw([[o.x + 20, midY], [o.x + o.width - 20, midY]]);
    await page.locator('.toolbar button[aria-label="Highlighter (H)"]').click();
    await draw([[o.x + 20, midY + 40], [o.x + o.width - 20, midY + 40]]);
    expect((await pageModel(page, p2)).strokes).toHaveLength(2);
    // Stroke eraser across the middle of the image
    await page.locator('.toolbar button[aria-label="Eraser (E)"]').click();
    await page.getByRole('radiogroup', { name: 'Eraser mode' }).getByRole('radio', { name: 'Stroke' }).click();
    await draw([[o.x + o.width / 2, o.y + 5], [o.x + o.width / 2, o.y + o.height - 5]]);
    expect((await pageModel(page, p2)).strokes.length).toBe(4); // both strokes cut in two
    // Object eraser all over the image
    await page.getByRole('radiogroup', { name: 'Eraser mode' }).getByRole('radio', { name: 'Object' }).click();
    await draw([[o.x + 10, o.y + 10], [o.x + o.width - 10, o.y + o.height - 10], [o.x + 10, o.y + o.height - 10]]);
    expect((await images(page, p2))[0]).toEqual(o);
    // Draw again, then move the image: the ink stays where it was
    await page.locator('.toolbar button[aria-label="Pen (P)"]').click();
    await draw([[o.x + 30, o.y + 30], [o.x + 200, o.y + 60]]);
    const ink = JSON.stringify((await pageModel(page, p2)).strokes);
    await page.locator('.toolbar button[aria-label="Select & navigate (V)"]').click();
    await dragBy(page, imageEl(page, p2, o.id), 80, 120);
    expect((await images(page, p2))[0].x).not.toBe(o.x);
    expect(JSON.stringify((await pageModel(page, p2)).strokes)).toBe(ink);
    expect(errors).toEqual([]);
  });
});
