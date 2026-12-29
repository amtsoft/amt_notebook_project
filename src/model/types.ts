/**
 * Notebook document model.
 *
 * Everything in this file is plain, serialisable data. Nothing here depends on
 * React, the DOM or IndexedDB, so the same format can be reused by a future
 * native client or a Rust engine.
 *
 * Coordinates: every position and size on a page is in "page units", where one
 * unit is one CSS pixel at 100% zoom (96 units per inch). Zoom never changes
 * stored coordinates.
 */

export type Id = string;
export type Timestamp = number; // ms since epoch

/* ------------------------------------------------------------------ Paper */

export type PaperTemplateId = 'blank' | 'ruled' | 'grid' | 'dots' | 'hanzi';

export interface PaperTemplate {
  id: PaperTemplateId;
  name: string;
  description: string;
  /** Spacing of the repeating pattern in page units. */
  spacing: number;
}

export interface PageSize {
  id: string;
  name: string;
  width: number;
  height: number;
}

/* ------------------------------------------------------------------ Covers */

export type CoverColor = 'lavender' | 'mint' | 'powder' | 'peach' | 'butter' | 'rose';
export type CoverMotif = 'plain' | 'dots' | 'waves' | 'stripes' | 'stars' | 'leaf' | 'grid';

export interface NotebookCover {
  color: CoverColor;
  motif: CoverMotif;
  /** Optional small image (data URL), e.g. the first page of an imported PDF. */
  image?: string;
}

/* ------------------------------------------------------------------ Ink */

export type InkTool = 'pen' | 'highlighter';

/**
 * A completed vector stroke. `points` is a flat array of [x, y, pressure]
 * triples in page units. When the input device reported no real pressure
 * `hasPressure` is false and every pressure value is 0.5.
 */
export interface InkStroke {
  id: Id;
  tool: InkTool;
  color: string;
  /** Base width in page units. Pressure scales this for pens. */
  width: number;
  points: number[];
  hasPressure: boolean;
  createdAt: Timestamp;
}

/* ------------------------------------------------------------------ Tables */

/**
 * One cell of a table, positioned by its top-left grid coordinate.
 * Merged cells span several rows/columns; every grid slot is covered by
 * exactly one cell (see model/table.ts for the invariant).
 */
export interface TableCell {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
  text: string;
  background?: string;
  /** Horizontal text alignment. Absent = 'left' (all cells before 0.2.2). */
  align?: HAlign;
  /** Vertical text alignment. Absent = 'top' (all cells before 0.2.2). */
  valign?: VAlign;
}

export type HAlign = 'left' | 'center' | 'right';
export type VAlign = 'top' | 'middle' | 'bottom';

export interface TableObject {
  type: 'table';
  id: Id;
  x: number;
  y: number;
  /** Column widths in page units. Length = column count. */
  colWidths: number[];
  /** Minimum row heights in page units. Length = row count. */
  rowHeights: number[];
  cells: TableCell[];
}

/** Alias required by the product spec. */
export type Table = TableObject;

/* ------------------------------------------------------------------ Text */

export interface TextObject {
  type: 'text';
  id: Id;
  x: number;
  y: number;
  width: number;
  text: string;
  fontSize: number;
}

/* ------------------------------------------------------------------ Images (0.4) */

