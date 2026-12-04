# Chemistry Draw

<p align="center">
  <img src="src-tauri/icons/icon.png" width="96" alt="Chemistry Draw logo">
</p>

<p align="center">
  A fast, offline desktop editor for drawing chemical structures, reactions, and macromolecules.
</p>

<p align="center">
  <a href="https://github.com/spalax-dev/chemistry_draw/releases">Download</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="LICENSE">License</a>
</p>

<p align="center">
  <a href="https://github.com/spalax-dev/chemistry_draw/releases"><img src="https://img.shields.io/github/v/release/spalax-dev/chemistry_draw?label=latest%20release&amp;color=blue" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-blue.svg" alt="License"></a>
  <img src="https://img.shields.io/badge/platforms-Linux%20%7C%20Windows-blue.svg" alt="Platforms: Linux and Windows">
  <img src="https://img.shields.io/badge/status-beta-orange.svg" alt="Status: beta">
</p>

> **Community project.** Chemistry Draw is an unofficial desktop packaging of
> [Ketcher](https://github.com/epam/ketcher) (© EPAM Systems, Apache 2.0). It
> is not affiliated with or supported by EPAM.

## Features

- **Full Ketcher editor** — draw molecules, reactions, and macromolecules.
- **Native performance** — uses a Rust sidecar with native
  [Indigo](https://github.com/epam/Indigo) for cheminformatics (instead of
  WebAssembly).
- **Image-to-structure (Only Linux)** — basic structure recognition powered by EPAM
  Imago v2.
- **Documents are `.ket`** — a **File** menu at the left of the tab strip owns
  Open (`.ket`), Import (Molfile, SMILES, InChI, SDF, RXN), Save, Save As and
  Export, plus a recent-documents list; **Export** is the way to Molfile, SMILES,
  InChI, PNG and SVG.
- **Backstage** — every launch opens on Welcome with blank canvas, import/open,
  a random 2/4/6/8-card subset of Ketcher's real Structure Library with
  Ketcher-rendered previews, **More templates** for the full library and a
  **Back to editor** action for the active tab; the rail has four sections —
  Welcome, Open, Models and About — with a reserved Models entry (empty for
  now) and a **Back to editor** button at the bottom, and a home button in the
  tab strip returns to it. Settings are Ketcher's own toolbar dialog, not a
  backstage section. Welcome also shows a compact
  **Recent structures** table with each document's real size and last-modified
  time, the Indigo validation result and a cached Indigo-rendered thumbnail.
- **Document tabs** — keep several `.ket` documents open in one window; every
  tab keeps its own unsaved content and the set is restored on relaunch.
- **Offline-first** — runs entirely on your machine.

## Screenshots

![Backstage](docs/assets/backstage.png)
_Backstage: welcome, templates and recent structures._

![Editor with two project tabs](docs/assets/editor-tabs.png)
_The editor with two project tabs._

## Download

Get the latest version from the
[**Releases** page](https://github.com/spalax-dev/chemistry_draw/releases).

| Platform             | Download      | Notes                                        |
| -------------------- | ------------- | -------------------------------------------- |
| Debian / Ubuntu      | `.deb`        | x86_64, glibc ≥ 2.36                         |
| Fedora / RHEL        | `.rpm`        | x86_64, glibc ≥ 2.36                         |
| Other Linux          | `.AppImage`   | x86_64, glibc ≥ 2.36, self-contained         |
| Windows 10/11 x86_64 | `.exe` (NSIS) | Requires the Microsoft Edge WebView2 runtime |

**Linux notes:** supported on distros with glibc ≥ 2.36 (e.g. Debian 12+,
Ubuntu 24.04+, Arch). The `.AppImage` is **self-contained**: it bundles GTK3,
WebKitGTK 4.1 and the WebKit helper processes, so it starts on a clean Debian 12
system with no `libwebkit2gtk-4.1` installed. The GPU driver stack stays on the
host. It is about **164 MB** (0.2.0), up from 21 MB in 0.1.8, because of that
bundled stack. **To update, replace the AppImage file** — there is no in-app
updater and no delta update. To run it directly you may need FUSE; otherwise use
`APPIMAGE_EXTRACT_AND_RUN=1`.

**Windows notes:** image recognition (Imago/OpenCV) is not included in Windows
builds. The app requires the Microsoft Edge WebView2 runtime, which is normally
included with Windows 10/11.

## Building from source

Supported toolchain on the 0.x line: **Node 24 LTS**
(`>=24.20.0 <25`, Ketcher's floor), **pnpm 12.21.0** through Corepack (pnpm is
the only package manager) and **Rust stable**. Full versions, intentional pins
and the audit policy are in [docs/TOOLCHAIN.md](docs/TOOLCHAIN.md). `.nvmrc` pins
`24.20.0` (the Ketcher 3.21 floor); `engines` and `packageManager` are declared in
`package.json`, so `nvm install && nvm use` and `corepack enable` install the
pinned toolchain.

```bash
nvm install 24.20.0 && nvm use  # .nvmrc pins Node 24.20.0 (Ketcher 3.21 floor)
corepack enable         # installs the pnpm version from packageManager
pnpm install --frozen-lockfile
task libs               # native Indigo/Imago libraries via Docker
task run
```

Check the dependency gates with `pnpm run audit` (full graph),
`pnpm run audit:prod` (production graph) and `cargo audit` (install it first with
`cargo install cargo-audit --locked`); `node scripts/harness.mjs`
is the verification gate. Platform packages for Linux and Windows, and the
supported distros, are listed in [docs/harness/development.md](docs/harness/development.md).

## Contributing

Contributions are welcome — bug reports, ideas, docs, and code.

- Read [docs/CONTRIBUTING.md](CONTRIBUTING.md) for how to get involved.
- Building from source or working on the codebase? See
  [docs/harness/development.md](docs/harness/development.md).

## License

Apache 2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
