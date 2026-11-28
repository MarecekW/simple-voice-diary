# The Linux build of the desktop app's Rust workspace, for `scripts/check-desktop-linux.sh`:
# Debian's GStreamer (with FFmpeg's AAC encoder from gst-libav) and WebKitGTK, as the .deb
# depends on them. The same set as .github/actions/linux-desktop-deps installs on Ubuntu.
# The version rust-toolchain.toml pins: change both together.
FROM rust:1.100.0-slim-trixie
RUN apt-get update && apt-get install -y --no-install-recommends \
      pkg-config ffmpeg xvfb xauth \
      libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev \
      gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-libav \
      libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev \
      libasound2-dev libpulse-dev \
    && rm -rf /var/lib/apt/lists/*
RUN rustup component add clippy rustfmt
# The web view's playback self-test needs a display and a sound server with nowhere to play.
RUN apt-get update && apt-get install -y --no-install-recommends pulseaudio dbus-x11 \
    && rm -rf /var/lib/apt/lists/*
# The whole workspace's Windows code is type-checked here too. The GNU target, as MSVC's needs
# Microsoft's SDK; MinGW's compiler builds the bundled SQLite. The code is the same.
RUN apt-get update && apt-get install -y --no-install-recommends gcc-mingw-w64-x86-64 \
    && rm -rf /var/lib/apt/lists/*
RUN rustup target add x86_64-pc-windows-gnu
