// « Partager » (Lucas, 20 Nov.): the small glass menu of a page's share button (share-hook.js), with « Copier le
// lien » (a public page of kaona-api, /k/<code>, read without Kaona, that opens Kaolu Player where it is) and
// « Envoyer à un ami » (one of the people he follows, a short word if he likes: a message with the card, kaona-api
// messages.js). Nothing dimmed or blurred behind it; it closes on a click outside or Échap.

import { h, clear } from './dom.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { setShareHandler } from './share-hook.js';
import { coverQuery } from './share-card.js';
import { namedCover } from './artist-photos.js';
import { stillImg } from './friends-panel.js';
import './share.css';

/** A line icon of these menus, drawn like icons.js's (theirs has no link nor message). */
export function lineSvg(d, size = 18) {
    const span = h('span', { class: 'icon', 'aria-hidden': 'true' });
    span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
    return span;
}
export const LINK_D = '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>';
export const SEND_D = '<path d="M4.5 12 20 4.5 15.5 20l-3.2-6.3z"/><path d="m12.3 13.7 7.7-9.2"/>';
export const MESSAGE_D = '<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 3.5V17h0A2.5 2.5 0 0 1 4 14.5z"/>';

/** Copied by the Clipboard API, else by a hidden field (an older web view). */
export async function copyText(text) {
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; } } catch { /* the field below */ }
    try {
        const f = h('textarea', { 'aria-hidden': 'true', style: 'position:fixed;left:-9999px;top:0;opacity:0' });
        f.value = text;
        document.body.append(f);
        f.select();
        const ok = document.execCommand('copy');
        f.remove();
        return ok;
    } catch { return false; }
}

