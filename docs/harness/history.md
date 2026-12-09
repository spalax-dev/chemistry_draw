# History

> Generated from `.harness/history.json`, newest first. Do not edit by hand:
> use `.harness/scripts/history.mjs note`.

## H-0045 — Harness update — CLI-backed JSON storage (develop line): ...

- at: 2026-12-09T20:50:50.029Z
- type: note
- summary: Harness update — CLI-backed JSON storage (develop line): engine moved from scripts/ to .harness/scripts (same gates: Prettier/rustfmt, ESLint/Clippy/ShellCheck, tsc+cargo check, scripts/harness-test.sh, pnpm build, docsgen.sh, docblock baseline), BACKLOG.md and progress/history.md imported via backlog/history CLIs then removed; pending stories renumbered US-04/05/06/12/13/14/15 -> US-001..007 with [line: develop] preserved in value; US-01 close evidence preserved in docs/harness/manual-checklist.md; foundation and development stage kept as approved; ADR docs/planning/adr/0015-harness-cli-backed-storage.md; requested by Jorge on 2026-12-09

## H-0044 — US-09 — Align the product docs and harness references
- a...

- at: 2026-12-09T20:47:39.763Z
- type: note
- summary: US-09 — Align the product docs and harness references
- approved by: Jorge at 2026-12-08T21:44:02.545Z

### US-09 close evidence

- branch: `us-09-docs-alignment`, based on `develop` (`cfa2973`); merged with
  `merge: US-09 docs alignment`.
- activities: ACT-01 workflow cleanup, ACT-02 status blocks, ACT-03 reference
  audit, ACT-04 stale Imago/OpenCV cleanup.
- removed the retired v1 workflow (`activity-policy`, reviewer agent, `phase`
  table) from the product docs and pointed workflow/gates at `docs/harness/`;
  `docs/DEVELOPMENT.md` keeps the product content and points its `Workflow`
  section at `docs/harness/development.md` (the `Logs and diagnostics` anchor is
  preserved).
- deleted `docs/CHECKPOINTS.md`; the 0.x history (C1-C18) lives in
  `docs/history/0x-checkpoints.md` and the harness gates in
  `docs/harness/CHECKPOINTS.md`. All references were redirected.
- ROADMAP/architecture: B1, B2 and B3 marked delivered on the 1.x line; the
  calibrated classifier threshold `0.9999986834981792` is live, parity and old
  package/latency figures are labelled historical/provisional, and E3 is now the
  reference-VM performance gate (US-02/ADR 0013).
- README `Contributing` href and markdown link point at `docs/CONTRIBUTING.md`.
- Imago/OpenCV stale state removed from the manual checklist, testing notes and
  verification/testing docs (payload, health, Linux-only recognition, builder,
  tests); the `/v2/imago/uploads` shim and the synthetic `imago_versions` list
  are kept.
- link audit: 75 relative links in 54 markdown files resolve; no v1 workflow
  command remains outside the historical ADRs and `docs/history/`.
- gates: `--story US-09` green (format, lint, type, structure, docs, test,
  build, docsgen, docblocks).
- branches: `main`, `us-09-docs-alignment` and `develop` all carry
  `US-09: done`; the story was merged into `develop` only.
- approval: Jorge, 2026-12-08T21:44:02.545Z.

### CI maintenance — 2026-12-08

- `main` Code Quality was failing on `cargo audit`: `serde_json 1.0.150` carried
  RUSTSEC-2026-0649/0650/0659. Bumped to `1.0.157` on both lines (`main`
  `719eb98`, `develop` `5737447`).
- The main->develop merge had resolved `quality.yml` to develop's older copy and
  dropped the `pnpm audit` and `cargo audit` steps; both are restored on
  `develop`.
- Verification: `cargo audit` reports 0 vulnerabilities, `pnpm audit`
  (high/critical) passes, and the latest main/develop commits are green on Code
  Quality, ci, release and backlog-sync.

## H-0043 — US-08 — Calibrate the filter/OCSR thresholds with real in...

- at: 2026-12-09T20:47:39.704Z
- type: note
- summary: US-08 — Calibrate the filter/OCSR thresholds with real inputs
- approved by: Jorge at 2026-12-08T03:19:37.731Z

### US-08 close evidence

- branch: `us-08-calibrate-thresholds`, based on `develop` (`cfa2973` after the
  backlog port); merged with `merge: US-08 threshold calibration`.
- activities: ACT-01 policy (ADR 0014 + threshold contract), ACT-02 calibration
  driver + pure selection, ACT-03 OCSR confidence informational, ACT-04 apply
  thresholds + report, ACT-05 docs refresh.
- datasets: classifier `classifier-curated` 4000 rows (Zenodo 13378718, MIT with
  mixed image origins, evaluation-only); hand-drawn 1400 (Zenodo 7617107,
  CC-BY-4.0); printed 1400 (Keylab/OCSR-Benchmarks, CLEF 2012 + JPO, licence
  unverified, evaluation-only). The toolchain is Apache-2.0.
- separation: 418 classifier pilot IDs excluded from 4000 (300 frozen + 118
  historical), 300 per OCSR set; no excluded row carries a score/confidence.
- classifier: threshold `0.9999986834981792` (`structure` iff `score <=
threshold`) selected by max F1 with recall >= 0.95 on 2689 binary rows.
  Before (0.000089): recall 0.6680, precision 0.9934, F1 0.7988. After: recall
  0.9632, precision 0.7491, F1 0.8428. Unconstrained F1 max 0.8957 at 0.4221
  (recall 0.8613) is below the floor.
- OCSR: confidence is informational; `confidence_threshold` stays 0.901 as a
  warning, never rejects. Sample 300/set: hand-drawn p50 0.9635, 12.7% below
  0.901; printed p50 0.9872, 10.2% below. Complete low-confidence decodes
  return 200 with `below_threshold`; incomplete decodes still 422.
- catalog: `src-tauri/sidecar/src/service/ml/model-catalog.json` classifier
  threshold updated; the bundled-catalog test follows it.
- gates: `--story US-08` green (format, lint, type, structure, docs, test,
  build, docsgen, docblocks); calibration tests 21/21; `cargo test -p
indigo-server` 240 passed, 12 ignored.
- branches: `main`, `us-08-calibrate-thresholds` and `develop` all carry
  `US-08: done`; the story was merged into `develop` only.
- approval: Jorge, 2026-12-08T03:19:37.730Z.

## H-0042 — US-02 — Make performance measurable and gated
- approved ...

- at: 2026-12-09T20:47:39.645Z
- type: note
- summary: US-02 — Make performance measurable and gated
- approved by: Jorge at 2026-12-08T01:48:26.175Z

### US-02 close evidence

- branch: `us-02-performance-gate`, based on `develop` (`644c310` after the
  main merge); merged with `merge: US-02 performance baseline and gate`.
- activities: ACT-01 policy (ADR 0013), ACT-02 driver + aggregation, ACT-03 OCSR
  preload, ACT-04 baseline + `--check`, ACT-05 docs refresh. ACT-06 (CI capture)
  was dropped when the canonical machine moved from the CI runner to the
  reference VM; `.github/workflows/perf.yml` was removed from the branch and
  `main`.
- canonical machine: headless Quickemu Debian 13 VM, 2 cores / 4 threads, 2 GB
  RAM, host i5-8365U passed through, kernel `6.12.121+deb13-amd64`. The class
  check pins platform, CPU model, logical CPUs and memory, so the 8-thread /
  16 GB host is a different class.
- authoritative capture `2026-12-08T01-00-47-800Z` (commit `8222a1d`): 28
  metrics, 23 gated, 0 skipped; `check.mjs --run` PASS at 0.0%.
- figures (VM): startup p50 9.82 / p95 42.786 ms; `indigo.all` p50 1.539 /
  p95 11.906 ms; `filter.classify` p50 61.176 / p95 71.104 ms;
  `ocsr.cold.first_request` 4289.338 ms (n=1, not gated);
  `ocsr.warm.recognize` p50 1791.688 / p95 2026.948 ms (gated); peak RSS
  140,083,200 B; installers 187,382,264 B; models 323,990,208 B.
- decisions: ADR 0013 (reference VM, manual pre-release gate, p50/p95,
  cold/warm split, install-time preload); `architecture.md` §6.1 and
  `docs/harness/perf.md` describe the gate; ad-hoc latency claims were replaced
  or labelled historical.
- gates: `--story US-02` green (format, lint, type, structure, docs, test,
  build, docsgen, docblocks); `perf-check` 20/20; `cargo test -p indigo-server`
  239 passed, 12 ignored.
- branches: `main`, `us-02-performance-gate` and `develop` all carry
  `US-02: done`; the story was merged into `develop` only.
- approval: Jorge, 2026-12-08T01:48:26.174Z.

## H-0041 — US-10 — Fix packaging and tooling drift
- approved by: Jo...

- at: 2026-12-09T20:47:39.586Z
- type: note
- summary: US-10 — Fix packaging and tooling drift
- approved by: Jorge at 2026-11-28T15:58:07.546Z

### US-10 close evidence

- branch: `us-10-tooling-drift`, based on `develop` (`ba17335`); merged only after
  approval.
- commits: `6b39de5`, `5c95ed9`, `7779bfd`. Net diff vs `develop`: 17 files,
  +425 / -39.
