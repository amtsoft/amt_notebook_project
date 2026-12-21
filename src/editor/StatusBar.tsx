/** Bottom status bar: location, tool, zoom and save state. */
import { pageLabel } from '../model/notebook';
import { activePane, activeTab } from '../model/workspace';
import { retrySave } from '../persistence/autosave';
import { useApp } from '../state/store';
import { Icon } from '../ui/Icon';

const TOOL_NAMES = { select: 'Select', pen: 'Pen', highlighter: 'Highlighter', eraser: 'Eraser' };

export function SaveIndicator() {
  const save = useApp((s) => s.save);
  switch (save.state) {
    case 'loading':
      return <span className="save-state">Loading…</span>;
    case 'pending':
      return <span className="save-state pending">● Unsaved changes</span>;
    case 'saving':
      return <span className="save-state pending">Saving…</span>;
    case 'saved':
      return (
        <span className="save-state ok" title={save.lastSavedAt ? `Saved at ${new Date(save.lastSavedAt).toLocaleTimeString()}` : undefined}>
          <Icon name="check" size={12} /> Saved
        </span>
      );
    case 'error':
      return (
        <span className="save-state error" role="alert">
          <Icon name="alert" size={12} /> {save.message ?? 'Save failed'}
          <button className="btn small" onClick={retrySave}>Retry</button>
        </span>
      );
    case 'unavailable':
      return (
        <span className="save-state error" title={save.message}>
          <Icon name="alert" size={12} /> Not saving — storage unavailable
        </span>
      );
  }
}

export function StatusBar() {
  const pane = useApp((s) => activePane(s.workspace));
  const tab = useApp((s) => activeTab(s.workspace));
  const nb = useApp((s) => (pane ? s.notebooks[pane.notebookId] : undefined));
  const tool = useApp((s) => s.tools.tool);
  const tabs = useApp((s) => s.workspace.tabs.length);
  const idx = nb && pane ? nb.pages.findIndex((p) => p.id === pane.pageId) : -1;
  return (
    <footer className="statusbar" aria-label="Status">
      {nb && pane ? (
        <>
          <span className="status-cell">
            <span className={`cover-chip cover-${nb.cover.color}`} /> {nb.title}
          </span>
          <span className="status-cell">
            Page {idx + 1} of {nb.pages.length}
            {nb.pages[idx]?.title ? ` · ${pageLabel(nb, pane.pageId)}` : ''}
          </span>
          {tab && tab.panes.length > 1 && <span className="status-cell">Split view · {tab.panes.findIndex((p) => p.id === pane.id) === 0 ? 'left' : 'right'} pane active</span>}
          {pane.locked && <span className="status-cell"><Icon name="lock" size={12} /> Reference mode</span>}
          <span className="status-cell">{TOOL_NAMES[tool]}</span>
          <span className="status-cell">{Math.round(pane.zoom * 100)}%</span>
        </>
      ) : (
        <span className="status-cell">No notebook open</span>
      )}
      <span className="status-cell">{tabs} tab{tabs === 1 ? '' : 's'}</span>
      <span className="spacer" />
      <SaveIndicator />
    </footer>
  );
}
