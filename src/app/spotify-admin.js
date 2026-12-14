// Spotify songs are played by Spotify itself, through its official SDK or Spotify Connect, for the administrator
// account only (kaona-api's GET /v1/auth/me: isAdmin). For every other account a Spotify song is not played by
// Spotify: it goes to the fallback, as a song that will not play.
//
// The answer of the account can come late (start offline, a session just made, its features not read yet): the
// last answer known on this device for the same account is kept (localStorage, SPOTIFY_ADMIN_KEY), so the
// administrator keeps Spotify while kaona-api is out of reach. An answer never kept for this account: no Spotify.
// It is only ever kaona-api's isAdmin (never an administrator of a music server), and it is dropped at a sign-out or
// when another account signs in.
// Pure, no network: tested in scripts/check-spotify-admin.mjs.

export const SPOTIFY_ADMIN_KEY = 'kaona:spotify-admin';

/**
 * The rule. `isAdmin`: what the account says now (true, false, or null when not said); `kept`: the value kept on this
 * device ('<account>:1' or '<account>:0', or null); `account`: the account signed in now ('' when none).
 * Returns { allowed, keep } where keep is the value to store, '' to drop the kept one, or null to leave it as it is.
 */
export function spotifyAdminDecision({ isAdmin = null, kept = null, account = '' } = {}) {
    const who = String(account || '');
    const others = kept != null && kept !== '' && !String(kept).startsWith(`${who}:`);
    if (!who) return { allowed: false, keep: kept != null && kept !== '' ? '' : null };
    if (isAdmin === true) return { allowed: true, keep: `${who}:1` };
    if (isAdmin === false) return { allowed: false, keep: `${who}:0` };
    if (others) return { allowed: false, keep: '' };
    return { allowed: kept === `${who}:1`, keep: null };
}

const defaultStore = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; } };

/** `() => boolean`: whether Spotify plays Spotify's songs for the account signed in now. */
export function createSpotifyAdmin({ kaona, store = defaultStore() } = {}) {
    return function spotifyForAdmin() {
        if (!kaona) return false;
        const me = typeof kaona.me === 'function' ? kaona.me() : null;
        const account = me && (me.id || me.handle || me.email) ? String(me.id || me.handle || me.email) : '';
        const isAdmin = typeof kaona.isAdmin === 'function' ? kaona.isAdmin() : null;
        let kept = null;
        try { kept = store ? store.getItem(SPOTIFY_ADMIN_KEY) : null; } catch { kept = null; }
        const d = spotifyAdminDecision({ isAdmin, kept, account });
        if (d.keep !== null && d.keep !== kept) {
            try {
                if (!store) { /* nowhere to keep it */ } else if (d.keep === '') store.removeItem(SPOTIFY_ADMIN_KEY); else store.setItem(SPOTIFY_ADMIN_KEY, d.keep);
            } catch { /* full or refused */ }
        }
        return d.allowed;
    };
}

/** Set to '1' (Réglages of the Vidéo tab, « Aperçu utilisateur standard », same origin): the app as another account sees it. */
export const PREVIEW_NON_ADMIN_KEY = 'kaona:previewNonAdmin';

/**
 * `() => boolean`: whether the account signed in now gets what the app keeps for Kaona's administrator (the YouTube
 * channels' default list…). The same rule as Spotify's (`allowed`, createSpotifyAdmin: kaona-api's isAdmin, else the
 * value kept for this same account, else no), and no while the standard user's preview is on. Never a music server's
 * administrator.
 */
export function createAccountAdmin({ kaona, store = defaultStore(), allowed = null } = {}) {
    const rule = typeof allowed === 'function' ? allowed : createSpotifyAdmin({ kaona, store });
    return function accountIsAdmin() {
        try { if (store && store.getItem(PREVIEW_NON_ADMIN_KEY) === '1') return false; } catch { /* private mode */ }
        return rule() === true;
    };
}
