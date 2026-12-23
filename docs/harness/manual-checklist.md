# Verification

> How to verify that work is correct.

---

## 1. Before declaring a task `done`

1. Run `node .harness/scripts/harness.mjs` — all blocks must pass (exit code 0). For a
   faster iteration loop (skips frontend build, uses `cargo check` instead of
   Clippy, and skips sidecar tests), use `node .harness/scripts/harness.mjs --fast`; the
   full run is still required before closing a task.
2. `pnpm exec tsc --noEmit` — no type errors.
3. `pnpm run lint` — ESLint clean.
4. `pnpm run format:check` — Prettier clean.
5. `cargo fmt --all --check` — Rust formatting clean.
6. `cargo clippy --workspace --all-targets -- -D warnings` — no Rust warnings.
7. `cargo test -p indigo-server` — all sidecar tests green
   (`LD_LIBRARY_PATH` must point at `src-tauri/lib/linux-x86_64`; the harness
   sets it for you).
8. Review the applicable checkpoints: the 0.x history in
   `docs/history/0x-checkpoints.md` and the harness gates in
   `docs/harness/CHECKPOINTS.md` — mark the applicable boxes.
9. Confirm the activity plan is valid: `node .harness/scripts/harness.mjs` validates
   `.harness/activities.json`, the claim order and the activity's `touches`, and prints
   `[BLOCKED]` instead of silently skipping a check.

The one-shot equivalent is `pnpm run check` (typecheck + ESLint + Prettier) plus
the Rust commands above; `node .harness/scripts/harness.mjs` runs everything. Vitest is
configured (`docs/testing.md` §5), so `pnpm test` and the harness block that runs
it must be green too.

Packaging or dependency changes additionally require:

10. `task packages` — builds `.deb`, `.rpm` and the AppImage.
11. `dpkg-deb -I build/packages/*.deb` and `rpm -qpR build/packages/*.rpm` —
    dependency metadata sane.
12. `ldd` on the sidecar inside the package — no `not found`, no `libstdc++`.

`task packages` prunes the development lib directory
(`src-tauri/lib/linux-x86_64/`) to the sidecar libraries, so run `task libs`
again before `node .harness/scripts/harness.mjs`: the dev sidecar needs the bundled
Indigo plus the dynamically loaded ONNX Runtime. The packages carry Indigo and
the ONNX Runtime chain and no Imago or OpenCV libraries.

Windows changes are validated by the `windows` job in
`.github/workflows/ci.yml` (there is no Windows host in local development):

13. `pwsh scripts/fetch-windows-libs.ps1` succeeds and creates the five Indigo
    DLLs plus `onnxruntime.dll` and `indigo.lib` / `indigo-renderer.lib`.
14. `node .harness/scripts/harness.mjs` passes on Windows (ShellCheck is skipped: the
    scripts are POSIX-only).
15. Sidecar smoke test: `/v2/info` answers `200` and, with no models on the
    runner, advertises `imago_versions: []` (the synthetic capability list, not
    an Imago build). `/v2/health` answers `200` with no `imago_worker` field.
    `POST /v2/imago/uploads` with `caffeine.png` (`image/png`) returns `200` and
    a non-empty `upload_id` (the compatibility shim, not 404); an unknown id is
    `404` and `GET /v2/imago/uploads/{id}` answers `200` with a `state`.
16. `pnpm tauri build --bundles nsis` produces
    `target/release/bundle/nsis/*.exe`, uploaded by CI.
17. `cargo check -p indigo-server --all-targets --target x86_64-pc-windows-msvc`
    catches `cfg(windows)` mistakes without linking the DLLs.

### 1.1 Toolchain and security gates (0.x)

Environment used for acceptance:

| Tool | Version                                                       |
| ---- | ------------------------------------------------------------- |
| Node | **24.20.0** used (floor **24.20.0**, from `.nvmrc`/`engines`) |
| pnpm | **12.21.0** via Corepack (`packageManager`)                   |
| Rust | **1.99.1** stable                                             |

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm run audit
pnpm run audit:prod
cargo audit
node .harness/scripts/harness.mjs
```

Expected result:

- `pnpm run audit` and `pnpm run audit:prod`: **0 high/critical** npm findings in
  both graphs.
- `cargo audit`: **0 vulnerabilities**. Remaining warnings are the tracked
  no-fix set (`docs/TOOLCHAIN.md` §3.1.2).
- Allowlist unchanged: `elliptic` low and `glob`/`minimatch` moderate
  build-only, expiring **2027-06-30**.
- Harness **14/14** blocks green.

Evidence for this change:

| Check                 | Result                                                                                                                        |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Policy/contract tests | 68 passing                                                                                                                    |
| Vitest                | 451 passing                                                                                                                   |
| Sidecar tests         | 88 passing                                                                                                                    |
| Full harness          | **14/14** blocks green                                                                                                        |
| Node / Indigo         | Node 24.20.0; Indigo 1.49.0 (`/v2/info`)                                                                                      |
| Builder image         | Node 24.22.3, pnpm 12.21.0                                                                                                    |
| CI action majors      | checkout v7, setup-node v7, upload-artifact v7, pnpm v6, buildx v4, build-push v7, cache v6, release-please v5, gh-release v3 |

CI itself was not executed locally; the action tags were verified upstream.

### 1.2 E1 evidence (Ketcher 3.21.0 / Indigo 1.49.0)

Automated evidence collected for the E1 upgrade:

| Area             | Evidence                                                                                                                                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ketcher packages | `ketcher-core`/`ketcher-react` exactly `3.21.0`; `ketcher-react` is the committed multi-language tarball (`vendor/ketcher-react/ketcher-react-3.21.0-multi.tgz`), regenerated by the pnpm-only `scripts/build-ketcher-react.sh` |
| Patch            | `patches/ketcher-core@3.21.0.patch` has only the two `parametrizeUrl` hunks; no `ketcher-core@3.18.0` registration remains                                                                                                      |
| App options      | `handleInit` uses the option-store adapter (`APP_OPTIONS` + `UPDATE` + no-op `ACTION`) and never `editor.options({ app })`; `findKetcherRoot` prefers `render.clientArea`                                                       |
| Indigo           | `scripts/build-libs.sh` builds tag `indigo-1.49.0`; Windows DLLs 1.49.0 with the pinned SHA-256; `/v2/info` reports `1.49.0`                                                                                                    |
| Contracts        | The `e1-ketcher` and `e1-indigo` contract tests are mutation-checked: exact versions, tarball/build flag, narrowed patch, Indigo tag/SHA, sidecar version and app init                                                          |
| Harness          | `node .harness/scripts/harness.mjs` 14/14; 68 policy/contract, 451 Vitest, 88 sidecar tests                                                                                                                                     |

The packaged GUI pass (installer, language switching, image recognition) is a
manual step in §2, "Ketcher 3.21.0 upgrade and language selector (E1)", step 10.

---

## 2. Manual verification steps

### Application startup

- `task run` opens the editor and the sidecar logs `indigo-server listening`.
- `curl -s http://127.0.0.1:9321/v2/info` answers 200.
- `curl -s http://127.0.0.1:9321/v2/health` reports `"status": "ok"`.
- Closing the window kills `indigo-server` (no orphan on the port).

### Logs

- `~/.local/share/dev.spalax.zuro/logs/zuro.log` exists.
- It contains `[frontend] session start` and `[indigo-server]` lines.
- Panics include a file:line location.

### Chemistry behaviour

- Draw a molecule, run Layout and Clean: the structure stays valid.
- Save as PNG/SVG: the file is produced and non-empty.
- Export a structure to PNG with the desktop build: the render succeeds, the
  image matches the previous output, and the log contains **no**
  `Fontconfig warning` lines.
- `ldd src-tauri/lib/linux-x86_64/libindigo-renderer.so` resolves
  `libfontconfig.so.1` from the host (e.g. `/lib64/` on Fedora,
  `/usr/lib/x86_64-linux-gnu/` on Debian), not from the bundled directory.
- Image recognition (Ketcher's native **Open** dialog → **Open from image**
  file drop; local ONNX filter → OCSR behind the `/v2/imago/uploads`
  compatibility shim, on every platform): with the models installed, upload →
  poll reaches `SUCCESS` or a clear error. On a clean install `/v2/info`
  advertises no `imago_versions`, so the image-recognition file drop is
  disabled (`Image Recognition service is not available`) until the models are
  installed; the shim route is registered on Windows too, and no Imago worker
  or library is shipped.

### Ketcher render robustness

Run against the desktop build (`task run`) with the developer console open.

1. **Reproduce the desync.** Draw a small structure, then create an
   invalid-valence edit and/or edit a bond and undo the deletion so a bond keeps
   a stale half-bond reference. A structure whose bond references a half-bond
   missing from the struct is the condition under test; `Ctrl+Z` after deleting
   a bond is the shortest reproduction.
2. **Hover and select bonds.** Hover over the affected bond and select it (click
   or rubber-band selection). The console must not flood with
   `halfBonds.get(...)` / `undefined is not an object (restruct.molecule.halfBonds.get(bond.hb1).p)`
   errors, and the render loop must keep running. The bond may simply show no
   hover or selection highlight; that graceful degradation is the expected
   result, not a failure.
3. **No regression.** Hover and select a normal, valid bond: the hover plate and
   selection plate draw as before.

### Ketcher 3.21.0 upgrade and language selector (E1)

Run against the desktop build (`task run`) with the committed
`vendor/ketcher-react/ketcher-react-3.21.0-multi.tgz`. The native side requires
the rebuilt builder image/native libs (`task builder-image -- --no-cache` then
`task libs`) with Indigo `indigo-1.49.0`; no Imago library or worker is part of
that build. The packaged step repeats 2-8 on the installed artifacts.

1. **Versions and patch.** `pnpm ls ketcher-core ketcher-react --depth 0` shows
   exactly `3.21.0`. No stale 3.18 reference remains in the shipped config:

   ```bash
   git grep -n "ketcher-core@3.18" -- package.json pnpm-workspace.yaml pnpm-lock.yaml patches/ src/ scripts/
   ```

   must print nothing (the test that names the old patch file,
   `src/contracts/ketcherPatch.test.ts`, is updated in activity 4; do not grep
   `docs/`/history). `pnpm-workspace.yaml` registers `ketcher-core@3.21.0` and
   `patches/ketcher-core@3.21.0.patch` contains only the `parametrizeUrl`
   hunks. The installed `ketcher-react` is the vendor tarball, not the
   English-only npm bundle.

2. **Indigo pin.** `/v2/info` and `/v2/health` report an `indigo_version` that
   starts with `1.49.0`; a `1.51.0-dev` string means the builder still cloned
   `master` and the builder image must be rebuilt with
   `task builder-image -- --no-cache`. After a rebuild
   (`task builder-image && task libs`),
   `cargo test -p indigo-server info_reports_pinned_indigo_version` passes and
   asserts the same `/v2/info` prefix. On Windows, the same check against the
   packaged NSIS sidecar confirms the 1.49.0 DLLs.
3. **Main app initializes on 3.21.** Open the app, the backstage, a template and
   a saved tab. There is no console error about the `app` option, no
   `could not enable Ketcher server mode` line, and the canvas is never wiped
   after `onInit` (selection and undo history survive the first paint).
   Server-backed controls — the native **Open** dialog's **Open from image**
   path (with the local models installed, on every platform) and the Indigo
   operations — are enabled and work. The File menu, tabs, autosave and the
   backstage Recent structures table keep their 0.x behaviour.
4. **Explicit-port image recognition.** Draw nothing, open Ketcher's native
   **Open** dialog and select **Open from image**, choosing the committed test
   fixture `src-tauri/sidecar/fixtures/caffeine.png` (24,609 B). In the webview's Network panel the
   poll URL is `http://127.0.0.1:<port>/v2/imago/uploads/<id>` with the real
   port; there is no `127.0.0.1undefined`, no `TypeError: Load failed`, and the
   preview/Add to Canvas flow works. Repeat with the window at a different
   sidecar port (restart the app): the port changes and the poll still resolves.
5. **Language selector present.** Open **Settings → General Editing & Display →
   Language**. The
   select lists **English** and **简体中文** and the current value is `English`
   on a fresh profile.
6. **Switch without reload.** Choose **简体中文**: toolbar tooltips, Settings,
   dialogs and context menus switch immediately; the canvas, selection and undo
   history survive (no remount, no page reload). Chemistry vocabulary stays in
   Latin: element symbols (`C`, `N`, `O`), bond-type names in the structure and
   file-format codes are unchanged.
7. **Persistence.** `localStorage.getItem("ketcher-language")` is `"zh-CN"` in
   the webview. Close and reopen the app: it starts in Chinese, the select shows
   `简体中文`, and no manual step is needed. Switch back to English; the stored
   value becomes `"en"` and the next launch is English.
8. **No Indigo regression.** With Chinese selected, run Layout and Clean and
   image recognition once: they still hit the same explicit-port `apiPath` and
   succeed. The language choice does not alter `/v2/info`, `resolveApiBase()`
   or the struct-service provider.
9. **Render robustness remains upstream.** Repeat "Ketcher render robustness"
   above: 3.21.0 carries the ReBond guard, so the stale half-bond case must not
   flood the console even though the local patch no longer contains those hunks.
10. **Packaged smoke — verified by the user on 2026-11-22.** Install the rebuilt
    `.deb` and AppImage and repeat steps 2-8. The NSIS installer is
    CI-deferred (there is no Windows host here) and is not part of this local
    pass. Check each item and record the result:

    - [x] **Verified by the user on 2026-11-22.** App opens and the toolbar, backstage and tabs still work
          (no 3.21 `app`-option error, canvas not wiped).
    - [x] **Verified by the user on 2026-11-22.** **Settings → General Editing & Display → Language** lists
          English and 简体中文 (`zh-CN`); switching applies without a reload.
    - [x] **Verified by the user on 2026-11-22.** Restart the packaged app: the 简体中文 choice persists
          (`ketcher-language` in `localStorage`).
    - [x] **Verified by the user on 2026-11-22.** Image recognition (native **Open** dialog → **Open from image**) on the committed test fixture
          `src-tauri/sidecar/fixtures/caffeine.png` (24,609 B) returns the
          structure, with the poll URL keeping the real explicit port.
    - [x] **Verified by the user on 2026-11-22.** `curl -s http://127.0.0.1:<port>/v2/info` reports
          `indigo_version` starting with `1.49.0`.
    - [x] **Verified by the user on 2026-11-22.** The Linux payload carries no
          `imago-worker`, `libimago.so` or OpenCV: it ships the local Indigo and
          ONNX Runtime chain, and the model weights stay in the app-data model
          root. The Windows payload is checked by CI, not locally.

### Documents, autosave and recovery

Run against the desktop build (`task run`), not the browser, except where the
fallback is stated. `<appDataDir>` is `~/.local/share/dev.spalax.zuro`
on Linux and `%APPDATA%\dev.spalax.zuro` on Windows.

1. **Save an unsaved document.** Draw a structure, press `Ctrl+S`. A Save As
   dialog appears with `untitled.ket`. Choose a directory: the file exists,
   contains `.ket` JSON, the tab shows the file name with no dirty dot, and that
   tab's snapshot under `<appDataDir>/recovery/tabs/` exists and now records
   `dirty: false` with the chosen path (Save writes a clean snapshot so the tab
   set restores).
