#!/bin/zsh
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: make-loop.sh <input> <output-dir> [options]

Normalize a video and bake a seamless head/tail crossfade loop into it.

Options:
  --fade <seconds>     Crossfade length (default: 0.7)
  --fps <n>            Output frame rate (default: 30)
  --crf <n>            x264 CRF (default: 18)
  --width <px>         Output width (default: 1920)
  --height <px>        Output height (default: 1080)
  --preview-at <sec>   Frame time for preview.webp (default: 2)
  --force              Overwrite an existing video.mp4
  -h, --help           Show this help
EOF
}

die() {
  print -u2 "make-loop: $*"
  exit 1
}

INPUT=""
OUTDIR=""
FADE="0.7"
FPS="30"
CRF="18"
WIDTH="1920"
HEIGHT="1080"
PREVIEW_AT="2"
FORCE=0

while (( $# > 0 )); do
  case "$1" in
    --fade)
      [[ $# -ge 2 ]] || die "--fade needs a value"
      FADE="$2"
      shift 2
      ;;
    --fps)
      [[ $# -ge 2 ]] || die "--fps needs a value"
      FPS="$2"
      shift 2
      ;;
    --crf)
      [[ $# -ge 2 ]] || die "--crf needs a value"
      CRF="$2"
      shift 2
      ;;
    --width)
      [[ $# -ge 2 ]] || die "--width needs a value"
      WIDTH="$2"
      shift 2
      ;;
    --height)
      [[ $# -ge 2 ]] || die "--height needs a value"
      HEIGHT="$2"
      shift 2
      ;;
    --preview-at)
      [[ $# -ge 2 ]] || die "--preview-at needs a value"
      PREVIEW_AT="$2"
      shift 2
      ;;
    --force)
      FORCE=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      die "unknown option: $1"
      ;;
    *)
      if [[ -z "$INPUT" ]]; then
        INPUT="$1"
      elif [[ -z "$OUTDIR" ]]; then
        OUTDIR="$1"
      else
        die "unexpected argument: $1"
      fi
      shift
      ;;
  esac
done

[[ -n "$INPUT" && -n "$OUTDIR" ]] || {
  usage
  exit 1
}
[[ -f "$INPUT" ]] || die "input not found: $INPUT"
command -v ffmpeg >/dev/null 2>&1 || die "ffmpeg not found"
command -v ffprobe >/dev/null 2>&1 || die "ffprobe not found"

mkdir -p "$OUTDIR"
if [[ -f "$OUTDIR/video.mp4" && "$FORCE" -ne 1 ]]; then
  die "$OUTDIR/video.mp4 exists; pass --force to overwrite"
fi

D=$(ffprobe -v error -show_entries format=duration -of default=nw=1:nk=1 "$INPUT")
[[ -n "$D" ]] || die "could not read duration from $INPUT"
D=$(awk -v d="$D" 'BEGIN { printf "%.3f", d }')
F="$FADE"
L=$(awk -v d="$D" -v f="$F" 'BEGIN { printf "%.3f", d - f }')

awk -v f="$F" 'BEGIN { exit !(f > 0) }' || die "fade must be > 0"
awk -v d="$D" -v f="$F" 'BEGIN { exit !(d > 2 * f + 0.5) }' ||
  die "source too short for fade ${F}s (duration ${D}s)"

PREVIEW_AT=$(awk -v p="$PREVIEW_AT" -v l="$L" 'BEGIN {
  if (p >= l) p = l / 2
  if (p < 0) p = 0
  printf "%.3f", p
}')

TMP=$(mktemp -d "${TMPDIR:-/tmp}/codex-skin-loop.XXXXXX")
trap 'rm -rf "$TMP"' EXIT

FILTER="[0:v]fps=${FPS},scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=increase,crop=${WIDTH}:${HEIGHT},split=3[v1][v2][v3];[v1]trim=start=${L}:end=${D},setpts=PTS-STARTPTS[tail];[v2]trim=start=0:end=${F},setpts=PTS-STARTPTS[head];[v3]trim=start=${F}:end=${L},setpts=PTS-STARTPTS[rest];[tail][head]blend=all_expr='A*(1-T/${F})+B*(T/${F})'[mix];[mix][rest]concat=n=2:v=1:a=0[v]"

print "source ${D}s -> loop ${L}s (fade ${F}s, ${FPS}fps, ${WIDTH}x${HEIGHT})"
ffmpeg -hide_banner -loglevel error -y -i "$INPUT" \
  -filter_complex "$FILTER" -map "[v]" -an \
  -c:v libx264 -preset medium -crf "$CRF" -pix_fmt yuv420p -movflags +faststart \
  "$TMP/video.mp4"

ffmpeg -hide_banner -loglevel error -y -ss "$PREVIEW_AT" -i "$TMP/video.mp4" \
  -frames:v 1 -vf "scale=1280:-2" -c:v libwebp -quality 82 "$TMP/preview.webp"

mv "$TMP/video.mp4" "$OUTDIR/video.mp4"
mv "$TMP/preview.webp" "$OUTDIR/preview.webp"

SIZE=$(wc -c < "$OUTDIR/video.mp4" | tr -d ' ')
SIZE_MB=$(awk -v s="$SIZE" 'BEGIN { printf "%.2f", s / 1048576 }')

cat > "$OUTDIR/meta.json" <<EOF
{
  "sourceDuration": $D,
  "outputDuration": $L,
  "fade": $F,
  "fps": $FPS,
  "width": $WIDTH,
  "height": $HEIGHT,
  "crf": $CRF,
  "previewAt": $PREVIEW_AT,
  "bytes": $SIZE
}
EOF

ffmpeg -hide_banner -loglevel error -y -i "$OUTDIR/video.mp4" \
  -vf "select=eq(n\,0)" -frames:v 1 "$TMP/first.png"
ffmpeg -hide_banner -loglevel error -y -sseof -0.05 -i "$OUTDIR/video.mp4" \
  -frames:v 1 "$TMP/last.png"
ffmpeg -hide_banner -i "$TMP/first.png" -i "$TMP/last.png" -lavfi psnr -f null - \
  >"$TMP/psnr.log" 2>&1 || true
PSNR=$(sed -n 's/.*average:\([^ ]*\).*/\1/p' "$TMP/psnr.log" | tail -1)

print "wrote ${OUTDIR}/video.mp4 (${SIZE_MB} MiB) and ${OUTDIR}/preview.webp"
if [[ -n "$PSNR" ]]; then
  print "seam PSNR: ${PSNR} dB"
  awk -v p="$PSNR" 'BEGIN { if (p != "inf" && p + 0 < 28) exit 1 }' ||
    print -u2 "warning: low seam PSNR; inspect the loop or reduce --fade"
fi
