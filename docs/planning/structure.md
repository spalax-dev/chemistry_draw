# Structure

> The physical shape of the repository. A new top-level folder is an architecture
> change, not a convenience.
>
> **Reconstructed from the working tree on 2026-11-21** (branch `develop`).
> Updated with the US-01 backstage/file-workflow and 0.1.8 baseline targets
> (ADR 0009), the US-002 Zuro identity sources (ADR 0016), the US-001
> Playwright test layout (ADR 0017), the US-003 support diagnostics,
> feedback and observability homes (ADR 0018), the US-004 local-first molecule
> search, cache and placement homes (ADR 0019), the US-005 tab naming,
> curated index, cache and Save As suggestion homes (ADR 0020) and the US-006
> responsive layout, viewport matrix and touch/safe-area homes (ADR 0021).
> Paths are relative to the repository root.

## 1. Tree

```text
.
├── AGENTS.md                     harness navigation map
├── `.harness/backlog.json` (via the `backlog` CLI)                    coarse user stories
├── Cargo.toml                    workspace: src-tauri + src-tauri/sidecar
├── Cargo.lock
├── Taskfile.yml                  task libs / run / packages / harness
├── index.html                    Vite entry (viewport meta with viewport-fit=cover)
├── package.json                  frontend manifest and scripts
├── pnpm-lock.yaml
├── pnpm-workspace.yaml           patchedDependencies (Ketcher)
├── opencode.json                 agent permissions and MCP config
├── activities.schema.json        shape of the derived activity plan
├── typedoc.json                  TypeDoc entry points and output
├── tsconfig.json                 app config
├── tsconfig.node.json            Vite config type-check
├── vite.config.ts                React, node polyfills, file-saver alias
├── vitest.config.ts              node environment, src/**/*.test.ts
├── playwright.config.ts          Playwright: Vite dev server, Chromium, mocked boundaries, viewport matrix projects
├── eslint.config.js
├── .prettierrc.json / .prettierignore
├── .opencode/                    agent roles and the harness-guard plugin
├── .harness/                     stage and schedule state (ignored)
├── patches/
│   └── ketcher-core@3.21.0.patch
├── public/
│   └── raphael.min.js
├── src/                          frontend source and colocated tests
│   ├── app/                      App.tsx composition, hooks and shell integration
│   │   └── hooks/                useSearch (dialog/search wiring), useTabNaming (naming wiring), library, recents, support, responsive viewport/keyboard-focus wiring
│   ├── controllers/              backstage, close, editor lifecycle, file, save, tab, search controllers; Save As naming suggestion wiring
│   ├── core/                     pure helpers and source contracts
│   │   ├── diagnostics.ts        diagnostics summary/redaction and recent-error buffer
│   │   ├── feedback.ts           prefilled GitHub issue URL builder
│   │   ├── search.ts             normalized results, local library index, staged lookup, identity merge
│   │   ├── searchIdentity.ts     canonical InChIKey identity and source:id fallback
│   │   ├── searchCache.ts        cache schema/bounds, recent/starred/clear helpers
│   │   ├── commonNames.json      shipped curated common/INN name index (schema 1)
│   │   ├── tabNaming.ts          naming layer resolver, canonical identity/descriptor, tooltip labels, Save As sanitizer
│   │   ├── namingCache.ts        naming cache schema/bounds and positive/negative lookup helpers
│   │   ├── namingScheduler.ts    pure debounced all-tab naming scheduler/dedupe
│   │   └── ...                   tabs, document, autosave, recent list, backstage, library, errors
│   ├── services/                 thin Tauri/HTTP/log adapters
│   │   ├── logging.ts            console/error forwarding + recent-error capture
│   │   ├── support.ts            host/sidecar/opener support adapter
│   │   ├── searchClient.ts       POST /v2/search/pubchem client with timeout/error mapping
│   │   ├── searchCacheStore.ts   <appDataDir>/search-cache.json Tauri fs adapter
│   │   ├── searchPlacement.ts    result structure conversion + template arming seam
│   │   ├── namingDescribe.ts     local Indigo canonical SMILES + gross formula describe adapter
│   │   ├── namingClient.ts       POST /v2/names/pubchem client with timeout/error mapping
│   │   ├── namingCacheStore.ts   <appDataDir>/naming-cache.json Tauri fs adapter
│   │   └── ...                   indigoApi, modelSetup, tabStore, previewCache, ketcherOptions
│   ├── main.tsx
│   ├── ui/                       presentational components and tokens
│   │   ├── tokens.ts             Zuro Ultramar palette, including accent/success
│   │   ├── paletteCss.ts         token-derived CSS variables injected at runtime
│   │   ├── responsive tokens/CSS breakpoint, touch-target, safe-area and reflow rules (planned ACT-03) + minimal Ketcher overrides
│   │   ├── SearchDialog.tsx      own Search dialog, disclosure, results, cache controls
│   │   ├── search/               result card, preview, first-use notice, alerts
│   │   ├── tabs/                 TabStrip/HomeButton with naming layer tooltip and accessible label
│   │   ├── menu/                 FileMenu popup and keyboard
│   │   ├── dialogs/              Dialog, document dialogs, ModelSetupDialog
│   │   ├── backstage/            Welcome/Open/Models/About (+ SupportSection), cards, table
│   │   └── ...                   editorButtons, toolbarIcons (+ zuro:search), toolbar hooks
│   └── *.test.ts                 Vitest suites, colocated with their module
├── e2e/                          Playwright UI integration tests (Vite dev server)
│   ├── support/                  mocked Tauri IPC, /v2 fixtures, search/naming cache/result helpers and deterministic viewport/orientation/coarse-pointer helpers (ACT-02)
│   └── *.spec.ts                 file workflow, backstage, models dialog, recognition, support, search, tab-naming and responsive viewport matrix (ACT-04)
├── src-tauri/
│   ├── src/
│   │   ├── main.rs               binary entry
│   │   ├── lib.rs                host lifecycle: port, spawn, env, logs, commands
│   │   ├── app_data_migration.rs first-run legacy app-data copy
│   │   └── support.rs            support_info helper: versions, log dir/files (no contents)
│   ├── tests/                    host integration tests (app_data_migration, support)
│   ├── sidecar/                  indigo-server crate
│   │   ├── Cargo.toml
│   │   ├── build.rs
│   │   ├── fixtures/             images used by recognition tests
│   │   └── src/
│   │       ├── lib.rs            router and module map
│   │       ├── main.rs           bind, CORS, watchdog, INDIGO_PORT
│   │       ├── error.rs          AppError → HTTP status
│   │       ├── observability.rs  structured log event fields and scrub helper
│   │       ├── state.rs          shared port, model root, job store
│   │       ├── transport/        axum handlers per domain (+ search.rs, names.rs)
│   │       ├── service/          indigo_ops, recognition, jobs, search, search_identity, names, types
│   │       ├── service/ml/       runtime, registry, catalog, download,
│   │       │                     preprocessing, classifier, OCSR, paths
│   │       ├── ffi/              extern "C" Indigo bindings
│   │       └── tests/            one module per sidecar domain (support.rs, search.rs, names.rs)
│   ├── capabilities/
│   │   └── default.json          the webview's only permission source
│   ├── icons/                    Trazo icon set (PNG sizes, ico, icns, Windows logos)
│   ├── tauri.conf.json           common config (default window 1280×800, minimum 360×480)
│   ├── tauri.linux.conf.json
│   ├── tauri.windows.conf.json
│   └── lib/                      generated native libs (gitignored)
│       ├── linux-x86_64/
│       └── windows-x86_64/
├── docs/
│   ├── architecture.md           detailed reference (authoritative)
│   ├── conventions.md            style, tooling and project rules
│   ├── testing.md                test policy and per-domain patterns
│   ├── verification.md           manual and packaged verification
│   ├── DEVELOPMENT.md            toolchain, native libs, packaging
│   ├── ROADMAP.md                phases and the release backlog
│   ├── RELEASING.md              SemVer and line rules
│   ├── commit-policy.md
│   ├── CONTRIBUTING.md
│   ├── history/
│   │   └── 0x-checkpoints.md     0.x checkpoint history
│   ├── KETCHER-BUG-parametrizeUrl.md
│   ├── assets/                   backstage.png and editor-tabs.png (0.1.8 baseline)
│   ├── benchmarks/               model parity and OCSR tail reports
│   ├── harness/                  the harness contract: stage, gates, docblock baseline
│   └── planning/                 this foundation (hand written)
│       ├── overview.md
│       ├── architecture.md
│       ├── stack.md
│       ├── structure.md
│       ├── contracts.md
│       ├── c4/                   context, container, component
│       ├── sequences/            recognition, model setup, backstage/file workflow, support, molecule search, tab naming, responsive layout
│       └── adr/                  decisions 0001-0021
├── .harness/scripts/             harness engine, lib, spec, bootstrap, CLIs
├── scripts/                      packaging, native-lib tooling
│   ├── docsgen.sh                TypeDoc + rustdoc
│   ├── check-docblocks.mjs
│   ├── build-libs.sh / build-image.sh / fetch-onnxruntime.sh
│   ├── fetch-windows-libs.ps1
│   ├── build-packages.sh / build-deb.sh / build-rpm.sh
│   ├── build-appimage.sh / make-appimage.sh
│   ├── check-native-libs.sh / check-libs.sh / check-deps.sh
│   ├── repack-native-payload.sh / bundle-libs.sh
│   ├── model-parity.mjs          Phase D parity harness
│   └── lib/                      Node contract tests and policy logic (incl. responsive viewport/breakpoint policy contracts, ACT-02)
├── .harness/backlog.json, history.json   stories + durable record (tracked, via CLIs)
├── models/                       downloaded models (ignored)
├── .ort/                         developer ONNX Runtime (ignored)
├── docs/generated/               generated API docs (ignored)
├── build/                        packages and benchmark output (ignored)
├── dist/                         Vite output (ignored)
└── target/                       cargo output (ignored)
```

