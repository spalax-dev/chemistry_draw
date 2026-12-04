# Structure

The tree as it exists on the 0.x line. Paths are relative to the repository
root; there are no absolute paths and no `../`.

```text
src/                    React + Ketcher frontend
  App.tsx               composition root: useAppShell() + <AppView shell>; no
                        domain or integration logic (200 code-line ceiling)
  useAppShell.ts        application shell: state, refs, effects and the wiring
                        of every command to the editor and the window
  controllers:          pure, dependency-injected command and lifecycle rules
    backstageController.ts backstage open/close and the workflow commands it dispatches
    fileCommands.ts     File menu dispatch table and the Export dialog command
    editorLifecycle.ts  Ketcher load/switch, autosave restart and snapshot flush
    saveCommands.ts     Save, Save As and the routed blob writer
    closeCommands.ts    window and per-tab close guards and window destroy
    tabCommands.ts      new document, tab cycles, restore and title decisions
    shortcuts.ts        pure keyboard-shortcut matcher and consumption rule
  services:             I/O and adapters kept out of the React tree
    indigoInfo.ts       sidecar discovery: poll /v2/info, parse the real port
    structureLibrary.ts deferred, cached Structure Library build
    appErrors.ts        user-facing error copy and normalization
    documentView.ts     tab-to-document adapter for Save and Export
  tabs.ts               tab state, titles and the close-guard decision
  document.ts           open/save/export request shapes and naming
  ketcherOptions.ts     private Ketcher seams (library, armed tool, server mode)
  ui/
    AppView.tsx         presentational shell: strip, File menu, editor, backstage
    ...                 dialogs, buttons and design tokens
  *.test.ts(x)          colocated Vitest suites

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

## Rules

- New frontend modules go under `src/`, with their test beside them.
- `src/App.tsx` is a **composition root**: it builds the shell with
  `useAppShell()` and renders `<AppView shell={...} />`. Domain and integration
  logic must not live there; command dispatch, lifecycle effects and I/O stay in
  the controllers, services and the shell hook. 200 code lines is the ceiling,
  enforced by `src/appRoot.test.ts`.
- The `controllers:` and `services:` labels in the tree name concerns, not
  folders: those modules are flat files in `src/`.
- New host commands go under `src-tauri/src/`; chemistry stays in the sidecar.
- New sidecar routes follow `transport/ → service/ → ffi/`; the layers never
  point backwards.
- Generated output never enters git: `src-tauri/lib/`, `target/`, `dist/`,
  `build/`, `docs/generated/` and any `.so` or DLL.
- Native Indigo/Imago come from `task libs` (Docker), not from a committed
  binary.
