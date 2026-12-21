/**
 * Pure helpers for PDF pages and variable-size page layout. No PDF.js here,
 * so everything is unit-testable and reusable by a native client.
 */
import { newId } from './ids';
import type { CoverColor, Notebook, Page } from './types';

/** PDF user space is 72 units per inch; page units are 96 per inch (CSS px). */
export const PT_TO_UNITS = 96 / 72;

/** Size in page units of a PDF page viewport measured in points (already rotated). */
export function pdfPageSizeToUnits(widthPt: number, heightPt: number) {
  return { width: Math.round(widthPt * PT_TO_UNITS * 100) / 100, height: Math.round(heightPt * PT_TO_UNITS * 100) / 100 };
}

/**
 * Scale to pass to PDF.js getViewport so the rendered bitmap is exactly
 * `pageWidthUnits * backingScale` pixels wide.
 */
export function pdfRenderScale(pageWidthUnits: number, viewportWidthPtAtScale1: number, backingScale: number) {
  return (pageWidthUnits * backingScale) / viewportWidthPtAtScale1;
}

/** Round a bitmap scale to quarter-octaves so small zoom steps reuse the existing render. */
export function quantizeScale(scale: number) {
  return Math.pow(2, Math.round(Math.log2(Math.max(scale, 0.05)) * 4) / 4);
}

export function pageDims(nb: Pick<Notebook, 'pageSize'>, page: Pick<Page, 'size'>) {
  return page.size ?? { width: nb.pageSize.width, height: nb.pageSize.height };
}

/* ---------------------------------------------------- vertical page layout */

export interface PageLayout {
  /** Top offset (screen px) of each page slot, including the label above the page. */
  tops: number[];
  /** Slot height (label + page + gap) of each page. */
  heights: number[];
  total: number;
  maxWidth: number;
}

export interface LayoutMetrics {
  pad: number;
  label: number;
  gap: number;
}

export function layoutPages(sizes: { width: number; height: number }[], zoom: number, m: LayoutMetrics): PageLayout {
  const tops: number[] = [];
  const heights: number[] = [];
  let y = m.pad;
  let maxWidth = 0;
  for (const s of sizes) {
    tops.push(y);
    const h = s.height * zoom + m.label + m.gap;
    heights.push(h);
    y += h;
    maxWidth = Math.max(maxWidth, s.width * zoom);
  }
  return { tops, heights, total: y, maxWidth };
}

/** Index of the page slot containing screen offset y (clamped). Binary search. */
export function pageAt(layout: PageLayout, y: number): number {
  const t = layout.tops;
  if (!t.length) return -1;
  let lo = 0, hi = t.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (t[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** A zoom-independent anchor: page index plus fraction through that page's slot. */
export function anchorAt(layout: PageLayout, y: number) {
  const i = Math.max(0, pageAt(layout, y));
  const f = layout.heights[i] ? (y - layout.tops[i]) / layout.heights[i] : 0;
  return { index: i, fraction: f };
}

export function offsetFor(layout: PageLayout, a: { index: number; fraction: number }) {
  const i = Math.max(0, Math.min(layout.tops.length - 1, a.index));
  return layout.tops[i] + a.fraction * layout.heights[i];
}

/* ---------------------------------------------------- notebooks from PDFs */


export interface PdfNotebookOptions {
  title: string;
  fileName: string;
  pdfId: string;
  /** Page sizes in PDF points, rotation applied. */
  pageSizesPt: { widthPt: number; heightPt: number }[];
  coverImage?: string;
  collectionId?: string | null;
  color?: CoverColor;
}

/** One notebook page per PDF page; each page keeps its own size and orientation. */
export function createPdfNotebook(o: PdfNotebookOptions): Notebook {
  const now = Date.now();
  const pages: Page[] = o.pageSizesPt.map((s, i) => ({
    id: newId('pg'),
    title: '',
    template: 'blank',
    size: pdfPageSizeToUnits(s.widthPt, s.heightPt),
    background: { kind: 'pdf', pdfId: o.pdfId, pageIndex: i },
    bookmarked: false,
    objects: [],
    strokes: [],
    createdAt: now,
    modifiedAt: now,
  }));
  const first = pages[0]?.size ?? { width: 794, height: 1123 };
  return {
    id: newId('nb'),
    title: o.title.trim() || o.fileName.replace(/\.pdf$/i, '') || 'Untitled PDF',
    cover: { color: o.color ?? 'powder', motif: 'plain', ...(o.coverImage ? { image: o.coverImage } : {}) },
    collectionId: o.collectionId ?? null,
    favorite: false,
    pageSize: { id: 'pdf', name: 'PDF page', width: first.width, height: first.height },
    defaultTemplate: 'blank',
    pages,
    createdAt: now,
    modifiedAt: now,
    lastOpenedAt: null,
    deletedAt: null,
    source: { kind: 'pdf', pdfId: o.pdfId, fileName: o.fileName, pageCount: pages.length },
  };
}
