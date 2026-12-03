# Stack

The stack is pinned to what the 0.x line actually ships. Versions come from
`package.json`, `.nvmrc`, `Cargo.toml` and `Cargo.lock`, not from preference.

| Layer             | Technology                               | Why                                                                                     |
| ----------------- | ---------------------------------------- | --------------------------------------------------------------------------------------- |
| Desktop shell     | Tauri v2 (Rust)                          | Small binaries, native dialogs and a supervised sidecar process.                        |
| Frontend          | React 18.3 + TypeScript 5.9 + Vite 6     | The stack Ketcher is built on; TypeScript keeps the API seams typed.                    |
| Editor            | `ketcher-core` / `ketcher-react` 3.21.0  | The full editor. The multi-language `ketcher-react` tarball adds the language selector. |
| Chemistry backend | `indigo-server`, Rust + axum             | Implements the Indigo v2 HTTP API locally instead of Ketcher's WASM backend.            |
| Native chemistry  | Indigo 1.49 (`libindigo`, renderer), FFI | Fast, native conversions and rendering.                                                 |
| Image recognition | Imago 2 + OpenCV, `imago-worker`         | Linux-only image-to-structure; the Windows build links Indigo only.                     |
| Package manager   | pnpm 12.21.0 (Corepack)                  | One lockfile, `pnpm-lock.yaml`; no npm or yarn.                                         |
| Node              | 24.20.0 (`.nvmrc`)                       | Ketcher 3.21's floor; CI reads the same file.                                           |
| Tests             | Vitest, `node:test`, `cargo test`        | Unit tests per layer plus contract tests under `scripts/lib/`.                          |
| Harness           | `node scripts/harness.mjs`               | Stage, scheduling, gates and approval.                                                  |
| Documentation     | TypeDoc + rustdoc (`scripts/docsgen.sh`) | Docstrings are the source of truth; generated output is ignored.                        |

## Deliberate pins and patches

- Ketcher is pinned to **3.21.0** and installed from
  `vendor/ketcher-react/ketcher-react-3.21.0-multi.tgz`. `patches/ketcher-core@3.21.0.patch`
  fixes `parametrizeUrl` so undefined URL parameters are not substituted; it is
  applied at install time. See `adr/0002-ketcher-3-21-and-patch.md`.
- Native Indigo and Imago are **generated**, never vendored:
  `task libs` builds them in Docker into `src-tauri/lib/<platform>/`.
- The sidecar is a **separate process** supervised by the host, not a library
  linked into the WebView. See `adr/0003-native-sidecar.md`.
