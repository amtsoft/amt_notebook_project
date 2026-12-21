/** Ghost that follows the pointer while a tab or notebook is being dragged. */
import { Icon } from '../ui/Icon';
import { useDrag } from './dnd';

export function DragLayer() {
  const d = useDrag();
  if (!d) return null;
  const t = d.target;
  const hint = !t
    ? 'Drop on the tab row or a pane'
    : t.kind === 'insert'
      ? d.payload.kind === 'tab' ? 'Move tab here' : 'Open in a new tab here'
      : t.kind === 'tab'
        ? t.armed ? 'Release to split with this tab' : 'Keep holding to split'
        : `Split: open on the ${t.side}`;
  return (
    <div className="drag-ghost" style={{ transform: `translate(${d.x + 14}px, ${d.y + 10}px)` }} aria-hidden="true">
      <Icon name={d.payload.kind === 'tab' ? 'file' : 'notebook'} />
      <span className="drag-ghost-title">{d.payload.label}</span>
      <span className="drag-ghost-hint">{hint}</span>
    </div>
  );
}
