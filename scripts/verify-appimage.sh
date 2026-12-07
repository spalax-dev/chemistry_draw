#!/usr/bin/env bash
# Verify the self-contained Chemistry Draw AppImage.
#
# The AppImage must start without libwebkit2gtk on the host: it bundles the
# WebKitGTK 4.1 stack (library + helper processes) built on the Debian 12 base.
# This script proves the static half of that claim:
#
#   1. the embedded AppImage runtime is statically linked (no `INTERP` program
#      header), the pinned AppImage/type2-runtime from ADR 0004;
#   2. the AppDir does not bundle the Wayland client stack (the host provides
#      it; a bundled Debian 12 libwayland breaks EGL on newer hosts, ADR 0005);
#   3. every bundled native binary resolves its shared libraries inside the
#      AppDir (no `ldd` "not found"), with the AppDir library path;
#   4. the three WebKit helper processes exist and AppRun.env exports
#      WEBKIT_EXEC_PATH;
#   5. the highest GLIBC_ symbol version required by any bundled ELF does not
#      exceed the documented floor (2.36, the Debian 12 base);
#   6. it prints the artifact size.
#
# It does not start the app. The offline start is a separate check: see
# docs/harness/verification.md ("AppImage verification") for the Docker/firejail
# procedure.
#
# Usage:
#   scripts/verify-appimage.sh [artifact.AppImage|AppDir]
#
# With no argument, the newest build/packages/*.AppImage is used. A directory
# (an already extracted AppDir) is accepted to skip extraction.
#
# Environment:
#   GLIBC_FLOOR   override the documented floor (default 2.36).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
GLIBC_FLOOR="${GLIBC_FLOOR:-2.36}"

fail() {
  echo "verify-appimage: $*" >&2
  exit 1
}

usage() {
  sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//'
}

case "${1:-}" in
  -h | --help)
    usage
    exit 0
    ;;
esac

INPUT="${1:-}"
if [ -z "$INPUT" ]; then
  INPUT="$(ls -1t "$ROOT"/build/packages/*.AppImage 2>/dev/null | head -n1 || true)"
  [ -n "$INPUT" ] || fail "no build/packages/*.AppImage found; pass an artifact path"
fi
[ -e "$INPUT" ] || fail "artifact not found: $INPUT"

WORK_DIR=""
cleanup() {
  if [ -n "$WORK_DIR" ]; then
    rm -rf "$WORK_DIR"
  fi
}
trap cleanup EXIT

if [ -d "$INPUT" ]; then
  [ -x "$INPUT/AppRun" ] || fail "not an extracted AppDir (no AppRun): $INPUT"
  APPDIR="$(cd "$INPUT" && pwd)"
  ARTIFACT=""
else
  ARTIFACT="$(cd "$(dirname "$INPUT")" && pwd)/$(basename "$INPUT")"
  [ -x "$ARTIFACT" ] || fail "artifact is not executable: $ARTIFACT"
  WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/verify-appimage.XXXXXX")"
  echo "==> Extracting $(basename "$ARTIFACT")"
  (
    cd "$WORK_DIR"
    "$ARTIFACT" --appimage-extract >/dev/null
  )
  APPDIR="$WORK_DIR/squashfs-root"
  [ -x "$APPDIR/AppRun" ] || fail "extraction produced no squashfs-root/AppRun"
fi

echo "==> AppDir: $APPDIR"

# --- 1. Static runtime ---------------------------------------------------
# The runtime bundled into the artifact must be the musl static-PIE
# AppImage/type2-runtime pinned in ADR 0004. A dynamic executable carries an
# INTERP program header; the static runtime does not. Only artifacts have a
# runtime prefix, so skip this for an already-extracted AppDir.
failed=0
if [ -n "$ARTIFACT" ]; then
  echo "==> Checking the embedded AppImage runtime"
  if ! program_headers="$(readelf -l "$ARTIFACT" 2>/dev/null)"; then
    echo "  [FAIL] could not read the runtime program headers"
    failed=1
  elif printf '%s\n' "$program_headers" | grep -q 'INTERP'; then
    echo "  [FAIL] runtime is dynamically linked (needs libfuse2 on the host); rebuild with scripts/build-appimage.sh"
    failed=1
  else
    echo "  [ OK ] runtime is statically linked"
  fi
fi

# --- 2. Host Wayland client stack ----------------------------------------
# The Wayland client libraries must come from the host: Debian 12's 1.21 mixed
# with a newer host Mesa makes WebKit abort with EGL_BAD_PARAMETER (ADR 0005).
echo "==> Checking the AppDir does not bundle the Wayland client stack"
bundled_wayland="$(find "$APPDIR" -name 'libwayland-*.so*' -print)"
if [ -n "$bundled_wayland" ]; then
  echo "  [FAIL] the AppDir bundles the Wayland client stack; it must come from the host (ADR 0005)"
  printf '%s\n' "$bundled_wayland" | sed 's/^/         /'
  failed=1
else
  echo "  [ OK ] Wayland client stack left to the host"
fi

# The runtime library path is the one AppRun will export. Resolve $APPDIR in
# AppRun.env instead of guessing a fixed list, so the check matches runtime.
if [ -f "$APPDIR/AppRun.env" ]; then
  APP_LIB_PATH="$(sed -n 's/^APPDIR_LIBRARY_PATH=//p' "$APPDIR/AppRun.env" | head -n1)"
  APP_LIB_PATH="${APP_LIB_PATH//\$APPDIR/$APPDIR}"
