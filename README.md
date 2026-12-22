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
> (`#3B82F6`) under the bundle identifier `dev.spalax.zuro`. This release was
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
- **Image recognition from Open** — in Ketcher's native **Open** dialog choose
  **Open from image** (it opens **Import Structure from Image**) to convert a
  PNG, JPEG or WebP image into an editable structure with the local ONNX
  classifier and OCSR model. No cloud service. The classifier threshold is
  calibrated and OCSR confidence is reported as an informational warning; see
  [threshold calibration](docs/benchmarks/threshold-calibration.md).
- **First-run model setup** — the recognition models (~309 MiB, `sizes.download.models`
  in the authoritative baseline `perf/baseline.json`) are not bundled; while
  setup needs attention (models missing, an update, a repair, an
  active/cancelled/failed run, or a recognition failure that reports the models
  unavailable) a **Models** toolbar entry opens a dialog that downloads,
  resumes, verifies or repairs them. The same dialog is reachable from the
  backstage **Models** pane. The attention override lasts until Verify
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
- **Molecule search** — an in-app **Search** dialog opens from the editor
  toolbar. It searches the local Structure Library names and aliases first,
  then the app's recent/starred cache, and only if both miss sends the trimmed
  query to PubChem through the sidecar; choosing a result arms
  pointer-following placement on the current canvas (the next click places it)
  without creating a new tab. The dialog carries a persistent privacy note and
  a one-time first-use notice.
- **Automatic tab naming** — tabs take a name from their content: a saved or
  imported filename first, then a curated common/INN name, a cached or online
  PubChem lookup, a formula/component descriptor, or `Untitled`. The hover
  tooltip shows which source supplied the name; Save As suggests a sanitized
  automatic filename and there is no inline rename.
- **Adaptive layout** — works from the window's `360×480` minimum and narrow
  windows up to wide monitors: a compact single-pane backstage with section
  navigation below 1024 px, horizontally scrollable tabs, dialogs with
  scrollable bodies and sticky actions, and touch-sized targets and safe-area
  handling under a coarse pointer. Phone landscape is treated as the primary
  compact orientation. The packaged targets remain Linux and Windows desktop;
  a mobile WebView target is not shipped yet.
- **Support diagnostics and feedback** — the backstage **About** pane builds a
  local-only JSON diagnostics summary (versions, sidecar and model status, log
  location/files, recent errors) with secrets, images, documents and raw
  log/document content redacted or excluded; you review and attach it manually,
  and Copy JSON/Save JSON never upload anything. A feedback form opens a
  prefilled GitHub issue in `spalax-dev/chemistry_draw` in your browser for you
  to review and submit.
- **Offline-first** — drawing, Indigo operations, local recognition and
  document handling run on your machine. Model downloads are opt-in, and
  online PubChem fallbacks go only through the sidecar: search sends just the
  trimmed query after local library/cache misses, and tab naming sends only the
  canonical SMILES identity after its local layers miss. Images, documents and
  files never leave the machine.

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
