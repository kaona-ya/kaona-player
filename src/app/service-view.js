// The SoundCloud and Spotify sections of Sources. Both are reached through
// the Kaolu Account: « Connecter … » asks kaona-api for the authorization page,
// opens it (the system browser in the desktop and phone apps, the same tab on
// the web), then asks the account until the link is made. « Déconnecter »
// removes the link from the account, so from every device.

import { spotifyAllowed, spotifyAccessPage } from './spotify-allowed.js';
import { askConfirm } from './dialog.js';
import { h } from './dom.js';
import { openExternal, soundcloudMark, spotifyMark } from './attribution.js';
import { spotifyPausedUntil } from '../sources/spotify.js';
import { t, dateLocale } from './i18n.js';

const SERVICES = {
    soundcloud: {
        name: 'SoundCloud',
        mark: soundcloudMark,
        btn: 'btn--soundcloud',
        intro: () => t('serviceView.soundcloud.intro'),
        arrive: () => t('serviceView.soundcloud.arrive'),
        status: (kaona) => kaona.soundcloudStatus(),
        profile: (u) => (u && u.username ? '@' + u.username : t('serviceView.yourAccount')),
    },
    spotify: {
        name: 'Spotify',
        mark: spotifyMark,
        btn: 'btn--spotify',
        intro: () => t('serviceView.spotify.intro'),
        arrive: () => t('serviceView.spotify.arrive'),
        status: (kaona) => kaona.spotifyStatus(),
        profile: (u) => (u && u.username) || t('serviceView.yourAccount'),
    },
};

const waiting = {}; // kind -> { controller } while the user is on the service's page

