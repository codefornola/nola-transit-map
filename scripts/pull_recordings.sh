#!/usr/bin/env bash
# Copies finished hourly recordings (*.ndjson.gz) off the Fly volume into a
# local directory, checks each one, then deletes it from the volume.
#
# Usage: scripts/pull_recordings.sh <dest-dir>      (APP=nolatransit by default)
# Needs the fly CLI, logged in to the app's org.
set -euo pipefail

APP=${APP:-nolatransit}
REMOTE=/data/raw
DEST=${1:?usage: $0 <dest-dir>}

# -mmin +5 skips a file that was only just finished.
files=$(fly ssh console -a "$APP" -C "find $REMOTE -name '*.ndjson.gz' -mmin +5" | tr -d '\r')

for f in $files; do
  out="$DEST/${f#$REMOTE/}"
  mkdir -p "$(dirname "$out")"
  # A restart can finish the same hour twice; never overwrite what we have.
  [ -e "$out" ] && out="$out.$(date +%s)"
  fly ssh sftp get -a "$APP" "$f" "$out"
  gzip -t "$out"
  fly ssh console -a "$APP" -C "rm '$f'"
  echo "pulled $f"
done
