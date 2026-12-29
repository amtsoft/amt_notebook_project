/**
 * The ink layer of one page: two stacked canvases above all page objects.
 *
 *  - the "static" canvas caches completed strokes and is only redrawn when the
 *    stroke list or zoom changes (appended pen strokes are drawn incrementally);
 *  - the "active" canvas holds the stroke being drawn. It is allocated on
 *    pointerdown and released afterwards to save memory.
 *
 * Pointer moves never touch React state: points are collected in refs and
 * drawn on the next animation frame. Only the finished stroke is committed.
 */
import { isPinching } from '../workspace/gestures';
import { memo, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { newId } from '../model/ids';
import { clientToPage, simplifyPoints, strokesHitAlong } from '../model/ink';
import { eraseFromStrokes } from '../model/erase';
import type { InkStroke } from '../model/types';
import { getState, type Tool } from '../state/store';
import { canvasScale, drawHighlighter, drawPenSegments, drawStrokes } from './render';

interface Props {
  strokes: InkStroke[];
  width: number;
  height: number;
  zoom: number;
  /** Active drawing tool, or null when the layer should let pointers through. */
  tool: Tool | null;
  onStroke: (s: InkStroke) => void;
  /** Object eraser: remove these whole strokes. */
  onErase: (ids: Set<string>) => void;
  /** Stroke eraser: replace each erased original stroke (by id) with its surviving fragments. */
  onErasePartial: (replacements: Map<string, InkStroke[]>) => void;
  onActivate?: () => void;
}

interface Active {
  pointerId: number;
  pointerType: string;
  tool: 'pen' | 'highlighter' | 'eraser';
  color: string;
  width: number;
  hasPressure: boolean;
  points: number[];
  drawnUpTo: number;
  last: { x: number; y: number };
  /** Object eraser: ids touched so far. */
  erased: Set<string>;
  /** Stroke eraser: working copy of the strokes during the gesture. */
  mode: 'stroke' | 'object';
  work: InkStroke[];
  /** Fragment id → id of the committed stroke it came from. */
  origin: Map<string, string>;
  changed: Set<string>;
}

export const InkLayer = memo(function InkLayer({ strokes, width, height, zoom, tool, onStroke, onErase, onErasePartial, onActivate }: Props) {
  const staticRef = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef<HTMLCanvasElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const drawn = useRef<{ strokes: InkStroke[]; scale: number; hidden: Set<string> | null }>({ strokes: [], scale: 0, hidden: null });
  const active = useRef<Active | null>(null);
  const raf = useRef(0);
  const scale = canvasScale(width, height, zoom);

  const redrawStatic = useCallback(
    (list: InkStroke[], hidden: Set<string> | null) => {
      const c = staticRef.current;
      if (!c) return;
      const ctx = c.getContext('2d')!;
      const pw = Math.round(width * scale), ph = Math.round(height * scale);
      if (c.width !== pw || c.height !== ph) {
        c.width = pw;
        c.height = ph;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      drawStrokes(ctx, list, hidden ?? undefined);
      drawn.current = { strokes: list, scale, hidden };
    },
    [width, height, scale],
  );

  // Completed strokes: incremental when only pen strokes were appended.
  useLayoutEffect(() => {
    const prev = drawn.current;
    const c = staticRef.current;
    const appendedOnly =
      c && prev.scale === scale && !prev.hidden && strokes.length > prev.strokes.length && prev.strokes.every((s, i) => strokes[i] === s);
    if (appendedOnly && strokes.slice(prev.strokes.length).every((s) => s.tool === 'pen')) {
      const ctx = c.getContext('2d')!;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      for (const s of strokes.slice(prev.strokes.length)) drawPenSegments(ctx, s, 0, true);
      drawn.current = { strokes, scale, hidden: null };
    } else if (prev.strokes !== strokes || prev.scale !== scale || prev.hidden) {
      redrawStatic(strokes, null);
    }
  }, [strokes, scale, redrawStatic]);

  const toPage = (e: { clientX: number; clientY: number }) => {
    return clientToPage(e.clientX, e.clientY, staticRef.current!.getBoundingClientRect(), width, height);
  };

  const flushActive = () => {
    raf.current = 0;
    const a = active.current;
    const c = activeRef.current;
    if (!a || !c || a.tool === 'eraser') return;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const s = { tool: a.tool, color: a.color, width: a.width, hasPressure: a.hasPressure, points: a.points };
    if (a.tool === 'highlighter') {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      drawHighlighter(ctx, s);
    } else {
      drawPenSegments(ctx, s, a.drawnUpTo, false);
      a.drawnUpTo = Math.max(1, a.points.length / 3);
    }
  };

  const moveCursor = (e: { clientX: number; clientY: number }, show: boolean) => {
    const el = cursorRef.current;
    if (!el) return;
    if (!show) {
      el.style.display = 'none';
      return;
    }
    const r = staticRef.current!.getBoundingClientRect();
    const d = getState().tools.eraserSize * 2 * zoom;
    el.style.display = 'block';
    el.style.width = el.style.height = `${d}px`;
    el.style.transform = `translate(${e.clientX - r.left - d / 2}px, ${e.clientY - r.top - d / 2}px)`;
  };

  const addPoint = (a: Active, e: PointerEvent) => {
    const { x, y } = toPage(e);
    const p = a.hasPressure && e.pressure > 0 ? e.pressure : 0.5;
    a.points.push(x, y, p);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!tool || tool === 'select') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // Fingers belong to the pinch while one is in progress (a Pencil keeps drawing).
    if (e.pointerType === 'touch' && isPinching()) return;
    // A second finger while drawing with touch is probably a gesture: abandon the stroke.
    if (active.current) {
      if (active.current.pointerType === 'touch' && e.pointerType === 'touch') cancelActive();
      return;
    }
    onActivate?.();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const t = getState().tools;
    const isPen = e.pointerType === 'pen';
    const a: Active = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      tool: tool as Active['tool'],
      color: tool === 'highlighter' ? t.highlighterColor : t.penColor,
      width: tool === 'highlighter' ? t.highlighterWidth : t.penWidth,
      hasPressure: tool === 'pen' && isPen,
      points: [],
      drawnUpTo: 0,
      last: toPage(e),
      erased: new Set(),
      mode: t.eraserMode === 'object' ? 'object' : 'stroke',
      work: strokes,
      origin: new Map(),
      changed: new Set(),
    };
    active.current = a;
    if (a.tool === 'eraser') {
      eraseAlong(a, a.last.x, a.last.y);
      return;
    }
    const c = activeRef.current!;
    c.width = Math.round(width * scale);
    c.height = Math.round(height * scale);
    addPoint(a, e.nativeEvent);
    if (!raf.current) raf.current = requestAnimationFrame(flushActive);
  };

  const eraseAlong = (a: Active, x: number, y: number) => {
    const radius = getState().tools.eraserSize;
    if (a.mode === 'stroke') {
      // Clip the working copy along the eraser's path since the last event.
      const res = eraseFromStrokes(a.work, [{ ax: a.last.x, ay: a.last.y, bx: x, by: y }], radius);
      a.last = { x, y };
      if (res.strokes !== a.work) {
        for (const [id, frags] of res.replaced) {
          const o = a.origin.get(id) ?? id;
          a.changed.add(o);
          for (const f of frags) a.origin.set(f.id, o);
        }
        a.work = res.strokes;
        redrawStatic(a.work, null);
      }
      return;
    }
    const candidates = strokes.filter((s) => !a.erased.has(s.id));
    const hits = strokesHitAlong(candidates, a.last.x, a.last.y, x, y, radius);
    a.last = { x, y };
    if (hits.length) {
      hits.forEach((h) => a.erased.add(h));
      redrawStatic(strokes, new Set(a.erased));
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (tool === 'eraser') moveCursor(e, true);
    const a = active.current;
    if (!a || e.pointerId !== a.pointerId) return;
    const events = (e.nativeEvent.getCoalescedEvents?.() ?? []).length ? e.nativeEvent.getCoalescedEvents() : [e.nativeEvent];
    if (a.tool === 'eraser') {
      for (const ev of events) {
        const { x, y } = toPage(ev);
        eraseAlong(a, x, y);
      }
      return;
    }
    for (const ev of events) addPoint(a, ev);
    if (!raf.current) raf.current = requestAnimationFrame(flushActive);
  };

  const releaseActiveCanvas = () => {
    const c = activeRef.current;
    if (c) {
      c.width = 0;
      c.height = 0;
    }
  };

  const cancelActive = () => {
    const a = active.current;
    active.current = null;
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = 0;
    releaseActiveCanvas();
    // A cancelled gesture erases nothing: show the committed strokes again.
    if (a?.tool === 'eraser' && (a.erased.size || a.changed.size)) redrawStatic(strokes, null);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const a = active.current;
    if (!a || e.pointerId !== a.pointerId) return;
    if (e.type === 'pointercancel') return cancelActive();
    active.current = null;
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = 0;
    if (a.tool === 'eraser') {
      if (a.mode === 'stroke') {
        if (a.changed.size) {
          const replacements = new Map<string, InkStroke[]>();
          for (const o of a.changed) replacements.set(o, a.work.filter((s) => a.origin.get(s.id) === o));
          onErasePartial(replacements);
        }
      } else if (a.erased.size) onErase(a.erased);
      return;
    }
    addPoint(a, e.nativeEvent);
    const stroke: InkStroke = {
      id: newId('stk'),
      tool: a.tool,
      color: a.color,
      width: a.width,
      points: simplifyPoints(a.points),
      hasPressure: a.hasPressure,
      createdAt: Date.now(),
    };
    releaseActiveCanvas();
    onStroke(stroke);
  };

  // A pinch started (possibly from a finger that is drawing here): abandon an unfinished touch stroke.
  useEffect(() => {
    const onPinch = () => {
      if (active.current?.pointerType === 'touch') cancelActive();
    };
    window.addEventListener('notebook:pinch-start', onPinch);
    return () => window.removeEventListener('notebook:pinch-start', onPinch);
  });
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  // The pane became read-only (or the tool was put away) during a stroke: abandon it.
  // Nothing is committed and the strokes already saved are shown again.
  useEffect(() => {
    if ((!tool || tool === 'select') && active.current) cancelActive();
  }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps

  const drawing = !!tool && tool !== 'select';
  return (
    <div
      className={`ink-layer${drawing ? ' drawing' : ''}${tool === 'eraser' ? ' erasing' : ''}`}
      style={{ width: width * zoom, height: height * zoom }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={(e) => moveCursor(e, false)}
    >
      <canvas ref={staticRef} className="ink-canvas" />
      <canvas ref={activeRef} className="ink-canvas" width={0} height={0} />
      <div ref={cursorRef} className="eraser-cursor" />
    </div>
  );
});
