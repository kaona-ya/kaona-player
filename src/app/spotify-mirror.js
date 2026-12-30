// The administrator's Spotify playlists as Kaona playlists in Kaona's folder, kept in step with Spotify: he
// may reorder them, add SoundCloud songs; a song added to a Spotify playlist comes into its Kaona playlist,
// as for the liked songs. His alone (his Kaolu Account), and only on a device where his Spotify is linked.
//
// From Spotify: a song added on Spotify comes into its Kaona playlist; what he takes out in Kaona does not come
// back (only a song added on Spotify after it does). Its name follows Spotify's when the playlist is renamed
// there (planName), unless he renamed the copy in Kaona since. Each of his own Spotify playlists (not
// the ones he follows, not « Titres likés ») has one Kaona playlist, `sp_<Spotify id>` on every device, so the
// account keeps one. What came in already is told by the date of its newest song, per playlist, in a synced
// setting merged by the newest (`spotify:mirrors`). A Kaona copy he deleted is not made again. Spotify's
// « snapshot » of a playlist, kept on the device, spares reading one that did not change (its quota).
//
// The other way too: a song added to the copy is added at Spotify at the same place, a song moved
// is moved there; a song of another source (Jellyfin, SoundCloud, a file) goes as its Spotify twin, found in
// Spotify's catalogue (its ISRC, else its title and artist), else stays in Kaona only, said once. A song taken
// out of the copy is taken out at Spotify by library.js (removeAtSpotify), with its twin. The twins are kept
// in the synced setting (`w`), so the next read of Spotify knows them, on every device.
//
// A pass also mends, once (state version 2), a copy that lost songs (fewer in Kaona than at Spotify):
// every song of Spotify not in the copy and not taken out by him since (`x`) comes in, next to its neighbours
// there (`reconcile`); and the rows Spotify has no song for (its local
// files, podcasts, songs taken off its catalogue) come as songs known by name (library.namedTrack), played from
// elsewhere. What still differs is told in the log (explainCount).

import { spotifyBlocked, LIKED_ID } from '../sources/spotify.js';
import { matchScore, cleanTitle, artistNames } from './match.js';
import { t } from './i18n.js';
import { createSpotifyWatch } from './spotify-watch.js';

export const MIRROR_KEY = 'spotify:mirrors';
const SNAPS_KEY = 'spotify:mirrorSnaps'; // this device's: the snapshot last read of each playlist
// This device's too (not in settings-sync.js): what each copy misses, worked out at the pass (missingSongs).
export const GAPS_KEY = 'spotify:mirrorGaps';
export const mirrorId = (spotifyId) => 'sp_' + spotifyId;
// The version of a copy's state: from 2, the copy is mended at each read (reconcile) and its removals kept.
const VERSION = 2;
// Kept small: the whole state is one synced setting.
const MAX_REMOVED = 300;
const MAX_TWINS = 500;

/** The app's owner: these copies are his alone (as MyDiscover, mydiscover-view.js). The administrator's account,
 *  as kaona-api says it (isAdmin of GET /v1/auth/me); not said yet (null): no. */
export function isOwner(kaona) {
    return !!kaona && typeof kaona.isAdmin === 'function' && kaona.isAdmin() === true;
}

/** Two devices' states: each playlist keeps the newest date and « made once », its twins and removals joined. */
export function mergeMirrors(a, b) {
    const out = {};
    for (const src of [a || {}, b || {}]) {
        for (const [id, v] of Object.entries(src)) {
            if (!v || typeof v !== 'object') continue;
            const was = out[id] || { m: 0, k: 0 };
            const next = { m: Math.max(Number(was.m) || 0, Number(v.m) || 0), k: Math.max(Number(was.k) || 0, Number(v.k) || 0) };
            // The Spotify name last given to the copy (`t`, at `ta`): the newest.
            const tw = (Number(v.ta) || 0) >= (Number(was.ta) || 0) ? v : was;
            if (tw.t) { next.t = String(tw.t); next.ta = Number(tw.ta) || 0; }
            // The state's version, the Spotify twins of its songs of other sources, the songs taken out.
            const ver = Math.max(Number(was.v) || 0, Number(v.v) || 0);
            if (ver) next.v = ver;
            if (was.w || v.w) {
                const w = { ...(was.w || {}), ...(v.w || {}) };
                const keys = Object.keys(w);
                next.w = keys.length > MAX_TWINS ? Object.fromEntries(keys.slice(-MAX_TWINS).map((k) => [k, w[k]])) : w;
            }
            if (was.x || v.x) next.x = [...new Set([...(was.x || []), ...(v.x || [])].map(String))].slice(-MAX_REMOVED);
            out[id] = next;
        }
    }
    return out;
}

// A song's own id at Spotify, whatever the device's prefix (`sub:<row>:<id>` here, `src:<ref>:<id>` from
// the account): the last part.
const songKey = (trackId) => String(trackId || '').split(':').pop();