## 2. What lives where

| Folder                              | Holds                                                                                                                                                                                                                                                                    | Does not hold                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| `src/`                              | React/Ketcher integration, pure helpers (`core/`), thin adapters (`services/`), in-app dialogs, colocated tests                                                                                                                                                          | native calls, Node-only APIs, a second test tree |
| `src/core/`                         | Pure search index/identity/merge/cache/disclosure helpers, tab naming layer/descriptor/cache/scheduler helpers and shipped `commonNames.json`, template library, diagnostics and other pure models                                                                       | Tauri, HTTP, DOM or React rendering              |
| `src/services/`                     | Thin adapters including sidecar search/naming clients, app-data search/naming-cache files, local Indigo describe and placement/Ketcher seams                                                                                                                             | business rules or React components               |
| `src/controllers/`                  | Command controllers including search dialog orchestration, placement state and Save As naming suggestion wiring                                                                                                                                                          | Tauri or network I/O inline                      |
| `src/ui/`                           | Presentational shell plus `SearchDialog` and search result cards, tab strip naming layer tooltip/accessible labels; search toolbar glyph; responsive breakpoint/touch/safe-area tokens and reflow CSS with minimal app-owned Ketcher overrides                           | direct fetch, fs or cache logic                  |
| `src-tauri/src/`                    | Tauri host: lifecycle, commands, support info, log wiring; plans 1280×800 default / 360×480 minimum window config                                                                                                                                                        | cheminformatics or inference                     |
| `src-tauri/tests/`                  | Host integration tests for pure host helpers and lifecycle logic                                                                                                                                                                                                         | UI code, sidecar HTTP tests                      |
| `src-tauri/sidecar/`                | the whole HTTP service and its ML/native layers                                                                                                                                                                                                                          | UI code, packaging scripts                       |
| `src-tauri/sidecar/src/transport/`  | HTTP parsing, media-type/body-cap/query/identity validation, status codes (including `search.rs`, `names.rs`)                                                                                                                                                            | business logic, direct FFI                       |
| `src-tauri/sidecar/src/service/`    | orchestration, domain errors, the job store, `search` PubChem client/identity helper, `names` common-name lookup client                                                                                                                                                  | HTTP types                                       |
| `src-tauri/sidecar/src/service/ml/` | ONNX sessions, registry, catalog, downloader, preprocessing                                                                                                                                                                                                              | HTTP handlers, `unsafe`                          |
| `src-tauri/sidecar/src/ffi/`        | `extern "C"` bindings, the only `unsafe` code                                                                                                                                                                                                                            | HTTP or ML logic                                 |
| `src-tauri/sidecar/src/tests/`      | sidecar integration tests, one module per domain (`search.rs` for the search proxy, `names.rs` for name lookup)                                                                                                                                                          | fixtures outside `fixtures/`                     |
| `e2e/`                              | Playwright UI integration specs and mocked boundary support (ADR 0017); `search.spec.ts` for search/placement, `tab-naming.spec.ts` for naming/tooltip/Save As, responsive viewport matrix and deterministic viewport/orientation/coarse-pointer helpers (ACT-02/ACT-04) | production code, packaged-app or real-model runs |
| `scripts/`                          | harness, packaging, native-lib tooling, Node contract tests (including responsive viewport/breakpoint policy contracts)                                                                                                                                                  | product logic, inline CI-only scripts            |
| `docs/planning/`                    | foundation documents and diagrams (hand written)                                                                                                                                                                                                                         | feature changelogs, generated output             |
| `src-tauri/icons/`                  | Trazo app icon set (PNG sizes, `icon.ico`, `icon.icns`, Windows logos)                                                                                                                                                                                                   | runtime-generated or ignored assets              |
| `docs/assets/`                      | backstage and editor screenshots used by the README                                                                                                                                                                                                                      | generated or benchmark output                    |
| `docs/benchmarks/`                  | measured model reports and their protocols                                                                                                                                                                                                                               | generated benchmark JSON (lives under `build/`)  |
| `patches/`                          | one Ketcher patch per package version                                                                                                                                                                                                                                    | edits under `node_modules/`                      |

