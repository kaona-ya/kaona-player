// What was played lately, for Home's grid: albums, playlists, mixes and
// single songs, the latest first, the same on every device. Each time the
// player starts something new, the device notes it (its kind, a reference
// the other devices understand, its title and cover) in `home:recent`, a
// setting that follows the Kaona ID (settings-sync.js). Another device turns
// the reference back into its own album, playlist or song; what it does not
// have (a file of this computer) is left out there.
//
//   note(state)        from the player's changes: the context playing now
//   list()             [{ kind, ref, title, sub, cover, at }], latest first
//   resolve(entry)     { route } or { trackId } on this device, or null

import { t } from './i18n.js';
import { accountCover } from './share-card.js';

const KEY = 'home:recent';
const MAX = 16; // the account keeps a setting under 16 KB (kaona-api settings.js)
const MAX_SONGS = 6;

export function createRecentContexts({ library, db }) {
    let lastSig = '';

    // The player's context as a reference: album:… playlist:… a mix, or the song.
    function entryOf(st) {
        const td = st && st.trackData;
        if (!st || !st.track || !td) return null;
        const key = String((st.ctx && st.ctx.key) || '');
        const title = (st.ctx && st.ctx.title) || '';
        const ref = (id) => library.portableRef(id) || (String(id).startsWith('p') ? String(id) : null);
        let m;
        if ((m = /^album:(.+)$/.exec(key))) {
            const al = library.albumById(m[1]);
            const r = library.portableRef(m[1]);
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

    async function list() {
        const all = (await db.settings.get(KEY, [])) || [];
        return Array.isArray(all) ? all.map(safe) : [];
    }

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
    const cleaned = Promise.resolve().then(clean).catch(() => false);

    // Called on every player change: only a new context counts.
    async function note(st) {
        if (!st || !st.playing) return;
        const e = entryOf(st);
        if (!e) return;
        const sig = e.kind + '|' + e.ref;
        if (sig === lastSig) return;
        lastSig = sig;
        await cleaned; // never a write of the start's cleaning over this one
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
        if (e.kind === 'album') return library.albumById(id) ? { route: '/album/' + encodeURIComponent(id) } : null;
        if (e.kind === 'server-playlist') return library.serverPlaylistById && library.serverPlaylistById(id) ? { route: '/server-playlist/' + encodeURIComponent(id) } : null;
        if (e.kind === 'track') return { trackId: id };
        return null;
    }

    return { note, list, resolve, entryOf, cleaned };
}
