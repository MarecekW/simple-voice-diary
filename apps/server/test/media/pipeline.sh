#!/bin/sh
# Verifies the ffmpeg behaviour the media job relies on, against whatever
# ffmpeg is on PATH. Run inside the server image by `npm run check:image`.
# Generates its own fixtures; exits non-zero on the first failed expectation.
set -eu
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT; cd "$T"
fail() { echo "FAIL: $1"; exit 1; }
decoded_ms() { ffmpeg -v error -i "$1" -f s16le -ac 1 -ar 48000 - 2>dec.err | wc -c | awk '{printf "%d", $1/2/48000*1000}'; }
between() { [ "$1" -ge "$2" ] && [ "$1" -le "$3" ]; }

ffmpeg -version | head -1
ffmpeg -v error -f lavfi -i "sine=frequency=220:duration=30,volume=0.3" -ac 1 -ar 48000 -c:a aac -b:a 64k -f adts full.aac
SIZE=$(wc -c < full.aac)
head -c $((SIZE * 6 / 10 + 37)) full.aac > trunc.aac   # cut mid-frame at about 60 %

# Complete file: stream copy, faststart, exact decoded duration.
ffmpeg -v error -fflags +discardcorrupt -i full.aac -c:a copy -movflags +faststart -y full.m4a || fail "remux of complete file"
MS=$(decoded_ms full.m4a); [ ! -s dec.err ] || fail "complete file decodes with errors"
between "$MS" 29950 30100 || fail "complete file duration $MS ms"
FIRST=$(ffprobe -v trace full.m4a 2>&1 | grep -oE "type:'(moov|mdat)'" | head -1)
[ "$FIRST" = "type:'moov'" ] || fail "moov is not before mdat ($FIRST)"

# Truncated file: +discardcorrupt must drop the broken frame, leaving a clean file.
ffmpeg -v error -fflags +discardcorrupt -i trunc.aac -c:a copy -movflags +faststart -y trunc.m4a || fail "remux of truncated file"
MS=$(decoded_ms trunc.m4a); [ ! -s dec.err ] || fail "truncated file decodes with errors: $(head -1 dec.err)"
between "$MS" 17900 18150 || fail "truncated file duration $MS ms"

# Loudness: one integrated value, parseable.
LUFS=$(ffmpeg -nostats -i full.m4a -af ebur128=framelog=verbose -f null - 2>&1 | grep -E "^ +I:" | tail -1 | awk '{print $2}')
echo "$LUFS" | grep -qE '^-[0-9]+\.[0-9]$' || fail "loudness not parseable: '$LUFS'"

echo "media pipeline ok (loudness $LUFS LUFS)"
