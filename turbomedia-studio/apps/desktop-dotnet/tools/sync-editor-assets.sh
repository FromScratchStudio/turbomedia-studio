#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
SRC_DIR="$ROOT_DIR/apps/editor/dist"
DST_DIR="$ROOT_DIR/apps/desktop-dotnet/wwwroot/editor"

if [[ ! -f "$SRC_DIR/index.html" ]]; then
  echo "Source introuvable: $SRC_DIR/index.html"
  echo "Exécutez d'abord: npm run build"
  exit 1
fi

mkdir -p "$DST_DIR"
rsync -a --delete "$SRC_DIR"/ "$DST_DIR"/
echo "Assets synchronisés vers $DST_DIR"
