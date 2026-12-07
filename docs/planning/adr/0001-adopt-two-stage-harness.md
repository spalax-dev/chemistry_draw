# 0001 — Adopt the two-stage harness on the 0.x line

- status: accepted
- date: 2026-12-02
- reconstructed: no (this is the migration decision)

## Context

The `main` line still ran the previous, task-scoped harness: a single
`scripts/harness.mjs` with `--check`/`--fast`/`--skip-*`, typed activity phases,
an `implementation-reviewer` agent and no stage model. It had no `BACKLOG.md`,
no `docs/planning/`, no `.harness/state.json`, no harness library, no guard
plugin and no documentation generator.

The `develop` line already ran the two-stage harness: stage, planning, schedule,
claim, activity, story and approval commands, a pure-logic library and spec, the
guard plugin, `docs/planning/` and `docs/harness/`.

The drift had a concrete cost: the `main` line could not hold a story, so a
backlog entry could not be recorded there, and the two lines spoke different
workflows.

## Decision

Upgrade `main` to the same two-stage model as `develop`, following the
harness-builder migration procedure:

- replace the engine, library, spec, bootstrap, guard and agent roles with the
  two-stage versions;
- remove the `implementation-reviewer` role; review belongs to the user;
- reconstruct the 0.x foundation (`docs/planning/**`) from the real code and the
  existing product docs, labelled with the reconstruction date;
- create a 0.x `BACKLOG.md` from open 0.x work;
- keep `progress/history.md` and append the migration entry;
- start in `planning` and enter `development` only with explicit approval.

No gate is disabled to make the migration pass. Legacy docstring debt becomes a
baseline plus a backlog story, never a silent skip.

## Consequences

- The 0.x line starts in `planning` until the reconstructed foundation is
  approved and `--start-dev --user-approved` is run.
- `main` and `develop` share the same engine and protocol; each line keeps its
  own `BACKLOG.md`, planning documents and target-line branches.
- The old harness docs (`docs/DEVELOPMENT.md`, `docs/verification.md`,
  `docs/testing.md`, `docs/CHECKPOINTS.md`, `docs/conventions.md`) and the
  `activity-policy` module are superseded; keeping both workflows would let the
  old one survive.
- A Ketcher, Rust or toolchain bump must re-check the harness seams named in
  `AGENTS.md`.
