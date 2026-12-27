/**
 * Geometry for image objects (pure, page units).
 *
 * An image's frame is (x, y, width, height) before rotation, rotated by
 * `rotation` degrees clockwise around its centre. Everything that must stay on
 * the page uses the frame's axis-aligned bounding box (AABB).
 */
import type { ImageCrop, ImageObject } from './types';
import type { Rect } from './snap';

export interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

export interface Size {
  w: number;
  h: number;
}

export const MIN_IMAGE_SIZE = 12;
const EPS = 1e-6;
const round2 = (v: number) => Math.round(v * 100) / 100;
const rad = (deg: number) => (deg * Math.PI) / 180;

export const normAngle = (deg: number) => {
  const r = ((deg % 360) + 360) % 360;
  return Math.abs(r - 360) < 1e-9 ? 0 : Math.round(r * 1000) / 1000;
};

export const frameOf = (o: Pick<ImageObject, 'x' | 'y' | 'width' | 'height' | 'rotation'>): Frame => ({ x: o.x, y: o.y, width: o.width, height: o.height, rotation: o.rotation });

export const center = (f: Frame) => ({ cx: f.x + f.width / 2, cy: f.y + f.height / 2 });

/** Rotate a vector by `deg` degrees clockwise (screen coordinates, y down). */
export function rotateVec(x: number, y: number, deg: number): { x: number; y: number } {
  const a = rad(deg);
  const c = Math.cos(a), s = Math.sin(a);
  return { x: x * c - y * s, y: x * s + y * c };
}

/** Axis-aligned bounding box of a rotated frame. */
export function aabb(f: Frame): Rect {
  const a = rad(f.rotation);
  const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  const w = f.width * c + f.height * s;
  const h = f.width * s + f.height * c;
  const { cx, cy } = center(f);
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

/** The frame whose AABB has its top-left at (ax, ay) (used when dragging the box). */
export function frameAtAabb(f: Frame, ax: number, ay: number): Frame {
  const b = aabb(f);
  return { ...f, x: round2(f.x + (ax - b.x)), y: round2(f.y + (ay - b.y)) };
}

export const fitsPage = (f: Frame, page: Size) => {
  const b = aabb(f);
  return b.w <= page.w + EPS && b.h <= page.h + EPS;
};

/**
 * Shift a frame so its AABB lies inside the page. Returns null when the frame
 * is too large to fit at all (callers then scale it, or keep the last valid state).
 */
export function clampToPage(f: Frame, page: Size): Frame | null {
  const b = aabb(f);
  if (b.w > page.w + EPS || b.h > page.h + EPS) return null;
  const dx = b.x < 0 ? -b.x : b.x + b.w > page.w ? page.w - (b.x + b.w) : 0;
  const dy = b.y < 0 ? -b.y : b.y + b.h > page.h ? page.h - (b.y + b.h) : 0;
  return dx || dy ? { ...f, x: round2(f.x + dx), y: round2(f.y + dy) } : f;
}

/** Scale a frame around its centre (if needed) so it fits inside the page, then shift it inside. */
export function fitToPage(f: Frame, page: Size, margin = 0): Frame {
  const avail = { w: Math.max(MIN_IMAGE_SIZE, page.w - 2 * margin), h: Math.max(MIN_IMAGE_SIZE, page.h - 2 * margin) };
  const b = aabb(f);
  const k = Math.min(1, avail.w / b.w, avail.h / b.h);
  let g = f;
  if (k < 1) {
    const { cx, cy } = center(f);
    const w = f.width * k, h = f.height * k;
    g = { ...f, width: round2(w), height: round2(h), x: round2(cx - w / 2), y: round2(cy - h / 2) };
  }
  return clampToPage(g, page) ?? g;
}

export type Corner = 'nw' | 'ne' | 'sw' | 'se';

/**
 * Resize from a corner handle while the opposite corner stays put, for any
 * rotation. (dx, dy) is the pointer movement in page units. With keepAspect the
 * frame scales uniformly (the default); otherwise width and height change
 * independently. The result never leaves the page and never gets smaller than
 * MIN_IMAGE_SIZE.
 */
export function resizeFromCorner(start: Frame, corner: Corner, dx: number, dy: number, keepAspect: boolean, page: Size): Frame {
  const sx = corner === 'ne' || corner === 'se' ? 1 : -1;
  const sy = corner === 'sw' || corner === 'se' ? 1 : -1;
  const local = rotateVec(dx, dy, -start.rotation);
  let w: number, h: number;
  if (keepAspect) {
    // Project the movement onto the diagonal through the dragged corner.
    const diag = start.width * start.width + start.height * start.height;
    let k = 1 + (sx * local.x * start.width + sy * local.y * start.height) / diag;
    k = Math.max(k, MIN_IMAGE_SIZE / Math.min(start.width, start.height));
    w = start.width * k;
    h = start.height * k;
  } else {
    w = Math.max(MIN_IMAGE_SIZE, start.width + sx * local.x);
    h = Math.max(MIN_IMAGE_SIZE, start.height + sy * local.y);
  }
  const make = (t: number): Frame => {
    const ww = start.width + (w - start.width) * t;
    const hh = start.height + (h - start.height) * t;
    // Anchor: the opposite corner, in page coordinates.
    const { cx, cy } = center(start);
    const a = rotateVec((-sx * start.width) / 2, (-sy * start.height) / 2, start.rotation);
    const ax = cx + a.x, ay = cy + a.y;
    const toC = rotateVec((sx * ww) / 2, (sy * hh) / 2, start.rotation);
    const ncx = ax + toC.x, ncy = ay + toC.y;
    return { ...start, width: ww, height: hh, x: ncx - ww / 2, y: ncy - hh / 2 };
  };
  const inside = (f: Frame) => {
    const b = aabb(f);
    return b.x >= -EPS && b.y >= -EPS && b.x + b.w <= page.w + EPS && b.y + b.h <= page.h + EPS;
  };
  let out = make(1);
  if (!inside(out)) {
    // Largest step towards the target that still fits (the start itself is assumed to fit).
    let lo = 0, hi = 1;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (inside(make(mid))) lo = mid;
      else hi = mid;
    }
    out = make(lo);
  }
  return { ...out, x: round2(out.x), y: round2(out.y), width: round2(out.width), height: round2(out.height) };
}