### 2.1 Build and release layout

The 0.1.8 baseline and the 1.x line share one generated-artifact layout:

| Path               | Holds                                                                | Tracked |
| ------------------ | -------------------------------------------------------------------- | ------- |
| `build/`           | `packages`, `appimage` scratch, `verify` extraction and `libs` build | no      |
| `target/`          | Cargo output                                                         | no      |
| `dist/`            | Vite output                                                          | no      |
| `src-tauri/lib/`   | Native Indigo/ONNX Runtime payload, generated by `task libs`         | no      |
| `models/`, `.ort/` | Downloaded models and the developer ONNX Runtime                     | no      |

Consolidating `target/` and `dist/` under `build/` is still the Phase 2/E4
option, not part of this layout. Releases are GitHub Releases driven by
release-please from Conventional Commits; the 1.x launch is 1.0.0 regardless of
the 0.1.8 input (ADR 0009).

## 3. Naming

| Element            | Convention                                                      | Example                           |
| ------------------ | --------------------------------------------------------------- | --------------------------------- |
| Rust module        | `snake_case`                                                    | `indigo_ops.rs`, `ocsr_decode.rs` |
| Rust type          | `PascalCase`                                                    | `AppState`, `IndigoRequest`       |
| Rust function      | `snake_case`                                                    | `post_render`, `get_health`       |
| Rust test          | `test_<unit>_<behavior>_<condition>`                            | `corrupted_molfile_returns_400`   |
| TS component       | `PascalCase` file and symbol                                    | `ModelSetupDialog.tsx`            |
| TS function        | `camelCase`                                                     | `resolveApiBase`, `setupView`     |
| TS test            | colocated `*.test.ts`                                           | `src/modelSetup.test.ts`          |
| Constant           | `UPPER_SNAKE_CASE`                                              | `MAX_BODY_BYTES`                  |
| Shell script       | `kebab-case.sh`                                                 | `build-appimage.sh`               |
| Documentation file | `kebab-case.md` inside folders, `UPPER_CASE.md` at `docs/` root | `docs/planning/contracts.md`      |

