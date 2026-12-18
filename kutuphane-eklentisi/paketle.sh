#!/usr/bin/env bash
# Eklentiyi tek bir zip olarak paketler (config.json varsa içine dahil edilir; o zip'i paylaşmayın).
set -euo pipefail
cd "$(dirname "$0")"
VER=$(python3 -c "import json;print(json.load(open('manifest.json'))['version'])")
mkdir -p ../dist
OUT="../dist/kutuphane-indirici-$VER.zip"
rm -f "$OUT"
zip -qr "$OUT" . -x 'tests/*' 'paketle.sh' 'apps-script/*' '*.DS_Store'
echo "$OUT"
