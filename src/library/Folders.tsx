/** Folder cards/rows, breadcrumbs, drag preview and the location picker dialog. */
import { useMemo, useState, useSyncExternalStore } from 'react';
import * as F from '../model/folders';
import type { Folder } from '../model/types';
import * as A from '../state/actions';
import { getState, useApp } from '../state/store';
import { confirmDialog, Dialog, promptText } from '../ui/dialogs';
import { Icon } from '../ui/Icon';
import { longPress, openMenu, openMenuAt, type MenuItem } from '../ui/menu';
import { beginLibDrag, libDragJustEnded, useLibDrag } from './libDnd';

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

export function LocationPicker({ title, okLabel, initial, withName, excludeFolder, onDone, onClose }: PickerProps) {
  const collections = useApp((s) => s.collections);
  const folders = useApp((s) => s.folders);
  const [loc, setLoc] = useState<F.Location | null>(initial ?? (collections[0] ? { collectionId: collections[0].id, folderId: null } : null));
  const [name, setName] = useState('');
  const blocked = useMemo(() => (excludeFolder ? F.subtreeIds(folders, excludeFolder) : new Set<string>()), [folders, excludeFolder]);

  const key = (l: F.Location) => `${l.collectionId}:${l.folderId ?? ''}`;
  const row = (l: F.Location, label: string, depth: number, isFolder: boolean, disabled = false) => (
    <label key={key(l)} className={`picker-row${disabled ? ' disabled' : ''}`} style={{ paddingLeft: 8 + depth * 18 }}>
      <input type="radio" name="loc" disabled={disabled} checked={!!loc && key(loc) === key(l)} onChange={() => setLoc(l)} />
      <Icon name={isFolder ? 'folder' : 'books'} size={14} />
      <span>{label}</span>
    </label>
  );
  const renderFolders = (collectionId: string, parentId: string | null, depth: number): JSX.Element[] =>
    F.childFolders(folders, { collectionId, folderId: parentId }).flatMap((f) => [
      row({ collectionId, folderId: f.id }, f.name, depth, true, blocked.has(f.id)),
      ...(blocked.has(f.id) ? [] : renderFolders(collectionId, f.id, depth + 1)),
    ]);

  const canOk = !!loc && (!withName || name.trim().length > 0);
  return (
    <Dialog
      title={title}
      onClose={onClose}
      width={420}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!canOk} onClick={() => loc && onDone(loc, name)}>{okLabel}</button>
        </>
      }
    >
      {withName && (
        <label className="field">
          <span>Folder name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && canOk && loc && onDone(loc, name)} />
        </label>
      )}
      <div className="field">
        <span>Location</span>
        {collections.length === 0 ? (
          <p className="muted small">Create a collection first (the folder icon next to “Collections” in the sidebar). Folders live inside collections.</p>
        ) : (
          <div className="picker" role="radiogroup" aria-label="Location">
            {collections.flatMap((c) => [row({ collectionId: c.id, folderId: null }, c.name, 0, false), ...renderFolders(c.id, null, 1)])}
          </div>
        )}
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
          A.notify(`Created folder “${f.name}” in ${A.locationName(loc)}`);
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
      initial={{ collectionId: f.collectionId, folderId: f.parentId }}
      excludeFolder={f.id}
      onClose={close}
      onDone={(loc) => {
        if (A.moveFolder(f.id, loc)) close();
      }}
    />
  );
}

/* ---------------------------------------------------- folder menu, card, row */

