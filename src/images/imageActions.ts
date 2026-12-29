/**
 * Image commands: insert from files or the clipboard, copy/cut/paste between
 * pages, duplicate, delete, rotate, stacking order and file clean-up.
 * Every change to a page goes through A.editPage, so each command is one undo step.
 */
import { addObject, arrangeObject, insertObjectAfter, referencedImageIds, removeObject, replaceObject, type ArrangeOp } from '../model/notebook';
import { newId } from '../model/ids';
import { FULL_CROP, frameOf, offsetForCopy, placeImage, rotateQuarter } from '../model/imageGeom';
import { pageDims } from '../model/pdf';
import { tableSize } from '../model/table';
import type { ImageAssetRecord, ImageObject, Notebook, Page, PageObject } from '../model/types';
import { activePane } from '../model/workspace';
import { allImageIds, deleteUnusedImages, getImage, hasImage, saveImage } from '../persistence/imageStore';
import { ensureSpaceFor, StorageFullError } from '../persistence/pdfStore';
import * as A from '../state/actions';
import * as H from '../state/history';
import { getState } from '../state/store';
import { dropImageUrls } from './assetUrls';
import { ImageImportError, prepareImage } from './decode';

/* ---------------------------------------------------- selection (shared with the clipboard handlers) */

export interface SelectedImage {
  paneId: string;
  notebookId: string;
  pageId: string;
  id: string;
}
let selected: SelectedImage | null = null;
/** Set (or, for `paneId`, clear) the selected image; a pane only clears its own selection. */
export function setSelectedImage(s: SelectedImage | null, paneId?: string) {
  if (s) selected = s;
  else if (!paneId || selected?.paneId === paneId) selected = null;
}
/** The image selected in the active pane, if any. */
export function getSelectedImage(): SelectedImage | null {
  const pane = activePane(getState().workspace);
  return selected && pane && pane.id === selected.paneId ? selected : null;
}

/** Ask a pane to select an object (or clear its selection). */
export function selectObject(paneId: string, pageId: string, objectId: string | null, kind: 'image' | 'table' | 'text' | 'none' = 'image') {
  window.dispatchEvent(new CustomEvent('notebook:select-object', { detail: { paneId, pageId, objectId, kind: objectId ? kind : 'none' } }));
}

/* ---------------------------------------------------- target page */

interface Target {
  paneId: string;
  nb: Notebook;
  page: Page;
  dims: { width: number; height: number };
}

/** The page images are inserted or pasted onto: the active pane's current page. */
function targetPage(): Target | null {
  const s = getState();
  const pane = activePane(s.workspace);
  if (!pane) {
    A.notify('Open a notebook first.', 'error');
    return null;
  }
  if (pane.locked) {
    A.notify('This pane is read-only. Choose “Enable editing” in the pane header to add images.', 'error');
    return null;
  }
  const nb = s.notebooks[pane.notebookId];
  const page = nb?.pages.find((p) => p.id === pane.pageId) ?? nb?.pages[0];
  if (!nb || !page) return null;
  return { paneId: pane.id, nb, page, dims: pageDims(nb, page) };
}

function objectBottom(o: PageObject): number {
  if (o.type === 'table') return o.y + tableSize(o).height;
  if (o.type === 'image') return o.y + o.height;
  return o.y + o.fontSize * 1.5 * Math.max(1, o.text.split('\n').length);
}

const pageNow = (nbId: string, pageId: string) => getState().notebooks[nbId]?.pages.find((p) => p.id === pageId);

/* ---------------------------------------------------- inserting */

/** Store a prepared record unless an identical file is already stored. */
async function store(rec: ImageAssetRecord) {
  if (await hasImage(rec.id)) return;
  await ensureSpaceFor(rec.size + (rec.display?.data.byteLength ?? 0));
  await saveImage(rec);
}

/**
 * Insert image files on the active page, each as one undo step. Files that
 * cannot be used are reported individually; the others still go in.
 */
