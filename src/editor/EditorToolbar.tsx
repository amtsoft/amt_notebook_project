/** Top application toolbar of the editor. */
import { chooseImageFiles, pasteFromToolbar } from '../images/imageActions';
import { useState } from 'react';
import { HIGHLIGHTER_WIDTHS, INK_COLORS, PEN_WIDTHS } from '../model/catalog';
import { addObject } from '../model/notebook';
import { pageDims } from '../model/pdf';
import { createTable, tableSize } from '../model/table';
import type { PageObject, TextObject } from '../model/types';
import { newId } from '../model/ids';
import { activePane, activeTab, MAX_PANES } from '../model/workspace';
import { SearchBox } from '../search/SearchBox';
import * as A from '../state/actions';
import { canRedo, canUndo } from '../state/history';
import { getState, useApp, type Tool } from '../state/store';
import { Dialog } from '../ui/dialogs';
import { Icon, type IconName } from '../ui/Icon';
import { openMenuAt } from '../ui/menu';
import { clampZoom } from '../workspace/PaneView';
import { tabMenu } from '../workspace/TabBar';

const TOOLS: { id: Tool; label: string; icon: IconName; key: string }[] = [
  { id: 'select', label: 'Select & navigate', icon: 'cursor', key: 'V' },
  { id: 'pen', label: 'Pen', icon: 'pen', key: 'P' },
  { id: 'highlighter', label: 'Highlighter', icon: 'highlighter', key: 'H' },
  { id: 'eraser', label: 'Eraser', icon: 'eraser', key: 'E' },
];

function objectBottom(o: PageObject) {
  if (o.type === 'table') return o.y + tableSize(o).height;
  if (o.type === 'image') return o.y + o.height;
  return o.y + o.fontSize * 1.5 * Math.max(1, o.text.split('\n').length);
}

/** Insert an object into the active pane's current page and select it. */
export function insertObject(make: (size: { width: number; height: number }, y: number) => PageObject) {
  const s = getState();
  const pane = activePane(s.workspace);
  if (!pane) return A.notify('Open a notebook first.', 'error');
  if (pane.locked) return A.notify('This pane is read-only. Choose “Enable editing” in the pane header to make changes.', 'error');
  const nb = s.notebooks[pane.notebookId];
  const page = nb?.pages.find((p) => p.id === pane.pageId) ?? nb?.pages[0];
  if (!nb || !page) return;
  const lowest = Math.max(56, ...page.objects.map(objectBottom));
  let y = lowest + 28;
  const dims = pageDims(nb, page);
  const obj = make(dims, y);
  const h = obj.type === 'table' ? tableSize(obj).height : 40;
  if (y + h > dims.height - 24) y = Math.max(24, dims.height - h - 40);
  obj.y = Math.round(y);
  A.editPage(nb.id, page.id, (p) => addObject(p, obj), obj.type === 'table' ? 'Insert table' : 'Insert text');
  A.setTools({ tool: 'select' });
  A.navigatePane(pane.id, page.id, { objectId: obj.id });
  window.dispatchEvent(new CustomEvent('notebook:select-object', { detail: { paneId: pane.id, pageId: page.id, objectId: obj.id, kind: obj.type } }));
}

