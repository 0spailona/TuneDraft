# Ribbon Lines and Gestures

> **Stage 6 landed; the design-fix wave «Полоса-драг, буфер, упаковка» rebuilt the row gestures.** Row insertion (via the controller + `insertLine`), the undo/redo history, the mode gating, and the virtualized scroll window (№28) are implemented and verified against the code ([ADR-0006](../../decisions/0006-editing-application-controller-entry-glue-plan-hit-test.md)); the stage-6 ribbon foundation (scroll window, column-range selection, positional long-press insertion) is per [ADR-0007](../../decisions/0007-ribbon-scroll-window-row-mutations-and-drag.md). The wave replaced drag-by-handle and the trash ✕ with **long-tap capture on the dashed row frames** and gave the drop its meaning — **`move-container`, variant A «restructuring»** — plus a typed session clipboard for columns ([ADR-0009](../../decisions/0009-frame-capture-drag-move-container-session-clipboard.md); verified: `plan.ts`/`hit-test.ts` frame-zone suites, `ribbon-gestures.test.ts`, `controller.test.ts` «перемещение контейнеров», the rewritten `stage6-acceptance.test.ts` drag block). Citations of the form (№NN) refer to the numbered decisions table in `docs/КАРТА-ПРОЕКТА.md`.

## Role

