# Stack

> What the 1.x line is built with, and why. Choosing the stack is PLANNING;
> changing it afterwards is an ADR.
>
> **Reconstructed from the manifests and lockfiles on 2026-11-21.** Versions are
> the dependencies declared in this repository, not a promise about the next
> release. Updated for the Ketcher 3.21.0/Indigo 1.49.0 policy in US-07 on
> 2026-11-28 (ADR 0011); the dependency activity lands the manifests. US-10 pins
> the Node/pnpm source of truth and the CI coverage on 2026-11-28 (ADR 0012).
> US-002 settles the Zuro identity and the one-time legacy app-data copy on
> 2026-12-21 (ADR 0016). US-001 adds the pinned Playwright devDependency for
> browser UI integration tests against the Vite dev server with mocked
> boundaries on 2026-12-21 (ADR 0017).

## 1. Runtime and language

- **Frontend language:** TypeScript ~5.6.2, `strict` on, bundled by Vite 6.0.3
  and type-checked with `tsc --noEmit`.
- **Systems language:** Rust, edition 2021, stable toolchain (`dtolnay/rust-toolchain@stable`
  in CI). The workspace is the repository root: `src-tauri` and
  `src-tauri/sidecar`.
- **JavaScript runtime:** Node.js **24.20.0** is the floor (`>=24.20.0 <25`),
  pinned in `.nvmrc`; Ketcher 3.21 requires it. `.nvmrc` is the **single source
  of truth** for Node: every workflow and composite action reads it through
  `node-version-file`, and the `chemistry-builder` image pins the same 24
  major. pnpm is provisioned through Corepack, and `packageManager` in
  `package.json` is the authoritative version (**12.21.0**) for the workflows,
  the composite actions and the builder image. No workflow, composite action or
  Dockerfile pins a different Node major or an unversioned pnpm.
- **Style:** one formatter and one linter per language, enforced by the harness —
  Prettier 3.9.10 + ESLint 10.14 (typescript-eslint 8.72, react-hooks 7.1) for
  TypeScript/TSX/CSS/JSON/YAML/Markdown; rustfmt + Clippy `-D warnings` for Rust;
  ShellCheck for shell scripts. No warnings allowed.

## 2. Frameworks and libraries

| Concern           | Choice                                                                                        | Why                                                                                                                          | ADR        |
| ----------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Desktop shell     | Tauri v2 (host crate `2`, CLI and JS API `2.12.4`)                                            | Small native shell over the system WebView; Rust host for process supervision                                                | —          |
| UI framework      | React 18.3.1 + React DOM 18.3.1                                                               | Ketcher is a React component tree; matching its major version avoids duplicate React copies                                  | —          |
| Chemical editor   | `ketcher-core` 3.21.0 (patched) and `ketcher-react` 3.21.0 (committed multi-language tarball) | The product is a Ketcher packaging; the patch is narrowed to `parametrizeUrl`, and the tarball carries the language selector | 0005, 0011 |
| Build tool        | Vite 6.0.3, `@vitejs/plugin-react` 4.3, `vite-plugin-node-polyfills`                          | Ketcher's bundles expect a few browser globals; the alias keeps saves on Tauri's filesystem                                  | —          |
| HTTP sidecar      | axum 0.7 + tokio 1 (full)                                                                     | Small, typed HTTP surface on a loopback port; async keeps Indigo responsive during ML work                                   | —          |
| HTTP middleware   | tower-http 0.5 (`cors`, `trace`)                                                              | The webview origin differs from the loopback server; trace logs every route                                                  | —          |
| Serialization     | serde 1 + serde_json 1                                                                        | JSON for the Indigo API, model status and error envelope                                                                     | —          |
| Native chemistry  | Indigo and Indigo Renderer via C FFI                                                          | The product replaces Ketcher's WASM backend with the native library                                                          | 0002       |
| ONNX binding      | `ort` 2.0.0-rc.15, `default-features = false`, `std` + `api-31` + `load-dynamic`              | No link-time dependency; the shipped runtime is selected at process start                                                    | 0003       |
| Inference runtime | ONNX Runtime 1.31.0 (CPU)                                                                     | Pinned, shipped, SHA-256 verified; no Python or TensorFlow at runtime                                                        | 0003       |
| Image decoding    | `image` 0.25 (png, jpeg, webp only)                                                           | The three accepted upload formats; bounded decoder limits are part of the contract                                           | —          |
| Model download    | reqwest 0.12 (`rustls-tls`, `stream`) + futures-util 0.3                                      | Streaming bodies for progress and cancellation; rustls avoids an OpenSSL link dependency                                     | 0004       |
| Checksums         | sha2 0.10                                                                                     | Artifact and manifest verification                                                                                           | 0004       |
| Disk preflight    | fs2 0.4                                                                                       | Cross-platform free-space probe before a download                                                                            | 0004       |
| Logging           | `tracing` 0.1 + `tracing-subscriber` 0.3 (sidecar), `log` 0.4 + `tauri-plugin-log` (host/UI)  | One rotating file plus stdout; the host forwards sidecar output                                                              | —          |

