/**
 * Pure workspace (tabs + panes) operations.
 *
 * A tab is a list of panes. One pane = a normal tab; two or more = a split
 * view. Nothing here assumes exactly two panes; MAX_PANES is the only limit,
 * so allowing three panes later is a one-line change plus layout testing.
 */
import { newId } from './ids';
import { fail, ok, type Notebook, type OpResult, type OpenTab, type Workspace, type WorkspacePane } from './types';

export const MAX_PANES = 2;
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 3;

export const emptyWorkspace = (): Workspace => ({ version: 1, tabs: [], activeTabId: null });

export function createPane(notebookId: string, pageId: string | null, zoom = 1): WorkspacePane {
  return { id: newId('pane'), notebookId, pageId, scrollTop: 0, scrollLeft: 0, zoom, locked: false };
}

const evenSizes = (n: number) => Array(n).fill(1 / n);

export function createTab(panes: WorkspacePane[]): OpenTab {
  return { id: newId('tab'), panes, paneSizes: evenSizes(panes.length), activePaneId: panes[0].id };
}

export const findTab = (ws: Workspace, tabId: string | null) => ws.tabs.find((t) => t.id === tabId);

export function findPane(ws: Workspace, paneId: string): { tab: OpenTab; pane: WorkspacePane } | null {
  for (const tab of ws.tabs) {
    const pane = tab.panes.find((p) => p.id === paneId);
    if (pane) return { tab, pane };
  }
  return null;
}

export const activeTab = (ws: Workspace) => findTab(ws, ws.activeTabId);

export function activePane(ws: Workspace): WorkspacePane | undefined {
  const t = activeTab(ws);
  return t?.panes.find((p) => p.id === t.activePaneId) ?? t?.panes[0];
}

function mapTab(ws: Workspace, tabId: string, fn: (t: OpenTab) => OpenTab): Workspace {
  return { ...ws, tabs: ws.tabs.map((t) => (t.id === tabId ? fn(t) : t)) };
}

export function openInNewTab(ws: Workspace, notebookId: string, pageId: string | null, index = ws.tabs.length): { ws: Workspace; tabId: string } {
  const tab = createTab([createPane(notebookId, pageId)]);
  const tabs = ws.tabs.slice();
  tabs.splice(Math.max(0, Math.min(index, tabs.length)), 0, tab);
  return { ws: { ...ws, tabs, activeTabId: tab.id }, tabId: tab.id };
}

/** Focus an existing single-notebook tab for this notebook, or open a new one. */
export function openOrFocus(ws: Workspace, notebookId: string, pageId: string | null): { ws: Workspace; tabId: string; paneId: string } {
  const current = activeTab(ws);
  const inCurrent = current?.panes.find((p) => p.notebookId === notebookId);
  if (current && inCurrent) {
    return { ws: mapTab(ws, current.id, (t) => ({ ...t, activePaneId: inCurrent.id })), tabId: current.id, paneId: inCurrent.id };
  }
  for (const t of ws.tabs) {
    const p = t.panes.find((x) => x.notebookId === notebookId);
    if (p) return { ws: { ...mapTab(ws, t.id, (x) => ({ ...x, activePaneId: p.id })), activeTabId: t.id }, tabId: t.id, paneId: p.id };
  }
  const r = openInNewTab(ws, notebookId, pageId);
  const tab = findTab(r.ws, r.tabId)!;
  return { ws: r.ws, tabId: r.tabId, paneId: tab.panes[0].id };
}

export const activateTab = (ws: Workspace, tabId: string): Workspace =>
  findTab(ws, tabId) ? { ...ws, activeTabId: tabId } : ws;

export function closeTab(ws: Workspace, tabId: string): Workspace {
  const i = ws.tabs.findIndex((t) => t.id === tabId);
  if (i < 0) return ws;
  const tabs = ws.tabs.filter((t) => t.id !== tabId);
  let activeTabId = ws.activeTabId;
  if (activeTabId === tabId) activeTabId = tabs[Math.min(i, tabs.length - 1)]?.id ?? null;
  return { ...ws, tabs, activeTabId };
}

