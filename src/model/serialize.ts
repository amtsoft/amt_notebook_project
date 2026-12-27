/**
 * Backup / exchange format (documented in docs/FORMAT.md).
 *
 * {
 *   "format": "amt-notebook-backup",
 *   "version": 2,
 *   "exportedAt": "<ISO date>",
 *   "notebooks": Notebook[],
 *   "collections": Collection[],
 *   "pdfs": BackupPdf[],         // v2; original PDF files, base64-encoded
 *   "folders": Folder[],         // optional (0.3); notebooks refer to them by folderId
 *   "scope": "library" | "notebooks",  // optional (0.4): a full library backup, or chosen notebooks
 *   "images": BackupImage[]      // v3 (0.4); image files used by image objects, base64-encoded
 * }
 *
 * Version 1 (no "pdfs") and version 2 (no images) backups are still accepted.
 */
import { newId } from './ids';
import { validateTable } from './table';
import type { Collection, Folder, ImageAssetRecord, Notebook, Page, PdfFileRecord } from './types';
import { referencedImageIds } from './notebook';
import { sniffImage } from './imageFormat';
import { sanitizeCrop } from './imageGeom';
import { folderPath, sanitizeFolders, sanitizeNotebookFolder } from './folders';
import { arrayBufferToBase64, base64ToArrayBuffer, looksLikePdf } from './bytes';

export const BACKUP_FORMAT = 'amt-notebook-backup';
export const BACKUP_VERSION = 3;

export interface BackupPdf {
  id: string;
  name: string;
  size: number;
  pageCount: number;
  createdAt: number;
  /** Base64 of the original file bytes. */
  data: string;
}

export interface BackupImage {
  id: string;
  name: string;
  mime: string;
  size: number;
  width: number;
  height: number;
  createdAt: number;
  /** Base64 of the stored file (the original for JPEG, PNG and WebP). */
  data: string;
}

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  notebooks: Notebook[];
  collections: Collection[];
  pdfs: BackupPdf[];
  /** Optional (added in 0.3 without a version change; older readers ignore it). */
  folders: Folder[];
  /**
   * 0.4: "library" = Back up all (every notebook, folder and collection, empty
   * ones included); "notebooks" = an export of chosen notebooks with only the
   * folders and collections they are in. Absent in older backups.
   */
  scope?: BackupScope;
  /** v3: image files used by the notebooks (display copies are recreated after a restore). */
  images: BackupImage[];
}

export type BackupScope = 'library' | 'notebooks';

/** PDF ids referenced by page backgrounds in these notebooks. */
export function referencedPdfIds(notebooks: Notebook[]): Set<string> {
  const ids = new Set<string>();
  for (const n of notebooks) {
    if (n.source?.kind === 'pdf') ids.add(n.source.pdfId);
    for (const p of n.pages) if (p.background?.kind === 'pdf') ids.add(p.background.pdfId);
  }
  return ids;
}

/**
 * Build a backup. The scope is explicit: a full library backup keeps every
 * folder and collection (empty ones too) however many notebooks there are; a
 * notebook export carries only the collections and folder paths its notebooks use.
 */
export function createBackup(
  notebooks: Notebook[],
  collections: Collection[],
  pdfs: PdfFileRecord[] = [],
  folders: Folder[] = [],
  scope: BackupScope = 'library',
  images: ImageAssetRecord[] = [],
): Backup {
  const usedImages = referencedImageIds(notebooks.flatMap((n) => n.pages));
  // The notebooks' folders plus their ancestors, so a restore rebuilds the same path.
  const neededFolders = new Map<string, Folder>();
  for (const n of notebooks) for (const f of folderPath(folders, n.folderId ?? null)) neededFolders.set(f.id, f);
  const usedCollections = new Set<string>();
  for (const n of notebooks) if (n.collectionId) usedCollections.add(n.collectionId);
  for (const f of neededFolders.values()) if (f.collectionId) usedCollections.add(f.collectionId);
  const needed = referencedPdfIds(notebooks);
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    scope,
    notebooks,
    collections: scope === 'library' ? collections : collections.filter((c) => usedCollections.has(c.id)),
    pdfs: pdfs
      .filter((p) => needed.has(p.id))
      .map((p) => ({ id: p.id, name: p.name, size: p.size, pageCount: p.pageCount, createdAt: p.createdAt, data: arrayBufferToBase64(p.data) })),
    folders: scope === 'library' ? folders : [...neededFolders.values()],
    images: images
      .filter((r) => usedImages.has(r.id))
      .map((r) => ({ id: r.id, name: r.name, mime: r.mime, size: r.size, width: r.width, height: r.height, createdAt: r.createdAt, data: arrayBufferToBase64(r.data) })),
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
    if (!isObj(o) || (o.type !== 'table' && o.type !== 'text' && o.type !== 'image')) throw new ImportError(`${where}: unknown page object`);
    if (o.type === 'table') {
      const err = validateTable(o as never);
      if (err) throw new ImportError(`${where}: invalid table (${err})`);
    }
    if (o.type === 'image') checkImageObject(o, where);
  }
  for (const s of p.strokes as unknown[]) {
    if (!isObj(s) || !Array.isArray(s.points) || s.points.length % 3 !== 0) throw new ImportError(`${where}: invalid ink stroke`);
  }
  return p as unknown as Page;
}

