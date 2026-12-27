/**
 * Transient geometry while an image is being moved, resized, rotated or cropped.
 * Only the image being manipulated (and its selection overlay) re-render on each
 * pointer move; the notebook store is updated once, when the gesture ends.
 */
import { useSyncExternalStore } from 'react';
import type { ImageObject } from '../model/types';

export type ImagePreview = Partial<Pick<ImageObject, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'crop'>> & { /** The crop editor is open: the overlay draws the picture instead. */ editingCrop?: boolean };

const previews = new Map<string, ImagePreview>();
const subs = new Map<string, Set<() => void>>();

export function setImagePreview(id: string, p: ImagePreview | null) {
  if (p) previews.set(id, p);
  else previews.delete(id);
  subs.get(id)?.forEach((f) => f());
}

export function useImagePreview(id: string): ImagePreview | undefined {
  return useSyncExternalStore(
    (cb) => {
      let set = subs.get(id);
      if (!set) subs.set(id, (set = new Set()));
      set.add(cb);
      return () => {
        set!.delete(cb);
        if (!set!.size) subs.delete(id);
      };
    },
    () => previews.get(id),
  );
}

export const withPreview = (o: ImageObject, p: ImagePreview | undefined): ImageObject => (p ? { ...o, ...p } : o);
