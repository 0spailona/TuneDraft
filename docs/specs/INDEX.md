# Spec Index

Navigation for TuneDraft's specification system. Project status: **stages 1–6 complete** — the Expo toolchain, the `src/` layer skeleton ([ADR-0003](decisions/0003-src-layer-directories.md)), the tabulature notebook model (`src/domain/tabulature/`), the layout engine (`src/domain/layout-engine/`, unit-tested per №34, [ADR-0004](decisions/0004-layout-character-units-and-wrap-policy.md)), the Skia screen renderer (`src/infrastructure/rendering/`, draw plan + executor per [ADR-0005](decisions/0005-screen-renderer-draw-plan-and-skia-executor.md)), and the editing pipeline (`src/application/editing/` + `components/editor/`, per [ADR-0006](decisions/0006-editing-application-controller-entry-glue-plan-hit-test.md); the stage-6 ribbon — drag/trash, column-range selection, scroll window — per [ADR-0007](decisions/0007-ribbon-scroll-window-row-mutations-and-drag.md); the stage-6 design-fix wave — dashed row frames, long-tap frame capture, `move-container` (variant A restructuring), typed session clipboard — per [ADR-0009](decisions/0009-frame-capture-drag-move-container-session-clipboard.md)) exist; storage and PDF export are not implemented yet. Formats and rules: [META.md](META.md). Usage guide: [WORKFLOW.md](WORKFLOW.md). Decision references `(№NN)` point to the numbered decisions table in [КАРТА-ПРОЕКТА.md](../КАРТА-ПРОЕКТА.md).

## Task → Spec

| Task | Read first | Then |
| --- | --- | --- |
| Add code to the `src/` layer skeleton (roadmap stages 2–10; stage 1 is done, see [ADR-0003](decisions/0003-src-layer-directories.md)) | [architecture/layers.md](architecture/layers.md) | [architecture/data-flow.md](architecture/data-flow.md), [WORKFLOW.md](WORKFLOW.md) §6 |
| Implement the notebook data model (roadmap stage 2 — **done**: `src/domain/tabulature/`) | [domains/tabulature/README.md](domains/tabulature/README.md) | [domains/tabulature/notebook-model.md](domains/tabulature/notebook-model.md) |
| Implement the layout engine: geometry, column widths, wrap rules (stage 3 — **done**: `src/domain/layout-engine/`, [ADR-0004](decisions/0004-layout-character-units-and-wrap-policy.md)) | [domains/layout-engine.md](domains/layout-engine.md) | [domains/tabulature/notebook-model.md](domains/tabulature/notebook-model.md), [domains/rendering/README.md](domains/rendering/README.md) |
| Implement the Skia screen renderer (stage 4 — **done**: `src/infrastructure/rendering/`, [ADR-0005](decisions/0005-screen-renderer-draw-plan-and-skia-executor.md)) | [domains/rendering/README.md](domains/rendering/README.md) | [domains/layout-engine.md](domains/layout-engine.md), [architecture/layers.md](architecture/layers.md) |
| Implement note input: cell/column menus, fret panel, undo/redo (stage 5 — **done**: `src/application/editing/` + `components/editor/`, [ADR-0006](decisions/0006-editing-application-controller-entry-glue-plan-hit-test.md)) | [domains/editing/README.md](domains/editing/README.md) | [domains/editing/cell-and-column-menus.md](domains/editing/cell-and-column-menus.md), [domains/tabulature/notebook-model.md](domains/tabulature/notebook-model.md) |
| Implement ribbon rows: capture-and-move drag, scroll window (stage 6 — **done**: ribbon gestures in `src/application/editing/` + overlays/gesture composition in `components/editor/` + scroll window, row-frame capture zones, texture guard in `src/infrastructure/rendering/`, [ADR-0007](decisions/0007-ribbon-scroll-window-row-mutations-and-drag.md); the design-fix wave — dashed frames, long-tap frame capture, `move-container` (variant A), typed session clipboard, Light-only haptics — per [ADR-0009](decisions/0009-frame-capture-drag-move-container-session-clipboard.md)) | [domains/editing/lines-and-gestures.md](domains/editing/lines-and-gestures.md) | [domains/editing/README.md](domains/editing/README.md), [domains/rendering/README.md](domains/rendering/README.md) (virtualization №28) |
| Implement save/load, autosave pocket, library screen (stage 7) | [domains/storage/README.md](domains/storage/README.md) | [domains/storage/pocket.md](domains/storage/pocket.md), [domains/storage/library.md](domains/storage/library.md) |
| Implement PDF export (stage 8) | [domains/rendering/pdf-export.md](domains/rendering/pdf-export.md) | [domains/rendering/README.md](domains/rendering/README.md), [domains/layout-engine.md](domains/layout-engine.md) |
| Change navigation, Read/Edit modes, toolbar, or Back behavior | [domains/app-shell.md](domains/app-shell.md) | [architecture/layers.md](architecture/layers.md) |
| Change tab-line wrapping, column widths, or geometry behavior | [domains/layout-engine.md](domains/layout-engine.md) | [domains/rendering/README.md](domains/rendering/README.md), [domains/editing/README.md](domains/editing/README.md) |
| Change what a mutation may do to the model (cascades, limits, ids) | [domains/tabulature/notebook-model.md](domains/tabulature/notebook-model.md) | [domains/editing/README.md](domains/editing/README.md) |
| Add a new domain spec | [META.md](META.md) (Domain README format) | [WORKFLOW.md](WORKFLOW.md) §3–4 |
| Define an interface between two layers | [contracts/_template.md](contracts/_template.md) | [architecture/layers.md](architecture/layers.md) |
| Change dependency/architecture rules | [architecture/layers.md](architecture/layers.md) | create an ADR from [decisions/_template.md](decisions/_template.md) |
| Understand why a decision was made | [decisions/](decisions/) | [КАРТА-ПРОЕКТА.md](../КАРТА-ПРОЕКТА.md) (source of №NN) |
| Resolve a `TODO: verify` marker | [WORKFLOW.md](WORKFLOW.md) §5–6 | [META.md](META.md) "Current Project State" |
| Learn how to maintain specs | [WORKFLOW.md](WORKFLOW.md) | [META.md](META.md) |

