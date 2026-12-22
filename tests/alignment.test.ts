import { describe, expect, it } from 'vitest';
import { createBackup, parseBackup, serializeBackup } from '../src/model/serialize';
import {
  cellAlignment, cellAt, createTable, deleteRow, H_ALIGNS, insertColumn, insertRow, mergeRange, rangeAlignment, resizeTable, setCellText,
  setRangeAlignment, splitCell, V_ALIGNS, validateTable,
} from '../src/model/table';
import type { TableObject } from '../src/model/types';
import { createSeed } from '../src/persistence/seed';

const must = <T,>(r: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new Error(r.error);
  return r.value;
};
const t3 = () => createTable({ x: 0, y: 0, rows: 3, cols: 3 });
const one = (r: number, c: number) => ({ r1: r, c1: c, r2: r, c2: c });

describe('defaults and older data', () => {
  it('cells without alignment are left/top (their appearance before alignment existed)', () => {
    const seed = createSeed();
    for (const nb of seed.notebooks)
      for (const p of nb.pages)
        for (const o of p.objects)
          if (o.type === 'table') for (const c of o.cells) expect(cellAlignment(c)).toEqual({ align: 'left', valign: 'top' });
  });
  it('unknown values from damaged or future data fall back safely', () => {
    expect(cellAlignment({ align: 'justify' as never, valign: 'baseline' as never })).toEqual({ align: 'left', valign: 'top' });
  });
});

describe('setRangeAlignment', () => {
  it('supports all nine combinations on one cell', () => {
    for (const align of H_ALIGNS)
      for (const valign of V_ALIGNS) {
        const t = setRangeAlignment(t3(), one(1, 1), { align, valign });
        expect(cellAlignment(cellAt(t, 1, 1)!)).toEqual({ align, valign });
        // no other cell changed
        expect(t.cells.filter((c) => c !== cellAt(t, 1, 1)).every((c) => c.align === undefined && c.valign === undefined)).toBe(true);
      }
  });
  it('changes only the axis given', () => {
    let t = setRangeAlignment(t3(), one(0, 0), { align: 'right', valign: 'bottom' });
    t = setRangeAlignment(t, one(0, 0), { align: 'center' });
    expect(cellAlignment(cellAt(t, 0, 0)!)).toEqual({ align: 'center', valign: 'bottom' });
  });
  it('applies to a range and nothing outside it', () => {
    const t = setRangeAlignment(t3(), { r1: 0, c1: 1, r2: 1, c2: 2 }, { align: 'center' });
    const centred = t.cells.filter((c) => c.align === 'center').map((c) => `${c.row},${c.col}`);
    expect(centred.sort()).toEqual(['0,1', '0,2', '1,1', '1,2']);
  });
  it('stores defaults as absent and returns the same table when nothing changes', () => {
    const base = t3();
    expect(setRangeAlignment(base, one(0, 0), { align: 'left', valign: 'top' })).toBe(base);
    const t = setRangeAlignment(setRangeAlignment(base, one(0, 0), { align: 'right' }), one(0, 0), { align: 'left' });
    expect('align' in cellAt(t, 0, 0)!).toBe(false);
  });
  it('keeps text, spans and table validity', () => {
    let t = setCellText(t3(), 1, 1, '學習計畫\nstudy plan');
    t = setRangeAlignment(t, { r1: 0, c1: 0, r2: 2, c2: 2 }, { align: 'right', valign: 'middle' });
    expect(cellAt(t, 1, 1)!.text).toBe('學習計畫\nstudy plan');
    expect(validateTable(t)).toBeNull();
  });
});

describe('mixed state', () => {
  it('reports a shared value or mixed', () => {
    let t = setRangeAlignment(t3(), one(0, 0), { align: 'center', valign: 'middle' });
    expect(rangeAlignment(t, one(0, 0))).toMatchObject({ align: 'center', valign: 'middle' });
    t = setRangeAlignment(t, one(0, 1), { align: 'right', valign: 'middle' });
    const r = rangeAlignment(t, { r1: 0, c1: 0, r2: 0, c2: 1 });
    expect(r.align).toBe('mixed');
    expect(r.valign).toBe('middle');
    expect([...r.aligns].sort()).toEqual(['center', 'right']);
  });
});

describe('merged cells and structure changes', () => {
  it('a merged cell is aligned as one cell', () => {
    const m = must(mergeRange(t3(), { r1: 0, c1: 0, r2: 1, c2: 1 }));
    const t = setRangeAlignment(m, one(1, 1), { align: 'center', valign: 'middle' });
    expect(cellAlignment(cellAt(t, 0, 0)!)).toEqual({ align: 'center', valign: 'middle' });
    expect(t.cells.filter((c) => c.align === 'center')).toHaveLength(1);
  });
  it('merging keeps the top-left cell alignment; splitting copies it to every piece', () => {
    let t = setRangeAlignment(t3(), one(0, 0), { align: 'right', valign: 'bottom' });
    t = setRangeAlignment(t, one(0, 1), { align: 'center' });
    t = must(mergeRange(t, { r1: 0, c1: 0, r2: 0, c2: 1 }));
    expect(cellAlignment(cellAt(t, 0, 1)!)).toEqual({ align: 'right', valign: 'bottom' });
    t = must(splitCell(t, 0, 0));
    expect(cellAlignment(cellAt(t, 0, 0)!)).toEqual({ align: 'right', valign: 'bottom' });
    expect(cellAlignment(cellAt(t, 0, 1)!)).toEqual({ align: 'right', valign: 'bottom' });
  });
  it('survives resizing and row/column changes', () => {
    let t = setRangeAlignment(t3(), one(1, 1), { align: 'center', valign: 'bottom' });
    t = resizeTable(t, 900, 400);
    t = must(insertRow(t, 0));
    t = must(insertColumn(t, 0));
    expect(cellAlignment(cellAt(t, 2, 2)!)).toEqual({ align: 'center', valign: 'bottom' });
    // new cells use the default
    expect(cellAlignment(cellAt(t, 0, 0)!)).toEqual({ align: 'left', valign: 'top' });
    t = must(deleteRow(t, 0));
    expect(cellAlignment(cellAt(t, 1, 2)!)).toEqual({ align: 'center', valign: 'bottom' });
  });
});

describe('persistence', () => {
  it('alignment round-trips through a backup, and old backups load unchanged', () => {
    const { notebooks, collections } = createSeed();
    const nb = notebooks[0];
    const pageIdx = nb.pages.findIndex((p) => p.objects.some((o) => o.type === 'table'));
    const tbl = nb.pages[pageIdx].objects.find((o) => o.type === 'table') as TableObject;
    const aligned = setRangeAlignment(tbl, { r1: 0, c1: 0, r2: 0, c2: 2 }, { align: 'center', valign: 'middle' });
    nb.pages[pageIdx] = { ...nb.pages[pageIdx], objects: nb.pages[pageIdx].objects.map((o) => (o.id === tbl.id ? aligned : o)) };
    const back = parseBackup(serializeBackup(createBackup(notebooks, collections)));
    const t2 = back.notebooks[0].pages[pageIdx].objects.find((o) => o.type === 'table') as TableObject;
    expect(cellAlignment(cellAt(t2, 0, 1)!)).toEqual({ align: 'center', valign: 'middle' });
    // A version-1 backup (no alignment anywhere) still parses
    const v1 = { format: 'amt-notebook-backup', version: 1, exportedAt: 'x', notebooks: createSeed().notebooks, collections };
    expect(parseBackup(JSON.stringify(v1)).notebooks).toHaveLength(3);
  });
});
