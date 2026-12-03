# 0003 — Run chemistry in a native sidecar, not in WASM

- status: accepted
- date: 2026-12-02
- reconstructed: yes, from `src-tauri/src/lib.rs` and `src-tauri/sidecar/`

## Context

Ketcher can run against a WASM Indigo build. This app instead ships a native
`indigo-server` sidecar that implements the Indigo v2 HTTP API over the C++
libraries. Native Indigo is faster, exposes the full operation set, and lets the
app use the same HTTP contract Ketcher already speaks.

## Decision

- The Tauri host picks a free localhost port, spawns `indigo-server`, tracks the
  port it reports, forwards its logs and kills it on exit.
- The WebView talks to the sidecar over `http://127.0.0.1:<port>/v2/*`.
- The sidecar layers are `transport/ → service/ → ffi/`, with `job/` for Imago.
- Imago runs in a one-shot `imago-worker` child process on Linux only; the
  Windows build links Indigo alone.

## Consequences

- Packaging must ship native Indigo (and Imago/OpenCV on Linux) per platform;
  `task libs` generates them and they never enter git.
- A crashed sidecar is a lifecycle problem, not a WebView problem: the host
  supervises it and the sidecar has a stdin-EOF watchdog.
- The HTTP contract is the compatibility surface; changing a route or an error
  shape is a contract change.