Gesture-driven management of ribbon rows (insert, capture-and-move) via `react-native-gesture-handler` + `reanimated` (№11), plus the undo/redo history covering every model mutation (№25, №37) and the edit/read mode gating of all input (№40). Row deletion has **no dedicated gesture** since the wave (the trash ✕ is abolished — see [Row deletion](#row-deletion-№36-deferred); a whole line is still deletable through «Удалить выбранное»); its new mechanism is a deferred task ([КАРТА-ПРОЕКТА.md](../../../КАРТА-ПРОЕКТА.md) §4).

## Key Files

- `src/application/editing/history.ts` — the snapshot undo/redo store: `MAX_HISTORY_DEPTH = 3`, `pushSnapshot`/`popUndo`/`popRedo`, `canUndo`/`canRedo` (№25, №37).
- `src/application/editing/controller.ts` — undo/redo intents (`applyIntent`): gated on mode, not mutations — allowed in read mode; a rollback pushes no snapshot but rewrites the pocket — the pocket follows the visible draft (№26, [storage/pocket.md](../storage/pocket.md)); the composite `move-container` is one history snapshot regardless of how many model mutations it unfolds into ([ADR-0009](../../decisions/0009-frame-capture-drag-move-container-session-clipboard.md), decision 2).
- `src/application/editing/types.ts` — `EditorHistory`, undo/redo members of `EditorIntent`; `MoveContainerRef`/`MoveContainerTargetRef` and the `move-container` intent (`containerRef {lineId, systemOrdinal | null}`, `targetRef {before | null}`, `targetWidthChars`).
- `src/application/editing/ribbon-gestures.ts` — pure gesture decisions (stage 2 PARSE & VALIDATE, data-flow): `resolveMoveContainerTarget(geometry + rowMemberIds, containerRef, y)` → the target joint (`before` ref / end-of-ribbon `null`), `boundaryYPx` for the insertion line, `isNoOp` for the grabbed container's own joints; `resolveRibbonInsertPosition` (long-press point → insertion slot between adjacent rows — kept from stage 6, now the empty-spot path only); `ribbonAutoscrollSpeedPxPerTick` (edge zones: 48 px zone, 16 ms tick, 12 px/tick); `resolveDeletionIntent` (the «Удалить выбранное» whole-line/range decision — menu path, untouched by the wave). The stage-6 drag pair `resolveRibbonDrop`/`move-line` survives as pure/controller code **off the gesture path** (compatibility and headless tests; [ADR-0009](../../decisions/0009-frame-capture-drag-move-container-session-clipboard.md)). Structural inputs only (row tables of the draw plan, №28) — no rendering imports (R2).
- `src/domain/tabulature/model.ts` — `insertLine(notebook, line, position)` (№36; see [Notebook Model](../tabulature/notebook-model.md)); `splitTabLineAtSystem(notebook, lineId, ordinal, targetWidthChars, gen)` — the wave's cut: systems are resolved by the same `layoutTabLine`, the head keeps the line's id, the tail is born with a fresh `tl-` id right behind the head, texts travel by `columnId` (№24), invisible empty tails (№20) follow the tail; refusals before any id is burned (№19): `line-not-found`, `position-out-of-range` (an ordinal outside `1..systems.length−1`; `0` degenerates to a trivial `moveLine`), `invalid-notebook` (width); `moveLine`/`deleteLine` keep their stage-6 contracts.
- `components/editor/EditorScreen.tsx` — toolbar Undo/Redo wiring with `canUndo`/`canRedo` (edit mode only, №40), the «+» button and picker, the long-press → text-line modal, mode toggle (№36, №37, №40); the wave's drag state machine: `handleLongPress` (a `frameZone` hit → opens the LineMenu anchored to the zone rect and early return — the hybrid entry, no haptic here; otherwise the text-line modal path), pan activation (its start vibrates `rowGrabbed()` and hides the menu) builds the drag state from the zone (`zoneRect`, grab offsets, `rowIndex`, `zoneOrdinal` — re-resolved after a mutation, a vanished line stops quietly), `hiddenLineId={drag?.lineId ?? null}` on the canvas, move writes only `previewX/Y` shared values, end resolves `move-container` or cancels silently.
- `components/editor/RowTypePicker.tsx`, `components/editor/TextEntryModal.tsx` — the «+» mini-picker (№36) and the text-line input modal (№27).
- `components/editor/RibbonDragOverlay.tsx` — the document-coordinate overlay inside the canvas scroll: a dashed paper card sized to the grabbed zone's rect with an offset canvas showing exactly the captured container's picture, plus the insertion line — all on reanimated shared values (№11); the plan is never mutated by a drag (№14).
- `src/infrastructure/rendering/plan.ts` — `rowFrameZones` (one `RowFrameZone {lineId, rect}` per dashed `rowBandFrame`; a tab line — one per system, all carrying the owner lineId; a text band — one per member) built from the already-computed frame rects, no new geometry (№14); `hideLineOfPlan(plan, lineId)` — the wave's filter that drops the captured line from primitives, tap targets, frame zones and resize edges while the geometry tables stay complete; `dragPreviewSliceOfPlan`; window-sliced with the primitives (№28); built for editing plans only — a reading-mode plan (№40) carries no zones.
- `src/infrastructure/rendering/hit-test.ts` — `hitTestRowFrameZone(plan, point)` — the **only** frame hit (first containing zone, half-open edges, №14); `hitTestRowFrameZone` of a hidden line answers null; the resize-edge priority of Т2а is preserved (`hitTestRowResizeEdge` wins where its strip matches, so the frame capture never steals the size drag); the stage-6 `hitTestRowHandle` and the temporary `hitTestRowBandFrame` are removed.
- `components/editor/haptics.ts` — `rowGrabbed()` (Light) on the drag activation (the first movement past the slop; the long-press itself opens the row menu without vibration) and `rowDropped()` (Light) on an applied `move-container`; `trashArmed`/`trashEntered` keep their styles in the wrapper but have **no call sites** — deferred with the deletion mechanism ([ADR-0008](../../decisions/0008-ribbon-drag-haptic-feedback-expo-haptics.md) amendment).

## Behavior

### Gesture vocabulary (№11)

A gesture is a finger movement the system recognizes as a command — as distinct from a plain tap (№11).

| Input | Command | Availability |
| ----- | ------- | ------------ |
| Tap | Select cell / column and open the context menu (№5, №21, №35) | Edit mode |
| «+» button (left corner) | Insert a ribbon row — type choice: tab line or text line (№36) | Edit mode |
| Long-press on an empty spot of the ribbon | Quick path: insert a text line (№36) | Edit mode |
| Long-press (≥ 300 ms) inside a dashed row frame | Capture the container; the drag moves it, the drop applies `move-container` — variant A restructuring (№36, [ADR-0009](../../decisions/0009-frame-capture-drag-move-container-session-clipboard.md)) | Edit mode |
| Drag along a tab row | Extend the column selection «as in text» — a column range (№36, путь 2) | Edit mode |
| Vertical pull on a row body / drift before the long-tap | Scroll (the row body never becomes a drag) | Edit mode |
| Drag along a string | «Pull the fret digit along the string» | Post-MVP (№5, №11) |
| Pinch | Zoom | Post-MVP candidate (№11) |

The screen ships the tap, the «+» button, the two long-presses (empty spot → insert; frame → capture), the frame-capture drag, and the selection drag in one `Gesture.Simultaneous` composition (`NotebookCanvas`): the capture pan is manual-activation — only an armed long-press inside a frame zone activates it; the selection drag waits for the capture pan to fail (`requireExternalGestureToFail`), so a touch inside a frame never becomes a selection, a resize-edge start strip takes the Т2а size pan first, and a drift before the 300 ms recognition fails the long-press into the scroll.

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

Row insertion at the model level always goes through `insertLine(notebook, line, position): ModelResult<Notebook>` — the value-error contract of [Notebook Model](../tabulature/notebook-model.md); the stage-2 fixtures-only `appendLine` was removed when `insertLine` landed with stage 5.

### Capture zones (№36, wave Т2)

The draggable area of a row is its **dashed frame** — the visual affordance Т1 drew (2026-11-29) and the «рамка-якорь» alignment anchored content to (2026-11-30):

- A tab line wrapped onto several systems carries **one capture zone per system** — the system's `rowBandFrame` rect — and all of them answer the owner line's `lineId`: capturing any system of a wrapped line grabs that line's container starting from exactly that system (the ordinal travels in `containerRef.systemOrdinal`).
- A text band (1–2 members side by side, Т2а) carries **one zone per member frame**, each answering the member's own id (`systemOrdinal = null`).
- The zones are pure hit geometry derived from the frame primitives already in the plan — `plan.rowFrameZones`, window-sliced with the picture (№28), present in editing plans only; a reading-mode plan carries none (№40). There are no separate «handle» strips anymore: the stage-6 `rowHandles`/`RowHandleZone`/`MIN_ROW_HANDLE_WIDTH_PX` and their hit-test were removed by the wave; the frame the user sees is the zone the gesture hits.

```
 ┌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┐   ← tab system 1: frame = capture zone of line l1 (ordinal 0)
 ┊ 𝄢E│A│D│G  ●│●││●  ┊
 └╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┘
 ┌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┐   ← tab system 2 of the same line l1 (ordinal 1) — same lineId
 ┊ E│A│D│G  ●│●│●│   ┊
 └╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┘   20 px visible gap between frames (theme.rowFrame.minGapPx)
 ┌╌╌╌╌╌╌╌╌┐╌╌╌╌╌╌╌╌╌╌┐   ← text band: two member frames, two zones
 ┊ текст 1 ┊  текст 2 ┊
 └╌╌╌╌╌╌╌╌┘╌╌╌╌╌╌╌╌╌╌┘
```

### Container capture and move (№36, wave Т2 + Т2б, [ADR-0009](../../decisions/0009-frame-capture-drag-move-container-session-clipboard.md))

**Arming and activation (hybrid, decision 2026-12-25).** A long-press recognized inside a frame zone (and not in a Т2а resize-edge strip — the size pan wins that start) arms the capture **and opens the LineMenu** anchored to the zone rect — no vibration at this moment. The finger moving past the drag slop hides the menu (if it appeared), vibrates `rowGrabbed()` (Light) at the screen's drag start, and activates a manual-activation pan (`manager.activate()`, the zone is delivered to JS at activation — the Android translation-reset compensation). A release without movement is a silent cancel on the canvas — the drag callbacks are never called, and the menu opened by the long-press stays open.

**While the drag holds.** The captured original **disappears from the document** — the plan slice filters it out (`hideLineOfPlan` by `hiddenLineId`: primitives, tap targets, frame zones and resize edges of the line; the geometry tables stay complete, so the canvas never re-layouts and the hidden line's zones answer null). The floating preview — a dashed paper card sized to the grabbed zone's rect, offset canvas inside showing exactly the captured container's picture — follows the finger in X (clamped to the document) and Y, all on shared values; the JS side is touched only at gesture boundaries (№11, №28). The **insertion line** rides `boundaryYPx` of the resolver's decision, recomputed on every movement — the plan is never mutated mid-drag (№14). The ribbon **auto-scrolls** when the pointer enters a 48 px edge zone of the viewport (12 px per 16 ms tick, applied through the canvas scroll API).

**The drop applies `move-container` (variant A «restructuring»).** The target is a **joint between containers**: `resolveMoveContainerTarget` splits row bands by the half-height rule (№36), never places a joint inside a grabbed container's own joints (`isNoOp` — a silent cancel, no ids burned), and lets a joint fall **inside a multi-system line** — that cut is part of the move. The screen dispatches exactly one intent:

```
move-container { containerRef: {lineId, systemOrdinal | null},
                 targetRef: {before | null}, targetWidthChars }
```

The controller unfolds it as a composite of first-class mutations — **one undo step** for the whole gesture (one snapshot; undo restores the original line grouping exactly):

1. cut the source's tail systems starting at the captured one — `splitTabLineAtSystem`: the head keeps its id, the tail is born with a fresh `tl-` id (a cut at a measure boundary is always valid, №18; a k=0 tail degenerates to a trivial `moveLine` — a text container or a captured first system);
2. cut the target the same way when the joint falls inside its systems (fresh tail id for the target);
3. position the tail: `moveLine` (k=0), `deleteLine` + `insertLine` (k>0), or `deleteLines` + `insertLine` (a text-band member).

Texts travel by `columnId` (№24); invisible empty tails (№20) follow their owner. The file format does not change (`FORMAT_VERSION` untouched); the number of lines changes honestly; refusal of any composite member aborts the rest with nothing generated (№19 id discipline on quiet cancels and races). A drop that misses the ribbon (top margin, paper tail), a drop onto the container's own joints, and a cancelled gesture (mode toggle mid-drag, system-cancelled pointer, the captured line vanished under a second finger) all end in a **silent cancel**: the preview is dropped, the original re-appears through the same memoized slice, no intent, no history entry, no pocket write. An actually applied drop vibrates `rowDropped()` (Light).

### Row deletion (№36, deferred)

The wave **abolished** the stage-6 deletion gesture: the trash arming (long-press on a handle), the `'delete'` drag mode, the ✕ overlay (`RibbonTrashOverlay`, `isRibbonTrashHit`), and the delete-drop dispatch no longer exist (a grep pass over `src/` + `components/` is empty; [ADR-0009](../../decisions/0009-frame-capture-drag-move-container-session-clipboard.md)). What remains:

- **A measure or the whole tab line** — select a column, then **extend the selection** (as in text editing) and delete via the column menu: measure = the range from one bar line to the next; with no bar lines, the measure is the whole line (№36); a range covering every column dispatches `delete-line` (cascade, №19), any other range `delete-selected-columns` — [Column range selection](#column-range-selection-№36-путь-2) below.
- **A new dedicated deletion mechanism** (button inside the band / context menu, restoring Medium/Heavy haptics and the trash-confirmation debt of [ADR-0007](../../decisions/0007-ribbon-scroll-window-row-mutations-and-drag.md)) is a deferred task — [КАРТА-ПРОЕКТА.md](../../../КАРТА-ПРОЕКТА.md) §4; the Т2а row-menu entry point returned to the gesture with the capture/menu hybrid (decision 2026-12-25): the long-press opens LineMenu (Выделить/Разделить/Объединить/Удалить строку), movement converts the gesture into a drag; what stays deferred is the full context menu with the in-band delete button.

```
 𝄢 ─●──●──│──●──●──│──●──     ● = selected column
          └─ bar ─┘            │ = bar line (№18)
 selection extended → «Удалить выбранное» → measure removed
```

### Column range selection (№36, путь 2)

A horizontal drag along a tab row extends the column selection «as in text editing» (landed): a pan activates at ±10 px of horizontal movement (`activeOffsetX([-10, 10])`, `failOffsetY([-10, 10])` — a vertical pull never becomes a selection, the touch falls through to the scroll). The gesture start resolves the **anchor** — the column under the point of touch, captured at `onTouchesDown` into a shared value and delivered at start (per [ADR-0007](../../decisions/0007-ribbon-scroll-window-row-mutations-and-drag.md), decision 5: on Android the pan's `activate()` resets the translation accumulation, so `x − translationX` in `onStart` yields the activation point — touch plus slop — not the touch), not under the displaced finger; delivers it through the hit-test, opens the column menu of the anchor, and the range starts as that one column. Movement moves the **head**; the range is recomputed by column indices between anchor and head in model order (the anchor may sit to the right of the head), and the state updates only when the head changes. Leaving the row (another line) or the viewport edge zones keeps the range — the drag continues on return. Mid-gesture the menu shows the anchor column's menu with the range growing beneath it; a range of 2+ columns switches the menu to its range layout — [Cell and Column Menus](cell-and-column-menus.md).

The plan renders the range as highlight bands: one `selectionColumnBand` per selected column per system, adjacent bands butting into a continuous strip «like in text» (`plan.ts` emits them from the `SelectionTarget` — the range never computes its own geometry, R2/№14). The range lives in the editor state as `ColumnRangeSelection { kind: 'column-range', lineId, columnIds }` — columns in model order; a range never exists on a text line.

Deletion via the range is «Удалить выбранное» in the column menu, rendered only while a non-empty range is selected (`hasRangeSelection` — a tap/point selection does not show it): a range covering every column of the tab line dispatches exactly one `delete-line` (the whole row, cascade №19); any other range dispatches exactly one `delete-selected-columns` with the explicit column ids — the model removes the columns with their notes and texts (cascade №19), one undo step for the whole gesture (№25). Undo/redo and foreign mutations sanitize the range point-wise: it survives only while the line is a tab line and **every** column still resolves; otherwise the selection clears and the menu item disappears with it.

Gesture composition: the selection drag runs inside the same `Gesture.Simultaneous` company as the tap and the long-presses and waits for the frame-capture pan to fail (`requireExternalGestureToFail`) — a touch inside a frame zone never becomes a selection drag, and a «slow» start (long-press already recognized) keeps growing the selection by edge zones, where the capture pan is a no-op. The selection drag never starts — and its movement never extends a range — while the text-entry modal is open: the screen gates both handlers on a ref mirror of the modal state, because until Android gives the modal window focus, residual finger movement can reach the canvas, and a range opened «behind» the modal would surface the column menu with «Удалить выбранное» after dismissal (review stage-6 round-2 finding 3а).

### Undo / Redo (№25, №37)

Implemented in `src/application/editing/` (verified against `history.ts`, `controller.ts`, and `controller.test.ts`):

- Toolbar buttons: Undo ↶ («step back», up to 3 steps) and Redo ↷ («undo the undo») — the standard editor pair (№37); wired in `EditorScreen` with `canUndo`/`canRedo` enablement, rendered in edit mode only (№40).
- Every mutation pushes a snapshot before mutating; a move (`move-container`) pushes exactly one snapshot for the whole composite — undo restores the pre-gesture line grouping (verified: JSON-equality pin tests of the controller suite).
- A refusal mutates nothing and pushes no snapshot; a quiet cancel (no-op, miss, race) burns no ids (№19).
- Undo of a row operation restores the rows, their texts, and their frames; redo is symmetric; a new mutation empties the redo branch (№37).

### Edit/read mode gating (№40)

- Tap on a library card opens the notebook **for reading** — the primary scenario: open and play (№40); a **new** notebook opens **directly in edit mode** (№40).
- In the editor, a «Править»/«Чтение» toggle switches the mode at any moment, in both directions; menus, input panels, and the Сохранить/Отменить/Вернуть toolbar buttons appear only in edit mode (№40).
- Only one notebook is ever open at a time — for reading or editing alike (№26, №40).

```
 edit mode                          read mode
 ┌────────────────────┐             ┌────────────────────┐
 │ «+», menus, panel, │  toggle ←→  │ clean ribbon,      │
 │ frames, capture    │  (№40)      │ no input UI        │
 └────────────────────┘             └────────────────────┘
```

## Error Handling

- A drop outside the ribbon (top margin, paper tail), onto the grabbed container's own joints (`isNoOp`), or a cancelled gesture returns the document untouched: `resolveMoveContainerTarget` yields no target or the resolver's no-op, the screen dispatches no intent — no history entry, no pocket write, no id burned (verified in `ribbon-gestures.test.ts` and the controller's composite-cancel tests).
- A capture whose line disappears mid-drag (a second finger's mutation) stops quietly: the drag state re-resolution finds no zone, the original stays hidden only until the effect that clears `hiddenLineId` runs, and nothing is dispatched.
- «Удалить выбранное» never acts on stale ids: a range whose line or columns no longer resolve is sanitized to `null` before the menu can dispatch, so the button hides instead of sending `line-not-found`/`column-not-found` refusals (verified: `sanitizeSelection` in `controller.ts`, pinned by `controller.test.ts`).
- `splitTabLineAtSystem` refuses before mutating: `position-out-of-range` for an ordinal outside the valid cut range, `line-not-found` for a vanished line, `invalid-notebook` for a bad width — the composite then aborts with the notebook, history, and pocket untouched.
- Deleting a row/measure is recoverable exclusively through undo (≤ 3 steps, №25); deeper mistakes are irreversible — accepted for MVP.
- In read mode, every editing input is ignored rather than rejected with errors (№40).

## Invariants

- Ribbon rows are always created through the «+» button or the empty-spot long-press; the long-press always yields a text line (№36); «+» always inserts at the end of the ribbon (decision 5), the long-press always inserts at the tap position between adjacent rows (decision 2).
- The draggable area of a row is always exactly its dashed frame(s) — one capture zone per system of a tab line (the owner `lineId` on each), one per member of a text band; the zones are always derived from the frame primitives, never hand-computed in the gesture layer (№14, №36).
- A capture always starts from a recognized long-press inside a zone; a drift before the recognition always falls to the scroll; a vertical pull on a row body always scrolls; a horizontal pull always selects columns; a resize-edge start strip always takes the size pan first.
- While a capture drag holds, the grabbed original is always absent from the picture and from every hit table, and the ribbon geometry tables are always complete — the restore after drop/cancel never re-layouts (№28).
- A container move is always expressed as `move-container` and always unfolds into at most one `splitTabLineAtSystem` per affected line plus tail positioning — and always exactly one undo step; a miss, a no-op drop, or a cancelled gesture always dispatches nothing (history and pocket untouched, №25/№26).
- A `move-container` always leaves the file format unchanged; the number of lines may change; the tail id of every cut is always fresh (№19) and texts always travel by `columnId` (№24).
- The trash ✕, the handle strips, and the delete-drag never exist in the codebase; row deletion is always either the range path («Удалить выбранное») or the future dedicated mechanism (КАРТА §4).
- The capture, move, and haptics are always active only in edit mode; the capture activation always starts inside a frame zone — the row body always stays with the scroll (№36, №40).
- A column range always lives on exactly one tab line, always holds its columns in model order, and never exists on a text line (№36); it always survives only while every one of its columns resolves in the model — a foreign mutation or an undo/redo that removes a range column always clears the selection.
- «Удалить выбранное» always dispatches exactly one intent — `delete-selected-columns` for a partial range (one undo step, №25) or `delete-line` for a range covering the whole line — and its button is always rendered only while a non-empty column range is selected (№36).
- Restoring a deleted row is always done exclusively through «Отменить» (undo, №25); the ≤ 3 history depth always bounds how far back a mistake is recoverable.
- Input UI (menus, panels, and the Save/Undo/Redo toolbar buttons) always appears only in edit mode; the mode toggle always works in both directions (№40).

## Related Specs

- [Editing README](README.md) — domain overview and the shared mutation pipeline.
- [Cell and Column Menus](cell-and-column-menus.md) — cell/column selection, the point/range menu split, and the typed clipboard (№21, №35).
- [Notebook Model](../tabulature/notebook-model.md) — rows, measures, and cascade rules being mutated (№19).
- [Layout Engine](../layout-engine.md) — re-flow and measure integrity across line breaks (№18, №20).
- [App Shell](../app-shell.md) — toolbar with Undo/Redo (№37), the mode toggle (№40), virtualization of the long ribbon (№28).
- [Storage](../storage/README.md) — the pocket written after every action (№26).
- [ADR-0007](../../decisions/0007-ribbon-scroll-window-row-mutations-and-drag.md) — the stage-6 foundation the wave rebuilt (scroll window, range selection, the abolished drag/trash).
- [ADR-0008](../../decisions/0008-ribbon-drag-haptic-feedback-expo-haptics.md) — the haptics wrapper and the Medium/Heavy deferral.
- [ADR-0009](../../decisions/0009-frame-capture-drag-move-container-session-clipboard.md) — why the frame is the drag unit and why drop = restructuring (variant A).
