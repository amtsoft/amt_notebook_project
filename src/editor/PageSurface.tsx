/**
 * One notebook page: paper, document objects, and the independent ink layer
 * on top. Page content is laid out in page units and scaled with a CSS
 * transform; the ink canvases are sized for the zoom so ink stays sharp.
 */
import { memo, useCallback } from 'react';
import { InkLayer } from '../ink/InkLayer';
import { addStroke, removeObject, removeStrokes, replaceObject, touch } from '../model/notebook';
import { applyStrokeReplacements } from '../model/erase';
import type { InkStroke, Page, PageObject } from '../model/types';
import * as A from '../state/actions';
import type { Tool } from '../state/store';
import { TableView, type TableSelection } from '../table/TableView';
import { Paper } from './Paper';
import { GuideLayer, useGuideSink } from './GuideLayer';
import { GuideContext } from './objectDrag';
import { pageAlignMenu } from './objectAlign';
import { openMenuAt } from '../ui/menu';
import { PdfPageView } from '../pdf/PdfPageView';
import { useApp } from '../state/store';
import { TextBoxView } from './TextBoxView';
import { ImageView } from '../images/ImageView';
import { ImageSelection } from '../images/ImageSelection';
import { commitImage } from '../images/imageActions';
import type { ImageObject } from '../model/types';

export type ObjectSelection = { kind: 'table'; sel: TableSelection } | { kind: 'text'; id: string } | { kind: 'image'; id: string } | null;

export interface Flash {
  objectId: string;
  row?: number;
  col?: number;
  nonce: number;
}

interface Props {
  paneId: string;
  notebookId: string;
  page: Page;
  width: number;
  height: number;
  zoom: number;
  tool: Tool;
  locked: boolean;
  selection: ObjectSelection;
  flash: Flash | null;
  onSelection: (pageId: string, s: ObjectSelection) => void;
  onActivate: () => void;
}

export const PageSurface = memo(function PageSurface(p: Props) {
  const { paneId, notebookId, page, width, height, zoom, tool, locked, selection, flash, onSelection, onActivate } = p;
  const editable = !locked && tool === 'select';
  const pageId = page.id;
  const label = useApp((s) => s.notebooks[notebookId]?.title ?? 'PDF');
  const showGrid = useApp((s) => s.tools.showGrid);
  const gridSize = useApp((s) => s.tools.gridSize);
  const [guides, guideSink] = useGuideSink();

  // Every change made on this page is attributed to this pane, so a read-only pane
  // refuses it even when another pane is active (and an editable pane is never
  // blocked because a different, read-only pane happens to be active).
  const edit = useCallback((fn: (pg: Page) => Page, label: string) => A.inPane(paneId, () => A.editPage(notebookId, pageId, fn, label)), [paneId, notebookId, pageId]);
  const commitObject = useCallback((o: PageObject, label: string) => edit((pg) => replaceObject(pg, o), label), [edit]);
  const onStroke = useCallback((s: InkStroke) => edit((pg) => addStroke(pg, s), 'Draw'), [edit]);
  const onErase = useCallback((ids: Set<string>) => edit((pg) => removeStrokes(pg, ids), 'Erase'), [edit]);
  const onErasePartial = useCallback(
    (repl: Map<string, InkStroke[]>) => edit((pg) => touch({ ...pg, strokes: applyStrokeReplacements(pg.strokes, repl) }), 'Erase'),
    [edit],
  );
  const setSel = useCallback((s: ObjectSelection) => onSelection(pageId, s), [onSelection, pageId]);
  const onImageCommit = useCallback((o: ImageObject, label: string) => A.inPane(paneId, () => commitImage(notebookId, pageId, o, label)), [paneId, notebookId, pageId]);
  const selectedImage =
    editable && selection?.kind === 'image' ? (page.objects.find((o) => o.id === selection.id && o.type === 'image') as ImageObject | undefined) : undefined;

  return (
    <div className="page-frame" data-page-id={pageId} style={{ width: width * zoom, height: height * zoom }}>
      <div
        className="page-content"
        style={{ width, height, transform: `scale(${zoom})` }}
        onPointerDown={(e) => {
          onActivate();
          if (editable && (e.target as HTMLElement).closest('.paper') && selection) setSel(null);
        }}
      >
        <Paper template={page.template} width={width} height={height} />
        {page.background?.kind === 'pdf' && (
          <PdfPageView pdfId={page.background.pdfId} pageIndex={page.background.pageIndex} width={width} height={height} zoom={zoom} label={label} />
        )}
        {showGrid && editable && (
          // Snap-grid overlay: display only, never saved or drawn into the page.
          <div className="snap-grid" aria-hidden="true" style={{ backgroundSize: `${gridSize}px ${gridSize}px` }} />
        )}
        <GuideContext.Provider value={guideSink}>
        {page.objects.map((o) =>
          o.type === 'table' ? (
            <TableView
              key={o.id}
              table={o}
              zoom={zoom}
              editable={editable}
              selection={selection?.kind === 'table' && selection.sel.tableId === o.id ? selection.sel : null}
              flash={flash?.objectId === o.id ? flash : null}
              onSelectionChange={(s) => setSel(s ? { kind: 'table', sel: s } : null)}
              onUpdate={(fn, label) => A.inPane(paneId, () => A.editTable(notebookId, pageId, o.id, fn, label))}
              onCellCommit={(row, col, text) => A.inPane(paneId, () => A.setTableCellText(notebookId, pageId, o.id, row, col, text))}
            />
          ) : o.type === 'image' ? (
            <ImageView
              key={o.id}
              obj={o}
              zoom={zoom}
              editable={editable}
              selected={selectedImage?.id === o.id}
              onSelect={() => selectedImage?.id !== o.id && setSel({ kind: 'image', id: o.id })}
              onCommit={onImageCommit}
            />
          ) : (
            <TextBoxView
              key={o.id}
              obj={o}
              zoom={zoom}
              editable={editable}
              selected={selection?.kind === 'text' && selection.id === o.id}
              onSelect={(on) => setSel(on ? { kind: 'text', id: o.id } : null)}
              onCommit={commitObject}
              onPositionMenu={(el) => openMenuAt(el, pageAlignMenu(notebookId, pageId, o.id))}
              onDelete={() => {
                edit((pg) => removeObject(pg, o.id), 'Delete text');
                setSel(null);
              }}
            />
          ),
        )}
        </GuideContext.Provider>
        {selectedImage && (
          <ImageSelection
            key={selectedImage.id}
            obj={selectedImage}
            zoom={zoom}
            page={{ w: width, h: height }}
            sel={{ paneId, notebookId, pageId, id: selectedImage.id }}
            onCommit={onImageCommit}
          />
        )}
        <GuideLayer guides={guides} zoom={zoom} />
      </div>
      <InkLayer
        strokes={page.strokes}
        width={width}
        height={height}
        zoom={zoom}
        tool={locked ? null : tool}
        onStroke={onStroke}
        onErase={onErase}
        onErasePartial={onErasePartial}
        onActivate={onActivate}
      />
    </div>
  );
});
