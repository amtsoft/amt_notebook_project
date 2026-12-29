# Notebook (prototype)

The first working prototype of an open-source digital notebook from AMT Technologies.
"Notebook" is a temporary name.

It is a structured notebook for reading, writing, studying, annotating and planning. The main
idea is that **moving between documents and working with several at once should be easy**: tabs,
split views, reference panes, and a sidebar that always shows where you are.

It runs in the browser (desktop and iPad), stores everything locally in IndexedDB, and needs no
account, backend or API key.

## Quick start

Requirements: Node.js 18 or newer.

```bash
npm install
npm run dev        # http://localhost:5173
```

Other commands:

```bash
npm test           # unit tests (Vitest)
npm run typecheck  # TypeScript, no output
npm run build      # type-check and build to dist/
npm run preview    # serve the production build
```

To try it on an iPad, run `npm run dev -- --host` and open the printed network address in
Safari on the same Wi-Fi network.

On first launch the app creates three example notebooks (Reading Notes, Weekly Planner and
Research) with tables, typed notes and handwriting. A split view and a second tab are already open.
Everything in them can be edited or deleted.

## Features

### Library
* Sections: Documents, Favourites, Recent, **Folders**, user collections, Trash.
* **Documents** lists every notebook and every folder (folders first, marked “Folder”), each with
  its location (for example *University / Week 1* or *Folders · no collection*).
* Create, rename and delete collections. Deleting a collection keeps its notebooks and folders,
  where they are, without the collection.
* Pastel notebook covers with spines, page edges and original motifs.
* Grid and list views. Sort by modified, last opened, created, title or **Custom order**.
* **Folders:** nested folders. The **Folders** section shows every folder, whatever its
  collection (0.4). A folder can be created without a collection (**New folder** in Documents or
  Folders defaults to *No collection*) and added to one later from its ⋯ menu → **Collection**.
  Each notebook and each folder is in at most one collection; a folder's collection applies to
  everything inside it, and moving a folder into another folder or collection moves its whole
  contents with it. Collections show only their own notebooks and folders.
  Folders appear before notebooks, show their contents count, and open on click. Breadcrumbs
  (*Folders / Week 1* or *Collections / University / Week 1*) and an **Up** button navigate back.
  Each folder's ⋯ menu has Open, Rename, Move, Collection and Delete. Deleting a folder never
  deletes notebooks: its notebooks and subfolders move to the parent. A folder can't be moved into
  itself or one of its own subfolders.
