# 0021 — Responsive layout contract for phone, tablet and desktop viewports

- Trigger: contract
- Status: accepted
- Date: 2026-12-22
- Activity: ACT-01 (US-006, responsive-layout-contract)
- Deciders: Repository owner
- Base line: `develop` (1.x)

## Context

Zuro's 1.x shell was built for a desktop window that never shrinks below
`900×600` and opens at `1280×800`. The backstage keeps a permanent rail beside
its pane, the tab strip shows full labels, the template grid and recent
structures table assume a wide row, and dialogs use a centered fixed panel. A
user on a phone, a tablet, a small laptop window or a wide monitor has no
defined layout: affordances clip, the canvas loses usable area, or horizontal
scrolling appears. US-006 makes the same app usable on any screen size without
horizontal scrolling, clipped controls or a toolbar that eats the canvas, while
keeping desktop drawing and performance unchanged.

US-007 (Android) follows this story and needs the safe-area, viewport,
on-screen keyboard and touch foundations to already exist in the web layer, so
US-006 lands first and defines them additively (their desktop values are zero
or no-ops). The approved decisions settle the product boundary:

- **Breakpoints:** compact `<600px`, medium `600–1023px`, desktop `>=1024px`,
  wide `>=1440px`; reference viewports `360×640`, `640×360`, `768×1024`,
  `900×600`, `1280×800` and `1920×1080`.
- **Tauri window minimum:** lower `src-tauri/tauri.conf.json`
  `minWidth`/`minHeight` from `900×600` to `360×480`; the default window still
  opens at `1280×800`.
- **Dense affordances reflow:** the backstage collapses to a single pane with a
  compact selectable section nav; the tab strip scrolls horizontally with
  compact labels; the template grid loses columns; the recent table becomes
  stacked rows/cards; dialogs (including Models) go near-full-screen with a
  scrollable body and sticky actions.
- **Ketcher toolbar/canvas on narrow:** rely on Ketcher 3.21's own responsive
  toolbar/wrapping first, with minimal app-level CSS overrides only where it
  clips, overflows or eats the canvas, preserving all tools reachable; no
  forked or own compact toolbar.
- **Touch/mouse:** responsive layout by size; `(pointer: coarse)` queries apply
  `>=44px` interactive targets and mobile input behavior for touch while
  preserving current desktop density/mouse behavior. No separate
  interaction-mode switching in this story.
- **Safe areas/notches:** respect `env(safe-area-inset-*)` and add the mobile
  viewport meta (`viewport-fit=cover` in `index.html`, edit in ACT-03). The
  on-screen keyboard must not cover the focused field (visualViewport/focus
  scroll behavior).
- **Orientation:** portrait and landscape phone are both supported.
- **Verification:** Playwright viewport matrix plus targeted unit/CSS contract
  tests plus manual checklist entries, not only by eye. Desktop `1280×800`
  drawing/performance stays unchanged and the desktop window still opens at
  `1280×800`.

This is a contract decision: it adds a responsive layout/window/touch/safe-area
contract across the webview shell, the Tauri window configuration, the app CSS
override boundary and the test boundary. The concrete rules live in
`docs/planning/contracts.md` §5.3 and §6.5.

## Decision

### 1. Breakpoints and reference viewports

Layout is classified by the layout viewport width in CSS pixels, independent of
device brand or user-agent:

| Tier      | Width range      | Layout behavior                                        |
| --------- | ---------------- | ------------------------------------------------------ |
| `compact` | `< 600px`        | single-column, single-pane dense reflow and touch mode |
| `medium`  | `600px – 1023px` | narrow reflow without the compact single-column stack  |
| `desktop` | `>= 1024px`      | the existing desktop shell; `wide` refines above it    |
| `wide`    | `>= 1440px`      | desktop shell with additional available width          |

The reference viewports are contract values, not device names:

| Reference viewport | Use case               | Tier at that width |
| ------------------ | ---------------------- | ------------------ |
| `360×640`          | phone portrait         | compact            |
| `640×360`          | phone landscape        | medium             |
| `768×1024`         | tablet                 | medium             |
| `900×600`          | narrow desktop window  | medium             |
| `1280×800`         | default desktop window | desktop            |
| `1920×1080`        | wide desktop           | wide               |

