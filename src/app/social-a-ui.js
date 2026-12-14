// The small pieces the screens of lot 4 share (compat.js, activity-feed.js, artist-friends.js): thin line icons,
// a person's picture, a song played by its name, a film opened in Kaona Video, a sentence of the texts with a
// link in it. Their look: social-a.css.

import { h, thumb } from './dom.js';
import { t } from './i18n.js';
import { openExternal } from './attribution.js';
import './social-a.css';

// Thin line drawings (one stroke of 1.5, as the playlists' and the radios' menus).
export const LINE = {
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    smile: '<circle cx="12" cy="12" r="8.5"/><path d="M8.6 14.2a4.2 4.2 0 0 0 6.8 0"/><path d="M9.3 9.8h.01M14.7 9.8h.01" stroke-width="2.2"/>',
    playlist: '<path d="M4 6h11"/><path d="M4 11h11"/><path d="M4 16h6"/><path d="M15 18.5v-6l5-1.2"/><circle cx="13" cy="18.5" r="2"/>',
    film: '<rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="M8 3.5v17M16 3.5v17M4 8h4M4 12h4M4 16h4M16 8h4M16 12h4M16 16h4"/>',
};
export function lineSvg(d, size = 18) {
    const span = h('span', { class: 'sa-ico', 'aria-hidden': 'true' });
    span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${LINE[d] || d}</svg>`;
    return span;
}

export const initialOf = (s) => (String(s || '?').replace(/^@/, '').trim().charAt(0) || '?').toUpperCase();

/** A person's round picture: his own, else his initial on a quiet glass disc. `still`: Last.fm's (a GIF stays still). */
export function personPicture(src, name, { cls = 'sa-av', size = 80, still = null } = {}) {
    const box = h('span', { class: cls });
    const letter = () => box.replaceChildren(h('span', { class: 'sa-av__l' }, initialOf(name)));
    if (!src) { letter(); return box; }
    if (still) { box.append(still(src, initialOf(name), size)); return box; }
    const img = h('img', { src: thumb(src, size), alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', letter, { once: true });
    box.append(img);
    return box;
}

/** A song known by its name (a friend's like, his favourite of an artist), played on his sources (library.namedTrack). */
export function playByName({ library, player }, tr, label, key = 'activity') {
    if (!player || !library || typeof library.namedTrack !== 'function' || !tr || !tr.title) return false;
    const g = library.namedTrack({ title: tr.title, artist: tr.artist || '', album: tr.album || '', cover: tr.cover || '' });
    if (!g) return false;
    if (typeof library.armNamed === 'function') library.armNamed(g.id);
    player.playTracks([g.id], 0, key + ':' + g.id, label || '');
    return true;
}

/** A film's page in Kaona Video (the player's Vidéo mode, as profile-view.js openFilm); Kaona Music alone: TMDB. */
export function openFilm(f, platform) {
    const id = Number(f && f.tmdbId) || 0;
    if (!id) return;
    try {
        const kp = window.parent !== window ? window.parent.kaonaPlayer : null;
        if (kp && typeof kp.openIn === 'function' && kp.openIn('video', '#/film/' + id)) return;
    } catch { /* not the player's page */ }
    openExternal(platform, 'https://www.themoviedb.org/movie/' + id);
}

/** A text with `{name}`-like holes filled with nodes (a link), in the order its language puts them. */
export function sentence(key, nodes) {
    const raw = t(key);
    const out = [];
    let last = 0;
    for (const m of raw.matchAll(/\{(\w+)\}/g)) {
        if (m.index > last) out.push(raw.slice(last, m.index));
        out.push(nodes[m[1]] != null ? nodes[m[1]] : m[0]);
        last = m.index + m[0].length;
    }
    if (last < raw.length) out.push(raw.slice(last));
    return out;
}

/** An inline name that opens its page (a person, an artist): the row's own click left to the rest of the row. */
export function textLink(text, onclick, cls = '') {
    return h('span', { class: 'sa-link' + (cls ? ' ' + cls : ''), role: 'link', tabindex: '0',
        onclick: (e) => { e.stopPropagation(); onclick(); },
        onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); onclick(); } } }, text);
}

/** Last.fm's mark, small (a friend who is not a Kaona member). */
export const lastfmMark = () => h('span', { class: 'sa-lfm', title: 'Last.fm', 'aria-label': 'Last.fm' }, 'last.fm');