* **Drag and drop (0.3, mouse):** drag a notebook onto a folder, a breadcrumb or a sidebar
  collection to move it there; drop it between notebooks to reorder. Reordering while an
  automatic sort is active switches the location to Custom order (and says so). Folders can be
  dragged into other folders. Esc cancels a drag; invalid targets are marked and refused. On touch
  and pen, use **⋯ → Move to folder…** (and the folder menu's **Move folder…**) instead.
* Custom order is kept per location (each collection or folder) and survives reloads.
* Notebooks and PDFs created or imported while a folder is open go into that folder.
* **Search follows the section (0.4):** in Documents it covers every notebook and folder; in a
  collection only that collection's notebooks and folders; in a folder that folder and everything
  inside it. Matches inside notebooks (content search) use the same scope.
* **Back up all** saves the whole library: every notebook (outside the Trash), folder and
  collection, empty ones included, with the folder tree, collection membership and custom order.
  A notebook's ⋯ → **Export backup** saves just that notebook with its folder path. The file
  records which of the two it is.
* Title search, plus matches inside notebooks (page titles, table cells, typed text).
* For each notebook: open, open in a new tab, open beside the current tab (split), rename,
  favourite, change the cover colour, move to a collection, export, and move to Trash.
  Trash supports restore, permanent delete and Empty Trash.
* New notebook dialog: title, cover colour and style, collection, page size (A4, A4 landscape,
  Letter, A5, square), paper (blank, ruled, grid, dot grid, Chinese character grid) and a starter
  preset (General, Language practice, Weekly planning).
* Import PDFs and JSON backups from **Import**. Back up all notebooks at once; backups include
  the original PDF files.

### Editor
* Top toolbar, notebook tree sidebar, tab bar, workspace and status bar.
* The sidebar tree groups notebooks by collection. Expand a notebook to jump to a page.
* Page thumbnails for the active pane. You can select, add, rename, bookmark (with a
  "bookmarked only" filter), change the paper, duplicate, reorder and delete pages.
  To reorder, drag a thumbnail or use Move up / Move down. Deleting a page asks for confirmation.
* Pages scroll continuously with paper backgrounds. Only pages near the viewport are rendered.
* **Hide the toolbar (0.6)** with the ⌃ button at the right end of the toolbar, for more room
  when reading or writing. The tab row then shows **Toolbar** (one tap brings it back) and a **⋯**
  menu with Undo, Redo, Library, Show/Hide sidebar, Search and the active pane's read-only switch.
  Editing stays available: the pen, highlighter or eraser, colour and width chosen before hiding
  stay active. The setting is remembered (it starts visible). Hiding or showing it keeps each
  pane's page, scroll position and zoom. Ctrl/⌘ K shows it again with the search box focused.
* Zoom from 25% to 300% with the toolbar, presets, Fit width, Ctrl/⌘ + / −, Ctrl/⌘ + wheel
  (trackpad pinch), or **two-finger pinch on touch screens (0.5)**. A pinch zooms the pane it
  started in, about the point between the fingers, and pans with the fingers while pinching. The
  pages are only scaled visually during the gesture; the new zoom is applied once, at the end. An
  Apple Pencil is never counted as a finger, so it keeps drawing while fingers pinch. If a finger
  stroke (or an eraser or object drag by finger) turns into a pinch, it is abandoned and nothing is
  drawn or changed. Browser zoom still works outside the notebook pages (toolbars, library).

### Tabs, split views and reference mode
* Each tab remembers its notebook, page, scroll position and zoom.
* Open notebooks in new tabs from the + button, the sidebar, the library or search.
* Drag tabs to reorder them. Drag a notebook from the sidebar onto the tab row to open it in a
  new tab.
* **Split view**, two panes per tab:
  * open a tab's menu (right-click, press and hold, or ▾), then choose
    *Split: same notebook, second view*, *Split with open tab* or *Split with notebook*;
  * drag a tab onto another tab and hold briefly;
  * drag a tab or a sidebar notebook onto the left or right half of a pane;
  * use the toolbar **Split** menu or Ctrl/⌘ \\.
* Panes are fully independent. Each has its own notebook, page, scroll, zoom, editing focus
  and lock.
* Drag the divider to resize panes, or use the arrow keys on it. Double-click the divider to
  reset the sizes.
* Each pane can be closed, moved back to its own tab, or expanded temporarily to fill the
  workspace, which helps on small screens.
* **Read-only panes (0.6, formerly Reference mode).** The lock in each pane header (or the
  toolbar's lock, or **L**) makes that pane read-only; **Enable editing** in the pane header (always
  visible, also when the toolbar is hidden) switches it back. A *Read-only* badge in the pane
  header and the status bar shows the mode. Each pane has its own mode, also when two panes show
  the same notebook: it limits what the pane can do, it does not protect the notebook, so editing
  in another, editable pane works and shows up everywhere. The mode is saved with the workspace.
  A read-only pane still scrolls, zooms (buttons, Ctrl/⌘ + wheel, pinch), navigates, searches and
  lets you select and copy text. Everything that would change the notebook from that pane is
  refused, both in the interface and in the app's editing actions themselves: pen, highlighter
  and both erasers (mouse, pen and touch), text and table editing, moving, resizing, rotating and
  cropping objects, inserting and deleting, pasting and cutting, undo and redo, and page
  operations (add, duplicate, delete, move, rename, paper, bookmarks). Turning read-only on during
  an edit first saves text typed into a text box or table cell; an ink stroke or drag still in
  progress is abandoned, and nothing already saved is touched. Notebook-level actions in the
  library and sidebar notebook list (rename, move, favourite, trash) are not pane actions and are
  not affected.
* Tabs, splits, pane sizes, pages, scroll positions and zoom are all restored after a refresh.
  Since 0.5 each pane saves its page together with the offset from that page's top, so a reload
  reopens exactly where you were even right after navigating, and a deleted page or notebook
  falls back safely to the first page. A navigation request (page picker, sidebar, search) is
  applied once and then discarded, so showing a tab again never jumps back to an old target; and
  until a pane has scrolled to a requested page, its stale on-screen position is never saved over
  the destination. A request for a pane in a hidden tab waits until that tab is shown.

### Handwriting
* Pen, highlighter, eraser, and a select/navigate mode.
* Six pen colours and five highlighter colours. Several thicknesses and four eraser sizes.
* **Eraser modes (0.3).** *Stroke* (default) erases only the ink under the eraser, like a real
  eraser: a stroke you cut through is split into the remaining pieces, cleanly at the eraser's
  edge, and tiny leftover fragments are removed. *Object* removes every stroke the eraser touches.
  The mode and size are remembered. The cursor circle shows the true eraser size at every zoom.
  Each eraser gesture is one undo step; a cancelled gesture (e.g. the system takes over the touch)
  erases nothing. Erasers only ever affect pen and highlighter ink: never tables, text boxes,
  PDF pages or the paper.
* Works with mouse, touch and stylus through Pointer Events. Coalesced events are used where
  supported. Stylus pressure varies the pen width; mouse and touch draw at a constant width.
* While a drawing tool is active, drawing gestures on a page do not scroll it. In select mode,
  touch scrolling works normally.
* Highlighters blend with multiply, so text and tables stay readable underneath.
* Undo and redo work per notebook (Ctrl/⌘ Z, Ctrl/⌘ Shift Z or Ctrl Y), as do the toolbar
  buttons.
* Ink is stored as vector strokes in page coordinates, separate from tables. It stays where it is
  when a table is moved, resized, merged or deleted.

### Moving objects: snapping and alignment (0.3)
* **Smart guides** (on by default): while dragging a table or text box, it snaps to the page's
  horizontal and vertical centre, the page edges, and other objects' edges and centres. A thin
  pink line shows each guide in use. The snap distance is 6 screen pixels at every zoom, and an
  engaged guide holds until you move a little further away, so it doesn't flicker. When several
  targets are equally close, page centre wins, then other objects, then page edges.
* **Snap to grid** (magnet button, off by default): positions round to a 12-unit grid (6, 24 and
  48 are available in the ▾ menu). Guides take priority over the grid. **Show grid** draws the
  grid over the pages; it is display-only.
* Hold **Alt (⌥)** while dragging to move freely without any snapping.
* Resizing a table from its corner and a text box from its edge also snaps the moving edge.
* **Position on page** (table bar ✥▾, text box toolbar): centre on page, centre horizontally or
  vertically, or align to a page edge, using the object's real size (also on PDF pages).
* Moving or aligning objects never moves ink. Each move is one undo step and is saved.

### Images (0.4)
* **Insert:** the toolbar's **Image** button opens the device's file picker (several files at
  once is fine); **▾ → Paste image**, or **Ctrl/⌘ V** anywhere on a page, pastes a copied image or
  screenshot. Images go on the active pane's current page, at their pixel size, scaled down to fit
  inside the page margins when larger, aspect ratio kept.
* **Formats:** JPEG, PNG (transparency kept) and WebP are stored exactly as imported. HEIC/HEIF
  works where the browser can decode it (Safari 17+ on macOS and iOS); it is converted to a
  high-quality JPEG so it also shows in other browsers. Chrome, Edge and Firefox can't decode HEIC,
  so they explain how to export a JPEG instead. GIF (including animated), TIFF, BMP, SVG and AVIF
  are refused with a message, as are damaged files. Limits: 40 MB per file, about 50 megapixels
  and 16 384 px on a side.
* **Editing** (Select tool): click an image to select it, drag it to move it. Corner handles
  resize it with the aspect ratio kept (hold Shift for free resizing); the round handle rotates it
  (snapping to right angles; Shift for 15° steps). The toolbar has Crop, Rotate left/right 90°,
  Duplicate, Arrange, Position on page, Copy, Cut and Delete. Keyboard: Delete, arrows to nudge
  (Shift: 10 units), Ctrl/⌘ D duplicate, Ctrl/⌘ C/X/V, Ctrl/⌘ ] and [ (with Shift: to front/back).
* **Crop** keeps the whole original: the editor shows the full picture faded with the kept part
  on top; drag the edges or corners, or drag the window to move it; **Done** (Enter), **Cancel**
  (Esc) or **Reset**. Crop again at any time to widen it or reset it.
* **Pages:** an image belongs to the page it was put on and stays inside it (moving, resizing and
  rotating all stop at the page edges, using the rotated size). To move an image to another page,
  cut or copy it and paste it there.
* **Stacking order (0.4):** tables, text boxes and images share one order. Images use their
  **Arrange** button; tables and text boxes have the same commands at the bottom of their
  **Position** menu.
* **Ink stays separate:** pen and highlighter write over images, both eraser modes only ever erase
  ink, and moving, resizing, rotating or cropping an image never moves ink.
* **Undo:** inserting, pasting, moving, resizing, rotating, cropping, arranging, duplicating,
  cutting and deleting are each one undo step. A drag is saved once, when you let go.
* **Storage:** each distinct image file is stored once (IndexedDB `images` store), however many
  times it is duplicated, copied or pasted. Files that no notebook uses any more are removed when
  a notebook is deleted permanently, and at start-up for files unused for more than a day (undo
  history and the image clipboard are respected). Backups include the image files they use.

### Tables
* Insert a table using a grid picker or by typing the number of rows and columns.
* Click a cell to select it and type to edit (or press Enter/F2, double-click, or tap twice).
  Enter saves and moves down; Tab moves right.
* Select a range by dragging or with Shift + arrows. Then merge cells, split merged cells,
  insert or delete rows and columns, set a cell colour, or clear the text.
* Move a table with its handle or Alt + arrows. Resize the whole table from its corner, or
  resize a column by dragging its edge. Delete the table from the table bar.
* A selection always grows to include whole merged cells. Operations that would break the grid
  are refused with an explanation, so a table is never left corrupted.
* Switch to the pen and write straight over the table.

### PDF import and annotation
* **Library → Import → Import PDF…** adds a PDF as a library entry, using its first page as the
  cover. PDFs can be renamed, favourited, filed in collections, searched, trashed, restored and
  deleted like any notebook. You can choose several files at once.
* PDFs open in the normal editor. Each original page is drawn as the page background at its own
  size and orientation (portrait, landscape and rotated pages are all supported).
* Pen, highlighter, eraser, tables and text boxes all work on top of PDF pages. Ink is stored
  separately from the PDF and from tables, in page coordinates, so it stays aligned at every zoom.
* PDFs work in tabs, split views (beside a notebook, or as two independent views of the same
  PDF) and reference mode. Page thumbnails appear in the sidebar. Blank pages can be added to
  a PDF notebook.
* Pages render only near the viewport. Obsolete renders are cancelled, bitmaps are freed when
  pages scroll away, and every view of the same PDF shares one loaded document. That document
  is unloaded 20 seconds after its last view closes.
* Selectable text in the PDF is extracted in the background (no OCR) and included in search.
* Clear errors for files that aren't PDFs, damaged PDFs, PDFs larger than 500 MB, and too
  little browser storage. Password-protected PDFs prompt for the password, which is kept only in
  memory for the session and asked for again after a refresh. A page that can't be unlocked shows
  an **Enter password** button.

### Table cell alignment (0.2.2)

When a cell or range is selected, the table bar shows two compact groups of buttons: **align
left, centre, right** and **align top, middle, bottom**.

* They apply to the active cell, a Shift-selected range, a merged cell (as one cell) or the whole
  table. Select the whole table with **Ctrl/⌘+A** in a selected cell, or the table icon at the left
  of the table bar.
* Only the chosen axis changes, and only on the selected cells.
* Pressed buttons show the current setting. When the selected cells differ, each value in use
  is shown striped (`aria-pressed="mixed"`), with a "Mixed" label.
* Alignment works with wrapped and multi-line text, taller rows, wider columns, merged cells and
  any zoom. Text stays in the same place while you edit it.
* Merging keeps the top-left cell's alignment. Splitting gives every piece the merged cell's
  alignment. New rows and columns start at left/top.
* Changing alignment while typing first saves the text, then aligns it.
* Each alignment change is one undo step. Alignment is saved with the notebook and included in
  backups, and it never moves ink.
* Cells from older notebooks have no alignment stored and show left/top, exactly as before.

### Table keyboard behaviour (0.2.1)

A table has two clear states: a cell is **selected** (lavender fill, outline) or being **edited**
(white editor with a ring and a caret).

| Key | Cell selected | Editing a cell |
|---|---|---|
| typing, paste, IME | starts editing and **replaces** the content (first character kept) | inserts text |
| Enter | move down | commit, move down |
| Shift+Enter | move up | new line inside the cell |
| Tab / Shift+Tab | next / previous cell, wrapping across rows; stays put at the first/last cell | commit, then move the same way |
| Arrow keys | move one cell (merged cells count as one) | move the caret |
| Shift+Arrow | extend the selected range | select text |
| F2, double-click | edit, keeping the content (caret at the end) | – |
| Escape | deselect the table | cancel; the cell keeps its previous value |
| Delete / Backspace | clear the selected cells (undoable) | delete text |
| Ctrl/⌘+C, X, V | copy, cut or paste cells (tab-separated) | normal text copy, cut, paste |
| Ctrl/⌘+A | select the whole table | select all text in the cell |
| Ctrl/⌘+Z, Shift+Z | notebook undo / redo (one step per committed edit) | the editor's own text undo |
| Alt+Arrow | nudge the table | – |

An edit is also committed when you click another cell, click outside the table, switch tabs,
notebooks or panes, use a table-bar command, undo, or leave the page. While an input method is
composing (Chinese, Japanese, Korean), Enter, Tab and the arrow keys belong to the IME, so
choosing a candidate never commits or leaves the cell.

**Same table in two panes.** Both panes show the same data and update live. Each commit changes
only the cell it was made in. If two panes edit the *same* cell, the last commit wins. A pane that
opened a cell but didn't change it never overwrites a value saved from the other pane.

### Search
* Searches notebook titles, page titles, table cells, typed text boxes and PDF text.
* Each result shows the notebook, page and cell. Choosing a result opens the notebook, scrolls
  to the page and flashes the matching cell.
* Ctrl/⌘ K focuses search in the editor.

### Saving
* Edits save automatically to IndexedDB. The status bar shows *Unsaved changes*, *Saving…*,
  *Saved* or an error with a **Retry** button.
* Workspace layout is saved separately from notebook content (navigating never rewrites a
  notebook). Since 0.5 it is written about 150 ms after you stop scrolling or right after
  navigating, and a small copy is also kept synchronously in `localStorage` (key
  `amt-notebook:workspace`) whenever the app is hidden or closed, because browsers (Safari in
  particular) don't reliably finish IndexedDB writes during unload. The newer of the two copies
  is used at start-up. Notebook content still saves after a 0.5 s pause and when the app is
  hidden; an edit made a fraction of a second before the tab is force-closed can still be lost,
  as with any browser app.
* If browser storage can't be opened (for example in some private-browsing modes), a banner
  explains that nothing will be saved. You can still use the app and export a backup.

Press **?** in the editor for the full list of keyboard shortcuts.

## Dependencies

| Package | Why | Licence |
|---|---|---|
| react, react-dom 18 | UI | MIT |
| **pdfjs-dist 5.7** (new in 0.2) | Mozilla PDF.js: PDF parsing, rendering and text extraction. Loaded on demand, so the app starts as fast as before. | Apache-2.0 |
| vite, typescript, vitest, fake-indexeddb (dev) | build, types, tests | MIT / Apache-2.0 |
| @playwright/test (dev, 0.2.1) | browser tests for table input | Apache-2.0 |

## Database migrations

The IndexedDB database `amt-notebook` is versioned. Upgrades only **add** object stores and never
rewrite existing records.

| Version | Change |
|---|---|
| 1 | `notebooks`, `collections`, `meta` |
| 2 (0.2) | adds `pdfs` (original PDF files, written once at import) and `pdfText` (extracted text for search) |
| 3 (0.4) | adds `images` (image files used by image objects, one record per distinct file) |

Opening 0.2 on a browser that has 0.1 data upgrades it automatically, and existing notebooks,
ink, tabs and settings are kept (tested). If an old version of the app is still open in another
tab, it is asked to close its connection so the upgrade can go ahead.

The backup file format is now version 3 (adds `images`; version 2 added `pdfs`). Version 1 and 2
backups still import. Folders (0.3) and the backup scope (0.4) are optional fields. See
[docs/FORMAT.md](docs/FORMAT.md).

## Tests

`npm test` runs 147 unit tests (Vitest). `npm run test:browser` runs 69 browser scenarios with
Playwright, each twice: against the dev server (React Strict Mode) and against the production
build, so 138 runs in total.

New in 0.6: 9 browser scenarios for hiding the toolbar (recovery button, tools kept, compact
menu, preference after reload, page/position/zoom kept when the toolbar height changes), all four
toolbar × read-only combinations, independent read-only panes in split view including two views
of the same notebook (with undo following the pane and the modes surviving a reload), read-only
refusing keyboard, clipboard, undo/redo, touch, object and page operations while text copying,
pinch and navigation still work, and turning read-only on during a text box, table cell or ink
edit.

New in 0.5: 10 unit tests for saving and restoring a pane position (page plus offset, older saves
without an offset, invalid pages) and pinch maths (distance, midpoint, clamping, anchoring the
content under the fingers). 8 browser scenarios: rapid navigation and a scroll followed by an
immediate reload at 150% zoom; several tabs and split panes each restoring notebook, page, offset
and zoom plus the active tab and pane; damaged saved data (unknown page, deleted notebook);
navigation never rewriting notebook records while edits still save across a reload; pinch
direction, limits and midpoint stability; two-finger panning, cancellation and saving the zoom;
per-pane pinches in split view; and finger strokes that become pinches leaving no ink, with pen
input and Ctrl + wheel unchanged; plus navigation requests: the requested page (not the old
on-screen one) is what gets saved if the app is hidden before the pane scrolls, a handled request
is not replayed when its tab is shown again, and a request for a hidden tab waits for it and
applies once. Touch is simulated with real touch events through the Chrome
DevTools Protocol; Safari and the Apple Pencil cannot be emulated here.

New in 0.4: 31 unit tests for folders without collections, assigning collections later, moving
subtrees between collections, deleting collections, search scopes, full-library backups with one
notebook and empty folders, image format recognition and limits, image placement and fitting,
page boundaries with rotation, resizing (aspect kept, free, rotated), rotation snapping,
non-destructive cropping, stacking order, backups with images (v3, v2 compatibility, damaged or
missing files), the IndexedDB v2 → v3 upgrade and unused-file clean-up. 13 browser scenarios:
the Folders section, nesting, dragging between folders, assigning a collection later; search
scope in Documents, collections and folders; a one-notebook library backup with empty folders
restored in a fresh browser; JPEG/PNG/WebP import with fitting; refused and damaged files;
clipboard paste; moving within the page; resize and rotate; crop and reset; stacking order across
images and tables; duplicate, copy, cut and paste across pages with undo; persistence, split view
and backup/restore; and ink and erasers over images.

New in 0.3: 31 unit tests for partial erasing (vector clipping, fragment ids and attributes,
pressure at cut points, tiny-fragment removal, object vs stroke results), folders (nesting,
cycle prevention, moving subtrees across collections, delete-moves-contents-up, sanitising
damaged folder data, custom ordering and reordering) and snapping (grid, zoom-scaled thresholds,
page centre, object edges and centres, priority, hysteresis, resize, page alignment with real and
PDF page sizes). 10 browser scenarios: the stroke eraser cutting a line in two without touching a
table, undo/redo and reload; the object eraser and highlighters; the eraser cursor size at two
zooms; creating, opening and nesting folders, breadcrumbs, dragging in and back out; reordering
switching to Custom order and persisting; cancelled and invalid drops, rename, and delete moving
contents up; importing a PDF inside a folder; dragging a table to the page centre with a visible
guide, ink unmoved and one undo step; Alt bypass and grid snapping; and Position on page for
tables and text boxes, persisting after reload. The 8 alignment scenarios measure where text is drawn for all nine
combinations at 100% and 150% zoom, and also cover wrapped and multi-line text, merged and split
cells, ranges, whole-table selection and the mixed state, the editor matching the committed
position, aligning during an edit, keyboard and IME input after aligning, undo and redo, tab
switching, refreshing, older data, and ink staying put. The table-input scenarios cover selecting and typing, keeping the first character, F2 and
double-click editing, Enter, Tab, Shift+Tab and arrow keys, Escape, clicking away, rapid entry,
switching notebooks mid-edit, refreshing, merged cells, Chinese, Japanese and Korean IME
composition (including Enter on a candidate), paste, undo and redo, two panes on one table,
autosave during an edit, table-bar commands during an edit, and reference mode.
Run `npx playwright install chromium` once, or set `CHROME_PATH` to an installed Chrome.

The earlier unit tests: 55 from 0.2. The 21 new ones cover PDF coordinates and render scaling,
variable-size page layout and zoom anchoring, PDF notebook metadata, base64 and content ids,
backup v2 (round trip, v1 compatibility, damaged files, missing PDFs), the IndexedDB v1 → v2
upgrade, PDF file storage independent of annotation saves, and PDF text search.

The original 34 cover:
* table merge, split, insert and delete with merged cells, plus a 400-step random sequence
  that must always leave a valid table;
* backup serialisation: round trip, version check, corrupt-table rejection and conflicting-id
  import;
* IndexedDB save and load (via `fake-indexeddb`);
* notebook and page operations, and ink staying put when a table moves or is deleted;
* workspace tab and pane operations and restore sanitising;
* search.

All twelve original acceptance workflows (A–L) and the ten PDF workflows were also run in headless Chrome against the production
build, along with touch input (drawing, scrolling, long-press menus).

`window.__notebook.getState()` gives read-only access to app state, for debugging and browser
automation.

## Known limitations and deferred features

These were left out on purpose to keep the first build reliable:

* **Palm rejection / pen-only drawing.** Any pointer draws while a drawing tool is active. Native
  Apple Pencil latency isn't claimed.
* **Lasso selection** of ink.
* **Library drag and drop is mouse-only.** Touch and pen use the Move to folder… menu items.
* **Image resizing does not snap** to the grid or alignment guides (moving does). Images are not
  cropped to non-rectangular shapes, and there are no filters or adjustments.
* **HEIC** can only be inserted in Safari (17+). Not tested here: no Safari was available.
* **Copying images between browsers or profiles** is not possible (the file stays in the source
  browser's storage); pasting a copied image into other applications is not supported either.
* **EXIF orientation** relies on the browser (all current browsers apply it); not tested with
  real camera files.
* **Snapping** applies to tables and text boxes (the movable page objects); ink is never snapped
  or moved. Column-border drags in tables are not snapped.
* **More than two panes per tab.** The model supports it; `MAX_PANES` is 2.
* **Per-page storage.** Each save rewrites the whole notebook record. That's fine at prototype
  size, but large ink-heavy notebooks should move to a per-page store.
* **Undo for page-level actions** (rename, reorder, delete page). Deleting a page asks for
  confirmation but can't be undone.
* **Rich text** in text boxes. They hold plain text with an adjustable size.
* **Table extras:** row-height dragging, copying and pasting ranges, sorting.
* **PDF limitations:**
  * PDF text can't be selected or copied in the editor (no text layer), and links and form
    fields aren't interactive.
  * Annotations can't be exported back into a PDF file.
  * Scanned PDFs have no searchable text (no OCR).
  * Backups store PDFs as base64, which makes them about a third larger than the PDF files.
  * The original PDF content can't be edited.
* **Importing images.**
* **Dark mode.** The theme tokens are ready (`[data-theme="dark"]` in `theme/tokens.css`), but the
  dark theme hasn't been designed.
* **Out of scope for this build:** AI features, handwriting recognition, audio, sync, accounts,
  collaboration, native apps, marketplace, PDF editing, infinite whiteboard.

## Further docs

* [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the modules and the reasons behind them.
* [docs/FORMAT.md](docs/FORMAT.md) documents the JSON backup format.