export async function insertImageFiles(files: (File | Blob)[], at?: { y?: number }): Promise<string[]> {
  const t = targetPage();
  if (!t) return [];
  const added: string[] = [];
  let y = at?.y ?? Math.max(56, ...t.page.objects.map(objectBottom)) + 28;
  for (const file of files) {
    const name = (file as File).name || 'Pasted image';
    try {
      const rec = await prepareImage(file, name);
      await store(rec);
      const page = pageNow(t.nb.id, t.page.id);
      if (!page) break;
      const f = placeImage({ w: rec.width, h: rec.height }, { w: t.dims.width, h: t.dims.height }, y);
      const occupied = page.objects.filter((o): o is ImageObject => o.type === 'image').map(frameOf);
      const g = offsetForCopy(f, occupied, { w: t.dims.width, h: t.dims.height }, 24);
      const obj: ImageObject = { type: 'image', id: newId('img'), assetId: rec.id, ...g, crop: { ...FULL_CROP }, sourceWidth: rec.width, sourceHeight: rec.height, name: rec.name };
      A.editPage(t.nb.id, t.page.id, (p) => addObject(p, obj), 'Insert image');
      added.push(obj.id);
      y = g.y + 24;
    } catch (e) {
      const msg = e instanceof ImageImportError || e instanceof StorageFullError ? e.message : `“${name}” could not be inserted: ${(e as Error)?.message ?? 'unknown error'}`;
      A.notify(msg, 'error');
    }
  }
  if (added.length) {
    A.setTools({ tool: 'select' });
    A.navigatePane(t.paneId, t.page.id, { objectId: added[added.length - 1] });
    selectObject(t.paneId, t.page.id, added[added.length - 1]);
    if (added.length > 1) A.notify(`Inserted ${added.length} images`);
  }
  return added;
}

export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif';

/** Open the device's file picker and insert the chosen images. */
export function chooseImageFiles() {
  if (!targetPage()) return;
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = IMAGE_ACCEPT;
  input.multiple = true;
  input.onchange = () => {
    const files = Array.from(input.files ?? []);
    if (files.length) void insertImageFiles(files);
  };
  input.click();
}

/* ---------------------------------------------------- clipboard */

/** Custom clipboard type, so copies can be pasted within the app (other tabs included) without re-reading pixels. */
export const CLIPBOARD_MIME = 'application/x-amt-notebook-objects';

interface ClipPayload {
  app: 'amt-notebook';
  objects: ImageObject[];
}

/** Last copied or cut images, for the Paste command (which cannot read the system clipboard everywhere). */
let appClipboard: ImageObject[] | null = null;
export const imageClipboard = () => appClipboard;

function findImage(nbId: string, pageId: string, id: string): ImageObject | undefined {
  const o = pageNow(nbId, pageId)?.objects.find((x) => x.id === id);
  return o?.type === 'image' ? o : undefined;
}

/**
 * Copy (or cut) an image. With a clipboard event (Ctrl/⌘ C or X) the object is
 * also written to the system clipboard in the app's own format; toolbar buttons
 * trigger that event too where the browser allows.
 */
export function copyImage(sel: SelectedImage, cut: boolean, e?: ClipboardEvent): boolean {
  const o = findImage(sel.notebookId, sel.pageId, sel.id);
  if (!o) return false;
  // Cutting changes the page: a read-only pane only copies.
  if (cut && A.isReadOnlyFor(sel.notebookId, sel.paneId)) cut = false;
  appClipboard = [o];
  if (e?.clipboardData) {
    const payload: ClipPayload = { app: 'amt-notebook', objects: [o] };
    e.clipboardData.setData(CLIPBOARD_MIME, JSON.stringify(payload));
    e.preventDefault();
  } else {
    // Toolbar button: ask the browser for a copy event so other tabs can paste it too.
    try {
      const handler = (ev: ClipboardEvent) => {
        ev.clipboardData?.setData(CLIPBOARD_MIME, JSON.stringify({ app: 'amt-notebook', objects: [o] } satisfies ClipPayload));
        ev.preventDefault();
      };
      document.addEventListener('copy', handler, { once: true, capture: true });
      document.execCommand('copy');
      document.removeEventListener('copy', handler, { capture: true });
    } catch {
      /* the in-app clipboard still works */
    }
  }
  if (cut) {
    A.inPane(sel.paneId, () => A.editPage(sel.notebookId, sel.pageId, (p) => removeObject(p, o.id), 'Cut image'));
    selectObject(sel.paneId, sel.pageId, null);
    A.notify('Image cut. Paste it on any page with Ctrl/⌘ V.');
  } else {
    A.notify('Image copied');
  }
  return true;
}

