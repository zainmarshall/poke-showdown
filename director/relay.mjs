// Pokémon Showdown on poke.sites.tjhsst.edu. No dependencies: runs on Director's stock Node image.
//
//   /showdown/...          -> the Showdown server on Render (SockJS: HTTP and WebSocket)
//   /~~poke/action.php     -> answered here: signs guest names for the Showdown server
//   files in ./client      -> served from this site (the built Showdown client)
//   /sprites, /audio, ...  -> anything not in ./client is fetched from play.pokemonshowdown.com
//   room ids (/, /lobby)   -> the client page
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const CLIENT = path.resolve(process.env.CLIENT_DIR || path.join(HERE, 'client'));
const UPSTREAM = new URL(process.env.UPSTREAM || 'https://poke-showdown.onrender.com');
const ASSETS = new URL(process.env.ASSETS || 'https://play.pokemonshowdown.com');
const KEY_FILE = process.env.LOGIN_KEY || path.join(HERE, 'login-private.pem');
const SERVER_ID = 'poke';
const BUILD_HOST = 'poke.sites.tjhsst.edu';
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';

// The key that signs names. Made on first start and kept in this site's files; the
// Showdown server fetches the public half from /login-public.pem when it starts.
if (!fs.existsSync(KEY_FILE)) {
	const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
	fs.writeFileSync(KEY_FILE, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
	console.log(`made a new name-signing key in ${KEY_FILE}: restart the Render server so it picks it up`);
}
const loginKey = fs.readFileSync(KEY_FILE, 'utf8');
const loginPublicKey = crypto.createPublicKey(loginKey).export({ type: 'spki', format: 'pem' });

const portOf = (url) => Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
const agentFor = (url) => (url.protocol === 'https:' ? https : http);
const publicHost = (req) => String(req.headers['x-forwarded-host'] || req.headers.host || BUILD_HOST).split(',')[0].trim();
const clientIp = (req) =>
	String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';

function log(...args) {
	console.log(new Date().toISOString(), ...args);
}

// ---------------------------------------------------------------- Showdown server

function upstreamHeaders(req) {
	const headers = { ...req.headers, host: UPSTREAM.host };
	headers['x-forwarded-for'] = clientIp(req);
	delete headers['x-forwarded-host'];
	delete headers['x-forwarded-proto'];
	return headers;
}

// Render takes up to a minute to wake a sleeping free server, so wait for it.
const UPSTREAM_TIMEOUT = 90_000;

function proxyToServer(req, res) {
	const upstream = agentFor(UPSTREAM).request(
		{
			host: UPSTREAM.hostname,
			port: portOf(UPSTREAM),
			method: req.method,
			path: req.url,
			headers: upstreamHeaders(req),
			timeout: UPSTREAM_TIMEOUT,
		},
		(reply) => {
			res.writeHead(reply.statusCode ?? 502, reply.headers);
			reply.pipe(res);
		}
	);
	upstream.on('timeout', () => upstream.destroy(new Error('timeout')));
	upstream.on('error', (err) => {
		log('server unreachable:', err.message);
		if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
		res.end('The battle server could not be reached. It may be waking up: try again in a minute.');
	});
	req.pipe(upstream);
}

function proxySocket(req, socket, head) {
	const onConnect = () => {
		const lines = [`${req.method} ${req.url} HTTP/1.1`];
		for (const [name, value] of Object.entries(upstreamHeaders(req))) {
			for (const v of Array.isArray(value) ? value : [value]) lines.push(`${name}: ${v}`);
		}
		upstream.write(lines.join('\r\n') + '\r\n\r\n');
		if (head.length) upstream.write(head);
		socket.pipe(upstream);
		upstream.pipe(socket);
	};
	const upstream =
		UPSTREAM.protocol === 'https:'
			? tls.connect({ host: UPSTREAM.hostname, port: portOf(UPSTREAM), servername: UPSTREAM.hostname }, onConnect)
			: net.connect({ host: UPSTREAM.hostname, port: portOf(UPSTREAM) }, onConnect);
	upstream.setTimeout(UPSTREAM_TIMEOUT, () => upstream.destroy());
	upstream.once('connect', () => upstream.setTimeout(0));
	upstream.once('secureConnect', () => upstream.setTimeout(0));
	socket.setKeepAlive(true, 30_000);

	const close = () => {
		socket.destroy();
		upstream.destroy();
	};
	upstream.on('error', (err) => {
		log('socket to server failed:', err.message);
		close();
	});
	socket.on('error', close);
	upstream.on('close', close);
	socket.on('close', close);
}

// ---------------------------------------------------------------- names

// The client asks action.php for a signed "assertion" before taking a name. There are no
// accounts here: every name is a guest name, signed with this site's key. The Showdown
// server checks it with the matching public key (render/login-public.pem).
function signName(userid, challstr) {
	// challstr is "<keyid>|<challenge>|<fingerprint>": the client's bundled jQuery appends a
	// browser fingerprint meant for play.pokemonshowdown.com's login server. Keep the challenge.
	const challenge = String(challstr).split('|')[1] || '';
	const data = [challenge, userid, '1', Math.floor(Date.now() / 1000), SERVER_ID].join(',');
	const signature = crypto.sign('sha256', Buffer.from(data), loginKey).toString('hex');
	return `${data};${signature}`;
}

const toID = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

function readBody(req, limit = 64 * 1024) {
	return new Promise((resolve, reject) => {
		let size = 0;
		const chunks = [];
		req.on('data', (chunk) => {
			size += chunk.length;
			if (size > limit) {
				reject(new Error('too large'));
				req.destroy();
			} else chunks.push(chunk);
		});
		req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
		req.on('error', reject);
	});
}

async function actionPhp(req, res, url) {
	let params = url.searchParams;
	if (req.method === 'POST') {
		try {
			params = new URLSearchParams(await readBody(req));
		} catch {
			res.writeHead(413).end();
			return;
		}
	}
	const send = (body) => {
		res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
		res.end(body);
	};
	const act = params.get('act');
	if (act === 'getassertion') {
		const userid = toID(params.get('userid'));
		const challstr = params.get('challstr') || '';
		if (!userid || userid.length > 18 || !challstr) return send(';;Invalid name.');
		return send(signName(userid, challstr));
	}
	if (act === 'upkeep') return send(']' + JSON.stringify({ loggedin: false }));
	// Teams stay in each browser; there is no account to sync them to
	if (act === 'getteams') return send(']' + JSON.stringify({ teams: [] }));
	if (act === 'login' || act === 'register' || act === 'changepassword') {
		return send(']' + JSON.stringify({
			actionsuccess: false,
			curuser: { loggedin: false },
			error: 'There are no accounts on this server: pick any name that is free.',
		}));
	}
	return send(']' + JSON.stringify({ actionsuccess: false }));
}

// ---------------------------------------------------------------- client files

const TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.png': 'image/png',
	'.gif': 'image/gif',
	'.jpg': 'image/jpeg',
	'.svg': 'image/svg+xml',
	'.ico': 'image/x-icon',
	'.webp': 'image/webp',
	'.mp3': 'audio/mpeg',
	'.wav': 'audio/wav',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
	'.ttf': 'font/ttf',
	'.txt': 'text/plain; charset=utf-8',
};

