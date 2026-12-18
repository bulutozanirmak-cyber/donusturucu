#!/usr/bin/env bash
# Eklentiyi gerçek Chromium'da sahte Legalbank / HukukTürk / Apps Script sunucusuna karşı sınar.
# Gerekenler: python3 (Pillow, pymupdf), node + playwright (chromium), openssl, tesseract gerekmez.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
EXT_SRC="$(cd "$HERE/../.." && pwd)"
FONT="$(cd "$EXT_SRC/.." && pwd)/fonts/Roboto-Regular.ttf"
WORK="$(mktemp -d)"
trap 'kill $SRV 2>/dev/null || true; rm -rf "$WORK"' EXIT
cd "$WORK"
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 2 -subj "/CN=test" \
  -addext "subjectAltName=DNS:www.legalbank.net,DNS:legalbooks.blob.core.windows.net,DNS:script.google.com,DNS:script.googleusercontent.com,DNS:www.hukukturk.com" 2>/dev/null
cp -r "$EXT_SRC" ext
rm -rf ext/tests
printf '{"appsScriptUrl":"https://script.google.com/macros/s/TEST/exec","token":"TTTTTTTTTTTTTTTTTTTT","gunlukSayfaSiniri":1000,"ocrIsciSayisi":2}' > ext/config.json
python3 "$HERE/server.py" "$FONT" > server.log 2>&1 &
SRV=$!
for i in $(seq 1 30); do grep -q ready server.log 2>/dev/null && break; sleep 0.5; done
node "$HERE/run.js" "$WORK/ext"
