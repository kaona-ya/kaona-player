// Réglages › Kaolu Account › « Appareils connectés » (kaona-api GET/DELETE /v1/me/sessions) :
// chaque appareil où le Kaolu Account est ouvert, le fermer, ou tous les autres
// d'un coup (un téléphone perdu, un jeton resté dans un fichier). Jamais un jeton : seulement l'id de la
// session, son nom d'appareil et ses dates. Le style est celui des personnes bloquées (share.css).
// The list is Kaolu Player's own devices; the other apps' sessions stand folded under one line with their count,
// opened there and closed the same way.

import { h, clear } from './dom.js';
import { icon } from './icons.js';
import { t, dateLocale } from './i18n.js';
import { askConfirm } from './dialog.js';
import { HIDDEN_CHARS } from '../kaona-client/index.js';
import { BRAND, FORMER_BRANDS, todaysName } from '../config/brand.js';

const LABEL_MAX = 60;
const HIDDEN_ALL = new RegExp(HIDDEN_CHARS.source, 'gu');

/** The rows to show: this device first, then the most recently seen; each device's name cleaned. */
export function sessionRows(list) {
    const rows = (Array.isArray(list) ? list : []).filter((s) => s && typeof s.id === 'string');
    return rows
        .map((s) => ({ ...s, label: deviceLabel(s.device) }))
        .sort((a, b) => (a.current === b.current ? (Number(b.lastSeenAt) || 0) - (Number(a.lastSeenAt) || 0) : (a.current ? -1 : 1)));
}

/** A device's name as the server keeps it (chosen by the device that asked: never trusted as markup). */
export function deviceLabel(device) {
    // Control and invisible characters (zero-width, bidi marks) out: a name must not pass for another.
    const s = String(device == null ? '' : device).replace(HIDDEN_ALL, ' ').replace(/\s+/g, ' ').trim();
    return s ? (s.length > LABEL_MAX ? s.slice(0, LABEL_MAX - 1) + '…' : s) : '';
}

/**
 * One row per device: every sign-in is a session, so one phone would show up a dozen times. This device first,
 * alone; the others grouped by their name (the only thing that tells two devices apart), the most recently seen
 * first, each with its sessions. `scope`: « media » when all of them only read the server's media.
 */
export function sessionGroups(list) {
    const groups = [];
    const byKey = new Map();
    for (const s of sessionRows(list)) {
        if (s.current) { groups.push({ label: s.label, current: true, scope: s.scope, sessions: [s], last: Number(s.lastSeenAt) || 0 }); continue; }
        let g = byKey.get(s.label);
        if (!g) { g = { label: s.label, current: false, scope: s.scope, sessions: [], last: 0 }; byKey.set(s.label, g); groups.push(g); }
        if (s.scope !== g.scope) g.scope = 'all';
        g.sessions.push(s);
        g.last = Math.max(g.last, Number(s.lastSeenAt) || 0);
    }
    return groups;
}

// The names Kaolu Player gives its devices (views.js deviceName, Kaona Video's kaonaDevice).
const PLAYER_DEVICE = new RegExp(`^(?:${[BRAND, ...FORMER_BRANDS].join('|')}) (?:bureau|mobile|web|TV|Video|Vidéo|Player|Music)(?![\\p{L}\\p{N}])`, 'iu');

/** A session of Kaolu Player: this one, one that says so, or one without an app whose name is Kaolu Player's. */
export function isPlayerSession(s) {
    if (!s) return false;
    if (s.current || s.app === 'kaona-player') return true;
    return !s.app && PLAYER_DEVICE.test(deviceLabel(s.device));
}

/** The two lists of the section: Kaolu Player's devices, and the other apps'. No session is in neither. */
export function sessionLists(list) {
    const rows = sessionRows(list);
    return { player: sessionGroups(rows.filter(isPlayerSession)), others: sessionGroups(rows.filter((s) => !isPlayerSession(s))) };
}

/** A device's name as shown: « Kaona bureau · Windows », the name sent to the server, reads « Kaolu Player · Windows ». */
export const shownName = todaysName;

/** A device's drawing, by its name. */
export const deviceIcon = (label) => (/iphone|ipad|android|mobile|phone/i.test(label || '') ? 'phone' : /\btv\b/i.test(label || '') ? 'devices' : 'laptop');

/** How many sessions « Déconnecter partout ailleurs » would close. */
export const othersCount = (list) => sessionRows(list).filter((s) => !s.current).length;

const when = (ms) => {
    try { return new Intl.DateTimeFormat(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(Number(ms))); } catch { return new Date(Number(ms)).toISOString(); }
};

