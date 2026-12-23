# Architecture

> The shape of the 1.x line: context, containers, layers, data and the rules that
> keep them coherent. This document is a map;
> [`docs/architecture.md`](../architecture.md) is the detailed reference and stays
> authoritative for shipped behaviour.
>
> **Reconstructed from the code on 2026-11-21.** Updated for the US-01 port of
> the `main` 0.1.8 backstage/file workflow (ADR 0009), for the Ketcher
> 3.21.0/Indigo 1.49.0 policy in US-07 (ADR 0011), for the US-02 performance
> policy (ADR 0013), for the Zuro identity contract in US-002 (ADR 0016), for
> the US-001 Playwright test boundary (ADR 0017), for the US-003 support
> diagnostics, feedback and structured logging contract (ADR 0018), for the
> US-004 local-first molecule search, PubChem proxy and placement contract
> (ADR 0019) and for the US-005 tab naming, curated common-name index, naming
> cache, tooltip and Save As suggestion contract (ADR 0020); the 1.x ML surface
> is unchanged. The US-006 responsive layout, touch, safe-area and viewport
> contract (ADR 0021) is additive to the webview shell and Tauri window minimum;
> the US-01 port lands through its
> ACT-02–ACT-05 and the rebrand through ACT-02–ACT-07; the detailed
> [`docs/architecture.md`](../architecture.md) is reconciled as each surface
> lands. Diagrams live in `docs/planning/c4/` and the flows in
> `docs/planning/sequences/`.

## 1. System context

Zuro is a single-user desktop application. It is used by a chemist, teacher,
student or occasional user and depends on these external things: the desktop OS
runtime (WebView2 on Windows, WebKitGTK on Linux), the host's font and image
libraries, the native Indigo libraries built or fetched at packaging time, the
Hugging Face model repository used only for the opt-in download, and PubChem's
public PUG REST API used only as the opt-in online molecule-search fallback and
the debounced tab-name lookup. Only the trimmed search query text or the
canonical SMILES structure identity leaves the machine, and only through the
sidecar; local library/cache search and local tab naming layers stay offline
(ADR 0019, ADR 0020).

The product is Zuro (bundle identifier `dev.spalax.zuro`) with the Trazo logo
and the Ultramar tokens (ADR 0016). It remains an unofficial community
packaging of Ketcher (EPAM, Apache 2.0), not an EPAM product. The Hugging Face
repository (`spalax-dev/chemistry-draw-ocsr`) and the GitHub repository URLs are
intentionally unchanged by the rebrand.

Diagram: `docs/planning/c4/context.puml`.

| External system           | Purpose                                                                                                                  | Failure behavior                                                                                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop OS runtime        | Window, WebView, file dialogs, app-data and log directories, process control, safe-area/notch insets, on-screen keyboard | The app cannot start; there is no headless mode                                                                                                                |
| Host font/image libraries | `fontconfig`, `freetype`, `expat`, `libpng`, `libbrotli` for PNG rendering                                               | PNG/SVG rendering degrades or fails; Indigo conversion and OCSR keep working                                                                                   |
| Hugging Face repository   | Hosts the pinned classifier, OCSR encoder/decoder and vocabulary                                                         | Recognition stays unavailable; `GET /v2/models` reports the missing artifacts and the download error is actionable; drawing still works                        |
| GitHub issue tracker      | Hosts the feedback issue form (`spalax-dev/chemistry_draw`) opened in the user's browser                                 | Feedback cannot be submitted; the app keeps working and sends no network request itself                                                                        |
| PubChem PUG REST API      | Public NIH molecule database queried through the sidecar proxy by search text or canonical SMILES identity               | Search reports timeout/rate-limit/offline in the dialog; tab naming keeps its local descriptor/previous automatic name; local layers and the editor still work |
| Native Indigo libraries   | Cheminformatics and rendering via C FFI                                                                                  | The sidecar cannot serve Indigo routes and the app is not packaged for release                                                                                 |
| ONNX Runtime 1.31.0       | CPU inference runtime, loaded dynamically at process start of first inference                                            | Indigo keeps serving; filter and OCSR answer `503` with an actionable message                                                                                  |

There is no server, no database service and no user account. The sidecar binds a
loopback port chosen by the host on every launch.

## 2. Containers

Diagram: `docs/planning/c4/container.puml`.

| Container               | Technology                                                        | Responsibility                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ketcher webview         | React 18, TypeScript, Vite 6, `ketcher-react`/`ketcher-core` 3.21 | Backstage, editor tabs, File menu, recent structures, document workflow, in-app dialogs, model setup UI, error mapping, local support diagnostics/feedback, own Search dialog with local-first search/cache/placement, tab naming layers/descriptor/background lookup/cache, responsive shell/breakpoints/touch-safe-area/keyboard handling and minimal Ketcher CSS overrides |
| Tauri host              | Rust, Tauri v2                                                    | Window lifecycle and default `1280×800` / minimum `360×480` window, free-port selection, sidecar spawn/supervision, environment, log forwarding, `indigo_port`, `log_dir` and `support_info` IPC commands                                                                                                                                                                     |
| `indigo-server` sidecar | Rust, axum 0.7, tokio 1                                           | `/v2` HTTP API: Indigo operations, filter, OCSR, model delivery, Ketcher job shim, PubChem search proxy, PubChem common-name lookup proxy, health                                                                                                                                                                                                                             |
| Model store             | Filesystem under `<app_data>/models`                              | `manifest.json` plus the classifier, encoder, decoder and vocabulary artifacts; `<app_data>` is the per-user app-data directory for `dev.spalax.zuro`                                                                                                                                                                                                                         |
| User documents          | Filesystem                                                        | `.ket` documents, exported Molfile/SMILES/InChI/SVG/PNG, per-tab recovery snapshots under `<app_data>/recovery/tabs` and previews under `<app_data>/previews`, both under the `dev.spalax.zuro` app-data root                                                                                                                                                                 |
| Search cache            | Filesystem under `<app_data>/search-cache.json`                   | Bounded JSON schema-version-1 recent + starred online search results, checked before PubChem and clearable by the user, under `dev.spalax.zuro`                                                                                                                                                                                                                               |
| Naming cache            | Filesystem under `<app_data>/naming-cache.json`                   | Bounded JSON schema-version-1 common-name lookup results (positive and no-match) keyed by `smiles:<canonical SMILES>` identity, cached offline, under `dev.spalax.zuro`                                                                                                                                                                                                       |

Rules:

- The webview owns no chemistry and the host owns no chemistry. The sidecar is
  the only container that links Indigo or opens an ONNX session.
- The host never links Indigo, Indigo Renderer or ONNX Runtime. It passes paths
  and environment variables and forwards logs.
- A container owns its data: the model store is written by the sidecar's
  downloader, the document paths are written by the webview through Tauri's fs
  plugin, and the host only creates the release model root directory.