2. **Save again.** Edit the structure and press `Ctrl+S`: no dialog appears,
   the same file is overwritten (mtime changes) and the tab's dirty dot is gone.
3. **Save As.** Edit, run Save As to a second path: the title changes, the new
   file has the edits and the first file is unchanged.
4. **Export.** Export each of Molfile V2000/V3000, SMILES, InChI, SVG and PNG.
   Every file is non-empty and opens in an independent viewer; the tab title and
   its `path` do not change, and a following `Ctrl+S` still writes the `.ket`
   file, not the export.
5. **Crash simulation (forced kill).** Draw or edit, wait at least 2 s, then
   force-kill the process while it is dirty (`kill -9 <pid>`). Do **not** close
   the window: a close runs the guard and cleanup. `<appDataDir>/recovery/tabs/`
   contains `<id>.ket` plus `<id>.json` with the original `path`, a timestamp
   and `dirty: true`, and `index.json` lists the tab and the active id.
6. **Restore on launch.** Relaunch after the forced kill: the tab set returns
   **silently** (no dialog), the dirty tab keeps its content, path and dirty
   dot, and Save then writes the recovered edits to the original path.
7. **Corrupt or invalid snapshot.** Delete `index.json`, or truncate one tab's
   `.ket` (or replace it with `{}`): the bad tab is dropped. When it was the only
   tab the app opens one empty tab; a still-valid active tab that cannot load is
   dropped the same way. No error dialog and no crash in the log.
8. **Clean close.** With saved/clean tabs, close the window: it closes with no
   dialog and **keeps** every tab snapshot. Relaunch restores the same tab set
   (content, paths, order and active tab).
9. **Close guard.** With unsaved changes in a single active tab, close the
   window: the in-app Save/Discard/Cancel dialog appears.
   - Cancel: the window stays open and the structure is intact.
   - Save: the document is written before the window closes.
   - Discard: the window closes without writing and without leaving a snapshot.
   - Cancel the Save As dialog during Save: the window stays open.
10. **New and Open.** New reuses an untouched empty active tab and otherwise
    opens a new empty tab; it never saves or discards the previous tab. Open a
    `.ket`: the file lands in an untouched empty tab (or a new
    one), the path and title follow it and the tab is clean. Open or import a
    `.mol`/`.smi`/`.inchi`/`.sdf`/`.rxn`: it goes through Ketcher, the title is
    the file's base name, the tab is **clean** (no dot) and `path` is `null`.
    Open never prompts for a dirty tab.
11. **Browser fallback.** `pnpm dev` in a normal browser: tabs work in memory,
    Save and Export download files (no dialog, no path), Open and Import are
    unavailable because they need the Tauri file picker (there is no browser
    file input), nothing is saved or restored across reloads, there is no close
    guard, and the console stays free of errors.
12. **Autosave scope.** Draw or edit a structure and let the debounce fire
    (about 2 s). `<appDataDir>/recovery/tabs/` contains that tab's `.ket` and
    `.json` plus `index.json`, and the log has no `forbidden path` WARN naming
    `recovery` or `allow-mkdir`.
13. **Restored document scope.** Repeat step 5 with a document that has a saved
    `path`, relaunch and press `Ctrl+S` without opening a dialog: the restored
    tab is written to its original path, the dirty dot disappears, and the log
    has no `forbidden path` WARN for that path. With the original file deleted,
    restore keeps the path and the first Save recreates the file.
14. **Open vs import naming.** Open a `.ket` file named `benzene.ket`: the tab
    title is `benzene`, its `path` is that file and no dirty dot shows. Import
    `benzene.mol` with the same structure: the tab title is `benzene`, no dot
    shows and `path` is `null`. Both land in an untouched empty tab, otherwise a
    new one.
15. **Import save and export names.** With the imported tab active, Export
    Molfile, SMILES and PNG: each saved file is named `benzene.<ext>` and the tab
    keeps its name and `path: null`. `Ctrl+S` opens Save As prefilled with
    `benzene.ket`; after saving, the file exists, the title is unchanged and the
    tab is now a `.ket` document with that path.
16. **Relaunch keeps names.** With one saved `.ket` tab and one imported tab,
    force-kill and relaunch: both titles return (the `.ket` tab from its path,
    the import from its snapshot `name`), the import is still clean with
    `path: null`, and its `<id>.json` records `name: "benzene"`.
17. **Legacy snapshot.** Use an `<id>.json` written before `name` existed: with
    a `path`, the tab restores under that path's base name; a legacy import
    (`path: null`, `dirty: true`) restores as `Untitled` with its content intact
    and no error dialog.

### Document tabs

Run against the desktop build (`task run`). `<appDataDir>` is
`~/.local/share/dev.spalax.zuro` on Linux and
`%APPDATA%\dev.spalax.zuro` on Windows.

1. **Create.** The strip sits at the top of the window, above Ketcher's toolbar.
   The `+` button opens a new tab and activates it; every new tab shows
   `Untitled` with no dirty dot.
2. **Switch.** Draw different structures in two tabs, then click between them:
   each tab shows its own structure. A clean tab that received a programmatic
   load (switching to it) gains no dirty dot.
3. **Autosave per tab.** Edit two tabs, switch between them, wait at least 2 s
   per tab: `<appDataDir>/recovery/tabs/` has one `<id>.ket` and `<id>.json` per
   tab, `index.json` lists the order and the active id, and no tab's `.ket`
   contains another tab's structure.
4. **Rapid switching.** Alternate quickly between tabs several times, then leave
   each tab and return: every structure is intact, and no snapshot contains a
   molecule belonging to another tab.
5. **Restore on relaunch.** Open three tabs with different content, save one and
   leave the others dirty, then **force-kill** the process (`kill -9 <pid>`; do
   not close the window — a normal quit with dirty tabs prompts) and relaunch:
   the same tabs return in the same order with the same active tab, content,
   paths and dirty dots, and **no** prompt appears.
6. **Multi-tab close guard.** With at least two dirty tabs, close the window:
   only **Discard / Cancel** is offered, the title is `Unsaved changes`, and the
   copy reads `<n> documents have unsaved changes.` followed by
   `Are you sure you want to discard them?`. Cancel keeps every tab; Discard
   closes the window, removes only the dirty tabs' snapshots and leaves the clean
   tabs' snapshots in place (a relaunch restores the clean tabs).
7. **Inactive dirty tab.** With one clean active tab and one dirty inactive tab,
   close the window: again only **Discard / Cancel** is offered, the title is
   `Unsaved changes`, and the copy reads `<name> has unsaved changes.` followed by
   `Are you sure you want to discard them?`. Cancel keeps everything; Discard
   keeps the clean tab's snapshot and drops the dirty one.
8. **Single-tab close.** Close a dirty tab with its `×`: it activates first when
   needed and the dialog has the title `Save changes?`, the line
   `<name> has unsaved changes.` and the question
   `Do you want to save them before closing?`, with **Save / Discard / Cancel**
   actions. Cancel keeps it, Discard closes it and removes only its snapshot,
   Save writes it before closing. A middle click on the tab does the same. A
   clean tab closes with no prompt, and the next active tab is the right
   neighbour, otherwise the left.
9. **Open reuse.** In an untouched empty tab, Open a `.ket` file: the file fills
   that tab and the strip does not grow. Repeat from a non-empty or saved tab:
   Open creates a new tab and the existing tabs are untouched.
10. **Active-tab commands.** Save writes the active tab's path only; Save As
    changes only that tab's path; Export changes no tab; New reuses an untouched
    empty active tab and otherwise adds a tab, never replacing or discarding the
    active one.
11. **Styling.** The separator is one 1 px `#cad3dd` line drawn in two layers.
    The strip draws the free-area line as an inset box shadow
    (`boxShadow: "inset 0 -1px 0"` with `tokens.tab.border`), spanning the left
    padding, the gaps and the area after the last tab. Every inactive tab draws
    its own `borderBottom` (`tokens.borderWidth solid tokens.tab.border`), flush
    (`gap: 0`) and at the same y, so the line is continuous under the tabs with
    no 2 px seam. The active tab sets `borderBottom: none` and is the white
    workspace surface with no grey `#e1e5ea` fill, so it is the only tab with no
    line under it. Hovering colours the label/close control with `#3B82F6`, and
    the surface around the tabs is `#eff2f5`. Tab titles never show `*`; unsaved
    tabs show a dot.
12. **One editor.** With the developer console open, switching tabs never mounts
    a second Ketcher canvas, and no per-tab toolbar or dock appears.

### In-app dialog styling

Run against the desktop build (`task run`).

1. **Export dialog.** Draw a structure and click Export: the format dialog opens
   and the editor behind it is only lightly dimmed (~20 % grey, still clearly
   readable), not heavily darkened. Faint diagonal lines are visible across the
   dimmed editor — the overlay is a 10×10 repeating hatch, not a flat wash. A
   flat, hatch-free wash is the bug, not a styling choice. The overlay fades in
   smoothly over about 0.3 s instead of snapping, and the hatch pattern neither
   shimmers nor scales while the backdrop fades.
2. **Close guard.** With unsaved changes, close the window: the close-guard
   dialog opens with the same light dimming, the same faint diagonal hatch
   behind it and the same smooth fade.
3. **Panel shape.** Both dialogs show white panels with `8px` rounded corners,
   no border and no drop shadow. Comparing Export and the close guard side by
   side, they look identical; only their text and buttons differ.
4. **Native parity.** Compare against Ketcher's own modal styling (overlay
   `rgba(94,94,94,.2)` with its `10px 10px` diagonal hatch and a borderless,
   shadowless white panel with `8px` corners): the overlay tint, the hatch, its
   `0.3s` fade and the panel frame match.
5. **Every dialog, both zooms.** Repeat step 1 for every in-app dialog (Export,
   close guard, single-tab close prompt, error dialog): the faint diagonals are
   visible
   behind each of them at 100 % **and** 125 % zoom. Diagonals missing behind any
   one dialog, or only at one zoom, fail this check — the effective
   `background-image` must be the token wrapped in `url("…")`, and good parity
   stops there: the panel has no transform/opacity entrance animation and ours
   is fixed above the whole app rather than scoped to the editor.

### File menu

Run against the desktop build (`task run`) unless a step says browser.
`<appDataDir>` is `~/.local/share/dev.spalax.zuro` on Linux and
`%APPDATA%\dev.spalax.zuro` on Windows.

1. **Placement, icon and items.** The File button is the first element of the
   tab strip, left of the first tab and sharing its height; it is not a second
   row. It shows a 16 px line icon before the `File` label, drawn in the same
   colour as the label (`currentColor`); hovering and opening the menu recolour
   both together and never the icon alone. Clicking it opens one menu listing
   New, Open…, Import…, Save, Save As…, Export…, a separator and Recent
   documents (when the list is empty the heading shows a muted
   `No recent documents` hint). Ketcher's toolbar shows no Save, New or Export
   custom buttons and the app injects no toolbar icon style.
2. **Keyboard and dismissal.** Enter, Space and ArrowDown open the menu and
   focus the first item; ArrowUp opens it on the last. ArrowUp/ArrowDown move,
   Home/End jump, Enter or Space run the focused item, Escape closes the menu and
   returns focus to the File button, and Tab or an outside click closes it
   without running an item. Running an item closes the menu before its dialog
   opens.
3. **New.** With unsaved changes, File → New: a new empty tab opens, the previous
   tab keeps its content and dirty dot, and no dialog appears.
4. **Open is `.ket` only.** File → Open…: the dialog is titled `Open` and its
   filter lists `.ket` files only. Open `benzene.ket`: it fills an untouched
   empty tab (or opens a new one), the title is `benzene`, the tab is clean and
   Save writes that path. A `.mol` file cannot be selected in this dialog.
5. **Import accepts structures.** File → Import…: the dialog is titled `Import`
   and lists Molfile, SMILES, InChI, SDF and RXN. Import `benzene.mol`: the tab
   title is `benzene`, it is clean with `path: null`, and `Ctrl+S` opens Save As
   prefilled with `benzene.ket`. After saving it becomes a `.ket` document.
6. **Save and Save As.** Save writes the active tab's `.ket` path; an untitled or
   imported tab falls through to Save As with `<name>.ket` (or `untitled.ket`).
   Save As writes the chosen file and adopts the new path; the previous file is
   untouched.
7. **Export.** File → Export… opens the existing format dialog (Molfile
   V2000/V3000, SMILES, InChI, SVG, PNG). Export leaves the tab title and its
   `.ket` path unchanged, and a following Save still writes the `.ket` file.
8. **Recent documents.** Open more than ten different `.ket` files. The menu lists
   at most ten entries, newest first, with no duplicates. Choosing an entry opens
   that file; re-opening a path already in the list moves it to the front instead
   of adding a duplicate. Saving and Save As add the written path. Relaunch the
   app: the list is still there.
9. **Missing recent file.** Delete one file that the menu lists, then choose it
   from Recent documents: an in-app error dialog names the file, the entry is
   removed from the list, and the tabs do not change. Re-open the menu: the
   pruned entry is gone.
10. **Native Open loads into the canvas.** Ketcher's top toolbar still has its
    native **Open** button. In a tab named `benzene` with a `benzene.ket` path,
    use it to load a `toluene.mol`: the structure appears in the current canvas,
    the tab title stays `benzene`, the tab keeps its `.ket` path (a following
    `Ctrl+S` still writes `benzene.ket`), no new tab is created, and the Recent
    documents list gains no entry. The canvas change is a normal edit, so the
    tab shows its dirty dot; saving through File → Save writes the canvas into
    the tab's own path. The app still owns `Ctrl+O`, so the keyboard route to a
    document is File → Open…, not the native button.
11. **Native Save As is absent.** Ketcher's toolbar has no **Save As…** entry.
    `Ctrl+S` runs the app Save and `Ctrl+Shift+S` opens the app Save As; no
    Ketcher native Molfile save dialog ever appears. The hiding comes from the
    `buttons` config, with no CSS `display: none` and no DOM query in the app.
12. **Browser fallback.** `pnpm dev` in a normal browser: the File menu opens,
    Save and Export download files, Open and Import are unavailable because they
    need the Tauri picker (no browser file input), and the console stays free of
    errors. The recent list still persists in `localStorage`.
13. **Open the same document twice.** Open `benzene.ket` through File → Open…,
    then open the same file again: the first tab is activated, an in-app
    `Already open` notice reads `This document is already open.`, the strip does
    not grow, the editor keeps its content, and Recent documents still holds one
    `benzene.ket` entry.
14. **Recent entry for an open file.** With `benzene.ket` open, choose it under
    Recent documents: the same activation and notice appear, no tab is created,
    no file is reread, and the list keeps one entry.
15. **Save As onto an open path.** With two tabs, open `benzene.ket` in the
    first, activate the second and Save As to `benzene.ket`: the `Already open`
    notice appears, the file's contents and mtime stay unchanged, the second tab
    keeps its previous path and no recent entry is added. Save As the first tab
    to its own `benzene.ket` path: it writes normally and shows no notice.
16. **Path normalisation.** On Windows open `C:\Docs\benzene.ket`, then open
    `c:/docs/BENZENE.KET`: the first tab is activated with the notice (drive
    paths compare case-insensitively and separators are unified). On POSIX open
    `/docs/a.ket` and `/docs/A.ket`: both open as separate tabs because POSIX
    paths compare case-sensitively; opening `/docs/a.ket` again still activates
    the existing tab instead of adding one.

