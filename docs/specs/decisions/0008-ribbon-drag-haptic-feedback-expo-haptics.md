# ADR-0008: Tactile feedback for ribbon drag gestures — expo-haptics behind an Entry-layer wrapper, three call points only

## Status

Accepted

> **Amendment (2026-12-23, wave Т2/Т2б — [ADR-0009](0009-frame-capture-drag-move-container-session-clipboard.md)).** The old drag mechanism (handle grab, trash arming, trash entry) is abolished, so two of the three call points are gone from the screen: `trashArmed()` (Medium) and `trashEntered()` (Heavy) remain in the wrapper (`components/editor/haptics.ts`) but have **no call sites** — their tests pin the style mapping only. The live haptics are Light-only: `rowGrabbed()` (Light) moved to the recognized long-tap capture of a dashed frame (Т2), and `rowDropped()` (Light) fires on an actually applied `move-container` drop (Т2б) — a gesture the original decision did not have. **The Medium/Heavy triggers are deferred, not dead**: they return with the future row-deletion mechanism (separate ТЗ, КАРТА «Отложенное»), which will re-examine this ADR's call points against its own decision moments. The structural gates of the original decision (reading mode has no haptics by construction; the wrapper is the single dependency point; fire-and-forget) are unchanged. **Second amendment (2026-12-25, hybrid long-press — [ADR-0009](0009-frame-capture-drag-move-container-session-clipboard.md)):** `rowGrabbed()` returns to `handleRibbonDragStart` — the vibration marks the drag activation (the first movement past the slop), while the recognized long-press opens the row menu silently.

## Context

Stage 6 landed the ribbon drag surface ([ADR-0007](0007-ribbon-scroll-window-row-mutations-and-drag.md)): grabbing a row by its handle, arming trash mode with a long-press on the handle (№36), and dropping the row into the trash ✕. All feedback at these decision moments is visual (floating preview, insertion line, ✕ highlight), and on a tablet held in one hand the eye is often not on the gesture point. Three moments are effectively invisible decisions:

1. The grab itself — the drag starts only from a handle (worklet hit over `rowHandles`), and the user gets no confirmation that the row «came off» the document.
2. Trash arming — a long-press on a handle (≥ 300 ms) silently switches the upcoming pan from «move» to «delete»; nothing distinguishes it from a mere hold before the finger moves.
3. Trash entry — the row crosses into the ✕ zone; while the finger holds inside the zone nothing indicates the drop will delete.

The questions: which vibration API, where exactly to call it (the gesture pipeline is split across UI-thread worklets and JS callbacks), how to avoid repeat-triggering while the finger rests inside the ✕, what happens in reading mode («Чтение», №40), and what the dependency costs in Android permissions and in the build (the app is currently native-rebuild-free apart from Skia: `expo-status-bar` is the only other native module beside `@shopify/react-native-skia`).

## Decision

1. **expo-haptics (`~57.0.3`, SDK 57) is the API; impact styles encode the three moments: Light = grab, Medium = arm, Heavy = trash entry.** The package is part of the official Expo SDK set (version-aligned by `npx expo install`), exposes `impactAsync(ImpactFeedbackStyle)` on Android through the platform haptics service, and its AndroidManifest declares exactly one permission — `android.permission.VIBRATE`, a normal (install-time, no user-consent) permission; nothing beyond VIBRATE is pulled into the build. The TODO in the ТЗ to verify the SDK-57-compatible version is resolved by the registry (`57.0.3` installed).

2. **Exactly three call points, all inside the existing JS-thread callbacks — no new gesture plumbing.** Every relevant delivery is already `runOnJS`-routed from the worklets (drag start/move/end and long-press in `NotebookCanvas`), so the calls live where the decisions already live in `EditorScreen`:
   - `handleRibbonDragStart` — after the early returns (row absent from plan tables / model): only a **real** grab vibrates (`rowGrabbed()`, Light).
   - `handleLongPress`, the `event.handleLineId !== null` branch — the recognized long-press on a handle is the arming moment (`trashArmed()`, Medium); the earlier returns (reading mode №40, an active drag) stay vibration-free.
   - `handleRibbonDragMove`, the `'delete'` branch — the trash-active write `trashActive.value = isRibbonTrashHit(...)` becomes a transition check: the previous value is read before the write, and `false → true` fires `trashEntered()` (Heavy). A finger **resting** inside the ✕ sees `true → true` on every move event and never re-triggers; re-entry from outside vibrates again — by design, it is a new crossing.

3. **Reading mode has no haptics by construction, not by a flag check.** In reading mode the screen passes no `ribbonDrag` handlers and no `onLongPress` for row handles to the canvas (№40) — the recognizers are not even assembled — so there is no code path from «Чтение» into the wrapper. The gating is the same structural one that already silences all editing gestures in reading.

4. **The wrapper `components/editor/haptics.ts` is the single dependency point; calls are fire-and-forget.** Three named functions (`rowGrabbed`, `trashArmed`, `trashEntered`) hide expo-haptics from the screen; `impactAsync`'s promise is discarded explicitly (`void`) — a haptic is launched and forgotten, a failed vibration must not throw into a live gesture (expo-haptics resolves even without a vibration engine). The wrapper sits in `components/editor/` (Entry, R4) next to its only consumer, like `theme.ts`.

5. **No settings toggle for MVP.** Haptic feedback follows the gestures unconditionally in edit mode; a user-facing switch would need a settings surface that does not exist yet (post-MVP; the wrapper makes the future gate a one-line change in one file).

## Consequences

**Positive**

- Tactile confirmation at exactly the three decision moments of a delete-drag; the repeat-guard (previous-value read before the write) reuses the trash-active state that already exists — no new shared values, no new refs.
- The wrapper is unit-tested headlessly with `jest.mock('expo-haptics')` (№34): style mapping and the fire-and-forget contract are pinned without a device. `EditorScreen` is not imported by any test, so the jest chain never loads native canvas modules — the new suite keeps that property (it imports only the wrapper).
- The dependency cost is bounded: one normal permission (VIBRATE), version-locked by the Expo SDK, one import site.

**Negative**

- **A native rebuild is required before the behavior is observable on a device**: expo-haptics adds a native module to the Android build, so the next device session (roadmap stage-6 device verification) must run `expo run:android` again — jest and typecheck alone cannot exercise the real vibration.
- Style intensity (Light/Medium/Heavy) is not asserted by automated tests beyond the call arguments — actual perceived strength is a device-session judgment, tunable later in one file.
- The transition guard reads the previous `trashActive.value` on the JS thread; if a future change moved this decision into a worklet, the read would need a worklet-side mirror instead.

## Alternatives Considered

- **`react-native-haptic-feedback`** — rejected: outside the Expo SDK versioning scheme (no SDK-57-aligned release channel), a second haptics dependency with the same VIBRATE permission buys nothing over expo-haptics.
- **Raw `Vibration.vibrate(pattern)` from react-native core** — rejected: pattern-based vibration without impact-style intensity mapping; reproducing «light vs heavy» means hand-tuned millisecond patterns that feel arbitrary across devices.
- **Triggering from the worklets (UI thread)** — rejected: expo-haptics is a JS-thread API; calling it from worklets would add `runOnJS` plumbing for events that already land in JS callbacks — the existing delivery is the cheaper path.
- **Vibrate on trash-arm release instead of long-press recognition** — rejected: the arming decision (№36) completes at recognition; vibrating at release would confirm a moment the gesture has already left behind.
- **A user settings flag now** — deferred: no settings screen exists in MVP; unconditional behavior in edit mode matches the visual feedback, which is likewise unconditional (post-MVP task).