- Every cross-container call has a documented failure mode; see
  `docs/planning/contracts.md`.
- The sidecar is stateless except for a process-lifetime inference-session cache
  and the in-memory recognition job store, which exists only to bridge Ketcher's
  asynchronous protocol.
- Support diagnostics are assembled locally in the webview from host/sidecar
  data and recent errors. The app never uploads them, never includes secrets,
  images or document content, and opens feedback only through the user's system
  browser; there is no feedback backend (ADR 0018).
- The webview never calls PubChem directly. The sidecar owns the single
  `POST /v2/search/pubchem` proxy and the additive `POST /v2/names/pubchem`
  common-name lookup proxy with fixed headers/user-agent, timeout, rate limit
  and normalization; only the trimmed query or canonical SMILES structure
  identity leaves the machine, and only the sidecar holds those network clients
  (ADR 0019, ADR 0020). The search and naming caches are bounded app-data JSON
  files owned by the webview, with no new host command, capability or scope;
  the curated common-name index ships read-only in the frontend bundle.
- Responsive layout is webview-only: breakpoint classification, reflow,
  `(pointer: coarse)` density, safe-area insets, visualViewport/keyboard focus
  and minimal Ketcher CSS overrides live in the webview shell. The Tauri host
  only carries the default `1280×800` / minimum `360×480` window configuration;
  no responsive route, command, capability or app-data state is added, and
  resizing/orientation never remounts the single editor (ADR 0021).

## 3. Components and layers

Diagram: `docs/planning/c4/component.puml` (the sidecar container).

The sidecar is split into layers with a one-way dependency:

```text
transport/  →  service/  →  ffi/
                   │
                   └──→  service/ml/  →  ONNX Runtime (loaded dynamically)
```

| Layer         | Contains                                                                                                                                                                                                                                                     | May import from                    | May not                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- | ------------------------ |
| `transport/`  | `info`, `health`, `indigo`, `filter`, `ocsr`, `imago`, `models`, `search`, `names` handlers; media-type and body-cap and query validation                                                                                                                    | `service/`, `error.rs`, `state.rs` | call `ffi::` directly    |
| `service/`    | `indigo_ops`, `recognition`, `jobs`, `search` (PubChem client, timeout/rate limit, normalization, identity), `names` (PubChem common-name lookup, timeout/rate limit, normalization, identity validation), `types`; domain orchestration and failure mapping | `ffi/`, `service/ml/`              | know about HTTP          |
| `service/ml/` | runtime, registry, catalog, downloader, classifier, OCSR, preprocessing, paths, vocabulary and decode                                                                                                                                                        | `ort`, filesystem, HTTP client     | know about HTTP handlers |
| `ffi/`        | `extern "C"` bindings and session handling                                                                                                                                                                                                                   | `libindigo`, `libindigo-renderer`  | know about HTTP or ML    |

Frontend layers follow the same one-way rule:

| Layer                  | Contains                                                                                                                                                                                                                                                                                                                                                     | May import from                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| `src/ui/`              | presentational components (`Backstage`, `TabStrip`/tab labels and layer tooltip, `FileMenu`, `HomeButton`, `Dialog`, `Button`, `DocumentDialogs`, `ModelSetupDialog`, `SearchDialog`, `ui/backstage/` including `AboutSection`/`SupportSection`, icon style), responsive breakpoint/touch/safe-area tokens and reflow CSS, minimal Ketcher app-CSS overrides | `src/core/` pure modules, design tokens |
| `src/core/`            | pure helpers and source contracts (`tabs`, `document`, `autosave`, `recentList`, `backstage`, `templateLibrary`, `diagnostics`, `feedback`, `search`, `searchIdentity`, `searchCache`, `tabNaming`/curated `commonNames.json`, `namingCache`, `namingScheduler`)                                                                                             | React types, injected I/O               |
| `src/services/`        | thin adapters (`indigoApi`, `searchClient`, `searchCacheStore`, `searchPlacement`/`ketcherOptions`, `namingClient`, `namingCacheStore`, `namingDescribe`, `modelSetup`, `tabStore`, `support`, `logging`, `previewCache`)                                                                                                                                    | `src/core/`, Tauri/HTTP APIs            |
| `src/controllers/`     | command controllers (`backstageController`, `fileController`, `tabController`, `searchController`) wired to the shell, plus Save As naming suggestion wiring                                                                                                                                                                                                 | pure models, injected effects           |
| `src/app/`             | composition: provider, event loop, dialog state, sidecar polling, support I/O, search hook wiring, background tab-naming hook wiring, responsive viewport/keyboard-focus shell wiring                                                                                                                                                                        | all frontend modules                    |
| `src-tauri/src/lib.rs` | host lifecycle and commands (`indigo_port`, `log_dir`, `support_info`)                                                                                                                                                                                                                                                                                       | Tauri APIs                              |

Rules:

- No cycles between layers. Business logic lives in `service/` or in a pure `src`
  module, never inline in a handler or JSX event handler.
- Handlers return `Result<Json<_>, AppError>`; they never build an error body by
  hand (`sidecar/src/error.rs` maps variants to status codes).
- All native calls go through `ffi/`; `unsafe` is confined there.
- ML handlers validate the body, enforce the 10 MiB cap and map errors; inference
  lives in `service/ml/`.
- New Ketcher-boundary code stays in `src/`; a Ketcher bug that cannot be fixed
  there becomes a versioned patch under `patches/`.
- The backstage overlays the one mounted editor; it is not a route, a second
  window or a second Ketcher instance.
- A tab is file state over that single editor: switching serializes, flushes and
  reloads, and never mounts a second editor.
- Document/diagnostic privacy rules are enforced at the boundary: logs and the
  diagnostics summary never contain secrets, images or document content; pure
  redaction/schema/feedback helpers live in `src/core/`, adapters in
  `src/services/`, so Vitest can test them without Tauri or network.
- Search logic follows the same split: pure matching/indexing, result identity
  merge/dedupe, cache schema/bounds and disclosure/first-use helpers live in
  `src/core/search*.ts`; the HTTP client, app-data cache file adapter and
  Ketcher template arming seam live in `src/services/search*.ts` and
  `src/services/ketcherOptions.ts`; the dialog is presentational. The sidecar
  owns the PubChem client and identity helper; the webview never calls PubChem
  directly and placement never mounts a second editor or tab.
- Tab naming follows the same split: the read-only curated index
  `src/core/commonNames.json` and pure layer precedence, identity/descriptor
  grammar, tooltip labels, Save As sanitizer, cache schema/bounds and debounced
  all-tab scheduler live in `src/core/tabNaming.ts`, `namingCache.ts` and
  `namingScheduler.ts`; `src/services/namingDescribe.ts` reads local Indigo
  data through existing routes, `src/services/namingClient.ts` posts only
  `{ identity }` to `POST /v2/names/pubchem`, and
  `src/services/namingCacheStore.ts` owns the app-data cache file. The sidecar
  `transport/names.rs`/`service/names.rs` owns the single PubChem name lookup
  client, timeout/rate limit/normalization and privacy-safe logs; the webview
  never calls PubChem directly. Naming never changes a tab's path, content,
  saved file or dirty flag and never mounts another editor.
