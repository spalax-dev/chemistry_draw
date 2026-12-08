# Performance run and gate

> US-02 / ADR 0013. How performance is measured, recorded and gated. The gate is
> a **recorded manual run on the Ubuntu CI runner class before a release**, not a
> per-PR CI job. Raw runs stay under `build/`, the baseline is tracked in
> `perf/baseline.json`.

---

## 1. Canonical machine

| Field        | Value                                                                        |
| ------------ | ---------------------------------------------------------------------------- |
| Runner class | GitHub-hosted `ubuntu-24.04` (the Linux job in `.github/workflows/ci.yml`)   |
| Runner image | `ubuntu-24.04`; `ImageOS=ubuntu24`, `ImageVersion=<yyyy.mm.dd>` recorded     |
| Platform     | Linux x86_64, CPU-only ONNX Runtime, one intra-op thread                     |
| CPU / memory | Whatever the standard 4-core runner has; the class, not the model, is pinned |

Hardware variance is absorbed by pinning the class, not by normalising numbers.
A figure from a developer machine, another runner class or another OS is
**context, never a baseline**. `scripts/perf/check.mjs` refuses to compare
across classes unless `--allow-cross-class` is passed explicitly.

The driver records the runner identity it can see in the environment
(`GITHUB_ACTIONS`, `ImageOS`, `ImageVersion`, `RUNNER_NAME`). On a developer
machine `machine.runner.provider` is `null`.

The baseline is invalid on a different runner image/class; changing class means
a new baseline capture. A rotated `ImageVersion` is recorded and reported, and
should trigger a re-capture when the numbers look moved.

---

## 2. What is measured

Every latency is a full loopback HTTP round trip timed by the driver (timer
starts before `fetch`, stops after the body is read). Sizes and RSS are
point-in-time values. Timed metrics report **p50/p95** over repeated samples.

| Group       | Metric keys                                                                                                                                | Unit                           | Notes                                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `startup`   | `startup.sidecar_health`                                                                                                                   | ms                             | Spawn `target/release/indigo-server` -> `GET /v2/health` 200. Sidecar readiness, not the Tauri window first paint. |
| `draw`      | `indigo.*` (convert, layout, clean, aromatize, dearomatize, calculate, check, render SVG/PNG, calculate-CIP, automap, pooled `indigo.all`) | ms                             | Fixed structures, full HTTP round trip.                                                                            |
| `filter`    | `filter.classify`                                                                                                                          | ms                             | Phase D pilot image or packaged fixture, one warm-up first.                                                        |
| `ocsr-cold` | `ocsr.cold.first_request`, `ocsr.cold.spawn_to_response`                                                                                   | ms                             | First OCSR request on a **fresh** sidecar; pays the model-pair load. Single event (`n=1`).                         |
| `ocsr-warm` | `ocsr.warm.recognize`                                                                                                                      | ms                             | `POST /v2/ocsr/recognize` after a separate warm-up; p50/p95.                                                       |
| `resources` | `resources.rss.*`, `resources.cpu.*`, `resources.workload.request_ms`                                                                      | bytes / seconds / percent / ms | Sidecar child RSS/CPU during a fixed workload, read from Linux `/proc`.                                            |
| `sizes`     | `sizes.install.*`, `sizes.download.*`                                                                                                      | bytes                          | Installer artifacts, release sidecar, model root, ONNX Runtime.                                                    |

Metric maps are flat and keyed by the names above; each entry is either a timed
metric (`n`, `p50`, `p95`, `min`, `max`, `mean`), a point-in-time metric
(`value`), or a skip (`status: "skipped"` plus `reason` and optional
`prerequisite`). Missing artifacts are skipped, never reported as zero.

### Cold vs warm OCSR

- **Cold** is the first recognition on a fresh sidecar. It includes opening the
  encoder/decoder pair, which dominated first use on the 2026-11 close machine
  (~92 s). `ocsr.cold.first_request` is the request alone;
  `ocsr.cold.spawn_to_response` adds process start and health.