/** Visible part of the source image, as fractions (0–1) of its width and height. */
export interface ImageCrop {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * A picture placed on a page. The binary data lives once in the `images` store
 * (`assetId` is a hash of its content), so duplicates and copies share it.
 * Geometry is in page units: (x, y, width, height) is the *unrotated* frame of
 * the visible (cropped) part, rotated by `rotation` degrees clockwise around its
 * centre. Cropping never discards pixels; it only changes `crop`.
 */
export interface ImageObject {
  type: 'image';
  id: Id;
  assetId: Id;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Degrees clockwise, 0 ≤ rotation < 360. */
  rotation: number;
  crop: ImageCrop;
  /** Pixel size of the whole source image after EXIF orientation. */
  sourceWidth: number;
  sourceHeight: number;
  /** Original file name, used as the accessible label. */
  name?: string;
}

/** Stored image file (`images` store, DB v3). Written once per distinct file. */
export interface ImageAssetRecord {
  id: Id;
  name: string;
  /** image/jpeg, image/png or image/webp (HEIC is converted to JPEG on import). */
  mime: string;
  size: number;
  width: number;
  height: number;
  data: ArrayBuffer;
  /** Reduced copy for on-screen display of very large images (created lazily). */
  display?: { mime: string; width: number; height: number; data: ArrayBuffer };
  createdAt: Timestamp;
}

/**
 * Any object placed on a page underneath the ink layer. The array order of
 * `Page.objects` is the stacking order (first = back), for every object type.
 */
export type PageObject = TableObject | TextObject | ImageObject;

/* ------------------------------------------------------------------ Pages */

/** A page of an imported PDF drawn underneath everything else on the page. */
export interface PdfBackground {
  kind: 'pdf';
  pdfId: Id;
  /** 0-based page index in the PDF. */
  pageIndex: number;
}

export interface Page {
  id: Id;
  /** Empty string means "show the default name" (Page N). */
  title: string;
  template: PaperTemplateId;
  /** Page size in page units when it differs from the notebook's (e.g. PDF pages). */
  size?: { width: number; height: number };
  /** Original document page shown as the background. Never modified by annotation. */
  background?: PdfBackground;
  bookmarked: boolean;
  objects: PageObject[];
  /** Ink is stored independently of objects and always drawn on top. */
  strokes: InkStroke[];
  createdAt: Timestamp;
  modifiedAt: Timestamp;
}

/* ------------------------------------------------------------------ Notebooks */

export interface Notebook {
  id: Id;
  title: string;
  cover: NotebookCover;
  collectionId: Id | null;
  favorite: boolean;
  pageSize: PageSize;
  defaultTemplate: PaperTemplateId;
  pages: Page[];
  createdAt: Timestamp;
  modifiedAt: Timestamp;
  lastOpenedAt: Timestamp | null;
  /** Set when moved to trash. */
  deletedAt: Timestamp | null;
  /** Preset used to create the notebook, for future discipline presets. */
  presetId?: string;
  /** Folder inside the notebook's collection (0.3). Absent/null = the collection's root. */
  folderId?: Id | null;
  /** Position for the "Custom order" sort within its location (0.3). */
  sortIndex?: number;
  /** Set for notebooks created by importing a PDF. */
  source?: { kind: 'pdf'; pdfId: Id; fileName: string; pageCount: number };
}

/**
 * An imported PDF file. Stored once in its own IndexedDB store, separate from
 * the notebook and its annotations, and never rewritten when ink is saved.
 */
export interface PdfFileRecord {
  id: Id;
  name: string;
  size: number;
  pageCount: number;
  data: ArrayBuffer;
  createdAt: Timestamp;
}

/**
 * A folder inside a collection (0.3). Folders nest through parentId; a
 * folder's whole subtree always belongs to the same collection.
 */
export interface Folder {
  id: Id;
  name: string;
  /**
   * Collection, or null for none (0.4). A sub-folder always has its top-level
   * folder's collection.
   */
  collectionId: Id | null;
  /** Parent folder, or null for a top-level folder. */
  parentId: Id | null;
  createdAt: Timestamp;
}

export interface Collection {
  id: Id;
  name: string;
  color: CoverColor;
  createdAt: Timestamp;
}

/* ------------------------------------------------------------------ Workspace */

/**
 * One view onto a notebook. A tab holds one or more panes; with two or more
 * the tab is a split view. Panes are independent: each has its own page,
 * scroll and zoom.
 */
export interface WorkspacePane {
  id: Id;
  notebookId: Id;
  pageId: Id | null;
  /** Scroll offset in screen pixels at the pane's zoom. */
  scrollTop: number;
  scrollLeft: number;
  /**
   * 0.5: scrollTop minus the top of `pageId`'s slot (screen px at this zoom).
   * Saved together with pageId, so the two always agree; restoring uses them
   * rather than the raw scrollTop. Absent in older saves.
   */
  pageOffset?: number;
  zoom: number;
  /** Read-only (Reference mode): reading, navigation and zoom allowed; every change from this pane is refused. */
  locked: boolean;
}

export interface OpenTab {
  id: Id;
  panes: WorkspacePane[];
  /** Relative pane sizes, same length as panes, summing to 1. */
  paneSizes: number[];
  activePaneId: Id;
}

export interface Workspace {
  version: 1;
  tabs: OpenTab[];
  activeTabId: Id | null;
  /** 0.5: when this copy was saved (used to pick the newer of the IndexedDB and unload copies). */
  savedAt?: number;
}

/* ------------------------------------------------------------------ Results */

export type OpResult<T> = { ok: true; value: T } | { ok: false; error: string };

export const ok = <T>(value: T): OpResult<T> => ({ ok: true, value });
export const fail = <T = never>(error: string): OpResult<T> => ({ ok: false, error });
