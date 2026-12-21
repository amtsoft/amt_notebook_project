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
* Sections: Documents, Favourites, Recent, user collections, Trash.
* Create, rename and delete collections. Deleting a collection keeps its notebooks.
* Pastel notebook covers with spines, page edges and original motifs.
* Grid and list views. Sort by modified, last opened, created or title.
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
* Zoom from 25% to 300% with the toolbar, presets, Fit width, Ctrl/⌘ + / −, or Ctrl/⌘ + wheel
  (trackpad pinch).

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
* **Reference mode** (lock button or L) allows scrolling, zooming and navigation but blocks ink
  and table edits.
* Tabs, splits, pane sizes, pages, scroll positions and zoom are all restored after a refresh.

### Handwriting
* Pen, highlighter, stroke eraser, and a select/navigate mode.
* Six pen colours and five highlighter colours. Several thicknesses and eraser sizes.
* Works with mouse, touch and stylus through Pointer Events. Coalesced events are used where
  supported. Stylus pressure varies the pen width; mouse and touch draw at a constant width.
* While a drawing tool is active, drawing gestures on a page do not scroll it. In select mode,
  touch scrolling works normally.
* Highlighters blend with multiply, so text and tables stay readable underneath.
* Undo and redo work per notebook (Ctrl/⌘ Z, Ctrl/⌘ Shift Z or Ctrl Y), as do the toolbar
  buttons.
* Ink is stored as vector strokes in page coordinates, separate from tables. It stays where it is
  when a table is moved, resized, merged or deleted.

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

### Search
* Searches notebook titles, page titles, table cells, typed text boxes and PDF text.
* Each result shows the notebook, page and cell. Choosing a result opens the notebook, scrolls
  to the page and flashes the matching cell.
* Ctrl/⌘ K focuses search in the editor.

### Saving
* Edits save automatically to IndexedDB. The status bar shows *Unsaved changes*, *Saving…*,
  *Saved* or an error with a **Retry** button.
* Workspace layout is saved separately from notebook content.
* If browser storage can't be opened (for example in some private-browsing modes), a banner
  explains that nothing will be saved. You can still use the app and export a backup.

Press **?** in the editor for the full list of keyboard shortcuts.

## Dependencies

| Package | Why | Licence |
|---|---|---|
| react, react-dom 18 | UI | MIT |
| **pdfjs-dist 5.7** (new in 0.2) | Mozilla PDF.js: PDF parsing, rendering and text extraction. Loaded on demand, so the app starts as fast as before. | Apache-2.0 |
| vite, typescript, vitest, fake-indexeddb (dev) | build, types, tests | MIT / Apache-2.0 |

## Database migrations

The IndexedDB database `amt-notebook` is versioned. Upgrades only **add** object stores and never
rewrite existing records.

| Version | Change |
|---|---|
| 1 | `notebooks`, `collections`, `meta` |
| 2 (0.2) | adds `pdfs` (original PDF files, written once at import) and `pdfText` (extracted text for search) |

Opening 0.2 on a browser that has 0.1 data upgrades it automatically, and existing notebooks,
ink, tabs and settings are kept (tested). If an old version of the app is still open in another
tab, it is asked to close its connection so the upgrade can go ahead.

The backup file format is now version 2 (adds `pdfs`). Version 1 backups still import. See
[docs/FORMAT.md](docs/FORMAT.md).

## Tests

`npm test` runs 55 unit tests. The 21 new ones cover PDF coordinates and render scaling,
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

* **Touch pinch-to-zoom** inside panes. Use the zoom buttons or presets; trackpad pinch and
  Ctrl + wheel do work.
* **Palm rejection / pen-only drawing.** Any pointer draws while a drawing tool is active. Native
  Apple Pencil latency isn't claimed.
* **Partial (pixel) eraser and lasso selection** of ink. The eraser removes whole strokes.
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
