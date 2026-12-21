#!/usr/bin/env bash
# Assemble and package the AppImage ourselves.
#
# Tauri delegates AppImage to linuxdeploy, which copies the whole ELF dependency
# closure (GTK, WebKit, Wayland, ~230 libraries). Mixing Debian's Wayland client
# with the host's libEGL makes WebKit fail with:
#
#     Could not create default EGL display: EGL_BAD_PARAMETER. Aborting...
#
# Tauri's AppImageConfig has no exclude list, so we build a minimal AppDir with
# only our binary, the sidecar and our own libraries. GTK/WebKit/EGL come from
# the host, exactly like the .deb and .rpm.
#
# Runs inside the builder container (needs $APPIMAGETOOL).
#
# Usage: bash scripts/make-appimage.sh [out-dir]
set -euo pipefail

OUT_DIR="${1:-build/packages}"
VERSION="${VERSION:-$(node -p "require('./src-tauri/tauri.conf.json').version")}"
APPDIR="${APPDIR:-/tmp/Zuro.AppDir}"
APPIMAGETOOL="${APPIMAGETOOL:-appimagetool}"

echo "==> Assembling AppDir for zuro $VERSION"

rm -rf "$APPDIR"
mkdir -p "$APPDIR/usr/bin" \
         "$APPDIR/usr/lib/Zuro/lib/linux-x86_64" \
         "$APPDIR/usr/share/applications" \
         "$APPDIR/usr/share/icons/hicolor/256x256/apps"

install -m755 target/release/zuro "$APPDIR/usr/bin/"
install -m755 target/release/indigo-server "$APPDIR/usr/bin/"

cp -a src-tauri/lib/linux-x86_64/. \
      "$APPDIR/usr/lib/Zuro/lib/linux-x86_64/"

ICON=src-tauri/icons/128x128@2x.png
install -m644 "$ICON" "$APPDIR/usr/share/icons/hicolor/256x256/apps/zuro.png"
install -m644 "$ICON" "$APPDIR/zuro.png"

cat > "$APPDIR/dev.spalax.zuro.desktop" <<'DESKTOP'
[Desktop Entry]
Type=Application
Name=Zuro
Comment=Zuro chemical structure editor — unofficial Ketcher wrapper
Exec=zuro
Icon=zuro
Categories=Education;Science;
Terminal=false
DESKTOP
install -m644 "$APPDIR/dev.spalax.zuro.desktop" \
          "$APPDIR/usr/share/applications/dev.spalax.zuro.desktop"

# The AppImage runtime sets $APPDIR/$APPIMAGE; Tauri derives the resource dir
# from it and the app sets LD_LIBRARY_PATH for the sidecar itself.
cat > "$APPDIR/AppRun" <<'APPRUN'
#!/bin/sh
HERE="$(dirname "$(readlink -f "$0")")"
exec "$HERE/usr/bin/zuro" "$@"
APPRUN
chmod +x "$APPDIR/AppRun"

mkdir -p "$OUT_DIR"
OUT="$OUT_DIR/zuro_${VERSION}_amd64.AppImage"
rm -f "$OUT"

echo "==> Running appimagetool"
ARCH=x86_64 "$APPIMAGETOOL" --no-appstream "$APPDIR" "$OUT"

ls -lh "$OUT"
