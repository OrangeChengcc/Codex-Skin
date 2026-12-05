---
name: codex-skin-theme
description: Add a Wallpaper Engine wallpaper or local video to Codex-Skin as a seamless looping video theme. Use when creating or updating a theme under themes/ in this repository; not for general video editing or other theme libraries.
---

# Codex Skin Theme

Turn a source video into a self-contained Codex-Skin video theme.

## Outcome

```text
themes/<id>/
  video.mp4      # 1920x1080 H.264, yuv420p, no audio, faststart, seamless loop
  preview.webp   # poster and panel preview
  project.json   # metadata read by panel-server.mjs
  raw.mp4        # optional source; keep out of git
  meta.json      # intermediate fade/size info; gitignored
```

## Assumptions

- Run from the Codex-Skin repo root (it contains `injector.mjs` and `themes/`).
- `ffmpeg`, `ffprobe`, and Node are installed.
- Theme id uses lowercase letters, digits, and hyphens.

## Workflow

### 1. Pick the source

- Prefer a local Wallpaper Engine `video` wallpaper and use its original video file.
- `scene` and `web` wallpapers have no fixed full-length video. Use a preview capture or recording, and record the real type in `originalType`.
- Save the source as `themes/<id>/raw.mp4`; never overwrite the processed `video.mp4` with it.
- Read [references/sources.md](references/sources.md) for local WE paths, site capture, and 4K/HDR notes.

### 2. Bake the loop

```sh
skills/codex-skin-theme/scripts/make-loop.sh \
  themes/<id>/raw.mp4 themes/<id> --fade 0.7 --fps 30 --crf 18
```

The script normalizes resolution and frame rate, removes audio, applies the project's crossfade recipe (`D -> D - fade`), writes `preview.webp` and `meta.json`, and warns when the seam PSNR is low.

- Fast motion: `--fade 0.4` to `0.5` to reduce ghosting.
- Slow scenes: `--fade 0.8` to `1.0`.
- Battery-sensitive: `--fps 24 --crf 20`, then verify the motion still looks smooth.
- Existing `video.mp4`: pass `--force` only after the user confirms.

### 3. Write metadata

```sh
skills/codex-skin-theme/scripts/add-theme.mjs \
  --dir themes/<id> --title "..." --source "..." \
  [--workshop 123456789] [--original-type scene] [--note "..."]
```

It validates the video, refuses to overwrite an existing `project.json` without `--force`, and writes the metadata in the format the panel expects.

Add `--apply` only when the user wants to switch to the new theme now. It uses the local panel API and does not edit `config.json` directly.

### 4. Validate

- The script checks H.264, yuv420p, no audio, size under 20 MiB, and a present preview.
- Play the loop three times and watch the seam; the crossfade should hide the cut.
- If applied, run `node injector.mjs --probe` and confirm `video.frames` increases.
- The panel scans `themes/*/project.json`; no restart is needed.

## Guardrails

- Do not overwrite an existing theme without explicit confirmation.
- Do not commit `raw.mp4` or large intermediates; `themes/*/raw.mp4` and
  `themes/*/meta.json` are already gitignored. Ask before `git add` of binaries.
- Do not label a Scene/Web preview capture as the original full-length wallpaper.
- Keep the source URL and workshop id in `project.json`.
- Wallpaper Engine assets are for local personal use; do not redistribute them.
