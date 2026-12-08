# Backlog

> Single source of truth for the whole project. **This file is edited only on
> `main`.** `develop` carries an identical, read-only copy because its harness
> needs it; port changes with `git checkout main -- BACKLOG.md`.
>
> User stories live here. Write them coarse: a want, the value behind it, and the
> acceptance bullets you already know. Open questions are expected.
>
> The orchestrator derives activities and tasks from a story **only after you
> pick it**. Do not pre-decompose the whole backlog.
>
> Status: `pending` | `active` | `awaiting-approval` | `done` | `dropped`
> Exactly one story may be `active` at a time.
>
> **Every story declares `- line: main` or `- line: develop`.** The line decides
> the branch it is based on and merged back to. IDs `US-1xx` belong to the 0.x
> line (`main`); `US-0xx` to the 1.x line (`develop`). A harness only schedules
> stories of its own line.
>
> **No story is active right now (2026-12-05).**

---

## US-01 — Bring the backstage and file workflow into 1.x

- status: done
- line: develop
- value: Users of the 1.x line get the welcome/backstage experience from `main` (real templates, recent structures, project opens, a File menu and editor tabs) on top of the ML/B3 toolbar, instead of a bare editor.
- acceptance:
  - the backstage view, real templates, recent structures, project opens, File menu, tabs and close/discard flow work on the 1.x line
  - the custom Save, New, Export and Models entries coexist with the new UI without overlap or lost shortcuts
  - `.ket` save, Save As, Export, autosave and recovery contracts are unchanged
  - conflicts between `main`'s workflow and the 1.x recognition/model setup state are resolved deliberately, not by dropping either side
  - the affected planning docs and C4/sequence diagrams are updated
  - the 0.1.8 baseline from `main` (version files, backstage/file workflow,
    build layout, screenshots and release policy) is reconciled into 1.x
    without importing Imago product code; the launch version remains 1.0.0
- open questions:
  - is the backstage workflow required for the official launch, or can 1.x ship without it?
  - does this land before or after US-07 (Ketcher 3.21/Indigo 1.49), and should the backstage be ported onto 3.18 first?
  - which parts of the `main` work are UI-only and which depend on the E1 build?
  - this is the 1.x update from `main`; no 0.x release is re-cut by it.

## US-02 — Make performance measurable and gated

- status: awaiting-approval
- line: develop
- value: The team can tell whether a change makes startup, drawing or recognition slower, instead of relying on one-off measurements.
- acceptance:
  - repeatable measurements exist for startup, drawing/Indigo operations, filter and OCSR latency (p50/p95), memory/CPU, and install/download size
  - the measurement reuses `scripts/model-parity.mjs` and the Phase D pilot where possible
  - a baseline is recorded and regression thresholds are defined
  - the thresholds run in a documented gate (CI or a recorded manual run) without making normal iteration slow
  - the numbers replace the ad-hoc latency findings in the docs
  - the first recognition's cold OCSR pair load is measured separately from warm
    inference (observed ~92 s on the 2026-11 close machine); if it dominates, a
    warm-up or session-reuse decision is recorded
- open questions:
  - which machine class defines the baseline, and how is hardware variance handled?
  - are thresholds enforced in CI (cost, flakiness) or checked before a release?
  - is recognition latency measured on first use (session load) or warm only?
  - should the OCSR pair preload at startup or on model install instead of on the
    first Recognize?

## US-103 — Impose order on the frontend tree

- status: done
- line: main
- value: `src/` is a flat pile of 60+ modules: model, services, controllers,
  React hooks and UI all sit at the same level, and near-duplicate names
  (`templates`/`templateLibrary`, `recent`/`recentDetails`/`recentStructures`,
  `tabs`/`tabStore`/`tabCommands`, `autosave`/`autosaveStore`) hide the
  boundaries. New code has no obvious home, so the tree drifts. This story
  groups the frontend by responsibility and leaves a documented rule.
