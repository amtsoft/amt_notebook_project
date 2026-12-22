/**
 * All state changes go through these functions. Each one applies a pure model
 * operation, updates the store, and marks what needs saving.
 */
import * as NB from '../model/notebook';
import { newId } from '../model/ids';
import { createBackup, decodeBackupPdfs, ImportError, missingPdfIds, parseBackup, prepareImport, referencedPdfIds, serializeBackup } from '../model/serialize';
import { createPdfNotebook } from '../model/pdf';
import { contentId, looksLikePdf } from '../model/bytes';
import type { PdfFileRecord } from '../model/types';
import { acquireDocument, extractText, openPdfBytes, PdfError, readPageSizes, releaseDocument, rememberPassword, renderCover } from '../pdf/pdfRuntime';
import { allPdfIds, deletePdfIfUnused, ensureSpaceFor, getPdfRecord, loadAllPdfText, savePdfFile, savePdfText, StorageFullError } from '../persistence/pdfStore';
import type { Collection, CoverColor, Notebook, Page, PaperTemplateId, Workspace } from '../model/types';
import * as WS from '../model/workspace';
import { attachDb, markCollectionsDirty, markNotebookDeleted, markNotebookDirty, markToolsDirty, markWorkspaceDirty, flush } from '../persistence/autosave';
import { NotebookDb } from '../persistence/db';
import { createSeed } from '../persistence/seed';
import type { SearchHit } from '../search/search';
import * as H from './history';
import * as F from '../model/folders';
import type { Folder } from '../model/types';
import { markFoldersDirty } from '../persistence/autosave';
import { flushCellEdits } from '../table/editSession';
import { setCellText } from '../model/table';
import type { OpResult, TableObject } from '../model/types';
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
  booting ??= boot(factory).then(() => loadPdfText().catch(() => undefined));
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
    const collectionsLoaded = stored.collections;
    const folders = F.sanitizeFolders(Array.isArray(stored.meta.folders) ? (stored.meta.folders as Folder[]) : [], new Set(collectionsLoaded.map((c) => c.id)));
    const notebooks = Object.fromEntries(stored.notebooks.map((n) => [n.id, F.sanitizeNotebookFolder(n, folders)]));
    const savedTools = stored.meta.tools as { tools?: Partial<ToolSettings>; library?: { layout?: 'grid' | 'list'; sort?: SortKey } } | undefined;
    const workspace = WS.sanitizeWorkspace((stored.meta.workspace as Workspace) ?? WS.emptyWorkspace(), notebooks);
    setState((s) => ({
      ready: true,
      notebooks,
      collections: stored.collections.sort((a, b) => a.createdAt - b.createdAt),
      folders,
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

export const showLibrary = () => {
  flushCellEdits();
  setState({ screen: 'library' });
};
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

export function createNotebook(opts: NB.NewNotebookOptions & { folderId?: string | null }): Notebook {
  const nb = placeIn(NB.createNotebook(opts), opts.collectionId, opts.folderId ?? null);
  putNotebook(nb, false);
  return nb;
}

/** Put a new notebook at the end of a location (collection root or folder). */
function placeIn(nb: Notebook, collectionId: string | null, folderId: string | null): Notebook {
  if (!collectionId) return { ...nb, collectionId: null, folderId: null };
  const s = getState();
  const folder = folderId ? s.folders.find((f) => f.id === folderId && f.collectionId === collectionId) : undefined;
  const loc = { collectionId, folderId: folder?.id ?? null };
  return { ...nb, collectionId, folderId: loc.folderId, sortIndex: F.nextSortIndex(F.notebooksAt(Object.values(s.notebooks), loc)) };
}

export const renameNotebook = (id: string, title: string) =>
  updateNotebook(id, (n) => ({ ...n, title: title.trim() || n.title }));

export const toggleFavorite = (id: string) => updateNotebook(id, (n) => ({ ...n, favorite: !n.favorite }), false);

export const setNotebookCover = (id: string, cover: Notebook['cover']) => updateNotebook(id, (n) => ({ ...n, cover }));

export function moveToCollection(id: string, collectionId: string | null) {
  moveNotebookTo(id, collectionId ? { collectionId, folderId: null } : null);
}

/** Human-readable name of a location, e.g. "University / Chinese". */
export function locationName(loc: F.Location | null): string {
  const s = getState();
  if (!loc) return 'No collection';
  const col = s.collections.find((c) => c.id === loc.collectionId)?.name ?? 'Collection';
  return [col, ...F.folderPath(s.folders, loc.folderId).map((f) => f.name)].join(' / ');
}

/**
 * Move a notebook to a collection root or folder (null = no collection).
 * `insertAt` places it in the destination's custom order; otherwise it goes last.
 * Open tabs and split views keep working: they refer to the notebook, not its location.
 */
export function moveNotebookTo(id: string, loc: F.Location | null, insertAt?: number, quiet = false) {
  const s = getState();
  const nb = s.notebooks[id];
  if (!nb) return;
  if (!loc) {
    updateNotebook(id, (n) => ({ ...n, collectionId: null, folderId: null }), false);
    if (!quiet) notify('Removed from collection');
    return;
  }
  if (loc.folderId && !s.folders.some((f) => f.id === loc.folderId && f.collectionId === loc.collectionId)) {
    notify('That folder no longer exists.', 'error');
    return;
  }
  const here = F.sortNotebooks(F.notebooksAt(Object.values(s.notebooks), loc), 'custom').map((n) => n.id);
  const order = F.reorder(here, id, insertAt ?? here.length);
  for (const [nid, idx] of order) {
    if (nid === id) updateNotebook(nid, (n) => ({ ...n, collectionId: loc.collectionId, folderId: loc.folderId, sortIndex: idx }), false);
    else if (s.notebooks[nid].sortIndex !== idx) updateNotebook(nid, (n) => ({ ...n, sortIndex: idx }), false);
  }
  const moved = nb.collectionId !== loc.collectionId || (nb.folderId ?? null) !== loc.folderId;
  if (moved && !quiet) notify(`Moved “${nb.title}” to ${locationName(loc)}`);
}

/** Reorder within the current location (switches the library to Custom order). */
export function reorderNotebook(id: string, loc: F.Location, displayedIds: string[], insertAt: number) {
  const s = getState();
  // Freeze the order the user sees, then move.
  displayedIds.forEach((nid, i) => s.notebooks[nid] && s.notebooks[nid].sortIndex !== i && updateNotebook(nid, (n) => ({ ...n, sortIndex: i }), false));
  moveNotebookTo(id, loc, insertAt, true);
  if (s.library.sort !== 'custom') {
    setLibrary({ sort: 'custom' });
    notify('Sorting switched to Custom order');
  }
}

/* ------------------------------------------------------------------ folders */

export function createFolder(name: string, at: F.Location): Folder {
  const f = F.createFolder(name, at);
  setState((s) => ({ folders: [...s.folders, f] }));
  markFoldersDirty();
  return f;
}

export function renameFolder(id: string, name: string) {
  if (!name.trim()) return;
  setState((s) => ({ folders: s.folders.map((f) => (f.id === id ? { ...f, name: name.trim() } : f)) }));
  markFoldersDirty();
}

export function moveFolder(id: string, to: F.Location): boolean {
  const s = getState();
  const r = F.moveFolder(s.folders, Object.values(s.notebooks), id, to);
  if (!r.ok) {
    notify(r.error, 'error');
    return false;
  }
  setState({ folders: r.value.folders });
  markFoldersDirty();
  for (const n of r.value.notebooks) if (n !== s.notebooks[n.id]) updateNotebook(n.id, () => n, false);
  notify(`Moved folder to ${locationName(to)}`);
  return true;
}

/** Delete a folder; its notebooks and sub-folders move up to its parent. */
export function deleteFolder(id: string) {
  const s = getState();
  const f = s.folders.find((x) => x.id === id);
  if (!f) return;
  const r = F.deleteFolder(s.folders, Object.values(s.notebooks), id);
  setState((st) => ({
    folders: r.folders,
    library:
      st.library.section.kind === 'collection' && st.library.section.folderId && F.folderPath(s.folders, st.library.section.folderId).some((x) => x.id === id)
        ? { ...st.library, section: { kind: 'collection', id: f.collectionId, folderId: f.parentId } }
        : st.library,
  }));
  markFoldersDirty();
  for (const n of r.notebooks) if (n !== s.notebooks[n.id]) updateNotebook(n.id, () => n, false);
  notify(`Deleted folder “${f.name}”. ${r.movedNotebooks} notebook(s) and ${r.movedFolders} folder(s) moved to ${locationName({ collectionId: f.collectionId, folderId: f.parentId })}.`);
}

export function trashNotebook(id: string) {
  const nb = getState().notebooks[id];
  if (!nb) return;
  updateNotebook(id, (n) => ({ ...n, deletedAt: Date.now() }), false);
  setWorkspace(WS.removeNotebookFromWorkspace(getState().workspace, id, getState().notebooks));
  notify(`“${nb.title}” moved to Trash`);
}

export function restoreNotebook(id: string) {
  // Back to its folder if that still exists, otherwise to the collection root.
  updateNotebook(id, (n) => F.sanitizeNotebookFolder({ ...n, deletedAt: null }, getState().folders), false);
  notify('Notebook restored');
}

export function deleteForever(id: string) {
  const gone = getState().notebooks[id];
  setState((s) => {
    const notebooks = { ...s.notebooks };
    delete notebooks[id];
    return { notebooks };
  });
  H.clearHistory(id);
  markNotebookDeleted(id);
  // Remove the original PDF file once nothing else refers to it.
  if (gone) for (const pdfId of referencedPdfIds([gone])) void deletePdfIfUnused(pdfId, Object.values(getState().notebooks));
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
    .forEach((n) => updateNotebook(n.id, (x) => ({ ...x, collectionId: null, folderId: null }), false));
  if (getState().folders.some((f) => f.collectionId === id)) {
    setState((s) => ({ folders: s.folders.filter((f) => f.collectionId !== id) }));
    markFoldersDirty();
  }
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

export const undo = (nbId: string) => {
  flushCellEdits();
  applyHistory(nbId, false);
};
export const redo = (nbId: string) => {
  flushCellEdits();
  applyHistory(nbId, true);
};

/**
 * Apply an undoable change to one table, always starting from the table as it
 * is *now* in the store (never from a snapshot captured by a component).
 * Returns the error message if the operation was refused.
 */
export function editTable(nbId: string, pageId: string, tableId: string, fn: (t: TableObject) => OpResult<TableObject> | TableObject, label: string): string | null {
  let error: string | null = null;
  editPage(
    nbId,
    pageId,
    (p) => {
      const cur = p.objects.find((o): o is TableObject => o.type === 'table' && o.id === tableId);
      if (!cur) {
        error = 'This table no longer exists.';
        return p;
      }
      const r = fn(cur);
      const res = 'ok' in r ? r : { ok: true as const, value: r };
      if (!res.ok) {
        error = res.error;
        return p;
      }
      return res.value === cur ? p : NB.replaceObject(p, res.value);
    },
    label,
  );
  return error;
}

/** Targeted cell write: changes only this cell's text in the current table. */
export function setTableCellText(nbId: string, pageId: string, tableId: string, row: number, col: number, text: string) {
  return editTable(nbId, pageId, tableId, (t) => setCellText(t, row, col, text), 'Edit cell');
}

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

export const activateTab = (tabId: string) => {
  flushCellEdits();
  wsOp((ws) => WS.activateTab(ws, tabId));
};
export const closeTab = (tabId: string) => {
  flushCellEdits();
  wsOp((ws) => WS.closeTab(ws, tabId));
};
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

export async function exportNotebooks(ids?: string[]) {
  flushCellEdits();
  const s = getState();
  const list = ids ? ids.map((id) => s.notebooks[id]).filter(Boolean) : Object.values(s.notebooks).filter((n) => !n.deletedAt);
  const pdfs: PdfFileRecord[] = [];
  for (const pdfId of referencedPdfIds(list)) {
    const rec = await getPdfRecord(pdfId);
    if (rec) pdfs.push(rec);
    else notify('One PDF file could not be found and was left out of the backup; its annotations are included.', 'error');
  }
  const backup = createBackup(list, s.collections, pdfs, s.folders);
  const date = new Date().toISOString().slice(0, 10);
  const name = list.length === 1 && ids ? `${safeName(list[0].title)}-${date}.notebook.json` : `notebook-backup-${date}.json`;
  download(name, serializeBackup(backup));
  notify(list.length === 1 ? `Exported “${list[0].title}”` : `Exported ${list.length} notebooks`);
}

export async function importBackupText(text: string): Promise<number> {
  try {
    const backup = parseBackup(text);
    // PDFs first: write each original file once (ids are content hashes, so duplicates are skipped).
    const existing = await allPdfIds();
    const files = decodeBackupPdfs(backup).filter((p) => !existing.has(p.id));
    await ensureSpaceFor(files.reduce((a, p) => a + p.size, 0));
    for (const f of files) await savePdfFile(f);
    const missing = missingPdfIds(backup, existing);
    const s = getState();
    const { notebooks, collections, folders } = prepareImport(backup, new Set(Object.keys(s.notebooks)), s.collections, s.folders);
    if (collections.length) {
      setState({ collections: [...s.collections, ...collections] });
      markCollectionsDirty();
    }
    if (folders.length) {
      setState((st) => ({ folders: [...st.folders, ...folders] }));
      markFoldersDirty();
    }
    notebooks.forEach((n) => putNotebook(n, false));
    await flush();
    files.forEach((f) => void ensurePdfText(f.id, f.name));
    if (missing.length) notify(`Imported ${notebooks.length} notebook(s). ${missing.length} PDF file(s) were not in the backup, so those pages show annotations only.`, 'error');
    else notify(`Imported ${notebooks.length} notebook${notebooks.length === 1 ? '' : 's'}${files.length ? ` and ${files.length} PDF${files.length === 1 ? '' : 's'}` : ''}`);
    return notebooks.length;
  } catch (e) {
    notify(e instanceof ImportError || e instanceof StorageFullError ? e.message : `Import failed: ${(e as Error).message}`, 'error');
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

/* ------------------------------------------------------------------ PDFs */

const MAX_PDF_BYTES = 500 * 1024 * 1024;

/** Import a PDF file as a new library entry. Returns the notebook id, or null on failure. */
export async function importPdfFile(file: File, collectionId: string | null = null, folderId: string | null = null): Promise<string | null> {
  const label = file.name || 'document.pdf';
  try {
    if (file.size > MAX_PDF_BYTES) throw new PdfError('invalid', `“${label}” is larger than 500 MB, which this prototype does not support.`);
    const bytes = await file.arrayBuffer();
    if (!looksLikePdf(bytes)) throw new PdfError('invalid', `“${label}” is not a PDF file.`);
    await ensureSpaceFor(bytes.byteLength);
    notify(`Opening “${label}”…`);
    const { doc, password } = await openPdfBytes(bytes, label);
    try {
      const sizes = await readPageSizes(doc, (done, total) => total > 40 && notify(`Reading pages… ${done} / ${total}`));
      if (!sizes.length) throw new PdfError('invalid', `“${label}” has no pages.`);
      const cover = await renderCover(doc).catch(() => undefined);
      const id = await contentId(bytes, () => newId('pdf'));
      if (password) rememberPassword(id, password);
      const rec: PdfFileRecord = { id, name: label, size: bytes.byteLength, pageCount: sizes.length, data: bytes, createdAt: Date.now() };
      // The original file is written once, before the notebook that refers to it.
      if (!(await allPdfIds()).has(id)) await savePdfFile(rec);
      const nb = placeIn(createPdfNotebook({ title: '', fileName: label, pdfId: id, pageSizesPt: sizes, coverImage: cover, collectionId }), collectionId, folderId);
      putNotebook(nb, false);
      await flush();
      notify(`Imported “${nb.title}” (${sizes.length} page${sizes.length === 1 ? '' : 's'})`);
      void ensurePdfText(id, label);
      return nb.id;
    } finally {
      void doc.destroy();
    }
  } catch (e) {
    const msg = e instanceof PdfError || e instanceof StorageFullError ? e.message : `Could not import “${label}”: ${(e as Error)?.message ?? 'unknown error'}`;
    notify(msg, 'error');
    return null;
  }
}

export function choosePdfFile(collectionId: string | null = null, folderId: string | null = null) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.pdf,application/pdf';
  input.multiple = true;
  input.onchange = async () => {
    for (const f of Array.from(input.files ?? [])) await importPdfFile(f, collectionId, folderId);
  };
  input.click();
}

const extracting = new Set<string>();
/** Extract selectable text for search, in the background, once per PDF. */
export async function ensurePdfText(pdfId: string, label: string) {
  if (getState().pdfText[pdfId] || extracting.has(pdfId)) return;
  extracting.add(pdfId);
  try {
    const doc = await acquireDocument(pdfId, label);
    try {
      const pages = await extractText(doc);
      setState((s) => ({ pdfText: { ...s.pdfText, [pdfId]: pages } }));
      await savePdfText(pdfId, pages);
    } finally {
      releaseDocument(pdfId);
    }
  } catch {
    // Text is only for search; a locked or damaged file simply stays unsearchable.
  } finally {
    extracting.delete(pdfId);
  }
}

/** After boot: load stored PDF text, and extract text for PDFs that have none yet. */
export async function loadPdfText() {
  const text = await loadAllPdfText();
  setState({ pdfText: text });
  const nbs = Object.values(getState().notebooks).filter((n) => n.source?.kind === 'pdf' && !n.deletedAt);
  for (const n of nbs) if (n.source && !text[n.source.pdfId]) void ensurePdfText(n.source.pdfId, n.source.fileName);
}
