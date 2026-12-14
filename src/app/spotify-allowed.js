// kaona-api says which accounts may link Spotify (GET /v1/auth/me → features.spotify). The others never see it: no
// « Connecter Spotify » in Sources, no Spotify engine on the iPhone.
//
// Before the account was read once on this device (an app just updated, offline): an account that already has its
// Spotify source keeps it; any other does not see Spotify. A kaona-api without `features` (older): Spotify for all.

export function spotifyAllowed(kaona, library = null) {
    if (!kaona || typeof kaona.features !== 'function') return true;
    const f = kaona.features() || {};
    if (f.unknown) return !!(library && library.spotifyServer);
    return !!f.spotify;
}