- toolchain: `.github/actions/setup` and `windows-build` now read Node from
  `node-version-file: .nvmrc` (24.20.0) and pnpm from `packageManager`
  (12.21.0); `quality.yml` follows the same rule and no longer pins a floating
  `24`; `scripts/Dockerfile` keeps Node 24 and installs `pnpm@12.21.0` exactly.
- coverage: `ci.yml` now triggers on `main` and `develop` for both `push` and
  `pull_request`, so the 1.x line gets the build/test suite.
- capability: `dialog:default` and `dialog:allow-message` removed; the set is
  `dialog:allow-open` + `dialog:allow-save` only. Removing `dialog:default`
  matters because it grants `allow-message` implicitly.
- decisions: ADR 0012 (single toolchain source of truth); the capability
  decision is an application of ADR 0010, recorded in `docs/conventions.md` §6
  and `docs/architecture.md`.
- gates: `--story US-10` green (format, lint, type, structure, docs, test,
  build, docsgen, docblocks); the new `scripts/lib/toolchain-alignment.test.mjs`
  is 7/7 and the full contract suite is 131/131.
- pending/manual: the first real `develop` CI run (observable only after the
  push) and the packaged clean-install smoke are recorded as pending in
  `docs/verification.md`.
- branch model: merged into `develop` only. `main` was not touched, pushed or
  merged with this line.
- approval: Jorge, 2026-11-28T15:58:07.544Z.

## H-0040 — US-07 — Adopt Ketcher 3.21 and Indigo 1.49 on 1.x
- appro...

- at: 2026-12-09T20:47:39.526Z
- type: note
- summary: US-07 — Adopt Ketcher 3.21 and Indigo 1.49 on 1.x
- approved by: Jorge at 2026-11-28T15:06:03.284Z

### US-07 close evidence

- branch: `us-07-ketcher-321`, based on `develop` (`634b736`); merged only after
  approval.
- commits: `71eb62f`, `30353ec`, `ab3461c`, `2b0c750`, `91b2c7c`. Net diff vs
  `develop`: 37 files, +1,861 / -603, including the committed
  `vendor/ketcher-react/ketcher-react-3.21.0-multi.tgz` (2,314,592 B).
- dependencies: `ketcher-core` exactly `3.21.0`; `ketcher-react` from the
  committed multi-language tarball; the 3.18 two-hunk patch replaced by
  `patches/ketcher-core@3.21.0.patch` narrowed to `parametrizeUrl`
  (two `remoteStructService` hunks, no ReBond hunk); Node floor `>=24.20.0 <25`
  with `.nvmrc`, `packageManager: pnpm@12.21.0`, the quality workflow and the
  builder Dockerfile raised to Node 24; the develop `overrides` preserved.
- app: Ketcher 3.21 moved `app` out of `editor.options()`. The adapter now
  resolves the Redux store through the React fiber (`applyAppOptionsToStore`,
  `applyKetcherAppOptions`) and `initKetcherServerMode` is the single entry
  point called from `App.handleInit`; the Models dialog keeps copying
  `imago_versions`; the multi-language bundle supplies the language selector
  with no extra `src/` change.
- native: Linux clones the `indigo-1.49.0` tag with a guard; Windows downloads
  1.49.0 and verifies SHA-256
  (`5bd405cc4c2b19521b88e015e7266f1a2914bc7d5ca7b769f1e1c16378871515`).
- decisions: ADR 0011 (3.21.0 adoption, tarball as a sanctioned source build,
  narrowed patch until stable 3.22, Indigo 1.49.0, Node floor); ADR 0005
  superseded in part.
- plan correction: the former ACT-03 (option-store adapter) was merged into
  ACT-02 because 3.21's types reject `app` in `editor.options()`, so the
  dependency bump cannot be green on its own. Same total scope.
- gates: `--story US-07` green (format, lint, type, structure, docs, test,
  build, docsgen, docblocks); 484 Vitest tests; 12 Ketcher/Indigo contract
  tests; `tsc --noEmit` clean.
- runtime: a locally built sidecar reported
  `indigo_version: 1.49.0.0-g92d2821-x86_64-linux-gnu-12.2.0` through `/v2/info`.
- pending/manual: packaged language selector, packaged smoke and the 3.21 GUI
  contracts are recorded as pending in `docs/verification.md`. The repository
  owner confirmed the equivalent flows on `main` and accepted the dev-line
  result without a separate packaged run.
- approval: Jorge, 2026-11-28T15:06:03.284Z.

## H-0039 — US-01 — Bring the backstage and file workflow into 1.x
- ...

- at: 2026-12-09T20:47:39.467Z
- type: note
- summary: US-01 — Bring the backstage and file workflow into 1.x
- approved by: Jorge at 2026-11-22T03:55:32.396Z

### US-01 close evidence

- branch: `us-01-main-update`, based on `develop`; merged only after approval.
- commits: `557d6d2`, `0166525`, `5f61fbb`, `2907610`, `3c47063`, `28e57bf`,
  `cf16f8d`, `4b232cb`. Net diff vs `develop`: +8,096 lines across 72 files.
- baseline: version carriers and release-please manifest reconciled to `0.1.8`;
  the launch stays `1.0.0` and no 0.x release is re-cut.
- workflow: backstage/Welcome, real templates, recent structures, Open vs Import,
  File menu, tabs, close guard and per-tab recovery. One command path for
  Save/New/Export/Models; the real Models dialog is the backstage entry.
- preserved: ONNX classifier + OCSR, `/v2/imago/uploads` compatibility shim,
  model download/verify/repair, `.ket` save/export and the sidecar `/v2`
  contract. ADR 0009 and ADR 0010 record the decisions.
- cleanup: removed the single-document recovery path (`autosaveStore.ts`,
  `shouldOfferRecovery`); `tabStore` is the only snapshot writer/reader.
- gates: full harness green (format, lint, type, structure, docs, test, build,
  docsgen, docblocks); 477 Vitest, 112 contract tests, sidecar cargo suite
  including the model-gated OCSR test.
- packages: `.deb` 29,696,028 B, `.rpm` 29,826,093 B, AppImage 28,023,288 B;
  payload and sidecar `/v2` smoke checked.
- pending/manual: packaged GUI checklist in `docs/harness/verification.md` §10;
  the user verified the app and approved.
- known performance: cold OCSR pair load ~92 s on this machine; recorded in
  US-02 for measurement and a warm-up/session-reuse decision.
- approval: Jorge, 2026-11-22T03:55:32.396Z.

## H-0038 — PLANNING -> DEVELOPMENT
- at: 2026-11-22T00:06:46.820Z
- ...

- at: 2026-12-09T20:47:39.408Z
- type: note
- summary: PLANNING -> DEVELOPMENT
- at: 2026-11-22T00:06:46.820Z
- approved by: Jorge
- planning is closed: it cannot be re-entered.

## H-0037 — 2026-11-21 — Harness migration: two-stage model
- from: v...

- at: 2026-12-09T20:47:39.350Z
- type: note
- summary: 2026-11-21 — Harness migration: two-stage model
- from: v1 (task phases docs → test → implement → review + reviewer agent)
- contract: `AGENTS.md`, the agent roles and `docs/harness/**` replaced by the
  two-stage contract; `.opencode/agent/implementation-reviewer.md` deleted
  because review is the user's.
- engine: `scripts/harness.mjs`, `harness-lib.mjs`, `harness-lib.spec.mjs` and
  `build_harness.mjs` replaced; `.opencode/plugins/harness-guard.js` added in
  the same migration branch.
- foundation: reconstructed from the real code on 2026-11-21 in
  `docs/planning/**` (product), while `docs/harness/**` now covers only the
  harness.
- ADR: `docs/planning/adr/0001-adopt-two-stage-harness.md`.
- tracking: `BACKLOG.md`, `.harness/state.json`, `docs/planning/**`,
  `docs/harness/**`, agents and plugin are tracked; `activities.json`, the
  schedule, claims, approvals, `current.md` and generated docs are ignored.
- status: stage `planning`; `--start-dev` has not been run.
- approved by: pending user approval of the reconstructed foundation and the
  planning → development transition.

## H-0036 — 2026-11-21 — Build layout: generated artifacts under buil...

- at: 2026-12-09T20:47:39.289Z
- type: note
- summary: 2026-11-21 — Build layout: generated artifacts under build/
Consolidate the project's generated artifacts under one ignored root.

- `build/packages` (deb/rpm/AppImage), `build/appimage` (AppImage extraction),
  `build/verify` (deb/rpm payload checks), `build/libs` (native workspace) and
  `build/benchmarks` (model-parity raw output) replace `dist-packages`,
  root `squashfs-root`, `build-libs` and `target/benchmarks`.
- `.gitignore`, `.prettierignore`, ESLint and the docs now ignore/document
  `build/`; `target/` and `dist/` stay tool-owned (full move is E4).
- Developed on a branch from `main` and merged there (`a73a57c`, on top of the
  kept 0.1.8 release), then ported to `develop` preserving the NuGet/ONNX and
  OCSR work (`838bdef` + the benchmark path follow-up).
- Added `docs/assets/backstage.png` and `docs/assets/editor-tabs.png` to the
  **main-only** README (the backstage/two-tab UI exists on main, not develop).
