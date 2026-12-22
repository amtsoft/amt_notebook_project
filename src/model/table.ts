/**
 * Pure table operations.
 *
 * Invariant: every grid slot (row, col) is covered by exactly one cell, and
 * every cell lies fully inside the grid. Every operation either returns a
 * table that satisfies the invariant or an error message — it never returns
 * a corrupted table. `validateTable` checks the invariant and is used by the
 * tests and by import.
 */
import { newId } from './ids';
import { fail, ok, type HAlign, type OpResult, type TableCell, type TableObject, type VAlign } from './types';

export interface CellRange {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

export const MIN_COL_WIDTH = 28;
export const MIN_ROW_HEIGHT = 22;

export const rowCount = (t: TableObject) => t.rowHeights.length;
export const colCount = (t: TableObject) => t.colWidths.length;

export function normalizeRange(r: CellRange): CellRange {
  return {
    r1: Math.min(r.r1, r.r2),
    c1: Math.min(r.c1, r.c2),
    r2: Math.max(r.r1, r.r2),
    c2: Math.max(r.c1, r.c2),
  };
}

const sortCells = (cells: TableCell[]) =>
  [...cells].sort((a, b) => a.row - b.row || a.col - b.col);

export interface CreateTableOptions {
  x: number;
  y: number;
  rows: number;
  cols: number;
  colWidth?: number;
  rowHeight?: number;
  header?: string[];
}

export function createTable(o: CreateTableOptions): TableObject {
  const rows = Math.max(1, Math.min(60, Math.floor(o.rows)));
  const cols = Math.max(1, Math.min(20, Math.floor(o.cols)));
  const cells: TableCell[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      cells.push({ row: r, col: c, rowSpan: 1, colSpan: 1, text: r === 0 ? (o.header?.[c] ?? '') : '' });
    }
  }
  return {
    type: 'table',
    id: newId('tbl'),
    x: o.x,
    y: o.y,
    colWidths: Array(cols).fill(o.colWidth ?? 120),
    rowHeights: Array(rows).fill(o.rowHeight ?? 32),
    cells,
  };
}

/** Grid of cell indexes (-1 when uncovered, -2 when covered twice). */
export function coverageGrid(t: TableObject): number[][] {
  const grid = Array.from({ length: rowCount(t) }, () => Array<number>(colCount(t)).fill(-1));
  t.cells.forEach((cell, i) => {
    for (let r = cell.row; r < cell.row + cell.rowSpan; r++) {
      for (let c = cell.col; c < cell.col + cell.colSpan; c++) {
        if (r < 0 || c < 0 || r >= grid.length || c >= grid[0].length) continue;
        grid[r][c] = grid[r][c] === -1 ? i : -2;
      }
    }
  });
  return grid;
}

/** Returns null when valid, otherwise a description of the problem. */
export function validateTable(t: TableObject): string | null {
  if (rowCount(t) < 1 || colCount(t) < 1) return 'Table has no rows or columns';
  for (const cell of t.cells) {
    if (cell.rowSpan < 1 || cell.colSpan < 1) return `Cell ${cell.row},${cell.col} has an invalid span`;
    if (cell.row < 0 || cell.col < 0 || cell.row + cell.rowSpan > rowCount(t) || cell.col + cell.colSpan > colCount(t)) {
      return `Cell ${cell.row},${cell.col} extends outside the table`;
    }
  }
  const grid = coverageGrid(t);
  for (let r = 0; r < grid.length; r++) {
    for (let c = 0; c < grid[r].length; c++) {
      if (grid[r][c] === -1) return `Slot ${r},${c} is not covered`;
      if (grid[r][c] === -2) return `Slot ${r},${c} is covered by overlapping cells`;
    }
  }
  return null;
}

export function cellIndexAt(t: TableObject, row: number, col: number): number {
  return t.cells.findIndex(
    (c) => row >= c.row && row < c.row + c.rowSpan && col >= c.col && col < c.col + c.colSpan,
  );
}

export function cellAt(t: TableObject, row: number, col: number): TableCell | undefined {
  const i = cellIndexAt(t, row, col);
  return i >= 0 ? t.cells[i] : undefined;
}

