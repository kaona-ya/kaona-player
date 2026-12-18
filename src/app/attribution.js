// The attribution SoundCloud asks of a player of our own (API Terms of Use):
// the uploader credited, the SoundCloud logo shown, and a link to the track's
// page on SoundCloud. Rows, album pages and the queue build it with
// `soundcloudCredit`; the "now playing" screen and the bar belong to
// uppwind-music-player, so `createNowPlayingCredit` mounts it into them, the
// way the lyrics panel mounts itself (lyrics-panel.js).
//
// The mark below is drawn here (cloud and bars, SoundCloud orange). Before a
// public release, swap SOUNDCLOUD_MARK for the official logo from SoundCloud's
// brand assets (soundcloud.com/pages/brand, "Powered by SoundCloud").

import { h } from './dom.js';
import { t as tr, onLangChange } from './i18n.js';
import './attribution.css';

export const SOUNDCLOUD_ORANGE = '#ff5500';
export const SOUNDCLOUD_MARK = '<svg viewBox="0 0 34 16" aria-hidden="true" focusable="false"><g fill="currentColor">'
    + '<rect x="0" y="9" width="1.4" height="5" rx=".7"/><rect x="2.4" y="7" width="1.4" height="7" rx=".7"/>'
    + '<rect x="4.8" y="5.5" width="1.4" height="8.5" rx=".7"/><rect x="7.2" y="4.5" width="1.4" height="9.5" rx=".7"/>'
    + '<rect x="9.6" y="3.5" width="1.4" height="10.5" rx=".7"/>'
    + '<path d="M12.2 14V3.3c.9-.6 2-.9 3.2-.9 3.2 0 5.8 2.3 6.3 5.3.5-.2 1-.3 1.6-.3 2.5 0 4.4 1.9 4.4 4.3S25.8 14 23.3 14z"/>'
    + '</g></svg>';

// Spotify's mark, drawn the same way (circle and three arcs). Spotify asks
// for its logo next to its content and a link back to it: the playlist pages
// and the sidebar's Spotify folder carry both. Swap for the official logo
// (developer.spotify.com, Design guidelines) before a public release.
export const SPOTIFY_GREEN = '#1ed760';
export const SPOTIFY_MARK = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">'
    + '<circle cx="12" cy="12" r="12" fill="currentColor"/>'
    + '<g fill="none" stroke="var(--sp-cut, #0b0c10)" stroke-linecap="round">'
    + '<path d="M5.8 9.1c3.9-1.2 8.7-.8 12.3 1.3" stroke-width="2"/>'
    + '<path d="M6.6 12.7c3.2-.9 7.2-.6 10.1 1.1" stroke-width="1.7"/>'
    + '<path d="M7.4 16c2.6-.7 5.6-.4 7.9.9" stroke-width="1.4"/>'
    + '</g></svg>';

export function spotifyMark(cls = 'sp-mark') {
    const span = h('span', { class: cls, title: 'Spotify', role: 'img', 'aria-label': 'Spotify' });
    span.innerHTML = SPOTIFY_MARK;
    return span;
}

// Jellyfin's triangle, for the sidebar's folder of a Jellyfin server.
export const JELLYFIN_MARK = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">'
    + '<defs><linearGradient id="jf-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#aa5cc3"/><stop offset="1" stop-color="#00a4dc"/></linearGradient></defs>'
    + '<path d="M12 2.5c-1.2 0-5.1 7.1-9.2 15.1-.8 1.6 7.3 3.9 9.2 3.9s10-2.3 9.2-3.9C17.1 9.6 13.2 2.5 12 2.5zm0 6.3c.9 0 3.2 4.3 5.2 8.6.4.9-3.9 1.9-5.2 1.9s-5.6-1-5.2-1.9c2-4.3 4.3-8.6 5.2-8.6z" fill="url(#jf-g)"/></svg>';

// Each mark its own gradient id (18 Nov.: the logo was transparent in the settings and the rows: every copy pointed
// to the first copy's « jf-g », and a hidden first copy left the others with no paint).
let jfSeq = 0;
export function jellyfinMark(cls = 'jf-mark') {
    const span = h('span', { class: cls, title: 'Jellyfin', role: 'img', 'aria-label': 'Jellyfin' });
    const gid = 'jf-g' + (++jfSeq);
    span.innerHTML = JELLYFIN_MARK.replace('id="jf-g"', `id="${gid}"`).replace('url(#jf-g)', `url(#${gid})`);
    return span;
}

const isSoundCloud = (t) => !!t && t.service === 'soundcloud';

// The platform the shell hands over once (app.js), for the links of rows.
let shellPlatform = null;
export function setAttributionPlatform(platform) { shellPlatform = platform; }

