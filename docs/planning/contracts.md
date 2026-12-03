# Contracts

## 1. Document model

- A document is a **`.ket`** file. Save and Save As write `.ket` only.
- Export is the **only** route to Molfile, SMILES, InChI, SVG and PNG, and it
  never changes the tab's path, format or dirty flag.
- One window holds several tabs; each tab owns its content, path and dirty
  state, and the set is restored on relaunch.
- Tab title precedence is **file path base name → imported source name →
  `Untitled`**, plus the dirty marker. Dialogs reuse the same precedence
  without the marker.

## 2. Sidecar HTTP API (`indigo-server`)

The sidecar binds `127.0.0.1:<port>` on a free port chosen by the host and
serves JSON over HTTP. The WebView talks to it through Ketcher's
`RemoteStructServiceProvider`.

| Group  | Routes                                                                                        |
| ------ | --------------------------------------------------------------------------------------------- |
| Info   | `GET /v2/info`, `GET /v2/health`                                                              |
| Indigo | `POST /v2/indigo/{convert,layout,clean,aromatize,dearomatize,check,automap,render,calculate}` |
| Imago  | `GET /v2/imago/uploads/:id` (Linux only; the compatibility shim)                              |

Errors are JSON with a stable code and a human-readable message. The sidecar
never invents success: an unsupported format or route is a failure the UI can
show.

## 3. Host ↔ WebView

Tauri commands own the filesystem (dialogs, read/write, recents) and the sidecar
lifecycle. Capabilities are narrow: `$APPDATA/**` and `$HOME/**` for files,
`dialog:allow-open` and `dialog:allow-save`, and shell execute/spawn/kill for the
`indigo-server` sidecar only. Removing a permission is a contract change, not a
polish item.

## 4. Sidecar ↔ native

`transport/` parses requests, `service/` manages Indigo sessions, `ffi/` calls
the native libraries. Imago runs in a one-shot `imago-worker` child process on
Linux; on Windows `ffi::imago` is a stub and the Imago routes are absent.
