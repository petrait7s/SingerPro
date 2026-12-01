# Build

Local: `pnpm install && pnpm tauri build --bundles nsis` on Windows produces `target/release/bundle/nsis/*.exe`.

CI: `.github/workflows/build-windows.yml` — Linux job (format, lint, typecheck, tests, clippy), then Windows job builds the NSIS installer, uploads it as the `singer-pro-windows-nsis` artifact, and attaches it to a GitHub Release on tags `v*`.

The installer is **unsigned**; Windows SmartScreen may warn. Code signing needs a purchased certificate (not configured). No secrets are committed or required.

## Linux AppImage

CI also builds `Singer Pro_<version>_amd64.AppImage` on Ubuntu 22.04 (artifact `singer-pro-linux-appimage`).
It bundles WebKitGTK, so it is about 80 MB. To run it:

```bash
chmod +x "Singer Pro_0.1.0_amd64.AppImage"
./"Singer Pro_0.1.0_amd64.AppImage"
```

If the system has no FUSE 2 (`libfuse2`), run it with `--appimage-extract-and-run`. Data is stored in
`~/.local/share/com.petra.singerpro/`. To build locally on Ubuntu, install `libwebkit2gtk-4.1-dev
libayatana-appindicator3-dev librsvg2-dev patchelf` and run `pnpm tauri build --bundles appimage`.
