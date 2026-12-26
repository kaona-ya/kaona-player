// Which Jellyfin is kaona-api's own, before a token goes to kaona-api. The Jam (jam.js) and
// « Écouter ensemble » (together.js) hand kaona-api that Jellyfin's token, which it keeps for the room's life: the
// server is the one whose Id the build names (VITE_KAONA_JELLYFIN_ID, isBuildNas), and no other; without the
// variable, none. What kaona-api answers has no part in it.
//
// Kaona Video's profile (video/src/app/nas-profile.js) shows a token once to open the account, and asks kaona-api
// (isNasServer): kaona-api (src/jam.js, src/together.js open, src/jellyfin.js check) checks the server's id
// before it reads the token: NOT_NAS's words for another server; for its own, it asks Jellyfin, which refuses a
// made-up token (« Jellyfin refuse ce jeton »). So a server is asked about with PROBE_TOKEN first; the real token
// goes only to the one whose made-up token was refused. An answer that says neither: nothing is sent.
// The id found is kept on this device (NAS_KEY) and spares the question next time.

const ENV = (typeof import.meta !== 'undefined' && import.meta.env) || {};
const plainId = (id) => String(id || '').trim().toLowerCase().replace(/-/g, '');

/** The Id of kaona-api's Jellyfin, as the build names it ('' when it does not). */
export const BUILD_NAS_ID = plainId(ENV.VITE_KAONA_JELLYFIN_ID);

/** Whether the server `sid` is the one the build names: the only one whose token goes to kaona-api for a room. */
export const isBuildNas = (sid, nasId = BUILD_NAS_ID) => !!plainId(nasId) && plainId(sid) === plainId(nasId);

export const NAS_KEY = 'kaona:jam:nas';
export const PROBE_TOKEN = 'kaonajamprobe00000000000000000000';
const NOT_NAS = /pas celui du NAS/i;
const REFUSED = /refuse ce jeton/i;

/** 'nas', 'other', or the error itself (a kaona-api without the route, down, or an answer of another kind). */
export function probeVerdict(e) {
    if (e && e.status === 400 && NOT_NAS.test(String(e.message || ''))) return 'other';
    if (e && e.status === 400 && REFUSED.test(String(e.message || ''))) return 'nas';
    return e;
}

/** Whether an error of the real open says the server is not kaona-api's (a Jellyfin set up again). */
export const notNas = (e) => probeVerdict(e) === 'other';

export function keptNas(device) {
    try { return String((device && device.getItem(NAS_KEY)) || '').toLowerCase(); } catch { return ''; }
}
export function keepNas(device, sid) {
    try { if (device) { if (sid) device.setItem(NAS_KEY, String(sid).toLowerCase()); else device.removeItem(NAS_KEY); } } catch { /* private */ }
}

/**
 * Whether the server `sid` is kaona-api's: true (kept, or its made-up token refused), false (kaona-api says another
 * server), or a thrown error (nothing to conclude; no real token may go). `ask(token)` calls the open route.
 */
export async function isNasServer(sid, ask, device) {
    const id = String(sid || '').toLowerCase();
    if (!id) return false;
    if (keptNas(device) === id) return true;
    try {
        await ask(PROBE_TOKEN);
    } catch (e) {
        const v = probeVerdict(e);
        if (v === 'nas') return true;
        if (v === 'other') return false;
        throw v;
    }
    // A made-up token taken: never trusted.
    throw Object.assign(new Error('réponse inattendue de kaona-api'), { status: 0 });
}