### 3.1 Identity and asset sources

| Item              | Source / location                                                                                                                                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Product name      | **Zuro** (`package.json`, `index.html`, Tauri config, About sources)                                                                                                                                              |
| Bundle identifier | `dev.spalax.zuro`; legacy `dev.spalax.ChemistryDraw` only as migration input                                                                                                                                      |
| Logo              | **Trazo**; kit under `build/design/zuro-logo/`, Tauri set in `src-tauri/icons/`                                                                                                                                   |
| Accent palette    | Ultramar `#3B82F6` in `src/ui/tokens.ts`; CSS variables via `src/ui/paletteCss.ts`                                                                                                                                |
| Ketcher accent    | Overridden in `src/ui/overrides.css`; never in `node_modules/` or vendor bundles                                                                                                                                  |
| Responsive layout | Breakpoint/touch/safe-area tokens and reflow CSS in `src/ui/`; viewport meta in `index.html`; default 1280×800 / minimum 360×480 window in `src-tauri/tauri.conf.json`; app-CSS-only Ketcher overrides (ADR 0021) |
| About sources     | `package.json` + `/v2/info`, keeping Ketcher/Indigo/model attribution                                                                                                                                             |
| External URLs     | Hugging Face `spalax-dev/chemistry-draw-ocsr` and GitHub URLs stay unchanged                                                                                                                                      |

