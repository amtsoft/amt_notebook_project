/** Notebook editor: toolbar, sidebar, tab bar, workspace and status bar. */
import { copyImage, getSelectedImage, handlePasteEvent } from '../images/imageActions';
import { useEffect, useState } from 'react';
import { activePane, activeTab, MAX_PANES } from '../model/workspace';
import * as A from '../state/actions';
import { getState, useApp } from '../state/store';
import { Dialog } from '../ui/dialogs';
import { clampZoom } from '../workspace/PaneView';
import { TabBar } from '../workspace/TabBar';
import { WorkspaceView } from '../workspace/WorkspaceView';
import { EditorToolbar } from './EditorToolbar';
import { Sidebar } from './Sidebar';
import { focusSearch } from './focusSearch';
import { StatusBar } from './StatusBar';

const SHORTCUTS: [string, string][] = [
  ['V / P / H / E', 'Select, pen, highlighter, eraser'],
  ['Ctrl/⌘ Z', 'Undo (active pane’s notebook)'],
  ['Ctrl/⌘ Shift Z, Ctrl Y', 'Redo'],
  ['Ctrl/⌘ + / − / 0', 'Zoom active pane in / out / 100%'],
  ['Ctrl/⌘ wheel, trackpad pinch', 'Zoom active pane'],
  ['Page Down / Page Up', 'Next / previous page in active pane'],
  ['Ctrl/⌘ K', 'Search (shows the toolbar if it is hidden)'],
  ['Ctrl/⌘ \\', 'Split: second view of the active notebook'],
  ['Ctrl Alt → / ←', 'Next / previous tab'],
  ['Ctrl Alt W', 'Close tab'],
  ['L', 'Read-only on / off for the active pane'],
  ['Shift F10 or Menu key on a tab', 'Tab and split menu'],
  ['Table: arrows, Shift+arrows', 'Move / extend cell selection'],
  ['Table: Enter or typing', 'Edit cell (Enter saves, Tab moves right)'],
  ['Table: Alt + arrows', 'Nudge table'],
  ['Table: Delete', 'Clear selected cells'],
];

function isTyping(el: Element | null) {
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el as HTMLElement).isContentEditable);
}

export function EditorScreen() {
  const toolbarHidden = useApp((st) => st.tools.toolbarHidden);
  const sidebarOpen = useApp((s) => s.sidebarOpen);
  const [help, setHelp] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('.dialog, .menu')) return;
      const s = getState();
      const pane = activePane(s.workspace);
      const tab = activeTab(s.workspace);
      const mod = e.ctrlKey || e.metaKey;
      // A selected (not edited) table cell keeps focus in a hidden input. It still
      // receives the editor's Ctrl/⌘ shortcuts (undo, redo, zoom…), but single
      // letters are typing, never tool switches.
      const cellNav = (document.activeElement as HTMLElement | null)?.dataset?.cellInput === 'nav';
      const typing = isTyping(document.activeElement) && !cellNav;
      if (e.isComposing || e.keyCode === 229) return;
      const k = e.key.toLowerCase();

      if (mod && k === 'k') {
        e.preventDefault();
        focusSearch();
        return;
      }
      if (typing) return;
      if (mod && k === 'z' && pane) {
        e.preventDefault();
        if (e.shiftKey) A.redo(pane.notebookId);
        else A.undo(pane.notebookId);
      } else if (mod && k === 'y' && pane) {
        e.preventDefault();
        A.redo(pane.notebookId);
      } else if (mod && (k === '=' || k === '+') && pane) {
        e.preventDefault();
        A.updatePane(pane.id, { zoom: clampZoom(pane.zoom * 1.2) });
      } else if (mod && k === '-' && pane) {
        e.preventDefault();
        A.updatePane(pane.id, { zoom: clampZoom(pane.zoom / 1.2) });
      } else if (mod && k === '0' && pane) {
        e.preventDefault();
        A.updatePane(pane.id, { zoom: 1 });
      } else if (mod && k === '\\' && tab && pane) {
        e.preventDefault();
        if (tab.panes.length < MAX_PANES) A.splitDuplicate(tab.id, pane.id);
        else A.notify('This tab already shows two panes.', 'error');
      } else if (e.ctrlKey && e.altKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && tab) {
        e.preventDefault();
        const i = s.workspace.tabs.findIndex((t) => t.id === tab.id);
        const n = s.workspace.tabs.length;
        A.activateTab(s.workspace.tabs[(i + (e.key === 'ArrowRight' ? 1 : n - 1)) % n].id);
      } else if (e.ctrlKey && e.altKey && k === 'w' && tab) {
        e.preventDefault();
        A.closeTab(tab.id);
      } else if ((e.key === 'PageDown' || e.key === 'PageUp') && pane) {
        e.preventDefault();
        const nb = s.notebooks[pane.notebookId];
        const i = nb.pages.findIndex((p) => p.id === pane.pageId);
        const next = nb.pages[i + (e.key === 'PageDown' ? 1 : -1)];
        if (next) A.navigatePane(pane.id, next.id);
      } else if (!mod && !e.altKey && !cellNav) {
        const map: Record<string, 'select' | 'pen' | 'highlighter' | 'eraser'> = { v: 'select', p: 'pen', h: 'highlighter', e: 'eraser' };
        if (map[k]) A.setTools({ tool: map[k] });
        else if (k === 'l' && pane) A.setPaneLocked(pane.id, !pane.locked);
        else if (e.key === '?') setHelp(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Clipboard for images. Text fields and table cells (which keep focus in an
  // input) handle their own copy and paste; these handlers only act elsewhere.
  useEffect(() => {
    const busy = (e: Event) => !!document.querySelector('.dialog') || isTyping(e.target as Element | null) || isTyping(document.activeElement);
    const onCopy = (cut: boolean) => (e: ClipboardEvent) => {
      if (busy(e)) return;
      const sel = getSelectedImage();
      if (sel) copyImage(sel, cut, e);
    };
    const copy = onCopy(false);
    const cut = onCopy(true);
    const paste = (e: ClipboardEvent) => {
      if (busy(e) || getState().screen !== 'editor') return;
      handlePasteEvent(e);
    };
    document.addEventListener('copy', copy);
    document.addEventListener('cut', cut);
    document.addEventListener('paste', paste);
    return () => {
      document.removeEventListener('copy', copy);
      document.removeEventListener('cut', cut);
      document.removeEventListener('paste', paste);
    };
  }, []);

  return (
    <div className={`editor${sidebarOpen ? '' : ' no-sidebar'}`}>
      {!toolbarHidden && <EditorToolbar onHelp={() => setHelp(true)} />}
      <div className="editor-body">
        {sidebarOpen && <Sidebar />}
        <main className="editor-main">
          <TabBar />
          <WorkspaceView />
        </main>
      </div>
      <StatusBar />
      {help && (
        <Dialog title="Keyboard shortcuts and tips" onClose={() => setHelp(false)} width={560}>
          <table className="shortcut-table">
            <tbody>
              {SHORTCUTS.map(([k, d]) => (
                <tr key={k}>
                  <td><kbd>{k}</kbd></td>
                  <td>{d}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">
            Split views: right-click or press and hold a tab, use the Split button, drag a tab onto another tab and hold, or drag a tab or notebook onto
            the left/right half of a pane. Drag a notebook from the sidebar onto the tab row to open it in a new tab.
          </p>
        </Dialog>
      )}
    </div>
  );
}
