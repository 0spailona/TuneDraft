# Cell and Column Menus

> **Editing landed (roadmap stages 5–6).** The menus are implemented: UI glue in `components/editor/` (Entry), the mutation pipeline in `src/application/editing/` (Application) — see [ADR-0006](../../decisions/0006-editing-application-controller-entry-glue-plan-hit-test.md); the stage-6 additions — the column-range selection and «Удалить выбранное» — landed with it ([ADR-0007](../../decisions/0007-ribbon-scroll-window-row-mutations-and-drag.md)). The design-fix wave added the **point-vs-range menu split** (a range menu with exactly «Удалить»/«Копировать»/«Заменить», ТЗ-7 §Т5) and the **typed session clipboard** behind «Копировать»/«Заменить» (ТЗ-7 §Т6) — [ADR-0009](../../decisions/0009-frame-capture-drag-move-container-session-clipboard.md). Claims about implemented behavior are verified against the code; stage-7+ features keep `<!-- TODO: verify -->` markers.

## Role

The bottom-panel context menus that turn a selected cell (№5, №21), a selected column (№35), or a selected column range (№36) into model mutations and clipboard actions: fret insertion/editing, bar lines, column insert/clear/delete, column texts, range deletion/copy/replace through a typed session clipboard.

## Key Files