A window resize or orientation change re-evaluates the layout from the current
width and height. It never remounts the Ketcher editor, calls `setMolecule`,
changes tabs, paths, dirty flags, undo history or dialog state.

### 2. Window minimum and desktop baseline

- `src-tauri/tauri.conf.json` keeps the default window `width: 1280`,
  `height: 800` and lowers `minWidth`/`minHeight` to **`360×480`**.
- The desktop window still opens at `1280×800`; the `1280×800` layout, drawing
  behavior, pointer density and performance gate are unchanged.
- The browser fallback follows the same responsive CSS and breakpoints.
- No new Tauri command, capability, scope or persistence is added for layout;
  responsive state is derived from the viewport and pointer media queries.

### 3. Dense affordance reflow

Below the desktop breakpoint (`< 1024px`, compact and medium), and in short
viewports where a surface would otherwise clip:

- **Backstage:** collapses from rail + pane to a single pane with a compact
  selectable section nav. All four sections (Welcome, Open, Models, About) stay
  reachable, Welcome is still the default, Models still opens the real
  `ModelSetupDialog` above the overlay, About/support content is unchanged,
  **Back to editor** and `Escape` still close it and the dialog focus trap is
  preserved. Desktop and wide keep the existing rail + pane.
- **Tab strip:** scrolls horizontally with compact labels; it never wraps into
  extra rows that eat canvas area and never clips the active tab. File and home
  controls stay reachable, every open tab remains reachable, the active tab is
  brought into view, and the dirty dot and naming-layer tooltip/accessible label
  are unchanged. Desktop keeps the current strip.
- **Template grid:** loses columns as the width narrows (desktop/wide keep the
  existing column count, medium reduces it, compact collapses to one column).
  Cards stay reachable with no nested horizontal scrolling.
- **Recent structures table:** becomes stacked rows/cards below the desktop
  breakpoint; every value (thumbnail, name, format, size, date, validation
  status) and existing action (Open/Remove) stays present and reachable with no
  horizontal table scroll. Desktop keeps the table.
- **Dialogs, including Models (and Search, errors/notices):** at compact and
  medium widths (and whenever the panel would clip in a short viewport) they go
  near-full-screen inside the safe area with a scrollable body and sticky
  header/actions; all actions stay reachable and focusable, and `role="dialog"`,
  the accessible name, focus trap and `Escape` semantics are unchanged. The
  desktop `1280×800` centered panel and the existing `900×600` fit stay usable.
- **App controls:** the custom toolbar and command controls wrap or scroll
  without hiding commands; Save, New, Export, Models and Search stay reachable
  at every reference viewport. No reference viewport requires page-level
  horizontal scrolling.

### 4. Ketcher toolbar and canvas on narrow viewports

- Rely on **Ketcher 3.21's own responsive toolbar/wrapping** first. Do not build
  an own/forked compact toolbar and do not add a Ketcher patch for
  responsiveness.
- App-level CSS overrides are allowed only where Ketcher's toolbar clips,
  overflows or eats the canvas. They live in app-owned CSS (`src/ui/`), are
  minimal and documented, and preserve every tool as reachable (wrapping or
  scrolling, never hiding or removing tools).
- The canvas keeps a usable drawing area at all reference viewports, and app
  chrome never covers the toolbar or canvas. Overrides are re-checked on any
  Ketcher upgrade under the existing version-bound compatibility rule.

### 5. Touch, pointer and input behavior

- Layout adapts by viewport size; interaction density adapts independently by
  pointer type.
- Under `(pointer: coarse)`, interactive targets are at least **`44×44` CSS
  pixels** (custom toolbar controls, tabs, backstage nav/cards/table actions,
  dialog and Models buttons/fields, search controls, menu items), touch
  scrolling is enabled for the tab strip and dialog bodies, and mobile input
  behavior applies (for example input text of at least `16px` to avoid zoom and
  touch-friendly form controls). Hover-only affordances such as the naming
  tooltip must remain available through focus/tap/accessible label; actions are
  never reachable only by hover.
