# Notebook backup format (version 1)

Backups are plain JSON, created from **Library → Back up all** (every notebook) or a notebook's
**⋯ → Export backup** (one notebook). **Library → Import** reads either kind.

```jsonc
{
  "format": "amt-notebook-backup",   // fixed marker
  "version": 1,                      // bumped when the shape changes; see migrate() in src/model/serialize.ts
  "exportedAt": "2026-12-22T01:00:00.000Z",
  "collections": [ { "id": "col_…", "name": "University", "color": "lavender", "createdAt": 1766… } ],
  "notebooks": [ Notebook, … ]
}
```

All types are defined in `src/model/types.ts`. In short:

| Type | Key fields |
|---|---|
| `Notebook` | `id`, `title`, `cover {color, motif}`, `collectionId`, `favorite`, `pageSize {id,name,width,height}`, `defaultTemplate`, `pages[]`, `createdAt`, `modifiedAt`, `lastOpenedAt`, `deletedAt`, `presetId` |
| `Page` | `id`, `title` ("" = show "Page N"), `template` (`blank` `ruled` `grid` `dots` `hanzi`), `bookmarked`, `objects[]`, `strokes[]` |
| `TableObject` | `type:"table"`, `id`, `x`, `y`, `colWidths[]`, `rowHeights[]` (minimum heights), `cells[]` |
| `TableCell` | `row`, `col`, `rowSpan`, `colSpan`, `text`, optional `background` |
| `TextObject` | `type:"text"`, `id`, `x`, `y`, `width`, `text`, `fontSize` |
| `InkStroke` | `id`, `tool` (`pen` / `highlighter`), `color`, `width`, `points` (flat `[x, y, pressure, …]`), `hasPressure`, `createdAt` |

Rules:

* **Units.** Every coordinate and size is in page units: 1 unit = 1 CSS pixel at 100% zoom (96 per inch). A4 portrait is 794 × 1123.
* **Ink is independent.** Strokes are stored on the page, never on a table or cell. Moving, resizing, merging or deleting a table does not change any stroke.
* **Pressure.** When `hasPressure` is false every pressure value is 0.5 and the stroke is drawn at constant width.
* **Tables.** Every grid slot is covered by exactly one cell. Import rejects tables that break this (`validateTable`).
* **Ids on import.** A notebook whose id already exists is imported as a copy with new ids and “(imported)” added to its title; collections are matched by id or name.
