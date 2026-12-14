// What a library change does to the screens app.js keeps for a back
// (Lucas, 8 nov.: on the iPhone a back rebuilt the screen it should have
// shown at once). `what` is library.js's emit():
//   'all'   every kept screen is stale (one more dataVer);
//   [heads] only the kept screens of these routes are;
//   null    none is (noise: a cover found, a scan step, the network…).
const ALL = new Set([
    'likes', 'playlists', 'servers', 'account-sources', 'sources-followed',
    'albums', 'tracks', 'folders', 'ready', 'offline', 'offline-mode', 'fallback',
]);
// A song listened to: Home's « Récemment écoutés », Écoutes récentes.
// « Titres likés » made again behind (library.js likedEverywhere: a like read from Spotify): its page.
const ONLY = { listen: ['home', 'recent'], 'liked-everywhere': ['liked', 'kaona-playlist'] };

export function staleKind(what) {
    if (ALL.has(what)) return 'all';
    return ONLY[what] || null;
}