const intersects = (cell: TableCell, r: CellRange) =>
  cell.row <= r.r2 && cell.row + cell.rowSpan - 1 >= r.r1 && cell.col <= r.c2 && cell.col + cell.colSpan - 1 >= r.c1;

const inside = (cell: TableCell, r: CellRange) =>
  cell.row >= r.r1 && cell.row + cell.rowSpan - 1 <= r.r2 && cell.col >= r.c1 && cell.col + cell.colSpan - 1 <= r.c2;

/** Grow a range until no merged cell is cut by its edge (like spreadsheet selection). */
export function expandRange(t: TableObject, range: CellRange): CellRange {
  let r = normalizeRange(range);
  for (;;) {
    let changed = false;
    for (const cell of t.cells) {
      if (!intersects(cell, r)) continue;
      const next = {
        r1: Math.min(r.r1, cell.row),
        c1: Math.min(r.c1, cell.col),
        r2: Math.max(r.r2, cell.row + cell.rowSpan - 1),
        c2: Math.max(r.c2, cell.col + cell.colSpan - 1),
      };
      if (next.r1 !== r.r1 || next.c1 !== r.c1 || next.r2 !== r.r2 || next.c2 !== r.c2) {
        r = next;
        changed = true;
      }
    }
    if (!changed) return r;
  }
}

export function mergeRange(t: TableObject, range: CellRange): OpResult<TableObject> {
  const r = normalizeRange(range);
  if (r.r1 < 0 || r.c1 < 0 || r.r2 >= rowCount(t) || r.c2 >= colCount(t)) {
    return fail('The selection is outside the table.');
  }
  const hit = t.cells.filter((c) => intersects(c, r));
  if (hit.length < 2) return fail('Select two or more cells to merge.');
  if (hit.some((c) => !inside(c, r))) {
    return fail('The selection cuts through a merged cell. Include the whole merged cell and try again.');
  }
  const ordered = sortCells(hit);
  const merged: TableCell = {
    row: r.r1,
    col: r.c1,
    rowSpan: r.r2 - r.r1 + 1,
    colSpan: r.c2 - r.c1 + 1,
    text: ordered.map((c) => c.text.trim()).filter(Boolean).join('\n'),
    background: ordered[0].background,
    align: ordered[0].align,
    valign: ordered[0].valign,
  };
  if (merged.background === undefined) delete merged.background;
  if (merged.align === undefined) delete merged.align;
  if (merged.valign === undefined) delete merged.valign;
  const cells = sortCells([...t.cells.filter((c) => !hit.includes(c)), merged]);
  return ok({ ...t, cells });
}

export function splitCell(t: TableObject, row: number, col: number): OpResult<TableObject> {
  const i = cellIndexAt(t, row, col);
  if (i < 0) return fail('No cell at that position.');
  const cell = t.cells[i];
  if (cell.rowSpan === 1 && cell.colSpan === 1) return fail('This cell is not merged.');
  const pieces: TableCell[] = [];
  for (let r = cell.row; r < cell.row + cell.rowSpan; r++) {
    for (let c = cell.col; c < cell.col + cell.colSpan; c++) {
      const first = r === cell.row && c === cell.col;
      const piece: TableCell = { row: r, col: c, rowSpan: 1, colSpan: 1, text: first ? cell.text : '' };
      if (cell.background) piece.background = cell.background;
      if (cell.align) piece.align = cell.align;
      if (cell.valign) piece.valign = cell.valign;
      pieces.push(piece);
    }
  }
  const cells = sortCells([...t.cells.slice(0, i), ...t.cells.slice(i + 1), ...pieces]);
  return ok({ ...t, cells });
}

/* ---------------------------------------------------- rows and columns */

type Axis = 'row' | 'col';
const P = (a: Axis) => (a === 'row' ? 'row' : 'col') as 'row' | 'col';
const S = (a: Axis) => (a === 'row' ? 'rowSpan' : 'colSpan') as 'rowSpan' | 'colSpan';
const OP = (a: Axis) => (a === 'row' ? 'col' : 'row') as 'row' | 'col';
const OS = (a: Axis) => (a === 'row' ? 'colSpan' : 'rowSpan') as 'rowSpan' | 'colSpan';
const sizesKey = (a: Axis) => (a === 'row' ? 'rowHeights' : 'colWidths') as 'rowHeights' | 'colWidths';