- Responsive layout follows the same split: breakpoint/touch/safe-area tokens
  and reflow CSS live in `src/ui/` with minimal app-owned Ketcher overrides;
  shell/viewport/keyboard-focus wiring lives in `src/app/` (and thin helpers
  only where pure). Layout is classified by viewport width (`<600` compact,
  `600–1023` medium, `>=1024` desktop, `>=1440` wide) and `(pointer: coarse)`
  controls touch density independently; no chemistry, sidecar or host logic
  enters the responsive path. Ketcher 3.21's own responsive toolbar/wrapping is
  used first; no own compact toolbar, hidden tool, Ketcher source patch or
  worktree override is added, and resize/orientation never remounts the editor
  or calls `setMolecule` (ADR 0021).

## 4. Data

There is no database and no migration framework. All state is files:

- **Documents:** one `.ket` per tab, several tabs per window. A path belongs to
  at most one tab. Save writes `.ket` only; Export writes a separate file and
  never changes the tab's path or format (`docs/architecture.md` §5.2–5.3).
- **App-data root:** the per-user OS app-data directory for the bundle
  identifier `dev.spalax.zuro`: Linux `$XDG_DATA_HOME/dev.spalax.zuro` (default
  `~/.local/share/dev.spalax.zuro`), Windows `%APPDATA%\dev.spalax.zuro` and
  macOS `~/Library/Application Support/dev.spalax.zuro`. Recovery snapshots,
  previews and the release model store live under it.
- **Recovery snapshots:** `<appDataDir>/recovery/tabs/<id>.ket` plus
  `<id>.json` as that tab's commit record, and `index.json` for the order and
  active id. A `.ket` without matching metadata is never restored
  (`docs/architecture.md` §5.5).
- **Recent list:** `localStorage["zuro.recent"]`, an array of absolute `.ket`
  paths, newest first, deduplicated and capped at 10. When `zuro.recent` is
  absent, the adapter reads the legacy `chemistry-draw.recent` key as a
  fallback and promotes it to `zuro.recent`; writes always use the new key and
  the legacy key is left untouched. It is UI state, not a document: removing an
  entry never touches a file or a tab.
- **Previews:** `<appDataDir>/previews/<sha256(molfile)>.svg`, the Indigo render
  used by the recent-structures thumbnails; the content hash is the key. They
  are a regenerable cache and are not migrated from the legacy directory.
- **Search cache:** `<appDataDir>/search-cache.json`, app-owned schema version
  1 JSON with `recent` (at most 20) and `starred` (at most 50) normalized
  PubChem results plus `cached_at`; writes are atomic and capped (524,288 bytes
  serialized), the user can Star/Unstar and **Clear** it, and a missing,
  malformed or unreadable file degrades to an empty cache. It stores only
  public molecule metadata and query aliases, never documents, images, logs or
  secrets, and is not migrated from the legacy directory (ADR 0019). The
  first-use notice flag is UI state in `localStorage["zuro.search.notice"]`.
- **Naming cache:** `<appDataDir>/naming-cache.json`, app-owned schema version
  1 JSON with `entries` keyed by `smiles:<canonical SMILES>` identity (at most
  200, newest first) storing a common name or `null` for a completed no-match
  lookup plus `cached_at`; writes are atomic and capped (262,144 bytes
  serialized), a missing/malformed/oversized/unreadable file yields an empty
  cache, and timeout/offline/rate-limit/upstream errors are never cached. It
  stores only structure identity and common-name results, never documents,
  images, logs, paths or secrets, and is not migrated from the legacy directory
  (ADR 0020). The curated common-name index `src/core/commonNames.json` is
  read-only frontend data, not app-data state.
- **Model store:** `<model root>/manifest.json` and the artifact directories
  named by the bundled catalog; in a release build the model root is
  `<app_data>/models` under `dev.spalax.zuro`. The manifest is written last,
  through a temporary file and an atomic rename, after every artifact verifies
  (`docs/architecture.md` §7, "Generated manifest").
- **Logs:** rotating file `<appDataDir>/logs/zuro.log` in the app log directory
  (Linux `~/.local/share/dev.spalax.zuro/logs/zuro.log`, Windows
  `%LOCALAPPDATA%\dev.spalax.zuro\logs\zuro.log`, other platforms per the OS
  convention): `tauri-plugin-log` keeps **2,000,000 bytes × 5 files** plus
  stdout. The sidecar's output is forwarded line by line with ANSI stripped and
  the `indigo-server` target. Lifecycle, model-state and recent-error lines keep
  their source tags and add stable `event=<name>` and `key=value` fields; logs
  never contain secrets, images or document content (ADR 0018).
- **Support diagnostics:** a local-only in-memory JSON summary
  (`schema_version: 1`) built in the backstage About pane from `support_info`,
  `/v2/info`, `/v2/health`, `/v2/models` and the bounded recent-error buffer.
  It is saved or copied only on explicit user action (`zuro-diagnostics.json`
  suggestion) and never uploaded. It excludes secrets, images, documents and raw
  document content; it references log location/files without reading log
  contents (`docs/planning/contracts.md` §6.6).
- **Session state:** the recognition job store is in memory; a sidecar restart
  drops every job. Nothing about jobs is persisted. Responsive layout is
  derived from the live viewport and pointer media queries; no layout or
  interaction-mode preference is persisted (ADR 0021).

Schema and migration policy:

- `.ket` is owned by Ketcher; this app does not version it and must not silently
  rewrite it.
- The per-tab snapshot is app-owned JSON (`{ name, path, savedAt, dirty }`) plus
  the KET text. A missing `name` falls back to the base name of `path`; there is
  no index migration, because `index.json` stores only ids and the active id.
  Unknown or corrupt snapshots are dropped, never guessed.
- `manifest.json` keeps `schema: 1`. Unknown fields are ignored; adding a model
  key does not change the schema. A schema change is an ADR plus a loader
  change.
- **Zuro identity migration (ADR 0016):** before model-root resolution on first
  run, the Tauri host copies the legacy `dev.spalax.ChemistryDraw` app-data
  into `dev.spalax.zuro` non-destructively and idempotently: the
  `recovery/tabs/` snapshots (`index.json`, per-tab metadata and `.ket`) and
  the model store (artifacts and `manifest.json`). The legacy directory stays
  intact. Existing files in the new directory take precedence; a missing,
  partial or corrupt legacy source is skipped; a snapshot cleared in the legacy
  state is not resurrected. A migration failure is logged and non-fatal (the
  app starts with the new directory and retries next launch).
