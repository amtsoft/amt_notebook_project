import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { arrayBufferToBase64 } from '../src/model/bytes';
import { checkImageLimits, MAX_IMAGE_PIXELS, sniffImage } from '../src/model/imageFormat';
import {
  aabb, applyCrop, clampToPage, fitToPage, frameOf, fullImageFrame, offsetForCopy, placeImage, resizeFromCorner, rotateQuarter, rotateTo, sanitizeCrop, snapAngle,
} from '../src/model/imageGeom';
import { addObject, arrangeObject, insertObjectAfter, referencedImageIds } from '../src/model/notebook';
import { createBackup, decodeBackupImages, ImportError, missingImageIds, parseBackup, prepareImport, serializeBackup } from '../src/model/serialize';
import type { ImageAssetRecord, ImageObject, Page } from '../src/model/types';
import { NotebookDb } from '../src/persistence/db';
import { attachDb } from '../src/persistence/autosave';
import { deleteUnusedImages, getImage, saveImage } from '../src/persistence/imageStore';
import { createSeed } from '../src/persistence/seed';

/* ---------------------------------------------------- byte fixtures (headers only; nothing is decoded here) */

const bytes = (...parts: (number[] | string)[]) => {
  const out: number[] = [];
  for (const p of parts) out.push(...(typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p));
  return new Uint8Array(out);
};
const be32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const le24 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255];
const png = (w: number, h: number, colorType = 6) => bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a], be32(13), 'IHDR', be32(w), be32(h), [8, colorType, 0, 0, 0], [0, 0, 0, 0], be32(0), 'IEND', [0, 0, 0, 0]);
const jpeg = (w: number, h: number) => bytes([0xff, 0xd8, 0xff, 0xe0, 0, 16], 'JFIF', [0, 1, 1, 0, 0, 1, 0, 1, 0, 0], [0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
const webp = (w: number, h: number, alpha: boolean) => bytes('RIFF', [30, 0, 0, 0], 'WEBP', 'VP8X', [10, 0, 0, 0], [alpha ? 0x10 : 0, 0, 0, 0], le24(w - 1), le24(h - 1));
const heic = () => bytes(be32(24), 'ftyp', 'heic', be32(0), 'mif1', 'heic');

describe('image format recognition', () => {
  it('recognises JPEG, PNG and WebP by content and reads their pixel size', () => {
    expect(sniffImage(jpeg(1600, 1000))).toEqual({ ok: true, format: 'jpeg', alpha: false, width: 1600, height: 1000 });
    expect(sniffImage(png(640, 480, 6))).toMatchObject({ ok: true, format: 'png', alpha: true, width: 640, height: 480 });
    expect(sniffImage(png(640, 480, 2))).toMatchObject({ ok: true, format: 'png', alpha: false });
    expect(sniffImage(webp(300, 200, true))).toMatchObject({ ok: true, format: 'webp', alpha: true, width: 300, height: 200 });
    expect(sniffImage(heic())).toMatchObject({ ok: true, format: 'heic' });
  });
  it('explains unsupported and broken files', () => {
    const no = (b: Uint8Array) => {
      const r = sniffImage(b, '“x”');
      if (r.ok) throw new Error('expected a refusal');
      return r.reason;
    };
    expect(no(bytes('GIF89a', [1, 0, 1, 0, 0, 0, 0]))).toMatch(/GIF/);
    expect(no(bytes([0x49, 0x49, 0x2a, 0], [8, 0, 0, 0, 0, 0, 0, 0]))).toMatch(/TIFF/);
    expect(no(bytes('BM', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toMatch(/BMP/);
    expect(no(bytes(be32(24), 'ftyp', 'avif', be32(0), 'mif1', 'avif'))).toMatch(/AVIF/);
    expect(no(bytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toMatch(/SVG/);
    expect(no(bytes('%PDF-1.7 hello world'))).toMatch(/PDF/);
    expect(no(bytes('just some text, not an image'))).toMatch(/isn't a supported image/);
    expect(no(bytes([1, 2, 3]))).toMatch(/too short/);
  });
  it('applies file-size and resolution limits before decoding', () => {
    expect(checkImageLimits('x', 1000, 4000, 3000)).toBeNull();
    expect(checkImageLimits('x', 60 * 1024 * 1024)).toMatch(/MB/);
    expect(checkImageLimits('x', 1000, 20000, 100)).toMatch(/too large/);
    expect(checkImageLimits('x', 1000, 9000, 9000)).toMatch(/megapixels/);
    expect(9000 * 9000).toBeGreaterThan(MAX_IMAGE_PIXELS);
  });
});

/* ---------------------------------------------------- geometry */

const A4 = { w: 794, h: 1123 };
const img = (p: Partial<ImageObject> = {}): ImageObject => ({
  type: 'image', id: 'i1', assetId: 'img_a', x: 100, y: 100, width: 400, height: 200, rotation: 0, crop: { x: 0, y: 0, w: 1, h: 1 }, sourceWidth: 1600, sourceHeight: 800, ...p,
});
const near = (a: number, b: number, d = 0.02) => expect(Math.abs(a - b)).toBeLessThan(d);

describe('image placement', () => {
  it('keeps small images at their pixel size and fits oversized ones inside the page, aspect ratio kept', () => {
    expect(placeImage({ w: 200, h: 100 }, A4, 100)).toMatchObject({ width: 200, height: 100, x: 297, y: 100 });
    const big = placeImage({ w: 4000, h: 3000 }, A4, 100);
    expect(big.width).toBe(698);
    near(big.width / big.height, 4000 / 3000);
    const tall = placeImage({ w: 1000, h: 5000 }, A4, 100);
    expect(tall.height).toBeLessThanOrEqual(A4.h - 96);
    expect(tall.y + tall.height).toBeLessThanOrEqual(A4.h);
    near(tall.width / tall.height, 0.2);
  });
  it('steps copies so they never sit exactly on top of each other', () => {
    const f = frameOf(img());
    const g = offsetForCopy(f, [f], A4);
    expect([g.x, g.y]).toEqual([116, 116]);
    expect(offsetForCopy(f, [], A4)).toEqual(f); // another page: same place
    const h = offsetForCopy(f, [f, g], A4);
    expect([h.x, h.y]).toEqual([132, 132]);
  });
});

describe('page boundaries', () => {
  it('uses the rotated bounding box', () => {
    const b = aabb({ x: 0, y: 0, width: 200, height: 100, rotation: 90 });
    near(b.w, 100);
    near(b.h, 200);
    near(b.x, 50);
    near(b.y, -50);
  });
  it('shifts frames back onto the page, and reports frames too large to fit', () => {
    expect(clampToPage({ x: 700, y: -20, width: 200, height: 100, rotation: 0 }, A4)).toMatchObject({ x: 594, y: 0 });
    const r = clampToPage({ x: 0, y: 0, width: 200, height: 100, rotation: 90 }, A4)!;
    near(aabb(r).y, 0);
    expect(clampToPage({ x: 0, y: 0, width: 900, height: 100, rotation: 0 }, A4)).toBeNull();
    const fitted = fitToPage({ x: 0, y: 0, width: 1600, height: 800, rotation: 0 }, A4);
    expect(fitted.width).toBeLessThanOrEqual(A4.w);
    near(fitted.width / fitted.height, 2);
  });
});

describe('resizing', () => {
  it('keeps the aspect ratio by default and the opposite corner fixed', () => {
    const start = frameOf(img());
    const r = resizeFromCorner(start, 'se', 100, 0, true, A4);
    near(r.width / r.height, 2);
    expect(r.width).toBeGreaterThan(start.width);
    expect([r.x, r.y]).toEqual([start.x, start.y]); // nw corner fixed
    const nw = resizeFromCorner(start, 'nw', -40, -20, true, A4);
    near(nw.x + nw.width, start.x + start.width);
    near(nw.y + nw.height, start.y + start.height);
  });
  it('can change the aspect ratio freely, never below the minimum, never off the page', () => {
    const start = frameOf(img());
    const free = resizeFromCorner(start, 'se', 50, 100, false, A4);
    expect([free.width, free.height]).toEqual([450, 300]);
    const tiny = resizeFromCorner(start, 'se', -1000, -1000, false, A4);
    expect(Math.min(tiny.width, tiny.height)).toBeGreaterThanOrEqual(12);
    const huge = resizeFromCorner(start, 'se', 5000, 5000, true, A4);
    const b = aabb(huge);
    expect(b.x + b.w).toBeLessThanOrEqual(A4.w + 0.01);
    expect(b.y + b.h).toBeLessThanOrEqual(A4.h + 0.01);
  });
  it('resizes rotated images along their own axes', () => {
    const start = frameOf(img({ rotation: 90 }));
    // Rotated 90°: the image's width runs down the page, so dragging the se corner down widens it.
    const r = resizeFromCorner(start, 'se', 0, 60, false, A4);
    near(r.width, 460);
    near(r.height, 200);
  });
});

describe('rotation', () => {
  it('snaps to right angles near them, or to 15° steps with Shift', () => {
    expect(snapAngle(88)).toBe(90);
    expect(snapAngle(-3)).toBe(0);
    expect(snapAngle(47)).toBe(47);
    expect(snapAngle(47, { step: 15 })).toBe(45);
    expect(snapAngle(370)).toBe(10);
  });
  it('rotates about the centre and stays on the page', () => {
    const f = frameOf(img({ x: 594, y: 0, width: 200, height: 100 }));
    const r = rotateTo(f, 90, A4)!;
    const b = aabb(r);
    expect(b.x + b.w).toBeLessThanOrEqual(A4.w + 0.01);
    expect(b.y).toBeGreaterThanOrEqual(-0.01);
    expect(r.rotation).toBe(90);
    // A wide image turned upright on a page too short for it is scaled to fit.
    const wide = rotateQuarter({ x: 0, y: 0, width: 790, height: 100, rotation: 0 }, 1, { w: 794, h: 500 });
    expect(aabb(wide).h).toBeLessThanOrEqual(500.01);
  });
});

describe('cropping', () => {
  it('keeps the original: the crop is only a window, and the kept part stays in place', () => {
    const o = img({ x: 100, y: 100, width: 400, height: 200 });
    const c = applyCrop(o, { x: 0.25, y: 0, w: 0.5, h: 1 }, A4);
    expect(c.crop).toEqual({ x: 0.25, y: 0, w: 0.5, h: 1 });
    near(c.width, 200);
    near(c.height, 200);
    near(c.x, 200); // the middle half stays where it was drawn
    near(c.y, 100);
    // Undoing the crop later: the whole image comes back at the same scale and place.
    const back = applyCrop(c, { x: 0, y: 0, w: 1, h: 1 }, A4);
    near(back.x, 100);
    near(back.width, 400);
    // The editor's full-image frame matches the original placement.
    const full = fullImageFrame(c);
    near(full.cx, 300);
    near(full.width, 400);
  });
  it('works with rotation and clamps bad crop values', () => {
    const o = img({ rotation: 90 });
    const c = applyCrop(o, { x: 0, y: 0, w: 0.5, h: 1 }, A4);
    near(c.width, 200);
    expect(c.rotation).toBe(90);
    expect(sanitizeCrop({ x: -1, y: 2, w: 5, h: 0 })).toEqual({ x: 0, y: 0.98, w: 1, h: 0.02 });
  });
});

/* ---------------------------------------------------- stacking order */

const page = (objects: Page['objects']): Page => ({ id: 'p', title: '', template: 'blank', bookmarked: false, objects, strokes: [], createdAt: 1, modifiedAt: 1 });
const text = (id: string) => ({ type: 'text' as const, id, x: 0, y: 0, width: 10, text: id, fontSize: 12 });

describe('layer order (shared by tables, text boxes and images)', () => {
  it('moves objects forward, backward, to the front and to the back', () => {
    const p = page([text('a'), img({ id: 'b' }), text('c')]);
    const ids = (q: Page) => q.objects.map((o) => o.id).join('');
    expect(ids(arrangeObject(p, 'b', 'forward'))).toBe('acb');
    expect(ids(arrangeObject(p, 'b', 'backward'))).toBe('bac');
    expect(ids(arrangeObject(p, 'a', 'front'))).toBe('bca');
    expect(ids(arrangeObject(p, 'c', 'back'))).toBe('cab');
    expect(arrangeObject(p, 'c', 'front')).toBe(p); // already there: no change, no undo step
    expect(ids(insertObjectAfter(p, 'a', text('d')))).toBe('adbc');
    expect(p.strokes).toEqual([]);
  });
});

/* ---------------------------------------------------- backups */

const fakeImageBytes = () => png(4, 3).buffer as ArrayBuffer;
const record = (id = 'img_a'): ImageAssetRecord => ({ id, name: 'photo.png', mime: 'image/png', size: fakeImageBytes().byteLength, width: 4, height: 3, data: fakeImageBytes(), createdAt: 1 });

describe('backups with images (format v3)', () => {
  it('include each used image file once, and restore notebooks with their images', () => {
    const { notebooks, collections } = createSeed();
    const nb = { ...notebooks[0], pages: notebooks[0].pages.map((p, i) => (i === 0 ? addObject(addObject(p, img({ id: 'x1' })), img({ id: 'x2' })) : p)) };
    const b = parseBackup(serializeBackup(createBackup([nb], collections, [], [], 'notebooks', [record(), record('img_unused')])));
    expect(b.version).toBe(3);
    expect(b.images.map((m) => m.id)).toEqual(['img_a']); // shared by both objects, stored once
    const files = decodeBackupImages(b);
    expect(new Uint8Array(files[0].data)).toEqual(new Uint8Array(fakeImageBytes()));
    expect(missingImageIds(b, new Set())).toEqual([]);
    const r = prepareImport(b, new Set(), []);
    expect(r.notebooks[0].pages[0].objects.filter((o) => o.type === 'image')).toHaveLength(2);
  });
  it('reports image files missing from a backup, and rejects damaged ones', () => {
    const { notebooks } = createSeed();
    const nb = { ...notebooks[0], pages: [addObject(notebooks[0].pages[0], img())] };
    const b = parseBackup(serializeBackup(createBackup([nb], [], [], [], 'notebooks', [])));
    expect(missingImageIds(b, new Set())).toEqual(['img_a']);
    expect(missingImageIds(b, new Set(['img_a']))).toEqual([]);
    const bad = JSON.parse(serializeBackup(createBackup([nb], [], [], [], 'notebooks', [record()])));
    bad.images[0].data = arrayBufferToBase64(new TextEncoder().encode('not an image at all').buffer as ArrayBuffer);
    expect(() => decodeBackupImages(parseBackup(JSON.stringify(bad)))).toThrow(ImportError);
  });
  it('validates image objects and normalises their crop and rotation', () => {
    const { notebooks } = createSeed();
    const raw = JSON.parse(serializeBackup(createBackup([{ ...notebooks[0], pages: [addObject(notebooks[0].pages[0], img())] }], [], [], [], 'notebooks', [record()])));
    const o = raw.notebooks[0].pages[0].objects.find((x: { type: string }) => x.type === 'image');
    o.rotation = -90;
    o.crop = { x: -5, y: 0, w: 9, h: 1 };
    const parsed = parseBackup(JSON.stringify(raw)).notebooks[0].pages[0].objects.find((x) => x.type === 'image') as ImageObject;
    expect(parsed.rotation).toBe(270);
    expect(parsed.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    delete o.assetId;
    expect(() => parseBackup(JSON.stringify(raw))).toThrow(/file reference/);
  });
  it('still reads version 2 backups (no images) and refuses newer versions', () => {
    const { notebooks, collections } = createSeed();
    const v2 = parseBackup(JSON.stringify({ format: 'amt-notebook-backup', version: 2, exportedAt: 'x', notebooks, collections, pdfs: [] }));
    expect(v2.images).toEqual([]);
    expect(() => parseBackup(JSON.stringify({ format: 'amt-notebook-backup', version: 4, notebooks }))).toThrow(/newer version/);
  });
});

/* ---------------------------------------------------- storage */

describe('IndexedDB v3 and image files', () => {
  it('upgrades a v2 database without touching notebooks or PDFs, and adds the image store', async () => {
    const factory = new IDBFactory();
    const v2 = await NotebookDb.open(factory, 2);
    const seed = createSeed();
    await v2.saveNotebooks(seed.notebooks);
    await v2.savePdf({ id: 'pdf_x', name: 'a.pdf', size: 4, pageCount: 1, data: new Uint8Array([1, 2, 3, 4]).buffer as ArrayBuffer, createdAt: 1 });
    v2.close();
    const v3 = await NotebookDb.open(factory);
    const all = await v3.loadAll();
    expect(all.notebooks).toHaveLength(seed.notebooks.length);
    expect(await v3.pdfIds()).toEqual(['pdf_x']);
    expect(await v3.imageIds()).toEqual([]);
    await v3.saveImage(record());
    expect((await v3.getImage('img_a'))?.width).toBe(4);
    v3.close();
  });
  it('keeps image data out of notebook records, and removes only unused, old enough files', async () => {
    const db = await NotebookDb.open(new IDBFactory());
    attachDb(db);
    await saveImage({ ...record('img_used'), createdAt: 0 });
    await saveImage({ ...record('img_old'), createdAt: 0 });
    await saveImage({ ...record('img_new'), createdAt: Date.now() });
    const { notebooks } = createSeed();
    const nb = { ...notebooks[0], pages: [addObject(notebooks[0].pages[0], img({ assetId: 'img_used' }))] };
    await db.saveNotebooks([nb]);
    expect(JSON.stringify((await db.loadAll()).notebooks)).not.toContain('IHDR');
    expect([...referencedImageIds(nb.pages)]).toEqual(['img_used']);
    const removed = await deleteUnusedImages(referencedImageIds(nb.pages), 24 * 3600_000);
    expect(removed).toEqual(['img_old']);
    expect(await getImage('img_used')).toBeDefined();
    expect(await getImage('img_new')).toBeDefined();
    attachDb(null);
    db.close();
  });
});