### Backstage

Run against the desktop build (`task run`) unless a step says browser.

1. **Startup takeover.** Launch with a restored tab set: the backstage is visible
   from the first frame instead of `Loading chemistry editor...`, and it stays
   visible after Ketcher finishes initializing. With the backstage still open,
   no loading splash flashes and the tabs finish restoring underneath. Choose
   the rail's **Back to editor**: the same active tab, canvas and dirty dots are
   shown. Quit and relaunch: the backstage appears again. The top bar shows only
   the logo and the `Zuro` brand line, with no `| Backstage` suffix and
   no top-right Back to Editor control.
2. **Home button.** A 16 px house icon sits at the left of the tab strip,
   immediately before the File button and outside the tab bar. It has no visible
   label: its accessible name is `Backstage` and the hover title shows the same,
   while hovering recolours the icon to the accent and back (`currentColor`).
   Click it: the backstage opens. While the overlay covers the strip the home
   button is not reachable, so return with the rail's **Back to editor** or
   `Escape`: the active tab, canvas, dirty dots and tab order are unchanged.
   Press `Escape`, then repeat and press **Back to editor**: the same state
   returns. The rail's exit button reads **Back to editor**, never
   "Exit Backstage": it does not quit the application.
3. **Rail and focus.** The rail is a `nav`, not a tab list, and has exactly four
   sections: Welcome, Open, Models and About. They are real buttons, each with a
   16 px line icon before its label (home, folder-open, cube, info) drawn in the
   text colour, and the active one carries `aria-current="page"`. The rail has
   no **Settings** entry. The default on
   first open is Welcome. ArrowUp/ArrowDown/Home/End move focus. `Tab` cycles
   inside the overlay and never reaches the editor behind it; the overlay has
   `role="dialog"` and `aria-modal="true"`.
4. **Welcome and default section.** The pane is titled `Welcome` with the
   subtitle `Start from a blank canvas or a template.` under a `TEMPLATES`
   heading. Edit a document, close the backstage, then reopen it: it shows
   **Welcome**, never a blank content pane (the section defaults to `welcome`
   and the overlay unmounts on close; the committed activity-21 `new` default is
   what produced the blank pane). A stale or unknown section id — the value a
   hot reload can leave behind — also renders **Welcome**, because
   `renderSection` falls back to Welcome; no id reaches an empty pane.
   The actions sit in a **horizontal row**, not a vertical column: on a wide
   pane Back to editor (when present), Blank canvas, Import structure… and Open
   project… share one wrapping row at most four actions wide, and each button is
   only as wide as its label, never stretched to the pane; narrow the window and
   the row wraps instead of stacking into a full-width list.
   On a **first run** with no document — the only tab is untouched (no path, no
   name, not dirty, empty structure) — Welcome has **no Back to editor action**
   and **Blank canvas** is the primary, accented action, with Import
   structure… and Open project… secondary; the top bar shows no Back to Editor
   button. **Blank canvas** reuses that untouched tab, so the strip still holds
   one tab, and closes the
   backstage; once the tab holds a document (drawn or opened), **Blank canvas**
   adds a second tab and leaves the edited tab untouched.
   **Import structure…** lists Molfile, SMILES, InChI, SDF and RXN and lands a
   clean `path: null` tab named after the file; **Open project…** lists `.ket`
   only and adopts the path and name. Cancelling either picker leaves the editor
   unchanged.
5. **Templates come from the real library.** Open the backstage on an initialized
   editor: the `TEMPLATES` area paints four skeleton cards at once — in the grid
   shape, not clickable, with no name or structure — while the library is built
   after paint, then the cards match entries of Ketcher's **Structure Library**
   (functional groups plus salts and solvents), not a fixed ring list. Compare
   with the library opened through **More templates**: a card's structure and
   name exist there too, and no card is a hand-written or invented entry.
   Resize the window from wide to narrow and back: the grid still shows exactly
   four cards and wraps onto more rows instead of dropping to two, six or eight;
   there is no width-based count. The grid never shows a card twice and never
   more than four, and a library smaller than four shows all of it. Close and
   reopen the backstage several times: the visible subset changes
   (re-randomized on open) while the cached library is reused, with no second
   library serialization. Each card shows a rendered SVG preview produced by
   Ketcher/Indigo, the entry name, a one-line abbreviation (or its group) and a
   `Functional group` or `Salt or solvent` chip, with no molecular-weight chip.
   The preview draws the **structure with bonds** — atoms and bonds, never the
   library abbreviation `CN` or `OMe` and never brackets — because the preview
   copy removes its SGroups. While a preview renders, its area shows a
   small inline SVG spinner; a failed render shows `Preview unavailable`, never
   a hand-drawn structure. Click a card: a **new** tab opens with that library
   structure drawn from its KET (the original entry, so the abbreviation group
   is preserved), the tab is **dirty** and titled after the entry with
   `path: null`, so the first Save opens Save As, and the backstage closes;
   clicking a card twice produces two tabs rather than reusing one. With a
   **document** open — a tab with a path,
   a name or content, i.e. not an untouched empty tab — the Welcome pane's
   first action is a primary **Back to editor — `<active tab>`** (name plus `*`
   while dirty, e.g. `Back to editor — Boc*`) and Blank canvas is secondary.
   Click it: the overlay closes
   on the active tab with the canvas, dirty flags and tab order unchanged, and
   no save. Draw on a blank tab or open a `.ket`, reopen the backstage with the
   home button and confirm the action appears and is primary. On a first run
   with only the untouched empty tab it is absent and Blank canvas is primary;
   the branch keys on `isUntouchedTab`, not on the number of tabs, and the
   source test pins it.
   Click **More templates** beside the `TEMPLATES` heading: the backstage closes
   and Ketcher's **Structure Library** opens with its template, functional-group
   and salts tabs. Pick a structure: the dialog closes, the template tool is
   active, and the next canvas click places it; Escape or cancel closes the
   library without changing the canvas. There is no in-app fake gallery. With
   the editor not ready, More templates stays disabled and no card renders.
6. **Empty library.** Load the backstage with a library that yields no entries
   (for example, stub both provider lists empty before `onInit`): the
   `TEMPLATES` area shows the muted `No templates available` line, no cards, no
   curated ring fallback and no invented structure; **More templates** stays
   available. Restore the lists and reopen: the real cards return.
7. **Tool reset.** Open **More templates**, pick a structure so the template
   tool is armed and the ghost structure follows the cursor, then immediately
   open the backstage with the home button: no structure follows the cursor over
   the backstage, and closing it leaves the canvas unchanged. Repeat, arming the
   tool again and switching to another tab (click a tab or `Ctrl+Tab`): the
   newly activated tab shows its own structure and nothing follows the cursor.
   The reset dispatches Escape to the Ketcher root; no Ketcher toolbar button is
   clicked and neither tab's content changes.
8. **Open.** Add more than five real `.ket` files to the recent list, then open
   the backstage and select Open: it shows the same **Recent structures** table
   as Welcome — newest first, capped at five, with thumbnail, Format, Size,
   Indigo Validation, Last Modified and an Actions cell — plus **Remove** beside
   **Open** on each row, and the currently open tabs (Switch) below the table.
   The rows and loading match Welcome exactly and the loader runs once (no
   duplicate stat, validation or render requests between the two panes). Click
   **Remove**: that row disappears together with its stored recent entry, and no
   tab or file changes; reopen the backstage and the entry stays gone. Click
   **Open** on a listed path: it opens through `openProject`; if it is already
   open, the existing tab is activated, the `Already open` notice appears and no
   tab or entry is duplicated. Choosing a row in the open-tabs list (Switch)
   activates that tab and closes the backstage. With no recent entries, the
   table's muted `No recent structures` row shows and the open-tabs list remains.
9. **Models.** The rail shows **Models** between Open and About. Selecting
   it opens a pane with only a heading and a muted, non-interactive note about
   the section being reserved: no list, no buttons, no model names, versions or
   download counters, and nothing that can be clicked.
10. **No file section.** The backstage has no Save & Export section and no
    status strip: the content pane reaches the bottom edge. Save, Save As and
    Export are reachable from the File menu only, exactly as before.
11. **No Settings pane.** The backstage has no Settings section and no settings
    controls: no value, unit, preset, reset or sliders icon anywhere in the
    rail or content pane. Settings are not duplicated from Ketcher.
12. **Ketcher's toolbar settings.** The editor toolbar still shows the native
    **Settings** button (`src/ui/editorButtons.ts`). Click it: Ketcher's own
    settings dialog opens. Change atom coloring, bond length and image
    resolution there and confirm the canvas follows; quit and relaunch and the
    values persist through Ketcher's own `ketcher-opts` storage. Ketcher's ACS
    preset and reset-to-defaults inside that dialog still work. The app keeps no
    settings state of its own.
13. **About.** Compare with `curl -s http://127.0.0.1:<port>/v2/info`: the Indigo
    version and the sidecar port match `indigo_version` and `api_path`. The app
    version matches `package.json`/the installed release, and the Ketcher and
    React versions match the `ketcher-react` and `react` dependencies. The
    platform row is present and the runtime row reads `Desktop (Tauri)` in the
    app shell (`Browser` under `pnpm dev`). Ketcher (Apache-2.0), Indigo
    (Apache-2.0) and ONNX Runtime (MIT) links open in the system browser. No
    build SHA, commit, build date, IUPAC version or models counter is shown;
    while `/v2/info` is unavailable the Indigo and port rows read `Unavailable`.
14. **Removed content.** The templates grid is the only Stitch mock surface that
    exists, and it carries real structures only. The backstage contains no "Open
    from Indigo sidecar", coordinate-grid note, validity badges,
    molecular-weight chips, "Browse all fragments" or models counter, and no
    disabled placeholder for any of them.
15. **Browser fallback.** `pnpm dev` in a normal browser: the backstage opens,
    New and the template cards work in memory, Save/Export download, Open/Import
    need the desktop picker, Ketcher's own toolbar Settings dialog still works,
    and the About app version comes from the compiled constant with Indigo/port
    `Unavailable`. The console stays free of errors.

### Recent structures

Run against the desktop build (`task run`) with at least three real `.ket` files
on disk.

1. **Real rows.** Open the backstage and scroll Welcome below the template grid:
   under the `RECENT STRUCTURES` heading the compact table lists the most recent
   documents, newest first, capped at five, with the columns Structure Name,
   Format, Size, Indigo Validation, Last Modified and Actions. Compare one row
   with `ls -l`/`stat`: the size matches the byte count and Last Modified matches
   the file's mtime, as `Today, HH:MM` (24-hour, local), `Yesterday` or
   `Mon D, YYYY` (en-US), Format is `KET` and the name is the file base name
   (full path in the hover title). With no recent entries the pane shows the
   muted `No recent structures` row instead of data rows.
2. **Validation badge.** Duplicate a valid `.ket`, add a valence error (for
   example a carbon drawn with five bonds) and open the backstage: the valid row
   reads **Valid** in green and the broken row reads **Warnings** or **Invalid**
   in amber/red, matching the error Indigo reports. A file that cannot be parsed,
   a deleted file and an unavailable editor show the muted `—` badge, never
   Valid or Invalid; no badge appears without the matching check result.
3. **Cached thumbnail.** Open a document for the first time and note the sidecar
   log line for `POST /v2/indigo/render`. The row shows a 40 × 32 px SVG
   thumbnail and
   `<appDataDir>/previews/` now holds one `<64-hex>.svg` whose name matches the
   SHA-256 of the UTF-8 molfile derived from that `.ket`. The exact
   `previewFilePath` composition (`appDataDir` + `previews` + `<hash>.svg`) is
   covered manually here. Close and reopen the backstage: the thumbnail
   is instant, a second identical `.svg` is not written and no new render request
   appears in the sidecar log. A failed render leaves the neutral placeholder and
   writes no file.
4. **Missing file.** Rename or delete one recent `.ket` and reopen the backstage:
   its row stays, shows `—` for Size and Last Modified, the muted `—` badge for
   validation and the neutral thumbnail, and clicking **Open** surfaces the
   in-app error without removing the row or inventing values. Restore the file
   and reopen: the real size, date, validation and thumbnail return.
5. **`.ket` untouched.** Record the file's hash and mtime, open the backstage,
   let the table stat, validate, render and reopen the row, then compare: the
   `.ket` content, mtime and format are unchanged and the file contains no
   preview, validation or thumbnail field. Thumbnails exist only under
   `<appDataDir>/previews/`.

### Responsive layout (US-006, ADR 0021)

> Run against the desktop build (`task run`) and, for touch, notch and on-screen
> keyboard checks, a real phone/tablet WebView (US-007 consumes this contract).
> Browser emulation proves layout, reachability and `pointer: coarse` rules but
> cannot prove a physical notch or a real OS soft keyboard. Record each item's
> observed result on the actual device/VM; do not mark a manual item from a
> Playwright run.

Reference viewports are contract values, not device names: `360×640` (phone
portrait, compact), `640×360` (phone landscape, medium), `768×1024` (tablet,
medium), `900×600` (narrow desktop window, medium), `1280×800` (default desktop,
desktop) and `1920×1080` (wide desktop, wide). The Tauri window default stays
`1280×800` and its minimum is `360×480`.

1. **Reference viewports and controls.** Resize the desktop window through
   `900×600`, `360×480` (the Tauri minimum) and `1920×1080`, and check the
   reference sizes on phone/tablet WebViews. At every size there is no
   page-level horizontal scroll, app chrome does not cover the toolbar or
   canvas, the canvas keeps a usable drawing area, and File, Save, New, Export,
   Models and Search stay reachable. On narrow widths Ketcher 3.21 collapses
   New, Export, Models and Search behind its own dropdown next to Save: open it
   and confirm the entries are visible, not clipped, and work; every native
   Ketcher tool stays reachable too.
2. **Backstage reflow.** Below 1024 px the rail + pane becomes a single pane
   with a compact selectable section nav above it: Welcome, Open, Models and
   About are all reachable from the nav, Welcome is the default, Models still
   opens the real `ModelSetupDialog` above the overlay, and Back to editor,
   Escape and the focus trap behave as on desktop. At `1280×800` and
   `1920×1080` the rail stays beside the pane.
3. **Tab strip.** Open enough documents to overflow the strip: labels stay in
   one horizontally scrolling row (never wrapping into rows that eat canvas
   height), every tab is reachable, the active tab is scrolled into view, and
   the dirty dot, naming tooltip and accessible label are unchanged. Home and
   File stay fixed before the list.
4. **Template grid and recent structures.** The Welcome template grid shows
   4 columns on desktop/wide, 2 at medium widths and 1 on compact with no
   nested horizontal scrolling and four real cards. Below 1024 px the Recent
   structures table renders as stacked labelled cards keeping thumbnail, name,
   format, size, validation status, date and Open/Remove; desktop keeps the
   table.
5. **Dialogs, Models and Search.** Below 1024 px and in short viewports (for
   example `640×360` and `900×600`) dialogs fill the safe area with a scrollable
   body and sticky header/actions; every action and focused field stays
   reachable, while role, accessible name, focus trap and Escape are unchanged.
   At `1280×800` the centered panel is unchanged. Long search result lists
   scroll inside the body with Clear cache/Close sticky.
