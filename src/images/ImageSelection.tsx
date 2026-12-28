/**
 * Selection chrome for one image: outline, corner resize handles, a rotation
 * handle, a compact toolbar and the crop editor. It is drawn above all page
 * objects, so it stays usable whatever the image's stacking order.
 *
 * Every gesture previews locally (preview store) and commits once, as one undo
 * step. Movement, resizing and rotation keep the image on its page.
 */
import { useEffect, useRef, useState } from 'react';
import {
  aabb, applyCrop, center, FULL_CROP, frameOf, fullImageFrame, MIN_CROP, resizeFromCorner, rotateTo, rotateVec, snapAngle, type Corner, type Frame,
} from '../model/imageGeom';
import type { ImageCrop, ImageObject } from '../model/types';
import { arrangeMenuItems, pageAlignMenu } from '../editor/objectAlign';
import { Icon, type IconName } from '../ui/Icon';
import { openMenuAt } from '../ui/menu';
import { useImageUrl, variantFor } from './assetUrls';
import { arrange, copyImage, deleteImageObject, duplicateImage, rotateImageQuarter, type SelectedImage } from './imageActions';
import { cropStyle } from './ImageView';
import { setImagePreview, useImagePreview, withPreview } from './preview';

interface Props {
  obj: ImageObject;
  zoom: number;
  page: { w: number; h: number };
  sel: SelectedImage;
  onCommit: (o: ImageObject, label: string) => void;
}

type CropHandle = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se' | 'move';
const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se'];
const CROP_HANDLES: CropHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const NUDGE = 1, NUDGE_BIG = 10;

/** Track a pointer from pointerdown until release; `move` gets the client delta. */
function track(e: React.PointerEvent, move: (dx: number, dy: number, ev: PointerEvent) => void, end: (ok: boolean) => void) {
  e.preventDefault();
  e.stopPropagation();
  const sx = e.clientX, sy = e.clientY, id = e.pointerId;
  (e.currentTarget as Element).setPointerCapture?.(id);
  const mv = (ev: PointerEvent) => ev.pointerId === id && move(ev.clientX - sx, ev.clientY - sy, ev);
  const isTouch = e.pointerType === 'touch';
  const stop = (ok: boolean) => {
    window.removeEventListener('pointermove', mv);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    window.removeEventListener('notebook:pinch-start', onPinch);
    end(ok);
  };
  const up = (ev: PointerEvent) => ev.pointerId === id && stop(ev.type === 'pointerup');
  // A second finger turned this touch into a pinch: abandon the gesture unchanged.
  const onPinch = () => isTouch && stop(false);
  window.addEventListener('pointermove', mv);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  window.addEventListener('notebook:pinch-start', onPinch);
}

