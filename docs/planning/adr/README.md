# Architecture Decision Records

> Every decision that changes the foundation, a contract or a flow gets one
> numbered file here. The index is the source of truth.

## Rules

1. One decision per file: `NNNN-kebab-title.md`, zero-padded and sequential.
2. `0001` records that ADRs exist; never renumber it.
3. A superseded ADR stays in place with `status: superseded by NNNN`.
4. The file is written in the activity that takes the decision, in its
   documentation step, and the index row is added in the same change.
5. An ADR that describes existing behaviour says so: "reconstructed from the code
   on YYYY-MM-DD". It is a record, not evidence that the decision was reviewed
   when it was first taken.

## Index

| ADR                                                | Title                                                     | Status                     | Date       |
| -------------------------------------------------- | --------------------------------------------------------- | -------------------------- | ---------- |
| [0001](0001-record-architecture-decisions.md)      | Record architecture decisions                             | accepted                   | 2026-11-21 |
| [0002](0002-remove-imago-and-recognize-locally.md) | Remove Imago and recognize locally                        | accepted                   | 2026-11-21 |
| [0003](0003-dynamic-onnx-runtime-loading.md)       | Load ONNX Runtime dynamically                             | accepted                   | 2026-11-21 |
| [0004](0004-hugging-face-model-delivery.md)        | Deliver models from Hugging Face on demand                | accepted                   | 2026-11-21 |
| [0005](0005-ketcher-parametrizeurl-patch.md)       | Patch Ketcher per version through pnpm                    | superseded in part by 0011 | 2026-11-21 |
| [0006](0006-ocsr-single-model-parity.md)           | One hand-drawn OCSR model with a parity gate              | accepted                   | 2026-11-21 |
| [0007](0007-two-line-repository-model.md)          | Maintain two repository lines                             | accepted                   | 2026-11-21 |
| [0008](0008-adopt-two-stage-harness.md)            | Adopt the two-stage harness                               | accepted                   | 2026-11-21 |
| [0009](0009-update-1x-from-main-baseline.md)       | Update 1.x from the main 0.1.8 baseline                   | accepted                   | 2026-11-21 |
| [0010](0010-app-integration-and-model-surface.md)  | Integrate the backstage with the 1.x ML surface           | accepted                   | 2026-11-21 |
| [0011](0011-adopt-ketcher-321-on-1x.md)            | Adopt Ketcher 3.21.0 and Indigo 1.49.0 on 1.x             | accepted                   | 2026-11-28 |
| [0012](0012-single-toolchain-source-of-truth.md)   | One toolchain source of truth                             | accepted                   | 2026-11-28 |
| [0013](0013-performance-baseline-and-gate.md)      | Performance baseline on the CI runner class               | accepted                   | 2026-12-07 |
| [0014](0014-threshold-calibration.md)              | Calibrate thresholds, OCSR confidence is informational    | accepted                   | 2026-12-07 |
| [0015](0015-harness-cli-backed-storage.md)         | Harness state behind CLIs (JSON backlog and history)      | accepted                   | 2026-12-09 |
| [0016](0016-zuro-identity-contract.md)             | Adopt the Zuro identity contract                          | accepted                   | 2026-12-21 |
| [0017](0017-playwright-integration-tests.md)       | Adopt Playwright integration tests with mocked boundaries | accepted                   | 2026-12-21 |
| [0018](0018-privacy-safe-support-diagnostics.md)   | Privacy-safe support diagnostics, feedback and logging    | accepted                   | 2026-12-21 |
| [0019](0019-local-first-molecule-search.md)        | Local-first molecule search, PubChem proxy and placement  | accepted                   | 2026-12-21 |
| [0020](0020-tab-naming.md)                         | Tab naming from canvas content with local/online names    | accepted                   | 2026-12-22 |
| [0021](0021-responsive-layout.md)                  | Responsive layout for phone, tablet and desktop viewports | accepted                   | 2026-12-22 |

ADRs 0002–0007 were reconstructed from the code, the manifests and the existing
documentation on 2026-11-21. Their dates record the reconstruction, not the
original decision date; the original decisions were made during Phases A–D of
`docs/ROADMAP.md`.

## Template

Copy `adr-template.md` to `NNNN-<title>.md` and fill every section. Do not leave
a section as "TBD": an unanswered question is either an open question with an
owner or a reason the decision is not ready.
