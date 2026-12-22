# Testing Policy

> TDD applies to the story being built, not to the whole repository.
> A test's value is its ability to **fail when the code is wrong**.

Stack: **Rust `cargo test`** for the sidecar, **Vitest** for pure frontend
helpers, **Node's test runner** for harness and packaging contracts, and
**Playwright** for browser UI integration flows against the Vite dev server with
mocked boundaries (ADR 0017).

---

## 1. Story-scoped TDD

```text
story selected
  -> activities derived
    -> tests activity (write RED)
      -> implementation activity (turn GREEN)
```

Why not global test-first:

- Requirements are often vague when the backlog is written. A test written
  against a guessed contract locks in the wrong idea.
- The backlog is coarse on purpose; the test is written when the story starts
  and the questions are answered.
- Inside the story, the rule is strict: the tests activity comes before its
  implementation activity.

A test task is `in_progress` only once its test exists. A test that passes before
the implementation asserts nothing. For a bug fix, the failing regression test
is the first artifact.

---

## 2. The mutation mindset

Before writing a test, ask: _"If this unit were deleted, returned the wrong
value, or crashed on input X, would this test fail?"_

If not, the test has no value. Rewrite or delete it.

---

## 3. Structure

- **AAA**: Arrange → Act → Assert.
- One scenario per test.
- Naming: `should <behavior> when <condition>`; Rust tests use
  `test_<unit>_<behavior>_<condition>`.
- Assert the observable contract, not a private side effect.
- Fixtures are realistic; never encode the implementation in the fixture.

Test locations:

| Area                        | Location                                                     | Runner                        |
| --------------------------- | ------------------------------------------------------------ | ----------------------------- |
| Sidecar behavior            | `src-tauri/sidecar/src/tests/`, registered in `tests/mod.rs` | `cargo test -p indigo-server` |
| Pure frontend helpers       | `src/*.test.ts` (colocated)                                  | `pnpm test` (Vitest)          |
| Browser UI integration      | `e2e/*.spec.ts` with support in `e2e/support/`               | `pnpm test:e2e` (Playwright)  |
| Packaging/harness contracts | `scripts/lib/*.test.mjs`                                     | `node --test`                 |
| Harness scheduling logic    | `.harness/scripts/harness-lib.spec.mjs`                      | `node --test`                 |

Vitest covers pure helpers and constants; it does not render React, mount
Tauri, or touch the network. The `.ket`/export routing, model-setup parsing,
recognition error copy and capability constants are the kind of units it owns.
The committed Playwright suite (ADR 0017) owns rendered browser UI integration
flows: it drives the Vite dev server in Chromium with mocked Tauri IPC and
sidecar `/v2/*` HTTP fixtures. Packaged-app checks and the real-model smoke stay
manual or gated.

---

## 4. Assertion quality

Strong:

- exact values for deterministic output;
- negative paths: missing, malformed, not found, unauthorized;
- boundaries: empty, null, unicode, limits;
- rendered output: a specific element/attribute/text;
- Rust endpoints: status code **and** meaningful body fields.

Weak:

| Pattern                              | Why                                |
| ------------------------------------ | ---------------------------------- |
| `toBeTruthy()` as the only assertion | Passes for almost any value        |
| "did not throw"                      | Says nothing about the outcome     |
| `toHaveBeenCalled()` only            | Asserts a call, not the contract   |
| Reading private internals            | Tests implementation, not behavior |
| Snapshot as the only assertion       | Accepts any change wholesale       |

---

## 5. Mocking

- Mock only at boundaries: network, filesystem, clock, random, third parties.
- Never mock the unit's own logic.
- Prefer fakes over mocks when the contract is simple.
- Tests never depend on the developer's machine, network or time of day.
- Playwright mocks only the app boundary: Tauri IPC (dialogs, fs, window, log,
  opener, sidecar port) and sidecar `/v2/*` HTTP interception in
  `e2e/support/`, with deterministic fixtures shaped like
  `docs/planning/contracts.md` §3/§6. No production-only test branches; the mocks
  change with the contract they mirror. Automated tests never download models,
  contact Hugging Face, launch a real sidecar or run ONNX inference.
- Do not mock Tauri in Vitest; keep the I/O adapters thin. Rendered behaviour is
  covered by the Playwright suite and the manual checklist.

---

## 6. Domain-specific rules

### Sidecar

- Use `test_app()` with the full router for endpoint tests; no sockets, no
  ports.
- Native Indigo is linked, so chemistry tests are real. Assert the returned
  molfile/SMILES, not a mock.
- Cover the negative path for every new route: malformed body, unsupported
  image, missing model, unknown id.
- The Ketcher compatibility route (`/v2/imago/uploads`) is a shim over the local
  filter → OCSR → Indigo path; it is not an Imago backend.

### Model-gated inference

- Tests that need weights or the ONNX Runtime are `#[ignore]` or
  `--include-ignored` gated; they run only when `models/manifest.json` and a
  loadable `ORT_DYLIB_PATH` exist.
- The harness sets `CHEMISTRY_MODELS_DIR` and `ORT_DYLIB_PATH`; when they are
  absent it reports `[SKIP]` and names the missing piece.
- Thresholds and preprocessing invariants are contract values: pin them.

### Packaging and native libraries

- `scripts/lib/*.test.mjs` pin the packaging rules: no repack regressions,
  the pinned ONNX Runtime version/hashes, `cp -a` copies, the repack call, no
  `imago`/`opencv` payload, no `libstdc++`/`libgcc_s` shipped.
