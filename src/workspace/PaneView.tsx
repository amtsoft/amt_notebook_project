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
import { anchorAtPoint, distance, midpoint, pinchPreview, pinchZoom, positionFromScroll, restoreScrollTop, scrollToAnchor, type Point, type ViewGeometry, type ZoomAnchor } from '../model/viewport';
import { registerPositionFlusher } from './positions';
import { beginPinch, endPinch } from './gestures';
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

  // A saved position being restored: re-applied until the scroller can hold it
  // (its content laid out), so an early measurement never replaces it with page 1.
  const restoring = useRef<{ top: number; left: number; until: number } | null>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const pendingPinch = useRef<{ anchor: ZoomAnchor; point: Point } | null>(null);

  /** Try to apply the pending restore; true once it holds (or there is none). */
  const applyRestore = useCallback(() => {
    const el = scroller.current;
    const r = restoring.current;
    if (!el || !r) return true;
    if (el.clientHeight === 0 || Date.now() > r.until) {
      if (Date.now() > r.until) restoring.current = null;
      return !restoring.current;
    }
    el.scrollTop = r.top;
    el.scrollLeft = r.left;
    const maxTop = el.scrollHeight - el.clientHeight;
    // Held, or legitimately clamped because the content ends sooner.
    if (Math.abs(el.scrollTop - r.top) <= 2 || (r.top > maxTop && el.scrollTop >= maxTop - 2)) {
      restoring.current = null;
      return true;
    }
    return false;
  }, []);

  /** Save the pane's page, the offset from it and the scroll position, together. */
  const commitPosition = useCallback(() => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const el = scroller.current;
    const { layout: lay, pages: pg, pane: p } = live.current;
    if (!el || !p || !pg.length || restoring.current) return;
    // A navigation request has set the destination but the pane has not scrolled there yet:
    // the scroll position on screen is stale, so it must not replace the requested page.
    if (A.hasPendingNav(paneId)) return;
    const pos = positionFromScroll(lay, el.scrollTop, el.clientHeight);
    const page = pg[pos.index];
    if (!page) return;
    A.updatePane(paneId, { pageId: page.id, pageOffset: pos.pageOffset, scrollTop: el.scrollTop, scrollLeft: el.scrollLeft });
  }, [paneId]);

  const measure = useCallback(() => {
    rafId.current = 0;
    const el = scroller.current;
    const { layout: lay, pages: pg, pane: p } = live.current;
    if (!el || !p || !pg.length) return;
    if (!applyRestore()) return; // not laid out yet: keep the saved position
    const st = el.scrollTop, vh = el.clientHeight;
    const first = Math.max(0, pageAt(lay, st));
    const last = Math.max(first, pageAt(lay, st + vh));
    setVis((v) => (v.first === first && v.last === last ? v : { first, last }));
    // A new current page is saved at once, with its offset, so page and position never disagree.
    const current = positionFromScroll(lay, st, vh).index;
    if (pg[current] && pg[current].id !== p.pageId) commitPosition();
  }, [applyRestore, commitPosition]);

  const onScroll = () => {
    if (!rafId.current) rafId.current = requestAnimationFrame(measure);
    // Finer movement within a page is saved after a short pause (and at once on hide/unload).
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(commitPosition, 150);
  };

  // Unload, hiding the app and navigation ask every pane for its exact position.
  useEffect(() => registerPositionFlusher(commitPosition), [commitPosition]);

  // The user takes over: stop re-applying a saved position.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const stop = () => (restoring.current = null);
    const opts = { passive: true, capture: true } as const;
    el.addEventListener('wheel', stop, opts);
    el.addEventListener('touchstart', stop, opts);
    el.addEventListener('pointerdown', stop, opts);
    el.addEventListener('keydown', stop, opts);
    return () => {
      el.removeEventListener('wheel', stop, opts);
      el.removeEventListener('touchstart', stop, opts);
      el.removeEventListener('pointerdown', stop, opts);
      el.removeEventListener('keydown', stop, opts);
    };
  }, []);

  // Restore the saved position when the pane mounts or shows another notebook.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !pane) return;
    const idx = pages.findIndex((p) => p.id === pane.pageId);
    const top = restoreScrollTop(layout, idx < 0 ? 0 : idx, pane, el.clientHeight);
    restoring.current = { top, left: pane.scrollLeft, until: Date.now() + 3000 };
    measure();
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      cancelAnimationFrame(rafId.current);
      rafId.current = 0;
    };
  }, [pane?.notebookId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Save the exact position when the pane unmounts (e.g. switching tabs).
  useEffect(() => () => commitPosition(), [commitPosition]);

  // Keep the visual centre stable while zooming: anchor on page index + fraction.
  // After a pinch, the content under the fingers' midpoint is kept there instead.
  const prevLayout = useRef(layout);
  useLayoutEffect(() => {
    const el = scroller.current;
    const prev = prevLayout.current;
    prevLayout.current = layout;
    if (!el || prev === layout || prev.tops.length !== layout.tops.length || prev.total === layout.total) return;
    restoring.current = null;
    const pinch = pendingPinch.current;
    pendingPinch.current = null;
    if (pinch && pagesRef.current) {
      const r = el.getBoundingClientRect();
      const pos = scrollToAnchor(
        { layout, zoom: live.current.zoom, left: r.left, top: r.top, pagesLeft: pagesRef.current.offsetLeft, pagesTop: pagesRef.current.offsetTop, pagesWidth: pagesRef.current.offsetWidth, label: LABEL },
        pinch.anchor,
        pinch.point,
      );
      el.scrollTop = pos.scrollTop;
      el.scrollLeft = pos.scrollLeft;
    } else {
      const vh = el.clientHeight, vw = el.clientWidth;
      const anchor = anchorAt(prev, el.scrollTop + vh / 2);
      const fx = (el.scrollLeft + vw / 2) / Math.max(1, prev.maxWidth + 48);
      el.scrollTop = offsetFor(layout, anchor) - vh / 2;
      el.scrollLeft = fx * (layout.maxWidth + 48) - vw / 2;
    }
    measure();
    commitPosition();
  }, [layout, measure, commitPosition]);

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

  // Navigation requests (sidebar, search, page buttons). Each is applied once and
  // then removed, so showing the tab again later does not jump back to it. A
  // request made while the pane is not on screen waits here until it mounts.
  useEffect(() => {
    if (!nav) return;
    const el = scroller.current;
    if (!el) return;
    const idx = live.current.pages.findIndex((p) => p.id === nav.pageId);
    A.consumeNav(paneId, nav.nonce); // the page may also have been deleted meanwhile
    if (idx < 0) return;
    restoring.current = null;
    el.scrollTo({ top: live.current.layout.tops[idx] - 6, behavior: 'auto' });
    if (nav.highlight) setFlash({ pageId: nav.pageId, flash: { ...nav.highlight, nonce: nav.nonce } });
    measure();
    commitPosition();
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

  // Two-finger pinch on touch screens zooms this pane about the fingers' midpoint.
  // Touch events (not pointer events) are used so the browser cannot take the
  // fingers over for scrolling mid-gesture, and so an Apple Pencil
  // (touchType "stylus") is never counted as a finger. While pinching, the page
  // column is only transformed with CSS; the zoom is applied once, at the end.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    type Pinch = { ids: [number, number]; d0: number; m0: Point; last: Point; z0: number; z: number; anchor: ZoomAnchor; pagesRect: DOMRect };
    let g: Pinch | null = null;
    const pt = (t: Touch): Point => ({ x: t.clientX, y: t.clientY });
    const fingers = (list: TouchList) => Array.from(list).filter((t) => (t as Touch & { touchType?: string }).touchType !== 'stylus' && el.contains(t.target as Node));
    const pagesEl = () => pagesRef.current;

    const begin = (a: Touch, b: Touch) => {
      const pages = pagesEl();
      if (!pages || !live.current.pane) return;
      restoring.current = null;
      const r = el.getBoundingClientRect();
      const m0 = midpoint(pt(a), pt(b));
      const z0 = live.current.zoom;
      const geom: ViewGeometry = {
        layout: live.current.layout, zoom: z0, scrollLeft: el.scrollLeft, scrollTop: el.scrollTop, left: r.left, top: r.top,
        pagesLeft: pages.offsetLeft, pagesTop: pages.offsetTop, pagesWidth: pages.offsetWidth, label: LABEL,
      };
      g = { ids: [a.identifier, b.identifier], d0: Math.max(1, distance(pt(a), pt(b))), m0, last: m0, z0, z: z0, anchor: anchorAtPoint(geom, m0), pagesRect: pages.getBoundingClientRect() };
      pages.style.willChange = 'transform';
      beginPinch(paneId);
    };
    const preview = (list: TouchList) => {
      if (!g) return;
      const a = Array.from(list).find((t) => t.identifier === g!.ids[0]);
      const b = Array.from(list).find((t) => t.identifier === g!.ids[1]);
      const pages = pagesEl();
      if (!a || !b || !pages) return;
      g.z = pinchZoom(g.z0, g.d0, distance(pt(a), pt(b)), MIN_ZOOM, MAX_ZOOM);
      g.last = midpoint(pt(a), pt(b));
      const css = pinchPreview(g.m0, g.last, g.z / g.z0, g.pagesRect);
      pages.style.transformOrigin = css.origin;
      pages.style.transform = css.transform;
    };
    const finish = (commit: boolean) => {
      const p = g;
      g = null;
      const pages = pagesEl();
      if (pages) {
        pages.style.transform = '';
        pages.style.transformOrigin = '';
        pages.style.willChange = '';
      }
      if (!p) return;
      endPinch();
      if (!commit) return; // cancelled: back to exactly where it was
      if (p.z === p.z0) {
        // Only panned: same layout, scroll so the content follows the fingers.
        const r = el.getBoundingClientRect();
        const pos = scrollToAnchor(
          { layout: live.current.layout, zoom: p.z0, left: r.left, top: r.top, pagesLeft: pages?.offsetLeft ?? 0, pagesTop: pages?.offsetTop ?? 0, pagesWidth: pages?.offsetWidth ?? 0, label: LABEL },
          p.anchor,
          p.last,
        );
        el.scrollTop = pos.scrollTop;
        el.scrollLeft = pos.scrollLeft;
        commitPosition();
        return;
      }
      pendingPinch.current = { anchor: p.anchor, point: p.last };
      A.updatePane(paneId, { zoom: p.z });
    };

    const onStart = (e: TouchEvent) => {
      if (g) {
        if (e.cancelable) e.preventDefault();
        return;
      }
      const f = fingers(e.touches);
      if (f.length >= 2) {
        if (e.cancelable) e.preventDefault();
        begin(f[0], f[1]);
      }
    };
    const onMove = (e: TouchEvent) => {
      if (!g) return;
      if (e.cancelable) e.preventDefault();
      preview(e.touches);
    };
    const onEnd = (e: TouchEvent) => {
      if (!g) return;
      if (e.type === 'touchcancel') return finish(false);
      const ids = new Set(Array.from(e.touches).map((t) => t.identifier));
      if (!ids.has(g.ids[0]) || !ids.has(g.ids[1])) finish(true);
    };
    // Safari's own page zoom must not start on the notebook surface.
    const onGesture = (e: Event) => e.preventDefault();
    el.addEventListener('touchstart', onStart, { passive: false });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    el.addEventListener('gesturestart', onGesture);
    el.addEventListener('gesturechange', onGesture);
    return () => {
      finish(false);
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
      el.removeEventListener('gesturestart', onGesture);
      el.removeEventListener('gesturechange', onGesture);
    };
  }, [paneId, commitPosition]);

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

  // Clear selection when the tool changes away from select, or the pane becomes read-only
  // (closing table editing, the crop editor and image handles).
  useEffect(() => {
    if (tool !== 'select' || pane?.locked) setSelection(null);
  }, [tool, pane?.locked]);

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
        {pane.locked ? (
          <>
            <span className="badge lavender read-only-badge" title="This pane is read-only: you can read, scroll, zoom and navigate, but not change anything here">
              <Icon name="lock" size={11} /> Read-only
            </span>
            <button
              className="btn flat enable-editing"
              aria-pressed={true}
              aria-label="Enable editing in this pane"
              title="Enable editing in this pane (L)"
              onClick={() => A.setPaneLocked(paneId, false)}
            >
              <Icon name="unlock" /> <span>Enable editing</span>
            </button>
          </>
        ) : (
          <button
            className="btn icon flat"
            aria-pressed={false}
            aria-label="Make this pane read-only"
            title="Read-only: read and navigate without changing anything here (L)"
            onClick={() => A.setPaneLocked(paneId, true)}
          >
            <Icon name="unlock" />
          </button>
        )}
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
        <div ref={pagesRef} className="pages" style={{ width: layout.maxWidth + 48, paddingTop: PAD }}>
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
        A.updatePane(paneId, { notebookId: n.id, pageId: n.pages[0]?.id ?? null, scrollTop: 0, scrollLeft: 0, pageOffset: 0 });
        A.updateNotebook(n.id, (x) => ({ ...x, lastOpenedAt: Date.now() }), false);
      },
    })),
  ];
}
