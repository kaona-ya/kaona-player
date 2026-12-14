// Which Jellyfin is kaona-api's own, before a token goes to kaona-api. The Jam (jam.js) and
// « Écouter ensemble » (together.js) hand kaona-api that Jellyfin's token, which it keeps for the room's life;
// a friend's Jellyfin token must never go. kaona-api (src/jam.js, src/together.js open) checks the server's id
// before it reads the token: NOT_NAS's words for another server; for its own, it asks Jellyfin, which refuses a
// made-up token (« Jellyfin refuse ce jeton »). So a server is asked about with PROBE_TOKEN first; the real token
// goes only to the one whose made-up token was refused. An answer that says neither: nothing is sent.
// The id found is kept on this device (NAS_KEY) and spares the question next time.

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
