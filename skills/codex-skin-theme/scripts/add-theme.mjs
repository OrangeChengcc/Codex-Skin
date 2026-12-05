#!/usr/bin/env node
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";

const execFileAsync = promisify(execFile);
const MAX_BYTES = 20 * 1024 * 1024;

const options = {
  dir: "",
  title: "",
  source: "",
  workshop: "",
  originalType: "",
  note: "",
  force: false,
  apply: false,
  api: "http://127.0.0.1:9342",
};

function usage() {
  console.log(`Usage: add-theme.mjs --dir themes/<id> --title "..." [options]

Options:
  --dir <path>              Theme directory (required)
  --title <text>            Display title (required)
  --source <url>            Source page or video URL
  --workshop <id>           Wallpaper Engine workshop id
  --original-type <type>    scene | video | web | application
  --note <text>             Metadata note
  --force                   Overwrite an existing project.json
  --apply                   Hot-apply the theme through the panel API
  --api <url>               Panel API base (default: http://127.0.0.1:9342)
  -h, --help                Show this help`);
}

function fail(message) {
  console.error(`add-theme: ${message}`);
  process.exit(1);
}

const args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  const value = () => {
    if (i + 1 >= args.length) fail(`${arg} needs a value`);
    i += 1;
    return args[i];
  };
  switch (arg) {
    case "--dir":
      options.dir = value();
      break;
    case "--title":
      options.title = value();
      break;
    case "--source":
      options.source = value();
      break;
    case "--workshop":
      options.workshop = value();
      break;
    case "--original-type":
      options.originalType = value();
      break;
    case "--note":
      options.note = value();
      break;
    case "--force":
      options.force = true;
      break;
    case "--apply":
      options.apply = true;
      break;
    case "--api":
      options.api = value();
      break;
    case "-h":
    case "--help":
      usage();
      process.exit(0);
      break;
    default:
      fail(`unknown argument: ${arg}`);
  }
}

if (!options.dir || !options.title) {
  usage();
  fail("--dir and --title are required");
}

const dir = path.resolve(options.dir);
const videoPath = path.join(dir, "video.mp4");
const previewPath = path.join(dir, "preview.webp");
const projectPath = path.join(dir, "project.json");
const metaPath = path.join(dir, "meta.json");

await fs.access(videoPath).catch(() => fail(`video not found: ${videoPath}`));
await fs.access(previewPath).catch(() => fail(`preview not found: ${previewPath}`));

const { stdout } = await execFileAsync(
  "ffprobe",
  [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=codec_name,width,height,r_frame_rate,pix_fmt",
    "-show_entries",
    "format=duration,size",
    "-of",
    "json",
    videoPath,
  ],
  { maxBuffer: 4 * 1024 * 1024 },
);
const info = JSON.parse(stdout);
const stream = info.streams?.[0];
if (!stream) fail("no video stream found");

const duration = Number(info.format?.duration);
const bytes = Number(info.format?.size);
const [fpsNumerator, fpsDenominator] = String(stream.r_frame_rate ?? "0/1")
  .split("/")
  .map(Number);
const fps = fpsDenominator ? fpsNumerator / fpsDenominator : 0;

if (stream.codec_name !== "h264") {
  fail(`expected H.264, got ${stream.codec_name ?? "unknown"}`);
}
if (stream.pix_fmt !== "yuv420p") {
  console.warn(`warning: expected yuv420p, got ${stream.pix_fmt}`);
}
if (stream.width !== 1920 || stream.height !== 1080) {
  console.warn(`warning: expected 1920x1080, got ${stream.width}x${stream.height}`);
}
if (fps < 23.9 || fps > 30.1) {
  console.warn(`warning: expected 24-30fps, got ${fps.toFixed(2)}fps`);
}
if (!Number.isFinite(duration) || duration < 2) {
  fail(`video duration is too short: ${duration}`);
}
if (bytes > MAX_BYTES) {
  fail(`video is ${(bytes / 1024 / 1024).toFixed(2)} MiB; injector limit is 20 MiB`);
}

const audio = await execFileAsync(
  "ffprobe",
  ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", videoPath],
  { maxBuffer: 1024 * 1024 },
);
if (audio.stdout.trim()) fail("video has an audio stream; remove it before adding the theme");

let existing = null;
try {
  existing = JSON.parse(await fs.readFile(projectPath, "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") fail(`cannot read existing project.json: ${error.message}`);
}
if (existing && !options.force) {
  fail("project.json already exists; pass --force to overwrite");
}

let meta = {};
try {
  meta = JSON.parse(await fs.readFile(metaPath, "utf8"));
} catch {}

const id = path.basename(dir);
if (!/^[a-z0-9-]+$/.test(id)) {
  fail(`theme id must use lowercase letters, digits, and hyphens: ${id}`);
}
const fadeNote = Number.isFinite(Number(meta.fade)) ? `，首尾 ${meta.fade}s 交叉淡化` : "";
const project = {
  title: options.title,
  type: "video",
  file: "video.mp4",
  preview: "preview.webp",
  ...(options.originalType ? { originalType: options.originalType } : {}),
  resolution: `${stream.width}x${stream.height}`,
  ...(options.source ? { source: options.source } : {}),
  ...(options.workshop ? { workshop: String(options.workshop) } : {}),
  note:
    options.note ||
    `${stream.width}x${stream.height} / ${fps.toFixed(0)}fps / ${duration.toFixed(2)}s${fadeNote}`,
};

await fs.writeFile(projectPath, `${JSON.stringify(project, null, 2)}\n`);
console.log(`wrote ${projectPath}`);
console.log(`${stream.width}x${stream.height}, ${fps.toFixed(2)}fps, ${duration.toFixed(2)}s, ${(bytes / 1024 / 1024).toFixed(2)} MiB`);

if (options.apply) {
  try {
    const response = await fetch(`${options.api}/api/apply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ theme: id }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
    console.log(`applied theme ${id}`);
  } catch (error) {
    console.error(`warning: theme written but apply failed: ${error.message}`);
    process.exitCode = 1;
  }
}
