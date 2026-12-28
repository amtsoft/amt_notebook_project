/**
 * Two-finger pinch state shared with the ink layer and object drags: when a
 * pinch starts, unfinished touch strokes and touch drags are abandoned (nothing
 * committed), and new finger contacts are ignored until it ends.
 */
let active = 0;

export const isPinching = () => active > 0;

export function beginPinch(paneId: string) {
  active++;
  window.dispatchEvent(new CustomEvent('notebook:pinch-start', { detail: { paneId } }));
}

export function endPinch() {
  active = Math.max(0, active - 1);
}
