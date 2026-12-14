// « En chiffres » on an artist's page (Lucas, 17 Nov.: « différentes stats à propos de l'artiste, comme
// Spotify, Last.fm, etc. […] des petits indicateurs visuels »): his own listens first (how many, his rank,
// the last twelve weeks as small bars), then the world's (Last.fm's listeners and plays, Deezer's fans), then
// what his library holds. Each tile shows when its numbers come; none is made up.

import { h } from './dom.js';
import { t } from './i18n.js';

const WEEK = 7 * 86400000;
const fmt = (n) => {
    const v = Number(n) || 0;
    if (v >= 1e9) return (v / 1e9).toFixed(v >= 1e10 ? 0 : 1).replace('.0', '') + ' Md';
    if (v >= 1e6) return (v / 1e6).toFixed(v >= 1e7 ? 0 : 1).replace('.0', '') + ' M';
    if (v >= 1e4) return Math.round(v / 1e3) + ' k';
    return v.toLocaleString();
};
const fold = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** His listens of this artist: { plays, rank (among his artists, 1 = most played), share (0–1), weeks: [12] }. */
export function ownStats(log, artistId, now = Date.now()) {
    const byArtist = new Map();
    const weeks = new Array(12).fill(0);
    let mine = 0;
    for (const p of log || []) {
        const k = p && p.track && p.track.artistKey;
        if (!k) continue;
        byArtist.set(k, (byArtist.get(k) || 0) + 1);
        if (k !== artistId) continue;
        mine += 1;
        const ago = Math.floor((now - (Number(p.startedAt) || 0)) / WEEK);
        if (ago >= 0 && ago < 12) weeks[11 - ago] += 1;
    }
    const total = [...byArtist.values()].reduce((s, n) => s + n, 0);
    const rank = mine ? 1 + [...byArtist.values()].filter((n) => n > mine).length : 0;
    return { plays: mine, rank, share: total ? mine / total : 0, weeks, artists: byArtist.size };
}

function bars(weeks) {
    const max = Math.max(1, ...weeks);
    const w = 8, gap = 3, hgt = 30;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${weeks.length * (w + gap) - gap} ${hgt}`);
    svg.setAttribute('class', 'astats__bars');
    svg.setAttribute('aria-hidden', 'true');
    weeks.forEach((n, i) => {
        const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        const bh = n ? Math.max(3, Math.round((n / max) * hgt)) : 2;
        r.setAttribute('x', String(i * (w + gap)));
        r.setAttribute('y', String(hgt - bh));
        r.setAttribute('width', String(w));
        r.setAttribute('height', String(bh));
        r.setAttribute('rx', '2');
        if (!n) r.setAttribute('class', 'is-zero');
        svg.appendChild(r);
    });
    return svg;
}

function meter(share) {
    return h('span', { class: 'astats__meter', 'aria-hidden': 'true' }, h('span', { style: { width: Math.max(2, Math.round(Math.min(1, share * 5) * 100)) + '%' } }));
}

const tile = (label, value, sub = null, extra = null, cls = '') => h('div', { class: 'astats__tile' + (cls ? ' ' + cls : '') },
    h('div', { class: 'astats__label' }, label),
    h('div', { class: 'astats__value' }, value),
    sub ? h('div', { class: 'astats__sub' }, sub) : null,
    extra);

/**
 * The block, drawn at once with his own numbers; the world's tiles join when they answer.
 * `lf`: kaona.lastfmArtist's answer (its `info` when the server gives it), or null.
 */
export function artistStats({ artist, albums, library, lf = null, fetchImpl = null }) {
    const grid = h('div', { class: 'astats__grid' });
    const box = h('section', { class: 'section astats' }, h('h2', { class: 'section__title' }, t('artist.stats.title')), grid);
    // His own listens.
    Promise.resolve(library.recentPlays(5000)).catch(() => []).then((log) => {
        const s = ownStats(log, artist.id);
        if (s.plays) {
            grid.prepend(
                tile(t('artist.stats.yourPlays'), fmt(s.plays), t('artist.stats.last12'), bars(s.weeks), 'astats__tile--wide'),
                tile(t('artist.stats.yourRank'), '#' + s.rank, t('artist.stats.ofArtists', { n: s.artists }), meter(s.share), ''),
            );
        }
    });
    // His library.
    const tracks = artist.trackCount || 0;
    const mins = Math.round(albums.reduce((m, a) => m + (Number(a.durationMs) || 0), 0) / 60000);
    grid.append(tile(t('artist.stats.library'), String(albums.length), t('artist.stats.libraryAlbums', { n: tracks }) + (mins ? ' · ' + t('artist.stats.minutes', { n: mins }) : '')));
    // Last.fm: the artist's numbers when the server gives them (info), else its most popular song's listeners.
    const info = lf && lf.info;
    if (info && (info.listeners || info.playcount)) {
        grid.append(tile(t('artist.stats.lastfmListeners'), fmt(info.listeners), t('artist.stats.lastfmPlays', { n: fmt(info.playcount) }), null, 'astats__tile--lastfm'));
        if (info.userplaycount) grid.append(tile(t('artist.stats.yourScrobbles'), fmt(info.userplaycount), t('artist.stats.onLastfm'), null, 'astats__tile--lastfm'));
    } else if (lf && Array.isArray(lf.tracks) && lf.tracks.length) {
        const top = lf.tracks.reduce((a, b) => ((b.listeners || 0) > (a.listeners || 0) ? b : a), lf.tracks[0]);
        if (top && top.listeners) grid.append(tile(t('artist.stats.topSong'), fmt(top.listeners), t('artist.stats.topSongSub', { title: top.name }), null, 'astats__tile--lastfm'));
    }
    // Deezer's fans (its public API).
    const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (doFetch) {
        doFetch('https://api.deezer.com/search/artist?limit=8&q=' + encodeURIComponent(artist.name), { headers: { Accept: 'application/json' } })
            .then((r) => (r && r.ok ? r.json() : null))
            .then((d) => {
                const m = d && (d.data || []).filter((a) => fold(a.name) === fold(artist.name)).sort((a, b) => (b.nb_fan || 0) - (a.nb_fan || 0))[0];
                if (m && m.nb_fan) grid.append(tile(t('artist.stats.deezerFans'), fmt(m.nb_fan), m.nb_album ? t('artist.stats.deezerAlbums', { n: m.nb_album }) : null, null, 'astats__tile--deezer'));
            })
            .catch(() => {});
    }
    return box;
}
