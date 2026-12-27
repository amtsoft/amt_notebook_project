/**
 * An image on a page. The <img> stays mounted while the image is moved, resized
 * or rotated (only its CSS changes), so the browser decodes it once. Selection
 * handles and the toolbar are drawn separately, above every object
 * (ImageSelection), so the stacking order of the image itself stays visible.
 */
import { memo, useContext, useRef } from 'react';
import { aabb, frameAtAabb, frameOf } from '../model/imageGeom';
import type { ImageObject } from '../model/types';
import { GuideContext, startObjectDrag } from '../editor/objectDrag';
import { Icon } from '../ui/Icon';
import { useImageUrl, variantFor } from './assetUrls';
import { setImagePreview, useImagePreview, withPreview } from './preview';

interface Props {
  obj: ImageObject;
  zoom: number;
  editable: boolean;
  selected: boolean;
  /** Sidebar thumbnails: reduced copy, no interaction. */
  thumb?: boolean;
  onSelect?: () => void;
  onCommit?: (o: ImageObject, label: string) => void;
}

/** CSS that shows the crop window of the source image inside the frame. */
export function cropStyle(crop: ImageObject['crop']): React.CSSProperties {
  return {
    left: `${(-crop.x / crop.w) * 100}%`,
    top: `${(-crop.y / crop.h) * 100}%`,
    width: `${100 / crop.w}%`,
    height: `${100 / crop.h}%`,
  };
}

export const ImageView = memo(function ImageView({ obj, zoom, editable, selected, thumb, onSelect, onCommit }: Props) {
  const preview = useImagePreview(obj.id);
  const o = withPreview(obj, preview);
  const { url, missing } = useImageUrl(obj.assetId, thumb ? 'display' : variantFor(o, zoom));
  const rootRef = useRef<HTMLDivElement>(null);
  const guides = useContext(GuideContext);
  const b = aabb(frameOf(o));

  const onPointerDown = (e: React.PointerEvent) => {
    if (!editable || thumb || e.button !== 0) return;
    onSelect?.();
    // On touch, the first tap selects (so swiping over a picture still scrolls); dragging moves once selected.
    if (e.pointerType === 'touch' && !selected) return;
    const start = frameOf(obj);
    startObjectDrag({
      e,
      objectEl: rootRef.current!,
      x: obj.x,
      y: obj.y,
      zoom,
      mode: 'move',
      guides,
      rect: aabb(start),
      clampToPage: true,
      onPreview: (r) => {
        const f = frameAtAabb(start, r.x, r.y);
        setImagePreview(obj.id, { x: f.x, y: f.y });
      },
      onEnd: (r) => {
        setImagePreview(obj.id, null);
        if (!r) return;
        const f = frameAtAabb(start, r.x, r.y);
        if (f.x !== obj.x || f.y !== obj.y) onCommit?.({ ...obj, x: f.x, y: f.y }, 'Move image');
      },
    });
  };

  return (
    <div
      ref={rootRef}
      className={`image-obj${editable ? ' editable' : ''}${selected ? ' selected' : ''}${preview?.editingCrop ? ' cropping' : ''}`}
      data-object-id={obj.id}
      data-bbox={`${b.x} ${b.y} ${b.w} ${b.h}`}
      role={thumb ? undefined : 'img'}
      aria-label={thumb ? undefined : `Image: ${obj.name || 'picture'}`}
      style={{ left: o.x, top: o.y, width: o.width, height: o.height, transform: o.rotation ? `rotate(${o.rotation}deg)` : undefined }}
      onPointerDown={onPointerDown}
    >
      <div className="image-clip">
        {url ? (
          <img src={url} alt="" draggable={false} decoding="async" style={cropStyle(o.crop)} />
        ) : missing ? (
          <div className="image-missing">
            <Icon name="image" size={20} />
            <span>Image unavailable</span>
          </div>
        ) : null}
      </div>
    </div>
  );
});
