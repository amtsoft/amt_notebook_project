/**
 * Spreadsheet-style keyboard navigation over a table with merged cells.
 * Pure functions, independent of rendering.
 *
 * Positions are grid coordinates. The *visible* selected cell is always the
 * cell covering the position; inside a merged cell the position keeps the
 * row/column the user arrived from, so moving across a merged block and back
 * returns to the same line instead of getting stuck.
 */
import { cellAt, colCount, rowCount } from './table';
import type { TableCell, TableObject } from './types';

export interface GridPos {
  r: number;
  c: number;
}

export type Dir = 'up' | 'down' | 'left' | 'right';

export function clampPos(t: TableObject, p: GridPos): GridPos {
  return { r: Math.max(0, Math.min(rowCount(t) - 1, p.r)), c: Math.max(0, Math.min(colCount(t) - 1, p.c)) };
}

/** The (possibly merged) cell covering a grid position. */
export function coveringCell(t: TableObject, p: GridPos): TableCell {
  const q = clampPos(t, p);
  const cell = cellAt(t, q.r, q.c);
  if (!cell) throw new Error(`Table invariant broken at ${q.r},${q.c}`);
  return cell;
}

/** Top-left grid position of the cell covering p. */
export function cellOrigin(t: TableObject, p: GridPos): GridPos {
  const c = coveringCell(t, p);
  return { r: c.row, c: c.col };
}

/** One step in a direction, leaving the current (possibly merged) cell. Stays put at the table edge. */
export function moveCursor(t: TableObject, p: GridPos, dir: Dir): GridPos {
  const q = clampPos(t, p);
  const cell = coveringCell(t, q);
  switch (dir) {
    case 'right': {
      const c = cell.col + cell.colSpan;
      return c < colCount(t) ? { r: q.r, c } : q;
    }
    case 'left':
      return cell.col > 0 ? { r: q.r, c: cell.col - 1 } : q;
    case 'down': {
      const r = cell.row + cell.rowSpan;
      return r < rowCount(t) ? { r, c: q.c } : q;
    }
    case 'up':
      return cell.row > 0 ? { r: cell.row - 1, c: q.c } : q;
  }
}

/**
 * Tab order: cells in reading order (by top-left corner), each merged cell once.
 * Tab at the last cell and Shift+Tab at the first cell stay where they are.
 */
export function tabCursor(t: TableObject, p: GridPos, backwards = false): GridPos {
  const order = [...t.cells].sort((a, b) => a.row - b.row || a.col - b.col);
  const cur = coveringCell(t, p);
  const i = order.indexOf(cur);
  const next = order[i + (backwards ? -1 : 1)];
  return next ? { r: next.row, c: next.col } : { r: cur.row, c: cur.col };
}

/** Tab-separated text of a rectangular range (for copy). Merged cells appear once. */
export function rangeText(t: TableObject, r: { r1: number; c1: number; r2: number; c2: number }): string {
  const lines: string[] = [];
  for (let row = r.r1; row <= r.r2; row++) {
    const parts: string[] = [];
    for (let col = r.c1; col <= r.c2; col++) {
      const cell = cellAt(t, row, col);
      parts.push(cell && cell.row === row && cell.col === col ? cell.text : '');
    }
    lines.push(parts.join('\t'));
  }
  return lines.join('\n');
}
