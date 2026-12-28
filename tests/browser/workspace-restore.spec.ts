/**
 * Workspace restoration across real reloads (IndexedDB plus the unload copy):
 * page, offset within the page and zoom per pane; rapid navigation followed by
 * an immediate reload; several tabs and split panes; invalid saved data; and
 * notebook content that still saves (and is not rewritten by navigation).
 */
import { expect, test, type Page } from '@playwright/test';

const ready = (page: Page) => page.waitForFunction(() => (window as any).__notebook?.getState().ready);

async function boot(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await ready(page);
  return errors;
}

/** Workspace as the app sees it: per tab, per pane. */
const workspace = (page: Page) =>
  page.evaluate(() => {
    const s = (window as any).__notebook.getState();
    return {
      activeTab: s.workspace.tabs.findIndex((t: any) => t.id === s.workspace.activeTabId),
      tabs: s.workspace.tabs.map((t: any) => ({
        activePane: t.panes.findIndex((p: any) => p.id === t.activePaneId),
        panes: t.panes.map((p: any) => ({ id: p.id, notebook: s.notebooks[p.notebookId].title, page: s.notebooks[p.notebookId].pages.findIndex((x: any) => x.id === p.pageId) + 1, zoom: p.zoom })),
      })),
    };
  });

/** What is really on screen in a pane: the page 35% down and the scroll offset. */
const visible = (page: Page, paneIndex = 0) =>
  page.evaluate((i) => {
    const pane = document.querySelectorAll('section.pane[data-pane-id]')[i] as HTMLElement;
    const sc = pane.querySelector('.pane-scroller') as HTMLElement;
    const r = sc.getBoundingClientRect();
    const y = r.top + r.height * 0.35;
    const slots = [...pane.querySelectorAll('.page-slot')];
    const idx = slots.findIndex((f) => {
      const b = f.getBoundingClientRect();
      return b.top <= y && b.bottom > y;
    });
    return { page: idx + 1, scrollTop: sc.scrollTop, scrollLeft: sc.scrollLeft };
  }, paneIndex);

const paneLocator = (page: Page, i: number) => page.locator('section.pane[data-pane-id]').nth(i);

async function goTo(page: Page, paneIndex: number, n: number) {
  await paneLocator(page, paneIndex).locator('.page-picker').click();
  await page.locator('.menu-item', { hasText: `${n}.` }).first().click();
}

async function addPages(page: Page, paneIndex: number, count: number) {
  const pane = paneLocator(page, paneIndex);
  for (let i = 0; i < count; i++) await pane.locator('.add-page-row button').click();
}

async function setZoom(page: Page, paneIndex: number, zoom: number) {
  const id = await paneLocator(page, paneIndex).getAttribute('data-pane-id');
  await page.evaluate(([pid, z]) => (window as any).__notebook.updatePane(pid, { zoom: z }), [id, zoom] as const);
  await page.waitForTimeout(100);
}

const openTab = (page: Page, title: string) => page.locator('.tab', { hasText: title }).first().click();

