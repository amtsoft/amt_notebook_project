/**
 * Image file recognition and limits (pure; no DOM).
 *
 * Formats are recognised from their bytes, not the file name. The pixel size
 * is read from the file header where the format allows, so an oversized image
 * is refused *before* the browser is asked to decode it.
 */

export type ImageFormat = 'jpeg' | 'png' | 'webp' | 'heic';

export const MAX_IMAGE_BYTES = 40 * 1024 * 1024;
/** Decoded pixel limits: about 50 megapixels, and no side longer than 16384 px. */
export const MAX_IMAGE_PIXELS = 50_000_000;
export const MAX_IMAGE_SIDE = 16_384;
/** Images larger than this on their long edge get a reduced display copy. */
export const DISPLAY_MAX_EDGE = 2048;

export const MIME: Record<ImageFormat, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic' };

export type Sniff =
  | { ok: true; format: ImageFormat; width?: number; height?: number; alpha: boolean }
  | { ok: false; reason: string };

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u32be = (b: Uint8Array, i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const u16le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u24le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);

const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1']);

/** Recognise the format and, where possible, the pixel size. */
export function sniffImage(bytes: ArrayBuffer | Uint8Array, label = 'This file'): Sniff {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 12) return { ok: false, reason: `${label} is empty or too short to be an image.` };
  // JPEG
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ok: true, format: 'jpeg', alpha: false, ...jpegSize(b) };
  // PNG
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG' && b[4] === 0x0d && b[5] === 0x0a) {
    const ok = b.length >= 33 && ascii(b, 12, 4) === 'IHDR';
    const colorType = ok ? b[25] : 6;
    // Colour types 4 and 6 have alpha; a tRNS chunk can add it to others (treated as possible).
    return { ok: true, format: 'png', alpha: colorType === 4 || colorType === 6 || hasChunk(b, 'tRNS'), ...(ok ? { width: u32be(b, 16), height: u32be(b, 20) } : {}) };
  }
  // WebP
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return { ok: true, format: 'webp', ...webpInfo(b) };
  // ISO base media (HEIF/HEIC, AVIF)
  if (ascii(b, 4, 4) === 'ftyp') {
    const brands = [ascii(b, 8, 4)];
    const boxSize = u32be(b, 0);
    for (let i = 16; i + 4 <= Math.min(boxSize, b.length, 64); i += 4) brands.push(ascii(b, i, 4));
    if (brands.some((x) => x === 'avif' || x === 'avis')) return { ok: false, reason: `${label} is an AVIF image, which isn't supported yet. Use JPEG, PNG or WebP.` };
    if (brands.some((x) => HEIF_BRANDS.has(x))) return { ok: true, format: 'heic', alpha: false };
  }
  if (ascii(b, 0, 4) === 'GIF8') return { ok: false, reason: `${label} is a GIF. GIF images (including animated ones) aren't supported yet. Use JPEG, PNG or WebP.` };
  if ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 0x2a))
    return { ok: false, reason: `${label} is a TIFF image, which isn't supported yet. Use JPEG, PNG or WebP.` };
  if (b[0] === 0x42 && b[1] === 0x4d) return { ok: false, reason: `${label} is a BMP image, which isn't supported. Use JPEG, PNG or WebP.` };
  const head = ascii(b, 0, Math.min(256, b.length)).toLowerCase();
  if (head.includes('<svg') || head.includes('<?xml')) return { ok: false, reason: `${label} is an SVG drawing, which isn't supported. Use JPEG, PNG or WebP.` };
  if (head.startsWith('%pdf')) return { ok: false, reason: `${label} is a PDF. Import PDFs from the library (Import → Import PDF).` };
  return { ok: false, reason: `${label} isn't a supported image. Use JPEG, PNG, WebP or (in Safari) HEIC.` };
}

function hasChunk(b: Uint8Array, type: string): boolean {
  let i = 8;
  while (i + 8 <= b.length) {
    const len = u32be(b, i);
    const t = ascii(b, i + 4, 4);
    if (t === type) return true;
    if (t === 'IDAT' || t === 'IEND') return false;
    i += 12 + len;
  }
  return false;
}

/** Find the SOFn marker and read the frame size. */
function jpegSize(b: Uint8Array): { width?: number; height?: number } {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = b[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    if (marker === 0xff) {
      i++;
      continue;
    }
    const len = u16be(b, i + 2);
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) return { height: u16be(b, i + 5), width: u16be(b, i + 7) };
    if (marker === 0xda) return {}; // start of scan without a frame header: let the decoder judge
    i += 2 + len;
  }
  return {};
}

function webpInfo(b: Uint8Array): { width?: number; height?: number; alpha: boolean } {
  const chunk = ascii(b, 12, 4);
  if (chunk === 'VP8X' && b.length >= 30) return { alpha: (b[20] & 0x10) !== 0, width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
  if (chunk === 'VP8L' && b.length >= 25) {
    const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
    return { alpha: true, width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8 ' && b.length >= 30) return { alpha: false, width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
  return { alpha: true };
}

/** Check the file and decoded sizes against the limits. Returns an error message or null. */
export function checkImageLimits(label: string, bytes: number, width?: number, height?: number): string | null {
  if (bytes > MAX_IMAGE_BYTES) return `${label} is ${(bytes / 1048576).toFixed(0)} MB. Images up to ${MAX_IMAGE_BYTES / 1048576} MB are supported.`;
  if (width && height) {
    if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS)
      return `${label} is ${width} × ${height} pixels, which is too large to edit smoothly. Images up to about ${MAX_IMAGE_PIXELS / 1e6} megapixels (and ${MAX_IMAGE_SIDE} pixels on a side) are supported.`;
  }
  return null;
}
