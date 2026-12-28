/**
 * Pane viewport maths (pure): saving and restoring a pane's position, and
 * pinch zoom anchoring.
 *
 * A pane's position is saved as its current page plus the scroll offset from
 * that page's slot (`pageOffset`, screen px at the pane's zoom). The two are
 * always written together, so a saved page and offset can never disagree, and
 * restoring works from the page even if other pages were added or removed.
 */
import { pageAt, type PageLayout } from './pdf';

/** How far down the viewport the "current page" is read (also used by the page counter). */
export const CURRENT_PAGE_AT = 0.35;

export interface PanePosition {
  /** Index of the current page. */
  index: number;
  /** scrollTop minus the top of the current page's slot, in screen px at this zoom. */
  pageOffset: number;
}

/** The current page and offset for a scroll position. */
export function positionFromScroll(layout: PageLayout, scrollTop: number, viewportHeight: number): PanePosition {
  const index = Math.max(0, pageAt(layout, scrollTop + viewportHeight * CURRENT_PAGE_AT));
  return { index, pageOffset: Math.round((scrollTop - (layout.tops[index] ?? 0)) * 100) / 100 };
}

/**
 * Where to scroll to restore a saved position.
 *  - With `pageOffset` (0.5+): exactly the saved place relative to the saved page.
 *  - Older saves (no pageOffset): the raw scrollTop only if it still shows the
 *    saved page, otherwise the top of that page (the page is the reliable part).
 *  - No valid page: the top.
 */
export function restoreScrollTop(layout: PageLayout, index: number, saved: { pageOffset?: number; scrollTop?: number }, viewportHeight: number): number {
  if (index < 0 || index >= layout.tops.length) return 0;
  if (typeof saved.pageOffset === 'number' && Number.isFinite(saved.pageOffset)) return Math.max(0, layout.tops[index] + saved.pageOffset);
  const st = saved.scrollTop ?? 0;
  if (st > 0 && pageAt(layout, st + viewportHeight * CURRENT_PAGE_AT) === index) return st;
  return Math.max(0, layout.tops[index] - 6);
}

/* ---------------------------------------------------- pinch zoom */

export interface Point {
  x: number;
  y: number;
}

export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Zoom after pinching from `d0` to `d` apart, within the limits, rounded like the zoom controls. */
export function pinchZoom(z0: number, d0: number, d: number, min: number, max: number): number {
  const z = d0 > 0 ? z0 * (d / d0) : z0;
  return Math.min(max, Math.max(min, Math.round(z * 100) / 100));
}

/** The pane's scroll geometry when a gesture starts or ends. */
export interface ViewGeometry {
  layout: PageLayout;
  zoom: number;
  scrollLeft: number;
  scrollTop: number;
  /** Scroller's top-left on screen (client px). */
  left: number;
  top: number;
  /** Left and top edges of the page column inside the scrolled content (px). */
  pagesLeft: number;
  pagesTop: number;
  /** Width of the page column (px). */
  pagesWidth: number;
  /** Height of the label above each page (px, not scaled). */
  label: number;
}

/** A content point that zoom does not move: page index plus offsets in page units. */
export interface ZoomAnchor {
  index: number;
  /** Page units below the page's top edge. */
  dy: number;
  /** Page units from the page column's centre line (pages are centred). */
  dx: number;
}

/** The content under a screen point. */
export function anchorAtPoint(g: ViewGeometry, p: Point): ZoomAnchor {
  const cy = g.scrollTop + (p.y - g.top) - g.pagesTop;
  const index = Math.max(0, pageAt(g.layout, cy));
  const dy = (cy - (g.layout.tops[index] ?? 0) - g.label) / g.zoom;
  const cx = g.scrollLeft + (p.x - g.left) - g.pagesLeft;
  const dx = (cx - g.pagesWidth / 2) / g.zoom;
  return { index, dy, dx };
}

/** Scroll offsets that put an anchor under a screen point (the browser clamps to the scroll range). */
export function scrollToAnchor(g: Omit<ViewGeometry, 'scrollLeft' | 'scrollTop'>, a: ZoomAnchor, p: Point): { scrollLeft: number; scrollTop: number } {
  const i = Math.max(0, Math.min(g.layout.tops.length - 1, a.index));
  const cy = g.pagesTop + (g.layout.tops[i] ?? 0) + g.label + a.dy * g.zoom;
  const cx = g.pagesLeft + g.pagesWidth / 2 + a.dx * g.zoom;
  return { scrollTop: Math.round(cy - (p.y - g.top)), scrollLeft: Math.round(cx - (p.x - g.left)) };
}

/**
 * CSS for previewing a pinch without re-rendering: scale about the start
 * midpoint and move by the midpoint's travel (two-finger pan).
 */
export function pinchPreview(start: Point, now: Point, k: number, pagesRect: { left: number; top: number }): { origin: string; transform: string } {
  return {
    origin: `${start.x - pagesRect.left}px ${start.y - pagesRect.top}px`,
    transform: `translate(${now.x - start.x}px, ${now.y - start.y}px) scale(${k})`,
  };
}