- Support diagnostics JSON keeps `schema_version: 1`; unknown additive fields
  are allowed, but removing/renaming a field or changing the redaction/excluded
  data rule is a breaking change with a new schema version and ADR.
- The search cache is app-owned JSON with `schema_version: 1`: unknown additive
  fields are ignored on read, invalid/oversized/missing files yield an empty
  cache, and removing/renaming a field, changing the bounds or widening what is
  stored requires a new schema version and ADR (ADR 0019).
- The naming cache is app-owned JSON with `schema_version: 1` on the same
  terms: unknown additive fields are ignored, invalid/missing files yield an
  empty cache, and field/bounds/negative-caching changes need a new schema
  version and ADR (ADR 0020). The curated index is shipped read-only JSON with
  `schema_version: 1`; entries are unique by `smiles:` identity and expanded by
  app updates, never rewritten at runtime.
- No production data exists in tests: sidecar tests build fixtures and dummy
  artifacts; model-gated tests use the developer's `models/` directory;
  Playwright integration tests use deterministic mocked Tauri IPC and sidecar
  `/v2/*` fixtures and never download models, contact GitHub, upload diagnostics
  or touch the real filesystem.

## 5. Data flows

### 5.1 Backstage, tabs and file workflow

The webview mounts Ketcher with a `RemoteStructServiceProvider` pointed at
`http://127.0.0.1:<port>/v2/`. Ketcher calls Indigo routes for conversion,
layout, aromatization, rendering and checks. One `<Editor>` is mounted for the
window's lifetime; the backstage and the tab strip are app chrome above it.

**Backstage.** Every launch opens on the in-app **backstage** instead of the
editor splash. It is one `role="dialog"` overlay with a top bar, a four-section
rail (**Welcome**, **Open**, **Models**, **About**) and a **Back to editor**
action; a home button at the left of the tab strip reopens it. Welcome offers
Blank canvas, Import structure…, Open project…, four cards sampled from Ketcher's
real Structure Library (with Indigo-rendered previews) and the Recent structures
table. Open shows the same table with Remove plus the open tabs. About reads
`package.json` and `/v2/info`, presents the Zuro identity with Ketcher, Indigo
and model attribution, and includes the local support view: diagnostics JSON
copy/save, log location/files, recent errors and the feedback form that opens a
prefilled GitHub issue (ADR 0018, §5.5). The Models rail entry never shows a
fake model list: its button calls the App's `onOpenModels` and raises the real
`ModelSetupDialog` above the overlay while the backstage stays behind it. 1.x
keeps the real Models dialog and toolbar entry as the model setup surface
(ADR 0009, ADR 0010). The backstage never mounts a second editor, never saves
and never discards work.

**Component boundaries.** The port keeps the UI presentational and the state in
the pure modules: `src/backstage.ts`, `src/fileMenu.ts`, `src/tabs.ts`,
`src/recent*.ts`, `src/templateLibrary.ts`, `src/core/diagnostics.ts` and
`src/core/feedback.ts` own the models; `src/ui/Backstage.tsx`,
`src/ui/TabStrip.tsx`, `src/ui/FileMenu.tsx`, `src/ui/backstage/` (including
`AboutSection.tsx`/`SupportSection.tsx`) render them and report events;
`src/App.tsx` and thin `src/services/` adapters own the commands and the I/O.
The Models pane's `onOpenModels` handler is wired in `App.tsx` to the real model
dialog, so there is no second setup surface or fake list (ADR 0010). The
support view never uploads diagnostics or attaches logs automatically.

**Tabs.** A tab is file state (`id`, `name`, `path`, committed `ket`, `dirty`)
over the single editor. Switching serializes the outgoing tab with
`ketcher.getKet()`, flushes its snapshot, then loads the incoming tab with
`ketcher.setMolecule()` behind a loading flag, so a programmatic load never marks
the target dirty. `src/tabs.ts` owns the pure model; `src/tabStore.ts` owns the
snapshot I/O. The title precedence is the base name of `path`, then imported
file-context `name`, then the resolved automatic tab name for a non-empty canvas
(§5.7), then `Untitled`; dirty tabs show a dot in the strip and `*` in the
window title. A `.ket` path belongs to at most one tab; Open… and a recent entry
that target an open path activate that tab instead of creating a duplicate. An
imported structure is serialized back to KET after `setMolecule`, so its
snapshot is a real `.ket` document and restores on the next launch.

**File menu.** All document commands live in a **File** menu at the left of the
tab strip: New, Open… (`.ket`), Import… (`mol`, `smi`, `inchi`, `sdf`, `rxn`),
Save, Save As…, Export… and up to 10 recent documents. Save (`Ctrl+S`) writes the
active tab's `ketcher.getKet()` as UTF-8 `.ket`; an untitled tab falls through to
Save As, which suggests a sanitized filename from the automatic tab name (§5.7).
Save As (`Ctrl+Shift+S`) adopts a chosen `.ket` path and establishes the manual
file-context name. Export writes one
other format and never changes the tab's path or format. New (`Ctrl+N`) reuses
an untouched empty tab or opens a new one and never prompts; Open… reuses an
untouched empty tab or opens a new one and never prompts for a dirty tab.
Imported structures have `path: null` and a clean dirty flag; their first Save is
a Save As. Ketcher's native Save As is hidden because it defaults to Molfile;
native Open stays visible as the "load into the current canvas" shortcut.

**Command surface and shortcuts.** The File menu is the complete command
surface. The 1.x top toolbar keeps Save, New, Export and Models as a second
entry point to the same commands: the first three dispatch the active-tab
command and Models opens the real setup dialog, so no rule is duplicated
(ADR 0010). The app registers its document shortcuts in the capture phase so
Ketcher never sees them: `Ctrl+S`, `Ctrl+Shift+S`, `Ctrl+O`, `Ctrl+N`, `Ctrl+W`,
`Ctrl+T` and `Ctrl+Tab`. `Ctrl+W` closes the active tab, `Ctrl+T` is New and
`Ctrl+Tab` cycles the strip. A matched combination is always swallowed; the
command itself is skipped while the backstage, Models, Export, a close prompt,
an error, a notice or a running save owns the app, and the File popup is
dismissed first. Errors use the in-app `ErrorDialog`/`NoticeDialog`, never a
native message box (`docs/planning/contracts.md` §5).

**Save, close and recovery.** Save/Export route through the aliased `file-saver`
and Tauri's fs plugin (`docs/planning/contracts.md` §5). Autosave writes the
active tab's snapshot after a debounce plus a slow interval, and switching
flushes the outgoing tab. Save/Open/New write a clean snapshot; only a tab close
or Discard removes snapshot files. Launch restores the tab set silently and
drops missing/corrupt snapshots. The close guard is decided from all dirty
tabs: none closes, one active dirty tab offers Save/Discard/Cancel, and more
than one (or one inactive) offers Discard/Cancel only. These are the 1.x
behavior adopted from `main`; the `.ket` save/export/autosave contract itself did
not change.

