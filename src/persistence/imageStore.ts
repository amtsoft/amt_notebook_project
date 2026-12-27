/**
 * Image file storage (IndexedDB `images` store, v3), following the PDF store:
 * each distinct file is written once, under a content-hash id, and page objects
 * refer to it. Duplicating, copying and pasting an image reuse the same record.
 * When storage is unavailable, records are kept in memory for the session.
 *
 * Unused files are removed (a) when a notebook is deleted permanently and
 * (b) at start-up, for files no notebook has used for a day. Undo history and
 * the image clipboard are taken into account, so undoing a delete or pasting
 * a copied image keeps working.
 */
import type { ImageAssetRecord } from '../model/types';
import { getDb } from './autosave';

const memory = new Map<string, ImageAssetRecord>();

export async function saveImage(rec: ImageAssetRecord): Promise<void> {
  const db = getDb();
  if (!db) {
    memory.set(rec.id, rec);
    return;
  }
  try {
    await db.saveImage(rec);
  } catch (e) {
    if ((e as Error)?.name === 'QuotaExceededError') throw new Error('Browser storage is full, so the image could not be saved. Free some space and try again.');
    throw e;
  }
}

export async function getImage(id: string): Promise<ImageAssetRecord | undefined> {
  return memory.get(id) ?? (await getDb()?.getImage(id).catch(() => undefined));
}

export async function hasImage(id: string): Promise<boolean> {
  if (memory.has(id)) return true;
  return (await getDb()?.getImage(id).catch(() => undefined)) !== undefined;
}

export async function allImageIds(): Promise<Set<string>> {
  const ids = new Set(memory.keys());
  for (const id of (await getDb()?.imageIds().catch(() => [])) ?? []) ids.add(id);
  return ids;
}

export async function deleteImage(id: string): Promise<void> {
  memory.delete(id);
  await getDb()?.deleteImage(id).catch(() => undefined);
}

/**
 * Delete stored files that nothing refers to. `inUse` is every asset id used by
 * any notebook (Trash included), undo history and the image clipboard.
 * `minAgeMs` protects files added recently (e.g. by another open tab).
 */
export async function deleteUnusedImages(inUse: Set<string>, minAgeMs = 0, now = Date.now()): Promise<string[]> {
  const removed: string[] = [];
  for (const [id, rec] of memory) {
    if (!inUse.has(id) && now - rec.createdAt >= minAgeMs) {
      memory.delete(id);
      removed.push(id);
    }
  }
  const db = getDb();
  if (db) {
    const dates = await db.imageDates().catch(() => new Map<string, number>());
    for (const [id, createdAt] of dates) {
      if (!inUse.has(id) && now - createdAt >= minAgeMs) {
        await db.deleteImage(id).catch(() => undefined);
        removed.push(id);
      }
    }
  }
  return removed;
}
