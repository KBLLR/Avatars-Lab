#!/bin/zsh
set -euo pipefail

script_dir=${0:A:h}
house_root=${script_dir:h:h}
mkdir -p "$house_root/var/hg-out"
output=$(mktemp -d "$house_root/var/hg-out/batch-XXXXXX")
preferences=$(mktemp -d)
trap 'rmdir "$preferences" 2>/dev/null || true' EXIT
print -r -- "Private output: $output"

BLENDER_USER_CONFIG="$preferences" "${HG_BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}" \
  -b --factory-startup -noaudio --python-exit-code 1 \
  --python "$script_dir/hg_generate.py" -- "$@" --output "$output" 2>&1 | tee "$output/blender.log"
