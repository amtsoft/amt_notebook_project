/**
 * Autosave: records what changed and writes it to IndexedDB after a short
 * pause. Notebook content, collections and the workspace are saved
 * independently so scrolling never rewrites notebook data.
 */
import { getState, setState } from '../state/store';
import { NotebookDb } from './db';
import { flushCellEdits } from '../table/editSession';

const DELAY = 500;

let db: NotebookDb | null = null;
const dirtyNotebooks = new Set<string>();
const deletedNotebooks = new Set<string>();
let collectionsDirty = false;
let foldersDirty = false;
let workspaceDirty = false;
let toolsDirty = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let saving: Promise<void> | null = null;

export function attachDb(d: NotebookDb | null) {
  db = d;
}

export const hasStorage = () => db !== null;
export const getDb = () => db;

function schedule(contentChange: boolean) {
  if (!db) return;
  if (contentChange && getState().save.state !== 'error') setState({ save: { ...getState().save, state: 'pending' } });
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flush(), DELAY);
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

export async function flush(): Promise<void> {
  if (!db) return;
  if (saving) {
    await saving;
    if (!dirtyNotebooks.size && !deletedNotebooks.size && !collectionsDirty && !foldersDirty && !workspaceDirty && !toolsDirty) return;
  }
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
  dirtyNotebooks.clear();
  deletedNotebooks.clear();
  collectionsDirty = foldersDirty = workspaceDirty = toolsDirty = false;
  const contentWrite = nbIds.length > 0 || delIds.length > 0 || cols || flds;
  if (!contentWrite && !ws && !tools) return;
  if (contentWrite) setState({ save: { ...s.save, state: 'saving' } });

  const database = db;
  saving = (async () => {
    try {
      if (nbIds.length || delIds.length) {
        const nbs = nbIds.map((id) => s.notebooks[id]).filter(Boolean);
        await database.saveNotebooks(nbs, delIds);
      }
      if (cols) await database.saveCollections(s.collections);
      if (flds) await database.saveMeta('folders', s.folders);
      if (ws) await database.saveMeta('workspace', s.workspace);
      if (tools) await database.saveMeta('tools', { tools: s.tools, library: { layout: s.library.layout, sort: s.library.sort } });
      if (contentWrite || getState().save.state === 'error') setState({ save: { state: 'saved', lastSavedAt: Date.now() } });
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
  await saving;
  saving = null;
}

export function retrySave() {
  void flush();
}

export function installUnloadFlush() {
  // Commit any cell being typed into, then write everything that is pending.
  const handler = () => {
    flushCellEdits();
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
