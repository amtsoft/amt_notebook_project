/**
 * Editor sidebar: a collapsible notebook tree (grouped by collection) and
 * page thumbnails for the notebook in the active pane.
 */
import { useMemo, useRef, useState } from 'react';
import { PAPER_TEMPLATES, TEMPLATE_ORDER } from '../model/catalog';
import { pageLabel } from '../model/notebook';
import { pageDims } from '../model/pdf';
import type { Notebook } from '../model/types';
import { activePane, activeTab } from '../model/workspace';
import * as A from '../state/actions';
import { getState, useApp } from '../state/store';
import { confirmDialog, promptText } from '../ui/dialogs';
import { Icon } from '../ui/Icon';
import { longPress, openMenu, openMenuAt, type MenuItem } from '../ui/menu';
import { beginPointerDrag, dragJustEnded } from '../workspace/dnd';
import { PageThumb } from './PageThumb';

export function notebookMenu(nb: Notebook): MenuItem[] {
  const ws = getState().workspace;
  const tab = activeTab(ws);
  return [
    { label: 'Open', icon: 'notebook', onSelect: () => A.openNotebook(nb.id) },
    { label: 'Open in new tab', icon: 'plus', onSelect: () => A.openNotebook(nb.id, { newTab: true }) },
    {
      label: 'Open beside current (split)',
      icon: 'split',
      disabled: !tab,
      onSelect: () => tab && A.splitWithNotebook(tab.id, nb.id),
    },
    'separator',
    { label: nb.favorite ? 'Remove from favourites' : 'Add to favourites', icon: 'star', onSelect: () => A.toggleFavorite(nb.id) },
    {
      label: 'Rename…',
      onSelect: async () => {
        const t = await promptText('Rename notebook', 'Title', nb.title, 'Rename');
        if (t) A.renameNotebook(nb.id, t);
      },
    },
  ];
}