function InsertTableDialog({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState(4);
  const [cols, setCols] = useState(3);
  const [hover, setHover] = useState<{ r: number; c: number } | null>(null);
  const insert = (r: number, c: number) => {
    onClose();
    insertObject((size, y) => {
      const colWidth = Math.max(60, Math.min(160, Math.floor((size.width - 96) / c)));
      return createTable({ x: 48, y, rows: r, cols: c, colWidth });
    });
  };
  const show = hover ?? { r: rows, c: cols };
  return (
    <Dialog
      title="Insert table"
      onClose={onClose}
      width={340}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={() => insert(rows, cols)}>Insert {rows}×{cols}</button>
        </>
      }
    >
      <div className="grid-picker" onPointerLeave={() => setHover(null)} aria-hidden="true">
        {Array.from({ length: 8 }, (_, r) =>
          Array.from({ length: 8 }, (_, c) => (
            <span
              key={`${r}-${c}`}
              className={r < show.r && c < show.c ? 'on' : ''}
              onPointerEnter={() => setHover({ r: r + 1, c: c + 1 })}
              onClick={() => insert(r + 1, c + 1)}
            />
          )),
        )}
      </div>
      <div className="field-row">
        <label className="field">
          <span>Rows</span>
          <input type="number" min={1} max={60} value={rows} onChange={(e) => setRows(Math.max(1, Math.min(60, Number(e.target.value) || 1)))} />
        </label>
        <label className="field">
          <span>Columns</span>
          <input type="number" min={1} max={20} value={cols} onChange={(e) => setCols(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} />
        </label>
      </div>
    </Dialog>
  );
}

export function EditorToolbar({ onHelp }: { onHelp: () => void }) {
  const tools = useApp((s) => s.tools);
  const pane = useApp((s) => activePane(s.workspace));
  const tab = useApp((s) => activeTab(s.workspace));
  useApp((s) => s.historyVersion);
  const sidebarOpen = useApp((s) => s.sidebarOpen);
  const [tableDialog, setTableDialog] = useState(false);
  const nbId = pane?.notebookId;
  const ink = tools.tool === 'pen' || tools.tool === 'highlighter';
  const colors = tools.tool === 'highlighter' ? INK_COLORS.highlighter : INK_COLORS.pen;
  const widths = tools.tool === 'highlighter' ? HIGHLIGHTER_WIDTHS : PEN_WIDTHS;
  const color = tools.tool === 'highlighter' ? tools.highlighterColor : tools.penColor;
  const width = tools.tool === 'highlighter' ? tools.highlighterWidth : tools.penWidth;
  const setZoom = (z: number) => pane && A.updatePane(pane.id, { zoom: clampZoom(z) });

  return (
    <div className="toolbar" role="toolbar" aria-label="Editor tools">
      <button className="btn icon" aria-pressed={sidebarOpen} aria-label="Toggle sidebar" title="Toggle sidebar" onClick={A.toggleSidebar}>
        <Icon name="sidebar" />
      </button>
      <button className="btn" onClick={A.showLibrary} title="Back to library">
        <Icon name="books" /> <span className="hide-narrow">Library</span>
      </button>
      <span className="sep" />
      <div className="seg" role="radiogroup" aria-label="Tool">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            role="radio"
            aria-checked={tools.tool === t.id}
            className={`btn icon tool-${t.id}`}
            aria-label={`${t.label} (${t.key})`}
            title={`${t.label} (${t.key})`}
            onClick={() => A.setTools({ tool: t.id })}
          >
            <Icon name={t.icon} />
          </button>
        ))}
      </div>
      {ink && (
        <>
          <div className="swatches" role="radiogroup" aria-label={`${tools.tool} colour`}>
            {colors.map((c) => (
              <button
                key={c}
                role="radio"
                aria-checked={c === color}
                aria-label={`Colour ${c}`}
                className="swatch"
                style={{ background: c }}
                onClick={() => A.setTools(tools.tool === 'highlighter' ? { highlighterColor: c } : { penColor: c })}
              />
            ))}
          </div>
          <div className="seg" role="radiogroup" aria-label="Thickness">
            {widths.map((w) => (
              <button
                key={w}
                role="radio"
                aria-checked={w === width}
                className="btn icon"
                aria-label={`Thickness ${w}`}
                title={`Thickness ${w}`}
                onClick={() => A.setTools(tools.tool === 'highlighter' ? { highlighterWidth: w } : { penWidth: w })}
              >
                <span className="width-dot" style={{ width: Math.min(14, w * (tools.tool === 'highlighter' ? 0.5 : 1.6)), height: Math.min(14, w * (tools.tool === 'highlighter' ? 0.5 : 1.6)), background: color }} />
              </button>
            ))}
          </div>
        </>
      )}
      {tools.tool === 'eraser' && (
        <>
          <div className="seg" role="radiogroup" aria-label="Eraser mode">
            <button
              role="radio"
              aria-checked={tools.eraserMode !== 'object'}
              className="btn eraser-mode"
              title="Stroke eraser: erases only the ink under the eraser, like a real eraser. Strokes you cut through are split."
              onClick={() => A.setTools({ eraserMode: 'stroke' })}
            >
              <Icon name="eraserPart" /> Stroke
            </button>
            <button
              role="radio"
              aria-checked={tools.eraserMode === 'object'}
              className="btn eraser-mode"
              title="Object eraser: touching any part of a pen or highlighter stroke removes the whole stroke."
              onClick={() => A.setTools({ eraserMode: 'object' })}
            >
              <Icon name="eraserWhole" /> Object
            </button>
          </div>
          <div className="seg" role="radiogroup" aria-label="Eraser size">
            {[6, 10, 18, 30].map((w) => (
              <button
                key={w}
                role="radio"
                aria-checked={tools.eraserSize === w}
                className="btn icon"
                aria-label={`Eraser diameter ${w * 2}`}
                title={`Eraser diameter ${w * 2} (page units)`}
                onClick={() => A.setTools({ eraserSize: w })}
              >
                <span className="width-dot hollow" style={{ width: Math.min(16, 3 + w * 0.45), height: Math.min(16, 3 + w * 0.45) }} />
              </button>
            ))}
          </div>
        </>
      )}
      <span className="sep" />
      <button className="btn icon" aria-label="Undo (Ctrl+Z)" title="Undo (Ctrl+Z)" disabled={!canUndo(nbId) || !!pane?.locked} onClick={() => nbId && A.undo(nbId)}>
        <Icon name="undo" />
      </button>
      <button className="btn icon" aria-label="Redo (Ctrl+Shift+Z)" title="Redo (Ctrl+Shift+Z)" disabled={!canRedo(nbId) || !!pane?.locked} onClick={() => nbId && A.redo(nbId)}>
        <Icon name="redo" />
      </button>
      <span className="sep" />
      <button className="btn" disabled={!pane || pane.locked} onClick={() => setTableDialog(true)} title="Insert table">
        <Icon name="table" /> <span className="hide-narrow">Table</span>
      </button>
      <button
        className="btn"
        disabled={!pane || pane.locked}
        title="Insert text box"
        onClick={() =>
          insertObject((size, y): TextObject => ({ type: 'text', id: newId('txt'), x: 56, y, width: Math.min(520, size.width - 112), text: '', fontSize: 15 }))
        }
      >
        <Icon name="text" /> <span className="hide-narrow">Text</span>
      </button>
      <div className="seg">
        <button className="btn" disabled={!pane || pane.locked} title="Insert image from this device (JPEG, PNG, WebP; HEIC in Safari)" onClick={chooseImageFiles}>
          <Icon name="image" /> <span className="hide-narrow">Image</span>
        </button>
        <button
          className="btn icon snap-more"
          disabled={!pane || pane.locked}
          aria-label="More image options"
          title="More image options"
          onClick={(e) =>
            openMenuAt(e.currentTarget, [
              { label: 'Insert image from file…', icon: 'image', onSelect: chooseImageFiles },
              { label: 'Paste image', icon: 'paste', shortcut: 'Ctrl V', onSelect: () => void pasteFromToolbar() },
              'separator',
              { label: 'Tip: paste screenshots with Ctrl/⌘ V', disabled: true },
            ])
          }
        >
          <Icon name="chevronDown" size={10} />
        </button>
      </div>
      <button className="btn" disabled={!pane || pane.locked} title="Add page after current" onClick={() => pane && A.addPage(pane.notebookId, pane.pageId, pane.id)}>
        <Icon name="page" /> <span className="hide-narrow">Page</span>
      </button>
      <span className="sep" />
      <div className="seg zoom">
        <button className="btn icon" aria-label="Zoom out" title="Zoom out (Ctrl −)" disabled={!pane} onClick={() => pane && setZoom(pane.zoom / 1.2)}>
          <Icon name="zoomOut" />
        </button>
        <button
          className="btn zoom-value"
          disabled={!pane}
          title="Zoom presets"
          onClick={(e) =>
            pane &&
            openMenuAt(e.currentTarget, [
              ...[0.5, 0.75, 1, 1.25, 1.5, 2].map((z) => ({ label: `${Math.round(z * 100)}%`, checked: Math.abs(pane.zoom - z) < 0.01, onSelect: () => setZoom(z) })),
              'separator' as const,
              {
                label: 'Fit width',
                onSelect: () => {
                  const el = document.querySelector(`[data-pane-id="${pane.id}"] .pane-scroller`);
                  const nb = getState().notebooks[pane.notebookId];
                  const pg = nb?.pages.find((p) => p.id === pane.pageId) ?? nb?.pages[0];
                  if (el && nb && pg) setZoom((el.clientWidth - 56) / pageDims(nb, pg).width);
                },
              },
            ])
          }
        >
          {pane ? `${Math.round(pane.zoom * 100)}%` : '—'}
        </button>
        <button className="btn icon" aria-label="Zoom in" title="Zoom in (Ctrl +)" disabled={!pane} onClick={() => pane && setZoom(pane.zoom * 1.2)}>
          <Icon name="zoomIn" />
        </button>
      </div>
      <button
        className="btn"
        disabled={!tab}
        aria-label="Split view options"
        title={tab && tab.panes.length >= MAX_PANES ? 'Split view (this tab already has two panes)' : 'Split view'}
        onClick={(e) => tab && openMenuAt(e.currentTarget, tabMenu(tab))}
      >
        <Icon name="split" /> <span className="hide-narrow">Split</span> <Icon name="chevronDown" size={10} />
      </button>
      <div className="seg">
        <button
          className="btn icon"
          aria-pressed={tools.snapToGrid}
          aria-label="Snap to grid"
          title={`Snap objects to a ${tools.gridSize}-unit grid when moving (hold Alt to move freely)`}
          onClick={() => A.setTools({ snapToGrid: !tools.snapToGrid })}
        >
          <Icon name="magnet" />
        </button>
        <button
          className="btn icon snap-more"
          aria-label="Snapping and grid options"
          title="Snapping and grid options"
          onClick={(e) =>
            openMenuAt(e.currentTarget, [
              { heading: 'Moving objects' },
              { label: 'Snap to grid', checked: tools.snapToGrid, onSelect: () => A.setTools({ snapToGrid: !tools.snapToGrid }) },
              { label: 'Smart guides (page and objects)', checked: tools.smartGuides, onSelect: () => A.setTools({ smartGuides: !tools.smartGuides }) },
              { label: 'Show grid', checked: tools.showGrid, onSelect: () => A.setTools({ showGrid: !tools.showGrid }) },
              {
                label: `Grid spacing: ${tools.gridSize}`,
                submenu: [6, 12, 24, 48].map((g) => ({ label: `${g} units${g === 12 ? ' (default)' : ''}`, checked: tools.gridSize === g, onSelect: () => A.setTools({ gridSize: g }) })),
              },
              'separator',
              { label: 'Tip: hold Alt (⌥) while dragging to move freely', disabled: true },
            ])
          }
        >
          <Icon name="chevronDown" size={10} />
        </button>
      </div>
      <button
        className="btn icon"
        disabled={!pane}
        aria-pressed={!!pane?.locked}
        aria-label="Read-only (active pane)"
        title={pane?.locked ? 'Active pane is read-only: click to enable editing (L)' : 'Make the active pane read-only (L)'}
        onClick={() => pane && A.setPaneLocked(pane.id, !pane.locked)}
      >
        <Icon name={pane?.locked ? 'lock' : 'unlock'} />
      </button>
      <span className="spacer" />
      <SearchBox />
      <button className="btn icon" aria-label="Keyboard shortcuts and help" title="Shortcuts (?)" onClick={onHelp}>
        <Icon name="help" />
      </button>
      <button
        className="btn icon toolbar-hide"
        aria-label="Hide toolbar"
        title="Hide toolbar for more room (show it again from the tab row)"
        onClick={() => A.setTools({ toolbarHidden: true })}
      >
        <Icon name="chevronUp" />
      </button>
      {tableDialog && <InsertTableDialog onClose={() => setTableDialog(false)} />}
    </div>
  );
}
