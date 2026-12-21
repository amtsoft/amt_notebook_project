/**
 * Interactive table object. Rendered inside the scaled page content, so all
 * geometry is in page units. Selection lives in the pane (each pane has its
 * own editing focus); edits are committed through onCommit as whole-table
 * replacements, which makes them undoable.
 */
import { memo, useEffect, useRef, useState } from 'react';
import { cellAt, expandRange, moveTable, normalizeRange, resizeTable, setCellText, setColumnWidth, tableSize, clearRange, colCount, rowCount, type CellRange } from '../model/table';
import type { TableObject } from '../model/types';
import { Icon } from '../ui/Icon';

export interface CellPos {
  r: number;
  c: number;
}

export interface TableSelection {
  tableId: string;
  anchor: CellPos;
  focus: CellPos;
  editing: CellPos | null;
  /** Text typed to start editing (replaces the cell content). */
  seed?: string;
}

export const selectionRange = (t: TableObject, s: TableSelection): CellRange =>
  expandRange(t, { r1: s.anchor.r, c1: s.anchor.c, r2: s.focus.r, c2: s.focus.c });

interface Props {
  table: TableObject;
  zoom: number;
  editable: boolean;
  selection: TableSelection | null;
  flash?: { row?: number; col?: number; nonce: number } | null;
  onSelectionChange: (s: TableSelection | null) => void;
  onCommit: (t: TableObject, label: string) => void;
}

type Preview = Partial<Pick<TableObject, 'x' | 'y' | 'colWidths' | 'rowHeights'>> | null;