function NotebookNode({ nb, expanded, onToggle, activeNotebookId, activePageId }: { nb: Notebook; expanded: boolean; onToggle: () => void; activeNotebookId?: string; activePageId?: string | null }) {
  const lp = longPress((x, y) => openMenu(x, y, notebookMenu(nb)));
  const openPage = (pageId: string) => {
    const ws = getState().workspace;
    const pane = activeTab(ws)?.panes.find((p) => p.notebookId === nb.id);
    if (pane) A.navigatePane(pane.id, pageId);
    else A.openNotebook(nb.id, { pageId });
  };
  return (
    <li role="treeitem" aria-expanded={expanded} aria-selected={activeNotebookId === nb.id}>
      <div
        className={`tree-row${activeNotebookId === nb.id ? ' current' : ''}`}
        onPointerDown={(e) => {
          lp.onPointerDown(e);
          if (e.pointerType === 'mouse' && !(e.target as Element).closest('.tree-toggle, .tree-more')) beginPointerDrag(e, { kind: 'notebook', notebookId: nb.id, label: nb.title });
        }}
        onPointerMove={lp.onPointerMove}
        onPointerUp={lp.onPointerUp}
        onPointerCancel={lp.onPointerCancel}
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu(e.clientX, e.clientY, notebookMenu(nb));
        }}
      >
        <button className="tree-toggle" aria-label={expanded ? 'Collapse' : 'Expand'} onClick={onToggle}>
          <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={12} />
        </button>
        <button
          className="tree-label"
          title={`${nb.title} — drag to the tab row to open in a new tab`}
          onClick={() => !dragJustEnded() && A.openNotebook(nb.id)}
          onDoubleClick={onToggle}
        >
          <span className={`cover-chip cover-${nb.cover.color}`} />
          <span className="tree-title">{nb.title}</span>
          {nb.favorite && <Icon name="star" size={11} filled style={{ color: 'var(--accent-butter-strong)' }} />}
        </button>
        <span
          className="drag-grip"
          aria-hidden="true"
          title="Drag to the tab row"
          onPointerDown={(e) => {
            e.stopPropagation();
            beginPointerDrag(e, { kind: 'notebook', notebookId: nb.id, label: nb.title });
          }}
        >
          <Icon name="grip" size={12} />
        </span>
        <button className="tree-more" aria-label={`Options for ${nb.title}`} onClick={(e) => openMenuAt(e.currentTarget, notebookMenu(nb))}>
          <Icon name="more" size={14} />
        </button>
      </div>
      {expanded && (
        <ul role="group" className="tree-pages">
          {nb.pages.map((p, i) => (
            <li key={p.id} role="treeitem" aria-selected={activePageId === p.id}>
              <button className={`tree-page${activePageId === p.id && activeNotebookId === nb.id ? ' current' : ''}`} onClick={() => openPage(p.id)}>
                <span className="tree-page-num">{i + 1}</span>
                <span className="tree-title">{pageLabel(nb, p.id)}</span>
                {p.bookmarked && <Icon name="bookmark" size={11} filled />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function NotebookTree() {
  const notebooks = useApp((s) => s.notebooks);
  const collections = useApp((s) => s.collections);
  const pane = useApp((s) => activePane(s.workspace));
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [closedGroups, setClosedGroups] = useState<Record<string, boolean>>({});
  const list = useMemo(() => Object.values(notebooks).filter((n) => !n.deletedAt).sort((a, b) => a.title.localeCompare(b.title)), [notebooks]);
  const groups = [
    ...collections.map((c) => ({ id: c.id, name: c.name, items: list.filter((n) => n.collectionId === c.id) })),
    { id: '_none', name: 'Unfiled', items: list.filter((n) => !n.collectionId || !collections.some((c) => c.id === n.collectionId)) },
  ].filter((g) => g.items.length);
  const isOpen = (id: string) => open[id] ?? id === pane?.notebookId;

  return (
    <ul className="tree" role="tree" aria-label="Notebooks">
      {groups.map((g) => (
        <li key={g.id} role="treeitem" aria-expanded={!closedGroups[g.id]}>
          <button className="tree-group" onClick={() => setClosedGroups((s) => ({ ...s, [g.id]: !s[g.id] }))}>
            <Icon name={closedGroups[g.id] ? 'chevronRight' : 'chevronDown'} size={12} />
            <Icon name="folder" size={13} />
            <span>{g.name}</span>
            <span className="count">{g.items.length}</span>
          </button>
          {!closedGroups[g.id] && (
            <ul role="group">
              {g.items.map((nb) => (
                <NotebookNode
                  key={nb.id}
                  nb={nb}
                  expanded={isOpen(nb.id)}
                  onToggle={() => setOpen((s) => ({ ...s, [nb.id]: !isOpen(nb.id) }))}
                  activeNotebookId={pane?.notebookId}
                  activePageId={pane?.pageId}
                />
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}

function pageMenu(nb: Notebook, pageId: string, paneId: string | undefined, readOnly = false): MenuItem[] {
  const i = nb.pages.findIndex((p) => p.id === pageId);
  const p = nb.pages[i];
  if (!p) return [];
  // A read-only pane can still go to pages; every item that changes the notebook is disabled.
  const items: MenuItem[] = [
    { label: 'Go to page', icon: 'page', onSelect: () => paneId && A.navigatePane(paneId, pageId) },
    {
      label: 'Rename page…',
      onSelect: async () => {
        const t = await promptText('Rename page', 'Page title', p.title || pageLabel(nb, pageId), 'Rename');
        if (t !== null) A.renamePage(nb.id, pageId, t);
      },
    },
    { label: p.bookmarked ? 'Remove bookmark' : 'Bookmark page', icon: 'bookmark', onSelect: () => A.toggleBookmark(nb.id, pageId) },
    {
      label: 'Paper',
      icon: 'grid',
      submenu: TEMPLATE_ORDER.map((t) => ({ label: PAPER_TEMPLATES[t].name, checked: p.template === t, onSelect: () => A.setPageTemplate(nb.id, pageId, t) })),
    },
    'separator',
    { label: 'Insert page after', icon: 'plus', onSelect: () => A.addPage(nb.id, pageId, paneId) },
    { label: 'Duplicate page', icon: 'copy', onSelect: () => A.duplicatePage(nb.id, pageId, paneId) },
    { label: 'Move up', icon: 'arrowUp', disabled: i === 0, onSelect: () => A.movePage(nb.id, i, i - 1) },
    { label: 'Move down', icon: 'arrowDown', disabled: i === nb.pages.length - 1, onSelect: () => A.movePage(nb.id, i, i + 1) },
    'separator',
    {
      label: 'Delete page…',
      icon: 'trash',
      danger: true,
      disabled: nb.pages.length <= 1,
      onSelect: async () => {
        const hasContent = p.strokes.length > 0 || p.objects.length > 0;
        const ok = await confirmDialog(
          'Delete page?',
          `“${pageLabel(nb, pageId)}”${hasContent ? ` has ${p.strokes.length} ink strokes and ${p.objects.length} objects. ` : ' is empty. '}Deleted pages cannot be restored.`,
          'Delete page',
          true,
        );
        if (ok) A.deletePage(nb.id, pageId);
      },
    },
  ];
  if (!readOnly) return items;
  return [
    ...items.map((it, k) => (k === 0 || typeof it === 'string' || 'heading' in it ? it : { ...it, disabled: true, submenu: undefined })),
    'separator',
    { label: 'Read-only pane: enable editing to change pages', disabled: true },
  ];
}

function PageList() {
  const pane = useApp((s) => activePane(s.workspace));
  const nb = useApp((s) => (pane ? s.notebooks[pane.notebookId] : undefined));
  const [onlyBookmarks, setOnlyBookmarks] = useState(false);
  const [dragState, setDragState] = useState<{ from: number; insert: number } | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  if (!nb || !pane) return <div className="sidebar-empty">Open a notebook to see its pages.</div>;
  const pages = nb.pages.map((p, i) => ({ p, i })).filter(({ p }) => !onlyBookmarks || p.bookmarked);
  const THUMB = 124;

  const startReorder = (e: React.PointerEvent, from: number) => {
    if (e.button > 0 || onlyBookmarks || pane.locked) return;
    const sx = e.clientX, sy = e.clientY;
    let started = false;
    let insert = from;
    const move = (ev: PointerEvent) => {
      if (!started && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      started = true;
      ev.preventDefault();
      const el = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-thumb-index]');
      if (el) {
        const r = el.getBoundingClientRect();
        const idx = Number(el.dataset.thumbIndex);
        insert = ev.clientY < r.top + r.height / 2 ? idx : idx + 1;
        setDragState({ from, insert });
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setDragState(null);
      if (started && insert !== from && insert !== from + 1) A.movePage(nb.id, from, insert > from ? insert - 1 : insert);
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  return (
    <div className="page-list">
      <div className="sidebar-heading">
        <span>Pages</span>
        <span className="count">{nb.pages.length}</span>
        <span className="spacer" />
        <button
          className="btn icon flat"
          aria-pressed={onlyBookmarks}
          aria-label="Show bookmarked pages only"
          title="Show bookmarked pages only"
          onClick={() => setOnlyBookmarks((v) => !v)}
        >
          <Icon name="bookmark" filled={onlyBookmarks} />
        </button>
        <button className="btn icon flat" aria-label="Add page" title="Add page after current" disabled={pane.locked} onClick={() => A.addPage(nb.id, pane.pageId, pane.id)}>
          <Icon name="plus" />
        </button>
      </div>
      <ol className="thumbs" ref={listRef}>
        {pages.length === 0 && <li className="sidebar-empty">No bookmarked pages yet. Use a page’s menu to bookmark it.</li>}
        {pages.map(({ p, i }) => {
          const lp = longPress((x, y) => openMenu(x, y, pageMenu(nb, p.id, pane.id, pane.locked)));
          return (
            <li
              key={p.id}
              data-thumb-index={i}
              className={`thumb${p.id === pane.pageId ? ' current' : ''}${dragState?.insert === i ? ' insert-before' : ''}${dragState?.insert === i + 1 && i === nb.pages.length - 1 ? ' insert-after' : ''}${dragState?.from === i ? ' dragging' : ''}`}
            >
              <button
                className="thumb-btn"
                aria-label={`Page ${i + 1}: ${pageLabel(nb, p.id)}${p.bookmarked ? ', bookmarked' : ''}`}
                aria-current={p.id === pane.pageId ? 'page' : undefined}
                onClick={() => A.navigatePane(pane.id, p.id)}
                onPointerDown={(e) => {
                  lp.onPointerDown(e);
                  if (e.pointerType === 'mouse') startReorder(e, i);
                }}
                onPointerMove={lp.onPointerMove}
                onPointerUp={lp.onPointerUp}
                onPointerCancel={lp.onPointerCancel}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openMenu(e.clientX, e.clientY, pageMenu(nb, p.id, pane.id, pane.locked));
                }}
              >
                <PageThumb page={p} width={pageDims(nb, p).width} height={pageDims(nb, p).height} thumbWidth={THUMB} />
              </button>
              <div className="thumb-meta">
                <span className="thumb-num">{i + 1}</span>
                <span className="thumb-title" title={pageLabel(nb, p.id)}>{pageLabel(nb, p.id)}</span>
                <button
                  className={`icon-toggle${p.bookmarked ? ' on' : ''}`}
                  aria-pressed={p.bookmarked}
                  aria-label={p.bookmarked ? 'Remove bookmark' : 'Bookmark page'}
                  disabled={pane.locked}
                  title={pane.locked ? 'Read-only pane' : undefined}
                  onClick={() => A.toggleBookmark(nb.id, p.id)}
                >
                  <Icon name="bookmark" size={12} filled={p.bookmarked} />
                </button>
                <span
                  className="drag-grip"
                  aria-hidden="true"
                  title="Drag to reorder"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    startReorder(e, i);
                  }}
                >
                  <Icon name="grip" size={12} />
                </span>
                <button className="icon-toggle" aria-label={`Options for page ${i + 1}`} onClick={(e) => openMenuAt(e.currentTarget, pageMenu(nb, p.id, pane.id, pane.locked))}>
                  <Icon name="more" size={12} />
                </button>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function Sidebar() {
  return (
    <aside className="sidebar editor-sidebar" aria-label="Navigation">
      <div className="sidebar-heading">
        <span>Notebooks</span>
        <span className="spacer" />
        <button className="btn icon flat" aria-label="Open library" title="Library" onClick={A.showLibrary}>
          <Icon name="books" />
        </button>
      </div>
      <div className="tree-wrap">
        <NotebookTree />
      </div>
      <PageList />
    </aside>
  );
}
