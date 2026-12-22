# Performance run and gate

> US-02 / ADR 0013. How performance is measured, recorded and gated. The gate is
> a **recorded manual run on the reference VM before a release**, not a
> per-PR CI job. Raw runs stay under `build/`, the baseline is tracked in
> `perf/baseline.json`.

---

## 1. Canonical machine

| Field    | Value                                                                                                                              |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Role     | Canonical baseline machine (ADR 0013)                                                                                              |
| Machine  | Project reference VM: Quickemu **Debian 13**, **2 cores / 4 threads**, **2 GB RAM**, x86_64                                        |
| CPU      | Host CPU passthrough: Intel Core i5-8365U @ 1.60 GHz (4 logical CPUs inside the guest)                                             |
| Platform | Linux x86_64 (Debian 13, kernel 6.12), CPU-only ONNX Runtime, one intra-op thread                                                  |
| Pinning  | `machine.cpu.model`, `machine.platform`, `machine.arch`, `machine.logicalCpus` and `machine.memoryBytes` are recorded and compared |

The baseline is a **modest machine**, not a server-class CI host. Hardware
variance is absorbed by pinning the machine and comparing only on it; a figure
from another machine is **context, never a baseline**. `scripts/perf/check.mjs`
refuses to compare across machines unless `--allow-cross-class` is passed
explicitly (diagnosis only).

The driver records the platform, CPU model, memory, Node version and, for a CI
run, the runner identity. A CI run is never the canonical baseline.

The baseline is invalid on a different machine; changing the reference
workstation means a new baseline capture. A CPU or platform change is reported as
a class mismatch and blocks the gate until it is re-captured.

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
  does not charge the cold load to the first recognition. The driver still uses a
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
  "label": "Authoritative baseline captured on the reference VM.",
  "captured_at": "2026-12-08T09:00:00.000Z",
  "machine": {
    "kind": "local-canonical",
    "runnerClass": "reference-vm",
    "runner": {
      "provider": null,
      "imageOs": null,
      "imageVersion": null,
      "name": null
    },
    "platform": "linux 6.12.121+deb13-amd64",
    "arch": "x64",
    "cpu": { "model": "Intel(R) Core(TM) i5-8365U CPU @ 1.60GHz", "logicalCpus": 4 },
    "logicalCpus": 4,
    "memoryBytes": 2062499840,
    "node": "v24.13.1"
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

- `status` is `authoritative` (captured on the reference VM and
  committed) or `provisional` (a shape reference that is not a gate). `label`
  spells that out in one sentence so a copied file cannot be mistaken for a gate.
- `machine.kind` is `local-provisional`, `local-canonical` or `ci-runner`.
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
perf check: baseline authoritative (local-canonical)
  captured 2026-12-08T09:00:00.000Z from run 2026-12-08T08-59-00-000Z
run: 2026-12-08T10-10-00-000Z (startup, draw, sizes)
machine: same class (local-canonical, Intel(R) Core(TM) i5-8365U, 4 CPUs)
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

Run this on the reference VM before every release. It is deliberately
not a per-PR CI job: the benchmark takes minutes, and a shared runner measures
the runner, not the change.

1. Check out the release candidate on the reference VM. Do not use CI
   runner numbers as a substitute.
2. Build the sidecar and place the models/ONNX Runtime the release ships, then
   verify the model health list contains `image-classifier` and
   `ocsr-handdrawn`.
3. Run every group (see §3). Keep the full `build/benchmarks/perf/<runId>/`
   directory.
4. Run the gate:

   ```bash
   node scripts/perf/check.mjs --run build/benchmarks/perf/<runId>/summary.json
   ```

5. Attach the run id, the machine metadata, the `--check` output and any expected
   changes to the release evidence. A non-zero exit blocks the release until
   the regression is fixed or accepted (§8).
6. Never commit `build/benchmarks/`; commit only the baseline change, if any.

If the release is measured on a machine other than the baseline one, the
baseline must be re-captured first (§7); cross-machine numbers are not a gate.

---

## 7. Capturing the authoritative baseline

`perf/baseline.json` ships with `"status": "authoritative"` and
`"machine.kind": "local-canonical"`: the committed file is the capture from the
project reference VM (Quickemu Debian 13, 2 cores / 4 threads, 2 GB RAM; the host
i5-8365U is passed through). It is the release gate. A new capture is needed when
the reference machine changes, a dependency or model moves the numbers, or an
accepted regression is recorded (§8). A run on any other machine is context and
never replaces it.

### 7.1 Local capture procedure

Run this on the reference VM before a release. It is deliberately not a
per-PR CI job: the benchmark takes minutes and a shared runner measures the
runner, not the change.

1. Build the release sidecar and place the models/ONNX Runtime the release ships,
   then verify `GET /v2/health` lists `image-classifier` and `ocsr-handdrawn`.
2. If the model root is empty, install the models with
   `node scripts/perf/fetch-models.mjs --models models`. The sidecar's verified
   downloader creates the root and checks every artifact SHA-256; the script
   itself never fetches a URL.
3. Build the Linux installers (`scripts/build-deb.sh`, `build-rpm.sh`,
   `build-appimage.sh`) or `sizes.install.packages` is skipped and `--check`
   fails on that gated metric.
4. Run every group and record the baseline:

   ```bash
   node scripts/perf/measure.mjs --groups all --samples 20 --startup-runs 5

   node scripts/perf/check.mjs --record \
     --run build/benchmarks/perf/<runId>/summary.json \
     --baseline perf/baseline.json \
     --status authoritative \
     --kind local-canonical \
     --reason "authoritative capture on the reference VM"
   ```

5. Confirm the recorded baseline passes its own run and commit only the baseline:

   ```bash
   node scripts/perf/check.mjs --run build/benchmarks/perf/<runId>/summary.json
   git diff perf/baseline.json
   ```

6. Never commit `build/benchmarks/`; raw runs stay local.

Rules for the replacement:

- All gated groups must be measured; a group that is still skipped means the
  capture is incomplete and cannot be recorded as authoritative.
- Record the reference machine's CPU model, platform and memory (the driver does
  it); a different machine is a class mismatch and blocks the gate.
- `--record` refuses to replace an authoritative baseline with a provisional one
  unless `--force` is passed.
- The OCSR cold figures are recorded with the capture but never added to
  `thresholds.metrics`.
- The install-size gate compares the artifact set in the workspace. Capture it
  after building the same installers the release publishes.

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
     --kind local-canonical \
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