- **Warm** is recognition after the pair is open. Only warm inference gates.
- The pair preloads on model **install/verify** (ACT-03), so a ready model store
  does not charge the cold load to the first Recognize. The driver still uses a
  fresh sidecar for the cold capture, because it must observe the load.
- Both figures are recorded in the baseline. `perf/baseline.json` deliberately
  does not gate `ocsr.cold.*`: it is reported so the first-use cost stays
  visible, but a slow one-off load does not fail the release gate.

---

## 3. Running the driver

Prerequisites (all local, no network):

| Group              | Requires                                                                                                                                  |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `startup`, `draw`  | `target/release/indigo-server` (override `--sidecar`)                                                                                     |
| `filter`, `ocsr-*` | the sidecar plus `models/manifest.json` declaring the model and a loadable `libonnxruntime.so` (`ORT_DYLIB_PATH` or `.ort/linux-x86_64/`) |
| `resources`        | Linux `/proc`; other platforms skip RSS/CPU and keep the workload latency                                                                 |
| `sizes`            | whatever artifacts exist under `build/packages`, `target/release/bundle`, `models/`, `.ort/`                                              |

The sidecar must be built from the current line (`task build-sidecar` or
`cargo build --release -p indigo-server`). A stale 0.1.x binary answers health
without a `models` list, so `filter` and `ocsr-*` skip with that reason rather
than pretending to measure.

Run each group with enough samples for a stable p95 (the gate uses p50/p95,
so `--samples` should stay at 10 or more for timed metrics):

```bash
# sidecar readiness (one fresh process per run)
node scripts/perf/measure.mjs --groups startup --startup-runs 5

# drawing / Indigo operations
node scripts/perf/measure.mjs --groups draw --samples 20

# image filter (needs the classifier model)
node scripts/perf/measure.mjs --groups filter --samples 20

# cold and warm OCSR in one fresh session, reported separately
node scripts/perf/measure.mjs --groups ocsr-cold,ocsr-warm --samples 10

# memory / CPU during a fixed workload
node scripts/perf/measure.mjs --groups resources --samples 10

# installer, sidecar, model and runtime sizes
node scripts/perf/measure.mjs --groups sizes
```

`--groups all` runs every group. `--out` must stay under
`build/benchmarks/perf/`; the default is
`build/benchmarks/perf/<timestamp>/`. `node scripts/perf/measure.mjs --help`
lists every option.

Output (gitignored):

```text
build/benchmarks/perf/<runId>/
  summary.json   metadata, flat metrics, per-group details, skips
  runs.jsonl     one row per raw timed sample
  logs/          sidecar stdout/stderr per launched process
```

`summary.json` has `schema: 1`, `kind: "perf-measure"`, `runId`, `date`,
`groups`, `machine` (including `runner`), `repo`, `sidecar`, `models`, `ort`,
`pilot`, `metrics`, `details` and `skips`. The baseline copies
`summary.json.metrics` without reshaping it.

---

## 4. Baseline artifact: `perf/baseline.json`

Tracked; committed. Shape:

