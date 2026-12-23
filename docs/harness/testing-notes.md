# Testing Policy

> How to write tests that actually catch bugs.
> A test's value = its ability to **fail when the code is wrong**.

---

## 0. Delivery order: docs → test → implement → verify

Every change follows this order inside its activity; a test is never written
before the docs that define the contract, and implementation never starts before
a failing test exists.

1. **Document** — real work, not an afterthought: update `README.md`,
   `docs/architecture.md`, `docs/conventions.md`, `docs/verification.md`,
   `docs/harness/CHECKPOINTS.md` or the 0.x history in
   `docs/history/0x-checkpoints.md` as the change requires, and describe the
   expected behaviour and how it will be verified.
2. **Test** — add the failing test and confirm RED (section 2).
3. **Implement** — write the minimal code to make it pass, confirm GREEN, then
   refactor.
4. **Verify** — run `node .harness/scripts/harness.mjs --activity ACT-xx` inside the
   activity's `touches`; the user approves the story
   (`docs/harness/development.md` §2.5).

Enforcement:

- The first task of every activity is its documentation task, and the tests
  activity precedes the implementation activity
  (`docs/harness/development.md` §2.2).
- `node .harness/scripts/harness.mjs` validates the activity plan, the claim order and
  the activity's `touches` (`docs/harness/verification.md` §5).
- **Documentation-only activity**: it records the decision and skips the
  test/implement work; it still needs its documentation task and verification.

Work with no docs task, no failing test before the implementation, or a changed
file outside `touches` is not ready.

---

## 1. Core principle: the mutation mindset

Before writing a test, ask: _"If this function were broken — deleted, returned
the wrong value, or crashed on input X — would this test fail?"_

If the test would still pass, it has no value. Rewrite it or delete it.

---

## 2. Test-first (Red-Green-Refactor)

Backend behaviour is written **test-first**, after the docs task. The test is
the contract; the code is what makes it pass.

1. **Write the test** in `src-tauri/sidecar/src/tests/` — it must fail on the
   current code (or fail to compile because the symbol does not exist yet).
2. **Run it → confirm RED**
   `cargo test -p indigo-server <name>`.
3. **Implement** the minimal code to make it pass.
4. **Run → confirm GREEN**.
5. **Refactor** (tests stay green).

Enforcement:

- An activity is `done` only after `node .harness/scripts/harness.mjs --activity ACT-xx`
  is green and its tasks are complete in order (document → test → implement).
- Ask: _"would this test have failed before the implementation?"_ If not, the
  test was not written first (or is too weak) — rewrite it.

---

## 3. Structure

- **AAA**: Arrange (build the request/state) → Act (call once) → Assert (verify
  the observable outcome).
- **One scenario per test.**
- **Naming**: `test_<unit>_<behavior>_<condition>` — the name states the
  contract (e.g. `corrupted_molfile_returns_400`).

---

## 4. Sidecar test patterns

Tests live in `src-tauri/sidecar/src/tests/`, one module per domain, registered
in `tests/mod.rs`.

```rust
use crate::tests::*;
use axum::http::StatusCode;

#[tokio::test]
async fn health_reports_status_and_port() {
    let app = test_app();
    let (status, body) = fetch_get(&app, "/v2/health").await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["status"], "ok");
    assert_eq!(body["port"], 9321);
}
```

Rules:

- Use `test_app()` (full router) for endpoint tests; no sockets, no ports.
- Assert both the **status code** and the meaningful body fields.
- Include the negative path: malformed JSON (422/400), invalid molecule (400),
  unknown upload id (404).
- No real network. Native Indigo is linked and the local ONNX filter/OCSR models
  run when installed, so chemistry tests are real — that is the point.
- Recognition (the `/v2/imago/uploads` compatibility shim) tests may need image
  fixtures; keep them deterministic and self-skip when the model artifacts are
  absent.
- The compatibility contract is tested cross-platform in one module: `/v2/info`
  advertises the synthetic `imago_versions` list (`["local-ocsr"]` with both
  models installed, `[]` otherwise), `/v2/health` exposes no `imago_worker`,
  `POST /v2/imago/uploads` returns an `upload_id`, and an unknown id is `404`.
  No `#[cfg(windows)]` variant is needed; the module runs on Linux and Windows
  CI.
- Never test private state (`obj.field`); test behaviour.

### 4.1 Capability contract

`src-tauri/capabilities/default.json` is configuration the whole app depends on,
so it gets a contract test alongside the sidecar tests. The test reads the real
file (relative to the repository root) and asserts:

