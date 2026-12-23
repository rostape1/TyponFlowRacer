#!/bin/bash
# Gets an Apple silicon Mac ready to turn a picture into a 3D prop: finds ComfyUI, checks it, and, only after a yes,
# downloads the Hunyuan3D 2.1 model into it. Safe to run again: what is already there is checked and left alone.
#
#   tools/asset-gen/setup_mac.sh             # ComfyUI in ~/ComfyUI
#   tools/asset-gen/setup_mac.sh --check     # look only: never downloads or copies
#   COMFYUI_DIR=/path/to/ComfyUI tools/asset-gen/setup_mac.sh
#
# It does not install or update ComfyUI, Python or Blender; it says what to do when one is missing.
# Written for the bash 3.2 that macOS ships.
set -euo pipefail

MODEL=hunyuan_3d_v2.1.safetensors
PAGE=https://huggingface.co/Comfy-Org/Hunyuan-3D-2.1
# One exact version of the file, so what is checked is what was looked at (Dec 2026)
REVISION=d28dcff0eb85a3740955e24cb1d53def66591278
BYTES=7365943290
SHA256=5f21e98a6cb99b13b5e224abaee33929570fff7af2b6a0060001559a04ba9d72
URL=$PAGE/resolve/$REVISION/$MODEL
LICENSE_URL=https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1/blob/main/LICENSE

HERE=$(cd "$(dirname "$0")" && pwd -P)
REPO=$(cd "$HERE/../.." && pwd -P)
COMFY=${COMFYUI_DIR:-$HOME/ComfyUI}
CHECK_ONLY=no

ok()   { printf '  ok    %s\n' "$*"; }
note() { printf '  note  %s\n' "$*"; }
stop() { printf '\nSTOP: %s\n' "$*" >&2; exit 1; }
size_of() { wc -c < "$1" | tr -d ' '; }
gb() { awk -v b="$1" 'BEGIN { printf "%.2f GB", b / 1e9 }'; }

case "${1:-}" in
  '') ;;
  --check) CHECK_ONLY=yes ;;
  *) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac

echo "This Mac"
[ "$(uname -s)" = Darwin ] || stop "this script is for macOS."
# uname -m says x86_64 in a Rosetta terminal, so ask the hardware
[ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ] || stop "this needs an Apple silicon Mac (M1 or later)."
ok "$(sysctl -n machdep.cpu.brand_string), macOS $(sw_vers -productVersion)"
MEM=$(( $(sysctl -n hw.memsize) / 1073741824 ))
if   [ "$MEM" -ge 24 ]; then ok "$MEM GB memory"
elif [ "$MEM" -ge 16 ]; then note "$MEM GB memory: tight. Close other apps; if it swaps, lower octree_resolution to 192."
else note "$MEM GB memory: probably too little. The model alone takes about 10 GB while it works."
fi