```json
{
  "schema": 1,
  "kind": "perf-baseline",
  "status": "authoritative",
  "label": "Authoritative baseline captured on ubuntu-24.04.",
  "captured_at": "2026-12-08T00:23:55.343Z",
  "machine": {
    "kind": "ci-runner",
    "runnerClass": "ubuntu-24.04",
    "runner": {
      "provider": "github-actions",
      "imageOs": "ubuntu24",
      "imageVersion": "20261129.29.1",
      "name": "GitHub Actions 1000001025"
    },
    "platform": "linux 6.x",
    "arch": "x64",
    "cpu": { "model": "...", "logicalCpus": 12 },
    "logicalCpus": 12,
    "memoryBytes": 0,
    "node": "v22.x"
  },
  "sources": {
    "run": "2026-12-07T18-00-00-000Z",
    "groups": ["startup", "draw", "sizes"],
    "summary": "summary.json.metrics",
    "commit": "abc1234",
    "dirty": false,
    "skipped": [{ "group": "filter", "metrics": ["filter.classify"], "reason": "..." }]
  },
  "metrics": {
    "startup.sidecar_health": {
      "status": "measured",
      "unit": "ms",
      "n": 5,
      "p50": 850.1,
      "p95": 900.2,
      "min": 800.0,
      "max": 900.2,
      "mean": 860.0,
      "source": "spawn -> GET /v2/health 200"
    },
    "ocsr.cold.first_request": {
      "status": "skipped",
      "unit": "ms",
      "reason": "GET /v2/health does not list the ocsr-handdrawn model"
    }
  },
  "thresholds": {
    "metrics": {
      "startup.sidecar_health": { "p50Pct": 25, "p95Pct": 35 },
      "ocsr.warm.recognize": { "p50Pct": 20, "p95Pct": 30 }
    }
  },
  "history": [],
  "notes": ["..."]
}
```

- `status` is `authoritative` (captured on the `ubuntu-24.04` runner class; the
  committed file) or `provisional` (a developer-machine shape reference that is
  not a gate). `label` spells that out in one sentence so a copied file cannot be
  mistaken for a gate.
- `machine.kind` is `local-provisional` or `ci-runner`.
- `sources.groups` records which groups were actually measured; `sources.skipped`
  keeps the driver's skip reasons so a partial capture cannot be mistaken for a
  full one.
- `metrics` is exactly `summary.json.metrics` (same entry shape).
- `thresholds.metrics` is the gate contract: only metrics named here are
  checked. `ocsr.cold.*` is intentionally absent.
- Default thresholds (used when a record has no explicit threshold file):
  latency p50 +25% / p95 +35%; warm OCSR p50 +20% / p95 +30%; sizes +5% on
  `value`; RSS peak +15%; CPU percent +25%. They are the starting tolerances
  and may be tightened after the authoritative capture.

An entry with `status: "skipped"` in `metrics` is still a **gated metric** if it
is listed in `thresholds.metrics`: `--check` fails with "baseline has no p50
p95" instead of silently dropping the gate.

---

## 5. The gate: `scripts/perf/check.mjs`

```bash
node scripts/perf/check.mjs --run build/benchmarks/perf/<runId>/summary.json
```

- `--run` accepts a `summary.json` or a run directory containing it.
- `--baseline` defaults to `perf/baseline.json`.
- The check compares only the metrics listed in the baseline's
  `thresholds.metrics`, through `compareToBaseline` in
  `scripts/lib/perf-stats.mjs`.
- It prints every check (baseline, actual, allowed, delta) and every failure,
  lists metrics that were not gated, and prints the machine-class verdict.
- Exit codes: `0` pass, `1` gate failure, `2` usage/read error.

A gate failure is any of:

- a p50/p95/value above the allowed increase (a unit mismatch also fails);
- a gated metric missing from the run;
- a gated metric skipped in the run (for example the models were not present);
- a gated metric whose baseline entry was skipped at capture time;
- a run from a different machine class (`--allow-cross-class` overrides this,
  and is for diagnosis only).

Example:

```text
perf check: baseline authoritative (ci-runner)
  captured 2026-12-08T00:23:55.343Z from run ci-47950633778-1
run: 2026-12-08T01-10-00-000Z (startup, draw, sizes)
machine: same class (ci-runner, AMD EPYC 7763 64-Core Processor)
gated: 23 metrics; checked: 21
  pass  startup.sidecar_health p50 861 <= 1062.6 (baseline 850.1, +1.3%)
  fail  indigo.convert p95 41.2 > 38.4 (baseline 30.0, +37.3%)
skipped (not gated): ocsr.cold.first_request, ocsr.cold.spawn_to_response
result: FAIL (1 failure)
```