- Verified: harness green (144 Node, 296 Vitest, 246 sidecar); `task packages`
  wrote `build/packages` with no models and the Indigo + ONNX chain.
- No version bump/tag/release from develop; the 0.1.8 release was kept per the
  user's instruction and the complete release remains gated on Phase E.

## H-0035 — 2026-11-19 — Roadmap: complete-release backlog (Phase E)
...

- at: 2026-12-09T20:47:39.231Z
- type: note
- summary: 2026-11-19 — Roadmap: complete-release backlog (Phase E)
- Added Phase E: E1 Ketcher/Indigo latest stable (breaking), E2 `main`
  backstage, E3 performance tests, E4 `main` folder/code refactor + UI fixes,
  E5 Windows/Linux VM validation + Playwright integration tests, E6 rebranding
  (breaking), E7 logs/feedback.
- Release gate: no version bump, tag or release until Phase D and E1-E7 are
  complete; the rebuilt 0.1.7 packages are internal verification artifacts.
- Breaking-change notes: the historical Imago removal is recorded as breaking;
  E1, E2 (if the workflow changes) and E6 use `feat!`/`fix!`/`BREAKING CHANGE:`
  per `docs/commit-policy.md`; `CHANGELOG.md` stays release-please-owned.
- Branch note: `main` carries the backstage/file-workflow line (16 commits) and
  `develop` the ML/B3/parity line (24); `develop` is the integration branch and
  the `main` changes are dragged in at E2/E4.

## H-0034 — 2026-11-19 — Activity 17: onnx-runtime-nuget-source
The p...

- at: 2026-12-09T20:47:39.173Z
- type: note
- summary: 2026-11-19 — Activity 17: onnx-runtime-nuget-source
The pinned ONNX Runtime 1.31.0 GitHub release assets became unavailable (404)
and the `chemistry-builder` image had been pruned. Repin the fetch to the
official `Microsoft.ML.OnnxRuntime` 1.31.0 NuGet package.

- The NuGet Linux `runtimes/linux-x64/native/libonnxruntime.so` is byte-identical
  to the previously shipped runtime (SHA-256 `469849…2e334e`, 29,345,384 B);
  the Windows DLL is 17,253,176 B (SHA-256 `0c42…51cf4c`); nupkg SHA-256
  `7e35…c5e3b`.
- `build-libs.sh`, `fetch-onnxruntime.sh` and `fetch-windows-libs.ps1` now
  download the nupkg, verify the package and extracted member hashes, and
  recreate the `.so.1`/`.so` chain. The packaging contract test is hardened so
  removing any one checksum/member/DLL check fails it (7+ mutations RED).
- Rebuilt 0.1.7 internal packages: deb 29,677,854; rpm 29,818,736; AppImage
  28,019,192. No models; Indigo + the ONNX chain; the packaged sidecar answers
  the pathological OCSR row with 422 in 3.355 s.
- Harness green: Node 144, Vitest 296, sidecar 246. The Windows PowerShell path
  is CI-only (no pwsh locally).

## H-0033 — 2026-11-18/19 — Activity 16: ocsr-incomplete-tail
Bound t...

- at: 2026-12-09T20:47:39.116Z
- type: note
- summary: 2026-11-18/19 — Activity 16: ocsr-incomplete-tail
Bound the OCSR incomplete decode tail found by the Phase D parity pilot.

- The pathological row `hdm::CDK_Depict_5_82` emitted a `C=` cycle to
  `max_len=302` and took 37,270.7 ms; it now stops via a measured periodic-tail
  guard after 16 cycles (33 ids / 32 steps) in 2,186.2 ms, still 422/incomplete.
- `RepetitionGuard`: one-token runs stop after 32 repeats (alkane tier),
  two-token cycles after 16; 3/4-token cycles stay unguarded. The pilot's
  longest legitimate tails are 8 one-token and 6 two-token (4x/2.67x margin).
- The pilot300 is unchanged: canonical 211/290, exact 122/300, valid 299/1,
  0 per-image differences; the same 9 raw disagreements. `max_len`, the model,
  thresholds, vocabulary and the 422 contract are untouched; raising `R`/`R1`
  or `K=0` is the rollback.
- Tests: 8 fake-decoder cases; sidecar 246, Vitest 296, Node 143; harness green.
- Report: `docs/benchmarks/ocsr-tail-fix.md`; C16; Phase D still open.

## H-0032 — 2026-11-17/18 — Activity 15: phase-d-model-parity
Phase D...

- at: 2026-12-09T20:47:39.057Z
- type: note
- summary: 2026-11-17/18 — Activity 15: phase-d-model-parity
Phase D parity pilot against the DECIMER ONNX toolchain benchmark.

- Ran the frozen pilot300 through the release sidecar for both shipped models;
  the ONNX artifacts are byte-identical to the toolchain selections (classifier
  `d5f5506…`, encoder `996727a2…`, decoder `cfff9788…`; toolchain `c2265a6`).
- Classifier FP16: 166/228 = 0.7281 (TP 87/FN 62/FP 0/TN 79), 72 reactions
  reported separately, 300/300 per-image agreement with both the FP16 and FP32
  eval predictions restricted to the same IDs. Gate ≥ 0.7231 PASS.
- Hand-drawn OCSR FP32: 211/290 canonical = 0.7276 vs 0.7192 reference, exact
  122/300 vs 121, valid 299/1. Gate ≥ 0.7092 PASS. Nine raw disagreements
  (3 canonical-equivalent, 3 canonical mismatch, 2 unparseable, 1 incomplete),
  stable across runs; the likely cause is the Pillow-vs-`image` resampler.
- The historical `classifier.fp32.pilot300.json` is stale (0/300 ID overlap;
  8/300 category+filename) and was not used; the reference is derived from
  `classifier.e4-fp16.eval1000.json` filtered to the frozen pilot IDs.
- Release latency: classifier p50/p95 124.4/425.9 ms vs the toolchain
  49.2/206.5 in-process; the gap is preprocessing/transport (2.5x/2.1x) and is
  a Phase D performance finding. OCSR 1681.7/3557.0 ms; the one incomplete
  decode took 37.3 s, the top Phase D performance finding.
- Thresholds retained: classifier `0.000089`, OCSR `0.901`; no per-image tuning.
- Tracking: harness, comparator, report and docs committed; the 166 MB dataset,
  raw predictions and converted images stay in the toolchain/`target/`.
- Tests: 51 parity (143 Node), 296 Vitest, 238 sidecar; harness green.
- Review: one round plus fixes; final PASS.

## H-0031 — 2026-11-15 — Activity 14: model-setup-polish
Packaged fir...

- at: 2026-12-09T20:47:39.000Z
- type: note
- summary: 2026-11-15 — Activity 14: model-setup-polish
Packaged first-run feedback: hide the Models control once the models work, and
drop the redundant licenses/source block.

- The Models control is conditional: hidden only on a healthy ready install
  (ready, download idle/ready, no update, no repair, no attention); visible for
  unknown/not-ready, update, repair, and downloading/verifying/cancelled/failed
  runs, so Cancel/Resume/Retry stay reachable.
- A model-unavailable recognition failure (`Recognition models are not
available.`) forces the control visible (attention override) because a
  same-size corrupt artifact keeps `ready: true`; the dialog shows a Verify note.
  Attention clears only on an `ok: true` Verify, an already-healthy 200 action
  response, or a completed run observed healthy by a status read; a new failure
  invalidates an earlier proof.
- Reopening the dialog keeps the last verify report, so Verify fails -> Later ->
  reopen still shows Repair; only a download-style action or a new Verify
  replaces it.
- The dialog no longer renders the Hugging Face URL or the duplicated
  MIT/CC-BY-4.0 copy; attribution stays in `NOTICE`/docs. Families, sizes,
  progress, actions and the privacy note remain.
- Docs: conditional-control contract and visibility table, sanctioned
  `.Ketcher-root img[alt="Models"]` display-only DOM exception (fail open),
  Later-vs-restart detection limits, hashing scope, C13, README, ROADMAP.
- Tests: 296 Vitest (modelSetup 123, recognizeErrors 44), 238 sidecar; tsc,
  ESLint, Prettier, build, rustfmt, Clippy, ShellCheck green.
- Browser evidence (temporary dummy-catalog Playwright, not committed): ready
  hides the control; corrupt -> Verify -> Repair -> Later -> reopen still
  Repair; 500 repair keeps the control; repair completion hides it; accepted
  202 is not proof; close-during-repair then a new failure keeps it visible.
- Review: four rounds; final PASS.

## H-0030 — 2026-11-15 — Activity 13: phase-b3-clean-install
B3 clean...

- at: 2026-12-09T20:47:38.942Z
- type: note
- summary: 2026-11-15 — Activity 13: phase-b3-clean-install
B3 clean-install validation; the packaged app and sidecar work without bundled
models.

- Windows CI smoke now starts the sidecar with an empty `CHEMISTRY_MODELS_DIR`,
  asserts `/v2/models` 200 (ready/manifest false, installed 0, total
  323,987,190, idle) and `/v2/info` `imago_versions: []`, and keeps the
  compatibility upload checks; the clean-install contract test is 16/16. The
  PowerShell/NSIS run is exercised by Windows CI.
- Rebuilt 0.1.7 packages: deb 29,676,964; rpm 29,801,134; AppImage 28,011,000.
  No `.onnx`, `models/` or `manifest.json`; Indigo + one real
  `libonnxruntime.so.1.31.0` with symlinks.
