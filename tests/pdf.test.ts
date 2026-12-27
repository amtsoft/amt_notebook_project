import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { arrayBufferToBase64, base64ToArrayBuffer, contentId, looksLikePdf } from '../src/model/bytes';
import { clientToPage } from '../src/model/ink';
import { anchorAt, createPdfNotebook, layoutPages, offsetFor, pageAt, pageDims, pdfPageSizeToUnits, pdfRenderScale, quantizeScale } from '../src/model/pdf';
import { createBackup, decodeBackupPdfs, ImportError, missingPdfIds, parseBackup, prepareImport, referencedPdfIds, serializeBackup } from '../src/model/serialize';
import type { PdfFileRecord } from '../src/model/types';
import { NotebookDb, DB_NAME } from '../src/persistence/db';
import { createSeed } from '../src/persistence/seed';
import { search } from '../src/search/search';

const enc = new TextEncoder();
const fakePdf = (body = 'hello'): ArrayBuffer => enc.encode(`%PDF-1.7\n${body}\n%%EOF`).buffer as ArrayBuffer;
const sizesPt = [
  { widthPt: 595.28, heightPt: 841.89 }, // A4 portrait
  { widthPt: 792, heightPt: 612 }, // Letter landscape
  { widthPt: 419.53, heightPt: 595.28 }, // A5
];
const pdfNb = () => createPdfNotebook({ title: '', fileName: 'Biology.pdf', pdfId: 'pdf_abc', pageSizesPt: sizesPt, coverImage: 'data:image/jpeg;base64,xx', collectionId: null });
const rec = (id = 'pdf_abc', data = fakePdf()): PdfFileRecord => ({ id, name: 'Biology.pdf', size: data.byteLength, pageCount: 3, data, createdAt: 1 });

describe('PDF coordinates', () => {
  it('converts PDF points to page units (96/72)', () => {
    expect(pdfPageSizeToUnits(612, 792)).toEqual({ width: 816, height: 1056 });
    expect(pdfPageSizeToUnits(595.28, 841.89).width).toBeCloseTo(793.71, 1);
  });
  it('computes the PDF.js scale that fills the bitmap exactly', () => {
    // page 816 units wide, viewport 612pt at scale 1, 2x backing → 1632 px wide bitmap
    const s = pdfRenderScale(816, 612, 2);
    expect(612 * s).toBeCloseTo(1632);
  });
  it('maps pointer positions to the same page point at every zoom', () => {
    for (const zoom of [0.5, 1, 1.37, 3]) {
      const rect = { left: 40, top: 100, width: 816 * zoom, height: 1056 * zoom };
      const p = clientToPage(40 + 200 * zoom, 100 + 300 * zoom, rect, 816, 1056);
      expect(p.x).toBeCloseTo(200);
      expect(p.y).toBeCloseTo(300);
    }
  });
  it('quantises render scales so small zoom changes reuse bitmaps', () => {
    expect(quantizeScale(2)).toBe(2);
    expect(quantizeScale(2.05)).toBe(2);
    expect(quantizeScale(1.7)).toBeCloseTo(Math.pow(2, 0.75));
  });
});

describe('variable page layout', () => {
  const m = { pad: 20, label: 22, gap: 26 };
  const sizes = [{ width: 800, height: 1000 }, { width: 1000, height: 600 }, { width: 500, height: 700 }];
  it('stacks pages of different sizes', () => {
    const l = layoutPages(sizes, 0.5, m);
    expect(l.tops).toEqual([20, 20 + 548, 20 + 548 + 348]);
    expect(l.maxWidth).toBe(500);
  });
  it('finds the page at an offset', () => {
    const l = layoutPages(sizes, 1, m);
    expect(pageAt(l, 0)).toBe(0);
    expect(pageAt(l, l.tops[1])).toBe(1);
    expect(pageAt(l, l.tops[2] + 5)).toBe(2);
    expect(pageAt(l, 1e9)).toBe(2);
  });
  it('keeps the same page-relative point when the zoom changes', () => {
    const a = layoutPages(sizes, 1, m);
    const b = layoutPages(sizes, 2.25, m);
    const y = a.tops[1] + a.heights[1] * 0.4;
    const anchor = anchorAt(a, y);
    expect(anchor.index).toBe(1);
    expect(anchor.fraction).toBeCloseTo(0.4);
    expect(offsetFor(b, anchor)).toBeCloseTo(b.tops[1] + b.heights[1] * 0.4);
  });
});

