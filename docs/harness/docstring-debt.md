# Docstring debt — baseline and policy

Status: debt burned down — baseline empty, gate enforced
Owner: Chemistry Draw maintainers
Generated: 2026-11-21 (burn-down completed 2026-12-04)

Documentation is the source of truth: the docblocks in the code are the API
documentation, and `docs/` explains decisions. The generator and the docblock
gate enforce that rule without disabling it for the legacy code.

## Generator

| Half                                  | Tool            | Config                | Output                             |
| ------------------------------------- | --------------- | --------------------- | ---------------------------------- |
| Frontend (`src/`)                     | TypeDoc 0.28.20 | `typedoc.json`        | `docs/generated/api/` (gitignored) |
| Tauri host (`src-tauri/src/`)         | rustdoc         | `cargo doc --no-deps` | `target/doc/` (gitignored)         |
| Indigo sidecar (`src-tauri/sidecar/`) | rustdoc         | `cargo doc --no-deps` | `target/doc/` (gitignored)         |

`bash scripts/docsgen.sh` runs all three and fails on any generator error. The
harness engine calls that script (`--activity`, `--story`). TypeDoc is pinned in
the script and is not a `package.json` dependency, so the script prefers
`node_modules/.bin/typedoc` and falls back to `npx typedoc@0.28.20`.

Generated documentation is a local build artifact, not a published site:
`docs/generated/api` and `target/doc` are gitignored, produced on demand with
`bash scripts/docsgen.sh`, and never committed or served from the repository.
The source of truth is the docblocks in the code, not any generated copy.

TypeDoc's `validation.notDocumented` is deliberately off in `typedoc.json`: the
generator must build the tree even when a docblock is missed, and the docblock
gate below owns that enforcement and reports the offending symbol. Turning it on
would fail the generator instead of naming the debt.

## Docblock gate

`node scripts/check-docblocks.mjs` scans deterministically, without network:

- every non-test `.ts`/`.tsx` file under `src/`: each `export`ed declaration must
  have a leading `/** ... */` docblock, and each file must have a module-level
  docblock;
- every non-test `.rs` file under `src-tauri/src/` and
  `src-tauri/sidecar/src/`: every `pub fn|struct|enum|trait|union|type|const|static`
  must have a `///` docblock, and each file must start with `//!` module docs.
  `pub(crate)`, `pub use` and `pub mod` are excluded: re-exports and module
  declarations are documented at their target/module, not on the `use` line.

The gate fails only on entries **not** in `docs/harness/docblock-baseline.txt`:
a new undocumented export/file, or a symbol whose docblock was removed. It
reports entries that are now documented so the baseline can shrink. An empty
scan is an error, never a pass.

```bash
node scripts/check-docblocks.mjs                  # gate
node scripts/check-docblocks.mjs --write-baseline # rewrite after documenting
```

`--write-baseline` is not a way to accept new debt silently: it is run by the
owner after documenting symbols (to shrink the file) or, exceptionally, to
record reviewed legacy debt. The baseline must never grow without a reason in
the story.

## Baseline

`docs/harness/docblock-baseline.txt` — **empty** (header comments only, 0
entries). The burn-down started at 92 entries:

| Area                                       | Entries |
| ------------------------------------------ | ------- |
| TypeScript exported symbols                | 58      |
| TypeScript files without a module docblock | 6       |
| Rust public items                          | 26      |
| Rust files without `//!` module docs       | 2       |

Those 92 were documented risk-first: the pure document model and app shell
(`src/document.ts`, `src/autosave.ts`, `App.tsx`, `main.tsx`), then the UI
components and prop interfaces, then the sidecar transport handlers and service
operations, then the Tauri host `run` and its module headers. `--write-baseline`
now produces an empty list; the file must stay empty and must never grow.

## Burn-down story (done)

Story: **"Document the legacy public surface and empty the docblock baseline"**
— completed. Acceptance:

1. Every entry in `docs/harness/docblock-baseline.txt` is documented. No
   reviewed exceptions were needed; the baseline is empty.
2. `node scripts/check-docblocks.mjs --write-baseline` produces an empty list.
3. `bash scripts/docsgen.sh` is green.
4. The gate stays enabled on every change. New undocumented exports/files fail
   the gate; `--write-baseline` is never used to accept new debt silently. Any
   future debt must be a reviewed decision recorded in a story, not a quiet
   baseline entry.

Do not weaken the scan or the baseline to keep the gate green.

## Rustdoc warnings

`cargo doc --no-deps` is a hard gate for errors, not warnings. The remaining
warnings are intra-doc links from public module docs to private constants
(`MAX_CENTRAL_SIDE`, `PROCESSING_TIMEOUT`). They are cosmetic and pre-existing;
the gate does not use `-D warnings`, so they do not block the generator.
