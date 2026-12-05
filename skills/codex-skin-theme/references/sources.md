# Wallpaper Engine sources

## Local workshop folder

macOS path:

```text
~/Library/Application Support/Steam/steamapps/workshop/content/431960/<workshopId>/
```

Read `project.json` in that folder:

- `type: "video"` — use the file named by its `file` field. It may be 4K/60fps; transcode down to 1080p.
- `type: "scene"` — real-time renderer. `scene.pkg` contains assets, not a fixed video. Use the site preview or a screen recording; set `originalType` to `scene`. Do not claim it is the original full-length video.
- `type: "web"` — interactive page. Record it or use the site preview; set `originalType` to `web`.
- `type: "application"` — external application. Record it if a video is needed.

## Site preview

- `wallpaperengine.space` sits behind a Vercel security checkpoint, so plain
  `curl` often returns `429` or a checkpoint page. Open the page in a real
  browser (for example ego-browser) first.
- The page usually exposes the media directly. Read the `<video>` element's
  `src` or the JSON-LD `VideoObject.contentUrl`, which follow this pattern:

  ```text
  https://media.wallpaperengine.space/wallpapers/v1/<slug>.mp4
  https://media.wallpaperengine.space/posters/v1/<slug>.webp
  ```

  The workshop id is in the Steam link (`sharedfiles/filedetails/?id=...`) or
  the JSON-LD `potentialAction.target`. Download the `.mp4` directly with
  `curl`; no DevTools capture is needed for ordinary video wallpapers.
- If no direct media URL is available, use DevTools -> Network -> filter `Media`;
  start the preview and save the `.mp4` or `.m3u8`.
- `yt-dlp <page-url>` may work for direct media pages. If it fails, use the captured media URL with `curl` or `ffmpeg`.
- Site previews are often 1080p30 and about 10 seconds. For Scene wallpapers there is no longer fixed video; this is expected.

## Quality and format

- Prefer the highest-resolution source you have, then downscale to 1080p to keep playback power low.
- 4K/60 source: `make-loop.sh` scales to 1080p and 30fps by default.
- HDR/10-bit source: if ffmpeg fails with `yuv420p`, tonemap first with
  `zscale=t=linear:npl=100,tonemap=hable,zscale=t=bt709:m=bt709:r=tv,format=yuv420p`,
  or use an SDR source.
- Remove audio. The injected video is muted; audio only adds bytes.

## Attribution

Record `source` and `workshop` in `project.json`. Keep `originalType` accurate:
`scene`, `video`, `web`, or `application`.
