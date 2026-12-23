# Zuro — Roadmap

> Living on the `develop` branch. Grounded in the current state of the repo (Nov 2026): Tauri v2 shell + `ketcher-react/core` 3.21.0 (patched for `parametrizeUrl` only; upstream fix ships in `3.22.0-rc.1`, tracked in [epam/ketcher#12552](https://github.com/epam/ketcher/pull/12552)), and a local Rust sidecar exposing **Indigo, the B1 ONNX classifier gate and B2 OCSR recognition**. Phase A shipped Imago-free builds on Windows and Linux; **B1, B2 and B3 are delivered on the 1.x line** (they are not part of the released `0.1.8` 0.x baseline): B2 re-enables image recognition through the local filter → OCSR → Indigo pipeline and its Ketcher-compatible job shim (rendered in Ketcher 3.21 from the native **Open** dialog → **Open from image**, opening **Import Structure from Image**, not a standalone toolbar control), and B3 delivers the opt-in model download and first-run setup.

## Overview

| Phase  | Goal                                                                          | Depends on               | Outcome                                                                                             |
| ------ | ----------------------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------- |
| **A**  | Remove Imago dependency entirely                                              | —                        | Smaller, simpler packages; Imago-free release on all platforms                                      |
| **B1** | Filter model: molecule present vs. not                                        | A (recommended)          | ONNX foundation + classifier endpoint (delivered on 1.x)                                            |
| **B2** | OCSR model: image → structure                                                 | B1                       | Local end-to-end image→molfile (delivered on 1.x; replaces Imago recognition)                       |
| **B3** | Remote model delivery from Hugging Face + first-run UX                        | B2                       | Lightweight installers; on-demand download + progress/setup UI (delivered on 1.x)                   |
| **C**  | Update Ketcher + enable language selector                                     | Upstream Ketcher release | Drop local patch; ship Ketcher with i18n/language picker config                                     |
| **D**  | Live local functional review                                                  | B2/B3 + C as available   | Real-use validation and a prioritized backlog for what’s next (in progress: live functional review) |
| **E**  | Complete release integration (Ketcher/Indigo, main sync, validation, rebrand) | C + main sync            | One validated, rebranded release; gates the next release                                            |

> Recommended sequencing: **A → B1 → B2 → B3**, with **C** folded into **E1** and merged when the upstream stable ships; **D** runs after the filter + OCSR path is usable locally; **E** starts after C and the `main` sync and gates the next release.

---

## A — Remove Imago (fix + release)

**Status: complete (2026-11-10).** Imago is removed end to end (code, routes,
worker, native libs, packaging, CI, docs); the recognition entry is hidden until
Phase B (in Ketcher 3.21 that entry is rendered in the native **Open** dialog
as **Open from image**, which opens **Import Structure from Image**). The
deb/rpm/AppImage artifacts are rebuilt as part of activity 2
(`purge-imago-artifacts`): the builder image is rebuilt from the patched
`build-libs.sh`, packaging fails fast when forbidden native libs are present, and
the payloads are inspected for Imago/OpenCV leftovers. The measured before/after
package sizes are recorded below.

> Package sizes (before → after), measured on 2026-11-10 with `task packages`
> inside the rebuilt `chemistry-builder` image. These are **historical,
> measured** package comparisons (not a performance gate; the canonical
> baseline is `perf/baseline.json`):
>
> | Artifact | 0.1.0 (Imago era) | 0.1.6 (Imago-free) | Δ bytes     | Δ MB   | Δ %     |
> | -------- | ----------------- | ------------------ | ----------- | ------ | ------- |
> | `.deb`   | 34,340,202        | 19,829,342         | −14,510,860 | −14.51 | −42.26% |
> | `.rpm`   | 34,345,311        | 19,829,798         | −14,515,513 | −14.52 | −42.26% |
> | AppImage | 21,645,816        | 16,955,896         | −4,689,920  | −4.69  | −21.67% |
>
> Each 0.1.6 payload bundles exactly the 21 libraries produced by the builder
> image (`/opt/chemistry/libs`) — `task libs` wipes the directory before copying,
> so nothing else can accumulate — with no `libjpeg*`, `libimago*` or OpenCV
> files.
>
> The 0.1.0 payloads also carried `imago-worker` (382,648 B), `libimago.so`
> (1,937,560 B) and three copies each of `libopencv_core`/`imgcodecs`/`imgproc`.
> The OpenCV libraries alone account for 11,920,920 B deduplicated (35,762,760 B
> as shipped); the full removed set — `imago-worker` + `libimago.so` + OpenCV —
> is 14,241,128 B deduplicated and 38,082,968 B as shipped. Caveat: the delta is
> **not purely Imago** — 0.1.0 → 0.1.6 also includes every other change since
> Oct 31.

**Objective:** eliminate the Imago runtime, worker, routes, build steps, and packaging footprint everywhere, then cut new, lighter builds with Imago artifacts purged.

**Scope / tasks (high level):**

1. **Inventory & removal (code):** remove `ffi::imago` integration (not just stubs), Imago routes (`/v2/imago/*`), `imago-worker` build/bundle, job/status handling, and frontend image-recognition wiring that targets Imago (or gate it behind the new pipeline later).
2. **Build & packaging:** drop Imago native libs from `task libs`/Docker outputs and from `src-tauri/lib/**` packaging; purge `imago-worker` from all bundles (Linux/Windows/AppImage/deb as applicable); verify no `.so`/DLL Imago artifacts remain.
3. **Docs & contracts:** update `docs/architecture.md`, `docs/DEVELOPMENT.md`, `docs/verification.md`, the checkpoints (`docs/harness/CHECKPOINTS.md` and the 0.x history in `docs/history/0x-checkpoints.md`), and `docs/conventions.md` (e.g., `imago_ops`), and API behavior (`/v2/info` no longer advertises Imago). Remove/retire Imago-specific tests and smoke checks; add/keep smoke tests proving Imago is absent.
4. **Release:** version bump, changelog, green harness (`node .harness/scripts/harness.mjs`), produce fresh builds for all targets, and confirm package size reduction (record before/after).

**Definition of done:** no Imago code, binaries, routes, or docs references in shipped artifacts; all targets build green; the recognition entry is hidden behind a clear UX state until Phase B (filter + OCSR) lands (in Ketcher 3.21 the rendered entry is the native **Open** dialog → **Open from image**, not a standalone toolbar control).  
**Risks/notes:** this temporarily removes image-recognition capability until B2 lands—call it out in the release notes.

---

## B — ML integration: filter + OCSR (3 stages)

**Objective:** replace Imago-based recognition with a two-model ML pipeline — a **filter model** (is there a chemical structure in this image?) and a single **OCSR model** (OCSR = Optical Chemical Structure Recognition, image → SMILES) — introduced incrementally and validated locally before adding remote model delivery. There is **no routing model**: the pipeline does not classify drawings vs. documents, and the OCSR stage does not switch models per input style.

### B1 — Filter model (molecule present vs. not)

**Goal:** given an input image, decide whether it contains a **chemical structure**; reject non-molecule images locally with a user-meaningful result before any OCSR work happens.

**Status: complete — delivered on the 1.x line** (activity 3 `phase-b1-onnx-filter`, 2026-11-11; runtime shipment by activity 7 `ship-onnx-runtime`; classifier threshold calibrated by US-08 on 2026-12-08). Activity 3 delivered: the ONNX Runtime foundation (`ort` 2.0.0-rc.15, CPU, one intra-op thread, lazy cached sessions, **dynamic runtime loading**), the gitignored `models/` layout with a checksummed manifest, the DECIMER image classifier with `runtime_default` preprocessing, and `POST /v2/filter/classify` (raw image, 10 MiB cap, 400/413/503). Activity 7 delivered the runtime shipment: pinned, SHA-256-verified ONNX Runtime **1.31.0** on Linux (builder image → `task libs`/packages) and Windows (`fetch-windows-libs.ps1`), symlink-preserving `cp -a` copies, host `ORT_DYLIB_PATH` resolution (debug `.ort/<platform>` override → bundled `lib/<platform>`; release bundled), and no link-time dependency. The payloads carry one real `libonnxruntime.so.1.31.0` plus its `.so.1`/`.so` symlinks and the measured size delta is recorded below. The Phase D model-parity pilot completed on 2026-11-17 with both gates passing (§Phase D; those parity figures are historical). The fixed classifier input/output names, shapes and dtypes are asserted at load time against the graph, so a contract mismatch is an actionable `503` rather than a silent fallback.

- Runtime decided: **ONNX Runtime** via `ort` 2.0.0-rc.15, CPU only, loaded dynamically (`load-dynamic` + `ORT_DYLIB_PATH`); no Python and no TensorFlow at runtime. B1 ships the pinned 1.31.0 native library; model weights stay download-only (B3).
- Package-size delta, measured with `task packages` inside the rebuilt `chemistry-builder` image (baseline: runtime-free 0.1.6). These are **measured but provisional** package figures for that build, not a performance gate; the canonical baseline is `perf/baseline.json` (`docs/harness/perf.md`). The delta is measured after restoring the symlink chain in the deb/rpm payloads; Tauri's resource copier dereferences symlinks, so `scripts/repack-native-payload.sh` repacks them with gzip payloads.

> | Artifact | 0.1.6 (no runtime) | Activity 7 (runtime shipped) | Δ bytes    | Δ MB   |
> | -------- | ------------------ | ---------------------------- | ---------- | ------ |
> | `.deb`   | 19,829,342         | 30,851,320                   | 11,021,978 | 11.022 |
> | `.rpm`   | 19,829,798         | 30,983,791                   | 11,153,993 | 11.154 |
> | AppImage | 16,955,896         | 27,515,384                   | 10,559,488 | 10.559 |
>
> The uncompressed payload grows by 29,345,384 B per Linux artifact (one real
> `libonnxruntime.so.1.31.0`); the `.so.1`/`.so` symlinks add no bytes. The
> compressed delta is smaller (compression + the runtime's 29 MB compress to
> ~11 MB). No model weights are bundled.

- I/O contract: raw image → `contains_molecule`, `category`, `score`, `threshold`, `logit` and a `model` id. Low score means structure (`score <= 0.9999986834981792`, the calibrated threshold).
- Local evaluation (historical, 2026-11): the frozen upstream evaluation (binary accuracy 0.7679, AUC 0.603, p50 49 ms / p95 206 ms on CPU) is recorded. The Phase D model-parity pilot (2026-11-17, historical: one developer laptop) reproduced the FP16 same-pilot reference exactly (166/228, 300/300 same-ID agreement) and retained the then-current `0.000089`; US-08 later replaced it with the calibrated `0.9999986834981792` (live value in the manifest; recall 0.9632, precision 0.7491, F1 0.8428 — `docs/benchmarks/threshold-calibration.md`).
- **Known limitation:** binary only — 146 of 250 multi-molecule images (~58%) are classified `no-structure`, and no confidence gate applies.
- **DoD:** deterministic local inference, documented model/version/source, tests/eval passing on positives and negatives, no network dependency.

### B2 — OCSR model → SMILES

**Goal:** full local conversion pipeline: filter-approved image → **SMILES**.

**Status: complete — delivered on the 1.x line** (2026-11-13). Activity 8
(`phase-b2-ocsr-inference`) delivered the inference foundation: the single-model
decision, the manifest extension, the DECIMER preprocessing, the
encoder/decoder contract, greedy decoding and `POST /v2/ocsr/recognize`,
including the `422` incomplete case. Activity 9 (`phase-b2-recognize-e2e`)
delivered the rest, final review included: the filter gate, OCSR incomplete
gating (confidence became informational in ADR 0014), SMILES → V2000 molfile
through Indigo, Ketcher's compatible
`POST /v2/imago/uploads` + `GET /v2/imago/uploads/{id}` job protocol, and the
image-recognition UI (rendered in Ketcher 3.21 from the native **Open** dialog
→ **Open from image**, opening **Import Structure from Image**) with friendly
failure dialogs.

- **Model selection (decided 2026-11-12):** one model, the DECIMER v2
  **hand-drawn FP32** export (`ocsr-handdrawn-fp32`, provenance
  `ocsr-handdrawn@zenodo:10781330`). The hand-drawn export scores **0.7300
  canonical (711/974)** on hand-drawn input and **0.694** on printed input,
  against **0.704** for the printed model; the printed model falls to **0.677**
  on hand-drawn input. Hand-drawn is therefore the better single-model
  compromise for a drawing app: it loses 1.0 pp on printed images instead of
  losing 5.3 pp on hand-drawn ones. **No router**, no per-style switch and no
  ensemble; a second stage would be a roadmap change.
- **Artifacts:** `encoder.onnx` 208,801,677 B (SHA-256
  `996727a2c9a432a0491d6d81c0c5d5b35afb7b2f58f7405950352c0c78193f52`),
  `decoder_step.onnx` 107,017,280 B (SHA-256
  `cfff97883de80de4e55463d44d8778c351188f47f1f1c955ed7c3c6bb6d68197`) and
  `vocab.json` 5,316 B. The pair is ~316 MB (~301 MiB), licensed **CC-BY-4.0**
  (Zenodo record 10781330), downloaded locally and never bundled; B3 owns
  delivery. No native library is added, so package size does not change.
- **I/O contract:** `POST /v2/ocsr/recognize` takes a raw PNG/JPEG/WebP image
  (10 MiB cap) and returns `smiles`, `confidence`, `incomplete` and `model`;
  undecodable input is `400`, over-cap `413`, missing/invalid model or runtime
  `503`, and a decode that reaches `max_len` without `end_id` is `422` with an
  actionable message. Confidence is the mean chosen-token probability and the
  single-image endpoint does not gate on it.
- **Image-recognition compatibility flow (activity 9):** Ketcher's built-in
  image-recognition flow (in Ketcher 3.21 the native **Open** dialog → **Open
  from image** entry, not a standalone toolbar control) hardcodes
  `POST /v2/imago/uploads` + `GET /v2/imago/uploads/{id}`. The sidecar
  implements that protocol as a shim — same states, `metadata.mol_str` — with
  no Imago library or worker. The worker runs the filter gate (`no-structure`
  → FAILURE), OCSR (an `incomplete` decode → FAILURE; `confidence < 0.901` is
  reported as informational, not a failure), then converts the SMILES to a
  V2000 molfile through Indigo. Jobs run in `spawn_blocking`, are in-memory and
  expire after 10 minutes; unknown ids are `404`. `/v2/info` advertises one
  synthetic `imago_versions` entry (`local-ocsr`) because Ketcher disables the
  entry when the list is empty; B3 gates the list on the installed models, and
  the `?version=` query is ignored.
- **Confidence threshold:** `confidence_threshold: 0.901` in the manifest is
  **informational** (ADR 0014): it is the retained warning cut from the US-08
  measurement (10–13% of complete decodes fall below it and are still returned;
  `docs/benchmarks/threshold-calibration.md`). The response echoes it and sets
  `below_threshold`, and no complete decode is rejected for confidence. Changing
  the warning cut requires a measured delta plus manifest and docs updates.
- **UI:** image recognition is enabled again (in Ketcher 3.21 rendered from the
  native **Open** dialog → **Open from image**, not a standalone toolbar
  control). `App.tsx` drops the hidden recognition button option and maps
  no-molecule, incomplete-decode, unsupported-image and
  model-unavailable failures to friendly dialogs with a generic fallback; raw
  JSON never reaches the user.
- **Preprocessing:** `decimer_ocsr`, a separate pipeline from the classifier's
  `runtime_default` (white composite, contrast stretch, BGR2GRAY quirk,
  `Contrast(1.8)`, resize rules, border crop, central square, brightness 1.6,
  512×512 LANCZOS, ImageNet normalization). Tokenizer: skip pad/start/end and
  remap `!$^<>?£¢€§` → `1234567890`.
- **Known limits:** canonical accuracy 0.7300 on the historical hand-drawn evaluation; historical single-machine CPU latency p50 1115 ms / p95 2156 ms (the canonical baseline is now `perf/baseline.json`, `docs/harness/perf.md`); a truncated decode is an error, never
  a partial SMILES. The filter's multi-molecule false negatives (146 of 250,
  ~58%) still apply, so "no molecule" is not proof that no structure exists.
  Session loading is lazy, so startup and health stay fast.
- **DoD:** image recognition (native **Open** dialog → **Open from image**)
  takes a representative hand-drawn or printed image
  through filter → OCSR → molfile and inserts it into the editor; non-molecule
  images and incomplete decodes fail with clear states (confidence below `0.901`
  is informational, not a failure); missing models fail with the
  model-unavailable message (B3 gates the entry until they are installed);
  harness + targeted tests green.

### B3 — Remote model download (Hugging Face) + first-run setup

**Goal:** keep distributables small by fetching the two model weight sets (filter + OCSR) on demand.

**Status: complete — delivered on the 1.x line (2026-11-15).** Activity 11
(`phase-b3-model-download`) delivered the backend: the bundled catalog with the
pinned Hugging Face URLs, sizes, SHA-256 values and licenses; the streaming
downloader (`.part`, HTTP Range resume, SHA-256, atomic install, disk-space and
offline handling, cancel/retry/verify); the `/v2/models`
status/download/cancel/verify endpoints; the generated `models/manifest.json`;
the `/v2/info` capability gate; and the release `<app_data>/models` root.
Activity 12 (`phase-b3-setup-ui`) delivered the first-run setup UI: the
conditional **Models** toolbar entry (visible only while setup needs attention),
the auto-opened in-app dialog with opt-in
Download/Resume/Repair/Update/Verify, progress polling, in-dialog errors,
Later, and the in-place `imago_versions` update that enables image recognition
(Open → Open from image) without
losing the canvas. The post-B3 polish (done in `fb16451`) hides the control on a healthy install,
keeps it while an update, repair, run or recognition-reported model failure
needs attention, and removes the redundant licenses/source block (attribution
stays in `NOTICE`). Activity 13 (`phase-b3-clean-install`) validated the
packaged clean install: rebuilt `.deb`/`.rpm`/AppImage and NSIS payloads
without model weights, the packaged sidecar on an empty app-data root through
the real Hugging Face download/verify and filter/OCSR smoke, the **Models**
dialog on a clean app-data root, and the Windows CI `/v2/models` + `/v2/info`
smoke. The Windows PowerShell/NSIS execution is exercised by CI; the packaged
GUI check passed on the user's machine.

> Package sizes (0.1.7, clean-install validation, measured on 2026-11-14 with
> `task packages`). Baseline: 0.1.6, which already shipped the ONNX Runtime.
> These are **measured but provisional** figures for that build, not a
> performance gate; the canonical baseline is `perf/baseline.json`
> (`docs/harness/perf.md`).
>
> | Artifact | 0.1.6 baseline | 0.1.7      | Δ bytes    |
> | -------- | -------------- | ---------- | ---------- |
> | `.deb`   | 30,851,320     | 29,676,964 | −1,174,356 |
> | `.rpm`   | 30,983,791     | 29,801,134 | −1,182,657 |
> | AppImage | 27,515,384     | 28,011,000 | +495,616   |
>
> B3 adds no native library and no model weight to the installers. The
> 323,987,190 B of weights are downloaded into `<app_data>/models`, so the
> payload stays in the 0.1.6 range while a ready install stores ~324 MB per
> user. The AppImage grows slightly because the B3 sidecar is 2,699,864 B →
> 5,646,936 B while the payload also dropped the host font/PNG libraries still
> present in 0.1.6; the compressed `.deb`/`.rpm` shrink.

- **Model registry/manifest:** pin the **filter** and **OCSR** model IDs, revisions/checksums, sizes, and licenses; download from **Hugging Face** (or mirrored URLs) with integrity verification. The catalog is compiled into the sidecar; a successful download writes a schema-1 `models/manifest.json` compatible with the existing registry.
- **Storage & lifecycle:** the release model root is `<app_data>/models`; downloads stream to `.part` files, resume with Range, verify SHA-256 and install atomically. `catalog_version` drives install/repair/forward update; v1 has no rollback. Offline, disk-space, checksum and cancel states are reported through `GET /v2/models`.
- **UX (activity 12):** the **Models** entry in Ketcher's toolbar opens an in-app Ketcher-styled dialog. It auto-opens once on a clean install and lists the filter and OCSR families separately with licenses, sizes, installed bytes and total size (~309 MiB / 323,987,190 B); Download is opt-in and progress is polled from `GET /v2/models` (bytes/percent/current file). Download/Resume/Retry/Repair/Update/Verify labels follow the backend state, cancel keeps `.part` files, all offline/disk/checksum errors stay in the dialog, and Later closes it while the app remains usable. When the models become ready the app copies `/v2/info` `imago_versions` into Ketcher's option store in place, enabling image recognition (Open → Open from image) without a remount or canvas loss; until then that entry stays disabled (`[]`).
- **Privacy & ops:** make network behavior explicit (opt-in/notice as appropriate), log failures for support, and document firewall/offline behavior. Nothing is downloaded at startup, and images/documents never leave the machine.
- **DoD:** clean install → guided download → working recognition; corrupted/partial downloads recover; packages no longer bundle heavy model weights.

**Cross-cutting B risks/notes:** model licenses & attribution; runtime footprint (Python/torch vs. lighter runtimes) and its impact on A’s “lighter builds”; GPU/CPU performance; filter false negatives (146 of 250 multi-molecule images classified `no-structure`) and OCSR accuracy on hand-drawn vs. printed input; nondeterminism/accuracy vs. Imago—capture baselines during D.

---

## C — Ketcher update (after upstream fix) + language selector

**Objective:** move to a Ketcher release that includes the `parametrizeUrl` fix and ship with the language selector enabled.

- **Track upstream:** monitor a published `ketcher-core`/`ketcher-react` version containing [epam/ketcher#12552](https://github.com/epam/ketcher/pull/12552) (or equivalent). Periodically check (`pnpm info ketcher-core dist-tags`).
- **Upgrade & depatch:** bump `ketcher-core`/`ketcher-react`, delete `patches/ketcher-core@3.21.0.patch`, remove the `patchedDependencies` entry, and run the full harness plus image-recognition/Indigo flows.
- **Language selector:** build/configure Ketcher with the i18n/language picker enabled; verify available locales, persistence (if any), and that it doesn’t regress the custom Indigo base URL wiring.
- **DoD:** no local Ketcher patch; green harness; language selector works in the packaged app.

**Dependency/risk:** blocked on upstream release timing; keep the workaround until a fixed version is verified. Treat as a parallel, merge-when-ready stream.

---

## D — Live local functional review

**Status: in progress (started 2026-11-17).** The **model-parity pilot** is
complete (`docs/benchmarks/model-parity.md` §4): the frozen `pilot300` splits
for the two shipped models through the sidecar, compared with the
decimer-onnx-toolchain's frozen predictions (toolchain commit `c2265a6d`).
Both gates passed — classifier 0.7281 (166/228, 300/300 same-ID agreement) and
OCSR canonical 0.7276 (211/290); these are **historical pilot results** from one
developer laptop, not the performance baseline (`perf/baseline.json`,
`docs/harness/perf.md`). The then-current `0.000089` and `0.901`
were retained for that pilot (historical); US-08 later calibrated the classifier
to `0.9999986834981792` and kept `0.901` as an informational warning cut
(`docs/benchmarks/threshold-calibration.md`). The
nine OCSR per-image differences and latency are recorded. The follow-up
activity `ocsr-incomplete-tail` (activity 16) is **implemented, measured,
reviewed and committed (`b8d306d`)**: the repetition guard bounds the
one 37.3 s OCSR incomplete decode
(`hdm::CDK_Depict_5_82`, a `C=` loop to `max_len = 302`) at **2.19 s** with the
same `422`/incomplete semantics and **0** per-image differences on the pilot300
rerun (`docs/benchmarks/ocsr-tail-fix.md`). Phase D is **not** complete: the
live functional review (real drawing, Indigo, recognition UX and packaging)
still runs.

**Objective:** validate the real user experience and decide the next backlog with evidence.

- **Test matrix (real usage):** structure drawing/editing, Indigo operations (clean/aromatize/convert/layout as applicable), image recognition end-to-end (hand-drawn + printed), error states (no models, bad image, offline), and packaging smoke per target.
- **Compare quality:** spot-check OCSR results vs. expectations (and vs. former Imago behavior where relevant); note failure modes.
- **Non-functional:** startup time, recognition latency, memory/CPU, and installed/download size.
- **Output:** a written findings list → new activities/issues prioritized (bugs, UX gaps, model quality, performance, locales). Optionally repeat a short review after B3 and after C.
- **DoD:** reviewed scenarios documented, regressions filed, and a clear “what’s next” backlog agreed.

---

## E — Complete release integration (no release until this lands)

**Status: planned (2026-11-19).** Phase E collects the work that must land
before the next release. The `0.1.7` builds were internal verification
artifacts; `0.1.8` is the released 0.x baseline. The 1.x line tracks that
baseline (version carriers, screenshots, README and release layout) but does
not publish it: do not tag or release until every E item and the Phase D live
review are complete.

**Ordering.** E1 first (the new Ketcher/Indigo line), then the `main` sync
(E2/E4), then validation/performance (E3/E5), then the product finish
(E6/E7). As of 2026-11-21, `main` carries the released `0.1.8` and the
backstage/file-workflow line (21 commits not on `develop`), while `develop`
carries the ML/B3/parity line (35 commits not on `main`). `develop` is the
integration branch; the `main` changes are dragged in at E2/E4, not merged ad
hoc, and the `0.1.8` baseline itself is already reconciled into the version
files without importing Imago code.

### E1 — Ketcher and Indigo to the latest stable release

> **Line:** E1 is a **0.x maintenance activity on `main`**. It is not merged
> into `develop`; the 1.x path adopts the Ketcher/Indigo upgrade in its own
> integration (E4).

Upgrade `ketcher-core`/`ketcher-react` to the latest **stable** release
(3.21.x when it ships; 3.21.0-rc.3 is beta today), remove the local
`parametrizeUrl` patch, enable the language selector, and pin the native
Indigo build to a stable tag instead of the current `master` clone. Re-run the
full harness, the image-recognition/Indigo flows and the packaged smoke. This
consolidates and closes Phase C. **Breaking:** library/API/UI behaviour and the
removal of the local patch; users of the patched build may see changed
behaviour.

### E2 — `main`: backstage interface

Port the `main` backstage view (welcome, real templates, recent structures,
project opens, File menu, tabs, close/discard flow) onto the ML/B3 toolbar and
Models dialog. Resolve conflicts with the custom Save/New/Export/Models
entries. **Breaking if the current workflow is removed:** evaluate at merge and
mark the commit accordingly.

### E3 — Performance gate on the reference VM

The measurement harness and the gate are already delivered by US-02/ADR 0013
(`scripts/perf/measure.mjs`, `scripts/perf/check.mjs`, `perf/baseline.json`,
`docs/harness/perf.md`): startup, drawing/Indigo operations, filter and warm OCSR
p50/p95, cold OCSR, memory/CPU and install/download sizes are measured, and only
the reference-VM baseline gates. What remains for E is procedural: run the gate
on the reference VM before the release, and re-capture the baseline when an E
change (Ketcher/Indigo, packaging or models) moves the numbers, recording any
accepted regression in its history. The older ad-hoc pilot figures (classifier
124.4/425.9 ms, OCSR 1681.7/3557.0 ms) are historical context from
`docs/benchmarks/model-parity.md`, not the gate.

### E4 — `main`: folder/code refactor, performance and small UI fixes

Port the `main` restructure (folder/code layout), its performance work and the
small UI fixes, keeping the ML sidecar contracts, the B3 model flow and the
Phase D evidence intact. Prefer `refactor`/`perf`/`fix` commits per
`docs/commit-policy.md`; a user-visible fix is `fix`, internal restructuring is
`refactor`.

### E5 — Windows and Linux (VM) validation + new Playwright integration tests

Run the packaged app on Windows and on a Linux VM: install, first run, model
download/verify/repair, drawing, Indigo operations, recognition success and
failure, offline/errors, and uninstall. Add Playwright integration tests for
the file workflow, backstage, Models dialog and recognition states; keep the
heavier packaged checks manual/gated.

### E6 — Rebranding

**Status: delivered on the 1.x line by US-002 (2026-12-21; ADR 0016).** The
product ships as **Zuro** with the Trazo logo, Ultramar design tokens
(`#3B82F6` accent) and bundle identifier `dev.spalax.zuro`; packaging uses the
`zuro` product/binary name. Existing legacy `dev.spalax.ChemistryDraw` app-data
is copied non-destructively into `dev.spalax.zuro` on first launch, recent
documents use `zuro.recent` with a legacy fallback, and external repository and
Hugging Face model URLs stay unchanged. **Breaking:** the name, identifier,
app-data path, recent key, logo and palette change for users. The final commit
and release notes carry `feat!` / `BREAKING CHANGE:` guidance from
`docs/RELEASING.md`; `CHANGELOG.md` remains release-please-owned.

### E7 — Logs and feedback

Improve structured app/sidecar logs, support diagnostics (version, model state,
runtime, recent errors) and user-facing error/feedback copy. No secrets or
image/document content in logs. Keep the Model setup dialog and recognition
errors consistent with the new copy.

### Breaking changes and release gate

- **Historical:** the Phase A Imago removal was a **breaking change** (it
  removed the old recognition capability until B2 replaced it). Record it in the
  next release notes; `CHANGELOG.md` is release-please-owned, so do not
  hand-edit it.
- **Upcoming:** E1 (Ketcher/Indigo + patch removal), E2 if the current workflow
  is removed, and E6 (identity/app-data) are breaking. Use `feat!`/`fix!` or a
  `BREAKING CHANGE:` footer per `docs/commit-policy.md`; release-please bumps
  the minor while pre-1.0 because `bump-minor-pre-major` is `false`.
- **Gate:** no tag or release until D and E1-E7 are complete. The version
  carriers track the released `0.1.8` baseline; the launch remains `1.0.0` and
  release-please computes it from the breaking change. No 0.x release is re-cut
  from `develop`.

---

## Suggested immediate next step

Phase A is complete (Imago removed, lighter artifacts published), and **B1,
B2 and B3 are delivered on the 1.x line** (not yet released; `0.1.8` remains the
released 0.x baseline): B1 ships the ONNX Runtime foundation and the classifier
endpoint (calibrated threshold `0.9999986834981792`), B2 ships the hand-drawn
OCSR, the filter, the `imago/uploads` compatibility job and the image-recognition
UI (rendered in Ketcher 3.21 from the native **Open** dialog → **Open from
image**, not a standalone toolbar control) with `0.901` as an informational
confidence warning, and **B3**
(2026-11-15) adds the model catalog/downloader, the first-run setup UI and the
clean-install validation. **Phase D is in progress**: the model-parity pilot and
the OCSR incomplete-tail fix are complete and committed
(`docs/benchmarks/model-parity.md`, `docs/benchmarks/ocsr-tail-fix.md`); the live
functional review remains. **Phase E is the complete-release backlog**
(Ketcher/Indigo stable, `main` backstage/refactor sync, the reference-VM
performance gate, Windows/Linux VM validation, Playwright integration tests,
rebranding (delivered by US-002), logs/feedback), with Phase C folded into E1. **No release until D and
E1-E7 are complete**; the rebuilt 0.1.7 packages are internal verification builds
only.