export function moveTab(ws: Workspace, tabId: string, toIndex: number): Workspace {
  const from = ws.tabs.findIndex((t) => t.id === tabId);
  if (from < 0) return ws;
  const tabs = ws.tabs.slice();
  const [t] = tabs.splice(from, 1);
  const to = toIndex > from ? toIndex - 1 : toIndex;
  tabs.splice(Math.max(0, Math.min(tabs.length, to)), 0, t);
  return { ...ws, tabs };
}

function insertPane(tab: OpenTab, pane: WorkspacePane, side: 'left' | 'right'): OpenTab {
  const panes = side === 'left' ? [pane, ...tab.panes] : [...tab.panes, pane];
  return { ...tab, panes, paneSizes: evenSizes(panes.length), activePaneId: pane.id };
}

const tooMany = () => fail<Workspace>(`This version shows up to ${MAX_PANES} panes in one tab. Close a pane first.`);

export function splitWithNotebook(ws: Workspace, tabId: string, notebookId: string, pageId: string | null, side: 'left' | 'right' = 'right'): OpResult<Workspace> {
  const tab = findTab(ws, tabId);
  if (!tab) return fail('Tab not found.');
  if (tab.panes.length >= MAX_PANES) return tooMany();
  return ok({ ...mapTab(ws, tabId, (t) => insertPane(t, createPane(notebookId, pageId), side)), activeTabId: tabId });
}

/** A second, independent view of the notebook shown in `paneId`. */
export function splitDuplicate(ws: Workspace, tabId: string, paneId: string): OpResult<Workspace> {
  const tab = findTab(ws, tabId);
  const src = tab?.panes.find((p) => p.id === paneId);
  if (!tab || !src) return fail('Pane not found.');
  if (tab.panes.length >= MAX_PANES) return tooMany();
  const pane = { ...createPane(src.notebookId, src.pageId, src.zoom) };
  return ok({ ...mapTab(ws, tabId, (t) => insertPane(t, pane, 'right')), activeTabId: tabId });
}

/** Move every pane of `sourceTabId` into `targetTabId`, removing the source tab. */
export function mergeTabs(ws: Workspace, sourceTabId: string, targetTabId: string, side: 'left' | 'right' = 'right'): OpResult<Workspace> {
  if (sourceTabId === targetTabId) return fail('Choose a different tab to split with.');
  const src = findTab(ws, sourceTabId);
  const dst = findTab(ws, targetTabId);
  if (!src || !dst) return fail('Tab not found.');
  if (src.panes.length + dst.panes.length > MAX_PANES) return tooMany();
  let merged = dst;
  const incoming = side === 'left' ? [...src.panes].reverse() : src.panes;
  for (const p of incoming) merged = insertPane(merged, p, side);
  merged = { ...merged, activePaneId: src.activePaneId };
  const tabs = ws.tabs.filter((t) => t.id !== sourceTabId).map((t) => (t.id === targetTabId ? merged : t));
  return ok({ ...ws, tabs, activeTabId: targetTabId });
}

export function closePane(ws: Workspace, tabId: string, paneId: string): Workspace {
  const tab = findTab(ws, tabId);
  if (!tab) return ws;
  if (tab.panes.length <= 1) return closeTab(ws, tabId);
  const idx = tab.panes.findIndex((p) => p.id === paneId);
  const panes = tab.panes.filter((p) => p.id !== paneId);
  const activePaneId = tab.activePaneId === paneId ? panes[Math.max(0, idx - 1)].id : tab.activePaneId;
  return mapTab(ws, tabId, (t) => ({ ...t, panes, paneSizes: evenSizes(panes.length), activePaneId }));
}