- acceptance:
  - `src/` is grouped by responsibility (app shell, controllers, services,
    core, ui); only `main.tsx` and `vite-env.d.ts` stay at the root
  - modules with no references are deleted, not moved (`autosaveStore`,
    the legacy `templates` facade); live contracts are kept when a mixed
    test also covers them
  - modules whose name misstates the responsibility are renamed, and a
    mixed module is split by responsibility (`recent`: list vs storage)
  - every import, the Vite entry and the source-contract suites point at the
    new paths; no compatibility re-export shims are left behind
  - `docs/planning/structure.md` describes the resulting tree and the rule
  - behaviour is unchanged: all suites green and the full harness green
  - no module moves change the `.ket`/Export contract or the React data flow
- open questions:
  - resolved: `ui/` is subdivided into `dialogs/`, `menu/` and `tabs/`;
    `backstage/` keeps its components and gains `Backstage.tsx`
  - resolved: tests stay colocated with their module; the two suites that
    walk `src/` recursively anchor their root explicitly
  - resolved: only the Vite entry (`main.tsx`) and ambient types
    (`vite-env.d.ts`) stay at the `src/` root

## US-04 — Validate Windows and Linux packages and add Playwright coverage

- status: pending
- line: develop
- value: A release is proven on the platforms users install, and the file workflow, backstage, model setup and recognition states get repeatable integration coverage.
- acceptance:
  - the packaged app is installed and exercised on Windows and on a Linux VM: first run, model download/verify/repair, drawing, Indigo operations, recognition success and failure, offline/errors, uninstall
  - Playwright integration tests cover the file workflow, backstage, Models dialog and recognition states
  - the heavier packaged checks stay manual or gated instead of slowing every run
  - findings are filed as stories or fixed, and the evidence is recorded
- open questions:
  - does Playwright drive the dev server, the packaged app, or both?
  - which runners are available for a Windows/Linux VM test, and at what cost?
  - which recognition states are stable enough for automated tests (real model vs. fixture)?

## US-05 — Rebrand the product before launch

- status: pending
- line: develop
- timing: **Part of 1.x.** Finish the functional product first; rebranding is the
  final step before the official launch. It is independent of model delivery: no
  model change is involved.
- value: The app ships with its final name, icon and identity instead of the provisional Chemistry Draw packaging.
- acceptance:
  - name, icon set, bundle identifiers, installer metadata, app-data path, docs/site and About sources use the final identity
  - if the app-data path changes, the autosave/packaging consequence is handled as a
    separate decision; there is no model-delivery change
  - the change is marked breaking in the commit and release notes
  - packaging for every target is rebuilt and smoke-tested
  - attribution for Ketcher and the models remains correct
- open questions:
  - what is the final name and bundle identifier?
  - does the app-data path change? If so, how are autosave snapshots handled?
  - start only after the functional product is complete; this is the final pre-launch step.

## US-06 — Improve logs and user feedback

- status: pending
- line: develop
- value: Support can diagnose a report from the logs and diagnostics, and users get consistent, actionable error and feedback copy.
- acceptance:
  - app and sidecar logs are structured and cover lifecycle, model state and recent errors
  - a support diagnostic view or export reports version, model state, runtime and recent errors
  - user-facing error/feedback copy is consistent with the Models dialog and recognition errors
  - no secrets, images or document content are logged
  - the log rotation and location stay documented
- open questions:
  - where do users send feedback, and is there an in-app channel?
  - what is the diagnostic export format and does it need redaction rules?
  - should logs be opt-in for sharing, or is manual attachment enough?

## US-07 — Adopt Ketcher 3.21 and Indigo 1.49 on 1.x

- status: done
- line: develop
- value: The 1.x line adopts stable Ketcher 3.21.0 and Indigo 1.49.0 with the narrowed `parametrizeUrl` patch (3.21.0 does **not** contain the upstream fix; the ReBond fix is upstream), plus the source-built multi-language `ketcher-react` tarball (committed) and its own ADR. Redo on `develop`; do not merge the parked main E1.
- acceptance:
  - `ketcher-core`/`ketcher-react` are exactly 3.21.0; `ketcher-react` comes from the committed vendor multi-language tarball; the 3.18 patch is replaced by a narrowed 3.21.0 `parametrizeUrl`-only patch (no ReBond hunk); the explicit Indigo port survives
  - Indigo is pinned to `indigo-1.49.0` on Linux and Windows and `/v2/info` reports 1.49.0 consistently
  - the language selector works in the packaged app and does not regress the sidecar API base wiring
  - the toolbar, dialog, option-store and recognition contracts still work on 3.21, or the adaptations are documented
  - the full harness, Recognize/Indigo flows and packaged smoke are green