/// Opens an address in the system browser (Tauri) or a new tab (web).
export function openExternal(platform, url) {
    if (!url) return;
    platform = platform || shellPlatform;
    if (platform && typeof platform.openExternal === 'function') {
        Promise.resolve(platform.openExternal(url)).catch((e) => console.warn('[lien]', e));
        return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
}

export function soundcloudMark(cls = 'sc-mark') {
    const span = h('span', { class: cls, title: 'SoundCloud', role: 'img', 'aria-label': 'SoundCloud' });
    span.innerHTML = SOUNDCLOUD_MARK;
    return span;
}

function link(platform, url, label, cls) {
    return h('a', {
        class: cls, href: url, target: '_blank', rel: 'noopener noreferrer',
        onclick: (e) => { e.preventDefault(); e.stopPropagation(); openExternal(platform, url); },
    }, label);
}

/// "◖ SoundCloud · uploader · Écouter sur SoundCloud ↗" for a track, or null.
/// `compact` keeps the logo and the link only (rows, where the fallback's
/// own tag already says « extrait » or « bloqué »).
export function soundcloudCredit(t, platform, { compact = false } = {}) {
    if (!isSoundCloud(t)) return null;
    return h('span', { class: 'sc-credit' + (compact ? ' sc-credit--compact' : '') },
        soundcloudMark(),
        !compact && t.uploader ? (t.uploaderUrl ? link(platform, t.uploaderUrl, t.uploader, 'sc-credit__who') : h('span', { class: 'sc-credit__who' }, t.uploader)) : null,
        !compact && t.access === 'preview' ? h('span', { class: 'sc-badge', title: tr('attribution.previewTitle') }, tr('attribution.preview')) : null,
        !compact && t.access === 'blocked' ? h('span', { class: 'sc-badge sc-badge--off', title: tr('attribution.blockedTitle') }, tr('attribution.blocked')) : null,
        t.permalinkUrl ? link(platform, t.permalinkUrl, compact ? 'SoundCloud ↗' : tr('attribution.listenOn'), 'sc-credit__go') : null);
}

const isSpotify = (t) => !!t && t.service === 'spotify';

/// A Spotify song's page on Spotify (its link, or one made from its id), or ''.
export function spotifyTrackUrl(t) {
    if (!isSpotify(t)) return '';
    const link = String(t.permalinkUrl || '');
    if (/^https:\/\/open\.spotify\.com\//.test(link)) return link;
    const sub = String(t.subId || '');
    return /^[A-Za-z0-9]{22}$/.test(sub) ? `https://open.spotify.com/track/${sub}` : '';
}

/// Spotify's attribution for a song of its catalogue (its Design Guidelines): its logo, and a link that
/// opens the song in Spotify. The logo's box is at least 70 px wide (attribution.css .sp-credit__logo).
export function spotifyCredit(t, platform) {
    if (!isSpotify(t)) return null;
    const url = spotifyTrackUrl(t);
    return h('span', { class: 'sp-credit' },
        h('span', { class: 'sp-credit__logo', role: 'img', 'aria-label': 'Spotify' }, spotifyMark('sp-mark'), h('span', { class: 'sp-credit__word', 'aria-hidden': 'true' }, 'Spotify')),
        url ? link(platform, url, tr('attribution.openSpotify'), 'sp-credit__go') : null);
}

/// The credit of the track that plays, inside the player's "now playing"
/// screen (.mp-npfs) and its bar (.mu-np__txt). Call onPlayerChange() from
/// the player's listener.
/// `spotifyRef()`: the Spotify song Spotify plays for the one on screen (spotify:track:…), or '' — its credit
/// shows also when the song on screen is the user's own copy of it.
export function createNowPlayingCredit({ getPlayer, platform, getStream = () => null, spotifyRef = () => '' }) {
    let shownKey = '';

    function place(container, cls, build, before = null) {
        if (!container) return;
        let el = container.querySelector(':scope > .' + cls);
        const fresh = build();
        if (!fresh) { if (el) el.remove(); return; }
        fresh.classList.add(cls);
        if (el) el.replaceWith(fresh);
        else if (before && before.parentNode === container) container.insertBefore(fresh, before.nextSibling);
        else container.append(fresh);
    }

    function onPlayerChange(force = false) {
        const player = getPlayer();
        if (!player) return;
        const st = player.state();
        const t = st.trackData || (st.track && player.getTrack(st.track)) || null;
        const stream = getStream();
        const preview = !!(stream && stream.preview);
        let spRef = '';
        try { spRef = String(spotifyRef() || ''); } catch { spRef = ''; }
        const spId = /^spotify:track:([A-Za-z0-9]{22})$/.exec(spRef);
        const fs = document.querySelector('.mp-npfs:not(.k-npfs-remote)');
        const bar = document.querySelector('.mu-np__txt');
        const key = [t && t.id, spRef, preview, !!fs, !!bar, fs && fs.querySelector('.np-credit') ? 1 : 0, bar && bar.querySelector('.bar-credit') ? 1 : 0].join('|');
        if (!force && key === shownKey) return;
        shownKey = key;
        const credit = () => {
            if (isSpotify(t)) return spotifyCredit(t, platform);
            if (spId) return spotifyCredit({ service: 'spotify', subId: spId[1] }, platform);
            if (!isSoundCloud(t)) return null;
            return soundcloudCredit(preview && t.access !== 'preview' ? { ...t, access: 'preview' } : t, platform);
        };
        if (fs) {
            const meta = fs.querySelector('.npfs__meta');
            place(meta, 'np-credit', credit, meta && meta.querySelector('.npfs__rel'));
        }
        // Not in the bar (Lucas: a small cloud badly centred, and no room):
        // the "now playing" screen and the rows credit SoundCloud.
        if (bar) place(bar, 'bar-credit', () => null);
    }

    // The player builds its "now playing" screen on first open: credit it then.
    if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
        new MutationObserver(() => onPlayerChange()).observe(document.body, { childList: true });
    }
    // The credit stays mounted across pages: rebuilt in the new language.
    onLangChange(() => onPlayerChange(true));

    return { onPlayerChange };
}
