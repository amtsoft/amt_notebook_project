/**
 * A workspace pane: an independent, scrollable view of one notebook.
 * Each pane keeps its own page, scroll position, zoom, lock state and
 * object selection. Only pages near the viewport are fully rendered.
 */
import { setSelectedImage } from '../images/imageActions';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PageSurface, type Flash, type ObjectSelection } from '../editor/PageSurface';
import { pageLabel } from '../model/notebook';
import { anchorAt, layoutPages, offsetFor, pageAt, pageDims } from '../model/pdf';
import type { TableObject } from '../model/types';
import { findPane, MAX_ZOOM, MIN_ZOOM } from '../model/workspace';
import * as A from '../state/actions';
import { getState, setState, useApp } from '../state/store';
import { TableBar } from '../table/TableBar';
import { Icon } from '../ui/Icon';
import { openMenuAt, type MenuItem } from '../ui/menu';
import { useDrag } from './dnd';

const PAD = 20;
const LABEL = 22;
const GAP = 26;

export const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));

interface Props {
  tabId: string;
  paneId: string;
  isActive: boolean;
  isSplit: boolean;
  collapsed: boolean;
}

export function PaneView({ tabId, paneId, isActive, isSplit, collapsed }: Props) {
  const pane = useApp((s) => findPane(s.workspace, paneId)?.pane);
  const nb = useApp((s) => (pane ? s.notebooks[pane.notebookId] : undefined));
  const tool = useApp((s) => s.tools.tool);
  const nav = useApp((s) => s.nav[paneId]);
  const expanded = useApp((s) => s.expandedPaneId === paneId);
  const drag = useDrag();
  const scroller = useRef<HTMLDivElement>(null);
  const [vis, setVis] = useState({ first: 0, last: 1 });
  const [selection, setSelection] = useState<{ pageId: string; sel: ObjectSelection } | null>(null);
  const [flash, setFlash] = useState<{ pageId: string; flash: Flash } | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafId = useRef(0);

  const zoom = pane?.zoom ?? 1;
  const pages = useMemo(() => nb?.pages ?? [], [nb?.pages]);
  // Pages may differ in size (PDFs), so slots are laid out individually.
  const sizes = useMemo(() => (nb ? pages.map((p) => pageDims(nb, p)) : []), [nb?.pageSize, pages]); // eslint-disable-line react-hooks/exhaustive-deps
  const layout = useMemo(() => layoutPages(sizes, zoom, { pad: PAD, label: LABEL, gap: GAP }), [sizes, zoom]);
  const live = useRef({ layout, pages, pane, zoom });
  live.current = { layout, pages, pane, zoom };

  const measure = useCallback(() => {
    rafId.current = 0;
    const el = scroller.current;
    const { layout: lay, pages: pg, pane: p } = live.current;
    if (!el || !p || !pg.length) return;
    const st = el.scrollTop, vh = el.clientHeight;
    const first = Math.max(0, pageAt(lay, st));
    const last = Math.max(first, pageAt(lay, st + vh));
    setVis((v) => (v.first === first && v.last === last ? v : { first, last }));
    const current = Math.max(0, pageAt(lay, st + vh * 0.35));
    if (pg[current] && pg[current].id !== p.pageId) A.updatePane(paneId, { pageId: pg[current].id });
  }, [paneId]);

  const onScroll = () => {
    if (!rafId.current) rafId.current = requestAnimationFrame(measure);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      const el = scroller.current;
      if (el) A.updatePane(paneId, { scrollTop: Math.round(el.scrollTop), scrollLeft: Math.round(el.scrollLeft) });
    }, 250);
  };

  // Restore the saved scroll position once, when the pane mounts.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !pane) return;
    const idx = pages.findIndex((p) => p.id === pane.pageId);
    if (pane.scrollTop > 0) {
      el.scrollTop = pane.scrollTop;
      el.scrollLeft = pane.scrollLeft;
    } else if (idx > 0) el.scrollTop = layout.tops[idx];
    measure();
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      cancelAnimationFrame(rafId.current);
      rafId.current = 0;
    };
  }, [pane?.notebookId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Save the exact scroll position when the pane unmounts (e.g. switching tabs).
  useEffect(() => {
    const el = scroller.current;
    return () => {
      if (el && live.current.pane) A.updatePane(paneId, { scrollTop: Math.round(el.scrollTop), scrollLeft: Math.round(el.scrollLeft) });
    };
  }, [paneId]);

  // Keep the visual centre stable while zooming: anchor on page index + fraction.
  const prevLayout = useRef(layout);
  useLayoutEffect(() => {
    const el = scroller.current;
    const prev = prevLayout.current;
    prevLayout.current = layout;
    if (!el || prev === layout || prev.tops.length !== layout.tops.length || prev.total === layout.total) return;
    const vh = el.clientHeight, vw = el.clientWidth;
    const anchor = anchorAt(prev, el.scrollTop + vh / 2);
    const fx = (el.scrollLeft + vw / 2) / Math.max(1, prev.maxWidth + 48);
    el.scrollTop = offsetFor(layout, anchor) - vh / 2;
    el.scrollLeft = fx * (layout.maxWidth + 48) - vw / 2;
    measure();
  }, [layout, measure]);

  // Re-measure when the notebook's page count changes or the pane resizes.
  useEffect(() => {
    measure();
  }, [pages.length, measure]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  // Navigation requests (sidebar, search, page buttons).
  useEffect(() => {
    if (!nav) return;
    const el = scroller.current;
    const idx = live.current.pages.findIndex((p) => p.id === nav.pageId);
    if (!el || idx < 0) return;
    el.scrollTo({ top: live.current.layout.tops[idx] - 6, behavior: 'auto' });
    if (nav.highlight) setFlash({ pageId: nav.pageId, flash: { ...nav.highlight, nonce: nav.nonce } });
    measure();
  }, [nav?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ctrl/Cmd + wheel (and trackpad pinch) zooms this pane.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const z = live.current.zoom;
      A.updatePane(paneId, { zoom: clampZoom(z * Math.exp(-e.deltaY * 0.01)) });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [paneId]);

  // Select an object that was just inserted from the toolbar.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail as { paneId: string; pageId: string; objectId: string | null; kind: 'table' | 'text' | 'image' | 'none' };
      if (d.paneId !== paneId) return;
      if (d.kind === 'none' || !d.objectId) {
        setSelection(null);
        return;
      }
      setSelection({
        pageId: d.pageId,
        sel:
          d.kind === 'table'
            ? { kind: 'table', sel: { tableId: d.objectId, anchor: { r: 0, c: 0 }, focus: { r: 0, c: 0 }, editing: null } }
            : d.kind === 'image'
              ? { kind: 'image', id: d.objectId }
              : { kind: 'text', id: d.objectId },
      });
    };
    window.addEventListener('notebook:select-object', on);
    return () => window.removeEventListener('notebook:select-object', on);
  }, [paneId]);

  // Tell the clipboard handlers which image (if any) this pane has selected.
  useEffect(() => {
    if (selection?.sel?.kind === 'image' && pane) setSelectedImage({ paneId, notebookId: pane.notebookId, pageId: selection.pageId, id: selection.sel.id });
    else setSelectedImage(null, paneId);
  }, [selection, paneId, pane?.notebookId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Clear selection when the tool changes away from select.
  useEffect(() => {
    if (tool !== 'select') setSelection(null);
  }, [tool]);

  const onSelection = useCallback((pageId: string, sel: ObjectSelection) => setSelection(sel ? { pageId, sel } : null), []);
  const activate = useCallback(() => {
    if (!isActive) A.setActivePane(paneId);
  }, [isActive, paneId]);

  if (!pane || !nb) return <div className="pane empty">This notebook is no longer available.</div>;

  const idx = Math.max(0, pages.findIndex((p) => p.id === pane.pageId));
  const goTo = (i: number) => pages[i] && A.navigatePane(paneId, pages[i].id);
  const selPage = selection && pages.find((p) => p.id === selection.pageId);
  const selTable =
    selection?.sel?.kind === 'table' && selPage
      ? (selPage.objects.find((o) => o.type === 'table' && o.id === (selection.sel as { sel: { tableId: string } }).sel.tableId) as TableObject | undefined)
      : undefined;

  const pageMenu = (): MenuItem[] =>
    pages.map((p, i) => ({
      label: `${i + 1}. ${pageLabel(nb, p.id)}`,
      icon: p.bookmarked ? 'bookmark' : undefined,
      checked: i === idx,
      onSelect: () => goTo(i),
    }));

  const dropHere = drag?.target?.kind === 'pane' && drag.target.paneId === paneId ? drag.target.side : null;

  if (collapsed) {
    return (
      <div className="pane collapsed" data-pane-id={paneId} data-pane-tab={tabId}>
        <button className="btn icon flat" aria-label={`Show ${nb.title}`} title={`Show ${nb.title}`} onClick={() => setState({ expandedPaneId: null })}>
          <Icon name="chevronRight" />
        </button>
        <span className="collapsed-title">{nb.title}</span>
      </div>
    );
  }

  return (
    <section
      className={`pane${isActive ? ' active' : ''}${pane.locked ? ' locked' : ''}`}
      data-pane-id={paneId}
      data-pane-tab={tabId}
      aria-label={`${nb.title}, ${pageLabel(nb, pane.pageId)}`}
      onPointerDownCapture={activate}
      onFocusCapture={activate}
    >
      <header className="pane-header">
        <span className={`cover-chip cover-${nb.cover.color}`} />
        <button
          className="btn flat pane-title"
          title="Show another notebook in this pane"
          onClick={(e) => openMenuAt(e.currentTarget, notebookSwitchMenu(paneId, nb.id))}
        >
          <span className="pane-title-text">{nb.title}</span>
          <Icon name="chevronDown" size={10} />
        </button>
        <span className="pane-nav">
          <button className="btn icon flat" aria-label="Previous page" disabled={idx === 0} onClick={() => goTo(idx - 1)}>
            <Icon name="chevronLeft" />
          </button>
          <button className="btn flat page-picker" onClick={(e) => openMenuAt(e.currentTarget, pageMenu())} title="Go to page">
            {idx + 1} / {pages.length}
          </button>
          <button className="btn icon flat" aria-label="Next page" disabled={idx >= pages.length - 1} onClick={() => goTo(idx + 1)}>
            <Icon name="chevronRight" />
          </button>
        </span>
        <span className="spacer" />
        {pane.locked && <span className="badge lavender">Reference</span>}
        <button
          className="btn icon flat"
          aria-pressed={pane.locked}
          aria-label={pane.locked ? 'Unlock pane (allow editing)' : 'Lock pane for reading'}
          title={pane.locked ? 'Unlock pane (L)' : 'Reference mode: lock for reading (L)'}
          onClick={() => A.updatePane(paneId, { locked: !pane.locked })}
        >
          <Icon name={pane.locked ? 'lock' : 'unlock'} />
        </button>
        {isSplit && (
          <>
            <button
              className="btn icon flat"
              aria-pressed={expanded}
              aria-label={expanded ? 'Restore split' : 'Expand this pane'}
              title={expanded ? 'Restore split' : 'Expand this pane temporarily'}
              onClick={() => A.toggleExpandPane(paneId)}
            >
              <Icon name={expanded ? 'minimize' : 'maximize'} />
            </button>
            <button className="btn icon flat" aria-label="Move pane to its own tab" title="Move to its own tab" onClick={() => A.detachPane(tabId, paneId)}>
              <Icon name="popout" />
            </button>
            <button className="btn icon flat" aria-label="Close pane" title="Close pane" onClick={() => A.closePane(tabId, paneId)}>
              <Icon name="close" />
            </button>
          </>
        )}
      </header>
      {selTable && selection?.sel?.kind === 'table' && !pane.locked && tool === 'select' && (
        <TableBar
          notebookId={nb.id}
          pageId={selection.pageId}
          table={selTable}
          selection={selection.sel.sel}
          onSelection={(s) => setSelection(s ? { pageId: selection.pageId, sel: { kind: 'table', sel: s } } : null)}
        />
      )}
      <div ref={scroller} className={`pane-scroller${tool !== 'select' && !pane.locked ? ' ink-mode' : ''}`} onScroll={onScroll}>
        <div className="pages" style={{ width: layout.maxWidth + 48, paddingTop: PAD }}>
          {pages.map((p, i) => (
            <div key={p.id} className="page-slot" style={{ height: layout.heights[i] }}>
              <div className="page-label">
                <span>{i + 1}</span>
                <span className="page-label-title">{p.title || ''}</span>
                {p.bookmarked && <Icon name="bookmark" size={12} filled />}
              </div>
              {i >= vis.first - 1 && i <= vis.last + 1 ? (
                <PageSurface
                  paneId={paneId}
                  notebookId={nb.id}
                  page={p}
                  width={sizes[i].width}
                  height={sizes[i].height}
                  zoom={zoom}
                  tool={tool}
                  locked={pane.locked}
                  selection={selection?.pageId === p.id ? selection.sel : null}
                  flash={flash?.pageId === p.id ? flash.flash : null}
                  onSelection={onSelection}
                  onActivate={activate}
                />
              ) : (
                <div className="page-placeholder" style={{ width: sizes[i].width * zoom, height: sizes[i].height * zoom }} />
              )}
            </div>
          ))}
          <div className="add-page-row">
            <button className="btn" disabled={pane.locked} onClick={() => A.addPage(nb.id, pages[pages.length - 1]?.id, paneId)}>
              <Icon name="plus" /> Add page
            </button>
          </div>
        </div>
      </div>
      {dropHere && (
        <div className={`drop-overlay ${dropHere}`}>
          <span>{drag?.payload.kind === 'tab' ? 'Drop to split with this tab' : 'Drop to open beside'}</span>
        </div>
      )}
    </section>
  );
}

function notebookSwitchMenu(paneId: string, currentId: string): MenuItem[] {
  const list = Object.values(getState().notebooks)
    .filter((n) => !n.deletedAt)
    .sort((a, b) => a.title.localeCompare(b.title));
  return [
    { heading: 'Show in this pane' },
    ...list.map((n) => ({
      label: n.title,
      checked: n.id === currentId,
      onSelect: () => {
        if (n.id === currentId) return;
        A.updatePane(paneId, { notebookId: n.id, pageId: n.pages[0]?.id ?? null, scrollTop: 0, scrollLeft: 0 });
        A.updateNotebook(n.id, (x) => ({ ...x, lastOpenedAt: Date.now() }), false);
      },
    })),
  ];
}