The logo kit under `build/design/` is source input and is ignored by git; the
committed artifacts are the files under `src-tauri/icons/` (ADR 0016).

## 4. Dependency direction

```text
src/ui  →  src/*.ts  →  React / Tauri APIs
src/App.tsx  →  src/ui, src/*.ts

transport/  →  service/  →  ffi/
                   └────→  service/ml/  →  ort, filesystem, HTTP client
```

- No cycles between layers.
- `transport/` never calls `ffi/` directly; it goes through a service.
- `service/` never imports axum types.
- `service/ml/` contains no `unsafe`; `ort` owns the FFI boundary.
- `src/` pure helpers import neither Tauri nor the DOM, so Vitest can run them in
  a Node environment. Tauri and HTTP calls stay in thin adapters (`App.tsx`,
  `src/services/*`, `tabStore.ts`, `recentStructures.ts`, `previewCache.ts`,
  `fileSaver.ts`). Support diagnostics/redaction and the feedback URL builder
  live in `src/core/`; the support adapter and logging stay in `src/services/`;
  the About/Support UI stays presentational under `src/ui/backstage/`.
- The host's support command reads paths and metadata only; it does not import
  chemistry or read log contents. Sidecar structured events use the shared
  observability helper without adding HTTP routes.
- The search path is one-way too: `transport/search` validates and calls
  `service/search`; the search service owns the PubChem HTTP client, timeout,
  rate limit, normalization and identity helper (calling Indigo through
  `indigo_ops`/`ffi` when deriving InChIKey), and no other container calls
  PubChem. On the frontend, `src/ui/SearchDialog` renders `src/core/search*`
  models and `src/controllers/searchController` commands; `src/services/`
  holds the sidecar client (`searchClient.ts`), app-data cache adapter
  (`searchCacheStore.ts`) and Ketcher template arming
  (`searchPlacement.ts`/`ketcherOptions.ts`). The webview never imports a
  network client for PubChem and placement never creates a tab or calls
  `setMolecule`.
- The search cache lives at `<appDataDir>/search-cache.json` through the
  existing Tauri fs scope (`$APPDATA/**`) and the thin cache adapter; no new
  Tauri command, capability or scope is added. Pure cache parse/bounds/clear
  helpers stay in `src/core/searchCache.ts` so Vitest runs without Tauri.
