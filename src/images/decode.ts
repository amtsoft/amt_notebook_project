/**
 * Turning a user's file into a stored image record, entirely in the browser
 * (nothing is uploaded anywhere).
 *
 *   JPEG, PNG, WebP  stored byte-for-byte as the original (no recompression;
 *                    PNG/WebP transparency and JPEG colour profiles are kept).
 *   HEIC/HEIF        decoded by the browser where it can (Safari 17+ on macOS
 *                    and iOS) and stored as a high-quality JPEG, so the picture
 *                    also shows in browsers that cannot read HEIC.
 *
 * Images whose long edge exceeds DISPLAY_MAX_EDGE also get a reduced display
 * copy (created here, or later for restored backups), used on screen when the
 * full resolution is not needed.
 */
import { contentId } from '../model/bytes';
import { newId } from '../model/ids';
import { checkImageLimits, DISPLAY_MAX_EDGE, MIME, sniffImage } from '../model/imageFormat';
import type { ImageAssetRecord } from '../model/types';

export class ImageImportError extends Error {}

type Drawable = ImageBitmap;

async function decode(blob: Blob): Promise<Drawable> {
  if (typeof createImageBitmap !== 'function') throw new Error('no createImageBitmap');
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    // Some browsers reject the options bag; EXIF orientation is applied by default there.
    return await createImageBitmap(blob);
  }
}

function canvasOf(w: number, h: number): { ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D; toBlob: (type: string, q?: number) => Promise<Blob> } {
  if (typeof OffscreenCanvas !== 'undefined') {
    const c = new OffscreenCanvas(w, h);
    const ctx = c.getContext('2d')!;
    return { ctx, toBlob: (type, q) => c.convertToBlob({ type, quality: q }) };
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return { ctx, toBlob: (type, q) => new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), type, q)) };
}

/** Re-encode a decoded image at a given size. Transparent images use WebP (or PNG where WebP encoding is unavailable). */
async function encode(img: Drawable, w: number, h: number, alpha: boolean, quality = 0.9): Promise<{ mime: string; data: ArrayBuffer }> {
  const { ctx, toBlob } = canvasOf(w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  let blob = await toBlob(alpha ? 'image/webp' : 'image/jpeg', quality);
  // Browsers that cannot encode WebP fall back to PNG; keep whatever they produced.
  if (alpha && blob.type !== 'image/webp' && blob.type !== 'image/png') blob = await toBlob('image/png');
  return { mime: blob.type || (alpha ? 'image/png' : 'image/jpeg'), data: await blob.arrayBuffer() };
}

async function displayCopy(img: Drawable, alpha: boolean): Promise<ImageAssetRecord['display']> {
  const long = Math.max(img.width, img.height);
  if (long <= DISPLAY_MAX_EDGE) return undefined;
  const k = DISPLAY_MAX_EDGE / long;
  const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
  const e = await encode(img, w, h, alpha, 0.88);
  return { ...e, width: w, height: h };
}

/** Read, check and decode an image file. Throws ImageImportError with a message for the user. */
export async function prepareImage(file: Blob, name: string): Promise<ImageAssetRecord> {
  const label = `“${name || 'The image'}”`;
  const early = checkImageLimits(label, file.size);
  if (early) throw new ImageImportError(early);
  const bytes = await file.arrayBuffer();
  const sniff = sniffImage(bytes, label);
  if (!sniff.ok) throw new ImageImportError(sniff.reason);
  const headerLimit = checkImageLimits(label, bytes.byteLength, sniff.width, sniff.height);
  if (headerLimit) throw new ImageImportError(headerLimit);

  let img: Drawable;
  try {
    img = await decode(new Blob([bytes], { type: MIME[sniff.format] }));
  } catch {
    if (sniff.format === 'heic')
      throw new ImageImportError(`${label} is a HEIC photo. This browser can't open HEIC images (Safari on macOS and iOS can). Export it as JPEG — on iPhone, Settings › Camera › Formats › Most Compatible does this automatically — and insert it again.`);
    throw new ImageImportError(`${label} could not be read. The file may be damaged or incomplete.`);
  }
  try {
    const limit = checkImageLimits(label, bytes.byteLength, img.width, img.height);
    if (limit) throw new ImageImportError(limit);
    let data = bytes;
    let mime = MIME[sniff.format];
    if (sniff.format === 'heic') {
      // Stored as JPEG so it displays everywhere (and in backups opened elsewhere).
      const jpeg = await encode(img, img.width, img.height, false, 0.92);
      data = jpeg.data;
      mime = jpeg.mime;
    }
    const display = await displayCopy(img, sniff.alpha);
    const id = await contentId(data, () => newId('img'), 'img_');
    return { id, name: name || 'image', mime, size: data.byteLength, width: img.width, height: img.height, data, display, createdAt: Date.now() };
  } finally {
    img.close?.();
  }
}

/** Create the display copy for a record that has none yet (e.g. restored from a backup). */
export async function withDisplayCopy(rec: ImageAssetRecord): Promise<ImageAssetRecord> {
  if (rec.display || Math.max(rec.width, rec.height) <= DISPLAY_MAX_EDGE) return rec;
  const img = await decode(new Blob([rec.data], { type: rec.mime }));
  try {
    const alpha = rec.mime !== 'image/jpeg';
    return { ...rec, display: await displayCopy(img, alpha) };
  } finally {
    img.close?.();
  }
}