- Packaged AppImage sidecar, empty root: `/v2/models` 200 false/false/0/323,987,190/
  idle, `/v2/info` []; real HF download 323,987,190 B -> ready, schema-1
  manifest, verify ok, filter/OCSR 200 with caffeine, info `["local-ocsr"]`, no
  `.part`.
- Clean-root UI: temporary Playwright dummy-catalog flow covers auto-open,
  Later/reopen, download/ready, Verify, capability enable without remount and
  no native alerts; the packaged GUI first-run flow passed on the user's
  machine.
- Docs: clean-install steps, measured sizes, C14 checked, ROADMAP B3 complete.
- Minor review fixes: make-appimage in the contract test, `.manifest.json` in
  the absence greps, Windows `imago_versions` presence, C14/roadmap bookkeeping.
- Gates: harness green, 271 Vitest, 238 sidecar, clean-install 16/16.

## H-0029 — 2026-11-14 — Activity 12: phase-b3-setup-ui
B3 setup UI: ...

- at: 2026-12-09T20:47:38.884Z
- type: note
- summary: 2026-11-14 — Activity 12: phase-b3-setup-ui
B3 setup UI: a clean install can now download the recognition models from the
app itself.

- Ketcher's custom toolbar gains a **Models** entry (`chemistry-draw:models`,
  masked glyph); the in-app `ModelSetupDialog` auto-opens once when `/v2/models`
  is not ready and can be reopened from Models. **Later** closes it and the app
  stays usable.
- The dialog shows both model families, MIT/CC-BY-4.0 provenance, per-model and
  total sizes (323,987,190 B), installed bytes and download state; Download is
  opt-in; Resume/Retry/Repair/Update/Verify labels follow `setupView`; Cancel is
  available only while downloading; errors stay in a `role="alert"` region.
- Polls `/v2/models` while downloading/verifying; verifies and repairs; the
  shared `Dialog` now caps to `calc(100vh - 48px)`, scrolls the body and keeps
  the action row visible at 1280x800 and 900x600.
- Capability gating: `/v2/info` is `[]` until ready; after success the app
  applies the advertised `imago_versions` through `src/ketcherOptions.ts`
  (narrow, hardened React-store adapter; `editor.options` alone does not update
  the toolbar store), enabling Recognize without remounting or losing the
  canvas/undo. `local-ocsr` is not hardcoded.
- Helpers `src/modelSetup.ts` (formatBytes/progressPercent/parseModelsStatus/
  setupView + fake-fetch HTTP adapters) are covered by 103 Vitest tests; the
  adapter by 12. A temporary local Playwright flow with a dummy catalog and
  loopback server covers auto-open, Later/reopen, Download/ready, Verify,
  Verify-fail -> Repair -> ready, sizes, and the dialog at both viewport sizes;
  docs/testing/C13 describe it honestly as a temporary flow, not a committed
  suite. Canvas/undo is automated; selection retention is manual.
- Review fixed the stale Repair state, dialog overflow, overclaimed e2e docs,
  adapter hardening, parser/adapter tests and minor copy/autofocus/style issues.
- Gates: 271 Vitest, 238 sidecar, harness green, tsc/lint/format/build/
  ShellCheck clean; C13 checked. Clean-install validation remains.

## H-0028 — 2026-11-13 — Activity 11: phase-b3-model-download
B3 back...

- at: 2026-12-09T20:47:38.825Z
- type: note
- summary: 2026-11-13 — Activity 11: phase-b3-model-download
B3 backend: a clean install can download the model weights on demand instead of
requiring a manually populated `models/`.

- Bundled `model-catalog.json` pins the classifier (8,162,917 B, MIT) and the
  OCSR encoder/decoder/vocab (208,801,677 + 107,017,280 + 5,316 B, CC-BY-4.0)
  with Hugging Face URLs, SHA-256, roles, contracts and a catalog version;
  total 323,987,190 B. No weights are bundled or committed.
- `reqwest`/rustls downloader: opt-in, streams to `.part`, Range resume,
  SHA-256/size verification, atomic install, disk preflight, offline errors,
  cancel/retry, repair and forward update; the generated schema-1 manifest is
  written last and the previous one survives a failed run.
- `GET /v2/models` status, `POST /v2/models/download|cancel|verify` with the
  documented 200/202/409 semantics; `/v2/info` advertises `local-ocsr` only when
  a usable manifest and all four artifacts are present; `/v2/health` follows the
  same presence rule.
- Release host passes and creates `<app_data>/models` as
  `CHEMISTRY_MODELS_DIR`; an explicit env value wins; debug keeps the repo
  models.
- Real HF smoke: 323,987,190 B downloaded in ~89 s, all four SHA-256 values and
  the generated manifest verified, filter/OCSR returned 200 with caffeine,
  cancel kept a 23.7 MB `.part` and resume finished ready. Temp roots stayed
  outside the repo.
- Review found that a corrupt artifact with a valid manifest was not repaired
  (download no-op); the fix re-hashes installed artifacts on explicit download,
  requires a usable schema-1 manifest for readiness/info, adds 11 regression
  tests and fixes the docs/catalog overflow.
- Tests: 31 model-delivery, 238 sidecar with ignored, 156 Vitest; harness green;
  C12 checked. First-run setup UI and clean-install validation remain.

## H-0027 — 2026-11-13 — Activity 10: in-app-recognition-error-dialog...

- at: 2026-12-09T20:47:38.767Z
- type: note
- summary: 2026-11-13 — Activity 10: in-app-recognition-error-dialog
- Symptom: a Recognize failure (e.g. "No chemical structure was detected...")
  appeared as a native OS alert via `message()`/`alert`.
- Fix: `handleError` now calls `describeError` and the existing Ketcher-styled
  `ErrorDialog` (`showError(message, title)`), with a `Structure problem` title
  for recognition failures and `Error` for other errors; no native
  `message()`/`alert()` remains in `App.tsx`.
- Extracted `src/recognizeErrors.ts` (`SIMPLE_ERRORS`, `GENERIC_FAILURE`,
  `unwrapError`, `friendly`, `describeError`, `errorMessage`) with 39 Vitest
  tests; document errors use the plain `errorMessage`, keeping the recognition
  mapping out of save/open/export messages.
- Playwright: the no-molecule case shows the in-app `[role="dialog"]` titled
  `Structure problem` with the friendly copy and Close; `NATIVE_DIALOGS: []`,
  no raw JSON.
- Docs updated (architecture, conventions, testing, verification, CHECKPOINTS).
- Gates: harness green, Vitest 156/156, sidecar 207/207, tsc/lint/build clean.

## H-0026 — 2026-11-13 — Activity 10: ketcher-rebond-guard
- Symptom:...

- at: 2026-12-09T20:47:38.710Z
- type: note
- summary: 2026-11-13 — Activity 10: ketcher-rebond-guard
- Symptom: the renderer flooded `TypeError: undefined is not an object
(restruct.molecule.halfBonds.get(bond.hb1).p)` every frame after a
  struct/render desync (invalid-valence edit, undo of a deletion).
- Cause: Ketcher 3.18 `ReBond.getSelectionPoints` dereferences both half-bonds
  without checking; upstream fixed it in epam/ketcher#11165.
- Fix: extended `patches/ketcher-core@3.18.0.patch` (cumulative with the
  `parametrizeUrl` hunks) for `rebond.js` and `rebond.modern.js`:
  `getSelectionPoints` returns `[]` on a missing half-bond,
  `getSelectionContour` returns null, and the plate/drawHover callers no-op.
  `pnpm install` re-applied with the new patch hash; build uses the modern file.
- Not ported (outside this crash path): upstream's `setDoubleBondShift`,
  `stereoUpBondGetCoordinates` and `show` guards.
- `src/ketcherPatch.test.ts` guards the hunks and the installed dist (116 tests).

## H-0025 — 2026-11-13 — Activity 9: host-fontconfig-libs
- The sidec...

- at: 2026-12-09T20:47:38.652Z
- type: note
- summary: 2026-11-13 — Activity 9: host-fontconfig-libs
- The sidecar logged ~45 `Fontconfig warning` lines per PNG render: the builder
  bundled Debian 12's libfontconfig 2.14, which cannot parse Fedora 45's newer
  /etc/fonts config.
- Fix: stop bundling platform font/PNG libs (`libfontconfig*`, `libfreetype*`,
  `libexpat*`, `libpng*`, `libbrotli*`) in build-libs.sh, the Taskfile libs
  copy and bundle-libs.sh, and drop the already-copied files.
- Verified with the real sidecar: render PNG against host libs -> 0 warnings,
  same output; `ldd` resolves them from the distro. 113 frontend tests.
- Follow-ups noted: strengthen the skip-list test against over-broad patterns;
  `libstdc++` is still shipped by the Arch PKGBUILD (pre-existing).

## H-0024 — 2026-11-13 — Activity 8: fs-scope-autosave
- Autosave fai...

- at: 2026-12-09T20:47:38.593Z
- type: note
- summary: 2026-11-13 — Activity 8: fs-scope-autosave
- Autosave failed with `forbidden path: .../dev.spalax.ChemistryDraw/recovery:
... allow-mkdir` because `fs:scope` only had `"**"`, a relative pattern that
  cannot match absolute paths.
