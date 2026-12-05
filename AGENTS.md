# AGENTS.md — Chemistry Draw (0.x line)

> Agent navigation map. Read only what you need (progressive disclosure).
> Two stages, one direction: **PLANNING → DEVELOPMENT**.

## Before start

1. `node scripts/harness.mjs --stage` — prints the stage. Do not guess it.
2. Run the current stage checks:
   - `planning` → `node scripts/harness.mjs --planning`
   - `development` → `node scripts/harness.mjs --fast`
3. If anything is red, **STOP** and resolve the environment. A red environment
   is not a starting point.
4. Read `progress/current.md` and `BACKLOG.md`.
5. In `development`, read `activities.json` and run
   `node scripts/harness.mjs --schedule`.
6. Before creating a branch, choose its target line (see the branch model).

## Branch model (mandatory)

Chemistry Draw has two maintained lines. Choose the target line before creating
any branch or writing any code:

- **`main` — 0.x support.** This file and this foundation describe it: bug
  fixes, maintenance and releases for the line users run today.
- **`develop` — 1.x integration.** Imago removal, ONNX/OCSR and the ML path. Do
  not add 1.x work to `main`.

Rules:

- Create the story/activity branch from the **target line**. The base line is
  also the merge target: ask which one (`main` or `develop`) when the story is
  picked, and confirm it at close. Never assume `develop`.
- Work in the **main checkout**. Do not create git worktrees.
- Record the base branch in `progress/current.md` before starting.
- Merge the story back to the same line only after the user approves it. Do not
  cross-merge `main`/`develop` unless the user explicitly asks; port an
  individual fix with a cherry-pick and preserve each line's content.

## Backlog ownership (mandatory)

`BACKLOG.md` is the single source of truth and is **edited only on `main`**. The
`develop` line carries an identical, read-only copy because its harness needs it;
never edit it on `develop` or on a story branch.

- After any backlog change, port it: on `develop`, `git checkout main -- BACKLOG.md`.
- Every story declares `- line: main` or `- line: develop`. The harness refuses to
  schedule a story that belongs to the other line.
- ID ranges: `US-1xx` is 0.x (`main`), `US-0xx` is 1.x (`develop`). Never reuse a
  number across lines.
- A story's `line` decides the branch it is based on and merged back to.
- GitHub Issues and Projects are a generated mirror of this file, never a second
  source of truth. The `backlog-sync` workflow mirrors the issues automatically
  on every push to `main`; refresh the Project board manually with
  `node scripts/backlog-sync.mjs --apply --project 1`.

## Repo map

| Path                               | When read                                     |
| ---------------------------------- | --------------------------------------------- |
| `BACKLOG.md`                       | always; user stories                          |
| `.harness/state.json`              | always; the current stage                     |
| `docs/planning/overview.md`        | understand the product                        |
| `docs/planning/architecture.md`    | before any design decision                    |
| `docs/planning/stack.md`           | technology choices                            |
| `docs/planning/contracts.md`       | before touching an interface                  |
| `docs/planning/structure.md`       | before creating files/folders                 |
| `docs/planning/c4/*.puml`          | system context, containers                    |
| `docs/planning/sequences/*.puml`   | flows you are about to change                 |
| `docs/planning/adr/`               | decisions already taken                       |
| `docs/harness/development.md`      | stage and story workflow                      |
| `docs/harness/verification.md`     | gates and commands                            |
| `docs/harness/manual-checklist.md` | the 0.x manual checks                         |
| `docs/harness/testing.md`          | before writing tests                          |
| `docs/harness/testing-notes.md`    | the 0.x suite inventory                       |
| `docs/harness/structure.md`        | where harness files live                      |
| `docs/harness/git-tracking.md`     | tracked vs ignored                            |
| `docs/history/0x-checkpoints.md`   | historical verification evidence (not policy) |
| `activities.json`                  | the selected story's plan                     |
| `progress/current.md`              | live session state                            |
| `progress/history.md`              | past context                                  |
| `scripts/harness.mjs`              | verification engine                           |
| `scripts/harness-lib.mjs`          | scheduling and backlog logic                  |
| `.opencode/agent/`                 | role definitions                              |
| `.opencode/plugins/`               | protocol enforcement                          |
| `README.md`, `docs/TOOLCHAIN.md`   | product overview and toolchain                |
| `docs/commit-policy.md`            | commit types and release semantics            |
| `src/`                             | React 18 + Ketcher frontend                   |
| `src-tauri/src/`                   | Tauri host: lifecycle, commands, logging      |
| `src-tauri/sidecar/`               | `indigo-server`: axum, Indigo FFI, Imago job  |
| `src-tauri/lib/<platform>/`        | generated native libs (ignored)               |
| `scripts/`                         | harness, packaging, native-lib tooling        |
| `patches/`                         | Ketcher patches applied at install            |
| `Taskfile.yml`                     | project-owned task commands                   |
| `build/`                           | generated packages (ignored)                  |

