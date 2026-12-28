import { describe, expect, it } from 'vitest';
import { layoutPages } from '../src/model/pdf';
import {
  anchorAtPoint, CURRENT_PAGE_AT, distance, midpoint, pinchPreview, pinchZoom, positionFromScroll, restoreScrollTop, scrollToAnchor, type ViewGeometry,
} from '../src/model/viewport';
import { createPane, sanitizeWorkspace } from '../src/model/workspace';
import { newerWorkspace } from '../src/persistence/autosave';
import { createSeed } from '../src/persistence/seed';
import type { Workspace } from '../src/model/types';

const M = { pad: 20, label: 22, gap: 26 };
const A4 = { width: 794, height: 1123 };
const lay = (zoom: number, n = 6) => layoutPages(Array(n).fill(A4), zoom, M);

describe('saved pane position', () => {
  it('records the current page together with the offset from it, and restores exactly', () => {
    const l = lay(0.9);
    for (const st of [0, 300, 2614.5, 5308, 4000]) {
      const pos = positionFromScroll(l, st, 800);
      expect(restoreScrollTop(l, pos.index, { pageOffset: pos.pageOffset }, 800)).toBeCloseTo(st, 1);
      // the current page is the one 35% down the viewport
      expect(l.tops[pos.index]).toBeLessThanOrEqual(st + 800 * CURRENT_PAGE_AT);
    }
  });
  it('prefers the saved page over an older scroll offset that no longer matches it', () => {
    const l = lay(1);
    // Saved before 0.5: page 6 with the scroll offset of page 1 (the reload bug)
    expect(restoreScrollTop(l, 5, { scrollTop: 14 }, 800)).toBe(l.tops[5] - 6);
    // A consistent older save keeps its exact offset
    const st = l.tops[3] + 200;
    expect(restoreScrollTop(l, 3, { scrollTop: st }, 800)).toBe(st);
    // Invalid page index: the top
    expect(restoreScrollTop(l, 99, { pageOffset: 50 }, 800)).toBe(0);
    expect(restoreScrollTop(l, -1, { scrollTop: 900 }, 800)).toBe(0);
  });
});

describe('sanitising saved workspaces', () => {
  const { notebooks } = createSeed();
  const nbs = Object.fromEntries(notebooks.map((n) => [n.id, n]));
  const nb = notebooks[0];
  const ws = (pane: Partial<ReturnType<typeof createPane>>): Workspace => {
    const p = { ...createPane(nb.id, nb.pages[1].id, 1.5), ...pane };
    return { version: 1, tabs: [{ id: 't', panes: [p], paneSizes: [1], activePaneId: p.id }], activeTabId: 't' };
  };
  it('keeps a valid page, offset and zoom', () => {
    const p = sanitizeWorkspace(ws({ pageOffset: 120, scrollTop: 1500, zoom: 1.5 }), nbs).tabs[0].panes[0];
    expect(p).toMatchObject({ pageId: nb.pages[1].id, pageOffset: 120, scrollTop: 1500, zoom: 1.5 });
  });
  it('falls back safely for deleted pages, missing notebooks and bad numbers', () => {
    const p = sanitizeWorkspace(ws({ pageId: 'pg_gone', pageOffset: 900, scrollTop: 5000 }), nbs).tabs[0].panes[0];
    expect(p).toMatchObject({ pageId: nb.pages[0].id, pageOffset: 0, scrollTop: 0 });
    const bad = sanitizeWorkspace(ws({ pageOffset: NaN, zoom: 99, scrollTop: -5 }), nbs).tabs[0].panes[0];
    expect(bad.pageOffset).toBeUndefined();
    expect(bad.zoom).toBe(3);
    expect(bad.scrollTop).toBe(0);
    expect(sanitizeWorkspace(ws({ notebookId: 'nb_gone' }), nbs).tabs).toHaveLength(0);
  });
  it('uses the newer of the IndexedDB copy and the unload copy', () => {
    const a = { ...ws({}), savedAt: 100 };
    const b = { ...ws({}), savedAt: 200 };
    expect(newerWorkspace(a, b)).toBe(b);
    expect(newerWorkspace(b, a)).toBe(b);
    expect(newerWorkspace(ws({}), a)).toBe(a); // undated copies (older versions) count as oldest
    expect(newerWorkspace(a, null)).toBe(a);
    expect(newerWorkspace(undefined, null)).toBeNull();
  });
});

describe('pinch zoom', () => {
  it('measures finger distance and midpoint', () => {
    expect(distance({ x: 0, y: 0 }, { x: 30, y: 40 })).toBe(50);
    expect(midpoint({ x: 10, y: 20 }, { x: 30, y: 60 })).toEqual({ x: 20, y: 40 });
  });
  it('scales the zoom with the finger distance, within the limits', () => {
    expect(pinchZoom(1, 100, 200, 0.25, 3)).toBe(2);
    expect(pinchZoom(1.2, 200, 100, 0.25, 3)).toBe(0.6);
    expect(pinchZoom(2, 100, 1000, 0.25, 3)).toBe(3);
    expect(pinchZoom(0.5, 400, 10, 0.25, 3)).toBe(0.25);
    expect(pinchZoom(1, 0, 50, 0.25, 3)).toBe(1); // degenerate start
  });

  const geom = (zoom: number, scrollTop: number, scrollLeft = 0): ViewGeometry => {
    const layout = lay(zoom);
    return { layout, zoom, scrollTop, scrollLeft, left: 100, top: 80, pagesLeft: 0, pagesTop: 0, pagesWidth: Math.max(1000, layout.maxWidth + 48), label: M.label };
  };

  it('keeps the content under the midpoint in place when zooming', () => {
    const g0 = geom(1, 2000, 0);
    const p = { x: 400, y: 500 };
    const a = anchorAtPoint(g0, p);
    // Same zoom, same point: same scroll
    expect(scrollToAnchor(g0, a, p)).toEqual({ scrollTop: 2000, scrollLeft: 0 });
    // Zoom to 2×: the same content point is under the same screen point
    const g1 = geom(2, 0);
    const s = scrollToAnchor(g1, a, p);
    const back = anchorAtPoint({ ...g1, ...s }, p);
    expect(back.index).toBe(a.index);
    expect(back.dy).toBeCloseTo(a.dy, 1);
    expect(back.dx).toBeCloseTo(a.dx, 1);
  });
  it('follows the fingers when they move (two-finger pan)', () => {
    const g0 = geom(1, 1000);
    const a = anchorAtPoint(g0, { x: 400, y: 500 });
    const s = scrollToAnchor(g0, a, { x: 400, y: 600 }); // fingers moved down 100 px
    expect(s.scrollTop).toBe(900);
  });
  it('previews with a transform about the start midpoint', () => {
    const css = pinchPreview({ x: 300, y: 400 }, { x: 320, y: 390 }, 1.5, { left: 100, top: 50 });
    expect(css.origin).toBe('200px 350px');
    expect(css.transform).toBe('translate(20px, -10px) scale(1.5)');
  });
});