- open questions:
  - the 3.21 stable release does not contain the `parametrizeUrl` fix; keep the narrowed patch until a stable 3.22 (ADR)
  - the vendor `ketcher-react` tarball becomes a sanctioned source build with an ADR
  - the parked `wip/e1-develop-based` prototype is reference only; redo the upgrade on `develop`

## US-08 — Calibrate the filter/OCSR thresholds with real inputs

- status: pending
- line: develop
- value: The classifier threshold (`0.000089`) and the OCSR confidence gate (`0.901`) are provisional; a measured calibration on real inputs replaces guesswork with evidence.
- acceptance:
  - a labelled dataset with provenance/licensing is recorded; positives and negatives are both represented
  - the classifier score distribution is measured and the threshold is chosen against a documented metric (not per-image tuning)
  - the OCSR confidence gate is measured against real outputs and either retained or changed with evidence
  - the chosen values are recorded in the manifest/catalog and docs; the frozen benchmark set stays separate from the calibration set
  - a repeatable script/command and the before/after table are recorded
- open questions:
  - where does the labelled set come from, and what licence allows it?
  - which metric decides the threshold (balanced accuracy, F1, false-negative cost)?
  - is the OCSR gate informational only, or should it reject low-confidence results?

## US-09 — Align the product docs and harness references

- status: pending
- line: develop
- value: Remove the v1 workflow references and stale statuses so the docs match the two-stage harness and the shipped product.
- acceptance:
  - `docs/DEVELOPMENT.md`, `docs/verification.md`, `docs/CHECKPOINTS.md` and `docs/conventions.md` stop referencing the deleted activity policy/reviewer and point to `docs/harness/`
  - the README `CONTRIBUTING` link points to `docs/CONTRIBUTING.md`
  - the ROADMAP B1/B2/B3 and architecture B3 status blocks match the completed work and clearly label the provisional/live numbers
  - no dead commands or old workflow names remain in the product docs
- open questions:
  - which product docs stay as product references and which move to `docs/harness/`?
  - should this land before US-01 so the 1.x docs are coherent?

## US-10 — Fix packaging and tooling drift

- status: done
- line: develop
- value: The packaged frontend and the tested frontend use the same Node/toolchain, the 1.x line is actually tested by CI, and the Tauri capability set matches the in-app dialog policy.
- acceptance:
  - every workflow and composite action reads Node from `.nvmrc` (24.20.0) and pnpm from `packageManager` (12.21.0); none pins a different Node or pnpm major
  - `ci.yml` runs the build/test suite on `develop` pushes and pull requests, not only `main`
  - the builder image installs Node 24 and pins pnpm 12.21.0 (no floating `npm install -g pnpm`)
  - `dialog:allow-message` is removed; the capability set matches the in-app dialog policy
  - the package/clean-install gates are green after the change
- open questions:
  - resolved: the builder image pins both Node and pnpm; CI and the composite actions read `.nvmrc` and `packageManager`
  - resolved: `dialog:allow-message` is never needed for a native flow; the app owns its dialogs

## US-11 — Ship a self-contained, offline-first Linux AppImage

- status: done
- line: main
- target: **`main` (0.x).** Release packaging for the 0.x line; not a 1.x story.
  Only port it here if 1.x keeps the AppImage target.
- value: The 0.1.x/0.2.x AppImage runs on a machine that does not have WebKitGTK
  4.1 installed and survives starting without network, so it can be handed to
  reviewers — and eventually listed in an AppImage catalog — instead of staying a
  test-only artifact.
