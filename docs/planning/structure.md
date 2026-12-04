# Structure

The tree as it exists on the 0.x line. Paths are relative to the repository
root; there are no absolute paths and no `../`.

```text
src/                    React + Ketcher frontend
  main.tsx              bootstrap: install logging, mount the React root
  vite-env.d.ts         Vite client typings
  app/                  composition root and shell hooks
    App.tsx             composition root: useAppShell() + <AppView shell>; no
                        domain or integration logic (200 code-line ceiling)
    useAppShell.ts      application shell: composes the state, command and
                        effect hooks and returns the AppShell view model
                        (250 code-line ceiling)
    useShellEffects.ts  binding effects: tab restore, editor wiring/autosave/
                        close guard, file-saver routing, document shortcuts
    useAppCommands.ts   instantiates the command controllers, returns handlers
    hooks/              one concern each, no domain decisions
      useEditorSession.ts editor readiness, provider, shared refs and callbacks
      useTabs.ts          tab-set state, restore promise and id allocator
      useDialogs.ts       dialog flags, setters and the keydown mirrors
      useRecents.ts       recent-document list and the Welcome rows
      useLibrary.ts       structure-library data and preview rendering
  controllers/          command and lifecycle decisions, dependency-injected:
                        they receive their state, refs and callbacks as
                        arguments, hold no JSX and import no React
    backstageController.ts backstage open/close and the workflow commands it dispatches
    editorLifecycle.ts  Ketcher load/switch, autosave restart and snapshot flush
    fileController.ts   File menu dispatch table and the Export dialog command
    saveController.ts   Save, Save As and the routed blob writer
    closeController.ts  window and per-tab close guards and window destroy
    tabController.ts    new document, tab cycles, restore and title decisions
  core/                 pure code: no React, no DOM/localStorage, no Tauri, no
                        Ketcher, no import from services/ or above. "Pure" is
                        about isolation from the runtime, not "domain": these
                        modules carry UI-copy and command rules as well as the
                        document and tab model.
    document.ts         open/save/export request shapes, naming and the tab
                        projection Save and Export consume
    tabs.ts             tab state, titles and the close-guard decision
    autosave.ts         debounced autosave scheduler and snapshot contract
    backstage.ts        backstage section ids, labels and the unknown-id guard
    closeGuardCopy.ts   copy for the close-guard prompt
    fileMenu.ts         File menu items and recent-section label
    saveRoute.ts        routes a saved blob to its download/write destination
    shortcuts.ts        pure keyboard-shortcut matcher and consumption rule
    templateLibrary.ts  pure mapper from Structure Library entries to templates
    recentList.ts       pure recent-document list operations
    recentRows.ts       recent-row formatting and preview file names
    errorText.ts        user-facing error copy and normalization
  services/             I/O and adapters kept out of the React tree. Services
                        own every Tauri, Ketcher, filesystem, localStorage and
                        network boundary; nothing above them talks to those
                        runtimes directly.
    indigoApi.ts        sidecar discovery: poll /v2/info, parse the real port
    fetchWithTimeout.ts abortable fetch with a hard platform timeout
    logging.ts          Tauri log bridge initialization
    ketcherOptions.ts   private Ketcher seams (library, armed tool, server mode)
    structureLibrary.ts deferred, cached Structure Library build
    recentStorage.ts    localStorage adapter for the recent-document list
    recentLoader.ts     recent-structure rows: file facts, validation, previews
    previewCache.ts     on-disk structure-preview cache
    tabStore.ts         per-tab recovery snapshots and discards on the filesystem
    fileSaver.ts        routed blob and text writer (Tauri fs + browser download)
  ui/                   presentational React components; imports no controller,
                        service call or domain decision
    AppView.tsx         presentational shell: strip, File menu, editor, backstage
    Button.tsx          shared button and its variants
    Dialog.tsx          shared dialog frame
    tokens.ts           design tokens
    editorButtons.ts    editor action button definitions
    dialogs/
      DocumentDialogs.tsx close-guard, error, export and notice dialogs
    menu/
      FileMenu.tsx      File menu trigger and popup
    tabs/
      TabStrip.tsx      tab strip chrome
      HomeButton.tsx    backstage home trigger
      tabStrip.test.ts  tab-strip source and token contract
    backstage/
      Backstage.tsx     backstage overlay: rail and section router
      ...               welcome, open, models and about sections plus helpers
      welcomeTemplates.test.ts  Welcome cards, template insert and backstage contracts
  contracts/            repo-wide configuration contracts, not a module layer:
                        Vitest suites that read src-tauri, scripts, Taskfile and
                        patches. No app code imports anything from here.
    capabilities.test.ts Tauri fs scope and permissions
    ketcherPatch.test.ts narrowed ketcher-core patch and installed dist
    nativeLibs.test.ts   host-library skip lists in the build scripts
  *.test.ts(x)          colocated Vitest suites beside the module they own

src-tauri/              Tauri host
  src/lib.rs            lifecycle: free port, spawn/supervise indigo-server
  capabilities/         what the WebView may call
  tauri.conf.json       window, bundle and security configuration
  icons/                app icons
  sidecar/              indigo-server crate (axum)
  lib/<platform>/       generated native libs (ignored)

docs/planning/          this foundation (overview, architecture, stack, ...)
docs/harness/           how the harness works and what each gate proves
docs/generated/         generated API docs (ignored)
scripts/                harness engine, packaging, native-lib tooling
scripts/lib/            node:test contract suites
patches/                Ketcher patches applied at install
progress/               session state (current ignored) and durable history
build/                  generated packages (ignored)
```