function insertLine(t: TableObject, axis: Axis, at: number, size?: number): OpResult<TableObject> {
  const sizes = t[sizesKey(axis)];
  if (at < 0 || at > sizes.length) return fail('Invalid insert position.');
  if (sizes.length >= (axis === 'row' ? 60 : 20)) return fail(`Tables are limited to ${axis === 'row' ? 60 : 20} ${axis}s.`);
  const p = P(axis), s = S(axis), op = OP(axis), os = OS(axis);
  const otherCount = t[sizesKey(axis === 'row' ? 'col' : 'row')].length;
  const covered = new Set<number>();
  const cells = t.cells.map((cell) => {
    if (cell[p] >= at) return { ...cell, [p]: cell[p] + 1 };
    if (cell[p] + cell[s] > at) {
      for (let o = cell[op]; o < cell[op] + cell[os]; o++) covered.add(o);
      return { ...cell, [s]: cell[s] + 1 };
    }
    return cell;
  });
  for (let o = 0; o < otherCount; o++) {
    if (covered.has(o)) continue;
    const fresh = { row: 0, col: 0, rowSpan: 1, colSpan: 1, text: '' } as TableCell;
    fresh[p] = at;
    fresh[op] = o;
    cells.push(fresh);
  }
  const ref = sizes[Math.min(at, sizes.length - 1)] ?? (axis === 'row' ? 32 : 120);
  const nextSizes = [...sizes.slice(0, at), size ?? ref, ...sizes.slice(at)];
  return ok({ ...t, cells: sortCells(cells), [sizesKey(axis)]: nextSizes });
}

function deleteLine(t: TableObject, axis: Axis, at: number): OpResult<TableObject> {
  const sizes = t[sizesKey(axis)];
  if (at < 0 || at >= sizes.length) return fail('Invalid position.');
  if (sizes.length === 1) return fail(`A table needs at least one ${axis === 'row' ? 'row' : 'column'}. Delete the table instead.`);
  const p = P(axis), s = S(axis);
  const cells: TableCell[] = [];
  for (const cell of t.cells) {
    if (cell[p] > at) cells.push({ ...cell, [p]: cell[p] - 1 });
    else if (cell[p] + cell[s] - 1 < at) cells.push(cell);
    else if (cell[s] > 1) cells.push({ ...cell, [s]: cell[s] - 1 });
    // else: a single-line cell on the deleted line is removed.
  }
  const nextSizes = [...sizes.slice(0, at), ...sizes.slice(at + 1)];
  return ok({ ...t, cells: sortCells(cells), [sizesKey(axis)]: nextSizes });
}

export const insertRow = (t: TableObject, at: number) => insertLine(t, 'row', at);
export const insertColumn = (t: TableObject, at: number) => insertLine(t, 'col', at);
export const deleteRow = (t: TableObject, at: number) => deleteLine(t, 'row', at);
export const deleteColumn = (t: TableObject, at: number) => deleteLine(t, 'col', at);

/* ---------------------------------------------------- content and geometry */

export function setCellText(t: TableObject, row: number, col: number, text: string): TableObject {
  const i = cellIndexAt(t, row, col);
  if (i < 0 || t.cells[i].text === text) return t;
  const cells = t.cells.slice();
  cells[i] = { ...cells[i], text };
  return { ...t, cells };
}

export function setRangeBackground(t: TableObject, range: CellRange, background: string): TableObject {
  const r = normalizeRange(range);
  return {
    ...t,
    cells: t.cells.map((c) => {
      if (!intersects(c, r)) return c;
      const next = { ...c };
      if (background) next.background = background;
      else delete next.background;
      return next;
    }),
  };
}

/* ---------------------------------------------------- alignment */

export const H_ALIGNS: HAlign[] = ['left', 'center', 'right'];
export const V_ALIGNS: VAlign[] = ['top', 'middle', 'bottom'];