Rule: a new runtime dependency needs a reason and a lockfile update. A new
_foundational_ dependency (a framework, a runtime, a protocol client) needs an
ADR.

## 3. Native libraries and data

- **Native libraries are generated, never vendored.** Linux builds Indigo and
  Indigo Renderer inside `chemistry-builder` (Debian 12) and copies them with
  `task libs` into `src-tauri/lib/linux-x86_64/` (gitignored). Windows downloads
  the pinned Indigo 1.49.0 archive with `scripts/fetch-windows-libs.ps1`. Linux
  pins the `indigo-1.49.0` tag in the builder with a version guard.
- **ONNX Runtime** is shipped as 1.31.0 on both platforms, fetched from the
  official `Microsoft.ML.OnnxRuntime` NuGet package (the GitHub release assets
  are gone), SHA-256 verified, and loaded dynamically.
- **The support floor is glibc 2.36**, set by `libindigo.so`; the builder image
  is Debian 12. `libstdc++`, `libgcc_s`, fontconfig, freetype, expat, libpng and
  libbrotli are host-provided on purpose, so a bundled fontconfig cannot reject a
  newer distro configuration.
- **Primary store:** the filesystem. `.ket` documents and exports for the user,
  `<app_data>/models` for the model store, `<app_data>/recovery` for autosave,
  the app log directory for logs. `<app_data>` is the per-user app-data
  directory for the bundle identifier `dev.spalax.zuro`. There is no database,
  no ORM and no general schema-migration framework; the only migration is the
  one-time, non-destructive first-run copy from legacy
  `dev.spalax.ChemistryDraw` (recovery snapshots and model store, ADR 0016).
  JSON and `.ket` schemas are documented in `docs/planning/contracts.md`.
- **No cache or queue service.** A model download is a resumable `.part` file; a
  recognition job is an in-memory map with a TTL.
- **Test boundaries and heavy checks.** Playwright runs the rendered UI against
  the Vite dev server in Chromium with mocked Tauri IPC and sidecar `/v2/*` HTTP
  fixtures (ADR 0017). Packaged-app checks (installer, first-run, real sidecar,
  real model download/verify/repair/recognition, uninstall) and one real-model
  smoke stay manual or gated, and Windows/Linux VM validation is user-run with
  evidence in `docs/harness/manual-checklist.md`.

## 4. Tooling

| Purpose          | Tool                                                                                                                               |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Package manager  | pnpm (`pnpm-lock.yaml`, `pnpm-workspace.yaml`); Rust builds with cargo                                                             |
| Frontend tests   | Vitest 3.2.7, Node environment, `src/**/*.test.ts`                                                                                 |
| Browser UI tests | Playwright (`@playwright/test`, pinned devDependency), Chromium, Vite dev server with mocked Tauri IPC and sidecar HTTP (ADR 0017) |
| Backend tests    | `cargo test -p indigo-server`, with `LD_LIBRARY_PATH` pointing at the native libs                                                  |
| Contract tests   | Node's built-in test runner, `node --test scripts/lib/*.test.mjs`                                                                  |
| Documentation    | `scripts/docsgen.sh`: TypeDoc 0.28.20 for the frontend, rustdoc for both Rust crates                                               |
| Build            | `pnpm build` (tsc + Vite); `cargo build --release -p indigo-server`; `pnpm tauri build`                                            |
| Packaging        | Tauri bundler (`.deb`, `.rpm`, NSIS) plus the custom AppDir script for AppImage                                                    |
| CI               | GitHub Actions: `ci.yml` (build/test on `main` and `develop`), `quality.yml`, `release.yml`; Windows build composite action        |
| Task runner      | `Taskfile.yml` (`task libs`, `task run`, `task packages`, `task harness`)                                                          |

Generated documentation is build output: TypeDoc writes `docs/generated/api`
(gitignored), rustdoc writes into Cargo's target directory. The source of truth
is the docblock in the code.

## 5. Environments

| Environment            | Purpose                                                        | Data                                                                                             |
| ---------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Local development      | `task run` / `pnpm tauri dev`; browser fallback via `pnpm dev` | Developer's `models/` and `.ort/`; real filesystem                                               |
| Packaged clean install | Release validation, including the B3 download flow             | Fresh `dev.spalax.zuro` `<app_data>` root; no models until the user downloads                    |
| Packaged upgrade       | Catalog update/repair on an existing install                   | Existing `<app_data>/models`; no rollback in v1                                                  |
| Legacy upgrade         | First launch from `dev.spalax.ChemistryDraw` (ADR 0016)        | Non-destructive copy of recovery snapshots and model store into `dev.spalax.zuro`; legacy intact |