The single-document recovery path is gone (ADR 0010, ACT-07): `RecoveryDialog`,
`src/autosaveStore.ts` and `shouldOfferRecovery` no longer exist, so there is no
`recovery/autosave.ket`/`autosave.json` snapshot, no recovery prompt and no
"newer than the original mtime" decision. `src/tabStore.ts` is the only snapshot
writer and reader; `src/autosave.ts` keeps the debounce scheduler, the metadata
parser and the write-generation helper that the tab store and `App.tsx` consume.

### 5.2 Recognition

`docs/planning/sequences/recognition-flow.puml`. Ketcher 3.21 renders image
recognition as the native **Open** dialog's **Open from image** file drop
(which opens **Import Structure from Image**), not as a separate visible
**Recognize Molecule** toolbar control. Ketcher's built-in recognition flow
hardcodes `POST /v2/imago/uploads` and polls `GET /v2/imago/uploads/{id}`. The
sidecar accepts the image, stores it in the job store, and a blocking worker
runs:

1. the ONNX binary filter (`contains_molecule`), using the calibrated threshold
   from the catalog;
2. the hand-drawn OCSR encoder/decoder, with a repetition guard; confidence is
   reported with the result and never rejects a decode (ADR 0014);
3. SMILES → V2000 molfile through the same Indigo conversion the editor uses.

The result is `{ state: "SUCCESS", metadata: { mol_str } }`. Every failure is a
`FAILURE` job (HTTP 200) that the webview maps to in-app copy; only an unknown,
expired or restarted job id is `404`. The classifier threshold maximises F1 with a
recall floor on the curated toolchain sets, and the frozen `pilot300` IDs are
excluded from calibration and stay the benchmark; OCSR confidence is informational
and only an incomplete decode fails. The before/after evidence and the selected
values live in `docs/benchmarks/threshold-calibration.md` and the model catalog
(ADR 0014).

### 5.3 Model setup and download

`docs/planning/sequences/model-setup.puml`. A clean install has an empty model
root, so `GET /v2/models` reports `ready: false` and `/v2/info` advertises
`imago_versions: []`, which disables the Open dialog's **Open from image**
entry. The app auto-opens the setup
dialog once and offers **Download** (opt-in). The downloader preflights free
space, streams each artifact to a `.part` file with HTTP Range resume, verifies
size and SHA-256, installs with an atomic rename and writes the manifest last.
The dialog polls `GET /v2/models` every 500 ms while a run is active. On `ready`,
the app copies the freshly advertised capability into Ketcher's option store in
place, so image recognition (Open → Open from image) enables without a remount
or canvas loss.

### 5.4 Startup

Before resolving the model root, the host runs the first-run non-destructive
migration from legacy `dev.spalax.ChemistryDraw` into the
`dev.spalax.zuro` app-data directory (recovery snapshots and model store, ADR
0016). The host then chooses an unused preferred port, spawns the sidecar with
`INDIGO_PORT`, `CHEMISTRY_MODELS_DIR` (release: `<app_data>/models` under
`dev.spalax.zuro`), `ORT_DYLIB_PATH` and the platform library path, and
watches stdout for `INDIGO_PORT=<actual>`; the webview polls `GET /v2/info`
until it answers and then mounts/updates Ketcher. The backstage renders from the
first frame, replacing the loading splash, while the provider resolves and the
tab set restores underneath; readiness does not dismiss it. On a clean install
the model status read marks the setup dialog for one auto-open after paint; the
dialog appears above the backstage, which stays behind it, and closing it returns
to Welcome. A stdin-EOF watchdog inside the sidecar kills it if the host dies
without a clean shutdown.

### 5.5 Support diagnostics, feedback and structured logs

`docs/planning/sequences/support-diagnostics.puml`. The support view lives in
the backstage **About** pane (`AboutSection`/`SupportSection`). Opening it asks
the host for `support_info` (app/OS/runtime versions, log directory and existing
log file base names), reads `/v2/info`, `/v2/health` and `/v2/models`, and reads
the bounded recent-error buffer (newest 20 entries). The pure
`src/core/diagnostics.ts` module builds the local-only schema-version-1 summary
and applies redaction; `src/services/support.ts` owns the thin IPC/HTTP/opener
adapter; `src/core/feedback.ts` builds the fixed-repository GitHub issue URL.

- **Diagnostics export:** the About view offers **Copy JSON** and **Save JSON**
  (save dialog suggestion `zuro-diagnostics.json`, browser download fallback).
  Nothing is persisted or uploaded automatically. The summary excludes secrets,
  images, documents and raw document content; it lists log location/files and
  never reads or embeds raw log contents.
- **Recent errors:** frontend warn/error events feed the bounded recent-error
  buffer and are mirrored into the structured log. Host/sidecar warn/error
  events are covered by the structured log events in the log files referenced by
  the summary.
- **Feedback:** the in-app form opens the user's browser at
  `https://github.com/spalax-dev/chemistry_draw/issues/new` with only the
  user-entered `title` and `body` query-encoded (`URLSearchParams`). The user
  reviews and submits
  on GitHub; the app has no backend and sends no logs, diagnostics, images,
  document content or secrets.
- **Logs:** `tauri-plugin-log` keeps the rotating file at `<appDataDir>/logs/zuro.log`
  with 2 MB × 5 retention and stdout; the host forwards sidecar output line by
  line with ANSI stripped. Host, sidecar and frontend events carry stable
  `event=<name>` plus `key=value` fields for lifecycle, model state and recent
  errors, keeping existing source tags. Secrets, images and document content are
  never logged and shared scrub helpers enforce the redaction rules (ADR 0018,
  `docs/planning/contracts.md` §6.6).

### 5.6 Molecule search, cache and canvas placement

`docs/planning/sequences/molecule-search.puml`. The user opens the app's own
**Search** dialog from the custom editor toolbar button with id `zuro:search`
(label/title **Search**), beside Save/New/Export/Models — not from the File
menu or backstage rail. Opening the dialog cancels any armed template tool;
closing never saves, switches tabs or calls `setMolecule`. The dialog shows a
single query input, results, **Clear cache**, a persistent privacy note and a
one-time non-blocking first-use notice (`localStorage["zuro.search.notice"]`).

- **Local-first stages:** the trimmed query first searches the local Structure
  Library by display name and aliases (case-insensitive exact/free-text). If no
  usable local entry exists, it searches the app-data recent+starred cache the
  same way; only with no usable cache match does the webview ask the sidecar
  `POST /v2/search/pubchem` with `{ "query": "<trimmed>" }`. The first stage
  with usable results wins; empty query makes no request. Local stages work
  offline.
