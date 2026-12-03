# Backlog — 0.x line

> User stories for the `main` (0.x) support line. Write them coarse: a want, the
> value behind it, and the acceptance bullets you already know. Open questions
> are expected.
>
> The orchestrator derives activities and tasks from a story **only after you
> pick it**. Do not pre-decompose the whole backlog.
>
> Status: `pending` | `active` | `awaiting-approval` | `done` | `dropped`
> Exactly one story may be `active` at a time.
>
> **No story is active right now (2026-12-02).** This backlog was created during
> the harness migration (ADR 0001) from the open 0.x work that used to live in
> `docs/ROADMAP-0x.md`. The 1.x line keeps its own `BACKLOG.md` on `develop`.
> Every story is 0.x work; the `branch` line decides the line it is based on and
> merged back to, and `main` is the expected default here.

---

## US-01 — Localize the app-owned chrome

- status: pending
- branch: own new branch off `main`; confirm the merge target at close.
- priority: **last**; after the functional work and the rebranding.
- value: Ketcher already translates its editor, but the app-owned chrome
  (backstage, File menu, dialogs, error copy, About, tooltips) is English. A
  user who switches Ketcher to 简体中文 gets a half-translated app.
- acceptance:
  - every app-owned string lives in one catalog; components do not hardcode copy
    (no string concatenation for sentences)
  - the language follows the Ketcher selection (`ketcher-language`) and persists
    across launches; at least `en`, `es` and `zh-CN`, matching Ketcher's list
  - switching updates the chrome without a reload; chemistry symbols and
    structures stay Latin
  - pluralization/interpolation and accessibility labels are translated
  - catalog tests plus a manual checklist; no app-owned English left when a
    translation exists
- open questions:
  - the final language set and who reviews each translation;
  - whether sidecar error text is translated in the app or mapped from codes;
  - do we translate the About/licence text or keep the legal copy in English?

---

## US-02 — Export formats error or write the wrong file

- status: pending
- branch: own new branch off `main`; confirm the merge target at close.
- value: Export is the only route to Molfile, SMILES, InChI, SVG and PNG; a
  failed or wrong export loses a deliverable the user cannot recover from the
  `.ket`.
- scope: 0.x, Ketcher 3.21 + Indigo 1.49.
- acceptance:
  - reproduce every format from (a) benzene, (b) an imported `.mol`/`.smi`,
    (c) an untitled document and (d) a reaction (if the format is supported)
  - each export writes a non-empty file with the right extension and MIME:
    V2000/V3000 open in Indigo/Ketcher, SMILES/InChI are canonical, SVG/PNG
    render at the expected size
  - Export never changes the tab's path, format or dirty flag; the file name
    follows the tab precedence; the `.ket` is never overwritten
  - cancel writes nothing; an error names the format and is actionable
  - the Tauri save dialog can write to any path the app supports (the current
    scope is `$HOME/**` and `$APPDATA/**`; a user-chosen path outside it must
    fail clearly or be deliberately supported)
  - tests: `document.ts` export requests/names, a fake-Ketcher integration test
    for each source, plus the packaged manual checklist
- known suspects:
  - `getMolfile` throws for reaction arrows (decide whether to offer RXN/SDF)
  - SVG goes through `writeTextFile` and PNG through `writeFile`; check Blob
    MIME, extension and save-dialog filter
  - Ketcher 3.21 API: `getSmiles(isExtended)`, `getInchi(withAuxInfo)`,
    `getMolfile(format)`, `generateImage(ket, { outputFormat })`
  - server mode must be applied before export (the option-store adapter)
- open questions:
  - which format(s) fail, and what is the exact error/console output?
  - defaults: V2000 vs V3000, InChI with/without AuxInfo, SMILES extended?
  - is reaction export in scope (RXN/SDF) or explicitly out?
  - is the failure format-specific or the Tauri save path/scope?

---

## US-03 — Add/Remove Explicit Hydrogens fails

- status: pending
- branch: own new branch off `main`; confirm the merge target at close.
- value: the Ketcher toolbar action currently errors because the sidecar does
  not implement the endpoint Ketcher 3.21 calls.
- evidence:
  - `ketcher-core@3.21.0` calls
    `POST {apiPath}indigo/convert_explicit_hydrogens`
    (`remoteStructService.toggleExplicitHydrogens`).
  - `src-tauri/sidecar/src/transport/indigo.rs` has no such route, so the
    request fails.
  - Indigo 1.49 exports `indigoFoldHydrogens`, `indigoUnfoldHydrogens`,
    `indigoFoldUnfoldHydrogens` and `indigoCountHydrogens`.
- acceptance:
  - add `POST /v2/indigo/convert_explicit_hydrogens` with the same
    struct/output-format contract as the other Indigo routes
  - toggling implicit ⇄ explicit H on ethanol/benzene preserves the molecule and
    atom count; a second toggle restores the original
  - a sidecar test covers the toggle and an invalid struct; the packaged UI
    action no longer reports an error
