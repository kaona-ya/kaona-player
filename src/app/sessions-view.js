// Réglages › Kaona ID › « Appareils connectés » (kaona-api GET/DELETE /v1/me/sessions) :
// chaque appareil où le Kaona ID est ouvert, le fermer, ou tous les autres
// d'un coup (un téléphone perdu, un jeton resté dans un fichier). Jamais un jeton : seulement l'id de la
// session, son nom d'appareil et ses dates. Le style est celui des personnes bloquées (share.css).

import { h, clear } from './dom.js';
import { t, dateLocale } from './i18n.js';
import { askConfirm } from './dialog.js';
import { HIDDEN_CHARS } from '../kaona-client/index.js';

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
 * One row per device (29 Nov. evening, Lucas: « des dizaines et des dizaines d'appareils connectés »: every sign-in
 * is a session, so one phone showed up a dozen times). This device first, alone; the others grouped by their name
 * (and scope), the most recently seen first, each with its sessions.
 */
export function sessionGroups(list) {
    const groups = [];
    const byKey = new Map();
    for (const s of sessionRows(list)) {
        if (s.current) { groups.push({ label: s.label, current: true, scope: s.scope, sessions: [s], last: Number(s.lastSeenAt) || 0 }); continue; }
        const key = `${s.label}|${s.scope || ''}`;
        let g = byKey.get(key);
        if (!g) { g = { label: s.label, current: false, scope: s.scope, sessions: [], last: 0 }; byKey.set(key, g); groups.push(g); }
        g.sessions.push(s);
        g.last = Math.max(g.last, Number(s.lastSeenAt) || 0);
    }
    return groups;
}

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
        clear(list);
        if (sessions === null) { list.append(h('p', { class: 'muted' }, t('views.settings.sessionsUnsupported'))); othersBtn.hidden = true; return; }
        for (const g of sessionGroups(sessions)) {
            const name = g.label || t('views.settings.sessionsUnknownDevice');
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
            list.append(h('div', { class: 'kinbox-blocked__row', 'data-session': g.sessions[0].id },
                h('span', { class: 'kshare-person__txt' }, h('b', null, name), h('small', null, sub.join(' · '))),
                btn));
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
    return h('div', { class: 'kinbox-blocked' },
        h('h3', { class: 'kinbox-blocked__title' }, t('views.settings.sessionsTitle')),
        h('p', { class: 'muted ksessions__note' }, t('views.settings.sessionsNote')),
        list,
        h('div', { class: 'form__row ksessions__actions' }, othersBtn));
}
