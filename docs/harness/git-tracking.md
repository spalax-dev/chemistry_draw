# Git tracking contract

> What belongs in git and what stays local. This is part of the harness
> contract: a clean repository is a gate, not a preference.

---

## Track

| Path / kind                                                             | Why                                                             |
| ----------------------------------------------------------------------- | --------------------------------------------------------------- |
| `.harness/backlog.json`                                                 | User stories; the product's memory (read via the `backlog` CLI) |
| `.harness/history.json`                                                 | Durable record, newest first (read via the `history` CLI)       |
| `.harness/*.schema.json`                                                | JSON contracts for the state files                              |
| `docs/harness/backlog.md`, `docs/harness/history.md`                    | Generated views of the JSON above                               |
| `.harness/state.json`                                                   | The stage is a project decision, shared by every clone          |
| `docs/planning/**`                                                      | Overview, architecture, stack, contracts, C4, sequences, ADRs   |
| `docs/harness/**`                                                       | How verification and the harness work                           |
| `AGENTS.md`                                                             | The agent entry point                                           |
| `.opencode/agent/*.md`                                                  | Orchestrator and executor roles                                 |
| `.opencode/plugins/harness-guard.js`                                    | Protocol enforcement                                            |
| `opencode.json` (if used)                                               | Shared safety and permission config                             |
| `.harness/scripts/**`                                                   | The executable harness: engine, lib, spec, bootstrap, CLIs      |
| Source code and tests                                                   | The product                                                     |
| Package manifests and **one** lockfile (`pnpm-lock.yaml`, `Cargo.lock`) | Reproducible installs                                           |
| Formatter/linter/type/test config                                       | The gates depend on them                                        |
| `.gitignore`, `.prettierignore`, `.eslintignore`                        | The ignore policy                                               |
| `scripts/**` (project scripts: packaging, gate helpers)                 | Project-owned tooling                                           |
| `.env.example` (no secrets)                                             | Documents required configuration                                |
| `vendor/**` (only if the project ever vendors dependencies)             | Deliberately **not** ignored                                    |

The repository has two lines: `main` for 0.x support and `develop` for 1.x.
They are branches in the main checkout; no worktree directories are created or
tracked.

---

## Do not track (local only)

| Path / kind                                                 | Why                                                       |
| ----------------------------------------------------------- | --------------------------------------------------------- |
| `.harness/activities.json`                                  | Execution state of one story; regenerated per story       |
| `.harness/schedule.json`                                    | Computed on every `--schedule`                            |
| `.harness/claims/**`                                        | Live executor claims                                      |
| `.harness/tasks.json`                                       | Ad-hoc work list; local, never archived                   |
| `.harness/approvals.json`                                   | Local approval cache; durable proof is the history entry  |
| Generated documentation (`docs/generated/`, `target/doc/`)  | Build output; regenerate it                               |
| `node_modules/`, `.pnpm-store/`                             | Reproducible from the lockfile                            |
| `build/`, `dist/`, `target/`                                | Generated artifacts and build output                      |
| `src-tauri/lib/**`, `models/`, `.ort/`                      | Generated native libs, downloaded models, fetched runtime |
| `*.AppImage`, `test_*.png`, `*_result.mol`                  | Local packaging and test output                           |
| Framework/test caches (`coverage/`, `.cache/`, etc.)        | Regenerable                                               |
| `*.log`, `*.tmp`, `.DS_Store`                               | Local noise                                               |
| `.env`, `.env.*` (except `.env.example`), keys, credentials | Secrets never enter git                                   |

Native Indigo is generated by `task libs` (Docker); ONNX Runtime is fetched by
`scripts/fetch-onnxruntime.sh` and the Windows script; model weights are
downloaded at runtime. Committing any of them is a release blocker.

---

## The stage record is tracked on purpose

`.harness/activities.json` and `.harness/tasks.json` are local because they
change constantly and belong to one working session. `.harness/state.json`,
`backlog.json` and `history.json` are different: they are the project's
decisions and memory. Tracking them means a fresh clone knows the stage and
the stories. Do not ignore them. The ignore pattern is `/.harness/*` plus
explicit `!` re-includes, never `/.harness/`.

---

## Verify the policy

```bash
git status --short
git status --ignored --short | head -40
git check-ignore -v .harness/activities.json .harness/tasks.json .harness/schedule.json
git check-ignore -v .harness/backlog.json .harness/scripts/harness.mjs
git ls-files .harness/ docs/planning/ docs/harness/
```

Expected: `.harness/state.json`, `.harness/backlog.json`, `.harness/history.json`,
the schemas, `.harness/scripts/**`, `docs/planning/**`, `docs/harness/**` and
both generated views are tracked; `.harness/activities.json`, `.harness/tasks.json`,
the schedule, claims and approvals are ignored; no secrets in `git status`.

---

## Rules

1. Never commit a secret, token, private key or credential file.
2. Never commit generated documentation or build output.
3. Commit one lockfile; do not commit multiple package-manager locks.
4. `history.json` is append-only: entries are never rewritten or deleted.
5. A story closes only through `backlog save`, after the user's approval.
6. Never hand-edit the generated views; regenerate them with the CLIs.
7. If the tracking policy changes, update this file and `.gitignore` together.
