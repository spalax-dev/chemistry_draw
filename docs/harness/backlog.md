# Backlog

> Generated from `.harness/backlog.json`. Do not edit by hand: use
> `.harness/scripts/backlog.mjs add|status|adr|save`.

## pending (7)

### US-001 — Validate Windows and Linux packages and add Playwright coverage

- value: A release is proven on the platforms users install, and the file workflow, backstage, model setup and recognition states get repeatable integration coverage. [line: develop]
- acceptance:
  - the packaged app is installed and exercised on Windows and on a Linux VM: first run, model download/verify/repair, drawing, Indigo operations, recognition success and failure, offline/errors, uninstall
  - Playwright integration tests cover the file workflow, backstage, Models dialog and recognition states
  - the heavier packaged checks stay manual or gated instead of slowing every run
  - findings are filed as stories or fixed, and the evidence is recorded
- open questions:
  - does Playwright drive the dev server, the packaged app, or both?
  - which runners are available for a Windows/Linux VM test, and at what cost?
  - which recognition states are stable enough for automated tests (real model vs. fixture)?

### US-002 — Rebrand the product before launch

- value: The app ships with its final name, icon and identity instead of the provisional Chemistry Draw packaging. [line: develop] [timing: **Part of 1.x.** Finish the functional product first; rebranding is the]
- acceptance:
  - name, icon set, bundle identifiers, installer metadata, app-data path, docs/site and About sources use the final identity
  - if the app-data path changes, the autosave/packaging consequence is handled as a
  - the change is marked breaking in the commit and release notes
  - packaging for every target is rebuilt and smoke-tested
  - attribution for Ketcher and the models remains correct
- open questions:
  - what is the final name and bundle identifier?
  - does the app-data path change? If so, how are autosave snapshots handled?
  - start only after the functional product is complete; this is the final pre-launch step.

### US-003 — Improve logs and user feedback

- value: Support can diagnose a report from the logs and diagnostics, and users get consistent, actionable error and feedback copy. [line: develop]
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

### US-004 — Search molecules locally, then fall back to online databases, and place one on the canvas

- value: A user can find a known molecule without leaving the app or redrawing it by hand. Common structures found locally appear instantly and offline; the rest come from an open database with the same search box. The chosen result follows the pointer and lands on the canvas as an editable structure, exactly like a Structure Library entry does today. [line: develop] [target: `develop` (1.x). New capability, not a 0.x fix.]
- acceptance:
  - one search box searches the local library first and shows those hits
  - when the local search has no usable match, the same query is sent to PubChem;
  - the box accepts free text ("aspirin", common words), exact names, standard
  - results show enough to choose between them: structure preview, name and
  - choosing a result arms it exactly like a Structure Library template: it
  - a placed structure behaves like drawn content: select, move, edit, undo/redo,
  - a slow, failing or rate-limited source never blocks the editor; timeouts and
  - with no network the local search still works and the remote fallback reports
  - what is sent and to which source is disclosed, and only the query leaves the
  - the full harness is green
