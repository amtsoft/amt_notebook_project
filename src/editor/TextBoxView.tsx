/** Typed note block placed on a page. */
import { memo, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { GuideContext, startObjectDrag } from './objectDrag';

const MIN_TEXT_WIDTH = 80;
import type { TextObject } from '../model/types';
import { Icon } from '../ui/Icon';

interface Props {
  obj: TextObject;
  zoom: number;
  editable: boolean;
  selected: boolean;
  onSelect: (selected: boolean) => void;
  onCommit: (o: TextObject, label: string) => void;
  onDelete: () => void;
  /** Opens the position-on-page menu at the given button. */
  onPositionMenu?: (anchor: Element) => void;
}

export const TextBoxView = memo(function TextBoxView({ obj, zoom, editable, selected, onSelect, onCommit, onDelete, onPositionMenu }: Props) {
  const [text, setText] = useState(obj.text);
  const [preview, setPreview] = useState<Partial<TextObject> | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const guides = useContext(GuideContext);
  useEffect(() => setText(obj.text), [obj.text]);

  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${el.scrollHeight}px`;
  }, [text, obj.width, preview?.width, obj.fontSize, editable]);

  useEffect(() => {
    if (selected && editable && ta.current && document.activeElement !== ta.current) ta.current.focus({ preventScroll: true });
  }, [selected, editable]);

  const o = preview ? { ...obj, ...preview } : obj;

  const drag = (e: React.PointerEvent, mode: 'move' | 'width') => {
    const el = rootRef.current;
    if (!el) return;
    startObjectDrag({
      e,
      objectEl: el,
      x: obj.x,
      y: obj.y,
      zoom,
      mode: mode === 'move' ? 'move' : 'resize-right',
      guides,
      onPreview: (r) => setPreview(mode === 'move' ? { x: r.x, y: r.y } : { width: Math.max(MIN_TEXT_WIDTH, Math.round(r.w * 100) / 100) }),
      onEnd: (r) => {
        setPreview(null);
        if (!r) return;
        if (mode === 'move') {
          if (r.x !== obj.x || r.y !== obj.y) onCommit({ ...obj, x: Math.round(r.x * 100) / 100, y: Math.round(r.y * 100) / 100 }, 'Move text');
        } else {
          const width = Math.max(MIN_TEXT_WIDTH, Math.round(r.w * 100) / 100);
          if (width !== obj.width) onCommit({ ...obj, width }, 'Resize text');
        }
      },
    });
  };

  return (
    <div
      ref={rootRef}
      data-object-id={obj.id}
      className={`text-obj${selected && editable ? ' selected' : ''}`}
      style={{ left: o.x, top: o.y, width: o.width, fontSize: o.fontSize }}
    >
      {selected && editable && (
        <div className="obj-toolbar" onPointerDown={(e) => e.preventDefault()}>
          <button className="obj-handle" aria-label="Move text box" title="Drag to move" onPointerDown={(e) => drag(e, 'move')}>
            <Icon name="move" size={12} />
          </button>
          <button className="obj-handle" aria-label="Smaller text" title="Smaller text" onClick={() => onCommit({ ...obj, fontSize: Math.max(10, obj.fontSize - 2) }, 'Text size')}>A−</button>
          <button className="obj-handle" aria-label="Larger text" title="Larger text" onClick={() => onCommit({ ...obj, fontSize: Math.min(48, obj.fontSize + 2) }, 'Text size')}>A+</button>
          {onPositionMenu && (
            <button className="obj-handle" aria-label="Position text box on page" title="Position on page" onClick={(e) => onPositionMenu(e.currentTarget)}>
              <Icon name="alignMiddle" size={12} />
            </button>
          )}
          <button className="obj-handle danger" aria-label="Delete text box" title="Delete text box" onClick={onDelete}>
            <Icon name="trash" size={12} />
          </button>
        </div>
      )}
      {editable ? (
        <textarea
          ref={ta}
          className="text-editor"
          value={text}
          rows={1}
          placeholder="Type here"
          aria-label="Text box"
          onFocus={() => onSelect(true)}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            if (text !== obj.text) onCommit({ ...obj, text }, 'Edit text');
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur();
          }}
        />
      ) : (
        <div className="text-static">{obj.text || '\u00a0'}</div>
      )}
      {selected && editable && <div className="width-handle" title="Drag to change width" onPointerDown={(e) => drag(e, 'width')} />}
    </div>
  );
});