6. **Touch targets and mobile input.** On a real touch screen (`pointer: coarse`)
   measure the custom toolbar controls (including the collapsed dropdown
   entries), tabs and close control, backstage nav/cards/table actions, dialog
   and Models buttons/fields, search controls and File menu items: each is at
   least `44×44` CSS pixels, inputs use at least `16px` text, and nothing is
   reachable only by hover. With a mouse (`pointer: fine`) desktop density is
   unchanged.
7. **Safe areas, notches and orientation.** On a device with a notch/cutout or
   home indicator, the shell, backstage, tab strip, toolbar, near-full-screen
   dialogs and sticky actions stay inside the safe area in both portrait and
   landscape (`viewport-fit=cover`, `env(safe-area-inset-*)`). Rotate while a
   dirty document, multiple tabs, an open dialog and a typed query are active:
   the document, tabs, dirty state, undo history, dialog and input value
   survive, the editor is not remounted, and the layout tier updates (`360×640`
   compact ↔ `640×360` medium).
8. **Real on-screen keyboard (manual, cannot be emulated).** Focus the Search
   query input and a dialog input on a real phone WebView: the shell/dialog
   follows the visual viewport, the focused field scrolls above the keyboard,
   and the sticky actions remain reachable. No fixed height clips the field.
9. **Desktop `1280×800` unchanged.** Drawing, toolbar density, centered dialog
   panels, layout, performance and the `1280×800` default window with the
   `360×480` minimum remain as before; wide `1920×1080` uses the desktop shell
   with extra width.

**Automated evidence (ACT-04, local Linux Chromium with mocked Tauri/sidecar
boundaries; no real device, notch, OS keyboard or network):**

| Check                                     | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Playwright responsive matrix              | `e2e/responsive.spec.ts` in all six `viewport-*` projects (`360×640`, `640×360`, `768×1024`, `900×600`, `1280×800`, `1920×1080`): **36 passed, 6 skipped** (coarse-only touch-target test skipped on the three fine projects; fine-density test skipped on the three coarse projects). Covers no page overflow, viewport meta/safe-area report, backstage single-pane vs rail+pane, template grid columns 1/2/4, stacked recent cards vs table, usable canvas and reachable Ketcher toolbar/File menu controls, horizontal tab-strip scroll with active tab visible, Models/Search near-full-screen scrollable body with sticky actions, coarse `44px` targets and `16px` inputs, orientation/resize state preservation. |
| Default Playwright suite                  | Default `chromium` `1280×800` project ignores `responsive.spec.ts` and the existing **81** tests stay green. The full `pnpm exec playwright test` run is **117 passed, 6 skipped** (123 total: 81 existing + 42 matrix; the 6 skips are the conditional coarse/fine tests).                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Vitest + policy/contract tests            | Vitest **1089 passed** (including the responsive CSS/source contracts updated for the wrapping Ketcher toolbar); policy tests remain green.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Layout defect fixed by the matrix         | Narrow Ketcher toolbars previously scrolled horizontally with `overflow-y: hidden`, which clipped Ketcher 3.21's own collapsed custom-buttons dropdown (New/Export/Search unreachable). The app-level override now wraps the toolbar rows and keeps `overflow: visible`, preserving every tool and the canvas area.                                                                                                                                                                                                                                                                                                                                                                                                      |
| Pending manual rows (real device/WebView) | Phone portrait/landscape `360×640`/`640×360`, tablet `768×1024`, narrow desktop `900×600` and `360×480` minimum, wide `1920×1080`, real touch-target measurements, notches/safe areas, real on-screen keyboard above the focused field, and unchanged desktop `1280×800` drawing/performance.                                                                                                                                                                                                                                                                                                                                                                                                                            |

### Self-contained AppImage (0.2.0)

The 0.2.0 AppImage bundles GTK3, WebKitGTK 4.1 and the WebKit helper processes
from the Debian 12 base. It must start without the host's `libwebkit2gtk-4.1`.
The GPU driver stack (EGL/GL/GBM/DRI) stays on the host on purpose; the app
falls back to X11 through XWayland.

1. **Static check.** Run
   `scripts/verify-appimage.sh build/packages/chemistry-draw_0.2.0_amd64.AppImage`.
   It extracts the AppImage and must end with `verify-appimage: OK`. The output
   shows `[ OK ]` for `chemistry-draw`, `indigo-server.bin`, `imago-worker.bin`
   (a 0.x artifact from before the 1.x Imago removal; the 1.x line ships none)
   and `WebKit{Web,Network,GPU}Process`, `WEBKIT_EXEC_PATH exported`, and
   `highest required: GLIBC_2.36 (documented floor 2.36)`. The artifact size is
   printed as `171205824 bytes (164MB)` for this build; a changed size is not a
   failure, a changed glibc floor is.
2. **glibc floor.** The floor is the base's real floor, not an assumption:
   `ldd --version | head -n1` on the Debian 12 builder reports 2.36, and the
   bundled ELFs require nothing newer. On the test host
   `ldd --version | head -n1` must report **2.36 or newer**; an older host is
   unsupported and must not be used to judge the build.
3. **No host WebKit.** In the test container or host,
   `dpkg -l | grep libwebkit2gtk` must print nothing (or only a package that the
   AppImage does not use). A `libwebkit2gtk-4.1-0` install means the check is
   not proving self-containment.
4. **Offline start without firejail.** firejail is not installed on every host.
   Substitute the same guarantees with Docker on a clean `debian:12-slim`:
   install only `xvfb`/X and the GPU client libraries (`libgl1`, `libegl1`,
   `libglx-mesa0`, `libgles2`, `libegl-mesa0`, `libgbm1`, `libdrm2`, `xauth`,
   `iproute2`, `procps`) — **not** `libwebkit2gtk-4.1` — and run the extracted
   AppDir with `--network none`:

   ```bash
   docker run --rm --network none --cap-add=NET_ADMIN \
     -v "$PWD/squashfs-root:/app:ro" chemistry-draw-offline-test bash -c '
       ip link set lo up
       export HOME=/root
       xvfb-run -a /app/AppRun > /tmp/app.log 2>&1 &
       sleep 30
       ps -ef | grep -E "chemistry-draw|indigo-server|WebKit"
       cat /tmp/app.log
       exec 3<>/dev/tcp/1.1.1.1/443 && echo EXTERNAL_REACHABLE || echo EXTERNAL_BLOCKED
     '
   ```

   For this build the observed result was: `chemistry-draw` alive,
   `WebKitNetworkProcess`/`WebKitWebProcess` alive, `indigo-server.bin` alive,
   `indigo-server listening on http://127.0.0.1:9321`, `127.0.0.1:9321 open`,
   `EXTERNAL_BLOCKED`, and no missing-library line. This was **headless**: the
   process tree and sidecar were observed, the window was not visually
   inspected. Where firejail exists the shorter equivalent is
   `firejail --net=none --quiet ./chemistry-draw_0.2.0_amd64.AppImage`.

   **firejail re-check (2026-12-04).** firejail 0.9.82.2 was installed on the
   0.x host. `firejail --net=none` blocks external traffic (`NET: blocked`) and
   `--private` leaves the home empty. The 0.2.0 AppImage started under
   `firejail --net=none` reaches GTK init with no
   `error while loading shared libraries`: the bundled stack resolves inside
   the sandbox. The window could not be observed from the automation shell
   (it has no X display; `xdpyinfo` fails outside firejail too), so the visual
   pass in step 5 still applies.

5. **Visual pass on a desktop.** On a host with X11/Wayland and no
   `libwebkit2gtk-4.1`, launch the AppImage: the window and editor appear, the
   sidecar logs `indigo-server listening`, and
   `curl -s http://127.0.0.1:9321/v2/info` answers. If a host's EGL stack
   misbehaves, retry with `WEBKIT_DISABLE_COMPOSITING_MODE=1` before reporting a
   regression.

### AppImage static runtime (unreleased, US-104)

Builds after 0.2.0 embed the pinned statically linked `AppImage/type2-runtime`
release `20251108` (ADR 0004) instead of the old dynamic runtime that
`dlopen`ed `libfuse.so.2`. The 0.2.0 AppImage above is the **last artifact with
the dynamic runtime** and is kept as historical evidence; on a FUSE 3 only host
such as Fedora 45 it fails at startup, before the bundled application runs.

To validate a fixed artifact:

1. **Static check.** `scripts/verify-appimage.sh` prints the new
   `[ OK ] runtime is statically linked` line and still ends with
   `verify-appimage: OK`. A `[FAIL] runtime is dynamically linked (needs
libfuse2 on the host)` line means the runtime was not the pinned static one.
2. **Launch without `libfuse2`.** On a host without `libfuse2` (Fedora 45 is
   the reference), launch the AppImage: it must mount and start. The FUSE 3
   kernel module and `/dev/fuse` are still required; only the userspace
   `libfuse2` package dependency is gone.
3. **The editor renders, on Wayland and on X11.** The window must show the
   editor, not a blank surface. GTK picks the session backend (native Wayland,
   or X11 when there is no compositor), and both must render. Repeat with
   `GDK_BACKEND=x11` and, on a Wayland session, `GDK_BACKEND=wayland`. A blank
   window with `Could not create default EGL display: EGL_BAD_PARAMETER` in the
   log means the Wayland client stack was bundled: the host's `libwayland-*`
   must be used (ADR 0005), and `scripts/verify-appimage.sh` prints
   `[ OK ] Wayland client stack left to the host`. The static check fails with
   `[FAIL] the AppDir bundles the Wayland client stack` otherwise. If a host's
   EGL stack still misbehaves, retry with `GDK_BACKEND=x11` or
   `WEBKIT_DISABLE_COMPOSITING_MODE=1`.

### Packaging

- The AppImage is self-contained: it bundles GTK3, WebKitGTK 4.1, the WebKit
  helpers and the X11/Wayland client libraries from the Debian 12 base, and
  leaves the GPU driver stack to the host.
- `.deb`/`.rpm` install into `/usr/bin` and `/usr/lib/Zuro` (Tauri's
  product-name resource directory); the AppImage uses `/usr/lib/Zuro`.
- No `libstdc++`/`libgcc_s` inside any artifact.
- No bundled `libfontconfig*`, `libfreetype*`, `libexpat*`, `libpng*` or
  `libbrotli*` inside any artifact: the distribution provides them.

### Zuro packaging smoke-test matrix (US-002, ACT-07)

The rebrand ships the product as **Zuro**: package and binary name `zuro`,
bundle identifier `dev.spalax.zuro`, and desktop entries named for the target
(`dev.spalax.zuro.desktop` for PKGBUILD/AppImage, Tauri's `Zuro.desktop` for
the `.deb`/`.rpm` bundles) with `Name=Zuro`, `Exec=zuro`, `Icon=zuro`. The
repository URL (`github.com/spalax-dev/chemistry_draw`)
and the model URL (`huggingface.co/spalax-dev/chemistry-draw-ocsr`) stay
unchanged, and the Ketcher (EPAM, Apache-2.0), Indigo (Apache-2.0) and model
provenance attribution stays in the packaging metadata (`PKGBUILD`,
`src-tauri/tauri.conf.json`, `LICENSE`, `NOTICE`).

**Breaking-change notes.** The Zuro rebrand is a breaking release under the
SemVer/release-please policy: the final story commit uses `feat!` and a
`BREAKING CHANGE:` footer, and the release notes call out the new name,
identifier `dev.spalax.zuro`, app-data path move, non-destructive first-run
migration from `dev.spalax.ChemistryDraw`, the `zuro.recent` key (with a
one-time legacy `chemistry-draw.recent` fallback), the Trazo logo and the
Ultramar palette. There is no compatibility alias for the old identifier or
paths; the first-run copy is the only bridge, and the legacy app-data stays
intact. `CHANGELOG.md` and `docs/generated/` are never hand-edited.

| Target        | Artifact / entry                                                 | Checks to run                                                                                                                                                                                                                                                         | Linux status (this environment)                           | Windows status                     |
| ------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------- |
| Debian/Ubuntu | `Zuro_<version>_amd64.deb`                                       | `dpkg-deb -I`, `dpkg-deb -c` for `/usr/bin/zuro`, `/usr/bin/indigo-server`, `/usr/lib/Zuro/...`, `/usr/share/applications/Zuro.desktop`; `ldd` sidecar (no `not found`/bundled `libstdc++`); packaged sidecar smoke; install/uninstall; save/export/model/recognition | rebuilt and inspected; see ACT-07 evidence below          | n/a                                |
| Fedora/RHEL   | `Zuro-<version>-1.x86_64.rpm`                                    | `rpm -qpi`, `rpm -qpl`, `rpm -qpR`; same payload, desktop entry, binary, dependency and uninstall checks as the `.deb`                                                                                                                                                | rebuilt and inspected; see ACT-07 evidence below          | n/a                                |
| AppImage      | `zuro_<version>_amd64.AppImage`                                  | `scripts/verify-appimage.sh`; extract and inspect `usr/bin/zuro`, icon, `dev.spalax.zuro.desktop`, `Name=Zuro`; launch smoke where display allows; confirm no WebKit/Imago/OpenCV payload leakage                                                                     | rebuilt and static checks run; recall headless GUI limits | n/a                                |
| Arch          | `PKGBUILD` (`pkgname=zuro`)                                      | static review: `target/release/zuro`, `/usr/lib/Zuro`, `dev.spalax.zuro.desktop`, `Name=Zuro`, `Exec=/usr/lib/Zuro/zuro`, `Icon=zuro`, repository URL/license preserved                                                                                               | metadata checked; `makepkg` not available on this host    | n/a                                |
| Windows NSIS  | `Zuro_<version>_x64-setup.exe` (CI artifact `zuro-windows-nsis`) | CI `windows` job (`.github/actions/windows-build`) builds the installer, sidecar smoke, and uploads `zuro-windows-nsis`; packaged installer install/first-run/save/export/model/recognition/uninstall must be verified on Windows                                     | **pending — Windows-only**, cannot run on this Linux host | **pending** on a Windows host / CI |

The full interactive packaged smoke (install, first-run migration, save/export,
model flow, recognition, uninstall) is recorded with exact commands and
observed output in the ACT-07 close evidence; anything that cannot run in a
headless Linux environment is listed as pending above rather than marked done.

#### ACT-07 packaging smoke evidence (2026-12-21, Linux)

- `bash scripts/build-image.sh --no-cache` rebuilt the Debian 12
  `chemistry-builder` image (the previous image shipped `libimago`/OpenCV and
  the packaging guard correctly refused it).
- `bash scripts/build-packages.sh` built, repacked and copied:
  - `build/packages/Zuro_0.1.8_amd64.deb` — 29,552,138 bytes;
  - `build/packages/Zuro-0.1.8-1.x86_64.rpm` — 29,686,279 bytes;
  - `build/packages/zuro_0.1.8_amd64.AppImage` — 27,871,736 bytes.
- Debian control: `Package: zuro`, `Version: 0.1.8`, `Maintainer: Zuro
Contributors`, Ketcher (Apache 2.0, EPAM Systems) and Indigo attribution in
  the long description, `Depends: libgl1, libstdc++6, libwebkit2gtk-4.1-0,
libgtk-3-0`.
- RPM metadata: `Name: zuro`, `Version: 0.1.8`, `Release: 1`,
  `License: Apache-2.0`, same Ketcher/Indigo description.