- open questions:
  - IUPAC resolution path: Indigo's own name-to-structure if the bundled build
  - what does the local index match: display names only, or also aliases,
  - should queries go through the Rust sidecar (one place for headers, rate
  - what is the canonical identity used to merge results across sources
  - is the search UI our own dialog, or an extension of Ketcher's Structure
  - is placement click-to-arm only, or also drag-and-drop from the result list?
  - should a result also open as a new document, or is placement the only action?
  - is a local cache of recent or starred results wanted for repeat use offline?
  - how far does the disclosure go: a first-use notice only, or a persistent

### US-005 — Name each open tab from what is drawn on it, common names first

- value: With several canvases open, every tab says what it holds — a common name a chemist recognises, not `Untitled` and not a 60-character systematic name. The user keeps their bearings while drawing and does not have to name tabs by hand. [line: develop] [target: `develop` (1.x). New capability, not a 0.x fix.] [context: a tab is only named by its file path, then its `name`, then] [warning: **implementation is undecided; do not assume a name generator is a]
- acceptance:
  - a tab with an empty canvas reads `Untitled`; a tab with content shows a name
  - names are chosen by a fixed layer order: manual name, saved file name, exact
  - a drug gets its generic (INN) name where one exists; catalog codes, CAS
  - the chosen layer is visible (at least on hover), so the user can tell a
  - a canvas with several disconnected structures is labelled as such ("3
  - offline, the local layers still name; a failed lookup leaves the previous
  - renaming manually stops automatic naming for that tab; saving or opening a
  - naming never blocks drawing or saving: it is debounced, cached by structure
  - only structure identity (for example an InChIKey) leaves the machine, never
  - the full harness is green
- open questions:
  - how is "most readable" decided between candidates (length, single word,
  - which narrow grammar does the first local generator implement (functional
  - is an honest descriptor label ("aromatic carboxylic acid, C7H6O2")
  - what structure identity names the tab: the canonical InChIKey of the whole
  - does the shipped common-name index exist at all in the first cut, and if so
  - is IUPAC generated locally (Orthonym/NISPO, with their Python/Java
  - do background tabs get named too, or only the active one, given the cost?
  - can the user cycle between candidate names, or is only the automatic choice
  - why does this need the network at all if a decent offline index ships? The
  - what happens to a tab whose content changes a lot over time: does the name

### US-006 — Make the interface adapt to any screen size

- value: The same app is usable on a phone, a tablet, a small laptop window and a wide monitor, without horizontal scrolling, clipped controls or a toolbar that eats the canvas. [line: develop] [target: `develop` (1.x). New capability, not a 0.x fix.] [context: the app has never had to adapt — `tauri.conf.json` opens a fixed]
- acceptance:
  - the layout adapts at defined breakpoints covering wide desktop, narrow
  - the 900 px minimum window no longer blocks a narrow window on desktop
  - backstage, tabs, dialogs, the template grid, the recent table, the Models
  - interactive targets are at least 44 px on touch, and the drawing canvas keeps
  - Ketcher's toolbar and canvas behave correctly when narrow: tools remain
  - the on-screen keyboard does not cover the focused field, and orientation
  - safe areas and notches are respected on mobile
  - desktop drawing and performance are unchanged, and the desktop window still
  - the layout is verified at the defined sizes, not only by eye
  - the full harness is green
- open questions:
  - which breakpoints and reference devices define "phone/tablet/desktop"?
  - what happens to desktop-only affordances that cannot shrink (tab strip,
  - do we build a compact toolbar of our own, or rely on Ketcher's own responsive
  - is this pure layout, or does it also switch interaction between mouse and
  - how is it verified: Playwright viewport matrix, screenshots checked in, or
  - does this story land before US-15, or in parallel with it?

### US-007 — Run Chemistry Draw on Android

- value: A student or reviewer can draw and open a structure on an Android phone or tablet, offline, with Indigo-backed operations, instead of needing a desktop. [line: develop] [target: `develop` (1.x). New platform, not a 0.x fix.] [context: Tauri v2 supports Android, but this app is desktop-shaped in ways a] [order: the usable phone layout in US-14 is effectively a prerequisite for]
- acceptance:
  - a signed app builds and installs on a real arm64 device and on an x86_64
  - drawing works with touch: tap places an atom, drag draws a bond, pinch zooms,
  - Indigo operations (convert, layout, clean, check, render) and OCSR run
  - models download, verify and repair into app storage, and the path survives
  - Open and Save go through the Android document picker and stay `.ket`-only;
  - capabilities are reduced to what Android actually needs; no shell
  - the build is reproducible in CI or the manual NDK/ABI step is documented
  - behaviour differences from desktop (camera use, backstage, tabs, recent
  - the app size is recorded and justified; models are bundled or downloaded on
  - the full harness is green
- open questions:
  - in-process Indigo (link the crate and call it from the host) or an embedded
  - can touch drawing be done by patching Ketcher (as `patches/` already does)
  - which ABIs ship (arm64 only, or also x86_64 for the emulator), which minimum
  - is OCSR from the camera in scope, and does it need camera permission and a
  - where do the app identifier, app-data path and signing keys live, and is
  - Indigo plus ONNX Runtime plus models can be large; what is the acceptable
