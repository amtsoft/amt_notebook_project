/**
 * Panes keep their live scroll position in refs while scrolling (no store
 * update per frame) and commit it after a short pause. Anything that needs the
 * exact current position — unload, hiding the app, navigation — calls
 * flushPanePositions() first, which makes every pane commit immediately.
 */
const flushers = new Set<() => void>();

export function registerPositionFlusher(f: () => void): () => void {
  flushers.add(f);
  return () => flushers.delete(f);
}

export function flushPanePositions() {
  for (const f of flushers) f();
}
