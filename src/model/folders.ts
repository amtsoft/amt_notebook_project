/**
 * Library folders: pure operations and invariants.
 *
 * A *location* is a collection root ({ collectionId, folderId: null }) or a
 * folder inside it. Invariants (enforced by every operation and by sanitize):
 *   - every folder belongs to an existing collection;
 *   - a folder's parent is in the same collection and there are no cycles;
 *   - a notebook's folder (if any) is in the notebook's collection.
 */
import { newId } from './ids';
import { fail, ok, type Folder, type Notebook, type OpResult } from './types';

export interface Location {
  collectionId: string;
  folderId: string | null;
}

export const sameLocation = (a: Location, b: Location) => a.collectionId === b.collectionId && (a.folderId ?? null) === (b.folderId ?? null);

export const notebookLocation = (n: Notebook): Location | null => (n.collectionId ? { collectionId: n.collectionId, folderId: n.folderId ?? null } : null);

export function createFolder(name: string, at: Location): Folder {
  return { id: newId('fld'), name: name.trim() || 'New folder', collectionId: at.collectionId, parentId: at.folderId, createdAt: Date.now() };
}

export const childFolders = (folders: Folder[], at: Location) =>
  folders.filter((f) => f.collectionId === at.collectionId && (f.parentId ?? null) === (at.folderId ?? null)).sort((a, b) => a.name.localeCompare(b.name));

export const notebooksAt = (notebooks: Notebook[], at: Location) =>
  notebooks.filter((n) => !n.deletedAt && n.collectionId === at.collectionId && (n.folderId ?? null) === (at.folderId ?? null));

/** Folders from the collection root down to `id` (inclusive). */
export function folderPath(folders: Folder[], id: string | null): Folder[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const out: Folder[] = [];
  const seen = new Set<string>();
  let cur = id ? byId.get(id) : undefined;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.unshift(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return out;
}

/** Ids of `id` and every folder inside it. */
export function subtreeIds(folders: Folder[], id: string): Set<string> {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) {
      out.add(f.id);
      grew = true;
    }
  }
  return out;
}

export function canMoveFolder(folders: Folder[], id: string, to: Location): string | null {
  const f = folders.find((x) => x.id === id);
  if (!f) return 'Folder not found.';
  if (to.folderId) {
    const target = folders.find((x) => x.id === to.folderId);
    if (!target) return 'Destination folder not found.';
    if (target.collectionId !== to.collectionId) return 'Invalid destination.';
    if (subtreeIds(folders, id).has(to.folderId)) return 'A folder cannot be moved into itself or into one of its own folders.';
  }
  return null;
}

/**
 * Move a folder (with everything inside it). Moving to another collection
 * moves the whole subtree and its notebooks with it.
 */
export function moveFolder(folders: Folder[], notebooks: Notebook[], id: string, to: Location): OpResult<{ folders: Folder[]; notebooks: Notebook[] }> {
  const err = canMoveFolder(folders, id, to);
  if (err) return fail(err);
  const sub = subtreeIds(folders, id);
  const nextFolders = folders.map((f) => {
    if (f.id === id) return { ...f, parentId: to.folderId, collectionId: to.collectionId };
    if (sub.has(f.id) && f.collectionId !== to.collectionId) return { ...f, collectionId: to.collectionId };
    return f;
  });
  const nextNotebooks = notebooks.map((n) => (n.folderId && sub.has(n.folderId) && n.collectionId !== to.collectionId ? { ...n, collectionId: to.collectionId } : n));
  return ok({ folders: nextFolders, notebooks: nextNotebooks });
}

/**
 * Delete a folder without deleting anything inside it: its notebooks (including
 * ones in Trash) and its sub-folders move up to the folder's parent location.
 */
