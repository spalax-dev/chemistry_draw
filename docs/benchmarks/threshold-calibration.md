# Threshold calibration — classifier filter and OCSR confidence

> **Status: measured (2026-12-08).** Run `act04-classifier` (full calibration
> split) and `act04-ocsr` (300 rows per OCSR set). The classifier manifest
> threshold moves from `0.000089` to `0.9999986834981792`; the OCSR
> `confidence_threshold` stays `0.901` as an informational warning cut. Every
> number below comes from the raw runs under `build/calibrate/` and is
> reproducible with the command in Section 9.

This report is the ACT-04 artifact of US-08. The policy that fixes the datasets,
the selection metric and the informational OCSR contract is ADR 0014. This
document records what was measured, not a new decision.

## 1. Decision

| Value                   | Before               | After                | Where                |
| ----------------------- | -------------------- | -------------------- | -------------------- |
| Classifier threshold    | `0.000089`           | `0.9999986834981792` | `model-catalog.json` |
| OCSR confidence warning | `0.901`              | `0.901` (unchanged)  | `model-catalog.json` |
| OCSR confidence effect  | reject below `0.901` | informational        | sidecar (ACT-03)     |

The classifier threshold lives in **score space**: the sidecar predicts
`structure` exactly when `score <= threshold`, so a candidate threshold includes
every row at or below it. The selected value maximises F1 subject to a recall
floor of `0.95` over the full binary calibration split. The OCSR confidence is
the mean chosen-token probability; it is reported, never used to reject a
complete decode. An incomplete decode still fails.

## 2. Datasets and provenance

The datasets and the toolchain live in a checkout outside this repository and
are never committed. `$TOOLCHAIN` below is the `decimer-onnx-toolchain`
checkout; paths are relative to it.

| Set             | Rows (frozen) | Root (relative to `$TOOLCHAIN`)                                                 | Source / provenance                                                                                         | Licence                                                                                                                        |
| --------------- | ------------: | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Classifier      |          4000 | `data/benchmark/classifier-curated` (`labels.jsonl` + `classified/`)            | Zenodo **13378718**; 16000 classified images, frozen as a stratified 1000-per-class subset, seed `20260308` | Record indicates **MIT with mixed image origins** — the original terms are not cleared for redistribution; see the licence gap |
| OCSR hand-drawn |          1400 | `data/benchmark/handdrawn-hdm` (`labels.jsonl` + `DECIMER_HDM_Dataset_Images/`) | Zenodo **7617107** (DECIMER Hand-drawn Molecules, DOI `10.5281/zenodo.7617107`); 5088 images, frozen 1400   | **CC-BY-4.0** per the Zenodo record                                                                                            |
| OCSR printed    |          1400 | `data/benchmark/hf-clef` + `data/benchmark/hf-jpo` (`labels.jsonl` per subset)  | HF `KohlbacherLab/OCSR-Benchmarks` (Keylab); CLEF test 992 + JPO test 449, frozen 1400, seed `20260308`     | HF aggregate **mixed — see sources**; verify the original CLEF 2012 / JPO-ChemInfty-OSRA terms before redistribution           |

Frozen-split authority: `data/manifests/frozen/{classifier,handdrawn,printed}.frozen.json`
and `data/manifests/benchmark_registry.json`. The printed frozen manifest draws
965 CLEF and 435 JPO IDs from the 992 + 449 available. The toolchain itself is
**Apache-2.0** at commit `c2265a6d83f3eb5a7ef0fd5df4741335627c5f20`.

Input hashes read by the classifier run:

| Input                     | SHA-256                                                            |
| ------------------------- | ------------------------------------------------------------------ |
| `classifier.frozen.json`  | `27304f11f2613f17780f044e52441a408254898a11ccaed89b9adaf885f43621` |
| classifier `labels.jsonl` | `c18023b791b39d74bd0621ea033e3b19d158267c24737624a20dbb409ac8bac1` |
| classifier pilot300 file  | `fa6ab2c58c9d0e22eb5a6be2622516bd009c60ca54cf2e16cb68b45c20292f82` |

### Licence gaps (recorded, not invented)

1. **Classifier (Zenodo 13378718).** The record indicates MIT, but the images
   come from mixed origins. MIT covers the record's own material; it is not a
   clearance of every source image. The set must not be redistributed with the
   app until those terms are verified.
2. **Printed OCSR (`KohlbacherLab/OCSR-Benchmarks`).** The HF dataset reports a
   mixed licence that defers to the sources. The CLEF 2012 and
   JPO-ChemInfty-OSRA terms have not been verified in this run. The frozen
   archive stays outside the repository and is used for evaluation only.

No licence text is asserted here beyond what the source records and the
toolchain manifests state.

## 3. Benchmark separation (`pilot300` excluded)

The frozen `pilot` split stays the parity benchmark (`docs/benchmarks/model-parity.md`).
A threshold fitted on it would score itself, so it is removed from the
calibration population before any request is made.

The driver removes the union of:

1. `splits.pilot` from each frozen manifest (300 IDs per set);
2. the historical `data/benchmark/pilot/*.pilot300.json` IDs. The classifier
   file stores absolute paths, normalised to `category/filename`; this catches
   118 current calibration rows that belong to the historical pilot but not to
   the current frozen pilot (8 more historical IDs overlap the frozen pilot).

| Set        | Frozen | Excluded (pilot) | Calibration rows | Requested |
| ---------- | -----: | ---------------: | ---------------: | --------: |
| classifier |   4000 |              418 |             3582 |      3582 |
| hand-drawn |   1400 |              300 |             1100 |       300 |
| printed    |   1400 |              300 |             1100 |       300 |

Classifier detail: 300 frozen-pilot hits + 126 historical-pilot hits (8 of them
already in the frozen pilot, so 118 historical-only) = 418 unique rows removed
from a union of 592 IDs. Proof from `details.jsonl`:

- 4000 detail rows = 3582 scored rows + 418 rows with `excluded: "pilot"`;
- scored and excluded ID sets do not intersect (intersection `0`);
- none of the 418 excluded rows carries a `score`;
- the excluded categories are 92 `one_molecule`, 113 `several_molecules`, 106
  `other` and 107 `reactions`.

The 300 hand-drawn and 300 printed pilot IDs are likewise absent from their
calibration rows and carry no `confidence` in `details.jsonl`.

## 4. Method

### 4.1 Classifier

1. Build the release sidecar after ACT-03 and start it on loopback with the
   installed models and ONNX Runtime. No network is used.
2. Call `POST /v2/filter/classify` once per frozen classifier image. The
   response echoes the manifest threshold; the driver asserts that
   `score <= threshold` reproduces the returned category, so the score space and
   the comparison direction are verified on every row.
3. Map `one_molecule`/`several_molecules` to `structure` and `other` to
   `no-structure`. `reactions` has no binary label and is dropped from the
   metric but still classified and counted.
4. Build the precision/recall curve over the distinct scores in ascending order
   (`score <= threshold` includes the row) and select the point with the highest
   F1 among points whose recall is at least `0.95`. An F1 tie keeps the lowest
   threshold. If no point reaches the floor, the run fails instead of inventing
   a value.
5. Evaluate the installed manifest threshold with the same counts for the
   "before" side of the table.

The recall floor protects the user-visible failure: a real structure classified
as `no-structure` stops the recognition flow. Among the points that satisfy the
floor, F1 picks the balance.

### 4.2 OCSR confidence

1. Call `POST /v2/ocsr/recognize` for a documented sample of each OCSR set.
2. Record `confidence`, `incomplete`, the echoed `confidence_threshold` and
   `below_threshold`. A complete decode returns `200` even below the warning
   cut; an incomplete decode returns `422` and never a partial SMILES.
3. Report nearest-rank percentiles (`p10`, `p50`, `p90`, `p95`), the mean and the
   fraction strictly below `0.901` (the gate comparison is strict, so a value
   exactly at the threshold is accepted).

## 5. Sample sizes

- **Classifier:** the full calibration split after pilot exclusion — 3582
  requests, of which 2689 are binary rows (1795 `structure`, 894
  `no-structure`) and 893 are reactions. The threshold is selected on the full
  set, not a sample.
- **OCSR:** 300 rows per set, taken as the first 300 frozen rows after pilot
  exclusion (1100 available per set). The measured mean decode time in this run
  was about 3.0 s (maximum 37.0 s), so a full 1100-per-set run would take roughly
  1.8 h of CPU for a distribution that does not decide a gate. The 300-per-set
  sample is sufficient for percentiles and the below-threshold fraction. The
  sample size is recorded in `summary.json` (`rows`, `gate.n`) so the percentiles
  are read against a known denominator. The OCSR numbers are descriptive, not a
  hard-gate calibration.

## 6. Classifier before/after

Installed manifest threshold (`models/manifest.json`) against the selected
point, both evaluated on the same 2689 binary calibration rows:

| Metric            | Before `0.000089`    | After `0.9999986834981792` | Δ       |
| ----------------- | -------------------- | -------------------------- | ------- |
| Precision         | 0.9934               | 0.7491                     | −0.2442 |
| Recall            | 0.6680               | 0.9632                     | +0.2953 |
| F1                | 0.7988               | 0.8428                     | +0.0440 |
| TP / FN / FP / TN | 1199 / 596 / 8 / 886 | 1729 / 66 / 579 / 315      | —       |

The selection is driven by the recall floor: the unconstrained F1 maximum is at
threshold `0.42214513885139415` (F1 `0.8957`, recall `0.8613`), which fails the
`0.95` floor. The measured score distribution explains the cost: 1795 structure
rows have a median score of `4.88e-07`, but about 10% sit at `0.99979` or above,
overlapping the `no-structure` rows (median `0.99928`). Reaching 95% recall
therefore admits most negatives too, and precision falls to `0.7491`. That is
the accepted trade under ADR 0014; the filter becomes permissive, and the
recognition flow keeps its chance to see real structures.

The full 2675-point curve is `build/calibrate/act04-classifier/classifier-curve.json`.

## 7. OCSR confidence summary