echo "ComfyUI"
[ -d "$COMFY" ] || stop "no ComfyUI in $COMFY.
If it is somewhere else, run this again with COMFYUI_DIR=/its/folder in front.
If you have none yet: https://docs.comfy.org/installation/manual_install (macOS tab), then run this again."
COMFY=$(cd "$COMFY" && pwd -P)
case "$COMFY/" in "$REPO"/*) stop "$COMFY is inside this repo. Keep ComfyUI and its models outside it." ;; esac
[ -f "$COMFY/main.py" ] || stop "$COMFY is not a ComfyUI program folder (no main.py).
With the Comfy Desktop app the program is usually in a folder under ~/ComfyUI-Installs: run this again with
COMFYUI_DIR=that folder in front."
VERSION=$(sed -n 's/^__version__ = "\(.*\)"/\1/p' "$COMFY/comfyui_version.py" 2>/dev/null || true)
ok "$COMFY, version ${VERSION:-unknown}"
for n in ImageOnlyCheckpointLoader ImageCropToMask InvertMask Hunyuan3Dv2Conditioning VAEDecodeHunyuan3D VoxelToMesh SaveGLB; do
  grep -rqs --include='*.py' "\"$n\"" "$COMFY/comfy_extras" "$COMFY/nodes.py" ||
    stop "this ComfyUI has no \"$n\" step, which the workflow uses: it is too old. Update ComfyUI, then run this again."
done
ok "has every step the workflow uses"
PY=
for p in "$COMFY/.venv/bin/python" "$COMFY/venv/bin/python"; do [ -x "$p" ] && { PY=$p; break; }; done
if [ -z "$PY" ]; then
  note "no .venv or venv in it, so its PyTorch was not checked."
elif "$PY" -c 'import sys, torch; sys.exit(0 if torch.backends.mps.is_available() else 1)' >/dev/null 2>&1; then
  ok "its PyTorch can use the Mac's graphics chip"
else
  note "its PyTorch cannot use the graphics chip (or is not installed). Generating would be very slow or fail:
        https://docs.comfy.org/installation/manual_install (macOS tab)"
fi

echo "Blender"
BLENDER=$(command -v blender || true)
[ -n "$BLENDER" ] || BLENDER=/Applications/Blender.app/Contents/MacOS/Blender
if [ -x "$BLENDER" ]; then
  ok "$("$BLENDER" --version 2>/dev/null | head -n 1) ($BLENDER)"
  note "the script was tested with Blender 5.3."
else
  note "not found. Install it from https://www.blender.org/download/ before the last step."
fi

echo "Model"
DIR=$COMFY/models/checkpoints
FILE=$DIR/$MODEL
PART=$FILE.part

verify() {   # verify FILE: its size and fingerprint are the published ones
  [ "$(size_of "$1")" = "$BYTES" ] && [ "$(shasum -a 256 "$1" | cut -d ' ' -f 1)" = "$SHA256" ]
}

if [ -e "$FILE" ]; then
  echo "        checking the file that is already there (a few seconds)..."
  verify "$FILE" || stop "$FILE is there, but it is not the published file (damaged, or another version).
Move it away or delete it, then run this again. This script never deletes it for you."
  ok "already downloaded and correct: $FILE"
else
  HAVE=0
  [ -f "$PART" ] && HAVE=$(size_of "$PART")
  cat <<EOF
  Hunyuan3D 2.1, shape only, packed by ComfyUI's makers
    from     $PAGE
    file     $URL
    size     $(gb $BYTES)$([ "$HAVE" -gt 0 ] && echo ", $(gb "$HAVE") of it already here")
    to       $FILE
    licence  Tencent Hunyuan 3D 2.1 Community License
             $LICENSE_URL
             It does NOT apply in the European Union, the United Kingdom or South Korea: neither the model nor
             anything made with it may be used or distributed there. Downloading means you accept it.
EOF
  if [ "$CHECK_ONLY" = yes ]; then
    note "--check: nothing downloaded."
  else
    FREE=$(( $(df -Pk "$COMFY" | awk 'NR == 2 { print $4 }') * 1024 ))
    [ "$FREE" -gt $(( BYTES - HAVE + 2000000000 )) ] || stop "only $(gb "$FREE") free on that disk."
    [ -t 0 ] || stop "nobody to ask (no keyboard), so nothing was downloaded."
    printf '\nDownload it now? Type yes: '
    read -r ANSWER || ANSWER=
    [ "$ANSWER" = yes ] || stop "nothing downloaded."
    mkdir -p "$DIR"
    # A stopped download carries on from the .part file; only a checked file gets the real name.
    if [ "$HAVE" -lt "$BYTES" ]; then
      curl -fL --retry 3 -C - -o "$PART" "$URL" ||
        stop "the download stopped. Run this again: it carries on where it was."
    fi
    echo "        checking it..."
    verify "$PART" || stop "the download is not the published file. Delete this file, then run this again:
$PART"
    mv "$PART" "$FILE"
    ok "downloaded: $FILE"
  fi
fi

copy_in() {   # copy_in FROM TO WHAT: put one of our files into ComfyUI, never overwriting a changed copy
  if [ -f "$2" ] && cmp -s "$1" "$2"; then ok "already in ComfyUI: $3"
  elif [ -f "$2" ]; then note "ComfyUI's copy of $3 differs from the repo's (you may have changed it): left alone.
        Delete it and run this again to get the repo's: $2"
  elif [ "$CHECK_ONLY" = yes ]; then note "--check: $3 not copied into ComfyUI."
  else mkdir -p "$(dirname "$2")"; cp "$1" "$2"; ok "added to ComfyUI: $3"
  fi
}

echo "Workflow"
copy_in "$HERE/picture_to_glb.json" "$COMFY/user/default/workflows/typon_picture_to_glb.json" \
  "the workflow typon_picture_to_glb"

echo "Mac memory fix"
# Without it, Hunyuan3D 2.1 runs out of memory on the Mac around step 9 of 30 (P53): see the file's top comment.
copy_in "$HERE/typon_mac_moe_fix.py" "$COMFY/custom_nodes/typon_mac_moe_fix.py" "typon_mac_moe_fix (restart ComfyUI after)"

echo
if [ -f "$FILE" ]; then echo "Ready. Next: tools/asset-gen/README.md, \"Make a prop\"."
else echo "Not ready yet: the model is not downloaded. Run this without --check to get it."
fi
