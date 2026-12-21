/** Contextual toolbar shown in a pane while one of its tables is selected. */
import { CELL_BACKGROUNDS } from '../model/catalog';
import { removeObject, replaceObject } from '../model/notebook';
import * as T from '../model/table';
import type { OpResult, TableObject } from '../model/types';
import * as A from '../state/actions';
import { Icon, type IconName } from '../ui/Icon';
import { openMenuAt } from '../ui/menu';
import { selectionRange, type TableSelection } from './TableView';

interface Props {
  notebookId: string;
  pageId: string;
  table: TableObject;
  selection: TableSelection;
  onSelection: (s: TableSelection | null) => void;
}

export function TableBar({ notebookId, pageId, table, selection, onSelection }: Props) {
  const range = selectionRange(table, selection);
  const rows = range.r2 - range.r1 + 1;
  const cols = range.c2 - range.c1 + 1;
  const anchorCell = T.cellAt(table, selection.anchor.r, selection.anchor.c);
  const mergedInRange = table.cells.filter(
    (c) => (c.rowSpan > 1 || c.colSpan > 1) && c.row >= range.r1 && c.row <= range.r2 && c.col >= range.c1 && c.col <= range.c2,
  );

  const commit = (r: OpResult<TableObject> | TableObject, label: string, nextSel?: TableSelection | null) => {
    const res = 'ok' in r ? r : { ok: true as const, value: r };
    if (!res.ok) {
      A.notify(res.error, 'error');
      return;
    }
    A.editPage(notebookId, pageId, (p) => replaceObject(p, res.value), label);
    const t = res.value;
    const clamp = (p: { r: number; c: number }) => ({
      r: Math.min(p.r, T.rowCount(t) - 1),
      c: Math.min(p.c, T.colCount(t) - 1),
    });
    const s = nextSel === undefined ? selection : nextSel;
    onSelection(s ? { ...s, anchor: clamp(s.anchor), focus: clamp(s.focus), editing: null } : null);
  };

  const repeat = (fn: (t: TableObject) => OpResult<TableObject>, times: number): OpResult<TableObject> => {
    let t = table;
    for (let i = 0; i < times; i++) {
      const r = fn(t);
      if (!r.ok) return r;
      t = r.value;
    }
    return { ok: true, value: t };
  };

  const one = { r: range.r1, c: range.c1 };
  const btn = (icon: IconName, label: string, onClick: () => void, disabled = false, text?: string) => (
    <button className="btn icon flat" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      <Icon name={icon} />
      {text && <span className="btn-text">{text}</span>}
    </button>
  );

  return (
    <div className="table-bar" role="toolbar" aria-label="Table tools" onPointerDown={(e) => e.preventDefault()}>
      <span className="table-bar-title">
        <Icon name="table" /> Table · {T.rowCount(table)}×{T.colCount(table)}
        <span className="muted"> · {rows > 1 || cols > 1 ? `${rows}×${cols} selected` : `R${range.r1 + 1} C${range.c1 + 1}`}</span>
      </span>
      <span className="sep" />
      {btn('rowAdd', 'Insert row above', () => commit(T.insertRow(table, range.r1), 'Insert row', { ...selection, anchor: { r: range.r1 + 1, c: range.c1 }, focus: { r: range.r2 + 1, c: range.c2 } }), false, 'Above')}
      {btn('rowAdd', 'Insert row below', () => commit(T.insertRow(table, range.r2 + 1), 'Insert row'), false, 'Below')}
      {btn('rowDel', rows > 1 ? `Delete ${rows} rows` : 'Delete row', () => commit(repeat((t) => T.deleteRow(t, range.r1), rows), 'Delete rows', { ...selection, anchor: one, focus: one }))}
      <span className="sep" />
      {btn('colAdd', 'Insert column left', () => commit(T.insertColumn(table, range.c1), 'Insert column', { ...selection, anchor: { r: range.r1, c: range.c1 + 1 }, focus: { r: range.r2, c: range.c2 + 1 } }), false, 'Left')}
      {btn('colAdd', 'Insert column right', () => commit(T.insertColumn(table, range.c2 + 1), 'Insert column'), false, 'Right')}
      {btn('colDel', cols > 1 ? `Delete ${cols} columns` : 'Delete column', () => commit(repeat((t) => T.deleteColumn(t, range.c1), cols), 'Delete columns', { ...selection, anchor: one, focus: one }))}
      <span className="sep" />
      {btn('merge', rows * cols > 1 ? 'Merge selected cells' : 'Select two or more cells to merge', () => commit(T.mergeRange(table, range), 'Merge cells', { ...selection, anchor: one, focus: one }), rows * cols < 2, 'Merge')}
      {btn(
        'splitCell',
        'Split merged cells',
        () => {
          let t = table;
          for (const c of mergedInRange) {
            const r = T.splitCell(t, c.row, c.col);
            if (r.ok) t = r.value;
          }
          commit(t, 'Split cells');
        },
        mergedInRange.length === 0 && !(anchorCell && (anchorCell.rowSpan > 1 || anchorCell.colSpan > 1)),
        'Split',
      )}
      <button
        className="btn icon flat"
        aria-label="Cell colour"
        title="Cell colour"
        onClick={(e) =>
          openMenuAt(
            e.currentTarget,
            CELL_BACKGROUNDS.map((b) => ({
              label: b.name,
              icon: 'paint' as IconName,
              onSelect: () => commit(T.setRangeBackground(table, range, b.id), 'Cell colour'),
            })),
          )
        }
      >
        <Icon name="paint" />
        <Icon name="chevronDown" size={10} />
      </button>
      {btn('eraser', 'Clear cell text', () => commit(T.clearRange(table, range), 'Clear cells'))}
      <span className="sep" />
      {btn('trash', 'Delete table', () => {
        A.editPage(notebookId, pageId, (p) => removeObject(p, table.id), 'Delete table');
        onSelection(null);
        A.notify('Table deleted — ink on the page was kept. Undo with Ctrl+Z.');
      })}
      <span className="spacer" />
      <button className="btn" onClick={() => onSelection(null)}>Done</button>
    </div>
  );
}
