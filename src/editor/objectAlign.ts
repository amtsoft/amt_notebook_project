/** "Position on page" and "Arrange" commands for page objects, using their measured (or rotated) size. */
import { aabb, frameAtAabb, frameOf } from '../model/imageGeom';
import type { ArrangeOp } from '../model/notebook';
import { replaceObject } from '../model/notebook';
import { alignToPage, type PageAlign } from '../model/snap';
import { moveTable } from '../model/table';
import * as A from '../state/actions';
import { getState } from '../state/store';
import type { MenuItem } from '../ui/menu';
import { arrange } from '../images/imageActions';

/**
 * Align an object on its page. Size comes from the rendered object (tables grow
 * with text, text boxes with content); a rotated image uses its bounding box.
 */
export function alignObjectOnPage(nbId: string, pageId: string, objectId: string, cmd: PageAlign) {
  const el = document.querySelector<HTMLElement>(`.page-frame[data-page-id="${pageId}"] [data-object-id="${objectId}"]`);
  const page = el?.closest<HTMLElement>('.page-content');
  const obj = getState().notebooks[nbId]?.pages.find((p) => p.id === pageId)?.objects.find((o) => o.id === objectId);
  if (!el || !page || !obj) return;
  const pageSize = { w: page.offsetWidth, h: page.offsetHeight };
  if (obj.type === 'image') {
    const b = aabb(frameOf(obj));
    const { x, y } = alignToPage(b, pageSize, cmd);
    const f = frameAtAabb(frameOf(obj), x, y);
    if (f.x !== obj.x || f.y !== obj.y) A.editPage(nbId, pageId, (p) => replaceObject(p, { ...obj, x: f.x, y: f.y }), 'Align on page');
    return;
  }
  const { x, y } = alignToPage({ x: obj.x, y: obj.y, w: el.offsetWidth, h: el.offsetHeight }, pageSize, cmd);
  if (x === obj.x && y === obj.y) return;
  if (obj.type === 'table') A.editTable(nbId, pageId, objectId, (t) => moveTable(t, x, y), 'Align on page');
  else A.editPage(nbId, pageId, (p) => replaceObject(p, { ...obj, x, y }), 'Align on page');
}

export function arrangeMenuItems(nbId: string, pageId: string, objectId: string): MenuItem[] {
  const go = (op: ArrangeOp) => () => arrange(nbId, pageId, objectId, op);
  return [
    { heading: 'Arrange' },
    { label: 'Bring forward', icon: 'layerUp', shortcut: 'Ctrl ]', onSelect: go('forward') },
    { label: 'Send backward', icon: 'layerDown', shortcut: 'Ctrl [', onSelect: go('backward') },
    { label: 'Bring to front', icon: 'layerTop', shortcut: 'Ctrl Shift ]', onSelect: go('front') },
    { label: 'Send to back', icon: 'layerBottom', shortcut: 'Ctrl Shift [', onSelect: go('back') },
  ];
}

export function pageAlignMenu(nbId: string, pageId: string, objectId: string, withArrange = true): MenuItem[] {
  const go = (cmd: PageAlign) => () => alignObjectOnPage(nbId, pageId, objectId, cmd);
  return [
    { heading: 'Position on page' },
    { label: 'Centre on page', icon: 'alignMiddle', onSelect: go('center') },
    { label: 'Centre horizontally', icon: 'alignCenter', onSelect: go('hcenter') },
    { label: 'Centre vertically', icon: 'alignMiddle', onSelect: go('vcenter') },
    'separator',
    { label: 'Align to page left', icon: 'alignLeft', onSelect: go('left') },
    { label: 'Align to page right', icon: 'alignRight', onSelect: go('right') },
    { label: 'Align to page top', icon: 'alignTop', onSelect: go('top') },
    { label: 'Align to page bottom', icon: 'alignBottom', onSelect: go('bottom') },
    ...(withArrange ? (['separator', ...arrangeMenuItems(nbId, pageId, objectId)] as MenuItem[]) : []),
  ];
}
