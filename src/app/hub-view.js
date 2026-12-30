// A Last.fm friend's page, #/lastfm/<name>: the look of a Kaolu profile made from his public Last.fm (GET
// /v1/lastfm/user), marked with Last.fm's mark: he is no member, and no account is made for him. Its « Blend » and
// « Écouter avec » are a profile's. The profile's pieces (profile-view.js) are reused: the header's look, the artists
// with their photos, the activity rows, the cards. The members to follow are in the Friends tab (people.js).

import { h } from './dom.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { stillImg } from './friends-panel.js';
import { openExternal } from './attribution.js';
import { nf, section, activityRow, miniArtist, artistBubble, blendButton, tileOf } from './profile-view.js';
import { compatPill } from './compat.js';
import './hub.css';

const initial = (s) => (String(s || '?').replace(/^@/, '').charAt(0) || '?').toUpperCase();

/** Last.fm's mark, small: these people and pages come from Last.fm. */
export function lastfmMark(cls = '') {
    return h('span', { class: 'hub-lfm ' + cls, title: 'Last.fm', 'aria-label': 'Last.fm' }, 'last.fm');
}

function signInFirst(go) {
    return h('div', { class: 'page' }, h('div', { class: 'empty' }, h('strong', null, t('profile.signIn')), h('p', null, t('profile.signInSub')),
        h('button', { class: 'btn btn--primary', onclick: () => go('/settings?tab=general') }, t('profile.signInBtn'))));
}

// A song heard by name (Last.fm's), played here as any song known by its name (library.namedTrack).
function playNamed({ library, player }, tr, label) {
    if (!player || !library || !library.namedTrack || !tr) return;
    const g = library.namedTrack({ title: tr.title, artist: tr.artist, album: tr.album || '', cover: tr.cover || '' });
    if (!g) return;
    if (library.armNamed) library.armNamed(g.id);
    player.playTracks([g.id], 0, 'lastfm:' + g.id, label);
}

// ----- #/lastfm/<name>: a Last.fm friend's page -----

