# Architecture

The app is a single-page React + TypeScript app built with Vite. There is no backend.
Notebook data lives in IndexedDB. The design goal is that a solo developer can hold the whole thing
in their head.

```
src/
  model/        Pure document model: types, notebook/page ops, table ops, ink geometry,
                workspace (tabs + panes) ops, backup format. No React, no DOM, no storage.
  search/       Indexers + ranking (search.ts) and the search UI (SearchBox.tsx).
  persistence/  IndexedDB wrapper (db.ts), debounced autosave (autosave.ts), seed content.
  state/        The store (store.ts), undo history (history.ts), and actions.ts — the only
                place that changes state.
  ink/          Canvas rendering (render.ts) and the per-page ink layer (InkLayer.tsx).
  table/        Table object view (TableView.tsx) and its contextual toolbar (TableBar.tsx).
  editor/       Editor screen, toolbar, sidebar, page surface, paper, thumbnails, status bar.
  workspace/    Tab bar, pane layout + divider, pane view, pointer drag-and-drop.
  library/      Library screen, notebook covers, New notebook dialog.
  pdf/          PDF.js runtime (shared documents, render queue, text, covers) and PdfPageView.
  ui/           Shared pieces: icons, menus/context menus, dialogs.
  theme/        tokens.css (theme variables) and app.css (all component styles).
  app/          App shell: boot, screen switching, global overlays.
```

## Key decisions

**1. Document model separate from UI.** `src/model` is plain data plus pure functions that
return new values (`mergeRange`, `insertRow`, `splitWithNotebook`, …). Operations that can fail
return `{ ok: false, error }` instead of throwing or corrupting data; the UI shows the message.
This is the part a native client or a Rust engine could reuse or port, and it is where the tests
concentrate.

**2. One small store, selector subscriptions.** `state/store.ts` is ~100 lines around
`useSyncExternalStore`. Components subscribe to slices (`useApp(s => s.notebooks[id])`), so an
edit on one page re-renders only components reading that page. No Redux/Zustand dependency.

**3. Ink stays out of React during drawing.** `InkLayer` collects pointer points (including
coalesced events) in refs and draws them on an *active* canvas on the next animation frame.
Completed strokes live on a *static* canvas that is redrawn only when the stroke list or zoom
changes; newly appended pen strokes are drawn incrementally. Only the finished stroke goes into
the store. Highlighters use multiply blending so text and tables stay readable underneath.
Canvas backing size is capped (~10 MP) so high zoom on iPad does not exceed canvas limits.

**4. Ink independent of objects.** Each page has `objects[]` (tables, text) and `strokes[]`.
The ink layer is a sibling above the object layer. With the Select tool it lets pointers through
so tables can be edited; with a drawing tool it captures them. Nothing anchors ink to cells.

**5. Tables as a span grid.** A table is column widths, minimum row heights, and a list of cells
with `row/col/rowSpan/colSpan`. The invariant “every slot covered exactly once” is enforced by
every operation and checked by `validateTable`. Selection always expands to whole merged cells,
so a range can never cut a merged cell; merging a range that would is refused with a message.
Rendering uses CSS grid with `grid-row/grid-column` spans.

**6. Workspace = tabs of panes.** `Workspace { tabs: OpenTab[] }`, `OpenTab { panes[], paneSizes[] }`,
`WorkspacePane { notebookId, pageId, scrollTop, zoom, locked }`. One pane is a normal tab; more
is a split. Nothing assumes two panes — `MAX_PANES` in `model/workspace.ts` is the only limit.
Object selection/editing focus is per-pane React state, so two panes never fight over focus.

**7. Pages scroll continuously; only nearby pages render.** A pane lays out all pages at the
notebook's page size, but only pages within one page of the viewport mount a `PageSurface`;
the rest are blank placeholders. The pane derives its current page from scroll position and
saves scroll/zoom to the workspace (debounced, plus on unmount).

**8. Pointer-based drag and drop.** HTML5 DnD is unreliable for touch and pens, so
`workspace/dnd.ts` uses Pointer Events and `elementFromPoint` against `data-` attributes
(`data-tabbar`, `data-tab-id`, `data-pane-id`). Every drag action also exists in a menu
(right-click, long-press, or a visible ▾/⋯ button).

**9. Persistence.** Three IndexedDB stores: `notebooks` (one record per notebook),
`collections`, and `meta` (workspace, tool settings). Autosave marks what changed and writes
after 500 ms; the status bar shows Unsaved / Saving / Saved / Failed (with Retry). Workspace
changes never rewrite notebooks. If IndexedDB cannot open, the app runs on seed data in memory
and says so in a banner.