- context: an AppImage catalog test rejected `chemistry-draw_0.1.8_amd64.AppImage`.
  The binary links against the system `libwebkit2gtk-4.1.so.0` and glibc 2.36 and
  aborts during startup under firejail (`error while loading shared libraries`).
  The sidecar and the native Indigo/Imago libraries are already bundled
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
  - resolved: bundle the full WebKitGTK 4.1 stack from the same Debian 12
    base as the build (appimage-builder), not a documented distro floor. The
    size increase is accepted: an AppImage must run anywhere
  - resolved: startup is independent of the sidecar; a missing or
    unreachable sidecar shows a clear message and does not terminate the app
  - resolved: no AppImage catalog listing before 1.0; for now the artifact is
    for reviewers. Catalog submission is a 1.0 task
  - resolved: done on 0.x `main` now; the 1.x line ports it if it keeps the
    AppImage target

---

## US-12 — Search molecules locally, then fall back to online databases, and place one on the canvas

- status: pending
- line: develop
- target: `develop` (1.x). New capability, not a 0.x fix.
- decisions so far:
  - **local first**: the structure library already loaded in the app (Ketcher's
    `FunctionalGroupsProvider` + `SaltsAndSolventsProvider`, serialized to
    `LibraryTemplate[]` in `App`) is searched first and needs no network
  - when the local search has no usable hit, the same query goes to an online
    source: **PubChem** for the first cut; more sources are added later behind
    the same search contract
  - search is **on by default and disclosed** (first use shows a notice); the
    planning and architecture docs and a new ADR must record that the "only the
    model download touches the network" promise no longer holds. Local hits
    still work with no network at all.
  - **IUPAC names are a required input**, not a nice-to-have; resolving them is
    part of this story
  - placement reuses the mechanism that already exists: Ketcher's template tool
    (`{ tool: "template", opts: { struct } }`), the same path the Structure
    Library uses today and that `src/ketcherOptions.ts` already reaches for
    opening and cancelling
- value: A user can find a known molecule without leaving the app or redrawing it
  by hand. Common structures found locally appear instantly and offline; the rest
  come from an open database with the same search box. The chosen result follows
  the pointer and lands on the canvas as an editable structure, exactly like a
  Structure Library entry does today.
- acceptance:
  - one search box searches the local library first and shows those hits
    immediately, before any network call
  - when the local search has no usable match, the same query is sent to PubChem;
    the transition is visible, not a silent pause
  - the box accepts free text ("aspirin", common words), exact names, standard
    identifiers (SMILES, InChI/InChIKey, CAS where the source supports it,
    formula) and **IUPAC names**, which must resolve to a structure
  - results show enough to choose between them: structure preview, name and
    source; duplicates are merged and attribution stays visible
  - choosing a result arms it exactly like a Structure Library template: it
    follows the pointer, a canvas click places it at that point as a normal
    editable structure, and Escape (or opening the backstage) drops it without
    changing the document
  - a placed structure behaves like drawn content: select, move, edit, undo/redo,
    save as `.ket` and export all work unchanged
  - a slow, failing or rate-limited source never blocks the editor; timeouts and
    errors are visible and retryable, and the local results stay usable
  - with no network the local search still works and the remote fallback reports
    that it is unavailable instead of hanging
  - what is sent and to which source is disclosed, and only the query leaves the
    machine, never the document; PubChem's terms, rate limits and user agent are
    respected
  - the full harness is green
- open questions:
  - IUPAC resolution path: Indigo's own name-to-structure if the bundled build
    has it, or a dedicated local resolver (OPSIN-style)? Either way it must work
    offline, so a PubChem-only fallback does not satisfy the requirement
  - what does the local index match: display names only, or also aliases,
    formulas and common abbreviations ("Boc", "THF")?
  - should queries go through the Rust sidecar (one place for headers, rate
    limits and timeouts, narrow capabilities) or straight from the frontend?
  - what is the canonical identity used to merge results across sources
    (InChIKey?), and which source wins when structures disagree?
  - is the search UI our own dialog, or an extension of Ketcher's Structure
    Library dialog (which would mean patching Ketcher again)?
  - is placement click-to-arm only, or also drag-and-drop from the result list?
  - should a result also open as a new document, or is placement the only action?
  - is a local cache of recent or starred results wanted for repeat use offline?
  - how far does the disclosure go: a first-use notice only, or a persistent
    indicator while the online fallback is in use?

