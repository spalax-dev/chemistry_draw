# Verification

> How Chemistry Draw decides that work is correct. The harness is the executable
> source of truth; this document explains the policy.

---

## 0. The stage decides what can run

`.harness/state.json` holds the stage. It is one-way.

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

| Gate                 | Proves                                            |
| -------------------- | ------------------------------------------------- |
| `planning-structure` | `docs/planning/{adr,c4,sequences}` exist          |
| `backlog`            | `BACKLOG.md` parses; statuses valid; max 1 active |
| `planning-docs`      | foundation docs exist and are not placeholders    |
| `puml`               | every diagram has balanced `@startuml`/`@enduml`  |
| `docsgen-config`     | a documentation generator is configured           |

Running `--start-dev` re-runs them; a red foundation cannot enter development.
The foundation is the product: Tauri v2 host, React/Ketcher frontend, the
`indigo-server` sidecar, the `.ket` document model and the model-delivery path.

---

## 2. Development gates

| Gate        | Proves                                              | Step                                  |
| ----------- | --------------------------------------------------- | ------------------------------------- |
| `format`    | formatting is stable                                | all                                   |
| `lint`      | static rules pass                                   | all                                   |
| `type`      | TypeScript types and Rust crates compile            | iteration, activity, story            |
| `test`      | behavior is covered                                 | iteration (targeted), activity, story |
| `build`     | the frontend artifact builds                        | story                                 |
| `structure` | tree/naming/forbidden patterns hold                 | all                                   |
| `docs`      | harness docs exist and are not placeholders         | iteration, activity, story            |
| `docsgen`   | the documentation generator runs                    | activity, story                       |
| `docblocks` | optional extra docblock check                       | activity, story when enabled          |
| `touches`   | no changed file falls outside the batch's `touches` | activity                              |

There is no separate `contract` gate in the engine. Packaging and public
contract tests run in the `test` gate through `scripts/lib/*.test.mjs`.

Concrete commands behind the gates:

| Gate      | Command                                                                                                                |
| --------- | ---------------------------------------------------------------------------------------------------------------------- |
| `format`  | `pnpm run format:check`, `cargo fmt --all --check`                                                                     |
| `lint`    | `pnpm run lint`, `cargo clippy --workspace --all-targets -- -D warnings`, `shellcheck --severity=warning scripts/*.sh` |
| `type`    | `pnpm run typecheck` (`tsc --noEmit`), `cargo check --workspace --all-targets`                                         |
| `test`    | `bash scripts/harness-test.sh full` (Vitest, `node:test`, sidecar cargo tests)                                         |
| `build`   | `pnpm build`                                                                                                           |
| `docsgen` | `bash scripts/docsgen.sh` (TypeDoc + rustdoc; alias `pnpm run docs:gen`)                                               |

Docblocks are enforced by the docblock policy first. Rust modules use `//!` and
public items use `///`; exported TypeScript symbols use JSDoc. Legacy files that
fail a new rule get a visible baseline and a backlog story, never a disabled
rule. The current check is `node scripts/check-docblocks.mjs`; the debt and its
burn-down live in `docs/harness/docstring-debt.md` and
`docs/harness/docblock-baseline.txt`.

---

## 3. Steps and commands

| Command                                      | Step      | Runs                                                                    |
| -------------------------------------------- | --------- | ----------------------------------------------------------------------- |
| `node scripts/harness.mjs --planning`        | planning  | planning gates                                                          |
| `node scripts/harness.mjs --fast`            | iteration | changed format/lint + structure                                         |
| `node scripts/harness.mjs`                   | iteration | changed format/lint + affected type + targeted tests + structure + docs |
| `node scripts/harness.mjs --activity ACT-xx` | activity  | iteration + docsgen + touches                                           |
| `node scripts/harness.mjs --story US-xxx`    | story     | all gates + build + full tests + docsgen + approval                     |
| `node scripts/harness.mjs --explain`         | —         | prints the gate set, runs nothing                                       |

Exit codes:

- `0` green.
- `1` failed.
- `3` story gates green but **user approval is missing**. This is the human
  boundary, not an error to bypass.

Packaging changes additionally need `task packages` and the payload checks in
`docs/planning/contracts.md`; Windows packaging is validated by the `windows`
CI job. Native-gated tests need the generated `src-tauri/lib/<platform>/`
payload; they self-skip with an explicit `[SKIP]` when it is absent.

### 3.1 CI gate (`ci.yml`)

