// kaona-api says which accounts may link Spotify (GET /v1/auth/me → features.spotify). The others never see it: no
// « Connecter Spotify » in Sources, no Spotify engine on the iPhone.
//
// Before the account was read once on this device (an app just updated, offline): an account that already has its
// Spotify source keeps it; any other does not see Spotify. A kaona-api without `features` (older): Spotify for all.


import { serviceUrl } from '../config/services.js';
import { PREVIEW_NON_ADMIN_KEY } from './spotify-admin.js';

const previewed = () => { try { return localStorage.getItem(PREVIEW_NON_ADMIN_KEY) === '1'; } catch { return false; } };

/**
 * Where an account asks for Spotify's access: MyDiscover's own request page, in the browser (the address of the
 * Spotify account is typed there, never sent by the app). '' when there is nothing to ask: the administrator, nobody
 * signed in, an answer not read yet, a build without that page. The standard user's preview shows it to the administrator.
 */
export function spotifyAccessPage(kaona) {
    if (!kaona || typeof kaona.isSignedIn !== 'function' || !kaona.isSignedIn()) return '';
    const admin = typeof kaona.isAdmin === 'function' ? kaona.isAdmin() : null;
    if (admin !== false && !(admin === true && previewed())) return '';
    const f = typeof kaona.features === 'function' ? kaona.features() : null;
    if (!f || f.unknown) return '';
    try { return new URL('/discover?from=kaolu-player', serviceUrl('mydiscover')).href; } catch { return ''; }
}

export function spotifyAllowed(kaona, library = null) {
    if (!kaona || typeof kaona.features !== 'function') return true;
    const f = kaona.features() || {};
    if (f.unknown) return !!(library && library.spotifyServer);
    return !!f.spotify;
}