describe('PDF notebooks', () => {
  it('creates one page per PDF page with its own size and a background reference', () => {
    const nb = pdfNb();
    expect(nb.title).toBe('Biology');
    expect(nb.pages).toHaveLength(3);
    expect(nb.pages[1].size).toEqual({ width: 1056, height: 816 });
    expect(nb.pages[2].background).toEqual({ kind: 'pdf', pdfId: 'pdf_abc', pageIndex: 2 });
    expect(nb.source).toMatchObject({ kind: 'pdf', pdfId: 'pdf_abc', pageCount: 3 });
    expect(nb.cover.image).toMatch(/^data:image/);
    expect(pageDims(nb, nb.pages[1])).toEqual({ width: 1056, height: 816 });
    expect(pageDims(nb, { size: undefined })).toEqual({ width: nb.pageSize.width, height: nb.pageSize.height });
  });
  it('keeps the PDF bytes out of the notebook record', () => {
    expect(JSON.stringify(pdfNb())).not.toContain('%PDF');
  });
});

describe('binary helpers', () => {
  it('round-trips base64 including large buffers', () => {
    const big = new Uint8Array(300_000).map((_, i) => (i * 31) % 256);
    const back = new Uint8Array(base64ToArrayBuffer(arrayBufferToBase64(big.buffer)));
    expect(back.length).toBe(big.length);
    expect(back.every((v, i) => v === big[i])).toBe(true);
  });
  it('recognises PDF headers', () => {
    expect(looksLikePdf(fakePdf())).toBe(true);
    expect(looksLikePdf(enc.encode('not a pdf').buffer as ArrayBuffer)).toBe(false);
  });
  it('derives the same id from the same content', async () => {
    const a = await contentId(fakePdf('x'), () => 'r');
    expect(a).toMatch(/^pdf_[0-9a-f]{24}$/);
    expect(await contentId(fakePdf('x'), () => 'r')).toBe(a);
    expect(await contentId(fakePdf('y'), () => 'r')).not.toBe(a);
  });
});

