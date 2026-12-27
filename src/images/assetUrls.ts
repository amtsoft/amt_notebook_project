/**
 * Object URLs for stored images, shared and reference-counted.
 *
 * Each image object asks for the variant it needs — the reduced `display` copy
 * when that is sharp enough at the current zoom, otherwise the `full` original —
 * only while its page is mounted (the editor mounts pages near the viewport, the
 * sidebar mounts visible thumbnails). The file is read from storage once per
 * variant, the browser decodes it once for every <img> using the URL, and the URL
 * is revoked shortly after the last user lets go.
 */
import { useEffect, useState } from 'react';
import { DISPLAY_MAX_EDGE } from '../model/imageFormat';
import { getImage, saveImage } from '../persistence/imageStore';
import { withDisplayCopy } from './decode';

export type Variant = 'display' | 'full';

interface Entry {
  refs: number;
  promise: Promise<string | null>;
  url: string | null;
  timer: ReturnType<typeof setTimeout> | null;
}

const entries = new Map<string, Entry>();
const RELEASE_DELAY = 20_000;

async function load(id: string, variant: Variant): Promise<string | null> {
  let rec = await getImage(id);
  if (!rec) return null;
  if (variant === 'display' && !rec.display && Math.max(rec.width, rec.height) > DISPLAY_MAX_EDGE) {
    // Restored or older records: make the reduced copy once and keep it.
    try {
      rec = await withDisplayCopy(rec);
      if (rec.display) void saveImage(rec).catch(() => undefined);
    } catch {
      /* fall back to the original */
    }
  }
  const part = variant === 'display' && rec.display ? rec.display : rec;
  return URL.createObjectURL(new Blob([part.data], { type: part.mime }));
}

export function acquireImageUrl(id: string, variant: Variant): Promise<string | null> {
  const key = `${id}:${variant}`;
  let e = entries.get(key);
  if (!e) {
    const entry: Entry = { refs: 0, url: null, timer: null, promise: Promise.resolve(null) };
    entry.promise = load(id, variant).then((u) => (entry.url = u)).catch(() => null);
    entries.set(key, (e = entry));
  }
  if (e.timer) {
    clearTimeout(e.timer);
    e.timer = null;
  }
  e.refs++;
  return e.promise;
}

export function releaseImageUrl(id: string, variant: Variant) {
  const key = `${id}:${variant}`;
  const e = entries.get(key);
  if (!e) return;
  e.refs = Math.max(0, e.refs - 1);
  if (e.refs === 0 && !e.timer) {
    e.timer = setTimeout(() => {
      if (e.refs > 0) return;
      entries.delete(key);
      if (e.url) URL.revokeObjectURL(e.url);
    }, RELEASE_DELAY);
  }
}

/** Forget cached URLs for an image (after its file was deleted). */
export function dropImageUrls(id: string) {
  for (const v of ['display', 'full'] as const) {
    const key = `${id}:${v}`;
    const e = entries.get(key);
    if (e && e.refs === 0) {
      if (e.timer) clearTimeout(e.timer);
      if (e.url) URL.revokeObjectURL(e.url);
      entries.delete(key);
    }
  }
}

/** For tests and diagnostics: how many URLs are alive. */
export const liveImageUrlCount = () => [...entries.values()].filter((e) => e.url).length;

/**
 * The URL to show an image with. While a different variant loads, the previous
 * one stays on screen, so zooming never blanks the picture.
 */
export function useImageUrl(assetId: string, variant: Variant, active = true): { url: string | null; missing: boolean } {
  const [state, setState] = useState<{ url: string | null; missing: boolean; key: string | null }>({ url: null, missing: false, key: null });
  useEffect(() => {
    if (!active) return;
    let alive = true;
    acquireImageUrl(assetId, variant).then((url) => {
      if (alive) setState({ url, missing: !url, key: `${assetId}:${variant}` });
    });
    return () => {
      alive = false;
      releaseImageUrl(assetId, variant);
    };
  }, [assetId, variant, active]);
  return { url: state.url, missing: state.missing };
}

/** Which variant an image needs: the display copy unless the picture is shown larger than it. */
export function variantFor(o: { width: number; height: number; crop: { w: number; h: number }; sourceWidth: number; sourceHeight: number }, zoom: number): Variant {
  if (Math.max(o.sourceWidth, o.sourceHeight) <= DISPLAY_MAX_EDGE) return 'full';
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const shownLongEdge = Math.max(o.width / o.crop.w, o.height / o.crop.h) * zoom * dpr;
  return shownLongEdge > DISPLAY_MAX_EDGE * 1.05 ? 'full' : 'display';
}