- open questions:
  - use `indigoFoldUnfoldHydrogens` directly or count + `Fold`/`Unfold`;
  - should the endpoint be idempotent per call (toggle) or take an explicit
    `mode`?

---

## US-04 — Burn down the documentation baseline

- status: pending
- branch: own new branch off `main`; confirm the merge target at close.
- value: the docblock gate is honest only if the debt it baselines has an owner
  and shrinks. Today the baseline records the legacy symbols that predate the
  rule, and every new symbol must already be documented.
- acceptance:
  - document exported TypeScript symbols and public Rust items in the baseline,
    highest-traffic modules first (`src/App.tsx`, `src/tabs.ts`,
    `src/document.ts`, `src-tauri/src/lib.rs`, sidecar `transport/`/`service/`)
  - after each batch, regenerate the baseline with
    `node scripts/check-docblocks.mjs --write-baseline` and verify it shrank
  - the gate stays enabled; no ignore list is added to make it pass
  - `docs/harness/docstring-debt.md` records the remaining count and the next
    module
- open questions:
  - order by symbol count or by user-facing risk?
  - does the generated docs publish to the site, or stay local artifacts?

---

## US-05 — Ship a self-contained, offline-first Linux AppImage

- status: pending
- branch: own new branch off `main`; confirm the merge target at close.
- value: The AppImage runs on a machine that does not have WebKitGTK 4.1
  installed and survives starting without network, so it can be handed to
  reviewers instead of staying a test-only artifact.
- context: a catalog test rejected `chemistry-draw_0.1.8_amd64.AppImage`. The
  binary links against the system `libwebkit2gtk-4.1.so.0` and glibc 2.36 and
  aborts during startup under firejail (`error while loading shared libraries`).
  The sidecar and native Indigo/Imago libraries are already bundled
  (`scripts/bundle-libs.sh`); WebKitGTK and its dependency tree are not.
- acceptance:
  - the AppImage starts on a clean system without `libwebkit2gtk-4.1` installed,
    and no unresolved library remains in the AppDir
  - the glibc floor the AppImage requires is documented, and no symbol above it
    is required
  - the app shows its window (or a clear message) before contacting the sidecar,
    and a failed or unavailable sidecar does not terminate it
  - a sandboxed no-network start is verified, not assumed
  - the size increase and the update path from the previous release are recorded
  - the full harness is green
- open questions:
  - bundle the full WebKitGTK stack (large; drags in GLib/GIO helpers) or require
    a documented distro floor?
  - can the local sidecar be reached when the sandbox has no network at all, or
    must startup be independent of it?
  - is a catalog listing wanted before 1.0, or is the AppImage for reviewers only?

---

## US-06 — About credits a runtime the 0.x build does not ship

- status: pending
- branch: own new branch off `main`; confirm the merge target at close.
- value: the About dialog lists third-party licences; crediting ONNX Runtime when
  the 0.x sidecar links Indigo and Imago only is misleading and hides the native
  libraries the packages actually ship.
- evidence: `src/ui/backstage/AboutSection.tsx` lists Ketcher, Indigo and ONNX
  Runtime; `src-tauri/sidecar` contains no ONNX reference.
- acceptance:
  - the licence list matches what the 0.x packages ship (Ketcher, Indigo,
    Imago/OpenCV on Linux, Tauri and plugins)
  - no 1.x-only entry appears unless it ships; Windows differences are accurate
  - a test pins the list so a drift fails
- open questions:
  - is ONNX Runtime planned on 0.x, or is the entry stale from a port?
  - do we list every transitive library or only the bundled native ones?

---

## US-07 — Split `App.tsx` back under the structure limit

- status: pending
- branch: own new branch off `main`; confirm the merge target at close.
- value: `src/App.tsx` is 1308 code lines against the 1200-line structure limit.
  The harness baselines it at 1350 on 2026-12-03 so the gate stays honest; this
  story pays the baseline down and removes the slack.
- acceptance:
  - extract the editor lifecycle, the file-menu wiring and the backstage wiring
    into modules with their own tests, leaving `App.tsx` under 1200 code lines
  - behaviour is unchanged: tabs, autosave, close guard, file menu and backstage
    contracts keep their existing suites green
  - the `maxLines` rule for `src` returns to 1200 and the comment is removed
  - `node scripts/harness.mjs --fast` and `--story` are green
- open questions:
  - which seams come out first: backstage handlers, file-menu commands, or the
    Ketcher lifecycle hooks?
  - do the new modules keep colocated tests, or one suite per extracted seam?

---

## How to add a story

1. Append a `## US-00N — Title` section (numeric id; the backlog parser only
   accepts `US-<digits>`).
2. Fill `status`, `value`, `acceptance` and `open questions`.
3. Do not write activities or tasks here; that is the orchestrator's job.
