/**
 * IndexedDB storage.
 *
 * Object stores:
 *   notebooks   – one record per notebook (pages, objects and ink included)
 *   collections – one record per collection
 *   meta        – small key/value records: workspace layout, tool settings, flags
 *
 * The workspace is stored separately from notebook content so that tab and
 * scroll changes never rewrite notebook data.
 */
import type { Collection, Notebook } from '../model/types';

export const DB_NAME = 'amt-notebook';
export const DB_VERSION = 1;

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

  static async open(factory: IDBFactory | undefined = globalThis.indexedDB): Promise<NotebookDb> {
    if (!factory) throw new StorageUnavailableError('This browser does not provide IndexedDB.');
    const open = factory.open(DB_NAME, DB_VERSION);
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains('notebooks')) db.createObjectStore('notebooks', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('collections')) db.createObjectStore('collections', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    try {
      const db = await Promise.race([
        req(open),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Opening storage timed out')), 8000)),
      ]);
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

  close() {
    this.db.close();
  }
}
