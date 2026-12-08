
/*** poke.sites.tjhsst.edu ***/
// The one server this client talks to: the Director relay on the same address,
// which passes /showdown through to the Showdown server on Render.
Config.defaultserver = {
	id: 'poke',
	host: location.hostname,
	port: location.protocol === 'https:' ? 443 : (Number(location.port) || 80),
	httpport: Number(location.port) || 80,
	altport: location.protocol === 'https:' ? 443 : (Number(location.port) || 80),
	https: location.protocol === 'https:',
	registered: false
};

// Black-and-white style sprites unless the player has chosen otherwise: much smaller
// than the 3D animated ones, so battles load faster through the relay.
try {
	var pokePrefs = JSON.parse(localStorage.getItem('showdown_prefs') || '{}') || {};
	if (pokePrefs.bwgfx === undefined) {
		pokePrefs.bwgfx = true;
		localStorage.setItem('showdown_prefs', JSON.stringify(pokePrefs));
	}
} catch (e) {}
