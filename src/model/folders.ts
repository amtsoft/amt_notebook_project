/**
 * Library folders: pure operations and invariants.
 *
 * Folders form one tree for the whole library (shown in the Folders section).
 * Collection membership is a separate, optional property: every notebook and
 * folder belongs to at most one collection.
 *
 * Invariants (enforced by every operation and by sanitize):
 *   - a folder's parent exists and there are no cycles;
 *   - a folder has the same collection as its parent, so a top-level folder
 *     decides the collection of everything inside it (null = no collection);
 *   - a notebook inside a folder has that folder's collection.
 *
 * A *location* is where a notebook or folder can be put:
 *   { collectionId, folderId: null }   the top level of a collection (or, with
 *                                      collectionId null, of the unfiled library)
 *   { collectionId, folderId }         inside a folder; collectionId is the folder's
 */
import { newId } from './ids';
import { fail, ok, type Folder, type Notebook, type OpResult } from './types';

export interface Location {
  collectionId: string | null;
  folderId: string | null;
}

export const ROOT: Location = { collectionId: null, folderId: null };

/** Stable string form of a location, used for drop targets and React keys. */
export const locationKey = (l: Location) => `${l.collectionId ?? ''}:${l.folderId ?? ''}`;
export function parseLocationKey(v: string): Location {
  const i = v.indexOf(':');
  const c = i < 0 ? v : v.slice(0, i);
  const f = i < 0 ? '' : v.slice(i + 1);
  return { collectionId: c || null, folderId: f || null };
}

export const sameLocation = (a: Location, b: Location) =>
  (a.folderId ?? null) === (b.folderId ?? null) && (a.folderId ? true : (a.collectionId ?? null) === (b.collectionId ?? null));

export const notebookLocation = (n: Notebook): Location => ({ collectionId: n.collectionId ?? null, folderId: n.folderId ?? null });

/** Is the notebook directly at this location (not in a sub-folder)? */
export const isAt = (n: Notebook, at: Location) =>
  at.folderId ? n.folderId === at.folderId : !n.folderId && (n.collectionId ?? null) === (at.collectionId ?? null);

/** The collection a new item at `at` gets: the folder's when inside one. */
export function collectionOf(folders: Folder[], at: Location): string | null {
  const f = at.folderId ? folders.find((x) => x.id === at.folderId) : undefined;
  return f ? (f.collectionId ?? null) : (at.collectionId ?? null);
}

export function createFolder(name: string, at: Location, folders: Folder[] = []): Folder {
  return {
    id: newId('fld'),
    name: name.trim() || 'New folder',
    collectionId: collectionOf(folders, at),
    parentId: at.folderId,
    createdAt: Date.now(),
  };
}

const byName = (a: Folder, b: Folder) => a.name.localeCompare(b.name);

/** Folders directly at a location. At a collection's top level: its top-level folders. */
export const childFolders = (folders: Folder[], at: Location) =>
  folders
    .filter((f) => (at.folderId ? f.parentId === at.folderId : !f.parentId && (f.collectionId ?? null) === (at.collectionId ?? null)))
    .sort(byName);

/** Every top-level folder in the library, whatever its collection (the Folders section). */
export const topFolders = (folders: Folder[]) => folders.filter((f) => !f.parentId).sort(byName);

export const notebooksAt = (notebooks: Notebook[], at: Location) => notebooks.filter((n) => !n.deletedAt && isAt(n, at));

/** Folders from the top level down to `id` (inclusive). */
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
    for (const f of folders)
      if (f.parentId && out.has(f.parentId) && !out.has(f.id)) {
        out.add(f.id);
        grew = true;
      }
  }
  return out;
}

/* ---------------------------------------------------- scopes (search and counts) */

export type Scope =
  | { kind: 'everything' }
  | { kind: 'collection'; collectionId: string }
  | { kind: 'folder'; folderId: string }
  | { kind: 'all-folders' };

/** Notebooks within a scope, at any depth. */
export function notebooksInScope(notebooks: Notebook[], folders: Folder[], scope: Scope): Notebook[] {
  const live = notebooks.filter((n) => !n.deletedAt);
  switch (scope.kind) {
    case 'everything':
      return live;
    case 'collection':
      return live.filter((n) => n.collectionId === scope.collectionId);
    case 'all-folders': {
      const ids = new Set(folders.map((f) => f.id));
      return live.filter((n) => n.folderId && ids.has(n.folderId));
    }
    case 'folder': {
      const inside = subtreeIds(folders, scope.folderId);
      return live.filter((n) => n.folderId && inside.has(n.folderId));
    }
  }
}

