// What was played lately, for Home's grid: albums, playlists, mixes and
// single songs, the latest first, the same on every device. Each time the
// player starts something new, the device notes it (its kind, a reference
// the other devices understand, its title and cover) in `home:recent`, a
// setting that follows the Kaolu Account (settings-sync.js). Another device turns
// the reference back into its own album, playlist or song; what it does not
// have (a file of this computer) is left out there.
//
//   note(state)        from the player's changes: the context playing now
//   list()             [{ kind, ref, title, sub, cover, at }], latest first
//   resolve(entry)     { route } or { trackId } on this device, or null
//   leaveSpotify()     strict Spotify: what is kept of it goes (see below)
//
// While Spotify is strict (spotify-strict.js), a song Spotify plays notes nothing, whatever it was started from;
// what was kept of Spotify before is not listed, and leaves the device then the account (app.js calls
// leaveSpotify once the account is known, main.js when another device's list arrives).

import { t } from './i18n.js';
import { accountCover } from './share-card.js';
import { strictOn, strictTrack } from './spotify-strict.js';
import { recentsWithoutSpotify } from './spotify-purge.js';

const KEY = 'home:recent';
const MAX = 16; // the account keeps a setting under 16 KB (kaona-api settings.js)
const MAX_SONGS = 6;

// An album and a server's playlist carry their server and their id there as a song does (`album:sub:<server>:<id>`,
// `splaylist:<server>:<id>`, library.js): they travel as a song's reference would, and their kind says what they are.
const asSong = (id) => String(id).replace(/^album:(?=sub:)/, '').replace(/^splaylist:/, 'sub:');
const albumOf = (id) => (id.startsWith('sub:') ? 'album:' + id : id);
const serverPlaylistOf = (id) => id.replace(/^sub:/, 'splaylist:');

