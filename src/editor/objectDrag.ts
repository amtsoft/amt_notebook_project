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
  const rectOf = (el: HTMLElement): Rect => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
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
  onPreview: (r: Rect) => void;
  /** Called once with the final rectangle, or null when nothing changed. */
  onEnd: (r: Rect | null) => void;
}

export function startObjectDrag(o: DragOptions) {
  o.e.preventDefault();
  o.e.stopPropagation();
  const m = measureEnv(o.objectEl, o.zoom);
  const start: Rect = { x: o.x, y: o.y, w: m?.self.w ?? 0, h: m?.self.h ?? 0 };
  const settings = currentSnapSettings();
  const sx = o.e.clientX, sy = o.e.clientY;
  const pointerId = o.e.pointerId;
  let state: SnapState = {};
  let last: Rect | null = null;

  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const dx = (ev.clientX - sx) / o.zoom, dy = (ev.clientY - sy) / o.zoom;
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
    last = r;
    o.guides.set(guides);
    o.onPreview(r);
  };
  const end = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    o.guides.set([]);
    // A cancelled pointer (e.g. the system took over the touch) changes nothing.
    o.onEnd(ev.type === 'pointerup' ? last : null);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}