| Assertion              | Expected                                                                                                                                                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fs:scope` entries     | include `$APPDATA/**` and `$HOME/**`, and contain no bare `**` entry                                                                                                                                           |
| fs command permissions | `fs:allow-read-text-file`, `fs:allow-write-text-file`, `fs:allow-read-file`, `fs:allow-write-file`, `fs:allow-mkdir`, `fs:allow-rename`, `fs:allow-remove`, `fs:allow-stat`, `fs:allow-exists` are all granted |

Rules:

- Assert the real files; do not mirror the scope in a fixture. Removing either
  scope entry, reintroducing a bare `**`, or dropping one of the fs commands
  must each make the test fail.
- The test does not launch Tauri; it guards the contract. The end-to-end
  behaviour (no `forbidden path` WARN, saving a restored document) is the manual
  step in `docs/verification.md`, section 2.

### 4.2 Native library skip lists

The scripts that decide which shared libraries are bundled are configuration the
runtime depends on, so a contract test (Vitest, alongside the capability test)
reads the real files and asserts the platform libraries stay host-provided:

| File                     | Assertion                                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------- |
| `scripts/build-libs.sh`  | the dependency skip list names `libfontconfig*`, `libfreetype*`, `libexpat*`, `libpng*` and `libbrotli*` |
| `Taskfile.yml`           | the `libs` copy excludes or removes the same five families                                               |
| `scripts/bundle-libs.sh` | `SKIP_PATTERNS` contains a pattern for each of the five families                                         |

Rules:

- Assert the real files, not a fixture. Deleting one family from any of the
  three must make the test fail, so the three lists cannot drift apart.
- Keep the guards narrow: assert those five families, not a blanket `lib*`.
  A pattern that would also skip `libindigo*`, `libindigo-renderer*` or
  `libonnxruntime*` must fail the test, because those stay bundled.
- When `src-tauri/lib/linux-x86_64/` exists, assert it contains no matching
  `.so*`; skip that assertion cleanly when the directory is absent (CI does not
  always run `task libs`).
- The test guards the lists, not the renderer. The observable outcome — a PNG
  render with no `Fontconfig warning` and an `ldd` that resolves fontconfig from
  the host — is the manual step in `docs/verification.md`, section 2.

### 4.3 Ketcher patch contract (E1)

`patches/ketcher-core@3.21.0.patch` is configuration the editor depends on, so a
contract test (Vitest, alongside the capability test) reads the real patch file,
`pnpm-workspace.yaml` and the installed `dist/` and asserts the guard survives a
reinstall:

| Target                                         | Assertion                                                                                                                                                                             |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm-workspace.yaml`                          | `patchedDependencies` names exactly `ketcher-core@3.21.0` and the 3.21.0 patch path; no `3.18.0` entry                                                                                |
| `patches/ketcher-core@3.21.0.patch`            | contains **only** the `parametrizeUrl` hunks for `remoteStructService.js` and `remoteStructService.modern.js`; no ReBond hunk (3.21.0 ships it upstream)                              |
| installed `ketcher-core` `remoteStructService` | both dist builds use `:([A-Za-z_]\w*)` plus `hasOwnProperty.call(params, key)`, and the function keeps the explicit port when applied to `http://127.0.0.1:9321/v2/imago/uploads/:id` |

Rules:

- Assert the real files, not a fixture. Deleting either `parametrizeUrl` hunk,
  restoring `:(\w+)`, or re-adding a ReBond hunk must each make the test fail.
- Execute the installed `parametrizeUrl` with `{ id: "abc" }` and assert the
  result is `http://127.0.0.1:9321/v2/imago/uploads/abc`: the port survives and
  only the declared placeholder is substituted. Mutation check: the 3.18/3.21
  `:(\w+)` body yields `http://127.0.0.1undefined/...` and fails the assertion.
- The test reads the patch and the installed bundle; it does not run Ketcher.
  The end-to-end behaviour — an explicit-port image-recognition poll through the
  `/v2/imago/uploads` shim — is the manual step in `docs/verification.md` §2,
  "Ketcher 3.21.0 upgrade and language selector".

### 4.4 E1 upgrade contracts (Ketcher 3.21.0, Indigo 1.49.0, language selector)

The E1 contract is configuration, so `scripts/lib/*.test.mjs` and Vitest read
the real files:

| Target                                 | Assertion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`                         | `ketcher-core` and `ketcher-react` are exactly `3.21.0` (no caret); `ketcher-react` resolves to the committed multi-language tarball (`file:vendor/ketcher-react/ketcher-react-3.21.0-multi.tgz`)                                                                                                                                                                                                                                                                                               |
| `scripts/build-ketcher-react.sh`       | checks out tag `v3.21.0` into `build/ketcher-src`, writes `pnpm-workspace.yaml` (`packages: ["packages/*"]`), installs with `pnpm install --ignore-scripts --no-frozen-lockfile`, exports `KETCHER_MULTI_LANGUAGE_BUILD=true`, runs `pnpm --filter ketcher-react run i18n:generate` and the Rollup build via `pnpm --filter ketcher-react exec …`, guards `zh-CN`, packs into `vendor/ketcher-react/`; requires Node ≥ 24.20.0, uses no npm/npx, and fails loudly when the tag or flag is wrong |
| `scripts/build-libs.sh`                | clones `--branch indigo-1.49.0` (never `master`), guards that the checkout is the tag, and still builds `indigo` / `indigo-renderer`; Imago/OpenCV are not built                                                                                                                                                                                                                                                                                                                                |
| `scripts/fetch-windows-libs.ps1`       | pins Indigo `1.49.0`, the SHA-256 `5bd405cc…` and the 10,955,395 B archive, and never vendors DLLs/`.lib` files                                                                                                                                                                                                                                                                                                                                                                                 |
| installed `ketcher-react` locale build | `SUPPORTED_LANGUAGES` contains `en` and `zh-CN`, the Settings selector is reachable, and `LANGUAGE_STORAGE_KEY === "ketcher-language"`                                                                                                                                                                                                                                                                                                                                                          |
| sidecar `/v2/info`                     | `indigo_version` starts with `1.49.0` on the built/packaged backend (a `1.51.0-dev` master string fails); the sidecar test `info_reports_pinned_indigo_version` asserts exactly this                                                                                                                                                                                                                                                                                                            |
| main app 3.21 init                     | `src/app/App.tsx` calls `applyKetcherAppOptions(ketcher, { server: true })` and never `editor.options({ app: ... })`; `applyAppOptionsToStore` dispatches `APP_OPTIONS`, `UPDATE`, then a no-op `ACTION` and returns `false` on a throwing store; `findKetcherRoot` prefers `editor.render.clientArea`, then `editor.canvas`, then `document.querySelector(".Ketcher-root")`                                                                                                                    |

Rules:

- Assert the real files, not a fixture. Restoring `master`, removing the build
  flag, using the published English-only `ketcher-react`, pinning 3.18/1.46, or
  restoring the old `editor.options({ app })` init must each make a contract
  test fail.
- The English-only npm package is the negative fixture: assert that the
  installed build is **not** it (locale list has two entries). Do not assert a
  translation string that could change between patch releases; assert the
  locale list and the storage key.
- The language selector is UI-only: the contract must not couple it to
  `apiPath`. The explicit-port `parametrizeUrl` behaviour (§4.3) is a separate
  test.
- `/v2/info` is checked against the real linked Indigo; no unit test mocks the
  version string. The manual packaged check is in `docs/verification.md` §2.
- The app-init test is `src/services/ketcherOptions.test.ts`: it calls the pure
  `applyAppOptionsToStore` with a fake store and asserts the dispatch order,
  the `{ server: true }` payload, and `false` when a dispatch throws; a source
  contract asserts `src/app/App.tsx` calls `applyKetcherAppOptions` and contains no
  `editor.options({ app: ... })`. It does not mount the real editor; the
  observable outcome is the manual `task run` step.

### 4.5 Support diagnostics, host support info and log privacy

US-003 adds host/sidecar support tests alongside the existing suites, with no
real network, documents or secrets:

- **Host (`src-tauri/tests/support.rs` → `src-tauri/src/support.rs`).**
  `support_info` returns app/OS/runtime versions, the log directory and existing
  log file base names (newest first, no paths, no log contents); `log_dir`
  remains valid; a missing directory returns `null` + `[]`. A rotation guard
  asserts the host log plugin stays 2,000,000 bytes × 5 files (`KeepSome(5)`).
- **Sidecar (`src-tauri/sidecar/src/tests/support.rs` →
  `src-tauri/sidecar/src/observability.rs`).** The shared event/scrub helper is
  tested for required `event=<name>`/`key=value` fields on lifecycle,
  model-state/download and error events, the 500-character truncation, and
  absence of secrets, images/document payloads and raw structures.
- **Health/info unchanged.** Existing health/info tests continue to pin the
  `/v2/health` and `/v2/info` shapes; support adds no sidecar route.
- **Mutation rule:** dropping an event field, the scrub/truncate rules, the
  rotation constants, the log-file metadata listing or a `/v2/health` field must
  fail a test. Host tests never launch Tauri or read real log contents.

### 4.6 Molecule search proxy and identity

US-004 adds `POST /v2/search/pubchem` and its normalization/identity service
(`src-tauri/sidecar/src/tests/search.rs` → `transport/search.rs`,
`service/search*.rs`). Tests are deterministic and never contact PubChem: they
use `test_app()` with a loopback HTTP stub or injected client/clock/rate-limit
seams.

- **Normalized success/empty:** asserts the exact result fields (`source`, `id`,
  `name`, `aliases`, `smiles`, `inchikey`, `identity`, metadata or `null`), the
  10-result cap, dropping records without SMILES, dedupe by identity and
  `200 { "results": [] }` on no match.
- **Validation and error codes:** empty/whitespace/over-256/non-string query or
  malformed JSON → `400 invalid_query` with no upstream request; stalled
  upstream → `503 timeout`; connection refused/offline → `503 unavailable`;
  upstream 5xx/malformed body → `503 upstream_error`; local in-flight/1 s
  cooldown or upstream 429 → `429 rate_limited` with bounded
  `retry_after_seconds` and no upstream call when limited locally.
- **Identity helper:** derivable structures yield `inchikey:<UPPER InChIKey>`
  through Indigo; underivable/malformed structures fall back to
  `pubchem:<id>`; merged results keep deterministic order.
- **Privacy/logging:** error bodies and captured structured logs carry no query
  text, upstream URL with query, raw upstream body, document content, image or
  secret; failures log `event=search_failed` without the query. Existing Indigo,
  health and model routes stay unchanged while search fails.
- **Mutation rule:** dropping a normalized/error field or `code`, letting the
  query appear in logs/errors, skipping timeout/rate-limit handling, sending
  more than the query, or deduping only by id when an InChIKey is derivable must
  each fail a test. No test uses a real network or PubChem.

### 4.7 Common-name lookup proxy for tab naming

US-005 adds the additive `POST /v2/names/pubchem` route and its lookup service
(`src-tauri/sidecar/src/tests/names.rs` → `transport/names.rs`,
`service/names.rs`). Tests are deterministic and never contact PubChem: they
use `test_app()` with a loopback HTTP stub or injected client/clock/rate-limit
seams.

- **Found/no-match normalization:** asserts the exact `200` shape
  `{ identity, source: "pubchem", name }` with the echoed identity and one
  common/INN name; an upstream "no result" is `200` with `name: null`, never an
  error; the name is bounded to 256 characters and raw upstream payloads are not
  returned.
- **Identity validation and errors:** missing/empty/whitespace/non-string/
  over-4096-char identity, an identity without the `smiles:` prefix, or
  malformed JSON → `400 invalid_identity` with no upstream request; stalled
  upstream → `503 timeout`; connection refused/offline → `503 unavailable`;
  upstream 5xx/malformed body → `503 upstream_error`; local in-flight/1 s
  cooldown or upstream 429 → `429 rate_limited` with bounded
  `retry_after_seconds` and no upstream call when limited locally.
- **Privacy/logging:** error bodies and captured structured logs carry no
  identity/SMILES, upstream URL with identity, raw upstream body, document
  content, images, paths or secrets; failures log `event=name_lookup_failed`
  without the identity. Existing Indigo, health, model and search routes stay
  unchanged while name lookup fails.
- **Mutation rule:** dropping a normalized/error field or `code`, sending the
  whole request body or non-identity fields upstream, letting the identity or
  name appear in logs/errors, skipping timeout/rate-limit handling, treating
  no-match as an error or returning a guessed name must each fail a test. No
  test uses a real network or PubChem.

---

## 5. Frontend

Frontend correctness is verified by `pnpm exec tsc --noEmit`, `pnpm build`, the
Vitest suite for pure helpers below, and the manual checklist in
`docs/verification.md`.

### 5.1 Vitest scope: pure helpers

Vitest is the frontend test runner. The test task adds it (with the `test`
script and a harness block) before the first helper test is written. Tests live
next to the module as `src/<module>.test.ts` and cover **only** pure functions
and constants from `src/core/tabs.ts`, `src/core/document.ts`, `src/core/autosave.ts`,
`src/core/saveRoute.ts`, `src/core/recentList.ts`, `src/core/fileMenu.ts`, `src/core/backstage.ts`,
`src/core/templateLibrary.ts`, `src/core/diagnostics.ts`, `src/core/feedback.ts`,
`src/core/tabNaming.ts`, `src/core/namingCache.ts`,
`src/core/namingScheduler.ts` and `src/ui/tokens.ts` — no DOM, no React rendering.
`src/services/tabStore.test.ts` is the single documented exception: it mocks the Tauri
fs/path/core modules with an in-memory filesystem (§5.1 rules).

| Helper / module                                 | Behaviour under test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| tab model                                       | creating the first tab requires it to be clean, path-less and active; a second create keeps both tabs and activates the new one; activate changes only the active id; close removes the tab and selects the one to its right, otherwise the one to its left, otherwise a fresh empty tab — never zero tabs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| tab dirty state (manual: Save/Open/New)         | the pure tests cover the model: committing serialized content stores the `.ket` text and keeps the tab dirty, and the dirty count ignores clean tabs. Marking a tab dirty on an editor change and clearing only that tab's `dirty` after Save, Open or New happens in `App.tsx` and is covered by `docs/verification.md` §2, not Vitest                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| tab titles                                      | `tabTitle` uses the `path` base name first, then `name`, then `Untitled` when both are `null`; the base name drops `.ket`; it **appends `*`** while dirty. The strip removes that asterisk and paints the dirty dot instead, so the visible strip label never contains `*` while the window title and dialog copy do; `tabDisplayName` returns the same title without the `*`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| tab snapshots (manual: restore/index)           | unit-tested: `isKetDocument` (empty/blank allowed, JSON object with `root` required, malformed/array/`null` rejected), `createSerialQueue` (FIFO order, rejection does not block, `idle`), `createClearedTabs`, and `tabStore.test.ts` (write produces structure + metadata, clear removes both, a write submitted after a clear or between a clear call and its queued cleanup cannot resurrect the snapshot). Snapshot restore, the corrupt-tab skip end-to-end and concurrent `index.json` ordering stay manual (`docs/verification.md`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| open target                                     | an untouched empty tab (`name === null`, `path === null`, not dirty, empty structure) is reused; a saved, dirty or non-empty tab forces a new tab; opening `.ket` yields a clean tab with that path and its base name; importing another format yields a **clean** tab with `path: null` and the source base name; `importedTab` keeps that name and never produces `Untitled`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| path uniqueness                                 | `pathKey` / `findTabByPath` in `src/core/tabs.ts`: separators are normalised (`\` → `/`), one trailing separator is ignored, a Windows drive-letter path compares case-insensitively (`C:\Docs\A.KET` equals `c:/docs/a.ket`) and a POSIX path case-sensitively (`/docs/A.ket` differs from `/docs/a.ket`); the open guard activates the owning tab and reports a notice when Open… or a recent entry targets an open path, proceeds for a free path, and proceeds for the active tab's own path; Save As to a path owned by another tab is refused while the active tab's own path is allowed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| tabs close guard                                | no dirty tab allows the close; exactly one dirty tab **and it is active** offers Save / Discard / Cancel; more than one dirty tab, or the only dirty tab is inactive, offers **Discard / Cancel only**; Save writes the active tab before closing and a cancelled Save As aborts the close; Cancel keeps the window open; Discard clears every dirty tab's snapshot                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| single-tab close (manual)                       | a clean tab closes without prompting; a dirty tab is activated first when needed and prompts Save / Discard / Cancel for that tab; Cancel keeps it, Discard clears only its snapshot, Save writes it before closing; the next active tab is the right neighbour, then the left                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `documentTitle`                                 | path base name first, then `name`, then `Untitled`; base name without `.ket`; `*` only while dirty — the pure naming helper, while the tab strip renders a dot instead                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| names                                           | `documentName` and `exportFileName`: base name, path-over-name precedence, untitled fallback when both are `null`, Windows paths, export extension                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| save/export naming fallback                     | an imported tab's Save As defaults to `<name>.ket` (`benzene.mol` → `benzene.ket`); `untitled.ket` only when the tab has neither a path nor a name; Export names the file `<name>.<ext>` and leaves `path` untouched                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| dirty transitions (manual)                      | an editor change sets dirty; Save, `.ket` Open, import and New clear it; an imported format lands clean with `path: null`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| save target                                     | Save with no path defaults to `<name>.ket`, or `untitled.ket` when the tab has no name either; with a path it reuses it; Save As appends `.ket`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| save vs export mapping                          | `.ket`/`getKet` for Save; V2000, V3000, SMILES, InChI, SVG, PNG sources and file extensions for Export; Export leaves `path` and `format` untouched                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| saved-blob routing                              | `.ket` (any case) routes to document save: existing path, Save As when `path` is `null`; `.mol`/`.smi`/`.inchi`/`.svg`/`.png` route to export save with `path` and `format` unchanged; no Tauri or no registered handler falls back to a download; an unknown or missing extension takes the export route                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| saver default filename                          | a `.ket` blob routed by the file saver with no path suggests `untitled.ket` (that route carries no tab name); the app's own Save path uses `<name>.ket` or `untitled.ket` through `saveTarget` (the `save target` row); the export route keeps the filename Ketcher supplied (the app's own Export naming is `exportFileName`, covered by the `names` row)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| autosave scheduling                             | debounce coalesces rapid edits; the slow interval writes only while the **active** tab is dirty; a clean tab never writes; timers reset after a write                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| per-tab autosave (manual)                       | only the active tab is scheduled; a switch flushes the outgoing tab immediately and schedules the incoming one; a write that lands after its tab closed or after a newer switch is discarded, so rapid switching never writes one tab's content into another                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| snapshot restore (manual)                       | `index.json` with valid tab files restores content, names, paths, order, active id and dirty flags; a metadata entry without `name` falls back to its path base name, and a legacy import without either restores as `Untitled` with its content intact; a missing, unreadable or empty index, or a tab with corrupt/missing metadata or `.ket`, yields one empty tab / drops that tab without throwing; restore is silent                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| write generation                                | a write started before `clearSnapshot(tabId)` cannot recreate that tab's snapshot; `createSerialQueue` runs tasks one at a time in submission order, keeps going after a rejection and reports `idle` only after everything submitted settled. The queue/generation interplay in `tabStore.ts` is manual                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| close-guard copy (manual)                       | the dialog copy matches the buttons: several dirty tabs and one inactive dirty tab show **no** Save action, no "Save changes?" title and explain Cancel/Discard only; the single active dirty tab keeps Save / Discard / Cancel. Rendered copy is checked by `docs/verification.md` §2                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| recent documents                                | `zuro.recent` key (with legacy `chemistry-draw.recent` fallback) and the pure list helpers: a first path creates a one-entry list; adding an existing path moves it to the front without duplicating it (dedupe by exact string); the list is newest-first and capped at 10, dropping the oldest; removing a missing or unreadable path prunes only that entry; parsing a missing, malformed or non-array value yields an empty list; a duplicate path is never stored twice in the recent list; `loadRecent`/`saveRecent` round-trip through a stubbed `localStorage`, and a throwing `getItem`/`setItem` (or unavailable storage) degrades silently                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| file menu model                                 | the exported item list has the exact ids, sentence-case labels and order New, Open…, Import…, Save, Save As…, Export…, separator, Recent documents; ellipsis only on Open…, Import…, Save As… and Export…; the recent section follows the separator; each item names the command it runs (New, openProject, importStructure, Save, Save As, Export, recent open); Open and Import are distinct entries                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| backstage sections                              | the exported section list has the exact ids `welcome`, `open`, `models`, `about`, labels Welcome, Open, Models, About, in that order; the default section is `welcome`; the rail has exactly these four sections and no Settings entry; the Models pane renders only its heading and a muted empty-state note and carries no action — no button, link, input, download or model row — and no invented model, version or download value; no Stitch-mock section (Indigo-sidecar open) is present; the Open pane renders the same shared `RecentStructuresTable` as Welcome (thumbnails included) with an added Remove action and then the open-tab rows; the source of `Backstage.tsx`/`backstage.ts` carries no `SaveExportSection` import, `save-export` branch or `Save & Export` label and no status strip (`formatBackstageStatus`, `<footer>`, `aria-live`, `starting`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| template library entries                        | `src/core/templateLibrary.ts` maps `Struct`-like entries — `FunctionalGroupsProvider.getFunctionalGroupsList()` then `SaltsAndSolventsProvider.getSaltsAndSolventsList()` — into `TemplateEntry` values. Each entry's `id` is the lower-case slug of its name (non-alphanumerics collapse to one `-`, no leading/trailing `-`), collisions take `-2`, `-3`, … so ids are unique, `name` trims the struct name and falls back to the trimmed `abbreviation` then `Untitled template`, `group` is `functional-group` or `salt-solvent` by source list (UI labels `Functional group` / `Salt or solvent`), and `ket` is the serialized struct (`KetSerializer.serializeMicromolecules`). Dedupe is by the case-insensitive `name` + `abbreviation` pair and keeps the first occurrence (functional groups before salts), so a struct present in both lists yields one entry. Two empty provider lists yield `[]`; an empty list plus a populated one yields only the populated entries; provider order is preserved. A mapper that invents entries, keeps a duplicate, repeats an id, takes the name from the wrong field or drops the KET fails                                                                                                                                                                                                                                                                                                                                                                 |
| welcome four-card subset                        | `TEMPLATE_CARD_COUNT` in `src/core/templateLibrary.ts` is exactly `4`; `sampleTemplates(entries, TEMPLATE_CARD_COUNT, random)` returns exactly `min(4, entries.length)` **distinct** entries, in library order, never more than the library, and `[]` for a non-positive count. With a library larger than four it returns four, and the injected RNG makes it deterministic: the same sequence returns the same subset, and a `random` that always returns 0 does not duplicate an item. The `WelcomeSection` wiring is checked against the source: it samples `useMemo(() => sampleTemplates(templates, TEMPLATE_CARD_COUNT, random), [templates, random])`, renders the visible entries, and renders the muted `No templates available` line when the initialized library is empty. A count other than four, a duplicated card, a curated fallback, `templateCountForWidth`, a width-breakpoint rule or a resize listener in the grid path fails                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| template source and tool contracts              | Source contracts in `src/core/templateLibrary.test.ts` and `src/ui/backstage/welcomeTemplates.test.ts`: `src/ui/backstage/WelcomeSection.tsx` and `src/core/templateLibrary.ts` do not import a curated `TEMPLATES` pool, and no card path reads one; the library lists are the only card source. The legacy curated module and its test were removed; its live Welcome contracts moved to `src/ui/backstage/welcomeTemplates.test.ts`. The Welcome/source path for a card inserts the entry's `ket` (no SMILES or hand-built structure). `openBackstage()` and `activateTabById()` in `src/app/App.tsx` call `cancelActiveTool(...)` **before** serializing/loading, and `cancelActiveTool` dispatches a bubbling, cancelable `keydown` with `key === "Escape"` to the `.Ketcher-root` element (no toolbar `click()`, no Redux dispatch). Removing a call, moving it after the switch or replacing it with a DOM toolbar click fails. `previewKetWithoutSgroups(ket)` is unit-tested: every `sgroups` array is emptied (nested molecules included), atoms/bonds/header and every other field are preserved, malformed JSON comes back unchanged and repeated calls are deterministic, while `insertTemplate` still loads the original `template.ket`. Rendering previews with `generateImage(..., { outputFormat: "svg" })`, caching and the loading/error placeholders stay manual; the empty-library **branch** is source-checked above, while the rendered empty UI is manual (`docs/verification.md` §2) |
| backstage More templates                        | The `WelcomeSection` source renders a **More templates** button (disabled until the editor is ready) and calls `onMoreTemplates`; `Backstage` passes the handler; `App` closes the backstage before calling it; `src/services/ketcherOptions.ts` dispatches an object with `type: "MODAL_OPEN"`, `data.name === "templates"` and `data.prop.tab === null`. A missing handler, a modal name other than `templates`, a non-null tab or a hand-made gallery fails                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| welcome actions (first run vs document)         | The `WelcomeSection.tsx` source derives the branch from the tab set with `isUntouchedTab` imported from `src/core/tabs.ts` — the same predicate as open-reuse: `hasDocument = tabs.tabs.some((tab) => !isUntouchedTab(tab))`, so a tab with `name === null`, `path === null`, not dirty and empty content is not a document. With a document it renders the primary **Back to editor — tabTitle(active)** action (name plus `*` while dirty) and pins `onBackToEditor`; with none it renders no Back to editor and gives **Blank canvas** the primary style. `Backstage` passes the active tab set/`onClose`, and `App` does not activate a tab or save when the action closes the overlay. A `tabs.length > 0` guard, a path-or-name-only predicate, rendering Back to editor on a first run, dropping the dirty marker or leaving Blank canvas as the secondary action when no document exists fails a test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| backstage top bar (no Back to Editor)           | The `Backstage.tsx` source renders only the logo and the `Zuro` title in the top bar, with no `\| Backstage` suffix: no Back to Editor label and no exit/close button in the top-bar row. The rail keeps the **Back to editor** button (the only top-level way back) and Escape still closes the overlay. Reintroducing a top-right Back to Editor control, a top-bar close action or the `\| Backstage` suffix fails a source-contract test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| backstage default Welcome reset                 | `DEFAULT_BACKSTAGE_SECTION` is `welcome` (already asserted); the `Backstage` source uses `useState(DEFAULT_BACKSTAGE_SECTION)`, and `App` mounts the backstage conditionally so closing unmounts it. A default of `new`, a persisted section or a reset effect that can land on another section fails. This pins the blank-on-reopen fix: the committed activity-21 build's `new` default mounted an empty pane after editing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| backstage unknown section fallback              | `normalizeSection(id)` in `src/core/backstage.ts` returns `id` unchanged for the four known ids (`welcome`, `open`, `models`, `about`) and returns `welcome` for every other value — `new`, an empty string, the removed `settings` id and an arbitrary string. The `Backstage.tsx` source has a `renderSection` switch over the known ids with a `default` branch that renders `WelcomeSection`, not `null`, an empty fragment or an empty pane; an unknown section id therefore mounts the Welcome title and its actions. Deleting the `default` branch, returning nothing for an unknown id or normalising a known id away fails                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| backstage version helper                        | `declaredVersion` strips a `^`/`~` prefix, keeps the first numeric version of a range, passes `Unavailable` through and trims a value with no digits. The Recent/About row view models, the About column values and the rendered About section stay manual (`docs/verification.md` §2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| support diagnostics (`src/core/diagnostics.ts`) | the schema-version-1 summary has the exact app/OS/runtime, sidecar port/info/health, model status, log dir/files and recent-error fields with `null`/`[]` fallbacks when support info or endpoints are missing; `generated_at` uses the injected clock (ISO-8601 UTC); the recent-error buffer is newest-first, capped at 20, drops the oldest and truncates messages to 500 characters; redaction replaces secret-like keys (`token`, `password`, `secret`, `authorization`, `cookie`, `api_key`, `session`) with `"[redacted]"` and excludes image data URLs/base64, `.ket`/Molfile/SMILES/InChI/SDF content and document title/path lists. The save suggestion is `zuro-diagnostics.json`; no network or automatic upload is allowed. A missing fallback, leaked payload or extra field fails                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| feedback URL (`src/core/feedback.ts`)           | `buildFeedbackIssueUrl` returns exactly `https://github.com/spalax-dev/chemistry_draw/issues/new?title=<encoded>&body=<encoded>` with title then body query-encoded via `URLSearchParams` (spaces, newlines, Unicode, empty values), no other query/fragment, and adds no diagnostics, logs, images, document content or secrets beyond user-entered text; no fetch/backend is called. A different repository, wrong encoding, reordered/extra params or an automatic payload fails                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| recent structures formatting                    | `formatFileSize(bytes)` renders `0 B` for 0, whole bytes below 1024 (`512 B`) and one-decimal binary units above (`1 KB`, `12.4 KB`, `1.5 MB`); it never renders a negative, `NaN` or scientific value. `formatModified(mtime)` renders `Today, HH:MM` (24-hour, local) on the current calendar day, `Yesterday` for the previous day and `Mon D, YYYY` in `en-US` for older timestamps, plus `—` for an invalid, missing or future timestamp, so a broken `stat` cannot produce `Invalid Date` in the table. Asserting the exact strings for a fixed timestamp catches a formatter that passes through `toISOString` or a locale format                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| validation status mapping                       | `validationStatus(result)` maps an empty array and the empty JSON string to `Valid`; a non-empty result made only of warnings to `Warnings`; any result containing an error entry to `Invalid`; and a thrown error, `null`, `undefined` or an unreadable value to `Unknown`. The check request is the whole KET-derived molfile with the ten documented `types` (`valence`, `radicals`, `pseudoatoms`, `stereo`, `query`, `overlapping_atoms`, `overlapping_bonds`, `rgroups`, `chiral`, `3d`). Treating a missing source as `Valid`, a parse failure as `Invalid`, or dropping a type fails                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| preview cache key                               | `contentHash(molfile)` returns the lower-case hex SHA-256 of the UTF-8 molfile, and `previewFileName(hash)` appends `.svg`, so equal content yields the same name and an edited document yields a different one; the cache file is `<hash>.svg` under `<appDataDir>/previews/`. A truncated hash, upper-case hex, a name without `.svg` or a key taken from the `.ket` text instead of the molfile fails. Disk read/write, the cache hit, the sidecar render and the `previewFilePath` path composition (`appDataDir` + `previews` + `<hash>.svg`) stay manual (`docs/verification.md` §2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| recent row model                                | `buildRecentRow({ path, stat, text, checkResult, preview })` is pure: it derives `name` and `format` from the path (base name without its last extension, upper-case extension without the dot, Windows separators included), takes size/mtime labels from the helpers, and marks a missing `stat` or unreadable `text` with `—` size/date, `unknown` status and no preview; `checkResult === null` is `unknown`, otherwise `validationStatus(checkResult)` maps it. A row model that drops a missing file, invents a size or date, reads the name from the directory, treats a null check as a pass or keeps a stale validation after a failed read fails                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| dialog tokens                                   | the overlay token is exactly `rgba(94,94,94,0.2)` and the pre-fade token is `rgba(94,94,94,0.01)`; the hatch overlay token's data URI decodes to a 10×10 SVG whose path is `M0 10 10 0zm12-2-4 4zM-2 2l4-4z` with `stroke` `#555`, `stroke-width` 2 and `stroke-opacity` 0.02; its repeat and size tokens are `repeat` and `10px 10px`; the old `rgba(94,94,94,0.8)` overlay is gone; the dialog panel tokens resolve to radius `8px`, border `none` and shadow `none`; `tokens.dialog.transition` is `background-color 0.3s` (the transition lives on that token, not on the overlay colour); the generic 3 px `radius` and soft shadow remain for non-dialog surfaces and are asserted non-empty; every in-app dialog gets its overlay and panel styling from these tokens, with no per-dialog colour, radius, border or shadow; `tokens.dialog.backdropPattern` stays a bare `data:image/svg+xml` URI that does not itself start with `url(`, while the `background-image` the overlay applies wraps that token as `url("…")` — the token raw, the CSS function owned by the component                                                                                                                                                                                                                                                                                                                                                                                                                     |

Rules:

- Assert exact values, not "does not throw"; the tables in `docs/architecture.md`
  §5.3–5.7 are the expected outputs.
- Use `vi.useFakeTimers()` and fixed timestamps. No real timers, no wall clock.
- Mutation check before committing: removing the debounce, writing while clean,
  or returning the Save format for Export must each make a test fail. For tabs,
  marking a tab clean on switch, allowing an inactive tab to become active
  without switching, closing the last tab to zero tabs, or offering Save when
  several tabs are dirty must each fail a test. For the
  saver, routing a `.mol` blob to document save (or a `.ket` blob to export)
  must fail a test. For the dialog tokens, restoring the `rgba(94,94,94,0.8)`
  overlay, dropping the diagonal hatch from the overlay, changing its stroke
  colour/width/opacity or its `repeat`/`10px 10px` size, the `3px` panel radius,
  the `1px` panel border or any panel shadow must each make the token test fail.
  For the hatch, dropping the `url("…")` wrapper from the applied
  `background-image` or pre-wrapping the token itself must each fail a test.
  For the recent list, skipping dedupe, exceeding the 10-entry cap, or keeping a
  missing path instead of pruning it must each fail a test. For the menu model,
  reordering items or merging Open… and Import… into one entry must fail. For
  path uniqueness, disabling normalisation, comparing a POSIX path
  case-insensitively, letting Open create a second tab for an owned path, or
  letting Save As overwrite another tab's path must each fail a test. For the
  backstage, reordering or dropping a section, changing the default away from
  Welcome (or back to the retired `new`, which is the blank-pane bug), deleting
  the `renderSection` default so an unknown id renders nothing, letting
  `normalizeSection` pass an unknown id through, adding a control or data row to
  the Models pane, reintroducing a Settings section or binding the backstage to
  `settingsService`, breaking the
  `declaredVersion` prefix stripping, inventing or dropping a library entry
  instead of reading both providers, keeping a duplicate name/abbreviation,
  repeating an id, dropping the serialized KET, a preview rendered from anything
  other than the entry's KET, and a thumbnail appearing in the Open pane must
  each fail a test. For the library mapper, an empty provider pair that yields
  entries, a populated provider whose entries are dropped, a name taken from the
  wrong field or an id that is not a unique slug must each fail. For
  the Welcome subset, a count other than four, a duplicated card, a count above
  the library, an empty slice for a positive count, ignoring the injected RNG,
  or a width breakpoint or resize listener driving the count must each fail. For
  the tool reset, a missing `cancelActiveTool` call in `openBackstage` or
  `activateTabById`, a call placed after serialization/loading, or a reset that
  clicks a DOM toolbar button instead of dispatching Escape to `.Ketcher-root`
  must each fail a source-contract test. For More templates, a
  missing handler, a modal name other than `templates`, `prop.tab` not `null`, a
  gallery fallback and not closing the backstage first must each fail. For the
  Welcome action branch, rendering Back to editor for an untouched first-run tab,
  keying the predicate on `tabs.length` or path alone, dropping the active
  name/dirty marker, giving Blank canvas the secondary style when no document
  exists, or activating/saving on close must each fail. For the top bar, a Back
  to Editor control or a top-bar close button must fail a test. For the Recent structures table,
  inventing a size or date for a missing file, mapping an empty check result to
  Warnings/Invalid, mapping a check failure to Valid, hashing something other
  than the file content for the preview key, adding a preview field to a `.ket`
  or rendering the Open pane with a thumbnail must each fail a test.
- The dialog-token test asserts the exported `tokens` constants directly; the
  rendered overlay tint, hatch visibility, fade smoothness and panel shape are
  covered by the manual checklist (`docs/verification.md` §2, "In-app dialog
  styling").
- Do not mock Tauri in the pure-helper tests. `src/services/tabStore.test.ts` is the one
  exception: it mocks `@tauri-apps/api/core`, `api/path` and `plugin-fs` with an
  in-memory filesystem to prove the snapshot lifecycle (write, clear, cleared
  tombstone refuses a write submitted after a clear, and a write submitted
  between a clear call and its queued cleanup). Everything else (`appDataDir`
  paths, `onCloseRequested`, the real dialog) stays manual.
- Clearing `dirty` and the recovery snapshot is **not** part of the pure
  `routeSavedBlob`: `saveRoutedBlob` in `src/app/App.tsx` writes the blob first and
  then applies the state change. That adapter is not unit-tested.

### 5.2 Manual checklist

The real flows cannot be unit-tested without a WebView and a filesystem, so
`docs/verification.md` §2 is mandatory: "Document tabs" (create, switch, close,
per-tab autosave, rapid switching, silent restore on relaunch, the multi-tab
close guard and the single-tab prompt, Open reusing an empty tab), "Documents,
autosave and recovery" (Save, Save As, each Export format, crash simulation, all
close-guard paths), "File menu" (the File button and its items, Open only
listing `.ket`, Import accepting structures, the recent list, pruning a missing
file, path uniqueness for Open/recent/Save As, the hidden native Save As with
native Open kept as the canvas-load path, the shortcuts and the browser
fallback) and "Backstage" (startup takeover, Back/Home/Escape round-trip,
the Welcome/Open rail labels and icons, the real Structure Library cards with
Ketcher-rendered previews, the four-card subset and its
re-randomization, the `No templates available` empty state, the unknown-section
Welcome fallback, More templates opening the Structure Library, the Escape tool
reset on backstage open and tab switch, the first-run vs document action branch
with the active name/dirty marker, the card new-tab insertion, the Recent structures table
(real size/date, Valid/Invalid against a broken structure, the cached thumbnail
on a second open, a missing-file row, no `.ket` change), the Open list without
previews, focus trap, every section's real data source, Ketcher's toolbar
settings dialog, About matching `/v2/info`, and the removed Stitch content).

### 5.3 Playwright integration tests

The committed Playwright suite (`e2e/`, ADR 0017) is the browser-level UI
integration gate. It is separate from Vitest: Vitest stays pure helpers/source
contracts, and Playwright owns rendered flows.

- **Runner and boundary:** Playwright drives the Vite dev server (`pnpm dev`) in
  Chromium, not the packaged Tauri app. `e2e/support/` mocks Tauri IPC
  (dialogs, fs, window, log, opener and the sidecar port) and sidecar `/v2/*`
  HTTP with deterministic fixtures shaped like `docs/planning/contracts.md`
  §3/§6. No production-only test branches.
- **Fixture contract:** model setup and recognition states are deterministic
  fixtures: model missing, downloading, verifying, ready, verify-corrupt,
  recognition success, `below_threshold`, failure/503 and offline/timeout. Support
  fixtures cover `support_info`/`log_dir` (log directory and base file names, no
  log contents), `/v2/info`/`/v2/health`/`/v2/models` snapshots and opener
  recording for the feedback URL; no fixture contains secrets, images, documents
  or raw document content. Search fixtures cover `POST /v2/search/pubchem`
  normalized results, empty results, timeout, rate-limit (`429` with
  `retry_after_seconds`), upstream error and offline/abort plus the mocked
  `<appDataDir>/search-cache.json` file; tab-naming fixtures cover curated local
  identities, canonical SMILES/gross-formula/component data,
  `POST /v2/names/pubchem` found/no-match/timeout/rate-limit/upstream-error/
  offline responses and the mocked `<appDataDir>/naming-cache.json` file;
  responsive coverage fixture/project data holds the six reference viewports
  (`360×640`, `640×360`, `768×1024`, `900×600`, `1280×800`, `1920×1080`) and
  deterministic viewport/orientation/coarse-pointer emulation settings only.
  No fixture contains documents, images, file paths, logs or secrets. The suite
  never downloads models, contacts Hugging Face, PubChem or GitHub, uploads
  diagnostics, launches a real sidecar or runs ONNX inference.
- **Coverage:** file workflow (new/open/save/export and close guard), backstage
  (Welcome/Open/Models/About navigation and recent/template surfaces), the About
  support view (diagnostics copy/save, log location/files, recent errors and the
  prefilled GitHub feedback URL), Models dialog states, the recognition states
  above, the search toolbar/dialog (local-first, cached offline, online
  fallback, disclosure, cache controls, errors and click-to-arm placement), tab
  naming (layers, layer tooltip, background naming, content-change debounce,
  cached/offline behavior, multi-component descriptor and Save As suggestion)
  and the responsive viewport matrix at the six reference viewports (no
  horizontal overflow, reflow, dialogs/Models, canvas, coarse-pointer targets
  and orientation).
- **CI vs manual:** Ubuntu CI installs Chromium explicitly and runs
  `pnpm test:e2e` without adding packaged-app or real-model checks.
  Packaged-app checks (installer, first-run, real sidecar, real model download/
  verify/repair/recognition, uninstall) and one real-model smoke stay manual or
  gated so heavier checks never slow every CI run. Windows and Linux VM
  validation is user-run manual validation with evidence recorded in
  `docs/harness/manual-checklist.md`; GitHub-hosted Windows CI already builds
  the NSIS installer. The viewport matrix projects run the same mocked boundary
  at the six reference viewports with deterministic viewport, orientation and
  coarse-pointer/touch emulation helpers.
- **Determinism:** use locator conditions and assertion polling, never arbitrary
  sleeps; each project/test fixes its viewport from the reference matrix (the
  default `1280×800` coverage stays); no test depends on the developer's
  machine, network or time of day. Update the mocks and fixtures in the same
  activity as any contract they mirror.

### 5.4 Support diagnostics and feedback tests

US-003 support coverage mirrors `docs/testing.md` §6.6 and
`docs/planning/contracts.md` §6.6:

- **Vitest pure helpers:** `src/core/diagnostics.test.ts` and
  `src/core/feedback.test.ts` (table rows in §5.1) assert the schema-version-1
  summary, `null`/`[]` fallbacks, injected clock timestamp, newest-first
  capped-at-20 recent errors with 500-character truncation, redaction of
  secrets/images/structures/document fields and the exact prefilled GitHub URL
  (`https://github.com/spalax-dev/chemistry_draw/issues/new?title=...&body=...`).
- **Logging adapter:** `src/services/logging.ts` stays thin; `src/core/diagnostics.ts`
  owns the pure formatting/scrub/recent-error buffer and Vitest does not mock
  Tauri. Playwright asserts forwarded `plugin:log|log` entries from the mocked
  boundary and the About recent-errors list.
- **Playwright (`e2e/support.spec.ts`):** open Backstage → About with mocked
  Tauri `support_info`/`log_dir`/opener/dialog/fs/log and mocked `/v2/*`; assert
  versions, sidecar health/info, model state, log location/files and recent
  errors; Copy JSON yields schema-version-1 redacted JSON; Save JSON uses the
  save dialog/in-memory file (or browser download fallback) with a `.json` path;
  the feedback form calls `plugin:opener|open_url` with the fixed GitHub URL and
  only encoded user text; no logs, diagnostics JSON, images, document content or
  secrets appear; no request reaches GitHub or any real host.
- **Manual/gated:** real packaged host log rotation/paths and the native save
  dialog remain in `docs/verification.md` §2.

**Mutation rule:** dropping a diagnostics field or fallback, a redaction key or
truncation cap, changing the GitHub repository/encoding or adding automatic
payload, dropping structured log fields or rotation constants, or making a
network request from diagnostics/feedback must each fail a test.

### 5.5 Molecule search cache, disclosure and placement

US-004's frontend coverage mirrors `docs/testing.md` §6.7 and
`docs/planning/contracts.md` §5.1:

- **Vitest pure modules (`src/core/search*.test.ts`).** Local index matching on
  display names + aliases (case-insensitive exact/free text, empty query);
  staged local-first decisions (library hit stops, cache hit stops, only both
  misses call the client, remote error keeps local results); 10-result cap and
  usability (KET/SMILES present); identity `inchikey:<KEY>` vs
  `source:id` fallback and deterministic merge precedence; cache schema 1
  parse/serialize/validation, 20 recent/50 starred caps, alias retention,
  524,288-byte cap, star/unstar/clear and atomic-write failure fallback;
  disclosure/first-use state; search client adapter with fake fetch (body
  `{ query }`, 6 s abort, error-code/retry mapping) with no Tauri import or
  network.
- **Source/contract tests.** `src/ui/toolbarIcons.test.ts` and the search
  source-contract suite pin the `zuro:search` custom button/label and glyph
  rules, the dialog's persistent disclosure/first-use non-blocking state,
  result card source labels/preview/star controls, Clear cache and the
  placement seam arming Ketcher's template tool without new tabs or
  `setMolecule`.
- **Playwright (`e2e/search.spec.ts`).** With mocked Tauri IPC/fs
  (`<appDataDir>/search-cache.json`), mocked `/v2/*` fixtures and deterministic
  render/convert fixtures: toolbar Search opens the own dialog (not File menu/
  backstage), persistent disclosure and one-time non-blocking notice; local
  library result stops before cache/network (works when search route aborts);
  seeded cache serves `Cached PubChem` offline without a request; online
  fallback sends only the trimmed query and shows preview/name/source/metadata;
  timeout/429/503/offline banners leave the editor interactive and local search
  working; Star/Unstar/Clear update the cache file; choosing a result arms
  pointer-following placement on the current canvas with no new tab and the
  placed structure supports select/move/edit/undo; placement failure shows an
  in-app error without changing the document. No test contacts PubChem or any
  real host.
- **Mutation rule:** reversing local-first order, calling PubChem on a hit,
  dropping a cache cap/validation/clear, hiding or making blocking the
  disclosure/first-use notice, merging without InChIKey when derivable,
  creating a tab/`setMolecule` on placement, or letting a remote failure hide
  local results must each fail a test.

### 5.6 Tab naming layers, cache, tooltip and Save As suggestion

US-005's frontend coverage mirrors `docs/testing.md` §6.8 and
`docs/planning/contracts.md` §5.2:

- **Vitest pure modules and contract suites.** `tabNaming.test.ts` covers layer
  precedence (empty/file context/curated/cached/online/descriptor/Untitled), no
  inline rename/candidate cycling, `smiles:<canonical SMILES>` identity,
  descriptor grammar (`C9H8O4` and `3 structures · C8H10N4O2`), component
  counting, tooltip layer labels and Save As sanitizer/`.ket` fallback.
  `namingCache.test.ts` covers schema 1 parse/serialize/validation, 200-entry
  and 262,144-byte caps, identity/name caps, positive/negative entries,
  no-caching of timeout/offline/rate-limit/upstream errors, atomic-write
  non-fatal fallback and no legacy migration. `namingScheduler.test.ts` covers
  the 500 ms debounce, background naming of all open tabs from committed `ket`,
  per-identity dedupe, stale-result cancellation and never blocking or mutating
  `path`/`ket`/`dirty`. `src/contracts/tabNamingContracts.test.ts` pins the
  shipped curated `src/core/commonNames.json` schema/unique identities/bounds
  and keeps the naming client free of Tauri imports and direct PubChem hosts.
- **Source/contract tests.** The tab-strip/search UI source suites pin the
  layer tooltip/accessible label, no inline rename or candidate picker, Save As
  using the sanitized automatic name and the network boundary (only
  `/v2/names/pubchem` with `{ identity }`; no PubChem host in webview files).
- **Playwright (`e2e/tab-naming.spec.ts`).** With mocked Tauri IPC/fs
  (`<appDataDir>/naming-cache.json`), mocked Indigo describe/render fixtures and
  `/v2/names/pubchem` found/no-match/error fixtures: empty canvas shows
  `Untitled`; curated molecule shows its exact local name with no lookup
  request; unknown molecule shows the descriptor immediately, including a
  multi-component label, then upgrades to the online name and updates the
  tooltip; seeded cache serves cached positive/no-match offline without a
  request; live found/no-match updates the cache file; timeout/429/503/offline
  keep the editor interactive and retain the previous automatic name/descriptor
  without a negative cache write; content edits debounce and rename; all open
  tabs name in the background; saved/opened filenames win over later edits; Save
  As prefills an editable sanitized `.ket` filename and the chosen/edited filename
  becomes the manual file-context name. No test contacts PubChem or any real
  host.
- **Mutation rule:** reversing layer precedence, letting automatic names
  override a saved filename, inventing common/IUPAC names, dropping the
  `smiles:` identity prefix, changing descriptor grammar/component counting,
  sending document content/paths in the lookup body, negative-caching transient
  failures, missing debounce/background all-tab naming, clearing a name on
  lookup failure, blocking drawing/saving/switching on naming, adding inline
  rename/candidate cycling or changing the Save As sanitizer/`.ket` suggestion
  must each fail a test.

### 5.7 Responsive layout, breakpoints and viewport matrix

US-006's coverage mirrors `docs/testing.md` §6.9 and
`docs/planning/contracts.md` §5.3 (ADR 0021). It splits into policy and
source/CSS contract tests, the Playwright viewport matrix and manual
real-device entries. No automated test needs a real device, OS keyboard, notch
or pixel screenshot as its only assertion.

- **Policy contract tests (`scripts/lib/*.test.mjs`, ACT-02).** Read the real
  `playwright.config.ts`, `e2e/support/` and policy helpers and pin the six
  reference viewports (`360×640`, `640×360`, `768×1024`, `900×600`, `1280×800`,
  `1920×1080`), the breakpoint values (`<600` compact, `600–1023` medium,
  `>=1024` desktop, `>=1440` wide), the preserved `1280×800` default
  project/coverage and deterministic viewport/orientation/coarse-pointer
  emulation helpers. Removing a reference viewport, changing a breakpoint,
  dropping coarse-pointer emulation/no-overflow assertion or skipping the
  `1280×800` matrix entry must fail a policy test.
- **Vitest/CSS and source contracts (ACT-03).** Colocated tests under
  `src/ui/`/`src/app/` assert the real breakpoint tokens/CSS and config files:
  `src-tauri/tauri.conf.json` keeps default `1280×800` and sets
  `minWidth: 360`/`minHeight: 480`; `index.html` carries
  `width=device-width, initial-scale=1.0, viewport-fit=cover`; CSS pins
  below-desktop backstage single pane + selectable section nav, horizontal
  scrolling compact tab strip without wrap/clipping, template grid column
  collapse (single column compact), stacked recent structures rows/cards,
  near-full-screen dialogs including Models with scrollable body and sticky
  actions, `>=44×44` CSS px `(pointer: coarse)` targets and mobile input
  behavior, `env(safe-area-inset-*)` padding and visualViewport/focus keyboard
  handling; the app-CSS-only Ketcher override boundary preserves every tool
  and adds no own/forked compact toolbar or Ketcher patch. Vitest still renders
  no React and mocks no Tauri; these are source/CSS contracts over the real
  files.
- **Playwright viewport matrix (`e2e/responsive.spec.ts`, ACT-04).** With the
  mocked Tauri/sidecar boundary and deterministic context options covering
  viewport size, orientation and coarse-pointer/touch emulation, run the key
  flows at all six reference viewports: no page horizontal overflow
  (`scrollWidth` fits the viewport) and no clipped controls; controls visible
  and reachable; backstage single pane with working section nav; tab strip
  scrolls horizontally with all tabs reachable; template grid loses columns;
  recent table is stacked rows/cards; dialogs and Models are usable with
  scrollable body and sticky actions; the canvas keeps a usable size and all
  tools remain reachable; coarse-pointer targets measure at least `44px`; both
  `360×640` and `640×360` orientations work. Existing `1280×800` specs stay
  green and desktop behavior is unchanged. Tests use locator conditions and
  assertion polling, never arbitrary sleeps, and do not try to emulate a real
  OS soft keyboard (assert focus/scroll handling and viewport CSS; the real
  keyboard is manual).
- **Manual checklist (ACT-04, `docs/harness/manual-checklist.md`).** Add
  evidence entries for real phone/tablet/desktop WebViews at the reference
  sizes (including the `360×480` minimum window), portrait/landscape, touch
  target reachability, notches/safe areas, a real on-screen keyboard not
  covering the focused field, and unchanged desktop `1280×800` drawing and
  performance.
- **Mutation rule:** changing a breakpoint, raising the window minimum above
  `360×480`, dropping the `1280×800` default/viewport coverage, removing
  `viewport-fit=cover` or `env(safe-area-inset-*)`, wrapping/clipping the tab
  strip, hiding a Ketcher tool or adding an own compact toolbar/patch, leaving
  a dialog fixed-size/clipped on compact, dropping `44px` coarse-pointer
  targets, remounting/resetting the editor on resize/orientation or leaving
  horizontal overflow at a reference viewport must each fail a test or manual
  check. Production code must not gain test-only responsive branches.

---

## 6. Assertion quality

### Strong assertions

- Deterministic results → assert the **exact** value/structure.
- Endpoints → status **and** body.
- Errors → assert the message contains the actionable cause.
- Files/render output → assert the format and non-empty payload, not just "no
  crash".

### Forbidden anti-patterns

| Pattern                                       | Why it is weak                      |
| --------------------------------------------- | ----------------------------------- |
| `assert!(true)` / no assertion                | Verifies nothing                    |
| Asserting only "did not crash"                | Says nothing about the outcome      |
| `assert!(result.is_ok())` alone               | Ignores the value under test        |
| Asserting `is_some()`/`is_not_none()` alone   | Almost always true                  |
| Reading private state                         | Tests implementation, not behaviour |
| Tests that depend on order or wall-clock time | Flaky by construction               |

---

## 7. Commands

```bash
# Full harness (typecheck, lint, format, build, clippy, tests)
node .harness/scripts/harness.mjs

# Frontend gates
pnpm run check          # typecheck + ESLint + Prettier
pnpm run lint           # ESLint only
pnpm run format:check   # Prettier only
pnpm run format         # apply Prettier

# Rust gates
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings

# Sidecar tests (harness sets LD_LIBRARY_PATH; manually:)
LD_LIBRARY_PATH=$PWD/src-tauri/lib/linux-x86_64 cargo test -p indigo-server

# One test
LD_LIBRARY_PATH=$PWD/src-tauri/lib/linux-x86_64 \
  cargo test -p indigo-server info_endpoint_returns_version

# Browser UI integration (Vite dev server + mocked Tauri/sidecar; no real model)
pnpm exec playwright install chromium
pnpm test:e2e
pnpm exec playwright test e2e/smoke.spec.ts
```
