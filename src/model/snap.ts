/**
 * Object positioning geometry: grid snapping, page alignment and smart guides.
 * Pure functions in page units, shared by every page object type.
 *
 * Priority when several things are close (per axis, deterministic):
 *   1. alignment guides (page centre, other objects' edges/centres, page edges)
 *   2. the grid (when enabled)
 *   3. the raw pointer position
 * Among guides the closest wins; ties prefer the page centre, then other
 * objects, then page edges, then the object's start/centre/end anchor in that
 * order. A guide that is already engaged is kept until the pointer moves 1.5×
 * the threshold away (hysteresis), so snapping never flickers between targets.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Guide {
  /** 'x' = vertical line at x = pos; 'y' = horizontal line at y = pos. */
  axis: 'x' | 'y';
  pos: number;
  from: number;
  to: number;
  kind: 'page' | 'object';
}

export interface SnapSettings {
  /** Grid spacing in page units, or null when grid snapping is off. */
  grid: number | null;
  /** Snap to the page and to other objects, showing guides. */
  guides: boolean;
}

export interface SnapEnv {
  page: { w: number; h: number };
  /** Other objects on the page (the dragged one excluded). */
  others: Rect[];
  /** Proximity threshold in page units (screen pixels ÷ zoom). */
  threshold: number;
}

type Anchor = 'start' | 'center' | 'end';
interface Target {
  value: number;
  kind: 'page-center' | 'object' | 'page-edge';
  /** Extent of the thing aligned to, along the other axis (for drawing the guide). */
  span: [number, number] | null;
}
export interface AxisLock {
  value: number;
  anchor: Anchor;
}
export interface SnapState {
  x?: AxisLock;
  y?: AxisLock;
}

const KIND_RANK = { 'page-center': 0, object: 1, 'page-edge': 2 } as const;
const ANCHOR_RANK = { start: 0, center: 1, end: 2 } as const;

/** Screen-pixel proximity converted to page units for a given zoom. */
export const thresholdFor = (zoom: number, px = 6) => px / Math.max(zoom, 0.01);

export const snapToGrid = (v: number, grid: number) => Math.round(v / grid) * grid;

function targets(axis: 'x' | 'y', env: SnapEnv): Target[] {
  const size = axis === 'x' ? env.page.w : env.page.h;
  const other = axis === 'x' ? env.page.h : env.page.w;
  const out: Target[] = [
    { value: size / 2, kind: 'page-center', span: null },
    { value: 0, kind: 'page-edge', span: null },
    { value: size, kind: 'page-edge', span: null },
  ];
  void other;
  for (const o of env.others) {
    const [s, len, cs, clen] = axis === 'x' ? [o.x, o.w, o.y, o.h] : [o.y, o.h, o.x, o.w];
    const span: [number, number] = [cs, cs + clen];
    out.push({ value: s, kind: 'object', span }, { value: s + len / 2, kind: 'object', span }, { value: s + len, kind: 'object', span });
  }
  return out;
}

const anchorOffset = (anchor: Anchor, len: number) => (anchor === 'start' ? 0 : anchor === 'center' ? len / 2 : len);

/**
 * Best snap for one axis. `anchors` are the parts of the object that may snap
 * (all three when moving; only the moved edge when resizing).
 */
function snapAxis(
  axis: 'x' | 'y',
  start: number,
  len: number,
  env: SnapEnv,
  s: SnapSettings,
  anchors: Anchor[],
  prev?: AxisLock,
): { pos: number; lock?: AxisLock; target?: Target } {
  if (s.guides) {
    const ts = targets(axis, env);
    // Hysteresis: keep an engaged guide while still reasonably close.
    if (prev && anchors.includes(prev.anchor)) {
      const d = prev.value - (start + anchorOffset(prev.anchor, len));
      const t = ts.find((x) => Math.abs(x.value - prev.value) < 1e-6);
      if (t && Math.abs(d) <= env.threshold * 1.5) return { pos: start + d, lock: prev, target: t };
    }
    let best: { d: number; t: Target; a: Anchor } | null = null;
    for (const t of ts) {
      for (const a of anchors) {
        const d = t.value - (start + anchorOffset(a, len));
        if (Math.abs(d) > env.threshold) continue;
        if (
          !best ||
          Math.abs(d) < Math.abs(best.d) - 1e-9 ||
          (Math.abs(Math.abs(d) - Math.abs(best.d)) <= 1e-9 &&
            (KIND_RANK[t.kind] - KIND_RANK[best.t.kind] || ANCHOR_RANK[a] - ANCHOR_RANK[best.a] || t.value - best.t.value) < 0)
        ) {
          best = { d, t, a };
        }
      }
    }
    if (best) return { pos: start + best.d, lock: { value: best.t.value, anchor: best.a }, target: best.t };
  }
  if (s.grid) {
    // Grid snapping moves the edge being dragged (or the start edge when moving).
    const a = anchors.length === 1 ? anchors[0] : 'start';
    const off = anchorOffset(a, len);
    return { pos: snapToGrid(start + off, s.grid) - off };
  }
  return { pos: start };
}

