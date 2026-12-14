// The Hub (Lucas, 20 Nov.: « un onglet Hub dans le menu Plus »): the Kaona members he can follow (kaona-api
// GET /v1/profiles/discover, each one cut down to what he lets others see), and, while Kaona has few members,
// his Last.fm friends (GET /v1/lastfm/friends). A Last.fm friend opens #/lastfm/<name>: a page in the look of
// a Kaona profile made from his public Last.fm (GET /v1/lastfm/user), marked with Last.fm's mark: he is not a
// Kaona member, and no account is made for him. Its « Blend » and « Écouter avec » are a profile's.
// The profile's pieces (profile-view.js) are reused: the header's look, the artists with their photos, the
// activity rows, the cards; nothing of his own (no films, no favourites, no journal: a Last.fm friend has none
// in Kaona).

import { h, thumb } from './dom.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { stillImg } from './friends-panel.js';
import { openExternal } from './attribution.js';
import { loadBlends, blendRoute } from './social.js';
import { ago, nf, section, activityRow, miniArtist, artistBubble, blendButton, tileOf } from './profile-view.js';
// Lot 4: the activity at the top, the compatibility on the members' cards and a Last.fm friend's page.
import { activitySection } from './activity-feed.js';
import { compatPill } from './compat.js';
import './hub.css';

const initial = (s) => (String(s || '?').replace(/^@/, '').charAt(0) || '?').toUpperCase();

/** Last.fm's mark, small: these people and pages come from Last.fm. */
export function lastfmMark(cls = '') {
    return h('span', { class: 'hub-lfm ' + cls, title: 'Last.fm', 'aria-label': 'Last.fm' }, 'last.fm');
}

function signInFirst(go) {
    return h('div', { class: 'page' }, h('div', { class: 'empty' }, h('strong', null, t('profile.signIn')), h('p', null, t('profile.signInSub')),
        h('button', { class: 'btn btn--primary', onclick: () => go('/settings?tab=account') }, t('profile.signInBtn'))));
}

// A song heard by name (Last.fm's), played here as any song known by its name (library.namedTrack).
function playNamed({ library, player }, tr, label) {
    if (!player || !library || !library.namedTrack || !tr) return;
    const g = library.namedTrack({ title: tr.title, artist: tr.artist, album: tr.album || '', cover: tr.cover || '' });
    if (!g) return;
    if (library.armNamed) library.armNamed(g.id);
    player.playTracks([g.id], 0, 'lastfm:' + g.id, label);
}

// ----- #/hub -----

