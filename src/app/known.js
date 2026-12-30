// What Lucas already knows, so radios and discoveries leave it out: the
// account's index (kaona-api known.js: his Last.fm top of all time, what the
// devices pushed), plus what this device sees itself (its artists, likes,
// playlists, listens). Read from the account once a day (incremental), and
// this device's own names pushed there once a day, so every device filters
// the same and the server can do its nightly work on it.
//
//   known.artist(name)        he listens to that artist already
//   known.song(artist, title) he knows that song already
//   known.load()              at start (the cache, then the account)
//   known.push()              this device's names, to the account
//   known.nope(track, scope)  « Pas pour moi », for 90 days: 'song' (the default)
//                             leaves that song out of radios and discoveries;
//                             'artist' makes the artist rare there, not gone
//                             (Lucas, 17 nov.: « moins de titres de cet artiste,
//                             mais pas tout le temps »)
//   known.isNope(artist, title)
//
// Keys match the server's (known.js there): the artist folded, the song as
// `artist|title` with brackets and a " - suffix" stripped.

import { fold } from './match.js';

const CACHE = 'known:account';   // { at, artists: [], songs: [] }
const PUSHED = 'known:pushed';    // when this device last pushed
const DAY = 24 * 3600 * 1000;
const MAX_PUSH = 2000;
// « Pas pour moi », a shared setting (settings-sync.js): the same on every device.
const NOPE = 'discover:nope';
const NOPE_DAYS = 90;
const NOPE_MAX = 200;

export const artistKey = (name) => fold(String(name || '').split(/,|&| feat\.? | ft\.? | x /i)[0]);
export function songKey(artist, title) {
    const t = String(title || '').replace(/[([{][^()[\]{}]*[)\]}]/g, ' ').replace(/\s[-–—|]\s.*$/, '');
    return artistKey(artist) + '|' + fold(t);
}

/// An artist set aside still lets about one song in four through, a different quarter each day.
export function artistLetsThrough(sk, day) {
    let h = 2166136261;
    for (const c of String(sk) + '#' + day) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
    return ((h >>> 0) % 4) === 0;
}

export function createKnown({ library, kaona, db }) {
    const artists = new Set();
    const songs = new Set();
    let at = 0;
    let loading = null;
    let nopes = [];          // [{ a: artistKey, s: songKey, at }]
    let nopesRead = false;
    const fresh = (list) => list.filter((x) => x && Date.now() - (x.at || 0) < NOPE_DAYS * DAY);
    async function readNopes() { nopes = fresh((await db.settings.get(NOPE, [])) || []); nopesRead = true; }

    const usable = () => !!(kaona && kaona.isSignedIn && kaona.isSignedIn() && typeof kaona.getKnown === 'function');

    async function load() {
        if (loading) return loading;
        loading = (async () => {
            await readNopes();
            const cached = (await db.settings.get(CACHE, null)) || null;
            if (cached && Array.isArray(cached.artists)) { for (const k of cached.artists) artists.add(k); for (const k of cached.songs || []) songs.add(k); at = cached.at || 0; }
            if (!usable() || Date.now() - at < 12 * 3600 * 1000) return;
            try {
                const r = await kaona.getKnown({ since: at });
                for (const k of r.artists || []) artists.add(k);
                for (const k of r.songs || []) songs.add(k);
                at = r.at || Date.now();
                await db.settings.set(CACHE, { at, artists: [...artists], songs: [...songs].slice(-20000) });
            } catch (e) { console.warn('[connu]', e.message || e); }
        })().finally(() => { loading = null; });
        return loading;
    }

    // This device's names, once a day: its artists, likes, playlists, listens.
    async function push() {
        if (!usable()) return 0;
        const last = Number(await db.settings.get(PUSHED, 0)) || 0;
        if (Date.now() - last < DAY) return 0;
        const names = new Set(library.artists().map((a) => a.name).filter(Boolean));
        const items = new Map();
        const addSong = (t) => { if (t && t.title && t.artist) items.set(songKey(t.artist, t.title), { artist: String(t.artist).slice(0, 200), title: String(t.title).slice(0, 200) }); };
        for (const t of library.likedTracks()) addSong(t);
        for (const p of library.playlists || []) { try { for (const t of await library.playlistTracks(p.id)) addSong(t); } catch { /* skipped */ } }
        // His SoundCloud likes (thousands): the copy kept on the device, no request more.
        for (const p of (library.serverPlaylists ? library.serverPlaylists() : []).filter((x) => /^likes/i.test(x.title || '') || /likes/i.test(String(x.id)))) {
            try {
                const kept = typeof library.keptPlaylistTracks === 'function' ? await library.keptPlaylistTracks(p.id) : null;
                for (const t of kept && kept.list.length ? kept.list : await library.serverPlaylistTracks(p.id)) addSong(t);
            } catch { /* skipped */ }
        }
        try { for (const l of await library.recentPlays(2000)) addSong(l.track); } catch { /* none */ }
        let sent = 0;
        const a = [...names];
        const s = [...items.values()];
        for (let i = 0; i < Math.max(a.length, s.length); i += MAX_PUSH) {
            const body = { artists: a.slice(i, i + MAX_PUSH), songs: s.slice(i, i + MAX_PUSH) };
            if (!body.artists.length && !body.songs.length) break;
            try { await kaona.putKnown(body); sent += body.artists.length + body.songs.length; } catch (e) { console.warn('[connu]', e.message || e); return sent; }
        }
        for (const n of names) artists.add(artistKey(n));
        for (const k of items.keys()) songs.add(k);
        await db.settings.set(PUSHED, Date.now());
        return sent;
    }

    async function nope(track, scope = 'song') {
        if (!track || !track.artist) return;
        if (!nopesRead) await readNopes();
        const a = artistKey(track.artist);
        const s = songKey(track.artist, track.title);
        const k = scope === 'artist' ? 'artist' : 'song';
        nopes = [{ a, s, k, at: Date.now() }, ...nopes.filter((x) => x.s !== s && !(k === 'artist' && x.k === 'artist' && x.a === a))].slice(0, NOPE_MAX);
        await db.settings.set(NOPE, nopes);
    }
    /// The song may come again; whether it was set aside (an artist set aside stays so).
    async function unnope(track) {
        if (!track || !track.artist) return false;
        if (!nopesRead) await readNopes();
        const s = songKey(track.artist, track.title);
        const next = nopes.filter((x) => x.s !== s || x.k === 'artist');
        if (next.length === nopes.length) return false;
        nopes = next;
        await db.settings.set(NOPE, nopes);
        return true;
    }
    // The settings can change from another device: read again at each mix.
    // A song set aside: never. An artist set aside: about one song in four still passes, not the same
    // ones each day. An older choice (before 17 nov., no `k`) counts for its song only.
    const isNope = (a, title, day = Math.floor(Date.now() / DAY)) => {
        const ak = artistKey(a);
        const sk = songKey(a, title);
        if (nopes.some((x) => x.s === sk)) return true;
        return nopes.some((x) => x.k === 'artist' && x.a === ak) && !artistLetsThrough(sk, day);
    };

    const artist = (name) => { const k = artistKey(name); return !!k && (artists.has(k) || library.artists().some((a) => artistKey(a.name) === k)); };
    const song = (a, title) => { const k = songKey(a, title); return songs.has(k); };

    return { load, push, artist, song, nope, unnope, isNope, refreshNopes: readNopes, artistKey, songKey, get size() { return { artists: artists.size, songs: songs.size, at }; } };
}
