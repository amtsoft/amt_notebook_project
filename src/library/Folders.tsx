/** Folder cards/rows, breadcrumbs, drag preview and the location picker dialog. */
import { useMemo, useState, useSyncExternalStore } from 'react';
import * as F from '../model/folders';
import type { Folder } from '../model/types';
import * as A from '../state/actions';
import { getState, useApp, type LibrarySection } from '../state/store';
import { confirmDialog, Dialog, promptText } from '../ui/dialogs';
import { Icon, type IconName } from '../ui/Icon';
import { longPress, openMenu, openMenuAt, type MenuItem } from '../ui/menu';
import { beginLibDrag, FOLDERS_ROOT_KEY, libDragJustEnded, useLibDrag } from './libDnd';

/* ---------------------------------------------------- location picker */

interface PickerProps {
  title: string;
  okLabel: string;
  initial: F.Location | null;
  /** Ask for a name too (New folder). */
  withName?: boolean;
  /** Folder being moved: it and its subfolders cannot be chosen. */
  excludeFolder?: string;
  onDone: (loc: F.Location, name: string) => void;
  onClose: () => void;
}

/**
 * Choose a location: "No collection" (the library's top level) and every
 * collection, each with its folder tree. Folders without a collection are
 * listed under "No collection".
 */
export function LocationPicker({ title, okLabel, initial, withName, excludeFolder, onDone, onClose }: PickerProps) {
  const collections = useApp((s) => s.collections);
  const folders = useApp((s) => s.folders);
  const [loc, setLoc] = useState<F.Location>(initial ?? F.ROOT);
  const [name, setName] = useState('');
  const blocked = useMemo(() => (excludeFolder ? F.subtreeIds(folders, excludeFolder) : new Set<string>()), [folders, excludeFolder]);

  const row = (l: F.Location, label: string, depth: number, icon: IconName, disabled = false) => (
    <label key={F.locationKey(l)} className={`picker-row${disabled ? ' disabled' : ''}`} style={{ paddingLeft: 8 + depth * 18 }}>
      <input type="radio" name="loc" aria-label={label} disabled={disabled} checked={F.sameLocation(loc, l)} onChange={() => setLoc(l)} />
      <Icon name={icon} size={14} />
      <span>{label}</span>
    </label>
  );
  const renderFolders = (collectionId: string | null, parentId: string | null, depth: number): JSX.Element[] =>
    F.childFolders(folders, { collectionId, folderId: parentId }).flatMap((f) => [
      row({ collectionId: f.collectionId ?? null, folderId: f.id }, f.name, depth, 'folder', blocked.has(f.id)),
      ...(blocked.has(f.id) ? [] : renderFolders(f.collectionId ?? null, f.id, depth + 1)),
    ]);

  const canOk = !withName || name.trim().length > 0;
  return (
    <Dialog
      title={title}
      onClose={onClose}
      width={420}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!canOk} onClick={() => onDone(loc, name)}>{okLabel}</button>
        </>
      }
    >
      {withName && (
        <label className="field">
          <span>Folder name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && canOk && onDone(loc, name)} />
        </label>
      )}
      <div className="field">
        <span>Location</span>
        <div className="picker" role="radiogroup" aria-label="Location">
          {row(F.ROOT, 'No collection', 0, 'books')}
          {renderFolders(null, null, 1)}
          {collections.flatMap((c) => [row({ collectionId: c.id, folderId: null }, c.name, 0, 'books'), ...renderFolders(c.id, null, 1)])}
        </div>
        <p className="muted small">Folders inside another folder are in the same collection as that folder.</p>
      </div>
    </Dialog>
  );
}

/* ---------------------------------------------------- dialogs host */

type Pending =
  | { kind: 'new-folder'; at: F.Location | null }
  | { kind: 'move-notebook'; id: string }
  | { kind: 'move-folder'; id: string };

let pending: Pending | null = null;
const subs = new Set<() => void>();
const set = (p: Pending | null) => {
  pending = p;
  subs.forEach((s) => s());
};
export const requestNewFolder = (at: F.Location | null) => set({ kind: 'new-folder', at });
export const requestMoveNotebook = (id: string) => set({ kind: 'move-notebook', id });
export const requestMoveFolder = (id: string) => set({ kind: 'move-folder', id });

