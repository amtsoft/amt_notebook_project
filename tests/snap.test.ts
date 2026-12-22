import { describe, expect, it } from 'vitest';
import { alignToPage, snapMove, snapResize, snapToGrid, thresholdFor, type SnapEnv, type SnapSettings } from '../src/model/snap';

const page = { w: 800, h: 1000 };
const env = (others: SnapEnv['others'] = [], zoom = 1): SnapEnv => ({ page, others, threshold: thresholdFor(zoom) });
const OFF: SnapSettings = { grid: null, guides: false };
const GRID: SnapSettings = { grid: 12, guides: false };
const GUIDES: SnapSettings = { grid: null, guides: true };
const BOTH: SnapSettings = { grid: 12, guides: true };
const box = (x: number, y: number, w = 200, h = 100) => ({ x, y, w, h });

describe('grid snapping', () => {
  it('snaps the top-left to the grid when on, and leaves it alone when off', () => {
    expect(snapMove(box(53, 101), env(), GRID)).toMatchObject({ x: 48, y: 96 });
    expect(snapMove(box(53.4, 101.7), env(), OFF)).toMatchObject({ x: 53.4, y: 101.7, guides: [] });
    expect(snapToGrid(18.1, 12)).toBe(24);
  });
});

describe('page and object guides', () => {
  it('snaps to the horizontal page centre and shows a full-height guide', () => {
    const r = snapMove(box(298, 150), env(), GUIDES); // centre 398 → page centre 400
    expect(r.x).toBe(300);
    expect(r.guides).toEqual([{ axis: 'x', pos: 400, from: 0, to: 1000, kind: 'page' }]);
  });
  it('snaps to the vertical page centre', () => {
    expect(snapMove(box(10, 447), env(), GUIDES).y).toBe(450);
  });
  it("aligns to another object's left edge and centre", () => {
    const other = box(120, 600, 300, 80);
    const left = snapMove(box(123, 200, 150), env([other]), GUIDES);
    expect(left.x).toBe(120);
    expect(left.guides[0]).toMatchObject({ axis: 'x', pos: 120, kind: 'object' });
    const centre = snapMove(box(196, 200, 150), env([other]), GUIDES); // own centre 271 → other centre 270
    expect(centre.x).toBe(195);
  });
  it('guides take priority over the grid; the grid applies otherwise', () => {
    expect(snapMove(box(298, 157), env(), BOTH)).toMatchObject({ x: 300, y: 156 });
  });
  it('uses a screen-pixel threshold, so the reach in page units shrinks at higher zoom', () => {
    // 5 units from the page centre: within 6 px at 100%, not within 6 px at 200% (= 3 units)
    expect(snapMove(box(295, 150), env([], 1), GUIDES).x).toBe(300);
    expect(snapMove(box(295, 150), env([], 2), GUIDES).x).toBe(295);
    expect(snapMove(box(298, 150), env([], 2), GUIDES).x).toBe(300);
  });
  it('is deterministic when two targets are equally close (page centre wins)', () => {
    const other = box(402, 600, 100, 50); // its left edge 402 is as close to x-anchor 401 … as page centre 400 is to 401
    const r = snapMove(box(301, 100), env([other]), GUIDES);
    expect(r.x).toBe(300);
  });
  it('keeps an engaged guide slightly beyond the threshold (no flicker)', () => {
    const first = snapMove(box(298, 150), env(), GUIDES);
    expect(first.x).toBe(300);
    // 8 units away: outside the 6-unit threshold but inside 1.5×; stays locked
    const held = snapMove(box(292, 150), env(), GUIDES, first.state);
    expect(held.x).toBe(300);
    const released = snapMove(box(285, 150), env(), GUIDES, first.state);
    expect(released.x).toBe(285);
  });
});

describe('resizing', () => {
  it('snaps the moving edge only, keeping the top-left', () => {
    const r = snapResize(box(100, 100, 296, 100), env(), GUIDES, { right: true }); // right 396 → centre 400
    expect(r.w).toBe(300);
    expect(r.h).toBe(100);
    const g = snapResize(box(100, 100, 203, 107), env(), GRID, { right: true, bottom: true });
    expect([g.w, g.h]).toEqual([200, 104]); // right 303→300, bottom 207→204
  });
});

describe('page alignment commands', () => {
  const r = box(37, 55, 300, 120);
  it('centres using the real width and height', () => {
    expect(alignToPage(r, page, 'center')).toEqual({ x: 250, y: 440 });
    expect(alignToPage(r, page, 'hcenter')).toEqual({ x: 250, y: 55 });
    expect(alignToPage(r, page, 'vcenter')).toEqual({ x: 37, y: 440 });
  });
  it('aligns to page edges, including odd PDF sizes', () => {
    const pdf = { w: 1056, h: 816.5 };
    expect(alignToPage(r, pdf, 'right')).toEqual({ x: 756, y: 55 });
    expect(alignToPage(r, pdf, 'bottom')).toEqual({ x: 37, y: 696.5 });
    expect(alignToPage(r, pdf, 'left').x).toBe(0);
    expect(alignToPage(r, pdf, 'top').y).toBe(0);
  });
});