export function ImageSelection({ obj, zoom, page, sel, onCommit }: Props) {
  const preview = useImagePreview(obj.id);
  const o = withPreview(obj, preview);
  const [crop, setCrop] = useState<ImageCrop | null>(null); // the crop editor's draft, when open
  const rootRef = useRef<HTMLDivElement>(null);
  const { url } = useImageUrl(obj.assetId, variantFor(o, zoom), crop !== null);

  // Keyboard focus for Delete, arrows, Escape and shortcuts; the page must not scroll to it.
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
  }, [obj.id]);
  // The toolbar's buttons change when the crop editor opens or closes: keep keyboard focus (Enter, Escape) here.
  const cropOpen = crop !== null;
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
  }, [cropOpen]);
  // Leaving the selection while cropping cancels the crop editor.
  useEffect(() => () => setImagePreview(obj.id, null), [obj.id]);

  const f = frameOf(o);
  const box = aabb(f);
  const inv = 1 / zoom;
  const commitFrame = (g: Frame, label: string) => onCommit({ ...obj, x: g.x, y: g.y, width: g.width, height: g.height, rotation: g.rotation }, label);

  /* ---------------- resize */
  const startResize = (e: React.PointerEvent, corner: Corner) => {
    const start = frameOf(obj);
    let last: Frame | null = null;
    track(
      e,
      (dx, dy, ev) => {
        last = resizeFromCorner(start, corner, dx / zoom, dy / zoom, !ev.shiftKey, page);
        setImagePreview(obj.id, { x: last.x, y: last.y, width: last.width, height: last.height });
      },
      (ok) => {
        setImagePreview(obj.id, null);
        if (ok && last) commitFrame(last, 'Resize image');
      },
    );
  };

  /* ---------------- rotate */
  const startRotate = (e: React.PointerEvent) => {
    const start = frameOf(obj);
    const pageEl = rootRef.current?.closest<HTMLElement>('.page-content');
    if (!pageEl) return;
    const r = pageEl.getBoundingClientRect();
    const { cx, cy } = center(start);
    const ccx = r.left + cx * zoom, ccy = r.top + cy * zoom;
    const a0 = Math.atan2(e.clientY - ccy, e.clientX - ccx);
    let last: Frame | null = null;
    track(
      e,
      (_dx, _dy, ev) => {
        const a = Math.atan2(ev.clientY - ccy, ev.clientX - ccx);
        const deg = snapAngle(start.rotation + ((a - a0) * 180) / Math.PI, ev.shiftKey ? { step: 15 } : { tolerance: 4 });
        const g = rotateTo(start, deg, page);
        if (!g) return; // would not fit on the page at this angle: keep the last valid one
        last = g;
        setImagePreview(obj.id, { x: g.x, y: g.y, rotation: g.rotation });
      },
      (ok) => {
        setImagePreview(obj.id, null);
        if (ok && last && last.rotation !== obj.rotation) commitFrame(last, 'Rotate image');
      },
    );
  };

  /* ---------------- crop editor */
  const openCrop = () => {
    setCrop({ ...obj.crop });
    setImagePreview(obj.id, { editingCrop: true });
  };
  const closeCrop = () => {
    setCrop(null);
    setImagePreview(obj.id, null);
  };
  const applyCropDraft = () => {
    if (!crop) return;
    const next = applyCrop(obj, crop, page);
    closeCrop();
    onCommit(next, 'Crop image');
  };
  const full = fullImageFrame(obj);
  const startCropDrag = (e: React.PointerEvent, h: CropHandle) => {
    if (!crop) return;
    const s = { ...crop };
    track(
      e,
      (dx, dy) => {
        const l = rotateVec(dx / zoom, dy / zoom, -obj.rotation);
        const fx = l.x / full.width, fy = l.y / full.height;
        let { x, y, w, h: hh } = s;
        if (h === 'move') {
          x = Math.min(Math.max(0, s.x + fx), 1 - s.w);
          y = Math.min(Math.max(0, s.y + fy), 1 - s.h);
        } else {
          if (h.includes('w')) {
            x = Math.min(Math.max(0, s.x + fx), s.x + s.w - MIN_CROP);
            w = s.w - (x - s.x);
          }
          if (h.includes('e')) w = Math.min(Math.max(MIN_CROP, s.w + fx), 1 - s.x);
          if (h.includes('n')) {
            y = Math.min(Math.max(0, s.y + fy), s.y + s.h - MIN_CROP);
            hh = s.h - (y - s.y);
          }
          if (h.includes('s')) hh = Math.min(Math.max(MIN_CROP, s.h + fy), 1 - s.y);
        }
        setCrop({ x, y, w, h: hh });
      },
      () => {},
    );
  };

  /* ---------------- keyboard */
  const onKeyDown = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (crop) {
      if (e.key === 'Escape') closeCrop();
      else if (e.key === 'Enter') applyCropDraft();
      else return;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') deleteImageObject(sel);
    else if (mod && (e.key === 'd' || e.key === 'D')) duplicateImage(sel);
    else if (mod && (e.key === ']' || e.key === '}')) arrange(sel.notebookId, sel.pageId, obj.id, e.shiftKey ? 'front' : 'forward');
    else if (mod && (e.key === '[' || e.key === '{')) arrange(sel.notebookId, sel.pageId, obj.id, e.shiftKey ? 'back' : 'backward');
    else if (e.key.startsWith('Arrow') && !mod) {
      const d = e.shiftKey ? NUDGE_BIG : NUDGE;
      const dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0;
      const dy = e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0;
      const b = aabb(frameOf(obj));
      const nx = Math.min(Math.max(0, b.x + dx), Math.max(0, page.w - b.w)) - b.x;
      const ny = Math.min(Math.max(0, b.y + dy), Math.max(0, page.h - b.h)) - b.y;
      if (nx || ny) onCommit({ ...obj, x: Math.round((obj.x + nx) * 100) / 100, y: Math.round((obj.y + ny) * 100) / 100 }, 'Move image');
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  /* ---------------- toolbar */
  const btn = (icon: IconName, label: string, onClick: (el: HTMLElement) => void, extra = '') => (
    <button className={`obj-handle${extra}`} aria-label={label} title={label} onClick={(e) => onClick(e.currentTarget)}>
      <Icon name={icon} size={13} />
    </button>
  );
  // The toolbar sits above the image's bounding box, or below it near the top of the page.
  const below = box.y * zoom < 84;
  const rightSide = box.x + box.w / 2 > page.w / 2;
  const toolbar = (
    <div
      className="img-toolbar"
      role="toolbar"
      aria-label={crop ? 'Crop image' : 'Image'}
      style={{
        // Anchored on the side with more room, so it is not cut off at the page edge.
        ...(rightSide ? { right: Math.max(0, page.w - (box.x + box.w)) } : { left: Math.max(0, box.x) }),
        top: below ? box.y + box.h : box.y,
        // Above the rotation handle (or just below the image near the top of the page).
        transform: below ? `scale(${inv}) translateY(8px)` : `scale(${inv}) translateY(calc(-100% - 40px))`,
        transformOrigin: rightSide ? 'top right' : 'top left',
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {crop ? (
        <>
          <span className="img-toolbar-label">Crop</span>
          <button className="obj-handle text" onClick={() => setCrop({ ...FULL_CROP })}>Reset</button>
          <button className="obj-handle text" onClick={closeCrop}>Cancel</button>
          <button className="obj-handle text primary" onClick={applyCropDraft}>
            <Icon name="check" size={12} /> Done
          </button>
        </>
      ) : (
        <>
          {btn('crop', 'Crop image', openCrop)}
          {btn('rotateLeft', 'Rotate left 90°', () => rotateImageQuarter(sel, -1))}
          {btn('rotateRight', 'Rotate right 90°', () => rotateImageQuarter(sel, 1))}
          {btn('duplicate', 'Duplicate image (Ctrl/⌘ D)', () => duplicateImage(sel))}
          {btn('layers', 'Arrange (stacking order)', (el) => openMenuAt(el, arrangeMenuItems(sel.notebookId, sel.pageId, obj.id)))}
          {btn('alignMiddle', 'Position image on page', (el) => openMenuAt(el, pageAlignMenu(sel.notebookId, sel.pageId, obj.id, false)))}
          <span className="img-toolbar-sep" />
          {btn('copy', 'Copy image (Ctrl/⌘ C)', () => copyImage(sel, false))}
          {btn('cut', 'Cut image (Ctrl/⌘ X)', () => copyImage(sel, true))}
          {btn('trash', 'Delete image', () => deleteImageObject(sel), ' danger')}
        </>
      )}
    </div>
  );

  const handleSize = `${10 * inv}px`;
  return (
    <div ref={rootRef} className="img-sel-layer" tabIndex={-1} onKeyDown={onKeyDown} aria-label="Selected image" data-selected-image={obj.id}>
      {crop ? (
        // Crop editor: the whole picture faded, the kept part at full strength, with handles.
        <div
          className="img-crop-full"
          style={{ left: full.cx - full.width / 2, top: full.cy - full.height / 2, width: full.width, height: full.height, transform: full.rotation ? `rotate(${full.rotation}deg)` : undefined }}
        >
          {url && <img className="img-crop-ghost" src={url} alt="" draggable={false} />}
          <div
            className="img-crop-window"
            style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%`, borderWidth: 1.5 * inv }}
            onPointerDown={(e) => startCropDrag(e, 'move')}
          >
            <div className="image-clip">{url && <img src={url} alt="" draggable={false} style={cropStyle(crop)} />}</div>
            {CROP_HANDLES.map((h) => (
              <span key={h} className={`crop-handle ${h}`} style={{ width: handleSize, height: handleSize }} aria-label={`Crop ${h}`} onPointerDown={(e) => startCropDrag(e, h)} />
            ))}
          </div>
        </div>
      ) : (
        <div className="img-sel" style={{ left: f.x, top: f.y, width: f.width, height: f.height, transform: f.rotation ? `rotate(${f.rotation}deg)` : undefined, outlineWidth: 1.5 * inv }}>
          {CORNERS.map((c) => (
            <span key={c} className={`img-handle ${c}`} style={{ width: handleSize, height: handleSize }} aria-label={`Resize from ${c} corner`} title="Drag to resize · Shift: free aspect ratio" onPointerDown={(e) => startResize(e, c)} />
          ))}
          <span className="img-rotate-stem" style={{ height: 18 * inv, width: inv }} />
          <span className="img-rotate" style={{ width: 14 * inv, height: 14 * inv, top: -(18 + 14) * inv, borderWidth: 1.5 * inv }} aria-label="Rotate image" title="Drag to rotate · snaps to right angles · Shift: 15° steps" onPointerDown={startRotate} />
        </div>
      )}
      {toolbar}
    </div>
  );
}
