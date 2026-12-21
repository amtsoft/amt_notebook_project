/** Lays out the panes of the active tab with resizable dividers. */
import { Fragment, useRef } from 'react';
import { activeTab } from '../model/workspace';
import * as A from '../state/actions';
import { useApp } from '../state/store';
import { Icon } from '../ui/Icon';
import { PaneView } from './PaneView';

const MIN_FRACTION = 0.15;

export function WorkspaceView() {
  const tab = useApp((s) => activeTab(s.workspace));
  const expanded = useApp((s) => s.expandedPaneId);
  const box = useRef<HTMLDivElement>(null);

  if (!tab) {
    return (
      <div className="workspace empty-workspace">
        <div className="empty-state">
          <Icon name="notebook" size={32} />
          <h2>No notebook open</h2>
          <p>Open a notebook from the sidebar, drag one onto the tab bar, or go to the library.</p>
          <button className="btn primary" onClick={A.showLibrary}>
            <Icon name="books" /> Open library
          </button>
        </div>
      </div>
    );
  }

  const isSplit = tab.panes.length > 1;
  const expandedHere = expanded && tab.panes.some((p) => p.id === expanded) ? expanded : null;

  const startResize = (i: number, e: React.PointerEvent) => {
    e.preventDefault();
    const el = box.current;
    if (!el) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const rect = el.getBoundingClientRect();
    const sizes = tab.paneSizes.slice();
    const before = sizes.slice(0, i).reduce((a, b) => a + b, 0);
    const pair = sizes[i] + sizes[i + 1];
    const move = (ev: PointerEvent) => {
      const f = (ev.clientX - rect.left) / rect.width - before;
      const a = Math.max(MIN_FRACTION, Math.min(pair - MIN_FRACTION, f));
      const next = sizes.slice();
      next[i] = a;
      next[i + 1] = pair - a;
      A.setPaneSizes(tab.id, next);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      document.body.classList.remove('resizing');
    };
    document.body.classList.add('resizing');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const nudge = (i: number, delta: number) => {
    const sizes = tab.paneSizes.slice();
    const pair = sizes[i] + sizes[i + 1];
    sizes[i] = Math.max(MIN_FRACTION, Math.min(pair - MIN_FRACTION, sizes[i] + delta));
    sizes[i + 1] = pair - sizes[i];
    A.setPaneSizes(tab.id, sizes);
  };

  return (
    <div className="workspace" ref={box}>
      {tab.panes.map((p, i) => {
        const collapsed = !!expandedHere && expandedHere !== p.id;
        const flex = expandedHere ? (collapsed ? '0 0 34px' : '1 1 0') : `${tab.paneSizes[i]} 1 0`;
        return (
          <Fragment key={p.id}>
            {i > 0 && !expandedHere && (
              <div
                className="divider"
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize panes"
                aria-valuenow={Math.round(tab.paneSizes[i - 1] * 100)}
                tabIndex={0}
                onPointerDown={(e) => startResize(i - 1, e)}
                onDoubleClick={() => A.setPaneSizes(tab.id, tab.panes.map(() => 1))}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') nudge(i - 1, -0.05);
                  else if (e.key === 'ArrowRight') nudge(i - 1, 0.05);
                }}
              >
                <span className="divider-grip" />
              </div>
            )}
            <div className="pane-wrap" style={{ flex }}>
              <PaneView tabId={tab.id} paneId={p.id} isActive={tab.activePaneId === p.id && isSplit} isSplit={isSplit} collapsed={collapsed} />
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}