**10. Undo is per notebook and page-snapshot based.** Each content edit records the page's
objects/strokes before and after. Because pages are immutable values this is cheap. Metadata
changes (titles, bookmarks, order) are not in the undo stack.

**11. PDFs are notebooks with page backgrounds (0.2).** Importing a PDF creates an ordinary
notebook whose pages carry `background: {pdfId, pageIndex}` and their own `size`. Everything else
(tabs, splits, reference mode, ink, tables, undo, thumbnails, search) works unchanged because it
already works on notebooks. The original file lives in its own IndexedDB store (`pdfs`), so saving
ink rewrites only the small notebook record, never the PDF. Pure helpers (sizes, render scale,
variable-height layout, zoom anchoring) are in `model/pdf.ts` and are unit-tested.

**12. One PDF.js document per file, rendered on demand.** `pdf/pdfRuntime.ts` loads PDF.js lazily
and keeps a reference-counted `PDFDocumentProxy` per PDF id, shared by all panes and thumbnails.
After 20 s with no users the document is destroyed. `PdfPageView` exists only for pages near the
viewport. It renders through a queue (max 3 at once), cancels obsolete renders, debounces and
quantises zoom so small changes reuse the bitmap, keeps the old bitmap visible until the new one is
ready, and frees its canvas on unmount. The PDF bitmap sits inside the scaled page content and the
ink canvas covers the same page box, so both always line up.

**13. Table cell input (0.2.1).** While a table is selected, one persistent `<textarea>` (the
"cell input") is placed over the active cell with CSS grid placement and has keyboard focus. In
selected mode it is invisible and empty. Navigation keys are handled on it, and any text input
(typing, paste, `compositionstart`) turns it into the visible editor *in place*. Focus never
jumps between elements, so the first keystroke and IME compositions are never lost, and nothing
depends on timers or on the order of blur and pointer events. The edit session (cell, original
text) lives in a ref and is committed at most once, through a *targeted* action
(`setTableCellText`) that applies the text to the table as it is in the store at that moment.
Structural operations use `editTable(fn)`, which also starts from the current table. Anything that
changes a table, undoes, switches tabs or leaves the page first calls `flushCellEdits()`.
Navigation is pure and separately tested (`model/tableNav.ts`): positions are grid coordinates,
the visible cell is the one covering the position, and moves leave the current (merged) cell
from its edge.

### Eraser (0.3)
Partial erasing is vector clipping in `model/erase.ts`, not pixel masking, so erased ink stays
ordinary strokes for rendering, search-free storage, backups and undo. Each pointer event adds a
capsule (the segment from the previous eraser point to the current one, with the eraser radius).
A stroke point is removed when it is within *radius + half the stroke width* of a capsule, so
anything visibly under the cursor circle goes. Where a segment crosses the boundary, the exact cut
point is found by bisection and pressure is interpolated there. Pieces shorter than about the stroke
width are dropped. `InkLayer` clips a working copy on every event for immediate feedback and only
commits on pointer-up, as one `editPage` (one undo step) through `applyStrokeReplacements`, which
replaces erased strokes in place and keeps any added meanwhile. A cancel restores the committed
strokes.

### Folders, collections and scopes (0.3, 0.4)
Folders are a flat list stored in the `meta` store under `folders` (no IndexedDB version change)
and in `state.folders`. Pure operations live in `model/folders.ts` (child lists, paths, subtree,
cycle checks, move with notebooks across collections, delete-moves-contents-up, sanitising). The
library section for a collection carries an optional `folderId`, so a location is
`{collectionId, folderId}`. Custom order is a per-notebook `sortIndex`, compared only within one
location. Library drag and drop (`library/libDnd.ts`) is a small pointer-based controller: drop
targets are found with `elementFromPoint` and `data-lib-*` attributes, the overlay and indicators
come from a tiny external store, and Escape or an invalid target cancels.

### Snapping (0.3)
`model/snap.ts` is pure geometry in page units: candidates are the object's start, centre and end
on each axis against the page centre, other objects' edges and centres, and page edges, in that
priority, within `6 px ÷ zoom`. An engaged target holds until 1.5× the threshold (hysteresis). The
grid is the fallback. `editor/objectDrag.ts` runs move and resize drags for tables and text boxes:
it measures the page and sibling objects from the DOM (`data-object-id`, real rendered sizes) once
at drag start, previews through the component, reports guides to `GuideLayer` through a context,
and commits once on release. Alt bypasses snapping. Page alignment commands use the same measured
sizes (`editor/objectAlign.ts`).