- The tab-naming path is one-way too: `transport/names` validates the
  `smiles:<canonical SMILES>` identity and calls `service/names`, which owns the
  single PubChem common-name client with fixed host/headers, timeout, rate
  limit, normalization and privacy-safe logs; no other container calls PubChem
  for names. On the frontend, pure layer/descriptor/cache/scheduler logic and
  the read-only `src/core/commonNames.json` live in `src/core/`;
  `src/services/namingDescribe.ts` reads local Indigo data through existing
  routes, `src/services/namingClient.ts` posts only `{ identity }` to the
  sidecar, and `src/services/namingCacheStore.ts` owns
  `<appDataDir>/naming-cache.json` through the existing `$APPDATA/**` scope
  with no new Tauri command, capability or scope. The webview never imports a
  PubChem client, and naming never changes tab paths, content or dirty state.
  Curated index and cache schemas/grammar are pure `src/core/` helpers so
  Vitest runs without Tauri.
- Responsive layout is a one-way presentation path too: breakpoint
  (`<600` compact, `600–1023` medium, `>=1024` desktop, `>=1440` wide),
  `(pointer: coarse)`, safe-area and reflow rules live in `src/ui/` tokens/CSS
  and `src/app/` shell composition, never in the sidecar or host logic. The
  Tauri host carries only the `src-tauri/tauri.conf.json` default/minimum
  window and `index.html` carries the viewport meta. Ketcher 3.21's own
  responsive toolbar is used first; app-level overrides stay in app-owned CSS,
  never `node_modules/` or a Ketcher patch, and no own compact toolbar is
  added. Resize/orientation never remounts the editor or calls `setMolecule`
  (ADR 0021).
- A cross-package import requires an explicit export in that package's manifest.

## 5. Generated documentation

- Path: `docs/generated/api` (TypeDoc) and Cargo's `target/doc` (rustdoc for the
  host and the sidecar). Both are gitignored.
- Produced by: `scripts/docsgen.sh` (TypeDoc 0.28.20 + rustdoc), run by the
  harness `docsgen` gate.
- Never edited by hand and never committed. The source of truth is the docblock
  in the code: `//!` module docs and `///` public items in Rust, TSDoc where a
  module has a contract.
- Legacy docstring debt is tracked in `docs/harness/docblock-baseline.txt`; the
  gate fails on new or changed symbols, not on the baseline.

## 6. Adding a file or folder

1. Update this document and `docs/planning/architecture.md` in the same activity.
2. Add the test in the documented location: `src/<module>.test.ts` (or
   `src/core/<module>.test.ts`/`src/ui/<module>.test.ts`/`src/app/<module>.test.ts`)
   for a pure helper or source/CSS contract (including responsive
   breakpoint/touch/safe-area/reflow/Ketcher-override contracts),
   `scripts/lib/*.test.mjs` for viewport-matrix/breakpoint/Tauri-window policy
   contracts, `src-tauri/sidecar/src/tests/<domain>.rs` for a sidecar behaviour,
   `src-tauri/tests/<domain>.rs` for a host behaviour and `e2e/<flow>.spec.ts`
   for a browser UI integration flow (Playwright with mocked Tauri/sidecar
   boundaries in `e2e/support/`; support coverage uses `e2e/support.spec.ts`,
   search/placement coverage uses `e2e/search.spec.ts`, tab-naming/tooltip/Save
   As coverage uses `e2e/tab-naming.spec.ts` and the responsive viewport matrix
   uses `e2e/responsive.spec.ts` with the `playwright.config.ts`/`e2e/support/`
   reference-viewport projects and helpers).
3. Implement in the documented home.
4. Update `docs/planning/contracts.md` when the change touches a boundary.
5. Run the activity gate.

If the file does not fit, the architecture is wrong, not the folder.

## 7. Forbidden

- Generated files inside source directories.
- A second test tree next to the documented one.
- A new top-level folder without a docs update and an ADR when it changes a
  boundary.
- Committing `src-tauri/lib/`, `target/`, `dist/`, `build/`, `models/`, `.ort/`,
  `docs/generated/`, session state or any `.so`/DLL.
- Editing `node_modules/` or a published Ketcher bundle outside `patches/`.
- Forking an own/compact Ketcher toolbar for narrow layouts, adding a Ketcher
  responsiveness patch, or hiding/removing tools on narrow viewports (ADR 0021).
- Secrets, environment files or model weights in the tree.
