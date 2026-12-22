/**
 * Partial ("stroke") erasing by vector clipping.
 *
 * A stroke is a polyline of [x, y, pressure] points drawn with round caps.
 * The eraser sweeps a capsule (a segment with a radius) between consecutive
 * pointer positions, so fast drags and sparse events leave no gaps, and a tap
 * is a capsule of length zero.
 *
 * A point of the stroke's centre line is erased when it lies within
 * `radius + strokeWidth / 2` of the eraser path, i.e. whenever any ink pixel
 * around that point is under the eraser circle. The surviving parts become new
 * ordinary strokes (same tool, colour, width and pressure) with boundary points
 * interpolated exactly on the cut, so the result renders with the existing
 * renderer, saves like any other ink, and undo simply restores the original.
 */
import { newId } from './ids';
import { strokeBounds, widthAt, type Box } from './ink';
import type { InkStroke } from './types';

export interface Capsule {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

function distSqToSegment(px: number, py: number, c: Capsule) {
  const dx = c.bx - c.ax, dy = c.by - c.ay;
  const len = dx * dx + dy * dy;
  let t = len ? ((px - c.ax) * dx + (py - c.ay) * dy) / len : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const x = c.ax + t * dx - px, y = c.ay + t * dy - py;
  return x * x + y * y;
}

export function capsuleBounds(caps: Capsule[], r: number): Box {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const c of caps) {
    x1 = Math.min(x1, c.ax, c.bx);
    y1 = Math.min(y1, c.ay, c.by);
    x2 = Math.max(x2, c.ax, c.bx);
    y2 = Math.max(y2, c.ay, c.by);
  }
  return { x1: x1 - r, y1: y1 - r, x2: x2 + r, y2: y2 + r };
}

const overlaps = (a: Box, b: Box) => a.x1 <= b.x2 && a.x2 >= b.x1 && a.y1 <= b.y2 && a.y2 >= b.y1;

/** Half the widest the stroke is ever drawn (pressure included). */
function halfWidth(s: InkStroke) {
  if (s.tool === 'highlighter' || !s.hasPressure) return s.width / 2;
  let max = 0;
  for (let i = 2; i < s.points.length; i += 3) max = Math.max(max, widthAt(s, s.points[i]));
  return max / 2;
}

function polylineLength(p: number[]) {
  let len = 0;
  for (let i = 3; i < p.length; i += 3) len += Math.hypot(p[i] - p[i - 3], p[i + 1] - p[i - 2]);
  return len;
}

/**
 * Erase the parts of `stroke` under the eraser path.
 * Returns null when the stroke is untouched, otherwise the surviving fragments
 * (possibly none).
 */
export function eraseFromStroke(stroke: InkStroke, caps: Capsule[], radius: number): InkStroke[] | null {
  if (!caps.length || !stroke.points.length) return null;
  const half = halfWidth(stroke);
  const r = radius + half;
  const r2 = r * r;
  if (!overlaps(strokeBounds(stroke), capsuleBounds(caps, radius))) return null;
  const near = caps.filter((c) => overlaps(strokeBounds(stroke), capsuleBounds([c], r)));
  if (!near.length) return null;
  const inside = (x: number, y: number) => near.some((c) => distSqToSegment(x, y, c) <= r2);

  const p = stroke.points;
  const n = p.length / 3;
  if (n === 1) return inside(p[0], p[1]) ? [] : null;

  // Walk the stroke in small steps, refining each in/out boundary by bisection.
  const step = Math.max(0.25, Math.min(radius / 3, 1.5));
  const fragments: number[][] = [];
  let cur: number[] | null = inside(p[0], p[1]) ? null : [p[0], p[1], p[2]];
  let touched = cur === null;
  for (let i = 1; i < n; i++) {
    const ax = p[(i - 1) * 3], ay = p[(i - 1) * 3 + 1], ap = p[(i - 1) * 3 + 2];
    const bx = p[i * 3], by = p[i * 3 + 1], bp = p[i * 3 + 2];
    const len = Math.hypot(bx - ax, by - ay);
    const k = Math.max(1, Math.ceil(len / step));
    let prevT = 0;
    let prevIn = cur === null;
    for (let j = 1; j <= k; j++) {
      const t = j / k;
      const isIn = inside(ax + (bx - ax) * t, ay + (by - ay) * t);
      if (isIn !== prevIn) {
        touched = true;
        // Bisection between prevT and t for the exact cut point.
        let lo = prevT, hi = t;
        for (let it = 0; it < 12; it++) {
          const mid = (lo + hi) / 2;
          if (inside(ax + (bx - ax) * mid, ay + (by - ay) * mid) === prevIn) lo = mid;
          else hi = mid;
        }
        const ct = prevIn ? hi : lo; // stay on the surviving side
        const pt = [ax + (bx - ax) * ct, ay + (by - ay) * ct, ap + (bp - ap) * ct];
        if (prevIn) cur = pt;
        else {
          cur!.push(...pt);
          fragments.push(cur!);
          cur = null;
        }
        prevIn = isIn;
      }
      prevT = t;
    }
    if (cur && !prevIn) cur.push(bx, by, bp);
  }
  if (cur) fragments.push(cur);
  if (!touched) return null;

  // Drop slivers that would only render as stray dots.
  const minLen = Math.max(0.75, half * 1.2);
  return fragments
    .map((pts) => dedupe(pts))
    .filter((pts) => pts.length >= 6 && polylineLength(pts) >= minLen)
    .map((pts) => ({ ...stroke, id: newId('stk'), points: pts.map((v) => Math.round(v * 100) / 100) }));
}

function dedupe(pts: number[]) {
  const out: number[] = [];
  for (let i = 0; i < pts.length; i += 3) {
    const l = out.length;
    if (l && Math.abs(out[l - 3] - pts[i]) < 1e-3 && Math.abs(out[l - 2] - pts[i + 1]) < 1e-3) continue;
    out.push(pts[i], pts[i + 1], pts[i + 2]);
  }
  return out;
}

/**
 * Apply a partial erase to a list of strokes. Returns the new list (same array
 * when nothing changed) and, for each erased original id, its fragments.
 */
export function eraseFromStrokes(strokes: InkStroke[], caps: Capsule[], radius: number) {
  let changed = false;
  const replaced = new Map<string, InkStroke[]>();
  const out: InkStroke[] = [];
  for (const s of strokes) {
    const r = eraseFromStroke(s, caps, radius);
    if (r === null) out.push(s);
    else {
      changed = true;
      replaced.set(s.id, r);
      out.push(...r);
    }
  }
  return { strokes: changed ? out : strokes, replaced };
}

/**
 * Commit a finished gesture onto the page's *current* strokes: each original
 * stroke that was erased is replaced, in place, by its final fragments.
 * Strokes added meanwhile (e.g. from another pane) are kept.
 */
export function applyStrokeReplacements(strokes: InkStroke[], replacements: Map<string, InkStroke[]>): InkStroke[] {
  if (!replacements.size) return strokes;
  return strokes.flatMap((s) => replacements.get(s.id) ?? [s]);
}
