/**
 * All state changes go through these functions. Each one applies a pure model
 * operation, updates the store, and marks what needs saving.
 */
import * as NB from '../model/notebook';
import { newId } from '../model/ids';
import { createBackup, ImportError, parseBackup, prepareImport, serializeBackup } from '../model/serialize';
import type { Collection, CoverColor, Notebook, Page, PaperTemplateId, Workspace } from '../model/types';
import * as WS from '../model/workspace';
import { attachDb, markCollectionsDirty, markNotebookDeleted, markNotebookDirty, markToolsDirty, markWorkspaceDirty, flush } from '../persistence/autosave';
import { NotebookDb } from '../persistence/db';
import { createSeed } from '../persistence/seed';
import type { SearchHit } from '../search/search';
import * as H from './history';
import { defaultTools, getState, setState, type LibrarySection, type SortKey, type ToolSettings, type NavRequest } from './store';

/* ------------------------------------------------------------------ toasts */

let toastId = 0;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
export function notify(message: string, kind: 'info' | 'error' = 'info') {
  const id = ++toastId;
  setState({ toast: { id, message, kind } });
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (getState().toast?.id === id) setState({ toast: null });
  }, kind === 'error' ? 6000 : 3500);
}

/* ------------------------------------------------------------------ boot */

let booting: Promise<void> | null = null;
export function initApp(factory?: IDBFactory) {
  booting ??= boot(factory);
  return booting;
}

async function boot(factory?: IDBFactory) {
  let db: NotebookDb | null = null;
  try {
    db = await NotebookDb.open(factory);
  } catch (e) {
    const seed = createSeed();
    setState({
      ready: true,
      notebooks: Object.fromEntries(seed.notebooks.map((n) => [n.id, n])),
      collections: seed.collections,
      workspace: seed.workspace,
      save: { state: 'unavailable', message: (e as Error).message },
    });
    return;
  }
  attachDb(db);
  try {
    const stored = await db.loadAll();
    if (!stored.meta.seeded && stored.notebooks.length === 0) {
      const seed = createSeed();
      await db.saveNotebooks(seed.notebooks);
      await db.saveCollections(seed.collections);
      await db.saveMeta('workspace', seed.workspace);
      await db.saveMeta('seeded', true);
      setState({
        ready: true,
        notebooks: Object.fromEntries(seed.notebooks.map((n) => [n.id, n])),
        collections: seed.collections,
        workspace: seed.workspace,
        save: { state: 'saved', lastSavedAt: Date.now() },
      });
      return;
    }
    const notebooks = Object.fromEntries(stored.notebooks.map((n) => [n.id, n]));
    const savedTools = stored.meta.tools as { tools?: Partial<ToolSettings>; library?: { layout?: 'grid' | 'list'; sort?: SortKey } } | undefined;
    const workspace = WS.sanitizeWorkspace((stored.meta.workspace as Workspace) ?? WS.emptyWorkspace(), notebooks);
    setState((s) => ({
      ready: true,
      notebooks,
      collections: stored.collections.sort((a, b) => a.createdAt - b.createdAt),
      workspace,
      screen: workspace.tabs.length ? 'editor' : 'library',
      tools: { ...defaultTools, ...(savedTools?.tools ?? {}) },
      library: { ...s.library, layout: savedTools?.library?.layout ?? 'grid', sort: savedTools?.library?.sort ?? 'modified' },
      save: { state: 'saved', lastSavedAt: Date.now() },
    }));
  } catch (e) {
    setState({ ready: true, save: { state: 'error', message: `Could not read saved notebooks: ${(e as Error).message}` } });
  }
}

/* ------------------------------------------------------------------ screens */

export const showLibrary = () => setState({ screen: 'library' });
export const showEditor = () => setState({ screen: 'editor' });
export const toggleSidebar = () => setState((s) => ({ sidebarOpen: !s.sidebarOpen }));

export function setLibrary(patch: Partial<{ section: LibrarySection; layout: 'grid' | 'list'; sort: SortKey; query: string }>) {
  setState((s) => ({ library: { ...s.library, ...patch } }));
  if (patch.layout || patch.sort) markToolsDirty();
}

/* ------------------------------------------------------------------ notebooks */

function putNotebook(nb: Notebook, touchModified = true) {
  const next = touchModified ? { ...nb, modifiedAt: Date.now() } : nb;
  setState((s) => ({ notebooks: { ...s.notebooks, [nb.id]: next } }));
  markNotebookDirty(nb.id);
  return next;
}

