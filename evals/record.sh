#!/usr/bin/env bash
set -eu
# Only capture the private Xvfb server started by the runner.
ffmpeg -nostdin -loglevel error -f x11grab -framerate 5 -video_size 2560x1440 -i "$DISPLAY" \
  -vf scale=1280:720 -c:v libx264 -threads 2 -preset ultrafast -pix_fmt yuv420p "$AMP_EVAL_EVIDENCE/ui.mp4" &
rec=$!
trap 'kill -INT "$rec" 2>/dev/null || true; wait "$rec" || true' EXIT
"$@"