All paths are relative to the repo root. No absolute paths, no `../`.

## Stack

- **Tauri v2 desktop shell + React 18/TypeScript/Vite frontend + Ketcher 3.21**
- **Rust sidecar** (`indigo-server`, axum) with native Indigo 1.49 FFI and an
  Imago/OpenCV worker (Linux only)
- Package manager: **pnpm** (`pnpm-lock.yaml`); Rust builds with **cargo**
- Harness: `node scripts/harness.mjs`
- Tests: `pnpm test` (Vitest), `cargo test -p indigo-server`, and
  `node --test scripts/lib/*.test.mjs` (contract tests)
- Build: `pnpm build` (frontend); sidecar/release packaging with
  `task build-sidecar`, `task packages` and `pnpm tauri build`
- Documentation generator: `bash scripts/docsgen.sh` (alias `pnpm run docs:gen`;
  TypeDoc for TypeScript, rustdoc for the Rust crates)
- Local run: `task run`; native libs: `task libs` (Docker)

## Hard rules

1. **The stage is exclusive and one-way.** PLANNING defines the foundation;
   DEVELOPMENT builds it. You cannot return to PLANNING. Planning artifacts stay
   editable in development.
2. **PLANNING touches no code and no tests.** No source edits, no test files, no
   build. The harness and the plugin block them.
3. **One story at a time.** Pick it from `BACKLOG.md`, set it to `active`, and
   derive activities for that story only.
4. **Activities are derived, never pre-generated.** If the user has not selected
   a story, there are no activities for it.
5. **Every activity starts with `DOCUMENT`.** Decisions go to an ADR and the
   affected planning doc/diagram; new public surface gets docstrings in the code.
   No markdown feature docs at this stage.
6. **TDD applies to the story, not the repository.** The tests activity precedes
   the implementation activity. Do not demand a test for every line.
7. **Parallel batches are mandatory.** If `--schedule` prints a batch of N
   activities, launch N `task-executor` subagents in ONE message.
8. **The user approves the story.** No agent can mark a story `done` on its own.
9. **State files are orchestrator-only.** Executors never write
   `activities.json`, `BACKLOG.md` or `progress/`.
10. **Document in `progress/current.md` while working**, not after.
11. **Respect the branch model.** Branch from the target line in the main
    checkout; no worktrees, no cross-merges.
12. **Never commit generated artifacts**: `src-tauri/lib/`, `target/`, `dist/`,
    `build/`, `docs/generated/` or any `.so`/DLL. Native Indigo and Imago are
    generated with `task libs` (Docker); none are vendored.
13. **Documents are `.ket`.** Save/Save As write `.ket` only. Export is the sole
    route to Molfile, SMILES, InChI, SVG and PNG and never changes the document
    path or format.
14. **No silent gate skips.** A gate that fails must be fixed; legacy debt gets a
    visible baseline plus a backlog story, never a disabled rule.
15. **No secrets, no generated docs, no session state in git.** Commit types
    follow `docs/commit-policy.md`; internal harness work is `chore`/`docs`.

## PLANNING

Allowed: `docs/planning/**`, `BACKLOG.md`, `AGENTS.md`, `.opencode/**`,
`scripts/**`, `progress/**`, tooling manifests (`package.json`, lockfiles,
formatter/linter config) and `.env.example`.

Produce or refine:

- `docs/planning/overview.md` — what the product is, for whom, and what is out.
- `docs/planning/architecture.md` — C4 context/container narrative and layers.
- `docs/planning/stack.md` — technologies and why; one ADR per real decision.
- `docs/planning/structure.md` — where code will live.
- `docs/planning/contracts.md` — contracts between applications/services.
- `docs/planning/c4/context.puml`, `container.puml`, `component.puml`.
- `docs/planning/sequences/*.puml` — the flows that matter.
- `BACKLOG.md` — coarse user stories, in the user's words.

