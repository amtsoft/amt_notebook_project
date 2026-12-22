/** Contextual toolbar shown in a pane while one of its tables is selected. */
import { CELL_BACKGROUNDS } from '../model/catalog';
import { removeObject } from '../model/notebook';
import { getState } from '../state/store';
import { flushCellEdits } from './editSession';
import * as T from '../model/table';
import type { HAlign, OpResult, TableObject, VAlign } from '../model/types';
import * as A from '../state/actions';
import { Icon, type IconName } from '../ui/Icon';
import { openMenuAt } from '../ui/menu';
import { selectionRange, type TableSelection } from './TableView';
import { pageAlignMenu } from '../editor/objectAlign';

interface Props {
  notebookId: string;
  pageId: string;
  table: TableObject;
  selection: TableSelection;
  onSelection: (s: TableSelection | null) => void;
}

function currentTable(nbId: string, pageId: string, tableId: string): TableObject | undefined {
  const pg = getState().notebooks[nbId]?.pages.find((p) => p.id === pageId);
  return pg?.objects.find((o): o is TableObject => o.type === 'table' && o.id === tableId);
}

export function TableBar({ notebookId, pageId, table, selection, onSelection }: Props) {
  const range = selectionRange(table, selection);
  const rows = range.r2 - range.r1 + 1;
  const cols = range.c2 - range.c1 + 1;
  const anchorCell = T.cellAt(table, selection.anchor.r, selection.anchor.c);
  const alignState = T.rangeAlignment(table, range);
  const mergedInRange = table.cells.filter(
    (c) => (c.rowSpan > 1 || c.colSpan > 1) && c.row >= range.r1 && c.row <= range.r2 && c.col >= range.c1 && c.col <= range.c2,
  );

  /**
   * Run a table operation: commit any cell being typed into first, then apply
   * the operation to the table as it is in the store right now.
   */
  const commit = (build: (t: TableObject) => OpResult<TableObject> | TableObject, label: string, nextSel?: TableSelection | null) => {
    flushCellEdits();
    const err = A.editTable(notebookId, pageId, table.id, build, label);
    if (err) {
      A.notify(err, 'error');
      return;
    }
    const t = currentTable(notebookId, pageId, table.id) ?? table;
    const clamp = (p: { r: number; c: number }) => ({
      r: Math.min(p.r, T.rowCount(t) - 1),
      c: Math.min(p.c, T.colCount(t) - 1),
    });
    const s = nextSel === undefined ? selection : nextSel;
    onSelection(s ? { ...s, anchor: clamp(s.anchor), focus: clamp(s.focus), editing: null } : null);
  };

  const repeat = (t0: TableObject, fn: (t: TableObject) => OpResult<TableObject>, times: number): OpResult<TableObject> => {
    let t = t0;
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
        <button
          className="btn icon flat"
          aria-label="Select all cells (Ctrl/⌘+A)"
          title="Select all cells (Ctrl/⌘+A)"
          onClick={() => {
            flushCellEdits();
            onSelection({ ...selection, anchor: { r: 0, c: 0 }, focus: { r: T.rowCount(table) - 1, c: T.colCount(table) - 1 }, editing: null });
          }}
        >
          <Icon name="table" />
        </button>
        Table · {T.rowCount(table)}×{T.colCount(table)}
        <span className="muted"> · {rows > 1 || cols > 1 ? `${rows}×${cols} selected` : `R${range.r1 + 1} C${range.c1 + 1}`}</span>
      </span>
      <span className="sep" />
      {btn('rowAdd', 'Insert row above', () => commit((t) => T.insertRow(t, range.r1), 'Insert row', { ...selection, anchor: { r: range.r1 + 1, c: range.c1 }, focus: { r: range.r2 + 1, c: range.c2 } }), false, 'Above')}
      {btn('rowAdd', 'Insert row below', () => commit((t) => T.insertRow(t, range.r2 + 1), 'Insert row'), false, 'Below')}
      {btn('rowDel', rows > 1 ? `Delete ${rows} rows` : 'Delete row', () => commit((t0) => repeat(t0, (t) => T.deleteRow(t, range.r1), rows), 'Delete rows', { ...selection, anchor: one, focus: one }))}
      <span className="sep" />
      {btn('colAdd', 'Insert column left', () => commit((t) => T.insertColumn(t, range.c1), 'Insert column', { ...selection, anchor: { r: range.r1, c: range.c1 + 1 }, focus: { r: range.r2, c: range.c2 + 1 } }), false, 'Left')}
      {btn('colAdd', 'Insert column right', () => commit((t) => T.insertColumn(t, range.c2 + 1), 'Insert column'), false, 'Right')}
      {btn('colDel', cols > 1 ? `Delete ${cols} columns` : 'Delete column', () => commit((t0) => repeat(t0, (t) => T.deleteColumn(t, range.c1), cols), 'Delete columns', { ...selection, anchor: one, focus: one }))}
      <span className="sep" />
      {btn('merge', rows * cols > 1 ? 'Merge selected cells' : 'Select two or more cells to merge', () => commit((t) => T.mergeRange(t, range), 'Merge cells', { ...selection, anchor: one, focus: one }), rows * cols < 2, 'Merge')}
      {btn(
        'splitCell',
        'Split merged cells',
        () =>
          commit((t0) => {
            let t = t0;
            for (const c of mergedInRange) {
              const r = T.splitCell(t, c.row, c.col);
              if (r.ok) t = r.value;
            }
            return t;
          }, 'Split cells'),
        mergedInRange.length === 0 && !(anchorCell && (anchorCell.rowSpan > 1 || anchorCell.colSpan > 1)),
        'Split',
      )}
      <span className="sep" />
      <AlignGroup
        label="Horizontal alignment"
        options={[
          ['left', 'alignLeft', 'Align left'],
          ['center', 'alignCenter', 'Align centre'],
          ['right', 'alignRight', 'Align right'],
        ]}
        current={alignState.aligns}
        onPick={(v) => commit((t) => T.setRangeAlignment(t, range, { align: v as HAlign }), 'Align cells')}
      />
      <AlignGroup
        label="Vertical alignment"
        options={[
          ['top', 'alignTop', 'Align top'],
          ['middle', 'alignMiddle', 'Align middle'],
          ['bottom', 'alignBottom', 'Align bottom'],
        ]}
        current={alignState.valigns}
        onPick={(v) => commit((t) => T.setRangeAlignment(t, range, { valign: v as VAlign }), 'Align cells')}
      />
      {(alignState.align === 'mixed' || alignState.valign === 'mixed') && (
        <span className="mixed-note" title="The selected cells use different alignments">Mixed</span>
      )}
      <span className="sep" />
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
              onSelect: () => commit((t) => T.setRangeBackground(t, range, b.id), 'Cell colour'),
            })),
          )
        }
      >
        <Icon name="paint" />
        <Icon name="chevronDown" size={10} />
      </button>
      {btn('eraser', 'Clear cell text', () => commit((t) => T.clearRange(t, range), 'Clear cells'))}
      <span className="sep" />
      <button
        className="btn flat icon-menu"
        aria-label="Position table on page"
        title="Position on page (centre, edges)"
        onClick={(e) => {
          flushCellEdits();
          openMenuAt(e.currentTarget, pageAlignMenu(notebookId, pageId, table.id));
        }}
      >
        <Icon name="move" />
        <Icon name="chevronDown" size={10} />
      </button>
      <span className="sep" />
      {btn('trash', 'Delete table', () => {
        flushCellEdits();
        A.editPage(notebookId, pageId, (p) => removeObject(p, table.id), 'Delete table');
        onSelection(null);
        A.notify('Table deleted — ink on the page was kept. Undo with Ctrl+Z.');
      })}
      <span className="spacer" />
      <button
        className="btn"
        onClick={() => {
          flushCellEdits();
          onSelection(null);
        }}
      >
        Done
      </button>
    </div>
  );
}

/**
 * Three toggle buttons for one alignment axis. A button is pressed when every
 * selected cell uses that value, and "mixed" when only some of them do.
 */
function AlignGroup({ label, options, current, onPick }: { label: string; options: [string, IconName, string][]; current: Set<string>; onPick: (v: string) => void }) {
  return (
    <span className="seg align-group" role="group" aria-label={label}>
      {options.map(([value, icon, name]) => {
        const pressed = current.has(value) ? (current.size === 1 ? true : 'mixed') : false;
        return (
          <button
            key={value}
            className={`btn icon flat${pressed === 'mixed' ? ' mixed' : ''}`}
            aria-pressed={pressed}
            aria-label={pressed === 'mixed' ? `${name} (some selected cells)` : name}
            title={pressed === 'mixed' ? `${name} — currently used by some of the selected cells` : name}
            onClick={() => onPick(value)}
          >
            <Icon name={icon} />
          </button>
        );
      })}
    </span>
  );
}
