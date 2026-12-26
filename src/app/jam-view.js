// Jam Kaona's screens on the host (docs/JAM-KAONA.md): the Jam screen, which
// the « Jam » entry of the TV's bar opens over the whole Music side (the big
// QR code, the guests, the queue to tidy), and the QR code in a corner while a
// Jam runs. At the remote everything is a button tv.js moves between; Back
// closes the screen (tv.js, TV_OVERLAYS); what cannot be undone (ending the
// Jam, sending a guest away) asks for a second OK.

import { h, art, thumb } from './dom.js';
import { t, dateLocale } from './i18n.js';
import { icon } from './icons.js';
import { isAndroidTv } from './tv.js';
import { jamQrSvg, jamQrMatrix } from './jam-qr.js';
import './jam.css';

const CORNER_KEY = 'kaona:jam:corner';
const CORNER_MODES = ['big', 'small', 'off'];
// The QR code's side (its white margin included) as a share of the screen's
// height, in whole pixels per square. A 42" TV is about 52 cm high; on a page
// 1080 px high a code of version 3 (29 squares and 2 × 4 of margin) takes:
// 38 %, 11 px a square, about 20 cm (squares of 5.3 mm: about 2.5 pixels each
// for a phone's camera at 3 m); 28 %, 8 px, about 14 cm, from closer; the Jam
// screen's 52 %, 15 px, about 27 cm (7.3 mm).
// Lucas, 17 Nov.: the corner code took too much of the screen; smaller, and small by default.
const CORNER_SHARE = { big: 0.3, small: 0.21 };
const SCREEN_SHARE = 0.52;
const QUIET = 4; // the white margin, in squares, as the standard asks
const ARM_MS = 4000;

function readCorner() {
    try {
        const v = localStorage.getItem(CORNER_KEY);
        return CORNER_MODES.includes(v) ? v : 'small';
    } catch {
        return 'small';
    }
}

/** Whole pixels per square, for a code taking `share` of the screen's height (sharp on the TV). */
function moduleFor(link, share) {
    const n = jamQrMatrix(link).size + QUIET * 2;
    const vh = (typeof window !== 'undefined' && window.innerHeight) || 1080;
    return Math.max(3, Math.floor((vh * share) / n));
}

