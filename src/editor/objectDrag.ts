/**
 * Shared move/resize dragging for page objects (tables, text boxes, and any
 * future object type). Positions are page units; the page and the other
 * objects are measured once when the drag starts (not on every move), the
 * object is previewed locally while dragging, and the result is committed once.
 *
 * Snapping follows the editor's snap settings; hold Alt (⌥) to move freely.
 */
import { createContext } from 'react';
import { snapMove, snapResize, thresholdFor, type Guide, type Rect, type SnapEnv, type SnapSettings, type SnapState } from '../model/snap';
import { getState } from '../state/store';

/** Where an object's drag reports its temporary guides (one per page). */
export interface GuideSink {
  set: (guides: Guide[]) => void;
}
export const GuideContext = createContext<GuideSink>({ set: () => {} });

export function currentSnapSettings(): SnapSettings {
  const t = getState().tools;
  return { grid: t.snapToGrid ? t.gridSize : null, guides: t.smartGuides };
}

/** Measure the page and every other object on it (layout sizes are page units). */
export function measureEnv(objectEl: HTMLElement, zoom: number): { env: SnapEnv; self: Rect } | null {
  const page = objectEl.closest<HTMLElement>('.page-content');
  if (!page) return null;
  // Rotated objects (images) publish their bounding box; others are measured from layout.
  const rectOf = (el: HTMLElement): Rect => {
    const b = el.dataset.bbox?.split(' ').map(Number);
    if (b && b.length === 4 && b.every(Number.isFinite)) return { x: b[0], y: b[1], w: b[2], h: b[3] };
    return { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
  };
  const others = [...page.querySelectorAll<HTMLElement>('[data-object-id]')].filter((el) => el !== objectEl).map(rectOf);
  return { env: { page: { w: page.offsetWidth, h: page.offsetHeight }, others, threshold: thresholdFor(zoom) }, self: rectOf(objectEl) };
}

export type DragMode = 'move' | 'resize-right' | 'resize-corner';

interface DragOptions {
  e: React.PointerEvent;
  objectEl: HTMLElement;
  /** Model position (the source of truth; measured size is used for w/h). */
  x: number;
  y: number;
  zoom: number;
  mode: DragMode;
  guides: GuideSink;
  /** The box being dragged, when it is not the element's layout box (a rotated image's bounding box). */
  rect?: Rect;
  /** Keep the box inside its page (images). */
  clampToPage?: boolean;
  /** Called on the first real movement (not for a plain click). */
  onStart?: () => void;
  onPreview: (r: Rect) => void;
  /** Called once with the final rectangle, or null when nothing changed. */
  onEnd: (r: Rect | null) => void;
}

export function startObjectDrag(o: DragOptions) {
  o.e.preventDefault();
  o.e.stopPropagation();
  const m = measureEnv(o.objectEl, o.zoom);
  const start: Rect = o.rect ?? { x: o.x, y: o.y, w: m?.self.w ?? 0, h: m?.self.h ?? 0 };
  const page = m?.env.page;
  let started = false;
  const settings = currentSnapSettings();
  const sx = o.e.clientX, sy = o.e.clientY;
  const pointerId = o.e.pointerId;
  let state: SnapState = {};
  let last: Rect | null = null;

  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const dx = (ev.clientX - sx) / o.zoom, dy = (ev.clientY - sy) / o.zoom;
    if (!started) {
      // A small jitter is still a click.
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
      started = true;
      o.onStart?.();
    }
    const free = ev.altKey || !m;
    let r: Rect;
    let guides: Guide[] = [];
    if (o.mode === 'move') {
      r = { ...start, x: start.x + dx, y: start.y + dy };
      if (!free) {
        const s = snapMove(r, m!.env, settings, state);
        state = s.state;
        guides = s.guides;
        r = { ...r, x: s.x, y: s.y };
      }
    } else {
      r = { ...start, w: start.w + dx, h: o.mode === 'resize-corner' ? start.h + dy : start.h };
      if (!free) {
        const s = snapResize(r, m!.env, settings, { right: true, bottom: o.mode === 'resize-corner' }, state);
        state = s.state;
        guides = s.guides;
        r = { ...r, w: s.w, h: s.h };
      }
    }
    if (o.clampToPage && page) {
      r = { ...r, x: Math.min(Math.max(0, r.x), Math.max(0, page.w - r.w)), y: Math.min(Math.max(0, r.y), Math.max(0, page.h - r.h)) };
    }
    last = r;
    o.guides.set(guides);
    o.onPreview(r);
  };
  const isTouch = o.e.pointerType === 'touch';
  const stop = (result: Rect | null) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    window.removeEventListener('notebook:pinch-start', onPinch);
    o.guides.set([]);
    o.onEnd(result);
  };
  const end = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    // A cancelled pointer (e.g. the system took over the touch) changes nothing.
    stop(ev.type === 'pointerup' ? last : null);
  };
  // A second finger turned this touch into a pinch: abandon the drag.
  const onPinch = () => isTouch && stop(null);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  window.addEventListener('notebook:pinch-start', onPinch);
}
