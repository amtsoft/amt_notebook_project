/**
 * Navigation requests (page picker, sidebar, search, page buttons) are applied
 * once and are never overwritten by stale scroll measurements:
 *
 *  1. navigatePane() must not let panes commit their *old* scroll position over
 *     the requested page before the pane has scrolled there (if the app were
 *     closed at that moment, the old page would be saved).
 *  2. A request already handled must not be replayed when the pane mounts again
 *     (switching tabs), overriding where the user scrolled since.
 *  3. A request for a pane that is not on screen yet waits until it mounts.
 */
import { expect, test, type Page } from '@playwright/test';

const ready = (page: Page) => page.waitForFunction(() => (window as any).__notebook?.getState().ready);

async function boot(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('./');
  await ready(page);
  return errors;
}

const openTab = (page: Page, title: string) => page.locator('.tab', { hasText: title }).first().click();
const pane0 = (page: Page) => page.locator('section.pane[data-pane-id]').first();

/** Pane id and page ids for the Research tab's pane. */
const research = (page: Page) =>
  page.evaluate(() => {
    const s = (window as any).__notebook.getState();
    const tab = s.workspace.tabs.find((t: any) => t.panes.some((p: any) => p.notebookId === 'nb_research'));
    const pane = tab.panes.find((p: any) => p.notebookId === 'nb_research');
    return { tabId: tab.id, paneId: pane.id, pages: s.notebooks.nb_research.pages.map((p: any) => p.id) as string[] };
  });

const pageOfPane = (page: Page, paneId: string) =>
  page.evaluate((id) => {
    const s = (window as any).__notebook.getState();
    for (const t of s.workspace.tabs) for (const p of t.panes) if (p.id === id) return s.notebooks[p.notebookId].pages.findIndex((x: any) => x.id === p.pageId) + 1;
    return -1;
  }, paneId);

/** The page shown 35% down the first pane. */
const visiblePage = (page: Page) =>
  pane0(page).evaluate((pane) => {
    const sc = pane.querySelector('.pane-scroller')!;
    const r = sc.getBoundingClientRect();
    const y = r.top + r.height * 0.35;
    return [...pane.querySelectorAll('.page-slot')].findIndex((f) => {
      const b = f.getBoundingClientRect();
      return b.top <= y && b.bottom > y;
    }) + 1;
  });

async function addPages(page: Page, n: number) {
  for (let i = 0; i < n; i++) await pane0(page).locator('.add-page-row button').click();
}

test.describe('navigation requests', () => {
  test('the requested page is what would be saved, even if the app closes before the pane has scrolled', async ({ page }) => {
    const errors = await boot(page);
    await openTab(page, 'Research');
    await addPages(page, 4);
    await pane0(page).locator('.pane-scroller').evaluate((e) => (e.scrollTop = 0));
    await page.waitForTimeout(600);
    const { paneId, pages } = await research(page);
    expect(await pageOfPane(page, paneId)).toBe(1);
    // In one synchronous step: navigate, then the page is hidden (as when Safari is
    // backgrounded or the tab closes) before React has run the pane's scroll effect.
    const r = await page.evaluate(
      ([pid, target]) => {
        const N = (window as any).__notebook;
        N.navigatePane(pid, target);
        const find = (ws: any) => ws.tabs.flatMap((t: any) => t.panes).find((p: any) => p.id === pid);
        const inStore = find(N.getState().workspace).pageId;
        window.dispatchEvent(new Event('pagehide'));
        const snap = JSON.parse(localStorage.getItem('amt-notebook:workspace') || '{}');
        return { inStore, saved: snap.tabs ? find(snap).pageId : null };
      },
      [paneId, pages[4]] as const,
    );
    expect(r.inStore).toBe(pages[4]);
    expect(r.saved).toBe(pages[4]);
    // And once the pane has scrolled there, everything agrees.
    await expect.poll(() => visiblePage(page)).toBe(5);
    expect(await pageOfPane(page, paneId)).toBe(5);
    await page.reload();
    await ready(page);
    await page.waitForTimeout(300);
    expect(await visiblePage(page)).toBe(5);
    expect(errors).toEqual([]);
  });

  test('a handled navigation is not replayed when the tab is shown again', async ({ page }) => {
    const errors = await boot(page);
    await openTab(page, 'Research');
    await addPages(page, 4);
    // Navigate with the page picker to page 4…
    await pane0(page).locator('.page-picker').click();
    await page.locator('.menu-item', { hasText: '4.' }).first().click();
    await expect.poll(() => visiblePage(page)).toBe(4);
    // …then scroll back up by hand to page 2, and let it save.
    await pane0(page).locator('.pane-scroller').evaluate((e) => {
      const slot = e.querySelectorAll('.page-slot')[1] as HTMLElement;
      e.scrollTop = slot.offsetTop + 20;
    });
    await expect.poll(() => visiblePage(page)).toBe(2);
    await page.waitForTimeout(400);
    // The request was consumed once it was applied.
    const { paneId } = await research(page);
    expect(await page.evaluate((id) => (window as any).__notebook.getState().nav[id] ?? null, paneId)).toBeNull();
    // Switch to another tab and back: the pane remounts and must stay on page 2.
    await openTab(page, 'Reading Notes');
    await expect(page.locator('section.pane[data-pane-id]')).toHaveCount(2);
    await openTab(page, 'Research');
    await page.waitForTimeout(300);
    expect(await visiblePage(page)).toBe(2);
    expect(await pageOfPane(page, paneId)).toBe(2);
    expect(errors).toEqual([]);
  });

  test('a navigation for a pane that is not on screen waits until it is shown, then applies once', async ({ page }) => {
    const errors = await boot(page);
    await openTab(page, 'Research');
    await addPages(page, 4);
    await pane0(page).locator('.pane-scroller').evaluate((e) => (e.scrollTop = 0));
    await page.waitForTimeout(400);
    const { paneId, pages } = await research(page);
    await openTab(page, 'Reading Notes');
    await expect(page.locator('section.pane[data-pane-id]')).toHaveCount(2);
    // While Research is hidden, ask its pane to go to page 5 (as a search result in another tab would).
    await page.evaluate(([pid, target]) => (window as any).__notebook.navigatePane(pid, target), [paneId, pages[4]] as const);
    await page.waitForTimeout(300);
    expect(await pageOfPane(page, paneId)).toBe(5);
    await openTab(page, 'Research');
    await expect.poll(() => visiblePage(page)).toBe(5);
    expect(await page.evaluate((id) => (window as any).__notebook.getState().nav[id] ?? null, paneId)).toBeNull();
    // Scroll to page 1, switch away and back: page 1 stays.
    await pane0(page).locator('.pane-scroller').evaluate((e) => (e.scrollTop = 0));
    await page.waitForTimeout(400);
    await openTab(page, 'Reading Notes');
    await openTab(page, 'Research');
    await page.waitForTimeout(300);
    expect(await visiblePage(page)).toBe(1);
    expect(errors).toEqual([]);
  });
});
