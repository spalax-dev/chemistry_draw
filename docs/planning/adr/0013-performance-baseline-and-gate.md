# 0013 — Measure performance on the reference VM and gate it before a release

- **Status:** accepted
- **Date:** 2026-12-07 (revised 2026-12-08)
- **Activity:** ACT-01 (US-02, perf-policy)
- **Deciders:** Repository owner
- **Base line:** `develop` (1.x)

## Context

The 1.x line has repeatable functional gates but no repeatable performance
gate. Latency claims in the docs come from one-off runs on whichever machine was
at hand: the integration report quotes classifier p50 49 ms/p95 206 ms and OCSR
p50 1115 ms/p95 2156 ms, without saying what hardware produced them. Nothing
stops a change from making startup, drawing or recognition slower, and nobody
can tell whether a number is better or worse than the last one.

Two properties of this product make the naive approaches fail:

- **Hardware variance dominates the signal.** CPU-only ONNX inference, WebView
  and native Indigo render times differ enough between machines that a comparison
  across them measures the machine, not the change.
- **First use is not warm use.** On the 2026-11 close machine the OCSR
  encoder/decoder pair took about **92 s** to load on the first Recognize, while
  warm inference is on the order of seconds. A single "OCSR latency" number
  hides a cliff the user actually feels.

The story also has to keep normal iteration fast: a developer should not wait on
a benchmark suite for every push or pull request.

## Decision

Performance is measured against **one canonical baseline machine: the project
reference VM**, and gated by a **recorded manual pre-release run on that
machine**.

1. **Canonical machine = the reference VM.** The baseline is captured on the
   Quickemu Debian 13 guest: **2 cores / 4 threads**, **2 GB RAM**, x86_64, with
   the host's Intel Core i5-8365U passed through. The machine is pinned by its
   recorded CPU model, platform, logical CPU count and memory, and runs are only
   compared **on that machine**. A figure from another machine is context, never
   a baseline.
2. **The gate is manual and pre-release.** Before a release, the measurement
   driver runs on the reference VM and the result is recorded and
   compared with `perf/baseline.json`. It is **not** a per-PR CI job, so normal
   iteration stays fast.
3. **Everything is measured as p50/p95.** Startup, drawing/Indigo operations,
   the image filter and OCSR each report a median and a 95th percentile over
   repeated runs. A single value is not a measurement.
4. **OCSR cold first-load and warm inference are reported separately.** The cold
   model-pair load (the ~92 s observed on 2026-11) and warm inference are two
   distinct figures in the recorded baseline. **Only the warm figure gates**; the
   cold figure is reported so the install/first-use cost stays visible.
5. **The OCSR model pair preloads on model install/verify, not on the first
   Recognize.** Installing or verifying the models loads the encoder/decoder
   pair, so the first Recognize does not pay the cold load. The preload is
   bounded to the install/verify flow and falls back cleanly when the models are
   absent or fail to load.

The recorded form is a baseline artifact at `perf/baseline.json`: machine
metadata plus p50/p95 for every metric, and the regression thresholds derived
from it. `docs/harness/perf.md` is the run and gate guide: the reference machine,
how to run the driver, the artifact shape, the cold/warm split and the manual
pre-release procedure. Raw runs stay under `build/benchmarks/` and are never
committed.

## Alternatives considered

| Alternative                                                    | Why not                                                                                                                                                                                   |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Standard GitHub CI runner (4 vCPU / 16 GB EPYC)                | Faster than the hardware users actually run and not representative of a modest machine; it adds no signal over the reference VM for the target audience                                   |
| Bare-metal workstation (4 cores / 8 threads, 16 GB)            | The host machine is not the modest target; a VM with 2 cores / 4 threads and 2 GB can be shaped and reproduced independently of the host                                                  |
| Self-hosted CI runner on the VM                                | Adds runner registration and maintenance for no benefit: the gate is a manual pre-release run, so a local capture on the same VM is simpler and just as reproducible                      |
| Per-PR CI performance gate                                     | Every push pays a multi-minute benchmark on a shared runner; noisy neighbours and hardware drift produce false failures, so the gate gets ignored or disabled and iteration slows down    |
| Measure only warm OCSR inference                               | Hides the ~92 s first-Recognize cliff; the warm number looks healthy while the first user action stalls for over a minute                                                                 |
| Preload the OCSR pair at startup                               | Delays every launch, including sessions that never recognize, and competes with the backstage first paint; install/verify is the natural boundary where the user already waits for models |
| Baseline on several developer machines and compare across them | Measures the machine instead of the change; there is no stable reference to regress against                                                                                               |
| Record a single run instead of p50/p95                         | One sample cannot distinguish a regression from run-to-run noise                                                                                                                          |

## Consequences

- **Positive:** the baseline reflects a realistic modest machine instead of a
  server-class CI host; a delta is attributable to the change because the machine
  is pinned; the pre-release gate catches regressions without slowing normal
  iteration; the cold/warm split makes the OCSR first-use cost explicit instead
  of averaging it away; the first Recognize no longer pays the model-pair load.
- **Negative:** regressions can land on `develop` between releases and are only
  caught by the manual gate, so the gate must actually run before every release;
  the baseline is invalid on another machine, and changing the reference
  workstation requires a new baseline; the install/verify flow takes longer and
  holds the OCSR pair in memory after it finishes.
- **Follow-up:** ACT-02 builds the driver and the p50/p95 aggregation; ACT-03
  adds the install/verify preload and its tests; ACT-04 records
  `perf/baseline.json` and `docs/harness/perf.md` and adds the threshold check;
  ACT-05 replaces the ad-hoc latency findings in the docs with the recorded
  figures or links to them.

## References

- `docs/planning/architecture.md` §6.1 — performance measurement and gate.
- `docs/harness/perf.md` — run and gate guide.
- `perf/baseline.json` — recorded baseline artifact.
- Related ADRs: 0003 (dynamic ONNX Runtime loading), 0006 (OCSR parity gate),
  0012 (one toolchain source of truth).
