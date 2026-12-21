import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { createSeed } from '../src/persistence/seed';
import { createBackup, parseBackup, prepareImport, serializeBackup, BACKUP_VERSION } from '../src/model/serialize';
import { NotebookDb } from '../src/persistence/db';
import * as WS from '../src/model/workspace';
import { addStroke, createNotebook, deletePage, movePage, removeObject, addPage } from '../src/model/notebook';
import { strokeHit, simplifyPoints } from '../src/model/ink';
import { search } from '../src/search/search';
import { createTable, moveTable } from '../src/model/table';
import type { InkStroke, Page } from '../src/model/types';

const stroke = (pts: number[]): InkStroke => ({ id: 's1', tool: 'pen', color: '#000', width: 2, points: pts, hasPressure: false, createdAt: 0 });

describe('serialization', () => {
  it('round-trips a backup with a version number', () => {
    const { notebooks, collections } = createSeed();
    const text = serializeBackup(createBackup(notebooks, collections));
    const parsed = parseBackup(text);
    expect(parsed.version).toBe(BACKUP_VERSION);
    expect(parsed.notebooks).toEqual(JSON.parse(JSON.stringify(notebooks)));
  });
  it('rejects non-backups and corrupted tables', () => {
    expect(() => parseBackup('nope')).toThrow(/JSON/);
    expect(() => parseBackup('{"format":"x"}')).toThrow(/not a Notebook/);
    const { notebooks, collections } = createSeed();
    const b = JSON.parse(serializeBackup(createBackup(notebooks, collections)));
    const tbl = b.notebooks[0].pages[0].objects.find((o: { type: string }) => o.type === 'table');
    tbl.cells.pop();
    expect(() => parseBackup(JSON.stringify(b))).toThrow(/invalid table/);
  });
  it('rejects newer versions', () => {
    expect(() => parseBackup(JSON.stringify({ format: 'amt-notebook-backup', version: 99, notebooks: [] }))).toThrow(/newer/);
  });
  it('imports conflicting ids as copies', () => {
    const { notebooks, collections } = createSeed();
    const b = parseBackup(serializeBackup(createBackup(notebooks, collections)));
    const r = prepareImport(b, new Set([notebooks[0].id]), collections);
    expect(r.notebooks[0].id).not.toBe(notebooks[0].id);
    expect(r.notebooks[0].title).toMatch(/imported/);
    expect(r.notebooks[1].id).toBe(notebooks[1].id);
    expect(r.collections).toHaveLength(0);
  });
});

describe('IndexedDB persistence', () => {
  it('saves and loads notebooks, collections and workspace', async () => {
    const db = await NotebookDb.open();
    const seed = createSeed();
    await db.saveNotebooks(seed.notebooks);
    await db.saveCollections(seed.collections);
    await db.saveMeta('workspace', seed.workspace);
    const loaded = await db.loadAll();
    expect(loaded.notebooks.map((n) => n.id).sort()).toEqual(seed.notebooks.map((n) => n.id).sort());
    expect(loaded.collections).toHaveLength(3);
    expect(loaded.meta.workspace).toEqual(seed.workspace);
    await db.saveNotebooks([], [seed.notebooks[0].id]);
    expect((await db.loadAll()).notebooks).toHaveLength(2);
    db.close();
  });
});