test.describe('workspace restoration', () => {
  test('rapid navigation, a scroll within the page and a non-default zoom survive an immediate reload', async ({ page }) => {
    const errors = await boot(page);
    await openTab(page, 'Research');
    await addPages(page, 0, 4);
    await setZoom(page, 0, 1.5);
    await page.waitForTimeout(800); // let all of that save
    // Several quick jumps, then a scroll inside the last page, then reload at once
    await goTo(page, 0, 6);
    await goTo(page, 0, 2);
    await goTo(page, 0, 5);
    await paneLocator(page, 0).locator('.pane-scroller').evaluate((e) => e.scrollBy(0, 300));
    const before = await visible(page);
    expect(before.page).toBe(5);
    await page.reload();
    await ready(page);
    await page.waitForTimeout(300);
    const after = await visible(page);
    expect(after.page).toBe(5);
    expect(Math.abs(after.scrollTop - before.scrollTop)).toBeLessThanOrEqual(2);
    expect((await workspace(page)).tabs[(await workspace(page)).activeTab].panes[0]).toMatchObject({ notebook: 'Research', page: 5, zoom: 1.5 });
    // And again with only a scroll (no navigation), reloading 50 ms later
    await paneLocator(page, 0).locator('.pane-scroller').evaluate((e) => e.scrollBy(0, -1900));
    await page.waitForTimeout(50);
    const b2 = await visible(page);
    await page.reload();
    await ready(page);
    await page.waitForTimeout(300);
    const a2 = await visible(page);
    expect(a2.page).toBe(b2.page);
    expect(Math.abs(a2.scrollTop - b2.scrollTop)).toBeLessThanOrEqual(2);
    expect(errors).toEqual([]);
  });

  test('several tabs and split panes keep their own notebook, page and zoom, plus the active tab and pane', async ({ page }) => {
    const errors = await boot(page);
    // The seed has a split tab (Reading Notes | Weekly Planner) and a Research tab.
    await openTab(page, 'Research');
    await addPages(page, 0, 3);
    await goTo(page, 0, 3);
    await setZoom(page, 0, 0.75);
    await openTab(page, 'Reading Notes');
    await expect(page.locator('section.pane[data-pane-id]')).toHaveCount(2);
    await addPages(page, 0, 3);
    await addPages(page, 1, 3);
    await setZoom(page, 0, 1.25);
    await goTo(page, 0, 3);
    await setZoom(page, 1, 0.6);
    await goTo(page, 1, 4);
    await paneLocator(page, 1).locator('.pane-scroller').evaluate((e) => e.scrollBy(0, 150));
    await paneLocator(page, 1).click({ position: { x: 40, y: 10 } }); // the right pane is active
    const before = await workspace(page);
    const v0 = await visible(page, 0), v1 = await visible(page, 1);
    await page.reload();
    await ready(page);
    await page.waitForTimeout(400);
    const after = await workspace(page);
    expect(after.activeTab).toBe(before.activeTab);
    const t = after.tabs[after.activeTab];
    expect(t.activePane).toBe(1);
    expect(t.panes.map((p: any) => [p.notebook, p.page, p.zoom])).toEqual(before.tabs[before.activeTab].panes.map((p: any) => [p.notebook, p.page, p.zoom]));
    expect(t.panes[0]).toMatchObject({ page: 3, zoom: 1.25 });
    expect(t.panes[1]).toMatchObject({ page: 4, zoom: 0.6 });
    const w0 = await visible(page, 0), w1 = await visible(page, 1);
    expect([w0.page, w1.page]).toEqual([v0.page, v1.page]);
    expect(Math.abs(w1.scrollTop - v1.scrollTop)).toBeLessThanOrEqual(2);
    // The other tab kept its own position
    await openTab(page, 'Research');
    await page.waitForTimeout(200);
    expect((await visible(page, 0)).page).toBe(3);
    const r = (await workspace(page)).tabs.find((x: any) => x.panes[0].notebook === 'Research')!;
    expect(r.panes[0]).toMatchObject({ page: 3, zoom: 0.75 });
    expect(errors).toEqual([]);
  });

  test('invalid saved page ids and missing notebooks fall back safely', async ({ page }) => {
    const errors = await boot(page);
    await openTab(page, 'Research');
    await page.waitForTimeout(700);
    // Damage the saved workspace: an unknown page in Research and a tab for a deleted notebook.
    await page.evaluate(() => {
      const ws = JSON.parse(localStorage.getItem('amt-notebook:workspace')!);
      for (const t of ws.tabs) for (const p of t.panes) if (p.notebookId === 'nb_research') Object.assign(p, { pageId: 'pg_deleted', pageOffset: 4000, scrollTop: 9000 });
      ws.tabs.push({ id: 'tab_ghost', panes: [{ id: 'pane_ghost', notebookId: 'nb_deleted', pageId: null, scrollTop: 0, scrollLeft: 0, zoom: 1, locked: false }], paneSizes: [1], activePaneId: 'pane_ghost' });
      ws.activeTabId = 'tab_ghost';
      ws.savedAt = Date.now() + 60_000; // newer than the IndexedDB copy
      localStorage.setItem('amt-notebook:workspace', JSON.stringify(ws));
    });
    // Reload without letting the app overwrite the damaged copy first.
    await page.evaluate(() => {
      window.addEventListener('pagehide', (e) => e.stopImmediatePropagation(), true);
      document.addEventListener('visibilitychange', (e) => e.stopImmediatePropagation(), true);
    });
    await page.reload();
    await ready(page);
    await page.waitForTimeout(300);
    const ws = await workspace(page);
    expect(ws.tabs.some((t: any) => t.panes.some((p: any) => p.notebook === undefined))).toBe(false);
    expect(ws.activeTab).toBeGreaterThanOrEqual(0);
    await openTab(page, 'Research');
    await page.waitForTimeout(200);
    const r = ws.tabs.find((t: any) => t.panes[0].notebook === 'Research')!;
    expect(r.panes[0].page).toBe(1);
    expect((await visible(page, 0)).page).toBe(1);
    expect(errors).toEqual([]);
  });

  test('navigating and scrolling never rewrite notebook records; edits still save across a reload', async ({ page }) => {
    const errors = await boot(page);
    await openTab(page, 'Research');
    await page.waitForTimeout(800);
    const stored = () =>
      page.evaluate(async () => {
        const db: IDBDatabase = await new Promise((res) => { const r = indexedDB.open('amt-notebook'); r.onsuccess = () => res(r.result); });
        const nb: any = await new Promise((res) => { const q = db.transaction('notebooks').objectStore('notebooks').get('nb_research'); q.onsuccess = () => res(q.result); });
        db.close();
        return JSON.stringify(nb);
      });
    const before = await stored();
    await goTo(page, 0, 3);
    await paneLocator(page, 0).locator('.pane-scroller').evaluate((e) => e.scrollBy(0, 400));
    await setZoom(page, 0, 1.2);
    await page.waitForTimeout(700);
    expect(await stored()).toBe(before);
    // An edit is saved as content (text box), and survives a reload made right after it
    await page.locator('.toolbar button[title="Insert text box"]').click();
    await page.keyboard.type('Saved across reload');
    await page.keyboard.press('Escape');
    await page.reload();
    await ready(page);
    const has = await page.evaluate(() => (window as any).__notebook.getState().notebooks.nb_research.pages.some((p: any) => p.objects.some((o: any) => o.type === 'text' && o.text === 'Saved across reload')));
    expect(has).toBe(true);
    expect(errors).toEqual([]);
  });
});
