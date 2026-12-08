#!/bin/sh
# Packs what the Director site needs into dist/poke-director.tar.gz:
# relay.mjs, run.sh and client/ (from dist/poke-client.tar.gz, made by build-client.sh).
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
mkdir "$STAGE/client"
tar -xzf "$HERE/dist/poke-client.tar.gz" -C "$STAGE/client"
cp "$HERE/director/relay.mjs" "$HERE/director/run.sh" "$STAGE/"
chmod +x "$STAGE/run.sh"
tar -czf "$HERE/dist/poke-director.tar.gz" -C "$STAGE" .
ls -lh "$HERE/dist/poke-director.tar.gz"
