# Notebook backup format (version 3)

Backups are plain JSON, created from **Library → Back up all** (every notebook) or a notebook's
**⋯ → Export backup** (one notebook). **Library → Import** reads either kind.

```jsonc
{
  "format": "amt-notebook-backup",   // fixed marker
  "version": 3,                      // bumped when the shape changes; see migrate() in src/model/serialize.ts
  "scope": "library",                // 0.4, optional: "library" (Back up all) or "notebooks" (Export backup)
  "exportedAt": "2026-12-22T01:00:00.000Z",
  "collections": [ { "id": "col_…", "name": "University", "color": "lavender", "createdAt": 1766… } ],
  "folders": [ { "id": "fld_…", "name": "Week 1", "collectionId": "col_…" /* or null (0.4) */, "parentId": null, "createdAt": 1766… } ],  // 0.3, optional
  "images": [ { "id": "img_…", "name": "photo.jpg", "mime": "image/jpeg", "size": 81234, "width": 3200, "height": 2000, "createdAt": 1766…, "data": "<base64 of the stored file>" } ],  // v3
  "notebooks": [ Notebook, … ],
  "pdfs": [ { "id": "pdf_…", "name": "Biology.pdf", "size": 30931, "pageCount": 36, "createdAt": 1766…, "data": "<base64 of the original file>" } ]
}
```

All types are defined in `src/model/types.ts`. In short:

| Type | Key fields |
|---|---|
| `Notebook` | `id`, `title`, `cover {color, motif}`, `collectionId`, optional `folderId` and `sortIndex` (0.3), `favorite`, `pageSize {id,name,width,height}`, `defaultTemplate`, `pages[]`, `createdAt`, `modifiedAt`, `lastOpenedAt`, `deletedAt`, `presetId` |
| `Page` | `id`, `title` ("" = show "Page N"), `template` (`blank` `ruled` `grid` `dots` `hanzi`), `bookmarked`, `objects[]`, `strokes[]`, optional `size {width,height}` (when different from the notebook), optional `background {kind:"pdf", pdfId, pageIndex}` |
| `TableObject` | `type:"table"`, `id`, `x`, `y`, `colWidths[]`, `rowHeights[]` (minimum heights), `cells[]` |
| `TableCell` | `row`, `col`, `rowSpan`, `colSpan`, `text`, optional `background`, optional `align` (`left` `center` `right`) and `valign` (`top` `middle` `bottom`); absent means left/top (0.2.2, no format version change) |
| `TextObject` | `type:"text"`, `id`, `x`, `y`, `width`, `text`, `fontSize` |
| `ImageObject` (v3) | `type:"image"`, `id`, `assetId` (an entry of `images`), `x`, `y`, `width`, `height` (the unrotated frame of the visible part), `rotation` (degrees clockwise about the frame centre, 0–360), `crop {x, y, w, h}` (the visible part, as fractions 0–1 of the source image), `sourceWidth`, `sourceHeight` (pixels after EXIF orientation), optional `name` |
| `InkStroke` | `id`, `tool` (`pen` / `highlighter`), `color`, `width`, `points` (flat `[x, y, pressure, …]`), `hasPressure`, `createdAt` |

Rules:

* **Units.** Every coordinate and size is in page units: 1 unit = 1 CSS pixel at 100% zoom (96 per inch). A4 portrait is 794 × 1123.
* **Ink is independent.** Strokes are stored on the page, never on a table or cell. Moving, resizing, merging or deleting a table does not change any stroke.
* **Pressure.** When `hasPressure` is false every pressure value is 0.5 and the stroke is drawn at constant width.
* **Tables.** Every grid slot is covered by exactly one cell. Import rejects tables that break this (`validateTable`).
* **PDFs (v2).** A PDF notebook has `source {kind:"pdf", pdfId, fileName, pageCount}` and one page
  per PDF page with a `background` pointing at the file and its 0-based page index. Page sizes come from
  the PDF in points × 96/72, with each page's rotation applied. The original file is stored once in
  `pdfs` and never modified. A PDF's id is derived from a SHA-256 hash of its content when the browser
  allows (`pdf_` + 24 hex characters), so the same file is stored only once.
* **Compatibility.** Version 1 (no `pdfs`) and version 2 (no `images`) backups are still accepted; backups from a newer version are refused with a message. If a backup refers to a PDF
  that is neither in the backup nor already stored, the notebook still imports with its annotations,
  its pages show "file missing", and the user is told.
* **Stacking order.** The order of `objects` on a page is the drawing order (first = back), shared by tables, text boxes and images.
* **Images (v3).** Each distinct image file appears once in `images`, however many objects use it. JPEG, PNG and WebP are stored as imported; HEIC is stored as JPEG. Cropping never changes the file. A backup refers only to the files its notebooks use. Restoring writes each file once (same id = same content); objects whose file is neither in the backup nor already stored are kept and shown as “Image unavailable”, and the user is told. Reduced display copies are not part of backups; they are recreated when needed.
* **Folders (0.4).** `collectionId` may be `null` (a folder in no collection). A sub-folder always has its top-level folder's collection; on import this is repaired if needed, and a folder whose collection is not available keeps its place without a collection.
* **Scope (0.4).** `"library"` backups contain every folder and collection, empty ones included, whatever the number of notebooks; `"notebooks"` exports contain only the collections and folder paths their notebooks use. Older backups have no `scope`.
* **Folders (0.3, no format version change).** `folders` is optional; older backups have none and import unchanged. A folder belongs to one collection; `parentId` is another folder in the same collection or `null` for the top level. A notebook's `folderId` must name a folder in its own collection, otherwise it is treated as top-level. `sortIndex` orders notebooks within one location when the library uses Custom order (missing values sort last). On import, folder data is sanitised: orphans, cycles and folders in unknown collections are dropped or re-parented, and folders that already exist (same id) are reused. A single-notebook export carries only the folders on that notebook's path; a full backup carries all folders.
* **Erased ink.** Partial erasing replaces a stroke with new strokes (new ids) for the remaining pieces; their `tool`, `color`, `width`, `hasPressure` and `createdAt` are copied from the original. Nothing else in the format changes.
* **Ids on import.** A notebook whose id already exists is imported as a copy with new ids and “(imported)” added to its title; collections are matched by id or name.