- Both packages install `/usr/bin/zuro`, `/usr/bin/indigo-server`,
  `/usr/lib/Zuro/lib/linux-x86_64/{libindigo.so,libindigo-renderer.so,
libonnxruntime.so -> libonnxruntime.so.1 -> libonnxruntime.so.1.31.0}`,
  `/usr/share/applications/Zuro.desktop` (`Name=Zuro`, `Exec=zuro`,
  `Icon=zuro`) and `zuro.png` icons. No `libimago`, OpenCV, `.onnx`, `models/`,
  `manifest.json`, bundled `libstdc++` or `libgcc_s` was found in either
  payload.
- `ldd` on `/usr/bin/zuro` resolves host GTK/WebKit/libstdc++; `ldd` on the
  packaged `indigo-server` with `LD_LIBRARY_PATH=/usr/lib/Zuro/lib/linux-x86_64`
  resolves `libindigo` and `libindigo-renderer` from the package, with no
  `not found`.
- Install/uninstall smoke in temporary roots passed for both formats
  (`dpkg --root ... -i/-r` and `rpm --root ... --nodeps -i/-e`), confirming
  the binary, desktop entry and `libonnxruntime.so.1.31.0` install and are
  removed cleanly.
- Packaged sidecar smoke with an empty model root (extracted `.deb` and
  AppImage payloads): `/v2/health` and `/v2/info` returned `200` with
  `version: 0.1.8`, `indigo_version` `1.49.0.0-g92d2821...` and
  `imago_versions: []`; `/v2/models` returned `ready: false`,
  `manifest_present: false`, `installed_bytes: 0`, `total_bytes: 323987190`,
  `download.state: "idle"`.
- Packaged sidecar with the repository model root and packaged ORT library:
  `/v2/models` returned `ready: true`, `installed_bytes: 323987190`,
  `download.state: "ready"`; `/v2/info` advertised `imago_versions:
["local-ocsr"]`; `POST /v2/imago/uploads` with `caffeine.png` polled to
  `state: "SUCCESS"` with a V2000 molfile (`14 15`, `M  END`).
- AppImage extraction: `usr/bin/zuro`, `usr/bin/indigo-server`,
  `usr/lib/zuro/lib/linux-x86_64/*`, `zuro.png`, `.DirIcon`,
  `dev.spalax.zuro.desktop` (`Name=Zuro`, `Exec=zuro`, `Icon=zuro`) and
  `AppRun` executing `usr/bin/zuro`; the packaged AppImage sidecar also
  answered `/v2/health` with `version: 0.1.8`.
- **Known pre-existing develop gap:** `scripts/verify-appimage.sh` stops with
  `AppRun.env is missing from the AppDir` because this 1.x develop branch still
  builds the minimal `make-appimage.sh` AppDir while the verifier was ported
  from `main` for the self-contained appimage-builder layout (merge `6dd038b`
  left the 0.x AppImage path on develop). The static checks it did run were
  `[ OK ] runtime is statically linked` and `[ OK ] Wayland client stack left to
the host`. Porting the self-contained AppImage path belongs to the US-11/US-104
  follow-up on 1.x, not to the rebrand.
- **Pending (cannot run in this headless Linux environment):**
  - Windows NSIS rebuild, installer install/uninstall and packaged GUI smoke
    (`windows` CI job / `.github/actions/windows-build` artifact
    `zuro-windows-nsis`).
  - Packaged GUI interactive pass: first launch, legacy `dev.spalax.ChemistryDraw`
    first-run migration, Save/Save As `.ket` and Export dialogs, model setup
    dialog download/verify and recognition from the canvas (the packaged
    sidecar recognition path above is verified; the WebView dialogs and canvas
    are not).
  - Arch `PKGBUILD` build (`makepkg` is not installed on this host); its static
    metadata is covered by `scripts/lib/zuro-packaging.test.mjs`.

### Zuro US-001 VM validation (Windows and Linux)

> User-run packaged-app validation, not an automated gate. The committed
> Playwright suite covers the rendered flows against the Vite dev server with
> mocked Tauri IPC and sidecar responses; it does not replace this pass. Run the
> checklist on a clean profile on each platform, record the observed result in
> the evidence table below, and file every failed step as a backlog story or fix
> it before story approval.

#### Automated validation evidence (ACT-03 Playwright, ACT-04 CI)

The automated results below are repeatable local/CI evidence; they do not
replace the user-run VM rows and never clear a pending VM marker.

| Check                          | Result                                                      | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------ | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ACT-03 Playwright suite        | **passed** — 46 tests, run twice; about 2.2 minutes per run | `pnpm test:e2e` (Vite dev server in Chromium) covers the file workflow (new/open/save/export and close guard), backstage (Welcome/Open/Models/About navigation and recent/template surfaces), Models dialog states (missing/downloading/verifying/ready/verify-corrupt/repair) and recognition states (success, below threshold, failure/503, offline/timeout, 400 upload). Boundaries are mocked Tauri IPC and sidecar `/v2/*` HTTP with committed fixtures; no real model download, network call, sidecar process or ONNX inference.       |
| ACT-04 CI                      | **configured** — GitHub Actions run pending                 | The Ubuntu `ci` job installs Playwright Chromium (`pnpm exec playwright install --with-deps chromium`) and runs `pnpm test:e2e`, uploading `build/playwright-report`, `build/playwright-results` and `build/playwright-junit.xml` on failure. The Windows `windows` job still builds and uploads the NSIS installer (`zuro-windows-nsis`) unchanged. Packaged-app, real-model and VM checks remain manual or gated. Local workflow validation and contract tests passed; the actual GitHub CI run for branch `us-001-validation` is pending. |
| ACT-03 `below_threshold` state | **covered by fixture**                                      | The rendered UI never calls `/v2/ocsr/recognize`; the `below_threshold` user-visible state is covered through the `/v2/imago/uploads` `low_confidence` FAILURE fixture. The direct `200` `/v2/ocsr/recognize` route with `below_threshold: true` stays covered by sidecar backend tests.                                                                                                                                                                                                                                                     |

The Windows installer is built by the GitHub Actions `windows` job and uploaded
as the `zuro-windows-nsis` artifact (`target/release/bundle/nsis/*.exe`, the
`Zuro_<version>_x64-setup.exe` installer). That job validates the NSIS build and
the sidecar smoke only; it is not the VM acceptance run. Build the Linux packages
with `task packages` (`.deb`, `.rpm` and AppImage under `build/packages/`) or use
the matching release artifacts.

App-data directory: `~/.local/share/dev.spalax.zuro` on Linux (honours
`$XDG_DATA_HOME`) and `%APPDATA%\dev.spalax.zuro` on Windows. The legacy source
for migration is the sibling `dev.spalax.ChemistryDraw` directory.

1. **Install package.**
   - **Windows:** run `Zuro_<version>_x64-setup.exe`; record any SmartScreen or
     UAC prompt and confirm the install completes and the Zuro entry launches the
     app.
   - **Linux:** install the `.deb` (`sudo apt install ./Zuro_<version>_amd64.deb`)
     or `.rpm` (`sudo dnf install ./Zuro-<version>-1.x86_64.rpm`), or run the
     AppImage after `chmod +x zuro_<version>_amd64.AppImage`. Confirm `zuro` and
     `indigo-server` are installed and the desktop entry launches the app.
   - Reinstall or repair is not required for this pass; note the installer
     version and artifact name for the evidence table.
2. **First run (clean profile).** With neither app-data directory present,
   launch Zuro. On the empty model root the Models setup dialog opens once
   (`Image classifier`, `Structure recognition`, `Not installed`, total
   `323987190` B) and no download starts (`GET /v2/models` reports
   `download.state: "idle"`). Click **Later**: the dialog closes and does not
   reopen by itself. The backstage opens on **Welcome** and the rail lists
   Welcome, Open, Models and About. **About** shows the Zuro version matching the
   package, Ketcher `3.21.0`, Indigo `1.49.0` and the real sidecar port, with
   Runtime `Desktop (Tauri)`. No native alert or second OS window appears, and
   `<appDataDir>/logs/zuro.log` exists.
3. **Drawing and Indigo operations.** Draw a small molecule (for example
   benzene), run Layout and Clean, and undo/redo: the structure stays valid and
   the editor responds. Save it as a `.ket` document (Save and Save As), then
   use **New**, **Open…** and **Import…** with a `.ket` and a structure file
   (`.mol`/`.smi`). **Export** each format (Molfile V2000/V3000, SMILES, InChI,
   SVG, PNG): every file is non-empty and opens in an independent viewer, while
   the tab title and `.ket` path do not change and a following Save still writes
   the `.ket` file.
4. **Model download, verify and repair.** On the clean root, open the Models
   dialog and click **Download**. Confirm the state, bytes of `323987190`, an
   integer percent and the current artifact path advance; at the end the status
   is ready, `<appDataDir>/models/manifest.json` exists, and image recognition
   in Ketcher's **Open** dialog becomes enabled without a restart (the drawn
   structure and undo history survive). The
   Models toolbar control disappears on a healthy install. Click **Verify**: it
   reports all files match. Corrupt one artifact in place with same-size bytes
   (for example `models/ocsr-handdrawn-fp32/vocab.json`, 5,316 B): Verify reports
   the corrupt file and offers **Repair**; closing with **Later** and reopening
   from **Models** (or the backstage Models pane) still shows Repair. Repair
   fetches only the bad artifact and ends ready; Verify reports ok again. With a
   fresh root, also start a download, **Cancel** it (the `.part` remains and
   **Resume** continues without restarting) and check the Models control stays
   reachable while the install is not ready.
5. **Recognition success and failure.** With the models installed, use
   Ketcher's native **Open** dialog → **Open from image** with
   `src-tauri/sidecar/fixtures/caffeine.png` (copy it onto the VM): the preview
   appears, **Add to Canvas** inserts the structure with 2D coordinates, its
   molfile is V2000 and the structure matches caffeine
   (`CN1C=NC2=C1C(=O)N(C)C(=O)N2C`). Repeat with `chinese_character.jpg` or
   `random_scatter_plot_64933.png`: the job fails and the in-app **Structure
   problem** dialog appears with a single **Close**; no native OS alert, second
   window or raw JSON appears. Also confirm the **Open from image** file drop is
   disabled on the clean root (`/v2/info` advertises `imago_versions: []`,
   showing `Image Recognition service is not available`) while Indigo
   operations still work.
6. **Offline and error paths.** Disconnect networking. On a fresh root, open the
   Models dialog and click **Download**: the error stays in the dialog's
   `role="alert"` region (naming the URL and asking to check the network) with
   **Retry** and **Later**; no native alert appears and the app stays usable.
   Confirm drawing, Layout and Clean still work offline and, with the models
   already installed, local recognition still succeeds offline. Record any error
   message or crash verbatim.
7. **Uninstall.** Windows: uninstall Zuro from **Settings → Apps** (or the NSIS
   uninstaller). Linux: remove the package (`sudo apt remove zuro` /
   `sudo dnf remove zuro`) or delete the AppImage and its desktop entry. Confirm
   the `zuro`/`indigo-server` binaries and desktop entry are gone. Record whether
   `<appDataDir>` (models, logs, recovery) was removed or kept and clean it
   manually when needed.
8. **Legacy app-data migration.** On a separate clean profile, remove
   `dev.spalax.zuro` (if present) and prepare the legacy sibling directory
   `dev.spalax.ChemistryDraw` with `recovery/tabs/` snapshots (`index.json`, the
   indexed `<id>.json` and `<id>.ket` files) and the `models/` store (including
   `manifest.json`), plus `previews/` if convenient. Launch Zuro: the recovery
   files appear under `dev.spalax.zuro`, the legacy directory is left intact, the
   tab set restores, and the models are ready without a new download
   (`GET /v2/models` is ready, image recognition enabled). A second launch
   copies nothing new and does not overwrite existing files; a cleared legacy snapshot is not
   resurrected and `previews/` is not migrated. Also confirm an existing
   `chemistry-draw.recent` local-storage list is read once into `zuro.recent`
   while the legacy key stays untouched. A missing, partial or corrupt legacy
   source is skipped and the app still starts.

**VM evidence table.** The user records each run here; ACT-06 copies the final
rows into the story-close evidence. A row stays **pending — user-run** until the
user supplies the date, package and observed result. Findings must name the step
and be filed as a story or fixed; do not clear a pending marker from a unit,
Playwright or CI result.

Placeholders: replace `pending` in Date with the run date (`YYYY-MM-DD`),
replace `<version>` in Package with the exact installed artifact version,
replace **pending — user-run** in Result with the observed outcome, and replace
`pending — <details>` in Findings with each failed step (or `none`).

| Platform                 | Runner                                      | Date                     | Package                                                          | Result                                                                                                                                                                                                                                                                                                             | Findings                                                                                                       |
| ------------------------ | ------------------------------------------- | ------------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Windows 11 x64 VM        | Assistant on user VM (Windows 11, quickemu) | 2026-12-21               | `Zuro_0.1.8_x64-setup.exe` (`zuro-windows-nsis` run 50907843958) | **passed with findings** — install, first run, models download/verify/corrupt-repair, recognition success/failure, drawing/Layout/Clean, Save As, PNG export, offline download/local recognition, uninstall and legacy migration (first/second launch) passed; Defender and missing MSVC runtime findings recorded | US-010, US-013, US-014; not repeated on Windows: fresh-root cancel/resume and `chemistry-draw.recent` fallback |
| Linux VM (Debian/Ubuntu) | Assistant on user VM (Debian 13)            | 2026-12-21               | `Zuro_0.1.8_amd64.deb`                                           | **passed with findings** — install, first run, download/verify/repair, cancel/resume, recognition, offline, uninstall and migration passed; step 3 exports and step 5 Add-to-Canvas caveats recorded                                                                                                               | US-010, US-011, US-012 (details below)                                                                         |
| Linux VM (Fedora/RHEL)   | User (Linux VM)                             | pending — `<YYYY-MM-DD>` | `Zuro-<version>-1.x86_64.rpm` — pending                          | **pending — user-run** (not run on the Debian VM)                                                                                                                                                                                                                                                                  | pending — `<details>`                                                                                          |
| Linux VM (AppImage)      | Assistant on user VM (Debian 13)            | 2026-12-21               | `zuro_0.1.8_amd64.AppImage`                                      | **passed with note** — clean-root gating, download/cancel/resume and Indigo verified with `--appimage-extract-and-run` (FUSE unavailable in headless Xvfb/SSH)                                                                                                                                                     | none beyond shared US-010/US-011; AppImage extraction note recorded                                            |

**Debian 13 (x86_64) VM run notes — 2026-12-21.** Headless quickemu VM,
installed `.deb` `Zuro_0.1.8_amd64.deb` (package version 0.1.8), `indigo-server`
bundled by the package.

- **Step 1 install:** `dpkg -i` installed `zuro 0.1.8`; `/usr/bin/zuro`,
  `/usr/bin/indigo-server` and `/usr/share/applications/Zuro.desktop` present.