/** Effective alignment of a cell; unknown or missing values fall back to left/top. */
export function cellAlignment(c: Pick<TableCell, 'align' | 'valign'>): { align: HAlign; valign: VAlign } {
  return {
    align: H_ALIGNS.includes(c.align as HAlign) ? (c.align as HAlign) : 'left',
    valign: V_ALIGNS.includes(c.valign as VAlign) ? (c.valign as VAlign) : 'top',
  };
}

/**
 * Set horizontal and/or vertical alignment of every cell touching the range
 * (merged cells count as one). Only the given axis changes. Default values
 * are stored as "absent" so older data and new data look the same.
 */
export function setRangeAlignment(t: TableObject, range: CellRange, a: { align?: HAlign; valign?: VAlign }): TableObject {
  const r = normalizeRange(range);
  let changed = false;
  const cells = t.cells.map((c) => {
    if (!intersects(c, r)) return c;
    const cur = cellAlignment(c);
    const align = a.align ?? cur.align;
    const valign = a.valign ?? cur.valign;
    // Compare stored values (absent = default) so invalid legacy values also get normalised.
    if (c.align === (align === 'left' ? undefined : align) && c.valign === (valign === 'top' ? undefined : valign)) return c;
    changed = true;
    const next: TableCell = { ...c };
    if (align === 'left') delete next.align;
    else next.align = align;
    if (valign === 'top') delete next.valign;
    else next.valign = valign;
    return next;
  });
  return changed ? { ...t, cells } : t;
}

/** Alignment shared by all cells in the range, or 'mixed'. */
export function rangeAlignment(t: TableObject, range: CellRange): { align: HAlign | 'mixed'; valign: VAlign | 'mixed'; aligns: Set<HAlign>; valigns: Set<VAlign> } {
  const r = normalizeRange(range);
  const aligns = new Set<HAlign>();
  const valigns = new Set<VAlign>();
  for (const c of t.cells) {
    if (!intersects(c, r)) continue;
    const a = cellAlignment(c);
    aligns.add(a.align);
    valigns.add(a.valign);
  }
  return {
    align: aligns.size === 1 ? [...aligns][0] : 'mixed',
    valign: valigns.size === 1 ? [...valigns][0] : 'mixed',
    aligns,
    valigns,
  };
}

export function clearRange(t: TableObject, range: CellRange): TableObject {
  const r = normalizeRange(range);
  return { ...t, cells: t.cells.map((c) => (intersects(c, r) && c.text ? { ...c, text: '' } : c)) };
}

export function tableSize(t: TableObject) {
  return {
    width: t.colWidths.reduce((a, b) => a + b, 0),
    height: t.rowHeights.reduce((a, b) => a + b, 0),
  };
}

export function moveTable(t: TableObject, x: number, y: number): TableObject {
  // Hundredths of a unit, so centring on the page is exact.
  return { ...t, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
}

/** Scale all columns/rows so the table occupies the requested size. */
export function resizeTable(t: TableObject, width: number, height: number): TableObject {
  const cur = tableSize(t);
  const sx = Math.max(width, MIN_COL_WIDTH * colCount(t)) / cur.width;
  const sy = Math.max(height, MIN_ROW_HEIGHT * rowCount(t)) / cur.height;
  return {
    ...t,
    colWidths: t.colWidths.map((w) => Math.max(MIN_COL_WIDTH, Math.round(w * sx))),
    rowHeights: t.rowHeights.map((h) => Math.max(MIN_ROW_HEIGHT, Math.round(h * sy))),
  };
}

export function setColumnWidth(t: TableObject, col: number, width: number): TableObject {
  if (col < 0 || col >= colCount(t)) return t;
  const colWidths = t.colWidths.slice();
  colWidths[col] = Math.max(MIN_COL_WIDTH, Math.round(width));
  return { ...t, colWidths };
}

/** Text of all cells, for search indexing. */
export function tableText(t: TableObject): { cell: TableCell; text: string }[] {
  return t.cells.filter((c) => c.text.trim()).map((cell) => ({ cell, text: cell.text }));
}
