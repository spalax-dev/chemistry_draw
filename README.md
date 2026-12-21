# Zuro

<p align="center">
  <img src="src-tauri/icons/icon.png" width="96" alt="Zuro logo (Trazo)">
</p>

<p align="center">
  A fast, offline desktop editor for drawing chemical structures, reactions, and macromolecules.
</p>

<p align="center">
  <a href="https://github.com/spalax-dev/chemistry_draw/releases">Download</a> ·
  <a href="docs/CONTRIBUTING.md">Contributing</a> ·
  <a href="LICENSE">License</a>
</p>

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)

> **Community project.** Zuro is an unofficial desktop packaging of
> [Ketcher](https://github.com/epam/ketcher) (© EPAM Systems, Apache 2.0). It
> is not affiliated with or supported by EPAM.
>
> **Identity.** Zuro ships with the Trazo logo and the Ultramar accent palette
> (`#4338CA`) under the bundle identifier `dev.spalax.zuro`. This release was
> previously packaged as Chemistry Draw: on first launch it copies recovery
> tabs and the downloaded model cache from the legacy
> `dev.spalax.ChemistryDraw` app-data directory without deleting the original,
> and recent documents move to the `zuro.recent` storage key with a one-time
> fallback read. Release notes and tags keep the earlier name for history.

## Features

- **Full Ketcher editor** — draw molecules, reactions, and macromolecules.
- **Native performance** — uses a Rust sidecar with native
  [Indigo](https://github.com/epam/Indigo) for cheminformatics (instead of
  WebAssembly).
- **Recognize Molecule** — convert a PNG, JPEG or WebP image into an editable
  structure with the local ONNX classifier and OCSR model. No cloud service.
  The classifier threshold is calibrated and OCSR confidence is reported as an
  informational warning; see
  [threshold calibration](docs/benchmarks/threshold-calibration.md).
- **First-run model setup** — the recognition models (~309 MiB, `sizes.download.models`
  in the authoritative baseline `perf/baseline.json`) are not bundled; while
  setup needs attention (models missing, an update, a repair, an
  active/cancelled/failed run, or a recognition failure that reports the models
  unavailable) a **Models** toolbar entry opens a dialog that downloads,
  resumes, verifies or repairs them. The attention override lasts until Verify
  reports the files good or a completed download reads healthy — accepting a
  request is not proof, and a new recognition failure invalidates an earlier
  run's pending proof — and the dialog shows a short Verify note while it is
  armed on a ready, verify-capable dialog (not during a run). The download is
  opt-in and images never leave your machine.
- **Documents are `.ket`** — a **File** menu at the left of the tab strip owns
  Open (`.ket`), Import (Molfile, SMILES, InChI, SDF, RXN), Save, Save As and
  Export, plus a recent-documents list; **Export** is the way to Molfile, SMILES,
  InChI, PNG and SVG.
- **Backstage** — every launch opens on Welcome with blank canvas, import/open,
  a random four-card subset of Ketcher's real Structure Library with
  Ketcher-rendered previews, **More templates** for the full library and a
  **Back to editor** action for the active tab; the rail has four sections —
  Welcome, Open, Models and About — with the recognition model setup under
  **Models** and a **Back to editor** button at the bottom, and a home button in
  the tab strip returns to it. Settings are Ketcher's own toolbar dialog, not a
  backstage section. Welcome also shows a compact **Recent structures** table
  with each document's real size and last-modified time, the Indigo validation
  result and a cached Indigo-rendered thumbnail.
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
| Other Linux          | `.AppImage`   | x86_64, glibc ≥ 2.36                         |
| Windows 10/11 x86_64 | `.exe` (NSIS) | Requires the Microsoft Edge WebView2 runtime |

**Linux notes:** supported on distros with glibc ≥ 2.36 (e.g. Debian 12+,
Ubuntu 24.04+, Arch). To run an AppImage directly you may need FUSE; otherwise
use `APPIMAGE_EXTRACT_AND_RUN=1`.

**Windows notes:** the app requires the Microsoft Edge WebView2 runtime, which
is normally included with Windows 10/11.

## Contributing

Contributions are welcome — bug reports, ideas, docs, and code.

- Read [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) for how to get involved.
- Building from source or working on the codebase? See
  [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## License

Apache 2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