`ci.yml` is the build/test suite for both maintained lines. It triggers on
`push` and `pull_request` for **`main` and `develop`**, so a change merged to
`develop` is validated by the same gate as `main` (ADR 0001). A branch that
never triggers it is not covered, and the local `--story` gate is not a
substitute: CI runs on a clean runner with the Docker builder.

The `ci` job runs on `ubuntu-24.04` and covers:

| Step                                 | What it proves                                                                       |
| ------------------------------------ | ------------------------------------------------------------------------------------ |
| `./.github/actions/setup`            | Node from `.nvmrc` (`24.20.0`), pnpm from `packageManager` (`12.21.0`), Rust, deps   |
| Build builder image (cached)         | `scripts/Dockerfile` builds `chemistry-builder` with the pinned Node 24/pnpm 12.21.0 |
| Build native libs                    | `src-tauri/lib/linux-x86_64/` is filled from the builder image, never from git       |
| `node --test scripts/lib/*.test.mjs` | packaging and harness contracts                                                      |
| `cargo test` (sidecar)               | sidecar behavior against the native libs                                             |
| `pnpm build`                         | the production frontend bundle                                                       |
| Build sidecar (release)              | `indigo-server` builds and is staged as `indigo-server-<triple>` for `externalBin`   |

The `windows` job calls `.github/actions/windows-build`, which runs the same
toolchain with the same `.nvmrc`/`packageManager` pair, runs the Node packaging
tests and the sidecar tests, smoke-tests the sidecar with an empty model root,
and builds the NSIS installer. `quality.yml` adds style and static checks (also
on `main` and `develop`) but is not the build/test gate.

### 3.2 AppImage verification

The Linux AppImage is self-contained: it bundles GTK3, WebKitGTK 4.1 and the
WebKit helper processes from the Debian 12 base, so the host does not need
`libwebkit2gtk-4.1`. Two checks prove that claim, one static and one runtime.

**Static check** (`scripts/verify-appimage.sh`):

```bash
scripts/verify-appimage.sh build/packages/chemistry-draw_<version>_amd64.AppImage
# or reuse an extracted AppDir:
scripts/verify-appimage.sh /path/to/squashfs-root
```

It extracts the AppImage into a temporary directory (a given directory is used
as-is) and fails when:

- the embedded AppImage runtime is dynamically linked. The artifact must carry
  the statically linked `AppImage/type2-runtime` pinned in
  [ADR 0004](../planning/adr/0004-static-fuse-appimage-runtime.md). The script
  reads the `INTERP` program header of the artifact with `readelf -l` and fails
  when one is present (a dynamic executable has one; the musl static-PIE
  runtime does not). This check runs only when the input is an artifact file,
  not an already-extracted AppDir, and prints
  `[ OK ] runtime is statically linked`.
- the AppDir contains a bundled `libwayland-*.so*`. The Wayland client stack
  must come from the host ([ADR 0005](../planning/adr/0005-host-wayland-client.md)):
  Debian 12's `libwayland-client` 1.21 loaded into a Wayland 1.26 / Mesa 26 host
  makes WebKit abort with `EGL_BAD_PARAMETER` and leaves the webview blank. The
  script prints `[ OK ] Wayland client stack left to the host`.
- `ldd` reports `not found` for `usr/bin/chemistry-draw`,
  `usr/bin/indigo-server.bin`, `usr/bin/imago-worker.bin`, or
  `WebKitWebProcess`, `WebKitNetworkProcess`, `WebKitGPUProcess`. The check uses
  `APPDIR_LIBRARY_PATH` from `AppRun.env` (with `$APPDIR` resolved), i.e. the
  same library path the runtime uses.
- a WebKit helper is missing or `AppRun.env` has no `WEBKIT_EXEC_PATH`.
- the highest `GLIBC_` version required by any bundled ELF (from
  `readelf --version-info`) is newer than the documented floor. The floor is
  read from the build base, not assumed: the Debian 12 base is **glibc 2.36**,
  so `GLIBC_FLOOR` defaults to `2.36`. Override it only when the base changes,
  and update this document in the same change.

It also prints the artifact size. Success ends with `verify-appimage: OK`.

The statically linked runtime removes the host's **`libfuse2` userspace
dependency only**. The host still needs the FUSE 3 kernel module and
`/dev/fuse` to mount the image, exactly as for any AppImage; those are part of
the kernel, not bundled by the runtime.

