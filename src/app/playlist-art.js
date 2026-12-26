import { strictNow } from './spotify-brand.js';

// A Kaona playlist's picture (Lucas, 17 Nov.: « les playlists Kaona synchronisées avec Spotify […] aient
// l'artwork de mes playlists Spotify », and « la possibilité de modifier les artworks de playlist Kaona »).
//
// In this order: the picture he chose for it, then, for the Kaona copy of one of his Spotify playlists
// (`sp_<Spotify id>`, spotify-mirror.js), the Spotify playlist's own (his orbs), read when the page is drawn
// so a new one at Spotify shows at once; else none (the views make one of its songs' covers).
//
// The picture he chooses is made small here (a square of 600 px, JPEG) and kept on this device
// (`playlist:artLocal`, not synced: a picture is too big for the synced settings, 16 KB a key).

const LOCAL_KEY = 'playlist:artLocal';
// A Kaona playlist's description (Lucas, 20 Nov.: « Modifier » on its page): a few lines of his, by playlist id.
// The playlists' table has no column for it: a settings key, small enough to be synced (settings-sync.js).
const DESC_KEY = 'playlist:descriptions';
export const DESC_MAX = 300;
let descs = {};
let chosen = {};
let loaded = false;
let dbRef = null;
const listeners = new Set();

/** Reads the pictures chosen on this device, once. */
export async function loadPlaylistArt(db) {
    dbRef = db || dbRef;
    if (loaded || !dbRef) return;
    try { chosen = (await dbRef.settings.get(LOCAL_KEY, null)) || {}; } catch { chosen = {}; }
    try { descs = (await dbRef.settings.get(DESC_KEY, null)) || {}; } catch { descs = {}; }
    loaded = true;
}

/** Called when a picture changes (the views draw again). */
export function onPlaylistArt(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** The Spotify playlist a Kaona copy comes from, if it is one. */
function spotifySource(library, id) {
    const m = /^sp_(.+)$/.exec(String(id || ''));
    if (!m || !library || typeof library.serverPlaylistsOf !== 'function' || !library.spotifyServer) return null;
    return library.serverPlaylistsOf(library.spotifyServer.id).find((p) => p && p.subId === m[1]) || null;
}

/** The picture of a Kaona playlist, or '' (none: its songs' covers). */
export function playlistArt(library, id) {
    const sp = spotifySource(library, id);
    // A strict account sees a Spotify playlist's own picture, never one chosen over it.
    if (sp && strictNow()) return sp.cover || '';
    if (chosen[id]) return chosen[id];
    return (sp && sp.cover) || '';
}

/** Whether he chose this one's picture himself. */
export const hasChosenArt = (id) => !!chosen[id];

/** A file → a square JPEG of `size` px as a data: address (the middle of a wider picture). */
export async function squareJpeg(file, size = 600, quality = 0.86) {
    const url = URL.createObjectURL(file);
    try {
        const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('image')); i.src = url; });
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        const c = document.createElement('canvas');
        c.width = size; c.height = size;
        const g = c.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
        return c.toDataURL('image/jpeg', quality);
    } finally { URL.revokeObjectURL(url); }
}

/** Keeps (or, `src` empty, forgets) the picture he chose for a playlist. */
export async function setPlaylistArt(id, src) {
    const next = { ...chosen };
    if (src) next[id] = src; else delete next[id];
    chosen = next;
    if (dbRef) await dbRef.settings.set(LOCAL_KEY, next);
    for (const fn of listeners) { try { fn(id); } catch { /* a view gone */ } }
}

/** A Kaona playlist's description, or ''. */
export const playlistDescription = (id) => (descs && typeof descs[id] === 'string' ? descs[id] : '');

/** Keeps (or, `text` empty, forgets) a playlist's description; read again first (another device may have
 *  changed another one since). */
export async function setPlaylistDescription(id, text) {
    const clean = String(text || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, DESC_MAX);
    if (dbRef) { try { descs = (await dbRef.settings.get(DESC_KEY, null)) || {}; } catch { /* as it was */ } }
    if ((descs[id] || '') === clean) return;
    const next = { ...descs };
    if (clean) next[id] = clean; else delete next[id];
    descs = next;
    if (dbRef) await dbRef.settings.set(DESC_KEY, next);
    for (const fn of listeners) { try { fn(id); } catch { /* a view gone */ } }
}

/** Opens the file chooser; resolves with the picture made, or null. */
export function pickPlaylistArt() {
    return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/png,image/jpeg,image/webp,image/gif';
        input.style.display = 'none';
        input.addEventListener('change', async () => {
            const f = input.files && input.files[0];
            input.remove();
            if (!f) { resolve(null); return; }
            try { resolve(await squareJpeg(f)); } catch { resolve(null); }
        });
        document.body.append(input);
        input.click();
    });
}

/** For the tests: forget what was read. */
export function resetPlaylistArt(state = {}, descriptions = {}) { chosen = { ...state }; descs = { ...descriptions }; loaded = true; }
