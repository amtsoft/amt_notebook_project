/**
 * Canvas 2D rendering of ink strokes. Pens are drawn as smoothed quadratic
 * segments with per-segment width (pressure); highlighters as one path so
 * overlapping parts do not darken.
 */
import { widthAt } from '../model/ink';
import type { InkStroke } from '../model/types';

type StrokeLike = Pick<InkStroke, 'tool' | 'color' | 'width' | 'hasPressure' | 'points'>;

/** Draw pen segments from point index `from` (in points, not floats) to the end. */
export function drawPenSegments(ctx: CanvasRenderingContext2D, s: StrokeLike, from: number, finished: boolean) {
  const p = s.points;
  const n = p.length / 3;
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (n === 1) {
    if (from === 0 && finished) {
      ctx.beginPath();
      ctx.arc(p[0], p[1], widthAt(s, p[2]) / 2, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }
  const mid = (i: number) => [(p[i * 3] + p[(i + 1) * 3]) / 2, (p[i * 3 + 1] + p[(i + 1) * 3 + 1]) / 2];
  for (let i = Math.max(1, from); i < n; i++) {
    ctx.beginPath();
    ctx.lineWidth = widthAt(s, p[i * 3 + 2]);
    const [sx, sy] = i === 1 ? [p[0], p[1]] : mid(i - 2);
    const [ex, ey] = mid(i - 1);
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(p[(i - 1) * 3], p[(i - 1) * 3 + 1], ex, ey);
    ctx.stroke();
  }
  if (finished) {
    ctx.beginPath();
    ctx.lineWidth = widthAt(s, p[(n - 1) * 3 + 2]);
    const [sx, sy] = mid(n - 2);
    ctx.moveTo(sx, sy);
    ctx.lineTo(p[(n - 1) * 3], p[(n - 1) * 3 + 1]);
    ctx.stroke();
  }
}

export function drawHighlighter(ctx: CanvasRenderingContext2D, s: StrokeLike) {
  const p = s.points;
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.strokeStyle = s.color;
  ctx.lineWidth = s.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(p[0], p[1]);
  if (p.length === 3) ctx.lineTo(p[0] + 0.01, p[1]);
  for (let i = 3; i < p.length; i += 3) {
    const mx = (p[i - 3] + p[i]) / 2, my = (p[i - 2] + p[i + 1]) / 2;
    ctx.quadraticCurveTo(p[i - 3], p[i - 2], mx, my);
  }
  if (p.length > 3) ctx.lineTo(p[p.length - 3], p[p.length - 2]);
  ctx.stroke();
  ctx.restore();
}

export function drawStroke(ctx: CanvasRenderingContext2D, s: StrokeLike) {
  if (!s.points.length) return;
  if (s.tool === 'highlighter') drawHighlighter(ctx, s);
  else drawPenSegments(ctx, s, 0, true);
}

/** Highlighters first so pen ink always stays crisp on top. */
export function drawStrokes(ctx: CanvasRenderingContext2D, strokes: InkStroke[], hidden?: Set<string>) {
  for (const s of strokes) if (s.tool === 'highlighter' && !hidden?.has(s.id)) drawStroke(ctx, s);
  for (const s of strokes) if (s.tool !== 'highlighter' && !hidden?.has(s.id)) drawStroke(ctx, s);
}

/** Backing-store scale, capped so huge zooms do not exceed mobile canvas limits. */
export function canvasScale(width: number, height: number, zoom: number): number {
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const maxPixels = 10_000_000;
  const cap = Math.sqrt(maxPixels / (width * height));
  return Math.max(0.1, Math.min(zoom * dpr, cap));
}