/**
 * What a pass does to one playlist.
 * `current`: the Spotify playlist's songs, in its order ({ id: this device's track id, addedAt, title, artist,
 * durationMs }); the rows Spotify has no song for come as Kaona's named ghosts (`named:…`).
 * `existing`: the Kaona copy's track ids, or null when it does not exist yet.
 * `mark`: the date of the newest song already taken in (the state), or null.
 * `twins`: the Spotify ids the mirror added at Spotify for songs of other sources of the copy (state `w`).
 * `others`: the copy's songs of other sources ({ title, artist, durationMs }): a Spotify song that is one of
 * them by name is that song, not a new one (pushed from another device, its twin not known here yet).
 * `reconcile`: every song of Spotify not in the copy comes in, whatever its date (a copy that lost songs,
 * mended once), not only the ones added after `mark`; but for `removed`, the keys of the songs he took out of
 * the copy (state `x`). Out of a mend, a song he took out comes back only when added again on Spotify.
 * Returns { add: track ids to add, mark }.
 */
export function planMirror({ current, existing, mark, twins = null, others = null, removed = null, reconcile = false }) {
    const songs = (current || []).filter((s) => s && s.id);
    const newest = songs.reduce((m, s) => Math.max(m, Number(s.addedAt) || 0), 0);
    // The first time: the whole playlist, in Spotify's order.
    if (!existing) {
        const seen = new Set();
        const add = [];
        for (const s of songs) { const k = songKey(s.id); if (!seen.has(k)) { seen.add(k); add.push(s.id); } }
        return { add, mark: newest || Date.now() };
    }
    // A copy made elsewhere, its state not here yet: taken as it is, nothing added (no song taken out comes back).
    if (!reconcile && (!Number.isFinite(mark) || mark === null)) return { add: [], mark: newest };
    const have = new Set(existing.map(songKey));
    for (const tid of existing) { const w = twins && twins[songKey(tid)]; if (w) have.add(String(w)); }
    const gone = new Set((removed || []).map(String));
    const add = [];
    for (const s of songs) {
        const k = songKey(s.id);
        if (have.has(k)) continue;
        if (reconcile ? gone.has(k) : !((Number(s.addedAt) || 0) > mark)) continue;
        if (others && others.length && s.title && others.some((o) => matchScore(o, s) > 0)) continue;
        have.add(k);
        add.push(s.id);
    }
    return { add, mark: Math.max(Number(mark) || 0, newest) };
}

/**
 * Where the songs `add` go in the copy: before the next song of Spotify's order that the copy has (else at its
 * end). `existing`: the copy's ids in its order; `current`: Spotify's order ({ id }); `twins` as planMirror's.
 * Returns blocks [{ ids, at }] to apply one after the other (`at`: the index in the copy as it is then, null
 * at its end).
 */
export function placeMissing({ existing, current, add, twins = null }) {
    const list = (existing || []).map(songKey);
    const wanted = new Set((add || []).map(String));
    // A Spotify song the copy has as a twin: the key of the copy's song it stands for.
    const back = new Map();
    for (const tid of existing || []) { const w = twins && twins[songKey(tid)]; if (w) back.set(String(w), songKey(tid)); }
    const blocks = [];
    let block = [];
    const flush = (anchor) => {
        if (!block.length) return;
        const at = anchor ? list.indexOf(anchor) : -1;
        blocks.push({ ids: block, at: at >= 0 ? at : null });
        list.splice(at >= 0 ? at : list.length, 0, ...block.map(songKey));
        block = [];
    };
    for (const s of current || []) {
        if (!s || !s.id) continue;
        if (wanted.has(String(s.id))) { if (!block.includes(s.id)) block.push(s.id); continue; }
        const k = songKey(s.id);
        const inCopy = list.includes(k) ? k : back.get(k);
        if (inCopy) flush(inCopy);
    }
    flush(null);
    return blocks;
}

/**
 * Where a song of the copy goes at Spotify: before the row of the next song of the copy that Spotify has,
 * else after the row of the previous one, else at the end (null). `kaonaIds`: the copy in its order; `index`:
 * the song's place in it; `rows`: Spotify's rows (Spotify ids, null where no song); `sidOf(trackId)`: a
 * song's Spotify id or null.
 */
export function pushPosition({ kaonaIds, index, rows, sidOf, self = null }) {
    const own = self || sidOf(kaonaIds[index]);
    for (let i = index + 1; i < kaonaIds.length; i++) {
        const sid = sidOf(kaonaIds[i]);
        if (!sid || sid === own) continue;
        const at = rows.indexOf(sid);
        if (at >= 0) return at;
    }
    for (let i = index - 1; i >= 0; i--) {
        const sid = sidOf(kaonaIds[i]);
        if (!sid || sid === own) continue;
        const at = rows.indexOf(sid);
        if (at >= 0) return at + 1;
    }
    return null;
}

/** A song moved in the copy, moved at Spotify: { from, before } (Spotify's reorder), or null when in place. */
export function planMove({ kaonaIds, index, rows, sidOf }) {
    const sid = sidOf(kaonaIds[index]);
    const from = sid ? rows.indexOf(sid) : -1;
    if (from < 0) return null;
    const pos = pushPosition({ kaonaIds, index, rows, sidOf, self: sid });
    const before = pos === null ? rows.length : pos;
    if (before === from || before === from + 1) return null;
    return { from, before };
}

