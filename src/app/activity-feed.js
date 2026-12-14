// The Hub's « Activité » (Lucas, 22 Nov., lot 4): what the members do, newest first, in rows of light glass: a song
// liked (a click plays it, found by its name in his sources), a playlist made, a film seen or a Letterboxd review (a
// click opens the film in Kaona Video; a review in two lines, all of it on a click), and above them what plays
// right now. « Tous »: the people he follows and the members he does not follow yet (only what they make public,
// each with « Suivre »); « Amis »: the people he follows. Reactions as the messages' (❤️ 🔥 😮 😂 👍, one per person,
// the same one again takes it back). kaona-api GET /v1/feed/activity (`next`: the next page's cursor, given back
// as it came) and POST /v1/feed/activity/:id/react. A server without the route (404): no section at all.

import { h, art, thumb } from './dom.js';
import { t } from './i18n.js';
import { ago } from './profile-view.js';
import { knownCover, fillCover } from './artist-photos.js';
import { REACTIONS, feedPage, joinFeed, reactionToSend, withMyReaction, cleanReactions, starsOf, filmName, POSTER_BASE } from './social-a-core.js';
import { lineSvg, personPicture, playByName, openFilm, sentence, textLink } from './social-a-ui.js';

// Each kind's sentence, « {name} a liké un titre » (the name a link to his profile).
export const VERBS = { like: 'activity.liked', playlist: 'activity.playlist', film: 'activity.film', review: 'activity.review' };
const FIRST = 12; // rows shown at first (a page has 30): the members' cards stay near
let scopeKept = 'all'; // « Tous » or « Amis », kept while the app is open

