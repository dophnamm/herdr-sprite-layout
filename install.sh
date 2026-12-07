#!/bin/sh
set -eu

SRC="$(cd "$(dirname "$0")" && pwd)"
DEST="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"

mkdir -p "$DEST/mods" "$DEST/layouts" "$DEST/themes"

for mod in "$SRC"/mods/*/; do
  name="$(basename "$mod")"
  rsync -a --delete --exclude gpui-kit.d.ts --exclude jsconfig.json --exclude .DS_Store "$mod" "$DEST/mods/$name/"
done

cp "$SRC"/layouts/*.json "$DEST/layouts/"
cp "$SRC"/themes/*.json "$DEST/themes/"
rsync -a --delete "$SRC/pixel-icons/" "$DEST/pixel-icons/"

python3 - "$SRC/programs.json" "$DEST/programs.json" <<'PY'
import json, os, sys
src, dest = sys.argv[1], sys.argv[2]
mine = json.load(open(src))["programs"]
theirs = json.load(open(dest)) if os.path.exists(dest) else {}
theirs.setdefault("programs", {}).update(mine)
tmp = dest + ".tmp"
with open(tmp, "w") as f:
    json.dump(theirs, f, indent=2)
    f.write("\n")
os.replace(tmp, dest)
PY

if command -v herdr-app >/dev/null 2>&1; then
  for mod in "$SRC"/mods/*/; do
    herdr-app check "$DEST/mods/$(basename "$mod")"
  done
fi

echo "Installed into $DEST. Switch with: herdr-app do layout.switch '{\"name\":\"main-sprites\"}'"