**Offline start.** There must be no network and no host WebKit. `firejail
--net=none` is the shortest form where firejail is installed:

```bash
firejail --net=none --quiet ./chemistry-draw_<version>_amd64.AppImage
```

When firejail is unavailable, use Docker with the same guarantees. Build a
small test image from `debian:12-slim` with only the X/graphics runtime — never
`libwebkit2gtk-4.1` — then run the extracted AppDir with no network:

```bash
# Dockerfile.offline-test: xvfb + the GPU client stack, not WebKit.
docker build -t chemistry-draw-offline-test - <<'EOF'
FROM debian:12-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      xvfb xauth iproute2 procps \
      libgl1 libegl1 libglx-mesa0 libgles2 libegl-mesa0 libgbm1 libdrm2 \
      libx11-6 libxext6 libxrender1 libxi6 libxtst6 libxfixes3 libxrandr2 \
      libnss3 libnspr4
EOF

docker run --rm --network none --cap-add=NET_ADMIN \
  -v "$PWD/squashfs-root:/app:ro" chemistry-draw-offline-test bash -c '
    ip link set lo up
    export HOME=/root
    xvfb-run -a /app/AppRun > /tmp/app.log 2>&1 &
    sleep 30
    ps -ef | grep -E "chemistry-draw|indigo-server|WebKit"
    cat /tmp/app.log
  '
```

`--network none` blocks every external route; `--cap-add=NET_ADMIN` is needed
only for `ip link set lo up` (podman keeps `lo` up by default but does not let
the container raise it). The GPU client libraries are installed because the
recipe deliberately leaves the GPU driver stack on the host; they are not
WebKit and do not weaken the check.

Success means all of the following hold after the settle time:

- the `chemistry-draw` process stays alive;
- `WebKitNetworkProcess` and `WebKitWebProcess` (child processes found through
  `/tmp/chemistry-draw-webkit`) run under it;
- the log shows `indigo-server listening on http://127.0.0.1:<port>` and a
  `[frontend] session start` line, with no `error while loading shared
libraries` / `cannot open shared object file`;
- `127.0.0.1:<port>` accepts a connection while an external address
  (`1.1.1.1:443`) is unreachable.

The run is headless (`xvfb`), so it proves the process tree and the sidecar, not
a visually inspected window. A visual pass on a real desktop remains in
`docs/harness/manual-checklist.md`.

---

## 4. The story boundary

1. All activities of the story are `done`.
2. The story is `- status: awaiting-approval` in `BACKLOG.md`.
3. `--story` runs the full gate. If it exits `3`, present the evidence and ask.
4. On approval: `--approve-story US-xxx --by <name>`, then `--story` again.
5. Mark `done`; archive to `progress/history.md`; clear `activities.json`; merge
   the branch to its target line.

An agent can never approve. There is no reviewer role to outsource it to.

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
- The branch model still applies: the batch names its base line and never mixes
  `main` and `develop` work.

---

## 6. Documentation as a system

- Planning docs are hand written and **stay editable** in development.
- In-code docblocks are the source of truth for what the code does.
- The generator (`bash scripts/docsgen.sh`) produces the readable docs; output
  under `docs/generated/` and `target/doc/` is build output and is never
  committed.
- A decision change writes an ADR and updates the affected planning doc or
  diagram in the same activity.

---

## 7. Costs and anti-patterns

- `--fast` is the edit loop. Do not run `--story` after every edit.
- At most two story-level runs per story: one for evidence, one to confirm after
  approval. A third needs a reason.
- Do not run gates while an executor is editing.
- Do not run `docsgen` on every save; activity and story close are enough.
- A false green is worse than a false red: when a gate is not configured, the
  harness says so; it does not pretend.

---

## 8. Acceptance for this harness

- [ ] `--planning` is green on the foundation.
- [ ] `--activity` in planning exits non-zero with `[BLOCKED]`.
- [ ] `--start-dev` without `--user-approved` fails.
- [ ] `--schedule` prints parallel batches for independent activities.
- [ ] `--claim` rejects an activity outside the current batch.
- [ ] `--activity` fails when a file outside `touches` changed.
- [ ] `--story` exits `3` without approval.
- [ ] `--story` passes after `--approve-story`.
- [ ] The plugin denies source edits in planning.
- [ ] The plugin denies edits until the batch is fully claimed.
- [ ] `node --test scripts/harness-lib.spec.mjs` is green in under 1 s.

---
