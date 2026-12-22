/** Library: sidebar sections, collections, search, sort, grid/list gallery, trash. */
import { useMemo } from 'react';
import { COVER_COLORS } from '../model/catalog';
import type { Notebook } from '../model/types';
import * as F from '../model/folders';
import type { Location } from '../model/folders';
import { Breadcrumbs, FolderCard, FolderRow, requestMoveNotebook, requestNewFolder } from './Folders';
import { beginLibDrag, libDragJustEnded, setLibraryView, useLibDrag } from './libDnd';
import { activeTab } from '../model/workspace';
import { search } from '../search/search';
import { SearchResults } from '../search/SearchBox';
import * as A from '../state/actions';
import { getState, useApp, type LibrarySection, type SortKey } from '../state/store';
import { SaveIndicator } from '../editor/StatusBar';
import { confirmDialog, promptText } from '../ui/dialogs';
import { Icon, type IconName } from '../ui/Icon';
import { longPress, openMenu, openMenuAt, type MenuItem } from '../ui/menu';
import { requestNewNotebook } from './NewNotebookDialog';
import { NotebookCover } from './NotebookCover';

const SORTS: { id: SortKey; label: string }[] = [
  { id: 'custom', label: 'Custom order' },
  { id: 'modified', label: 'Date modified' },
  { id: 'opened', label: 'Last opened' },
  { id: 'created', label: 'Date created' },
  { id: 'title', label: 'Title' },
];

