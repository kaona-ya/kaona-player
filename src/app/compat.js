// Compatibility with a friend (Lucas, 22 Nov., lot 4): a discreet pill « 73 % en commun » on another member's
// profile (profile-view.js), on a Last.fm friend's page and on the Hub's member cards (hub-view.js). A click opens
// « Ce que vous aimez tous les deux », a window of light glass: the artists both listen to (their photos, as the
// profile's) and the films both saw (posters; a click opens the film in Kaona Video). Asked of kaona-api
// (GET /v1/compat/:handle, /v1/compat/lastfm/:name) three at a time, each person once while the app is open
// (social-a-core.js createCompatAsker). Nothing in common, nothing to compare, a server without the route: no pill.

import { LASTFM_LINK } from './lastfm-link.js';
import { h } from './dom.js';
import { t } from './i18n.js';
// profile-view.js imports this file too: its helpers are used inside functions only (no cycle at load).
import { artistBubble } from './profile-view.js';
import { createCompatAsker, showsCompat, POSTER_BASE, filmName } from './social-a-core.js';
import { lineSvg, openFilm } from './social-a-ui.js';

let asker = null;
let askerFor = null; // { kaona, owner }: a new account signed in asks again
function compatOf(kaona, who, opts) {
    const me = kaona && typeof kaona.me === 'function' ? kaona.me() : null;
    const can = who && (who.kind === 'lastfm' ? kaona && typeof kaona.compatLastfm === 'function' : kaona && typeof kaona.compat === 'function');
    if (!me || !can) return Promise.resolve(null);
    const owner = String(me.id || me.email || me.handle || '');
    if (!asker || askerFor.kaona !== kaona || askerFor.owner !== owner) {
        asker = createCompatAsker({ ask: (w) => (w.kind === 'lastfm' ? kaona.compatLastfm(w.name) : kaona.compat(w.handle)) });
        askerFor = { kaona, owner };
    }
    return asker.get(who, opts);
}

/**
 * The pill, hidden until the answer says what they have in common. `who`: { kind: 'kaona', handle, name } or
 * { kind: 'lastfm', name, label }; `ctx`: the screens' (kaona, go, library, platform). `first`: asked before the
 * Hub's cards still waiting (a profile opened); the Hub's own cards pass false.
 */
export function compatPill(who, ctx, { first = true, cls = '' } = {}) {
    const pill = h('button', { type: 'button', class: 'sa-compat' + (cls ? ' ' + cls : ''), hidden: true });
    let answer = null;
    pill.addEventListener('click', (e) => {
        // On a card of the Hub: the card itself opens the profile, not this.
        e.stopPropagation();
        e.preventDefault();
        if (answer) openCompatSheet(who, answer, ctx);
    });
    compatOf(ctx && ctx.kaona, who, { first }).then((c) => {
        if (!showsCompat(c)) return;
        answer = c;
        const label = t('compat.pill', { n: c.score });
        pill.textContent = label;
        pill.title = t('compat.title');
        pill.setAttribute('aria-label', label + ' · ' + t('compat.title'));
        pill.setAttribute('aria-haspopup', 'dialog');
        pill.hidden = false;
    }).catch(() => {});
    return pill;
}

let openSheet = null;
/** « Ce que vous aimez tous les deux »: `c`, cleanCompat's answer. Returns its close(). */
export function openCompatSheet(who, c, { go = () => {}, library = null, platform = null } = {}) {
    if (openSheet) openSheet();
    const name = (who && (who.label || who.name || who.handle)) || '';
    const before = typeof document !== 'undefined' ? document.activeElement : null;
    const nav = (route) => { close(); go(route); };
    const note = (text) => h('p', { class: 'sa-sheet__note' }, text);
    const section = (title, score, ...kids) => h('section', { class: 'sa-sheet__sec' },
        h('h3', { class: 'sa-sheet__sec-t' }, h('span', null, title), Number.isInteger(score) ? h('small', null, t('compat.pct', { n: score })) : null),
        ...kids);

    // The artists: the profile's bubbles (their photo), with no count (both of them listen to each).
    const a = c.artists;
    const bubble = (artistName) => {
        const own = library && typeof library.artistNamed === 'function' ? library.artistNamed(artistName) : null;
        const b = artistBubble({ name: artistName, n: 0, id: own ? own.id : null }, nav);
        const n = b.querySelector('.pf-artist__c');
        if (n) n.remove();
        return b;
    };
    const artists = a.hidden ? note(t('compat.hiddenStats', { name }))
        : a.shared.length ? h('div', { class: 'sa-sheet__artists' }, a.shared.map(bubble))
            : !a.mine ? note(t(LASTFM_LINK ? 'compat.needLastfm' : 'compat.noArtists'))
                : !a.theirs ? note(t('compat.theirNone', { name }))
                    : note(t('compat.noArtists'));

    // The films: their posters, a click opens the film.
    const f = c.films;
    const poster = (x) => h('button', { type: 'button', class: 'sa-sheet__film', title: filmName(x), onclick: () => { close(); openFilm(x, platform); } },
        x.posterPath ? h('img', { class: 'sa-sheet__poster', src: POSTER_BASE + x.posterPath, alt: '', loading: 'lazy', decoding: 'async' })
            : h('span', { class: 'sa-sheet__poster sa-sheet__poster--none', 'aria-hidden': 'true' }, String(x.title || '?').charAt(0).toUpperCase()),
        h('span', { class: 'sa-sheet__film-t' }, x.title, x.year ? h('small', null, ' ' + x.year) : null));
    const films = !f ? null : f.hidden ? note(t('compat.hiddenFilms', { name }))
        : f.shared.length ? h('div', { class: 'sa-sheet__films' }, f.shared.map(poster))
            : note(Number.isInteger(f.score) ? t('compat.noFilms') : t('compat.noFilmsYet'));

    const closeBtn = h('button', { type: 'button', class: 'sa-x', 'aria-label': t('common.close'), title: t('common.close'), onclick: () => close() }, lineSvg('x', 16));
    const card = h('div', { class: 'sa-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('compat.title') },
        h('div', { class: 'sa-sheet__head' },
            h('div', { class: 'sa-sheet__titles' },
                h('span', { class: 'sa-sheet__kicker' }, t('compat.kicker')),
                h('h2', { class: 'sa-sheet__title' }, t('compat.title')),
                h('p', { class: 'sa-sheet__sub' }, t('compat.sub', { name, n: c.score }))),
            closeBtn),
        h('div', { class: 'sa-sheet__body' },
            section(t('compat.artists'), a.hidden ? null : a.score, artists),
            f ? section(t('compat.films'), f.hidden ? null : f.score, films) : null));
    const wrap = h('div', { class: 'sa-sheet-wrap', onmousedown: (e) => { if (e.target === wrap) close(); } }, card);
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    let closed = false;
    function close() {
        if (closed) return;
        closed = true;
        document.removeEventListener('keydown', onKey, true);
        wrap.classList.remove('is-on');
        setTimeout(() => wrap.remove(), 160);
        if (openSheet === close) openSheet = null;
        try { if (before && before.isConnected && typeof before.focus === 'function') before.focus({ preventScroll: true }); } catch { /* gone */ }
    }
    openSheet = close;
    // A page left (a link, « back »): the window goes with it.
    window.addEventListener('hashchange', close, { once: true });
    document.body.append(wrap);
    document.addEventListener('keydown', onKey, true);
    requestAnimationFrame(() => { wrap.classList.add('is-on'); try { closeBtn.focus({ preventScroll: true }); } catch { /* fine */ } });
    return close;
}