export const TableView = memo(function TableView({ table, zoom, editable, selection, flash, onSelectionChange, onCommit }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<Preview>(null);
  const [flashCell, setFlashCell] = useState<CellPos | null>(null);
  const t: TableObject = preview ? { ...table, ...preview } : table;
  const sel = selection && selection.tableId === table.id ? selection : null;
  const range = sel ? selectionRange(table, sel) : null;

  useEffect(() => {
    if (!flash) return;
    setFlashCell(flash.row !== undefined && flash.col !== undefined ? { r: flash.row, c: flash.col } : { r: -1, c: -1 });
    const id = setTimeout(() => setFlashCell(null), 1800);
    rootRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return () => clearTimeout(id);
  }, [flash?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep keyboard focus on the table while it is selected (not while a cell is edited).
  useEffect(() => {
    if (sel && !sel.editing && editable && document.activeElement?.tagName !== 'TEXTAREA') {
      rootRef.current?.focus({ preventScroll: true });
    }
  }, [sel?.anchor.r, sel?.anchor.c, sel?.focus.r, sel?.focus.c, sel?.editing, editable]); // eslint-disable-line react-hooks/exhaustive-deps

  const select = (anchor: CellPos, focus: CellPos = anchor, editing: CellPos | null = null, seed?: string) =>
    onSelectionChange({ tableId: table.id, anchor, focus, editing, seed });

  const cellFromPoint = (x: number, y: number): CellPos | null => {
    const el = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-cell]');
    if (!el || el.dataset.table !== table.id) return null;
    return { r: Number(el.dataset.row), c: Number(el.dataset.col) };
  };

  const onCellPointerDown = (e: React.PointerEvent, pos: CellPos) => {
    if (!editable || e.button > 0) return;
    if (sel?.editing && sel.editing.r === pos.r && sel.editing.c === pos.c) return; // inside the editor
    const wasOnly0 = sel && !sel.editing && sel.anchor.r === pos.r && sel.anchor.c === pos.c && sel.focus.r === pos.r && sel.focus.c === pos.c;
    if (e.pointerType === 'touch') {
      // Touch: a finger drag scrolls the page, so select only on a clean tap.
      const id = e.pointerId;
      const finish = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        if (ev.type === 'pointerup') select(pos, pos, wasOnly0 ? pos : null);
      };
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
      return;
    }
    e.preventDefault();
    const wasOnly = sel && !sel.editing && sel.anchor.r === pos.r && sel.anchor.c === pos.c && sel.focus.r === pos.r && sel.focus.c === pos.c;
    const anchor = e.shiftKey && sel ? sel.anchor : pos;
    select(anchor, pos);
    const start = { x: e.clientX, y: e.clientY };
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 4) moved = true;
      if (!moved) return;
      const c = cellFromPoint(ev.clientX, ev.clientY);
      if (c) select(anchor, c);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!moved && wasOnly) select(pos, pos, pos); // second tap on a selected cell edits it
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  /** Drag helper for the move/resize handles. */
  const dragHandle = (e: React.PointerEvent, onMove: (dx: number, dy: number) => Preview, label: string, final: (p: NonNullable<Preview>) => TableObject) => {
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX, sy = e.clientY;
    let last: Preview = null;
    const move = (ev: PointerEvent) => {
      last = onMove((ev.clientX - sx) / zoom, (ev.clientY - sy) / zoom);
      setPreview(last);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setPreview(null);
      if (last) onCommit(final(last), label);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!sel || sel.editing || !editable) return;
    const rows = rowCount(table), cols = colCount(table);
    const clamp = (p: CellPos) => ({ r: Math.max(0, Math.min(rows - 1, p.r)), c: Math.max(0, Math.min(cols - 1, p.c)) });
    const dirs: Record<string, CellPos> = { ArrowUp: { r: -1, c: 0 }, ArrowDown: { r: 1, c: 0 }, ArrowLeft: { r: 0, c: -1 }, ArrowRight: { r: 0, c: 1 } };
    if (dirs[e.key]) {
      e.preventDefault();
      e.stopPropagation();
      const d = dirs[e.key];
      if (e.altKey) {
        onCommit(moveTable(table, table.x + d.c * 8, table.y + d.r * 8), 'Move table');
        return;
      }
      // Step past merged cells.
      const cell = cellAt(table, sel.focus.r, sel.focus.c);
      let next = { r: sel.focus.r + d.r, c: sel.focus.c + d.c };
      if (cell && !e.shiftKey) {
        if (d.r > 0) next = { r: cell.row + cell.rowSpan, c: sel.focus.c };
        if (d.c > 0) next = { r: sel.focus.r, c: cell.col + cell.colSpan };
      }
      next = clamp(next);
      if (e.shiftKey) select(sel.anchor, next);
      else {
        const target = cellAt(table, next.r, next.c);
        const p = target ? { r: target.row, c: target.col } : next;
        select(p);
      }
    } else if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault();
      e.stopPropagation();
      const c = cellAt(table, sel.anchor.r, sel.anchor.c);
      if (c) select({ r: c.row, c: c.col }, { r: c.row, c: c.col }, { r: c.row, c: c.col });
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      e.stopPropagation();
      if (range) onCommit(clearRange(table, range), 'Clear cells');
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      onSelectionChange(null);
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      const c = cellAt(table, sel.anchor.r, sel.anchor.c);
      if (c) select({ r: c.row, c: c.col }, { r: c.row, c: c.col }, { r: c.row, c: c.col }, e.key);
    }
  };

  const size = tableSize(t);
  const inRange = (row: number, col: number) => !!range && row >= range.r1 && row <= range.r2 && col >= range.c1 && col <= range.c2;
  const nr = range ? normalizeRange(range) : null;

  return (
    <div
      ref={rootRef}
      className={`table-obj${sel ? ' selected' : ''}${editable ? ' editable' : ''}`}
      style={{ left: t.x, top: t.y }}
      tabIndex={sel && editable ? 0 : -1}
      onKeyDown={onKeyDown}
      aria-label="Table"
    >
      {sel && editable && (
        <button
          className="obj-handle move-handle"
          aria-label="Move table (drag, or Alt+arrow keys)"
          title="Drag to move · Alt+arrows to nudge"
          onPointerDown={(e) =>
            dragHandle(e, (dx, dy) => ({ x: Math.round(table.x + dx), y: Math.round(table.y + dy) }), 'Move table', (p) => moveTable(table, p.x!, p.y!))
          }
        >
          <Icon name="move" size={12} />
        </button>
      )}
      <div
        className="tbl"
        style={{
          gridTemplateColumns: t.colWidths.map((w) => `${w}px`).join(' '),
          gridTemplateRows: t.rowHeights.map((h) => `minmax(${h}px, auto)`).join(' '),
          width: size.width,
        }}
      >
        {t.cells.map((cell) => {
          const editing = sel?.editing && sel.editing.r === cell.row && sel.editing.c === cell.col;
          const selected = inRange(cell.row, cell.col);
          const flashing = flashCell && (flashCell.r === -1 || (flashCell.r >= cell.row && flashCell.r < cell.row + cell.rowSpan && flashCell.c >= cell.col && flashCell.c < cell.col + cell.colSpan));
          return (
            <div
              key={`${cell.row}:${cell.col}`}
              data-cell
              data-table={table.id}
              data-row={cell.row}
              data-col={cell.col}
              className={`tbl-cell${selected ? ' in-range' : ''}${flashing ? ' flash' : ''}${editing ? ' editing' : ''}`}
              style={{
                gridRow: `${cell.row + 1} / span ${cell.rowSpan}`,
                gridColumn: `${cell.col + 1} / span ${cell.colSpan}`,
                background: cell.background || undefined,
              }}
              onPointerDown={(e) => onCellPointerDown(e, { r: cell.row, c: cell.col })}
              onDoubleClick={() => editable && select({ r: cell.row, c: cell.col }, { r: cell.row, c: cell.col }, { r: cell.row, c: cell.col })}
            >
              {editing ? (
                <CellEditor
                  initial={sel?.seed ?? cell.text}
                  onDone={(text, move) => {
                    if (text !== cell.text) onCommit(setCellText(table, cell.row, cell.col, text), 'Edit cell');
                    const r = move === 'down' ? Math.min(rowCount(table) - 1, cell.row + cell.rowSpan) : cell.row;
                    const c = move === 'right' ? Math.min(colCount(table) - 1, cell.col + cell.colSpan) : cell.col;
                    const target = cellAt(table, r, c);
                    const p = target ? { r: target.row, c: target.col } : { r, c };
                    if (move === 'unmount') return;
                    select(move === 'blur' ? { r: cell.row, c: cell.col } : p);
                  }}
                />
              ) : (
                <div className="cell-text">{cell.text}</div>
              )}
            </div>
          );
        })}
      </div>
      {sel && editable && nr && (
        <>
          {t.colWidths.map((_, i) => {
            const left = t.colWidths.slice(0, i + 1).reduce((a, b) => a + b, 0);
            return (
              <div
                key={i}
                className="col-resize"
                style={{ left: left - 3 }}
                title="Drag to resize column"
                onPointerDown={(e) =>
                  dragHandle(e, (dx) => ({ colWidths: setColumnWidth(table, i, table.colWidths[i] + dx).colWidths }), 'Resize column', (p) => ({ ...table, colWidths: p.colWidths! }))
                }
              />
            );
          })}
          <button
            className="obj-handle resize-handle"
            aria-label="Resize table"
            title="Drag to resize the table"
            onPointerDown={(e) => {
              const base = tableSize(table);
              dragHandle(
                e,
                (dx, dy) => {
                  const r = resizeTable(table, base.width + dx, base.height + dy);
                  return { colWidths: r.colWidths, rowHeights: r.rowHeights };
                },
                'Resize table',
                (p) => ({ ...table, colWidths: p.colWidths!, rowHeights: p.rowHeights! }),
              );
            }}
            style={{ left: size.width - 6, top: 'calc(100% - 6px)' }}
          />
        </>
      )}
    </div>
  );
});

type EditEnd = 'down' | 'right' | 'stay' | 'blur' | 'unmount';

function CellEditor({ initial, onDone }: { initial: string; onDone: (text: string, move: EditEnd) => void }) {
  const [v, setV] = useState(initial);
  const done = useRef(false);
  const latest = useRef({ v, onDone });
  latest.current = { v, onDone };
  const finish = (move: EditEnd, text = v) => {
    if (done.current) return;
    done.current = true;
    onDone(text, move);
  };
  // If the editor disappears (e.g. another cell was tapped) keep what was typed.
  useEffect(
    () => () => {
      if (!done.current) {
        done.current = true;
        latest.current.onDone(latest.current.v, 'unmount');
      }
    },
    [],
  );
  return (
    <textarea
      className="cell-editor"
      autoFocus
      value={v}
      aria-label="Cell text"
      onFocus={(e) => {
        const el = e.currentTarget;
        el.setSelectionRange(el.value.length, el.value.length);
      }}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => finish('blur')}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          finish('down');
        } else if (e.key === 'Tab') {
          e.preventDefault();
          finish('right');
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finish('stay');
        }
      }}
    />
  );
}
