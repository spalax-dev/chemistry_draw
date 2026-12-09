# 0015 — Harness state behind CLIs (JSON backlog and history)

- Trigger: contract
- Status: accepted
- Date: 2026-12-09
- Story: harness update (maintenance)
- Deciders: Jorge

## Context

The two-stage harness adopted in ADR 0008 (and re-adopted for this line in
ADR 0001) stored its state in markdown at the repository root: `BACKLOG.md`
for stories, `progress/history.md` for the durable record, `activities.json`
at the root, and the Node engine under `scripts/`. Reading the whole backlog
or history to answer one question flooded the agent context. The
harness-builder skill has since moved to a CLI-backed model: backlog, history
and ad-hoc tasks live in `.harness/` JSON behind the `backlog`/`history`/
`task` CLIs, with generated views in `docs/harness/`. This update brings the
`develop` (1.x) line to that model; the foundation in `docs/planning/**`, the
development stage, and every gate (Prettier/rustfmt, ESLint/Clippy/ShellCheck,
`tsc` + `cargo check`, `scripts/harness-test.sh`, `pnpm build`,
`scripts/docsgen.sh`, the docblock baseline check) stay as they were.

## Decision

1. The engine moves to `.harness/scripts/` (`harness.mjs`, `harness-lib.mjs`
   and spec, `build_harness.mjs`, plus the `backlog.mjs`/`history.mjs`/`task.mjs`
   wrappers). Project scripts stay in `scripts/` (`harness-test.sh`,
   `check-docblocks.mjs`, packaging and native-lib tooling) with their
   commands unchanged. The `harness` pnpm scripts point at the new location
   and gain `backlog`/`history`/`task` aliases.
2. Stories live in `.harness/backlog.json`, the durable record in
   `.harness/history.json` (newest first) and ad-hoc work in
   `.harness/tasks.json`, all behind CLIs. Agents never read or write those
   files directly; `docs/harness/backlog.md` and `history.md` are generated
   and drift-checked. `BACKLOG.md` and `progress/` were imported once (open
   stories through `backlog add`, history sections through `history note`)
   and then removed. The US-01 close evidence and its pending manual GUI
   checklist were preserved by appending them to
   `docs/harness/manual-checklist.md`.
3. Story ids are assigned by the CLI in file order. The seven pending
   `develop` stories were renumbered; their target line is preserved in the
   story `value` as `[line: develop]` because the CLI has no dedicated field:

   | Old id            | New id |
   | ----------------- | ------ |
   | US-04 (`develop`) | US-001 |
   | US-05 (`develop`) | US-002 |
   | US-06 (`develop`) | US-003 |
   | US-12 (`develop`) | US-004 |
   | US-13 (`develop`) | US-005 |
   | US-14 (`develop`) | US-006 |
   | US-15 (`develop`) | US-007 |

4. The stage stays `development` (approved 2026-11-22) and the branch model
   is unchanged: this update lands on the `develop` line only. The `main`
   (0.x) line still carries the old markdown model until this change is
   ported there; backlog edits remain `main`-owned per `AGENTS.md`.
5. ADRs from now on require one trigger, checked by the gate for linked ADRs.

## Consequences

- **Positive:** `backlog list` and `history get last` cost a few hundred bytes
  instead of a whole file; state cannot drift between a markdown view and its
  source; one engine implementation serves every stack.
- **Negative:** history arrived as imported notes, so stories closed before
  this migration do not reserve their old ids; textual references to old
  pending ids (e.g. `US-14` as a prerequisite in US-15) now point at the
  renumbered ids above. The `main` line still needs its own port.
- **Follow-up:** port this update to `main` (or record why `main` keeps the
  old model); burn down the docblock baseline as before.

## Alternatives

| Alternative                          | Why not                                                                 |
| ------------------------------------ | ----------------------------------------------------------------------- |
| Keep markdown state under `scripts/` | Two storages diverge; context cost stays                                |
| Re-scaffold from scratch             | Loses the imported history and the approved foundation                  |
| Return to `planning` and re-approve  | The foundation was already approved; the change is storage and plumbing |
| Hand-write the JSON imports          | Bypasses the CLI contract the update exists to establish                |
| Migrate `main` in the same commit    | The branch model forbids cross-line work in one branch                  |

## References

- ADR 0001 / ADR 0008 — Adopt the two-stage harness (the model this update moves).
- ADR 0007 — Two-line repository model (unchanged by this update).
- `docs/harness/architecture.md` — engine, plugin and file layout after the move.
- `docs/harness/git-tracking.md` — tracked data vs local execution state.