export function updateNotebook(id: string, fn: (nb: Notebook) => Notebook, touchModified = true) {
  const nb = getState().notebooks[id];
  if (!nb) return;
  const next = fn(nb);
  if (next !== nb) putNotebook(next, touchModified);
}

export function createNotebook(opts: NB.NewNotebookOptions): Notebook {
  const nb = NB.createNotebook(opts);
  putNotebook(nb, false);
  return nb;
}

export const renameNotebook = (id: string, title: string) =>
  updateNotebook(id, (n) => ({ ...n, title: title.trim() || n.title }));

export const toggleFavorite = (id: string) => updateNotebook(id, (n) => ({ ...n, favorite: !n.favorite }), false);

export const setNotebookCover = (id: string, cover: Notebook['cover']) => updateNotebook(id, (n) => ({ ...n, cover }));

export function moveToCollection(id: string, collectionId: string | null) {
  updateNotebook(id, (n) => ({ ...n, collectionId }), false);
  const name = getState().collections.find((c) => c.id === collectionId)?.name;
  notify(collectionId ? `Moved to ${name}` : 'Removed from collection');
}

export function trashNotebook(id: string) {
  const nb = getState().notebooks[id];
  if (!nb) return;
  updateNotebook(id, (n) => ({ ...n, deletedAt: Date.now() }), false);
  setWorkspace(WS.removeNotebookFromWorkspace(getState().workspace, id, getState().notebooks));
  notify(`“${nb.title}” moved to Trash`);
}

export function restoreNotebook(id: string) {
  updateNotebook(id, (n) => ({ ...n, deletedAt: null }), false);
  notify('Notebook restored');
}

export function deleteForever(id: string) {
  setState((s) => {
    const notebooks = { ...s.notebooks };
    delete notebooks[id];
    return { notebooks };
  });
  H.clearHistory(id);
  markNotebookDeleted(id);
}

export function emptyTrash() {
  Object.values(getState().notebooks)
    .filter((n) => n.deletedAt)
    .forEach((n) => deleteForever(n.id));
  notify('Trash emptied');
}

/* ------------------------------------------------------------------ collections */

export function createCollection(name: string, color: CoverColor = 'mint'): Collection {
  const c: Collection = { id: newId('col'), name: name.trim() || 'New collection', color, createdAt: Date.now() };
  setState((s) => ({ collections: [...s.collections, c] }));
  markCollectionsDirty();
  return c;
}

export function renameCollection(id: string, name: string) {
  if (!name.trim()) return;
  setState((s) => ({ collections: s.collections.map((c) => (c.id === id ? { ...c, name: name.trim() } : c)) }));
  markCollectionsDirty();
}

export function deleteCollection(id: string) {
  Object.values(getState().notebooks)
    .filter((n) => n.collectionId === id)
    .forEach((n) => updateNotebook(n.id, (x) => ({ ...x, collectionId: null }), false));
  setState((s) => ({
    collections: s.collections.filter((c) => c.id !== id),
    library: s.library.section.kind === 'collection' && s.library.section.id === id ? { ...s.library, section: { kind: 'all' } } : s.library,
  }));
  markCollectionsDirty();
}

/* ------------------------------------------------------------------ pages */

/** Apply an undoable content edit to one page. */
export function editPage(nbId: string, pageId: string, fn: (p: Page) => Page, label = 'Edit') {
  const nb = getState().notebooks[nbId];
  const before = nb?.pages.find((p) => p.id === pageId);
  if (!nb || !before) return;
  const after = fn(before);
  if (after === before) return;
  H.record(nbId, { pageId, before, after, label });
  putNotebook(NB.updatePageIn(nb, pageId, () => after));
  setState((s) => ({ historyVersion: s.historyVersion + 1 }));
}

function applyHistory(nbId: string, redo: boolean) {
  const entry = redo ? H.popRedo(nbId) : H.popUndo(nbId);
  const nb = getState().notebooks[nbId];
  if (!entry || !nb) return;
  const target = redo ? entry.after : entry.before;
  if (!nb.pages.some((p) => p.id === entry.pageId)) {
    notify('That page no longer exists.', 'error');
    return;
  }
  putNotebook(NB.updatePageIn(nb, entry.pageId, (p) => ({ ...p, objects: target.objects, strokes: target.strokes, modifiedAt: Date.now() })));
  setState((s) => ({ historyVersion: s.historyVersion + 1 }));
  // Bring the changed page into view in the active pane if it shows this notebook.
  const pane = WS.activePane(getState().workspace);
  if (pane?.notebookId === nbId && pane.pageId !== entry.pageId) navigatePane(pane.id, entry.pageId);
}