Tests for the comparison surface live in `scripts/lib/perf-check.test.mjs`
(`node --test scripts/lib/perf-check.test.mjs`).

---

## 6. Manual pre-release procedure

Run this on the pinned runner class before every release. It is deliberately
not a per-PR CI job: the benchmark takes minutes, and shared-runner noise makes
it a bad merge gate.

1. Check out the release candidate on the `ubuntu-24.04` runner (CI job, or a
   GitHub runner with the same class). Do not use a developer laptop.
2. Build the sidecar and place the models/ONNX Runtime the release ships, then
   verify the model health list contains `image-classifier` and
   `ocsr-handdrawn`.
3. Run every group (see §3). Keep the full `build/benchmarks/perf/<runId>/`
   directory.
4. Run the gate:

   ```bash
   node scripts/perf/check.mjs --run build/benchmarks/perf/<runId>/summary.json
   ```

5. Attach the run id, `ImageVersion`, the `--check` output and any expected
   changes to the release evidence. A non-zero exit blocks the release until
   the regression is fixed or accepted (§8).
6. Never commit `build/benchmarks/`; commit only the baseline change, if any.

If the release is cut from a runner image/class other than the baseline one, the
baseline must be re-captured first (§7); cross-class numbers are not a gate.

---

## 7. Re-capturing the authoritative baseline

`perf/baseline.json` ships with `"status": "authoritative"`: the committed file is
the capture from run `47950633778` on the pinned `ubuntu-24.04` runner class
(`ImageVersion 20261129.29.1`, AMD EPYC 7763, no skipped groups). It is the
release gate. A new capture is needed when the runner class/image changes, a
dependency or model changes the numbers, or an accepted regression is recorded
(§8). A developer-machine run is context and never replaces it.

### 7.1 The manual capture workflow

`.github/workflows/perf.yml` (workflow name `perf`) is the job that produces
that capture. It is **`workflow_dispatch` only**: it has no `push`,
`pull_request` or `schedule` trigger, so normal iteration and PRs never pay for
it (ADR 0013). It needs no secret and declares `permissions: contents: read`; it
uploads artifacts and never commits or pushes.

Inputs (both optional, defaults shown):

| Input          | Default | Meaning                                                                  |
| -------------- | ------- | ------------------------------------------------------------------------ |
| `samples`      | `20`    | Timed samples per group (`--samples`); 10 or more for a stable p95.      |
| `startup_runs` | `5`     | Fresh sidecar processes for `startup.sidecar_health` (`--startup-runs`). |

The job runs on `ubuntu-24.04` because that runner class is the canonical
baseline machine. It checks out the ref the dispatch names (run it against the
release candidate), then:

1. runs `./.github/actions/setup`, `docker/setup-buildx-action` and the cached
   builder image, and copies the native Indigo libraries into
   `src-tauri/lib/linux-x86_64` (they are not vendored);
2. installs the pnpm dependencies, runs `scripts/fetch-onnxruntime.sh` (ONNX
   Runtime 1.31.0 is downloaded and SHA-256 verified in the job, never
   committed) and builds `target/release/indigo-server`;
3. builds the Linux installers with `scripts/build-deb.sh`,
   `scripts/build-rpm.sh` and `scripts/build-appimage.sh`: `sizes.install.packages`
   is a gated metric, so the capture must measure the same deb/rpm/AppImage set
   the release publishes, not an empty directory that would fail the gate as a
   skipped metric;