/** Turn a pane of a split view back into its own tab, placed after the original. */
export function detachPane(ws: Workspace, tabId: string, paneId: string): Workspace {
  const tab = findTab(ws, tabId);
  const pane = tab?.panes.find((p) => p.id === paneId);
  if (!tab || !pane || tab.panes.length <= 1) return ws;
  const without = closePane(ws, tabId, paneId);
  const newTab: OpenTab = { id: newId('tab'), panes: [pane], paneSizes: [1], activePaneId: pane.id };
  const i = without.tabs.findIndex((t) => t.id === tabId);
  const tabs = without.tabs.slice();
  tabs.splice(i + 1, 0, newTab);
  return { ...without, tabs, activeTabId: newTab.id };
}

export function updatePane(ws: Workspace, paneId: string, patch: Partial<WorkspacePane>): Workspace {
  const hit = findPane(ws, paneId);
  if (!hit) return ws;
  const changed = (Object.keys(patch) as (keyof WorkspacePane)[]).some((k) => hit.pane[k] !== patch[k]);
  if (!changed) return ws;
  return mapTab(ws, hit.tab.id, (t) => ({ ...t, panes: t.panes.map((p) => (p.id === paneId ? { ...p, ...patch } : p)) }));
}

export function setActivePane(ws: Workspace, paneId: string): Workspace {
  const hit = findPane(ws, paneId);
  if (!hit || (hit.tab.activePaneId === paneId && ws.activeTabId === hit.tab.id)) return ws;
  return { ...mapTab(ws, hit.tab.id, (t) => ({ ...t, activePaneId: paneId })), activeTabId: hit.tab.id };
}

export function setPaneSizes(ws: Workspace, tabId: string, sizes: number[]): Workspace {
  const total = sizes.reduce((a, b) => a + b, 0) || 1;
  return mapTab(ws, tabId, (t) => (sizes.length === t.panes.length ? { ...t, paneSizes: sizes.map((s) => s / total) } : t));
}

/** Remove panes whose notebook no longer exists (or was trashed) and fix dangling page ids. */
export function sanitizeWorkspace(ws: Workspace, notebooks: Record<string, Notebook>): Workspace {
  const tabs: OpenTab[] = [];
  for (const t of ws.tabs ?? []) {
    const panes = (t.panes ?? [])
      .filter((p) => notebooks[p.notebookId] && !notebooks[p.notebookId].deletedAt)
      .map((p) => {
        const nb = notebooks[p.notebookId];
        const pageOk = nb.pages.some((pg) => pg.id === p.pageId);
        const offset = Number(p.pageOffset);
        // A deleted page falls back to the start of the first page; the saved offset belonged to the old page.
        const pane: WorkspacePane = {
          ...p,
          pageId: pageOk ? p.pageId : nb.pages[0]?.id ?? null,
          zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(p.zoom) || 1)),
          scrollTop: pageOk ? Math.max(0, Number(p.scrollTop) || 0) : 0,
          scrollLeft: Math.max(0, Number(p.scrollLeft) || 0),
          locked: !!p.locked,
        };
        if (pageOk && p.pageOffset !== undefined && Number.isFinite(offset)) pane.pageOffset = offset;
        else if (!pageOk) pane.pageOffset = 0;
        else delete pane.pageOffset;
        return pane;
      })
      .slice(0, MAX_PANES);
    if (!panes.length) continue;
    const sizes = t.paneSizes?.length === panes.length ? t.paneSizes : evenSizes(panes.length);
    const activePaneId = panes.some((p) => p.id === t.activePaneId) ? t.activePaneId : panes[0].id;
    tabs.push({ ...t, panes, paneSizes: sizes, activePaneId });
  }
  const activeTabId = tabs.some((t) => t.id === ws.activeTabId) ? ws.activeTabId : tabs[0]?.id ?? null;
  return { version: 1, tabs, activeTabId };
}

export const removeNotebookFromWorkspace = (ws: Workspace, notebookId: string, notebooks: Record<string, Notebook>) =>
  sanitizeWorkspace(
    {
      ...ws,
      tabs: ws.tabs.map((t) => ({ ...t, panes: t.panes.filter((p) => p.notebookId !== notebookId) })),
    },
    notebooks,
  );