/**
 * Why a Kaona copy does not count what Spotify counts. `rows`,
 * `extras`, `total`: the client's playlistRows; `copy`: the copy's count.
 */
export function explainCount({ total, rows, extras, copy }) {
    const ids = (rows || []).filter(Boolean);
    const out = {
        total: Number(total) || (rows || []).length,
        read: (rows || []).length,
        songs: new Set(ids).size,
        duplicates: ids.length - new Set(ids).size,
        local: 0, episode: 0, unavailable: 0, missing: 0,
        copy: Number(copy) || 0,
    };
    for (const x of extras || []) out[x && x.why in out && x.why !== 'songs' ? x.why : 'missing']++;
    out.notRead = Math.max(0, out.total - out.read);
    return out;
}

/**
 * The songs of a Spotify playlist its Kaona copy does not have (« X titres manquants », and
 * why), worked out at the pass and kept on the device (GAPS_KEY): never a Spotify call to draw the page.
 * `tracks`: the library's songs of the playlist (Spotify's order, rows without a song left out); `read`: the
 * client's playlistRows ({ rows, extras, total }); `copy`: the copy's tracks ({ id, title, artist }) after
 * the pass; `twins`, `removed`: the state's `w` and `x`; `ghost(extra)`: its named song, or null.
 * A song is in the copy as planMirror tells it: its own id, its twin, or a song of another source by name.
 * Duplicates at Spotify are not missing (the copy keeps a song once): counted apart, as the rows not read.
 * Returns { total, copy, duplicates, notRead, items: [{ key, id, title, artist, album, cover, why, url, prev }] }
 * (`why`: removed, notAdded, local, episode, unavailable, missing (a row without a name); `prev`: the copy's
 * song before it in Spotify's order, where a retry puts it).
 */
export function missingSongs({ tracks, read, copy, twins = null, removed = null, ghost = () => null, max = 300 }) {
    const rows = (read && read.rows) || [];
    const byIndex = new Map(((read && read.extras) || []).map((x) => [x.index, x]));
    const copyList = copy || [];
    const have = new Map(); // key -> the copy's track id
    for (const tr of copyList) {
        const k = songKey(tr.id);
        have.set(k, tr.id);
        const w = twins && twins[k];
        if (w && !have.has(String(w))) have.set(String(w), tr.id);
    }
    const rowKeys = new Set(rows.filter(Boolean).map(String));
    // The copy's songs that are no row of Spotify (other sources, songs known by name): one of them may be
    // a Spotify song by its name.
    const others = copyList.filter((x) => x && x.title && !rowKeys.has(songKey(x.id)) && !String(x.id).startsWith('named:'));
    const gone = new Set((removed || []).map(String));
    const seen = new Set();
    const items = [];
    let duplicates = 0;
    let k = 0;
    let prev = null;
    for (const [index, sid] of rows.entries()) {
        if (sid) {
            const tr = (tracks || [])[k++] || {};
            const key = String(sid);
            if (seen.has(key)) { duplicates++; continue; }
            seen.add(key);
            const inCopy = have.get(key) || (tr.title && (others.find((o) => matchScore(o, tr) > 0) || {}).id) || null;
            if (inCopy) { prev = inCopy; continue; }
            items.push({
                key, id: tr.id || null, title: tr.title || '', artist: tr.artist || '', album: tr.album || '', cover: tr.cover || '',
                why: gone.has(key) ? 'removed' : 'notAdded', url: 'https://open.spotify.com/track/' + key, prev,
            });
            continue;
        }
        const x = byIndex.get(index) || { why: 'missing', title: '', artist: '' };
        const g = x.title ? ghost(x) : null;
        if (g && g.id && have.has(songKey(g.id))) { prev = have.get(songKey(g.id)); continue; }
        const m = /^spotify:(episode|track):(.+)$/.exec(String(x.uri || ''));
        items.push({
            key: 'row' + index, id: (g && g.id) || null, title: x.title || '', artist: x.artist || '', album: x.album || '', cover: x.cover || '',
            why: x.title && g && gone.has(songKey(g.id)) ? 'removed' : (['local', 'episode', 'unavailable'].includes(x.why) ? x.why : 'missing'),
            url: m ? `https://open.spotify.com/${m[1]}/${m[2]}` : '', prev,
        });
    }
    const total = Number(read && read.total) || rows.length;
    return { total, copy: copyList.length, duplicates, notRead: Math.max(0, total - rows.length), items: items.slice(0, max) };
}

/**
 * What a copy still misses, as the page draws it: the gaps kept at the last pass, less the songs it holds
 * now (added back since). `ids`: the copy's track ids now. Null when nothing is missing or nothing is known.
 */
export function gapsNow(gaps, ids) {
    if (!gaps || !Array.isArray(gaps.items)) return null;
    const now = new Set((ids || []).map(songKey));
    const items = gaps.items.filter((it) => !(it.id && now.has(songKey(it.id))));
    const n = items.length + (Number(gaps.notRead) || 0);
    return n ? { ...gaps, items, n } : null;
}