const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

/** Image objects must have a file reference and a sane frame; the crop is normalised. */
function checkImageObject(o: Record<string, unknown>, where: string) {
  if (typeof o.id !== 'string' || typeof o.assetId !== 'string') throw new ImportError(`${where}: image is missing its file reference`);
  if (!finite(o.x) || !finite(o.y) || !(Number(o.width) > 0) || !(Number(o.height) > 0)) throw new ImportError(`${where}: image has an invalid position or size`);
  if (!(Number(o.sourceWidth) > 0) || !(Number(o.sourceHeight) > 0)) throw new ImportError(`${where}: image is missing its pixel size`);
  o.rotation = finite(o.rotation) ? ((Number(o.rotation) % 360) + 360) % 360 : 0;
  o.crop = sanitizeCrop(isObj(o.crop) ? (o.crop as never) : undefined);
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
  const folders = (Array.isArray(data.folders) ? data.folders : [])
    .filter((f): f is Folder => isObj(f) && typeof f.id === 'string' && typeof f.name === 'string' && (f.collectionId == null || typeof f.collectionId === 'string'))
    .map((f) => ({ ...f, collectionId: f.collectionId ?? null, parentId: f.parentId ?? null }));
  const scope = data.scope === 'library' || data.scope === 'notebooks' ? data.scope : undefined;
  const images = (Array.isArray(data.images) ? data.images : []).map((m, i): BackupImage => {
    if (!isObj(m) || typeof m.id !== 'string' || typeof m.data !== 'string') throw new ImportError(`Image ${i + 1} in the backup is malformed.`);
    return {
      id: m.id,
      name: String(m.name ?? 'image'),
      mime: String(m.mime ?? 'image/png'),
      size: Number(m.size) || 0,
      width: Number(m.width) || 0,
      height: Number(m.height) || 0,
      createdAt: Number(m.createdAt) || Date.now(),
      data: m.data,
    };
  });
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: String(data.exportedAt ?? ''), scope, notebooks, collections, pdfs, folders, images };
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

/** Decode the image files of a parsed backup, checking each really is a supported image. */
export function decodeBackupImages(backup: Backup): ImageAssetRecord[] {
  return backup.images.map((m) => {
    let data: ArrayBuffer;
    try {
      data = base64ToArrayBuffer(m.data);
    } catch {
      throw new ImportError(`The image “${m.name}” in the backup is damaged.`);
    }
    const s = sniffImage(data, `The image “${m.name}” in the backup`);
    if (!s.ok || s.format === 'heic') throw new ImportError(s.ok ? `The image “${m.name}” in the backup is not usable.` : s.reason);
    const width = m.width || s.width || 1;
    const height = m.height || s.height || 1;
    return { id: m.id, name: m.name, mime: m.mime, size: data.byteLength, width, height, data, createdAt: m.createdAt };
  });
}

/** Image files that notebooks in the backup need but that are neither in the backup nor already stored. */
export function missingImageIds(backup: Backup, existingImageIds: Set<string>): string[] {
  const have = new Set([...existingImageIds, ...backup.images.map((m) => m.id)]);
  return [...referencedImageIds(backup.notebooks.flatMap((n) => n.pages))].filter((id) => !have.has(id));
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
  existingFolders: Folder[] = [],
): { notebooks: Notebook[]; collections: Collection[]; folders: Folder[] } {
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
  // Folders: reuse ones that already exist (same id), add the rest, remapped to the target collections.
  // A folder whose collection is not available keeps its place in the folder tree, without a collection.
  const existingIds = new Set(existingFolders.map((f) => f.id));
  const incoming = backup.folders.map((f) => ({ ...f, collectionId: f.collectionId ? (collectionMap.get(f.collectionId) ?? null) : null }));
  const allCollectionIds = new Set([...existingCollections.map((c) => c.id), ...newCollections.map((c) => c.id)]);
  const merged = sanitizeFolders([...existingFolders, ...incoming.filter((f) => !existingIds.has(f.id))], allCollectionIds);
  const newFolders = merged.filter((f) => !existingIds.has(f.id));
  const notebooks = backup.notebooks.map((n) => {
    const copy = existingNotebookIds.has(n.id);
    const nb: Notebook = {
      ...n,
      id: copy ? newId('nb') : n.id,
      title: copy ? `${n.title} (imported)` : n.title,
      collectionId: n.collectionId ? collectionMap.get(n.collectionId) ?? null : null,
      deletedAt: null,
      favorite: !!n.favorite,
      lastOpenedAt: n.lastOpenedAt ?? null,
      pages: copy ? n.pages.map((p) => ({ ...p, id: newId('pg') })) : n.pages,
    };
    return sanitizeNotebookFolder(nb, merged);
  });
  return { notebooks, collections: newCollections, folders: newFolders };
}