export function deleteFolder(folders: Folder[], notebooks: Notebook[], id: string): { folders: Folder[]; notebooks: Notebook[]; movedNotebooks: number; movedFolders: number } {
  const f = folders.find((x) => x.id === id);
  if (!f) return { folders, notebooks, movedNotebooks: 0, movedFolders: 0 };
  let movedFolders = 0;
  let movedNotebooks = 0;
  const nextFolders = folders
    .filter((x) => x.id !== id)
    .map((x) => {
      if (x.parentId !== id) return x;
      movedFolders++;
      return { ...x, parentId: f.parentId };
    });
  const nextNotebooks = notebooks.map((n) => {
    if (n.folderId !== id) return n;
    movedNotebooks++;
    return { ...n, folderId: f.parentId };
  });
  return { folders: nextFolders, notebooks: nextNotebooks, movedNotebooks, movedFolders };
}

/** Repair folder data from storage or a backup: drops orphans, fixes parents, breaks cycles, removes duplicate ids. */
export function sanitizeFolders(folders: Folder[], collectionIds: Set<string>): Folder[] {
  const seen = new Set<string>();
  const list = folders.filter((f) => {
    if (!f || typeof f.id !== 'string' || seen.has(f.id) || !collectionIds.has(f.collectionId)) return false;
    seen.add(f.id);
    return true;
  });
  const byId = new Map(list.map((f) => [f.id, { ...f, name: String(f.name || 'Folder'), parentId: f.parentId ?? null }]));
  for (const f of byId.values()) {
    const p = f.parentId ? byId.get(f.parentId) : undefined;
    if (f.parentId && (!p || p.collectionId !== f.collectionId)) f.parentId = null;
  }
  // Break cycles: walk up from each folder; if we come back to it, detach it.
  for (const f of byId.values()) {
    const visited = new Set<string>();
    let cur: Folder | undefined = f;
    while (cur?.parentId) {
      if (visited.has(cur.id)) break;
      visited.add(cur.id);
      if (cur.parentId === f.id) {
        f.parentId = null;
        break;
      }
      cur = byId.get(cur.parentId);
    }
  }
  return [...byId.values()];
}

/** Clear a notebook's folder when it no longer exists or belongs to another collection. */
export function sanitizeNotebookFolder(n: Notebook, folders: Folder[]): Notebook {
  if (!n.folderId) return n;
  const f = folders.find((x) => x.id === n.folderId);
  return f && f.collectionId === n.collectionId ? n : { ...n, folderId: null };
}

/* ---------------------------------------------------- ordering */

export type SortKey = 'custom' | 'modified' | 'created' | 'title' | 'opened';

export function sortNotebooks(list: Notebook[], sort: SortKey): Notebook[] {
  const by: Record<SortKey, (a: Notebook, b: Notebook) => number> = {
    custom: (a, b) => (a.sortIndex ?? Infinity) - (b.sortIndex ?? Infinity) || b.modifiedAt - a.modifiedAt,
    modified: (a, b) => b.modifiedAt - a.modifiedAt,
    created: (a, b) => b.createdAt - a.createdAt,
    opened: (a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0),
    title: (a, b) => a.title.localeCompare(b.title),
  };
  return [...list].sort(by[sort]);
}

/**
 * Custom order after moving `id` to `insertAt` within `orderedIds` (the
 * location's current order, which may not contain `id` yet when it comes from
 * elsewhere). Returns sortIndex values for every notebook in the location.
 */
export function reorder(orderedIds: string[], id: string, insertAt: number): Map<string, number> {
  const from = orderedIds.indexOf(id);
  const list = orderedIds.filter((x) => x !== id);
  const at = Math.max(0, Math.min(list.length, from >= 0 && from < insertAt ? insertAt - 1 : insertAt));
  list.splice(at, 0, id);
  return new Map(list.map((x, i) => [x, i]));
}

export const nextSortIndex = (inLocation: Notebook[]) => inLocation.reduce((m, n) => Math.max(m, n.sortIndex ?? -1), -1) + 1;
