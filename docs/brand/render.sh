#!/bin/sh
# Regenerate the brand PNGs from docs/brand/src/*.html with headless Edge.
# Usage (Git Bash, any cwd): sh docs/brand/render.sh [all|icon|hero|how-it-works|feature-watch|...]
E="/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
R="$(cd "$(dirname "$0")/../.." && pwd -W)"
WHAT="${1:-all}"
shot() { # page size out scale
  "$E" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor="$4" \
    --default-background-color=00000000 --window-size="$2" --screenshot="$R/$3" \
    "file:///$R/docs/brand/src/$1" 2>/dev/null
}
if [ "$WHAT" = all ] || [ "$WHAT" = icon ]; then shot icon.html 256,256 docs/brand/icon-512.png 2; fi
for p in hero:1600,760 how-it-works:1600,520 feature-watch:1600,900 feature-tree:1600,900 feature-settings:1600,900 feature-sessions:1600,900; do
  n=${p%%:*}; s=${p#*:}
  if [ "$WHAT" = all ] || [ "$WHAT" = "$n" ]; then
    [ -f "$R/docs/brand/src/$n.html" ] && shot "$n.html" "$s" "docs/img/$n.png" 2
  fi
done
python "$(dirname "$0")/shrink.py" "$R"/docs/img/*.png