/** Snap an angle to the nearest right angle when within `tolerance`, or to `step` degrees. */
export function snapAngle(deg: number, opts: { step?: number; tolerance?: number } = {}): number {
  const a = normAngle(deg);
  if (opts.step) return normAngle(Math.round(a / opts.step) * opts.step);
  const tol = opts.tolerance ?? 4;
  const nearest = Math.round(a / 90) * 90;
  return Math.abs(a - nearest) <= tol ? normAngle(nearest) : a;
}

/** Rotate to an angle, keeping the centre, and shift back inside the page. Null if it cannot fit at that angle. */
export function rotateTo(f: Frame, deg: number, page: Size): Frame | null {
  return clampToPage({ ...f, rotation: normAngle(deg) }, page);
}

/** Rotate by a quarter turn; a frame that would not fit is scaled down to fit. */
export function rotateQuarter(f: Frame, dir: 1 | -1, page: Size): Frame {
  return fitToPage({ ...f, rotation: normAngle(f.rotation + 90 * dir) }, page);
}

/* ---------------------------------------------------- cropping */

export const FULL_CROP: ImageCrop = { x: 0, y: 0, w: 1, h: 1 };
export const MIN_CROP = 0.02;

export function sanitizeCrop(c: Partial<ImageCrop> | undefined): ImageCrop {
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  let x = Math.min(1 - MIN_CROP, Math.max(0, num(c?.x, 0)));
  let y = Math.min(1 - MIN_CROP, Math.max(0, num(c?.y, 0)));
  const w = Math.min(1 - x, Math.max(MIN_CROP, num(c?.w, 1)));
  const h = Math.min(1 - y, Math.max(MIN_CROP, num(c?.h, 1)));
  x = Math.max(0, Math.min(x, 1 - w));
  y = Math.max(0, Math.min(y, 1 - h));
  return { x, y, w, h };
}

