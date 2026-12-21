import { describe, expect, it } from 'vitest';
import {
  createTable, mergeRange, splitCell, insertRow, insertColumn, deleteRow, deleteColumn,
  validateTable, expandRange, cellAt, setCellText, resizeTable, tableSize, setRangeBackground, clearRange,
} from '../src/model/table';
import type { TableObject } from '../src/model/types';

const t3 = () => createTable({ x: 0, y: 0, rows: 3, cols: 3 });
const must = <T,>(r: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

describe('table creation', () => {
  it('creates a valid grid of 1x1 cells', () => {
    const t = t3();
    expect(t.cells).toHaveLength(9);
    expect(validateTable(t)).toBeNull();
  });
  it('clamps silly sizes', () => {
    const t = createTable({ x: 0, y: 0, rows: 0, cols: 500 });
    expect(t.rowHeights.length).toBe(1);
    expect(t.colWidths.length).toBe(20);
  });
});

describe('merge', () => {
  it('merges a rectangular range and keeps text', () => {
    let t = setCellText(t3(), 0, 0, 'A');
    t = setCellText(t, 1, 1, 'B');
    const m = must(mergeRange(t, { r1: 0, c1: 0, r2: 1, c2: 1 }));
    expect(validateTable(m)).toBeNull();
    expect(m.cells).toHaveLength(6);
    const c = cellAt(m, 1, 1)!;
    expect(c).toMatchObject({ row: 0, col: 0, rowSpan: 2, colSpan: 2, text: 'A\nB' });
  });
  it('accepts reversed ranges', () => {
    const m = must(mergeRange(t3(), { r1: 2, c1: 2, r2: 1, c2: 1 }));
    expect(cellAt(m, 1, 1)).toMatchObject({ row: 1, col: 1, rowSpan: 2, colSpan: 2 });
  });
  it('refuses a single cell', () => {
    expect(mergeRange(t3(), { r1: 1, c1: 1, r2: 1, c2: 1 }).ok).toBe(false);
  });
  it('refuses ranges that cut through a merged cell', () => {
    const m = must(mergeRange(t3(), { r1: 0, c1: 0, r2: 1, c2: 1 }));
    const r = mergeRange(m, { r1: 1, c1: 1, r2: 2, c2: 2 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/merged cell/);
  });
  it('allows merging a range that fully contains a merged cell', () => {
    const m = must(mergeRange(t3(), { r1: 0, c1: 0, r2: 1, c2: 1 }));
    const all = must(mergeRange(m, { r1: 0, c1: 0, r2: 2, c2: 2 }));
    expect(all.cells).toHaveLength(1);
    expect(validateTable(all)).toBeNull();
  });
  it('refuses out-of-bounds ranges', () => {
    expect(mergeRange(t3(), { r1: 0, c1: 0, r2: 5, c2: 1 }).ok).toBe(false);
  });
  it('expandRange grows to include whole merged cells', () => {
    const m = must(mergeRange(t3(), { r1: 0, c1: 0, r2: 1, c2: 1 }));
    expect(expandRange(m, { r1: 1, c1: 1, r2: 2, c2: 2 })).toEqual({ r1: 0, c1: 0, r2: 2, c2: 2 });
  });
});

describe('split', () => {
  it('splits a merged cell back into 1x1 cells, text stays top-left', () => {
    let t = setCellText(t3(), 0, 0, 'X');
    t = setRangeBackground(t, { r1: 0, c1: 0, r2: 0, c2: 0 }, '#fff');
    const m = must(mergeRange(t, { r1: 0, c1: 0, r2: 1, c2: 2 }));
    const s = must(splitCell(m, 1, 2));
    expect(validateTable(s)).toBeNull();
    expect(s.cells).toHaveLength(9);
    expect(cellAt(s, 0, 0)!.text).toBe('X');
    expect(cellAt(s, 1, 2)!.text).toBe('');
    expect(cellAt(s, 1, 2)!.background).toBe('#fff');
  });
  it('refuses to split a normal cell', () => {
    expect(splitCell(t3(), 0, 0).ok).toBe(false);
  });
});

describe('rows and columns with merged cells', () => {
  const merged = (): TableObject => must(mergeRange(t3(), { r1: 0, c1: 0, r2: 1, c2: 1 }));

  it('inserting a row through a merged cell extends its span', () => {
    const t = must(insertRow(merged(), 1));
    expect(validateTable(t)).toBeNull();
    expect(t.rowHeights).toHaveLength(4);
    expect(cellAt(t, 0, 0)).toMatchObject({ rowSpan: 3, colSpan: 2 });
  });
  it('inserting a row above shifts cells', () => {
    const t = must(insertRow(merged(), 0));
    expect(validateTable(t)).toBeNull();
    expect(cellAt(t, 1, 0)).toMatchObject({ row: 1, rowSpan: 2 });
    expect(cellAt(t, 0, 0)).toMatchObject({ row: 0, rowSpan: 1 });
  });
  it('inserting at the end appends', () => {
    const t = must(insertRow(merged(), 3));
    expect(validateTable(t)).toBeNull();
    expect(t.cells.filter((c) => c.row === 3)).toHaveLength(3);
  });
  it('inserting a column through a merged cell extends its span', () => {
    const t = must(insertColumn(merged(), 1));
    expect(validateTable(t)).toBeNull();
    expect(cellAt(t, 0, 0)).toMatchObject({ colSpan: 3 });
  });
  it('deleting the anchor row of a merged cell shrinks it', () => {
    const t = must(deleteRow(merged(), 0));
    expect(validateTable(t)).toBeNull();
    expect(cellAt(t, 0, 0)).toMatchObject({ row: 0, rowSpan: 1, colSpan: 2 });
  });
  it('deleting a column through a merged cell shrinks it', () => {
    const t = must(deleteColumn(merged(), 1));
    expect(validateTable(t)).toBeNull();
    expect(cellAt(t, 0, 0)).toMatchObject({ colSpan: 1, rowSpan: 2 });
  });
  it('refuses to delete the last row or column', () => {
    const one = createTable({ x: 0, y: 0, rows: 1, cols: 1 });
    expect(deleteRow(one, 0).ok).toBe(false);
    expect(deleteColumn(one, 0).ok).toBe(false);
  });
  it('random operation sequences keep the table valid', () => {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 9301 + 49297) % 233280), Math.floor((seed / 233280) * n));
    let t = createTable({ x: 0, y: 0, rows: 4, cols: 4 });
    for (let i = 0; i < 400; i++) {
      const rows = t.rowHeights.length, cols = t.colWidths.length;
      const op = rnd(6);
      const r = (() => {
        switch (op) {
          case 0: return mergeRange(t, { r1: rnd(rows), c1: rnd(cols), r2: rnd(rows), c2: rnd(cols) });
          case 1: return splitCell(t, rnd(rows), rnd(cols));
          case 2: return insertRow(t, rnd(rows + 1));
          case 3: return insertColumn(t, rnd(cols + 1));
          case 4: return deleteRow(t, rnd(rows));
          default: return deleteColumn(t, rnd(cols));
        }
      })();
      if (r.ok) t = r.value;
      expect(validateTable(t)).toBeNull();
    }
  });
});

describe('geometry and content', () => {
  it('resizes proportionally with minimums', () => {
    const t = resizeTable(t3(), 180, 30);
    expect(tableSize(t).width).toBe(180);
    expect(t.rowHeights.every((h) => h >= 22)).toBe(true);
  });
  it('clears text in a range', () => {
    let t = setCellText(t3(), 2, 2, 'z');
    t = clearRange(t, { r1: 1, c1: 1, r2: 2, c2: 2 });
    expect(cellAt(t, 2, 2)!.text).toBe('');
  });
});
