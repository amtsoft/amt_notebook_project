/**
 * Pointer-based drag and drop for tabs and notebooks.
 *
 * HTML5 drag-and-drop is unreliable with touch and pens, so this uses
 * Pointer Events and hit-tests with elementFromPoint. Drop targets are plain
 * elements carrying data attributes:
 *
 *   data-tabbar            the tab strip (drop = open/move to end)
 *   data-tab-id + data-tab-index   a tab (drop = insert before/after;
 *                                  hold over its centre = split with it)
 *   data-pane-id + data-pane-tab   a workspace pane (drop on a half = split)
 *
 * Every action reachable by drag is also available from menus.
 */
import { useSyncExternalStore } from 'react';
import * as A from '../state/actions';
import { getState } from '../state/store';

export type DragPayload =
  | { kind: 'tab'; tabId: string; label: string }
  | { kind: 'notebook'; notebookId: string; label: string };

export type DropTarget =
  | { kind: 'insert'; index: number }
  | { kind: 'tab'; tabId: string; armed: boolean }
  | { kind: 'pane'; tabId: string; paneId: string; side: 'left' | 'right' };

export interface DragState {
  payload: DragPayload;
  x: number;
  y: number;
  target: DropTarget | null;
}

let drag: DragState | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());
export const useDrag = () => useSyncExternalStore((cb) => (subs.add(cb), () => subs.delete(cb)), () => drag);

const HOLD_MS = 550;
let holdTimer: ReturnType<typeof setTimeout> | null = null;
let holdTab: string | null = null;
let suppressClickUntil = 0;

/** Call from onClick handlers of draggable things: ignore the click that ends a drag. */
export const dragJustEnded = () => Date.now() < suppressClickUntil;

function computeTarget(payload: DragPayload, x: number, y: number): DropTarget | null {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  if (!el) return null;
  const tabEl = el.closest<HTMLElement>('[data-tab-id]');
  if (tabEl) {
    const tabId = tabEl.dataset.tabId!;
    const index = Number(tabEl.dataset.tabIndex);
    const r = tabEl.getBoundingClientRect();
    const rel = (x - r.left) / r.width;
    const self = payload.kind === 'tab' && payload.tabId === tabId;
    if (!self && rel > 0.25 && rel < 0.75) {
      if (holdTab !== tabId) {
        holdTab = tabId;
        if (holdTimer) clearTimeout(holdTimer);
        holdTimer = setTimeout(() => {
          if (drag && drag.target?.kind === 'tab' && drag.target.tabId === tabId) {
            drag = { ...drag, target: { kind: 'tab', tabId, armed: true } };
            emit();
          }
        }, HOLD_MS);
      }
      const armed = drag?.target?.kind === 'tab' && drag.target.tabId === tabId && drag.target.armed;
      return { kind: 'tab', tabId, armed };
    }
    resetHold();
    return { kind: 'insert', index: rel < 0.5 ? index : index + 1 };
  }
  resetHold();
  if (el.closest('[data-tabbar]')) return { kind: 'insert', index: getState().workspace.tabs.length };
  const paneEl = el.closest<HTMLElement>('[data-pane-id]');
  if (paneEl) {
    const tabId = paneEl.dataset.paneTab!;
    if (payload.kind === 'tab' && payload.tabId === tabId) return null;
    const r = paneEl.getBoundingClientRect();
    return { kind: 'pane', tabId, paneId: paneEl.dataset.paneId!, side: x < r.left + r.width / 2 ? 'left' : 'right' };
  }
  return null;
}

function resetHold() {
  holdTab = null;
  if (holdTimer) clearTimeout(holdTimer);
  holdTimer = null;
}

function drop(d: DragState) {
  const t = d.target;
  if (!t) return;
  const p = d.payload;
  if (p.kind === 'tab') {
    if (t.kind === 'insert') A.moveTab(p.tabId, t.index);
    else if (t.kind === 'tab' && t.armed) A.mergeTabs(p.tabId, t.tabId);
    else if (t.kind === 'pane') A.mergeTabs(p.tabId, t.tabId, t.side);
  } else {
    if (t.kind === 'insert') A.openNotebook(p.notebookId, { newTab: true, index: t.index });
    else if (t.kind === 'tab') {
      if (t.armed) A.splitWithNotebook(t.tabId, p.notebookId);
      else A.openNotebook(p.notebookId, { newTab: true });
    } else if (t.kind === 'pane') A.splitWithNotebook(t.tabId, p.notebookId, t.side);
  }
}

/**
 * Begin tracking a possible drag from a pointerdown. The drag only starts
 * after the pointer moves a few pixels, so plain clicks still work.
 */
export function beginPointerDrag(e: React.PointerEvent, payload: DragPayload) {
  if (e.button !== 0) return;
  const sx = e.clientX, sy = e.clientY;
  const pointerId = e.pointerId;
  let started = false;
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    if (!started) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      started = true;
      document.body.classList.add('dragging');
    }
    ev.preventDefault();
    drag = { payload, x: ev.clientX, y: ev.clientY, target: computeTarget(payload, ev.clientX, ev.clientY) };
    emit();
  };
  const end = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    window.removeEventListener('keydown', key);
    document.body.classList.remove('dragging');
    resetHold();
    if (started) {
      suppressClickUntil = Date.now() + 250;
      const d = drag;
      drag = null;
      emit();
      if (d && ev.type === 'pointerup') drop(d);
    }
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape' && drag) {
      drag = { ...drag, target: null };
      end(new PointerEvent('pointercancel', { pointerId }));
    }
  };
  window.addEventListener('pointermove', move, { passive: false });
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  window.addEventListener('keydown', key);
}