- **Step 2 first run:** clean `dev.spalax.zuro` profile opened the Models dialog
  once with both families `Not installed`, total `323987190` B, and
  `GET /v2/models` `download.state: "idle"` (no auto-download). **Later** closed
  it without reopening. Welcome rail listed Welcome/Open/Models/About. About
  showed `0.1.8`, Ketcher `3.21.0`, React `18.3.1`, Indigo
  `1.49.0.0-g92d2821-x86_64-linux-gnu-12.2.0`, port `9321`, Linux x86_64,
  Desktop (Tauri); `<appDataDir>/logs/zuro.log` existed; no native alert/second
  window.
- **Step 3 drawing and Indigo:** benzene template drawn, Layout and Clean ran
  (Indigo `/v2/indigo/layout` and `/v2/indigo/clean`), undo/redo worked; Save As
  wrote `benzene.ket` (2.5 KB) and updated the tab title/dirty state; Save
  rewrote it; New, Open `.ket`, Import `.mol` and Import `.smi` all worked.
  Exports: Molfile V2000 (`V2000` header), SMILES, SVG (valid XML/rendered) and
  PNG (208×181 RGBA) were correct; **V3000 exported a V2000 molfile** and
  **InChI exported a V2000 molfile (not InChI)** — see US-010. Tab title and
  `.ket` path stayed unchanged after exports.
- **Step 4 models:** Download advanced bytes/percent/current artifact to
  `323987190` B, wrote `models/manifest.json`, and Verify reported all four
  artifacts `ok`; image recognition became enabled without restart. A same-size
  corruption of `vocab.json` (5,316 B) made Verify report `Repair needed` (API
  named the corrupt artifact and hash; the dialog did not list the filename —
  see US-012); Repair persisted across close/reopen and ended ready; Verify
  reported `ok`. On a fresh root, Cancel kept
  `image-classifier-fp16/classifier.fp16.onnx.part` (612,694 B) and `Resume`
  completed ready without restart. The Models toolbar control was hidden on the
  healthy install and visible on the unhealthy clean root.
- **Step 5 recognition:** with caffeine.png the preview rendered caffeine;
  **Add to Canvas** followed by a canvas click placed 14 atoms/15 bonds with 2D
  coordinates, caffeine SMILES `CN1C(=O)C2=C(N=CN2C)N(C)C1=O`, and a V2000
  molfile exported with 14 atoms/15 bonds. **Add to Canvas alone leaves a paste
  preview and a following Save/Export produced an empty document until the
  canvas was clicked; clicking Add while the preview was still loading showed
  `Error: undefined is not an object (evaluating 'sgroups')`** — see US-011.
  `chinese_character.jpg` failed to the in-app dialog titled **Structure
  problem** with body "No chemical structure was detected in this image. Try a
  clear image of one drawn molecule, or draw the structure in the editor." (the
  0.1.8 VM build prefixed the body with `Structure problem:`; US-009 aligned the
  title) with one Close, no native alert/second window/raw JSON. On a clean root
  `GET /v2/info` advertised `imago_versions: []`, the Open-from-image tile was
  disabled with `Image Recognition service is not available`, and Indigo
  conversion still worked.
- **Step 6 offline:** with the default route removed, clean-root Download showed
  the in-dialog `role="alert"` message naming the URL and asking to check the
  network with Retry/Later (no native alert); drawing, Layout and Clean worked;
  local recognition of caffeine.png succeeded offline with installed models.
- **Step 7 uninstall:** `apt-get remove -y zuro` removed the package;
  `/usr/bin/zuro`, `/usr/bin/indigo-server`, `Zuro.desktop` and icons gone;
  `~/.local/share/dev.spalax.zuro` and the legacy directory remained (app-data
  kept).
- **Step 8 migration:** seeded legacy `dev.spalax.ChemistryDraw` with two valid
  recovery tabs, one broken index entry, the models store and a previews file,
  plus seeded `chemistry-draw.recent` in localStorage. First launch logged
  `migrated 10 item(s)` (5 model files + 5 recovery files), skipped the broken
  tab and `previews/`, restored the tab set (active `benzene`), models were ready
  without download, legacy file hashes were unchanged, and the recent list
  appeared with `zuro.recent` promoted while `chemistry-draw.recent` stayed
  untouched. Second launch left a modified current metadata sentinel in place,
  did not resurrect a tab removed from the legacy index, and models stayed
  ready.
- **AppImage:** launched `zuro_0.1.8_amd64.AppImage --appimage-extract-and-run`
  on the Debian VM headless session (FUSE unavailable); with models/legacy
  hidden the clean root advertised `imago_versions: []`, disabled Open-from-image
  with `Image Recognition service is not available`, and Indigo conversion
  still worked. Download, Cancel (`.part` kept) and Resume (ready without
  restart) also passed on the AppImage session. The extracted-directory cache
  had to be cleared after forced process kills; normal FUSE launch was not
  exercised in this headless session.

**Windows 11 x64 (quickemu) VM run notes — 2026-12-21.** VM account `Quickemu`
(admin); installer was the `zuro-windows-nsis` artifact from CI run
`50907843958`, `Zuro_0.1.8_x64-setup.exe`
(SHA256 `7d913e7da7565963d2c3e8a82869115b1f2c4658a0eed682c3ab178424575644`,
matched inside the VM).

- **Step 1 install:** executing the installer was blocked by Windows Defender
  (`Trojan:Win32/Bearfoos.A!ml`, ThreatID `2147731250`) and the file was
  quarantined. With the test VM's Defender allow action set for that threat and
  the file re-downloaded, `Zuro_0.1.8_x64-setup.exe /S` installed successfully
  under `%LOCALAPPDATA%\Zuro` (`zuro.exe`, `indigo-server.exe`, `lib/`,
  `uninstall.exe`), created `Zuro.lnk` on the Desktop and Start Menu, and wrote
  the HKCU uninstall entry. The test-only Defender exclusion/allow state was
  removed/restored after validation; see US-014.
- **Step 2 first run:** clean `%APPDATA%\dev.spalax.zuro` profile opened the
  Models dialog once (`Not installed`, total `323987190` B, `download.state:
"idle"`); **Later** closed it. About showed `0.1.8`, Ketcher `3.21.0`,
  React `18.3.1`, Indigo
  `1.49.0.0-g92d28219c-x86_64-win-msvc-1951`, port `9321`, Platform `Windows`,
  Runtime `Desktop (Tauri)`. Log file existed at
  `%LOCALAPPDATA%\dev.spalax.zuro\logs\zuro.log`.
- **Step 4 models:** Download reached `323987190` B with
  `%APPDATA%\dev.spalax.zuro\models\manifest.json`; Verify reported all four
  artifacts `ok`. On the pristine image `ocsr_preload` failed with
  `LoadLibraryExW failed` for `lib\windows-x86_64\onnxruntime.dll`
  (`LoadLibraryExW` last error 126). The installer ships `msvcp140.dll` but
  `onnxruntime.dll` also imports `MSVCP140_1.dll`, which a clean Windows 11 image
  lacks. Installing the Visual C++ x64 redistributable made
  `C:\Windows\System32\msvcp140_1.dll` available; after restarting Zuro, Verify
  returned `ocsr_preload: { status: "loaded" }` and image recognition worked.
  See US-013. Corrupting `vocab.json` in place with same-size bytes made Verify
  show `Repair needed` and offer Repair; closing with Later and reopening from
  the Models pane kept Repair; Repair ended ready and API Verify reported `ok`
  with `ocsr_preload: loaded`. The fresh-root Cancel/Resume check was not
  repeated on Windows (passed on Debian).
- **Step 3/5 drawing, exports and recognition:** Layout and Clean ran through the
  real Windows sidecar (`/v2/indigo/layout`, `/v2/indigo/clean`) and undo/redo
  responded. With `caffeine.png`, the preview rendered caffeine; Add to Canvas
  plus a canvas click placed the structure, Save As wrote `caffeine-win.ket`
  (5,549 B, valid schema). `chinese_character.jpg` produced the in-app dialog
  titled **Structure problem** with `No chemical structure was detected...` and
  one Close (the 0.1.8 VM build put `Structure problem:` in the body; US-009
  aligned the title). Exports tested on Windows: PNG was a valid 553×392 image;
  **V3000 and InChI both wrote V2000 molfiles, reproducing US-010 on Windows**.
  V2000, SMILES and SVG were not separately re-run on Windows.
- **Step 6 offline on Windows:** an outbound Windows Firewall rule blocked
  `indigo-server.exe`. With models and legacy data moved aside (clean root), the
  Download button left the error in the dialog's alert region naming the URL and
  asking to check the network (no native alert), and Layout/Clean still ran
  through the local sidecar (`/v2/indigo/layout`, `/v2/indigo/clean`). With the
  models restored and the firewall rule still active, `caffeine.png` recognition
  still rendered the caffeine preview locally. The firewall rule was removed
  afterwards.
- **Step 8 migration on Windows:** the VM's existing legacy directory was backed
  up, then a seeded `%APPDATA%\dev.spalax.ChemistryDraw` with two recovery tabs,
  one broken index entry, the models store and `previews/dummy.svg` was migrated:
  the log reported `migrated 10 item(s)`, the recovery/model files were copied,
  the broken entry and preview were skipped, models were ready and the tab
  restored. On a second launch, a modified current metadata sentinel
  (`name: CURRENT-WINS`) was preserved, a tab removed from the legacy index was
  not resurrected, and models stayed ready. The original legacy directory was
  restored after validation. The Windows WebView2 `chemistry-draw.recent`
  localStorage fallback was not seeded/repeated on Windows (covered on Debian
  and unit tests).
- **Window-size observation (note):** on the 1280×800 VM screen, the default
  1280×800 Windows window extended behind the taskbar, hiding the Ketcher
  template bar and the footer buttons of tall dialogs until the window was
  maximized. Maximizing restored both; this is a small-screen/window-size
  behavior related to the responsive-layout story.
- **Step 7 uninstall:** `%LOCALAPPDATA%\Zuro\uninstall.exe /S` removed the
  install directory, both shortcuts and the HKCU uninstall key;
  `%APPDATA%\dev.spalax.zuro` (models, recovery) and the Local log directory were
  kept. Test-only app-data, firewall rule, Defender allow action, temp folder and
  the restored original legacy directory were cleaned up/restored afterwards.

#### US-001 findings and follow-ups (pending)

ACT-03, Debian VM and Windows VM findings recorded here as follow-ups; the
orchestrator files backlog entries or fixes as needed. None of these changes
the VM rows above beyond the recorded findings.

- **Recognition entry-point wording (docs follow-up, US-008 — resolved).** The
  rendered Ketcher 3.21 build exposes image recognition through Ketcher's
  native **Open** dialog → **Open from image** file drop (which opens **Import
  Structure from Image**), not through a separate visible **Recognize Molecule**
  toolbar control. This checklist, the planning/testing docs and the code
  comments now use that rendered path. Capability gating through `/v2/info`
  `imago_versions` and the `/v2/imago/uploads` flow are unchanged.
- **Offline recognition error copy (resolved in US-009).** Offline recognition
  previously showed the raw Chromium message `Failed to fetch` because
  `src/core/recognizeErrors.ts` mapped only `"Load failed"` (WebKit). The mapping
  now sends both `"Load failed"` and `"Failed to fetch"` to the friendly "not
  responding" copy, with unit cases for plain text and stringified `FAILURE`
  bodies. The Playwright offline spec asserts the friendly copy (and the
  `Structure problem` title), no raw browser message, no raw JSON and no native
  alert.
- **Recognition error dialog title (aligned in US-009).** The in-app
  `ErrorDialog` now accepts an optional `title` that defaults to **Error**;
  recognized and JSON failures pass **Structure problem** with only the friendly
  copy in the body (no `Structure problem:` prefix), while generic document
  errors keep the **Error** title. The source contracts, Playwright recognition
  spec, docs and checklist now agree on that contract.
- **`below_threshold` coverage boundary (note).** Covered in the UI through the
  `/v2/imago/uploads` `low_confidence` failure fixture; the direct `200`
  `/v2/ocsr/recognize` response with `below_threshold: true` stays covered by
  sidecar backend tests.
- **Startup file-menu race (test-timing only).** The file-menu tests wait for
  the startup model-status read before acting; the race observed during ACT-03
  is test timing only and needs no production change.
- **V3000 and InChI exports produce V2000 molfiles (Debian VM step 3, fix
  pending, filed as US-010).** In the installed `.deb`, `benzene_v3000.mol` and
  `benzene.inchi` both contained a V2000 molfile with the Indigo header.
  Ketcher requests V3000 via the `molfile-saving-mode: "3000"` option and InChI
  via `chemical/x-inchi`; the sidecar convert path ignores the option and has no
  InChI serializer (falls back to `indigoMolfile`). V2000, SMILES, SVG and PNG
  exported correctly.
- **Recognition Add to Canvas placement/loading gaps (Debian VM step 5, fix
  pending, filed as US-011).** Ketcher's Add to Canvas arms a paste preview; the
  structure is only committed after a canvas click. Clicking elsewhere (for
  example File → Save As) discards the preview and saved a 123-byte empty `.ket`
  and a 0-byte `.smi`; adding a canvas click produced the expected 14-atom
  caffeine structure, 2D coordinates, caffeine SMILES and V2000 molfile.
  Clicking Add to Canvas while the preview was still loading produced the in-app
  error `undefined is not an object (evaluating 'sgroups')`.
- **Models Verify dialog does not name the corrupt artifact (Debian VM step 4,
  fix pending, filed as US-012).** After corrupting `vocab.json` in place,
  Verify showed `Repair needed` and offered Repair, and the `/v2/models/verify`
  API named the corrupt artifact and hashes, but the dialog itself listed no
  artifact details.
- **Windows Defender false positive (Windows VM step 1, fix pending, filed as
  US-014).** On the clean Windows 11 quickemu VM, the unsigned
  `Zuro_0.1.8_x64-setup.exe` artifact was detected as
  `Trojan:Win32/Bearfoos.A!ml` (ThreatID `2147731250`) and quarantined when
  executed (`Start-Process` failed with "contains a virus or potentially
  unwanted software"); `certutil` on the file also reported
  `ERROR_VIRUS_INFECTED`. The same artifact installed and ran after the test
  VM's threat default action was temporarily set to Allow (and removed after
  validation).
- **Windows ONNX Runtime dependency missing (Windows VM step 4, fix pending,
  filed as US-013).** `onnxruntime.dll` imports `MSVCP140_1.dll`, which is not
  shipped in `%LOCALAPPDATA%\Zuro\lib\windows-x86_64` and is absent on a clean
  Windows 11 image; `ocsr_preload` failed with `LoadLibraryExW` error 126 even
  though Verify's artifact checks were `ok`. Installing the Visual C++
  redistributable supplied `msvcp140_1.dll` and preload/recognition then worked.
  The Windows installer needs to ship/install the required MSVC runtime DLLs.
- **Remaining VM rows (pending user-run/follow-up).** Fedora/RHEL `.rpm`
  validation remains pending. Windows fresh-root Cancel/Resume and the
  WebView2 `chemistry-draw.recent` fallback were not repeated; all other
  Windows checklist steps were executed and recorded above.

---

## 3. Owner verification checklist

Verify before asking the user to approve the story:

- [ ] Harness passes (`node .harness/scripts/harness.mjs` exits 0)
- [ ] TypeScript clean (`pnpm exec tsc --noEmit`)
- [ ] ESLint clean (`pnpm run lint`)
- [ ] Prettier clean (`pnpm run format:check`)
- [ ] Rust formatting clean (`cargo fmt --all --check`)
- [ ] Clippy clean (`cargo clippy --workspace --all-targets -- -D warnings`)
- [ ] Sidecar tests green (`cargo test -p indigo-server`)
- [ ] Every activity was claimed, its first task is its documentation task, and
      the tests activity precedes the implementation activity
- [ ] `node .harness/scripts/harness.mjs --activity ACT-xx` ran after the executor
      returned and no file outside the activity's `touches` changed
- [ ] New behaviour has a test that would fail without the change
- [ ] Save/Save As write `.ket` only; Export never changes path or format
- [ ] File commands live in the File menu at the left of the tab strip (no
      app-owned toolbar, dock or `customButtons`), its trigger shows the 16 px
      `currentColor` icon, Open… accepts `.ket` only and Import… routes
      structures through `importStructure`, Ketcher's native Open stays visible
      while the native Save As entry is hidden through the `buttons` config,
      remaining library saves write through Tauri, and the `file-saver` alias is
      the only third-party override
- [ ] Recent documents are stored in `localStorage` under `zuro.recent`
      (reading legacy `chemistry-draw.recent` once as a fallback), deduped,
      capped at 10 and pruned with an in-app error when a file is missing
- [ ] The backstage replaces the loading splash on every launch, keeps the
      editor mounted while tabs restore, and Back to editor/Escape return to the
      same tab and canvas; the top bar shows only the `Zuro` brand line
      (no `| Backstage` suffix) and no Back to Editor control; the
      rail is a `nav` with `aria-current` and four
      labelled buttons (Welcome, Open, Models, About) each with a
      16 px `currentColor` line icon, the overlay is `role="dialog"`/`aria-modal`
      with a focus trap, and the home button sits before File outside the tablist
- [ ] The backstage exposes only real capabilities: Welcome's actions and the
      four-card subset of Ketcher's real Structure Library
      entries (`FunctionalGroupsProvider` + `SaltsAndSolventsProvider`, KET per
      entry) map to existing New/Open/Import and `setMolecule` loads; the
      actions form a horizontal wrapping row of at most four content-sized
      buttons (never a full-width vertical column); the grid
      shows exactly four cards at any width and re-randomizes on each open; with
      no document (only an untouched empty tab) Back to editor is absent and
      Blank canvas is primary, and with a document Back to editor is primary and
      labelled with the active tab; each card
      shows a Ketcher-rendered SVG preview (SGroup-free, so the structure with
      its bonds and no abbreviation or brackets; cached, loading
      spinner and error placeholder), name, abbreviation and group chip and
      opens a new tab with the original entry KET; an empty library
      shows `No templates available` with no curated fallback; opening the
      backstage or switching tabs cancels an armed template tool via Escape to
      the Ketcher root; an unknown section id falls back to Welcome instead of a
      blank pane; Open renders the same Recent structures table as Welcome
      (six columns, shared loader and loading/empty states) with its optional
      Remove action and the open-tabs list below; Models
      sits between Open and About as an empty reserved pane with a note and no
      list or actions; the backstage has no Settings section and keeps no
      settings state (settings live only in Ketcher's toolbar dialog); About has
      no fake build, IUPAC or model data and matches `/v2/info`
- [ ] Documents live in tabs over a single Ketcher instance: tabs hold file
      state, switching uses `getKet` → loading flag → `setMolecule`, per-tab
      snapshots plus `index.json` are written/flushed safely, launch restores the
      set silently, and the close guard follows the matrix (Save only for the
      single active dirty tab, otherwise Discard/Cancel)
- [ ] New dialogs are in-app components with Ketcher tokens, `role="dialog"`,
      `aria-modal`, focus trap and Escape handling — no new Tauri native dialog
- [ ] Zuro identity is intact: package/binary `zuro`, identifier `dev.spalax.zuro`,
      `<appDataDir>/logs/zuro.log`, `zuro.recent` with legacy fallback, Trazo
      logo and Ultramar tokens, and the first-run legacy `dev.spalax.ChemistryDraw`
      app-data copy verified non-destructive and idempotent
- [ ] `docs/architecture.md` / `docs/conventions.md` respected
- [ ] No debug prints, no vendored binaries, no context-less TODOs
- [ ] Docs updated when behaviour, routes, or commands changed

---

# Archived: US-01 close evidence and manual GUI checklist

> Preserved verbatim (paths updated) from the previous `docs/harness/verification.md`
> during the harness CLI-storage update (2026-12-09). The live verification policy
> is in `docs/harness/verification.md`; this appendix is the recorded close
> evidence for US-01 and its pending manual GUI pass.

## 9. Story close evidence — US-01 (1.x backstage and file workflow)

> Recorded evidence for the orchestrator's close. The harness remains the source
> of truth; this section does not replace `--story` and cannot approve a story.

**Scope.** US-01 ports the `main` 0.1.8 backstage, the real Structure Library
templates, recent structures/documents, project Open versus Import, the File
menu, document tabs, close/discard and per-tab recovery onto the 1.x line while
keeping the local ONNX/OCSR recognition, the Models setup dialog and the `/v2`
contract (ADR 0009, ADR 0010).

### 9.1 Activities

| Activity | Result      | Evidence                                                                          |
| -------- | ----------- | --------------------------------------------------------------------------------- |
| ACT-01   | done        | foundation/docs refresh + ADR 0009; committed with ACT-04 as `557d6d2`            |
| ACT-04   | done        | version, release, screenshot and build-layout baseline reconciled; `557d6d2`      |
| ACT-02   | done (RED)  | nine workflow suites added and failing on missing modules; committed `0166525`    |
| ACT-03   | done        | models + UI; 9 suites / 189 tests green, full Vitest 485 at that point; `5f61fbb` |
| ACT-05   | done        | App/toolbar/Models integration, ADR 0010; build green; `2907610`                  |
| ACT-07   | done        | single-document recovery path removed; typecheck/tests/`--fast` green; `3c47063`  |
| ACT-06   | done (auto) | this evidence and the manual checklist; packaged payload smoke                    |

ACT-02 is the story-scoped TDD order: its tests named modules that did not exist
yet and ACT-03 owned the green gate. `--activity` has no test-first mode, so the
RED state is recorded rather than forced green.

### 9.2 Commands run for this close (2026-11-21)

| Command                                                 | Result                                                                                                                           |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test`                                             | **477 passed** (21 files)                                                                                                        |
| `cargo test -p indigo-server`                           | **234 passed**, 12 ignored (model-gated)                                                                                         |
| `node --test scripts/lib/*.test.mjs`                    | **112 passed**                                                                                                                   |
| `pnpm run build`                                        | TypeScript + Vite production build green; 8.06 MB main chunk with the existing >500 kB warning                                   |
| `pnpm run typecheck`                                    | clean                                                                                                                            |
| `pnpm run format:check`                                 | clean                                                                                                                            |
| `cargo fmt --all --check`                               | clean                                                                                                                            |
| `cargo clippy --workspace --all-targets -- -D warnings` | clean                                                                                                                            |
| `node .harness/scripts/harness.mjs --fast`              | green; changed format/lint skipped (no changed files), structure and docblocks green                                             |
| `node .harness/scripts/harness.mjs`                     | green iteration; changed gates skipped, structure/docs/docblocks and the test fallback green                                     |
| `pnpm run lint`                                         | **green after ACT-08**: 0 errors; the scope fix and its rationale are in the close-gate hygiene note in the US-01 evidence below |
| `task packages`                                         | green; produced the 0.1.8 `.deb`, `.rpm` and AppImage with the Docker `chemistry-builder` image                                  |
| packaged payload checks                                 | green; sidecar/Indigo present, no model/Imago/OpenCV/C++ runtime, one ONNX Runtime file plus symlinks                            |
| packaged sidecar with an empty model root               | green; `/v2/models` and `/v2/info` answered `200` as below                                                                       |
| `node .harness/scripts/harness.mjs --activity ACT-06`   | green; format (changed), structure, docs, test fallback, docsgen, docblocks and touches passed                                   |

`node .harness/scripts/harness.mjs` (iteration) reports `[SKIP] format/lint: no changed
files` on a committed tree, so the explicit commands above are the substantive
evidence. `--story` remains the orchestrator's gate.

### 9.3 Packaged smoke (automated part)

`task packages` built the 0.1.8 payloads inside Docker:

| Artifact | Bytes      | Note                               |
| -------- | ---------- | ---------------------------------- |
| `.deb`   | 29,696,028 | 19,064 B more than the 0.1.7 build |
| `.rpm`   | 29,826,093 | 24,959 B more than the 0.1.7 build |
| AppImage | 28,023,288 | 12,288 B more than the 0.1.7 build |

Payload inspection on the 0.1.8 artifacts:

```bash
V=0.1.8
DEB=build/packages/chemistry-draw_${V}_amd64.deb
RPM=build/packages/chemistry-draw-${V}-1.x86_64.rpm
APPIMAGE=build/packages/chemistry-draw_${V}_amd64.AppImage
mkdir -p build/appimage-${V} && (cd build/appimage-${V} && "$APPIMAGE" --appimage-extract)
```

- Non-vacuity passed: `usr/bin/indigo-server`, `libindigo*.so` and the ONNX
  Runtime chain are in the `.deb`, the `.rpm` and the extracted AppImage.
- The absence greps printed nothing: no `.onnx`, `models/`, `manifest.json`,
  Imago, OpenCV, `libstdc++` or `libgcc_s`.
- Each payload carries one real `libonnxruntime.so.1.31.0` (29,345,384 B) and the
  `.so.1`/`.so` symlinks.

Packaged sidecar from the extracted AppImage, empty model root, packaged
`LD_LIBRARY_PATH`, no `ORT_DYLIB_PATH`:

```bash
CLEAN=$(mktemp -d)
export LD_LIBRARY_PATH=$PWD/build/appimage-0.1.8/squashfs-root/usr/lib/chemistry-draw/lib/linux-x86_64
INDIGO_PORT=19321 INDIGO_NO_PARENT_WATCHDOG=1 CHEMISTRY_MODELS_DIR=$CLEAN \
  ./build/appimage-0.1.8/squashfs-root/usr/bin/indigo-server
# GET /v2/models -> 200
# { "ready": false, "manifest_present": false, "installed_bytes": 0,
#   "total_bytes": 323987190, "download": "idle" }
# GET /v2/info -> 200, imago_versions: []
```

The log named the absolute model root and no manifest or Hugging Face request
was made. The packaged GUI itself is **not** verified here: a headless
environment cannot drive the WebView. The user's pass uses the manual GUI checklist below.

### 9.4 Verified vs pending

| Area                                                                 | Status                                                                                  |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Frontend unit/contract suites (477), sidecar (234), contracts (112)  | verified                                                                                |
| TypeScript typecheck, Prettier, rustfmt, Clippy                      | verified                                                                                |
| Production frontend build                                            | verified                                                                                |
| 0.1.8 package build, payload contents and packaged sidecar           | verified                                                                                |
| Full lint gate                                                       | verified; config scope fixed in the close-gate hygiene note in the US-01 evidence below |
| Backstage, tabs, file workflow, per-tab recovery in the real WebView | **pending the user's manual pass (the manual GUI checklist below)**                     |
| Real recognition inference, model download/verify/repair, Windows    | not part of this headless close; see the development gates section                      |

### 9.5 Residual limitations

- **The lint gate needed a config fix to be green.** `pnpm run lint` used to
  report 368 errors in six files: five generated TypeDoc assets under
  `docs/generated/api/assets/` and `.opencode/plugins/harness-guard.js` (`no-undef`
  plus generated-code rules). `src/`, `scripts/` and the sidecar were already
  clean. ACT-08 fixed the scope in `eslint.config.js`; see the close-gate hygiene note in the US-01 evidence below.
- **The packaged GUI smoke is pending.** The checklist in the manual GUI checklist below is the manual
  evidence; unit tests cannot substitute for it.
- **ACT-02 closed on recorded RED evidence.** The harness has no tests-first
  mode; this is a known harness gap, not a skipped gate.
- **Packaged Indigo reports `1.51.0-dev.1`.** The builder image's Indigo differs
  from the `1.49.0` pinned in the 0.x checkpoint history
  (`docs/history/0x-checkpoints.md`, C6) and the Windows fetch script. US-01 did
  not change the native library pin; packaging/tooling drift belongs to US-10.

### 9.6 Close-gate hygiene (ACT-08)

Two close-gate defects were outside US-01 source and were fixed here so the
full `--story` lint and recognition evidence can run.

**Generated docs are lint output, not source.** `docs/generated/` is TypeDoc
build output produced by `bash scripts/docsgen.sh`; it is git-ignored and never
authored. Linting it reported `no-undef` for browser globals and
generated-code rules (`no-unused-expressions`) that the generator's minified
assets cannot satisfy. `eslint.config.js` now ignores `docs/generated`, the same
way it already ignores `dist`, `build` and `target`. The `src/**/*.{ts,tsx}`
globals block stays browser-only, so authored source keeps its rules.

**The OpenCode plugin runs in Node.** `.opencode/plugins/harness-guard.js` reads
`process.env`; `process` is a Node global and the plugin is not part of the
browser bundle. A dedicated `files: [".opencode/**/*.{js,mjs}"]` block with
`globals.node` fixes that one `no-undef` without touching the plugin.

**The recognition poll budget must outwait the production bound.** The worker
resolves a job as a timeout at `PROCESSING_TIMEOUT` (120 s in
`src-tauri/sidecar/src/transport/imago.rs`), and the first inference also loads
the ~316 MB OCSR pair from disk. The model-gated
`caffeine_upload_recognizes_to_molfile` test polls with its own budget, which
must be strictly larger than the production bound; it is 150 s. The budget only
bounds how long the test waits for the worker. It never weakens an assertion:
the test still requires `SUCCESS`, a V2000 molfile with `M  END`, the `14 15`
counts line and the caffeine SMILES match. A 90 s budget failed on a cold run
while the inference itself succeeded (confidence 0.9957) at about 92 s; the
failure was the poll budget, not the pipeline.

Observed on 2026-11-21 after the fix: `pnpm run lint` reports **0 errors**
(368 before), and the gated caffeine test passes in 99.82 s, inside the 150 s
budget.

---

## 10. Manual GUI checklist — backstage and file workflow (1.x)

> Run this against the desktop build (`task run`), not the browser, unless a
> step says otherwise. Record each step's observed result; a step is passed only
> when the expected value is seen in the running app. Do not mark a GUI step
> from a unit test. A headless run cannot complete this checklist.

### 10.1 Setup (copy-paste)

Keep one shell open for the whole pass; the exported paths below are used by the
observation commands.

```bash
cd /home/jorge/Projects/chemistry-draw/chemistry-draw
GUI=/tmp/opencode/us01-gui-$(date +%s)
mkdir -p "$GUI/proj" "$GUI/data" "$GUI/models"
export GUI
export PROJ="$GUI/proj"
export XDG_DATA_HOME="$GUI/data"
export CHEMISTRY_MODELS_DIR="$GUI/models"
export APP_DATA="$GUI/data/dev.spalax.zuro"
export RECOVERY="$APP_DATA/recovery/tabs"
export LOG="$APP_DATA/logs/zuro.log"
```

Start the app with the fresh profile and an empty model root:

```bash
task run
```

A new `$GUI` is a fresh install. To repeat from scratch, open a new shell and
rerun the block (the timestamp makes a new directory; nothing is deleted).

Create the two files used by the recent/open steps after the editor is usable:

```bash
# In the running app: draw benzene, File -> Save As -> $PROJ/benzene.ket
# Then draw aspirin (or any structure), File -> Save As -> $PROJ/aspirin.ket
```

The import step uses a plain SMILES file:

```bash
printf 'c1ccccc1 benzene\n' > "$PROJ/benzene.smi"
```

### 10.2 First start and Welcome

1. Launch with the block above. The window opens on the **backstage** overlay,
   not directly on the editor.
2. On the clean model root, the **Models** setup dialog opens once above the
   backstage. Click **Later**. The backstage stays visible behind it; no download
   starts (`curl -s http://127.0.0.1:9321/v2/models | jq .download.state` is
   `"idle"`).
