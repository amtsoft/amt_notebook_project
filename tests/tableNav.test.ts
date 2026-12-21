import { describe, expect, it } from 'vitest';
import { createTable, mergeRange, splitCell } from '../src/model/table';
import { cellOrigin, coveringCell, moveCursor, rangeText, tabCursor } from '../src/model/tableNav';
import type { TableObject } from '../src/model/types';

const must = <T,>(r: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new Error(r.error);
  return r.value;
};
/** 5×4 table with a horizontal merge B1:C1 (row 0, cols 1–2) and a vertical merge A3:A4 (rows 2–3, col 0). */
function merged(): TableObject {
  let t = createTable({ x: 0, y: 0, rows: 5, cols: 4 });
  t = must(mergeRange(t, { r1: 0, c1: 1, r2: 0, c2: 2 }));
  t = must(mergeRange(t, { r1: 2, c1: 0, r2: 3, c2: 0 }));
  return t;
}

describe('arrow navigation', () => {
  const t = createTable({ x: 0, y: 0, rows: 3, cols: 3 });
  it('moves one cell in each direction and stops at the edges', () => {
    expect(moveCursor(t, { r: 1, c: 1 }, 'up')).toEqual({ r: 0, c: 1 });
    expect(moveCursor(t, { r: 1, c: 1 }, 'down')).toEqual({ r: 2, c: 1 });
    expect(moveCursor(t, { r: 1, c: 1 }, 'left')).toEqual({ r: 1, c: 0 });
    expect(moveCursor(t, { r: 1, c: 1 }, 'right')).toEqual({ r: 1, c: 2 });
    expect(moveCursor(t, { r: 0, c: 0 }, 'up')).toEqual({ r: 0, c: 0 });
    expect(moveCursor(t, { r: 2, c: 2 }, 'right')).toEqual({ r: 2, c: 2 });
  });
});

describe('merged cell navigation', () => {
  it('skips the covered part of a horizontal merge', () => {
    const t = merged();
    const right = moveCursor(t, { r: 0, c: 0 }, 'right');
    expect(cellOrigin(t, right)).toEqual({ r: 0, c: 1 });
    // From inside B1:C1 one step right leaves the merged cell (no stuck on covered C1).
    expect(moveCursor(t, right, 'right')).toEqual({ r: 0, c: 3 });
    expect(cellOrigin(t, moveCursor(t, { r: 0, c: 3 }, 'left'))).toEqual({ r: 0, c: 1 });
  });
  it('skips the covered part of a vertical merge and remembers the column', () => {
    const t = merged();
    const down = moveCursor(t, { r: 1, c: 0 }, 'down');
    expect(cellOrigin(t, down)).toEqual({ r: 2, c: 0 });
    expect(moveCursor(t, down, 'down')).toEqual({ r: 4, c: 0 });
    // Moving down through B1:C1 from column C keeps column C.
    expect(moveCursor(t, { r: 0, c: 2 }, 'down')).toEqual({ r: 1, c: 2 });
  });
  it('never leaves the table and never throws across every position and direction', () => {
    const t = merged();
    for (let r = 0; r < 5; r++)
      for (let c = 0; c < 4; c++)
        for (const d of ['up', 'down', 'left', 'right'] as const) {
          const n = moveCursor(t, { r, c }, d);
          expect(n.r).toBeGreaterThanOrEqual(0);
          expect(n.r).toBeLessThan(5);
          expect(n.c).toBeGreaterThanOrEqual(0);
          expect(n.c).toBeLessThan(4);
          // A move either changes the visible cell or stays at an edge.
          if (coveringCell(t, n) === coveringCell(t, { r, c })) {
            const cell = coveringCell(t, { r, c });
            const atEdge = { up: cell.row === 0, down: cell.row + cell.rowSpan === 5, left: cell.col === 0, right: cell.col + cell.colSpan === 4 }[d];
            expect(atEdge).toBe(true);
          }
        }
  });
  it('stays valid after split', () => {
    const t = must(splitCell(merged(), 0, 2));
    expect(cellOrigin(t, moveCursor(t, { r: 0, c: 1 }, 'right'))).toEqual({ r: 0, c: 2 });
  });
});

describe('Tab order', () => {
  it('moves right, wraps to the next row, visits merged cells once, and stops at the ends', () => {
    const t = merged();
    const seen: string[] = [];
    let p = { r: 0, c: 0 };
    for (let i = 0; i < 30; i++) {
      seen.push(`${p.r},${p.c}`);
      const n = tabCursor(t, p);
      if (n.r === p.r && n.c === p.c) break;
      p = n;
    }
    expect(seen.slice(0, 5)).toEqual(['0,0', '0,1', '0,3', '1,0', '1,1']);
    expect(seen).toContain('2,0');
    expect(seen).not.toContain('3,0'); // covered by A3:A4
    expect(seen).not.toContain('0,2'); // covered by B1:C1
    expect(seen[seen.length - 1]).toBe('4,3');
    expect(seen.length).toBe(18);
    expect(tabCursor(t, { r: 4, c: 3 })).toEqual({ r: 4, c: 3 });
  });
  it('Shift+Tab goes back and wraps to the previous row', () => {
    const t = merged();
    expect(tabCursor(t, { r: 1, c: 0 }, true)).toEqual({ r: 0, c: 3 });
    expect(tabCursor(t, { r: 0, c: 3 }, true)).toEqual({ r: 0, c: 1 });
    expect(tabCursor(t, { r: 0, c: 0 }, true)).toEqual({ r: 0, c: 0 });
    expect(tabCursor(t, { r: 3, c: 1 }, true)).toEqual({ r: 2, c: 3 });
  });
});

describe('copy text', () => {
  it('writes tab-separated rows', () => {
    let t = createTable({ x: 0, y: 0, rows: 2, cols: 2 });
    t = { ...t, cells: t.cells.map((c) => ({ ...c, text: `${c.row}${c.col}` })) };
    expect(rangeText(t, { r1: 0, c1: 0, r2: 1, c2: 1 })).toBe('00\t01\n10\t11');
  });
});