## Layers and dependency direction

Five module folders, one direction, plus a `contracts/` suite folder that no
module imports. A module may import **downward only**:

| Layer          | May import                                                                    | May not import                                       |
| -------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------- |
| `ui/`          | props and React; pure types when unavoidable                                  | `app/`, `controllers/`, `services/` or `core/` logic |
| `app/`         | everything below it                                                           | — (it is the composition root)                       |
| `controllers/` | `core/` and injected `services/` functions                                    | React, JSX, `ui/` or `app/`                          |
| `core/`        | nothing external (no React, DOM, Tauri, Ketcher, `localStorage`, `services/`) | any other layer                                      |
| `services/`    | platform APIs (Tauri, Ketcher, filesystem, network) and pure `core/` helpers  | `app/`, `controllers/` or `ui/`                      |
| `contracts/`   | repo files (`src-tauri/`, `scripts/`, `Taskfile.yml`, `patches/`) for tests   | app code; nothing in `src/` imports it               |

- `ui/` renders from props only: it receives data and handlers from `app/` and
  never reaches into a controller or an adapter. It may hold presentational
  constants (tokens, button definitions) but no command rule.
- `app/` is the only layer that wires everything: it builds the shell, owns the
  hooks and instantiates the controllers with live state.
- `controllers/` hold decisions, not effects: they receive their state, refs and
  callbacks as a `*Deps` interface and import `core/` rules (and, through an
  injected callback, a `services/` adapter).
- `core/` is the bottom of the tree. "Pure" means no runtime: it is not a domain
  layer, so it may carry UI copy and command rules alongside the document and
  tab models.
- `services/` are the only modules that touch a runtime boundary.
- `contracts/` holds the Vitest suites that guard repo-wide configuration
  (Tauri capabilities, build-script skip lists, Ketcher patches). They read real
  files with `../../` paths and are not an importable layer.

## Removed legacy modules

Two modules were deleted because nothing consumed them; keeping them would
document a contract the app no longer has:

- `src/autosaveStore.ts` — Tauri I/O for recovery snapshots with **zero
  references** from `src/` or `scripts/`. The live autosave path is
  `src/core/autosave.ts` (scheduler) plus `src/services/tabStore.ts` (per-tab
  snapshots);
  `autosaveStore` was the abandoned earlier design.
