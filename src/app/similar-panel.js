// « Titres similaires » on the desktop's full-screen « now playing »
// (uppwind-music-player's .mp-npfs), as on the phone (mobile.js loadSimilar):
// a button with the screen's own controls opens a see-through card under it,
// over the stage (Lucas, 6 nov.: not the lyrics' opaque drawer). The songs are
// the crossed sources' mix for the song on screen, asked once per song and
// only while the card is open. A click plays one now; « + » puts it next.
// The lyrics and this card never stand together: either one opening closes
// the other first, at once (Lucas, 6 nov.: the lyrics opened over the card
// scrolled the whole screen away, and Échap left him stuck there).

import { h, art, thumb } from './dom.js';
import { icon } from './icons.js';
import { t as tr, onLangChange } from './i18n.js';

export function createSimilarPanel({ getPlayer, library, similar }) {
    let root = null;
    let panel = null;
    let btn = null;
    let body = null;
    let open = false;
    let shownFor = '';

    const currentId = () => {
        const p = getPlayer();
        return p ? (p.currentInfo().id || '') : '';
    };
    const trackOf = (id) => {
        const p = getPlayer();
        return library.getTrackSync(id) || (p && p.getTrack(id)) || null;
    };

    function mount() {
        const fs = document.querySelector('.mp-npfs:not(.k-npfs-remote)');
        if (!fs || fs === root) return !!fs;
        root = fs;
        body = h('div', { class: 'sim__body' });
        const close = h('button', { type: 'button', class: 'sim__close', 'aria-label': tr('lyricsPanel.close'), title: tr('lyricsPanel.close'), onclick: (e) => { e.stopPropagation(); setOpen(false); } });
        close.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
        panel = h('section', { class: 'sim', role: 'dialog', 'aria-label': tr('mobile.similar.title'), 'aria-hidden': 'true', inert: '' },
            h('div', { class: 'sim__head' },
                h('span', { class: 'sim__title' }, tr('mobile.similar.title')),
                close),
            body);
        // A click on the card stays in it (the screen's double click, the stage's).
        panel.addEventListener('dblclick', (e) => e.stopPropagation());
        root.append(panel);
        const right = root.querySelector('.npfs__top-r');
        btn = h('button', { type: 'button', class: 'npfs__gear lyr__btn sim__btn', 'aria-label': tr('mobile.similar.title'), title: tr('mobile.similar.title'), 'aria-pressed': 'false', 'aria-haspopup': 'dialog', onclick: (e) => { e.stopPropagation(); setOpen(!open); } }, icon('discover'));
        if (right) right.prepend(btn); else root.append(btn);
        // The lyrics' button, pressed while the card is open: the card closes
        // first, before the lyrics move in (capture: before their own click).
        root.addEventListener('click', (e) => {
            if (open && e.target.closest && e.target.closest('.lyr__btn:not(.sim__btn)')) setOpen(false);
        }, true);
        // A click elsewhere on the screen closes the card, as a menu.
        root.addEventListener('pointerdown', (e) => {
            if (open && !panel.contains(e.target) && !btn.contains(e.target)) setOpen(false);
        }, true);
        // One panel at a time: the lyrics opening (L, a swipe) close this one,
        // and the screen closing closes it too.
        new MutationObserver(() => {
            if (open && (root.classList.contains('has-lyrics') || !root.classList.contains('is-on'))) setOpen(false);
        }).observe(root, { attributes: true, attributeFilter: ['class'] });
        // Échap closes the card, not the screen: on the window, before the player's handler.
        window.addEventListener('keydown', (e) => {
            if (open && e.key === 'Escape' && root.classList.contains('is-on')) { e.preventDefault(); e.stopImmediatePropagation(); setOpen(false); }
        }, true);
        return true;
    }

    function setOpen(v) {
        if (!panel) return;
        open = !!v;
        if (open) {
            // The lyrics' panel gives way, at once (its own close, so its state follows).
            const lyrics = root.querySelector('.lyr.is-open .lyr__close');
            if (lyrics) lyrics.click();
        }
        const hadFocus = panel.contains(document.activeElement);
        panel.classList.toggle('is-open', open);
        panel.setAttribute('aria-hidden', open ? 'false' : 'true');
        // Closed, nothing in it takes the focus (a focused card off screen scrolled the whole screen).
        panel.inert = !open;
        btn.setAttribute('aria-pressed', open ? 'true' : 'false');
        if (open) load();
        else if (hadFocus) { try { btn.focus({ preventScroll: true }); } catch { /* gone */ } }
        // The screen itself never scrolls on a computer: put back if a focus moved it.
        if (root.scrollTop) root.scrollTop = 0;
    }

    function load() {
        const id = currentId();
        if (!id || id === shownFor || !similar) return;
        shownFor = id;
        body.replaceChildren(h('p', { class: 'sim__empty' }, tr('mobile.similar.wait')));
        const cur = trackOf(id) || { id };
        similar(cur).then((ids) => {
            if (shownFor !== id) return;
            const items = [...new Set(ids || [])].map(trackOf).filter((x) => x && x.id !== id).slice(0, 12);
            if (!items.length) { body.replaceChildren(h('p', { class: 'sim__empty' }, tr('mobile.similar.none'))); return; }
            body.replaceChildren(h('div', { class: 'sim__grid' }, ...items.map(card)));
        }).catch(() => {
            if (shownFor === id) { shownFor = ''; body.replaceChildren(h('p', { class: 'sim__empty' }, tr('mobile.similar.none'))); }
        });
    }

    function card(it) {
        const play = () => { const p = getPlayer(); if (!p) return; p.playNext([it.id]); p.next(); };
        const later = (e) => { e.stopPropagation(); const p = getPlayer(); if (p) p.playNext([it.id]); e.currentTarget.disabled = true; };
        return h('div', { class: 'sim__card', role: 'button', tabindex: '0', onclick: play, onkeydown: (e) => { if (e.key === 'Enter') play(); } },
            art(thumb(it.cover || '', 240), { cls: 'sim__art', alt: '' }),
            h('span', { class: 'sim__t' }, it.title || ''),
            h('span', { class: 'sim__a' }, it.artist || ''),
            h('button', { type: 'button', class: 'sim__next', title: tr('views.playNext'), 'aria-label': tr('views.playNext'), onclick: later }, '+'));
    }

    // The player makes its screen only when it is first opened, with no event
    // of its own: watched for until then.
    let waiting = null;
    function mountLater() {
        if (waiting || root) return;
        waiting = new MutationObserver(() => {
            if (document.querySelector('.mp-npfs:not(.k-npfs-remote)')) { waiting.disconnect(); waiting = null; mount(); }
        });
        waiting.observe(document.body, { childList: true, subtree: true });
    }

    // Each change of song: the list follows while the panel is open.
    function onPlayerChange() {
        // The phone has its own list under the player (mobile.js).
        if (window.matchMedia && window.matchMedia('(max-width: 860px)').matches) return;
        if (!mount()) { mountLater(); return; }
        if (open && currentId() !== shownFor) load();
    }

    onLangChange(() => {
        if (!panel) return;
        panel.setAttribute('aria-label', tr('mobile.similar.title'));
        panel.querySelector('.sim__title').textContent = tr('mobile.similar.title');
        btn.setAttribute('aria-label', tr('mobile.similar.title'));
        btn.title = tr('mobile.similar.title');
        shownFor = '';
        if (open) load();
    });

    // The button is there from the screen's first opening, song changed or not.
    if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') { if (!mount()) mountLater(); }

    return { onPlayerChange, setOpen };
}