describe('backup format v2', () => {
  it('embeds only the PDFs the exported notebooks use', () => {
    const { notebooks, collections } = createSeed();
    const nb = pdfNb();
    const b = createBackup([...notebooks, nb], collections, [rec(), rec('pdf_unused')]);
    expect(b.version).toBe(3); // 0.4: images added (PDF handling unchanged)
    expect(b.pdfs.map((p) => p.id)).toEqual(['pdf_abc']);
    expect(referencedPdfIds([nb])).toEqual(new Set(['pdf_abc']));
  });
  it('round-trips PDFs and annotations', () => {
    const nb = pdfNb();
    nb.pages[0].strokes.push({ id: 's', tool: 'pen', color: '#000', width: 2, points: [1, 2, 0.5, 3, 4, 0.5], hasPressure: false, createdAt: 1 });
    const parsed = parseBackup(serializeBackup(createBackup([nb], [], [rec()])));
    expect(parsed.notebooks[0].pages[0].strokes).toHaveLength(1);
    expect(parsed.notebooks[0].pages[1].background?.pageIndex).toBe(1);
    const files = decodeBackupPdfs(parsed);
    expect(new Uint8Array(files[0].data)).toEqual(new Uint8Array(fakePdf()));
  });
  it('still reads version 1 backups', () => {
    const { notebooks, collections } = createSeed();
    const v1 = { format: 'amt-notebook-backup', version: 1, exportedAt: 'x', notebooks, collections };
    const parsed = parseBackup(JSON.stringify(v1));
    expect(parsed.notebooks).toHaveLength(3);
    expect(parsed.pdfs).toEqual([]);
  });
  it('rejects damaged embedded PDFs and bad backgrounds', () => {
    const b = JSON.parse(serializeBackup(createBackup([pdfNb()], [], [rec()])));
    b.pdfs[0].data = btoa('definitely not a pdf');
    expect(() => decodeBackupPdfs(parseBackup(JSON.stringify(b)))).toThrow(ImportError);
    const c = JSON.parse(serializeBackup(createBackup([pdfNb()], [], [rec()])));
    c.notebooks[0].pages[0].background.pageIndex = -1;
    expect(() => parseBackup(JSON.stringify(c))).toThrow(/background/);
  });
  it('reports PDFs that are neither in the backup nor already stored', () => {
    const parsed = parseBackup(serializeBackup(createBackup([pdfNb()], [], [])));
    expect(missingPdfIds(parsed, new Set())).toEqual(['pdf_abc']);
    expect(missingPdfIds(parsed, new Set(['pdf_abc']))).toEqual([]);
  });
  it('imported copies keep pointing at the same PDF file', () => {
    const nb = pdfNb();
    const parsed = parseBackup(serializeBackup(createBackup([nb], [], [rec()])));
    const r = prepareImport(parsed, new Set([nb.id]), []);
    expect(r.notebooks[0].id).not.toBe(nb.id);
    expect(r.notebooks[0].pages[0].background?.pdfId).toBe('pdf_abc');
  });
});

describe('IndexedDB v2', () => {
  it('upgrades a v1 database without losing notebooks', async () => {
    const factory = new IDBFactory();
    const v1 = await NotebookDb.open(factory, 1);
    const seed = createSeed();
    await v1.saveNotebooks(seed.notebooks);
    await v1.saveMeta('workspace', seed.workspace);
    v1.close();
    const v2 = await NotebookDb.open(factory);
    const loaded = await v2.loadAll();
    expect(loaded.notebooks.map((n) => n.id).sort()).toEqual(seed.notebooks.map((n) => n.id).sort());
    expect(loaded.meta.workspace).toEqual(seed.workspace);
    expect(await v2.pdfIds()).toEqual([]);
    v2.close();
    expect(DB_NAME).toBe('amt-notebook');
  });
  it('stores PDF files separately and saving notebooks does not touch them', async () => {
    const db = await NotebookDb.open(new IDBFactory());
    await db.savePdf(rec());
    const nb = pdfNb();
    await db.saveNotebooks([nb]);
    nb.pages[0].strokes.push({ id: 's', tool: 'pen', color: '#000', width: 2, points: [1, 2, 0.5], hasPressure: false, createdAt: 1 });
    await db.saveNotebooks([nb]);
    const stored = await db.getPdf('pdf_abc');
    expect(new Uint8Array(stored!.data)).toEqual(new Uint8Array(fakePdf()));
    const all = await db.loadAll();
    expect(JSON.stringify(all.notebooks)).not.toContain('%PDF');
    await db.savePdfText({ id: 'pdf_abc', pages: ['a', 'b', 'c'] });
    expect(await db.loadPdfText()).toEqual([{ id: 'pdf_abc', pages: ['a', 'b', 'c'] }]);
    await db.deletePdf('pdf_abc');
    expect(await db.getPdf('pdf_abc')).toBeUndefined();
    expect(await db.loadPdfText()).toEqual([]);
    db.close();
  });
});

describe('PDF text search', () => {
  it('finds extracted page text and points at the right page', () => {
    const nb = pdfNb();
    const hits = search([nb], 'mitochondria', 10, { pdf_abc: ['intro', 'The mitochondria make ATP', 'end'] });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ kind: 'pdf', pageId: nb.pages[1].id });
    expect(search([nb], 'mitochondria', 10, {})).toHaveLength(0);
  });
});