export async function viewHub(ctx) {
    const { kaona, go, toast, db } = ctx;
    const me = kaona && kaona.me ? kaona.me() : null;
    if (!me) return signInFirst(go);

    const members = h('div', { class: 'hub-grid' }, h('p', { class: 'muted' }, t('profile.loading')));
    const friends = h('div', { class: 'hub-grid' }, h('p', { class: 'muted' }, t('profile.loading')));
    const blendsBox = h('div', { hidden: true });
    // What his friends play now (friends-panel.js), first (Lucas, 21 Nov., iPhone: « l'activité des amis en haut
    // du Hub »). A computer has its panel on the right: not twice.
    const fr = (ctx.platform && ctx.platform.mobile) && typeof window !== 'undefined' && window.__kaonaFriends;
    const activity = fr && typeof fr.inline === 'function'
        ? h('section', { class: 'hub-sec hub-act' }, h('h2', { class: 'hub-sec__t' }, t('friends.title')), fr.inline())
        : null;
    // « Tes amis Last.fm » only once he has some (Lucas, 4 Dec.: « ça devrait uniquement apparaître si on a des amis
    // sur Last.fm ») : hidden while it loads, and for good when none come (none, Last.fm not linked, Last.fm silent).
    const friendsSec = h('section', { class: 'hub-sec', hidden: true }, h('h2', { class: 'hub-sec__t' }, t('hub.lastfmFriends'), lastfmMark()), friends);
    const page = h('div', { class: 'page hub' },
        h('div', { class: 'hub-head' },
            h('h1', { class: 'hub-title' }, t('hub.title')),
            h('p', { class: 'hub-sub' }, t('hub.sub'))),
        activity,
        blendsBox,
        activitySection(ctx),
        h('section', { class: 'hub-sec' }, h('h2', { class: 'hub-sec__t' }, t('hub.members')), members),
        friendsSec);

    // His Blends, kept on this device: opened or removed from #/blend.
    loadBlends(db).then((list) => {
        if (!list.length) return;
        blendsBox.hidden = false;
        blendsBox.replaceChildren(h('button', { type: 'button', class: 'hub-blends', onclick: () => go('/blend') },
            icon('blend', { size: 16 }), h('span', null, t('hub.blends', { n: list.length })), icon('next', { size: 14 })));
    }).catch(() => {});

    // Kaona's members. The route new on the server (not deployed yet: a 404) or nobody else: one quiet line.
    const memberCard = (p) => {
        let state = p.following || null;
        const follow = h('button', { type: 'button', class: 'hub-follow' });
        const paint = () => {
            follow.classList.toggle('is-on', !!state);
            follow.replaceChildren(icon(state === 'accepted' ? 'following' : 'follow', { size: 14 }),
                h('span', null, state === 'pending' ? t('profile.pending') : state ? t('profile.following') : t('profile.follow')));
        };
        paint();
        follow.addEventListener('click', async (e) => {
            e.stopPropagation();
            if (follow.disabled) return;
            follow.disabled = true;
            try { const r = state ? await kaona.unfollow(p.handle) : await kaona.follow(p.handle); state = (r && r.state) || null; paint(); } catch (err) { toast(err.message || String(err)); }
            follow.disabled = false;
        });
        const l = p.listening;
        return h('div', { class: 'hub-card', role: 'link', tabindex: '0', onclick: () => go('/u/' + encodeURIComponent(p.handle)),
            onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) go('/u/' + encodeURIComponent(p.handle)); } },
            h('span', { class: 'hub-av' + (l && l.live ? ' is-live' : '') }, p.avatar ? h('img', { src: thumb(p.avatar, 160), alt: '', referrerpolicy: 'no-referrer', loading: 'lazy' }) : initial(p.name || p.handle)),
            h('span', { class: 'hub-card__name' }, p.name || p.handle),
            h('span', { class: 'hub-card__sub' }, '@' + p.handle, p.followsYou ? h('span', { class: 'hub-tag' }, t('profile.followsYou')) : null),
            (p.topArtists || []).length ? h('span', { class: 'hub-card__tops' }, p.topArtists.slice(0, 3).join(' · ')) : null,
            l && l.title ? h('span', { class: 'hub-card__now' }, icon('playing', { size: 11 }), h('span', null, l.title + ' · ' + (l.artist || ''))) : null,
            compatPill({ kind: 'kaona', handle: p.handle, name: p.name || p.handle }, ctx, { first: false }),
            follow);
    };
    (kaona.discoverProfiles ? kaona.discoverProfiles() : Promise.reject(new Error('')))
        .then((r) => {
            const people = (r && r.people) || [];
            members.replaceChildren(...(people.length ? people.map(memberCard) : [h('p', { class: 'hub-none' }, t('hub.membersNone'))]));
        })
        .catch(() => members.replaceChildren(h('p', { class: 'hub-none' }, t('hub.membersNone'))));

    // His Last.fm friends: each one opens his page made from Last.fm.
    const friendCard = (f) => {
        const tr = f.track;
        const open = () => go('/lastfm/' + encodeURIComponent(f.name));
        return h('div', { class: 'hub-card hub-card--lf', role: 'link', tabindex: '0', onclick: open, onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) open(); } },
            h('span', { class: 'hub-av' + (tr && tr.live ? ' is-live' : '') }, f.image ? stillImg(f.image, initial(f.realname || f.name), 160) : initial(f.realname || f.name)),
            h('span', { class: 'hub-card__name' }, f.realname || f.name),
            h('span', { class: 'hub-card__sub' }, lastfmMark('hub-lfm--sm'), f.name),
            tr ? h('span', { class: 'hub-card__now' + (tr.live ? ' is-live' : '') }, icon('playing', { size: 11 }), h('span', null, tr.title + ' · ' + tr.artist),
                h('small', null, tr.live ? t('profile.live') : tr.at ? ago(tr.at) : '')) : null);
    };
    (kaona.lastfmFriends ? kaona.lastfmFriends() : Promise.reject(new Error('')))
        .then((r) => {
            const list = (r && r.friends) || [];
            if (!list.length) return;
            friends.replaceChildren(...list.map(friendCard));
            friendsSec.hidden = false;
        })
        .catch(() => { /* not linked, or Last.fm silent: the section stays hidden */ });
    return page;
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
            cover: x.cover, title: [x.artist, x.title].filter(Boolean).join(' — '), sub: x.album || '', at: x.at, live: x.live,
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
