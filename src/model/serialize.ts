/**
 * Backup / exchange format (documented in docs/FORMAT.md).
 *
 * {
 *   "format": "amt-notebook-backup",
 *   "version": 1,
 *   "exportedAt": "<ISO date>",
 *   "notebooks": Notebook[],
 *   "collections": Collection[]
 * }
 */
import { newId } from './ids';
import { validateTable } from './table';
import type { Collection, Notebook, Page } from './types';

export const BACKUP_FORMAT = 'amt-notebook-backup';
export const BACKUP_VERSION = 1;

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  notebooks: Notebook[];
  collections: Collection[];
}

export function createBackup(notebooks: Notebook[], collections: Collection[]): Backup {
  const used = new Set(notebooks.map((n) => n.collectionId).filter(Boolean));
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    notebooks,
    collections: collections.filter((c) => used.has(c.id) || notebooks.length !== 1),
  };
}

export const serializeBackup = (b: Backup) => JSON.stringify(b);

export class ImportError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function checkPage(p: unknown, where: string): Page {
  if (!isObj(p) || typeof p.id !== 'string') throw new ImportError(`${where}: page is missing an id`);
  if (!Array.isArray(p.objects) || !Array.isArray(p.strokes)) throw new ImportError(`${where}: page content is malformed`);
  for (const o of p.objects as unknown[]) {
    if (!isObj(o) || (o.type !== 'table' && o.type !== 'text')) throw new ImportError(`${where}: unknown page object`);
    if (o.type === 'table') {
      const err = validateTable(o as never);
      if (err) throw new ImportError(`${where}: invalid table (${err})`);
    }
  }
  for (const s of p.strokes as unknown[]) {
    if (!isObj(s) || !Array.isArray(s.points) || s.points.length % 3 !== 0) throw new ImportError(`${where}: invalid ink stroke`);
  }
  return p as unknown as Page;
}

function checkNotebook(n: unknown, i: number): Notebook {
  const where = `Notebook ${i + 1}`;
  if (!isObj(n) || typeof n.id !== 'string' || typeof n.title !== 'string') throw new ImportError(`${where}: missing id or title`);
  if (!Array.isArray(n.pages) || n.pages.length === 0) throw new ImportError(`${where}: has no pages`);
  if (!isObj(n.pageSize) || typeof n.pageSize.width !== 'number') throw new ImportError(`${where}: missing page size`);
  n.pages.forEach((p, j) => checkPage(p, `${where}, page ${j + 1}`));
  return n as unknown as Notebook;
}

/** Upgrade older versions here when the format changes. */
function migrate(data: Record<string, unknown>): Record<string, unknown> {
  const v = Number(data.version);
  if (v > BACKUP_VERSION) throw new ImportError(`This backup was made by a newer version (format ${v}).`);
  return data;
}

export function parseBackup(text: string): Backup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ImportError('The file is not valid JSON.');
  }
  if (!isObj(raw) || raw.format !== BACKUP_FORMAT) throw new ImportError('This is not a Notebook backup file.');
  const data = migrate(raw);
  if (!Array.isArray(data.notebooks)) throw new ImportError('The backup contains no notebooks.');
  const notebooks = data.notebooks.map(checkNotebook);
  const collections = (Array.isArray(data.collections) ? data.collections : []).filter(
    (c): c is Collection => isObj(c) && typeof c.id === 'string' && typeof c.name === 'string',
  );
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: String(data.exportedAt ?? ''), notebooks, collections };
}

/**
 * Prepare imported notebooks for insertion. Notebooks whose id already exists
 * are imported as copies with fresh ids so nothing is overwritten.
 */
export function prepareImport(
  backup: Backup,
  existingNotebookIds: Set<string>,
  existingCollections: Collection[],
): { notebooks: Notebook[]; collections: Collection[] } {
  const collectionMap = new Map<string, string>();
  const newCollections: Collection[] = [];
  for (const c of backup.collections) {
    const same = existingCollections.find((e) => e.id === c.id || e.name.toLowerCase() === c.name.toLowerCase());
    if (same) collectionMap.set(c.id, same.id);
    else {
      newCollections.push(c);
      collectionMap.set(c.id, c.id);
    }
  }
  const notebooks = backup.notebooks.map((n) => {
    const copy = existingNotebookIds.has(n.id);
    return {
      ...n,
      id: copy ? newId('nb') : n.id,
      title: copy ? `${n.title} (imported)` : n.title,
      collectionId: n.collectionId ? collectionMap.get(n.collectionId) ?? null : null,
      deletedAt: null,
      favorite: !!n.favorite,
      lastOpenedAt: n.lastOpenedAt ?? null,
      pages: copy ? n.pages.map((p) => ({ ...p, id: newId('pg') })) : n.pages,
    };
  });
  return { notebooks, collections: newCollections };
}
