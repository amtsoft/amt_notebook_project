import { describe, expect, it } from 'vitest';
import * as F from '../src/model/folders';
import { createBackup, parseBackup, prepareImport, serializeBackup } from '../src/model/serialize';
import type { Folder, Notebook } from '../src/model/types';
import { createSeed } from '../src/persistence/seed';

const fld = (id: string, collectionId: string, parentId: string | null, name = id): Folder => ({ id, name, collectionId, parentId, createdAt: 1 });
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
  it('drops orphans and duplicates, fixes bad parents and breaks cycles', () => {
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
    expect(ok.map((f) => f.id).sort()).toEqual(['a', 'b', 'd', 'e', 'x']);
    expect(ok.find((f) => f.id === 'd')!.parentId).toBeNull();
    expect(ok.find((f) => f.id === 'e')!.parentId).toBeNull();
    // no cycle remains
    for (const f of ok) expect(F.folderPath(ok, f.id).length).toBeLessThanOrEqual(ok.length);
    expect(ok.filter((f) => f.parentId === null).length).toBeGreaterThan(0);
  });
  it('clears a notebook folder that is missing or in another collection; old notebooks stay at the root', () => {
    expect(F.sanitizeNotebookFolder(nb('a', 'uni', 'nope'), tree()).folderId).toBeNull();
    expect(F.sanitizeNotebookFolder(nb('a', 'personal', 'vocab'), tree()).folderId).toBeNull();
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
    const one = parseBackup(serializeBackup(createBackup([notebooks[0]], collections, [], folders)));
    expect(one.folders.map((f) => f.id)).toEqual(['chinese', 'vocab']);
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