export function folderMenu(f: Folder): MenuItem[] {
  return [
    { label: 'Open', icon: 'folder', onSelect: () => A.setLibrary({ section: { kind: 'collection', id: f.collectionId, folderId: f.id } }) },
    {
      label: 'Rename folder…',
      onSelect: async () => {
        const n = await promptText('Rename folder', 'Name', f.name, 'Rename');
        if (n) A.renameFolder(f.id, n);
      },
    },
    { label: 'Move folder…', icon: 'folder', onSelect: () => requestMoveFolder(f.id) },
    'separator',
    {
      label: 'Delete folder…',
      icon: 'trash',
      danger: true,
      onSelect: async () => {
        const s = getState();
        const nbs = Object.values(s.notebooks).filter((n) => n.folderId === f.id).length;
        const subs = s.folders.filter((x) => x.parentId === f.id).length;
        const dest = A.locationName({ collectionId: f.collectionId, folderId: f.parentId });
        const ok = await confirmDialog(
          'Delete folder?',
          `“${f.name}” will be removed. Nothing inside it is deleted: its ${nbs} notebook(s) and ${subs} folder(s) (with everything in them) move to ${dest}.`,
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

export function FolderCard({ f }: { f: Folder }) {
  useApp((s) => s.notebooks); // live counts
  const col = useApp((s) => s.collections.find((c) => c.id === f.collectionId));
  const { over, invalid, dragging } = useFolderDrop(f);
  const lp = longPress((x, y) => openMenu(x, y, folderMenu(f)));
  const open = () => !libDragJustEnded() && A.setLibrary({ section: { kind: 'collection', id: f.collectionId, folderId: f.id } });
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
          <div className="nb-title" title={f.name}>{f.name}</div>
          <div className="nb-date">{folderCounts(f)}</div>
        </div>
        <button className="btn icon flat" aria-label={`Options for folder ${f.name}`} onClick={(e) => openMenuAt(e.currentTarget, folderMenu(f))}>
          <Icon name="more" />
        </button>
      </div>
    </li>
  );
}

export function FolderRow({ f }: { f: Folder }) {
  useApp((s) => s.notebooks);
  const { over, invalid, dragging } = useFolderDrop(f);
  const lp = longPress((x, y) => openMenu(x, y, folderMenu(f)));
  const open = () => !libDragJustEnded() && A.setLibrary({ section: { kind: 'collection', id: f.collectionId, folderId: f.id } });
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
      <td className="muted">Folder</td>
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

export function Breadcrumbs({ collectionId, folderId }: { collectionId: string; folderId: string | null }) {
  const collection = useApp((s) => s.collections.find((c) => c.id === collectionId));
  const folders = useApp((s) => s.folders);
  const drag = useLibDrag();
  const path = F.folderPath(folders, folderId);
  const crumbs: { label: string; loc: F.Location }[] = [
    { label: collection?.name ?? 'Collection', loc: { collectionId, folderId: null } },
    ...path.map((f) => ({ label: f.name, loc: { collectionId, folderId: f.id } })),
  ];
  const parent = crumbs.length > 1 ? crumbs[crumbs.length - 2].loc : null;
  return (
    <nav className="breadcrumbs" aria-label="Folder path">
      <button
        className="btn icon flat"
        aria-label="Up to parent folder"
        title="Up to parent folder"
        disabled={!parent}
        onClick={() => parent && A.setLibrary({ section: { kind: 'collection', id: parent.collectionId, folderId: parent.folderId } })}
      >
        <Icon name="arrowUp" />
      </button>
      <span className="crumb-root">Collections</span>
      {crumbs.map((c, i) => {
        const key = `${c.loc.collectionId}:${c.loc.folderId ?? ''}`;
        const t = drag?.target;
        const over = t?.kind === 'into' && t.key === `loc:${key}`;
        const last = i === crumbs.length - 1;
        return (
          <span key={key} className="crumb-wrap">
            <span className="crumb-sep" aria-hidden="true">/</span>
            <button
              className={`crumb${last ? ' current' : ''}${over ? (t?.kind === 'into' && !t.valid ? ' drop-invalid' : ' drop-over') : ''}`}
              data-lib-loc={key}
              aria-current={last ? 'page' : undefined}
              onClick={() => A.setLibrary({ section: { kind: 'collection', id: c.loc.collectionId, folderId: c.loc.folderId } })}
            >
              {c.label}
            </button>
          </span>
        );
      })}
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
        ? `Move to ${A.locationName(t.loc)}`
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
