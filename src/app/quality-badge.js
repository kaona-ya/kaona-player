// What plays, as the common quality pill (« FLAC 24/96 », « MP3 320 »), in the
// computer's player bar: under the title, after « lu depuis … ». A click opens
// the track's technical sheet. The text, the colours and the « Sortie » words
// all come from track-info.js (qualityBadge, outputRows), as on the phone and
// the full screen (mobile.js paintQuality): this module only places the pill
// in the bar and feeds it the native engine's word (Windows, bit-perfect-windows:
// `quality` on the audio element), which turns it green when the card gets
// the file as it is.

import { h } from './dom.js';
import { t as tr, onLangChange } from './i18n.js';
import { qualityBadge, qualityTitle, playingOut } from './track-info.js';

/// The platform a track is read from: 'spotify', 'soundcloud', 'jellyfin',
/// 'subsonic', 'youtube', 'local', 'uppwind'…
export function sourceKindOf(track, library) {
    if (!track) return '';
    if (track.source === 'local') return 'local';
    const s = track.serverId && library && typeof library.serverById === 'function' ? library.serverById(track.serverId) : null;
    return (s && s.kind) || track.source || '';
}

/// The platform's small mark, at the right inside the pill (as on the iPhone).
/// `marks` maps a kind to its logo maker (attribution.js's, given by app.js:
/// that module brings its stylesheet, which the tests cannot load).
export function sourceMarkEl(kind, marks = {}) {
    const mark = typeof marks[kind] === 'function' ? marks[kind]('np-fmt__mark')
        : h('span', { class: 'np-fmt__mark np-fmt__mark--txt', 'aria-hidden': 'true', 'data-glyph': kind === 'youtube' ? '▶' : kind === 'local' ? '♪' : '☁' });
    return h('span', { class: 'np-fmt__src', 'data-kind': kind }, mark);
}

/// The pill element (`.np-fmt`, mobile.js's look): a button in all but name
/// (a span, so it sits in the bar's text without the player's button styles).
export function makeQualityPill(onOpen, className = 'np-fmt np-fmt--mini') {
    const open = (e) => { e.preventDefault(); e.stopPropagation(); onOpen(); };
    return h('span', {
        class: className, role: 'button', tabindex: '0', hidden: true,
        onclick: open,
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') open(e); },
    });
}

/// Paints a pill with qualityBadge's answer (`b`), or hides it (null). Shared
/// by mobile.js (the phone, the mini-player, the full screen) and the bar.
export function paintPill(el, b, title = '') {
    if (!el) return null;
    el.hidden = !b;
    if (!b) { el.textContent = ''; el.removeAttribute('title'); el.removeAttribute('aria-label'); return null; }
    if (el.textContent !== b.text) el.textContent = b.text;
    // No room for the whole (the bar's narrow column, the phone's mini-player): the first part alone.
    if (b.short && Number.isFinite(el.scrollWidth) && Number.isFinite(el.clientWidth) && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) el.textContent = b.short;
    el.classList.toggle('is-lossless', !!b.lossless);
    el.classList.toggle('is-converted', !!b.converted);
    el.classList.toggle('is-bitperfect', !!b.bitPerfect);
    if (title) { el.title = title; el.setAttribute('aria-label', `${b.text} · ${title}`); }
    else { el.removeAttribute('title'); el.removeAttribute('aria-label'); }
    return b;
}

/// The track whose audio plays for a player state: the alternative when one
/// stands for the track (fallback.js), else the track itself.
export function playingTrack(st, library, player = null) {
    if (!st || !st.track) return null;
    const via = st.trackData && st.trackData.via;
    const lookup = (id) => (library && typeof library.getTrackSync === 'function' ? library.getTrackSync(id) : null) || (player && typeof player.getTrack === 'function' ? player.getTrack(id) : null);
    return (via && via.id && lookup(via.id)) || lookup(st.track) || st.trackData || null;
}