## Dependency Graph

The runtime tree has grown past the stage-1 scaffold: the stage-2 tabulature model (`src/domain/tabulature/`), the stage-3 layout engine (`src/domain/layout-engine/`, which imports only `EntityId` from the tabulature module), the stage-4 screen renderer (`src/infrastructure/rendering/`, which imports the layout engine's `layoutNotebook` and the tabulature `Notebook` type), the stage-5 editing pipeline — the application controller (`src/application/editing/`, which imports the tabulature model downward and reaches the pocket only through its own `PocketWriter` interface) and the Entry glue (`components/editor/`, which imports the controller, the canvas, and the dictionary; [ADR-0006](decisions/0006-editing-application-controller-entry-glue-plan-hit-test.md)) — and the stage-6 ribbon work in the same directories: pure gesture decisions (`src/application/editing/ribbon-gestures.ts` over the plan's row tables, R2), the first-class row mutations (`moveLine`/`deleteLine` in the model), the overlays and gesture composition in `components/editor/`, and the scroll window, row handles, and texture guard in `src/infrastructure/rendering/` ([ADR-0007](decisions/0007-ribbon-scroll-window-row-mutations-and-drag.md)). The intended dependency structure of the six specified domains (downward-only, per [architecture/layers.md](architecture/layers.md); `app-shell` is the Entry Points layer, `tabulature`/`layout-engine` are Domain, `editing` orchestration is Application, `storage`/`rendering` are Infrastructure):

```
                ┌─────────────────────────────────┐
                │           app-shell             │  navigation, Read/Edit modes,
                │ (№23, №28, №31, №32, №37, №39,  │  toolbar, Back contract,
                │            №40)                 │  rotation, i18n, theme
                └────────┬───────────────┬────────┘
         dispatches      │               │  «Сохранить»/close/restore
         user intent     ▼               ▼
              ┌───────────────┐   ┌───────────────┐
              │    editing    │   │    storage    │
              │ (№5, №21, №25,│   │ (№26, №29,    │
              │ №35–№37, №40) │   │  №30, №38)    │
              └───────┬───────┘   └───────┬───────┘
              mutates │         persists │
                model │       as JSON    │
                      ▼                   ▼
                ┌─────────────────────────────────┐
                │           tabulature            │  pure data model:
                │ (№1–№4, №6, №18–№22, №35)       │  notebook, lines, columns,
                └────────────────┬────────────────┘  notes, texts, tuning
                          model │
                                ▼
                        ┌───────────────┐  geometry,    ┌────────────────┐
                        │ layout-engine │  own width    │   rendering    │
                        │ (№14, №20,    │  (№14, №23)   │ (№7, №8, №14,  │
                        │ №23, №24, №28)│──────────────▶│ №30, №33)      │
                        └───────────────┘               └────────────────┘
```