- Scope is now `$APPDATA/**` (appDataDir/recovery) and `$HOME/**` (documents
  restored without a dialog grant); dialog-picked files keep their runtime
  per-path grant from the dialog plugin. No Rust changes.
- `src/capabilities.test.ts` guards the scope entries and the fs command list
  (109 frontend tests). Docs describe the scope model and the two manual checks.
- GUI verification pending: no WARN while editing, and Restore -> Save.

## H-0023 — 2026-11-13 — Activity 7: hatch-background-image-url
- The...

- at: 2026-12-09T20:47:38.535Z
- type: note
- summary: 2026-11-13 — Activity 7: hatch-background-image-url
- The hatch never painted: `Dialog` assigned the bare data URI to
  `backgroundImage`, but CSS needs `url("…")`, so the declaration was invalid
  and silently dropped (flat 20 % wash, no console error).
- Fix: the token stays the raw data URI and the overlay builds
  `url("${tokens.dialog.backdropPattern}")`. Confirmed in headless Chromium:
  bare = 1 colour in a strip, wrapped = 2 colours (hatch at 10 px pitch).
- Tests guard both directions (no bare assignment, token not pre-wrapped,
  repeat/size wired); docs record the raw-token/CSS-function rule.
- 105 frontend tests, harness green.

## H-0022 — 2026-11-13 — Activity 6: dialog-hatch-pattern
- Ketcher's...

- at: 2026-12-09T20:47:38.476Z
- type: note
- summary: 2026-11-13 — Activity 6: dialog-hatch-pattern
- Ketcher's native overlay is not a flat wash: `.Modal-module_modalOverlay`
  paints a 10x10 repeating SVG tile of diagonals (`#555`, width 2, opacity .02)
  over `rgba(94,94,94,.2)`. The `background:none\9` beside it is an IE9 hack.
- The exact 211-byte data URI now lives in `tokens.dialog.backdropPattern`
  (plus `backdropRepeat: repeat`, `backdropSize: 10px 10px`) and the shared
  `Dialog` overlay applies it; the colour still fades 0.01 -> 0.2 over 0.3 s
  while the image stays static.
- Verified byte-for-byte against the Ketcher CSS and rasterised: 10 px pitch,
  ~2 % stroke, no seam when tiled.
- Docs: conventions/verification/testing describe the hatch; the former "flat
  overlay" divergence is gone. 102 frontend tests.

## H-0021 — 2026-11-13 — Activity 5: native-modal-backdrop
- Ketcher'...

- at: 2026-12-09T20:47:38.417Z
- type: note
- summary: 2026-11-13 — Activity 5: native-modal-backdrop
- Ketcher's native modal overlay is `rgba(94,94,94,0.2)` with `background-color .3s`
  (`.Modal-module_modalOverlay` / `_animate` / `_hide`), and its panel is white
  with an 8 px radius, no border and no shadow (`.Dialog-module_dialog`).
- Tokens now carry `color.overlay` (0.2), `color.overlayHidden` (0.01) and
  `dialog.{radius,border,shadow,transition}`; `Dialog` fades the backdrop in on
  first paint (rAF, cleaned up) and builds the panel from those tokens.
- Every in-app dialog inherits it; per-dialog overrides are forbidden.
- Documented divergences: no panel transform/opacity entrance, flat overlay
  (Ketcher adds a 2 % hatch) and `position: fixed` above the app instead of
  `absolute`/`z-index: 40` inside the editor.
- Review: REQUEST_CHANGES (two overstated doc claims, missing pre-fade
  assertion) → fix → PASS. 98 frontend tests.

## H-0020 — 2026-11-13 — Activity 4: hide-native-save-as
- Hid Ketche...

- at: 2026-12-09T20:47:38.358Z
- type: note
- summary: 2026-11-13 — Activity 4: hide-native-save-as
- Hid Ketcher's native "Save As…" entry with `buttons={{ save: { hidden: true } }}`
  (`src/ui/editorButtons.ts`, `as ButtonsConfig` because Ketcher's `ButtonName`
  union omits `save` while `isHidden`/`FileControls` read it at runtime).
- `recognize` stays hidden; no CSS or DOM hiding, no Ketcher edits.
- Consequences documented: Export is the only format route; the native save
  dialog and its image-save entry are unreachable; remaining library saves still
  use the `file-saver` alias; `Ctrl/Cmd+S` remains intercepted.
- Review: REQUEST_CHANGES (a stale manual step still used the native image
  save) → fix → PASS. 93 frontend tests.

## H-0019 — 2026-11-13 — Activity 3: toolbar-icon-native-style
- The ...

- at: 2026-12-09T20:47:38.301Z
- type: note
- summary: 2026-11-13 — Activity 3: toolbar-icon-native-style
- The user rejected the first icons: bigger than Ketcher's and filled. Measured
  the native ink boxes (save 4.5-19.4, open 4.0-19.8 x 5.0-18.9 → ~15x15 in a
  24 viewBox) versus ours (17-20 units, solid fills).
- Final design: transparent `imageLink` + CSS mask painted with
  `background-color: currentColor`, keyed by `img[alt="Save"|"New"|"Export"]`
  scoped to `.Ketcher-root`, so the button's colour drives default #333333,
  hover #167782 and the active state exactly like native icons.
- Glyphs redrawn as outlines (`fill=none`, 1.5-unit stroke, round caps) inside a
  15x15 live area; measured ink 4.5-19.5 for all three, matching native weight.
- Review rounds: REQUEST_CHANGES (solid fills/oversize, literal `black`, loose
  live-area guard, docs wording) → fixes → PASS. 10 icon tests.

## H-0018 — 2026-11-12 — Activity 2: ketcher-toolbar-integration
- Re...

- at: 2026-12-09T20:47:38.242Z
- type: note
- summary: 2026-11-12 — Activity 2: ketcher-toolbar-integration
- Removed the temporary bottom-left dock. Save, New and Export are now
  `customButtons` entries in Ketcher's top toolbar; clicks arrive as
  `CUSTOM_BUTTON_PRESSED` custom actions on `ketcher.eventBus`.
- Kept Ketcher's native **Save As…** (its dialog defaults to Molfile) as the
  click-only route to other formats. `.ket` defaulting comes from the app Save.
- The pre-existing Vite alias `file-saver` → `src/fileSaver.ts` now routes every
  native save: `.ket` → document save (path or Save As), other extensions →
  export save, no Tauri/handler → download. Pure `src/saveRoute.ts`, 19 tests.
- Shortcuts are captured on `window` (capture phase) and consume the event
  before the dialog/busy early return, so Ketcher's `Mod+S` dialog cannot open
  even while a save is in flight.
- Review: first round REQUEST_CHANGES (shortcut ordering, wrong hotkey evidence
  in docs, four inaccurate doc rows, a stray `src-tauri/untitled.ket`), fix task
  `f`, re-review PASS; C9 ticked.
- Gates: 79 frontend tests, 87 sidecar tests, typecheck, ESLint, Prettier,
  rustfmt, Clippy, ShellCheck and the full harness green.
- Still needs a GUI run: toolbar rendering/icons, live custom actions, shortcut
  behaviour against Ketcher's handlers, Tauri dialogs and the manual checklists.