const fmtDate = (t: number) => {
  const d = new Date(t);
  const now = new Date();
  const days = Math.floor((now.getTime() - t) / 86_400_000);
  if (d.toDateString() === now.toDateString()) return `Today, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  if (days < 7) return d.toLocaleDateString([], { weekday: 'long' });
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
};

const sameSection = (a: LibrarySection, b: LibrarySection) => a.kind === b.kind && (a.kind !== 'collection' || a.id === (b as { id: string }).id);
/** Sidebar highlighting: a collection stays highlighted while inside its folders. */

function collectionMenu(id: string, name: string): MenuItem[] {
  return [
    {
      label: 'Rename collection…',
      onSelect: async () => {
        const n = await promptText('Rename collection', 'Name', name, 'Rename');
        if (n) A.renameCollection(id, n);
      },
    },
    {
      label: 'Delete collection…',
      icon: 'trash',
      danger: true,
      onSelect: async () => {
        if (await confirmDialog('Delete collection?', `“${name}” will be removed. Its notebooks are kept and become unfiled.`, 'Delete collection', true)) A.deleteCollection(id);
      },
    },
  ];
}

function cardMenu(nb: Notebook): MenuItem[] {
  const s = getState();
  const tab = activeTab(s.workspace);
  if (nb.deletedAt) {
    return [
      { label: 'Restore', icon: 'restore', onSelect: () => A.restoreNotebook(nb.id) },
      {
        label: 'Delete permanently…',
        icon: 'trash',
        danger: true,
        onSelect: async () => {
          if (await confirmDialog('Delete permanently?', `“${nb.title}” and all its pages will be deleted. This cannot be undone.`, 'Delete permanently', true)) A.deleteForever(nb.id);
        },
      },
    ];
  }
  return [
    { label: 'Open', icon: 'notebook', onSelect: () => A.openNotebook(nb.id) },
    { label: 'Open in new tab', icon: 'plus', onSelect: () => A.openNotebook(nb.id, { newTab: true }) },
    { label: 'Open beside current tab (split)', icon: 'split', disabled: !tab, onSelect: () => tab && A.splitWithNotebook(tab.id, nb.id) },
    'separator',
    {
      label: 'Rename…',
      onSelect: async () => {
        const t = await promptText('Rename notebook', 'Title', nb.title, 'Rename');
        if (t) A.renameNotebook(nb.id, t);
      },
    },
    { label: nb.favorite ? 'Remove from favourites' : 'Add to favourites', icon: 'star', onSelect: () => A.toggleFavorite(nb.id) },
    {
      label: 'Cover colour',
      icon: 'paint',
      submenu: COVER_COLORS.map((c) => ({ label: c.name, checked: nb.cover.color === c.id, onSelect: () => A.setNotebookCover(nb.id, { ...nb.cover, color: c.id }) })),
    },
    {
      label: 'Move to collection',
      icon: 'folder',
      submenu: [
        { label: 'No collection', checked: !nb.collectionId, onSelect: () => A.moveToCollection(nb.id, null) },
        ...s.collections.map((c) => ({ label: c.name, checked: nb.collectionId === c.id, onSelect: () => A.moveToCollection(nb.id, c.id) })),
        'separator' as const,
        {
          label: 'New collection…',
          icon: 'folderPlus' as IconName,
          onSelect: async () => {
            const n = await promptText('New collection', 'Name', '', 'Create');
            if (n) A.moveToCollection(nb.id, A.createCollection(n).id);
          },
        },
      ],
    },
    { label: 'Move to folder…', icon: 'folder', onSelect: () => requestMoveNotebook(nb.id) },
    { label: 'Export backup (.json)', icon: 'export', onSelect: () => A.exportNotebooks([nb.id]) },
    'separator',
    { label: 'Move to Trash', icon: 'trash', danger: true, onSelect: () => A.trashNotebook(nb.id) },
  ];
}

interface CardProps {
  nb: Notebook;
  layout: 'grid' | 'list';
  /** Position in the current location when drag-reordering is possible. */
  index?: number;
  insertBefore?: boolean;
  insertAfter?: boolean;
  /** Show the collection/folder path (flat views and search results). */
  showPath?: boolean;
}

function NotebookCard({ nb, layout, index, insertBefore, insertAfter, showPath }: CardProps) {
  const collections = useApp((s) => s.collections);
  useApp((s) => s.folders);
  const drag = useLibDrag();
  const col = collections.find((c) => c.id === nb.collectionId);
  const path = showPath && nb.collectionId ? A.locationName({ collectionId: nb.collectionId, folderId: nb.folderId ?? null }) : null;
  const lp = longPress((x, y) => openMenu(x, y, cardMenu(nb)));
  const open = () => {
    if (libDragJustEnded()) return;
    if (nb.deletedAt) A.notify('Restore this notebook to open it.', 'info');
    else A.openNotebook(nb.id);
  };
  const dragging = drag?.payload.kind === 'notebook' && drag.payload.id === nb.id;
  const common = {
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      openMenu(e.clientX, e.clientY, cardMenu(nb));
    },
    ...lp,
    onPointerDown: (e: React.PointerEvent) => {
      lp.onPointerDown(e);
      if (!nb.deletedAt) beginLibDrag(e, { kind: 'notebook', id: nb.id, label: nb.title });
    },
    'data-lib-nb': nb.id,
    'data-lib-index': index,
  };
  const dndClass = `${dragging ? ' dragging' : ''}${insertBefore ? ' insert-before' : ''}${insertAfter ? ' insert-after' : ''}`;
  const star = !nb.deletedAt && (
    <button
      className={`star-btn${nb.favorite ? ' on' : ''}`}
      aria-pressed={nb.favorite}
      aria-label={nb.favorite ? `Remove ${nb.title} from favourites` : `Add ${nb.title} to favourites`}
      onClick={(e) => {
        e.stopPropagation();
        A.toggleFavorite(nb.id);
      }}
    >
      <Icon name="star" filled={nb.favorite} />
    </button>
  );
  const more = (
    <button className="btn icon flat" aria-label={`Options for ${nb.title}`} onClick={(e) => openMenuAt(e.currentTarget, cardMenu(nb))}>
      <Icon name="more" />
    </button>
  );

  if (layout === 'list') {
    return (
      <tr className={`nb-row${dndClass}`} {...common}>
        <td>
          <button className="row-open" onClick={open} aria-label={`Open ${nb.title}`}>
            <NotebookCover cover={nb.cover} small />
            <span className="row-title">{nb.title}</span>
          </button>
        </td>
        <td className="muted">{path ?? (showPath ? '—' : 'Notebook')}</td>
        <td className="muted">{nb.pages.length} page{nb.pages.length === 1 ? '' : 's'}</td>
        <td className="muted">{fmtDate(nb.deletedAt ?? nb.modifiedAt)}</td>
        <td className="row-actions">
          {/* The flex wrapper keeps the <td> a real table cell, so its bottom border lines up with the row. */}
          <div className="row-actions-inner">
            {nb.deletedAt ? (
              <button className="btn small" onClick={() => A.restoreNotebook(nb.id)}>Restore</button>
            ) : (
              star
            )}
            {more}
          </div>
        </td>
      </tr>
    );
  }

  return (
    <li className={`nb-card${dndClass}`} {...common}>
      <button className="nb-open" onClick={open} aria-label={`Open ${nb.title}`}>
        <NotebookCover cover={nb.cover} title={nb.title} />
      </button>
      <div className="nb-meta">
        <div className="nb-meta-text">
          <div className="nb-title" title={nb.title}>{nb.title}</div>
          <div className="nb-date">
            {nb.deletedAt ? `Deleted ${fmtDate(nb.deletedAt)}` : fmtDate(nb.modifiedAt)}
            {col && path && <span className={`badge cover-${col.color}`} title={path}>{path}</span>}
          </div>
        </div>
        {nb.deletedAt ? (
          <button className="btn small" onClick={() => A.restoreNotebook(nb.id)}>
            <Icon name="restore" size={12} /> Restore
          </button>
        ) : (
          star
        )}
        {more}
      </div>
    </li>
  );
}

export function LibraryScreen() {
  const notebooks = useApp((s) => s.notebooks);
  const collections = useApp((s) => s.collections);
  const lib = useApp((s) => s.library);
  const tabs = useApp((s) => s.workspace.tabs.length);
  const section = lib.section;
  const setCreating = (_: boolean) => requestNewNotebook(section.kind === 'collection' ? section.id : null, section.kind === 'collection' ? (section.folderId ?? null) : null);
  const folders = useApp((s) => s.folders);

  const all = useMemo(() => Object.values(notebooks), [notebooks]);
  const live = all.filter((n) => !n.deletedAt);
  const trashed = all.filter((n) => n.deletedAt);

  // The location being viewed (a collection root or a folder), if any.
  const loc: Location | null = section.kind === 'collection' ? { collectionId: section.id, folderId: section.folderId ?? null } : null;
  const query = lib.query.trim().toLowerCase();
  const sort: SortKey = lib.sort === 'custom' && !loc ? 'modified' : lib.sort;

  const list = useMemo(() => {
    let l: Notebook[];
    switch (section.kind) {
      case 'favorites':
        l = live.filter((n) => n.favorite);
        break;
      case 'recent':
        l = live.filter((n) => n.lastOpenedAt).sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0)).slice(0, 12);
        break;
      case 'trash':
        l = trashed;
        break;
      case 'collection': {
        // While searching, look through this location and everything inside it.
        const inside = query && loc?.folderId ? F.subtreeIds(folders, loc.folderId) : null;
        l = query
          ? live.filter((n) => n.collectionId === section.id && (!inside || (n.folderId && inside.has(n.folderId))))
          : F.notebooksAt(live, loc!);
        break;
      }
      default:
        l = live;
    }
    if (query) l = l.filter((n) => n.title.toLowerCase().includes(query));
    if (section.kind === 'trash') l = [...l].sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));
    else if (section.kind !== 'recent') l = F.sortNotebooks(l, sort);
    return l;
  }, [section, live, trashed, query, sort, folders]); // eslint-disable-line react-hooks/exhaustive-deps

  const folderList = useMemo(() => {
    if (!loc) return [];
    if (!query) return F.childFolders(folders, loc);
    const inside = loc.folderId ? F.subtreeIds(folders, loc.folderId) : null;
    return folders.filter((f) => f.collectionId === loc.collectionId && f.id !== loc.folderId && (!inside || inside.has(f.id)) && f.name.toLowerCase().includes(query));
  }, [loc?.collectionId, loc?.folderId, folders, query]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reordering by drag is possible when showing one location without a search.
  const canReorder = !!loc && !query;
  setLibraryView({ loc: canReorder ? loc : null, ids: list.map((n) => n.id), layout: lib.layout });
  const drag = useLibDrag();
  const insertAt = drag?.target?.kind === 'reorder' ? drag.target.index : null;

  const pdfText = useApp((s) => s.pdfText);
  const contentHits = useMemo(
    () => (lib.query.trim() && section.kind !== 'trash' ? search(live, lib.query, 20, pdfText).filter((h) => h.kind !== 'notebook') : []),
    [lib.query, live, section.kind, pdfText], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const title =
    section.kind === 'all' ? 'Documents'
      : section.kind === 'favorites' ? 'Favourites'
        : section.kind === 'recent' ? 'Recent'
          : section.kind === 'trash' ? 'Trash'
            : section.folderId
              ? (folders.find((f) => f.id === section.folderId)?.name ?? 'Folder')
              : (collections.find((c) => c.id === section.id)?.name ?? 'Collection');

  const navItem = (s: LibrarySection, icon: IconName, label: string, count: number, extra?: Partial<React.HTMLAttributes<HTMLButtonElement>>) => (
    <button className={`nav-item${sameSection(section, s) ? ' active' : ''}`} aria-current={sameSection(section, s) ? 'page' : undefined} onClick={() => A.setLibrary({ section: s })} {...extra}>
      <Icon name={icon} />
      <span className="nav-label">{label}</span>
      <span className="count">{count}</span>
    </button>
  );

  const emptyText =
    lib.query ? `No notebook titles match “${lib.query}”.`
      : section.kind === 'favorites' ? 'Star a notebook to keep it here.'
        : section.kind === 'recent' ? 'Notebooks you open will appear here.'
          : section.kind === 'trash' ? 'Trash is empty. Deleted notebooks stay here until you remove them permanently.'
            : section.kind === 'collection' ? (section.folderId ? 'This folder is empty. Drag notebooks here, or create a notebook or folder inside it.' : 'This collection is empty. Create a notebook or folder here, or drag notebooks onto it.')
              : 'No notebooks yet. Create your first one.';

  return (
    <div className="library">
      <aside className="sidebar library-sidebar" aria-label="Library sections">
        <div className="brand">
          <span className="brand-icon"><Icon name="notebook" size={18} /></span>
          <span className="brand-text">
            <strong>Notebook</strong>
            <small>AMT Technologies · prototype</small>
          </span>
        </div>
        {tabs > 0 && (
          <button className="btn workspace-btn" onClick={A.showEditor}>
            <Icon name="split" /> Return to workspace <span className="count">{tabs}</span>
          </button>
        )}
        <nav className="nav">
          {navItem({ kind: 'all' }, 'books', 'Documents', live.length)}
          {navItem({ kind: 'favorites' }, 'star', 'Favourites', live.filter((n) => n.favorite).length)}
          {navItem({ kind: 'recent' }, 'clock', 'Recent', Math.min(12, live.filter((n) => n.lastOpenedAt).length))}
          <div className="nav-heading">
            <span>Collections</span>
            <button
              className="btn icon flat"
              aria-label="New collection"
              title="New collection"
              onClick={async () => {
                const n = await promptText('New collection', 'Name', '', 'Create');
                if (n) {
                  const c = A.createCollection(n, COVER_COLORS[collections.length % COVER_COLORS.length].id);
                  A.setLibrary({ section: { kind: 'collection', id: c.id } });
                }
              }}
            >
              <Icon name="folderPlus" />
            </button>
          </div>
          {collections.length === 0 && <div className="nav-empty">No collections yet.</div>}
          {collections.map((c) => (
            <div
              key={c.id}
              className={`nav-collection${drag?.target?.kind === 'into' && drag.target.key === `loc:${c.id}:` ? (drag.target.valid ? ' drop-over' : ' drop-invalid') : ''}`}
              data-lib-loc={`${c.id}:`}
            >
              {navItem({ kind: 'collection', id: c.id }, 'folder', c.name, live.filter((n) => n.collectionId === c.id).length, {
                onContextMenu: (e) => {
                  e.preventDefault();
                  openMenu(e.clientX, e.clientY, collectionMenu(c.id, c.name));
                },
              })}
              <span className={`collection-dot cover-${c.color}`} />
              <button className="btn icon flat nav-more" aria-label={`Options for ${c.name}`} onClick={(e) => openMenuAt(e.currentTarget, collectionMenu(c.id, c.name))}>
                <Icon name="more" size={14} />
              </button>
            </div>
          ))}
          <div className="nav-sep" />
          {navItem({ kind: 'trash' }, 'trash', 'Trash', trashed.length)}
        </nav>
        <div className="sidebar-foot">
          <SaveIndicator />
        </div>
      </aside>

      <main className="library-main">
        <header className="library-header">
          <h1>
            {title} <span className="count">{list.length + folderList.length}</span>
          </h1>
          <div className="library-tools">
            <div className="searchbox">
              <Icon name="search" />
              <input type="search" placeholder="Search titles and content" aria-label="Search notebooks" value={lib.query} onChange={(e) => A.setLibrary({ query: e.target.value })} />
            </div>
            {section.kind === 'trash' ? (
              <button
                className="btn danger"
                disabled={!trashed.length}
                onClick={async () => {
                  if (await confirmDialog('Empty Trash?', `${trashed.length} notebook(s) will be deleted permanently.`, 'Empty Trash', true)) A.emptyTrash();
                }}
              >
                <Icon name="trash" /> Empty Trash
              </button>
            ) : (
              <>
                <button className="btn primary" onClick={() => setCreating(true)}>
                  <Icon name="plus" /> New notebook
                </button>
                <button className="btn" onClick={() => requestNewFolder(loc)} title={loc ? 'New folder here' : 'New folder (choose where)'}>
                  <Icon name="folderPlus" /> New folder
                </button>
              </>
            )}
            <button
              className="btn"
              title="Import a PDF or a notebook backup"
              onClick={(e) =>
                openMenuAt(e.currentTarget, [
                  {
                    label: 'Import PDF…',
                    icon: 'file',
                    onSelect: () => A.choosePdfFile(loc?.collectionId ?? null, loc?.folderId ?? null),
                  },
                  { label: 'Restore notebook backup (.json)…', icon: 'restore', onSelect: A.chooseImportFile },
                ])
              }
            >
              <Icon name="import" /> Import <Icon name="chevronDown" size={10} />
            </button>
            <button className="btn" onClick={() => A.exportNotebooks()} title="Download a backup of all notebooks">
              <Icon name="export" /> Back up all
            </button>
            <div className="seg" role="radiogroup" aria-label="View">
              <button role="radio" aria-checked={lib.layout === 'grid'} className="btn icon" aria-label="Grid view" onClick={() => A.setLibrary({ layout: 'grid' })}>
                <Icon name="grid" />
              </button>
              <button role="radio" aria-checked={lib.layout === 'list'} className="btn icon" aria-label="List view" onClick={() => A.setLibrary({ layout: 'list' })}>
                <Icon name="list" />
              </button>
            </div>
            <label className="sort">
              <Icon name="sort" />
              <span className="sr-only">Sort by</span>
              <select value={sort} onChange={(e) => A.setLibrary({ sort: e.target.value as SortKey })} disabled={section.kind === 'recent' || section.kind === 'trash'}>
                {SORTS.filter((s) => s.id !== 'custom' || loc).map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
            </label>
          </div>
        </header>

        <div className="library-content">
          {loc && <Breadcrumbs collectionId={loc.collectionId} folderId={loc.folderId} />}
          {query && loc && <p className="muted small search-scope">Showing matches in {A.locationName(loc)} and the folders inside it.</p>}
          {list.length === 0 && folderList.length === 0 ? (
            <div className="empty-state">
              <Icon name={section.kind === 'trash' ? 'trash' : loc ? 'folder' : 'notebook'} size={32} />
              <p>{emptyText}</p>
              {section.kind !== 'trash' && !lib.query && (
                <button className="btn primary" onClick={() => setCreating(true)}>
                  <Icon name="plus" /> New notebook
                </button>
              )}
            </div>
          ) : lib.layout === 'grid' ? (
            <ul className="gallery">
              {folderList.map((f) => (
                <FolderCard key={f.id} f={f} />
              ))}
              {list.map((nb, i) => (
                <NotebookCard key={nb.id} nb={nb} layout="grid" index={canReorder ? i : undefined} insertBefore={insertAt === i} insertAfter={insertAt === list.length && i === list.length - 1} showPath={!!query || !loc} />
              ))}
            </ul>
          ) : (
            <table className="nb-table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>{loc && !query ? 'Type' : 'Location'}</th>
                  <th>Contents</th>
                  <th>{section.kind === 'trash' ? 'Deleted' : 'Modified'}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {folderList.map((f) => (
                  <FolderRow key={f.id} f={f} />
                ))}
                {list.map((nb, i) => (
                  <NotebookCard key={nb.id} nb={nb} layout="list" index={canReorder ? i : undefined} insertBefore={insertAt === i} insertAfter={insertAt === list.length && i === list.length - 1} showPath={!!query || !loc} />
                ))}
              </tbody>
            </table>
          )}
          {contentHits.length > 0 && (
            <section className="content-hits">
              <h2>Inside notebooks</h2>
              <SearchResults hits={contentHits} activeIndex={-1} onPick={A.goToSearchHit} />
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