export const undo = (nbId: string) => applyHistory(nbId, false);
export const redo = (nbId: string) => applyHistory(nbId, true);

/** Metadata edits (titles, bookmarks, order) are not part of undo history. */
function updatePageMeta(nbId: string, pageId: string, patch: Partial<Page>) {
  updateNotebook(nbId, (nb) => NB.updatePageIn(nb, pageId, (p) => ({ ...p, ...patch })));
}

export const renamePage = (nbId: string, pageId: string, title: string) => updatePageMeta(nbId, pageId, { title: title.trim() });
export const toggleBookmark = (nbId: string, pageId: string) => {
  const p = getState().notebooks[nbId]?.pages.find((x) => x.id === pageId);
  if (p) updatePageMeta(nbId, pageId, { bookmarked: !p.bookmarked });
};
export const setPageTemplate = (nbId: string, pageId: string, template: PaperTemplateId) => updatePageMeta(nbId, pageId, { template });

export function addPage(nbId: string, afterPageId?: string | null, paneId?: string): string | null {
  const nb = getState().notebooks[nbId];
  if (!nb) return null;
  const idx = afterPageId ? nb.pages.findIndex((p) => p.id === afterPageId) : nb.pages.length - 1;
  const { notebook, page } = NB.addPage(nb, idx < 0 ? nb.pages.length - 1 : idx);
  putNotebook(notebook);
  if (paneId) navigatePane(paneId, page.id);
  return page.id;
}

export function duplicatePage(nbId: string, pageId: string, paneId?: string) {
  const nb = getState().notebooks[nbId];
  const r = nb && NB.duplicatePage(nb, pageId);
  if (!r) return;
  putNotebook(r.notebook);
  if (paneId) navigatePane(paneId, r.page.id);
}

export function deletePage(nbId: string, pageId: string) {
  const nb = getState().notebooks[nbId];
  if (!nb) return;
  const r = NB.deletePage(nb, pageId);
  if (!r.ok) return notify(r.error, 'error');
  const idx = nb.pages.findIndex((p) => p.id === pageId);
  putNotebook(r.value);
  // Move any pane that showed the deleted page to its neighbour.
  const fallback = r.value.pages[Math.max(0, idx - 1)].id;
  let ws = getState().workspace;
  for (const t of ws.tabs) for (const p of t.panes) if (p.pageId === pageId) ws = WS.updatePane(ws, p.id, { pageId: fallback });
  setWorkspace(ws);
  notify('Page deleted');
}

export function movePage(nbId: string, from: number, to: number) {
  updateNotebook(nbId, (nb) => NB.movePage(nb, from, to));
}

/* ------------------------------------------------------------------ workspace */

export function setWorkspace(ws: Workspace) {
  if (ws === getState().workspace) return;
  setState((s) => ({ workspace: ws, expandedPaneId: s.expandedPaneId && WS.findPane(ws, s.expandedPaneId) ? s.expandedPaneId : null }));
  markWorkspaceDirty();
}

const wsOp = (fn: (ws: Workspace) => Workspace) => setWorkspace(fn(getState().workspace));

function wsResult(r: { ok: true; value: Workspace } | { ok: false; error: string }) {
  if (r.ok) setWorkspace(r.value);
  else notify(r.error, 'error');
  return r.ok;
}

function markOpened(nbId: string) {
  updateNotebook(nbId, (n) => ({ ...n, lastOpenedAt: Date.now() }), false);
}

/** Open a notebook: focus it if already open, otherwise open a new tab. */
export function openNotebook(nbId: string, opts: { newTab?: boolean; pageId?: string; index?: number } = {}) {
  const nb = getState().notebooks[nbId];
  if (!nb) return;
  const pageId = opts.pageId ?? nb.pages[0]?.id ?? null;
  markOpened(nbId);
  if (opts.newTab) {
    setWorkspace(WS.openInNewTab(getState().workspace, nbId, pageId, opts.index).ws);
  } else {
    const r = WS.openOrFocus(getState().workspace, nbId, pageId);
    setWorkspace(r.ws);
    if (opts.pageId) navigatePane(r.paneId, opts.pageId);
  }
  setState({ screen: 'editor' });
}

