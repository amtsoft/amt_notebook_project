/**
 * Backup / exchange format (documented in docs/FORMAT.md).
 *
 * {
 *   "format": "amt-notebook-backup",
 *   "version": 2,
 *   "exportedAt": "<ISO date>",
 *   "notebooks": Notebook[],
 *   "collections": Collection[],
 *   "pdfs": BackupPdf[]          // v2; original PDF files, base64-encoded
 * }
 *
 * Version 1 backups (no "pdfs") are still accepted.
 */
import { newId } from './ids';
import { validateTable } from './table';
import type { Collection, Notebook, Page, PdfFileRecord } from './types';
import { arrayBufferToBase64, base64ToArrayBuffer, looksLikePdf } from './bytes';

export const BACKUP_FORMAT = 'amt-notebook-backup';
export const BACKUP_VERSION = 2;

export interface BackupPdf {
  id: string;
  name: string;
  size: number;
  pageCount: number;
  createdAt: number;
  /** Base64 of the original file bytes. */
  data: string;
}

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  notebooks: Notebook[];
  collections: Collection[];
  pdfs: BackupPdf[];
}

/** PDF ids referenced by page backgrounds in these notebooks. */
export function referencedPdfIds(notebooks: Notebook[]): Set<string> {
  const ids = new Set<string>();
  for (const n of notebooks) {
    if (n.source?.kind === 'pdf') ids.add(n.source.pdfId);
    for (const p of n.pages) if (p.background?.kind === 'pdf') ids.add(p.background.pdfId);
  }
  return ids;
}

export function createBackup(notebooks: Notebook[], collections: Collection[], pdfs: PdfFileRecord[] = []): Backup {
  const used = new Set(notebooks.map((n) => n.collectionId).filter(Boolean));
  const needed = referencedPdfIds(notebooks);
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    notebooks,
    collections: collections.filter((c) => used.has(c.id) || notebooks.length !== 1),
    pdfs: pdfs
      .filter((p) => needed.has(p.id))
      .map((p) => ({ id: p.id, name: p.name, size: p.size, pageCount: p.pageCount, createdAt: p.createdAt, data: arrayBufferToBase64(p.data) })),
  };
}

export const serializeBackup = (b: Backup) => JSON.stringify(b);

export class ImportError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function checkPage(p: unknown, where: string): Page {
  if (!isObj(p) || typeof p.id !== 'string') throw new ImportError(`${where}: page is missing an id`);
  if (p.size !== undefined && (!isObj(p.size) || !(Number(p.size.width) > 0) || !(Number(p.size.height) > 0))) {
    throw new ImportError(`${where}: invalid page size`);
  }
  if (p.background !== undefined) {
    const bg = p.background;
    if (!isObj(bg) || bg.kind !== 'pdf' || typeof bg.pdfId !== 'string' || !Number.isInteger(bg.pageIndex) || (bg.pageIndex as number) < 0) {
      throw new ImportError(`${where}: invalid page background`);
    }
  }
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
  const pdfs = (Array.isArray(data.pdfs) ? data.pdfs : []).map((p, i): BackupPdf => {
    if (!isObj(p) || typeof p.id !== 'string' || typeof p.data !== 'string') throw new ImportError(`PDF ${i + 1} in the backup is malformed.`);
    return {
      id: p.id,
      name: String(p.name ?? 'document.pdf'),
      size: Number(p.size) || 0,
      pageCount: Number(p.pageCount) || 0,
      createdAt: Number(p.createdAt) || Date.now(),
      data: p.data,
    };
  });
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: String(data.exportedAt ?? ''), notebooks, collections, pdfs };
}

/** Decode the PDFs of a parsed backup, checking each is really a PDF. */
export function decodeBackupPdfs(backup: Backup): PdfFileRecord[] {
  return backup.pdfs.map((p) => {
    let data: ArrayBuffer;
    try {
      data = base64ToArrayBuffer(p.data);
    } catch {
      throw new ImportError(`The PDF “${p.name}” in the backup is damaged.`);
    }
    if (!looksLikePdf(data)) throw new ImportError(`The file “${p.name}” in the backup is not a PDF.`);
    return { id: p.id, name: p.name, size: data.byteLength, pageCount: p.pageCount, createdAt: p.createdAt, data };
  });
}

/** PDF ids that notebooks in the backup need but that are neither in the backup nor already stored. */
export function missingPdfIds(backup: Backup, existingPdfIds: Set<string>): string[] {
  const have = new Set([...existingPdfIds, ...backup.pdfs.map((p) => p.id)]);
  return [...referencedPdfIds(backup.notebooks)].filter((id) => !have.has(id));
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