- `src/templates.ts` — the legacy curated ring pool. Only its own test imported
  it, and its last line was a compatibility re-export
  (`export { sampleTemplates as pickTemplates } from "./templateLibrary"`). The
  Welcome cards read Ketcher's real Structure Library through
  `src/core/templateLibrary.ts`; the facade and its curated descriptors were
  therefore removed rather than moved.

The mixed legacy templates test was split at the same time: its
curated-template blocks went with the module, and the live Welcome,
template-card and insert-failure contracts moved to
`src/ui/backstage/welcomeTemplates.test.ts`.

## Rules

- New frontend modules go under `src/`, with their test beside them.
- `src/app/` is the **composition root**: it holds the shell hooks, the command
  binding and the app entry wiring. The `src/` root holds exactly two files,
  `src/main.tsx` and `src/vite-env.d.ts`; every module and every test lives in
  one of the folders (`app/`, `controllers/`, `contracts/`, `core/`,
  `services/`, `ui/`). The root contract is pinned by
  `src/app/appRoot.test.ts`.
- `src/app/App.tsx` is the **composition root component**: it builds the shell
  with `useAppShell()` and renders `<AppView shell={...} />`. Domain and
  integration logic must not live there; command dispatch, lifecycle effects and
  I/O stay in the controllers, services and the shell hooks. 200 code lines is
  the ceiling, enforced by `src/app/appRoot.test.ts`.
- `src/app/useAppShell.ts` only **composes hooks**: `useEditorSession`, `useTabs`,
  `useDialogs`, `useRecents`, `useLibrary`, `useAppCommands` and
  `useShellEffects`, plus the window-title effect, and returns the `AppShell`
  view model. It constructs no controller and runs no command body. 250 code
  lines is the ceiling, enforced by `src/app/appRoot.test.ts`.
- `src/app/useShellEffects.ts` owns the effects that bind the composed state to
  the editor and the window. Effect order and dependency arrays are part of its
  contract; moving an effect must not change them.
- `src/app/hooks/` holds the per-concern state hooks (`useEditorSession`,
  `useTabs`, `useDialogs`, `useRecents`, `useLibrary`). `useAppCommands` stays in
  `src/app/` because it instantiates the controllers and is the command-binding
  seam, not a state concern.
- `src/core/` is defined by **purity**, not by domain: its modules import no
  React, no DOM or `localStorage`, no Tauri API and no Ketcher. They may hold
  UI copy and command rules as well as the document/tab model. A module that
  needs any of those runtimes belongs in `src/services/` or the UI tree, never
  in `core/`. This is enforced by review and by the import discipline; `core/`
  must not import from `services/`.
- `src/controllers/` holds the command and lifecycle **decisions**: the rules a
  command or lifecycle follows, kept out of React. A controller takes its state,
  refs and callbacks as injected dependencies (a `*Deps` interface), holds no
  JSX and imports no React; the hook that owns the live state
  (`src/app/useAppCommands.ts`) instantiates it. Every command module is named
  `<concern>Controller.ts` (`fileController.ts`, `saveController.ts`,
  `closeController.ts`, `tabController.ts`, `backstageController.ts`); the
  editor lifecycle keeps its `editorLifecycle.ts` name because it is a
  lifecycle, not a command controller. Controllers may import `core/` and, when
  the rule needs an adapter, a `services/` function passed in by the caller.
- New host commands go under `src-tauri/src/`; chemistry stays in the sidecar.
- New sidecar routes follow `transport/ → service/ → ffi/`; the layers never
  point backwards.
- Generated output never enters git: `src-tauri/lib/`, `target/`, `dist/`,
  `build/`, `docs/generated/` and any `.so` or DLL.
- Native Indigo/Imago come from `task libs` (Docker), not from a committed
  binary.