There is no staging or production service. CI builds the sidecar, runs tests and
produces artifacts; a release publishes the same installers CI validated.

## 6. Hosting and operations

- Distribution is GitHub Releases: `.deb`, `.rpm`, AppImage and the Windows NSIS
  `.exe`, packaged under the Zuro product/identifier names. Version bumps are
  driven by release-please from Conventional Commits; `CHANGELOG.md` is not
  hand-edited. The Zuro rebrand is a breaking change marked with `feat!` and a
  `BREAKING CHANGE:` footer in the final commit/release notes (ADR 0016).
- Configuration is environment-based (`INDIGO_PORT`, `CHEMISTRY_MODELS_DIR`,
  `CHEMISTRY_MODEL_CATALOG`, `ORT_DYLIB_PATH`). There are no secrets in the
  repository or the app.
- Every failure has a support signal: `GET /v2/health`, `GET /v2/models`, and the
  rotating log file. Panics are logged with their location.
- A release is gated on Phase D and Phase E of `docs/ROADMAP.md`. The 0.1.8
  artifacts are the 0.x baseline users run, not a 1.x release; US-01 adopts the
  same release-please/SemVer policy on the 1.x line and the launch stays 1.0.0
  (ADR 0009).

## 7. Deliberate omissions

- **Imago and OpenCV** — removed end to end; the image-recognition entry
  (Ketcher's Open dialog → **Open from image**) is served by the local pipeline
  behind a compatibility shim (ADR 0002).
- **Python, TensorFlow and a GPU provider** — the toolchain used them offline to
  produce the models; the app does not ship them.
- **Bundled model weights** — the installers would grow by ~324 MB
  (323,990,208 B, `sizes.download.models` in the authoritative baseline
  `perf/baseline.json`) and every user would pay for a feature they may not use
  (ADR 0004).
- **A database** — there is no multi-user data; files and a manifest are enough.
- **Cloud accounts, telemetry and a hosted recognition API** — privacy and
  offline-first are product decisions, not missing features.
- **A macOS package** — out of scope for now (no bundle or CI). Android is a
  possible future target, not planned.
- **OpenSSL** — the downloader uses rustls, so the sidecar does not link OpenSSL.

## 8. Pending decisions

- **Documentation generator pinning** — the generator is wired through
  `scripts/docsgen.sh`, which prefers a local TypeDoc and falls back to a pinned
  `npx` version. Whether TypeDoc becomes a `devDependency` is a harness decision.
- **Final identity** — settled by US-002 (ADR 0016): the product is **Zuro**
  with the Trazo logo, Ultramar tokens (`#3B82F6` accent, `#15803D` success),
  bundle identifier `dev.spalax.zuro`, app-data under that identifier and
  `zuro.recent` with legacy fallback. It is independent of model delivery (no
  model change), and external model/repository URLs stay unchanged.
- **Line retirement** — US-01 already ports `main`'s 0.1.8 baseline, backstage,
  layout and release policy into 1.x under ADR 0009, without Imago and without
  re-cutting 0.x. What remains for the launch is retiring the 0.x line; that is
  a separate launch decision, not a silent merge, and the launch stays 1.0.0.
  Legacy `dev.spalax.ChemistryDraw` app-data is migrated non-destructively on
  first run and left intact (ADR 0016).

## 9. Reverse ADRs for baked-in choices

These decisions were already in the code when the foundation was reconstructed.
They are recorded as accepted with their reconstruction date, together with the
later version pin taken in US-07:

| ADR                                                    | Decision                                                        |
| ------------------------------------------------------ | --------------------------------------------------------------- |
| [0002](adr/0002-remove-imago-and-recognize-locally.md) | Remove Imago and recognize through a local ONNX pipeline        |
| [0003](adr/0003-dynamic-onnx-runtime-loading.md)       | Load ONNX Runtime dynamically and ship the runtime, not weights |
| [0004](adr/0004-hugging-face-model-delivery.md)        | Deliver models from Hugging Face on demand (B3)                 |
| [0005](adr/0005-ketcher-parametrizeurl-patch.md)       | Patch Ketcher per version through pnpm, never `node_modules`    |
| [0006](adr/0006-ocsr-single-model-parity.md)           | One hand-drawn OCSR model with a calibrated parity gate         |
| [0007](adr/0007-two-line-repository-model.md)          | Maintain two repository lines                                   |
| [0011](adr/0011-adopt-ketcher-321-on-1x.md)            | Adopt Ketcher 3.21.0 and Indigo 1.49.0 on 1.x                   |
| [0012](adr/0012-single-toolchain-source-of-truth.md)   | One toolchain source of truth: `.nvmrc` and `packageManager`    |
