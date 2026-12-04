# Structure

The tree as it exists on the 0.x line. Paths are relative to the repository
root; there are no absolute paths and no `../`.

```text
src/                    React + Ketcher frontend
  App.tsx               editor shell: tab strip and Ketcher wiring; delegates
                        backstage, file commands and lifecycle to controllers
  backstageController.ts backstage open/close and the workflow commands it dispatches
  fileCommands.ts       File menu dispatch table and the Export dialog command
  editorLifecycle.ts    Ketcher load/switch, autosave restart and snapshot flush
  tabs.ts               tab state, titles and the close-guard decision
  document.ts           open/save/export request shapes and naming
  ketcherOptions.ts     private Ketcher seams (library, armed tool, server mode)
  ui/                   backstage, dialogs, buttons and design tokens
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
- New host commands go under `src-tauri/src/`; chemistry stays in the sidecar.
- New sidecar routes follow `transport/ → service/ → ffi/`; the layers never
  point backwards.
- Generated output never enters git: `src-tauri/lib/`, `target/`, `dist/`,
  `build/`, `docs/generated/` and any `.so` or DLL.
- Native Indigo/Imago come from `task libs` (Docker), not from a committed
  binary.
