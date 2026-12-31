// Several songs of a list picked with a finger (« Sélectionner » in a song's « … » on a phone): a tap ticks a row
// instead of playing it, and a small glass bar above the player says how many, with what to do with them. One list at
// a time; it ends by its cross, the back button, another page, an action, or the last row let go.
//
// The list says what it is (views.js trackRows): { key, tracks(): the songs shown, menu(rows, done), add(rows, done), remove(rows) };
// `rows`: their places in it; `done`: once something was done with them. Drawn again by itself (a sync, a cover found), the same list keeps its ticks.

import './row-picking.css';
import { h } from './dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';

/** The places still holding the song they were ticked for, in the list's order. `kept`: Map(place → song's id). Pure. */
export const stillThere = (kept, tracks) => [...kept].filter(([i, id]) => tracks[i] && tracks[i].id === id).map(([i]) => i).sort((a, b) => a - b);

let now = null; // { key, list, api, kept, bar, off, lost }
// The list drawn last under each key, held no longer than its page. A page drawn again puts its new list in place a
// moment after making it: looked at again while songs are picked, and given up after LOST_MS without one.
const drawn = new Map(); // key -> WeakRef({ list, api }), kept alive by the list itself
const LOOK_MS = 100;
const LOST_MS = 3000;
const lastDrawn = (key) => { const d = drawn.has(key) && drawn.get(key).deref(); return d && d.list.isConnected ? d : null; };

export const picking = () => !!now;
/** Whether this element is in the list being picked from. */
export const pickingIn = (el) => !!(now && el && now.list.contains(el));

const rowsOf = (list) => list.querySelectorAll('.row[data-index]');
function paintRow(row) {
    const on = now ? now.kept.has(Number(row.dataset.index)) : false;
    row.classList.toggle('is-ticked', on);
    if (now) row.setAttribute('aria-pressed', String(on)); else row.removeAttribute('aria-pressed');
}

function paint() {
    const n = now.kept.size;
    now.bar.querySelector('.rowpick__n').textContent = t('mobile.multi.title', { n });
}

function toggle(row) {
    const i = Number(row.dataset.index);
    const song = now.api.tracks()[i];
    if (!song) return;
    if (now.kept.has(i)) now.kept.delete(i); else now.kept.set(i, song.id);
    if (!now.kept.size) { stopPicking(); return; }
    paintRow(row);
    paint();
}

export function stopPicking() {
    if (!now) return false;
    const was = now;
    now = null;
    was.off();
    was.list.classList.remove('is-rowpicking');
    for (const r of rowsOf(was.list)) paintRow(r);
    document.documentElement.classList.remove('is-rowpicking');
    was.bar.classList.remove('is-on');
    setTimeout(() => was.bar.remove(), 200);
    return true;
}

// Above the player, or the tabs while nothing is loaded; the iPhone's own tab bar is no element of the page (row-picking.css).
function place(bar) {
    const tops = ['player-bar', 'tabbar'].map((id) => document.getElementById(id)).filter(Boolean).map((el) => el.getBoundingClientRect()).filter((r) => r.height && r.width).map((r) => r.top);
    bar.style.bottom = tops.length ? Math.max(8, Math.round(window.innerHeight - Math.min(...tops) + 8)) + 'px' : '';
}

/** Starts with the row at `index` ticked. */
export function startPicking(list, api, index) {
    stopPicking();
    const song = api.tracks()[index];
    if (!song) return;
    // Drawn again while its song's sheet was open.
    if (!list.isConnected) {
        const other = lastDrawn(api.key);
        if (!other || !stillThere(new Map([[index, song.id]]), other.api.tracks()).length) return;
        ({ list, api } = other);
    }
    // The ticks stay until something is done with them: a sheet closed without a choice loses nothing.
    const act = (name) => () => {
        const { api: a } = now;
        const rows = stillThere(now.kept, a.tracks());
        if (!rows.length || name === 'remove') stopPicking();
        if (rows.length) a[name](rows, stopPicking);
    };
    const btn = (ic, label, onclick, cls = '') => h('button', { type: 'button', class: 'rowpick__btn' + cls, title: label, 'aria-label': label, onclick }, icon(ic, { size: 20 }));
    const bar = h('div', { class: 'rowpick', role: 'toolbar', 'aria-label': t('rowPick.select') },
        btn('close', t('common.cancel'), () => stopPicking()),
        h('span', { class: 'rowpick__n', role: 'status' }),
        api.add ? btn('playlistAdd', t('mobile.sheet.addToPlaylist'), act('add')) : null,
        api.remove ? btn('trash', t('mobile.sheet.removeFromPlaylist'), act('remove'), ' is-danger') : null,
        btn('dots', t('views.moreActions'), act('menu')));
    // Before the row's own click and those of its buttons; one already swallowed (the end of a press) is not a tap.
    const onClick = (e) => {
        if (e.defaultPrevented || !pickingIn(e.target)) return;
        const row = e.target.closest('.row[data-index]');
        if (!row) return;
        e.preventDefault();
        e.stopPropagation();
        toggle(row);
    };
    const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stopPicking(); return; }
        if ((e.key === 'Enter' || e.key === ' ') && pickingIn(e.target) && e.target.matches('.row[data-index]')) { e.preventDefault(); e.stopPropagation(); toggle(e.target); }
    };
    const again = () => place(bar);
    const seen = typeof ResizeObserver === 'function' ? new ResizeObserver(again) : null;
    for (const id of ['player-bar', 'tabbar']) { const el = document.getElementById(id); if (seen && el) seen.observe(el); }
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('hashchange', stopPicking);
    window.addEventListener('resize', again);
    const look = setInterval(follow, LOOK_MS);
    now = {
        key: api.key, list, api, kept: new Map([[index, song.id]]), bar,
        off: () => {
            document.removeEventListener('click', onClick, true);
            document.removeEventListener('keydown', onKey, true);
            window.removeEventListener('hashchange', stopPicking);
            window.removeEventListener('resize', again);
            clearInterval(look);
            if (seen) seen.disconnect();
        },
    };
    list.classList.add('is-rowpicking');
    document.documentElement.classList.add('is-rowpicking');
    for (const r of rowsOf(list)) paintRow(r);
    paint();
    document.body.append(bar);
    place(bar);
    requestAnimationFrame(() => bar.classList.add('is-on'));
}

/** A list just drawn (views.js trackRows). */
export function pickingDrawn(list, api) {
    list.kaonaPicks = { list, api };
    drawn.set(api.key, new WeakRef(list.kaonaPicks));
    setTimeout(follow, 0);
}

// The list being picked from was drawn again: its new element goes on with the ticks still on their songs.
function follow() {
    if (!now) return;
    if (now.list.isConnected) { now.lost = 0; return; }
    const next = lastDrawn(now.key);
    if (!next) {
        now.lost = now.lost || Date.now();
        if (Date.now() - now.lost > LOST_MS) stopPicking();
        return;
    }
    const { list, api } = next;
    const left = new Map(stillThere(now.kept, api.tracks()).map((i) => [i, now.kept.get(i)]));
    now.list = list;
    now.api = api;
    if (!left.size) { stopPicking(); return; }
    now.kept = left;
    list.classList.add('is-rowpicking');
    for (const r of rowsOf(list)) paintRow(r);
    paint();
}

/** A row of a long list, made after the others (views.js fillLater). */
export const pickingRow = (list, row) => { if (now && now.list === list) paintRow(row); };
