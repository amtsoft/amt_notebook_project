/**
 * Document tabs. Tabs can be reordered by dragging, dragged onto another tab
 * (hold) or onto a pane to make a split, and every one of those actions is
 * also in the tab's context menu (right-click, long-press, or the ▾ button).
 */
import { Fragment } from 'react';
import type { Notebook, OpenTab } from '../model/types';
import { activePane, MAX_PANES } from '../model/workspace';
import { canRedo, canUndo } from '../state/history';
import { focusSearch } from '../editor/focusSearch';
import * as A from '../state/actions';
import { getState, useApp } from '../state/store';
import { Icon } from '../ui/Icon';
import { longPress, openMenu, openMenuAt, type MenuItem } from '../ui/menu';
import { requestNewNotebook } from '../library/NewNotebookDialog';
import { beginPointerDrag, dragJustEnded, useDrag } from './dnd';

export function tabTitle(tab: OpenTab, notebooks: Record<string, Notebook>) {
  return tab.panes.map((p) => notebooks[p.notebookId]?.title ?? 'Missing').join('  |  ');
}

export function tabMenu(tab: OpenTab): MenuItem[] {
  const s = getState();
  const others = s.workspace.tabs.filter((t) => t.id !== tab.id);
  const full = tab.panes.length >= MAX_PANES;
  const activePane = tab.panes.find((p) => p.id === tab.activePaneId) ?? tab.panes[0];
  const notebooks = Object.values(s.notebooks)
    .filter((n) => !n.deletedAt)
    .sort((a, b) => a.title.localeCompare(b.title));
  const items: MenuItem[] = [
    { heading: 'Split view' },
    {
      label: 'Split: same notebook, second view',
      icon: 'split',
      disabled: full,
      shortcut: 'Ctrl+\\',
      onSelect: () => A.splitDuplicate(tab.id, activePane.id),
    },
    {
      label: 'Split with open tab',
      icon: 'split',
      disabled: full || others.length === 0,
      submenu: others.map((o) => ({
        label: tabTitle(o, s.notebooks),
        disabled: o.panes.length + tab.panes.length > MAX_PANES,
        onSelect: () => A.mergeTabs(o.id, tab.id),
      })),
    },
    {
      label: 'Split with notebook',
      icon: 'notebook',
      disabled: full,
      submenu: notebooks.map((n) => ({ label: n.title, onSelect: () => A.splitWithNotebook(tab.id, n.id) })),
    },
  ];
  if (tab.panes.length > 1) {
    items.push(
      'separator',
      ...tab.panes.map<MenuItem>((p) => ({
        label: `Move “${s.notebooks[p.notebookId]?.title}” to its own tab`,
        icon: 'popout',
        onSelect: () => A.detachPane(tab.id, p.id),
      })),
    );
  }
  items.push(
    'separator',
    { label: 'Close tab', icon: 'close', shortcut: 'Ctrl+Alt+W', onSelect: () => A.closeTab(tab.id) },
    { label: 'Close other tabs', disabled: others.length === 0, onSelect: () => A.closeOtherTabs(tab.id) },
  );
  return items;
}

