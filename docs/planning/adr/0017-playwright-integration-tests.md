# 0017 — Adopt Playwright integration tests with mocked boundaries

- Trigger: dependency
- Status: accepted
- Date: 2026-12-21
- Activity: ACT-01 (US-001, e2e-contract)
- Deciders: Repository owner
- Base line: `develop` (1.x)

## Context

The 1.x line has repeatable coverage for the sidecar, packaging contracts and
pure frontend helpers, but the rendered UI flows — the file workflow, the
backstage, the Models dialog and the recognition states — are verified by the
manual checklist and by temporary local Playwright scripts that are recreated
per activity and never committed. That leaves no regression guard around React
rendering, Tauri IPC interaction and the model-setup/recognition state machine.

A full browser pass against the packaged Tauri app is expensive and brittle as
an every-run check: it needs a WebView driver, a built installer, a real
sidecar process, a ~324 MB model download and real ONNX inference. The same
forces make the real-model and installer flows unsuitable for every CI run.
Playwright also adds a new frontend devDependency and a browser download to CI,
so the choice is a dependency and architecture decision (ADR rules in
`docs/harness/conventions.md` §4).

## Decision

Adopt a pinned `@playwright/test` devDependency and a committed Playwright
integration suite (ADR trigger: dependency).

### 1. Runner and boundary

- Playwright drives the **Vite dev server** (`pnpm dev`) in Chromium, not the
  packaged Tauri app. The suite is a UI integration layer over the rendered
  React app.
- Test support in `e2e/support/` mocks only the app boundary:
  - Tauri IPC: dialogs (`open`/`save`), fs (`readTextFile`, `writeTextFile`,
    `readFile`, `writeFile`, `mkdir`, `rename`, `remove`, `stat`, `exists`),
    window (`destroy`, title), log, opener and the `indigo_port` host command.
  - Sidecar `/v2/*` HTTP: route or intercept responses with deterministic
    fixtures shaped like the contracts in `docs/planning/contracts.md` §3.
- Production code gains no test-only branches. The boundary mocks must change
  in the same activity as any contract they mirror.

### 2. Deterministic fixtures

Recognition and model setup states are driven by deterministic fixtures, never
by a real model download or ONNX inference. The automated states are: model
missing, downloading, verifying, ready, verify-corrupt, recognition success,
`below_threshold`, failure/503 and offline/timeout. The Playwright suite never
contacts Hugging Face, launches a real sidecar or uses a real filesystem.

### 3. Scope split: automated, gated and manual

- **Automated (committed, CI):** file workflow (new/open/save/export and close
  guard), backstage (Welcome/Open/Models/About navigation and recent/template
  surfaces), Models dialog states and the recognition states above.
- **Manual or gated:** packaged-app checks (installer, first-run, real sidecar,
  real model download/verify/repair/recognition and uninstall) and one
  real-model smoke. They stay out of the default suite so heavier checks never
  slow every CI run.
- **User-run VM validation:** Windows and Linux VM validation is manual
  validation with evidence recorded in `docs/harness/manual-checklist.md`.
  GitHub-hosted Windows CI already builds the NSIS installer; it is not the VM
  acceptance run.
- **CI:** Ubuntu CI installs Chromium explicitly and runs `pnpm test:e2e`
  without adding packaged-app or real-model checks. The existing Windows NSIS
  build job stays unchanged.

### 4. Dependency and commands

- `@playwright/test` is a pinned devDependency in `package.json` with the
  lockfile updated; it is not a runtime dependency and is not shipped in the
  app.
- The committed config is `playwright.config.ts`; the canonical command is
  `pnpm test:e2e`, with a targeted
  `pnpm exec playwright test <spec>` and a headed command for local debugging.

## Alternatives considered

| Alternative                                   | Why not                                                                                                                                                                         |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Drive the packaged Tauri app                  | Needs WebView drivers, a built installer, a real sidecar, a ~324 MB model download and real inference; slow and flaky as an every-run check. Packaged checks stay manual/gated. |
| Drive the Vite dev server with a real sidecar | Still needs a sidecar process, ports and model fixtures, and cannot exercise Tauri dialogs/fs/window/log/opener paths. Mocked boundaries give deterministic UI states.          |
| Keep temporary Playwright scripts only        | No committed regression guard; every activity recreates flows and evidence.                                                                                                     |
| Rely on Vitest and the manual checklist       | Vitest renders no React and mocks no Tauri; rendered flows have no repeatable automated coverage.                                                                               |
| Unpinned or latest Playwright                 | Breaks lockfile reproducibility and deterministic CI; the dependency stays pinned.                                                                                              |
| Run packaged and real-model checks every CI   | Slows every run and depends on network and model weights; the approved split keeps them manual/gated.                                                                           |

## Consequences

- **Positive:** fast, deterministic UI integration tests cover the rendered
  file workflow, backstage, Models dialog and recognition state machine without a
  Tauri build, sidecar process, network download or model weights; CI stays
  lightweight; manual checks focus on the packaged and real-model behavior they
  uniquely cover.
- **Negative:** mocked Tauri IPC and sidecar responses can drift from the real
  boundaries, so the mocks become a maintained contract seam; Playwright and
  Chromium add a devDependency and a CI browser-install step; the packaged
  app, real model download/verify/repair/recognition and VM behavior still need
  manual or gated evidence.
- **Follow-up:** ACT-02 adds `@playwright/test`, `playwright.config.ts`,
  `e2e/support/` and the smoke spec; ACT-03 adds the file/backstage/Models/
  recognition specs; ACT-04 wires Chromium and `pnpm test:e2e` into Ubuntu CI;
  ACT-05 expands the manual checklist for the user-run Windows/Linux VM
  validation and updates verification docs; ACT-06 records the evidence.

## References

- `docs/planning/contracts.md` §1, §3, §6.5 — Playwright test boundary and
  fixture contract.
- `docs/planning/architecture.md` §4, §6.2 — test boundaries and validation
  split.
- `docs/planning/stack.md` §4 — Playwright in the tooling table.
- `docs/planning/structure.md` §1–§2 — `e2e/` and `playwright.config.ts`
  layout.
- `docs/testing.md` §3, §6.2–§6.3 — test locations and Playwright suite.
- `docs/harness/testing.md` and `docs/harness/testing-notes.md` — harness test
  policy and commands.
- `docs/harness/manual-checklist.md` — user-run Windows/Linux VM validation.
- Related ADRs: 0009 (1.x workflow baseline), 0011 (Ketcher 3.21), 0016 (Zuro
  identity).
