/**
 * Undo/redo per notebook. Each entry stores the page before and after an
 * edit. Pages are immutable values, so storing references is cheap.
 */
import type { Page } from '../model/types';

export interface HistoryEntry {
  pageId: string;
  before: Page;
  after: Page;
  label: string;
}

interface Stacks {
  undo: HistoryEntry[];
  redo: HistoryEntry[];
}

const LIMIT = 200;
const stacks = new Map<string, Stacks>();

const get = (nbId: string) => {
  let s = stacks.get(nbId);
  if (!s) stacks.set(nbId, (s = { undo: [], redo: [] }));
  return s;
};

export function record(nbId: string, entry: HistoryEntry) {
  const s = get(nbId);
  s.undo.push(entry);
  if (s.undo.length > LIMIT) s.undo.shift();
  s.redo = [];
}

export const canUndo = (nbId: string | undefined) => !!nbId && (stacks.get(nbId)?.undo.length ?? 0) > 0;
export const canRedo = (nbId: string | undefined) => !!nbId && (stacks.get(nbId)?.redo.length ?? 0) > 0;

export function popUndo(nbId: string): HistoryEntry | undefined {
  const s = get(nbId);
  const e = s.undo.pop();
  if (e) s.redo.push(e);
  return e;
}

export function popRedo(nbId: string): HistoryEntry | undefined {
  const s = get(nbId);
  const e = s.redo.pop();
  if (e) s.undo.push(e);
  return e;
}

export function clearHistory(nbId: string) {
  stacks.delete(nbId);
}

/** Every page snapshot held by undo/redo (used to keep image files that undo could bring back). */
export function* allHistoryPages(): Generator<Page> {
  for (const s of stacks.values()) for (const e of [...s.undo, ...s.redo]) {
    yield e.before;
    yield e.after;
  }
}
