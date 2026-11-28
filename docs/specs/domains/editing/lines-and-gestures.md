# Ribbon Lines and Gestures

> **Stage 6 landed.** Row insertion (via the controller + `insertLine`), the undo/redo history, the mode gating, and the virtualized scroll window (№28) are implemented and verified against the code ([ADR-0006](../../decisions/0006-editing-application-controller-entry-glue-plan-hit-test.md)); the stage-6 ribbon work — drag-by-handle move, the trash, the positional long-press insertion, and the scroll-window selection drag («путь 2») — is implemented and verified too (`ribbon-gestures.ts` + its tests, controller suites «перенос и удаление строк» and «новые интенты строк», the range-selection suites of step 5; [ADR-0007](../../decisions/0007-ribbon-scroll-window-row-mutations-and-drag.md)). Citations of the form (№NN) refer to the numbered decisions table in `docs/КАРТА-ПРОЕКТА.md`.

## Role

Gesture-driven management of ribbon rows (insert, move, delete) via `react-native-gesture-handler` + `reanimated` (№11), plus the undo/redo history covering every model mutation (№25, №37) and the edit/read mode gating of all input (№40).

## Key Files

- `src/application/editing/history.ts` — the snapshot undo/redo store: `MAX_HISTORY_DEPTH = 3`, `pushSnapshot`/`popUndo`/`popRedo`, `canUndo`/`canRedo` (№25, №37).
- `src/application/editing/controller.ts` — undo/redo intents (`applyIntent`): gated on mode, not mutations — allowed in read mode; a rollback pushes no snapshot but rewrites the pocket — the pocket follows the visible draft (№26, [storage/pocket.md](../storage/pocket.md)).
- `src/application/editing/types.ts` — `EditorHistory`, undo/redo members of `EditorIntent`.
- `components/editor/EditorScreen.tsx` — toolbar Undo/Redo wiring with `canUndo`/`canRedo` enablement (buttons rendered in edit mode only, №40), the «+» button and picker, the long-press → text-line modal, mode toggle (№36, №37, №40).
- `components/editor/RowTypePicker.tsx`, `components/editor/TextEntryModal.tsx` — the «+» mini-picker (№36) and the text-line input modal (№27).
- `src/domain/tabulature/model.ts` — `insertLine(notebook, line, position)`, the single row-insertion contract (№36; see [Notebook Model](../tabulature/notebook-model.md)); `moveLine(notebook, lineId, toPosition)` (remove-then-insert, one mutation) and `deleteLine(notebook, lineId)` (cascade) — the drop and trash contracts (№36).
- `src/application/editing/ribbon-gestures.ts` — pure gesture→intent decisions (stage 2 PARSE & VALIDATE, data-flow): `resolveRibbonDrop` (drop point → `move-line` position in post-removal indexing, `isNoOp` flag, insertion-line y; `null` = miss → no mutation), `resolveRibbonInsertPosition` (long-press point → insertion slot between adjacent rows), `ribbonAutoscrollSpeedPxPerTick` (edge zones: 48 px zone, 16 ms tick, 12 px/tick), `isRibbonTrashHit` (vertical trash zone, scroll-fixed). Structural inputs only (`rowOffsetsPx`/`rowLineIds` tables of the draw plan, №28) — no rendering imports (R2).
- `components/editor/RibbonDragOverlay.tsx` — the document-coordinate overlay rendered inside the canvas scroll: floating preview of the grabbed row (picture of its plan slice) and the insertion line, driven by reanimated shared values (№11).
- `components/editor/RibbonTrashOverlay.tsx` — the viewport-anchored trash (✕) at the bottom edge, visible during a trash drag; hit-testing stays in `isRibbonTrashHit`, the overlay only draws.
- `src/infrastructure/rendering/plan.ts` / `hit-test.ts` — `rowHandles` (one `RowHandleZone` per text row and per **system** of a tab row: each system's 𝄢 rect is a handle of its own line — drag/delete works from any system's clef, and every zone of a line carries that line's `lineId`; the left strip of a text row) and `hitTestRowHandle(plan, point)`; window-sliced with the primitives (№28, №36); built for editing plans only — a reading-mode plan (№40) carries no handles. The edit plan also carries the text-row handle **label** (`textRowHandleLabel`, №36): a thin muted vertical mark in the gutter, purely visual — never in `HitZone`/`rowHandles`, dropped from the drag preview by `dragPreviewSliceOfPlan`.

## Behavior

### Gesture vocabulary (№11)

A gesture is a finger movement the system recognizes as a command — as distinct from a plain tap (№11).

| Input | Command | Availability |
| ----- | ------- | ------------ |
| Tap | Select cell / column and open the context menu (№5, №21, №35) | Edit mode |
| «+» button (left corner) | Insert a ribbon row — type choice: tab line or text line (№36) | Edit mode |
| Long-press on an empty spot of the ribbon | Quick path: insert a text line (№36) | Edit mode |
| Drag a row | Move the row; every row on the page is movable (№36) | Edit mode |
| Long-press a row start → drag into the trash/cross | Delete the row (№36) | Edit mode |
| Drag along a tab row | Extend the column selection «as in text» — a column range (№36, путь 2) | Edit mode |
| Drag along a string | «Pull the fret digit along the string» | Post-MVP (№5, №11) |
| Pinch | Zoom | Post-MVP candidate (№11) |

The screen ships the tap, the «+» button, the long-press, and the row drag/trash (`NotebookCanvas`: tap + long-press + drag-выделение + row drag in one `Gesture.Simultaneous` composition; the row drag is manual-activation — only a row handle activates it, the row body stays with the scroll, and the selection drag waits for the row drag to fail, so a touch on a handle never becomes a selection).

### Row insertion (№36, №38)

```
      «+» button (left corner of screen)          long-press empty ribbon spot
                │                                            │
                ▼                                            ▼
     mini type picker opens                        text line inserted
     ┌────────────────────────┐                    (multiline text, №6, №27)
     │ ○ Tab line             │                              │
     │ ○ Text line            │                              │
     └────────────────────────┘                              │
                │                                           │
                ▼                                           ▼
   row of the chosen type inserted (№36) ──► undo push ──► pocket write ──► re-flow
```

Text-line content is entered in a modal window; the text may be multiline (№27). The modal is shared by both text inputs (the text line and the column text); its input lifts above the software keyboard (`KeyboardAvoidingView`, padding behavior — on modern Android the edge-to-edge modal dialog window ignores `adjustResize`, so the compensation is done in the entry layer). Dismissal semantics (№27): a tap **outside** the card commits the draft through the same confirm path as the «Готово» button (model mutation → undo push → pocket write, №25/№26); when the trimmed text is empty there is nothing to commit, so the same tap acts as a cancel; the hardware back button always cancels. The new-notebook template (№38) lives in the storage domain. Insertion position: text lines are insertable anywhere in the ribbon — before the first and after the last tab line included (№6). The «+» picker always inserts at the **end of the ribbon** (`position = lines.length`, decision 5); the empty-spot long-press inserts at the **tap position** (decision 2): the pressed row band is split by its midline — upper half inserts before the pressed row, lower half after it — so the new text line lands between the adjacent rows (`resolveRibbonInsertPosition`; the top margin yields 0, the paper tail below the last row yields the end).

The type picker is modal-free and dismissed by the next canvas gesture — any tap (on a target or on empty space) and the empty-spot long-press close it (№36). The «+» button stays rendered in edit mode even with a cell/column panel or menu open; the type picker is its one exception: while the picker is open, «+» yields its slot to the picker and reappears when the next canvas gesture closes it (№36). Edit mode is the availability gate of the pair — «+» opens the picker, the next gesture dismisses it, and both exist only in edit mode (№36, №40).

Row insertion at the model level always goes through `insertLine(notebook, line, position): ModelResult<Notebook>` — the value-error contract of [Notebook Model](../tabulature/notebook-model.md); the stage-2 fixtures-only `appendLine` was removed when `insertLine` landed with stage 5. Drag and trash do not reuse it: they dispatch stage 6's own first-class mutations — `moveLine(notebook, lineId, toPosition)` for a drop (exactly one `move-line` per gesture) and `deleteLine(notebook, lineId)` for a trash drop or a whole-line «Удалить выбранное» (contracts in the notebook-model spec).

### Row handles (№36)

- The start of every tab line renders a **bass clef 𝄢** — traditional for bass guitar and the marker of a system's start; **every system's 𝄢 doubles as the grab handle** for drag and delete of its line (№36): a tab line wrapped onto several systems carries one handle per system, and all of them answer the same `lineId` — drag/delete works from the clef of any system, not only the first.
- The start of a text line gets a **handle in the left gutter** in two visual states (№36): in edit mode — a **constant thin label** (`textRowHandleLabel` in the draw plan: 2 px `theme.lineThickness.textLineHandle` wide, `theme.colors.muted`, the full height of the row — a micro-affordance marking where the handle lives); **on grab** — the **full-gutter strip** (the entry-layer `stripBar` of the drag overlay appears for the duration of the drag). The label is purely visual: it lives in `primitives` only — never in `HitZone` or `rowHandles` (the handle's hit geometry is separate and unchanged); it is built by the same `rowHandles` gate as the handles themselves (a reading-mode plan carries no labels, №40), and the drag preview drops it (`dragPreviewSliceOfPlan` in `plan.ts` — the full-width strip is drawn over the preview by the screen, so a thin label underneath would be a duplicate).

```
 𝄢───────────────────┐   ← tab line: 𝄢 handle
 ▎ text line          ← text line: thin muted label (edit), full-width strip on grab
 𝄢───────────────────┐
```

### Row deletion and measure deletion (№36)

Two paths:

1. **Single row** — long-press the row start (the 𝄢 handle or the strip) → drag the row into the drawn trash/cross: the long-press on a handle arms trash mode, the first finger movement activates the row drag in `'delete'`, the trash overlay (✕) shows at the bottom edge of the viewport, and the drop inside its zone dispatches exactly one `delete-line` (cascade, №19). A long-press on a handle released without movement deletes nothing — the mode arms only while the finger is down.
2. **A measure or the whole tab line** — select a column, then **extend the selection** (as in text editing) and delete:
   - measure = the range from one bar line to the next; with no bar lines, the measure is the whole line (№36).
   - the extension gesture, the range state, and «Удалить выбранное» are specified in [Column range selection](#column-range-selection-№36-путь-2) below.

```
 𝄢 ─●──●──│──●──●──│──●──     ● = selected column
          └─ bar ─┘            │ = bar line (№18)
 selection extended → delete → measure removed
```

### Drag (№36)

Drag moves rows; all rows on the page are movable. Drag and trash are part of the MVP (roadmap stage 6, together with the row ribbon). The gesture stack — `react-native-gesture-handler` + `reanimated` — provides 60 fps animation off the JS thread (№11).

Mechanics (landed): the handle grab (𝄢 or strip) plus 10 px of movement activates a manual-activation pan — a long-press on the handle switches the mode to trash; the floating preview (picture of the grabbed row's plan slice) follows the finger with the grab offset, the insertion line rides the boundary chosen by `resolveRibbonDrop` (row band split by midline), and the ribbon auto-scrolls when the pointer enters a 48 px edge zone of the viewport (12 px per 16 ms tick, applied through the canvas scroll API). The drop dispatches exactly one `move-line` in post-removal indexing; a drop onto the row's own position (`isNoOp`) and a miss beyond the ribbon (top margin, paper tail) dispatch nothing at all. Mid-drag, the mode toggle or a cancelled gesture returns the row without mutation.

### Column range selection (№36, путь 2)

A horizontal drag along a tab row extends the column selection «as in text editing» (landed): a pan activates at ±10 px of horizontal movement (`activeOffsetX([-10, 10])`, `failOffsetY([-10, 10])` — a vertical pull never becomes a selection, the touch falls through to the scroll). The gesture start resolves the **anchor** — the column under the point of touch, captured at `onTouchesDown` into a shared value and delivered at start (per [ADR-0007](../../decisions/0007-ribbon-scroll-window-row-mutations-and-drag.md), decision 5: on Android the pan's `activate()` resets the translation accumulation, so `x − translationX` in `onStart` yields the activation point — touch plus slop — not the touch), not under the displaced finger; delivers it through the hit-test, opens the column menu of the anchor, and the range starts as that one column. Movement moves the **head**; the range is recomputed by column indices between anchor and head in model order (the anchor may sit to the right of the head), and the state updates only when the head changes. Leaving the row (another line) or the viewport edge zones keeps the range — the drag continues on return. Mid-gesture the menu shows the anchor column's menu with the range growing beneath it.

The plan renders the range as highlight bands: one `selectionColumnBand` per selected column per system, adjacent bands butting into a continuous strip «like in text» (`plan.ts` emits them from the `SelectionTarget` — the range never computes its own geometry, R2/№14). The range lives in the editor state as `ColumnRangeSelection { kind: 'column-range', lineId, columnIds }` — columns in model order; a range never exists on a text line.

Deletion via the range is «Удалить выбранное» in the column menu, rendered only while a non-empty range is selected (`hasRangeSelection` — a tap/point selection does not show it): a range covering every column of the tab line dispatches exactly one `delete-line` (the whole row, cascade №19); any other range dispatches exactly one `delete-selected-columns` with the explicit column ids — the model removes the columns with their notes and texts (cascade №19), one undo step for the whole gesture (№25). Undo/redo and foreign mutations sanitize the range point-wise: it survives only while the line is a tab line and **every** column still resolves; otherwise the selection clears and the menu item disappears with it.

Gesture composition: the selection drag runs inside the same `Gesture.Simultaneous` company as the tap and the long-press and waits for the row drag to fail (`requireExternalGestureToFail`) — a touch on a row handle never becomes a selection drag, and a «slow» start (long-press already recognized) keeps growing the selection by edge zones, where the row drag is a no-op. The selection drag never starts — and its movement never extends a range — while the text-entry modal is open: the screen gates both handlers on a ref mirror of the modal state, because until Android gives the modal window focus, residual finger movement can reach the canvas, and a range opened «behind» the modal would surface the column menu with «Удалить выбранное» after dismissal (review stage-6 round-2 finding 3а).

### Undo / Redo (№25, №37)

Implemented in `src/application/editing/` (verified against `history.ts`, `controller.ts`, and `controller.test.ts`):

- Toolbar buttons: Undo ↶ («step back», up to 3 steps) and Redo ↷ («undo the undo») — the standard editor pair (№37); wired in `EditorScreen` with `canUndo`/`canRedo` enablement, rendered in edit mode only (№40 — read mode offers no undo/redo UI, acceptance 2026-11-09; the controller still accepts the intents in read mode per ADR-0006).
- Undoable: **any model mutation** — notes, bar lines, texts, columns, ribbon rows (№25).
- History depth ≤ 3 in MVP (№25, `MAX_HISTORY_DEPTH = 3`).
- Representation: **state snapshots** — `pushSnapshot` stores the notebook reference from *before* the mutation; no inverse operations exist, so any new mutation inherits undo semantics for free (ADR-0006).

```
 M1 ──► M2 ──► M3 ──► M4      history after M4: [M2, M3, M4] — M1 evicted (depth 3, №25)

 undo ↶ ×2: M4, M3 undone     redo branch: [M4, M3] (M3 = most recently undone)
 redo ↷:                      restores M3 — the most recently undone mutation (№37)
 new mutation M5:             redo branch cleared; history: [M2, M5]
```

`popUndo` moves the current notebook into the redo branch (last — the most recently undone), `popRedo` mirrors it back; both undo and redo sanitize the selection point-wise and symmetrically (review ST-5, finding 1a): a selection whose line or column no longer resolves in the restored notebook is cleared, a valid selection survives. A cell selection also requires its string to exist (review ST-5, round 3, finding 1a): a `stringIndex` outside the line's tuning clears the selection — the fret panel must not hang over a string that does not resolve (unreachable through the current UI, tuning is constant; the check guards stage-6 line editing). An undo/redo is not a mutation: it pushes no snapshot and never fails — an empty branch leaves the state untouched. The pocket is the one exception to «not a mutation»: a rollback changes the model, so it emits the `write-pocket` effect too (№26) — a crash must not resurrect an undone action.

### Mode gating (№40)

- Tap on a library card opens the notebook **for reading** — the primary scenario: open and play (№40); a **new** notebook opens **directly in edit mode** (№40).
- In the editor, a «Править»/«Чтение» toggle switches the mode at any moment, in both directions; menus, input panels, and the Сохранить/Отменить/Вернуть toolbar buttons appear only in edit mode (№40).
- Only one notebook is ever open at a time — for reading or editing alike (№26, №40).

```
 edit mode                          read mode
 ┌────────────────────┐             ┌────────────────────┐
 │ «+», menus, panel, │  toggle ←→  │ clean ribbon,      │
 │ handles, drag      │  (№40)      │ no input UI        │
 └────────────────────┘             └────────────────────┘
```

## Error Handling

- A drag dropped outside the ribbon (top margin, paper tail) or onto the row's own position returns the row to its origin and mutates nothing: `resolveRibbonDrop` yields `null`/`isNoOp` and the screen dispatches no intent — no history entry, no pocket write (verified in `ribbon-gestures.test.ts`).
- «Удалить выбранное» never acts on stale ids: a range whose line or columns no longer resolve is sanitized to `null` before the menu can dispatch, so the button hides instead of sending `line-not-found`/`column-not-found` refusals (verified: `sanitizeSelection` in `controller.ts`, pinned by `controller.test.ts`).
- Deleting a row/measure is recoverable exclusively through undo (≤ 3 steps, №25); deeper mistakes are irreversible — accepted for MVP.
- In read mode, every editing input is ignored rather than rejected with errors (№40).

## Invariants

- Ribbon rows are always created through the «+» button or the empty-spot long-press; the long-press always yields a text line (№36); «+» always inserts at the end of the ribbon (decision 5), the long-press always inserts at the tap position between adjacent rows (decision 2).
- Every tab line always renders the 𝄢 handle at its start; every text line always exposes its strip handle on grab (№36).
- A measure always spans from one bar line to the next; with no bar lines, the measure always equals the whole tab line (№36).
- The undo history always holds at most 3 entries (№25).
- Undo always reverses any kind of model mutation — notes, bar lines, texts, columns, ribbon rows (№25).
- A new mutation always empties the redo branch; redo always restores the most recently undone mutation (№37; verified: `pushSnapshot`/`popUndo`/`popRedo` in `src/application/editing/history.ts`).
- Every row-level mutation always follows the pipeline: mutate → undo push → pocket write → re-flow.
- A ribbon drag always ends in at most one `move-line` intent; a trash drag always ends in at most one `delete-line` intent — a miss, a no-op drop, a cancelled gesture, or a release without trash entry dispatches nothing (history and pocket untouched, №25/№26).
- Row drag and the trash are always active only in edit mode; the drag activation always starts on a row handle — the row body always stays with the scroll (№36, №40).
- A column range always lives on exactly one tab line, always holds its columns in model order, and never exists on a text line (№36); it always survives only while every one of its columns resolves in the model — a foreign mutation or an undo/redo that removes a range column always clears the selection.
- «Удалить выбранное» always dispatches exactly one intent — `delete-selected-columns` for a partial range (one undo step, №25) or `delete-line` for a range covering the whole line — and its button is always rendered only while a non-empty column range is selected (№36).
- Restoring a deleted row is always done exclusively through «Отменить» (undo, №25); the ≤ 3 history depth always bounds how far back a trash mistake is recoverable.
- Input UI (menus, panels, and the Save/Undo/Redo toolbar buttons) always appears only in edit mode; the mode toggle always works in both directions (№40).

## Related Specs

- [Editing README](README.md) — domain overview and the shared mutation pipeline.
- [Cell and Column Menus](cell-and-column-menus.md) — cell/column selection and menus (№21, №35).
- [Notebook Model](../tabulature/notebook-model.md) — rows, measures, and cascade rules being mutated (№19).
- [Layout Engine](../layout-engine.md) — re-flow and measure integrity across line breaks (№18, №20).
- [App Shell](../app-shell.md) — toolbar with Undo/Redo (№37), the mode toggle (№40), virtualization of the long ribbon (№28).
- [Storage](../storage/README.md) — the pocket written after every action (№26).
