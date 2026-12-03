# Overview

Chemistry Draw is an **offline-first desktop chemical structure editor**: a
[Tauri v2](https://v2.tauri.app/) shell around the [Ketcher](https://github.com/epam/ketcher)
React editor. It is an unofficial community packaging, not an EPAM product.

The app exists so a student, teacher or chemist can draw and edit molecules,
reactions and macromolecules on their own machine, with no account, no cloud
service and no network connection. Chemistry work runs locally: a Rust sidecar
implements the Indigo v2 HTTP API over native Indigo, and Imago performs
image-to-structure recognition on Linux.

| Line      | Purpose                                                                  |
| --------- | ------------------------------------------------------------------------ |
| `main`    | **0.x support.** The line users run today: fixes, maintenance, releases. |
| `develop` | **1.x integration.** Imago removal, ONNX/OCSR and the ML path.           |

This foundation describes the **0.x line**. The 1.x line keeps its own planning
documents and `BACKLOG.md` on `develop`.

## In scope (0.x)

- Ketcher 3.21 drawing, reactions, macromolecules, Structure Library.
- `.ket` documents with tabs, autosave, restore and a recent-documents table.
- Open/Import/Save/Save As/Export through a native file menu.
- Native Indigo operations (convert, layout, clean, check, render, aromatize).
- Imago image recognition on Linux; Windows ships without it.
- Linux `.deb`/`.rpm`/AppImage and Windows NSIS packages.

## Out of scope (0.x)

- Any ML/OCSR or ONNX work: that is 1.x, on `develop` only.
- Cloud sync, collaboration, accounts or telemetry.
- Mobile and touch-first layouts (see the 1.x backlog on `develop`).
- Storing documents in any format other than `.ket`; export is the only route
  to Molfile, SMILES, InChI, SVG and PNG.