## H-0017 — 2026-11-12 — Activity 1: ket-document-autosave
Worktree `...

- at: 2026-12-09T20:47:38.181Z
- type: note
- summary: 2026-11-12 — Activity 1: ket-document-autosave
Worktree `../chemistry-draw-backstage-menu`, branch `feat/file-workflow`, based on
`main` (Imago era, `c18046c`). Six tasks: docs → test → implement → implement →
fix → review, with one review round that returned REQUEST_CHANGES and a clean
re-review.

- **Policy:** `.ket` is the only save format. Save / Save As write `.ket`;
  Export is the only route to Molfile V2000/V3000, SMILES, InChI, SVG and PNG
  (`generateImage(ket, { outputFormat })`; `exportImage` is deliberately unused
  because it downloads directly and only renders SVG in 3.18) and never changes
  `path` or `format`.
- **Document model:** one document per window (`{ path, format: "ket", dirty }`),
  title `<name|Untitled>` + `*`, dirty driven by `ketcher.changeEvent`.
- **Autosave:** `.ket` + `{path, savedAt, dirty}` metadata in
  `<appDataDir>/recovery/`, 2 s debounce + 30 s interval, only while dirty, never
  the user's file; a write generation counter stops an in-flight write from
  recreating a cleared snapshot.
- **Recovery:** on launch, a snapshot newer than the original's mtime offers
  Restore/Discard in-app; Restore re-attaches the path and stays dirty.
  Missing/unreadable originals still offer recovery, with copy naming a vanished
  file.
- **Close guard:** `onCloseRequested` + Save/Discard/Cancel; New and Open reuse
  the same prompt, so a dirty document is never replaced silently.
- **UI:** all new dialogs are in-app components on Ketcher tokens (`Dialog`,
  `Button`, overlay `rgba(94,94,94,0.8)`), with `role="dialog"`, `aria-modal`,
  focus trap and Escape (recovery = Discard, close = Cancel). No native dialogs
  in new code.
- **Environment:** `task libs` rebuilt the shared `chemistry-builder` image from
  main's Dockerfile (Imago + OpenCV) and the sidecar binaries were built with
  the target-triple names Tauri expects before Clippy.
- **Tests:** 60 frontend tests (37 document, 23 autosave), 87 sidecar tests;
  typecheck, ESLint, Prettier, rustfmt, Clippy and ShellCheck clean; full harness
  green.

## H-0016 — Activity 9 — phase-b2-recognize-e2e (feat, complete 2026-...

- at: 2026-12-09T20:47:38.123Z
- type: note
- summary: Activity 9 — phase-b2-recognize-e2e (feat, complete 2026-11-13)
Recognize Molecule end to end: filter → OCSR → SMILES → molfile through the
Ketcher-compatible job protocol, with the UI re-enabled.

- Backend: `POST /v2/imago/uploads` accepts a raw image and returns an
  `upload_id`; `GET /v2/imago/uploads/{id}` reports PENDING/SUCCESS
  (`metadata.mol_str`)/FAILURE; unknown ids 404. The in-memory job store has a
  600 s TTL, timeout FAILURE and production purge on both handlers; the worker
  runs in `spawn_blocking`.
- Pipeline: classifier is a hard gate (no molecule → clear FAILURE), OCSR uses
  the manifest confidence threshold 0.901 and rejects incomplete decoding, and
  Indigo converts the SMILES to a V2000 molfile.
- `/v2/info` advertises the synthetic `imago_versions: ["local-ocsr"]` capability
  so Ketcher enables Recognize; `/v2/health` stays free of Imago backend fields.
  The old `imago_absent` route contract was replaced by the compatibility-route
  contract (sidecar tests and the Windows CI smoke updated).
- UI: Recognize enabled; friendly failure dialogs for no molecule, low
  confidence/incomplete, model unavailable, conversion, unsupported image and
  timeout; unknown JSON never shown raw; plain-text 413/SyntaxError mapped.
- Manual-testing fixes: the "Imago version" selector is hidden with an app-level
  CSS override (no Ketcher patch); the recognized preview cache is keyed by the
  molfile title, so the app now assigns each current result a unique title and
  ignores stale recognition results via a struct-service wrapper. Playwright
  proved caffeine → aspirin updates the preview and Add to Canvas inserts
  aspirin; caffeine → Chinese character clears the preview with friendly copy.
- Tests: 207 sidecar tests with `--include-ignored` (job store/TTL/purge,
  upload/poll/404, missing model, filter rejection, timeout, caffeine molfile,
  non-structure); 75 Node tests; harness green.
- Review: two REQUEST_CHANGES rounds (test/doc evidence, job-store pruning,
  stale docs, then the UI issues) followed by PASS after the user's manual check.

---

## H-0015 — Activity 8 — phase-b2-ocsr-inference (feat, complete 2026...

- at: 2026-12-09T20:47:38.066Z
- type: note
- summary: Activity 8 — phase-b2-ocsr-inference (feat, complete 2026-11-12)
Phase B2 OCSR inference: image → SMILES with the DECIMER hand-drawn FP32 model.

- Model choice: one model, no router — `ocsr-handdrawn-fp32`
  (`ocsr-handdrawn@zenodo:10781330`, CC-BY-4.0). Hand-drawn 0.7300 canonical;
  printed 0.694 vs 0.704 for the printed model, so it is the better single-model
  compromise for a drawing app.
- Local artifacts under gitignored `models/ocsr-handdrawn-fp32/`: encoder
  208,801,677 B (`996727…3f52`), decoder_step 107,017,280 B (`cfff97…8197`),
  vocab 5,316 B (`62c84d…c7dd`). The manifest records all three checksums and
  the exact contract; the hand-drawn export bakes the auxiliary inputs, so
  `zero_inputs` is empty (the printed export exposes them).
- Implemented the DECIMER `decimer_ocsr` preprocessing (alpha-on-white,
  NumPy-`linspace` contrast stretch, BGR-grey quirk, contrast 1.8, resize rules,
  empty-border crop, central square, brightness 1.6, 512 LANCZOS, ImageNet
  normalization), the vocab/digit remap, the encoder + decoder_step sessions and
  the greedy decoder (start 13, end 14, max 302, last-row argmax, softmaxed
  output, mean token confidence, incomplete detection).
- `POST /v2/ocsr/recognize`: raw PNG/JPEG/WebP, 10 MiB, 200 with
  `smiles`/`confidence`/`incomplete`/`model`, 400/413/422/503; lazy OCSR
  sessions so startup, health and the classifier do not load the ~316 MB pair.
- Real result: caffeine.png → `CN1C=NC2=C1C(=O)N(C)C(=O)N2C`, confidence
  0.9957286571634227, incomplete false.
- Review: first REQUEST_CHANGES on test/doc evidence (non-empty-SMILES assert,
  missing shape/LUT/confidence/incomplete tests, docs drift); fix task pinned
  the exact SMILES, added the comparator matrix, NumPy-parity LUT, invalid-model
  503 tests, vocab/manifest consistency, extreme-aspect guard and docs fixes;
  re-review PASS.
- Docs: architecture contract, testing strategy, verification curls,
  CHECKPOINTS C8, ROADMAP B2, NOTICE (CC-BY-4.0).
- Gates: 166 default / 176 with `--include-ignored`, 75 Node tests, policy 32/32,
  harness green, fmt/Clippy/ShellCheck clean.
- Next: filter-gated pipeline + Ketcher `imago/uploads` adapter + Recognize UI.

---

## H-0014 — Activity 7 — ship-onnx-runtime (chore, complete 2026-11-1...

- at: 2026-12-09T20:47:38.010Z
- type: note
- summary: Activity 7 — ship-onnx-runtime (chore, complete 2026-11-12)
Ship the native ONNX Runtime that the `ort` binding loads dynamically, so
packaged apps can run the classifier instead of returning 503.

- Pinned ONNX Runtime 1.31.0 with SHA-256 checks: Linux
  `onnxruntime-linux-x64-1.31.0.tgz` (`cc5c72…3a57`) and Windows
  `onnxruntime-win-x64-1.31.0.zip` (`3958d8…2195`).
- `scripts/build-libs.sh` downloads/verifies/extracts the Linux runtime into
  the builder output; `scripts/fetch-windows-libs.ps1` extracts only
  `onnxruntime.dll` via entry-level `ZipFile`.
- Packaging copies the builder libs with `cp -a` to preserve the
  `.so -> .so.1 -> .so.1.31.0` chain. Tauri dereferences resources, so
  `scripts/repack-native-payload.sh` restores the chain in deb/rpm after the
  bundle build; the AppImage chain was already correct.
- The Tauri host resolves `ORT_DYLIB_PATH`: debug prefers `.ort/<platform>`,
  then the bundled `lib/<platform>`; release uses the bundled runtime. Missing
  runtime still yields the actionable 503. No link-time ORT dependency.
- Contract tests pin the URLs, hashes, extraction paths, `cp -a`, repack
  invocations and the `sha256sum -c -` verification (the test fails if the
  command is removed). The builder tag was rebuilt from this worktree after a
  stale image from another worktree was found.
- Payloads: one real `libonnxruntime.so.1.31.0` + two symlinks, no models,
  Imago, OpenCV, `libstdc++` or `libgcc_s`. Packaged AppImage sidecar classify
  returns 200 for caffeine with the repo models and no `ORT_DYLIB_PATH`.
- Sizes: deb 30,851,320 (+11,021,978); rpm 30,983,791 (+11,153,993);
  AppImage 27,515,384 (+10,559,488); recorded in ROADMAP.
- Review: first REQUEST_CHANGES (stale builder tag, repack untested); fix task
  rebuilt the tag, added repack/path/CI tests, removed `eval`, used entry-level
  Windows extraction and fixed stale comments; re-review PASS.
- Gates: 75 Node tests, 125 sidecar tests, policy 32/32, harness green,
  ShellCheck/rustfmt/Clippy/Prettier clean.

---

## H-0013 — Activity 6 — remove-image-check-ui (chore, complete 2026-...

- at: 2026-12-09T20:47:37.953Z
- type: note
- summary: Activity 6 — remove-image-check-ui (chore, complete 2026-11-12)
Remove the temporary image-check UI aid after manual validation; the B1
classifier endpoint stays.

- Deleted `src/ImageCheck.tsx`, `src/imageCheck.ts` and the Vitest suite; removed
  the `test` script, the `vitest` dependency, the Vite `test` block and harness
  block 5b. `App.tsx` is back to the provider-only flow (no `apiBase` state, no
  control); Ketcher Recognize stays hidden.
- Docs and agent instructions return to the no-frontend-test-runner state; the
  backend endpoint, model-root precedence and fixtures remain documented.
- Review: PASS; no code changes required. Stale `pnpm tauri dev`/Vite/sidecar
  processes stopped, ports 1420/9321 free.
- Gates: tsc, ESLint, Prettier, build, rustfmt, Clippy, ShellCheck and the full
  harness green (125 sidecar tests, policy 32/32).

---

## H-0012 — Activity 5 — model-root-resolution (fix, complete 2026-11...

- at: 2026-12-09T20:47:37.898Z
- type: note
- summary: Activity 5 — model-root-resolution (fix, complete 2026-11-12)
Fix the 503 from the image-check UI under `task run`.

- Root cause: `task run` builds the sidecar with `--release`, so the debug-only
  default was off and the sidecar resolved `models` relative to its working
  directory; the Tauri host never passed `CHEMISTRY_MODELS_DIR`.
- New pure resolver `service/ml/paths.rs`: explicit `CHEMISTRY_MODELS_DIR` >
  existing `<repo>/models` > cwd `models`; an empty explicit value counts as
  unset.
- `main.rs` delegates to the resolver; the debug Tauri host passes an absolute
  `<repo>/models` and preserves an existing value. Release delivery stays B3.
- Proof: the release sidecar launched from `/tmp` with no env logs
  `model root: /.../chemistry-draw/models`; an explicit value wins; an empty
  model root still returns the actionable 503.
- Tests: 5 path tests (explicit, explicit over an existing repo candidate, repo
  wins over cwd, cwd fallback, empty explicit) plus the existing suite.
- Docs: architecture precedence and module map, verification startup/bare
  sidecar wording, DEVELOPMENT dev auto-root, conventions and module docs.
- Review: functional fix approved; documentation-only findings corrected and
  re-reviewed as PASS.
- Gates: harness green (sidecar 125/125, Vitest 46/46), policy 32/32, fmt/Clippy/
  Prettier/ShellCheck clean. Stale dev servers and the leftover sidecar stopped.

---

## H-0011 — Activity 4 — image-check-ui (feat, complete 2026-11-12)
M...

- at: 2026-12-09T20:47:37.841Z
- type: note
- summary: Activity 4 — image-check-ui (feat, complete 2026-11-12)
Manual image-classification path from the app UI, using the B1 sidecar endpoint.

- New floating **Check image** control (bottom-left, clear of Ketcher's left and
  bottom toolbars): hidden file input restricted to PNG/JPEG/WebP, raw bytes
  POSTed to `/v2/filter/classify`, native Tauri dialog with the verdict
  (`This image contains a molecule.` / `No molecule detected in this image.`).
- Loading disables the button (`Checking...`); the same file can be re-checked;
  400/413/503/network errors show actionable dialogs (`kind: "error"`), with an
  `alert` fallback outside Tauri. Client-side 10 MB cap and a 30 s request
  timeout. Recognize Molecule stays hidden.
- Helpers in `src/imageCheck.ts` (MIME detection, response parsing, verdict copy,
  raw-bytes request); `src/ImageCheck.tsx` owns the UI; `App.tsx` keeps the
  resolved `apiBase`.
- Added Vitest 3.2.7 (Node environment, `src/**/*.test.ts`), the `pnpm test`
  script and harness block 5b. 46 tests cover MIME type-vs-extension conflicts,
  malformed/plain-text/HTTP errors, exact 10 MiB boundary, timeout and request
  shape.
- Docs: architecture, testing, verification (manual steps incl. loading state),
  DEVELOPMENT, CHECKPOINTS C4 and ROADMAP updated. Agent instructions now list
  `pnpm test`.
- Review: first REQUEST_CHANGES (control overlapped Ketcher's bottom toolbar,
  plain-text 413/503 fallbacks untested); fix task moved the control, added the
  fallback/boundary/malformed tests, error dialog kind, 400 fallback, timeout and
  docs corrections; re-review PASS.
- Gates: `pnpm test` 46/46, tsc/lint/format/build clean, harness green (sidecar
  120/120), policy 32/32.

---

## H-0010 — Activity 3 — phase-b1-onnx-filter (feat, complete 2026-11...

- at: 2026-12-09T20:47:37.784Z
- type: note
- summary: Activity 3 — phase-b1-onnx-filter (feat, complete 2026-11-11)
ONNX Runtime foundation plus the DECIMER binary image classifier for the Phase B
image-recognition replacement.

- Delivery order: docs (contract, manifest schema, preprocessing invariants,
  binary limitation) → failing tests (RED) → runtime foundation → classifier
  endpoint → fix task → two reviews.
- Runtime: `ort` 2.0.0-rc.15, CPU, one intra-op thread, lazy cached sessions,
  **dynamic loading** (`load-dynamic`, `ort::init_from`) so the sidecar has no
  link-time ONNX Runtime dependency. The first review caught a static link that
  broke the Debian 12 build (glibc 2.38/GLIBCXX 3.4.31 symbols); the fix keeps
  the glibc 2.36 floor and restores the release sidecar to ~3.5 MB.
- Developer runtime: pinned ONNX Runtime 1.31.0 shared library fetched by
  `scripts/fetch-onnxruntime.sh` (SHA-256 verified) into gitignored `.ort/`;
  harness and the debug Tauri host set `ORT_DYLIB_PATH`. Shipping the runtime is
  a separate follow-up.
- Models: never committed or bundled. `models/manifest.json` + artifact under a
  gitignored `models/`, resolved via `CHEMISTRY_MODELS_DIR` (debug default
  `<repo>/models`). Manifest checks artifact SHA-256 and the graph tensor
  contract (names, dtypes, shapes; dynamic `-1` only on batch).
- Classifier contract: `input_2` f32 `[1,224,224,3]`, `45214:0` and `45216:0`
  f32 `[1,1,1,3]` zeros, output `Identity:0` f32 `[1,1]` logit;
  `score = sigmoid(logit)`, structure when `score <= 0.000089`.
- Preprocessing matches DECIMER `runtime_default`: white alpha composite,
  grayscale then RGB, aspect-preserving LANCZOS to 224, white centered pad,
  float32 NHWC 0..=255; no invert/equalize/sharpen/autocontrast. Decode bounded
  at 12,000 px/side and 128 MiB.
- Endpoint: `POST /v2/filter/classify`, raw PNG/JPEG/WebP, 10 MiB cap,
  200 with `contains_molecule`, `category`, `score`, `threshold`, `logit`,
  `model`; 400 unsupported/undecodable, 413 over cap (plain text, documented),
  503 missing/invalid runtime or model (WARN with actionable cause).
- Health: `onnxruntime_version` (API generation label) and `models` (ids declared
  by the manifest and present on disk); `/v2/info` unchanged.
- Tests: 113 default / 120 with `--include-ignored`; preprocessing, tensor
  contract, invalid-model 503s, exact Rec.601 grayscale, WebP, 10 MiB boundary
  and three MIT fixtures (caffeine structure; Chinese character and scatter plot
  no-structure). Model-gated tests run only when `models/` and the ORT dylib
  exist.
- Docs: architecture, conventions, testing, DEVELOPMENT, verification,
  CHECKPOINTS C8 and ROADMAP updated; NOTICE adds ONNX Runtime and `ort`.
- Review: first REQUEST_CHANGES (static link, any-axis dynamic dims, 503 logged
  as ERROR, missing invalid-model tests); fix task addressed every finding and
  the re-review returned PASS.
- Gates: harness green (blocks 1–13), policy tests 32/32, rustfmt/Clippy/
  ShellCheck clean.

---

## H-0009 — 2026-11-10 — Activity 2: purge Imago from the builder ima...

- at: 2026-12-09T20:47:37.726Z
- type: note
- summary: 2026-11-10 — Activity 2: purge Imago from the builder image and artifacts
- The local `chemistry-builder` image (Oct 31) still carried `libimago.so` and
  OpenCV 4.6 under `/opt/chemistry/libs`, and packaging copied every `.so` from
  there into `src-tauri/lib`, so a rebuild would have re-shipped Imago.
- Rebuilt the image with `--no-cache` from the patched `build-libs.sh`:
  `/opt/chemistry/libs` went from 36 to **21 files**, zero imago/opencv.
- New `scripts/check-native-libs.sh`: fails on `*imago*`/`*opencv*` names and,
  with `--allowlist <source>`, on any library the builder image does not
  provide. Wired into `build-deb.sh`, `build-rpm.sh`, `build-appimage.sh` and
  `build-packages.sh` right after the native-lib copy.
- Packaging now snapshots `src-tauri/lib/linux-x86_64`, wipes it, copies only
  builder libs, and restores the checkout in an EXIT trap; `task libs` also
  wipes before copying. The Imago-era `libjpeg` trio that had been leaking into
  the payload from the dev dir is gone.
- Rebuilt artifacts (0.1.6, Imago-free): payloads bundle exactly the 21 builder
  libraries, no `imago-worker`, `libimago`, `libopencv` or `libjpeg`.
  Sizes vs the 0.1.0 Imago-era builds:
  - deb 34,340,202 → 19,829,342 B (−14.51 MB, −42.26%)
  - rpm 34,345,311 → 19,829,798 B (−14.52 MB, −42.26%)
  - AppImage 21,645,816 → 16,955,896 B (−4.69 MB, −21.67%)
    Removed payload: `imago-worker` (382,648 B), `libimago.so` (1,937,560 B) and
    the OpenCV trio (14.2 MB deduplicated, 38.1 MB as shipped with symlinks).
- Runtime check of the packaged sidecar: `/v2/info` and `/v2/health` expose no
  Imago fields; `/v2/imago/*` → 404; `/v2/indigo/render` still returns PNG.
- Docs: artifact payload verification is version-scoped and non-vacuous
  (`docs/verification.md`), C6 gained the artifact checkbox, `DEVELOPMENT.md`
  documents the guard/snapshot rules, and `ROADMAP.md` records the sizes.
- Review: implementation-reviewer rejected the first artifact build (host
  `libjpeg` leak + broken verification commands), all findings fixed, packages
  rebuilt and re-reviewed as APPROVED.
- Gates: `node --test scripts/lib/*.test.mjs` 65/65, ShellCheck clean,
  `node scripts/harness.mjs` green.

---

## H-0008 — 2026-11-10 — Activity 1: remove Imago (Phase A)
- Activit...

- at: 2026-12-09T20:47:37.670Z
- type: note
- summary: 2026-11-10 — Activity 1: remove Imago (Phase A)
- Activity 1 (`feat: remove-imago`) removed Imago end to end, following
  docs → test → implement → review.
- Docs: `architecture.md`, `verification.md`, `CHECKPOINTS.md` (C6 "No Imago
  Anywhere"), `conventions.md`, `testing.md`, `DEVELOPMENT.md`, `README.md`,
  `NOTICE`, `AGENTS.md`, `.gitignore`, `.opencode/agent/main-orchestrator.md`
  and the historical `KETCHER-BUG-parametrizeUrl.md` now describe an Indigo-only
  app; the contract is that Ketcher's _Recognize Molecule_ control is hidden
  until the DECIMER pipeline (Phase B) and that `/v2/info` + `/v2/health` expose
  no Imago fields, while `/v2/imago/*` does not exist.
- Tests: new cross-platform `src-tauri/sidecar/src/tests/imago_absent.rs`
  (5 tests: no `imago_versions` in `/v2/info` + `/v2/indigo/info`, no
  `imago_versions`/`imago_worker` in `/v2/health`, both Imago routes → 404) and
  `scripts/lib/no-imago-packaging.test.mjs` (11 tests pinning `externalBin`,
  sidecar bins/deps and build/packaging scripts). RED was confirmed first
  (5 failing Rust tests, 11 failing Node tests).
- Sidecar: deleted `ffi/imago*.rs`, `job/`, `service/imago_ops.rs`,
  `transport/imago.rs`, `bin/imago-worker.rs`; `AppState` is now
  `{ port, started_at }`; `build.rs` keeps the RPATH and drops `-limago`;
  `Cargo.toml` drops the worker bin and `uuid`; `tests/mod.rs` no longer builds
  a job store.
- Build/packaging/CI: `build-libs.sh` (no OpenCV/Imago), `Dockerfile`,
  `check-libs.sh`, `bundle-libs.sh`, `check-deps.sh`, all packaging scripts,
  `Taskfile.yml`, `tauri.linux.conf.json` (`externalBin` = `indigo-server`),
  `tauri.conf.json`, `ci.yml`, `release.yml`, `windows-build/setup` actions
  (smoke test now asserts absence) and `harness.mjs` `requiredLibs`.
- Frontend: `<Editor buttons={{ recognize: { hidden: true } }}>` in
  `src/App.tsx`; Ketcher only reads `options.buttons` from this prop, so hiding
  here leaves no dead (disabled) button.
- Review: `implementation-reviewer` requested docs fixes (historical banner for
  the Ketcher bug doc, roadmap current-state line, stale lapack/openblas
  packages, Windows-only smoke-test wording, examples); all fixed and
  re-reviewed as APPROVED.
- `node scripts/harness.mjs` green (exit 0): typecheck, ESLint, Prettier,
  frontend build, rustfmt, Clippy, 87 sidecar tests, ShellCheck.
- Roadmap Phase A marked complete; release builds and package-size comparison
  remain for the next release cut.

## H-0007 — 2026-11-03 — Activity 6: revert WebView2 bundling
- Bundl...

- at: 2026-12-09T20:47:37.614Z
- type: note
- summary: 2026-11-03 — Activity 6: revert WebView2 bundling
- Bundling WebView2 and switching to a per-machine install were mistakes:
  WebView2 ships with normal Windows 10/11 installations, and the offline
  runtime grew the installer to 217 MB.
- `src-tauri/tauri.windows.conf.json` restored to the 0.1.5 content (default
  per-user install, `embedBootstrapper` + silent).
- `scripts/lib/windows-bundle.test.mjs` now pins those choices so they are not
  changed again by accident.
- README/docs note that systems with Edge/WebView2 removed are unsupported.

## H-0006 — 2026-11-03 — Activity 5: WebView2 offline installer
- Per...

- at: 2026-12-09T20:47:37.557Z
- type: note
- summary: 2026-11-03 — Activity 5: WebView2 offline installer
- Per-machine install alone did not fix "Could not find the WebView2 Runtime":
  bootstrapper-based modes download WebView2 during installation and can fail
  silently (offline, proxy, policy).
- `tauri.windows.conf.json` now uses `webviewInstallMode: offlineInstaller`,
  embedding the full Evergreen installer (~127 MB). No network is needed at
  install time; the installer grows to roughly 140 MB.
- `scripts/lib/windows-bundle.test.mjs` pins `offlineInstaller` + `perMachine`.
  Harness green with 41 tests.

## H-0005 — 2026-11-03 — Activity 4: per-machine Windows install
- In...

- at: 2026-12-09T20:47:37.501Z
- type: note
- summary: 2026-11-03 — Activity 4: per-machine Windows install
- Installing the NSIS bundle as the default current user left WebView2 scoped to
  that account (or failed without elevation), so the app showed "Could not find
  the WebView2 Runtime".
- `src-tauri/tauri.windows.conf.json` now sets `bundle.windows.nsis.installMode`
  to `perMachine`; the installer asks for admin and installs WebView2 for every
  user. The embedded bootstrapper still needs network; offline targets can use
  `offlineInstaller` (+127 MB).
- Added `scripts/lib/windows-bundle.test.mjs` (install mode, WebView2 mode,
  Imago-free bundle). Harness green with 40 tests.

## H-0004 — 2026-11-03 — Activity 3: publish the Windows installer
- ...

- at: 2026-12-09T20:47:37.445Z
- type: note
- summary: 2026-11-03 — Activity 3: publish the Windows installer
- Extracted the Windows job into `.github/actions/windows-build` (toolchain,
  pinned Indigo DLLs, sidecar build/stage, harness, smoke test, NSIS bundle).
- `ci.yml` now calls the action and uploads the artifact; `release.yml` adds a
  `windows-packages` job with the same gating as the Linux publish job and
  attaches `target/release/bundle/nsis/*.exe` to the release. Manual runs keep
  the workflow artifact.
- Added `scripts/lib/release-workflow.test.mjs` (YAML structure tests) and made
  the harness run every `scripts/lib/*.test.mjs`; 37 tests pass.
- README and `docs/architecture.md` document the Windows release artifact.

## H-0003 — 2026-11-03 — Activity 1: Windows NSIS build without Imago...

- at: 2026-12-09T20:47:37.389Z
- type: note
- summary: 2026-11-03 — Activity 1: Windows NSIS build without Imago
- Windows CI run `41719701028` passed on `windows-latest`: 88 sidecar tests,
  sidecar smoke test, NSIS build and artifact upload.
- Artifact `chemistry-draw-windows-nsis` (11,074,058 bytes) uploaded.
- Pinned EPAM Indigo 1.46.0 Windows DLLs, generated MSVC import libraries,
  compiled Imago out on Windows and disabled Recognize Molecule.
- Linux CI passed in the same run; Tauri JS/core versions are aligned at 2.12.
- Activity 2 (docs → test → implement → review enforcement) also done.

## H-0002 — 2026-11-03 — Activity 1: Windows build without Imago
- Wi...

- at: 2026-12-09T20:47:37.334Z
- type: note
- summary: 2026-11-03 — Activity 1: Windows build without Imago
- Windows x86_64 now builds from native Indigo 1.46.0 DLLs; Imago/OpenCV are
  compiled out, `/v2/info` reports `imago_versions: []`, the Imago routes are not
  registered and `imago-worker` is a stub that is not bundled.
- Pinned the Indigo archive by SHA-256 and generate the MSVC import libraries at
  fetch time (`scripts/fetch-windows-libs.ps1`).
- Fixed two bundle-time version mismatches: `tauri-plugin-log` 2.9.2 → 2.10.1,
  and `@tauri-apps/api`/`cli` 2.11 → 2.12.4 after `tauri` moved to 2.12.5. The
  harness now checks every plugin pair and the core `tauri`/api pair.
- CI run 41719701028 green: sidecar, harness (88 tests), smoke test and NSIS.
  Artifact `chemistry-draw_0.1.3_x64-setup.exe` (11 MB) verified to contain the
  app, `indigo-server.exe`, Indigo DLLs, VC runtime and WebView2 bootstrapper,
  with no `imago-worker.exe`.
- Follow-up: `release.yml` still publishes Linux packages only; Windows
  publishing is not wired to releases yet.

## H-0001 — 2026-11-03 — Activity 2: docs → test → implement enforcem...

- at: 2026-12-09T20:47:37.278Z
- type: note
- summary: 2026-11-03 — Activity 2: docs → test → implement enforcement
- Added `scripts/lib/activity-policy.mjs` and 32 policy tests; harness block 3
  runs them and validates `activities.json`.
- Documented the mandatory docs → test → implement → review order, the
  `phase` field, the docs-only exception and strict sequential status in
  `AGENTS.md`, `README.md`, `docs/` and all agent prompts.
- `node scripts/harness.mjs` green; Linux sidecar 87 tests pass.
- Activity 1 (Windows build) remains blocked on its Windows CI run.

---
