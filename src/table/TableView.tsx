/**
 * Interactive table object. Rendered inside the scaled page content, so all
 * geometry is in page units. The selection (which cells) lives in the pane;
 * the edit session (typing into a cell) lives here.
 *
 * Keyboard ownership: while a table is selected, one persistent <textarea>
 * (the "cell input") sits over the active cell and has keyboard focus.
 *   - Selected mode: it is invisible and empty. Navigation keys move the
 *     selection; any text input (typing, paste, IME composition) starts an
 *     edit in place, so the first character is never lost and an IME
 *     composition continues uninterrupted in the same element.
 *   - Editing mode: it becomes visible and holds the cell text.
 * Because the same element is used throughout, focus never has to jump
 * between elements, and nothing depends on timers or blur ordering.
 *
 * Commits are targeted (row, col, text) and applied to the table as it is in
 * the store at that moment, so an edit can never overwrite newer changes
 * with an old snapshot. Each edit is committed at most once.
 */
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cellAlignment, clearRange, expandRange, moveTable, normalizeRange, resizeTable, setColumnWidth, tableSize, type CellRange } from '../model/table';
import { coveringCell, moveCursor, rangeText, tabCursor, type Dir } from '../model/tableNav';
import type { OpResult, TableObject } from '../model/types';
import { Icon } from '../ui/Icon';
import { registerCellEditor } from './editSession';
import { GuideContext, startObjectDrag } from '../editor/objectDrag';

export interface CellPos {
  r: number;
  c: number;
}

export interface TableSelection {
  tableId: string;
  /** Active cell position (grid coordinate inside the active cell). */
  anchor: CellPos;
  /** Other corner of a Shift-extended range. */
  focus: CellPos;
  /** Kept for compatibility with callers; editing state lives in TableView. */
  editing?: CellPos | null;
}

export const selectionRange = (t: TableObject, s: TableSelection): CellRange =>
  expandRange(t, { r1: s.anchor.r, c1: s.anchor.c, r2: s.focus.r, c2: s.focus.c });

type Update = (fn: (t: TableObject) => OpResult<TableObject> | TableObject, label: string) => string | null | void;

interface Props {
  table: TableObject;
  zoom: number;
  editable: boolean;
  selection: TableSelection | null;
  flash?: { row?: number; col?: number; nonce: number } | null;
  onSelectionChange: (s: TableSelection | null) => void;
  /** Structural/whole-table changes, applied to the current table in the store. */
  onUpdate: Update;
  /** Targeted write of one cell's text. */
  onCellCommit: (row: number, col: number, text: string) => void;
}

type Preview = Partial<Pick<TableObject, 'x' | 'y' | 'colWidths' | 'rowHeights'>> | null;

interface EditSession {
  row: number;
  col: number;
  /** Cell text when editing began (restored by Escape, compared on commit). */
  original: string;
}

const NAV_KEYS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

