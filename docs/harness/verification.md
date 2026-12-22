# Verification

> How Zuro decides that work is correct. The harness is the
> executable source of truth; this document explains the policy.

---

## 0. The stage decides what can run

`.harness/state.json` holds the stage. It is one-way.

`backlog.json` and `history.json` are the source of truth and are **read only
through the CLI** (`backlog list|get`, `history get|search`), so a list never
floods the context. `docs/harness/backlog.md` and `history.md` are generated from
them; `... render --check` fails when they drift.

| Stage         | Exists for                               | Cannot do                          |
| ------------- | ---------------------------------------- | ---------------------------------- |
| `planning`    | foundation, contracts, diagrams, backlog | code, tests, build, implementation |
| `development` | stories -> activities -> tasks           | return to planning                 |

A development command in `planning` exits with `[BLOCKED]`. It is not silently
skipped: the agent must not believe it verified something it did not.

The plugin (`.opencode/plugins/harness-guard.js`) blocks source edits while in
planning, and blocks edits outside a claimed activity's `touches` during a
batch.

---

## 1. Planning gates

| Gate                 | Proves                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| `startup-budget`     | `AGENTS.md` is under 16 KB (≈4k tokens)                                                                       |
| `planning-structure` | `docs/planning/{adr,c4,sequences}` exist                                                                      |
| `backlog`            | `backlog.json`/`history.json`/`tasks.json` validate; ADR files match their links; generated views are current |
| `planning-docs`      | foundation docs exist and are not placeholders                                                                |
| `puml`               | every diagram has balanced `@startuml`/`@enduml`                                                              |
| `docsgen-config`     | a documentation generator is configured                                                                       |

Running `--start-dev` re-runs them; a red foundation cannot enter development.

---

## 2. Development gates

| Gate        | Proves                                              | Step                                                   |
| ----------- | --------------------------------------------------- | ------------------------------------------------------ |
| `format`    | formatting is stable                                | all                                                    |
| `lint`      | static rules pass (including docblocks)             | all                                                    |
| `type`      | types/contracts compile                             | iteration, activity, story                             |
| `test`      | behavior is covered                                 | iteration (targeted), activity (targeted), story (all) |
| `build`     | the production artifact exists                      | story                                                  |
| `contract`  | the artifact matches its public shape               | story                                                  |
| `structure` | tree/naming/forbidden patterns hold                 | all                                                    |
| `docs`      | harness docs exist and are not placeholders         | iteration, activity, story                             |
| `docsgen`   | the documentation generator runs                    | activity, story                                        |
| `docblocks` | optional extra docblock check                       | activity, story                                        |
| `touches`   | no changed files fall outside the batch's `touches` | activity                                               |

Docblocks are enforced by the linter first: enable the project's doc-comment
rules (`eslint-plugin-jsdoc`, Ruff `D`/`pydoclint`, `missing_docs` +
`-D warnings`, `revive`, Checkstyle Javadoc). Without those rules the
documentation policy is a lie.

---

## 3. Steps and commands

| Command                                               | Step      | Runs                                                                    |
| ----------------------------------------------------- | --------- | ----------------------------------------------------------------------- |
| `node .harness/scripts/harness.mjs --planning`        | planning  | planning gates                                                          |
| `node .harness/scripts/harness.mjs --fast`            | iteration | changed format/lint + structure                                         |
| `node .harness/scripts/harness.mjs`                   | iteration | changed format/lint + affected type + targeted tests + structure + docs |
| `node .harness/scripts/harness.mjs --activity ACT-xx` | activity  | iteration + docsgen + touches                                           |
| `node .harness/scripts/harness.mjs --story US-xxx`    | story     | all gates + build + contract + full tests + docsgen + approval          |
| `node .harness/scripts/harness.mjs --explain`         | —         | prints the gate set, runs nothing                                       |

Exit codes:

- `0` green.
- `1` failed.
- `3` story gates green but **user approval is missing**. This is the human
  boundary, not an error to bypass.

---

## 4. The story boundary

1. All activities of the story are `done`.
2. The story is `awaiting-approval` in the backlog:
   `node .harness/scripts/backlog.mjs status US-xxx awaiting-approval`.
3. `--story` runs the full gate. If it exits `3`, present the evidence and ask.
4. On approval: `--approve-story US-xxx --by <name>`, then `--story` again.
5. Archive with `node .harness/scripts/backlog.mjs save US-xxx --summary "..."`. That writes the
   entry in `history.json`, removes the story from the backlog and clears its
   activities. `done` is not a backlog status: closing without archiving is
   rejected.

An agent can never approve. There is no reviewer role to outsource it to.

Ad-hoc work (`node .harness/scripts/task.mjs add|start|done`) skips this boundary on purpose: a
chore is not a product capability. It still runs `--fast` / `--changed`.

---

## 5. Parallelism

`--schedule` turns `dependsOn` + `touches` into batches:

- A batch is a set of pending activities whose dependencies are done and whose
  `touches` do not overlap.
- Activities inside a batch run in parallel, one executor each.
- Batches run sequentially.

Rules:

- A batch of N requires N executors launched in one message.
- Each executor claims before editing (`--claim`). The plugin blocks edits until
  all N claims exist, so serial execution cannot silently pass.
- Activity verification is serial, after the executor returns.
- Missing `touches` means the activity runs alone.

---

## 6. Documentation as a system

- Planning docs are hand written and **stay editable** in development.
- In-code docblocks are the source of truth for what the code does.
- The generator (`bash scripts/docsgen.sh`) produces the readable docs; output is build
  output.
