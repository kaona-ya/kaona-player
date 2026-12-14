// His favourite albums (Lucas, 17 Nov.: « la possibilité d'ajouter des albums favoris […] un bouton like
// présent sur la fiche d'un album […] depuis l'artwork, mais également depuis la page de l'album », and the
// Albums page « favoris en premier »). An album is known by its artist and title (folded): the same on every
// source and every device. Kept in a synced setting (`albums:liked`, settings-sync.js), the newest first,
// 400 at most (the synced settings take 16 KB a key).

const KEY = 'albums:liked';
const MAX = 400;
let list = [];
let dbRef = null;
let loaded = null;
const listeners = new Set();

const fold = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s*[([].*?[)\]]\s*/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
/** An album's key: its artist and title, folded (« (Deluxe) » and the like left out). */
export const albumLikeKey = (a) => (a ? fold(a.artist) + '|' + fold(a.title) : '');

/** Reads the likes, once (again when the synced setting changes: `reload`). */
export function loadAlbumLikes(db, { reload = false } = {}) {
    dbRef = db || dbRef;
    if (!dbRef) return Promise.resolve();
    if (loaded && !reload) return loaded;
    loaded = Promise.resolve(dbRef.settings.get(KEY, null)).then((v) => { list = Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; for (const fn of listeners) { try { fn(); } catch { /* gone */ } } }).catch(() => {});
    return loaded;
}

export function onAlbumLikes(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export const isAlbumLiked = (a) => { const k = albumLikeKey(a); return !!k && list.includes(k); };

/** The keys of his liked albums, the newest first. */
export const likedAlbumKeys = () => list.slice();

/** The rank of a liked album (0: the newest liked), or -1. */
export const albumLikeRank = (a) => list.indexOf(albumLikeKey(a));

/** Likes or unlikes an album; resolves with whether it is liked now. */
export async function toggleAlbumLike(a, on = !isAlbumLiked(a)) {
    const k = albumLikeKey(a);
    if (!k) return false;
    list = [...(on ? [k] : []), ...list.filter((x) => x !== k)].slice(0, MAX);
    // The account takes 16 KB a key (kaona-api settings.js): the oldest go first.
    while (list.length > 1 && JSON.stringify(list).length > 15000) list.pop();
    if (dbRef) await dbRef.settings.set(KEY, list);
    for (const fn of listeners) { try { fn(a, on); } catch { /* gone */ } }
    return on;
}

/** For the tests. */
export function resetAlbumLikes(keys = []) { list = keys.slice(); loaded = Promise.resolve(); }