export const TableView = memo(function TableView({ table, zoom, editable, selection, flash, onSelectionChange, onUpdate, onCellCommit }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const guides = useContext(GuideContext);
  const [preview, setPreview] = useState<Preview>(null);
  const [flashCell, setFlashCell] = useState<CellPos | null>(null);
  const [editingAt, setEditingAt] = useState<CellPos | null>(null);
  const session = useRef<EditSession | null>(null);
  /** Last value seen in the input; read on commit even if the element is already gone. */
  const liveValue = useRef('');
  const composing = useRef(false);
  const t: TableObject = preview ? { ...table, ...preview } : table;
  const sel = selection && selection.tableId === table.id ? selection : null;
  const range = sel ? selectionRange(table, sel) : null;
  const active = sel ? coveringCell(table, sel.anchor) : null;

  // Latest props for handlers that outlive a render (window listeners, cleanup).
  const latest = useRef({ table, sel, onCellCommit, onSelectionChange });
  latest.current = { table, sel, onCellCommit, onSelectionChange };

  useEffect(() => {
    if (!flash) return;
    setFlashCell(flash.row !== undefined && flash.col !== undefined ? { r: flash.row, c: flash.col } : { r: -1, c: -1 });
    const id = setTimeout(() => setFlashCell(null), 1800);
    rootRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return () => clearTimeout(id);
  }, [flash?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------------------------------------------- edit session */

  const resetInput = () => {
    const el = inputRef.current;
    if (el) {
      el.value = '';
      el.style.height = '';
    }
    liveValue.current = '';
  };

  /** Commit the open edit (if any) exactly once. Returns true when there was one. */
  const commitEdit = useCallback((): boolean => {
    const s = session.current;
    if (!s) return false;
    session.current = null;
    const text = inputRef.current ? inputRef.current.value : liveValue.current;
    composing.current = false;
    setEditingAt(null);
    resetInput();
    if (text !== s.original) latest.current.onCellCommit(s.row, s.col, text);
    return true;
  }, []);

  const cancelEdit = () => {
    session.current = null;
    composing.current = false;
    setEditingAt(null);
    resetInput();
  };

  /**
   * Start editing the active cell. 'keep' loads the current text (F2, Enter,
   * double-click); 'typed' keeps whatever the user just typed/pasted/composed
   * into the input, replacing the cell's content.
   */
  const beginEdit = (mode: 'keep' | 'typed', at?: CellPos) => {
    const { table: tb, sel: sl } = latest.current;
    const el = inputRef.current;
    if (!el || session.current || (!sl && !at)) return;
    const cell = coveringCell(tb, at ?? sl!.anchor);
    session.current = { row: cell.row, col: cell.col, original: cell.text };
    if (mode === 'keep') {
      el.value = cell.text;
      el.setSelectionRange(el.value.length, el.value.length);
    }
    liveValue.current = el.value;
    setEditingAt({ r: cell.row, c: cell.col });
    if (!sl || at || sl.focus.r !== sl.anchor.r || sl.focus.c !== sl.anchor.c) {
      latest.current.onSelectionChange({ tableId: tb.id, anchor: at ?? sl!.anchor, focus: at ?? sl!.anchor, editing: null });
    }
  };

  // Commit when the table goes away (page scrolled out, tab closed, notebook switched…).
  useLayoutEffect(() => () => void commitEdit(), [commitEdit]);
  // Let structural operations and undo commit this editor first.
  useEffect(() => registerCellEditor(() => void commitEdit()), [commitEdit]);
  // Selection moved to another table or was cleared: commit.
  useLayoutEffect(() => {
    if (!sel && session.current) commitEdit();
  }, [sel, commitEdit]);
  // The selection was moved away from the cell being edited by something else (e.g. the table bar): commit.
  useLayoutEffect(() => {
    const s = session.current;
    if (!s || !sel) return;
    const c = coveringCell(table, sel.anchor);
    if (c.row !== s.row || c.col !== s.col) commitEdit();
  }, [sel?.anchor.r, sel?.anchor.c, table, commitEdit]); // eslint-disable-line react-hooks/exhaustive-deps
  // Becoming read-only (reference mode, other tool) commits too.
  useLayoutEffect(() => {
    if (!editable && session.current) commitEdit();
  }, [editable, commitEdit]);

  /* ---------------------------------------------------- selection + focus */

  const select = (anchor: CellPos, focus: CellPos = anchor) => onSelectionChange({ tableId: table.id, anchor, focus, editing: null });

  // The cell input owns the keyboard whenever this table has a selection.
  useLayoutEffect(() => {
    if (!sel || !editable) return;
    const el = inputRef.current;
    if (el && document.activeElement !== el) el.focus({ preventScroll: true });
  }, [sel?.anchor.r, sel?.anchor.c, sel?.focus.r, sel?.focus.c, sel?.tableId, editable]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the active cell visible inside the pane without moving anything else.
  useLayoutEffect(() => {
    if (!sel || !active) return;
    const cellEl = rootRef.current?.querySelector<HTMLElement>(`[data-row="${active.row}"][data-col="${active.col}"]`);
    const scroller = rootRef.current?.closest<HTMLElement>('.pane-scroller');
    if (!cellEl || !scroller) return;
    const c = cellEl.getBoundingClientRect();
    const v = scroller.getBoundingClientRect();
    // Only scroll when the cell is not fully visible; then bring it in with a small margin.
    const m = 24;
    if (c.top < v.top) scroller.scrollTop -= v.top + m - c.top;
    else if (c.bottom > v.bottom) scroller.scrollTop += Math.min(c.bottom - v.bottom + m, c.top - v.top - m);
    if (c.left < v.left) scroller.scrollLeft -= v.left + m - c.left;
    else if (c.right > v.right) scroller.scrollLeft += Math.min(c.right - v.right + m, c.left - v.left - m);
  }, [active?.row, active?.col, sel?.tableId]); // eslint-disable-line react-hooks/exhaustive-deps

  const cellFromPoint = (x: number, y: number): CellPos | null => {
    const el = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-cell]');
    if (!el || el.dataset.table !== table.id) return null;
    return { r: Number(el.dataset.row), c: Number(el.dataset.col) };
  };

  const onCellPointerDown = (e: React.PointerEvent, pos: CellPos) => {
    if (!editable || e.button > 0) return;
    if (editingAt && editingAt.r === pos.r && editingAt.c === pos.c) return; // clicking inside the open editor
    if (e.pointerType === 'touch') {
      // Touch: a finger drag scrolls the page, so act only on a clean tap.
      const id = e.pointerId;
      const wasActive = !!active && active.row === pos.r && active.col === pos.c && !editingAt;
      const finish = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        if (ev.type !== 'pointerup') return;
        commitEdit();
        if (wasActive) beginEdit('keep');
        else select(pos);
        inputRef.current?.focus({ preventScroll: true });
      };
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
      return;
    }
    // Mouse/pen: keep focus where it is (the cell input); commit synchronously first.
    e.preventDefault();
    commitEdit();
    const anchor = e.shiftKey && sel ? sel.anchor : pos;
    select(anchor, pos);
    inputRef.current?.focus({ preventScroll: true });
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
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  /** Drag helper for the move/resize handles. */
  const dragHandle = (e: React.PointerEvent, onMove: (dx: number, dy: number) => Preview, label: string, final: (p: NonNullable<Preview>, t: TableObject) => TableObject) => {
    e.preventDefault();
    e.stopPropagation();
    commitEdit();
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
      const p = last;
      if (p) onUpdate((cur) => final(p, cur), label);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  /* ---------------------------------------------------- keyboard */

  /** Move the selection (and the input) after a commit or in selected mode. */
  const go = (next: CellPos) => select(next);

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // An input method is composing: Enter/Tab/arrows belong to the IME (Safari reports keyCode 229).
    if (e.nativeEvent.isComposing || composing.current || e.keyCode === 229) return;
    const { table: tb, sel: sl } = latest.current;
    if (!sl) return;
    const mod = e.ctrlKey || e.metaKey;

    if (session.current) {
      // ---------------- editing mode
      const here = { r: session.current.row, c: session.current.col };
      if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !mod) {
        e.preventDefault();
        commitEdit();
        go(moveCursor(tb, { r: here.r, c: sl.anchor.c }, 'down'));
      } else if (e.key === 'Tab' && !mod) {
        e.preventDefault();
        commitEdit();
        go(tabCursor(tb, here, e.shiftKey));
      } else if (e.key === 'Escape') {
        e.preventDefault();
        cancelEdit();
      }
      // Everything else (arrows, Shift+Enter, Ctrl+A/C/V/Z…) is normal text editing.
      e.stopPropagation();
      return;
    }

    // ---------------- selected mode
    if (mod && !e.altKey && e.key.toLowerCase() === 'a') {
      // Select every cell of the table (e.g. to align the whole table).
      e.preventDefault();
      e.stopPropagation();
      select({ r: 0, c: 0 }, { r: tb.rowHeights.length - 1, c: tb.colWidths.length - 1 });
      return;
    }
    const dir = NAV_KEYS[e.key];
    if (dir && !mod) {
      e.preventDefault();
      e.stopPropagation();
      if (e.altKey) {
        onUpdate((cur) => moveTable(cur, cur.x + (dir === 'left' ? -8 : dir === 'right' ? 8 : 0), cur.y + (dir === 'up' ? -8 : dir === 'down' ? 8 : 0)), 'Move table');
      } else if (e.shiftKey) {
        select(sl.anchor, moveCursor(tb, sl.focus, dir));
      } else {
        go(moveCursor(tb, sl.anchor, dir));
      }
    } else if (e.key === 'Tab' && !mod) {
      e.preventDefault();
      e.stopPropagation();
      go(tabCursor(tb, sl.anchor, e.shiftKey));
    } else if (e.key === 'Enter' && !mod && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      go(moveCursor(tb, sl.anchor, e.shiftKey ? 'up' : 'down'));
    } else if (e.key === 'F2') {
      e.preventDefault();
      e.stopPropagation();
      beginEdit('keep');
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && !mod) {
      e.preventDefault();
      e.stopPropagation();
      const r = selectionRange(tb, sl);
      onUpdate((cur) => clearRange(cur, r), 'Clear cells');
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      onSelectionChange(null);
    } else if (!mod && !e.altKey && e.key.length === 1) {
      // Printable key: let the browser insert it; onInput starts the edit.
      e.stopPropagation();
    }
    // Ctrl/Cmd shortcuts (undo, redo, zoom, search) bubble to the editor.
  };

  const onInput = (e: React.FormEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    liveValue.current = el.value;
    if (!session.current && !composing.current && el.value !== '') beginEdit('typed');
    fitEditor();
  };

  /**
   * Size the editor to its cell and place the text exactly where the
   * committed text will be: same width, same wrapping, and a top padding that
   * reproduces the cell's vertical alignment. Taller text grows downwards.
   */
  const fitEditor = useCallback(() => {
    const el = inputRef.current;
    const at = session.current;
    if (!el) return;
    if (!at) {
      el.style.height = '';
      el.style.minHeight = '';
      el.style.paddingTop = '';
      return;
    }
    const cellEl = rootRef.current?.querySelector<HTMLElement>(`[data-row="${at.row}"][data-col="${at.col}"]`);
    if (!cellEl) return;
    const v = cellEl.dataset.valign;
    // Measure the text's own height (min-height would otherwise make it the cell height).
    el.style.minHeight = '0px';
    el.style.paddingTop = `${EDITOR_PAD_TOP}px`;
    el.style.height = '0px';
    const content = el.scrollHeight;
    const cellH = cellEl.offsetHeight;
    const free = Math.max(0, cellH - content);
    const f = v === 'middle' ? 0.5 : v === 'bottom' ? 1 : 0;
    el.style.paddingTop = `${EDITOR_PAD_TOP + free * f}px`;
    el.style.height = `${Math.max(cellH, content)}px`;
  }, []);

  // Re-fit when editing starts and whenever the cell's size or alignment changes.
  const editCell = editingAt ? coveringCell(t, editingAt) : null;
  useLayoutEffect(() => {
    fitEditor();
  }, [editingAt?.r, editingAt?.c, editCell?.align, editCell?.valign, editCell?.rowSpan, editCell?.colSpan, t.colWidths, t.rowHeights, fitEditor]);

  const onCompositionStart = () => {
    composing.current = true;
    if (!session.current) beginEdit('typed');
  };

  const onCompositionEnd = (e: React.CompositionEvent<HTMLTextAreaElement>) => {
    composing.current = false;
    liveValue.current = e.currentTarget.value;
  };

  const onCopy = (e: React.ClipboardEvent<HTMLTextAreaElement>, cut = false) => {
    if (session.current || !sel) return; // editing: native copy of the selected text
    e.preventDefault();
    const r = selectionRange(table, sel);
    e.clipboardData.setData('text/plain', rangeText(table, normalizeRange(r)));
    if (cut) onUpdate((cur) => clearRange(cur, r), 'Cut cells');
  };

  const size = tableSize(t);
  const inRange = (row: number, col: number) => !!range && row >= range.r1 && row <= range.r2 && col >= range.c1 && col <= range.c2;
  const nr = range ? normalizeRange(range) : null;
  const inputCell = editingAt ? coveringCell(t, editingAt) : active;

  return (
    <div ref={rootRef} data-object-id={table.id} className={`table-obj${sel ? ' selected' : ''}${editable ? ' editable' : ''}`} style={{ left: t.x, top: t.y }} aria-label="Table">
      {sel && editable && (
        <button
          className="obj-handle move-handle"
          aria-label="Move table (drag, or Alt+arrow keys)"
          title="Drag to move · Alt+arrows to nudge"
          tabIndex={-1}
          onPointerDown={(e) => {
            commitEdit();
            startObjectDrag({
              e,
              objectEl: rootRef.current!,
              x: table.x,
              y: table.y,
              zoom,
              mode: 'move',
              guides,
              onPreview: (r) => setPreview({ x: r.x, y: r.y }),
              onEnd: (r) => {
                setPreview(null);
                if (r && (r.x !== table.x || r.y !== table.y)) onUpdate((cur) => moveTable(cur, r.x, r.y), 'Move table');
              },
            });
          }}
        >
          <Icon name="move" size={12} />
        </button>
      )}
      <div
        className="tbl"
        role="grid"
        aria-rowcount={t.rowHeights.length}
        aria-colcount={t.colWidths.length}
        style={{
          gridTemplateColumns: t.colWidths.map((w) => `${w}px`).join(' '),
          gridTemplateRows: t.rowHeights.map((h) => `minmax(${h}px, auto)`).join(' '),
          width: size.width,
        }}
      >
        {t.cells.map((cell) => {
          const isActive = !!active && active.row === cell.row && active.col === cell.col;
          const isEditing = !!editingAt && editingAt.r === cell.row && editingAt.c === cell.col;
          const selected = inRange(cell.row, cell.col);
          const flashing = flashCell && (flashCell.r === -1 || (flashCell.r >= cell.row && flashCell.r < cell.row + cell.rowSpan && flashCell.c >= cell.col && flashCell.c < cell.col + cell.colSpan));
          return (
            <div
              key={`${cell.row}:${cell.col}`}
              role="gridcell"
              aria-selected={selected || undefined}
              data-cell
              data-table={table.id}
              data-row={cell.row}
              data-col={cell.col}
              className={`tbl-cell${selected ? ' in-range' : ''}${isActive && editable ? ' active' : ''}${flashing ? ' flash' : ''}${isEditing ? ' editing' : ''}`}
              data-align={cellAlignment(cell).align}
              data-valign={cellAlignment(cell).valign}
              style={{
                gridRow: `${cell.row + 1} / span ${cell.rowSpan}`,
                gridColumn: `${cell.col + 1} / span ${cell.colSpan}`,
                background: cell.background || undefined,
              }}
              onPointerDown={(e) => onCellPointerDown(e, { r: cell.row, c: cell.col })}
              onDoubleClick={() => {
                if (!editable || session.current) return;
                beginEdit('keep', { r: cell.row, c: cell.col });
                inputRef.current?.focus({ preventScroll: true });
              }}
            >
              <div className="cell-text">{cell.text}</div>
            </div>
          );
        })}
        {sel && editable && inputCell && (
          <textarea
            ref={inputRef}
            className={`cell-input${editingAt ? ' editing' : ''}`}
            data-cell-input={editingAt ? 'edit' : 'nav'}
            aria-label={editingAt ? `Editing cell row ${inputCell.row + 1}, column ${inputCell.col + 1}` : `Cell row ${inputCell.row + 1}, column ${inputCell.col + 1}: ${inputCell.text || 'empty'}. Type to replace, F2 to edit.`}
            spellCheck={!!editingAt}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            rows={1}
            style={{
              gridRow: `${inputCell.row + 1} / span ${inputCell.rowSpan}`,
              gridColumn: `${inputCell.col + 1} / span ${inputCell.colSpan}`,
              textAlign: cellAlignment(inputCell).align,
            }}
            onKeyDown={onInputKeyDown}
            onInput={onInput}
            onCompositionStart={onCompositionStart}
            onCompositionEnd={onCompositionEnd}
            onCopy={(e) => onCopy(e)}
            onCut={(e) => onCopy(e, true)}
            onBlur={() => {
              // Focus left the table (clicked elsewhere, other pane, toolbar): keep the text.
              commitEdit();
            }}
            onPointerDown={(e) => e.stopPropagation()}
          />
        )}
      </div>
      {sel && editable && nr && (
        <>
          {t.colWidths.map((_, i) => {
            const left = t.colWidths.slice(0, i + 1).reduce((a, b) => a + b, 0);
            return (
              <div
                key={i}
                className="col-resize"
                style={{ left: left - 4 }}
                title="Drag to resize column"
                onPointerDown={(e) =>
                  dragHandle(e, (dx) => ({ colWidths: setColumnWidth(table, i, table.colWidths[i] + dx).colWidths }), 'Resize column', (p, cur) =>
                    cur.colWidths.length === p.colWidths!.length ? { ...cur, colWidths: p.colWidths! } : cur,
                  )
                }
              />
            );
          })}
          <button
            className="obj-handle resize-handle"
            aria-label="Resize table"
            title="Drag to resize the table"
            tabIndex={-1}
            onPointerDown={(e) => {
              commitEdit();
              // Snapping works on the *rendered* box (rows can grow with their text);
              // the change is applied to the model's sizes, keeping minimum cell sizes.
              const base = tableSize(table);
              const shown = { w: rootRef.current!.offsetWidth, h: rootRef.current!.offsetHeight };
              let sizes: Pick<TableObject, 'colWidths' | 'rowHeights'> | null = null;
              startObjectDrag({
                e,
                objectEl: rootRef.current!,
                x: table.x,
                y: table.y,
                zoom,
                mode: 'resize-corner',
                guides,
                onPreview: (r) => {
                  const next = resizeTable(table, base.width + (r.w - shown.w), base.height + (r.h - shown.h));
                  sizes = { colWidths: next.colWidths, rowHeights: next.rowHeights };
                  setPreview(sizes);
                },
                onEnd: (r) => {
                  setPreview(null);
                  const p = sizes;
                  if (r && p)
                    onUpdate(
                      (cur) =>
                        cur.colWidths.length === p.colWidths.length && cur.rowHeights.length === p.rowHeights.length ? { ...cur, colWidths: p.colWidths, rowHeights: p.rowHeights } : cur,
                      'Resize table',
                    );
                },
              });
            }}
            style={{ left: size.width - 6, top: 'calc(100% - 6px)' }}
          />
        </>
      )}
    </div>
  );
});

/** Editor padding: matches the cell's 5px/7px padding plus the cell's 1px right/bottom border. */
const EDITOR_PAD_TOP = 5;
