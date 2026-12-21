/**
 * PDF.js runtime: one shared, reference-counted document per PDF file.
 *
 *  - PDF.js is loaded lazily (dynamic import) so the app starts as fast as before.
 *  - Every pane, thumbnail and cover that shows the same PDF shares one
 *    PDFDocumentProxy and one copy of the bytes in the worker.
 *  - When nothing uses a document for IDLE_MS it is destroyed and its memory freed,
 *    so switching tabs back and forth does not reload it.
 *  - Page renders go through a small queue (MAX_CONCURRENT) and can be cancelled.
 *  - Passwords are asked for when needed and kept only in memory for the session.
 */
import type { PDFDocumentProxy, PDFDocumentLoadingTask, RenderTask } from 'pdfjs-dist';
import { promptText } from '../ui/dialogs';

type PdfJs = typeof import('pdfjs-dist');

let libPromise: Promise<PdfJs> | null = null;
export function loadPdfJs(): Promise<PdfJs> {
  libPromise ??= (async () => {
    const [lib, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
    lib.GlobalWorkerOptions.workerSrc = worker.default;
    return lib;
  })();
  return libPromise;
}

/* ------------------------------------------------------------------ errors */

export class PdfError extends Error {
  constructor(
    public kind: 'invalid' | 'locked' | 'missing' | 'failed',
    message: string,
  ) {
    super(message);
  }
}

/* ------------------------------------------------------------------ bytes source */

type BytesSource = (pdfId: string) => Promise<ArrayBuffer | undefined>;
let bytesSource: BytesSource = async () => undefined;
/** Persistence registers where PDF bytes come from (IndexedDB, or memory when storage is unavailable). */
export const setPdfBytesSource = (fn: BytesSource) => (bytesSource = fn);

/* ------------------------------------------------------------------ passwords */

const passwords = new Map<string, string>();
export const rememberPassword = (pdfId: string, pw: string) => passwords.set(pdfId, pw);

/**
 * Open raw PDF bytes, prompting for a password if the file is protected.
 * `label` is shown in the password prompt. Throws PdfError.
 */
export async function openPdfBytes(bytes: ArrayBuffer, label: string, knownPassword?: string): Promise<{ doc: PDFDocumentProxy; password?: string; task: PDFDocumentLoadingTask }> {
  const lib = await loadPdfJs();
  // PDF.js transfers the buffer to its worker, so give it a copy.
  const task = lib.getDocument({ data: new Uint8Array(bytes.slice(0)), password: knownPassword });
  let used: string | undefined = knownPassword;
  let cancelled = false;
  task.onPassword = async (update: (pw: string) => void, reason: number) => {
    const wrong = reason === lib.PasswordResponses.INCORRECT_PASSWORD;
    const pw = await promptText(
      wrong ? 'Incorrect password' : 'Password required',
      wrong ? `That password did not open “${label}”. Try again:` : `“${label}” is password-protected. Enter its password to open it:`,
      '',
      'Open',
      true,
    );
    if (pw === null) {
      cancelled = true;
      void task.destroy();
      return;
    }
    used = pw;
    update(pw);
  };
  try {
    const doc = await task.promise;
    return { doc, password: used, task };
  } catch (e) {
    const name = (e as Error)?.name;
    if (cancelled || name === 'PasswordException') throw new PdfError('locked', `“${label}” is password-protected and was not unlocked.`);
    if (name === 'InvalidPDFException') throw new PdfError('invalid', `“${label}” is not a valid PDF or is damaged.`);
    throw new PdfError('failed', `Could not open “${label}”: ${(e as Error)?.message ?? 'unknown error'}`);
  }
}

/* ------------------------------------------------------------------ shared documents */

interface Entry {
  promise: Promise<PDFDocumentProxy>;
  refs: number;
  timer: ReturnType<typeof setTimeout> | null;
  doc?: PDFDocumentProxy;
}

const IDLE_MS = 20_000;
const docs = new Map<string, Entry>();

/** For tests and diagnostics. */
export const openDocumentCount = () => [...docs.values()].filter((e) => e.doc).length;

export function acquireDocument(pdfId: string, label: string): Promise<PDFDocumentProxy> {
  let e = docs.get(pdfId);
  if (!e) {
    const entry: Entry = { refs: 0, timer: null, promise: Promise.resolve(null as unknown as PDFDocumentProxy) };
    entry.promise = (async () => {
      const bytes = await bytesSource(pdfId);
      if (!bytes) throw new PdfError('missing', 'The original PDF file for this page is missing.');
      const { doc, password } = await openPdfBytes(bytes, label, passwords.get(pdfId));
      if (password) passwords.set(pdfId, password);
      entry.doc = doc;
      return doc;
    })();
    // A failed load is forgotten so that a retry can prompt again.
    entry.promise.catch(() => {
      if (docs.get(pdfId) === entry) docs.delete(pdfId);
    });
    docs.set(pdfId, entry);
    e = entry;
  }
  e.refs++;
  if (e.timer) {
    clearTimeout(e.timer);
    e.timer = null;
  }
  return e.promise;
}

export function releaseDocument(pdfId: string) {
  const e = docs.get(pdfId);
  if (!e) return;
  e.refs = Math.max(0, e.refs - 1);
  if (e.refs === 0 && !e.timer) {
    e.timer = setTimeout(() => {
      if (e.refs > 0) return;
      docs.delete(pdfId);
      void e.doc?.destroy();
    }, IDLE_MS);
  }
}

/** Drop a document immediately (e.g. the notebook was deleted). */
export function forgetDocument(pdfId: string) {
  const e = docs.get(pdfId);
  docs.delete(pdfId);
  passwords.delete(pdfId);
  if (e?.timer) clearTimeout(e.timer);
  void e?.doc?.destroy();
}

/* ------------------------------------------------------------------ render queue */

const MAX_CONCURRENT = 3;
let running = 0;
const waiting: { start: () => void; cancelled: boolean }[] = [];

function pump() {
  while (running < MAX_CONCURRENT && waiting.length) {
    const job = waiting.shift()!;
    if (job.cancelled) continue;
    running++;
    job.start();
  }
}

export interface RenderHandle {
  promise: Promise<HTMLCanvasElement>;
  cancel: () => void;
}

/**
 * Render one page into a new canvas whose bitmap is `pixelWidth` wide.
 * Cancelling before start skips the job; cancelling during render stops PDF.js.
 */
export function renderPage(doc: PDFDocumentProxy, pageIndex: number, pixelWidth: number): RenderHandle {
  let task: RenderTask | null = null;
  const job = { start: () => {}, cancelled: false };
  const promise = new Promise<HTMLCanvasElement>((resolve, reject) => {
    job.start = async () => {
      try {
        if (job.cancelled) throw new PdfError('failed', 'cancelled');
        const page = await doc.getPage(pageIndex + 1);
        if (job.cancelled) throw new PdfError('failed', 'cancelled');
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: pixelWidth / base.width });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        task = page.render({ canvas, viewport, background: 'white' });
        await task.promise;
        page.cleanup();
        resolve(canvas);
      } catch (err) {
        reject(err);
      } finally {
        running--;
        pump();
      }
    };
  });
  waiting.push(job);
  pump();
  return {
    promise,
    cancel: () => {
      job.cancelled = true;
      task?.cancel();
    },
  };
}

