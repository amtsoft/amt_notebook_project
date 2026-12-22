/** "Position on page" commands for page objects, using their measured size. */
import { replaceObject } from '../model/notebook';
import { alignToPage, type PageAlign } from '../model/snap';
import { moveTable } from '../model/table';
import * as A from '../state/actions';
import { getState } from '../state/store';
import type { MenuItem } from '../ui/menu';

/** Align an object on its page. Size comes from the rendered object (tables grow with text, text boxes with content). */
export function alignObjectOnPage(nbId: string, pageId: string, objectId: string, cmd: PageAlign) {
  const el = document.querySelector<HTMLElement>(`.page-frame[data-page-id="${pageId}"] [data-object-id="${objectId}"]`);
  const page = el?.closest<HTMLElement>('.page-content');
  const obj = getState().notebooks[nbId]?.pages.find((p) => p.id === pageId)?.objects.find((o) => o.id === objectId);
  if (!el || !page || !obj) return;
  const { x, y } = alignToPage({ x: obj.x, y: obj.y, w: el.offsetWidth, h: el.offsetHeight }, { w: page.offsetWidth, h: page.offsetHeight }, cmd);
  if (x === obj.x && y === obj.y) return;
  if (obj.type === 'table') A.editTable(nbId, pageId, objectId, (t) => moveTable(t, x, y), 'Align on page');
  else A.editPage(nbId, pageId, (p) => replaceObject(p, { ...obj, x, y }), 'Align on page');
}

export function pageAlignMenu(nbId: string, pageId: string, objectId: string): MenuItem[] {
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
  ];
}