/** The card, its cover found by name when the page had none to share (his own files, his servers). */
export async function readyCard(getCard) {
    const card = await Promise.resolve(getCard());
    if (!card) return null;
    const q = coverQuery(card);
    if (q) { try { const url = await namedCover(q); if (url && /^https:\/\//.test(url)) card.cover = url; } catch { /* without a cover */ } }
    return card;
}

/** A person's round picture: their Kaona photo, or their letter. */
export function personPic(p, cls = 'kshare-pic') {
    const letter = String((p && (p.name || p.handle)) || '?').trim().charAt(0).toUpperCase() || '?';
    const el = h('span', { class: cls, 'aria-hidden': 'true' });
    if (p && p.avatar && /^(https:|data:image\/)/.test(p.avatar)) el.append(stillImg(p.avatar, letter, 64)); else el.append(letter);
    return el;
}

export function setupShare({ kaona, platform = null, toast = () => {} }) {
    let pop = null;
    let anchor = null;
    const say = (msg) => { try { toast(msg); } catch { /* no toast */ } };

    function close() {
        if (!pop) return;
        pop.remove();
        pop = null;
        if (anchor) anchor.setAttribute('aria-expanded', 'false');
        anchor = null;
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('keydown', onKey, true);
        window.removeEventListener('resize', onResize);
    }
    function outside(e) { if (pop && !pop.contains(e.target) && e.target !== anchor && !(anchor && anchor.contains(e.target))) close(); }
    function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); close(); } }
    // A phone's keyboard resizes the page: the sheet stays.
    function onResize() { if (!asSheet()) close(); }

    // A phone (or no button to hang it on): a glass sheet at the bottom, above the tab bar (share.css).
    const asSheet = () => !anchor || !!(platform && platform.mobile && typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 860px)').matches);
    // The system's share sheet (Messages, WhatsApp, Copier…): a phone's only, a computer copies.
    const systemShare = () => !!(platform && platform.mobile && typeof navigator !== 'undefined' && typeof navigator.share === 'function');

    function place() {
        if (!pop) return;
        if (asSheet()) { pop.classList.add('kshare-pop--sheet'); pop.style.left = ''; pop.style.top = ''; return; }
        if (!anchor) return;
        const r = anchor.getBoundingClientRect();
        const w = pop.offsetWidth || 300;
        const hgt = pop.offsetHeight || 120;
        let x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
        let y = r.bottom + 8;
        if (y + hgt > window.innerHeight - 8) y = Math.max(8, r.top - hgt - 8);
        pop.style.left = Math.round(x) + 'px';
        pop.style.top = Math.round(y) + 'px';
    }

    const signedIn = () => !!(kaona && typeof kaona.isSignedIn === 'function' && kaona.isSignedIn());

    function menu(getCard) {
        clear(pop);
        pop.classList.remove('kshare-pop--wide');
        if (!signedIn()) {
            pop.append(h('p', { class: 'kshare-note' }, t('kshare.needAccount')));
            return;
        }
        const item = (ico, label, onclick) => h('button', { type: 'button', class: 'kshare-item', role: 'menuitem', onclick }, ico, h('span', null, label));
        // A phone: the link asked as the sheet opens, so that the tap hands it to the system's share sheet at once
        // (WebKit wants it straight from the tap, not after two requests).
        let ready = null;
        if (systemShare()) (async () => { const card = await readyCard(getCard); if (card) ready = { card, r: await kaona.shareLink(card) }; })().catch(() => {});
        const copyBtn = item(lineSvg(LINK_D, 17), t('kshare.copyLink'), async () => {
            if (ready) {
                const { card, r } = ready;
                close();
                // Closed without a choice: nothing more; refused: the link is copied.
                navigator.share({ title: card.title || '', url: r.url }).catch(async (e) => {
                    if (e && e.name === 'AbortError') return;
                    const ok = await copyText(r.url);
                    say(ok ? t('kshare.copied') : r.url);
                });
                return;
            }
            copyBtn.disabled = true;
            try {
                const card = await readyCard(getCard);
                if (!card) throw new Error(t('kshare.nothing'));
                const r = await kaona.shareLink(card);
                const ok = await copyText(r.url);
                say(ok ? t('kshare.copied') : r.url);
                close();
            } catch (e) {
                say(t('kshare.failed', { msg: (e && e.message) || String(e) }));
                copyBtn.disabled = false;
            }
        });
        pop.append(copyBtn, item(icon('together', { size: 17 }), t('kshare.sendFriend'), () => picker(getCard)));
        if (!asSheet()) setTimeout(() => copyBtn.focus(), 0);
    }

    async function picker(getCard) {
        clear(pop);
        pop.classList.add('kshare-pop--wide');
        const field = h('input', { type: 'search', class: 'kshare-field', placeholder: t('kshare.searchFriend'), 'aria-label': t('kshare.searchFriend') });
        const list = h('div', { class: 'kshare-list', role: 'listbox', 'aria-label': t('kshare.friends') });
        const note = h('input', { type: 'text', class: 'kshare-field kshare-word', maxlength: '1000', placeholder: t('kshare.word'), 'aria-label': t('kshare.word') });
        const send = h('button', { type: 'button', class: 'kshare-send', disabled: true }, t('kshare.send'));
        const back = h('button', { type: 'button', class: 'kshare-back', 'aria-label': t('kshare.back'), title: t('kshare.back'), onclick: () => menu(getCard) }, '‹');
        pop.append(h('div', { class: 'kshare-head' }, back, h('b', null, t('kshare.sendFriend'))), field, list, note, send);
        place();
        let people = [];
        let chosen = null;
        const paint = () => {
            clear(list);
            const q = field.value.trim().toLowerCase().replace(/^@/, '');
            const shown = people.filter((p) => !q || String(p.handle).toLowerCase().includes(q) || String(p.name || '').toLowerCase().includes(q));
            if (!shown.length) { list.append(h('p', { class: 'kshare-note' }, people.length ? t('kshare.noMatch') : t('kshare.noFriends'))); return; }
            for (const p of shown) {
                const on = chosen && chosen.handle === p.handle;
                list.append(h('button', {
                    type: 'button', class: 'kshare-person' + (on ? ' is-on' : ''), role: 'option', 'aria-selected': on ? 'true' : 'false',
                    onclick: () => { chosen = p; send.disabled = false; paint(); note.focus(); },
                }, personPic(p), h('span', { class: 'kshare-person__txt' }, h('b', null, p.name || p.handle), h('small', null, '@' + p.handle))));
            }
        };
        field.addEventListener('input', paint);
        list.append(h('p', { class: 'kshare-note' }, t('kshare.loading')));
        try {
            const r = await kaona.follows();
            people = ((r && r.following) || []).filter((p) => p.state === 'accepted');
        } catch (e) {
            people = [];
            say(t('kshare.failed', { msg: (e && e.message) || String(e) }));
        }
        if (!pop) return;
        paint();
        place();
        if (!asSheet()) field.focus();
        const go = async () => {
            if (!chosen) return;
            send.disabled = true;
            send.textContent = t('kshare.sending');
            try {
                const card = await readyCard(getCard);
                if (!card) throw new Error(t('kshare.nothing'));
                const r = await kaona.sendMessage(chosen.handle, { text: note.value.trim(), card });
                const name = chosen.name || '@' + chosen.handle;
                say(r && r.conversation && r.conversation.state === 'pending' ? t('kshare.requested', { name }) : t('kshare.sent', { name }));
                close();
                if (typeof window !== 'undefined' && window.__kaonaInbox && window.__kaonaInbox.refresh) window.__kaonaInbox.refresh();
            } catch (e) {
                say(t('kshare.failed', { msg: (e && e.message) || String(e) }));
                send.disabled = false;
                send.textContent = t('kshare.send');
            }
        };
        send.addEventListener('click', go);
        note.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    }

    function open(button, getCard) {
        if (pop && button && anchor === button) { close(); return; }
        close();
        anchor = button || null;
        if (anchor) anchor.setAttribute('aria-expanded', 'true');
        pop = h('div', { class: 'kshare-pop', role: 'menu' });
        document.body.append(pop);
        menu(getCard);
        place();
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('keydown', onKey, true);
        window.addEventListener('resize', onResize);
    }

    setShareHandler(open);
    return { open, close };
}