/* ------------------------------------------------------------------ inspection */

export interface PdfPageInfo {
  widthPt: number;
  heightPt: number;
}

/** Page sizes in points, with each page's own rotation applied. */
export async function readPageSizes(doc: PDFDocumentProxy, onProgress?: (done: number, total: number) => void): Promise<PdfPageInfo[]> {
  const out: PdfPageInfo[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    out.push({ widthPt: vp.width, heightPt: vp.height });
    page.cleanup();
    if (onProgress && (i % 20 === 0 || i === doc.numPages)) onProgress(i, doc.numPages);
  }
  return out;
}

/** Selectable text of every page (no OCR), for search. */
export async function extractText(doc: PDFDocumentProxy): Promise<string[]> {
  const out: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    let text = '';
    for (const item of content.items) {
      if (!('str' in item)) continue;
      text += item.str + (item.hasEOL ? '\n' : ' ');
    }
    out.push(text.replace(/[ \t]+/g, ' ').trim());
    page.cleanup();
    // Yield so the UI stays responsive on long documents.
    if (i % 10 === 0) await new Promise((r) => setTimeout(r));
  }
  return out;
}

/** First page as a small JPEG for the library cover. */
export async function renderCover(doc: PDFDocumentProxy, width = 260): Promise<string> {
  const canvas = await renderPage(doc, 0, width).promise;
  const url = canvas.toDataURL('image/jpeg', 0.82);
  canvas.width = canvas.height = 0;
  return url;
}