export function TabBar() {
  const tabs = useApp((s) => s.workspace.tabs);
  const toolbarHidden = useApp((s) => s.tools.toolbarHidden);
  const activeId = useApp((s) => s.workspace.activeTabId);
  const notebooks = useApp((s) => s.notebooks);
  const drag = useDrag();
  const insertAt = drag?.target?.kind === 'insert' ? drag.target.index : null;
  const overTab = drag?.target?.kind === 'tab' ? drag.target : null;

  const openNewMenu = (el: Element) =>
    openMenuAt(el, [
      { heading: 'Open notebook in new tab' },
      ...Object.values(notebooks)
        .filter((n) => !n.deletedAt)
        .sort((a, b) => a.title.localeCompare(b.title))
        .map<MenuItem>((n) => ({ label: n.title, icon: 'notebook', onSelect: () => A.openNotebook(n.id, { newTab: true }) })),
      'separator',
      { label: 'New notebook…', icon: 'plus', onSelect: () => requestNewNotebook() },
    ]);

  return (
    <div className="tabbar" data-tabbar role="tablist" aria-label="Open notebooks">
      {tabs.map((t, i) => {
        const title = tabTitle(t, notebooks);
        const nb = notebooks[t.panes[0]?.notebookId];
        const lp = longPress((x, y) => openMenu(x, y, tabMenu(t)));
        return (
          <Fragment key={t.id}>
            {insertAt === i && <span className="tab-insert" />}
            <div
              role="tab"
              aria-selected={t.id === activeId}
              tabIndex={t.id === activeId ? 0 : -1}
              data-tab-id={t.id}
              data-tab-index={i}
              className={`tab${t.id === activeId ? ' active' : ''}${overTab?.tabId === t.id ? (overTab.armed ? ' split-armed' : ' split-hover') : ''}${drag?.payload.kind === 'tab' && drag.payload.tabId === t.id ? ' dragging' : ''}`}
              title={`${title}\nRight-click or hold for split options`}
              onPointerDown={(e) => {
                lp.onPointerDown(e);
                if (!(e.target as Element).closest('button')) beginPointerDrag(e, { kind: 'tab', tabId: t.id, label: title });
              }}
              onPointerMove={lp.onPointerMove}
              onPointerUp={lp.onPointerUp}
              onPointerCancel={lp.onPointerCancel}
              onClick={() => !dragJustEnded() && A.activateTab(t.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                openMenu(e.clientX, e.clientY, tabMenu(t));
              }}
              onKeyDown={(e) => {
                if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                  e.preventDefault();
                  openMenuAt(e.currentTarget, tabMenu(t));
                } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                  const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
                  A.activateTab(next.id);
                  setTimeout(() => (document.querySelector(`[data-tab-id="${next.id}"]`) as HTMLElement | null)?.focus());
                } else if (e.key === 'Delete') A.closeTab(t.id);
              }}
            >
              <span className={`tab-cover cover-${nb?.cover.color ?? 'lavender'}`} />
              {t.panes.length > 1 && <Icon name="split" size={12} />}
              <span className="tab-title">{title}</span>
              {overTab?.tabId === t.id && <span className="tab-hint">{overTab.armed ? 'Release to split' : 'Hold to split…'}</span>}
              <button
                className="tab-btn"
                aria-label="Tab options"
                title="Split and tab options"
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation();
                  openMenuAt(e.currentTarget, tabMenu(t));
                }}
              >
                <Icon name="chevronDown" size={10} />
              </button>
              <button
                className="tab-btn"
                aria-label={`Close ${title}`}
                title="Close tab"
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation();
                  A.closeTab(t.id);
                }}
              >
                <Icon name="close" size={10} />
              </button>
            </div>
          </Fragment>
        );
      })}
      {insertAt === tabs.length && <span className="tab-insert" />}
      <button className="btn icon flat new-tab" aria-label="Open a notebook in a new tab" title="Open in new tab" onClick={(e) => openNewMenu(e.currentTarget)}>
        <Icon name="plus" />
      </button>
      <div className="tabbar-fill">{drag && <span className="tabbar-hint">{drag.payload.kind === 'notebook' ? 'Drop on the tab row to open · hold over a tab to split' : ''}</span>}</div>
      {toolbarHidden && <HiddenToolbarControls />}
    </div>
  );
}

/**
 * While the main toolbar is hidden: a labelled Show toolbar button, and a small
 * menu with the essentials that would otherwise be out of reach without a
 * keyboard (undo/redo, library, sidebar, search). Drawing tools are not
 * duplicated here; the tool, colour and width chosen before hiding stay active.
 */
function HiddenToolbarControls() {
  const pane = useApp((s) => activePane(s.workspace));
  const sidebarOpen = useApp((s) => s.sidebarOpen);
  useApp((s) => s.historyVersion);
  const nbId = pane?.notebookId;
  const menu = (): MenuItem[] => [
    { label: 'Undo', icon: 'undo', shortcut: 'Ctrl Z', disabled: !canUndo(nbId) || !!pane?.locked, onSelect: () => nbId && A.undo(nbId) },
    { label: 'Redo', icon: 'redo', shortcut: 'Ctrl Shift Z', disabled: !canRedo(nbId) || !!pane?.locked, onSelect: () => nbId && A.redo(nbId) },
    'separator',
    { label: 'Library', icon: 'books', onSelect: A.showLibrary },
    { label: sidebarOpen ? 'Hide sidebar' : 'Show sidebar', icon: 'sidebar', onSelect: A.toggleSidebar },
    { label: 'Search…', icon: 'search', shortcut: 'Ctrl K', onSelect: focusSearch },
    'separator',
    {
      label: pane?.locked ? 'Enable editing (active pane)' : 'Make active pane read-only',
      icon: pane?.locked ? 'unlock' : 'lock',
      disabled: !pane,
      onSelect: () => pane && A.setPaneLocked(pane.id, !pane.locked),
    },
  ];
  return (
    <div className="hidden-toolbar-controls">
      <button className="btn icon flat" aria-label="More actions" title="Undo, library, sidebar, search…" onClick={(e) => openMenuAt(e.currentTarget, menu())}>
        <Icon name="more" />
      </button>
      <button className="btn show-toolbar" aria-label="Show toolbar" title="Show the toolbar" onClick={() => A.setTools({ toolbarHidden: false })}>
        <Icon name="toolbarShow" /> <span>Toolbar</span>
      </button>
    </div>
  );
}