- **Result model and identity:** results carry source, id, name, aliases,
  smiles or ket, InChIKey/identity and optional normalized metadata (formula,
  molecular weight, IUPAC name). Identity is `inchikey:<InChIKey>` when
  derivable through Indigo, otherwise `source:id` (`library:<slug>` or
  `pubchem:<cid>`); merge/dedupe is deterministic with precedence library >
  starred cache > recent cache > live PubChem. Each card shows an
  Indigo-rendered preview (placeholder on failure), name, source label
  (`Local library` / `PubChem` / `Cached PubChem`), metadata when present,
  choose and Star/Unstar actions. Results cap at 10 per displayed stage.
- **Sidecar proxy and privacy:** the sidecar route validates the 1–256-char
  query, applies a fixed `User-Agent: Zuro/<version>`, HTTPS-only PubChem PUG
  REST host, 5 s total timeout, at most one in-flight search and 1 s minimum
  interval, and returns up to 10 normalized results. Only the trimmed query
  text leaves the machine; documents, images, logs, canvas state and secrets
  never do. No matches is `200 { "results": [] }`; timeout, rate-limit,
  offline/unavailable and upstream failures map to `503`/`429` with
  `{ error, code, retry_after_seconds }`. Search failures log an event without
  query or structure text. Errors render as an in-dialog `role="alert"` banner
  and never block local search or the editor (`contracts.md` §3.7, §5.1).
- **Cache:** `<appDataDir>/search-cache.json` schema 1 holds `recent` (≤20) and
  `starred` (≤50) normalized online results with `cached_at`; placed PubChem
  results update `recent`, Star/Unstar toggles `starred`, Clear empties both.
  Writes are atomic and non-fatal; a missing, malformed, oversized or
  unreadable file is an empty cache. Cache matching includes stored query
  aliases for repeat offline use (`contracts.md` §5.1.2).
- **Placement:** choosing a result closes the dialog and arms Ketcher's
  `template` tool with the result structure (library `ket`, online `smiles`
  converted through existing Indigo convert), exactly like selecting a
  Structure Library template. The structure follows the pointer and places on
  the next canvas click in the **current active tab only** — no new tab, no
  new document, no path change, no `setMolecule` reload. The placed fragment
  is editable drawn content (select, move, edit, undo/redo) and dirties the
  active tab through the normal editor change event. `Escape` or opening the
  backstage cancels arming; conversion/arming failure reports through the
  existing in-app error surface without changing the document.
- **Pure/adapters split:** `src/core/search*.ts` owns matching/indexing,
  identity/merge, cache schema/bounds and disclosure state; `src/services/`
  owns the HTTP client, app-data cache adapter and placement seam; the React
  dialog and controller only render and dispatch them. The sidecar owns
  `transport/search.rs` and `service/search*.rs` (PubChem client, rate limit,
  normalization, identity helper); Vitest stays pure/source contracts and
  Playwright owns the rendered flow.

### 5.7 Tab naming from canvas content

`docs/planning/sequences/tab-naming.puml`. Every open tab gets a visible name
from a fixed layer order; automatic naming runs in the background, is debounced
and cached, and never blocks drawing, saving, switching or closing
(`contracts.md` §5.2, ADR 0020).

- **Precedence:** saved/opened `.ket` file base name or imported file-context
  name (manual layer) wins and needs no automatic work; then an exact curated
  local common/INN name from `src/core/commonNames.json`; then a cached or live
  PubChem common name; then the local descriptor; then `Untitled` for an empty
  canvas (or when no local structure layer is available and no previous
  automatic name exists). There is no inline rename UI and no candidate
  cycling; saving through Save As with a suggested/edited name is the rename
  path.
- **Identity and descriptor:** canonical structure identity is
  `smiles:<canonical SMILES>` from the local Indigo conversion (bundled Indigo
  1.49 has no InChIKey C ABI; `inchikey:` remains an upgrade path). The local
  descriptor uses Indigo's gross formula and the dot-separated disconnected
  component count of the canonical SMILES: `C9H8O4` for one component or
  `3 structures · C8H10N4O2` for `n` components. `src/services/namingDescribe.ts`
  obtains the local Indigo data; `src/core/tabNaming.ts` owns the pure layer,
  identity, descriptor, tooltip-label and Save As sanitizer logic.
- **Curated local index:** `src/core/commonNames.json` (schema 1) is small
  read-only bundled data mapping exact `smiles:` identities to one common/INN
  name; it is expanded incrementally and never written at runtime.
- **Background scheduler and cache:** `src/core/namingScheduler.ts` debounces
  each tab's committed `ket` content (`TAB_NAMING_DEBOUNCE_MS = 500`), names
  all open tabs in the background (not only the active tab), deduplicates
  pending lookups per structure identity and checks the curated index and then
  the cache before any online request. `src/core/namingCache.ts` and
  `src/services/namingCacheStore.ts` own `<appDataDir>/naming-cache.json`
  (schema 1, at most 200 entries/262,144 bytes): positive names and completed
  no-match (`name: null`) results are cached; timeout/offline/rate-limit/upstream
  errors are never cached. Writes are atomic and non-fatal; missing/malformed
  files degrade to an empty cache.
- **Online lookup:** only when the tab has no file context and the identity has
  no curated hit or cached entry does `src/services/namingClient.ts` post
  `{ identity }` to `POST /v2/names/pubchem` with the 6 s client abort safety
  net. The sidecar `transport/names.rs`/`service/names.rs` sends only the
  canonical SMILES to PubChem with the fixed User-Agent/host, 5 s total
  timeout, one in-flight lookup/1 s minimum interval and normalized
  found/no-match/error responses. A found common name replaces the displayed
  descriptor and updates the cache; failure/offline/rate-limit leaves the
  current automatic name/descriptor and never resets the tab to `Untitled`.
- **Tooltip, tooltip layers and Save As:** the tab strip shows the layer on
  hover and exposes it to assistive technology (saved file, curated common
  name, cached common name, online common name, descriptor, `Untitled`).
  Save As (and first Save falling through) on an unsaved tab suggests a
  sanitized `<automatic name>.ket` filename, editable in the native dialog;
  saving commits the path and manual file-context layer. The window title and
  dialog copy use the resolved tab title with the existing dirty marker.
- **Privacy and split:** only the canonical SMILES identity leaves the machine
  for naming, never KET content, images, file paths, tab names, logs or
  secrets. Pure helpers stay in `src/core/`; adapters in `src/services/`; the
  tab strip/Save As UI in `src/ui/`; app hook/wiring in `src/app/`; the sidecar
  owns the only PubChem name-lookup client. Vitest stays pure/source contracts
  and Playwright owns the rendered naming, tooltip and Save As flows.

### 5.8 Responsive layout and adaptive shell

`docs/planning/sequences/responsive-layout.puml`. The webview classifies the
layout viewport width into compact (`<600px`), medium (`600–1023px`), desktop
(`>=1024px`) and wide (`>=1440px`) and applies the reflow contract at the six
reference viewports (`360×640`, `640×360`, `768×1024`, `900×600`, `1280×800`,
`1920×1080`). The Tauri window still opens at `1280×800` and can shrink to the
`360×480` minimum (`contracts.md` §5.3, ADR 0021).