- Under `pointer: fine` the current desktop density and mouse behavior are
  preserved unchanged.
- There is no manual interaction-mode setting or mode switch in this story;
  size and pointer media queries handle desktop, touch and hybrid devices
  without extra state.

### 6. Safe areas, viewport meta and on-screen keyboard

- `index.html` uses the mobile viewport meta
  `width=device-width, initial-scale=1.0, viewport-fit=cover` (the edit lands
  in ACT-03).
- The app shell, backstage, tab strip, toolbar, near-full-screen dialogs and
  sticky actions respect `env(safe-area-inset-top)`, `env(safe-area-inset-right)`,
  `env(safe-area-inset-bottom)` and `env(safe-area-inset-left)` so notches,
  camera cutouts and home indicators never cover controls in portrait or
  landscape. Desktop insets are zero and leave the existing layout unchanged.
- An on-screen keyboard must not cover the focused field. The shell/dialog
  height follows the visual viewport (for example `visualViewport` resize/scroll
  tracking and dynamic viewport units rather than a fixed `100vh`), and
  focusing an input/textarea/select/contenteditable scrolls it into the visible
  area above the keyboard. Dialog bodies remain scrollable and sticky actions
  stay reachable while the keyboard is open; no fixed pixel height clips the
  focused field.

### 7. Orientation

Portrait and landscape phone orientations are both supported. Rotation is
treated as a normal viewport resize: the width selects the tier (for example
`360×640` is compact and `640×360` is medium), safe-area insets are re-applied,
and the document, tabs, dirty state, undo history and open dialog/input state
are preserved. No orientation lock is added.

### 8. Verification contract

- **Playwright viewport matrix:** the committed suite runs the reference
  viewports (`360×640`, `640×360`, `768×1024`, `900×600`, `1280×800`,
  `1920×1080`) with deterministic viewport, orientation and coarse-pointer/touch
  emulation. It asserts no horizontal overflow or clipped controls, visible and
  reachable controls, the reflow rules above (backstage, tab strip, template
  grid, recent table, dialogs/Models), a usable canvas with reachable tools,
  coarse-pointer targets of at least `44px`, and the mobile viewport/safe-area
  contracts. Existing `1280×800` coverage stays green.
- **Targeted unit/CSS contract tests:** real-file source/CSS contracts pin the
  breakpoint values, `360×480` Tauri minimum with the `1280×800` default,
  `viewport-fit=cover`, the reflow rules, `44px` coarse-pointer targets,
  `env(safe-area-inset-*)` usage, keyboard/visualViewport focus handling and
  the Ketcher override boundary (no own compact toolbar/patch, all tools
  reachable).
- **Manual checklist entries:** real-device/WebView checks cover phone
  portrait/landscape, tablet, the `360×480` narrow desktop minimum, wide
  desktop, touch targets, notches/safe areas, the real on-screen keyboard not
  covering the focused field, and unchanged desktop `1280×800` drawing and
  performance. Verification is not only by eye; screenshots are never the sole
  evidence.
- The full harness (`--fast`, activity and story gates) stays green, and the
  layout change does not regress the desktop performance baseline.

### 9. Ordering with Android

US-006 lands before US-007 (Android), which consumes this viewport, safe-area,
keyboard-focus and coarse-pointer contract rather than re-deciding it.

## Alternatives considered

