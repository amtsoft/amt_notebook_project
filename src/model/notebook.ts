/** Pure notebook and page operations. */
import { PAGE_SIZES, PRESETS } from './catalog';
import { newId } from './ids';
import { createTable } from './table';
import {
  fail,
  ok,
  type CoverColor,
  type CoverMotif,
  type InkStroke,
  type Notebook,
  type OpResult,
  type Page,
  type PageObject,
  type PaperTemplateId,
} from './types';

export function createPage(template: PaperTemplateId, title = ''): Page {
  const now = Date.now();
  return {
    id: newId('pg'),
    title,
    template,
    bookmarked: false,
    objects: [],
    strokes: [],
    createdAt: now,
    modifiedAt: now,
  };
}

export interface NewNotebookOptions {
  title: string;
  color: CoverColor;
  motif: CoverMotif;
  collectionId: string | null;
  pageSizeId: string;
  template: PaperTemplateId;
  presetId?: string;
}

export function createNotebook(o: NewNotebookOptions): Notebook {
  const now = Date.now();
  const preset = PRESETS.find((p) => p.id === o.presetId) ?? PRESETS[0];
  const pageSize = PAGE_SIZES.find((s) => s.id === o.pageSizeId) ?? PAGE_SIZES[0];
  const pages: Page[] = [];
  for (const sp of preset.starterPages ?? []) {
    const page = createPage(sp.template ?? o.template, sp.title);
    if (sp.table) {
      const width = Math.min(pageSize.width - 96, sp.table.cols * 160);
      const table = createTable({
        x: 48,
        y: 96,
        rows: sp.table.rows,
        cols: sp.table.cols,
        colWidth: Math.floor(width / sp.table.cols),
        header: sp.table.header,
      });
      if (sp.table.header) table.cells = table.cells.map((c) => (c.row === 0 ? { ...c, background: '#efe9ff' } : c));
      page.objects.push(table);
    }
    pages.push(page);
  }
  if (pages.length === 0) pages.push(createPage(o.template));
  return {
    id: newId('nb'),
    title: o.title.trim() || 'Untitled notebook',
    cover: { color: o.color, motif: o.motif },
    collectionId: o.collectionId,
    favorite: false,
    pageSize,
    defaultTemplate: o.template,
    pages,
    createdAt: now,
    modifiedAt: now,
    lastOpenedAt: null,
    deletedAt: null,
    presetId: preset.id,
  };
}

export const pageLabel = (nb: Notebook, pageId: string | null): string => {
  const i = nb.pages.findIndex((p) => p.id === pageId);
  if (i < 0) return '';
  return nb.pages[i].title || `Page ${i + 1}`;
};

export function addPage(nb: Notebook, afterIndex = nb.pages.length - 1, template?: PaperTemplateId): { notebook: Notebook; page: Page } {
  const ref = nb.pages[afterIndex];
  const page = createPage(template ?? ref?.template ?? nb.defaultTemplate);
  const pages = [...nb.pages.slice(0, afterIndex + 1), page, ...nb.pages.slice(afterIndex + 1)];
  return { notebook: { ...nb, pages }, page };
}

export function deletePage(nb: Notebook, pageId: string): OpResult<Notebook> {
  if (nb.pages.length <= 1) return fail('A notebook needs at least one page.');
  if (!nb.pages.some((p) => p.id === pageId)) return fail('Page not found.');
  return ok({ ...nb, pages: nb.pages.filter((p) => p.id !== pageId) });
}

export function movePage(nb: Notebook, from: number, to: number): Notebook {
  if (from === to || from < 0 || from >= nb.pages.length) return nb;
  const pages = nb.pages.slice();
  const [p] = pages.splice(from, 1);
  pages.splice(Math.max(0, Math.min(pages.length, to)), 0, p);
  return { ...nb, pages };
}

export function duplicatePage(nb: Notebook, pageId: string): { notebook: Notebook; page: Page } | null {
  const i = nb.pages.findIndex((p) => p.id === pageId);
  if (i < 0) return null;
  const src = nb.pages[i];
  const now = Date.now();
  const copy: Page = {
    ...structuredCloneSafe(src),
    id: newId('pg'),
    title: src.title ? `${src.title} (copy)` : '',
    createdAt: now,
    modifiedAt: now,
  };
  copy.objects = copy.objects.map((o) => ({ ...o, id: newId(o.type === 'table' ? 'tbl' : 'txt') }));
  copy.strokes = copy.strokes.map((s) => ({ ...s, id: newId('stk') }));
  const pages = [...nb.pages.slice(0, i + 1), copy, ...nb.pages.slice(i + 1)];
  return { notebook: { ...nb, pages }, page: copy };
}

export function updatePageIn(nb: Notebook, pageId: string, fn: (p: Page) => Page): Notebook {
  let changed = false;
  const pages = nb.pages.map((p) => {
    if (p.id !== pageId) return p;
    const next = fn(p);
    if (next !== p) changed = true;
    return next;
  });
  return changed ? { ...nb, pages } : nb;
}

/* ---------------------------------------------------- page content */

export const touch = (p: Page): Page => ({ ...p, modifiedAt: Date.now() });

export const addStroke = (p: Page, s: InkStroke): Page => touch({ ...p, strokes: [...p.strokes, s] });

export const removeStrokes = (p: Page, ids: Set<string>): Page =>
  ids.size ? touch({ ...p, strokes: p.strokes.filter((s) => !ids.has(s.id)) }) : p;

export const addObject = (p: Page, o: PageObject): Page => touch({ ...p, objects: [...p.objects, o] });

export const replaceObject = (p: Page, o: PageObject): Page =>
  touch({ ...p, objects: p.objects.map((x) => (x.id === o.id ? o : x)) });

/** Removing an object never touches ink: strokes keep their page coordinates. */
export const removeObject = (p: Page, id: string): Page =>
  touch({ ...p, objects: p.objects.filter((x) => x.id !== id) });

/** Insert an object directly above another one in the stacking order (or on top). */
export const insertObjectAfter = (p: Page, afterId: string | null, o: PageObject): Page => {
  const i = afterId ? p.objects.findIndex((x) => x.id === afterId) : -1;
  if (i < 0) return addObject(p, o);
  const objects = [...p.objects];
  objects.splice(i + 1, 0, o);
  return touch({ ...p, objects });
};

export type ArrangeOp = 'forward' | 'backward' | 'front' | 'back';

/**
 * Change an object's place in the page's stacking order. The order is shared by
 * tables, text boxes and images (first = back). Returns the page unchanged when
 * the object is already there.
 */
export function arrangeObject(p: Page, id: string, op: ArrangeOp): Page {
  const i = p.objects.findIndex((x) => x.id === id);
  if (i < 0) return p;
  const last = p.objects.length - 1;
  const to = op === 'front' ? last : op === 'back' ? 0 : op === 'forward' ? Math.min(last, i + 1) : Math.max(0, i - 1);
  if (to === i) return p;
  const objects = [...p.objects];
  const [o] = objects.splice(i, 1);
  objects.splice(to, 0, o);
  return touch({ ...p, objects });
}

/** Image files (asset ids) used by these pages. */
export function referencedImageIds(pages: Iterable<Page>): Set<string> {
  const ids = new Set<string>();
  for (const p of pages) for (const o of p.objects) if (o.type === 'image') ids.add(o.assetId);
  return ids;
}

export function structuredCloneSafe<T>(v: T): T {
  return typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v));
}