export function createRecentContexts({ library, db }) {
    let lastSig = '';

    // The player's context as a reference: album:… playlist:… a mix, or the song.
    function entryOf(st) {
        const td = st && st.trackData;
        if (!st || !st.track || !td) return null;
        const key = String((st.ctx && st.ctx.key) || '');
        const title = (st.ctx && st.ctx.title) || '';
        // While Spotify is strict, its albums and playlists are not noted, even from another source's song.
        const ref = (id) => { const r = library.portableRef(asSong(id)); return r && !(strictOn() && isSpotifyRef(r)) ? r : null; };
        let m;
        if ((m = /^album:(.+)$/.exec(key))) {
            const al = library.albumById(m[1]);
            const r = ref(m[1]);
            if (al && r) return { kind: 'album', ref: r, title: al.title, sub: al.artist || '', cover: al.cover || td.cover || '' };
        }
        if ((m = /^playlist:(.+)$/.exec(key))) {
            const id = m[1];
            const local = library.playlistById(id);
            const server = !local && library.serverPlaylistById ? library.serverPlaylistById(id) : null;
            const r = local ? id : ref(id);
            if ((local || server) && r) return { kind: local ? 'playlist' : 'server-playlist', ref: r, title: (local || server).title, sub: 'Playlist', cover: (server && server.cover) || td.cover || '' };
        }
        if (key === 'mix:daily' || key === 'mix:discover' || key === 'mix:liked') {
            return { kind: 'mix', ref: key, title: title || (key === 'mix:liked' ? t('common.liked') : 'Mix'), sub: 'Mix', cover: td.cover || '' };
        }
        // Anything else (search, a radio, Récents…): the song itself, not a
        // file of this device (its path means nothing elsewhere).
        const r = library.portableRef(st.track);
        return r && !r.startsWith('local:') ? { kind: 'track', ref: r, title: td.title || '', sub: td.artist || '', cover: td.cover || '' } : null;
    }

    // An entry as it may be kept and sent: its cover without a server's credentials (a Subsonic or a Plex
    // cover address carries them). Old entries, and the ones another device sent, are cleaned the same way.
    const safe = (x) => {
        if (!x || typeof x !== 'object' || !x.cover) return x;
        const cover = accountCover(x.cover);
        return cover === x.cover ? x : { ...x, cover };
    };

    const isSpotifyRef = (ref) => typeof library.spotifySongId === 'function' && !!library.spotifySongId(ref);
    const allowed = (all) => (strictOn() ? recentsWithoutSpotify(all, isSpotifyRef) : all);

    async function list() {
        const all = (await db.settings.get(KEY, [])) || [];
        return Array.isArray(all) ? allowed(all.map(safe)) : [];
    }

    // One write at a time: each reads the list, then writes it back.
    let turn = Promise.resolve();
    const inTurn = (fn) => { const p = turn.then(fn); turn = p.catch(() => {}); return p; };

    // What is already kept (entries written before 2 Dec. 2026 could hold such an address): written back
    // clean once, so that the settings' sync stops sending them. Returns whether anything changed.
    async function clean() {
        const raw = (await db.settings.get(KEY, [])) || [];
        if (!Array.isArray(raw)) return false;
        const next = raw.map(safe);
        if (!next.some((x, i) => x !== raw[i])) return false;
        await db.settings.set(KEY, next);
        return true;
    }
    const cleaned = inTurn(clean).catch(() => false);

    // Strict Spotify: the list written back without it, so that the account's copy follows. Nothing for the
    // administrator, nor while the account is not known. Returns whether anything changed.
    const leaveSpotify = () => inTurn(async () => {
        const raw = strictOn() ? await db.settings.get(KEY, []) : null;
        if (!Array.isArray(raw)) return false;
        const next = allowed(raw);
        if (next === raw) return false;
        await db.settings.set(KEY, next);
        return true;
    });

    // Called on every player change: only a new context counts.
    async function note(st) {
        if (!st || !st.playing) return;
        if (strictTrack(st.trackData) || (strictOn() && typeof library.getTrackSync === 'function' && strictTrack(library.getTrackSync(st.track)))) return;
        const e = entryOf(st);
        if (!e) return;
        const sig = e.kind + '|' + e.ref;
        if (sig === lastSig) return;
        lastSig = sig;
        await inTurn(() => add(e));
    }

    async function add(e) {
        const all = (await list()).filter((x) => !(x.kind === e.kind && x.ref === e.ref));
        // A cover of this device only (a file's) means nothing elsewhere; a server's with its credentials
        // in the address never leaves the device (the other device has the album or the song: its own cover).
        const cover = accountCover(e.cover);
        const short = (s, n) => String(s || '').slice(0, n);
        // Songs started one by one never push the playlists out: six of them at most.
        let songs = 0;
        const next = [{ ...e, title: short(e.title, 80), sub: short(e.sub, 60), cover, at: Date.now() }, ...all]
            .filter((x) => x.kind !== 'track' || ++songs <= MAX_SONGS);
        await db.settings.set(KEY, next.slice(0, MAX));
    }

    // This device's album, playlist or song for an entry, or null.
    function resolve(e) {
        if (!e || !e.ref) return null;
        if (e.kind === 'mix') return { route: e.ref === 'mix:daily' ? '/mix/daily' : e.ref === 'mix:discover' ? '/mix/discover' : '/liked' };
        if (e.kind === 'playlist') return library.playlistById(e.ref) ? { route: '/playlist/' + encodeURIComponent(e.ref) } : null;
        const id = library.idFromRef(e.ref);
        if (!id) return null;
        if (e.kind === 'track') return { trackId: id };
        if (e.kind === 'album') { const al = albumOf(id); return library.albumById(al) ? { route: '/album/' + encodeURIComponent(al) } : null; }
        if (e.kind === 'server-playlist') { const pl = serverPlaylistOf(id); return library.serverPlaylistById && library.serverPlaylistById(pl) ? { route: '/server-playlist/' + encodeURIComponent(pl) } : null; }
        return null;
    }

    return { note, list, resolve, entryOf, cleaned, leaveSpotify };
}