function parsePayload(text: string): ImageObject[] | null {
  try {
    const p = JSON.parse(text) as ClipPayload;
    if (p?.app !== 'amt-notebook' || !Array.isArray(p.objects)) return null;
    const ok = p.objects.filter((o) => o && o.type === 'image' && typeof o.assetId === 'string' && o.width > 0 && o.height > 0);
    return ok.length ? ok : null;
  } catch {
    return null;
  }
}

/** Paste image objects onto the active page (reusing their stored files). */
export async function pasteImageObjects(objects: ImageObject[]): Promise<string[]> {
  const t = targetPage();
  if (!t) return [];
  const usable: ImageObject[] = [];
  for (const o of objects) if (await hasImage(o.assetId)) usable.push(o);
  if (!usable.length) {
    A.notify('The copied image is not available in this browser. Insert the file instead.', 'error');
    return [];
  }
  const ids: string[] = [];
  const pageSize = { w: t.dims.width, h: t.dims.height };
  for (const o of usable) {
    const page = pageNow(t.nb.id, t.page.id);
    if (!page) break;
    const occupied = page.objects.filter((x): x is ImageObject => x.type === 'image').map(frameOf);
    const g = offsetForCopy(frameOf(o), occupied, pageSize);
    const copy: ImageObject = { ...o, ...g, id: newId('img') };
    A.editPage(t.nb.id, t.page.id, (p) => addObject(p, copy), 'Paste image');
    ids.push(copy.id);
  }
  if (ids.length) {
    A.setTools({ tool: 'select' });
    selectObject(t.paneId, t.page.id, ids[ids.length - 1]);
  }
  return ids;
}

/** Paste from the system clipboard event: app objects first, then image files (screenshots, copied photos). */
export function handlePasteEvent(e: ClipboardEvent): boolean {
  const data = e.clipboardData;
  if (!data) return false;
  const custom = data.getData(CLIPBOARD_MIME);
  const objects = custom ? parsePayload(custom) : null;
  if (objects) {
    e.preventDefault();
    void pasteImageObjects(objects);
    return true;
  }
  const files = Array.from(data.files ?? []).filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name));
  const fromItems = files.length ? files : Array.from(data.items ?? []).filter((i) => i.kind === 'file' && i.type.startsWith('image/')).map((i) => i.getAsFile()).filter((f): f is File => !!f);
  if (fromItems.length) {
    e.preventDefault();
    void insertImageFiles(fromItems);
    return true;
  }
  if (!data.types.length && appClipboard) {
    e.preventDefault();
    void pasteImageObjects(appClipboard);
    return true;
  }
  return false;
}

/**
 * The toolbar's Paste command: the last copied image, otherwise an image on
 * the system clipboard where the browser lets the page read it.
 */
export async function pasteFromToolbar() {
  if (appClipboard) return pasteImageObjects(appClipboard);
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const type = item.types.find((t) => t.startsWith('image/'));
      if (type) return insertImageFiles([await item.getType(type)]);
    }
    A.notify('There is no image on the clipboard.', 'info');
  } catch {
    A.notify('There is no copied image. Copy one first, or press Ctrl/⌘ V to paste a screenshot.', 'info');
  }
  return [];
}

/* ---------------------------------------------------- editing commands */

export function commitImage(nbId: string, pageId: string, o: ImageObject, label: string) {
  const cur = findImage(nbId, pageId, o.id);
  if (!cur || JSON.stringify(cur) === JSON.stringify(o)) return;
  A.editPage(nbId, pageId, (p) => replaceObject(p, o), label);
}