/** Folders within a scope, at any depth (a folder scope excludes the folder itself). */
export function foldersInScope(folders: Folder[], scope: Scope): Folder[] {
  switch (scope.kind) {
    case 'everything':
    case 'all-folders':
      return folders;
    case 'collection':
      return folders.filter((f) => f.collectionId === scope.collectionId);
    case 'folder': {
      const inside = subtreeIds(folders, scope.folderId);
      return folders.filter((f) => f.id !== scope.folderId && inside.has(f.id));
    }
  }
}

/* ---------------------------------------------------- moving and deleting */

export function canMoveFolder(folders: Folder[], id: string, to: Location): string | null {
  const f = folders.find((x) => x.id === id);
  if (!f) return 'Folder not found.';
  if (to.folderId) {
    if (!folders.some((x) => x.id === to.folderId)) return 'Destination folder not found.';
    if (subtreeIds(folders, id).has(to.folderId)) return 'A folder cannot be moved into itself or into one of its own folders.';
  }
  return null;
}

/**
 * Move a folder with everything inside it. The folder takes the destination's
 * collection (the parent folder's, or the collection named by a top-level
 * location), and so do all its sub-folders and notebooks.
 */
export function moveFolder(folders: Folder[], notebooks: Notebook[], id: string, to: Location): OpResult<{ folders: Folder[]; notebooks: Notebook[] }> {
  const err = canMoveFolder(folders, id, to);
  if (err) return fail(err);
  const col = collectionOf(folders, to);
  const sub = subtreeIds(folders, id);
  const nextFolders = folders.map((f) => {
    if (f.id === id) return { ...f, parentId: to.folderId, collectionId: col };
    if (sub.has(f.id) && (f.collectionId ?? null) !== col) return { ...f, collectionId: col };
    return f;
  });
  const nextNotebooks = notebooks.map((n) => (n.folderId && sub.has(n.folderId) && (n.collectionId ?? null) !== col ? { ...n, collectionId: col } : n));
  return ok({ folders: nextFolders, notebooks: nextNotebooks });
}

/**
 * Put a top-level folder (and everything inside it) in a collection, or take it
 * out of one. A sub-folder's collection comes from its top-level folder.
 */
export function setFolderCollection(folders: Folder[], notebooks: Notebook[], id: string, collectionId: string | null): OpResult<{ folders: Folder[]; notebooks: Notebook[] }> {
  const f = folders.find((x) => x.id === id);
  if (!f) return fail('Folder not found.');
  if (f.parentId) return fail('This folder is inside another folder, so it is in the same collection as that folder.');
  return moveFolder(folders, notebooks, id, { collectionId, folderId: null });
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

/** A collection was deleted: its folders and notebooks stay where they are, without a collection. */
export function detachCollection(folders: Folder[], notebooks: Notebook[], collectionId: string) {
  return {
    folders: folders.map((f) => (f.collectionId === collectionId ? { ...f, collectionId: null } : f)),
    notebooks: notebooks.map((n) => (n.collectionId === collectionId ? { ...n, collectionId: null } : n)),
  };
}

/* ---------------------------------------------------- repair */

/**
 * Repair folder data from storage or a backup: removes malformed and duplicate
 * entries, clears unknown collections and parents, breaks cycles, and makes
 * every folder share its top-level folder's collection. Folders are never
 * dropped for having an unknown collection; they lose the membership instead.
 */
export function sanitizeFolders(folders: Folder[], collectionIds: Set<string>): Folder[] {
  const seen = new Set<string>();
  const list = (Array.isArray(folders) ? folders : []).filter((f) => {
    if (!f || typeof f.id !== 'string' || seen.has(f.id)) return false;
    seen.add(f.id);
    return true;
  });
  const byId = new Map(
    list.map((f) => [
      f.id,
      {
        ...f,
        name: String(f.name || 'Folder'),
        parentId: typeof f.parentId === 'string' ? f.parentId : null,
        collectionId: typeof f.collectionId === 'string' && collectionIds.has(f.collectionId) ? f.collectionId : null,
        createdAt: Number(f.createdAt) || Date.now(),
      } as Folder,
    ]),
  );
  for (const f of byId.values()) if (f.parentId && !byId.has(f.parentId)) f.parentId = null;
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
  // Every folder takes the collection of its top-level folder.
  for (const f of byId.values()) {
    let top: Folder = f;
    const guard = new Set<string>();
    while (top.parentId && !guard.has(top.id)) {
      guard.add(top.id);
      top = byId.get(top.parentId) ?? top;
    }
    f.collectionId = top.collectionId ?? null;
  }
  return [...byId.values()];
}

/** A notebook in a folder takes the folder's collection; a missing folder is cleared. */
export function sanitizeNotebookFolder(n: Notebook, folders: Folder[]): Notebook {
  if (!n.folderId) return n;
  const f = folders.find((x) => x.id === n.folderId);
  if (!f) return { ...n, folderId: null };
  return (n.collectionId ?? null) === (f.collectionId ?? null) ? n : { ...n, collectionId: f.collectionId ?? null };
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
