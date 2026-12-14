# Kaona's Linux build (scripts/release-linux.mjs): Ubuntu 22.04, so the
# .deb and the AppImage run on 22.04 and later (glibc 2.35).
FROM ubuntu:22.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential curl wget file ca-certificates git pkg-config \
      libwebkit2gtk-4.1-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev \
      libgtk-3-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev xdg-utils \
    && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs && rm -rf /var/lib/apt/lists/*
ENV RUSTUP_HOME=/usr/local/rustup CARGO_HOME=/usr/local/cargo PATH=/usr/local/cargo/bin:$PATH
# linuxdeploy (the AppImage bundler) is itself an AppImage, and a container has
# no FUSE to mount it: extracted and run instead.
ENV APPIMAGE_EXTRACT_AND_RUN=1
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable
WORKDIR /src
