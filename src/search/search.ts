/**
 * Search over notebooks.
 *
 * Content is turned into a flat list of SearchEntry records by "indexers".
 * To make something new searchable (handwriting recognition output, PDF
 * text, tags) add an indexer — the UI does not change.
 */
import { pageLabel } from '../model/notebook';
import type { Notebook, Page, PageObject } from '../model/types';

export type SearchKind = 'notebook' | 'page' | 'table' | 'text' | 'pdf';

export interface SearchEntry {
  kind: SearchKind;
  notebookId: string;
  pageId?: string;
  objectId?: string;
  cell?: { row: number; col: number };
  text: string;
  /** Human-readable location, e.g. "Reading Notes › Chapter 2". */
  location: string;
  /** Cached lower-case text (long PDF pages are lower-cased once). */
  lower?: string;
}

export interface SearchHit extends SearchEntry {
  score: number;
  snippet: { before: string; match: string; after: string };
}

type ObjectIndexer = (nb: Notebook, page: Page, obj: PageObject, location: string) => SearchEntry[];

const objectIndexers: ObjectIndexer[] = [
  (nb, page, obj, location) =>
    obj.type === 'table'
      ? obj.cells
          .filter((c) => c.text.trim())
          .map((c) => ({
            kind: 'table' as const,
            notebookId: nb.id,
            pageId: page.id,
            objectId: obj.id,
            cell: { row: c.row, col: c.col },
            text: c.text,
            location,
          }))
      : [],
  (nb, page, obj, location) =>
    obj.type === 'text' && obj.text.trim()
      ? [{ kind: 'text' as const, notebookId: nb.id, pageId: page.id, objectId: obj.id, text: obj.text, location }]
      : [],
];

export function indexNotebook(nb: Notebook): SearchEntry[] {
  const out: SearchEntry[] = [{ kind: 'notebook', notebookId: nb.id, text: nb.title, location: nb.title }];
  for (const page of nb.pages) {
    const label = pageLabel(nb, page.id);
    const location = `${nb.title} › ${label}`;
    if (page.title) out.push({ kind: 'page', notebookId: nb.id, pageId: page.id, text: page.title, location });
    for (const obj of page.objects) for (const ix of objectIndexers) out.push(...ix(nb, page, obj, location));
  }
  return out;
}

/** Cache per notebook object so unchanged notebooks are not re-indexed. */
const cache = new WeakMap<Notebook, SearchEntry[]>();
export function entriesFor(nb: Notebook): SearchEntry[] {
  let e = cache.get(nb);
  if (!e) {
    e = indexNotebook(nb);
    cache.set(nb, e);
  }
  return e;
}

/** Selectable text of PDF pages (extracted with PDF.js, no OCR), keyed by PDF id. */
export type PdfTextIndex = Record<string, string[]>;

const pdfCache = new WeakMap<Notebook, { text: PdfTextIndex; entries: SearchEntry[] }>();
export function pdfEntriesFor(nb: Notebook, text: PdfTextIndex): SearchEntry[] {
  const hit = pdfCache.get(nb);
  if (hit && hit.text === text) return hit.entries;
  const entries: SearchEntry[] = [];
  nb.pages.forEach((page) => {
    const bg = page.background;
    const t = bg?.kind === 'pdf' ? text[bg.pdfId]?.[bg.pageIndex] : undefined;
    if (t) entries.push({ kind: 'pdf', notebookId: nb.id, pageId: page.id, text: t, lower: t.toLowerCase(), location: `${nb.title} › ${pageLabel(nb, page.id)}` });
  });
  pdfCache.set(nb, { text, entries });
  return entries;
}

const KIND_WEIGHT: Record<SearchKind, number> = { notebook: 40, page: 30, table: 10, text: 10, pdf: 5 };

export function search(notebooks: Notebook[], query: string, limit = 50, pdfText: PdfTextIndex = {}): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const terms = q.split(/\s+/);
  const hits: SearchHit[] = [];
  for (const nb of notebooks) {
    if (nb.deletedAt) continue;
    for (const e of [...entriesFor(nb), ...pdfEntriesFor(nb, pdfText)]) {
      const lower = e.lower ?? e.text.toLowerCase();
      if (!terms.every((t) => lower.includes(t))) continue;
      const at = lower.indexOf(terms[0]);
      const start = Math.max(0, at - 30);
      const end = Math.min(e.text.length, at + terms[0].length + 50);
      hits.push({
        ...e,
        score: KIND_WEIGHT[e.kind] + (lower.startsWith(q) ? 20 : 0) + (lower === q ? 20 : 0),
        snippet: {
          before: (start > 0 ? '…' : '') + e.text.slice(start, at).replace(/\s+/g, ' '),
          match: e.text.slice(at, at + terms[0].length),
          after: e.text.slice(at + terms[0].length, end).replace(/\s+/g, ' ') + (end < e.text.length ? '…' : ''),
        },
      });
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}
