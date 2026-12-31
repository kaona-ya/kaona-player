// What the page tells the phone outside it, through platform.updateWidget
// (src-tauri/src/widget.rs, then WidgetBridge.swift on iOS, KaonaPlugin.kt on
// Android):
//
//   · "now": what plays, for the « En cours » widget and the Dynamic Island,
//     Android's notification and lock screen;
//   · "recent": the last albums and tracks, for the « Récents » widget (iOS, Android);
//   · "catalog": the names Siri may hear in « Joue … dans Kaona Music » (iOS);
//   · "auto": what Android Auto lists in the car (Récents, Favoris, Playlists,
//     Artistes, Albums), kept by the phone for when the page is not up.
//
// And what the phone asks of the page: playItem(kind, id) for a cover of the
// widget, a Siri request or an item picked in the car, playQuery(text) for
// « Joue de la musique… » (Siri, « Ok Google » in the car).
// Elsewhere (desktop, browser) updateWidget does nothing.

import { thumb } from './dom.js';
import { note, cut } from './journal.js';
import { t as tr, onLangChange } from './i18n.js';
import { strictTrack } from './spotify-strict.js';

const RECENT_MAX = 12;
const HISTORY_KEY = 'kaona:recent-contexts';
const SUGGESTED_MAX = 150; // names Siri listens for in a phrase
const CATALOG_MAX = 3000;  // names an entity search goes through
const AUTO_MAX = 100;      // items per list in the car

// Letters and figures of every alphabet, without accents nor case.
const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

