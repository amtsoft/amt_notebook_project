/**
 * IndexedDB storage.
 *
 * Object stores:
 *   notebooks   – one record per notebook (pages, objects and ink included)
 *   collections – one record per collection
 *   meta        – small key/value records: workspace layout, tool settings, flags
 *   pdfs        – (v2) original PDF files, one record per file, written once at import
 *   pdfText     – (v2) text extracted from each PDF page, for search
 *   images      – (v3) image files placed on pages, one record per distinct file
 *
 * Migrations (onupgradeneeded only ever *adds* stores; existing data is untouched):
 *   v1 → v2  add `pdfs` and `pdfText`.
 *   v2 → v3  add `images`.
 *
 * The workspace is stored separately from notebook content so that tab and
 * scroll changes never rewrite notebook data.
 */
import type { Collection, ImageAssetRecord, Notebook, PdfFileRecord } from '../model/types';

export const DB_NAME = 'amt-notebook';
export const DB_VERSION = 3;

export interface PdfTextRecord {
  id: string;
  pages: string[];
}

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
  });

export class StorageUnavailableError extends Error {}

export interface StoredState {
  notebooks: Notebook[];
  collections: Collection[];
  meta: Record<string, unknown>;
}

export class NotebookDb {
  private constructor(private db: IDBDatabase) {}

  static async open(factory: IDBFactory | undefined = globalThis.indexedDB, version = DB_VERSION): Promise<NotebookDb> {
    if (!factory) throw new StorageUnavailableError('This browser does not provide IndexedDB.');
    const open = factory.open(DB_NAME, version);
    open.onupgradeneeded = () => {
      const db = open.result;
      // v1
      if (!db.objectStoreNames.contains('notebooks')) db.createObjectStore('notebooks', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('collections')) db.createObjectStore('collections', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      // v2
      if (version >= 2) {
        if (!db.objectStoreNames.contains('pdfs')) db.createObjectStore('pdfs', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('pdfText')) db.createObjectStore('pdfText', { keyPath: 'id' });
      }
      // v3
      if (version >= 3) {
        if (!db.objectStoreNames.contains('images')) db.createObjectStore('images', { keyPath: 'id' });
      }
    };
    open.onblocked = () => console.warn('Notebook storage upgrade is waiting for other open tabs of this app to close.');
    try {
      const db = await Promise.race([
        req(open),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Opening storage timed out')), 8000)),
      ]);
      // Let a newer version in another tab upgrade the database.
      db.onversionchange = () => db.close();
      return new NotebookDb(db);
    } catch (e) {
      throw new StorageUnavailableError(
        `Browser storage could not be opened (${(e as Error)?.message ?? 'unknown error'}). Private browsing or blocked site data can cause this.`,
      );
    }
  }

  async loadAll(): Promise<StoredState> {
    const tx = this.db.transaction(['notebooks', 'collections', 'meta'], 'readonly');
    const notebooks = req(tx.objectStore('notebooks').getAll() as IDBRequest<Notebook[]>);
    const collections = req(tx.objectStore('collections').getAll() as IDBRequest<Collection[]>);
    const metaStore = tx.objectStore('meta');
    const keys = req(metaStore.getAllKeys());
    const values = req(metaStore.getAll());
    const [n, c, k, v] = await Promise.all([notebooks, collections, keys, values]);
    const meta: Record<string, unknown> = {};
    k.forEach((key, i) => (meta[String(key)] = v[i]));
    return { notebooks: n, collections: c, meta };
  }

  async saveNotebooks(notebooks: Notebook[], deletedIds: string[] = []): Promise<void> {
    const tx = this.db.transaction('notebooks', 'readwrite');
    const store = tx.objectStore('notebooks');
    for (const nb of notebooks) store.put(nb);
    for (const id of deletedIds) store.delete(id);
    await done(tx);
  }

  async saveCollections(collections: Collection[]): Promise<void> {
    const tx = this.db.transaction('collections', 'readwrite');
    const store = tx.objectStore('collections');
    store.clear();
    for (const c of collections) store.put(c);
    await done(tx);
  }

  async saveMeta(key: string, value: unknown): Promise<void> {
    const tx = this.db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put(value, key);
    await done(tx);
  }

  /* ---------------- PDFs (v2) */

  async savePdf(rec: PdfFileRecord): Promise<void> {
    const tx = this.db.transaction('pdfs', 'readwrite');
    tx.objectStore('pdfs').put(rec);
    await done(tx);
  }

  async getPdf(id: string): Promise<PdfFileRecord | undefined> {
    const tx = this.db.transaction('pdfs', 'readonly');
    return req(tx.objectStore('pdfs').get(id) as IDBRequest<PdfFileRecord | undefined>);
  }

  async pdfIds(): Promise<string[]> {
    const tx = this.db.transaction('pdfs', 'readonly');
    return (await req(tx.objectStore('pdfs').getAllKeys())).map(String);
  }

  async deletePdf(id: string): Promise<void> {
    const tx = this.db.transaction(['pdfs', 'pdfText'], 'readwrite');
    tx.objectStore('pdfs').delete(id);
    tx.objectStore('pdfText').delete(id);
    await done(tx);
  }

  async savePdfText(rec: PdfTextRecord): Promise<void> {
    const tx = this.db.transaction('pdfText', 'readwrite');
    tx.objectStore('pdfText').put(rec);
    await done(tx);
  }

  async loadPdfText(): Promise<PdfTextRecord[]> {
    const tx = this.db.transaction('pdfText', 'readonly');
    return req(tx.objectStore('pdfText').getAll() as IDBRequest<PdfTextRecord[]>);
  }

  /* ---------------- images (v3) */

  async saveImage(rec: ImageAssetRecord): Promise<void> {
    const tx = this.db.transaction('images', 'readwrite');
    tx.objectStore('images').put(rec);
    await done(tx);
  }

  async getImage(id: string): Promise<ImageAssetRecord | undefined> {
    const tx = this.db.transaction('images', 'readonly');
    return req(tx.objectStore('images').get(id) as IDBRequest<ImageAssetRecord | undefined>);
  }

  async imageIds(): Promise<string[]> {
    const tx = this.db.transaction('images', 'readonly');
    return (await req(tx.objectStore('images').getAllKeys())).map(String);
  }

  /** id → createdAt for every stored image, without reading the image data. */
  async imageDates(): Promise<Map<string, number>> {
    const tx = this.db.transaction('images', 'readonly');
    const out = new Map<string, number>();
    await new Promise<void>((resolve, reject) => {
      const cur = tx.objectStore('images').openCursor();
      cur.onerror = () => reject(cur.error);
      cur.onsuccess = () => {
        const c = cur.result;
        if (!c) return resolve();
        const v = c.value as ImageAssetRecord;
        out.set(v.id, v.createdAt);
        c.continue();
      };
    });
    return out;
  }

  async deleteImage(id: string): Promise<void> {
    const tx = this.db.transaction('images', 'readwrite');
    tx.objectStore('images').delete(id);
    await done(tx);
  }

  close() {
    this.db.close();
  }
}
