# 0014 — Calibrate the filter threshold and make OCSR confidence informational

- **Status:** accepted
- **Date:** 2026-12-07
- **Activity:** ACT-01 (US-08, calibration-policy)
- **Deciders:** Repository owner
- **Base line:** `develop` (1.x)

## Context

Two numbers decide whether an image reaches the editor, and both were taken from
the model toolchain rather than measured on Chemistry Draw inputs:

- the classifier threshold **`0.000089`**, copied with the toolchain's
  `runtime_default` preprocessing;
- the OCSR confidence threshold **`0.901`**, the in-domain hand-drawn value
  recorded in ADR 0006.

Neither has been calibrated against images the app actually sees. The classifier
score is a sigmoid over a logit, so a threshold picked on another population can
shift precision and recall without any code change; the OCSR number is a mean
token probability whose relationship to a _correct_ structure has never been
measured here.

The current gate has a second problem: a complete decode below `0.901` is
rejected with `422`, which throws away a usable structure and gives the user no
signal about _how_ uncertain the result was. Refusing a finished decode treats a
soft quality estimate as a hard validity check, and the number behind it is
provisional.

US-08 replaces guesswork with evidence: a labelled set with provenance, a
documented metric, a reproducible run and a before/after table. The decision has
to be taken before the driver is written, because it fixes the datasets, the
selection rule and the observable contract.

## Decision

Thresholds are calibrated on the **curated toolchain sets**, selected by a
documented metric, and the OCSR confidence becomes **informational**.

### 1. Calibration sets and provenance

The calibration population is the curated toolchain sets, not ad-hoc images and
not the frozen benchmark:

| Set             | Rows | Path (relative to the toolchain checkout)        | Source / provenance                                                                                        | Licence                                                                                                             |
| --------------- | ---- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Classifier      | 4000 | `data/benchmark/classifier-curated/labels.jsonl` | Zenodo **13378718**, curated into four classes                                                             | Record indicates **MIT with mixed image origins** — verify the original terms before redistribution                 |
| OCSR hand-drawn | 1400 | `data/benchmark/handdrawn-hdm/labels.jsonl`      | Zenodo **7617107** (DECIMER HDM)                                                                           | **CC-BY-4.0**                                                                                                       |
| OCSR printed    | 1400 | `data/curated/ocsr-printed.frozen1400.tar.zst`   | Frozen subset of HF `Keylab/OCSR-Benchmarks`: CLEF test (992) + JPO test (449), 1400 kept, seed `20260308` | HF aggregate **mixed-see-sources** — verify the original CLEF 2012 / JPO-ChemInfty-OSRA terms before redistribution |

The toolchain that produces these sets is **Apache-2.0** (commit
`c2265a6d83f3eb5a7ef0fd5df4741335627c5f20`). The frozen manifests
(`classifier.frozen.json`, `handdrawn.frozen.json`, `printed.frozen.json`) and
the benchmark registry (`data/manifests/benchmark_registry.json`) are the
authority for the row counts, the seed and each set's licence note. The datasets
and the toolchain live outside this repository and are never committed; the
calibration report records the provenance and the licence note of each set so the
inputs can be re-fetched and checked.

### 2. `pilot300` is excluded and stays the benchmark

The frozen `pilot300` IDs are **removed from the calibration population**. They
remain the parity benchmark (`docs/benchmarks/model-parity.md`, ADR 0006); a
threshold fitted on the benchmark would score itself. Calibration reads the
frozen manifests only to subtract `splits.pilot`, and the report must show the
resulting calibration row count and prove the two sets do not intersect.

This separation is part of the acceptance evidence, not a comment in the script:
the before/after table reports calibration rows **and** the pilot300 result, and
the run fails if a pilot id appears in the calibration population.

### 3. Classifier threshold: maximise F1 with a recall floor

The classifier threshold maximises **F1** subject to a **recall floor**
(default **`0.95`**). A miss (a real structure classified as `no-structure`)
costs the user the whole recognition flow, so recall is protected first; among
the points that meet the floor, F1 picks the precision/recall balance.

The report shows **F1, recall and precision before and after** the change, plus
the score distribution and the chosen threshold. It does not tune per image and
does not fit on the pilot300.

### 4. OCSR confidence is informational

