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

# The sound of Kaolu Player's AppImage (tauri.player.linux.conf.json: bundleMediaFramework). An AppImage reads
# no GStreamer plugin of the system: those the pages need are copied into it from GSTREAMER_PLUGINS_DIR.
# Ubuntu's FFmpeg is a GPL build, which Kaolu Player does not ship: the same sources (Ubuntu's, with its fixes)
# are built here without their GPL parts, decoders only, then gst-libav on them (AAC, ALAC).
# scripts/linux/appimage-sound.sh checks the finished AppImage.
RUN sed -n 's/^deb /deb-src /p' /etc/apt/sources.list > /etc/apt/sources.list.d/kaona-src.list \
    && apt-get update && apt-get install -y --no-install-recommends \
      dpkg-dev nasm meson ninja-build patchelf \
      libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev \
      gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-alsa \
    && mkdir -p /tmp/kaona-sound && cd /tmp/kaona-sound && apt-get source ffmpeg gst-libav1.0 \
    && cd /tmp/kaona-sound/ffmpeg-*/ && ./configure --prefix=/opt/kaona-sound --enable-shared --disable-static \
      --disable-programs --disable-doc --disable-debug --disable-autodetect --disable-network --disable-avdevice \
      --disable-encoders --disable-muxers --disable-filters \
    && grep -q '^#define CONFIG_GPL 0$' config.h && grep -q '^#define CONFIG_NONFREE 0$' config.h \
    && make -j8 && make install && echo /opt/kaona-sound/lib > /etc/ld.so.conf.d/kaona-sound.conf && ldconfig
RUN cd /tmp/kaona-sound/gst-libav1.0-*/ \
    && PKG_CONFIG_PATH=/opt/kaona-sound/lib/pkgconfig meson build --prefix=/opt/kaona-sound --buildtype=release -Dtests=disabled -Ddoc=disabled \
      -Dc_args='-DFFMPEG_LIBDIR=\"/opt/kaona-sound/lib\"' \
    && ninja -C build install \
    && mkdir -p /opt/kaona-sound/plugins && cp "$(find /opt/kaona-sound/lib -name libgstlibav.so)" /opt/kaona-sound/plugins/ \
    && for p in alsa apetag app audioconvert audiofx audiomixer audioparsers audiorate audioresample autodetect avi \
      coreelements flac gio icydemux id3demux interleave isomp4 matroska mpg123 ogg opus pbtypes playback pulseaudio \
      rawparse replaygain subparse theora typefindfunctions videoconvert videofilter videorate videoscale volume \
      vorbis vpx wavpack wavparse; do \
        cp "/usr/lib/x86_64-linux-gnu/gstreamer-1.0/libgst$p.so" /opt/kaona-sound/plugins/ || exit 1; done \
    && { echo "FFmpeg (LGPL-2.1-or-later) and gst-libav (LGPL-2.0-or-later) in this AppImage, built from Ubuntu's sources:"; \
      for s in ffmpeg gst-libav1.0; do v="$(sed -n 's/^Version: //p' /tmp/kaona-sound/${s}_*.dsc | head -1)"; \
        echo "- $s $v: https://launchpad.net/ubuntu/+source/$s/$v"; done; \
      echo "FFmpeg's configuration: $(sed -n 's/^#define FFMPEG_CONFIGURATION //p' /tmp/kaona-sound/ffmpeg-*/config.h)"; \
      echo "Build script: scripts/linux/Dockerfile in Kaolu Player's sources."; } > /opt/kaona-sound/SOURCE.txt \
    && cat /opt/kaona-sound/SOURCE.txt && rm -rf /tmp/kaona-sound /var/lib/apt/lists/*
ENV GSTREAMER_PLUGINS_DIR=/opt/kaona-sound/plugins
