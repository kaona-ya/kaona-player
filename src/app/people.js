// The members he may follow (kaona-api GET /v1/profiles/discover: only those who let themselves be found, each one
// cut down to what he lets others see), in the Friends tab of the profile (cards) and of the right panel (rows).

import { h, thumb } from './dom.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { compatPill } from './compat.js';

const initial = (s) => (String(s || '?').replace(/^@/, '').charAt(0) || '?').toUpperCase();
const profileRoute = (p) => '/u/' + encodeURIComponent(p.handle);

/** « Suivre », « Demande envoyée », « Abonné »: pressed again, it is undone. `small`: the round one of a row. */
export function followButton(p, { kaona, toast, onChange = null }, { small = false } = {}) {
    let state = p.following || null;
    const btn = h('button', { type: 'button', class: small ? 'ppl-follow' : 'hub-follow' });
    const paint = () => {
        const label = state === 'pending' ? t('profile.pending') : state ? t('profile.following') : t('profile.follow');
        btn.classList.toggle('is-on', !!state);
        btn.setAttribute('aria-pressed', String(!!state));
        if (small) { btn.title = label; btn.setAttribute('aria-label', label + ' · ' + (p.name || p.handle)); }
        btn.replaceChildren(icon(state === 'accepted' ? 'following' : 'follow', { size: small ? 16 : 14 }), ...(small ? [] : [h('span', null, label)]));
    };
    paint();
    btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (btn.disabled) return;
        btn.disabled = true;
        try {
            const r = state ? await kaona.unfollow(p.handle) : await kaona.follow(p.handle);
            state = (r && r.state) || null;
            p.following = state; // the list is kept a few minutes: drawn again, it says the same
            paint();
            if (onChange) onChange(state);
        } catch (err) { toast(err.message || String(err)); }
        btn.disabled = false;
    });
    return btn;
}

const picture = (p, cls, size) => h('span', { class: cls + (p.listening && p.listening.live ? ' is-live' : '') },
    p.avatar ? h('img', { src: thumb(p.avatar, size), alt: '', referrerpolicy: 'no-referrer', loading: 'lazy' }) : initial(p.name || p.handle));

/** A card of the profile's Friends tab. */
export function personCard(p, ctx) {
    const open = () => ctx.go(profileRoute(p));
    const l = p.listening;
    return h('div', { class: 'hub-card', role: 'link', tabindex: '0', onclick: open, onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) open(); } },
        picture(p, 'hub-av', 160),
        h('span', { class: 'hub-card__name' }, p.name || p.handle),
        h('span', { class: 'hub-card__sub' }, '@' + p.handle, p.followsYou ? h('span', { class: 'hub-tag' }, t('profile.followsYou')) : null),
        (p.topArtists || []).length ? h('span', { class: 'hub-card__tops' }, p.topArtists.slice(0, 3).join(' · ')) : null,
        l && l.title ? h('span', { class: 'hub-card__now' }, icon('playing', { size: 11 }), h('span', null, l.title + ' · ' + (l.artist || ''))) : null,
        compatPill({ kind: 'kaona', handle: p.handle, name: p.name || p.handle }, ctx, { first: false }),
        followButton(p, ctx));
}

/** A row of the right panel's Friends tab. */
export function personLine(p, ctx) {
    return h('div', { class: 'ppl-row' },
        h('button', { type: 'button', class: 'ppl-row__main', onclick: () => ctx.go(profileRoute(p)) },
            picture(p, 'ppl-row__av', 80),
            h('span', { class: 'ppl-row__t' }, h('b', null, p.name || p.handle), h('small', null, (p.topArtists || []).length ? p.topArtists.slice(0, 2).join(' · ') : '@' + p.handle))),
        followButton(p, ctx, { small: true }));
}
