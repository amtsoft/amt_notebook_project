/** Ink geometry helpers (pure; no canvas). */
import type { InkStroke } from './types';

export interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export function strokeBounds(s: InkStroke): Box {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (let i = 0; i < s.points.length; i += 3) {
    const x = s.points[i], y = s.points[i + 1];
    if (x < x1) x1 = x;
    if (y < y1) y1 = y;
    if (x > x2) x2 = x;
    if (y > y2) y2 = y;
  }
  const pad = s.width;
  return { x1: x1 - pad, y1: y1 - pad, x2: x2 + pad, y2: y2 + pad };
}

/** Pen width for a given pressure (0..1). Pressure-less input uses the base width. */
export function widthAt(s: Pick<InkStroke, 'tool' | 'width' | 'hasPressure'>, pressure: number): number {
  if (s.tool === 'highlighter' || !s.hasPressure) return s.width;
  return s.width * (0.35 + Math.min(1, Math.max(0, pressure)) * 1.3);
}

function distToSegmentSq(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const len = dx * dx + dy * dy;
  let t = len ? ((px - ax) * dx + (py - ay) * dy) / len : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx - px, cy = ay + t * dy - py;
  return cx * cx + cy * cy;
}

/** True when a circle at (x, y) with the given radius touches the stroke. */
export function strokeHit(s: InkStroke, x: number, y: number, radius: number): boolean {
  const b = strokeBounds(s);
  if (x < b.x1 - radius || x > b.x2 + radius || y < b.y1 - radius || y > b.y2 + radius) return false;
  const r = radius + s.width / 2;
  const r2 = r * r;
  const p = s.points;
  if (p.length === 3) return (p[0] - x) ** 2 + (p[1] - y) ** 2 <= r2;
  for (let i = 3; i < p.length; i += 3) {
    if (distToSegmentSq(x, y, p[i - 3], p[i - 2], p[i], p[i + 1]) <= r2) return true;
  }
  return false;
}

/** Strokes hit by the eraser moving from (ax, ay) to (bx, by). */
export function strokesHitAlong(strokes: InkStroke[], ax: number, ay: number, bx: number, by: number, radius: number): string[] {
  const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / Math.max(2, radius / 2)));
  const hits: string[] = [];
  for (const s of strokes) {
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (strokeHit(s, ax + (bx - ax) * t, ay + (by - ay) * t, radius)) {
        hits.push(s.id);
        break;
      }
    }
  }
  return hits;
}

/** Drop points closer than `minDist` to the previous kept point. */
export function simplifyPoints(points: number[], minDist = 0.6): number[] {
  if (points.length <= 6) return points.map((v) => Math.round(v * 100) / 100);
  const out = [points[0], points[1], points[2]];
  const d2 = minDist * minDist;
  for (let i = 3; i < points.length; i += 3) {
    const lx = out[out.length - 3], ly = out[out.length - 2];
    const last = i === points.length - 3;
    if (last || (points[i] - lx) ** 2 + (points[i + 1] - ly) ** 2 >= d2) out.push(points[i], points[i + 1], points[i + 2]);
  }
  return out.map((v) => Math.round(v * 100) / 100);
}

/**
 * Convert a pointer position to page units given the page element's on-screen
 * rectangle. Independent of zoom: the rectangle already reflects it.
 */
export function clientToPage(clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number }, pageWidth: number, pageHeight: number) {
  return { x: ((clientX - rect.left) / rect.width) * pageWidth, y: ((clientY - rect.top) / rect.height) * pageHeight };
}