- `components/editor/FretPanel.tsx` — the cell menu panel: fret digits 0–24 in rows of 9; empty cell → «Тактовая черта», occupied cell → «Удалить ноту» and no bar-line button (№21, №18).
- `components/editor/ColumnMenu.tsx` — the column menu panel in two layouts: the **point** layout — insert left/right, clear, delete, add text; edit text opens the keyboard pre-filled with the chosen text (one text → directly; 2–3 texts → the menu first expands the list of the column's texts); barline column → «Убрать черту» instead of text actions and without «Clear» (№35, №18); «Удалить выбранное» renders only under `hasRangeSelection` (№36, testID `column-delete-selected`) — and the **range** layout (wave Т5): a `column-range` of 2+ columns shows exactly «Удалить» / «Копировать» / «Заменить» in one row (testID `column-copy`/`column-replace`; «Заменить» gated by the clipboard type).
- `components/editor/column-menu-gates.ts` — the pure wave decisions, headless-testable: `resolveColumnMenuMode(selection)` → `'range'` only for a `column-range` of 2+ columns (a one-column range, any point selection, `null` → `'point'`), `columnMenuShowsReplace(clipboard)` → only a `'tab'` fragment shows «Заменить» (an empty clipboard and a text fragment hide it).
- `components/editor/EditorScreen.tsx` — selection state, hit-test dispatch, intent routing from both panels into `applyIntent` (including `copy-columns`/`replace-columns` dispatched against the current range), warning display (№31; `clipboard-type-mismatch` in the warning-key table).
- `src/application/editing/controller.ts` — the pipeline every menu action runs through (see [README.md](README.md)); the wave's clipboard branches (below).
- `src/domain/tabulature/model.ts` — the model operations behind the menus (№19, №20, №35); the wave added `captureColumnsFragment` and `replaceColumns` (below).

## Behavior

### Selection (№5, №35)

| Input | Target selected | Menu opened |
| ----- | --------------- | ----------- |
| Tap on a cell (string × column intersection) | Cell | Cell menu (№21) |
| Tap on the column header / top zone of a column | Column | Column menu (№35) |
| Horizontal drag along a tab row (№36, путь 2) | Column range — anchor = the column under the touch point, the head follows the finger in model order | Column menu of the anchor — it opens at the drag start, the range grows beneath it; from 2 columns the menu switches to the range layout (`resolveColumnMenuMode`) |

The cell menu and the column menu are distinct menus (№35); a tap resolves to exactly one of them. The column menu itself has two layouts — **point** and **range** — decided purely by the selection (`resolveColumnMenuMode` in `column-menu-gates.ts`): a `column-range` of 2+ columns is `'range'`; a one-column range (the drag has just started), any point selection, and `null` are `'point'`. The extension gesture of the range is specified in [Ribbon Lines and Gestures](lines-and-gestures.md) — Column range selection; this spec owns the menu side.

### Cell menu (№21) — always in the bottom panel (№36)

The panel occupies the zone where the system keyboard normally appears; it is a panel, not a modal dialog (№21, №36). Behavior branches on cell state:

```
                 tap on cell (№5)
                       │
                       ▼
        ┌──────────────┴───────────────┐
        ▼                              ▼
   EMPTY CELL                    OCCUPIED CELL
        │                              │
        ▼                              ▼
 INSERT PANEL (immediate)        EDIT PANEL
 • fret buttons 0–24             • same fret buttons 0–24,
   (digits, several rows)          but NO bar-line button (№21)
 • bar-line button               • "Delete note":
   (№18)                            cell cleared, cell remains
```

- Empty cell → the insert panel appears immediately: fret digits 0–24 in several rows + the bar-line button (№21).
- Pressing a fret digit on an empty cell creates a note: fresh `id`, fret 0–24, `duration` defaults to quarter (`DEFAULT_DURATION` in `src/domain/tabulature/types.ts`; `insertNote` applies it when the panel sends no duration — №4).
- Bar line on an empty cell → the whole column becomes a bar-line column (a vertical line across all 4 strings, №18). If the column already holds notes (a chord) — insertion is blocked (№18). A bar-line column holds no texts (№18, №35).
- While the cell menu is open, the «bar line» press turns the column into a bar-line column and the panel switches to the column menu (№35); the selection becomes the column's as well — the canvas highlights the whole column, not the now-empty cell (review ST-5, finding 7a). A bar-line cell is always empty, so the fret digits and a repeated bar-line button would only be refused (`column-is-barline`, `barline-already-set`). Removing the bar line from the column menu keeps the column menu open on the now-ordinary column.
- Occupied cell → the edit panel: the same fret digits, without the bar-line button — the fret value changes, the note `id` is preserved (№21) — plus «delete note»: the cell is cleared and remains as a cell (№21; the empty cell is a rest entity, №20).

### Column menu (№35)

Opened by tapping the column header/top zone (№35), in the bottom panel (№36). Actions:

| Action | Effect | Notes |
| ------ | ------ | ----- |
| Insert column left / right | An empty column is inserted on that side | №35 |
| Clear column | All notes and texts of the column are removed; the column itself remains | №35; the button is hidden for a bar-line column — see below |
| Delete column | The column is removed entirely, with all its content — cascade per №19 | №35 |
| Delete selected («Удалить выбранное») | The selected column range is removed — each column with its notes and texts, cascade per №19; a range covering every column of the line removes the whole line (`delete-line`) | №36, путь 2; rendered only while a non-empty column range is selected (`hasRangeSelection` — a tap/point selection does not show it); exactly one intent and one undo step per gesture (№25) |
| Add text | Standard text keyboard opens; text is bound to the column by `columnId` (№19) | №27, №35; the button stays available for any non-barline column — max 3, see below |
| Edit text | The same keyboard opens pre-filled with the chosen text; with 2–3 texts the menu first expands the list of the column's texts, picking one opens the keyboard | №27, №35; the edited text keeps its `id` |

Text limit: a column carries at most 3 texts; when it already has 3, adding another is refused with a warning — like the width-threshold refusal of №24 (no silent truncation; both refusals are enforced in the model since stage 5: `column-text-limit`, `column-text-too-long`). The refusal surfaces as `column-text-limit` (model value) → `EditorWarning.code` → dictionary string `warning.column-text-limit` («Максимум 3 текста на колонку», №31); the copy lives in `src/i18n/ru.ts`, owned by the dictionary, not by the menu.

Bar-line column menu (№18, №35): «Clear» is not shown — clearing a bar-line column removes the bar line (an empty ordinary column remains), so the single «Убрать черту» button carries the action; insert left/right and «delete» behave as for an ordinary column.

### Range menu (№36, wave Т5)

A `column-range` of 2+ columns replaces the point layout with exactly three actions in one row — the point actions are hidden, because every one of them would act on the anchor column only while the range keeps growing («текст вставился только к первому», «выделенных стало 2»):

| Action | Effect | Notes |
| ------ | ------ | ----- |
| Удалить | The selected range is removed — the same decision as «Удалить выбранное»: `delete-selected-columns` for a partial range, `delete-line` when the range covers every column of the line (cascade №19, one undo step №25) | testID `column-delete-selected` preserved |
| Копировать | The range's columns (notes + texts) are captured into the session clipboard — no mutation (below) | testID `column-copy`; dictionary `menu.column.copy` (№31) |
| Заменить | The range is replaced with clones of the clipboard's `'tab'` fragment — one atomic mutation (below) | testID `column-replace`; dictionary `menu.column.replace`; **hidden** unless the clipboard holds a compatible `'tab'` fragment (`columnMenuShowsReplace`) |

Inserts, clear, and the text actions are never offered to a range. The gates are pure functions over the selection and the clipboard (`column-menu-gates.ts`), pinned headlessly (№34).

### Typed session clipboard (№6 fragment, wave Т6)

The clipboard is a **session value** of `EditorState` — `EditorClipboard = { kind: 'tab'; fragment } | { kind: 'text'; text } | null` — outside the notebook: it enters no undo snapshot (№25), no JSON (№22), no pocket write (№26), and survives undo/redo and mode switches within the session; it starts `null` and «Заменить» stays hidden until the first «Копировать».

- **Копировать → `copy-columns {lineId, columnIds}`** — no mutation: the model's `captureColumnsFragment` takes a snapshot of the range's columns (notes and their texts, in source order, the original entity references — fresh ids are minted only at insertion, №19) and the controller puts it into the state; the notebook returns by the same reference, no history push, no pocket effect, the previous warning is cleared. Refusals (empty list, unknown line, target is not a tab line, unknown column) land as warnings and leave the clipboard untouched.
- **Заменить → `replace-columns {lineId, columnIds}`** — one atomic mutation: the model's `replaceColumns` deletes the range's columns with their notes and texts (cascade №19) and inserts clones of the fragment with fresh ids for every entity; exactly one undo step (№25) and one pocket effect (№26); the clipboard itself is not consumed or mutated — the same fragment can be pasted again, each time with fresh ids (session id discipline). The fresh ids immediately fail the range's sanitization, so the selection clears and the menu closes through the existing guards.
- **Type gating before any mutation**: an empty clipboard refuses `invalid-notebook`, a `'text'` fragment refuses `clipboard-type-mismatch` — the same gate keeps the menu button hidden (`columnMenuShowsReplace`). The `'text'` kind is a type stub: its source (copying text lines) arrives with the deferred row context menu ([КАРТА-ПРОЕКТА.md](../../../КАРТА-ПРОЕКТА.md) §4) — `'tab'` pastes only into tab lines, `'text'` will paste only into text lines (cross-type insertion is forbidden).

### Every action enters history and persistence (with the clipboard exception)

Each menu **mutation** follows the domain pipeline: mutate → push undo (depth ≤ 3, №25) → pocket write after every action (№26) → layout re-flow. The single exception is `copy-columns`: it is a pre-mutation branch (like undo/redo) that only fills the clipboard — no history entry, no pocket write, no notebook change. Text entry goes through the standard keyboard; the text-line modal belongs to [Ribbon Lines and Gestures](lines-and-gestures.md) (№27, №36).

Menus appear only in edit mode; in read mode taps produce no menus (№40).

## Error Handling

- Blocked operations surface as refusals with warnings, never silent truncation or silent no-ops: bar line into a column holding notes (№18), a 4th column text (№35, by analogy with №24), an empty or type-mismatched clipboard on «Заменить» (`invalid-notebook` / `clipboard-type-mismatch` — refused before any mutation, the clipboard and the range survive).
- A refused action mutates nothing and creates no undo entry: `applyIntent` returns the notebook, history, and pocket untouched — only `EditorWarning` lands in the state (verified: `src/application/editing/controller.ts`, pinned by `controller.test.ts`).
- Deleting a column cascades without confirmation prompt in MVP (verified: `ColumnMenu` dispatches `delete-column` straight into the pipeline — №35, №19 define no confirmation); recovery is via undo (≤ 3 steps, №25).

## Invariants

- A tap selects exactly one target — a cell or a column (№5, №35).
- The cell menu and the column menu always remain distinct menus (№35).
- The column menu always runs exactly one of two layouts: a `column-range` of 2+ columns always gets only «Удалить»/«Копировать»/«Заменить», every other selection always gets the point layout (№36, wave Т5).
- «Заменить» is always rendered only while the clipboard holds a `'tab'` fragment (№6 fragment, wave Т6); an empty clipboard and a text fragment always hide it.
- The clipboard is always a session value: it never enters an undo snapshot (№25), the JSON (№22), or the pocket (№26), and it always survives undo/redo.
- «Копировать» never mutates the notebook: no history entry, no pocket write, the same notebook reference; a refused capture never touches the clipboard.
- «Заменить» is always one atomic mutation with one undo step (№25) and one pocket effect (№26); the pasted clones always carry fresh ids for every entity, so re-pasting the same fragment is always conflict-free (№19).
- Cross-type paste is always forbidden: a `'tab'` fragment never pastes into a text line, a `'text'` fragment never pastes into a tab line (gates in the controller and the menu).
- The menus always open as a non-modal panel in the bottom of the screen — the keyboard zone (№21, №36).
- The fret panel always offers exactly the digits 0–24 (№3, №21).
- The bar-line button appears only for an empty cell; the edit panel always omits it (№21, №18).
- Editing a note always preserves its `id` (№21).
- Deleting a note always clears the cell and leaves the cell in place (№21).
- Clearing a column always removes its notes and texts and keeps the column (№35).
- Deleting a column always removes the column with all its notes and texts — cascade (№19, №35).
- A column always holds at most 3 texts; the 4th is always refused with a warning (№35).
- A bar-line column always holds no texts (№18, №35).
- «Удалить выбранное» is always rendered only while a non-empty column range is selected; the action always removes exactly the range's columns with their content — cascade (№19) — or the whole line when the range covers it (№36, путь 2).
- A bar-line column menu always shows «Убрать черту» and always omits «Clear» — clearing and removing the bar line are one operation (№35, №18).
- The cell panel over a bar-line column always switches to the column menu, and the selection always becomes the column's (№35).
- Every menu action always enters the undo history (≤ 3 entries, №25) and triggers a pocket write (№26) — except `copy-columns`, which is always clipboard-only.
- The menus appear only in edit mode (№40).

## Related Specs

- [Editing README](README.md) — domain overview, pipeline, mode gating.
- [Ribbon Lines and Gestures](lines-and-gestures.md) — row-level operations, the range-selection gesture, undo/redo mechanics, the text-line modal.
- [Notebook Model](../tabulature/notebook-model.md) — the entities these menus mutate; id and cascade rules (№19).
- [Layout Engine](../layout-engine.md) — column width and re-flow after inserts (№20).
- [App Shell](../app-shell.md) — the edit/read toggle (№40).
- [ADR-0006](../../decisions/0006-editing-application-controller-entry-glue-plan-hit-test.md) — why the menus are Entry glue over an Application controller.
- [ADR-0009](../../decisions/0009-frame-capture-drag-move-container-session-clipboard.md) — the wave decisions behind the range menu and the typed clipboard.
