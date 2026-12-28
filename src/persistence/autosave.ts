/**
 * Autosave: records what changed and writes it to IndexedDB after a short
 * pause. Notebook content, collections and the workspace are saved
 * independently so scrolling never rewrites notebook data.
 *
 * The workspace (open tabs, panes, page and scroll position, zoom) is small
 * and is saved sooner (WORKSPACE_DELAY). Because a browser does not finish
 * asynchronous IndexedDB writes reliably while a page unloads (Safari in
 * particular), every workspace save is also copied synchronously to
 * localStorage, and that copy is refreshed synchronously on pagehide and when
 * the page is hidden. At start-up the newer of the two copies is used.
 */
import type { Workspace } from '../model/types';
import { getState, setState } from '../state/store';
import { NotebookDb } from './db';
import { flushCellEdits } from '../table/editSession';
import { flushPanePositions } from '../workspace/positions';

const DELAY = 500;
const WORKSPACE_DELAY = 150;
export const WORKSPACE_SNAPSHOT_KEY = 'amt-notebook:workspace';

let db: NotebookDb | null = null;
const dirtyNotebooks = new Set<string>();
const deletedNotebooks = new Set<string>();
let collectionsDirty = false;
let foldersDirty = false;
let workspaceDirty = false;
let toolsDirty = false;
let timer: ReturnType<typeof setTimeout> | null = null;
/** Saves still being written (several can overlap; see flush()). */
const inFlight = new Set<Promise<void>>();

export function attachDb(d: NotebookDb | null) {
  db = d;
}

export const hasStorage = () => db !== null;
export const getDb = () => db;

let timerDue = 0;
function schedule(contentChange: boolean) {
  if (!db) return;
  if (contentChange && getState().save.state !== 'error') setState({ save: { ...getState().save, state: 'pending' } });
  // Content waits for a pause in editing; a workspace-only change is written sooner.
  const delay = contentChange || dirtyNotebooks.size || collectionsDirty || foldersDirty ? DELAY : WORKSPACE_DELAY;
  const due = Date.now() + delay;
  if (timer && !contentChange && timerDue <= due) return; // an earlier write is already due
  if (timer) clearTimeout(timer);
  timerDue = due;
  timer = setTimeout(() => void flush(), delay);
}

/** Synchronous copy of the workspace for unload (see the top of this file). */
export function writeWorkspaceSnapshot(ws: Workspace = getState().workspace) {
  try {
    localStorage.setItem(WORKSPACE_SNAPSHOT_KEY, JSON.stringify({ ...ws, savedAt: Date.now() }));
  } catch {
    /* storage unavailable or full: the IndexedDB copy still applies */
  }
}

export function readWorkspaceSnapshot(): Workspace | null {
  try {
    const raw = localStorage.getItem(WORKSPACE_SNAPSHOT_KEY);
    const v = raw ? (JSON.parse(raw) as Workspace) : null;
    return v && Array.isArray(v.tabs) ? v : null;
  } catch {
    return null;
  }
}

/** The newer of two saved workspaces (a copy without a date counts as oldest). */
export function newerWorkspace(a: Workspace | null | undefined, b: Workspace | null | undefined): Workspace | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return (b.savedAt ?? 0) > (a.savedAt ?? 0) ? b : a;
}

export function markNotebookDirty(id: string) {
  dirtyNotebooks.add(id);
  schedule(true);
}
export function markNotebookDeleted(id: string) {
  dirtyNotebooks.delete(id);
  deletedNotebooks.add(id);
  schedule(true);
}
export function markCollectionsDirty() {
  collectionsDirty = true;
  schedule(true);
}
export function markFoldersDirty() {
  foldersDirty = true;
  schedule(true);
}
export function markWorkspaceDirty() {
  workspaceDirty = true;
  schedule(false);
}
export function markToolsDirty() {
  toolsDirty = true;
  schedule(false);
}