export async function viewLastfmProfile(nameArg, ctx) {
    const { kaona, go, toast, db, platform, library } = ctx;
    const me = kaona && kaona.me ? kaona.me() : null;
    if (!me) return signInFirst(go);
    const name = String(nameArg || '').trim();
    const lfUrl = 'https://www.last.fm/user/' + encodeURIComponent(name);
    let u = null;
    let err = null;
    try { u = await kaona.lastfmUser(name); } catch (e) { err = e; }
    // Not his account (Last.fm's 404, « introuvable ou privé »): said. The route missing on a server not
    // updated yet (« route inconnue »), or Last.fm silent: the page from what the friends' list knows of him.
    const unknown = err && err.status === 404 && !/route inconnue/i.test(String((err.data && err.data.error) || err.message || ''));
    let partial = false;
    if (!u && !unknown && kaona.lastfmFriends) {
        const r = await kaona.lastfmFriends().catch(() => null);
        const f = ((r && r.friends) || []).find((x) => String(x.name).toLowerCase() === name.toLowerCase());
        if (f) {
            partial = true;
            u = { name: f.name, realname: f.realname || '', url: f.url || lfUrl, image: f.image || '', country: '', playcount: 0, artistCount: null, registered: null, artists: { month: [], overall: [] }, tracks: [], recent: f.track ? [f.track] : [] };
        }
    }
    if (!u) {
        return h('div', { class: 'page hub' }, h('div', { class: 'empty' },
            h('strong', null, unknown ? t('hub.lfNotFound', { name }) : t('hub.lfUnreachable')),
            h('p', null, h('button', { type: 'button', class: 'hub-follow', onclick: () => openExternal(platform, lfUrl) }, t('profile.num.onLastfm')))));
    }
    const label = u.realname || u.name;
    const recent = u.recent || [];
    const nowTr = recent[0] || null;

    // « Écouter avec »: the friends' panel follows him (friends-panel.js listenWith) when it offers it; else his
    // song now (or his last) plays here once.
    const friendsApi = typeof window !== 'undefined' ? window.__kaonaFriends : null;
    const along = h('button', { type: 'button', class: 'pf-follow pf-blend', disabled: !nowTr, onclick: () => {
        if (friendsApi && typeof friendsApi.listenWith === 'function') friendsApi.listenWith({ lastfm: u.name, label });
        else playNamed(ctx, nowTr, label);
    } }, icon('together', { size: 16 }), h('span', { class: 'pf-follow__l' }, t('friends.along')));
    const blend = blendButton({ kind: 'lastfm', handle: u.name, name: label, avatar: u.image || '', lastfm: u.name }, { db, kaona, toast, go });
    const site = h('button', { type: 'button', class: 'pf-follow pf-blend', title: lfUrl, onclick: () => openExternal(platform, u.url || lfUrl) }, icon('globe', { size: 16 }), h('span', { class: 'pf-follow__l' }, t('profile.num.onLastfm')));

    const since = u.registered ? new Date(u.registered).getFullYear() : null;
    const head = h('div', { class: 'pf-head' },
        h('div', { class: 'pf-avatar' }, u.image ? stillImg(u.image, initial(label), 256) : h('span', null, initial(label))),
        h('div', { class: 'pf-head__txt' },
            h('h1', { class: 'pf-name' }, label),
            h('div', { class: 'pf-handle' }, lastfmMark(), u.name, u.country ? h('span', null, '· ' + u.country) : null),
            // The buttons right under the name, as a Kaona profile's (Lucas, 21 Nov.).
            h('div', { class: 'pf-acts pf-acts--under' }, along, blend, site, compatPill({ kind: 'lastfm', name: u.name, label }, ctx)),
            h('div', { class: 'pf-counts' },
                u.playcount ? h('span', { class: 'pf-count' }, h('b', null, nf(u.playcount)), ' ', t('hub.scrobbles')) : null,
                u.artistCount ? h('span', { class: 'pf-count' }, h('b', null, nf(u.artistCount)), ' ', t('hub.artists')) : null,
                since ? h('span', { class: 'pf-count' }, t('hub.since', { year: since })) : null),
            h('p', { class: 'hub-note' }, t(partial ? 'hub.lfPartial' : 'hub.lfNote'))));

    const asArtists = (list) => (list || []).map((a) => {
        const own = library && typeof library.artistNamed === 'function' ? library.artistNamed(a.name) : null;
        return { name: a.name, n: a.playcount, id: own ? own.id : null };
    });
    const month = asArtists(u.artists && u.artists.month);
    const overall = asArtists(u.artists && u.artists.overall);

    const main = h('div', { class: 'pf-main' }, ...[
        overall.length ? section(t('hub.topArtists'), h('div', { class: 'hub-artists' }, overall.slice(0, 8).map((a) => artistBubble(a, go)))) : null,
        recent.length ? section(nowTr && nowTr.live ? t('profile.nowListening') : t('hub.recentTracks'), h('div', { class: 'pf-feed' }, recent.map((x) => activityRow({
            cover: x.cover, q: x, title: [x.artist, x.title].filter(Boolean).join(' - '), sub: x.album || '', at: x.at, live: x.live,
            onclick: ctx.player ? () => playNamed(ctx, x, label) : null,
        })))) : h('p', { class: 'muted' }, t('hub.noRecent')),
    ].filter(Boolean));
    const side = h('aside', { class: 'pf-side' },
        partial ? null : h('section', { class: 'pf-card' }, h('h3', null, t('profile.numbers')),
            h('div', { class: 'hub-tiles' },
                tileOf(t('profile.num.scrobbles'), nf(u.playcount), since ? t('hub.since', { year: since }) : ''),
                u.artistCount ? tileOf(t('profile.num.artists'), nf(u.artistCount), '') : null)),
        month.length ? h('section', { class: 'pf-card' }, h('h3', null, t('profile.thisMonth')), h('div', { class: 'pf-mini-list' }, month.slice(0, 10).map((a, i) => miniArtist(a, i, go)))) : null);
    return h('div', { class: 'page page--profile hub-lfpage' }, head, h('div', { class: 'pf-overview' }, main, side));
}
