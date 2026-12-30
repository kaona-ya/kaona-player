// The player bar's devices button (desktop and web), next to the queue: where
// the sound goes on this computer (its outputs, audio-output.js) and Lucas's
// other devices (Kaona Connect, connect.js), to send the music there or to
// take theirs here, like the phone's « Écouter sur ». In the desktop app, also
// « Écouter ensemble » by a link (together.js): the link to give, or a
// friend's link to join; the button takes the accent while it lasts.

import { h } from './dom.js';
import { icon } from './icons.js';
import { t, onLangChange } from './i18n.js';
import { parseTogetherLink } from './together.js';

const KIND_ICON = { desktop: 'laptop', mobile: 'phone', web: 'globe' };

export function setupDevicesMenu({ bar, connect, getAudioOut, toast, go, here = null, together = null, openJam = null }) {
    if (!bar || !connect) return;
    let btn = null;
    let menu = null;
    let unwatch = null;
    let list = connect.others || [];

    function place() {
        const queue = bar.querySelector('[data-mu="queue"]');
        if (btn && !bar.contains(btn)) close();
        if (!queue || (btn && bar.contains(btn))) return !!btn;
        btn = h('button', { type: 'button', class: 'mu-ib k-outbtn', 'aria-label': t('devicesMenu.button'), title: t('devicesMenu.button'), 'aria-expanded': 'false', onclick: (e) => { e.stopPropagation(); menu ? close() : open(); } },
            icon('output', { size: 18 }));
        queue.before(btn);
        return true;
    }

    function close({ restoreFocus = true } = {}) {
        if (!menu) return;
        const hadFocus = menu.contains(document.activeElement);
        menu.remove();
        menu = null;
        if (unwatch) { unwatch(); unwatch = null; }
        if (btn) btn.setAttribute('aria-expanded', 'false');
        document.removeEventListener('pointerdown', outside, true);
        if (restoreFocus && hadFocus && btn && typeof btn.focus === 'function') {
            try { btn.focus(); } catch { /* gone */ }
        }
    }
    const outside = (e) => { if (menu && !menu.contains(e.target) && (!btn || !btn.contains(e.target))) close({ restoreFocus: false }); };

    async function outputsBlock() {
        const out = getAudioOut && getAudioOut();
        if (!out || !out.supports.output) return null;
        let r = { named: false, list: [] };
        try { r = await out.outputs(); } catch { /* none */ }
        const cur = out.output.id || '';
        const row = (id, label) => h('button', {
            type: 'button', class: 'k-devmenu__out' + (id === cur ? ' is-on' : ''),
            onclick: async () => { try { await out.setOutput(id, label); toast(id ? t('devicesMenu.soundOn', { name: label }) : t('devicesMenu.soundOnDefault')); } catch (e) { toast(t('devicesMenu.outputFailed', { msg: e.message || e })); } close(); },
        }, h('span', { class: 'k-devmenu__dot' }), label);
        return h('div', { class: 'k-devmenu__outs' },
            // On a Mac the list is the Mac's own outputs, one of them current.
            r.system ? null : row('', t('devicesMenu.systemDefault')),
            ...r.list.map((d) => row(d.id, d.label)),
            !r.named ? h('button', { type: 'button', class: 'k-devmenu__more', onclick: async () => { try { await out.unlockNames(); } catch { /* refused */ } close(); open(); } }, t('devicesMenu.showOutputs')) : null);
    }

    // « Écouter ensemble »: what is shared now, else a way to start or join.
    function togetherBlock() {
        const tg = together;
        if (!tg) return null;
        const st = tg.status;
        const box = h('div', { class: 'k-devmenu__together' });
        if (st && st.role === 'guest') {
            box.append(h('div', { class: 'k-devmenu__row' },
                h('div', { class: 'k-devmenu__txt' },
                    h('div', { class: 'k-devmenu__name' }, st.title ? `${st.title}${st.artist ? ' · ' + st.artist : ''}` : t('mobile.together.waiting')),
                    h('div', { class: 'k-devmenu__sub' }, t(!st.shareable ? 'mobile.together.unshared' : st.playing ? 'mobile.together.active' : 'mobile.together.paused'))),
                h('button', { type: 'button', class: 'btn btn--mini', onclick: () => { tg.leave(); } }, t('mobile.together.leaveBtn'))));
            return box;
        }
        if (tg.hosting) {
            const link = h('input', { type: 'text', class: 'k-devmenu__link', readonly: true, value: tg.link, 'aria-label': t('devicesMenu.together.linkLabel'), onfocus: (e) => e.target.select() });
            box.append(
                h('div', { class: 'k-devmenu__sub' }, st && st.count ? t('mobile.together.withYou', { n: st.count }) : t('mobile.together.noOneYet')),
                h('div', { class: 'k-devmenu__row' }, link,
                    h('button', { type: 'button', class: 'btn btn--mini', onclick: () => { tg.shareLink(); link.select(); } }, t('devicesMenu.together.copy'))),
                h('button', { type: 'button', class: 'k-devmenu__more', onclick: () => { tg.stop().catch(() => {}); } }, t('mobile.together.stop')));
            return box;
        }
        if (tg.available) {
            box.append(h('button', {
                type: 'button', class: 'k-devmenu__out',
                onclick: async () => { try { await tg.start(); } catch (e) { toast(e.message || String(e), 5000); } },
            }, h('span', { class: 'k-devmenu__txt' }, h('span', { class: 'k-devmenu__name' }, t('devicesMenu.together.start')), h('span', { class: 'k-devmenu__sub' }, t('mobile.together.startLinkSub')))));
        }
        // A friend's link, pasted (a kaona:// link clicked opens Kaona by itself).
        const field = h('input', { type: 'text', class: 'k-devmenu__link', placeholder: t('devicesMenu.together.joinLabel'), 'aria-label': t('devicesMenu.together.joinLabel'), onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); join(); } } });
        const join = () => {
            if (!parseTogetherLink(field.value)) { toast(t('devicesMenu.together.badLink'), 4000); return; }
            tg.join(field.value, { asked: true }); // pasted by the user: his own answer
        };
        box.append(h('div', { class: 'k-devmenu__row' }, field, h('button', { type: 'button', class: 'btn btn--mini', onclick: join }, t('devicesMenu.together.join'))));
        return box;
    }
    function paintTogether() {
        if (btn) btn.classList.toggle('is-together', !!(together && together.status));
        const holder = menu && menu.querySelector('.k-devmenu__together-holder');
        if (!holder) return;
        const block = togetherBlock();
        holder.replaceChildren(...(block ? [h('div', { class: 'k-devmenu__title' }, t('mobile.together.startLink')), block] : []));
    }

    function deviceRow(d) {
        const s = d.state || {};
        const tr = s.track;
        const song = tr ? `${tr.title}${tr.artist ? ' - ' + tr.artist : ''}` : '';
        return h('div', { class: 'k-devmenu__dev' + (s.playing ? ' is-playing' : '') },
            icon(KIND_ICON[d.kind] || 'speaker', { size: 20, cls: 'k-devmenu__icon' }),
            h('div', { class: 'k-devmenu__txt' },
                h('div', { class: 'k-devmenu__name' }, d.name),
                h('div', { class: 'k-devmenu__sub' }, tr ? t(s.playing ? 'devicesMenu.playing' : 'devicesMenu.paused', { song }) : t('devicesMenu.idle'))),
            h('div', { class: 'k-devmenu__acts' },
                h('button', { type: 'button', class: 'btn btn--mini', title: t('devicesMenu.sendTitle'), onclick: async () => { try { await connect.handOver(d); toast(t('devicesMenu.sent', { name: d.name })); } catch (e) { toast(e.message || String(e)); } close(); } }, t('devicesMenu.send')),
                tr ? h('button', { type: 'button', class: 'btn btn--mini', title: t('devicesMenu.takeTitle'), onclick: async () => { try { await connect.takeOver(d); toast(t('devicesMenu.taken')); } catch (e) { toast(e.message || String(e)); } close(); } }, t('devicesMenu.listenHere')) : null));
    }

    async function open() {
        if (!place()) return;
        close();
        const devs = h('div', { class: 'k-devmenu__devs' });
        const outsHolder = h('div', { class: 'k-devmenu__outs-holder' });
        const paint = () => devs.replaceChildren(...(list.length ? list.map(deviceRow) : [h('p', { class: 'k-devmenu__empty' }, t('devicesMenu.empty'))]));
        paint();
        const name = (typeof here === 'function' ? here() : here) || t('devicesMenu.thisComputer');
        menu = h('div', { class: 'k-devmenu', role: 'dialog', 'aria-label': t('devicesMenu.button') },
            h('div', { class: 'k-devmenu__head' }, icon('laptop', { size: 20, cls: 'k-devmenu__icon' }), h('div', null, h('div', { class: 'k-devmenu__name' }, name.charAt(0).toUpperCase() + name.slice(1)), h('div', { class: 'k-devmenu__sub' }, t('devicesMenu.playingHere')))),
            outsHolder,
            h('div', { class: 'k-devmenu__title' }, t('devicesMenu.others')),
            devs,
            h('div', { class: 'k-devmenu__together-holder' }),
            // Jam Kaona (jam-view.js): its screen, the QR code to scan and the queue the friends fill.
            openJam ? h('button', { type: 'button', class: 'k-devmenu__out', onclick: () => { close({ restoreFocus: false }); openJam(); } },
                h('span', { class: 'k-devmenu__txt' }, h('span', { class: 'k-devmenu__name' }, t('jam.title')), h('span', { class: 'k-devmenu__sub' }, t('jam.menuSub')))) : null,
            go ? h('button', { type: 'button', class: 'k-devmenu__more', onclick: () => { close({ restoreFocus: false }); go('/devices'); } }, t('devicesMenu.all')) : null);
        document.body.append(menu);
        const r = btn.getBoundingClientRect();
        menu.style.right = `${Math.max(8, window.innerWidth - r.right - 8)}px`;
        menu.style.bottom = `${Math.max(8, window.innerHeight - r.top + 10)}px`;
        btn.setAttribute('aria-expanded', 'true');
        document.addEventListener('pointerdown', outside, true);
        unwatch = connect.watch((others) => { list = others || []; if (menu) paint(); });
        paintTogether();
        // Two quick opens: the first one's outputs must not land in the second menu.
        const mine = menu;
        const outs = await outputsBlock();
        if (menu !== mine) return;
        if (!menu || !btn || !bar.contains(btn)) { close(); return; }
        if (outs) outsHolder.append(outs);
        const first = menu.querySelector('button');
        if (first && typeof first.focus === 'function') { try { first.focus({ preventScroll: true }); } catch { /* ignore */ } }
    }

    // The bar is drawn by the player: the button goes in once it is there, and again if redrawn.
    const tryPlace = () => { if (place() && btn) btn.classList.toggle('is-together', !!(together && together.status)); };
    // A field being typed in is left alone: the menu redraws when it is not.
    const offTogether = together ? together.onChange(() => { if (!(menu && menu.contains(document.activeElement) && document.activeElement.tagName === 'INPUT')) paintTogether(); else if (btn) btn.classList.toggle('is-together', !!together.status); }) : null;
    tryPlace();
    const obs = typeof MutationObserver !== 'undefined' ? new MutationObserver(tryPlace) : null;
    if (obs) obs.observe(bar, { childList: true, subtree: true });
    const onKey = (e) => { if (e.key === 'Escape' && menu) { e.preventDefault(); close({ restoreFocus: true }); } };
    document.addEventListener('keydown', onKey);
    // Réglages › Langue: the button says it in the new language, an open menu closes.
    const offLang = onLangChange(() => {
        close();
        if (btn) { btn.setAttribute('aria-label', t('devicesMenu.button')); btn.title = t('devicesMenu.button'); }
    });
    return () => {
        close();
        if (typeof offLang === 'function') offLang();
        if (typeof offTogether === 'function') offTogether();
        if (obs) obs.disconnect();
        document.removeEventListener('keydown', onKey);
    };
}