// Pages that name the site's address: rewritten to the address actually used, so the
// same files also work on a test address.
const REWRITE = new Set(['caches/index-old.html', 'config/config.js']);

// Room ids (/, /lobby, /battle-gen9ou-123) all open the client, as on play.pokemonshowdown.com
const ROOM_PATH = /^\/([A-Za-z0-9][A-Za-z0-9-]*)?$/;

function resolveFile(pathname) {
	let rel;
	try {
		rel = decodeURIComponent(pathname).replace(/^\/+/, '');
	} catch {
		return null;
	}
	const full = path.resolve(CLIENT, rel);
	if (full !== CLIENT && !full.startsWith(CLIENT + path.sep)) return null;
	try {
		const stat = fs.statSync(full);
		if (stat.isFile()) return { full, rel, stat };
	} catch {}
	return null;
}

function serveFile(req, res, file, { noCache = false } = {}) {
	const type = TYPES[path.extname(file.full).toLowerCase()] || 'application/octet-stream';
	const headers = {
		'content-type': type,
		'cache-control': noCache ? 'no-cache, no-store, must-revalidate' : 'public, max-age=3600',
	};
	if (REWRITE.has(file.rel)) {
		const body = fs.readFileSync(file.full, 'utf8').replaceAll(BUILD_HOST, publicHost(req));
		res.writeHead(200, headers);
		res.end(req.method === 'HEAD' ? undefined : body);
		return;
	}
	headers['content-length'] = file.stat.size;
	headers['last-modified'] = file.stat.mtime.toUTCString();
	if (req.headers['if-modified-since'] === headers['last-modified']) {
		res.writeHead(304, headers);
		res.end();
		return;
	}
	res.writeHead(200, headers);
	if (req.method === 'HEAD') return res.end();
	fs.createReadStream(file.full).pipe(res);
}

