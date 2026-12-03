# Contributing to Chemistry Draw

Thanks for your interest in contributing! Chemistry Draw is a community-maintained
desktop packaging of [Ketcher](https://github.com/epam/ketcher) (EPAM, Apache
2.0). Bug reports, feature ideas, documentation improvements, and code changes
are all welcome.

## Ways to contribute

- **Report a bug** — open an issue with what you expected, what happened, your
  OS, and the app version. Logs help a lot (see
  [docs/harness/development.md#logs-and-diagnostics](docs/harness/development.md#logs-and-diagnostics)).
- **Suggest an improvement** — open an issue describing the problem you want to
  solve or the workflow you want to improve.
- **Improve docs** — clarify setup steps, fix mistakes, or add examples.
- **Submit code** — fix a bug or implement an agreed change.

For larger changes, please open an issue first so we can align on the approach.

## Development setup

See **[docs/harness/development.md](docs/harness/development.md)** for prerequisites, platform
notes (Linux and Windows), how to build native libraries, run the app, and read
diagnostics. Supported versions and the security policy are in
**[docs/TOOLCHAIN.md](docs/TOOLCHAIN.md)**: Node 24 LTS (`>=24.20.0 <25`,
Ketcher's floor), pnpm 12.21.0 (through Corepack; pnpm is the only package
manager) and Rust stable. `.nvmrc` pins `24.20.0` (the Ketcher floor); `engines`
and `packageManager` are declared in `package.json`, so
`nvm install 24.20.0 && nvm use` and `corepack enable` install the pinned
toolchain. Any Node below 24.20.0 is below the floor; upgrade first.

Quick start (Linux):

```bash
nvm install 24.20.0 && nvm use  # .nvmrc pins Node 24.20.0 (Ketcher 3.21 floor)
corepack enable                 # installs the pnpm version from packageManager
pnpm install --frozen-lockfile
task libs   # builds Indigo/Imago libs via Docker; required for the sidecar
task run
```

`ketcher-react` comes from the committed multi-language tarball, so a fresh
checkout needs only `pnpm install`. Regenerating it is pnpm-only and requires
Node 24.20+: `scripts/build-ketcher-react.sh` clones `v3.21.0` into a throwaway
`build/ketcher-src`, writes a temporary `pnpm-workspace.yaml` there
(`packages: ["packages/*"]`), installs with pnpm
(`--ignore-scripts --no-frozen-lockfile`), sets
`KETCHER_MULTI_LANGUAGE_BUILD=true`, runs `i18n:generate` and the Rollup build
through `pnpm --filter ketcher-react`, guards `zh-CN`, and packs the tarball
into `vendor/ketcher-react/` — no `npm`, `npx` or `yarn`. The full mechanism is
in `docs/TOOLCHAIN.md` §2.2.

Dependency and toolchain checks:

```bash
pnpm run audit                       # full graph; fails on high/critical
pnpm run audit:prod                  # production graph; fails on high/critical
cargo install cargo-audit --locked   # one-time
cargo audit                          # Rust gate: fails only on vulnerabilities; warnings are tracked
```

High or critical findings must be fixed; only **dev or build-only** low/moderate
findings with no compatible in-range fix can be allowlisted, with an expiry date,
as described in [docs/TOOLCHAIN.md](docs/TOOLCHAIN.md) §3. `cargo audit` fails
only on vulnerabilities; unfixable unmaintained/unsound warnings are reported and
tracked (§3.1.2).

## Project workflow

This repository follows a **docs → test → implement → review** flow for changes:

1. **Docs** — describe the intended behavior in `README.md` and/or `docs/`.
2. **Test** — add or update tests that cover the change (confirm they fail for
   the right reason before implementing).
3. **Implement** — make the smallest change that satisfies the tests and docs.
4. **Review** — verify the change against
   [docs/harness/verification.md](docs/harness/verification.md) and
   [docs/harness/CHECKPOINTS.md](docs/harness/CHECKPOINTS.md).

The verification gate is:

```bash
node scripts/harness.mjs
```

It must pass before a change is considered ready. For faster local iteration you
can use `node scripts/harness.mjs --fast` (skips the frontend build, uses
`cargo check` instead of Clippy, and skips sidecar tests), but the full run is
required before opening/submitting the change. The harness runs policy/tests,
typecheck, lint/format checks, Rust formatting/Clippy, sidecar tests, and
ShellCheck as configured by the project.

## Coding and commit conventions

- Follow [docs/harness/conventions.md](docs/harness/conventions.md) for style, layout, and
  project rules.
- Use **[Conventional Commits](https://www.conventionalcommits.org/)** and the
  project's **[commit policy](docs/commit-policy.md)**. `feat`/`fix` are for
  **product changes** that affect Chemistry Draw users and appear in
  releases/changelog; CI, Actions, agent harness, and repo tooling use
  `chore(ci)`, `build`, `docs`, etc.
- Keep commits focused; explain _why_ in the message.
- Do not commit generated/binary artifacts such as `src-tauri/lib/`, `target/`,
  `dist/`, or `build/`.

## Pull requests

- Base your work on the current `main` branch.
- Keep PRs small and scoped to one change when possible.
- Include tests or a clear verification note for behavior changes.
- Update docs when behavior, setup, or user-facing output changes.
- Make sure `node scripts/harness.mjs` passes locally (or explain any
  environment-specific limitation).

## Getting help

If you're unsure where to start, open an issue describing what you'd like to do.
For architecture context, see [docs/architecture.md](docs/architecture.md).