/** The gaps of a Kaona copy (`sp_…`) kept on this device by the last pass, or null. No Spotify call. */
export async function readGaps(db, playlistId) {
    if (!db || !String(playlistId || '').startsWith('sp_')) return null;
    const all = await db.settings.get(GAPS_KEY, null).catch(() => null);
    return (all && all[String(playlistId).slice(3)]) || null;
}

/**
 * A missing song put back in its copy (« Réessayer » on the page): at its place after `item.prev`, quietly (it
 * is at Spotify already, nothing to send there). A song of the playlist this device no longer knows (after a
 * restart) is read again from Spotify first, on this click only; a row known by name comes as its named song.
 * Returns true when the copy holds it.
 */
export async function restoreMissing({ library, db, playlistId, item }) {
    const kid = String(playlistId || '');
    if (!library || !item || !kid.startsWith('sp_')) return false;
    let id = item.id;
    if (!id && item.title && typeof library.namedTrack === 'function') {
        const g = library.namedTrack({ title: item.title, artist: item.artist, album: item.album || '', cover: item.cover || '' });
        id = g && g.id;
    }
    if (!id) return false;
    if (!String(id).startsWith('named:') && typeof library.getTrackSync === 'function' && !library.getTrackSync(id)) {
        const kept = db ? await db.settings.get(GAPS_KEY, null).catch(() => null) : null;
        const listId = kept && kept[kid.slice(3)] && kept[kid.slice(3)].listId;
        if (listId && typeof library.serverPlaylistTracks === 'function') await library.serverPlaylistTracks(listId).catch(() => {});
    }
    const ids = await library.playlistItemIds(kid);
    const after = item.prev ? ids.indexOf(item.prev) : -1;
    await library.addToPlaylist(kid, [id], { quiet: true, ...(after >= 0 ? { at: after + 1 } : {}) });
    return (await library.playlistItemIds(kid)).includes(id);
}

/**
 * An equivalent of a missing song kept in its copy (gap-fill.js, « Valider »): put at its place after `item.prev`,
 * quietly (nothing goes to Spotify), and kept as the twin of the Spotify song it stands for (the state's `w`, synced),
 * so the next pass counts it as that song: never missing again, never added again. A row with no Spotify song
 * (a local file, an episode) has no twin: the song is put in only. Returns true when the copy holds it.
 */
export async function keepEquivalent({ library, db, playlistId, item, trackId }) {
    const kid = String(playlistId || '');
    if (!library || !item || !trackId || !kid.startsWith('sp_')) return false;
    const ids = await library.playlistItemIds(kid);
    const after = item.prev ? ids.indexOf(item.prev) : -1;
    await library.addToPlaylist(kid, [trackId], { quiet: true, ...(after >= 0 ? { at: after + 1 } : {}) });
    const m = /open\.spotify\.com\/track\/([A-Za-z0-9]+)/.exec(String(item.url || ''));
    const spotifyKey = item.key && !String(item.key).startsWith('row') ? String(item.key) : m ? m[1] : '';
    if (spotifyKey && db) await saveState(db, { [kid.slice(3)]: { m: 0, k: 0, w: { [songKey(trackId)]: spotifyKey } } }).catch(() => {});
    // No longer missing on this device's page (the gaps kept by the last pass, GAPS_KEY).
    if (db) {
        const kept = await db.settings.get(GAPS_KEY, null).catch(() => null);
        const g = kept && kept[kid.slice(3)];
        if (g && Array.isArray(g.items)) await db.settings.set(GAPS_KEY, { ...kept, [kid.slice(3)]: { ...g, items: g.items.filter((x) => x.key !== item.key), copy: (Number(g.copy) || 0) + 1 } }).catch(() => {});
    }
    return (await library.playlistItemIds(kid)).includes(trackId);
}

/** The explanation, a line of the log (French, as the rest of it). */
export function explainLine(title, e) {
    const parts = [];
    if (e.duplicates) parts.push(`${e.duplicates} doublon(s) gardé(s) une fois`);
    if (e.local) parts.push(`${e.local} fichier(s) local(aux) de Spotify, gardé(s) par leur nom`);
    if (e.episode) parts.push(`${e.episode} épisode(s) de podcast, gardé(s) par leur nom`);
    if (e.unavailable) parts.push(`${e.unavailable} titre(s) retiré(s) du catalogue, gardé(s) par leur nom`);
    if (e.missing) parts.push(`${e.missing} ligne(s) vide(s), sans nom`);
    if (e.notRead) parts.push(`${e.notRead} ligne(s) non lue(s)`);
    return `${title} : ${e.total} à Spotify, ${e.copy} dans Kaolu` + (parts.length ? ` (${parts.join(', ')})` : '');
}

/**
 * Spotify's songs and its other rows in its order, as the pass compares them: `tracks`, the library's songs
 * of the playlist (Spotify's order, rows without a song left out); `extras`, those rows (`after`: how many
 * songs come before each); `ghost(extra)`: its named song in Kaona, or null.
 */