OCSR confidence **never rejects a decode**. An incomplete decode still fails:
truncation is a different failure from uncertainty, and a partial SMILES is
never returned. The response carries the measurement so the caller can decide
what to do:

- `confidence` — the mean chosen-token probability;
- `confidence_threshold` — the manifest value, echoed;
- `below_threshold` — `confidence < confidence_threshold`.

`below_threshold: true` is a `200`, not an error. The threshold stays in the
manifest as a reported reference; changing it is an evidence-backed manifest
update, not a gate. The Ketcher compatibility flow keeps failing only on an
incomplete decode (and on the filter and conversion failures that already
exist).

### 5. Required artifacts

The calibration ships three artifacts and none of them may be invented:

1. a **reproducible command/script** (ACT-02) that regenerates the numbers from
   the curated sets;
2. the **before/after table** (ACT-04) with F1, recall and precision for the
   classifier and the confidence summary for OCSR;
3. the **`pilot300` separation proof** (ACT-04): the calibration row count, the
   excluded ids and the benchmark comparison.

Raw runs stay under `build/calibrate/` and are not committed. The chosen values
land in `model-catalog.json` and the docs only after the run exists; until then
`0.000089` and `0.901` stay _provisional_ and are labelled as such.

## Alternatives considered

| Alternative                                         | Why not                                                                                                                                                          |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Balanced accuracy                                   | Ignores which error the user feels. A balanced score can look healthy while recall drops below the point where real structures stop reaching the editor.         |
| Cost-weighted false negatives / false positives     | The costs are not known and would be invented. A recall floor plus F1 is explainable today; a cost matrix needs data the project does not have.                  |
| Keep the `0.901` OCSR rejection gate                | Drops complete, usable decodes on a provisional number and hides the uncertainty instead of reporting it. The user cannot tell "bad image" from "model unsure".  |
| Move OCSR to a hard gate after calibration          | Still conflates truncation with uncertainty; a calibrated threshold is not a correctness classifier, and a finished SMILES is worth showing with its confidence. |
| Calibrate on `pilot300`                             | The benchmark would fit its own threshold; every later parity number would be optimistic and the set would stop being an independent check.                      |
| Calibrate on ad-hoc screenshots                     | No provenance, no licence, no repeatable population; the result would not be reproducible or reviewable.                                                         |
| Pick the threshold from the score histogram by eye  | No documented metric, no before/after evidence, and it cannot be re-run after a model or preprocessing change.                                                   |
| Keep both thresholds untouched until a bigger study | Leaves a known-provisional gate in the release path and keeps discarding decodes for no measured reason.                                                         |

## Consequences

- **Positive:** the classifier threshold is chosen against a stated metric and a
  user-relevant constraint; the benchmark stays independent; a complete decode is
  no longer thrown away on a provisional number; the response exposes enough for
  the caller to surface uncertainty; every number in the report is reproducible
  from a pinned, licensed population.
- **Negative:** the calibration needs the external toolchain checkout and its
  curated archives, so it is not a self-contained repository test; the licence
  notes for the classifier and printed sets are "verify before redistribution",
  so the data cannot be shipped with the app; moving OCSR from reject to
  informational changes the Recognize failure surface and needs tests for the
  `below_threshold` response.
- **Follow-up:** ACT-02 builds the driver and the pure selection module; ACT-03
  removes the confidence rejection and returns `confidence_threshold` and
  `below_threshold`; ACT-04 runs the calibration, writes
  `docs/benchmarks/threshold-calibration.md`, updates `model-catalog.json` and
  records the before/after table and the pilot300 separation; ACT-05 replaces
  the remaining provisional claims in the docs with the measured values or a
  link to the report.

## References

- `docs/planning/contracts.md` §3.3–§3.5 — filter and OCSR response shapes.
- `docs/planning/architecture.md` §5.2 — recognition flow.
- `docs/benchmarks/model-parity.md` §2 — dataset provenance, licence notes and
  frozen split semantics.
- `docs/benchmarks/threshold-calibration.md` — calibration report (ACT-04).
- Toolchain manifests: `data/manifests/benchmark_registry.json`,
  `data/manifests/frozen/{classifier,handdrawn,printed}.frozen.json`.
- Related ADRs: 0006 (OCSR single-model parity), 0012 (single toolchain source
  of truth), 0013 (performance baseline and gate).