else
  fail "AppRun.env is missing from the AppDir"
fi

# --- 3. ldd: no unresolved shared library --------------------------------
# usr/bin/chemistry-draw is the real Tauri ELF. The sidecars are ELF binaries
# behind small shell wrappers (usr/bin/indigo-server -> indigo-server.bin), so
# check the .bin files and the wrappers separately.
NATIVE_BINARIES=(
  "usr/bin/chemistry-draw"
  "usr/bin/indigo-server.bin"
  "usr/bin/imago-worker.bin"
  "usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/WebKitWebProcess"
  "usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/WebKitNetworkProcess"
  "usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/WebKitGPUProcess"
)
SIDECAR_WRAPPERS=(
  "usr/bin/indigo-server"
  "usr/bin/imago-worker"
)

echo "==> Checking shared-library resolution"
# The recipe deliberately leaves the GPU driver stack and the Wayland client
# libraries to the host (ADR 0004/0005): bundling Debian 12's stack breaks EGL
# on newer hosts. ldd on a clean CI runner therefore reports these as missing.
# Allow exactly that documented set; anything else is a real unresolved library.
HOST_PROVIDED_RE='^(libwayland-[^ ]*|libGL\.so[^ ]*|libEGL\.so[^ ]*|libGLESv2\.so[^ ]*|libGLX\.so[^ ]*|libGLdispatch\.so[^ ]*|libOpenGL\.so[^ ]*|libdrm\.so[^ ]*|libgbm\.so[^ ]*|libvulkan\.so[^ ]*)$'
for relative in "${NATIVE_BINARIES[@]}"; do
  path="$APPDIR/$relative"
  if [ ! -f "$path" ]; then
    echo "  [MISS] $relative"
    failed=1
    continue
  fi
  output="$(LD_LIBRARY_PATH="$APP_LIB_PATH" LC_ALL=C ldd "$path" 2>&1 || true)"
  if printf '%s\n' "$output" | grep -q 'not found'; then
    missing="$(printf '%s\n' "$output" | sed -n 's/^[[:space:]]*\([^ ]*\) => not found$/\1/p')"
    unknown="$(printf '%s\n' "$missing" | grep -vE "$HOST_PROVIDED_RE" || true)"
    if [ -z "$unknown" ]; then
      echo "  [ OK ] $relative (host-provided: $(printf '%s\n' "$missing" | paste -sd, -))"
    else
      echo "  [FAIL] $relative"
      printf '%s\n' "$unknown" | sed 's/^/         unresolved: /'
      failed=1
    fi
  elif printf '%s\n' "$output" | grep -qE 'not a dynamic executable|not a valid dynamic program'; then
    echo "  [FAIL] $relative (not an ELF binary)"
    failed=1
  else
    echo "  [ OK ] $relative"
  fi
done

for relative in "${SIDECAR_WRAPPERS[@]}"; do
  [ -x "$APPDIR/$relative" ] || {
    echo "  [FAIL] $relative wrapper is missing or not executable"
    failed=1
  }
done

# --- 4. WebKit helpers and WEBKIT_EXEC_PATH ------------------------------
echo "==> Checking WebKit helpers and AppRun.env"
WEBKIT_DIR="$APPDIR/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1"
for helper in WebKitWebProcess WebKitNetworkProcess WebKitGPUProcess; do
  if [ -x "$WEBKIT_DIR/$helper" ]; then
    echo "  [ OK ] $helper"
  else
    echo "  [FAIL] missing WebKit helper: $helper"
    failed=1
  fi
done
if grep -q '^WEBKIT_EXEC_PATH=' "$APPDIR/AppRun.env"; then
  echo "  [ OK ] WEBKIT_EXEC_PATH exported"
else
  echo "  [FAIL] AppRun.env has no WEBKIT_EXEC_PATH"
  failed=1
fi

# --- 5. GLIBC floor ------------------------------------------------------
# Scan every bundled ELF. readelf is parallelised over the AppDir; files that
# are not ELF simply produce no versions and are ignored.
echo "==> Scanning bundled ELF files for the highest GLIBC_ version"
max_glibc="$(
  find "$APPDIR" -type f -print0 |
    xargs -0 -r -n1 sh -c 'readelf --version-info "$1" 2>/dev/null || true' _ |
    grep -oE 'GLIBC_[0-9]+(\.[0-9]+)+' |
    sed 's/^GLIBC_//' |
    sort -V |
    tail -n1
)" || max_glibc=""
[ -n "$max_glibc" ] || fail "no GLIBC_ version found in any bundled ELF"
echo "  highest required: GLIBC_$max_glibc (documented floor $GLIBC_FLOOR)"
if [ "$(printf '%s\n%s\n' "$GLIBC_FLOOR" "$max_glibc" | sort -V | tail -n1)" != "$GLIBC_FLOOR" ]; then
  echo "  [FAIL] the AppImage needs a newer glibc than the documented floor" >&2
  failed=1
fi

# --- 6. Size -------------------------------------------------------------
if [ -n "$ARTIFACT" ]; then
  bytes="$(stat -c %s "$ARTIFACT")"
  human="$(numfmt --to=iec --suffix=B "$bytes" 2>/dev/null || printf '%sB' "$bytes")"
  echo "==> Artifact: $(basename "$ARTIFACT") — $bytes bytes ($human)"
else
  echo "==> Artifact size not reported for an extracted AppDir"
fi

if [ "$failed" -ne 0 ]; then
  echo "verify-appimage: FAILED" >&2
  exit 1
fi
echo "verify-appimage: OK"
