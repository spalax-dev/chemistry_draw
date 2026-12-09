# Harness Structure

> Where every harness file lives, what belongs in each folder, and how to add
> one. Product code layout is in `docs/planning/structure.md`.

---

## 1. Tree

```text
AGENTS.md                          entry point and contract
.harness/
  state.json                       stage (tracked)
  backlog.json                     user stories (tracked, CLI-only)
  history.json                     durable record (tracked, CLI-only)
  tasks.json                       ad-hoc work (local)
  activities.json                  activities of the active story (local)
  *.schema.json                    JSON contracts (tracked)
  schedule.json                    computed batches (local)
  claims/                          active executor claims (local)
  approvals.json                   recorded user approvals (local)
  scripts/                         engine, lib, spec, bootstrap, CLIs
.opencode/agent/                   orchestrator and executor roles
.opencode/plugins/                 harness-guard protocol enforcement
docs/planning/                     product foundation (tracked)
docs/harness/                      harness contract and policy (tracked, incl. generated views)
scripts/                           project scripts (packaging, gate helpers)
docs/generated/                    generated documentation (ignored)
```

| Path                                    | Holds                                              |
| --------------------------------------- | -------------------------------------------------- |
| `AGENTS.md`                             | Entry point and hard rules                         |
| `.harness/backlog.json`                 | User stories (CLI-only: `backlog list              | get`) |
| `.harness/history.json`                 | Durable record, newest first (CLI-only)            |
| `.harness/tasks.json`                   | Ad-hoc work, never archived (local)                |
| `.harness/activities.json`              | Activities of the active story (local)             |
| `.harness/state.json`                   | Stage (tracked)                                    |
| `.harness/schedule.json`                | Computed batches (local)                           |
| `.harness/claims/`                      | Active executor claims (local)                     |
| `.harness/approvals.json`               | Recorded user approvals (local)                    |
| `.opencode/agent/`                      | Orchestrator and executor roles                    |
| `.opencode/plugins/`                    | `harness-guard.js` protocol enforcement            |
| `docs/planning/`                        | Foundation: overview, architecture, stack, C4, ADR |
| `docs/harness/`                         | How verification and the harness work              |
| `.harness/activities.schema.json`       | JSON Schema for `.harness/activities.json`         |
| `.harness/scripts/harness.mjs`          | Engine                                             |
| `.harness/scripts/harness-lib.mjs`      | Pure scheduling/backlog logic                      |
| `.harness/scripts/harness-lib.spec.mjs` | Engine logic tests                                 |
| `.harness/scripts/build_harness.mjs`    | Bootstrap of local state                           |
| `docs/harness/backlog.md`, `history.md` | Generated views (never hand-edited)                |
| `docs/generated/`                       | Generated documentation site (ignored)             |

Product code lives in `src/`, `src-tauri/src/` and `src-tauri/sidecar/`; its
tree is documented in `docs/planning/structure.md`. Generated output lives under
`build/`, `target/`, `dist/`, `models/`, `.ort/` and `src-tauri/lib/`.

---

## 2. Dependency direction

```text
`.harness/backlog.json` (via the `backlog` CLI)  ->  .harness/activities.json  ->  schedule  ->  executors  ->  gates
                     ^                                  |
                     |                                  v
              user approval  <--  history (`docs/harness/history.md`, generated)  <-  session state (`--stage`)
```

- the backlog (via `node .harness/scripts/backlog.mjs list`) is user-owned.
- `.harness/activities.json` is derived from one story and is orchestrator-owned.
- The schedule is computed, never hand written.
- Executors only write inside their `touches`.
- Gates prove the result; the user approves it.

---

## 3. Adding a file

| File kind             | Home                                   | Rule                                                                       |
| --------------------- | -------------------------------------- | -------------------------------------------------------------------------- |
| Harness command       | `.harness/scripts/harness.mjs`         | Add the flag to `printHelp` and the tests                                  |
| Pure logic            | `.harness/scripts/harness-lib.mjs`     | Unit test in the spec file first                                           |
| Orchestrator behavior | `.opencode/agent/main-orchestrator.md` | Keep state ownership and branch rules                                      |
| Executor behavior     | `.opencode/agent/task-executor.md`     | Keep the document/test/implement loop                                      |
| Planning artifact     | `docs/planning/`                       | Stories stay in the backlog (via `node .harness/scripts/backlog.mjs list`) |
| Decision              | `docs/planning/adr/`                   | One decision, indexed                                                      |
| Harness policy        | `docs/harness/`                        | Keep this file true                                                        |

If a file does not fit, the structure is wrong, not the folder.

---

## 4. Forbidden

- A hand-written feature spec next to the code (docstrings are the source).
- Generated docs edited by hand or committed.
- State files written by an executor.
- A second harness entry point.
- A batch executed serially.
- A story closed without recorded approval.
- A git worktree, or a branch based on the wrong support line.
- Vendored native libraries, ONNX Runtime, or model weights.

---

## 5. Definition of done

- [ ] The file lives in its documented home.
- [ ] The engine change has a unit test.
- [ ] The docs that describe the tree are still true.
- [ ] `node --test .harness/scripts/harness-lib.spec.mjs` is green.
