#!/bin/sh
# Render build: fetch the pinned Pokémon Showdown server and build it.
set -eu
cd "$(dirname "$0")/.."
COMMIT=$(cat SERVER_COMMIT)
rm -rf ps
git init -q ps
git -C ps remote add origin https://github.com/smogon/pokemon-showdown.git
git -C ps fetch -q --depth 1 origin "$COMMIT"
git -C ps checkout -q FETCH_HEAD
cp render/config.js ps/config/config.js
cd ps
npm ci --omit=dev --no-audit --no-fund
node build
