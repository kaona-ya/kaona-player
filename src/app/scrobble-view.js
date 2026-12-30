// Réglages › Scrobbling: ListenBrainz, and Last.fm when it can be linked (lastfm-link.js), through the Kaolu Account.
// kaona-api sends every device's listens to both (no secret on the device):
// Last.fm is linked by its authorization page, ListenBrainz by the user's own
// token (listenbrainz.org › Paramètres), kept sealed on the server.
//
// Also the « en cours » announcer: once per song started, the account tells
// Last.fm and ListenBrainz what plays.

import { h } from './dom.js';
import { openExternal } from './attribution.js';
import { t } from './i18n.js';

import { cleanForScrobble } from './scrobble-clean.js';
import { strictTrack } from './spotify-strict.js';
import { LASTFM_LINK } from './lastfm-link.js';

export function createNowPlayingAnnouncer({ getPlayer, kaona, library }) {
    let last = '';
    let linked = null; // null: unknown yet
    async function refresh() {
        if (!kaona.isSignedIn() || typeof kaona.scrobbleStatus !== 'function') { linked = false; return; }
        try { const s = await kaona.scrobbleStatus(); linked = !!(s.lastfm && s.lastfm.linked) || !!(s.listenbrainz && s.listenbrainz.linked); } catch { linked = false; }
    }
    function onPlayer(st) {
        if (!st.playing || !st.track || st.track === last || !st.trackData) return;
        last = st.track;
        if (linked === false) return;
        const td = st.trackData;
        const meta = library.getTrackSync(st.track) || {};
        // Strict Spotify: what Spotify plays is not announced to Last.fm nor ListenBrainz.
        if (strictTrack(meta) || strictTrack(td)) return;
        const clean = cleanForScrobble({ artist: meta.artist || td.artist, title: meta.title || td.title, album: meta.album || td.album || '', service: meta.service || td.service, uploader: meta.uploader || td.uploader });
        if (!clean.artist || !clean.title) return;
        kaona.scrobbleNow({ ...clean, durationMs: Math.round((st.duration || 0) * 1000) }).catch(() => {});
    }
    let off = null;
    return {
        start() { const p = getPlayer(); if (p && !off) off = p.on(onPlayer); refresh(); },
        refresh,
    };
}

