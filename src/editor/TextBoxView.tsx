/** Typed note block placed on a page. */
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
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
}

export const TextBoxView = memo(function TextBoxView({ obj, zoom, editable, selected, onSelect, onCommit, onDelete }: Props) {
  const [text, setText] = useState(obj.text);
  const [preview, setPreview] = useState<Partial<TextObject> | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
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
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX, sy = e.clientY;
    let last: Partial<TextObject> | null = null;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / zoom, dy = (ev.clientY - sy) / zoom;
      last = mode === 'move' ? { x: Math.round(obj.x + dx), y: Math.round(obj.y + dy) } : { width: Math.max(80, Math.round(obj.width + dx)) };
      setPreview(last);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setPreview(null);
      if (last) onCommit({ ...obj, ...last }, mode === 'move' ? 'Move text' : 'Resize text');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  return (
    <div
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
