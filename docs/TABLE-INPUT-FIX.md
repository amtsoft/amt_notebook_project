# Table input fix (0.2.1): root causes

Each cause was reproduced in a real browser before the fix (`dev` = Vite dev server with React
Strict Mode, `prod` = production build).

1. **Cell editor disabled itself under React Strict Mode (dev).** The old `CellEditor` committed
   from an unmount effect guarded by a `done` ref. Strict Mode runs mount → cleanup → mount, so the
   cleanup set `done = true` on mount, and every later commit (Enter, Tab, blur) was ignored. Text
   appeared in the editor but was never saved, and Enter/Tab did nothing.
   *Reproduced:* typing A1, Tab, B1, Enter, B2, Enter saved nothing in dev.
2. **Stale table snapshots overwrote newer changes (dev and prod).** Commits replaced the whole
   table with a copy captured when the editor last rendered. Using a table-bar command while a
   cell was open applied the command, then the editor's late commit wrote back the older table.
   *Reproduced:* "Insert row above" while editing left 5 rows instead of 6.
3. **IME input into a selected cell was discarded (dev and prod).** Editing started from `keydown`
   with `key.length === 1`. IME keystrokes report `Process`/229, and focus sat on a non-editable
   `div`, so composed text went nowhere. *Reproduced:* composing 社交恐懼症 into a selected cell
   saved nothing.
4. **Keyboard model gaps.** In selected mode, Tab moved focus out of the table and Enter opened the
   editor instead of moving down. In the editor, Escape committed instead of cancelling, and
   Shift+Tab didn't move back.
5. **Focus handover between elements.** Selection used the table `div` and editing used a separate
   textarea that mounted with `autoFocus`. Each switch moved focus, which is where blur and pointer
   races and lost first characters came from.
6. **Column-resize grips covered merged cells.** The 6 px grips spanned the table's full height,
   so clicking the middle of a merged cell grabbed a grip instead of selecting the cell.

Investigated and **not** found to lose data: autosave ordering (writes use the latest state, and a
save in progress is followed by another if needed), global shortcuts during *editing* (already
ignored for textareas), and IndexedDB write ordering.

See ARCHITECTURE.md decision 13 for the new design.