export const activateTab = (tabId: string) => wsOp((ws) => WS.activateTab(ws, tabId));
export const closeTab = (tabId: string) => wsOp((ws) => WS.closeTab(ws, tabId));
export const moveTab = (tabId: string, to: number) => wsOp((ws) => WS.moveTab(ws, tabId, to));
export const closeOtherTabs = (tabId: string) => wsOp((ws) => ({ ...ws, tabs: ws.tabs.filter((t) => t.id === tabId), activeTabId: tabId }));
export const setActivePane = (paneId: string) => wsOp((ws) => WS.setActivePane(ws, paneId));
export const closePane = (tabId: string, paneId: string) => wsOp((ws) => WS.closePane(ws, tabId, paneId));
export const detachPane = (tabId: string, paneId: string) => wsOp((ws) => WS.detachPane(ws, tabId, paneId));
export const setPaneSizes = (tabId: string, sizes: number[]) => wsOp((ws) => WS.setPaneSizes(ws, tabId, sizes));
export const updatePane = (paneId: string, patch: Parameters<typeof WS.updatePane>[2]) => wsOp((ws) => WS.updatePane(ws, paneId, patch));

export function splitWithNotebook(tabId: string, nbId: string, side: 'left' | 'right' = 'right') {
  const nb = getState().notebooks[nbId];
  if (!nb) return;
  markOpened(nbId);
  if (wsResult(WS.splitWithNotebook(getState().workspace, tabId, nbId, nb.pages[0]?.id ?? null, side))) setState({ screen: 'editor' });
}

export const splitDuplicate = (tabId: string, paneId: string) => wsResult(WS.splitDuplicate(getState().workspace, tabId, paneId));
export const mergeTabs = (src: string, dst: string, side: 'left' | 'right' = 'right') => wsResult(WS.mergeTabs(getState().workspace, src, dst, side));

export function toggleExpandPane(paneId: string) {
  setState((s) => ({ expandedPaneId: s.expandedPaneId === paneId ? null : paneId }));
}

let navNonce = 0;
export function navigatePane(paneId: string, pageId: string, highlight?: NavRequest['highlight']) {
  const req: NavRequest = { pageId, nonce: ++navNonce, highlight };
  setState((s) => ({ nav: { ...s.nav, [paneId]: req } }));
  wsOp((ws) => WS.setActivePane(WS.updatePane(ws, paneId, { pageId }), paneId));
}

export function goToSearchHit(hit: SearchHit) {
  const nb = getState().notebooks[hit.notebookId];
  if (!nb) return;
  const pageId = hit.pageId ?? nb.pages[0]?.id;
  markOpened(nb.id);
  const r = WS.openOrFocus(getState().workspace, nb.id, pageId);
  setWorkspace(r.ws);
  setState({ screen: 'editor' });
  if (pageId) {
    navigatePane(r.paneId, pageId, hit.objectId ? { objectId: hit.objectId, row: hit.cell?.row, col: hit.cell?.col } : undefined);
  }
}

/* ------------------------------------------------------------------ tools */

export function setTools(patch: Partial<ToolSettings>) {
  setState((s) => ({ tools: { ...s.tools, ...patch } }));
  markToolsDirty();
}

/* ------------------------------------------------------------------ import / export */

function download(filename: string, text: string) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const safeName = (s: string) => s.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-') || 'notebook';

export function exportNotebooks(ids?: string[]) {
  const s = getState();
  const list = ids ? ids.map((id) => s.notebooks[id]).filter(Boolean) : Object.values(s.notebooks).filter((n) => !n.deletedAt);
  const backup = createBackup(list, s.collections);
  const date = new Date().toISOString().slice(0, 10);
  const name = list.length === 1 && ids ? `${safeName(list[0].title)}-${date}.notebook.json` : `notebook-backup-${date}.json`;
  download(name, serializeBackup(backup));
  notify(list.length === 1 ? `Exported “${list[0].title}”` : `Exported ${list.length} notebooks`);
}

export async function importBackupText(text: string): Promise<number> {
  try {
    const backup = parseBackup(text);
    const s = getState();
    const { notebooks, collections } = prepareImport(backup, new Set(Object.keys(s.notebooks)), s.collections);
    if (collections.length) {
      setState({ collections: [...s.collections, ...collections] });
      markCollectionsDirty();
    }
    notebooks.forEach((n) => putNotebook(n, false));
    await flush();
    notify(`Imported ${notebooks.length} notebook${notebooks.length === 1 ? '' : 's'}`);
    return notebooks.length;
  } catch (e) {
    notify(e instanceof ImportError ? e.message : `Import failed: ${(e as Error).message}`, 'error');
    return 0;
  }
}

export function chooseImportFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.onchange = async () => {
    const f = input.files?.[0];
    if (f) await importBackupText(await f.text());
  };
  input.click();
}
