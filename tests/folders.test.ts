import { describe, expect, it } from 'vitest';
import * as F from '../src/model/folders';
import { createBackup, parseBackup, prepareImport, serializeBackup } from '../src/model/serialize';
import type { Folder, Notebook } from '../src/model/types';
import { createSeed } from '../src/persistence/seed';

const fld = (id: string, collectionId: string | null, parentId: string | null, name = id): Folder => ({ id, name, collectionId, parentId, createdAt: 1 });
const nb = (id: string, collectionId: string | null, folderId: string | null = null, sortIndex?: number, modifiedAt = 1): Notebook => ({
  ...createSeed().notebooks[0], id, title: id, collectionId, folderId, sortIndex, modifiedAt, deletedAt: null,
});
// University ▸ Chinese ▸ Vocab ; University ▸ Research
const tree = () => [fld('chinese', 'uni', null), fld('vocab', 'uni', 'chinese'), fld('research', 'uni', null)];

describe('folder tree', () => {
  it('lists children, paths and subtrees', () => {
    const t = tree();
    expect(F.childFolders(t, { collectionId: 'uni', folderId: null }).map((f) => f.id)).toEqual(['chinese', 'research']);
    expect(F.folderPath(t, 'vocab').map((f) => f.id)).toEqual(['chinese', 'vocab']);
    expect([...F.subtreeIds(t, 'chinese')].sort()).toEqual(['chinese', 'vocab']);
  });
  it('creates folders at a location with a fallback name', () => {
    const f = F.createFolder('  ', { collectionId: 'uni', folderId: 'chinese' });
    expect(f).toMatchObject({ name: 'New folder', collectionId: 'uni', parentId: 'chinese' });
  });
});

describe('moving folders', () => {
  it('prevents moving a folder into itself or a descendant', () => {
    const t = tree();
    expect(F.canMoveFolder(t, 'chinese', { collectionId: 'uni', folderId: 'chinese' })).toMatch(/itself/);
    expect(F.canMoveFolder(t, 'chinese', { collectionId: 'uni', folderId: 'vocab' })).toMatch(/itself/);
    expect(F.moveFolder(t, [], 'chinese', { collectionId: 'uni', folderId: 'vocab' }).ok).toBe(false);
    expect(F.canMoveFolder(t, 'vocab', { collectionId: 'uni', folderId: 'research' })).toBeNull();
  });
  it('moves a subtree (and its notebooks) to another collection', () => {
    const r = F.moveFolder(tree(), [nb('a', 'uni', 'vocab'), nb('b', 'uni', 'research')], 'chinese', { collectionId: 'personal', folderId: null });
    if (!r.ok) throw new Error(r.error);
    expect(r.value.folders.filter((f) => f.collectionId === 'personal').map((f) => f.id).sort()).toEqual(['chinese', 'vocab']);
    expect(r.value.notebooks.find((n) => n.id === 'a')!.collectionId).toBe('personal');
    expect(r.value.notebooks.find((n) => n.id === 'b')!.collectionId).toBe('uni');
  });
});

describe('deleting folders', () => {
  it('never deletes notebooks: contents and subfolders move to the parent', () => {
    const nbs = [nb('a', 'uni', 'chinese'), { ...nb('t', 'uni', 'chinese'), deletedAt: 5 }];
    const r = F.deleteFolder(tree(), nbs, 'chinese');
    expect(r.folders.map((f) => f.id)).toEqual(['vocab', 'research']);
    expect(r.folders.find((f) => f.id === 'vocab')!.parentId).toBeNull();
    expect(r.notebooks.map((n) => n.folderId)).toEqual([null, null]); // including the one in Trash
    expect(r.notebooks).toHaveLength(2);
    expect([r.movedNotebooks, r.movedFolders]).toEqual([2, 1]);
  });
});