- **Dense reflow below desktop (`<1024px`):** the backstage collapses to a
  single pane with a compact selectable section nav (all four sections,
  Welcome default, Models still opening the real dialog, Back to editor/Escape
  and focus trap unchanged); the tab strip scrolls horizontally with compact
  labels and never wraps or clips the active tab; the template grid loses
  columns (one column compact); the recent structures table becomes stacked
  rows/cards with all values and Open/Remove actions; dialogs including Models
  go near-full-screen inside the safe area with a scrollable body and sticky
  actions. Desktop/wide keep the existing rail + pane, strip, table and
  centered dialogs, and `900×600` still fits.
- **Ketcher boundary:** Ketcher 3.21's own responsive toolbar/wrapping is used
  first; only minimal app-owned CSS overrides in `src/ui/` fix clipping,
  overflow or canvas loss. Every tool stays reachable, the canvas keeps a
  usable drawing area, no own/forked compact toolbar or Ketcher patch is added,
  and app chrome never covers the toolbar/canvas.
- **Touch and pointer:** `(pointer: coarse)` applies at least `44×44` CSS px
  interactive targets, touch scrolling and mobile input behavior, while
  `pointer: fine` preserves the current desktop density/mouse behavior. No
  interaction-mode switch is added; layout follows size and density follows
  pointer type independently.
- **Safe areas, viewport and keyboard:** `index.html` carries
  `viewport-fit=cover`; shell, chrome, dialogs and sticky actions respect
  `env(safe-area-inset-*)`; shell/dialog height follows the visual viewport and
  focusing a field scrolls it into view above the on-screen keyboard, with
  scrollable bodies and reachable sticky actions.
- **Orientation and resize:** portrait and landscape are both supported;
  rotation/resize reflows without remounting the editor, calling
  `setMolecule`, changing tabs/dirty/undo history or dropping dialog/input
  state.
- **Verification and baseline:** the Playwright viewport matrix runs the six
  reference viewports with deterministic viewport/orientation/coarse-pointer
  emulation and no-overflow/reflow/canvas/44px checks; Vitest/source/CSS and
  policy contract tests pin breakpoints, the `360×480` minimum, viewport meta,
  safe areas, reflow rules and the Ketcher override boundary; real soft
  keyboards, notches/safe areas and OS minimum windows stay manual checklist
  entries. Desktop `1280×800` drawing, behavior and performance stay unchanged,
  and US-006 lands before US-007 (Android), which consumes this contract.

## 6. Cross-cutting concerns

| Concern        | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Configuration  | Environment variables only: `INDIGO_PORT`, `CHEMISTRY_MODELS_DIR`, `CHEMISTRY_MODEL_CATALOG` (support override), `ORT_DYLIB_PATH`, `TAURI_DEV_HOST`                                                                                                                                                                                                                                                                                                        |
| Secrets        | None. The app has no credentials; model downloads, PubChem search and the tab-name lookup are anonymous HTTPS (only the trimmed query text or canonical SMILES structure identity is sent to PubChem)                                                                                                                                                                                                                                                      |
| Logging        | `tauri-plugin-log` rotating file `<appDataDir>/logs/zuro.log`, 2 MB × 5 files, plus stdout, and forwarded sidecar output; structured lifecycle/model-state/error event fields; search and name-lookup failures omit query/identity/structure text; no secrets, images or document content (ADR 0018, ADR 0019, ADR 0020)                                                                                                                                   |
| Error taxonomy | `AppError` → `{ "error": "..." }`; 400/404/409/413/422/500/503. The 413 from `DefaultBodyLimit` is the documented plain-text exception. Search and name lookup add `429` plus `code`/`retry_after_seconds` on their routes                                                                                                                                                                                                                                 |
| Security       | Loopback-only HTTP with CORS enabled for the webview; Tauri capabilities are the single source of filesystem scope; no cloud surface; support diagnostics are local-only and feedback opens a user-reviewed GitHub issue in the browser (ADR 0018); PubChem is reached only through the sidecar proxies with a fixed host/headers/timeout/rate limit (ADR 0019, ADR 0020)                                                                                  |
| Privacy        | No telemetry. Only the opt-in model download (`GET` artifacts), the local-first PubChem query fallback (trimmed query text only, via sidecar), the debounced canonical-SMILES name lookup (identity only, via sidecar), the user's feedback browser navigation and the explicit save actions contact external targets; diagnostics/logs exclude secrets, images, documents and raw document content                                                        |
| Performance    | CPU-only inference, lazy cached sessions, one intra-op thread. Authoritative reference-VM capture (`perf/baseline.json`): `filter.classify` p50 61.176 ms/p95 71.104 ms; `ocsr.warm.recognize` p50 1791.688 ms/p95 2026.948 ms. Gate in `docs/harness/perf.md` (§6.1, ADR 0013)                                                                                                                                                                            |
| Observability  | `GET /v2/health` (uptime, PID, port, Indigo, ONNX Runtime API generation, model ids present), `GET /v2/models`, the structured rotating log and the About support diagnostics summary/recent errors (ADR 0018)                                                                                                                                                                                                                                             |
| Compatibility  | glibc ≥ 2.36, webkit2gtk 4.1, Windows 10/11 with WebView2. Indigo is platform-pinned; ONNX Runtime is 1.31.0 on both platforms                                                                                                                                                                                                                                                                                                                             |
| Identity       | Product name **Zuro**, bundle identifier `dev.spalax.zuro`, Trazo logo (Ultramar `#3B82F6`), app-data under the identifier, `zuro.recent` recent key with legacy fallback; legacy `dev.spalax.ChemistryDraw` migrated non-destructively on first run. Model and repository URLs unchanged (ADR 0016)                                                                                                                                                       |
| Design tokens  | Ultramar accent ramp (`#3B82F6` / `#2563EB` / `#1D4ED8`, light `#60A5FA` / `#93C5FD`, wash `rgba(59,130,246,0.10)`), success `#15803D`; error/warning/neutrals and atom/bond/canvas/export colours unchanged. Ketcher teal accent overridden in app CSS/variables only (ADR 0016)                                                                                                                                                                          |
| Responsive UI  | Width breakpoints compact `<600px`, medium `600–1023px`, desktop `>=1024px`, wide `>=1440px`; reference viewports `360×640`, `640×360`, `768×1024`, `900×600`, `1280×800`, `1920×1080`; default window `1280×800`, minimum `360×480`; dense reflow below desktop; coarse-pointer `44px` targets; `env(safe-area-inset-*)` + `viewport-fit=cover`; visualViewport/focus keyboard handling; Ketcher own responsive toolbar + minimal app CSS only (ADR 0021) |
| Attribution    | Unofficial community packaging of Ketcher (EPAM, Apache 2.0); Indigo and model provenance credited; Hugging Face `spalax-dev/chemistry-draw-ocsr` and GitHub URLs preserved                                                                                                                                                                                                                                                                                |

