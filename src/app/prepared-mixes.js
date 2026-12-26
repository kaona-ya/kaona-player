// The mixes made at night by kaona-api (its mixes.js: a phone takes many
// seconds to make them): Mix du jour, Découvertes du jour,
// the forgotten classics and the new releases, ready when Kaona opens. Read
// once a day (GET /v1/me/mixes), kept on the device (`mixes:prepared`) for a
// restart without network. A mix of another day, a source not on this device
// or no account: null, and the device makes its own (radio.js, as before).
//
// The other way, the pool of his playlists (radio.js readPool) goes to the
// account once a day, as account references and snapshots (never a secret):
// the night makes the next Mix du jour from it.

import { accountCover } from './share-card.js';

const KEPT = 'mixes:prepared';
const SENT = 'mixes:poolSent';
const day = () => Math.floor(Date.now() / 86400000);
// Past this, the device reads its playlists again behind and sends them.
const POOL_STALE_MS = 3 * 86400000;

// A snapshot as sent: plain values only, no long text (kaona-api keeps 2 000
// characters of JSON per song at most), and no address that carries a
// server's credentials (a Subsonic or Plex cover: share-card.js accountCover).
export function slimSnapshot(t) {
    const out = {};
    for (const [k, v] of Object.entries(t || {})) {
        if (v == null || typeof v === 'object' || typeof v === 'function') continue;
        if (typeof v === 'string' && v.length > 300) continue;
        if (typeof v === 'string' && /^https?:\/\//i.test(v) && !accountCover(v)) continue;
        out[k] = v;
    }
    return out;
}

export function createPreparedMixes({ kaona, db = null, library, timeoutMs = 5000 }) {
    let memo = null; // { day, data }
    let reading = null;
    const signedIn = () => !!(kaona && typeof kaona.mixes === 'function' && (typeof kaona.isSignedIn !== 'function' || kaona.isSignedIn()));

    async function load() {
        if (memo && memo.day === day()) return memo.data;
        if (!signedIn()) return null;
        if (!reading) {
            reading = (async () => {
                let data = null;
                try {
                    data = await Promise.race([kaona.mixes(), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), timeoutMs))]);
                } catch { /* offline, an older kaona-api: what was kept */ }
                if (data && data.mixes) {
                    if (db) db.settings.set(KEPT, { day: day(), data }).catch(() => {});
                } else if (db) {
                    const k = await Promise.resolve(db.settings.get(KEPT, null)).catch(() => null);
                    data = k && k.data ? k.data : null;
                }
                memo = { day: day(), data };
                return data;
            })().finally(() => { reading = null; });
        }
        return reading;
    }
    // One mix of the day: today's only.
    async function mix(kind) {
        const data = await load();
        const m = data && data.mixes && data.mixes[kind];
        return m && m.day === day() ? m : null;
    }

    const soundcloud = () => {
        const s = library && Array.isArray(library.servers) ? library.servers.find((x) => x.kind === 'soundcloud') : null;
        const c = s && typeof library.clientOf === 'function' ? library.clientOf(s.id) : null;
        return s && c && typeof c.songsFrom === 'function' && typeof library.adoptSongs === 'function' ? { server: s, client: c } : null;
    };
    // SoundCloud's tracks made as him: this device's ids (none without his SoundCloud here).
    function soundcloudIds(tracks) {
        const sc = soundcloud();
        if (!sc || !Array.isArray(tracks) || !tracks.length) return [];
        return library.adoptSongs(sc.server.id, sc.client.songsFrom(tracks));
    }

    return {
        load,
        /// Mix du jour: this device's ids, found from the references and their snapshots.
        async daily() {
            const m = await mix('daily');
            if (!m || !Array.isArray(m.refs)) return null;
            const ids = [];
            for (const ref of m.refs) {
                let id = typeof library.idFromRef === 'function' ? library.idFromRef(ref) : null;
                if (id && !library.getTrackSync(id) && m.snapshots && m.snapshots[ref] && typeof library.adoptSnapshot === 'function') {
                    const t = library.adoptSnapshot(id, m.snapshots[ref]);
                    if (!t) id = null;
                }
                if (id && library.getTrackSync(id)) ids.push(id);
            }
            return ids;
        },
        /// Découvertes du jour: SoundCloud songs, this device's ids.
        async discover() {
            const m = await mix('discover');
            return m ? soundcloudIds(m.tracks) : null;
        },
        /// Nouveautés: SoundCloud's of the last 30 days, as the player's tracks.
        async releases() {
            const m = await mix('releases');
            if (!m) return null;
            return soundcloudIds(m.tracks).map((id) => library.getTrackSync(id)).filter(Boolean);
        },
        /// The forgotten classics ({ name, artist, playcount, ref?, snapshot? }).
        async forgotten() {
            const m = await mix('forgotten');
            return m && Array.isArray(m.tracks) ? m.tracks : null;
        },
        /// Is the account's pool older than a few days (or missing)? Then the
        /// device reads its playlists again behind, for the next night.
        async poolStale() {
            const data = await load();
            if (!data) return false;
            return !data.pool || !data.pool.updatedAt || Date.now() - data.pool.updatedAt > POOL_STALE_MS;
        },
        /// The pool of his playlists (ids of this device) to the account, once a day.
        async sendPool(ids) {
            if (!signedIn() || typeof kaona.putMixPool !== 'function' || typeof library.portableRef !== 'function') return null;
            if (db && Number(await Promise.resolve(db.settings.get(SENT, 0)).catch(() => 0)) === day()) return null;
            const items = [];
            for (const id of ids || []) {
                // Strict Spotify: none of its songs goes into the pool sent to the account.
                if (typeof library.strictSpotify === 'function' && library.strictSpotify(library.getTrackSync(id))) continue;
                const ref = library.portableRef(id);
                const snapshot = typeof library.trackSnapshot === 'function' ? slimSnapshot(library.trackSnapshot(id)) : null;
                if (ref && ref.startsWith('src:') && snapshot && snapshot.title) items.push({ ref, snapshot });
                if (items.length >= 4000) break;
            }
            if (items.length < 30) return null;
            const r = await kaona.putMixPool(items);
            if (db) db.settings.set(SENT, day()).catch(() => {});
            if (memo && memo.data) memo.data = { ...memo.data, pool: { count: r && r.count, updatedAt: Date.now() } };
            return r;
        },
    };
}