describe('sanitising stored data', () => {
  it('keeps folders with unknown collections (without one), fixes bad parents, breaks cycles and drops duplicates', () => {
    const bad: Folder[] = [
      fld('a', 'uni', 'b'),
      fld('b', 'uni', 'a'), // cycle a <-> b
      fld('c', 'gone', null), // missing collection
      fld('d', 'uni', 'missing'), // missing parent
      fld('e', 'uni', 'x'),
      fld('x', 'other', null), // parent in another collection
      fld('a', 'uni', null), // duplicate id
    ];
    const ok = F.sanitizeFolders(bad, new Set(['uni', 'other']));
    expect(ok.map((f) => f.id).sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'x']);
    expect(ok.find((f) => f.id === 'c')!.collectionId).toBeNull(); // kept, without the missing collection
    expect(ok.find((f) => f.id === 'd')!.parentId).toBeNull();
    // a sub-folder takes its top-level folder's collection
    expect(ok.find((f) => f.id === 'e')).toMatchObject({ parentId: 'x', collectionId: 'other' });
    // no cycle remains
    for (const f of ok) expect(F.folderPath(ok, f.id).length).toBeLessThanOrEqual(ok.length);
    expect(ok.filter((f) => f.parentId === null).length).toBeGreaterThan(0);
  });
  it('clears a missing folder; a notebook in a folder takes its collection; old notebooks stay at the root', () => {
    expect(F.sanitizeNotebookFolder(nb('a', 'uni', 'nope'), tree()).folderId).toBeNull();
    expect(F.sanitizeNotebookFolder(nb('a', 'personal', 'vocab'), tree())).toMatchObject({ folderId: 'vocab', collectionId: 'uni' });
    expect(F.sanitizeNotebookFolder(nb('a', 'uni', 'vocab'), tree()).folderId).toBe('vocab');
    const old = createSeed().notebooks[0];
    expect(old.folderId).toBeUndefined();
    expect(F.notebooksAt([old], { collectionId: old.collectionId!, folderId: null })).toHaveLength(1);
  });
});

describe('custom order', () => {
  it('sorts by sortIndex, with unordered notebooks after', () => {
    const l = F.sortNotebooks([nb('x', 'uni', null, undefined, 9), nb('b', 'uni', null, 1), nb('a', 'uni', null, 0)], 'custom');
    expect(l.map((n) => n.id)).toEqual(['a', 'b', 'x']);
    expect(F.sortNotebooks([nb('b', 'u'), nb('a', 'u')], 'title').map((n) => n.id)).toEqual(['a', 'b']);
  });
  it('reorders within a location and inserts items from elsewhere', () => {
    const ids = ['a', 'b', 'c', 'd'];
    const toMap = (m: Map<string, number>) => [...m.entries()].sort((x, y) => x[1] - y[1]).map(([k]) => k);
    expect(toMap(F.reorder(ids, 'a', 3))).toEqual(['b', 'c', 'a', 'd']); // drop before "d"
    expect(toMap(F.reorder(ids, 'd', 0))).toEqual(['d', 'a', 'b', 'c']);
    expect(toMap(F.reorder(ids, 'z', 2))).toEqual(['a', 'b', 'z', 'c', 'd']);
    expect(toMap(F.reorder(ids, 'b', 99))).toEqual(['a', 'c', 'd', 'b']);
  });
});

describe('backups', () => {
  it('include folders and restore them; older backups without folders still work', () => {
    const { notebooks, collections } = createSeed();
    const folders = [fld('chinese', 'col_university', null, 'Chinese'), fld('vocab', 'col_university', 'chinese', 'Vocabulary')];
    notebooks[0] = { ...notebooks[0], folderId: 'vocab', sortIndex: 3 };
    // single-notebook export carries its folder path
    const one = parseBackup(serializeBackup(createBackup([notebooks[0]], collections, [], folders, 'notebooks')));
    expect(one.folders.map((f) => f.id)).toEqual(['chinese', 'vocab']);
    expect(one.scope).toBe('notebooks');
    // restore into an empty library
    const r = prepareImport(one, new Set(), [], []);
    expect(r.folders.map((f) => f.name)).toEqual(['Chinese', 'Vocabulary']);
    expect(r.notebooks[0]).toMatchObject({ folderId: 'vocab', sortIndex: 3 });
    // restore where the folders exist already: reused, not duplicated
    const again = prepareImport(one, new Set([notebooks[0].id]), collections, folders);
    expect(again.folders).toEqual([]);
    expect(again.notebooks[0].folderId).toBe('vocab');
    // version-1 backup
    const v1 = parseBackup(JSON.stringify({ format: 'amt-notebook-backup', version: 1, exportedAt: 'x', notebooks: createSeed().notebooks, collections }));
    expect(v1.folders).toEqual([]);
    expect(prepareImport(v1, new Set(), collections, []).notebooks.every((n) => !n.folderId)).toBe(true);
  });
});