// Every section on screen. Réglages may be drawn again while a confirmation is open (28 Nov., against the real
// kaona-api: the new copy had read the list before the DELETE and still showed the device): after a sign-out, each
// copy still in the page reads the list again; a copy no longer in the page leaves the set.
const painters = new Set();
function repaintAll() {
    for (const p of [...painters]) p();
}

/** The section; null when the client has no session routes (the demo client). */
export function connectedDevicesSection({ kaona, toast = () => {} }) {
    if (!kaona || kaona.kind === 'mock' || typeof kaona.sessions !== 'function') return null;
    const list = h('div', { class: 'kinbox-blocked__list' }, h('p', { class: 'muted' }, t('views.settings.sessionsLoading')));
    const othersBtn = h('button', { type: 'button', class: 'btn btn--danger', hidden: true }, t('views.settings.sessionsCloseOthers'));
    const failed = (e) => toast(t('views.settings.sessionsFailed', { msg: (e && e.message) || String(e) }), 5000);

    async function paint() {
        if (!list.isConnected && list.dataset.painted) { painters.delete(paint); return; }
        list.dataset.painted = '1';
        let sessions;
        try { sessions = await kaona.sessions(); } catch (e) { clear(list); list.append(h('p', { class: 'muted' }, t('views.settings.sessionsFailed', { msg: (e && e.message) || String(e) }))); return; }
        const wasOpen = !!list.querySelector('.ksessions__others[open]');
        clear(list);
        if (sessions === null) { list.append(h('p', { class: 'muted' }, t('views.settings.sessionsUnsupported'))); othersBtn.hidden = true; return; }
        const row = (g) => {
            const name = shownName(g.label) || t('views.settings.sessionsUnknownDevice');
            const many = g.sessions.length > 1;
            const sub = [g.current ? t('views.settings.sessionsThis') : t('views.settings.sessionsSeen', { date: when(g.last) })];
            if (many) sub.push(t('views.settings.sessionsCount', { n: g.sessions.length }));
            if (g.scope === 'media') sub.push(t('views.settings.sessionsMedia'));
            const btn = g.current ? null : h('button', { type: 'button', class: 'btn btn--mini', onclick: async () => {
                const ask = many ? t('views.settings.sessionsCloseGroupConfirm', { device: name, n: g.sessions.length }) : t('views.settings.sessionsCloseConfirm', { device: name });
                if (!await askConfirm(ask, { danger: true })) return;
                btn.disabled = true;
                try {
                    for (const s of g.sessions) await kaona.closeSession(s.id);
                    repaintAll();
                } catch (e) { btn.disabled = false; repaintAll(); failed(e); }
            } }, t('views.settings.sessionsClose'));
            return h('div', { class: 'kinbox-blocked__row' + (g.current ? ' is-here' : ''), 'data-session': g.sessions[0].id },
                h('span', { class: 'ksessions__ico', 'aria-hidden': 'true' }, icon(deviceIcon(g.label), { size: 18 })),
                h('span', { class: 'kshare-person__txt' }, h('b', { title: name }, name), h('small', null, sub.join(' · '))),
                btn);
        };
        const { player, others } = sessionLists(sessions);
        list.append(...player.map(row));
        // The other apps: one line, folded. Its content is in the page only once opened, and stays open when a
        // sign-out draws the list again.
        if (others.length) {
            const box = h('div', { class: 'kinbox-blocked__list ksessions__list' });
            const fold = h('details', { class: 'ksessions__others', ontoggle: () => { if (fold.open && !box.firstChild) box.append(...others.map(row)); } },
                h('summary', { class: 'ksessions__sum' }, icon('down', { size: 16, cls: 'ksessions__chev' }),
                    h('span', null, t('views.settings.sessionsOtherApps')), h('span', { class: 'ksessions__n' }, String(others.length))),
                box);
            if (wasOpen) { box.append(...others.map(row)); fold.open = true; }
            list.append(fold);
        }
        const n = othersCount(sessions);
        othersBtn.hidden = n === 0;
        othersBtn.onclick = async () => {
            if (!await askConfirm(t('views.settings.sessionsCloseOthersConfirm', { n }), { danger: true })) return;
            othersBtn.disabled = true;
            try {
                const r = await kaona.closeOtherSessions();
                toast(t('views.settings.sessionsClosedOthers', { n: Number(r && r.revoked) || 0 }));
                repaintAll();
            } catch (e) { failed(e); } finally { othersBtn.disabled = false; }
        };
    }
    painters.add(paint);
    paint();
    return h('div', { class: 'kinbox-blocked ksessions' },
        h('h3', { class: 'kinbox-blocked__title' }, t('views.settings.sessionsTitle')),
        h('p', { class: 'muted ksessions__note' }, t('views.settings.sessionsNote')),
        list,
        h('div', { class: 'form__row ksessions__actions' }, othersBtn));
}
