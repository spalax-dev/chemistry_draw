# 0005 — Do not bundle the Wayland client stack in the AppImage

- status: accepted
- date: 2026-12-05

## Context

The self-contained AppImage bundles Debian 12's GTK3/WebKitGTK stack, and
`appimage-builder` also pulled in `libwayland-client`, `libwayland-cursor`,
`libwayland-egl` and `libwayland-server` (1.21) as link-time dependencies. The
recipe deliberately left the GPU driver stack to the host, but treated the
Wayland client libraries as part of the bundle.

On Fedora 45 (Wayland 1.26, Mesa 26) the AppImage started, created its window
and never rendered: WebKit's GPU process aborted with
`Could not create default EGL display: EGL_BAD_PARAMETER` and the webview stayed
blank. The same artifact works when the bundled `libwayland-*` files are removed
from the AppDir: WebKit then loads the host's `libwayland-client` 1.26 and the
frontend loads (`Indigo API` requests and Indigo renders appear in the log). The
0.1.x builds, which leaned on the host WebKit, also worked on this host; the
regression arrived with the self-contained 0.2.0 bundle.

## Decision

- Exclude `libwayland-client0`, `libwayland-cursor0`, `libwayland-egl1` and
  `libwayland-server0` from the AppImage in `scripts/appimage/AppImageBuilder.yml`
  (`AppDir.apt.exclude`) and drop them from the explicit include list.
- Treat the Wayland client stack like the GPU driver stack: a host integration
  the AppImage must not override. GTK/Wayland desktops always provide it; a
  system without Wayland still has these libraries because GTK depends on them.
- `scripts/verify-appimage.sh` fails when the AppDir contains a bundled
  `libwayland-*.so*`, so the mistake cannot return unnoticed.

## Alternatives rejected

- **Bundle a newer wayland from bookworm-backports or a second tap.** Moves the
  version race forward and can break older hosts in the other direction.
- **Force `WEBKIT_DISABLE_DMABUF_RENDERER` / `WEBKIT_DISABLE_COMPOSITING_MODE`.**
  Did not remove the EGL failure in testing, and disabling compositing costs
  rendering performance for every user.
- **Ship only the `.deb`/`.rpm`.** Same objection as ADR 0004: it drops the
  portable Linux artifact.

## Consequences

- The artifact no longer ships `libwayland-*`; the host's version is used and
  stays consistent with its compositor and Mesa.
- The AppImage is slightly smaller. The X11/xcb clients remain bundled; only the
  Wayland client stack moves to the host.
- Hosts that run X11 only are unaffected; the Wayland libraries are still
  installed as GTK dependencies.
- `verify-appimage.sh` gains a Wayland-bundle assertion alongside the static
  runtime check.
