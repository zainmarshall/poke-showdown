#!/bin/sh
# Builds the Showdown client for poke.sites.tjhsst.edu and packs it as dist/poke-client.tar.gz.
# Usage: deploy/build-client.sh   (from anywhere; needs node >= 22.18, git, tar)
set -eu

HERE=$(cd "$(dirname "$0")" && pwd)
WORK=${WORK:-"$HERE/../build"}
CLIENT_COMMIT=$(cat "$HERE/CLIENT_COMMIT")
SERVER_COMMIT=$(cat "$HERE/SERVER_COMMIT")

mkdir -p "$WORK" "$HERE/dist"
cd "$WORK"

fetch() { # repo dir commit
	if [ ! -d "$2/.git" ]; then git init -q "$2"; git -C "$2" remote add origin "$1"; fi
	git -C "$2" fetch -q --depth 1 origin "$3"
	git -C "$2" checkout -q --force FETCH_HEAD
}
fetch https://github.com/smogon/pokemon-showdown-client.git client "$CLIENT_COMMIT"
fetch https://github.com/smogon/pokemon-showdown.git client/caches/pokemon-showdown "$SERVER_COMMIT"

cd client
node -e '
const fs = require("fs");
const routes = JSON.parse(fs.readFileSync("config/routes.json", "utf8"));
routes.client = "poke.sites.tjhsst.edu";
fs.writeFileSync("config/routes.json", JSON.stringify(routes, null, 4) + "\n");
'
cat config/config-example.js "$HERE/client-config-extra.js" > config/config.js
node build full --no-update

# Only what the browser needs: -h follows the config symlinks into real files
cd play.pokemonshowdown.com
find . -xtype l -delete  # config links to files this build does not make
tar -czhf "$HERE/dist/poke-client.tar.gz" \
	--exclude='./src' --exclude='*.map' --exclude='*.php' --exclude='./.htaccess' \
	--exclude='./caches/index-new.html' --exclude='./caches/pokemon-showdown' .
ls -lh "$HERE/dist/poke-client.tar.gz"
