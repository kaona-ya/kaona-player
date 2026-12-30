// The attribution SoundCloud asks of a player of our own (API Terms of Use):
// the uploader credited, the SoundCloud logo shown, and a link to the track's
// page on SoundCloud. Rows, album pages and the queue build it with
// `soundcloudCredit`; the "now playing" screen and the bar belong to
// uppwind-music-player, so `createNowPlayingCredit` mounts it into them, the
// way the lyrics panel mounts itself (lyrics-panel.js).
//
// The SoundCloud mark below is drawn here (cloud and bars, SoundCloud orange).

import { h } from './dom.js';
import { t as tr, onLangChange } from './i18n.js';
import { spotifyIconSvg, spotifyFullLogoSvg, MIN_ICON, MIN_FULL_LOGO, spotifyItemUrl, spotifyLinkText } from './spotify-brand.js';
import './attribution.css';

// SoundCloud's own cloud, one shape in one colour: white on a dark page, black on a light one (attribution.css).
export const SOUNDCLOUD_MARK = '<svg viewBox="0 6.6 24 10.8" aria-hidden="true" focusable="false"><path fill="currentColor" d="M23.999 14.165c-.052 1.796-1.612 3.169-3.4 3.169h-8.18a.68.68 0 0 1-.675-.683V7.862a.747.747 0 0 1 .452-.724s.75-.513 2.333-.513a5.364 5.364 0 0 1 2.763.755 5.433 5.433 0 0 1 2.57 3.54c.282-.08.574-.121.868-.12.884 0 1.73.358 2.347.992s.948 1.49.922 2.373ZM10.721 8.421c.247 2.98.427 5.697 0 8.672a.264.264 0 0 1-.53 0c-.395-2.946-.22-5.718 0-8.672a.264.264 0 0 1 .53 0ZM9.072 9.448c.285 2.659.37 4.986-.006 7.655a.277.277 0 0 1-.55 0c-.331-2.63-.256-5.02 0-7.655a.277.277 0 0 1 .556 0Zm-1.663-.257c.27 2.726.39 5.171 0 7.904a.266.266 0 0 1-.532 0c-.38-2.69-.257-5.21 0-7.904a.266.266 0 0 1 .532 0Zm-1.647.77a26.108 26.108 0 0 1-.008 7.147.272.272 0 0 1-.542 0 27.955 27.955 0 0 1 0-7.147.275.275 0 0 1 .55 0Zm-1.67 1.769c.421 1.865.228 3.5-.029 5.388a.257.257 0 0 1-.514 0c-.21-1.858-.398-3.549 0-5.389a.272.272 0 0 1 .543 0Zm-1.655-.273c.388 1.897.26 3.508-.01 5.412-.026.28-.514.283-.54 0-.244-1.878-.347-3.54-.01-5.412a.283.283 0 0 1 .56 0Zm-1.668.911c.4 1.268.257 2.292-.026 3.572a.257.257 0 0 1-.514 0c-.241-1.262-.354-2.312-.023-3.572a.283.283 0 0 1 .563 0Z"/></svg>';

// Spotify's logo is its own artwork (spotify-brand.js): the icon at 21 px high at least, the full logo at 70 px wide
// at least, white on a dark page and black on a light one (attribution.css). The playlist pages, the rows of a
// Spotify folder and everything Spotify plays carry it, with a link back to Spotify.
export const SPOTIFY_MARK = spotifyIconSvg(MIN_ICON);

// The name in plain letters, for a place too small for the logo (a pill of a row, the quality badge): Spotify's logo
// is never shown under its minimum size.
export function spotifyName(cls = 'sp-name') {
    return h('span', { class: cls + ' sp-name', title: 'Spotify' }, 'Spotify');
}

export function spotifyMark(cls = 'sp-mark') {
    const span = h('span', { class: cls, title: 'Spotify', role: 'img', 'aria-label': 'Spotify' });
    span.innerHTML = SPOTIFY_MARK;
    return span;
}

// Spotify's full logo (icon and word together), `width` px wide, 70 at least.
export function spotifyFullLogo(cls = 'sp-logo', width = MIN_FULL_LOGO) {
    const span = h('span', { class: cls, role: 'img', 'aria-label': 'Spotify' });
    span.innerHTML = spotifyFullLogoSvg(width);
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
    return isSpotify(t) ? spotifyItemUrl(t, 'track') : '';
}

/// Whether Spotify's app is installed on this device: true, false, or null when the platform cannot say.
export function spotifyInstalled(platform) {
    platform = platform || shellPlatform;
    if (!platform) return null;
    try {
        const v = typeof platform.spotifyInstalled === 'function' ? platform.spotifyInstalled() : platform.spotifyInstalled;
        return typeof v === 'boolean' ? v : null;
    } catch { return null; }
}

/// The button that leads back to Spotify (its Design Guidelines): « OPEN SPOTIFY », « PLAY ON SPOTIFY » or
/// « LISTEN ON SPOTIFY », « GET SPOTIFY FREE » when the app is known not to be there. `url`: a page of
/// open.spotify.com. The words are Spotify's own, not translated.
export function spotifyButton(url, platform, { how = 'open', cls = 'sp-credit__go' } = {}) {
    if (!/^https:\/\/open\.spotify\.com\//.test(String(url || ''))) return null;
    return link(platform, url, spotifyLinkText({ installed: spotifyInstalled(platform), how }), cls);
}

/// Spotify's attribution for what comes from its catalogue (its Design Guidelines): its full logo, and a button
/// that opens the song, album, playlist or artist in Spotify. `item`: a song of the app, or { subId } with `kind`.
export function spotifyCredit(item, platform, { kind = 'track', how = 'open' } = {}) {
    if (!isSpotify(item)) return null;
    const url = spotifyItemUrl(item, kind);
    return h('span', { class: 'sp-credit' },
        spotifyFullLogo('sp-credit__logo'),
        url ? spotifyButton(url, platform, { how }) : null);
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
        // The bar carries Spotify's full logo for a Spotify song (a link in it leads back to Spotify); the "now
        // playing" screen and the rows credit SoundCloud.
        if (bar) place(bar, 'bar-credit', () => {
            if (!isSpotify(t) && !spId) return null;
            const item = isSpotify(t) ? t : { service: 'spotify', subId: spId[1] };
            const url = spotifyItemUrl(item, 'track');
            const logo = spotifyFullLogo('sp-credit__logo');
            return h('span', { class: 'sp-credit sp-credit--bar' }, url ? link(platform, url, logo, 'sp-credit__logolink') : logo);
        });
    }

    // The player builds its "now playing" screen on first open: credit it then.
    if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
        new MutationObserver(() => onPlayerChange()).observe(document.body, { childList: true });
    }
    // The credit stays mounted across pages: rebuilt in the new language.
    onLangChange(() => onPlayerChange(true));

    return { onPlayerChange };
}
