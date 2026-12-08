'use strict';
// Pokémon Showdown settings for the Render server. Everything not set here comes from
// the stock config-example.js of the pinned server version.
const fs = require('fs');
const path = require('path');

Object.assign(exports, require('./config-example.js'));

exports.port = Number(process.env.PORT) || 8000;
exports.bindaddress = '0.0.0.0';

// Render's free plan has 512 MB of memory: run everything in the one process.
exports.subprocesses = 0;

// Render and the Director relay sit in front: trust X-Forwarded-For from them
// so per-user throttles see real addresses, not the relay's.
exports.proxyip = ['0.0.0.0/0'];

// Names are signed by the Director relay (director/relay.mjs answers getassertion),
// not by play.pokemonshowdown.com. This is the matching public key.
exports.loginserverkeyalgo = 'RSA-SHA256';
exports.loginserverpublickeyid = 1;
exports.loginserverpublickey = fs.readFileSync(path.join(__dirname, 'login-public.pem'), 'utf8');

// No admin console socket on a host we cannot log in to.
exports.repl = false;