---

## US-13 — Name each open tab from what is drawn on it, common names first

- status: pending
- line: develop
- target: `develop` (1.x). New capability, not a 0.x fix.
- context: a tab is only named by its file path, then its `name`, then
  `Untitled` (`tabTitle` in `src/tabs.ts`). With several canvases open, an
  unsaved drawing cannot be told apart from another one. The user wants the tab
  to say what is on it — `caffeine`, `acetic acid`, `ethyl acetate` — and only
  fall back to a systematic name when nothing readable exists. Research behind
  this story:
  - "avoid IUPAC" is really "prefer the retained and functional-class names
    chemists actually say". IUPAC's own repertoire already includes retained
    names (acetic acid, benzene, phenol), functional-class/radicofunctional
    names (`diethyl ether`, `methyl acetate`) and additive/subtractive/
    replacement styles, not only the long substitutive PIN.
  - common names cannot be generated, only looked up: they come from curated
    sources (PubChem `Title` and synonyms, ChEBI, ChEMBL, Wikidata labels, WHO
    INN generic drug names). A shipped index of common names is therefore the
    only way to name offline.
  - structure-to-name generation exists but produces systematic IUPAC: Orthonym
    (rule-based, MIT, verified by an OPSIN round-trip) and NISPO (RDKit). Both
    need Python, and Orthonym needs Java, so neither slots into Tauri easily —
    and both only serve the last layer.
  - OPSIN itself is name to structure, not the reverse; it is useful as a
    verification step, not as a name source.
- decisions so far:
  - manual rename always wins; a manual name is never overwritten, and auto-naming
    does not touch a tab whose title comes from a saved file path
  - naming is layered, most readable first, and each name carries the layer it
    came from so a common name is never mistaken for a systematic one
  - IUPAC is a deliberate last resort for structures with no readable layer, not
    the default
  - automatic naming is a UI label only and never writes into the `.ket`
    document, so it cannot make a tab dirty or change what is saved
  - reuses US-12's source access and disclosure decision if that story lands
    first; it must not invent a second network policy
- warning: **implementation is undecided; do not assume a name generator is a
  small job.** IUPAC output looks like a fixed shape (`[prefixes][parent][suffix]`)
  but producing it requires choosing the parent structure, the principal
  functional group, the numbering and the stereodescriptors — a constraint
  problem, not a template. The full grammar (fused rings, von Baeyer,
  Hantzsch-Widman, retained names, CIP) is large. A first cut must implement a
  deliberately narrow grammar. Candidate rule systems, simplest first:
  1. molecular formula in Hill order plus functional-group descriptors detected
     by SMARTS ("C7H6O2, aromatic, carboxylic acid") — always available, never
     wrong, least readable
  2. functional-class / radicofunctional names ("ethyl acetate", "diethyl ether",
     "methyl ethyl ketone"): a fixed `[group][group][class]` shape with a very
     small rule set, limited to a few classes
  3. substitutive names on a retained parent ("2-chlorophenol",
     "p-nitrotoluene"): a fixed `parent + prefix + locant` shape, needing parent
     detection and ring numbering
  4. condensed formula ("CH3CH2OH") — trivial to emit, ambiguous once branched
  5. full substitutive IUPAC — the largest rule set; realistic only through a
     generator such as Orthonym/NISPO or a database field
     None of these invents registered common names; those stay lookup-only.
- value: With several canvases open, every tab says what it holds — a common
  name a chemist recognises, not `Untitled` and not a 60-character systematic
  name. The user keeps their bearings while drawing and does not have to name
  tabs by hand.
