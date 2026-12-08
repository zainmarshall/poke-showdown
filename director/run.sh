#!/bin/sh
# Director starts this. The relay has no dependencies; the client files are in /site/client.
CLIENT_DIR=/site/client LOGIN_KEY=/site/private/login-private.pem exec node /site/relay.mjs
