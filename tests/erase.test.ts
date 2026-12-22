import { describe, expect, it } from 'vitest';
import { applyStrokeReplacements, eraseFromStroke, eraseFromStrokes, type Capsule } from '../src/model/erase';
import type { InkStroke } from '../src/model/types';

/** Horizontal stroke from x=0 to x=200 at y=100, a point every 10 units. */
function line(tool: InkStroke['tool'] = 'pen', width = 2, pressure = false): InkStroke {
  const points: number[] = [];
  for (let x = 0; x <= 200; x += 10) points.push(x, 100, pressure ? 0.2 + x / 400 : 0.5);
  return { id: 'orig', tool, color: '#123456', width, points, hasPressure: pressure, createdAt: 7 };
}
const vertical = (x: number, y1 = 50, y2 = 150): Capsule => ({ ax: x, ay: y1, bx: x, by: y2 });
const xs = (s: InkStroke) => s.points.filter((_, i) => i % 3 === 0);
const R = 10;
const last = <T,>(a: T[]): T => a[a.length - 1];

describe('stroke eraser (partial)', () => {
  it('cuts through the middle, leaving two pieces with interpolated ends', () => {
    const s = line();
    const out = eraseFromStroke(s, [vertical(100)], R)!;
    expect(out).toHaveLength(2);
    const [a, b] = out;
    // erased band is |x-100| <= R + width/2 = 11
    expect(xs(a)[0]).toBe(0);
    expect(last(xs(a))).toBeCloseTo(89, 1);
    expect(xs(b)[0]).toBeCloseTo(111, 1);
    expect(last(xs(b))).toBe(200);
    for (const f of out) expect(f).toMatchObject({ tool: 'pen', color: '#123456', width: 2, hasPressure: false, createdAt: 7 });
    expect(a.id).not.toBe(s.id);
    expect(a.id).not.toBe(b.id);
  });
  it('erases at the endpoints, keeping one piece', () => {
    const start = eraseFromStroke(line(), [vertical(0)], R)!;
    expect(start).toHaveLength(1);
    expect(xs(start[0])[0]).toBeCloseTo(11, 1);
    const end = eraseFromStroke(line(), [vertical(200)], R)!;
    expect(end).toHaveLength(1);
    expect(last(xs(end[0]))).toBeCloseTo(189, 1);
  });
  it('makes several cuts in one stroke and supports erasing fragments again', () => {
    const out = eraseFromStroke(line(), [vertical(50), vertical(150)], R)!;
    expect(out).toHaveLength(3);
    const again = eraseFromStrokes(out, [vertical(100)], R);
    expect(again.strokes).toHaveLength(4);
    expect(again.replaced.size).toBe(1);
  });
  it('works on highlighters, accounting for their width', () => {
    const out = eraseFromStroke(line('highlighter', 18), [vertical(100)], R)!;
    expect(out).toHaveLength(2);
    expect(last(xs(out[0]))).toBeCloseTo(100 - (R + 9), 1);
    expect(out[0].tool).toBe('highlighter');
  });
  it('a fast diagonal move between two sparse events still cuts (no gaps)', () => {
    // one event at (60, 0) and the next at (140, 200): the segment crosses the stroke at x=100
    const out = eraseFromStroke(line(), [{ ax: 60, ay: 0, bx: 140, by: 200 }], R)!;
    expect(out).toHaveLength(2);
  });
  it('a tap (zero-length path) erases a small gap', () => {
    const out = eraseFromStroke(line(), [{ ax: 100, ay: 100, bx: 100, by: 100 }], R)!;
    expect(out).toHaveLength(2);
    expect(xs(out[1])[0] - last(xs(out[0]))!).toBeCloseTo(22, 0);
  });
  it('keeps pressure, interpolating it at cut points', () => {
    const s = line('pen', 2.5, true);
    const out = eraseFromStroke(s, [vertical(100)], R)!;
    expect(out[0].hasPressure).toBe(true);
    const endX = last(xs(out[0]))!;
    const endP = last(out[0].points);
    expect(endP).toBeCloseTo(0.2 + endX / 400, 2);
    expect(out[0].points[2]).toBeCloseTo(0.2, 5);
  });
  it('returns null when untouched and [] when fully erased', () => {
    expect(eraseFromStroke(line(), [vertical(400)], R)).toBeNull();
    expect(eraseFromStroke(line(), [{ ax: -20, ay: 100, bx: 220, by: 100 }], R)).toEqual([]);
    const dot: InkStroke = { ...line(), points: [5, 5, 0.5] };
    expect(eraseFromStroke(dot, [vertical(5, 0, 10)], R)).toEqual([]);
  });
  it('does not leave tiny slivers behind', () => {
    // cut so that only ~1 unit of the stroke survives at the start
    const out = eraseFromStroke(line(), [{ ax: 12, ay: 50, bx: 12, by: 150 }], R)!;
    expect(out.every((f) => last(xs(f))! - xs(f)[0] >= 1)).toBe(true);
    expect(out.some((f) => xs(f)[0] === 0)).toBe(false);
  });
  it('commits fragments in place and keeps strokes added meanwhile', () => {
    const a = { ...line(), id: 'a' };
    const b = { ...line(), id: 'b', points: [0, 300, 0.5, 200, 300, 0.5] };
    const c = { ...line(), id: 'c', points: [0, 400, 0.5, 10, 400, 0.5] };
    const frags = eraseFromStroke(a, [vertical(100)], R)!;
    const res = applyStrokeReplacements([a, b, c], new Map([['a', frags]]));
    expect(res.map((s) => s.id)).toEqual([frags[0].id, frags[1].id, 'b', 'c']);
  });
});
