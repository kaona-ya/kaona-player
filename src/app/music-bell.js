// The Music mode's bell (Lucas, 4 Dec. 2026: « dans le mode musique, à gauche du bouton message, on aurait un bouton
// notification » ; the round buttons between the « Musique | Vidéo » pill and the profile the same in both modes,
// « zéro différence »). Drawn as Kaona Video's (video/src/app/prepare60.js, bell()) as Kaolu Player shows it: the same path, 18 px, a
// 1.7 stroke (frame-boot.js restyles Video's), a red bubble, the list in light glass below it, « Rien pour l'instant. » when empty.
//
// What it lists: the releases of the artists he follows with their bell on (artist-follow.js tellReleases, told
// once a day from app.js), kept on this device (localStorage `kaona:bell`, 30 at most), the newest first. The
// bubble counts those that came since the list was last opened. A row opens « Nouveautés » (#/new).

import { h } from './dom.js';
import { t } from './i18n.js';

/** Kaona Video's bell (prepare60.js BELL_D). */
export const BELL_D = '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2h-14z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>';
const KEY = 'kaona:bell';
const SEEN_KEY = 'kaona:bellSeenAt';
export const BELL_MAX = 30;

/** The kept rows with the new releases added (newest first, no twice the same, BELL_MAX at most). Pure. */
export function addReleases(kept = [], releases = [], now = Date.now()) {
    const rows = Array.isArray(kept) ? kept.filter((r) => r && r.id) : [];
    const have = new Set(rows.map((r) => r.id));
    for (const rel of releases || []) {
        if (!rel || !rel.title) continue;
        const id = 'rel:' + String(rel.id || `${rel.artist || ''}|${rel.title}`);
        if (have.has(id)) continue;
        have.add(id);
        rows.push({ id, kind: 'release', artist: String(rel.artist || ''), title: String(rel.title), at: Number(rel.createdAt) || now, added: now });
    }
    return rows.sort((a, b) => (b.added || 0) - (a.added || 0) || (b.at || 0) - (a.at || 0)).slice(0, BELL_MAX);
}

/** The bubble's number: the rows added since the list was last opened. Pure. */
export const unseenCount = (rows = [], seenAt = 0) => (rows || []).filter((r) => r && (r.added || 0) > (Number(seenAt) || 0)).length;

function read(key, fallback) {
    try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
}
function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
}

/** The bell: its button for the top bar (desk-layout.js), and `addReleases` for app.js. */
export function setupMusicBell({ go = null } = {}) {
    const bells = new Set();
    let pop = null;
    const rows = () => read(KEY, []);

    function paint() {
        for (const b of [...bells]) if (!b.isConnected) bells.delete(b);
        const n = unseenCount(rows(), read(SEEN_KEY, 0));
        const title = t('kit.notifications');
        for (const b of bells) {
            const dot = b.querySelector('.kbell__dot');
            dot.textContent = n > 9 ? '9+' : String(n);
            dot.hidden = !n;
            b.setAttribute('aria-label', n ? `${title} (${n})` : title);
        }
    }

    function close() {
        if (pop) pop.remove();
        pop = null;
        document.removeEventListener('pointerdown', outside, true);
        for (const b of bells) b.setAttribute('aria-expanded', 'false');
    }
    function outside(e) {
        if (pop && !pop.contains(e.target) && !(e.target.closest && e.target.closest('.kbell'))) close();
    }
    function open(anchor) {
        if (pop) { close(); return; }
        write(SEEN_KEY, Date.now());
        const list = rows();
        const title = t('kit.notifications');
        pop = h('div', { class: 'kbell-pop', role: 'dialog', 'aria-label': title },
            h('div', { class: 'kbell-pop__title' }, title),
            list.length
                ? h('div', { class: 'kbell-pop__list' }, list.map((r) => h('button', {
                    type: 'button',
                    class: 'kbell-pop__row',
                    onclick: () => { close(); if (go) go('/new'); },
                },
                h('span', { class: 'kbell-pop__name' }, t('bell.release', { artist: r.artist })),
                h('span', { class: 'kbell-pop__sub' }, r.title))))
                : h('p', { class: 'kbell-pop__empty' }, t('bell.empty')));
        document.body.append(pop);
        const r = anchor.getBoundingClientRect();
        pop.style.top = `${Math.round(r.bottom + 8)}px`;
        pop.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
        anchor.setAttribute('aria-expanded', 'true');
        paint();
        setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
    }

    function button() {
        const label = t('kit.notifications');
        const b = h('button', { type: 'button', class: 'desk-icon kbell', title: label, 'aria-label': label, 'aria-haspopup': 'dialog', 'aria-expanded': 'false' });
        const ic = h('span', { class: 'icon', 'aria-hidden': 'true' });
        ic.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${BELL_D}</svg>`;
        b.append(ic, h('span', { class: 'kbell__dot', hidden: true }));
        b.addEventListener('click', () => open(b));
        bells.add(b);
        setTimeout(paint, 0);
        return b;
    }

    return {
        button,
        /** Releases just told (artist-follow.js tellReleases): into the list, the bubble lit. */
        addReleases(releases) {
            if (!releases || !releases.length) return;
            write(KEY, addReleases(rows(), releases));
            paint();
        },
    };
}