function guideFor(axis: 'x' | 'y', target: Target, r: Rect, env: SnapEnv): Guide {
  const pageSpan: [number, number] = axis === 'x' ? [0, env.page.h] : [0, env.page.w];
  if (target.kind !== 'object' || !target.span) {
    return { axis, pos: target.value, from: pageSpan[0], to: pageSpan[1], kind: 'page' };
  }
  const own: [number, number] = axis === 'x' ? [r.y, r.y + r.h] : [r.x, r.x + r.w];
  return { axis, pos: target.value, from: Math.min(own[0], target.span[0]) - 8, to: Math.max(own[1], target.span[1]) + 8, kind: 'object' };
}

/** Snap a moving object. Returns its snapped top-left, the guides to show and the state for hysteresis. */
export function snapMove(r: Rect, env: SnapEnv, s: SnapSettings, prev: SnapState = {}) {
  const all: Anchor[] = ['start', 'center', 'end'];
  const sx = snapAxis('x', r.x, r.w, env, s, all, prev.x);
  const sy = snapAxis('y', r.y, r.h, env, s, all, prev.y);
  const out = { ...r, x: sx.pos, y: sy.pos };
  const guides: Guide[] = [];
  if (sx.target) guides.push(guideFor('x', sx.target, out, env));
  if (sy.target) guides.push(guideFor('y', sy.target, out, env));
  return { x: sx.pos, y: sy.pos, guides, state: { x: sx.lock, y: sy.lock } as SnapState };
}

/**
 * Snap the moving right/bottom edge while resizing (the top-left stays put).
 * Returns the new width/height (before any minimum-size clamping by the caller).
 */
export function snapResize(r: Rect, env: SnapEnv, s: SnapSettings, edges: { right?: boolean; bottom?: boolean }, prev: SnapState = {}) {
  let w = r.w, h = r.h;
  const guides: Guide[] = [];
  const state: SnapState = {};
  if (edges.right) {
    const sx = snapAxis('x', r.x, r.w, env, s, ['end'], prev.x);
    w = r.w + (sx.pos - r.x);
    state.x = sx.lock;
    if (sx.target) guides.push(guideFor('x', sx.target, { ...r, w }, env));
  }
  if (edges.bottom) {
    const sy = snapAxis('y', r.y, r.h, env, s, ['end'], prev.y);
    h = r.h + (sy.pos - r.y);
    state.y = sy.lock;
    if (sy.target) guides.push(guideFor('y', sy.target, { ...r, h }, env));
  }
  return { w, h, guides, state };
}

/* ---------------------------------------------------- page alignment commands */

export type PageAlign = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom' | 'center';

/** New top-left for aligning an object (actual measured size) to the page. */
export function alignToPage(r: Rect, page: { w: number; h: number }, cmd: PageAlign): { x: number; y: number } {
  let { x, y } = r;
  if (cmd === 'left') x = 0;
  if (cmd === 'right') x = page.w - r.w;
  if (cmd === 'hcenter' || cmd === 'center') x = (page.w - r.w) / 2;
  if (cmd === 'top') y = 0;
  if (cmd === 'bottom') y = page.h - r.h;
  if (cmd === 'vcenter' || cmd === 'center') y = (page.h - r.h) / 2;
  return { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
}