// Files this site does not have (sprites, sounds): fetch them from play.pokemonshowdown.com.
function proxyToAssets(req, res) {
	const upstream = agentFor(ASSETS).request(
		{
			host: ASSETS.hostname,
			port: portOf(ASSETS),
			method: req.method === 'HEAD' ? 'HEAD' : 'GET',
			path: req.url,
			headers: { host: ASSETS.host, 'user-agent': 'poke-relay', accept: req.headers.accept || '*/*' },
			timeout: 20_000,
		},
		(reply) => {
			const headers = {};
			for (const name of ['content-type', 'content-length', 'last-modified', 'etag']) {
				if (reply.headers[name]) headers[name] = reply.headers[name];
			}
			if (reply.statusCode === 200) headers['cache-control'] = 'public, max-age=86400';
			res.writeHead(reply.statusCode === 200 || reply.statusCode === 404 ? reply.statusCode : 502, headers);
			reply.pipe(res);
		}
	);
	upstream.on('timeout', () => upstream.destroy(new Error('timeout')));
	upstream.on('error', () => {
		if (!res.headersSent) res.writeHead(502);
		res.end();
	});
	upstream.end();
}

const ASSET_PATH = /^\/(sprites|audio|fx|data|style|js|images|avatars)\//;

// ---------------------------------------------------------------- routing

const server = http.createServer((req, res) => {
	let url;
	try {
		url = new URL(req.url, 'http://relay');
	} catch {
		res.writeHead(400).end();
		return;
	}
	const { pathname } = url;

	if (pathname === '/showdown' || pathname.startsWith('/showdown/')) return proxyToServer(req, res);
	if (/^\/~~[^/]*\/action\.php$/.test(pathname) || pathname === '/action.php') {
		actionPhp(req, res, url).catch((err) => {
			log('action.php failed:', err.message);
			if (!res.headersSent) res.writeHead(500);
			res.end();
		});
		return;
	}
	if (req.method !== 'GET' && req.method !== 'HEAD') {
		res.writeHead(405).end();
		return;
	}
	if (pathname === '/login-public.pem') {
		res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end(loginPublicKey);
		return;
	}
	// Optional files the client asks for that only play.pokemonshowdown.com has
	if (pathname === '/js/oldclient/clean-cookies.php') {
		res.writeHead(200, { 'content-type': 'text/javascript' }).end('');
		return;
	}
	if (pathname === '/config/colors.json' || pathname === '/config/coil.json') {
		res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
		return;
	}
	if (pathname === '/healthz') {
		res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
		return;
	}
	if (ROOM_PATH.test(pathname)) {
		const index = resolveFile('/caches/index-old.html');
		if (index) return serveFile(req, res, index, { noCache: true });
	}
	if (pathname === '/crossprotocol.html') {
		const page = resolveFile('/caches/crossprotocol.html');
		if (page) return serveFile(req, res, page, { noCache: true });
	}
	if (pathname.startsWith('/caches/')) {
		res.writeHead(404).end();
		return;
	}
	const file = resolveFile(pathname);
	if (file) return serveFile(req, res, file);
	if (ASSET_PATH.test(pathname) && !pathname.endsWith(".php")) return proxyToAssets(req, res);
	res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
});

server.on('upgrade', (req, socket, head) => {
	if (!req.url?.startsWith('/showdown/')) return socket.destroy();
	proxySocket(req, socket, head);
});

server.keepAliveTimeout = 65_000;
server.listen(PORT, HOST, () => log(`poke relay on ${HOST}:${PORT}: client ${CLIENT}, server ${UPSTREAM.origin}`));