- Removing any one check must make the contract test fail.

### Contracts

When an activity changes `docs/planning/contracts.md` or the sidecar's public
shape:

- add or update a contract test that validates the published shape;
- the test fails if a required field disappears or an error shape changes;
- generated docs are not evidence; the contract test is.

### Backstage, tabs and file workflow (1.x)

The US-01 port adds these colocated Vitest suites. Each owns one unit of the
workflow adopted from `main` 0.1.8 (ADR 0009) and fails until its module exists,
which is the story-scoped TDD order.

| Suite                      | Unit under test                                                       |
| -------------------------- | --------------------------------------------------------------------- |
| `backstage.test.ts`        | rail sections, default Welcome, unknown-id guard, declared version    |
| `fileMenu.test.ts`         | command order, Open versus Import, recent section, popup wiring       |
| `recent.test.ts`           | recent-documents list and the `localStorage` adapter                  |
| `recentDetails.test.ts`    | size/date labels, Indigo check badge, preview content hash            |
| `recentStructures.test.ts` | Recent structures rows and their degraded placeholders                |
| `tabs.test.ts`             | tab creation/activation/close, titles, import, close-guard matrix     |
| `pathUniqueness.test.ts`   | `pathKey`, owner lookup, Open activation and Save As refusal          |
| `tabStore.test.ts`         | per-tab snapshot files, index, restore dedupe and discard cleanup     |
| `templateLibrary.test.ts`  | real Structure Library mapping, SGroup-free preview, four-card sample |

Rules:

- The suites stay pure or source contracts: Vitest still does not render React.
  Structural rules (the rail is built from the model, an unknown id renders
  Welcome, the overlay owns no editor, the popup renders the model) are asserted
  against the component source, as §3 allows.
- `tabStore.test.ts` replaces the Tauri fs/path adapters with an in-memory
  filesystem so the write/clear queue and the discard index are exercised
  without a WebView. That is a boundary fake under §5, not a mocked unit.
- 1.x adaptations from `main`: the Models rail entry is not asserted to be an
  empty placeholder (ACT-05 settles the real dialog route), the legacy curated
  `src/templates.ts` pool is not a product input and is not re-tested, and the
  tab suite does not assume `main`'s `document.ts` name parameter. Imago, OpenCV
  and the OCSR path stay outside these suites and keep their own tests.
- The tab strip's token and layout contract stays with the UI activity; these
  suites cover tab semantics, not pixels.

### Browser UI integration (Playwright)

The committed Playwright suite (ADR 0017) owns browser-level UI integration and
is the repeatable replacement for temporary per-activity browser scripts.

- **Runner and boundary:** Playwright drives the Vite dev server (`pnpm dev`) in
  Chromium, never the packaged Tauri app. `e2e/support/` mocks Tauri IPC
  (dialogs/fs/window/log/opener/sidecar port) and sidecar `/v2/*` HTTP with
  deterministic fixtures; no production-only test branches.
- **Coverage:** file workflow (new/open/save/export and close guard), backstage
  (Welcome/Open/Models/About navigation and recent/template surfaces), Models
  dialog states and recognition states.
- **Recognition and model states (fixtures only):** model missing, downloading,
  verifying, ready, verify-corrupt, recognition success, `below_threshold`,
  failure/503 and offline/timeout. No real model download, network call, sidecar
  process or ONNX inference in the suite.
- **CI vs manual:** Ubuntu CI installs Chromium explicitly and runs
  `pnpm test:e2e` without packaged-app or real-model checks. Packaged-app checks
  (installer, first-run, real sidecar, real model download/verify/repair/
  recognition, uninstall) and one real-model smoke stay manual or gated so
  heavier checks never slow every CI run. Windows and Linux VM validation is
  user-run manual validation with evidence in `docs/harness/manual-checklist.md`;
  GitHub-hosted Windows CI already builds the NSIS installer.
- **Determinism:** use locator conditions and assertion polling, never arbitrary
  sleeps; no test depends on the developer's machine, network or time of day.

---

## 7. Commands

```bash
# Frontend helpers
pnpm test

# Sidecar (the harness sets LD_LIBRARY_PATH for you)
LD_LIBRARY_PATH=$PWD/src-tauri/lib/linux-x86_64 cargo test -p indigo-server

# One sidecar test
LD_LIBRARY_PATH=$PWD/src-tauri/lib/linux-x86_64 \
  cargo test -p indigo-server <test_name>

# Model-gated tests
LD_LIBRARY_PATH=$PWD/src-tauri/lib/linux-x86_64 \
  ORT_DYLIB_PATH=$PWD/.ort/linux-x86_64/libonnxruntime.so \
  CHEMISTRY_MODELS_DIR=$PWD/models \
  cargo test -p indigo-server -- --include-ignored

# Packaging/harness contracts
node --test scripts/lib/*.test.mjs

# Harness logic
node --test .harness/scripts/harness-lib.spec.mjs

# Browser UI integration (Vite dev server + mocked Tauri/sidecar; no real model)
pnpm exec playwright install chromium
pnpm test:e2e
pnpm exec playwright test e2e/smoke.spec.ts
```

Run targeted tests during the activity and the full suite at story close. The
Playwright suite is part of the normal frontend gate in CI; the packaged-app
checks and the real-model smoke stay manual/gated and are not run here.

---

## 8. Flakiness and coverage

- Coverage is a signal, not a target.
- No arbitrary sleeps; use fake timers or await the condition.
- No order-dependent tests.
- A flaky test is a bug: fix it or delete it. Never retry it.