export function FolderDialogs() {
  const p = useSyncExternalStore((cb) => (subs.add(cb), () => subs.delete(cb)), () => pending);
  if (!p) return null;
  const close = () => set(null);
  const s = getState();
  if (p.kind === 'new-folder') {
    return (
      <LocationPicker
        title="New folder"
        okLabel="Create folder"
        initial={p.at}
        withName
        onClose={close}
        onDone={(loc, name) => {
          close();
          const f = A.createFolder(name, loc);
          A.notify(`Created folder “${f.name}”${loc.folderId || loc.collectionId ? ` in ${A.locationName(loc)}` : ''}`);
        }}
      />
    );
  }
  if (p.kind === 'move-notebook') {
    const nb = s.notebooks[p.id];
    if (!nb) return null;
    return (
      <LocationPicker
        title={`Move “${nb.title}”`}
        okLabel="Move here"
        initial={F.notebookLocation(nb)}
        onClose={close}
        onDone={(loc) => {
          close();
          A.moveNotebookTo(p.id, loc);
        }}
      />
    );
  }
  const f = s.folders.find((x) => x.id === p.id);
  if (!f) return null;
  return (
    <LocationPicker
      title={`Move folder “${f.name}”`}
      okLabel="Move here"
      initial={{ collectionId: f.collectionId ?? null, folderId: f.parentId }}
      excludeFolder={f.id}
      onClose={close}
      onDone={(loc) => {
        if (A.moveFolder(f.id, loc)) close();
      }}
    />
  );
}

/* ---------------------------------------------------- folder menu, card, row */

/**
 * Open a folder. Inside a collection view it stays in that collection's view
 * (breadcrumbs start at the collection); elsewhere it opens in Folders.
 */
export function openFolder(f: Folder) {
  const sec = getState().library.section;
  const section: LibrarySection = sec.kind === 'collection' && sec.id === f.collectionId ? { kind: 'collection', id: sec.id, folderId: f.id } : { kind: 'folders', folderId: f.id };
  A.setLibrary({ section, query: '' });
}

/** Where a folder sits, for flat lists: "University / Week 1", "Folders" or "No collection". */
export function folderLocationLabel(f: Folder): string {
  if (f.parentId) return A.locationName({ collectionId: f.collectionId ?? null, folderId: f.parentId });
  return f.collectionId ? A.locationName({ collectionId: f.collectionId, folderId: null }) : 'Folders · no collection';
}

export function folderMenu(f: Folder): MenuItem[] {
  const s = getState();
  const parent = f.parentId ? s.folders.find((x) => x.id === f.parentId) : undefined;
  const collectionItem: MenuItem = parent
    ? { label: `Collection: same as “${parent.name}”`, icon: 'books', disabled: true }
    : {
        label: 'Collection',
        icon: 'books',
        submenu: [
          { label: 'No collection', checked: !f.collectionId, onSelect: () => A.setFolderCollection(f.id, null) },
          ...s.collections.map((c) => ({ label: c.name, checked: f.collectionId === c.id, onSelect: () => A.setFolderCollection(f.id, c.id) })),
          'separator' as const,
          {
            label: 'New collection…',
            icon: 'folderPlus' as IconName,
            onSelect: async () => {
              const n = await promptText('New collection', 'Name', '', 'Create');
              if (n) A.setFolderCollection(f.id, A.createCollection(n).id);
            },
          },
        ],
      };
  return [
    { label: 'Open', icon: 'folder', onSelect: () => openFolder(f) },
    {
      label: 'Rename folder…',
      onSelect: async () => {
        const n = await promptText('Rename folder', 'Name', f.name, 'Rename');
        if (n) A.renameFolder(f.id, n);
      },
    },
    { label: 'Move folder…', icon: 'folder', onSelect: () => requestMoveFolder(f.id) },
    collectionItem,
    'separator',
    {
      label: 'Delete folder…',
      icon: 'trash',
      danger: true,
      onSelect: async () => {
        const st = getState();
        const nbs = Object.values(st.notebooks).filter((n) => n.folderId === f.id).length;
        const subCount = st.folders.filter((x) => x.parentId === f.id).length;
        const dest = f.parentId || f.collectionId ? A.locationName({ collectionId: f.collectionId ?? null, folderId: f.parentId }) : 'the top level';
        const ok = await confirmDialog(
          'Delete folder?',
          `“${f.name}” will be removed. Nothing inside it is deleted: its ${nbs} notebook(s) and ${subCount} folder(s) (with everything in them) move to ${dest}.`,
          'Delete folder',
          true,
        );
        if (ok) A.deleteFolder(f.id);
      },
    },
  ];
}