- acceptance:
  - a tab with an empty canvas reads `Untitled`; a tab with content shows a name
    derived from that content once the drawing settles, without flickering while
    the user is mid-stroke
  - names are chosen by a fixed layer order: manual name, saved file name, exact
    local library match, shipped common-name index, open-database generic or
    common name, local functional-class/descriptive name, then systematic IUPAC
  - a drug gets its generic (INN) name where one exists; catalog codes, CAS
    numbers, URLs and trade names are not chosen while a generic or common name
    is available
  - the chosen layer is visible (at least on hover), so the user can tell a
    common name from a functional-class description and from a systematic name
  - a canvas with several disconnected structures is labelled as such ("3
    structures", or the dominant one plus a count) and is never given a single
    misleading molecule name
  - offline, the local layers still name; a failed lookup leaves the previous
    title in place instead of blanking or renaming to something wrong
  - renaming manually stops automatic naming for that tab; saving or opening a
    file keeps the path base name as the title
  - naming never blocks drawing or saving: it is debounced, cached by structure
    identity, and its network calls are bounded and cancellable
  - only structure identity (for example an InChIKey) leaves the machine, never
    the document; the same disclosure rules as US-12 apply
  - the full harness is green
- open questions:
  - how is "most readable" decided between candidates (length, single word,
    absence of locants/parentheses, INN stem, retained-name status), and where
    does that heuristic live so it is testable?
  - which narrow grammar does the first local generator implement (functional
    class, retained-parent substitution, or descriptor plus formula), and which
    compound classes must it cover to be useful?
  - is an honest descriptor label ("aromatic carboxylic acid, C7H6O2")
    acceptable where a real name does not exist yet, or is it better to show
    nothing and keep the previous title?
  - what structure identity names the tab: the canonical InChIKey of the whole
    canvas, or per-fragment with the largest component as the title?
  - does the shipped common-name index exist at all in the first cut, and if so
    how large is it, where does it come from and what licence allows bundling it?
  - is IUPAC generated locally (Orthonym/NISPO, with their Python/Java
    dependencies) or taken from PubChem's `IUPACName` field for the first cut?
  - do background tabs get named too, or only the active one, given the cost?
  - can the user cycle between candidate names, or is only the automatic choice
    offered plus a manual rename?
  - why does this need the network at all if a decent offline index ships? The
    answer decides whether this story depends on US-12 or can stand alone.
  - what happens to a tab whose content changes a lot over time: does the name
    follow the dominant structure or freeze at first recognition?

---

## US-14 — Make the interface adapt to any screen size

- status: pending
- line: develop
- target: `develop` (1.x). New capability, not a 0.x fix.
- context: the app has never had to adapt — `tauri.conf.json` opens a fixed
  1280x800 window with `minWidth: 900`, the backstage and template grid are laid
  out at a 720 px max width, and the dialogs, tabs and toolbar are desktop-sized.
  On a phone, or a small laptop window, controls clip or force horizontal scroll.
  This is the layout and interaction part of the mobile work; Ketcher's own
  toolbar and canvas responsive behaviour is part of the question, not assumed.
- decisions so far:
  - breakpoints are defined explicitly, not by "looks fine on my machine"
  - touch targets and keyboard behaviour are part of the acceptance, not a later
    polish story
  - desktop behaviour and drawing performance do not regress
- value: The same app is usable on a phone, a tablet, a small laptop window and a
  wide monitor, without horizontal scrolling, clipped controls or a toolbar that
  eats the canvas.
- acceptance:
  - the layout adapts at defined breakpoints covering wide desktop, narrow
    desktop/tablet and phone portrait, and content reflows instead of scrolling
    horizontally
  - the 900 px minimum window no longer blocks a narrow window on desktop
  - backstage, tabs, dialogs, the template grid, the recent table, the Models
    dialog and notifications are all usable at phone width
  - interactive targets are at least 44 px on touch, and the drawing canvas keeps
    a usable area next to the toolbar
  - Ketcher's toolbar and canvas behave correctly when narrow: tools remain
    reachable and the canvas is not covered by chrome
  - the on-screen keyboard does not cover the focused field, and orientation
    changes preserve the document and the open dialog
  - safe areas and notches are respected on mobile
  - desktop drawing and performance are unchanged, and the desktop window still
    opens at its normal size
  - the layout is verified at the defined sizes, not only by eye
  - the full harness is green
- open questions:
  - which breakpoints and reference devices define "phone/tablet/desktop"?
  - what happens to desktop-only affordances that cannot shrink (tab strip,
    recent table, titlebar): hide them, scroll them or redesign them?
  - do we build a compact toolbar of our own, or rely on Ketcher's own responsive
    behaviour (which is not officially mobile-ready)?
  - is this pure layout, or does it also switch interaction between mouse and
    touch modes?
  - how is it verified: Playwright viewport matrix, screenshots checked in, or
    manual device testing?
  - does this story land before US-15, or in parallel with it?

---

## US-15 — Run Chemistry Draw on Android

- status: pending
- line: develop
- target: `develop` (1.x). New platform, not a 0.x fix.
- context: Tauri v2 supports Android, but this app is desktop-shaped in ways a
  plain rebuild does not fix:
  - the host spawns `indigo-server` as a separate process with
    `app.shell().sidecar(...)` and passes it `LD_LIBRARY_PATH`, `ORT_DYLIB_PATH`
    and `CHEMISTRY_MODELS_DIR` (`src-tauri/src/lib.rs`); the sidecar path is
    known to fail on Android, so Indigo and OCSR must move in-process or the
    service must be embedded another way
  - Indigo natives are built for desktop by Docker (`task libs`); Android needs
    `.so` files per ABI built with the NDK
  - ONNX Runtime is a desktop shared library fetched by
    `scripts/fetch-onnxruntime.sh`; Android needs its own per-ABI build
  - capabilities grant `shell:allow-execute/spawn/kill` for the sidecar, and
    `fs:scope` allows `$HOME/**`; Android has no `$HOME` and no shell sidecar
  - the window is configured at 1280x800 with `minWidth: 900`, and the UI
    assumes desktop chrome
  - **Ketcher does not officially support mobile devices.** Its touch-drag,
    pan and rectangle selection are reported broken upstream, and EPAM's
    "Mobile Ketcher" is a separate app, not this web build. There is an existing
    patch workflow in `patches/`, so this is a spike first, not an assumption.
- decisions so far:
  - the frontend contract stays the same; the goal is the same app on a phone or
    tablet, not a second product
  - this is a 1.x story on `develop`; the 0.x `main` line is not ported
- value: A student or reviewer can draw and open a structure on an Android phone
  or tablet, offline, with Indigo-backed operations, instead of needing a
  desktop.
- acceptance:
  - a signed app builds and installs on a real arm64 device and on an x86_64
    emulator through the Tauri Android toolchain
  - drawing works with touch: tap places an atom, drag draws a bond, pinch zooms,
    drag pans, selection and undo/redo work
  - Indigo operations (convert, layout, clean, check, render) and OCSR run
    on-device with no spawned sidecar process and no `$HOME` dependency
  - models download, verify and repair into app storage, and the path survives
    process death
  - Open and Save go through the Android document picker and stay `.ket`-only;
    autosave survives the app being killed in the background
  - capabilities are reduced to what Android actually needs; no shell
    execute/spawn/kill permission remains
  - the build is reproducible in CI or the manual NDK/ABI step is documented
    with its exact commands
  - behaviour differences from desktop (camera use, backstage, tabs, recent
    files, titlebar) are documented instead of silently missing
  - the app size is recorded and justified; models are bundled or downloaded on
    purpose, not by accident
  - the full harness is green
- order: the usable phone layout in US-14 is effectively a prerequisite for
  this story's UI acceptance; either land US-14 first or accept a rough first
  build on purpose.
- open questions:
  - in-process Indigo (link the crate and call it from the host) or an embedded
    HTTP server on localhost? Which keeps the frontend unchanged?
  - can touch drawing be done by patching Ketcher (as `patches/` already does)
    or does it need upstream work or a different editor? Spike before committing.
  - which ABIs ship (arm64 only, or also x86_64 for the emulator), which minimum
    Android API level, and Play Store or sideloaded APK?
  - is OCSR from the camera in scope, and does it need camera permission and a
    privacy decision?
  - where do the app identifier, app-data path and signing keys live, and is
    there an update channel?
  - Indigo plus ONNX Runtime plus models can be large; what is the acceptable
    download and install size?

---

## US-101 — Burn down the documentation baseline

- status: done
- line: main
- value: the docblock gate is honest only if the debt it baselines has an owner
  and shrinks. The baseline records the legacy symbols that predate the rule, and
  every new symbol must already be documented.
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
  - resolved: risk first (document model and app shell, then UI, then the
    sidecar contract, then the host), then sweep the remainder by count
  - resolved: the generated docs stay local artifacts (`docs/generated/`,
    `target/doc`, both gitignored), built on demand with
    `bash scripts/docsgen.sh`; nothing is published

---

## US-102 — Split `App.tsx` back under the structure limit

- status: done
- line: main
- value: `src/App.tsx` is 1308 code lines against the 1200-line structure limit.
  The harness baselines it at 1350 on 2026-12-03 so the gate stays honest; this
  story pays the baseline down and removes the slack.
- acceptance:
  - `App.tsx` is a composition root: it instantiates dependencies and renders
    the shell; domain and integration logic live in modules with their own tests
  - `App.tsx` stays under 200 code lines (a ceiling, not a target) and the
    editor lifecycle, file-menu, backstage, save/close, tab and shortcut logic
    are extracted
  - behaviour is unchanged: tabs, autosave, close guard, file menu and backstage
    contracts keep their existing suites green
  - the `maxLines` rule for `src` returns to 1200 and the comment is removed
  - `node scripts/harness.mjs --fast` and `--story` are green
- open questions:
  - resolved: backstage wiring first (self-contained handlers), then the
    file-menu commands, then the Ketcher lifecycle hooks (most entangled)
  - resolved: new modules are pure, dependency-injected controllers with
    colocated Vitest suites; there is no React testing library, so React hooks
    stay thin wrappers and the decisions live in the tested module

---

## US-104 — Ship an AppImage that does not need libfuse2

- status: done
- line: main
- value: a user downloads the AppImage and double-clicks it. Today the 0.2.0
  artifact fails with `dlopen(): error loading libfuse.so.2` on Fedora 45 and
  any distro that ships only FUSE 3; the user must find out about `fuse-libs`
  and install it with root. That is a first-run failure, not a documentation
  gap.
- acceptance:
  - the AppImage embeds the statically linked type2-runtime
    (`AppImage/type2-runtime`), so the host needs no `libfuse2`
  - the runtime is pinned to a release tag and a sha256, not the moving
    `continuous` tag
  - `scripts/verify-appimage.sh` fails when the artifact's runtime is
    dynamically linked, so the regression cannot come back unnoticed
  - a rebuilt artifact passes the existing static check and starts without
    `libfuse2` (the offline start evidence is recorded)
  - the AppImage does not bundle the Wayland client stack: on a modern Wayland
    host (Fedora 45, Wayland 1.26 + Mesa 26) the bundled Debian 12
    `libwayland-client` made WebKit abort with `EGL_BAD_PARAMETER` and left the
    webview blank; the editor renders when the host Wayland libraries are used
  - the verification and manual-checklist docs describe the new runtime and the
    `/dev/fuse` (kernel module) remaining requirement
- open questions:
  - resolved: static runtime over documenting `libfuse2` or dropping the format
  - resolved: pin release `20251108` and verify its sha256 in the build script

---

## How to add a story

1. Edit this file **on `main` only**; never on `develop` or a story branch.
2. Append a `## US-00N — Title` section (numeric id; the parser only accepts
   `US-<digits>`).
3. Add `- line: main` or `- line: develop`. IDs `US-1xx` are 0.x, `US-0xx` are
   1.x.
4. Fill `status`, `value`, `acceptance` and `open questions`.
5. Port the file to `develop`: `git checkout main -- BACKLOG.md`.