/**
 * Write everything pending. The IndexedDB transactions are created before the
 * first await, so a flush started while the page unloads gets its writes
 * queued at once. A flush does not wait for an earlier one still in progress:
 * IndexedDB runs overlapping write transactions in the order they were
 * created, so a newer write always lands after an older one.
 */
export async function flush(): Promise<void> {
  if (!db) return;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  const s = getState();
  const nbIds = [...dirtyNotebooks];
  const delIds = [...deletedNotebooks];
  const cols = collectionsDirty;
  const flds = foldersDirty;
  const ws = workspaceDirty;
  const tools = toolsDirty;
  const workspace: Workspace = { ...s.workspace, savedAt: Date.now() };
  if (ws) writeWorkspaceSnapshot(s.workspace);
  dirtyNotebooks.clear();
  deletedNotebooks.clear();
  collectionsDirty = foldersDirty = workspaceDirty = toolsDirty = false;
  const contentWrite = nbIds.length > 0 || delIds.length > 0 || cols || flds;
  if (!contentWrite && !ws && !tools) return;
  if (contentWrite) setState({ save: { ...s.save, state: 'saving' } });

  const database = db;
  const saving = (async () => {
    try {
      // Start every write now, each in its own transaction, so a small workspace
      // write is not queued behind a large notebook write (matters during unload).
      const writes: Promise<unknown>[] = [];
      if (nbIds.length || delIds.length) {
        const nbs = nbIds.map((id) => s.notebooks[id]).filter(Boolean);
        writes.push(database.saveNotebooks(nbs, delIds));
      }
      if (cols) writes.push(database.saveCollections(s.collections));
      if (flds) writes.push(database.saveMeta('folders', s.folders));
      if (ws) writes.push(database.saveMeta('workspace', workspace));
      if (tools) writes.push(database.saveMeta('tools', { tools: s.tools, library: { layout: s.library.layout, sort: s.library.sort } }));
      await Promise.all(writes);
      // "Saved" only when no other save is still being written and nothing new is waiting.
      const othersBusy = inFlight.size > 1 || dirtyNotebooks.size > 0 || deletedNotebooks.size > 0 || collectionsDirty || foldersDirty;
      if ((contentWrite || getState().save.state === 'error') && !othersBusy) setState({ save: { state: 'saved', lastSavedAt: Date.now() } });
    } catch (e) {
      // Keep the work queued so "Retry" (or the next edit) writes it again.
      nbIds.forEach((id) => dirtyNotebooks.add(id));
      delIds.forEach((id) => deletedNotebooks.add(id));
      collectionsDirty ||= cols;
      foldersDirty ||= flds;
      workspaceDirty ||= ws;
      toolsDirty ||= tools;
      const message = (e as Error)?.name === 'QuotaExceededError'
        ? 'Storage is full. Export a backup and free some space.'
        : `Could not save: ${(e as Error)?.message ?? 'unknown error'}`;
      setState({ save: { state: 'error', message } });
    }
  })();
  inFlight.add(saving);
  await saving;
  inFlight.delete(saving);
}

/** Resolves when every save started so far has finished (tests and diagnostics). */
export const allSaved = () => Promise.all([...inFlight]).then(() => undefined);

export function retrySave() {
  void flush();
}

/** Write the workspace soon (navigation): pane positions first, then a short timer. */
export function saveWorkspaceSoon() {
  flushPanePositions();
  markWorkspaceDirty();
}

export function installUnloadFlush() {
  // Commit any cell being typed into and every pane's latest position, keep a
  // synchronous copy of the workspace, then write everything that is pending.
  const handler = () => {
    flushCellEdits();
    flushPanePositions();
    writeWorkspaceSnapshot();
    void flush();
  };
  window.addEventListener('pagehide', handler);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') handler();
  });
  window.addEventListener('beforeunload', (e) => {
    flushCellEdits();
    const st = getState().save.state;
    if (st === 'pending' || st === 'saving' || st === 'error') {
      void flush();
      e.preventDefault();
    }
  });
}