| Alternative                                               | Why not                                                                                                                                                                                    |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Keep the `900×600` minimum window and desktop-only layout | Blocks narrow desktop windows, tablets and phones, and leaves US-007 (Android) without safe-area/viewport/touch foundations.                                                               |
| Choose layouts by device name or user-agent               | Fragile on resizable desktop windows, tablets and hybrid devices; width-based media queries reflow the same app on any surface and on resize.                                              |
| Build an own compact Ketcher toolbar or fork the toolbar  | Duplicates Ketcher, drifts on upgrades and violates the patch boundary; Ketcher 3.21 already wraps/responsively adapts its toolbar, so minimal app CSS overrides keep all tools reachable. |
| Scale/zoom the fixed desktop layout                       | Blurs text, wastes canvas area and produces unusably small touch targets instead of reflowing content into the available width.                                                            |
| Add a mouse/touch interaction-mode switch                 | Adds persistent mode state and a setting for something CSS size and pointer media queries can handle; hybrid devices would need manual switching.                                          |
| Hide or disable tools on narrow viewports                 | Violates "all tools remain reachable" and removes capability from phone/tablet users; wrap/scroll and Ketcher's own responsive toolbar keep them.                                          |
| Wrap the tab strip into multiple rows                     | Eats drawing canvas height on short screens; a single horizontally scrolling strip with compact labels preserves canvas area and reachability.                                             |
| Keep centered fixed dialogs on small screens              | Clips headers/actions and loses the focused field behind the on-screen keyboard; near-full-screen panels with scrollable bodies and sticky actions keep every action reachable.            |
| Verify responsive layout only by eye or screenshots       | Not a regression guard and not repeatable; a Playwright viewport matrix, source/CSS contract tests and real-device manual entries catch breakage and desktop regressions.                  |
| Build a separate mobile layout/app or defer safe areas    | Out of scope and duplicates the shell; safe areas/keyboard/viewport meta are additive and zero on desktop, so defining them now avoids churn when Android lands.                           |
| Accept a horizontal page scroll on narrow screens         | Breaks the core promise of the story; reflow, wrapping/scrollable regions and stacked rows keep every reference viewport free of page-level horizontal scrolling.                          |

## Consequences

- **Positive:** the same app is usable on a phone, tablet, narrow desktop window
  and wide monitor without horizontal scrolling, clipped controls or a toolbar
  that eats the canvas; a desktop window can shrink to `360×480`; touch targets,
  safe areas, orientation and on-screen keyboard behavior are defined once and
  reused by US-007; desktop `1280×800` drawing and performance remain unchanged.
- **Negative:** the shell gains responsive breakpoint/touch/safe-area CSS and
  reflow changes across the backstage, tab strip, template grid, recent table,
  dialogs and toolbar; the Playwright suite runs more viewport projects and
  gains deterministic emulation helpers; Ketcher upgrades must re-check the
  minimal app CSS overrides; real soft keyboards and notches stay manual device
  checks.
- **Follow-up:** ACT-02 extends `playwright.config.ts`, `e2e/support/` and
  `scripts/lib/` with the viewport matrix projects, deterministic
  viewport/orientation/coarse-pointer emulation helpers and policy contract
  tests; ACT-03 adds responsive breakpoint tokens/CSS and component reflow in
  `src/ui/`/`src/app/`, updates `index.html` (`viewport-fit=cover`) and
  `src-tauri/tauri.conf.json` (`360×480` minimum), adds touch/safe-area/
  keyboard-focus handling and minimal Ketcher overrides, with Vitest/CSS
  contract tests; ACT-04 adds the Playwright viewport-matrix flows, fixes layout
  defects while preserving `1280×800`, and adds the manual checklist entries;
  US-007 (Android) consumes the contract afterwards.

## References

- `docs/planning/contracts.md` §1, §5.3, §6.5, §7, §8 — responsive layout,
  window minimum, touch/safe-area/keyboard contract, test boundary, compatibility
  and ownership.
- `docs/planning/architecture.md` §1–§6 — context, containers, layers, data,
  responsive flow, cross-cutting concerns and test boundaries.
- `docs/planning/structure.md` §1–§4, §6 — responsive CSS/tokens, viewport
  matrix support and contract-test homes.
- `docs/planning/sequences/responsive-layout.puml` — breakpoint selection,
  reflow, touch, safe-area/keyboard and verification flow.
- `docs/planning/c4/context.puml`, `container.puml`, `component.puml` —
  phone/tablet/desktop context and the webview-only responsive boundary.
- `docs/testing.md` §6.3, §6.4, §6.9 and `docs/harness/testing-notes.md` §5.3,
  §5.7 — viewport matrix, CSS contract tests and manual checklist entries.
- Related ADRs: 0011 (Ketcher 3.21 and the version-bound override boundary),
  0016 (Zuro identity and design tokens), 0017 (Playwright integration tests
  with mocked boundaries).
