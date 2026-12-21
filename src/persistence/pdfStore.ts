/**
 * PDF file storage. Original files live in their own IndexedDB store and are
 * written exactly once, at import or restore. Annotation saves never touch them.
 * When storage is unavailable the bytes are kept in memory for the session.
 */
import { referencedPdfIds } from '../model/serialize';
import type { Notebook, PdfFileRecord } from '../model/types';
import { forgetDocument, setPdfBytesSource } from '../pdf/pdfRuntime';
import { getDb } from './autosave';

const memory = new Map<string, PdfFileRecord>();

setPdfBytesSource(async (id) => {
  const m = memory.get(id);
  if (m) return m.data;
  const db = getDb();
  return db ? (await db.getPdf(id))?.data : undefined;
});

export class StorageFullError extends Error {}

const fmtSize = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** Rough free-space check before writing a large file. */
export async function ensureSpaceFor(bytes: number) {
  const est = await navigator.storage?.estimate?.().catch(() => undefined);
  if (!est?.quota) return;
  const free = est.quota - (est.usage ?? 0);
  if (bytes * 1.2 > free) {
    throw new StorageFullError(
      `Not enough browser storage: the file needs about ${fmtSize(bytes)} but only ${fmtSize(Math.max(0, free))} is free. Empty the Trash, or back up and remove large PDFs, then try again.`,
    );
  }
}

export async function savePdfFile(rec: PdfFileRecord): Promise<void> {
  const db = getDb();
  if (!db) {
    memory.set(rec.id, rec);
    return;
  }
  try {
    await db.savePdf(rec);
  } catch (e) {
    if ((e as Error)?.name === 'QuotaExceededError') throw new StorageFullError('Browser storage is full, so the PDF could not be saved. Free some space and try again.');
    throw e;
  }
}

export async function hasPdf(id: string): Promise<boolean> {
  if (memory.has(id)) return true;
  const db = getDb();
  return db ? (await db.getPdf(id)) !== undefined : false;
}

export async function getPdfRecord(id: string): Promise<PdfFileRecord | undefined> {
  return memory.get(id) ?? (await getDb()?.getPdf(id));
}

export async function allPdfIds(): Promise<Set<string>> {
  const ids = new Set(memory.keys());
  for (const id of (await getDb()?.pdfIds()) ?? []) ids.add(id);
  return ids;
}

/** Delete a PDF file once no remaining notebook (including Trash) uses it. */
export async function deletePdfIfUnused(pdfId: string, notebooks: Notebook[]) {
  if (referencedPdfIds(notebooks).has(pdfId)) return;
  forgetDocument(pdfId);
  memory.delete(pdfId);
  await getDb()?.deletePdf(pdfId);
}

export async function savePdfText(id: string, pages: string[]) {
  await getDb()?.savePdfText({ id, pages }).catch(() => undefined);
}

export async function loadAllPdfText(): Promise<Record<string, string[]>> {
  const rows = (await getDb()?.loadPdfText().catch(() => [])) ?? [];
  return Object.fromEntries(rows.map((r) => [r.id, r.pages]));
}