describe('folders without a collection (0.4)', () => {
  // Loose ▸ Inner (no collection) ; University ▸ Chinese
  const lib = () => [fld('loose', null, null, 'Loose'), fld('inner', null, 'loose', 'Inner'), fld('chinese', 'uni', null, 'Chinese')];

  it('creates top-level folders with no collection, and sub-folders inherit the parent collection', () => {
    expect(F.createFolder('Loose', F.ROOT)).toMatchObject({ collectionId: null, parentId: null });
    expect(F.createFolder('Sub', { collectionId: null, folderId: 'chinese' }, lib())).toMatchObject({ collectionId: 'uni', parentId: 'chinese' });
  });

  it('lists every top-level folder in Folders, and only a collection\'s own folders in that collection', () => {
    expect(F.topFolders(lib()).map((f) => f.id)).toEqual(['chinese', 'loose']);
    expect(F.childFolders(lib(), { collectionId: 'uni', folderId: null }).map((f) => f.id)).toEqual(['chinese']);
    expect(F.childFolders(lib(), F.ROOT).map((f) => f.id)).toEqual(['loose']);
    expect(F.childFolders(lib(), { collectionId: null, folderId: 'loose' }).map((f) => f.id)).toEqual(['inner']);
  });

  it('assigns a collection later, to the folder and everything inside it', () => {
    const nbs = [nb('n1', null, 'inner'), nb('n2', null, null)];
    const r = F.setFolderCollection(lib(), nbs, 'loose', 'uni');
    if (!r.ok) throw new Error(r.error);
    expect(r.value.folders.filter((f) => f.collectionId === 'uni').map((f) => f.id).sort()).toEqual(['chinese', 'inner', 'loose']);
    expect(r.value.notebooks.find((n) => n.id === 'n1')!.collectionId).toBe('uni');
    expect(r.value.notebooks.find((n) => n.id === 'n2')!.collectionId).toBeNull();
    // and removes it again
    const back = F.setFolderCollection(r.value.folders, r.value.notebooks, 'loose', null);
    if (!back.ok) throw new Error(back.error);
    expect(back.value.folders.find((f) => f.id === 'inner')!.collectionId).toBeNull();
    // a sub-folder's collection comes from its top-level folder
    expect(F.setFolderCollection(lib(), [], 'inner', 'uni').ok).toBe(false);
  });

  it('moving a folder into a folder of another collection moves its whole subtree there', () => {
    const r = F.moveFolder(lib(), [nb('n1', null, 'inner')], 'loose', { collectionId: null, folderId: 'chinese' });
    if (!r.ok) throw new Error(r.error);
    expect(r.value.folders.find((f) => f.id === 'loose')).toMatchObject({ parentId: 'chinese', collectionId: 'uni' });
    expect(r.value.folders.find((f) => f.id === 'inner')!.collectionId).toBe('uni');
    expect(r.value.notebooks[0].collectionId).toBe('uni');
    // still no cycles
    expect(F.canMoveFolder(r.value.folders, 'chinese', { collectionId: 'uni', folderId: 'inner' })).toMatch(/itself/);
  });

  it('deleting a collection keeps its folders and notebooks, without the collection', () => {
    const r = F.detachCollection(lib(), [nb('n1', 'uni', 'chinese'), nb('n2', 'uni', null), nb('n3', 'other', null)], 'uni');
    expect(r.folders.find((f) => f.id === 'chinese')!.collectionId).toBeNull();
    expect(r.notebooks.map((n) => [n.collectionId, n.folderId])).toEqual([[null, 'chinese'], [null, null], ['other', null]]);
  });

  it('places notebooks at a location: a folder, or a collection or library top level', () => {
    const nbs = [nb('a', 'uni', 'chinese'), nb('b', 'uni', null), nb('c', null, null), nb('d', null, 'loose')];
    expect(F.notebooksAt(nbs, { collectionId: 'uni', folderId: null }).map((n) => n.id)).toEqual(['b']);
    expect(F.notebooksAt(nbs, F.ROOT).map((n) => n.id)).toEqual(['c']);
    expect(F.notebooksAt(nbs, { collectionId: null, folderId: 'loose' }).map((n) => n.id)).toEqual(['d']);
    expect(F.parseLocationKey(F.locationKey({ collectionId: null, folderId: 'loose' }))).toEqual({ collectionId: null, folderId: 'loose' });
    expect(F.parseLocationKey('uni:')).toEqual({ collectionId: 'uni', folderId: null });
  });
});