- `backlog.md` and `history.md` are generated from JSON, never edited by hand.
- A decision change writes an ADR **only if a trigger applies**, and updates the
  affected planning doc or diagram in the same activity. The gate checks the
  sections, the `Trigger:` line and the story link.

---

## 7. Zuro gates

Concrete commands behind the gates (unchanged by the engine move):

| Gate      | Command                                                                                                                |
| --------- | ---------------------------------------------------------------------------------------------------------------------- |
| `format`  | `pnpm run format:check`, `cargo fmt --all --check`                                                                     |
| `lint`    | `pnpm run lint`, `cargo clippy --workspace --all-targets -- -D warnings`, `shellcheck --severity=warning scripts/*.sh` |
| `type`    | `pnpm run typecheck` (`tsc --noEmit`), `cargo check --workspace --all-targets`                                         |
| `test`    | `bash scripts/harness-test.sh full` (Vitest, `node:test`, sidecar cargo tests)                                         |
| `build`   | `pnpm build`                                                                                                           |
| `docsgen` | `bash scripts/docsgen.sh` (TypeDoc + rustdoc; alias `pnpm run docs:gen`)                                               |

- There is no separate `contract` gate: packaging and public contract tests
  run inside the `test` gate through `scripts/lib/*.test.mjs`. Model-gated
  tests self-skip with an explicit `[SKIP]` when `models/` or the ONNX
  Runtime library are absent.
- **Docblocks**: `node scripts/check-docblocks.mjs` fails only on new or
  changed symbols; legacy debt is baselined in
  `docs/harness/docblock-baseline.txt` with its burn-down in
  `docs/harness/docstring-debt.md`. Rust modules use `//!`, public items
  `///`, exported TypeScript symbols JSDoc.
- **Packaging**: packaging changes additionally need `task packages` and the
  payload checks in `docs/planning/contracts.md`; Windows packaging is
  validated by the `windows` CI job. `ci.yml` is the build/test gate for both
  maintained lines (`main` and `develop`, ADR 0012) and is not a substitute
  for the local `--story` gate.
- **Lint scope hygiene** (from the US-01 close, ACT-08): `docs/generated/` is
  TypeDoc output and stays out of ESLint scope; `.opencode/**` and
  `.harness/scripts/**` get Node globals. Generated docs are never linted as
  authored source, and the generated harness views (`backlog.md`, `history.md`)
  stay out of Prettier because they are byte-checked against their JSON.
- The branch model still applies to parallelism: a batch names its base line
  and never mixes `main` and `develop` work.

### 7.1 Playwright browser suite and VM validation (US-001)

The committed Playwright suite (ADR 0017) drives the Vite dev server in
Chromium with mocked Tauri IPC and sidecar `/v2/*` fixtures. Install Chromium
once per machine or CI, then run the suite:

```bash
pnpm exec playwright install chromium
pnpm test:e2e
pnpm exec playwright test e2e/<spec>.spec.ts   # one spec
```

- **Ubuntu CI (automated):** installs Chromium explicitly and runs
  `pnpm test:e2e`; it does not add packaged-app or real-model checks. The
  existing Windows CI job keeps building the NSIS installer
  (`zuro-windows-nsis`).
- **Manual or gated:** packaged-app checks (installer, first-run, real sidecar,
  real model download/verify/repair/recognition, uninstall) and the one
  real-model smoke stay manual or gated so heavier checks never slow every CI
  run.
- **VM evidence required:** Windows and Linux VM validation is user-run; its
  evidence must be recorded in `docs/harness/manual-checklist.md` ("Zuro US-001
  VM validation (Windows and Linux)") with the platform/runner/date/package/
  result/findings table filled before story approval. Pending markers are not
  cleared by unit, Playwright or CI results.

---

## 8. Costs and anti-patterns

- `--fast` is the edit loop. Do not run `--story` after every edit.
- At most two story-level runs per story: one for evidence, one to confirm after
  approval. A third needs a reason.
- Do not run gates while an executor is editing.
- Do not run `docsgen` on every save; activity and story close are enough.
- A false green is worse than a false red: when a gate is not configured, the
  harness says so; it does not pretend.

---

## 9. Acceptance for this harness

- [ ] `--planning` is green on the foundation.
- [ ] `--planning` fails when `backlog.md`/`history.md` drift from their JSON.
- [ ] `--planning` fails when `AGENTS.md` exceeds 16 KB.
- [ ] `backlog list` prints ids, statuses and titles only (no value/acceptance).
- [ ] `backlog get US-001` prints one story, including its ADRs.
- [ ] `backlog save` fails without `awaiting-approval` and without approval.
- [ ] `backlog save` archives the story and removes it from the backlog.
- [ ] `history get last` returns the newest entry; `history get 2` the newest two.
- [ ] `history search "text"` matches case-insensitively.
- [ ] `task add|start|done` never writes a history entry.
- [ ] Linking an ADR with a mismatched `Trigger:` fails.
- [ ] Reading `.harness/backlog.json` with the read tool is blocked.
- [ ] `--activity` in planning exits non-zero with `[BLOCKED]`.
- [ ] `--start-dev` without `--user-approved` fails.
- [ ] `--schedule` prints parallel batches for independent activities.
- [ ] `--claim` rejects an activity outside the current batch.
- [ ] `--activity` fails when a file outside `touches` changed.
- [ ] `--story` exits `3` without approval.
- [ ] `--story` passes after `--approve-story`.
- [ ] The plugin denies source edits in planning.
- [ ] The plugin denies edits until the batch is fully claimed.
- [ ] `node --test .harness/scripts/harness-lib.spec.mjs` is green in under 1 s.