/** The section, filled when the server answers. `ctx`: the screens' (kaona, go, toast, library, player, platform). */
export function activitySection(ctx) {
    const { kaona, go = () => {}, toast = () => {} } = ctx || {};
    const sec = h('section', { class: 'hub-sec sa-feed' });
    if (!kaona || typeof kaona.activityFeed !== 'function') { sec.hidden = true; return sec; }
    let scope = scopeKept;
    let gen = 0; // a newer load (the other chip) makes an older answer moot
    let items = [];
    let shown = 0;
    let next = null;
    let loading = false;
    let people = new Map(); // handle -> { state, paints }: one « Suivre » followed, all his rows say so
    const chips = h('div', { class: 'chips sa-feed__chips', role: 'tablist', 'aria-label': t('activity.title') });
    const nowBox = h('div', { class: 'sa-now', hidden: true });
    const list = h('div', { class: 'sa-feed__list' });
    const more = h('button', { type: 'button', class: 'sa-more', hidden: true }, t('activity.more'));
    sec.append(h('div', { class: 'sa-feed__head' }, h('h2', { class: 'hub-sec__t' }, t('activity.title')), chips), nowBox, list, more);

    function paintChips() {
        chips.replaceChildren(...[['all', t('activity.all')], ['friends', t('activity.friends')]].map(([k, label]) => h('button', {
            type: 'button', role: 'tab', class: 'chip' + (k === scope ? ' is-on' : ''), 'aria-selected': k === scope ? 'true' : 'false',
            onclick: () => { if (k === scope) return; scope = k; scopeKept = k; load(); },
        }, label)));
    }

    async function load() {
        const my = ++gen;
        items = [];
        shown = 0;
        next = null;
        loading = true;
        people = new Map();
        paintChips();
        more.hidden = true;
        list.replaceChildren(h('p', { class: 'muted sa-feed__wait' }, t('profile.loading')));
        let r;
        try { r = await kaona.activityFeed({ scope }); } catch (e) {
            if (my !== gen) return;
            loading = false;
            // kaona-api not updated yet: the route is unknown there, nothing is said.
            if (e && e.status === 404) { sec.hidden = true; return; }
            nowBox.hidden = true;
            list.replaceChildren(h('p', { class: 'sa-feed__none' }, t('activity.failed')));
            return;
        }
        if (my !== gen) return;
        loading = false;
        const page = feedPage(r);
        items = page.items;
        next = page.next;
        paintNow(page.now);
        list.replaceChildren();
        if (!items.length) {
            list.append(h('p', { class: 'sa-feed__none' }, t(scope === 'friends' ? 'activity.emptyFriends' : 'activity.empty')));
            return;
        }
        showMore(FIRST);
    }

    function showMore(n) {
        const end = Math.min(items.length, shown + n);
        list.append(...items.slice(shown, end).map(row));
        shown = end;
        more.hidden = !(shown < items.length || next);
    }
    more.addEventListener('click', async () => {
        if (shown < items.length) { showMore(30); return; }
        if (!next || loading) return;
        const my = gen;
        const cursor = next;
        loading = true;
        more.disabled = true;
        try {
            const page = feedPage(await kaona.activityFeed({ scope, before: cursor }));
            if (my !== gen) return;
            items = joinFeed(items, page.items);
            // A cursor that does not move would ask the same page again: the end.
            next = page.next && page.next !== cursor ? page.next : null;
            showMore(30);
        } catch { if (my === gen) toast(t('activity.failed')); } finally {
            if (my === gen) { loading = false; more.disabled = false; }
        }
    });

    // ----- « En ce moment » -----
    function paintNow(now) {
        if (!now.length) { nowBox.hidden = true; nowBox.replaceChildren(); return; }
        nowBox.hidden = false;
        nowBox.replaceChildren(h('h3', { class: 'sa-now__t' }, t('activity.now')), h('div', { class: 'sa-now__list' }, now.map(nowItem)));
    }
    function nowItem(n) {
        const line = [n.track.title, n.track.artist].filter(Boolean).join(' · ');
        const it = h('div', { class: 'sa-now__it' + (n.live ? ' is-live' : ''), role: 'button', tabindex: '0', title: line + ' · ' + t('friends.playIt') },
            pictureOf({ cover: n.track.cover, artist: n.track.artist, title: n.track.title, album: n.track.album }, n.who, 'sa-now__pic'),
            h('span', { class: 'sa-now__txt' },
                h('span', { class: 'sa-now__l1' }, textLink(n.who.name, () => go('/u/' + encodeURIComponent(n.who.handle))),
                    h('small', { class: 'sa-now__at' }, n.live ? eq() : null, n.live ? t('profile.live') : n.at ? ago(n.at) : '')),
                h('span', { class: 'sa-now__l2' }, line)));
        const play = () => playByName(ctx, n.track, n.who.name);
        it.addEventListener('click', (e) => { if (!e.target.closest('.sa-link, .sa-row__badge')) play(); });
        it.addEventListener('keydown', (e) => { if (e.target === it && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); play(); } });
        return it;
    }

    // ----- a row -----
    // The picture: the song's cover (found by its name when the server has none), the playlist's covers, the
    // film's poster; his own picture on its corner (a click: his profile).
    function pictureOf(q, who, cls) {
        let pic;
        if (q.poster !== undefined) {
            pic = q.poster ? h('img', { class: 'sa-pic__img', src: q.poster, alt: '', loading: 'lazy', decoding: 'async' }) : h('span', { class: 'sa-pic__img sa-pic__none' }, lineSvg('film', 18));
        } else if (q.covers) {
            pic = q.covers.length >= 4 ? h('span', { class: 'sa-pic__img sa-pic__grid' }, q.covers.slice(0, 4).map((c) => h('img', { src: thumb(c, 60), alt: '', loading: 'lazy', decoding: 'async' })))
                : q.covers.length ? h('img', { class: 'sa-pic__img', src: thumb(q.covers[0], 120), alt: '', loading: 'lazy', decoding: 'async' })
                    : h('span', { class: 'sa-pic__img sa-pic__none' }, lineSvg('playlist', 18));
        } else {
            const by = !q.cover && q.artist ? { artist: q.artist, title: q.title, album: q.album || '' } : null;
            pic = art(thumb(q.cover || (by && knownCover(by)) || '', 120), { cls: 'sa-pic__img', alt: '' });
            if (by && !knownCover(by)) fillCover(pic, by);
        }
        const badge = personPicture(who.avatar, who.name, { cls: 'sa-av sa-row__badge', size: 48 });
        badge.setAttribute('role', 'link');
        badge.setAttribute('tabindex', '-1');
        badge.title = who.name;
        badge.addEventListener('click', (e) => { e.stopPropagation(); go('/u/' + encodeURIComponent(who.handle)); });
        return h('span', { class: 'sa-pic ' + cls + (q.poster !== undefined ? ' sa-pic--poster' : '') }, pic, badge);
    }

    function row(x) {
        const d = x.data;
        const who = x.who;
        const film = x.kind === 'film' || x.kind === 'review';
        const toProfile = () => go('/u/' + encodeURIComponent(who.handle));
        const l1 = h('span', { class: 'sa-row__line' }, ...sentence(VERBS[x.kind], { name: textLink(who.name, toProfile, 'sa-row__name') }));
        let l2;
        let l3 = null;
        let open = null;
        let q;
        if (x.kind === 'like') {
            q = { cover: d.cover, artist: d.artist, title: d.title, album: d.album };
            l2 = d.title;
            const artistRoute = d.artist ? '/artist/' + encodeURIComponent('name:' + d.artist) : '';
            if (d.artist || d.album) l3 = [d.artist ? textLink(d.artist, () => go(artistRoute)) : null, d.artist && d.album ? ' · ' : null, d.album || null];
            if (ctx.player && ctx.library) open = () => playByName(ctx, d, who.name);
        } else if (x.kind === 'playlist') {
            q = { covers: d.covers };
            l2 = d.title;
            if (d.count) l3 = [t('activity.tracksN', { n: d.count })];
        } else {
            q = { poster: d.posterPath ? POSTER_BASE + d.posterPath : '' };
            l2 = filmName(d);
            const marks = [starsOf(d.rating), d.liked ? '♥' : '', d.rewatch ? '↻' : ''].filter(Boolean).join(' ');
            l3 = [marks ? h('span', { class: 'sa-row__stars' }, marks) : null, marks && d.origin === 'letterboxd' ? ' · ' : null, d.origin === 'letterboxd' ? 'Letterboxd' : null];
            if (!l3.some(Boolean)) l3 = null;
            if (d.tmdbId) open = () => openFilm(d, ctx.platform);
        }
        let quote = null;
        if (x.kind === 'review' && d.text) {
            quote = h('blockquote', { class: 'sa-quote', role: 'button', tabindex: '0', title: t('activity.readAll'), 'aria-expanded': 'false' }, d.text);
            const toggle = (e) => {
                e.stopPropagation();
                const on = quote.classList.toggle('is-open');
                quote.setAttribute('aria-expanded', String(on));
                if (on) quote.removeAttribute('title'); else quote.title = t('activity.readAll');
            };
            quote.addEventListener('click', toggle);
            quote.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(e); } });
        }
        const el = h('div', { class: 'sa-row sa-row--' + x.kind + (open ? ' is-playable' : ''), role: open ? 'button' : null, tabindex: open ? '0' : null,
            title: open ? (film ? t('profile.openFilm') : t('friends.playIt')) : null },
            pictureOf(q, who, film ? 'sa-row__pic sa-row__pic--film' : 'sa-row__pic'),
            h('div', { class: 'sa-row__txt' },
                h('div', { class: 'sa-row__l1' }, l1, h('span', { class: 'sa-row__at' }, x.at ? ago(x.at) : '')),
                h('div', { class: 'sa-row__l2' }, l2),
                l3 ? h('div', { class: 'sa-row__l3' }, ...l3) : null,
                quote,
                foot(x)));
        if (open) {
            el.addEventListener('click', (e) => { if (!e.target.closest('.sa-link, .sa-row__foot, .sa-quote, .sa-row__badge')) open(); });
            el.addEventListener('keydown', (e) => { if (e.target === el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); } });
        }
        return el;
    }

    // The reactions (one per person, his own outlined), the small face that opens the five, « Suivre ».
    function foot(x) {
        let current = cleanReactions(x.reactions);
        let busy = false;
        const reacts = h('span', { class: 'sa-reacts' });
        const paint = () => reacts.replaceChildren(...current.map((r) => h('button', {
            type: 'button', class: 'sa-react' + (r.mine ? ' is-mine' : ''), 'aria-pressed': r.mine ? 'true' : 'false',
            title: r.mine ? t('inbox.reactMine') : t('inbox.react'), onclick: (e) => { e.stopPropagation(); react(r.emoji); },
        }, r.emoji, r.n > 1 ? h('small', null, String(r.n)) : null)));
        async function react(emoji) {
            if (busy || typeof kaona.reactActivity !== 'function') return;
            busy = true;
            const send = reactionToSend(current, emoji);
            const was = current;
            current = withMyReaction(current, send);
            paint();
            try {
                const r = await kaona.reactActivity(x.id, send);
                if (r && Array.isArray(r.reactions)) current = cleanReactions(r.reactions);
            } catch (e) { current = was; toast((e && e.message) || t('activity.failed')); }
            busy = false;
            x.reactions = current;
            paint();
        }
        paint();
        const picker = h('span', { class: 'sa-picker', role: 'menu', hidden: true },
            REACTIONS.map((e) => h('button', { type: 'button', class: 'sa-pick', role: 'menuitem', 'aria-label': e, onclick: (ev) => { ev.stopPropagation(); picker.hidden = true; react(e); } }, e)));
        const face = h('button', { type: 'button', class: 'sa-react-btn', 'aria-label': t('inbox.react'), title: t('inbox.react'), 'aria-haspopup': 'menu',
            onclick: (e) => { e.stopPropagation(); picker.hidden = !picker.hidden; } }, lineSvg('smile', 16));
        picker.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); picker.hidden = true; face.focus(); } });
        return h('div', { class: 'sa-row__foot' }, reacts, face, picker, x.who.following === 'accepted' ? null : followButton(x.who));
    }

    function followButton(who) {
        if (typeof kaona.follow !== 'function' || typeof kaona.unfollow !== 'function') return null;
        const key = who.handle.toLowerCase();
        let p = people.get(key);
        if (!p) { p = { state: who.following, paints: new Set() }; people.set(key, p); }
        const b = h('button', { type: 'button', class: 'sa-follow' });
        const paint = () => {
            b.classList.toggle('is-on', !!p.state);
            b.setAttribute('aria-pressed', String(!!p.state));
            b.textContent = p.state === 'pending' ? t('profile.pending') : p.state ? t('profile.following') : t('profile.follow');
        };
        p.paints.add(paint);
        paint();
        b.addEventListener('click', async (e) => {
            e.stopPropagation();
            if (b.disabled) return;
            b.disabled = true;
            try {
                const r = p.state ? await kaona.unfollow(who.handle) : await kaona.follow(who.handle);
                p.state = (r && r.state) || null;
                for (const f of p.paints) f();
            } catch (err) { toast((err && err.message) || String(err)); }
            b.disabled = false;
        });
        return b;
    }

    load();
    return sec;
}

// Three small bars that move while someone plays right now (still for « réduire les animations »).
function eq() { return h('span', { class: 'sa-eq', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')); }
