/**
 * Library folders in a real browser: create, open, nest, breadcrumbs, drag a
 * notebook into a folder and back out, custom ordering that persists, invalid
 * and cancelled drops, rename and delete (contents move up), and a PDF imported
 * while inside a folder.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';

async function boot(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
  await page.evaluate(() => {
    const N = (window as any).__notebook;
    for (const title of ['Alpha', 'Beta', 'Gamma'])
      N.createNotebook({ title, color: 'mint', motif: 'none', collectionId: 'col_university', pageSizeId: 'a4', template: 'blank' });
    N.setLibrary({ section: { kind: 'collection', id: 'col_university' }, layout: 'grid', sort: 'title', query: '' });
  });
  await page.locator('.toolbar .btn[title="Back to library"]').click().catch(() => {});
  await expect(page.locator('.library')).toBeVisible();
  return errors;
}

const st = (page: Page) => page.evaluate(() => { const s = (window as any).__notebook.getState(); return { folders: s.folders, notebooks: s.notebooks, library: s.library }; });
const nbByTitle = async (page: Page, title: string) => Object.values((await st(page)).notebooks).find((n: any) => n.title === title) as any;
const card = (page: Page, title: string) => page.locator('[data-lib-nb]').filter({ has: page.getByRole('button', { name: `Open ${title}`, exact: true }) });
const folderCard = (page: Page, name: string) => page.locator('[data-lib-folder]').filter({ has: page.getByRole('button', { name: `Open folder ${name}`, exact: true }) });
const crumbs = (page: Page) => page.locator('nav[aria-label="Folder path"]');

async function newFolder(page: Page, name: string) {
  await page.getByRole('button', { name: 'New folder' }).click();
  await page.locator('.dialog input').first().fill(name);
  await page.locator('.dialog button', { hasText: 'Create folder' }).click();
  await expect(folderCard(page, name)).toBeVisible();
}

/** Mouse drag from the centre of one element to a point inside another. */
async function drag(page: Page, from: Locator, to: Locator, where: 'centre' | 'left' = 'centre', release = true) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  const tx = where === 'left' ? b.x + 6 : b.x + b.width / 2;
  const ty = b.y + b.height / 2;
  await page.mouse.move(a.x + a.width / 2, a.y + Math.min(40, a.height / 2));
  await page.mouse.down();
  for (let k = 1; k <= 15; k++) await page.mouse.move(a.x + a.width / 2 + ((tx - a.x - a.width / 2) * k) / 15, a.y + Math.min(40, a.height / 2) + ((ty - a.y - Math.min(40, a.height / 2)) * k) / 15);
  if (release) await page.mouse.up();
  await page.waitForTimeout(350); // past the click-suppression window after a drag
}

/** A minimal valid one-page PDF. */
function tinyPdf() {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] >>'];
  let out = '%PDF-1.4\n';
  const offs: number[] = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return (globalThis as any).Buffer.from(out, 'latin1'); // Node's Buffer (no @types/node in this project)
}