describe('notebook ops', () => {
  const nb = () => createNotebook({ title: 'T', color: 'mint', motif: 'dots', collectionId: null, pageSizeId: 'a4', template: 'grid' });
  it('adds, moves and deletes pages; keeps at least one', () => {
    let n = nb();
    n = addPage(n).notebook;
    n = addPage(n).notebook;
    const ids = n.pages.map((p) => p.id);
    n = movePage(n, 0, 2);
    expect(n.pages.map((p) => p.id)).toEqual([ids[1], ids[2], ids[0]]);
    const one = createNotebook({ title: '', color: 'mint', motif: 'dots', collectionId: null, pageSizeId: 'a4', template: 'grid' });
    expect(deletePage(one, one.pages[0].id).ok).toBe(false);
    expect(one.title).toBe('Untitled notebook');
  });
  it('presets create starter pages', () => {
    const n = createNotebook({ title: 'L', color: 'mint', motif: 'dots', collectionId: null, pageSizeId: 'a4', template: 'grid', presetId: 'language' });
    expect(n.pages).toHaveLength(2);
    expect(n.pages[0].objects[0].type).toBe('table');
  });
  it('ink stays put when a table is moved or deleted', () => {
    const n = nb();
    const table = createTable({ x: 50, y: 50, rows: 2, cols: 2 });
    let page: Page = { ...n.pages[0], objects: [table] };
    page = addStroke(page, stroke([60, 60, 0.5, 200, 60, 0.5]));
    const before = page.strokes;
    page = { ...page, objects: [moveTable(table, 300, 400)] };
    expect(page.strokes).toBe(before);
    page = removeObject(page, table.id);
    expect(page.strokes[0].points).toEqual([60, 60, 0.5, 200, 60, 0.5]);
  });
});

describe('ink geometry', () => {
  it('hit-tests segments', () => {
    const s = stroke([0, 0, 0.5, 100, 0, 0.5]);
    expect(strokeHit(s, 50, 3, 2)).toBe(true);
    expect(strokeHit(s, 50, 20, 2)).toBe(false);
  });
  it('simplifies but keeps endpoints', () => {
    const p = simplifyPoints([0, 0, 0.5, 0.1, 0, 0.5, 0.2, 0, 0.5, 10, 0, 0.5]);
    expect(p.slice(0, 3)).toEqual([0, 0, 0.5]);
    expect(p.slice(-3)).toEqual([10, 0, 0.5]);
  });
});

describe('workspace', () => {
  it('opens tabs, splits, merges, detaches and restores', () => {
    let ws = WS.emptyWorkspace();
    const a = WS.openInNewTab(ws, 'A', 'pa');
    ws = a.ws;
    const b = WS.openInNewTab(ws, 'B', 'pb');
    ws = b.ws;
    expect(ws.tabs).toHaveLength(2);
    const m = WS.mergeTabs(ws, b.tabId, a.tabId);
    expect(m.ok).toBe(true);
    if (!m.ok) return;
    ws = m.value;
    expect(ws.tabs).toHaveLength(1);
    expect(ws.tabs[0].panes.map((p) => p.notebookId)).toEqual(['A', 'B']);
    expect(WS.splitDuplicate(ws, a.tabId, ws.tabs[0].panes[0].id).ok).toBe(false); // max panes
    ws = WS.detachPane(ws, a.tabId, ws.tabs[0].panes[1].id);
    expect(ws.tabs).toHaveLength(2);
    const d = WS.splitDuplicate(ws, a.tabId, ws.tabs[0].panes[0].id);
    expect(d.ok && d.value.tabs[0].panes.every((p) => p.notebookId === 'A')).toBe(true);
    ws = WS.moveTab(ws, ws.tabs[1].id, 0);
    expect(ws.tabs[0].panes[0].notebookId).toBe('B');
  });
  it('sanitizes panes whose notebooks are missing', () => {
    const seed = createSeed();
    const map = Object.fromEntries(seed.notebooks.map((n) => [n.id, n]));
    delete map['nb_planner'];
    const ws = WS.sanitizeWorkspace(seed.workspace, map);
    expect(ws.tabs[0].panes).toHaveLength(1);
    expect(ws.tabs[0].paneSizes).toEqual([1]);
  });
});

describe('search', () => {
  it('finds notebook titles, page titles and table cells', () => {
    const { notebooks } = createSeed();
    expect(search(notebooks, 'research')[0].kind).toBe('notebook');
    const cell = search(notebooks, 'chunking').find((h) => h.kind === 'table');
    expect(cell?.cell).toEqual({ row: 2, col: 0 });
    expect(search(notebooks, 'attention').some((h) => h.kind === 'page')).toBe(true);
  });
});