/// The pill in the computer's player bar: just left of the heart (Lucas, 4 nov.,
/// as on the iPhone), with the platform's mark at its right; made again if the
/// bar is redrawn (as fallback.js).
/// The phones' bar is mobile.js's (paintMiniQuality).
export function setupQualityBadge({ bar = null, getPlayer, getAudioOut = () => null, library, openInfo, onQuality = null, marks = {} }) {
    let pill = null;
    let lastState = null;
    let audioEl = null;
    const doc = typeof document !== 'undefined' ? document : null;

    const current = () => {
        const p = getPlayer();
        const st = lastState || (p ? p.state() : null);
        return playingTrack(st, library, p);
    };

    // The engine's word changes after the song starts (it opens the card).
    function listenNative(p) {
        const a = p && p._audio;
        if (!a || a === audioEl || typeof a.addEventListener !== 'function') return;
        audioEl = a;
        a.addEventListener('quality', () => { paint(); if (onQuality) onQuality(); });
    }

    function describe() {
        const t = current();
        if (!t) return null;
        const q = library && library.quality;
        const out = playingOut(getPlayer(), getAudioOut(), t.id);
        const b = qualityBadge(t, { out, capKbps: q && q.metered ? q.stream() : 0, units: true });
        return b ? { ...b, title: qualityTitle(t, out) } : null;
    }

    function paint(st = null) {
        if (st) lastState = st;
        listenNative(getPlayer());
        const root = bar && bar.querySelector ? bar : (doc ? doc.querySelector('.mp-bar') : null);
        const holder = root ? root.querySelector('.mu-np__acts') : null;
        if (!holder) return null;
        const like = holder.querySelector('[data-mu="like-current"]');
        if (!pill || !holder.contains(pill) || (like && pill.nextElementSibling !== like)) {
            if (!pill) pill = makeQualityPill(() => { const t = current(); if (t && openInfo) openInfo(t); }, 'np-fmt np-fmt--bar');
            holder.insertBefore(pill, like || holder.firstChild);
        }
        const d = describe();
        const t = current();
        const pl = getPlayer();
        const cur = lastState || (pl ? pl.state() : null);
        const via = cur && cur.trackData && cur.trackData.via;
        // What plays comes from YouTube (fallback.js): YouTube's mark, whatever the song's own platform.
        const kind = !t ? '' : via && via.kind === 'youtube' ? 'youtube' : sourceKindOf(t, library);
        const name = via && via.label ? via.label : kind && library && typeof library.sourceLabel === 'function' ? library.sourceLabel(t) : '';
        // YouTube says nothing of its stream: the embedded player's usual quality, marked « ≈ » (Lucas, 4 nov.).
        // Spotify's player in the app (Web Playback SDK) does not say it either: AAC at
        // 256 kbps with Premium, as Spotify's web player. A lossy stream has no bit depth
        // (Lucas, 5 nov.: « la qualité en bits n'est pas indiquée »).
        const yt = d ? null
            : kind === 'youtube' ? { text: '≈ AAC 128 kbps', short: '≈ 128 kbps', lossless: false, converted: false, bitPerfect: false, title: tr('quality.youtubeTitle') }
            // Spotify (its own engine, or a song of another platform played there): the Spotify app plays it,
            // « Très élevée » is Ogg Vorbis at 320 kbps (18 Nov.: the bar showed Spotify's mark alone).
            // Not a Premium account: Spotify plays nothing here, so no quality is announced.
            : kind === 'spotify' && !via && library && library.spotifyNeedsPremium ? null
            : kind === 'spotify' || (via && via.kind === 'spotify') ? { text: '≈ OGG 320 kbps', short: '≈ 320 kbps', lossless: false, converted: false, bitPerfect: false, title: tr('quality.spotifyTitle') }
            : null;
        // A song known by a snapshot only (sent by Kaona Connect, a Kaona playlist's
        // item): its server says its quality, then the pill and the full screen follow.
        if (!d && t && (kind === 'subsonic' || kind === 'jellyfin') && library && typeof library.fillQuality === 'function') {
            library.fillQuality(t.id).then((ok) => { if (ok) { paint(); if (onQuality) onQuality(); } }).catch(() => {});
        }
        const shown = paintPill(pill, d || yt, d ? [d.title, name].filter(Boolean).join(' · ') : yt ? yt.title : '');
        // No format known (YouTube, a stream): the platform's mark alone.
        if (!shown && kind) {
            pill.hidden = false;
            pill.classList.add('is-mark-only');
            pill.title = name;
            pill.setAttribute('aria-label', name);
        } else pill.classList.remove('is-mark-only');
        // A narrow window: the title cut short, the pill gives up its kbps for it.
        const shownBadge = d || yt;
        const titleEl = root.querySelector('.mu-np__t');
        if (shown && shownBadge.short && titleEl && Number.isFinite(titleEl.scrollWidth) && titleEl.clientWidth > 0 && titleEl.scrollWidth > titleEl.clientWidth + 1) pill.textContent = shownBadge.short;
        // One mark only (Lucas, 4 nov.: three SoundCloud clouds after a pause).
        for (const old of pill.querySelectorAll('.np-fmt__src')) old.remove();
        if (kind) {
            const mark = sourceMarkEl(kind, marks);
            // A song read from another copy: its mark opens « Remplacer par… » (fallback.js's hidden button).
            const viaBtn = via && root.querySelector('.k-via');
            if (viaBtn) {
                mark.classList.add('is-via');
                mark.title = viaBtn.title || viaBtn.textContent || name;
                mark.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); viaBtn.click(); });
            }
            pill.append(mark);
        }
        return d && shown;
    }

    if (bar && typeof MutationObserver !== 'undefined') {
        new MutationObserver(() => { if (pill && !bar.contains(pill)) paint(); }).observe(bar, { childList: true, subtree: true });
    }
    onLangChange(() => paint());
    return { paint, pill: () => pill, describe };
}