test.describe('library folders', () => {
  test('create, drag a notebook in, open, nest, breadcrumbs, drag back out', async ({ page }) => {
    const errors = await boot(page);
    await newFolder(page, 'Week 1');
    const f1 = (await st(page)).folders.find((f: any) => f.name === 'Week 1');
    expect(f1).toMatchObject({ collectionId: 'col_university', parentId: null });

    await drag(page, card(page, 'Reading Notes'), folderCard(page, 'Week 1'));
    expect((await st(page)).notebooks.nb_reading.folderId).toBe(f1.id);
    await expect(card(page, 'Reading Notes')).toHaveCount(0);
    await expect(folderCard(page, 'Week 1')).toContainText('1 notebook');

    await folderCard(page, 'Week 1').getByRole('button', { name: 'Open folder Week 1' }).click();
    await expect(crumbs(page)).toContainText('University');
    await expect(crumbs(page)).toContainText('Week 1');
    await expect(card(page, 'Reading Notes')).toBeVisible();

    await newFolder(page, 'Readings');
    expect((await st(page)).folders.find((f: any) => f.name === 'Readings').parentId).toBe(f1.id);
    await folderCard(page, 'Readings').getByRole('button', { name: 'Open folder Readings' }).click();
    await expect(crumbs(page)).toContainText('Readings');
    await crumbs(page).getByRole('button', { name: 'Up to parent folder' }).click();
    await expect(card(page, 'Reading Notes')).toBeVisible();

    // Drag back out onto the "University" breadcrumb
    await drag(page, card(page, 'Reading Notes'), crumbs(page).locator('[data-lib-loc="col_university:"]'));
    expect((await st(page)).notebooks.nb_reading.folderId ?? null).toBeNull();
    await expect(card(page, 'Reading Notes')).toHaveCount(0);

    // Folder structure survives a reload
    await page.waitForTimeout(900);
    await page.reload();
    await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
    expect((await st(page)).folders.map((f: any) => f.name).sort()).toEqual(['Readings', 'Week 1']);
    expect(errors).toEqual([]);
  });

  test('reordering switches to Custom order, and the order persists', async ({ page }) => {
    const errors = await boot(page);
    const order = () => page.locator('.library [data-lib-nb]').evaluateAll((els) => els.map((e) => e.getAttribute('data-lib-nb')));
    const ids = { a: (await nbByTitle(page, 'Alpha')).id, b: (await nbByTitle(page, 'Beta')).id, g: (await nbByTitle(page, 'Gamma')).id };
    expect((await order()).slice(0, 3)).toEqual([ids.a, ids.b, ids.g]); // by title
    // Drop Gamma on the left edge of Alpha: insert before it
    await drag(page, card(page, 'Gamma'), card(page, 'Alpha'), 'left');
    expect((await st(page)).library.sort).toBe('custom');
    await expect(page.locator('label.sort select')).toHaveValue('custom');
    expect((await order()).slice(0, 3)).toEqual([ids.g, ids.a, ids.b]);
    await expect(page.locator('.toast, .notice', { hasText: /custom order/i }).first()).toBeVisible();

    await page.waitForTimeout(900);
    await page.reload();
    await page.waitForFunction(() => (window as any).__notebook?.getState().ready);
    await page.locator('.toolbar .btn[title="Back to library"]').click().catch(() => {});
    await expect(page.locator('.library')).toBeVisible();
    // The open section is not restored after a reload; go back to the collection
    await page.locator('.library-sidebar [data-lib-loc="col_university:"]').click();
    await expect(page.locator('label.sort select')).toHaveValue('custom');
    expect((await order()).slice(0, 3)).toEqual([ids.g, ids.a, ids.b]);
    expect(errors).toEqual([]);
  });

  test('cancelled and invalid drops change nothing; rename and delete move contents up', async ({ page }) => {
    const errors = await boot(page);
    await newFolder(page, 'Term');
    const before = JSON.stringify((await st(page)).notebooks);

    // Escape during a drag cancels it
    await drag(page, card(page, 'Alpha'), folderCard(page, 'Term'), 'centre', false);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.waitForTimeout(300);
    expect(JSON.stringify((await st(page)).notebooks)).toBe(before);

    // A folder dropped on itself does nothing
    const term = (await st(page)).folders.find((f: any) => f.name === 'Term');
    await drag(page, folderCard(page, 'Term'), folderCard(page, 'Term'));
    expect((await st(page)).folders.find((f: any) => f.id === term.id).parentId).toBeNull();

    // Put a notebook and a subfolder inside, then rename and delete
    await drag(page, card(page, 'Alpha'), folderCard(page, 'Term'));
    await folderCard(page, 'Term').getByRole('button', { name: 'Open folder Term' }).click();
    await newFolder(page, 'Inner');
    await crumbs(page).getByRole('button', { name: 'Up to parent folder' }).click();

    await page.getByRole('button', { name: 'Options for folder Term' }).click();
    await page.locator('.menu-item', { hasText: 'Rename folder' }).click();
    await page.locator('.dialog input').first().fill('Term 1');
    await page.locator('.dialog button', { hasText: 'Rename' }).click();
    await expect(folderCard(page, 'Term 1')).toBeVisible();

    await page.getByRole('button', { name: 'Options for folder Term 1' }).click();
    await page.locator('.menu-item', { hasText: 'Delete folder' }).click();
    await expect(page.locator('.dialog')).toContainText('Nothing inside it is deleted');
    await page.locator('.dialog button', { hasText: 'Delete folder' }).click();
    const s = await st(page);
    expect(s.folders.find((f: any) => f.id === term.id)).toBeUndefined();
    expect(s.folders.find((f: any) => f.name === 'Inner').parentId).toBeNull(); // moved up to the collection
    expect((await nbByTitle(page, 'Alpha')).folderId ?? null).toBeNull();
    await expect(card(page, 'Alpha')).toBeVisible();
    await expect(folderCard(page, 'Inner')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('a PDF imported inside a folder goes into that folder; list view shows folders', async ({ page }) => {
    const errors = await boot(page);
    await newFolder(page, 'Slides');
    await folderCard(page, 'Slides').getByRole('button', { name: 'Open folder Slides' }).click();
    const chooser = page.waitForEvent('filechooser');
    await page.locator('.btn[title="Import a PDF or a notebook backup"]').click();
    await page.locator('.menu-item', { hasText: 'Import PDF' }).click();
    await (await chooser).setFiles({ name: 'lecture.pdf', mimeType: 'application/pdf', buffer: tinyPdf() });
    await page.waitForFunction(() => Object.values((window as any).__notebook.getState().notebooks).some((n: any) => n.title === 'lecture'), null, { timeout: 15000 });
    // Importing opens the PDF; go back to the library
    if (!(await page.locator('.library').isVisible())) await page.locator('.toolbar .btn[title="Back to library"]').click();
    const slides = (await st(page)).folders.find((f: any) => f.name === 'Slides');
    const pdf = await nbByTitle(page, 'lecture');
    expect(pdf.folderId).toBe(slides.id);
    expect(pdf.collectionId).toBe('col_university');

    await page.evaluate(() => (window as any).__notebook.setLibrary({ section: { kind: 'collection', id: 'col_university' }, layout: 'list' }));
    await expect(page.locator('.library [data-lib-folder]').filter({ hasText: 'Slides' })).toBeVisible();
    expect(errors).toEqual([]);
  });
});