### 6.1 Performance measurement and gate

Performance is a recorded, comparable property, not a one-off anecdote
(ADR 0013). The rules:

- **One canonical machine.** The baseline machine is the project reference VM:
  a Quickemu Debian 13 guest with **2 cores / 4 threads** and **2 GB RAM**, where
  the host's Intel Core i5-8365U is passed through. The CPU model, platform,
  logical CPU count and memory are pinned and figures are compared only on that
  machine. A figure from another machine is context, never a baseline.
- **Recorded artifact.** Each measurement run produces machine metadata plus
  **p50/p95** for startup, drawing/Indigo operations, the image filter and OCSR.
  The recorded baseline and the regression thresholds live in
  `perf/baseline.json`; raw runs stay under `build/benchmarks/` and are not
  committed.
- **Cold/warm split.** The OCSR model-pair cold first-load and warm inference are
  measured and reported as separate figures. The historical 2026-11
  close-machine observation was ~92 s; the authoritative reference-VM
  capture records `ocsr.cold.first_request` 4289.338 ms (n=1) and
  `ocsr.warm.recognize` p50 1791.688 ms/p95 2026.948 ms
  (`perf/baseline.json`). Only the warm figure
  gates; the cold figure is reported so the first-use cost stays visible. The
  pair preloads on model install/verify instead of on the first recognition, so a
  ready model store does not charge the cold load to the first user action.
- **Manual pre-release gate.** The gate is a recorded run on the reference VM
  before a release, compared with `perf/baseline.json`. It is deliberately not a
  per-PR CI job: normal iteration stays fast and the gate does not become a
  flaky shared-runner test.

`perf/baseline.json` records the **authoritative** capture on the reference VM
(`machine.kind: local-canonical`: Debian 13, 4 logical CPUs, 2 GB RAM, host
i5-8365U passed through, no skipped groups) and is the release gate: a recorded
pre-release run is compared against it. `docs/harness/perf.md` is the run and
gate guide: machine class, driver invocation, artifact shape, cold/warm split and
the pre-release procedure.

### 6.2 Test boundaries and manual validation

The committed Playwright integration suite (ADR 0017) runs the webview on the
Vite dev server in Chromium, not the packaged Tauri app. `e2e/support/` mocks
only the boundary: Tauri IPC (dialogs, fs, window, log, opener, support commands
`log_dir`/`support_info` and sidecar port) and sidecar `/v2/*` HTTP with
deterministic fixtures for model setup, recognition states (model missing,
downloading, verifying, ready, verify-corrupt, recognition success,
`below_threshold`, failure/503 and offline/timeout), the support snapshot
(log location/files, health/model data, no secrets/images/document content)
and molecule search (`POST /v2/search/pubchem` results/empty/timeout/429/
offline/upstream error plus the mocked `<appDataDir>/search-cache.json` cache
and placement flow) and tab naming (`POST /v2/names/pubchem` found/no-match/
timeout/429/offline/upstream error plus the mocked
`<appDataDir>/naming-cache.json` cache, curated identities, canonical
SMILES/formula/component data, layer tooltip and Save As suggestion flow).
Responsive-layout coverage runs the same mocked boundary across the six
reference viewports with deterministic viewport, orientation and
coarse-pointer/touch emulation (including the preserved `1280×800` project).
Automated tests never download models, contact Hugging Face, PubChem or
GitHub, upload diagnostics, launch a real sidecar or run ONNX inference;
Vitest stays pure helpers/source contracts and Playwright owns rendered UI
flows (file workflow, backstage, Models dialog, recognition, the About support
view, the Search dialog/placement, tab naming/tooltip/Save As and the
responsive viewport matrix).

Packaged-app validation (installer, first-run, real sidecar, real model
download/verify/repair/recognition and uninstall) and one real-model smoke stay
manual or gated, so heavier checks never slow every CI run. Windows and Linux VM
validation is user-run manual validation with evidence recorded in
`docs/harness/manual-checklist.md`; GitHub-hosted Windows CI already builds the
NSIS installer. Ubuntu CI runs the Playwright Chromium suite without packaged or
real-model checks.

## 7. Decisions

Architecture decisions live in `docs/planning/adr/`. This document describes the
current state of the 1.x line; the ADRs record why it changed. The decisions that
shape this architecture are:

| ADR                                                    | Decision                                                                  |
| ------------------------------------------------------ | ------------------------------------------------------------------------- |
| [0002](adr/0002-remove-imago-and-recognize-locally.md) | Remove Imago and recognize through a local ONNX pipeline                  |
| [0003](adr/0003-dynamic-onnx-runtime-loading.md)       | Load ONNX Runtime dynamically and ship the runtime, not weights           |
| [0004](adr/0004-hugging-face-model-delivery.md)        | Deliver models from Hugging Face on demand (B3)                           |
| [0005](adr/0005-ketcher-parametrizeurl-patch.md)       | Patch Ketcher per version through pnpm, never `node_modules`              |
| [0006](adr/0006-ocsr-single-model-parity.md)           | One hand-drawn OCSR model with a calibrated parity gate                   |
| [0007](adr/0007-two-line-repository-model.md)          | Maintain two repository lines                                             |
| [0009](adr/0009-update-1x-from-main-baseline.md)       | Update 1.x from the `main` 0.1.8 baseline, keeping the 1.x ML surface     |
| [0010](adr/0010-app-integration-and-model-surface.md)  | One command path, two entry points: workflow from `main`, Models from 1.x |
| [0011](adr/0011-adopt-ketcher-321-on-1x.md)            | Adopt Ketcher 3.21.0 and Indigo 1.49.0 on the 1.x line                    |
| [0013](adr/0013-performance-baseline-and-gate.md)      | Measure performance on the reference VM and gate it pre-release           |
| [0014](adr/0014-threshold-calibration.md)              | Calibrate thresholds; OCSR confidence is informational                    |
| [0016](adr/0016-zuro-identity-contract.md)             | Adopt the Zuro identity contract                                          |
| [0017](adr/0017-playwright-integration-tests.md)       | Adopt Playwright integration tests with mocked boundaries                 |
| [0018](adr/0018-privacy-safe-support-diagnostics.md)   | Privacy-safe support diagnostics, feedback and structured logging         |
| [0019](adr/0019-local-first-molecule-search.md)        | Local-first molecule search, PubChem proxy and canvas placement           |
| [0020](adr/0020-tab-naming.md)                         | Tab naming from canvas content with local and online common names         |
| [0021](adr/0021-responsive-layout.md)                  | Responsive layout contract for phone, tablet and desktop viewports        |

If a story changes the architecture, it must update this document and add an ADR
in the same activity.