### Library model (0.4)
Folders form one tree for the whole library (`model/folders.ts`). Collection membership is a
separate, optional property (`collectionId` may be null) with one invariant: a folder has its
parent's collection, so the top-level folder decides the collection of everything inside it, and a
notebook in a folder has the folder's collection. Every operation keeps this (moving a folder
re-labels its subtree and notebooks; `setFolderCollection` only applies to top-level folders;
deleting a collection detaches instead of deleting), and `sanitizeFolders` repairs stored or
imported data the same way. A *location* is a folder or the top level of a collection (or of the
library, with collectionId null). The library section `{kind: 'folders', folderId}` browses the
tree; `{kind: 'collection', id, folderId}` browses a collection. Search scopes
(`notebooksInScope`, `foldersInScope`) are pure functions used for both title and content search.
Backups carry an explicit `scope`; the old "one notebook means a notebook export" heuristic is gone.

### Images (0.4)
* **Data:** an `ImageObject` on the page (frame, rotation, crop, `assetId`) plus one
  `ImageAssetRecord` per distinct file in the IndexedDB `images` store (v3), keyed by a SHA-256 of
  the stored bytes, so duplicating, copying and pasting never copy binary data. Records hold the
  original (JPEG/PNG/WebP untouched; HEIC converted to JPEG where the browser can decode it) and,
  for images over 2048 px on the long edge, a reduced display copy (WebP for transparent images,
  JPEG otherwise; made at import or lazily for restored files). Notebook records never contain
  image bytes.
* **Import** (`images/decode.ts`): the format is recognised from bytes and the pixel size read
  from the header (`model/imageFormat.ts`), so oversized files are refused before decoding; then
  `createImageBitmap` (EXIF orientation applied) checks the file decodes and gives the oriented
  size. Everything is local.
* **Geometry** (`model/imageGeom.ts`, pure): frames are rotated about their centre; page
  boundaries use the rotated bounding box; corner resizing keeps the opposite corner fixed in page
  space for any rotation and bisects back to the largest size that fits; crops are windows on the
  source, applied so the kept part does not move.
* **Rendering:** `ImageView` keeps one `<img>` mounted and changes only CSS while dragging, so the
  browser decodes once. Object URLs come from a shared, reference-counted cache
  (`images/assetUrls.ts`), requested only by mounted pages (the editor mounts pages near the
  viewport; thumbnails when visible) and revoked 20 s after the last user. The display copy is used
  unless the image is shown larger than it at the current zoom and pixel ratio. Gestures write
  transient geometry to a per-image preview store (`images/preview.ts`), so only that image and its
  overlay re-render; the store is updated once on release (one undo step, one save).
* **Selection chrome** (`ImageSelection`) is drawn in a layer above all objects, so handles stay
  usable whatever the stacking order, and the image's own place in `page.objects` remains visible.
  Moving uses the shared snapping controller with the rotated bounding box (`data-bbox`) and
  `clampToPage`.
* **Clipboard** (`images/imageActions.ts`): copy/cut write the objects in a custom type
  (`application/x-amt-notebook-objects`) on the clipboard event and keep an in-app copy for the
  Paste command; paste prefers that type, then image files (screenshots). The handlers ignore
  events from text fields and table cells.
* **Clean-up:** files are deleted only when nothing uses them: notebooks (Trash included), undo
  and redo history, and the image clipboard; on permanent notebook deletion (its files only) and at
  start-up (files older than a day, as another open tab may be using newer ones).

## Where to extend

* **Discipline presets** — add entries to `PRESETS` in `model/catalog.ts` (page formats,
  starter tables). The New notebook dialog lists them automatically.
* **New searchable content** (OCR text, PDF text) — add an indexer in `search/search.ts`.
* **New page objects** (images) — add a type to `PageObject`, a renderer in
  `PageSurface`, and an indexer if it has text.
* **Three panes** — raise `MAX_PANES` and check the layout at small widths.
* **Per-page storage** — if notebooks grow large, split the `notebooks` store into a
  notebook-metadata store and a `pages` store; only `persistence/` changes.
* **Rust/WASM** — if measurements show ink rendering or hit-testing is the bottleneck,
  `model/ink.ts` and `ink/render.ts` are the isolated candidates.