function folderCounts(f: Folder) {
  const s = getState();
  const nbs = Object.values(s.notebooks).filter((n) => !n.deletedAt && n.folderId === f.id).length;
  const sub = s.folders.filter((x) => x.parentId === f.id).length;
  return [nbs ? `${nbs} notebook${nbs === 1 ? '' : 's'}` : '', sub ? `${sub} folder${sub === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ') || 'Empty';
}

function useFolderDrop(f: Folder) {
  const drag = useLibDrag();
  const t = drag?.target;
  const over = t?.kind === 'into' && t.key === `folder:${f.id}`;
  return { over, invalid: over && t?.kind === 'into' && !t.valid, dragging: drag?.payload.kind === 'folder' && drag.payload.id === f.id };
}

interface FolderItemProps {
  f: Folder;
  /** Show where the folder is (flat lists such as Documents and search results). */
  showPath?: boolean;
}

export function FolderCard({ f, showPath }: FolderItemProps) {
  useApp((s) => s.notebooks); // live counts
  useApp((s) => s.folders);
  const col = useApp((s) => s.collections.find((c) => c.id === f.collectionId));
  const { over, invalid, dragging } = useFolderDrop(f);
  const lp = longPress((x, y) => openMenu(x, y, folderMenu(f)));
  const open = () => !libDragJustEnded() && openFolder(f);
  const where = showPath ? folderLocationLabel(f) : null;
  return (
    <li
      className={`folder-card cover-${col?.color ?? 'lavender'}${over ? (invalid ? ' drop-invalid' : ' drop-over') : ''}${dragging ? ' dragging' : ''}`}
      data-lib-folder={f.id}
      onPointerDown={(e) => {
        lp.onPointerDown(e);
        beginLibDrag(e, { kind: 'folder', id: f.id, label: f.name });
      }}
      onPointerMove={lp.onPointerMove}
      onPointerUp={lp.onPointerUp}
      onPointerCancel={lp.onPointerCancel}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(e.clientX, e.clientY, folderMenu(f));
      }}
    >
      <button className="folder-open" onClick={open} aria-label={`Open folder ${f.name}`}>
        <span className="folder-shape" aria-hidden="true">
          <span className="folder-tab" />
          <span className="folder-body">
            <Icon name="folder" size={22} />
          </span>
        </span>
      </button>
      <div className="nb-meta">
        <div className="nb-meta-text">
          <div className="nb-title" title={f.name}>
            <span className="kind-tag">Folder</span> {f.name}
          </div>
          <div className="nb-date">
            {folderCounts(f)}
            {where && <span className={`badge cover-${col?.color ?? 'lavender'}`} title={where}>{where}</span>}
          </div>
        </div>
        <button className="btn icon flat" aria-label={`Options for folder ${f.name}`} onClick={(e) => openMenuAt(e.currentTarget, folderMenu(f))}>
          <Icon name="more" />
        </button>
      </div>
    </li>
  );
}

export function FolderRow({ f, showPath }: FolderItemProps) {
  useApp((s) => s.notebooks);
  useApp((s) => s.folders);
  const { over, invalid, dragging } = useFolderDrop(f);
  const lp = longPress((x, y) => openMenu(x, y, folderMenu(f)));
  const open = () => !libDragJustEnded() && openFolder(f);
  return (
    <tr
      className={`nb-row folder-row${over ? (invalid ? ' drop-invalid' : ' drop-over') : ''}${dragging ? ' dragging' : ''}`}
      data-lib-folder={f.id}
      onPointerDown={(e) => {
        lp.onPointerDown(e);
        beginLibDrag(e, { kind: 'folder', id: f.id, label: f.name });
      }}
      onPointerMove={lp.onPointerMove}
      onPointerUp={lp.onPointerUp}
      onPointerCancel={lp.onPointerCancel}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(e.clientX, e.clientY, folderMenu(f));
      }}
    >
      <td>
        <button className="row-open" onClick={open} aria-label={`Open folder ${f.name}`}>
          <span className="row-folder-icon"><Icon name="folder" size={18} /></span>
          <span className="row-title">{f.name}</span>
        </button>
      </td>
      <td className="muted">{showPath ? `Folder · ${folderLocationLabel(f)}` : 'Folder'}</td>
      <td className="muted">{folderCounts(f)}</td>
      <td className="muted">—</td>
      <td className="row-actions">
        <div className="row-actions-inner">
          <button className="btn icon flat" aria-label={`Options for folder ${f.name}`} onClick={(e) => openMenuAt(e.currentTarget, folderMenu(f))}>
            <Icon name="more" />
          </button>
        </div>
      </td>
    </tr>
  );
}

/* ---------------------------------------------------- breadcrumbs */

interface CrumbsProps {
  /** Which view the path starts from. */
  root: { kind: 'collection'; collectionId: string } | { kind: 'folders' };
  folderId: string | null;
}

/** "Collections / University / Week 1" or "Folders / Week 1", with an Up button. Every crumb is a drop target. */
export function Breadcrumbs({ root, folderId }: CrumbsProps) {
  const collections = useApp((s) => s.collections);
  const folders = useApp((s) => s.folders);
  const drag = useLibDrag();
  const path = F.folderPath(folders, folderId);
  type Crumb = { label: string; section: LibrarySection; dropKey: string };
  const crumbs: Crumb[] =
    root.kind === 'collection'
      ? [
          { label: collections.find((c) => c.id === root.collectionId)?.name ?? 'Collection', section: { kind: 'collection', id: root.collectionId, folderId: null }, dropKey: F.locationKey({ collectionId: root.collectionId, folderId: null }) },
          ...path.map((f) => ({ label: f.name, section: { kind: 'collection', id: root.collectionId, folderId: f.id } as LibrarySection, dropKey: F.locationKey({ collectionId: f.collectionId ?? null, folderId: f.id }) })),
        ]
      : [
          { label: 'Folders', section: { kind: 'folders', folderId: null }, dropKey: FOLDERS_ROOT_KEY },
          ...path.map((f) => ({ label: f.name, section: { kind: 'folders', folderId: f.id } as LibrarySection, dropKey: F.locationKey({ collectionId: f.collectionId ?? null, folderId: f.id }) })),
        ];
  const parent = crumbs.length > 1 ? crumbs[crumbs.length - 2] : null;
  const current = path[path.length - 1];
  const col = root.kind === 'folders' && current?.collectionId ? collections.find((c) => c.id === current.collectionId) : undefined;
  return (
    <nav className="breadcrumbs" aria-label="Folder path">
      <button
        className="btn icon flat"
        aria-label="Up to parent folder"
        title="Up to parent folder"
        disabled={!parent}
        onClick={() => parent && A.setLibrary({ section: parent.section })}
      >
        <Icon name="arrowUp" />
      </button>
      {root.kind === 'collection' && <span className="crumb-root">Collections</span>}
      {crumbs.map((c, i) => {
        const t = drag?.target;
        const over = t?.kind === 'into' && t.key === `loc:${c.dropKey}`;
        const last = i === crumbs.length - 1;
        return (
          <span key={c.dropKey} className="crumb-wrap">
            {(i > 0 || root.kind === 'collection') && <span className="crumb-sep" aria-hidden="true">/</span>}
            <button
              className={`crumb${last ? ' current' : ''}${over ? (t?.kind === 'into' && !t.valid ? ' drop-invalid' : ' drop-over') : ''}`}
              data-lib-loc={c.dropKey}
              aria-current={last ? 'page' : undefined}
              onClick={() => A.setLibrary({ section: c.section })}
            >
              {c.label}
            </button>
          </span>
        );
      })}
      {col && <span className={`badge cover-${col.color} crumb-collection`} title="This folder's collection">{col.name}</span>}
    </nav>
  );
}

/* ---------------------------------------------------- drag preview */

export function LibDragLayer() {
  const d = useLibDrag();
  if (!d) return null;
  const t = d.target;
  const hint = !t
    ? 'Drop on a folder, a breadcrumb or between notebooks'
    : t.kind === 'into'
      ? t.valid
        ? t.label ?? `Move to ${A.locationName(t.loc)}`
        : (t.reason ?? 'Cannot move here')
      : 'Place here (custom order)';
  return (
    <div className="drag-ghost" style={{ transform: `translate(${d.x + 14}px, ${d.y + 10}px)` }} aria-hidden="true">
      <Icon name={d.payload.kind === 'folder' ? 'folder' : 'notebook'} />
      <span className="drag-ghost-title">{d.payload.label}</span>
      <span className="drag-ghost-hint">{hint}</span>
    </div>
  );
}