export function duplicateImage(sel: SelectedImage) {
  A.inPane(sel.paneId, () => duplicateImageIn(sel));
}
function duplicateImageIn(sel: SelectedImage) {
  const o = findImage(sel.notebookId, sel.pageId, sel.id);
  const nb = getState().notebooks[sel.notebookId];
  const page = pageNow(sel.notebookId, sel.pageId);
  if (!o || !nb || !page) return;
  const d = pageDims(nb, page);
  const occupied = page.objects.filter((x): x is ImageObject => x.type === 'image').map(frameOf);
  const copy: ImageObject = { ...o, ...offsetForCopy(frameOf(o), occupied, { w: d.width, h: d.height }), id: newId('img') };
  A.editPage(sel.notebookId, sel.pageId, (p) => insertObjectAfter(p, o.id, copy), 'Duplicate image');
  selectObject(sel.paneId, sel.pageId, copy.id);
}

export function deleteImageObject(sel: SelectedImage) {
  A.inPane(sel.paneId, () => A.editPage(sel.notebookId, sel.pageId, (p) => removeObject(p, sel.id), 'Delete image'));
  selectObject(sel.paneId, sel.pageId, null);
}

export function rotateImageQuarter(sel: SelectedImage, dir: 1 | -1) {
  A.inPane(sel.paneId, () => rotateImageQuarterIn(sel, dir));
}
function rotateImageQuarterIn(sel: SelectedImage, dir: 1 | -1) {
  const o = findImage(sel.notebookId, sel.pageId, sel.id);
  const nb = getState().notebooks[sel.notebookId];
  const page = pageNow(sel.notebookId, sel.pageId);
  if (!o || !nb || !page) return;
  const d = pageDims(nb, page);
  commitImage(sel.notebookId, sel.pageId, { ...o, ...rotateQuarter(frameOf(o), dir, { w: d.width, h: d.height }) }, 'Rotate image');
}

const ARRANGE_LABEL: Record<ArrangeOp, string> = { forward: 'Bring forward', backward: 'Send backward', front: 'Bring to front', back: 'Send to back' };

/** Change any object's stacking order (tables, text boxes and images share one order). */
export function arrange(nbId: string, pageId: string, objectId: string, op: ArrangeOp) {
  const before = pageNow(nbId, pageId);
  if (!before) return;
  if (arrangeObject(before, objectId, op) === before) {
    A.notify(op === 'front' || op === 'forward' ? 'Already at the front' : 'Already at the back', 'info');
    return;
  }
  A.editPage(nbId, pageId, (p) => arrangeObject(p, objectId, op), ARRANGE_LABEL[op]);
}

/* ---------------------------------------------------- unused files */

/** Every image file still needed: notebooks (Trash included), undo/redo history and the clipboard. */
export function imagesInUse(): Set<string> {
  const s = getState();
  const pages: Page[] = [];
  for (const nb of Object.values(s.notebooks)) pages.push(...nb.pages);
  pages.push(...H.allHistoryPages());
  const ids = referencedImageIds(pages);
  for (const o of appClipboard ?? []) ids.add(o.assetId);
  return ids;
}

/**
 * Remove stored files nothing uses. `only` limits it to particular files (those
 * of a notebook just deleted permanently); the start-up sweep instead removes
 * only files older than a day, since another open tab may be using newer ones.
 */
export async function cleanUpImages(minAgeMs = 0, only?: Set<string>) {
  const inUse = imagesInUse();
  if (only) for (const id of await allImageIds()) if (!only.has(id)) inUse.add(id);
  const removed = await deleteUnusedImages(inUse, minAgeMs);
  removed.forEach(dropImageUrls);
  return removed;
}

/** Records for a backup: the image files these notebooks use. */
export async function imageRecordsFor(notebooks: Notebook[]): Promise<{ records: ImageAssetRecord[]; missing: number }> {
  const ids = referencedImageIds(notebooks.flatMap((n) => n.pages));
  const records: ImageAssetRecord[] = [];
  let missing = 0;
  for (const id of ids) {
    const r = await getImage(id);
    if (r) records.push(r);
    else missing++;
  }
  return { records, missing };
}

export { allImageIds };