describe('search scopes (0.4)', () => {
  const folders = [fld('loose', null, null), fld('inner', null, 'loose'), fld('chinese', 'uni', null)];
  const nbs = [nb('top', null, null), nb('in-loose', null, 'loose'), nb('deep', null, 'inner'), nb('uni-root', 'uni', null), nb('uni-chinese', 'uni', 'chinese'), { ...nb('trashed', 'uni', null), deletedAt: 1 }];
  const ids = (l: { id: string }[]) => l.map((x) => x.id).sort();
  it('Documents covers everything, a collection only its own content, a folder itself and its descendants', () => {
    expect(ids(F.notebooksInScope(nbs, folders, { kind: 'everything' }))).toEqual(['deep', 'in-loose', 'top', 'uni-chinese', 'uni-root']);
    expect(ids(F.notebooksInScope(nbs, folders, { kind: 'collection', collectionId: 'uni' }))).toEqual(['uni-chinese', 'uni-root']);
    expect(ids(F.notebooksInScope(nbs, folders, { kind: 'folder', folderId: 'loose' }))).toEqual(['deep', 'in-loose']);
    expect(ids(F.notebooksInScope(nbs, folders, { kind: 'all-folders' }))).toEqual(['deep', 'in-loose', 'uni-chinese']);
    expect(ids(F.foldersInScope(folders, { kind: 'collection', collectionId: 'uni' }))).toEqual(['chinese']);
    expect(ids(F.foldersInScope(folders, { kind: 'folder', folderId: 'loose' }))).toEqual(['inner']);
    expect(ids(F.foldersInScope(folders, { kind: 'everything' }))).toEqual(['chinese', 'inner', 'loose']);
  });
});

describe('full library backups (0.4)', () => {
  it('a library with exactly one notebook keeps every folder and collection, empty ones included', () => {
    const { notebooks, collections } = createSeed();
    const folders = [fld('empty-a', null, null, 'Empty A'), fld('empty-b', null, 'empty-a', 'Empty B'), fld('empty-c', 'col_projects', null, 'Empty C')];
    const one = [{ ...notebooks[0], sortIndex: 4 }];
    const b = parseBackup(serializeBackup(createBackup(one, collections, [], folders, 'library')));
    expect(b.scope).toBe('library');
    expect(b.notebooks).toHaveLength(1);
    expect(b.folders.map((f) => f.name).sort()).toEqual(['Empty A', 'Empty B', 'Empty C']);
    expect(b.collections.map((c) => c.id).sort()).toEqual(collections.map((c) => c.id).sort());
    // restoring into an empty browser rebuilds hierarchy, membership and order
    const r = prepareImport(b, new Set(), [], []);
    expect(r.collections).toHaveLength(collections.length);
    expect(r.folders.find((f) => f.id === 'empty-b')).toMatchObject({ parentId: 'empty-a', collectionId: null });
    expect(r.folders.find((f) => f.id === 'empty-c')!.collectionId).toBe('col_projects');
    expect(r.notebooks[0].sortIndex).toBe(4);
    // the same notebook exported on its own carries no unrelated folders or collections
    const single = parseBackup(serializeBackup(createBackup(one, collections, [], folders, 'notebooks')));
    expect(single.folders).toEqual([]);
    expect(single.collections.map((c) => c.id)).toEqual([one[0].collectionId]);
  });
  it('a library backup with no notebooks at all still restores its folders', () => {
    const b = parseBackup(serializeBackup(createBackup([], [], [], [fld('only', null, null, 'Only')], 'library')));
    expect(prepareImport(b, new Set(), [], []).folders.map((f) => f.name)).toEqual(['Only']);
  });
  it('0.3 backups (folders always in a collection, no scope) still import', () => {
    const { notebooks, collections } = createSeed();
    const legacy = JSON.stringify({ format: 'amt-notebook-backup', version: 2, exportedAt: 'x', notebooks: [{ ...notebooks[0], folderId: 'f1' }], collections, pdfs: [], folders: [{ id: 'f1', name: 'Week 1', collectionId: notebooks[0].collectionId, parentId: null, createdAt: 1 }] });
    const b = parseBackup(legacy);
    expect(b.scope).toBeUndefined();
    const r = prepareImport(b, new Set(), [], []);
    expect(r.folders[0]).toMatchObject({ id: 'f1', collectionId: notebooks[0].collectionId });
    expect(r.notebooks[0].folderId).toBe('f1');
  });
});