The three chains: **model → layout → render** (geometry flows from the tabulature model through the layout engine into both renderers); **model ← editing ← shell** (the shell dispatches intent to editing, editing mutates the model); **storage under shell** (the shell's toolbar Save/Close and the startup restore prompt drive storage, which persists the model as `tet-<id>.json`).

## Directory

```
docs/specs/
├── META.md                                    spec formats, rules, update protocol
├── INDEX.md                                   this file
├── WORKFLOW.md                                how to work with the spec system
├── architecture/
│   ├── layers.md                              layer model + dependency rules, mapped to domains
│   └── data-flow.md                           five-stage operation pipeline + stage-5 worked example
├── domains/
│   ├── app-shell.md                           navigation, modes, toolbar, Back, i18n, theme (№23, №28, №31, №32, №37, №39, №40)
│   ├── layout-engine.md                       column geometry: model → coordinates, wrap rules (№14, №20, №23, №24, №28)
│   ├── tabulature/
│   │   ├── README.md                          notebook/lines/columns/notes model overview (№1–№4, №6, №18–№22)
│   │   └── notebook-model.md                  entity catalog, column states, cascades, error semantics (№19, №20, №22, №35)
│   ├── editing/
│   │   ├── README.md                          selection, menus, gestures, undo/redo, mode gating (№5, №11, №21, №25, №35–№37, №40)
│   │   ├── cell-and-column-menus.md           fret panel 0–24, barline, column menu operations (№5, №21, №24, №35)
│   │   └── lines-and-gestures.md              ribbon rows: insert/move/delete, drag handles, trash (№11, №36)
│   ├── storage/
│   │   ├── README.md                          JSON files, previews, pocket, AsyncStorage overview (№26, №29, №30)
│   │   ├── pocket.md                          single autosave pocket: lifecycle, startup restore (№26)
│   │   └── library.md                         cards, sorting, corrupted JSON, creation flow (№30, №38–№40)
│   └── rendering/
│       ├── README.md                          Skia screen + HTML→PDF pipelines from layout output (№14, №23, №28, №30)
│       └── pdf-export.md                      A4 export: pagination, page chrome, sharing (№7, №8, №33)
├── contracts/
│   └── _template.md                           contract template — no real boundaries yet
└── decisions/
    ├── _template.md                           ADR template
    ├── 0001-bootstrap-spec-system-before-code.md
    ├── 0002-specs-live-in-docs-specs.md
    ├── 0003-src-layer-directories.md          src/ layer directories: domain/application/infrastructure/i18n (stage 1)
    ├── 0004-layout-character-units-and-wrap-policy.md   character-unit coordinates + measure-boundary wrap (stage 3)
    ├── 0005-screen-renderer-draw-plan-and-skia-executor.md   draw plan + Skia executor, role fonts, path clef (stage 4)
    ├── 0006-editing-application-controller-entry-glue-plan-hit-test.md   editing controller, entry glue in components/editor/, snapshot history, PocketWriter, plan hit-test (stage 5)
    ├── 0007-ribbon-scroll-window-row-mutations-and-drag.md   full canvas + sliced draw window, first-class row mutations, drag/range-selection mechanics, texture limit (stage 6)
    ├── 0008-ribbon-drag-haptic-feedback-expo-haptics.md   tactile feedback for ribbon drags: expo-haptics behind an Entry-layer wrapper, three call points (grab/arm/trash entry), VIBRATE only (stage 6)
    └── 0009-frame-capture-drag-move-container-session-clipboard.md   ribbon drag rebuilt: dashed frame = drag unit, long-tap capture, drop = move-container (variant A restructuring), typed session clipboard, Light-only haptics (stage 6 design-fix wave)
```