export async function scrobbleSettings({ kaona, platform, toast, rerender, announcer, pollDelayMs = 2000, linkLastfm = LASTFM_LINK }) {
    let cancelled = false;
    const box = h('div', { class: 'scrobble' }, h('span', { class: 'muted' }, t('scrobbleView.checking')));
    const section = h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, 'Scrobbling'),
        h('p', { class: 'muted' }, t(linkLastfm ? 'scrobbleView.intro' : 'setSheet.scrobbleIntro')),
        box);
    section._cancel = () => { cancelled = true; };
    if (!kaona.isSignedIn() || typeof kaona.scrobbleStatus !== 'function') {
        box.replaceChildren(h('span', { class: 'muted' }, kaona.kind === 'mock' ? t('scrobbleView.mock') : t('scrobbleView.signInFirst')));
        return section;
    }
    let st;
    try { st = await kaona.scrobbleStatus(); } catch (e) { box.replaceChildren(h('div', { class: 'form__error' }, t('scrobbleView.unreachable', { msg: e.message || e }))); return section; }
    const count = (s) => (s.sent || s.waiting ? h('small', { class: 'muted' }, t('scrobbleView.count', { sent: s.sent, waiting: s.waiting })) : null);
    const done = async (msg) => { toast(msg); if (announcer) await announcer.refresh(); rerender(); };

    // Last.fm: its page to authorize, then back here.
    let lastfm;
    if (!linkLastfm && !st.lastfm.linked) lastfm = null;
    else if (!st.lastfm.configured) lastfm = h('div', { class: 'scrobble__row' }, h('strong', null, 'Last.fm'), h('span', { class: 'muted' }, t('scrobbleView.noLastfmKey')));
    else if (st.lastfm.linked) {
        lastfm = h('div', { class: 'scrobble__row' }, h('strong', null, 'Last.fm'), h('span', null, t('scrobbleView.linkedTo'), h('b', null, st.lastfm.user || t('scrobbleView.yourAccount')), count(st.lastfm)),
            h('button', { class: 'btn btn--danger btn--mini', onclick: async () => { try { await kaona.lastfmUnlink(); await done(t('scrobbleView.lastfmUnlinked')); } catch (e) { toast('Last.fm : ' + (e.message || e), 5000); } } }, t('scrobbleView.unlink')));
    } else {
        const connect = h('button', { class: 'btn btn--primary', onclick: async () => {
            connect.disabled = true;
            try {
                if (platform.kind === 'web') {
                    const r = await kaona.lastfmLink({ returnTo: location.href.split('#')[0] + '#/settings' });
                    location.assign(r.authorizeUrl);
                    return;
                }
                const r = await kaona.lastfmLink({});
                openExternal(platform, r.authorizeUrl);
                connect.textContent = t('scrobbleView.waitingLastfm');
                let wasConnected = !!box.isConnected;
                for (let i = 0; i < 150; i++) {
                    await new Promise((res) => setTimeout(res, pollDelayMs));
                    if (box.isConnected) wasConnected = true;
                    if (cancelled || (wasConnected && !box.isConnected)) return;
                    const s = await kaona.scrobbleStatus().catch(() => null);
                    if (box.isConnected) wasConnected = true;
                    if (cancelled || (wasConnected && !box.isConnected)) return;
                    if (s && s.lastfm.linked) { await done(t('scrobbleView.lastfmLinked')); return; }
                    if (s && s.lastfm.error) { toast(t('scrobbleView.lastfmError', { msg: s.lastfm.error }), 5000); break; }
                }
            } catch (e) { toast(t('scrobbleView.lastfmError', { msg: e.message || e }), 5000); }
            connect.disabled = false;
            connect.textContent = t('scrobbleView.connectLastfm');
        } }, t('scrobbleView.connectLastfm'));
        lastfm = h('div', { class: 'scrobble__row' }, h('strong', null, 'Last.fm'), connect, st.lastfm.error ? h('span', { class: 'form__error' }, t('scrobbleView.lastTry', { msg: st.lastfm.error })) : null);
    }

    // ListenBrainz: the user's token.
    let lb;
    if (st.listenbrainz.linked) {
        lb = h('div', { class: 'scrobble__row' }, h('strong', null, 'ListenBrainz'), h('span', null, t('scrobbleView.linkedTo'), h('b', null, st.listenbrainz.user || t('scrobbleView.yourAccount')), count(st.listenbrainz)),
            h('button', { class: 'btn btn--danger btn--mini', onclick: async () => { try { await kaona.listenbrainzUnlink(); await done(t('scrobbleView.lbUnlinked')); } catch (e) { toast('ListenBrainz : ' + (e.message || e), 5000); } } }, t('scrobbleView.unlink')));
    } else {
        const input = h('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: t('scrobbleView.lbTokenPlaceholder'), 'aria-label': t('scrobbleView.lbTokenLabel') });
        const save = h('button', { class: 'btn', onclick: async () => {
            save.disabled = true;
            try { const r = await kaona.listenbrainzLink(input.value.trim()); input.value = ''; await done(t('scrobbleView.lbLinked', { user: r.user })); } catch (e) { toast(t('scrobbleView.lbError', { msg: e.message || e }), 5000); }
            save.disabled = false;
        } }, t('scrobbleView.link'));
        lb = h('div', { class: 'scrobble__row scrobble__row--lb' }, h('strong', null, 'ListenBrainz'), input, save,
            h('small', { class: 'muted' }, t(linkLastfm ? 'scrobbleView.lbHelp' : 'setSheet.lbHelp')));
    }
    box.replaceChildren(...[lastfm, lb].filter(Boolean));
    return section;
}
