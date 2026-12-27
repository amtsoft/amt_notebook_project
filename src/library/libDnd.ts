/**
 * Library drag and drop (notebooks and folders), pointer-based like the editor
 * tab dragging but separate from it, so the two cannot interfere.
 *
 * Drop targets are elements with data attributes:
 *   data-lib-folder="<id>"                      a folder card/row: move *into* it
 *   data-lib-loc="<collectionId|>:<folderId|>"  a breadcrumb or sidebar collection: move there
 *   data-lib-loc="@folders"                     the Folders root: make a folder top-level (keeps its collection)
 *   data-lib-nb="<id>" data-lib-index="<i>"     a notebook card/row in the current view: reorder
 *
 * Mouse only: on touch, finger drags scroll the library, and every action is
 * also available from "Move to folder…" in the card menus.
 */
import { useSyncExternalStore } from 'react';
import { canMoveFolder, isAt, parseLocationKey, type Location } from '../model/folders';
import * as A from '../state/actions';
import { getState } from '../state/store';

export type LibDragPayload = { kind: 'notebook' | 'folder'; id: string; label: string };

export const FOLDERS_ROOT_KEY = '@folders';

export type LibDropTarget =
  | { kind: 'into'; loc: Location; key: string; valid: boolean; reason?: string; /** Hint shown while dragging. */ label?: string; /** Make a folder top-level. */ toTop?: boolean }
  | { kind: 'reorder'; index: number; before: boolean; overId: string };

export interface LibDragState {
  payload: LibDragPayload;
  x: number;
  y: number;
  target: LibDropTarget | null;
}

/** What the library is currently showing, so drops can reorder within it. */
export interface ViewContext {
  loc: Location | null;
  /** Notebook ids in display order (when reordering is possible). */
  ids: string[];
  layout: 'grid' | 'list';
}

let view: ViewContext = { loc: null, ids: [], layout: 'grid' };
export const setLibraryView = (v: ViewContext) => (view = v);

let drag: LibDragState | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());
export const useLibDrag = () => useSyncExternalStore((cb) => (subs.add(cb), () => subs.delete(cb)), () => drag);

let suppressClickUntil = 0;
export const libDragJustEnded = () => Date.now() < suppressClickUntil;

function validInto(p: LibDragPayload, loc: Location): { valid: boolean; reason?: string } {
  if (p.kind === 'folder') {
    const err = canMoveFolder(getState().folders, p.id, loc);
    return err ? { valid: false, reason: err } : { valid: true };
  }
  return { valid: true };
}

function computeTarget(p: LibDragPayload, x: number, y: number): LibDropTarget | null {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  if (!el) return null;
  const folderEl = el.closest<HTMLElement>('[data-lib-folder]');
  if (folderEl) {
    const f = getState().folders.find((x) => x.id === folderEl.dataset.libFolder);
    if (!f) return null;
    if (p.kind === 'folder' && p.id === f.id) return null;
    const loc = { collectionId: f.collectionId ?? null, folderId: f.id };
    return { kind: 'into', loc, key: `folder:${f.id}`, ...validInto(p, loc) };
  }
  const locEl = el.closest<HTMLElement>('[data-lib-loc]');
  if (locEl && locEl.dataset.libLoc === FOLDERS_ROOT_KEY) {
    const key = `loc:${FOLDERS_ROOT_KEY}`;
    if (p.kind === 'notebook') return { kind: 'into', loc: { collectionId: null, folderId: null }, key, valid: false, reason: 'Drop notebooks into a folder' };
    const f = getState().folders.find((x) => x.id === p.id);
    return { kind: 'into', loc: { collectionId: f?.collectionId ?? null, folderId: null }, key, valid: !!f, toTop: true, label: 'Make it a top-level folder' };
  }
  if (locEl) {
    const loc = parseLocationKey(locEl.dataset.libLoc!);
    return { kind: 'into', loc, key: `loc:${locEl.dataset.libLoc}`, ...validInto(p, loc) };
  }
  const nbEl = el.closest<HTMLElement>('[data-lib-nb]');
  if (nbEl && p.kind === 'notebook' && view.loc && nbEl.dataset.libIndex !== undefined) {
    const r = nbEl.getBoundingClientRect();
    const before = view.layout === 'grid' ? x < r.left + r.width / 2 : y < r.top + r.height / 2;
    const i = Number(nbEl.dataset.libIndex);
    return { kind: 'reorder', index: before ? i : i + 1, before, overId: nbEl.dataset.libNb! };
  }
  return null;
}

function drop(d: LibDragState) {
  const t = d.target;
  const p = d.payload;
  if (!t) return; // dropped outside a valid destination: nothing happens
  if (t.kind === 'into') {
    if (!t.valid) {
      A.notify(t.reason ?? 'Cannot move there.', 'error');
      return;
    }
    if (p.kind === 'notebook') A.moveNotebookTo(p.id, t.loc);
    else if (t.toTop) A.moveFolderToTop(p.id);
    else A.moveFolder(p.id, t.loc);
  } else if (t.kind === 'reorder' && view.loc && p.kind === 'notebook') {
    const nb = getState().notebooks[p.id];
    const sameLoc = !!nb && isAt(nb, view.loc);
    if (sameLoc) A.reorderNotebook(p.id, view.loc, view.ids, t.index);
    else A.moveNotebookTo(p.id, view.loc, t.index);
  }
}

/** Start tracking a possible drag from a pointerdown (mouse only). Clicks still work. */
export function beginLibDrag(e: React.PointerEvent, payload: LibDragPayload) {
  if (e.pointerType !== 'mouse' || e.button !== 0) return;
  if ((e.target as Element).closest('button.star-btn, button[aria-label^="Options"], button.btn.small')) return;
  const sx = e.clientX, sy = e.clientY;
  const id = e.pointerId;
  let started = false;
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    if (!started) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      started = true;
      document.body.classList.add('dragging');
    }
    ev.preventDefault();
    drag = { payload, x: ev.clientX, y: ev.clientY, target: computeTarget(payload, ev.clientX, ev.clientY) };
    emit();
  };
  const end = (ev: PointerEvent | KeyboardEvent) => {
    if ('pointerId' in ev && ev.pointerId !== id) return;
    if (ev instanceof KeyboardEvent && ev.key !== 'Escape') return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    window.removeEventListener('keydown', end);
    document.body.classList.remove('dragging');
    if (!started) return;
    suppressClickUntil = Date.now() + 250;
    const d = drag;
    drag = null;
    emit();
    if (d && ev.type === 'pointerup') drop(d);
  };
  window.addEventListener('pointermove', move, { passive: false });
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  window.addEventListener('keydown', end);
}
