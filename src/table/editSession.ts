/**
 * Registry of open cell editors. Anything that is about to change a table
 * structurally, undo, or leave the page calls flushCellEdits() first, so the
 * text being typed is committed *before* the other change is applied.
 */
type Flusher = () => void;
const flushers = new Set<Flusher>();

export function registerCellEditor(flush: Flusher): () => void {
  flushers.add(flush);
  return () => {
    flushers.delete(flush);
  };
}

/** Commit every open cell editor. Idempotent: editors with nothing open do nothing. */
export function flushCellEdits() {
  for (const f of [...flushers]) f();
}