The sample is the first 300 frozen rows after pilot exclusion per set. The
driver's generic `--limit` warning calls this a smoke test; for OCSR the cap is
the documented sample for an informational distribution, not a provisional
classifier measurement. Complete decodes carry a confidence; the 7 incomplete
printed decodes return `422`, carry no SMILES and no confidence, and are excluded
from the confidence denominator. The gate column counts complete decodes with
`confidence < 0.901`.

| Confidence metric                      | Hand-drawn (n=300) | Printed (n=293 complete of 300) |
| -------------------------------------- | -----------------: | ------------------------------: |
| Complete / incomplete                  |            300 / 0 |                         293 / 7 |
| min                                    |             0.6675 |                          0.7242 |
| p10                                    |             0.8798 |                          0.9005 |
| p50                                    |             0.9635 |                          0.9872 |
| mean                                   |             0.9465 |                          0.9656 |
| p90                                    |             0.9882 |                          0.9962 |
| p95                                    |             0.9907 |                          0.9972 |
| max                                    |             0.9973 |                          0.9981 |
| Below `0.901` (rejected before ACT-03) |         38 (12.7%) |                      30 (10.2%) |
| Response carried `below_threshold`     |       300 (100.0%) |                    293 (100.0%) |

| Metric                                    | Before            | After             |
| ----------------------------------------- | ----------------- | ----------------- |
| Hand-drawn decodes rejected on confidence | 38 of 300 (12.7%) | 0 (informational) |
| Printed decodes rejected on confidence    | 30 of 293 (10.2%) | 0 (informational) |

The response check passed on every complete decode: all 593 carried
`confidence_threshold` and `below_threshold`, the echoed threshold was `0.901`
in every case, and `below_threshold` matched `confidence < 0.901` with zero
mismatches. Incomplete decodes still fail as intended.

The `confidence_threshold` stays `0.901`. The sample shows a broad, left-tailed
distribution and 10–13% of complete decodes below the cut, but this run does not
map confidence to structural correctness, so it does not justify a different
warning boundary. The number remains an informational reference, not a gate.

## 8. Run identity

| Field          | Classifier run                                                                                      | OCSR run             |
| -------------- | --------------------------------------------------------------------------------------------------- | -------------------- |
| Run id         | `act04-classifier`                                                                                  | `act04-ocsr`         |
| Date (UTC)     | 2026-12-08T02:21:25Z                                                                                | 2026-12-08T02:32:06Z |
| Groups         | `classifier`                                                                                        | `ocsr`               |
| Recall floor   | `0.95`                                                                                              | not applicable       |
| Limit          | none (full split)                                                                                   | `300` per OCSR set   |
| Toolchain      | `c2265a6d83f3eb5a7ef0fd5df4741335627c5f20`                                                          | same                 |
| Sidecar        | release `indigo-server`, SHA-256 `b3c2ecc088c0a295d33b5a34fd4e152501ec50215e340f57e5a068e769340b25` | same                 |
| Model manifest | `3285418602e2b88fcbb2afeb65a15bab1c00f3d665549e197ffe783cc1bac08a`                                  | same                 |
| Machine        | Intel Core i5-8365U, 8 logical CPUs, Linux 7.3.6                                                    | same                 |

The sidecar binary was rebuilt after ACT-03 with
`LD_LIBRARY_PATH=$PWD/src-tauri/lib/linux-x86_64 cargo build --release -p indigo-server --bin indigo-server`.
Raw runs stay under `build/calibrate/` and are not committed.

## 9. Reproduce

```bash
cargo build --release -p indigo-server --bin indigo-server
pnpm calibrate:thresholds:classifier
pnpm calibrate:thresholds:ocsr -- --limit 300
```

Or with an explicit output directory:

```bash
node scripts/calibrate/thresholds.mjs --groups classifier --out build/calibrate/act04-classifier
node scripts/calibrate/thresholds.mjs --groups ocsr --limit 300 --out build/calibrate/act04-ocsr
```

The classifier command writes `summary.json`, `report.md`, `details.jsonl` and
`classifier-curve.json`. The OCSR command writes `summary.json`, `report.md` and
`details.jsonl`. Raw output must not be committed.

## 10. Limitations and follow-ups

- The classifier and printed-set licence terms are not cleared for
  redistribution (Section 2). The datasets stay external and evaluation-only.
- The OCSR figures are a 300-per-set sample; they describe the confidence
  distribution and the warning cut, not a correctness classifier. Confidence is
  informational and does not reject a complete decode.
- The selected classifier threshold is a measured operating point for the
  shipped model and preprocessing pair. A model, preprocessing or population
  change requires a new run; the value is not portable on its own.
- The OCSR `confidence_threshold` remains `0.901` because the sample does not
  support a different warning cut with evidence; it is reported, not enforced.

## References

- ADR 0014 — threshold calibration policy.
- `docs/planning/contracts.md` — filter and OCSR response shapes.
- `docs/benchmarks/model-parity.md` — pilot300 benchmark and dataset notes.
- `build/calibrate/act04-classifier/` and `build/calibrate/act04-ocsr/` — raw
  runs (not committed).