function serviceSection(kind, { library, platform, kaona, toast, rerender, go }) {
    const sv = SERVICES[kind];
    const returnMark = `${kind}=retour`;
    const body = h('div', { class: 'sc-connect' }, h('span', { class: 'muted' }, t('serviceView.checking')));
    const section = h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, sv.name),
        h('p', { class: 'muted' }, sv.intro()),
        body);
    const fill = (...nodes) => body.replaceChildren(...nodes.filter(Boolean));
    const err = (text) => h('div', { class: 'form__error', style: { width: '100%' } }, text);
    const say = (e) => toast(t('serviceView.error', { name: sv.name, msg: e.message || e }), 5000);

    // Spotify's playback rights (a relink of a link made before them).
    const playReady = (st) => !!st.canPlay && (platform.kind !== 'web' || st.canStream !== false);
    async function wait({ ready = null } = {}) {
        const controller = new AbortController();
        waiting[kind] = { controller };
        render().catch(() => {});
        try {
            const s = await library.waitForService(kind, { signal: controller.signal, ready });
            if (s) toast(t('serviceView.linkedToast', { name: sv.name, arrive: sv.arrive() }));
        } catch (e) {
            say(e);
        } finally {
            if (waiting[kind] && waiting[kind].controller === controller) delete waiting[kind];
            rerender();
        }
    }

    async function connect(btn, { forPlay = false } = {}) {
        btn.disabled = true;
        try {
            if (platform.kind === 'web') {
                // Same tab: the service, then kaona-api's callback, then back here.
                const returnTo = location.href.split('#')[0] + '#/sources?' + returnMark + (forPlay ? '-lecture' : '');
                location.assign(await library.linkService(kind, { returnTo }));
                return;
            }
            openExternal(platform, await library.linkService(kind));
            wait({ ready: forPlay ? playReady : null });
        } catch (e) {
            btn.disabled = false;
            say(e);
        }
    }

    async function render() {
        if (!kaona.isSignedIn()) {
            fill(h('span', { class: 'muted' }, t('serviceView.signInFirst', { name: sv.name })),
                go ? h('button', { class: 'btn', onclick: () => go('/settings?tab=general') }, t('serviceView.signIn')) : null);
            return;
        }
        if (kaona.kind === 'mock') { fill(h('span', { class: 'muted' }, t('serviceView.mock', { name: sv.name }))); return; }
        if (waiting[kind]) {
            fill(sv.mark(), h('span', null, t('serviceView.waiting', { name: sv.name })),
                h('button', { class: 'btn', onclick: () => { waiting[kind].controller.abort(); delete waiting[kind]; rerender(); } }, t('common.cancel')));
            return;
        }
        let st;
        try { st = await sv.status(kaona); } catch (e) { fill(err(t('serviceView.unreachable', { msg: e.message || e }))); return; }
        if (!st.configured) { fill(h('span', { class: 'muted' }, t('serviceView.noKey', { name: sv.name }))); return; }
        const here = library.serviceServer(kind);
        const unlink = h('button', {
            class: 'btn btn--danger',
            onclick: async () => {
                if (!await askConfirm(t('serviceView.unlinkConfirm', { name: sv.name }))) return;
                try { await library.unlinkService(kind); toast(t('serviceView.unlinked', { name: sv.name })); } catch (e) { toast(t('serviceView.failed', { msg: e.message || e })); }
                rerender();
            },
        }, t('serviceView.unlink'));
        if (st.linked) {
            const who = sv.profile(st.user);
            const profile = st.user && st.user.permalinkUrl
                ? h('a', { href: st.user.permalinkUrl, target: '_blank', rel: 'noopener noreferrer', onclick: (e) => { e.preventDefault(); openExternal(platform, st.user.permalinkUrl); } }, who)
                : who;
            // Spotify linked before playback was asked for: one more yes on Spotify's page.
            const wantsPlay = kind === 'spotify' && (!st.canPlay || (platform.kind === 'web' && st.canStream === false));
            if (here && wantsPlay) {
                const again = h('button', { class: 'btn ' + sv.btn, title: t('serviceView.playConsentTitle'), onclick: () => connect(again, { forPlay: true }) }, sv.mark(), t('serviceView.allowPlayback'));
                fill(sv.mark(), h('span', null, t('serviceView.linkedTo'), profile, ' · ', h('span', { class: 'muted' }, t('serviceView.playNotAllowed'))), again, unlink);
                return;
            }
            // SoundCloud's daily quota, as this device uses it (soundcloud.js).
            const use = kind === 'soundcloud' && library.soundcloudUsage ? library.soundcloudUsage() : null;
            const usage = use ? h('div', { class: 'muted', style: { width: '100%', fontSize: '12px', marginTop: '6px' } },
                use.blocked
                    ? t('serviceView.scPaused', { time: new Date(use.blockedUntil).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' }) })
                    : t('serviceView.scUsage', { streams: use.streams, budgetStreams: use.budget.streams, search: use.search, budgetSearch: use.budget.search })) : null;
            const spPause = kind === 'spotify' ? spotifyPausedUntil('player', 'playlists', 'library') : 0;
            const paused = spPause ? h('div', { class: 'muted', style: { width: '100%', fontSize: '12px', marginTop: '6px' } }, t('serviceView.spPaused', { time: new Date(spPause).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' }) })) : null;
            if (here) { fill(sv.mark(), h('span', null, t('serviceView.linkedTo'), profile, kind === 'spotify' ? h('span', { class: 'muted' }, t('serviceView.playsBySpotify')) : null), unlink, usage, paused); return; }
            const add = h('button', {
                class: 'btn btn--primary',
                onclick: async () => {
                    add.disabled = true;
                    try { await library.addService(kind); toast(t('serviceView.added', { name: sv.name })); } catch (e) { add.disabled = false; say(e); }
                },
            }, t('serviceView.addHere'));
            fill(sv.mark(), h('span', null, t('serviceView.accountLinkedTo'), profile, '.'), add, unlink);
            return;
        }
        const btn = h('button', { class: 'btn ' + sv.btn, onclick: () => connect(btn) }, sv.mark(), t('serviceView.connect', { name: sv.name }));
        fill(...(kind === 'spotify' ? askAccess({ kaona, platform, toast }) : []), btn, st.error ? err(t('serviceView.lastTry', { msg: st.error })) : null);
    }

    // Back from the service on the web: the link should be there already.
    if (location.hash.includes(returnMark) && !waiting[kind]) {
        const forPlay = location.hash.includes(returnMark + '-lecture');
        history.replaceState(null, '', location.href.replace(new RegExp(`[?&]${kind}=retour(-lecture)?`), ''));
        if (kaona.isSignedIn() && (forPlay || !library.serviceServer(kind))) {
            const controller = new AbortController();
            waiting[kind] = { controller };
            library.waitForService(kind, { signal: controller.signal, timeoutMs: 20000, intervalMs: 1000, ready: forPlay ? playReady : null })
                .then((s) => { if (s) toast(t('serviceView.linkedToast', { name: sv.name, arrive: sv.arrive() })); })
                .catch(say)
                .finally(() => { delete waiting[kind]; rerender(); });
        }
    }
    render().catch((e) => fill(err(String(e.message || e))));
    return section;
}

export const soundcloudSection = (ctx) => serviceSection('soundcloud', ctx);
// Spotify: only for the accounts kaona-api opens it to (spotify-allowed.js); nothing at all for the others.
// On a computer they are told so, with the way to ask for it.
export function spotifySection(ctx) {
    if (spotifyAllowed(ctx.kaona, ctx.library)) return serviceSection('spotify', ctx);
    const ask = askAccess(ctx);
    return ask.length ? h('div', { class: 'section' }, h('h2', { class: 'section__title' }, 'Spotify'), h('div', { class: 'sc-connect' }, ask)) : null;
}
function askAccess({ kaona, platform, toast }) {
    const page = document.documentElement.classList.contains('k-sheet') ? spotifyAccessPage(kaona) : '';
    if (!page) return [];
    return [
        h('p', { class: 'muted', style: { width: '100%', margin: 0 } }, t('spotifyAsk.sub')),
        h('button', { type: 'button', class: 'btn', onclick: () => { openExternal(platform, page); toast(t('spotifyAsk.opened'), 4000); } }, t('spotifyAsk.btn')),
    ];
}
