#!/usr/bin/env bash
set -euo pipefail

SRC="${1:-website/public/logo.svg}"
DST="${2:-website/public/logo.png}"
SIZE="${3:-128}"

if command -v rsvg-convert >/dev/null 2>&1; then
  rsvg-convert -w "$SIZE" -h "$SIZE" "$SRC" -o "$DST"
elif command -v inkscape >/dev/null 2>&1; then
  inkscape "$SRC" --export-type=png --export-filename="$DST" -w "$SIZE" -h "$SIZE"
elif command -v magick >/dev/null 2>&1; then
  magick -background none "$SRC" -resize "${SIZE}x${SIZE}" "$DST"
else
  echo "Install rsvg-convert, inkscape, or imagemagick (magick) to convert $SRC -> $DST" >&2
  exit 1
fi

echo "Wrote $DST (${SIZE}x${SIZE})"