export function setupJamView({ jam, getPlayer, toast = () => {} }) {
    const tv = isAndroidTv();
    let screen = null;
    let corner = null;
    let cornerMode = readCorner();
    let armed = '';
    let armTimer = null;
    let lastSig = '';
    let offPlayer = null;
    let returnTo = null;

    // The remote's highlight (tv.js) on a button; elsewhere the keyboard's focus.
    function focusEl(el) {
        if (!el) return;
        if (tv) el.dispatchEvent(new CustomEvent('kaona:tvfocus', { bubbles: true }));
        else {
            try { el.focus({ preventScroll: false }); } catch { /* gone */ }
        }
    }
    const fail = (e) => toast(t('jam.error', { msg: (e && e.message) || t('jam.impossible') }), 5000);
    const clock = (ms) => new Date(ms).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' });

    // ----- the QR code in a corner ---------------------------------------------

    function paintCorner() {
        const s = jam.status;
        const show = s.on && !!s.link && cornerMode !== 'off' && !screen;
        document.documentElement.classList.toggle('has-jam-corner', show);
        document.documentElement.dataset.jamCorner = show ? cornerMode : '';
        paintBy();
        if (!show) {
            if (corner) { corner.remove(); corner = null; }
            return;
        }
        const sig = [s.link, cornerMode, s.guests.length, s.open, window.innerHeight].join('|');
        if (corner && corner.dataset.sig === sig) return;
        if (!corner) {
            corner = h('div', { class: 'jam-corner', 'aria-hidden': 'true' });
            document.body.append(corner);
        }
        corner.dataset.sig = sig;
        corner.className = `jam-corner jam-corner--${cornerMode}`;
        corner.replaceChildren(
            h('div', { class: 'jam-corner__qr' }, jamQrSvg(s.link, { module: moduleFor(s.link, CORNER_SHARE[cornerMode]), quiet: QUIET, label: t('jam.scanHelp') })),
            h('div', { class: 'jam-corner__txt' },
                h('b', null, t('jam.title')),
                h('span', null, s.open ? t('jam.scanShort') : t('jam.paused')),
                s.guests.length ? h('small', null, t('jam.guestCount', { n: s.guests.length })) : null));
    }

    // ----- who added the song playing (Lucas, 17 Nov.) --------------------------
    // « Ajouté par Léa » under the artist of the full-screen player (.mp-npfs), while a Jam runs.
    let byText = '';
    // The QR code's button in the full-screen player's corner, next to the gear (Lucas, 17 Nov.: « une petite
    // icône QR code que je peux cliquer pour afficher le QR code, pour que les gens rejoignent le Jam »). It opens
    // the Jam screen: its big code while a Jam runs, « Lancer le Jam » otherwise.
    function paintQrButton() {
        const top = document.querySelector('.mp-npfs .npfs__top-r');
        if (!top || top.querySelector('.npfs__jamqr')) return;
        const b = h('button', {
            type: 'button', class: 'npfs__gear npfs__jamqr', 'aria-label': t('jam.title'), title: t('jam.title'),
            onclick: (e) => { e.stopPropagation(); open(); },
        }, icon('jam', { size: 20 }));
        top.prepend(b);
    }
    function paintBy() {
        paintQrButton();
        let now = null;
        try { now = jam.status.on ? jam.playing() : null; } catch { now = null; }
        const text = now && now.by ? t('jam.addedBy', { name: now.by }) : '';
        const meta = document.querySelector('.mp-npfs .npfs__meta');
        let el = meta ? meta.querySelector('.jam-by') : null;
        if (text === byText && (!text || el)) return;
        byText = text;
        if (!text) { if (el) el.remove(); return; }
        if (!meta) { byText = ''; return; }
        if (!el) {
            el = h('div', { class: 'jam-by' });
            const artist = meta.querySelector('.npfs__artist');
            if (artist) artist.after(el); else meta.prepend(el);
        }
        el.textContent = text;
    }

    // ----- the Jam screen ------------------------------------------------------

    function arm(what) {
        armed = what;
        clearTimeout(armTimer);
        armTimer = setTimeout(() => { armed = ''; paintScreen(); }, ARM_MS);
        paintScreen();
    }
    function disarm() {
        clearTimeout(armTimer);
        armTimer = null;
        armed = '';
    }

    function go() {
        jam.start().catch(() => { /* said on the screen (status.error) */ }).finally(() => {
            paintScreen(true);
            if (screen) focusEl(screen.querySelector('[data-first]') || screen.querySelector('button'));
        });
        paintScreen(true);
    }
    function cycleCorner() {
        cornerMode = CORNER_MODES[(CORNER_MODES.indexOf(cornerMode) + 1) % CORNER_MODES.length];
        try { localStorage.setItem(CORNER_KEY, cornerMode); } catch { /* private mode */ }
        paintScreen();
        paintCorner();
    }
    function renewQr() {
        jam.newQr().then(() => toast(t('jam.newQrDone'), 4000), fail);
    }
    function kick(g) {
        disarm();
        jam.removeGuest(g.id).then(() => toast(t('jam.guestRemoved', { name: g.name }), 4000), fail).finally(() => paintScreen());
    }
    function stopJam() {
        disarm();
        jam.stop().then(() => toast(t('jam.stopped'), 3000), fail).finally(() => {
            paintScreen(true);
            if (screen) focusEl(screen.querySelector('[data-first]'));
        });
    }

    const head = (s) => h('header', { class: 'jam-panel__head' },
        h('div', { class: 'jam-panel__title' },
            h('h2', null, t('jam.title')),
            s.on ? h('span', { class: 'jam-panel__state' + (s.open ? '' : ' is-paused') },
                [s.open ? t('jam.live') : t('jam.paused'), s.expiresAt ? t('jam.until', { time: clock(s.expiresAt) }) : ''].filter(Boolean).join(' · ')) : null),
        h('button', { type: 'button', class: 'jam-btn jam-btn--icon', 'data-tv-key': 'jam:close', 'aria-label': t('common.close'), title: t('common.close'), onclick: close }, icon('close', { size: 18 })));

    function offView(s) {
        return h('section', { class: 'jam-panel__box' },
            head(s),
            h('div', { class: 'jam-intro' },
                icon('jam', { size: 160, cls: 'jam-intro__icon' }),
                h('div', { class: 'jam-intro__txt' },
                    h('p', { class: 'jam-intro__lead' }, t('jam.intro')),
                    h('ul', { class: 'jam-intro__list' },
                        h('li', null, t('jam.introScan')),
                        h('li', null, t('jam.introAdd')),
                        h('li', null, t('jam.introHand'))),
                    h('button', { type: 'button', class: 'jam-btn jam-btn--primary', 'data-tv-key': 'jam:start', 'data-first': '', disabled: s.starting, onclick: go }, s.starting ? t('jam.starting') : t('jam.start')),
                    s.error ? h('p', { class: 'jam-error', role: 'alert' }, t('jam.error', { msg: s.error })) : null,
                    h('p', { class: 'jam-note' }, t('jam.note')))));
    }

    // A song of the queue: ▲ ▼ ✕, always there (the remote moves in a regular grid), dimmed where they do nothing.
    function row(r, i, n) {
        const btn = (act, label, sym, onclick, off) => h('button', {
            type: 'button', class: 'jam-btn jam-btn--icon' + (off ? ' is-dim' : ''), 'data-tv-key': `jam:${act}:${r.id}`,
            'data-row': String(i), 'data-act': act, 'aria-label': label, title: label, 'aria-disabled': off ? 'true' : null,
            onclick: () => { if (!off) onclick(); },
        }, sym);
        return h('li', { class: 'jam-row' + (r.by ? ' is-guest' : '') },
            art(thumb(r.cover, 64), { cls: 'jam-row__art' }),
            h('div', { class: 'jam-row__txt' },
                h('b', null, r.title || '…'),
                h('span', null, [r.artist, r.by ? t('jam.by', { name: r.by }) : ''].filter(Boolean).join(' · '))),
            btn('up', t('jam.up'), icon('up', { size: 16 }), () => jam.move(i, -1), i === 0),
            btn('down', t('jam.down'), icon('down', { size: 16 }), () => jam.move(i, 1), i === n - 1),
            btn('remove', t('jam.remove'), icon('close', { size: 16 }), () => jam.remove(i), false));
    }

    // Two columns: the code and what to do with it on the left (nothing to select there), and everything
    // the remote reaches on the right: the actions, the guests, the queue.
    function onView(s, rows, now) {
        const guests = s.guests;
        const share = h('div', { class: 'jam-col jam-col--share' },
            h('div', { class: 'jam-share__qr' }, jamQrSvg(s.link, { module: moduleFor(s.link, SCREEN_SHARE), quiet: QUIET, label: t('jam.scanHelp') })),
            h('p', { class: 'jam-share__lead' }, t('jam.scanHelp')),
            h('p', { class: 'jam-share__how' }, t('jam.how')));
        const hand = h('div', { class: 'jam-col jam-col--hand' },
            h('div', { class: 'jam-acts' },
                h('button', { type: 'button', class: 'jam-btn' + (s.open ? '' : ' is-warn'), 'data-tv-key': 'jam:open', 'data-first': '', onclick: () => jam.setOpen(!s.open) }, s.open ? t('jam.openOn') : t('jam.openOff')),
                h('button', { type: 'button', class: 'jam-btn', 'data-tv-key': 'jam:corner', onclick: cycleCorner }, t(`jam.corner.${cornerMode}`)),
                h('button', { type: 'button', class: 'jam-btn', 'data-tv-key': 'jam:newqr', onclick: renewQr }, t('jam.newQr')),
                h('button', { type: 'button', class: 'jam-btn jam-btn--danger' + (armed === 'stop' ? ' is-armed' : ''), 'data-tv-key': 'jam:stop', onclick: () => (armed === 'stop' ? stopJam() : arm('stop')) },
                    armed === 'stop' ? t('jam.confirmStop') : t('jam.stop'))),
            h('div', { class: 'jam-guests' },
                h('h3', null, guests.length ? t('jam.guestCount', { n: guests.length }) : t('jam.guestsTitle')),
                guests.length
                    ? h('div', { class: 'jam-guests__list' }, ...guests.map((g) => {
                        const on = armed === 'guest:' + g.id;
                        return h('button', {
                            type: 'button', class: 'jam-chip' + (g.here ? '' : ' is-away') + (on ? ' is-armed' : ''), 'data-tv-key': 'jam:guest:' + g.id,
                            onclick: () => (on ? kick(g) : arm('guest:' + g.id)),
                        }, on ? t('jam.confirmRemove', { name: g.name }) : g.name);
                    }))
                    : h('p', { class: 'jam-muted' }, t('jam.noGuest')),
                guests.length ? h('p', { class: 'jam-muted jam-small' }, t('jam.guestsHelp')) : null),
            now ? h('div', { class: 'jam-now' },
                art(thumb(now.cover, 96), { cls: 'jam-now__art' }),
                h('div', { class: 'jam-now__txt' },
                    h('small', null, now.playing ? t('jam.now') : t('jam.nowPaused')),
                    h('b', null, now.title || '…'),
                    h('span', null, [now.artist, now.by ? t('jam.by', { name: now.by }) : ''].filter(Boolean).join(' · ')))) : null,
            h('h3', { class: 'jam-queue__title' }, rows.length ? t('jam.queueCount', { n: rows.length }) : t('jam.queue')),
            rows.length
                ? h('ol', { class: 'jam-queue' }, ...rows.map((r, i) => row(r, i, rows.length)))
                : h('p', { class: 'jam-muted' }, t('jam.queueEmpty')));
        return h('section', { class: 'jam-panel__box' }, head(s), h('div', { class: 'jam-cols' }, share, hand));
    }

    function paintScreen(force = false) {
        if (!screen) return;
        const s = jam.status;
        const rows = s.on ? jam.rows() : [];
        const now = s.on ? jam.playing() : null;
        const sig = JSON.stringify([s, cornerMode, armed, rows, now, window.innerHeight]);
        if (!force && sig === lastSig) return;
        lastSig = sig;
        // The highlight found again on the button drawn anew (same key), else at its row's place.
        const before = screen.querySelector('.tv-focused') || (screen.contains(document.activeElement) ? document.activeElement : null);
        const key = before ? before.getAttribute('data-tv-key') || '' : '';
        const at = before && before.hasAttribute('data-row') ? Number(before.getAttribute('data-row')) : NaN;
        const act = before ? before.getAttribute('data-act') || '' : '';
        screen.replaceChildren(s.on ? onView(s, rows, now) : offView(s));
        if (!before) return;
        const find = (sel) => screen.querySelector(sel);
        const again = (key && [...screen.querySelectorAll('[data-tv-key]')].find((el) => el.getAttribute('data-tv-key') === key))
            || (Number.isInteger(at) && (find(`[data-row="${at}"][data-act="${act}"]`) || find(`[data-row="${at - 1}"][data-act="${act}"]`)))
            || find('[data-first]') || find('button');
        focusEl(again);
    }

    function onKey(e) {
        if (e.key !== 'Escape' || !screen) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        close();
    }

    function open() {
        if (screen) return;
        returnTo = document.activeElement;
        screen = h('div', { class: 'jam-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('jam.title') });
        document.body.append(screen);
        document.addEventListener('keydown', onKey, true);
        const p = getPlayer();
        if (p && typeof p.on === 'function') offPlayer = p.on(() => paintScreen());
        paintCorner();
        paintScreen(true);
        focusEl(screen.querySelector('[data-first]') || screen.querySelector('button'));
    }

    function close() {
        if (!screen) return;
        document.removeEventListener('keydown', onKey, true);
        if (offPlayer) { offPlayer(); offPlayer = null; }
        disarm();
        screen.remove();
        screen = null;
        lastSig = '';
        paintCorner();
        if (!tv && returnTo && document.contains(returnTo)) {
            try { returnTo.focus({ preventScroll: true }); } catch { /* gone */ }
        }
        returnTo = null;
    }

    /** The « Jam » entry of the bar (app.js, renderSidebar): a dot while a Jam runs. */
    function navButton() {
        return h('button', { type: 'button', class: 'nav__item nav__item--jam' + (jam.on ? ' is-on' : ''), 'data-tv-key': 'nav:jam', title: t('jam.title'), onclick: open },
            icon('jam', { cls: 'nav__icon' }), h('span', { class: 'nav__label' }, t('jam.nav')));
    }

    jam.onChange(() => {
        for (const b of document.querySelectorAll('.nav__item--jam')) b.classList.toggle('is-on', jam.on);
        paintCorner();
        paintScreen();
    });
    window.addEventListener('resize', () => { paintCorner(); paintScreen(); });
    // The song changes without the Jam changing: the « Ajouté par » line follows the player.
    {
        const p = getPlayer();
        if (p && typeof p.on === 'function') p.on(() => paintBy());
        setInterval(paintBy, 2000);
    }

    return { open, close, navButton, get isOpen() { return !!screen; } };
}
