# 0004 — Ship the statically linked AppImage runtime, not the dynamic one

- status: accepted
- date: 2026-12-05

## Context

`appimage-builder` assembles the AppDir but downloads the AppImage runtime
itself from the deprecated `AppImage/AppImageKit` `continuous` release. That
runtime is dynamically linked and calls `dlopen("libfuse.so.2")` on first run.
Hosts that ship FUSE 3 only (Fedora 45, and increasingly other distributions)
have no `libfuse.so.2`, so the 0.2.0 AppImage fails at startup with a missing
shared object before our sidecar or WebView ever matter. The failure is in the
runtime, not in the bundled application, and cannot be fixed by adding libraries
to the AppDir.

`AppImage/type2-runtime` publishes a musl static, static-PIE runtime that mounts
the image without loading the host's `libfuse.so.2`. `appimage-builder`
resolves its runtime to `<build_dir>/prime/runtime-<arch>` and only downloads one
`if not os.path.exists(runtime_path)`, so pre-placing the file skips the
download entirely.

## Decision

- Seed the pinned `AppImage/type2-runtime` release into the appimage-builder
  build directory before invoking `appimage-builder`.
- Pin release `20251108` (never `continuous`) and asset
  `runtime-x86_64`, verified by SHA-256
  `2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d`.
  `scripts/build-appimage.sh` downloads it, checks the hash and fails the build
  on mismatch, then marks it executable.
- The runtime is musl static and static-PIE; it needs no `libfuse2` on the host.

## Alternatives rejected

- **Document `libfuse2` as a prerequisite.** Moves the breakage onto every user
  and contradicts the self-contained promise of the AppImage, especially on
  distributions that no longer package FUSE 2 at all.
- **Ship only `.deb` and `.rpm`.** Drops the distro-agnostic artifact users
  already rely on; packaging would lose its one portable Linux output.
- **Patch `appimage-builder` or vendor its downloader.** More moving parts than
  pre-seeding the documented `<build_dir>/prime/runtime-<arch>` path. The one
  unavoidable adaptation is the payload compression: `appimage-builder`
  hardcodes `mksquashfs -comp xz`, which the musl static runtime cannot read,
  so the build shadows `mksquashfs` with a wrapper that rewrites `xz` to
  `zstd`; nothing in the appimage-builder package is edited.

## Consequences

- The AppImage no longer needs `libfuse2` on the host; the FUSE 3 kernel module
  and `/dev/fuse` are still required to mount the image, as for every AppImage.
- The runtime binary is bundled inside the AppImage, so artifact size changes
  with the pinned runtime; the pin is deliberate and auditable.
- The payload is zstd-compressed instead of xz because the static runtime only
  reads zlib/zstd. This trades a slightly larger artifact (less compression)
  for the removed `libfuse2` dependency.
- The pin is a supply-chain surface: it must be updated by editing the version
  and SHA-256 together, and the packaging gate added in the verification
  activity rejects a dynamically linked runtime.