export function interleave(tracks, extras, ghost) {
    const out = [];
    const xs = (extras || []).slice().sort((a, b) => (a.after - b.after) || (a.index - b.index));
    let j = 0;
    const take = (upto) => {
        while (j < xs.length && xs[j].after <= upto) {
            const g = ghost(xs[j]);
            if (g && g.id) out.push({ id: g.id, addedAt: xs[j].addedAt || 0, title: g.title, artist: g.artist, durationMs: g.durationMs || 0, ghost: true });
            j++;
        }
    };
    for (const [i, tr] of (tracks || []).entries()) {
        take(i);
        out.push({ id: tr.id, addedAt: tr.addedAt, title: tr.title, artist: tr.artist, durationMs: tr.durationMs || 0 });
    }
    take(Infinity);
    return out;
}

/** The names a song is searched by in Spotify's catalogue, best first (its ISRC, then title and artist). */
export function twinQueries(track) {
    const out = [];
    if (track && track.isrc) out.push(`isrc:${String(track.isrc).trim()}`);
    const title = cleanTitle(String((track && track.title) || '').replace(/\.(m4a|mp3|wav|flac|aiff?|ogg)$/i, '')).replace(/["]/g, '').trim();
    const artist = artistNames(track && track.artist)[0] || '';
    if (title) out.push(artist ? `track:${title} artist:${artist}` : `track:${title}`);
    return out;
}

/** The Spotify song of a search that is `track` (match.js), or null. */
export function pickTwin(track, songs, { byIsrc = false } = {}) {
    let best = null;
    let score = 0;
    for (const s of songs || []) {
        if (!s || !s.id) continue;
        const cand = { title: s.title, artist: s.artist, albumArtist: s.albumArtist, durationMs: (Number(s.duration) || 0) * 1000 };
        if (byIsrc && track.isrc && s.isrc && String(s.isrc).toUpperCase() === String(track.isrc).toUpperCase()) return s;
        const sc = matchScore(track, cand);
        if (sc > score) { score = sc; best = s; }
    }
    return best;
}

/** The mirror state read from the device, merged with `mine` and written back (no other pass's change lost). */
async function saveState(db, mine) {
    const now = (await db.settings.get(MIRROR_KEY, null)) || {};
    const merged = mergeMirrors(now, mine);
    await db.settings.set(MIRROR_KEY, merged);
    return merged;
}

export function createSpotifyMirror({ library, kaona, db, wait = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {}, toast = null, pushDelay = 1500 }) {
    let running = null;
    let timer = null;
    // A word to him: a toast where main.js gives one, else the log.
    const say = (m, ms = 6000) => { if (typeof toast === 'function') { try { toast(m, ms); return; } catch { /* no screen */ } } log(m); };
    // Passes and pushes one after the other: a push never reads a copy a pass is writing.
    let chain = Promise.resolve();
    const serial = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
    // A pass holds the line one playlist at a time (19 Nov.: a whole pass, minutes over his many playlists, kept
    // the songs he had just added from reaching Spotify): a push waits for one playlist at most.
    const take = () => { let release; const held = new Promise((r) => { release = r; }); const before = chain; chain = chain.then(() => held); return before.then(() => release); };
    // The state as known here, for spotifyIdOf (sync): read at start, kept after each change.
    let known = {};
    db.settings.get(MIRROR_KEY, null).then((v) => { known = mergeMirrors(known, v || {}); }).catch(() => {});

    const spotify = () => {
        const sp = library.spotifyServer;
        const c = sp && typeof library.clientOf === 'function' ? library.clientOf(sp.id) : null;
        return sp && c ? { sp, c } : null;
    };
    const spotifyListOf = (sp, subId) => (typeof library.serverPlaylistsOf === 'function' ? library.serverPlaylistsOf(sp.id) : []).find((p) => p && p.subId === subId) || null;
    const sidOfWith = (state, subId) => (tid) => {
        const own = typeof library.spotifySongId === 'function' ? library.spotifySongId(tid) : null;
        if (own) return own;
        const w = state[subId] && state[subId].w;
        return (w && w[songKey(tid)]) || null;
    };

    async function pass() {
        if (!isOwner(kaona) || spotifyBlocked('playlists')) return { made: 0, added: 0 };
        const sp = library.spotifyServer;
        if (!sp || typeof library.serverPlaylistsOf !== 'function') return { made: 0, added: 0 };
        const lists = library.serverPlaylistsOf(sp.id).filter((p) => p && p.subId && p.subId !== LIKED_ID && !p.locked && !p.folder);
        if (!lists.length) return { made: 0, added: 0 };
        // The account's playlists first: a copy made on another device is here, not made twice.
        await library.syncPlaylists();
        let state = mergeMirrors(known, (await db.settings.get(MIRROR_KEY, null)) || {});
        const snaps = { ...((await db.settings.get(SNAPS_KEY, null)) || {}) };
        const gaps = { ...((await db.settings.get(GAPS_KEY, null)) || {}) };
        let gapsChanged = false;
        const c = typeof library.clientOf === 'function' ? library.clientOf(sp.id) : null;
        const out = { made: 0, added: 0 };
        let changed = false;
        for (const p of lists) {
            if (spotifyBlocked('playlists')) break;
            const release = await take();
            try {
            const kid = mirrorId(p.subId);
            const here = library.playlistById(kid);
            const st = state[p.subId] || null;
            // Made once, not here after the account's sync: he deleted it. Not made again.
            if (!here && st && st.k) continue;
            // Renamed at Spotify: the copy follows, unless he named it himself in Kaona (planName).
            if (here && p.title && (!st || st.t !== p.title)) {
                const name = planName({ kaonaTitle: here.title, spotifyTitle: p.title, last: st && st.t });
                if (name) { try { await library.renamePlaylist(kid, name); } catch (e) { log(`${p.title} : ${e.message || e}`); } }
                if (name || !st || !st.t) { state = mergeMirrors(state, { [p.subId]: { ...(st || {}), t: p.title, ta: Date.now() } }); changed = true; }
            }
            // Read already, unchanged at Spotify since (and mended once since 18 Nov.), its gaps known here.
            if (here && st && (Number(st.v) || 0) >= VERSION && p.snapshot && snaps[p.subId] === p.snapshot && gaps[p.subId]) continue;
            let tracks;
            try { tracks = await library.serverPlaylistTracks(p.id, { fresh: true }); } catch (e) { log(`${p.title} : ${e.message || e}`); continue; }
            // The rows Spotify has no song for, from this very read (not from a list kept from before).
            const read = c && typeof c.playlistRows === 'function' ? c.playlistRows(p.subId) : null;
            const fresh = read && read.rows.filter(Boolean).length === tracks.length;
            const extras = fresh ? read.extras : [];
            const ghost = (x) => (x.title && typeof library.namedTrack === 'function' ? library.namedTrack({ title: x.title, artist: x.artist, album: x.album || '', durationMs: (Number(x.duration) || 0) * 1000 }) : null);
            const current = interleave(tracks, extras, ghost);
            const existing = here ? await library.playlistItemIds(kid) : null;
            const stNow = state[p.subId] || null;
            // The copy's songs of other sources, by name: a Spotify song that is one of them is not added again.
            let others = null;
            if (existing && typeof library.playlistTracks === 'function') {
                const copy = await library.playlistTracks(kid).catch(() => []);
                const sidOf = sidOfWith(state, p.subId);
                others = copy.filter((x) => x && !x.unavailable && x.title && !sidOf(x.id) && !String(x.id).startsWith('named:'));
            }
            const plan = planMirror({
                current, existing, mark: stNow ? Number(stNow.m) : null,
                twins: stNow && stNow.w, others, removed: stNow && stNow.x,
                // Mended once (a copy whose state is here, older than the version 2); one made elsewhere waits
                // for its state. Then only what Spotify adds after the mark: other devices' older builds do not
                // keep what he takes out (`x`), so mending at each read would bring their removals back.
                reconcile: !!(here && stNow && stNow.k && (Number(stNow.v) || 0) < VERSION),
            });
            if (!here) {
                // Not first: a copy keeps its place among Spotify's (library.js inKaonaOrder).
                await library.createPlaylistWithId(kid, p.title, { first: false });
                out.made++;
            }
            if (plan.add.length) {
                if (!existing) {
                    const r = await library.addToPlaylist(kid, plan.add, { quiet: true });
                    out.added += r.added;
                } else {
                    for (const b of placeMissing({ existing, current, add: plan.add, twins: stNow && stNow.w })) {
                        const r = await library.addToPlaylist(kid, b.ids, { quiet: true, ...(b.at !== null ? { at: b.at } : {}) });
                        out.added += r.added;
                    }
                }
            }
            if (fresh) {
                const count = (await library.playlistItemIds(kid)).length;
                const e = explainCount({ total: read.total, rows: read.rows, extras: read.extras, copy: count });
                if (e.copy !== e.total || plan.add.length) log(explainLine(p.title, e));
                // What the copy still misses, and why, for its page (« X titres manquants »).
                const copyNow = typeof library.playlistTracks === 'function' ? await library.playlistTracks(kid).catch(() => null) : null;
                if (copyNow) {
                    const g = missingSongs({ tracks, read, copy: copyNow, twins: stNow && stNow.w, removed: stNow && stNow.x, ghost });
                    gaps[p.subId] = { at: Date.now(), listId: p.id, total: g.total, copy: g.copy, duplicates: g.duplicates, notRead: g.notRead, items: g.items };
                    gapsChanged = true;
                }
            }
            state = mergeMirrors(state, { [p.subId]: { m: plan.mark, k: 1, v: VERSION, ...(here ? {} : { t: p.title, ta: Date.now() }) } });
            if (p.snapshot) snaps[p.subId] = p.snapshot;
            changed = true;
            } finally { release(); }
            // Gentle with Spotify's quota (a development app): one playlist at a time.
            await wait(400);
        }
        if (changed) {
            known = await saveState(db, state);
            await db.settings.set(SNAPS_KEY, snaps);
        }
        if (gapsChanged) await db.settings.set(GAPS_KEY, gaps).catch(() => {});
        if (out.made || out.added) log(`copies Kaolu de Spotify : ${out.made} créée(s), ${out.added} titre(s) ajouté(s)`);
        return out;
    }


    // ----- Kaona → Spotify -----------------------------------------------------------------------------
    const pending = new Map(); // copy id -> { adds: Set, moves: Set, timer }
    const toldNoTwin = new Set(); // the songs said « Kaona only » already (once a session)
    let toldPause = 0;

    // His Kaona song as the catalogue knows it: its ISRC, else its title and artist; null when none is it.
    async function findTwin(c, track) {
        if (!track || !track.title || typeof c.catalogSearch !== 'function') return null;
        for (const [i, q] of twinQueries(track).entries()) {
            const songs = await c.catalogSearch(q, { limit: 10 });
            const hit = pickTwin(track, songs, { byIsrc: i === 0 && !!track.isrc });
            if (hit) return hit;
        }
        return null;
    }

    function failed(e, title) {
        if (e && (e.quota || e.status === 429)) {
            if (Date.now() - toldPause > 10 * 60000) { toldPause = Date.now(); say(t('mirror.push.paused', { title })); }
        } else if (e && (e.status === 403 || e.status === 401)) say(t('mirror.push.scope', { title }), 8000);
        else say(t('mirror.push.failed', { title, msg: (e && e.message) || String(e) }));
    }

    async function flush(kid) {
        const job = pending.get(kid);
        pending.delete(kid);
        if (!job || !isOwner(kaona)) return;
        const subId = String(kid).slice(3);
        const s = spotify();
        if (!s || typeof s.c.addToPlaylist !== 'function') return;
        const list = spotifyListOf(s.sp, subId);
        if (!list || list.locked) return;
        const title = (library.playlistById(kid) || {}).title || list.title || 'Spotify';
        if (spotifyBlocked('playlists')) { failed({ quota: true }, title); return; }
        let state = mergeMirrors(known, (await db.settings.get(MIRROR_KEY, null)) || {});
        const twins = {};
        try {
            const kaonaIds = await library.playlistItemIds(kid);
            const inCopy = new Set(kaonaIds);
            const adds = [...job.adds].filter((tid) => inCopy.has(tid));
            const moves = [...job.moves].filter((tid) => inCopy.has(tid) && !job.adds.has(tid));
            if (!adds.length && !moves.length) return;
            // Spotify's rows as they are now: the places of an add and of a move count every row.
            await library.serverPlaylistTracks(list.id, { fresh: true });
            const read = typeof s.c.playlistRows === 'function' ? s.c.playlistRows(subId) : null;
            const rows = read ? read.rows : null;
            const baseSid = sidOfWith(state, subId);
            const sidOf = (tid) => baseSid(tid) || twins[songKey(tid)] || null;
            let copyTracks = null;
            const trackOf = async (tid) => {
                const t0 = library.getTrackSync(tid);
                if (t0) return t0;
                if (!copyTracks) copyTracks = await library.playlistTracks(kid).catch(() => []);
                return copyTracks.find((x) => x.id === tid) || null;
            };
            const noTwin = [];
            let pushed = 0;
            for (const tid of kaonaIds.filter((x) => job.adds.has(x))) {
                let sid = sidOf(tid);
                if (!sid) {
                    const tr = await trackOf(tid);
                    const hit = await findTwin(s.c, tr);
                    if (!hit) { if (!toldNoTwin.has(tid)) { toldNoTwin.add(tid); noTwin.push((tr && tr.title) || tid); } continue; }
                    sid = hit.id;
                    twins[songKey(tid)] = sid;
                }
                const ids = await library.playlistItemIds(kid);
                const index = ids.indexOf(tid);
                // At Spotify already (added there too, or twice in Kaona's sense): put in its place, not added twice.
                if (rows && rows.includes(sid)) { moves.push(tid); continue; }
                const position = rows && index >= 0 ? pushPosition({ kaonaIds: ids, index, rows, sidOf }) : null;
                await s.c.addToPlaylist(subId, [sid], position === null ? {} : { position });
                pushed++;
                if (rows) rows.splice(position === null ? rows.length : position, 0, sid);
            }
            if (rows) {
                for (const tid of moves) {
                    const ids = await library.playlistItemIds(kid);
                    const index = ids.indexOf(tid);
                    if (index < 0) continue;
                    const mv = planMove({ kaonaIds: ids, index, rows, sidOf });
                    if (!mv) continue;
                    await s.c.reorderPlaylist(subId, mv);
                    const [x] = rows.splice(mv.from, 1);
                    rows.splice(mv.before > mv.from ? mv.before - 1 : mv.before, 0, x);
                }
            }
            // Said when it is done (19 Nov.: he could not tell whether it had gone to Spotify).
            if (pushed) { log(`${title} : ${pushed} titre(s) ajouté(s) à Spotify`); say(t('mirror.push.done', { n: pushed, title }), 3500); }
            if (noTwin.length) say(noTwin.length === 1 ? t('mirror.push.noTwin', { song: noTwin[0], title }) : t('mirror.push.noTwins', { n: noTwin.length, title }));
        } catch (e) {
            log(`${title} : ${e.message || e}`);
            failed(e, title);
        } finally {
            if (Object.keys(twins).length) known = await saveState(db, { ...state, [subId]: { ...(state[subId] || {}), w: { ...((state[subId] && state[subId].w) || {}), ...twins } } }).catch(() => known);
        }
    }

    /** What library.js tells of a copy's change (setPlaylistMirror). Never waited for: the Kaona change stands. */
    function edited({ id, op, trackIds = [], spotifyIds = [] }) {
        if (!String(id).startsWith('sp_')) return;
        const subId = String(id).slice(3);
        if (op === 'remove') {
            // Never back from Spotify: its key (and its twin's) kept in the synced state.
            const keys = [...trackIds.map(songKey), ...spotifyIds.map(String)];
            const job = pending.get(id);
            if (job) for (const tid of trackIds) { job.adds.delete(tid); job.moves.delete(tid); }
            known = mergeMirrors(known, { [subId]: { m: 0, k: 1, x: keys } });
            serial(() => saveState(db, { [subId]: { m: 0, k: 1, x: keys } }).then((v) => { known = v; })).catch(() => {});
            return;
        }
        if (op !== 'add' && op !== 'move') return;
        const job = pending.get(id) || { adds: new Set(), moves: new Set(), timer: 0 };
        for (const tid of trackIds) (op === 'add' ? job.adds : job.moves).add(tid);
        // A drag adds then moves at once: both go to Spotify as one, when he lets go.
        clearTimeout(job.timer);
        job.timer = setTimeout(() => { serial(() => flush(id)).catch((e) => log('erreur : ' + (e.message || e))); }, pushDelay);
        pending.set(id, job);
    }

    /** The Spotify song that stands for a song of a copy at Spotify (removeAtSpotify): its twin, or one by name. */
    function spotifyIdOf(playlistId, trackId) {
        const subId = String(playlistId).slice(3);
        const w = known[subId] && known[subId].w;
        if (w && w[songKey(trackId)]) return w[songKey(trackId)];
        // Pushed from another device, its twin not here yet: the song of the same name at Spotify.
        const s = spotify();
        const list = s && spotifyListOf(s.sp, subId);
        // A song known by name only (a local Spotify file, an episode): no Spotify song to take out by name.
        const tr = !String(trackId).startsWith('named:') && library.getTrackSync && library.getTrackSync(trackId);
        const there = list && typeof library.cachedPlaylistTracks === 'function' ? library.cachedPlaylistTracks(list.id) : null;
        if (!tr || !there) return null;
        const hit = there.find((x) => matchScore(tr, x) > 0);
        return hit ? songKey(hit.id) : null;
    }

    if (typeof library.setPlaylistMirror === 'function') library.setPlaylistMirror({ edited, spotifyIdOf });

    /** One pass at a time; a second asked meanwhile waits for the first. */
    function run() {
        if (!running) running = pass().catch((e) => { log('erreur : ' + (e.message || e)); return { made: 0, added: 0 }; }).finally(() => { running = null; });
        return running;
    }

    // His likes and playlists changed on Spotify, read while the window is shown (spotify-watch.js); a
    // playlist list that changed starts a pass (the same one: run() never runs two).
    const watch = createSpotifyWatch({ library, log, onPlaylists: () => { run(); } });

    /** 20 s after start, then every 30 minutes; and when his Spotify playlists change (watch). */
    function start() {
        if (timer) return;
        setTimeout(() => { run(); }, 20000);
        timer = setInterval(() => { run(); }, 30 * 60 * 1000);
        watch.start();
    }

    /** Every push waiting, now (the tests). */
    async function flushAll() {
        for (const [id, job] of [...pending]) { clearTimeout(job.timer); await serial(() => flush(id)); }
    }

    return { run, start, edited, spotifyIdOf, flushAll, watch };
}

/**
 * The name a Kaona copy takes when its Spotify playlist is renamed (« AUBE » renamed
 * « Crépuscule » at Spotify stayed « AUBE »). `last`: the Spotify name it was given last (none: copies made
 * before this, they take Spotify's once). A copy he renamed in Kaona (not `last` any more) keeps his name.
 * Returns the new name, or null.
 */
export function planName({ kaonaTitle, spotifyTitle, last }) {
    const sp = String(spotifyTitle || '').trim();
    if (!sp || sp === kaonaTitle) return null;
    if (last && kaonaTitle !== last) return null;
    if (last && sp === last) return null;
    return sp;
}

/** The Spotify playlists that have their Kaona copy here: their ids (`splaylist:…`), left out of the lists. */
export function mirroredIds(library) {
    const out = new Set();
    if (!library || typeof library.serverPlaylistsOf !== 'function') return out;
    const sp = library.spotifyServer;
    if (!sp) return out;
    const kaonaIds = new Set((library.playlists || []).map((p) => p.id));
    for (const p of library.serverPlaylistsOf(sp.id)) if (kaonaIds.has(mirrorId(p.subId))) out.add(p.id);
    return out;
}