/**
 * The uncropped image as it would appear with the current scale and rotation:
 * used to draw the crop editor. (cx, cy) is its centre in page units.
 */
export function fullImageFrame(o: Pick<ImageObject, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'crop'>): { cx: number; cy: number; width: number; height: number; rotation: number } {
  const fullW = o.width / o.crop.w;
  const fullH = o.height / o.crop.h;
  const { cx, cy } = center(frameOf(o));
  // Centre of the crop window relative to the full image's centre, before rotation.
  const off = rotateVec((o.crop.x + o.crop.w / 2 - 0.5) * fullW, (o.crop.y + o.crop.h / 2 - 0.5) * fullH, o.rotation);
  return { cx: cx - off.x, cy: cy - off.y, width: fullW, height: fullH, rotation: o.rotation };
}

/**
 * Apply a new crop: the image keeps its scale and rotation and the remaining
 * part stays exactly where it was on the page. Larger results are fitted to the page.
 */
export function applyCrop(o: ImageObject, crop: ImageCrop, page: Size): ImageObject {
  const c = sanitizeCrop(crop);
  const full = fullImageFrame(o);
  const w = full.width * c.w, h = full.height * c.h;
  const off = rotateVec((c.x + c.w / 2 - 0.5) * full.width, (c.y + c.h / 2 - 0.5) * full.height, o.rotation);
  const cx = full.cx + off.x, cy = full.cy + off.y;
  const f = fitToPage({ x: cx - w / 2, y: cy - h / 2, width: w, height: h, rotation: o.rotation }, page);
  return { ...o, ...roundFrame(f), crop: c };
}

const roundFrame = (f: Frame): Frame => ({ x: round2(f.x), y: round2(f.y), width: round2(f.width), height: round2(f.height), rotation: f.rotation });

/** Width ÷ height of the visible part, from the source pixels. */
export const croppedAspect = (o: Pick<ImageObject, 'sourceWidth' | 'sourceHeight' | 'crop'>) => (o.sourceWidth * o.crop.w) / (o.sourceHeight * o.crop.h);

/* ---------------------------------------------------- placing new images */

/**
 * Initial frame for a new image: actual pixel size (1 px = 1 page unit),
 * scaled down to fit inside the page margins, centred horizontally, at `y`
 * when there is room (otherwise as low as fits).
 */
export function placeImage(src: Size, page: Size, y: number, margin = 48): Frame {
  const availW = Math.max(MIN_IMAGE_SIZE, page.w - 2 * margin);
  const availH = Math.max(MIN_IMAGE_SIZE, page.h - 2 * margin);
  const k = Math.min(1, availW / src.w, availH / src.h);
  const w = Math.max(MIN_IMAGE_SIZE, src.w * k), h = Math.max(MIN_IMAGE_SIZE, src.h * k);
  const top = y + h <= page.h - margin ? y : Math.max(margin, page.h - margin - h);
  return { x: round2((page.w - w) / 2), y: round2(Math.max(0, top)), width: round2(w), height: round2(h), rotation: 0 };
}

/**
 * Where a copy goes: the same place when nothing else is there (e.g. pasting
 * onto another page), otherwise stepped down and right until it is free.
 */
export function offsetForCopy(f: Frame, occupied: Frame[], page: Size, step = 16): Frame {
  const same = (a: Frame, b: Frame) => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5;
  let g = fitToPage(f, page);
  for (let i = 0; i < 40 && occupied.some((o) => same(o, g)); i++) {
    const next = clampToPage({ ...g, x: g.x + step, y: g.y + step }, page);
    if (!next || same(next, g)) {
      // Against the page edge: step back up-left instead.
      const back = clampToPage({ ...g, x: g.x - step * (i + 1), y: g.y - step * (i + 1) }, page);
      if (!back) break;
      g = back;
      continue;
    }
    g = next;
  }
  return g;
}
