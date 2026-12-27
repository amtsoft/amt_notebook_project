/** Binary helpers shared by import, export and storage (no DOM needed). */

export function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let out = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[]);
  }
  return btoa(out);
}

export function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

/** PDF files start with "%PDF-" within the first 1024 bytes. */
export function looksLikePdf(buf: ArrayBuffer): boolean {
  const head = new Uint8Array(buf, 0, Math.min(1024, buf.byteLength));
  for (let i = 0; i + 4 < head.length; i++) {
    if (head[i] === 0x25 && head[i + 1] === 0x50 && head[i + 2] === 0x44 && head[i + 3] === 0x46 && head[i + 4] === 0x2d) return true;
  }
  return false;
}

/** Content-derived id (SHA-256) so the same file is stored once; random when hashing is unavailable. */
export async function contentId(buf: ArrayBuffer, fallback: () => string, prefix = 'pdf_'): Promise<string> {
  const subtle = (globalThis.crypto as Crypto | undefined)?.subtle;
  if (!subtle) return fallback();
  const hash = new Uint8Array(await subtle.digest('SHA-256', buf));
  return prefix + [...hash.slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