export function createIosBridge({ library, platform, getPlayer, go, toast, openNowPlaying, db = null, radio = null }) {
    const on = !!(platform && platform.mobile && typeof platform.updateWidget === 'function');
    // Recents and the catalog are the iPhone's (its widgets, Siri); Android
    // takes "now" (its notification) and "auto" (Android Auto).
    const ios = on && platform.os === 'ios';
    const android = on && platform.os === 'android';
    let autoTimer = null;
    let lastAuto = '';
    const send = (msg) => { if (on) platform.updateWidget(msg).catch(() => {}); };
    let lastNow = '';
    let recentTimer = null;
    let catalogTimer = null;
    let jellyfinTimer = null;
    let lastRecent = '';
    let lastCatalog = '';

    // ----- now ------------------------------------------------------------------
    // Android: what stops the sound, in the journal (adb logcat -s Kaona).
    let watched = null;
    function watchAudio(p) {
        if (!android || watched === p) return;
        watched = p;
        const a = p._audio;
        if (a) {
            for (const ev of ['pause', 'ended', 'error', 'stalled', 'emptied']) {
                a.addEventListener(ev, () => log(`audio ${ev} à ${a.currentTime.toFixed(1)} s` + (ev === 'error' && a.error ? ` (code ${a.error.code})` : '') + ` · ${document.visibilityState}`));
            }
        }
    }

    function onPlayerChange() {
        if (!on) return;
        const p = getPlayer();
        if (!p) return;
        watchAudio(p);
        const st = p.state();
        const td = st.trackData || {};
        if (!td.title) return; // nothing loaded yet: the widget keeps the last track
        // Strict Spotify: its songs are not handed to the widgets, the notification, the car nor the lock screen's cover.
        if (strictTrack(td)) return;
        const msg = { type: 'now', title: td.title, artist: td.artist || '', cover: thumb(td.cover || '', 300), playing: !!st.playing, liked: !!(st.track && library.isLiked(st.track)) };
        const sig = JSON.stringify(msg);
        if (sig !== lastNow) { lastNow = sig; send(msg); }
        if (ios || android) noteContext(p, st);
        if (ios) lockScreenArtwork(st);
    }

    // ----- what was started, for the « Récents » grid -----------------------------
    // « Récemment écouté »: the album, playlist or mix the user
    // started, or the track itself for a search or a list of tracks; the
    // latest first, each once. Kept on the device.
    let history = (() => { try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]') || []; } catch { return []; } })();
    let lastContext = '';
    function itemOfContext(key, st) {
        const t = st.trackData || {};
        const take = (prefix) => key.slice(prefix.length);
        if (key === 'liked' || key === 'mix:liked') return { kind: 'liked', id: '', title: tr('common.liked'), sub: tr('iosBridge.liked.sub'), cover: '' };
        if (key.startsWith('album:') || key.startsWith('mix:album:')) {
            const a = library.albumById(key.startsWith('album:') ? take('album:') : take('mix:album:'));
            if (a) return { kind: 'album', id: a.id, title: a.title, sub: a.artist || '', cover: thumb(a.cover || t.cover || '', 300) };
        }
        if (key.startsWith('playlist:')) {
            const id = take('playlist:');
            const local = library.playlists.find((x) => x.id === id);
            if (local) return { kind: 'playlist', id, title: local.title, sub: 'Playlist', cover: thumb(t.cover || '', 300) };
            const server = typeof library.serverPlaylistById === 'function' ? library.serverPlaylistById(id) : null;
            if (server) return { kind: 'server-playlist', id, title: server.title, sub: 'Playlist', cover: thumb(server.cover || t.cover || '', 300) };
        }
        for (const prefix of ['mix:artist:', 'artist-top:', 'artist:']) {
            if (key.startsWith(prefix)) {
                const ar = library.artistById(take(prefix));
                if (ar) return { kind: 'artist', id: ar.id, title: ar.name, sub: tr('iosBridge.artist'), cover: thumb(ar.cover || t.cover || '', 300) };
            }
        }
        if (!st.track || !t.title) return null;
        return { kind: 'track', id: st.track, title: t.title, sub: t.artist || '', cover: thumb(t.cover || '', 300) };
    }
    function noteContext(p, st) {
        if (strictTrack(st.trackData)) return;
        const key = (p.queue().ctx || {}).key || '';
        // A list of tracks counts per track; an album or a playlist once.
        const perTrack = !/^(album:|mix:|playlist:|artist|liked)/.test(key);
        const sig = perTrack ? key + '#' + st.track : key;
        if (!st.track || sig === lastContext) return;
        lastContext = sig;
        const item = itemOfContext(key, st);
        if (!item) return;
        history = [item, ...history.filter((x) => !(x.kind === item.kind && x.id === item.id))].slice(0, 30);
        try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history)); } catch { /* full */ }
        // The « Récents » widget: the iPhone's, and Android's (KaonaRecents.kt).
        clearTimeout(recentTimer);
        recentTimer = setTimeout(() => pushRecent().catch(() => {}), 600);
        if (android) { clearTimeout(autoTimer); autoTimer = setTimeout(() => pushAuto().catch(() => {}), 1500); }
    }

    // ----- the lock screen's cover ----------------------------------------------------
    // The system's player fetches the cover itself and may fail (CORS, an
    // address only a VPN reaches): the app fetches it (Rust, no CORS) and hands it
    // over as data.
    let artFor = '';
    const artCache = new Map();
    async function lockScreenArtwork(st) {
        const td = st.trackData || {};
        const url = thumb(td.cover || '', 300);
        if (!url || artFor === st.track + '|' + url || typeof MediaMetadata !== 'function' || !navigator.mediaSession) return;
        artFor = st.track + '|' + url;
        const mine = artFor;
        try {
            let dataUrl = artCache.get(url);
            if (!dataUrl) {
                const fetchImpl = platform.fetchImpl || fetch;
                const r = await fetchImpl(url);
                if (!r.ok) return;
                const blob = await r.blob();
                dataUrl = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); });
                artCache.set(url, dataUrl);
                if (artCache.size > 20) artCache.delete(artCache.keys().next().value);
            }
            if (mine !== artFor) return; // another track since
            navigator.mediaSession.metadata = new MediaMetadata({
                title: td.title || '', artist: td.artist || '', album: td.album || '',
                artwork: [{ src: dataUrl, sizes: '300x300', type: String(dataUrl).slice(5, String(dataUrl).indexOf(';')) || 'image/jpeg' }],
            });
        } catch { /* the system keeps its own */ }
    }

    // ----- recent -----------------------------------------------------------------
    // « Épinglées » (iPhone and Android widgets): the playlists pinned in the
    // library (library-playlists.js, library:pinned), with their cover.
    let lastPinned = '';
    // The icon's quick actions (a long press on it, KaonaEntry in
    // KaonaAudio.swift): the day's mixes, the likes and the search, named in
    // the interface's language; sent with the pinned items, and when the language changes.
    function pushShortcuts() {
        if (!(platform && platform.os === 'ios' && platform.nativeAudio && typeof platform.audioCommand === 'function')) return;
        try {
            platform.audioCommand('shortcuts', { items: [
                { type: 'mix.daily', title: tr('mixView.daily.title'), icon: 'play' },
                { type: 'mix.discover', title: tr('mixView.discover.title'), icon: 'shuffle' },
                { type: 'liked', title: tr('common.liked'), icon: 'love' },
                { type: 'search', title: tr('common.search'), icon: 'search' },
            ] });
        } catch { /* no bridge */ }
    }
    async function pushPinned() {
        pushShortcuts();
        if ((!ios && !android) || !db) return;
        const items = await pinnedItems();
        const sig = JSON.stringify(items);
        if (sig !== lastPinned) { lastPinned = sig; send({ type: 'pinned', items }); }
    }
    async function pinnedItems() {
        if (!db) return [];
        const ids = (await db.settings.get('library:pinned', [])) || [];
        const items = [];
        for (const id of ids) {
            const local = library.playlistById(id);
            // A playlist of the device: the cover of its first song that has one.
            if (local) {
                const first = (await library.playlistTracks(id).catch(() => [])).find((t) => t && t.cover);
                items.push({ kind: 'playlist', id, title: local.title, sub: 'Playlist', cover: first ? thumb(first.cover, 300) : '' });
                continue;
            }
            const server = library.serverPlaylistById ? library.serverPlaylistById(id) : null;
            if (server) items.push({ kind: 'server-playlist', id, title: server.title, sub: 'Playlist', cover: thumb(server.cover || '', 300) });
        }
        return items;
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.hidden) pushPinned().catch(() => {}); });

    async function pushRecent() {
        const items = await recentItems(RECENT_MAX);
        const sig = JSON.stringify(items);
        if (sig !== lastRecent) { lastRecent = sig; send({ type: 'recent', items }); }
    }
    // An item keeps the words of the day it was started: said again in today's language.
    const named = (it) => (it.kind === 'liked' ? { ...it, title: tr('common.liked'), sub: tr('iosBridge.liked.sub') } : it.kind === 'artist' ? { ...it, sub: tr('iosBridge.artist') } : it);
    async function recentItems(max) {
        const items = [];
        const seen = new Set();
        const add = (it) => { if (items.length < max && !seen.has(it.kind + it.id)) { seen.add(it.kind + it.id); items.push(it); } };
        // What was started, latest first; then the albums of counted listens
        // (older history). Never anything picked at random.
        for (const it of history) if (!(it.kind === 'track' && strictTrack(library.getTrackSync(it.id)))) add(named(it));
        for (const pl of await library.recentPlays(200)) {
            const t = pl.track;
            if (strictTrack(t)) continue;
            const album = t.albumKey ? library.albumById(t.albumKey) : null;
            if (album) add({ kind: 'album', id: album.id, title: album.title, sub: album.artist || '', cover: thumb(album.cover || t.cover || '', 300) });
            else add({ kind: 'track', id: t.id, title: t.title, sub: t.artist || '', cover: thumb(t.cover || '', 300) });
        }
        return items;
    }

    // ----- Android Auto -----------------------------------------------------------------
    // The lists of the car, titles and subtitles only (Android Auto draws
    // its own placeholders); an item is played by playItem(kind, id).
    async function pushAuto() {
        const item = (kind, id, title, sub) => ({ kind, id, title: String(title || '').slice(0, 120), sub: String(sub || '').slice(0, 120) });
        const recent = (await recentItems(AUTO_MAX)).map((it) => item(it.kind, it.id, it.title, it.sub));
        const playlists = [
            ...library.playlists.map((p) => item('playlist', p.id, p.title, 'Playlist')),
            ...(typeof library.serverPlaylists === 'function' ? library.serverPlaylists() : []).map((p) => item('server-playlist', p.id, p.title, 'Playlist')),
        ].slice(0, AUTO_MAX);
        const artists = [...library.artists()].sort((a, b) => b.trackCount - a.trackCount).slice(0, AUTO_MAX).map((a) => item('artist', a.id, a.name, 'Mix'));
        const albums = [...library.albums()].sort((a, b) => String(a.title).localeCompare(String(b.title), 'fr')).slice(0, AUTO_MAX * 3).map((a) => item('album', a.id, a.title, a.artist));
        const liked = library.likedTracks().length;
        // The car's first screen also has the pinned playlists and the day's mixes (radio.js).
        const pinned = (await pinnedItems()).map((it) => item(it.kind, it.id, it.title, it.sub));
        const mixes = radio ? [item('mix', 'daily', tr('mixView.daily.title'), tr('iosBridge.mix.dailySub')), item('mix', 'discover', tr('mixView.discover.title'), tr('iosBridge.mix.discoverSub'))] : [];
        const tree = { recent, playlists, artists, albums, liked, pinned, mixes };
        const sig = JSON.stringify(tree);
        if (sig !== lastAuto) { lastAuto = sig; send({ type: 'auto', ...tree }); }
    }

    // ----- catalog (Siri) ------------------------------------------------------------
    async function pushCatalog() {
        const artists = [...library.artists()].sort((a, b) => b.trackCount - a.trackCount);
        const albums = library.albums();
        const playlists = [
            ...library.playlists.map((p) => ({ kind: 'playlist', id: p.id, title: p.title })),
            ...(typeof library.serverPlaylists === 'function' ? library.serverPlaylists() : []).map((p) => ({ kind: 'server-playlist', id: p.id, title: p.title })),
        ];
        const recentTracks = (await library.recentPlays(400)).map((pl) => pl.track).filter((t) => !strictTrack(t));
        const recentAlbums = [];
        const seenAlbum = new Set();
        for (const t of recentTracks) {
            if (t.albumKey && !seenAlbum.has(t.albumKey)) { seenAlbum.add(t.albumKey); const a = library.albumById(t.albumKey); if (a) recentAlbums.push(a); }
        }
        const art = (a) => ({ kind: 'artist', id: a.id, title: a.name });
        const alb = (a) => ({ kind: 'album', id: a.id, title: a.title });
        const trk = (t) => ({ kind: 'track', id: t.id, title: t.title });
        const unique = (list) => {
            const seen = new Set();
            return list.filter((it) => { const k = it.kind + '|' + (fold(it.title) || it.title); if (!it.title || seen.has(k)) return false; seen.add(k); return true; });
        };
        const suggested = unique([
            { kind: 'liked', id: '', title: tr('iosBridge.siri.liked') },
            // « Joue Mix du jour dans Kaolu Player » (17 nov.): the day's mixes, as the car has them.
            ...(radio ? [{ kind: 'mix', id: 'daily', title: tr('mixView.daily.title') }, { kind: 'mix', id: 'discover', title: tr('mixView.discover.title') }] : []),
            ...playlists,
            ...artists.slice(0, 70).map(art),
            ...recentAlbums.slice(0, 50).map(alb),
            ...recentTracks.slice(0, 40).map(trk),
        ]).slice(0, SUGGESTED_MAX);
        const all = unique([...suggested, ...artists.map(art), ...albums.map(alb), ...recentTracks.map(trk)]).slice(0, CATALOG_MAX);
        const sig = JSON.stringify([suggested.length, all.length, suggested.map((s) => s.id + ' ' + s.title).join(',')]);
        if (sig !== lastCatalog) { lastCatalog = sig; send({ type: 'catalog', suggested, all }); }
    }

    // Library changes come in bursts (a server's albums, a scan): wait for calm.
    function onLibraryChange(what) {
        // A heart: the lock screen's ♥ follows (Android's "now").
        if (what === 'likes') onPlayerChange();
        if ((what === 'servers' || what === 'account-sources') && on && (ios || android)) { clearTimeout(jellyfinTimer); jellyfinTimer = setTimeout(logJellyfin, 1500); }
        if (android) { clearTimeout(autoTimer); autoTimer = setTimeout(() => timed('Android Auto', pushAuto).catch(() => {}), what === 'listen' ? 1500 : 6000); }
        if (!ios && !android) return;
        clearTimeout(recentTimer);
        recentTimer = setTimeout(() => timed('récents', pushRecent).catch(() => {}), what === 'listen' ? 400 : 2500);
        if (what === 'listen' || !ios) return;
        clearTimeout(catalogTimer);
        catalogTimer = setTimeout(() => timed('catalogue Siri', pushCatalog).catch(() => {}), 6000);
    }
    // A push that took long in the first two minutes, in the journal (« lent : récents 812 ms »): at the
    // start of 15 Nov., looking the albums up one by one froze the phone for minutes.
    const clock = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : 0);
    function timed(name, run) {
        const t0 = clock();
        return Promise.resolve().then(run).finally(() => {
            const ms = Math.round(clock() - t0);
            if (ms > 500 && clock() < 120000) log(`lent : ${name} ${ms} ms`);
        });
    }
    // A new language: the widgets' and the car's labels are sent again.
    onLangChange(() => { if (on) { onLibraryChange('lang'); pushPinned().catch(() => {}); } });

    // A line in the iPhone's shared log (Library/Kaona/debug.log), read from
    // the Mac, or in Android's log (adb logcat -s Kaona), to see what happened
    // on the phone.
    function log(text) {
        note('kaona', text); // the device's own journal (journal.js, « Copier le journal »)
        if (ios || android) send({ type: 'log', text: cut(text).slice(0, 400) });
    }

    // The Spotify app does not run: the SDK opens it on the song, and it comes
    // back here (SpotifyBridge.swift, spotify-app.js).
    function spotifyWake({ clientId, uri }) { if (ios) send({ type: 'spotify-wake', clientId, uri }); }

    // Launched by a widget or Siri, the app may still be loading its
    // servers' albums: wait for them (eight seconds at most).
    async function ready(test) {
        for (let i = 0; i < 32 && !test(); i++) await new Promise((r) => setTimeout(r, 250));
        return test();
    }

    // ----- what the iPhone asks -----------------------------------------------------------
    async function playItem(kind, id) {
        const p = getPlayer();
        if (!p) return false;
        log(`lecture demandée : ${kind} ${id}`);
        // Strict Spotify: a command from Siri, a shortcut or a widget never starts a Spotify song, alone or in a list.
        const start = (ids0, key, title, o) => {
            const ids = ids0.filter((x) => !strictTrack(library.getTrackSync(x)));
            if (!ids.length) { log(`rien à lire : ${key}`); toast(tr('iosBridge.nothing')); return false; }
            log(`lecture : ${ids.length} titres (${key})`);
            p.playTracks(ids, 0, key, title, o);
            if (openNowPlaying) openNowPlaying();
            return true;
        };
        try {
            // The day's mixes (radio.js): made, or taken from today's.
            // A track's radio (radio.js): songs in its spirit, from the lock
            // screen, the notification or the car.
            if (kind === 'radio' && radio) {
                const t = library.getTrackSync(id) || await library.playerTrack(id).catch(() => null);
                if (!t || strictTrack(t)) return false;
                await radio.track(t);
                return true;
            }
            if (kind === 'mix' && radio) {
                if (id === 'discover') await radio.discover(); else await radio.daily();
                if (openNowPlaying) openNowPlaying();
                return true;
            }
            if (kind === 'liked') return start(library.likedTracks().map((t) => t.id), 'mix:liked', tr('iosBridge.ctx.likedMix'), { shuffle: true, random: true });
            if (kind === 'album') {
                await ready(() => library.albumById(id));
                const a = library.albumById(id);
                const t0 = Date.now();
                const ts = await library.albumTracks(id);
                log(`album : ${ts.length} titres en ${Date.now() - t0} ms`);
                return start(ts.filter((t) => !t.unavailable).map((t) => t.id), 'album:' + id, a ? a.title : 'Album');
            }
            if (kind === 'artist') {
                const ar = library.artistById(id);
                const ids = await library.mixTrackIds(library.albumsOfArtist(id));
                return start(ids, 'mix:artist:' + id, 'Mix · ' + (ar ? ar.name : tr('iosBridge.ctx.artist')));
            }
            if (kind === 'playlist') {
                const pl = library.playlists.find((x) => x.id === id);
                const ts = await library.playlistTracks(id);
                log(`playlist : ${ts.length} titres, ${ts.filter((t) => t.unavailable).length} absents, accès ${[...new Set(ts.map((t) => t.access || 'playable'))].join('/')}`);
                return start(ts.filter((t) => !t.unavailable).map((t) => t.id), 'playlist:' + id, pl ? pl.title : 'Playlist');
            }
            if (kind === 'server-playlist') {
                const pl = library.serverPlaylistById(id);
                const t0 = Date.now();
                const ts = await library.serverPlaylistTracks(id);
                log(`playlist du service : ${ts.length} titres en ${Date.now() - t0} ms`);
                return start(ts.filter((t) => !t.unavailable).map((t) => t.id), 'playlist:' + id, pl ? pl.title : 'Playlist');
            }
            if (kind === 'track') {
                // Within its album, like a streaming app: what follows is the
                // album, not the whole library.
                await ready(() => library.getTrackSync(id));
                const t = library.getTrackSync(id);
                if (strictTrack(t)) { log(`lecture refusée : ${id}`); return false; }
                if (t && t.albumKey) {
                    await ready(() => library.albumById(t.albumKey));
                    const ts = await library.albumTracks(t.albumKey).catch(() => []);
                    const ids = ts.filter((x) => !x.unavailable && !strictTrack(x)).map((x) => x.id);
                    const at = ids.indexOf(id);
                    if (at >= 0) {
                        const a = library.albumById(t.albumKey);
                        p.playTracks(ids, at, 'album:' + t.albumKey, a ? a.title : 'Album');
                        if (openNowPlaying) openNowPlaying();
                        return true;
                    }
                }
                return start([id], 'recent', tr('common.recent'));
            }
        } catch (e) {
            log('lecture impossible : ' + (e.message || e));
            toast(tr('iosBridge.playError', { msg: e.message || e }));
        }
        return false;
    }

    // « Joue <quelque chose> »: an artist by its exact name first, then an
    // album, then the tracks found; nothing found opens the search.
    async function playQuery(text) {
        const q = fold(text);
        if (!q) return false;
        if ([tr('common.liked'), tr('iosBridge.siri.liked')].map(fold).includes(q) || ['loved', 'mes favoris', 'favoris', 'my liked songs', 'liked songs', 'my favorites'].includes(q)) return playItem('liked', '');
        const found = await library.search(text).catch(() => ({ artists: [], albums: [], tracks: [] }));
        const r = { ...found, tracks: (found.tracks || []).filter((t) => !strictTrack(t)) };
        const artist = r.artists.find((a) => fold(a.name) === q);
        if (artist) return playItem('artist', artist.id);
        const album = r.albums.find((a) => fold(a.title) === q);
        if (album) return playItem('album', album.id);
        const track = r.tracks.find((t) => fold(t.title) === q) || r.tracks[0];
        if (track) {
            const p = getPlayer();
            const ids = [track.id, ...r.tracks.filter((t) => t.id !== track.id).map((t) => t.id)];
            p.playTracks(ids, 0, 'search:' + text, tr('common.search'));
            if (openNowPlaying) openNowPlaying();
            return true;
        }
        if (r.albums[0]) return playItem('album', r.albums[0].id);
        if (r.artists[0]) return playItem('artist', r.artists[0].id);
        toast(tr('iosBridge.notFound', { text }));
        go('/search?q=' + encodeURIComponent(text));
        return false;
    }

    // At start, the sources in the log: name, kind and host only (never a
    // user, a token or a password).
    function logSources() {
        const host = (u) => { try { return new URL(u).host; } catch { return '?'; } };
        log('sources : ' + library.servers.map((sv) => `${sv.name} [${sv.kind || 'subsonic'} ${sv.id} ${host(sv.url)}]`).join(', '));
        // The playlists of each source, once they had time to load (a source
        // that refuses, Spotify's limit for one, then shows as missing).
        setTimeout(() => {
            try { log('playlists : ' + library.playlistGroups().map((g) => `${g.name} ${g.playlists.length}`).join(', ') + ` ; Kaolu ${library.playlists.length}`); } catch { /* not loaded */ }
            logJellyfin();
        }, 20000);
    }
    // Jellyfin's addresses: the one that answers, the spare, and the account's
    // (« ici » when this device has it, as itself or as its spare). At start,
    // then whenever the sources change, once per change.
    let lastJellyfin = '';
    function logJellyfin() {
        const host = (u) => { try { return new URL(u).host; } catch { return '?'; } };
        try {
            const jf = library.servers.filter((sv) => sv.kind === 'jellyfin').map((sv) => `${sv.name} en service ${host(library.serverBase(sv.id) || sv.url)}, secours ${library.spareUrl(sv.id) ? host(library.spareUrl(sv.id)) : 'aucune'}`);
            const acc = (library.accountSources || []).filter((s) => s.kind === 'jellyfin').map((s) => `${host(s.url)}${s.local ? ' (ici)' : ''}`);
            const line = `jellyfin : ${jf.join(' ; ') || 'aucun'} — compte : ${acc.join(', ') || 'aucune'}`;
            if ((jf.length || acc.length) && line !== lastJellyfin) { lastJellyfin = line; log(line); }
        } catch { /* not loaded */ }
    }

    return { onPlayerChange, onLibraryChange, playItem, playQuery, log, spotifyWake, pushPinned, recentItems, start: () => { if (on) { onLibraryChange('ready'); onPlayerChange(); logSources(); setTimeout(() => pushPinned().catch(() => {}), 8000); } } };
}
