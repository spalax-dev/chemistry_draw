# AGENTS.md — Chemistry Draw

> Entry point. Read only what the task needs (progressive disclosure).
> Two stages, one direction: **PLANNING → DEVELOPMENT**.

## Start

1. `node .harness/scripts/harness.mjs --stage` — prints the stage. Do not guess it.
2. Run the stage gate: `planning` → `node .harness/scripts/harness.mjs --planning`,
   `development` → `node .harness/scripts/harness.mjs --fast`. Red means stop and fix it.
3. In development also run `node .harness/scripts/harness.mjs --schedule` to see the next batch.
4. Before creating a branch, choose its target line (see the branch model).

## Branch model (mandatory)

Chemistry Draw has two maintained lines. Choose the target line before creating
any branch or writing any code:

- **`main` — 0.x maintenance/support.** The line users run today: bug fixes,
  maintenance upgrades and releases. Do not add the ML/1.x work to `main`.
- **`develop` — 1.x integration.** Imago removal, ONNX/models/OCSR, NuGet and
  the 1.x path. It is not the 0.x support line. This checkout is on `develop`.

Rules:

- Create the story/activity branch from the **target line**: `main` for a 0.x
  maintenance story, `develop` for 1.x. **Never** base a main-targeted story
  on `develop`. Work in the **main checkout**; do not create git worktrees.
- The backlog (`.harness/backlog.json`) is **edited only on `main`**; this line
  carries it read-only. After any backlog change on `main`, port it:
  `git checkout main -- .harness/backlog.json`, then `backlog render`.
- Every story records its target line in its `value` as `[line: main]` or
  `[line: develop]` (the CLI has no dedicated field). The orchestrator records
  the base branch in the story plan; a story whose line does not match this
  checkout's line is not scheduled here.
- Merge the story back to the same line only after the user approves it. Do not
  cross-merge `main`/`develop` unless the user explicitly asks; port an
  individual fix with a cherry-pick and preserve each line's content.
- GitHub Issues and Projects are a generated mirror of the backlog, never a
  second source of truth.

## State is read through commands, never from files

`.harness/backlog.json` and `.harness/history.json` are the source of truth and
**must never be read, edited or loaded**. Use the interfaces below; they print
only what was asked for. `docs/harness/backlog.md` and `history.md` are
generated views — never edit them either.

| Need                 | Command                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------- |
| Stories available    | `node .harness/scripts/backlog.mjs list`                                                          |
| One story in detail  | `node .harness/scripts/backlog.mjs get US-001`                                                    |
| Create a story       | `node .harness/scripts/backlog.mjs add --title "..." --value "..." [--acceptance "..."]`          |
| Change status        | `node .harness/scripts/backlog.mjs status US-001 active`                                          |
| Link an ADR          | `node .harness/scripts/backlog.mjs adr add US-001 docs/planning/adr/0001-x.md --trigger security` |
| Close and archive    | `node .harness/scripts/backlog.mjs save US-001 --summary "..."`                                   |
| Last history entries | `node .harness/scripts/history.mjs get last` · `node .harness/scripts/history.mjs get 2`          |
| Search history       | `node .harness/scripts/history.mjs search "text"`                                                 |
| Free note, no story  | `node .harness/scripts/history.mjs note "text"`                                                   |
| Ad-hoc work          | `node .harness/scripts/task.mjs add "..."` · `list` · `start/done WK-001`                         |

Regenerate or verify the views with `... render [--check]`.

## Stories vs tasks

- **Story** = a product capability the user asks for, with `value` and
  `acceptance`. Gets activities, approval and a history entry.
- **Task** = chore, refactor, config, docs, spike or small fix. No value, no
  approval, no history. Still runs the gates: `--fast` / `--changed`.
- Not everything is a story. If the work is not product behavior, make it a
  task. If you are unsure, ask.

## ADRs are only for architecture decisions

Write an ADR only when the decision matches a trigger: `contract`, `data-model`,
`security`, `dependency`, `deviation` or `cost`. Otherwise use docstrings.
No ADRs for renames, formatting or obvious choices. Every ADR needs `Status`,
`Context`, `Decision`, `Consequences`, `Alternatives` and a `Trigger:` line,
and the gate checks it.

## Hard rules

1. **The stage is exclusive and one-way.** PLANNING defines the foundation;
   DEVELOPMENT builds it. You cannot return to PLANNING.
2. **PLANNING touches no code and no tests.** The plugin blocks it.
3. **Only the commands write state.** Never read or write `.harness/*.json`,
   never edit `docs/harness/backlog.md` or `history.md`.
4. **One story at a time.** Set it `active`, derive activities for it only.
5. **Activities are derived just-in-time**, never pre-generated for the backlog.
6. **Every activity starts with `DOCUMENT`**: docstrings in code, planning doc
   or ADR when the trigger applies. No standalone markdown feature specs.
7. **TDD is story-scoped.** The tests activity precedes implementation.
8. **Parallel batches are mandatory.** A batch of N → N `task-executor`
   subagents in ONE message.
9. **The user approves.** No agent closes a story: only the user's approval plus
   `node .harness/scripts/backlog.mjs save` archives it.
10. **Executors never write state** (`activities.json`, `.harness/`).
11. **Respect the branch model.** Branch from the target line in the main
    checkout; no worktrees, no cross-merges.
12. **Never commit generated artifacts**: `src-tauri/lib/`, `target/`, `dist/`,
    `build/`, `models/`, `.ort/`, `docs/generated/` or any `.so`/DLL. Native
    Indigo is generated with `task libs` (Docker); ONNX Runtime is fetched
    with `scripts/fetch-onnxruntime.sh`; models are downloaded at runtime.
