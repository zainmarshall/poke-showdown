#!/bin/sh
# Render start: get the name-signing public key from the Director relay, then run Showdown.
set -eu
cd "$(dirname "$0")/../ps"
RELAY=${RELAY_URL:-https://poke.sites.tjhsst.edu}
for i in 1 2 3 4 5 6; do
	if curl -fsS "$RELAY/login-public.pem" -o config/login-public.pem.new && grep -q "BEGIN PUBLIC KEY" config/login-public.pem.new; then
		mv config/login-public.pem.new config/login-public.pem
		break
	fi
	echo "could not fetch $RELAY/login-public.pem (try $i)"; sleep 5
done
[ -f config/login-public.pem ] || { echo "no login key: is the Director site running?"; exit 1; }
exec node --max-old-space-size=400 pokemon-showdown start --skip-build "${PORT:-8000}"
