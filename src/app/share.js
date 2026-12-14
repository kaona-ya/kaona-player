// « Partager › Kaona »: a link (or text) shared from Spotify, YouTube, Apple
// Music, Deezer, SoundCloud or a page, made into a song (title and artist)
// and found on Lucas's own servers (library.matchNamed: Jellyfin, Subsonic,
// files). Found: play it now, next, or add it to a playlist. Not found:
// search Kaona for it. The iPhone's share extension hands it over
// (KaonaShare, ShareBridge.swift → window.kaona.share).
//
// What a link names comes from public, official answers only: YouTube's and
// Spotify's oEmbed, Apple's iTunes lookup, Deezer's API, Spotify's Web API
// through the account when it is not paused. No page is read.

import { cleanTitle } from './match.js';
import { t } from './i18n.js';
import { queueGesture } from './kit-gestures.js';

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/// What a shared thing is: { kind, id?, url?, query? }.
export function parseShared({ url = '', text = '' } = {}) {
    const u = String(url || '').trim() || (String(text).match(/https?:\/\/\S+/) || [''])[0];
    let m;
    if ((m = /open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([A-Za-z0-9]{22})/.exec(u))) return { kind: 'spotify', id: m[1], url: u };
    if ((m = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/)|youtu\.be\/|music\.youtube\.com\/watch\?(?:.*&)?v=)([\w-]{11})/.exec(u))) return { kind: 'youtube', id: m[1], url: `https://www.youtube.com/watch?v=${m[1]}` };
    if (/music\.apple\.com\//.test(u)) {
        const i = /[?&]i=(\d+)/.exec(u) || /\/song\/[^/]*\/(\d+)/.exec(u);
        if (i) return { kind: 'apple', id: i[1], url: u };
    }
    if ((m = /deezer\.com\/(?:[a-z]{2}\/)?track\/(\d+)/.exec(u))) return { kind: 'deezer', id: m[1], url: u };
    if (/(?:spotify\.link|deezer\.page\.link|link\.deezer\.com|on\.soundcloud\.com)\//.test(u)) return { kind: 'short', url: u };
    if ((m = /soundcloud\.com\/([^/?#]+)\/([^/?#]+)/.exec(u))) return { kind: 'soundcloud', url: u, query: `${m[1]} ${m[2]}`.replace(/[-_]+/g, ' ') };
    const words = clean(String(text || '').replace(/https?:\/\/\S+/g, ''));
    if (words) return { kind: 'text', query: words };
    return { kind: 'unknown', url: u };
}

/// « Artist - Title (Official Video) » → { artist, title }.
export function splitTitle(raw, channel = '') {
    const t = clean(raw);
    const parts = t.split(/\s+[-–—]\s+/);
    if (parts.length >= 2) return { artist: clean(parts[0]), title: clean(cleanTitle(parts.slice(1).join(' - '))) };
    return { artist: clean(String(channel).replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '')), title: clean(cleanTitle(t)) };
}

/// The song a shared thing names: { title, artist } (title only if unsure). Also the search's pasted links
/// (views.js, Lucas, 18 Nov.: « coller un lien Spotify, YouTube ou SoundCloud pour le lire »).
export async function describeShared(p, { library, fetchImpl }) {
    const get = async (url) => {
        const res = await fetchImpl(url, { headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
    };
    const describe = (x) => describeShared(x, { library, fetchImpl });
    if (p.kind === 'short') {
        // A short link: where it leads (the redirect), then that.
        try { const res = await fetchImpl(p.url, { method: 'GET' }); if (res.url && res.url !== p.url) return describe(parseShared({ url: res.url })); } catch { /* unreachable */ }
        return null;
    }
    if (p.kind === 'spotify') {
        const s = library.spotifyServer;
        const c = s && library.clientOf(s.id);
        if (c && typeof c.song === 'function') {
            try { const song = await c.song(p.id); if (song && song.title) return { title: song.title, artist: String(song.artist || '').split(',')[0].trim() }; } catch { /* paused or refused: oEmbed */ }
        }
        const o = await get('https://open.spotify.com/oembed?url=' + encodeURIComponent(p.url));
        return { title: clean(o.title), artist: '' };
    }
    if (p.kind === 'youtube') {
        const o = await get('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(p.url));
        return splitTitle(o.title, o.author_name);
    }
    if (p.kind === 'apple') {
        const r = await get(`https://itunes.apple.com/lookup?id=${p.id}&entity=song&country=fr`);
        const t = (r.results || []).find((x) => x.trackName) || null;
        return t ? { title: clean(t.trackName), artist: clean(t.artistName) } : null;
    }
    if (p.kind === 'deezer') {
        const t = await get(`https://api.deezer.com/track/${p.id}`);
        return t && t.title ? { title: clean(t.title), artist: clean(t.artist && t.artist.name) } : null;
    }
    if (p.kind === 'soundcloud' || p.kind === 'text') {
        const parts = String(p.query).split(/\s+[-–—]\s+/);
        return parts.length >= 2 ? { artist: clean(parts[0]), title: clean(parts.slice(1).join(' - ')) } : { title: clean(p.query), artist: '' };
    }
    return null;
}

export function createShare({ library, fetchImpl, toast, getPlayer, go, openSheet, choosePlaylist, log = () => {} }) {
    const get = async (url) => {
        const res = await fetchImpl(url, { headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
    };

    const describe = (p) => describeShared(p, { library, fetchImpl });

    async function handle(shared) {
        const p = parseShared(shared);
        log(`partage : ${p.kind} ${p.id || p.query || p.url || ''}`);
        let song = null;
        try { song = await describe(p); } catch (e) { log('partage : ' + (e.message || e)); }
        if (!song || !song.title) {
            toast(t('share.unknown'), 3500);
            if (p.query) go('/search?q=' + encodeURIComponent(p.query));
            return;
        }
        toast(t('share.searching', { title: song.title }), 2000);
        let found = null;
        try { found = ((await library.matchNamed([{ title: song.title, artist: song.artist }])) || [])[0]; } catch { /* searched nowhere */ }
        const track = found && found.track;
        const player = getPlayer();
        const label = [song.title, song.artist].filter(Boolean).join(' · ');
        if (!track) {
            openSheet({
                cover: null, title: t('share.notFound'), sub: label,
                items: [{ icon: '⌕', label: t('share.searchKaona'), sub: t('share.searchSub'), onclick: () => go('/search?q=' + encodeURIComponent(`${song.artist} ${song.title}`.trim())) }],
            });
            return;
        }
        openSheet({
            cover: track.cover || '', title: track.title, sub: [track.artist, track.album].filter(Boolean).join(' · '),
            items: [
                player && { icon: '▶', label: t('share.playNow'), onclick: () => player.playTracks([track.id], 0, 'share', t('share.ctx')) },
                player && { icon: '↳', label: t('share.playNext'), onclick: () => { player.playNext([track.id]); toast(t('share.playingNext', { title: track.title })); } },
                player && { icon: '≡', label: t('share.addToQueue'), onclick: () => { player.addToQueue([track.id]); queueGesture(); toast(t('share.addedToQueue')); } },
                choosePlaylist && { icon: '♫', label: t('share.addToPlaylist'), onclick: () => choosePlaylist([track.id]) },
                track.albumKey && library.albumById(track.albumKey) && { icon: '◼', label: t('share.goToAlbum'), onclick: () => go('/album/' + encodeURIComponent(track.albumKey)) },
            ].filter(Boolean),
        });
    }

    return { handle, describe };
}
