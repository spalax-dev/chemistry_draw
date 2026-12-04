FROM debian:12-slim

ARG DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y \
    build-essential cmake git curl patchelf pkg-config \
    zlib1g-dev libcairo2-dev libpng-dev libfontconfig1-dev \
    libopencv-dev libboost-dev libboost-filesystem-dev \
    libboost-thread-dev libboost-program-options-dev \
    libfreetype-dev libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev \
    librsvg2-dev libssl-dev fuse3 libfuse2 \
    rpm mold clang xdg-utils python3 \
    && rm -rf /var/lib/apt/lists/*

COPY scripts/build-libs.sh /tmp/build-libs.sh
RUN bash /tmp/build-libs.sh && \
    mkdir -p /opt/chemistry/libs && \
    cp -a build/libs/out/* /opt/chemistry/libs/ && \
    rm -rf build /tmp/indigo /tmp/imago /tmp/build-libs.sh

RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y \
    --default-toolchain stable --profile minimal
ENV PATH="/root/.cargo/bin:${PATH}"
ENV RUSTFLAGS="-C link-arg=-fuse-ld=mold"
ENV CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_LINKER=clang

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0

RUN curl -fsSL https://deb.nodesource.com/setup_24.x | bash - && \
    apt-get install -y nodejs && \
    corepack enable && \
    corepack prepare pnpm@12.21.0 --activate && \
    rm -rf /var/lib/apt/lists/*

# rpmbuild needs `cpio` to build the payload and `zstd` for compression.
# Kept as a separate layer so the heavy build/libs layer above stays cached.
RUN apt-get update && \
    apt-get install -y --no-install-recommends cpio zstd && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

# AppImage packaging with appimage-builder. Unlike linuxdeploy (which copies the
# host's full ELF closure) appimage-builder assembles the AppDir from the Debian
# 12 base itself, so the whole GTK/WebKit stack is bundled from one glibc floor
# instead of mixing the build distro with host libraries.
#
# appimage-builder is a Python tool and Debian 12 marks the system Python as
# externally managed, so it lives in its own venv. It drives appimagetool and
# needs fakeroot/dpkg-dev to download and unpack the apt closure at build time.
RUN apt-get update && \
    apt-get install -y --no-install-recommends \
      squashfs-tools file desktop-file-utils \
      fakeroot dpkg-dev python3-venv zsync && \
    python3 -m venv /opt/appimage-builder && \
    /opt/appimage-builder/bin/pip install --no-cache-dir 'appimage-builder==1.1.0' && \
    ln -sf /opt/appimage-builder/bin/appimage-builder /usr/local/bin/appimage-builder && \
    curl -fsSL -o /tmp/appimagetool \
      https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage && \
    chmod +x /tmp/appimagetool && \
    cd /opt && /tmp/appimagetool --appimage-extract >/dev/null && \
    mv squashfs-root appimagetool && rm -f /tmp/appimagetool && \
    ln -sf /opt/appimagetool/AppRun /usr/local/bin/appimagetool && \
    rm -rf /var/lib/apt/lists/*
ENV APPIMAGETOOL=/opt/appimagetool/AppRun