3. The rail shows exactly four entries in this order: **Welcome**, **Open**,
   **Models**, **About**, plus **Back to editor** at the bottom. **Welcome** is
   selected.
4. The Welcome pane shows **Blank canvas**, **Import structure…**, **Open
   project…**, a **Templates** header with **More templates**, four template
   cards, and a **Recent structures** table with the columns **Structure Name**,
   **Format**, **Size**, **Indigo Validation**, **Last Modified**, **Actions**.
   On a fresh profile the table says **No recent structures**.
5. `Escape` closes the backstage. The editor and the tab strip are visible. The
   strip starts with the **Backstage** home button, then **File**, then one
   **Untitled** tab and `+`.
6. Click the home button: the backstage opens again on **Welcome**. The
   document, the active tab and the canvas are unchanged.
7. Open **About**: **Zuro** shows `0.1.8`; **Ketcher** shows `3.21.0`;
   **Indigo** and **Sidecar port** come from `/v2/info` (not `Unavailable` once
   the sidecar has answered); **Platform** and **Runtime** are real values and
   **Runtime** says `Desktop (Tauri)`.

Pass criteria: the launch surface is the backstage, no fake model list is shown,
and no native GTK/Win32 dialog appears.

### 10.3 Template cards

1. Draw something in the first tab, then open the backstage (home button).
   Because a real document exists, Welcome shows **Back to editor — <title>**
   above **Blank canvas**.
2. The four cards are real Structure Library entries with rendered previews
   (functional groups and salts/solvents), not an empty grid or a curated
   hand-written pool. Hovering a card shows the template name.
3. Click one card. The backstage closes, a **new tab** appears with the
   template's name, the canvas contains that structure, the tab shows the dirty
   dot, and the previous document is still in its own tab.
4. Open the backstage again and click **More templates**. The backstage closes
   and Ketcher's own **Structure Library** dialog opens. Close it with Cancel.
5. The pane samples four cards again (a new backstage open may pick a different
   four); the preview renderer never leaves a skeleton card on screen.

### 10.4 Recent structures and recent documents

1. After saving `benzene.ket` and `aspirin.ket` in 10.1, open the backstage.
2. **Welcome → Recent structures** lists the saved documents newest first, with
   name, `KET` format, a non-`—` size, a modified date, an Indigo validation
   badge (e.g. `Valid`) and a real thumbnail. A row whose file was moved still
   appears with `—`/`Unknown` rather than disappearing.
3. Click **Open** on a row: the backstage closes and that document becomes the
   active tab (or its existing tab is activated; no duplicate).
4. **Open → Remove** deletes only the remembered entry; the file stays on disk
   and the row disappears from both Welcome and Open after reload.
5. The **File** menu lists the same remembered paths under **Recent documents**
   (newest first) with the base name. With no entries it says **No recent
   documents**.

### 10.5 Open versus Import

1. **File → Open…** opens the native dialog titled **Open** with a **Ketcher
   files** filter (`.ket`). Choose `$PROJ/benzene.ket`. A new tab opens with the
   `benzene` title, the `.ket` path is attached (Open pane shows the path, not
   `Not saved yet`), the tab is clean (no dirty dot), and the path moves to the
   front of **Recent documents**.
2. Open the same path again: the existing tab is activated and an in-app
   **Already open** notice says **This document is already open.** No second tab
   is created and no file is read twice.
3. **File → Import…** opens the native dialog titled **Import** with a
   **Structures** filter (`.mol`, `.smi`, `.inchi`, `.sdf`, `.rxn`). Choose
   `$PROJ/benzene.smi`. A new tab opens named `benzene`, the canvas has the
   structure, the tab is clean, but the Open pane says **Not saved yet** (no
   `.ket` path). It is not added to Recent documents until its first Save.
4. Press `Ctrl+S` on the imported tab: the Save As dialog opens with
   `benzene.ket` (not `untitled.ket`); saving attaches the path and adds it to
   Recent documents. The document is now a `.ket` project.
5. From the backstage, **Open project…** behaves like File → Open (`.ket` only)
   and **Import structure…** behaves like File → Import (structure formats).
6. Importing a `.ket` through Import is not offered by the filter; opening a
   `.mol` through Open is not offered either.

### 10.6 File menu

1. The **File** button sits immediately after the home button, before the
   tabs. It opens a popup with the command rows in this exact order: **New**,
   **Open…**, **Import…**, **Save**, **Save As…**, **Export…**, then a separator,
   the **Recent documents** heading and the recent entries.
2. Keyboard: `ArrowDown` on the trigger opens the menu on the first item;
   `ArrowUp` opens on the last; `ArrowDown`/`ArrowUp` cycle; `Home`/`End` jump
   to the edges; `Escape` closes and returns focus to **File**; `Tab` closes it.
3. Clicking outside the popup closes it. While it is open, `Ctrl+S` closes the
   menu and does **not** save (the shortcut is consumed); a second `Ctrl+S`
   saves normally.
4. Every row dispatches the same command as the corresponding toolbar button
   and shortcut; the popup itself never reimplements a save/open/export rule.

### 10.7 Tabs: create, switch, close

1. `+`, `Ctrl+T` and **File → New** each create a new document; New reuses an
   untouched empty tab instead of stacking a second blank one.
2. With two documents, click a tab to switch: the title, canvas, dirty marker and
   path follow the tab. Switching flushes the outgoing tab's snapshot first; no
   change event dirties the incoming tab.
3. `Ctrl+Tab` cycles forward and `Ctrl+Shift+Tab` backward; `ArrowRight`/
   `ArrowLeft` move the roving tab focus; `Ctrl+W` closes the active tab;
   middle-clicking a tab closes it; the `×` on the active or hovered tab closes
   it.
4. Closing a clean tab removes it without a prompt. Closing the last tab leaves
   one fresh empty **Untitled** tab (the window never has zero tabs).
5. Closing a dirty tab prompts for **Save**, **Discard**, **Cancel**. Cancel
   keeps the tab; Save writes the `.ket` (Save As when untitled) and then closes;
   Discard closes without writing and removes that tab's snapshot.
6. `Ctrl+W` and `Ctrl+Tab` never reach Ketcher while a dialog (backstage, Models,
   Export, close prompt, error, notice) is open; the combination is consumed.

### 10.8 Save, Save As, Export

1. **Save** on an untitled document opens the native dialog titled **Save
   structure** with `untitled.ket`; saving writes `.ket` JSON, clears the dirty
   dot, updates the tab title and the snapshot.
2. **Save** again after an edit writes the same file with no dialog and the
   title/dirty marker updates.
3. **Save As…** (`Ctrl+Shift+S`) writes a second `.ket`, changes the tab's path
   and title, and leaves the first file unchanged.
4. **Save As…** to a path already owned by another tab is refused with the
   in-app **Already open** notice; no file is written and the active tab keeps its
   path.
5. **Export…** opens the in-app **Export** dialog listing **Molfile V2000**,
   **Molfile V3000**, **SMILES**, **InChI**, **SVG image** and **PNG image**.
   Export each one: the file is non-empty, opens in an independent viewer, and
   the tab title, `.ket` path and dirty state do not change. A following Save
   still writes the `.ket` file, not the export.
6. `Ctrl+S` never opens Ketcher's native Save As or its image-save dialog. The
   toolbar **Save**, **New**, **Export** and **Models** controls dispatch the
   same commands as the File menu.

### 10.9 Per-tab recovery after restart

1. With two tabs, make both dirty (edit each, switch tabs so the flush runs).
   Wait at least 2 s for the debounce. Inspect the recovery directory:

   ```bash
   ls -l "$RECOVERY"
   jq . "$RECOVERY/index.json"
   for f in "$RECOVERY"/tab-*.json; do echo "--- $f"; jq . "$f"; done
   ```

   Expected: one `<id>.ket` plus `<id>.json` per tab and `index.json` with the
   strip order and the active id. The metadata is
   `{ name, path, savedAt, dirty }`. No `autosave.ket`/`autosave.json` exists at
   the recovery root.

2. Kill the app while dirty (`kill -9 <pid>`; do not close the window). Relaunch
   with the **same** `XDG_DATA_HOME`/`CHEMISTRY_MODELS_DIR`. The backstage opens
   on Welcome; no Restore/Discard prompt appears. Closing the backstage shows
   the same tabs, order, active tab and dirty content. The dirty dot is still
   present on the restored dirty tabs.
3. Save the dirty tab, close the window cleanly (no prompt) and relaunch: the
   saved tab is clean and still present, the other tab is unchanged, and no
   prompt appears.
4. Close one tab and inspect `index.json` again: only that tab's `.ket`/`.json`
   are gone and the index lists the survivors. Relaunch: only the survivors
   restore; the closed tab does not come back.
5. Window close → **Discard** (see 10.12) removes every dirty snapshot and keeps
   the clean survivors; relaunch restores only the clean tabs.
6. With the app closed, corrupt one snapshot: append an invalid fragment to a
   `<id>.ket` (e.g. `printf '{' >>`). Relaunch: that tab is dropped, the remaining tabs restore, or
   one empty tab appears when none survives; the app stays usable and the log
   has the restore warning, not a crash.
7. An imported (path-less) tab restores too because its content was serialized
   to `.ket` before the snapshot; after restore the Open pane still says
   **Not saved yet** and the first Save As attaches the path.

### 10.10 Models rail and the real dialog

1. Open the backstage and choose **Models**. The pane shows **Open model
   setup** and the sentence about downloading, verifying and repairing the local
   OCSR models. It never renders a fake model list, counters or download
   controls of its own.
2. Click **Open model setup**: the real **ModelSetupDialog** opens **above** the
   backstage overlay. With the empty root it lists **Image classifier** and
   **Structure recognition**, the total `323987190` B (about 309 MiB), the state
   **Not installed**, and no download has started. Close with **Later**: the
   backstage is still behind it and the dialog does not reopen by itself.
3. The same dialog opens from the editor toolbar **Models** control while that
   control is visible. Close the backstage first if needed; the toolbar and the
   rail are two entry points to one dialog, not two surfaces.
4. With a healthy ready install the toolbar **Models** control is hidden, but
   the rail **Models → Open model setup** still opens the dialog (Installed /
   Verify). Closing returns to the backstage.
5. No model setup state shows a native `message()`/`confirm()` or a browser
   `alert()`; errors stay in the dialog's `role="alert"` region.

### 10.11 Recognition still works

Run this with the repo's installed models (`models/` and `.ort/linux-x86_64/`
present) and the repo `models/` root, not the empty one from 10.1. The explicit
`CHEMISTRY_MODELS_DIR` also overrides the value exported in 10.1:

```bash
GUI2=/tmp/opencode/us01-gui-models-$(date +%s)
mkdir -p "$GUI2/data"
CHEMISTRY_MODELS_DIR=$PWD/models XDG_DATA_HOME="$GUI2/data" task run
```

1. `/v2/info` advertises `imago_versions: ["local-ocsr"]`, Ketcher's native
   **Open** dialog enables **Open from image** (the rendered recognition path;
   there is no separate visible **Recognize Molecule** toolbar control in
   Ketcher 3.21), and the Models dialog does not auto-open on a healthy ready
   install.
2. In Ketcher's native **Open** dialog, select **Open from image** and choose
   `src-tauri/sidecar/fixtures/caffeine.png`; this opens Ketcher's **Import
   Structure from Image** dialog with no Imago version selector. Confirm the
   preview and click **Add to Canvas**: the caffeine structure appears with 2D
   coordinates and the job's molfile is V2000.
3. Repeat with `chinese_character.jpg` (or `random_scatter_plot_64933.png`): the
   job fails with **No molecule was detected in this image.** and the in-app
   **Structure problem** dialog appears (title **Structure problem**, a single
   **Close**). No native OS alert or second window appears; no raw JSON is shown.
4. Draw, Save, Open and Export still work after recognition; the `.ket` path and
   document format do not change. `Ctrl+Z` still undoes the inserted structure.
5. With the empty root from 10.1, the **Open from image** file drop is disabled
   (`[]`, `Image Recognition service is not available`); the Models dialog is
   the supported way to enable it. After a successful download the recognition
   path enables without remounting the editor or losing the canvas/undo history
   (see the development gates section "Model setup UI (B3)").

### 10.12 Window close guard

> `<appDataDir>` is `$APP_DATA` in this pass. The matrix is the 1.x contract:
> Save is offered only for a single dirty **active** tab.

1. All tabs clean → close the window: it closes immediately, no dialog, no
   snapshot is written for a clean tab.
2. One dirty active tab → close: in-app **Save changes?** with **Save**,
   **Discard**, **Cancel**.
   - **Cancel**: window stays open, structure and tab intact.
   - **Save**: the `.ket` is written and the window closes; cancel the Save As
     dialog (untitled document) and the window stays open.
   - **Discard**: window closes without writing; that tab's dirty snapshot is
     removed.
3. One dirty **inactive** tab (active tab clean) → close: **Unsaved changes**
   with **Discard** and **Cancel** only (no Save). Cancel keeps the window;
   Discard closes and removes only dirty snapshots.
4. Two or more dirty tabs → close: **Unsaved changes** naming the count, with
   **Discard** and **Cancel** only. Discard removes all dirty snapshots and
   rewrites `index.json` with the clean survivors; relaunch restores the clean
   tabs and no prompt appears.
5. A second close request while the prompt or a save is running is ignored. A
   close with a dialog open still uses the same in-app guard; no native dialog
   appears.
6. Relaunch after each variant and confirm the recovery directory and the tab set
   match the choice above.

### 10.13 Result record

Copy this table into the story-close evidence and fill it in the running app:

| Step                         | Result | Observed value / note |
| ---------------------------- | ------ | --------------------- |
| 10.2 First start / Welcome   |        |                       |
| 10.3 Template cards          |        |                       |
| 10.4 Recents                 |        |                       |
| 10.5 Open vs Import          |        |                       |
| 10.6 File menu               |        |                       |
| 10.7 Tabs                    |        |                       |
| 10.8 Save / Save As / Export |        |                       |
| 10.9 Per-tab recovery        |        |                       |
| 10.10 Models rail/dialog     |        |                       |
| 10.11 Recognition            |        |                       |
| 10.12 Close guard            |        |                       |

A failed step is a story finding, not a checklist typo: file it or fix it, then
rerun the step. The packaged GUI pass is complete only when every row has an
observed result from the desktop build.