Planning is done when `node scripts/harness.mjs --planning` is green **and** the
user says so. Then, and only then:

```bash
node scripts/harness.mjs --start-dev --user-approved --by <name>
```

Never run `--start-dev` on your own initiative. Ask first.

## DEVELOPMENT

### 1. Select and plan the story

1. Read the story's `- line:` field and create its branch from that line in the
   main checkout. `main` may only schedule `line: main` stories; `develop` only
   `line: develop`.
2. Take the story the user picks; set `- status: active` in `BACKLOG.md`.
3. Resolve its `open questions` with the user **before** decomposing.
4. Write the activities in `activities.json`:
   - `storyId` is the only link to the story.
   - `dependsOn` is the real technical order (`[]` = independent).
   - `touches` lists every path prefix the activity may write.
   - The first task of every activity is its documentation task.
5. Show the decomposition to the user (ids, names, dependencies, touches, base
   branch). Wait for the OK. Nothing runs yet.
6. `node scripts/harness.mjs --schedule` → batches.

### 2. Execute one batch

1. Read the first batch. If it has N activities, launch N executors **in one
   message**.
2. Each executor claims first: `node scripts/harness.mjs --claim ACT-xx`.
   The plugin blocks edits until the whole batch is claimed.
3. Each executor runs its tasks in order: document, test, implement.
4. When an executor returns, verify:
   `node scripts/harness.mjs --activity ACT-xx`. Verification is serial, never
   while another executor is still editing.
5. Mark the activity and its tasks `done`, then `--schedule` again.

### 3. Close the story

1. All activities done. `node scripts/harness.mjs --story US-xxx`.
2. If it exits `3`, the gates are green but the user has not approved. Present
   the evidence (files, tests, docs output, ADRs, package checks) and ask.
3. On approval: `node scripts/harness.mjs --approve-story US-xxx --by <name>`,
   then `node scripts/harness.mjs --story US-xxx` again.
4. Mark the story `done`, archive the evidence to `progress/history.md`, reset
   `activities.json` for the next story.
5. Merge the branch back to its target line. Never cross-merge `main` and
   `develop`.

## Verification commands

| Command                               | Step     | Cost                   |
| ------------------------------------- | -------- | ---------------------- |
| `node scripts/harness.mjs --stage`    | inspect  | instant                |
| `node scripts/harness.mjs --planning` | planning | planning gates         |
| `node scripts/harness.mjs --fast`     | iterate  | seconds                |
| `node scripts/harness.mjs --changed`  | iterate  | changed files + tests  |
| `node scripts/harness.mjs --activity` | close    | targeted + docsgen     |
| `node scripts/harness.mjs --story`    | close    | full + build + docsgen |
| `node scripts/harness.mjs --schedule` | plan     | instant                |
| `node scripts/harness.mjs --explain`  | inspect  | instant                |

Rules:

- Do not run `--story` after every edit. It is the closing gate.
- Do not edit while a gate runs.
- A batch is closed only when every activity in it is verified.
- A `3` exit from `--story` is not a failure; it is the user approval boundary.

## User approval protocol

- **Story plan**: show the derived activities, their `touches` and the base
  branch; wait for OK.
- **Story close**: show the diff summary, the tests that prove the behavior, the
  ADRs written, the generated docs and the packaging checks when applicable;
  wait for the verdict.
- If the user rejects, adjust and ask again. Never mark `done` in advance.
- Record the approval with `--approve-story` and in `progress/history.md`.
- Merge to the target line only after approval.

## Session close

1. `node scripts/harness.mjs --story US-xxx` is green and approved.
2. Story `done` in `BACKLOG.md`; `activities.json` cleared for the next story.
3. Summary appended to `progress/history.md`; `current.md` reset.
4. Branch merged back to its target line; no worktree left behind.
5. No temp files, debug prints or context-less TODOs.
6. Ask the user which story to take next.

## Greeting

```text
| > Hello, I am the main orchestrator for Chemistry Draw.
We are in the <planning|development> stage. There are X pending stories.
What would you like to do today?
```
