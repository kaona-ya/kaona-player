// Listens taken out of Historique (Lucas, 18 Nov.: « j'aimerais pouvoir supprimer comme ça, ça supprime une
// historique »): a list of keys, the listen's minute and its song's folded title, in a synced setting
// (settings-sync.js) so they stay out on every device. The log itself is untouched (its counts, Last.fm's).

const KEY = 'history:hidden';
const fold = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
let set = new Set();
let list = [];

/** A listen's key: the minute it started and its title (the same listen from the device or ListenBrainz). */
export const hiddenKey = (at, title) => `${Math.floor((Number(at) || 0) / 60000)}|${fold(title)}`;

export async function loadHiddenListens(db) {
    const v = await db.settings.get(KEY, []).catch(() => []);
    list = Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
    set = new Set(list);
}

export const isHiddenListen = (at, title) => set.has(hiddenKey(at, title));

export async function hideListens(db, keys) {
    for (const k of keys) if (!set.has(k)) { set.add(k); list.unshift(k); }
    // The account takes 16 KB a key (kaona-api settings.js): the oldest go first.
    while (list.length > 1 && JSON.stringify(list).length > 15000) set.delete(list.pop());
    await db.settings.set(KEY, list);
}

// Last.fm scrobbles taken out of the profile's journal (18 Nov.: « Supprimer du journal »): Last.fm's API cannot
// delete a scrobble from an app, so they are only hidden in Kaona, on this device (a setting kept out of
// settings-sync.js, so the 15 KB of Historique's synced list are not shared with them), by artist, title and second.
const LF_KEY = 'lastfm:hiddenScrobbles';
const LF_MAX = 5000;
let lfSet = new Set();
let lfList = [];

/** A scrobble's key: its artist, its title and the second Last.fm dated it. */
export const hiddenScrobbleKey = (artist, title, at) => `${fold(artist)}|${fold(title)}|${Math.floor((Number(at) || 0) / 1000)}`;

export async function loadHiddenScrobbles(db) {
    const v = await db.settings.get(LF_KEY, []).catch(() => []);
    lfList = Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
    lfSet = new Set(lfList);
}

export const isHiddenScrobble = (artist, title, at) => lfSet.has(hiddenScrobbleKey(artist, title, at));

export async function hideScrobbles(db, keys) {
    for (const k of keys) if (!lfSet.has(k)) { lfSet.add(k); lfList.unshift(k); }
    while (lfList.length > LF_MAX) lfSet.delete(lfList.pop());
    await db.settings.set(LF_KEY, lfList);
}

/** Tests only. */
export function resetHiddenListens() { set = new Set(); list = []; lfSet = new Set(); lfList = []; }