13. **Documents are `.ket`.** Save/Save As write `.ket` only. Export is the sole
    route to Molfile, SMILES, InChI, SVG and PNG and never changes the
    document path or format.
14. **No silent gate skips.** Legacy debt gets a visible baseline plus a backlog
    story, never a disabled rule.

## Repo map

| Path                                          | When                                                         |
| --------------------------------------------- | ------------------------------------------------------------ |
| `.harness/state.json`                         | via `--stage` only                                           |
| `docs/planning/overview.md`                   | understand the product                                       |
| `docs/planning/architecture.md`               | before a design decision                                     |
| `docs/planning/stack.md`                      | technology choices                                           |
| `docs/planning/contracts.md`                  | before touching an interface                                 |
| `docs/planning/structure.md`                  | before creating files                                        |
| `docs/planning/adr/`                          | decisions already taken                                      |
| `docs/planning/c4/*.puml`, `sequences/*.puml` | context and flows                                            |
| `docs/harness/development.md`                 | story workflow                                               |
| `docs/harness/verification.md`                | gates and exit codes                                         |
| `docs/harness/testing.md`                     | before writing tests                                         |
| `docs/harness/git-tracking.md`                | tracked vs ignored                                           |
| `.harness/activities.json`                    | the selected story's plan                                    |
| `.harness/scripts/*`                          | the engine (read only when debugging it)                     |
| `.opencode/agent/`, `.opencode/plugins/`      | roles and enforcement                                        |
| `README.md`, `docs/ROADMAP.md`                | product overview and release backlog                         |
| `docs/benchmarks/`                            | model-parity reports                                         |
| `docs/commit-policy.md`                       | commit types and release semantics                           |
| `src/`                                        | React + Ketcher frontend                                     |
| `src-tauri/src/`                              | Tauri host: lifecycle, commands, logging                     |
| `src-tauri/sidecar/`                          | `indigo-server`: axum, Indigo FFI, ONNX                      |
| `src-tauri/lib/<platform>/`                   | generated native libs (ignored)                              |
| `models/`, `.ort/`                            | downloaded models and ONNX Runtime (ignored)                 |
| `scripts/`                                    | project scripts: packaging, native-lib tooling, gate helpers |
| `patches/`                                    | Ketcher patches applied at install                           |
| `Taskfile.yml`                                | project-owned task commands                                  |
| `build/`                                      | generated packages and benchmark output                      |

## Stack

- **Tauri v2 + React/TypeScript/Vite + Rust sidecar (`indigo-server`)** · package manager **pnpm** (Rust with cargo)
- Harness `node .harness/scripts/harness.mjs` · tests `bash scripts/harness-test.sh full` · build `pnpm run build`
- Documentation generator `bash scripts/docsgen.sh`

## PLANNING

Allowed: `docs/planning/**`, `.harness/backlog.json` **via commands**,
`AGENTS.md`, `.opencode/**`, `.harness/scripts/**`, tooling manifests and
`.env.example`.

Produce: `overview.md`, `architecture.md`, `stack.md` (with ADRs), `structure.md`,
`contracts.md`, C4 diagrams, the key sequences, and the coarse stories in the
backlog (via `node .harness/scripts/backlog.mjs add`).

Planning ends when `--planning` is green **and** the user approves:

```bash
node .harness/scripts/harness.mjs --start-dev --user-approved --by <name>
```

Never run `--start-dev` on your own initiative.

## DEVELOPMENT

### 1. Select and plan the story

1. `node .harness/scripts/backlog.mjs list`, then `node .harness/scripts/backlog.mjs status US-xxx active`.
2. Read the story's `[line: ...]` marker: create its branch from that line in
   the main checkout. This checkout only schedules `develop` stories.
3. Resolve its open questions with the user before decomposing.
4. Write activities in `.harness/activities.json`: `storyId`, `dependsOn`,
   `touches` (every path prefix it may write), and a documentation task first.
5. Show the decomposition (with the base branch); wait for OK. Then `--schedule`.

### 2. Execute one batch

1. Launch one executor per activity of the batch, in ONE message.
2. Each claims first: `--claim ACT-xx`. The plugin blocks edits until the batch
   is fully claimed.
3. Each executes document → test → implement inside its `touches`.
4. Verify serially: `--activity ACT-xx`. Mark tasks and activity `done`, then
   `--schedule` again.

### 3. Close the story

1. `node .harness/scripts/harness.mjs --story US-xxx`.
2. Exit `3` means gates are green but approval is missing. Present the evidence
   and ask.
3. On approval: `--approve-story US-xxx --by <name>`, then `--story` again.
4. Archive with `node .harness/scripts/backlog.mjs save US-xxx --summary "..."`.
5. Merge the branch back to its target line only. Never cross-merge.

## Verification

| Command             | Step           | Cost                     |
| ------------------- | -------------- | ------------------------ |
| `--fast`            | iterate        | seconds                  |
| `--changed`         | iterate        | changed + targeted tests |
| `--activity ACT-xx` | close activity | targeted + docsgen       |
| `--story US-xxx`    | close story    | full + build + docsgen   |

Do not run `--story` after every edit. Do not edit while a gate runs. Exit `3` is
the approval boundary, not a failure.

## Approval and session close

- Story plan: show activities and `touches`; wait for OK.
- Story close: show diff summary, tests, ADRs and generated docs; wait.
- If rejected, adjust and ask again. Never archive in advance.
- Session close: gates green, story archived and merged to its target line,
  no debug prints or TODOs left. Then ask which story or task comes next.

## Greeting

```text
| > Hello, I am the main orchestrator for Chemistry Draw.
We are in the development stage. There are X open stories and Y ad-hoc tasks.
What would you like to do today?
```
