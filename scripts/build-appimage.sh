#!/usr/bin/env bash
# Build the self-contained Linux AppImage with appimage-builder.
#
# This replaces the hand-rolled minimal AppDir (make-appimage.sh). That approach
# shipped only our binaries and leaned on the host for GTK/WebKit because
# linuxdeploy's arbitrary ELF closure mixed the build distro's Wayland/EGL
# client with the host driver and made WebKit fail with EGL_BAD_PARAMETER on
# other distros. appimage-builder assembles the AppDir from the Debian 12 base
# itself, so the whole stack shares one glibc floor and WebKitGTK can be
# bundled without mixing host libraries. It embeds the statically linked
# AppImage/type2-runtime (musl static, pinned in ADR 0004), so the produced
# AppImage does not need the host libfuse2.
#
# Everything runs inside the chemistry-builder image; the host checkout stays
# clean (the AppDir and build directory live in the container's /tmp).
set -euo pipefail
cd "$(dirname "$0")/.."

# Packaging builds share the same Docker volumes (cargo-target-cache) and the
# same target/release/bundle path, so concurrent runs delete each other's
# temporary files. Serialize them.
LOCK_FILE="${TMPDIR:-/tmp}/chemistry-draw-packaging.lock"
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "==> Another packaging build is running; waiting for it to finish..."
  if ! flock -w 1800 9; then
    echo "==> Timed out waiting for the packaging lock ($LOCK_FILE)."
    exit 1
  fi
fi

docker image inspect chemistry-builder &>/dev/null || bash scripts/build-image.sh

VERSION="$(node -p "require('./src-tauri/tauri.conf.json').version")"
echo "==> Building Chemistry Draw $VERSION AppImage inside Docker (appimage-builder)..."

# The container writes its Debian 12 native libs into the bind-mounted source
# tree (it needs them to link/build), which would replace the developer's host
# libs with a different OpenCV/glibc build. Snapshot the host set first and
# restore it on any exit, success or failure, so the host state is never left
# changed. The snapshot lives outside the repo.
LIB_DIR="src-tauri/lib/linux-x86_64"
LIB_SNAPSHOT="$(mktemp -d "${TMPDIR:-/tmp}/chemistry-draw-libs.XXXXXX")"
cp -a "$LIB_DIR/." "$LIB_SNAPSHOT/"

restore_host_libs() {
  rm -rf "$LIB_DIR"
  mkdir -p "$LIB_DIR"
  cp -a "$LIB_SNAPSHOT/." "$LIB_DIR/"
  rm -rf "$LIB_SNAPSHOT"
}
trap restore_host_libs EXIT

docker run --rm \
  -e VERSION="$VERSION" \
  -v "$(pwd):/app" -w /app \
  -v cargo-registry:/usr/local/cargo/registry \
  -v cargo-git:/usr/local/cargo/git \
  -v cargo-target-cache:/app/target \
  -v pnpm-store:/root/.local/share/pnpm/store \
  chemistry-builder bash -e -c '
  cd /app

  mkdir -p src-tauri/lib/linux-x86_64/
  cp /opt/chemistry/libs/*.so* src-tauri/lib/linux-x86_64/

  # Never ship the C++ runtime: use the target distro libstdc++ instead
  # (newer and backward compatible).
  rm -f src-tauri/lib/linux-x86_64/libstdc++.so* \
        src-tauri/lib/linux-x86_64/libgcc_s.so*

  cargo build --release -p indigo-server --bin indigo-server --bin imago-worker
  cp target/release/indigo-server target/release/indigo-server-x86_64-unknown-linux-gnu
  cp target/release/imago-worker target/release/imago-worker-x86_64-unknown-linux-gnu

  pnpm install --frozen-lockfile --prefer-offline
  # --no-bundle: appimage-builder owns the AppDir, not Tauri/linuxdeploy.
  NO_STRIP=1 pnpm tauri build --no-bundle

  rm -rf /tmp/ChemistryDraw.AppDir /tmp/appimage-build
  mkdir -p /tmp/appimage-build build/packages

  # Seed the pinned statically linked AppImage/type2-runtime. appimage-builder
  # resolves its carrier to <build-dir>/prime/runtime-x86_64 and only downloads
  # the deprecated dynamic one, which dlopen()s libfuse.so.2, when the file is
  # absent; pre-placing it keeps the AppImage free of a host libfuse2
  # dependency. Pinned by release tag and SHA-256 (never "continuous").
  RUNTIME_URL="https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64"
  RUNTIME_SHA256="2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d"
  mkdir -p /tmp/appimage-build/prime
  curl -fsSL -o /tmp/appimage-build/prime/runtime-x86_64 "$RUNTIME_URL"
  echo "$RUNTIME_SHA256  /tmp/appimage-build/prime/runtime-x86_64" | sha256sum -c -
  chmod +x /tmp/appimage-build/prime/runtime-x86_64

  # appimage-builder hardcodes mksquashfs "-comp xz", but the static
  # type2-runtime (squashfuse on musl) only reads zlib/zstd payloads. Shadow
  # mksquashfs with a wrapper that rewrites the compression flag; /usr/local/bin
  # precedes /usr/bin in PATH, so appimage-builder picks this one up.
  cat > /usr/local/bin/mksquashfs <<"SH"
#!/bin/bash
args=()
while [ "$#" -gt 0 ]; do
  if [ "$1" = "-comp" ] && [ "$2" = "xz" ]; then
    args+=("-comp" "zstd")
    shift 2
    continue
  fi
  args+=("$1")
  shift
done
exec /usr/bin/mksquashfs "${args[@]}"
SH
  chmod +x /usr/local/bin/mksquashfs

  appimage-builder \
    --recipe scripts/appimage/AppImageBuilder.yml \
    --appdir /tmp/ChemistryDraw.AppDir \
    --build-dir /tmp/appimage-build

  # The libs above were copied into the bind-mounted source tree; keep only the
  # tracked ones so the host checkout stays clean.
  find src-tauri/lib/linux-x86_64 -maxdepth 1 \( -type f -o -type l \) \
    ! -name "libimago.so" ! -name "libindigo.so" ! -name "libindigo-renderer.so" \
    -delete
'

echo "==> Done."
mkdir -p build/packages
ls -lh build/packages/*.AppImage 2>/dev/null || true
