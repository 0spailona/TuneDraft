# Rendering

> **Screen renderer landed** (roadmap stage 4: draw plan + Skia executor, [ADR-0005](../../decisions/0005-screen-renderer-draw-plan-and-skia-executor.md)). The stage-6 design-fix wave added the **dashed row frames** (`rowBandFrame` primitives + `theme.rowFrame`), the **frame capture zones** (`rowFrameZones`, [ADR-0009](../../decisions/0009-frame-capture-drag-move-container-session-clipboard.md)), the **hidden-line filter** (`hideLineOfPlan`), and the **20 px inter-frame gap** (`minGapPx`) — verified against the tree. Claims about the screen pipeline are verified against the tree; the HTML→PDF and preview pipelines are not implemented yet (stage 8) and keep `<!-- TODO: verify -->` markers. Decision references `(№NN)` point to [КАРТА-ПРОЕКТА.md](../../../КАРТА-ПРОЕКТА.md).

## Purpose

Turns the geometry produced by the layout engine into visible output through two renderers: a Skia renderer draws the interactive screen, and an HTML→PDF pipeline (`expo-print` + `expo-sharing`) produces the exported document (№14). Rendering owns drawing only — it computes no geometry of its own.

## Key Files

- `src/infrastructure/rendering/plan.ts` — `buildNotebookDrawPlan`: layout's character-unit dictionary → px primitives (`stringLine`, `tuningLabel`, `fretDigit`, `barline`, `columnText`, `textRow`, and the dashed `rowBandFrame` — one per row frame, drawn under the content from `theme.rowFrame`, wave Т1; a `tuningLabel` is the note name of each string — MIDI → name via `midiToNoteName`, right-aligned at the strip's left edge minus `theme.tuningLabelGapPx`, one per string in every system, drawn in the former clef margin and reading bottom-up — model string 0 (the lowest, E1 in v1) occupies the bottom line, classic tablature; the model→line flip lives in `emitSystemPrimitives` and covers strings, labels, fret digits, cell zones and cell selection (2026-12-06), №2); wraps text-band member lines via an injected `TextLineMeasurer` — each member inside its own segment of the band row (Т2а: 1–2 members side by side, per-member frames and wrap, free packing — void on the right is allowed; `\n` in the model is a visible paragraph break, revised by правка №1 on 2026-12-06); slices a `DrawWindow` (№28) without touching document height; owns page margins (№7, №23) — one `leftOffsetPx` centers the whole tab block (tuning-label margin + strip of the first system) in `widthPx`, text rows center on their own measured width, and the ribbon starts at `theme.documentTopPaddingPx`. The plan also always carries the full ribbon geometry — `rowOffsetsPx` (row boundary table, `rowCount + 1` entries, last equals `heightPx`) and `rowLineIds` (ribbon-row id per row index) — which the window never slices; the **frame capture zones** — one `RowFrameZone {lineId, rect}` per dashed `rowBandFrame` (`rowFrameZones`: a tab line carries one zone per wrapped system, all answering the owner line's id — capturing any system grabs that line's container from exactly that ordinal; a text band one zone per member frame; the zone rect equals the frame primitive itself, no new geometry, №14, [ADR-0009](../../decisions/0009-frame-capture-drag-move-container-session-clipboard.md)) — window-sliced together with the primitives and built for editing plans only: the reading-mode plan (№40) carries no zones and no visual affordances at all (the bass clef 𝄢 and the text-row handle label were removed from rendering on 2026-12-05; the stage-6 `rowHandles`/`RowHandleZone`/`MIN_ROW_HANDLE_WIDTH_PX` strips were removed by the wave — the frame itself is the capture zone; the left margin now hosts the string tuning labels; since 2026-12-06 the margin is derived — `tuningLabelMarginPx(notebook, theme, advancePx, tuningLabelAdvancePx)` = `theme.tuningLabelGapPx` + the widest note name in the document (mono: name length × label-font advance, injected as `tuningLabelAdvancePx` by the canvas and the screen's gesture plan alike) — so the row frame's left padding (to the letters) equals its right padding (to the strings' end), both `rowFrame.padPx`); the Т2а **resize edges** (`resizeEdgeHandles`: one `RowResizeEdgeZone` per draggable vertical frame edge, `RESIZE_EDGE_GRAB_WIDTH_PX` = 24 wide) slice and gate the same way — reading plans carry none. Pure helpers translate between scroll state and the picture: `computeDrawWindow(rowOffsetsPx, viewport)` derives the visible row range plus margin, and `applyDrawWindow(plan, window)` slices a finished plan's primitives, hit zones, frame zones, and resize edges by lineId with the same semantics as the build-time `window` option; two pure single-line filters complete the wave's vocabulary — `dragPreviewSliceOfPlan(plan, rowIndex)` (a one-row `applyDrawWindow` slice for the floating preview) and `hideLineOfPlan(plan, lineId)` (drops the captured line from primitives, tap targets, `rowFrameZones`, and `resizeEdgeHandles` while `heightPx`/`rowOffsetsPx`/`rowLineIds`/`rowMemberIds` stay complete — the grabbed original vanishes without a re-layout, wave Т3). `buildFullDrawPlan` is the single assembly point of a full plan — `layoutNotebook` at `stripCapacityChars(widthPx, advancePx)` followed by `buildNotebookDrawPlan` with no `window` — shared by the canvas picture plan and the editor screen's gesture-plan twin, so the two plans' geometry inputs cannot diverge (review stage 6, round 4, finding 2); the plans' intended differences stay explicit optional inputs (`selection`, `rowHandles` — the historical option name that now gates the frame zones).
- `src/infrastructure/rendering/skia.ts` — the Skia executor: `buildNotebookPicture` records the plan into a `SkPicture` (dispatch by `primitive.kind`); `getNotebookFonts` (the shared per-process fonts instance — the canvas and the editor screen measure the advance against the same `SkFont`, review ST-5 round 3, finding 4a), `createNotebookFonts` (the factory behind it), `measureMonoAdvancePx` (cached per font instance), `createSkiaTextLineMeasurer`.
- `src/infrastructure/rendering/NotebookCanvas.tsx` — the screen component: `buildFullDrawPlan` (the shared full-plan assembly — the editor screen's gesture-plan twin goes through the same helper) → full plan → `SkPicture` inside a `ScrollView`; no geometry of its own (№14, №23). The draw window is synchronized with scrolling: `onScroll` feeds the viewport offset into `computeDrawWindow` (reserve margin = one viewport height on each side), and `applyDrawWindow` slices the picture and hit zones to the window rows while the canvas keeps its full height (decision 4). Ribbon-row gestures (№36, wave Т2): the `ribbonDrag` handlers attach a manual-activation pan — activation only after a long-press arms the capture inside a frame zone (the worklet scans `frameZonesShared`, a worklet twin of `hitTestRowFrameZone`; `captureArmedShared` carries the arming; the recognition payload `LongPressEvent` carries the point and the hit `frameZone`), the row body stays with the ScrollView's scroll, a drift before the recognition fails into the scroll, and a start in a resize-edge strip takes the Т2а size pan first. The optional `hiddenLineId` prop (wave Т3) folds `hideLineOfPlan` into the window slice — the captured original leaves the picture and every worklet zone table (`frameZonesShared`, `resizeEdgesShared` get the filtered slice, so the worklet scans stay silent on hidden rows) while the canvas height and row tables stay complete. The canvas also exposes a document-coordinate overlay slot (`children` — the floating container preview and the insertion line), the live `scrollY` (`onScrollYChange`), and scroll control (`scrollApiRef`) for the drag autoscroll; the frame zones reach the worklet through a shared value so the gesture never re-builds mid-drag when scrolling re-slices the window.
- `src/infrastructure/rendering/texture-limit.ts` — the GPU-texture-height guard (review ST-5, finding 5): `MAX_CANVAS_TEXTURE_HEIGHT_PX` = 8192 and the pure `canvasTextureHeightWarning(heightPx)` — a developer-log warning when one full-document canvas may exceed the device's GL surface limit (blank canvas with working scrolling); the height compared is physical px — the canvas applies `PixelRatio` at the call site, the function itself stays platform-free (second-round ST-5 review, finding 2a). `NotebookCanvas` logs the warning at most once per process (module flag) from a `useEffect`.
- `src/infrastructure/rendering/theme.ts` — the hardcoded MVP theme (№32): fonts by role, colors, line thicknesses, the `rowFrame` block (wave Т1 + Т4: dashed-frame `thicknessPx`/`dashPx`/`gapPx`, corner radius, content padding `padPx`, and `minGapPx` — raised 3 → 20 on 2026-12-22 so neighboring dashed frames always show a visible 20 px gap; the plan grows inter-frame zones to `2·padPx + minGapPx`, so `minGapPx` is the actual visible gap and the «СОЗДАТЬ» long-press zones grow with it), `tuningLabelGapPx` (the left margin is derived from it in the plan — `tuningLabelMarginPx`; the former fixed `clefMarginChars` was removed with the clef), `textLinePaddingPx` (vertical padding around text lines, applied by the plan), and `documentTopPaddingPx` = 32 (top margin of the document, applied once as the ribbon's start offset — №7, №32).
- `src/infrastructure/rendering/__tests__/plan.test.ts` — plan determinism, primitive placement, wrapping, window slicing, the full-geometry row table, `computeDrawWindow` scroll translation, `applyDrawWindow` equivalence with the build-time window, hit-testing over a windowed plan, and texture-limit fixtures (№34, №28).

PDF export (`pdf-export.md`, stage 8) and preview generation (№30) have no files yet.

## Core Types

Rendering consumes the layout domain's output (№14); its own vocabulary is the draw plan:

```ts
// src/infrastructure/rendering/plan.ts
export type DrawPrimitive =
  | StringLinePrimitive   // string line of a system (№2)
  | FretDigitPrimitive    // fret digit at string × column center (№3, №20)
  | BarlinePrimitive      // vertical through all strings (№18)
  | ColumnTextPrimitive   // column text stacked under the tab line (№24, №35)
  | TextRowPrimitive      // wrapped row of a text line (№6)
  | RowBandFramePrimitive; // dashed frame of a row container (№36, wave Т1) — drawn under the content

export interface NotebookDrawPlan {
  readonly primitives: readonly DrawPrimitive[];
  readonly hitZones: readonly HitZone[];
  readonly widthPx: number;      // echo of the wrap band
  readonly heightPx: number;     // full document height even under a window (№28)
  readonly rowOffsetsPx: readonly number[]; // row boundary table, rowCount + 1 entries; window never slices it (№28)
  readonly rowLineIds: readonly EntityId[]; // ribbon-row id per row index, aligned with rowOffsetsPx (№28)
  readonly rowFrameZones: readonly RowFrameZone[]; // one capture zone per dashed rowBandFrame (№36, wave Т2): a tab line — one per wrapped system, all carrying the owner line's id; a text band — one per member frame; rect = the frame primitive (no new geometry, №14); editing plans only — a reading plan (№40) carries none; window-sliced with the primitives
  readonly resizeEdgeHandles: readonly RowResizeEdgeZone[]; // Т2а resize edges of text-band frames (RESIZE_EDGE_GRAB_WIDTH_PX = 24); same slicing/gating as the frame zones
}

export interface TextLineMeasurer {           // injected: plan never imports a framework
  measureTextWidthPx(text: string): number;   // (R1); tests pass a deterministic fake (№34)
}

export interface DrawWindow {  // №28: absolute ribbon-row indices, inclusive
  readonly firstRow: number;
  readonly lastRow: number;
}

// Scroll → window (№28): rows intersecting [scrollY − margin, scrollY + viewport + margin];
// total — degenerate inputs collapse to the edges, NaN yields the full window.
export function computeDrawWindow(rowOffsetsPx: readonly number[], viewport: DrawWindowViewport): DrawWindow;

// Window → picture (№28): slices a finished plan's primitives, hit zones, frame
// zones, and resize edges by row lineId — same semantics as the build-time
// `window` option; geometry untouched.
export function applyDrawWindow(plan: NotebookDrawPlan, window: DrawWindow): NotebookDrawPlan;

// Wave Т3 (hidden original): drops the captured line's primitives, tap targets,
// rowFrameZones, and resizeEdgeHandles — geometry tables stay complete, no re-layout.
export function hideLineOfPlan(plan: NotebookDrawPlan, lineId: EntityId): NotebookDrawPlan;
```

Every primitive carries ready px coordinates — the plan multiplies character units by `advancePx`; the executor never multiplies. `NotebookFonts` (in `skia.ts`) holds the three role fonts resolved by `matchFont` (№32).

## Flow

```
              notebook model (tab rows + text rows)
                              │
                              ▼
            ┌─────────────────────────────────────┐
            │   layout engine (pure JS) (№14)     │
            │   computes geometry per target      │
            │   width — never inside a renderer   │
            └───────┬───────────┬────────────┬────┘
                    │           │            │
        screen width│    A4 print width      │preview width
                    ▼           ▼            ▼
          ┌─────────────────────┐ ┌──────────┐ ┌────────────────┐
          │ draw plan (№14):    │ │ HTML→PDF │ │ preview render │
          │ chars × advance →   │ │ A4       │ │ first system   │
          │ px primitives;      │ │ portrait │ │ → tet-<id>.png │
          │ Skia executor →     │ │ (№7,№33) │ │ cached next to │
          │ SkPicture <Canvas>  │ │ see      │ │ tet-<id>.json  │
          │ (landed, stage 4;   │ │ pdf-     │ │ (№30)          │
          │ draw window №28     │ │ export   │ │                │
          │ wired (scrolled)    │ │          │ │                │
          └─────────────────────┘ └──────────┘ └────────────────┘
```

Screen happy path (landed, stage 4):

1. The component receives the notebook model and the screen width in px. It measures the monospace advance from the theme's fret-digit font (`measureMonoAdvancePx`, glyph «0» — the engine's character unit, №32, [ADR-0004](../../decisions/0004-layout-character-units-and-wrap-policy.md)) and converts width to engine characters: `floor(widthPx / advance)` (№23).
2. `layoutNotebook` runs at that width; `buildNotebookDrawPlan` translates the layout into px primitives (multiplying by the advance, wrapping text lines through the injected measurer) and `buildNotebookPicture` records them into a `SkPicture` — paper background first, then a dispatch on `primitive.kind`: lines and barlines as strokes (theme thicknesses), fret digits centered on their string line by font ascent/descent, column texts on their baseline.
3. `<Canvas>` displays the picture declaratively via `<Picture>`; the canvas is `widthPx × max(plan.heightPx, viewport height)` — the canvas always covers the full document height (`plan.heightPx`, №28, decision 4), and the canvas never shrinks below the viewport so a short document still shows paper to the bottom of the screen. The picture itself is windowed (№28): the component builds the full plan once per content change and re-slices it on scroll — `onScroll` (throttle 16 ms) feeds the viewport offset into `computeDrawWindow` with a reserve margin of one viewport height per side, and `applyDrawWindow` cuts the picture's primitives, hit zones, frame zones, and resize edges to those rows; a tap or a capture into an off-window row resolves to null because its zones are not drawn. While a container drag holds, the screen passes the grabbed line as `hiddenLineId` and the same slice path drops it from picture and zones (`hideLineOfPlan`). A `children` slot renders drag overlays (№36) inside the scroll at document coordinates — above the picture, touch-transparent. A `useEffect` guard (`texture-limit.ts`) logs a warning when the canvas height in physical pixels (logical height × `PixelRatio.get()`) exceeds `MAX_CANVAS_TEXTURE_HEIGHT_PX` — beyond a device's GL texture limit Skia may render a blank canvas while scrolling and hit-testing keep working; the guard logs at most once per process.
4. On rotation `useWindowDimensions` changes `widthPx`, and steps 1–3 re-run for the new width; the model never changes (№23).

Deviation note (№28, deliberate): the expectation «the draw window removes the blank-out above the texture limit» is rejected. The window slices the picture's primitives only; the canvas keeps its full height (decision 4), so a document taller than the device's GL texture limit can still render a blank canvas — degradation with a one-time developer-log warning, not a crash. Lifting the limit (canvas tiling) is a separate post-MVP task.

Export happy path (detail: [pdf-export.md](pdf-export.md)) — unimplemented, stage 8:

1. The user taps «Экспорт PDF» in the editor toolbar.
2. Rendering requests layout at the fixed A4 print width — independent of the current screen orientation (№23).
3. The HTML→PDF pipeline paginates by row boundaries and hands the document to the OS (№7, №8).

Preview happy path — unimplemented, stage 7:

1. The user taps «Сохранить» (storage domain writes `tet-<id>.json`).
2. Rendering regenerates the preview — the first system (the tab row up to its first line break) — and caches it as `tet-<id>.png` next to the JSON file, where the library card picks it up (№30).

The screen pipeline above is implemented (`App.tsx` renders `NotebookCanvas` with the demo notebook fixture); the export and preview pipelines have no code yet. <!-- TODO: verify when stage 7/8 code lands -->

## Invariants

- Both renderers always consume the output of the single layout engine; executor code always stays free of geometry computation — all coordinates arrive as ready px from the plan (№14).
- The screen pipeline always converts engine characters to px in exactly one place — `buildNotebookDrawPlan`, by multiplying by `advancePx`; the executor never multiplies ([ADR-0005](../../decisions/0005-screen-renderer-draw-plan-and-skia-executor.md)).
- The draw plan is always a deterministic function of `(model, layout, options)` — same inputs, identical plan (№14, pinned by `plan.test.ts`).
- Text-line wrapping always runs in rendering (not the engine) through an injected `TextLineMeasurer`; the plan never imports a framework font (№6, №32, [ADR-0004](../../decisions/0004-layout-character-units-and-wrap-policy.md) item 4).
- The plan's `heightPx`, `rowOffsetsPx`, and `rowLineIds` always cover the whole ribbon, even when a window slices the primitives and hit zones; the window slices by ribbon-row lineId with the same semantics whether applied at build time or to a finished plan (№28).
- The screen picture always contains exactly the rows of the scroll window plus its reserve margin — primitives, hit zones, frame zones, and resize edges of rows outside the window never reach the picture, and the slice is a pure deterministic function of the full plan and the window (№28).
- Row-frame hits (№36, wave Т2) are always resolved from the plan — `rowFrameZones` through `hitTestRowFrameZone` on the JS thread and its worklet twin inside the pan gesture — never from hand arithmetic in the gesture layer; the two scans are pinned to the same rectangle semantics by the hit-test tests. A zone is always exactly its `rowBandFrame` rect — the visible dashed frame is the hit target — and the zone never alters the primitives it overlays; the Т2а resize-edge priority (`hitTestRowResizeEdge` first) always holds.
- While a container drag holds, the captured line is always absent from the picture and from every hit/worklet table (`hideLineOfPlan`), and the ribbon geometry (`heightPx`, `rowOffsetsPx`, `rowLineIds`, `rowMemberIds`) is always untouched — the restore after drop/cancel is always the same memoized slice without a re-layout (№28, [ADR-0009](../../decisions/0009-frame-capture-drag-move-container-session-clipboard.md)).
- The screen component always derives the draw window from the scroll offset (recomputed on scroll, reserve margin of one viewport height per side) and never rebuilds layout or the plan for a scroll alone (№28); the drag gesture likewise never re-builds while the window re-slices (zone rects travel through a shared value).
- The plan always places the document as one block: a single `leftOffsetPx` centers the tab block in `widthPx` (clamped to the left edge when the document is narrower) and the ribbon always starts at `theme.documentTopPaddingPx`, included in `heightPx` exactly once (№7, №23, [ADR-0005](../../decisions/0005-screen-renderer-draw-plan-and-skia-executor.md) decision 6).
- Fret digits are always drawn in a monospace font (№32). (The bass clef 𝄢 — formerly a built-in Skia path — was removed from rendering on 2026-12-05 together with the text-row handle label; the dashed row frames, drawn since Т1, are the only per-row visual affordance, and the capture zones are their rects.)
- The screen pipeline always re-runs layout and plan on width change and never mutates the notebook model (№23).
- The exported document is always A4 portrait (№7, №33). <!-- TODO: verify (stage 8) -->
- A page break always falls on a row boundary; a row always appears whole on one page (№7). <!-- TODO: verify (stage 8) -->
- An overlong tab system is always resolved by wrapping the system, never by rotating the page to landscape (№7).
- Every PDF page always carries the notebook title in the top-right corner and the page number bottom-center, both in small type (№33). <!-- TODO: verify (stage 8) -->
- The preview always shows the first system of the notebook and is always regenerated when the user taps «Сохранить», caching to `tet-<id>.png` (№30). <!-- TODO: verify (stage 7) -->
- PDF and preview geometry is always computed at its own target width, never inherited from the current screen orientation (№23).

## Configuration

The MVP theme is hardcoded in `src/infrastructure/rendering/theme.ts` (№32); parameters realized by the screen pipeline:

| Parameter | Value | Source |
| --- | --- | --- |
| Fret digits font | monospace family, size 16 | №32 |
| Column text font | monospace family, size 12, `includeFontPadding: false` | №24, №32 |
| Text line font | `sans-serif` family, size 18, line height 36 | №6, №32 |
| Screen background / ink / barline colors | `#FAF7F0` / `#222222` / `#C0392B` | №32 |
| Line thickness | strings 1 px, barlines 2 px | №32 |
| Left gutter margin | `tuningLabelMarginPx` = `tuningLabelGapPx` (6 px) + the widest tuning-label name in the document (mono: chars × label advance) — derived by the plan, `tuningLabelAdvancePx` injected from `fonts.tuningLabels`; former fixed `clefMarginChars` = 4 chars removed on 2026-12-06 when the frame paddings were equalized (letters sit at `rowFrame.padPx` from the left edge, same as the strings' end from the right) | №36 |
| Row frames (dashed) | `rowFrame`: stroke 1 px, dash 4 px / gap 4 px, corner radius 8 px, content padding `padPx` = 12, visible inter-frame gap `minGapPx` = 20 (raised from 3 on 2026-12-22, wave Т4; the plan grows inter-frame zones to `2·padPx + minGapPx` — frames of neighboring rows never touch) | №36, [ADR-0009](../../decisions/0009-frame-capture-drag-move-container-session-clipboard.md) |
| Frame capture zones | hit geometry = the `rowBandFrame` rects themselves (`rowFrameZones`, one per frame; wave Т2 removed the 48 px handle strips `rowHandles`/`MIN_ROW_HANDLE_WIDTH_PX` — the visible frame is the target) | №36, [ADR-0009](../../decisions/0009-frame-capture-drag-move-container-session-clipboard.md) |
| Text line vertical padding | `textLinePaddingPx` = 12, added on both ends of a text-line block by the plan | №32 |
| Document top margin | `documentTopPaddingPx` = 32 — gap above the first ribbon row, included in `heightPx` exactly once | №7, №32, №23 |
| Horizontal centering | plan-level `leftOffsetPx = max(0, (widthPx − (clef margin + strip)) / 2)` — the whole tab block rides as one centered unit; narrower documents clamp to the left edge | №7, №23, [ADR-0005](../../decisions/0005-screen-renderer-draw-plan-and-skia-executor.md) decision 6 |
| Advance measurement | glyph «0» of the fret-digit font | №32, [ADR-0004](../../decisions/0004-layout-character-units-and-wrap-policy.md) |
| PDF page format | A4 portrait (210 × 297 mm), fixed | №7, №33 |
| PDF header/footer type size | small (exact size chosen at implementation) | №33 |
| Preview cache file | `tet-<id>.png` beside `tet-<id>.json` | №30 |
| Screen render window | visible rows plus a reserve margin of one viewport height per side, recomputed on scroll (`onScroll`, throttle 16 ms) | №28 |

## Extension Points

- A third renderer (for example a full-page image or a print theme) plugs in by consuming the same draw plan — the HTML→PDF and preview pipelines of stages 7–8 are planned consumers of `buildNotebookDrawPlan` (№14, №23).
- Preview size options (large / small / none) extend the preview cache without touching the layout engine (№30).
- «Share PDF» from a library card reuses the same PDF pipeline after MVP (№30).
- Font and color themes for headings and texts arrive after MVP; the MVP ships exactly one built-in theme (`theme.ts`), and role-based font resolution (fret digits / column texts / text lines) carries over (№32).
- Lifting the canvas texture-height limit (tiling the document across several canvases) is a separate post-MVP task; the draw window (№28) deliberately does not remove the limit — the canvas stays full height (decision 4, deviation note above).

## Related Specs

- [pdf-export.md](pdf-export.md) — detail spec for the HTML→PDF export pipeline (page format, pagination, page chrome).
- [Layers](../../architecture/layers.md) — the layout engine stays pure Domain logic; renderers act as delivery/infrastructure adapters and never feed geometry back upstream.
- [Data Flow](../../architecture/data-flow.md) — the five-stage pipeline every export and save-triggered preview pass follows.
- [ADR-0004](../../decisions/0004-layout-character-units-and-wrap-policy.md) — character-unit coordinates and the wrap policy the plan consumes.
- [ADR-0005](../../decisions/0005-screen-renderer-draw-plan-and-skia-executor.md) — the draw plan / executor split, role fonts, the path-based clef, final vertical metrics, and page margins (horizontal centering + document top padding).
- [App Shell](../app-shell.md) — hosts the Skia Canvas and the toolbar actions («Сохранить», «Экспорт PDF»).
- [Storage: Library](../storage/library.md) — the library card that consumes the cached `tet-<id>.png` preview.
- [Tabulature](../tabulature/README.md) — the notebook model every rendering pipeline starts from.
- [Layout Engine](../layout-engine.md) — the upstream geometry provider whose character-unit output the plan translates.