4. downloads the models into `$RUNNER_TEMP/models` with
   `node scripts/perf/fetch-models.mjs --models "$RUNNER_TEMP/models"`. That
   script spawns the release sidecar with `LD_LIBRARY_PATH`, `ORT_DYLIB_PATH`
   and `CHEMISTRY_MODELS_DIR`, waits for `GET /v2/health`, starts
   `POST /v2/models/download`, polls `GET /v2/models` until the installed set is
   `ready` (or exits non-zero with the downloader's error) and stops the
   sidecar. It writes nothing itself and never fetches a URL: the sidecar's
   verified downloader creates the model root, downloads the pinned catalog
   (~324 MB) and checks every artifact SHA-256. The root is a runner temp path,
   so `sizes.download.models` measures the real payload without leaving it in
   the worktree;
5. runs the driver for every group with the dispatch inputs:

   ```bash
   node scripts/perf/measure.mjs --groups all \
     --samples <samples> --startup-runs <startup_runs> \
     --models "$RUNNER_TEMP/models" \
     --out build/benchmarks/perf/ci-<run>
   ```

6. records the baseline with `scripts/perf/check.mjs --record`, passing
   `--status authoritative`, `--kind ci-runner`,
   `--runner-class ubuntu-24.04`, `--image-version "$ImageVersion"` and a reason
   naming the run id and attempt;
7. runs `scripts/perf/check.mjs --run <run>/summary.json` against the new
   baseline and fails the job on a threshold breach, a missing gated metric or a
   skipped gated group;
8. uploads the two artifacts below.

The Phase D pilot toolchain is not checked out in CI, so the filter and OCSR
groups measure the packaged `caffeine.png` fixture. `pilot.source: fixtures` and
`details.*.fallbackReason` record that; it is the documented `--source auto`
fallback, not a silent substitution. A pilot run is still the more
representative input and a local `--source pilot` run is context for it.

Artifacts (download both):

| Artifact                      | Contents                                                                                                                                                         |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `perf-run-<run_id>-<attempt>` | The run directory: `summary.json`, `runs.jsonl`, `logs/`. Raw run; never committed.                                                                              |
| `perf-baseline-<run_id>`      | The recorded `baseline.json` (the job's `perf/baseline.json`). Uploaded only after `--record` succeeds, even if the check then fails, so the reviewer sees both. |

`workflow_dispatch` visibility: GitHub only shows the "Run workflow" button once
the workflow file exists on the repository's default branch (`main` here).
Because this line is `develop`, the file has to be ported to `main` as tooling
(it has no automatic trigger there) or the owner has to make `develop` the
default branch; the dispatch `ref` can still be the release-candidate branch.
The job checks out the dispatched ref.

### 7.2 Committing the authoritative baseline

The job cannot commit (`contents: read`, no push). A human does the last step:

1. Open the run page and confirm it ran on `ubuntu-24.04`; note the
   `ImageVersion` (also recorded in the baseline's `machine.runner`).
2. Download `perf-baseline-<run_id>` and review `status: "authoritative"`,
   `machine.kind: "ci-runner"`, `sources.groups` and `sources.skipped`. A
   skipped gated metric means the capture is incomplete: do not commit it, fix
   the prerequisite and rerun.
3. Confirm the job's `--check` output is `PASS` for the recorded baseline. A
   `FAIL` must be understood and recorded (§8) before anything is committed.
4. Copy the downloaded `baseline.json` over `perf/baseline.json`, review
   `git diff perf/baseline.json` (metrics moved, history appended), then commit
   only that file (`docs`/`chore`). Never commit `build/benchmarks/`.
5. From then on the committed baseline is the authoritative gate; §6 runs
   `--check` against it before a release.

Manual fallback (same steps without the workflow, on any `ubuntu-24.04` runner).
Build the release installers first (`scripts/build-deb.sh`, `build-rpm.sh`,
`build-appimage.sh`) or `sizes.install.packages` is skipped and `--check` fails
on that gated metric:

```bash
# 1. Install the models (skip when the runner already has them).
node scripts/perf/fetch-models.mjs --models "$RUNNER_TEMP/models"

# 2. Capture every group.
node scripts/perf/measure.mjs --groups all --samples 20 --startup-runs 5 \
  --models "$RUNNER_TEMP/models"

# 3. Record the authoritative baseline (keeps thresholds, appends history).
node scripts/perf/check.mjs --record \
  --run build/benchmarks/perf/<runId>/summary.json \
  --baseline perf/baseline.json \
  --status authoritative \
  --kind ci-runner \
  --runner-class ubuntu-24.04 \
  --image-version "<ImageVersion>" \
  --reason "authoritative capture on ubuntu-24.04"

# 4. Confirm the recorded baseline passes its own run.
node scripts/perf/check.mjs --run build/benchmarks/perf/<runId>/summary.json

# 5. Commit perf/baseline.json (docs/chore), not the raw run.
git status --short
```

Rules for the replacement:

- All gated groups must be measured; a group that is still skipped means the
  capture is incomplete and cannot be recorded as authoritative.
- Record the exact `ImageVersion` and commit hash used.
- Do not record an authoritative baseline from a developer machine;
  `--record` refuses to overwrite an authoritative baseline with a provisional
  one unless `--force` is passed, and the machine-class check rejects the
  resulting comparisons anyway.
- The OCSR cold figures are recorded with the capture but never added to
  `thresholds.metrics`.
- The install-size gate compares the artifact set in the workspace. Capture it
  from a job that builds the same installers the release publishes (as `perf`
  does); a baseline captured with a different set is a different measurement.

---

## 8. Updating the baseline when a regression is accepted

A deliberate regression (a feature that costs measurable time, a dependency
upgrade, a model change) needs a visible decision, not a threshold edit:

1. Run the gate; keep the failing output as evidence.
2. Confirm the regression is intentional and record why in the release evidence
   and the commit message.
3. Capture a fresh run on the same runner class.
4. Re-record, keeping the reason in `history`:

   ```bash
   node scripts/perf/check.mjs --record \
     --run build/benchmarks/perf/<runId>/summary.json \
     --status authoritative \
     --kind ci-runner \
     --runner-class ubuntu-24.04 \
     --image-version "<ImageVersion>" \
     --reason "accepted: <what got slower and why>"
   ```

5. Review the `git diff perf/baseline.json` (metrics moved, history appended),
   then run `node scripts/perf/check.mjs --run ...` again. It must pass with the
   new baseline.
6. Never raise a threshold or delete a gated metric to make a red gate green
   without the same recorded explanation.

`--record` preserves the existing thresholds unless `--thresholds <file>` is
given, so changing tolerance stays a separate, reviewable edit.

---

## 9. Skips and troubleshooting

The driver never invents a number. A group that cannot run is recorded as
`status: "skipped"` with a `reason` and, where useful, a `prerequisite`, both in
`metrics` and `summary.skips`. The gate then fails for that gated metric, so a
missing prerequisite cannot look like a passing release.

| Symptom                                                   | Cause / fix                                                                           |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `sidecar is missing: target/release/indigo-server`        | Build the release sidecar (`task build-sidecar`).                                     |
| `GET /v2/health does not list the image-classifier model` | `models/manifest.json` does not declare it, or the models are absent.                 |
| `503` from `/v2/filter/classify` or `/v2/ocsr/recognize`  | ONNX Runtime or the model failed to load; check `ORT_DYLIB_PATH` and `models/`.       |
| OCSR cold metrics look like warm                          | The request did not pay the load (already-warm sidecar); re-run with a fresh process. |
| `run directory already contains a summary`                | Use a fresh `--out`; the driver refuses to overwrite a run.                           |
| `--out must stay under build/benchmarks/perf/`            | Raw runs belong under `build/`; they are never committed.                             |

No network: the driver only calls a loopback sidecar and reads local files.
Models and ONNX Runtime are never downloaded by the measurement path.

---

## 10. Boundaries

- `perf/baseline.json`, `scripts/perf/` and this guide are the gate contract;
  `scripts/lib/perf-stats.mjs` owns the percentile and comparison rules.
- The gate runs on the pinned runner class, manually, before a release. A local
  run is context; it can preview the check but cannot certify a release.
- Raw runs are gitignored. Only the baseline and its history are tracked.
