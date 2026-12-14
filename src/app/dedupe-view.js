// A Kaona playlist's duplicates (Lucas, 4 Dec. 2026: « un système de dédoublonnage
// pour les playlists Kaona, et que les playlists Kaona qui comprennent des morceaux Spotify soient nettoyées des
// doublons »). Found by duplicates.js (`strict`: a live, remix or remastered version stays another song), listed
// under the playlist's title (« 3 doublons »), taken out only once he confirms (library.cleanPlaylistDuplicates).
// The copy of a Spotify playlist also counts the rows Spotify holds twice (the mirror's last pass,
// `spotify:mirrorGaps` › duplicates): each song stays once at Spotify, at its first place (spotify-dedupe.js).
// « Retirer les doublons de toutes les playlists » in Bibliothèque › Playlists does it for every Kaona playlist.

import { h } from './dom.js';
import { t } from './i18n.js';
import { askConfirm } from './dialog.js';
import { findDuplicates } from './duplicates.js';
import { GAPS_KEY } from './spotify-mirror.js';

const SHOWN = 60;

/** The rows Spotify holds twice or more in its playlist (the copy's `sp_<id>`), as the mirror's last pass saw them. */
export function spotifyExtra(gaps) {
    return Math.max(0, Number(gaps && gaps.duplicates) || 0);
}

function listOf(report, extra) {
    const rows = report.duplicates.slice(0, SHOWN).map((d) => h('div', { class: 'ask__row' },
        h('span', { class: 'ask__row-main' }, d.track.title || '—', d.track.artist ? h('span', { class: 'ask__row-sub' }, ' — ' + d.track.artist) : null),
        h('span', { class: 'ask__row-sub' }, d.kind === 'exact' ? t('views.dedupe.same') : t('views.dedupe.keeps', { title: d.firstTrack.title || '—' }))));
    const more = report.duplicates.length > SHOWN ? h('div', { class: 'ask__row ask__row-sub' }, t('views.dedupe.more', { n: report.duplicates.length - SHOWN })) : null;
    const sp = extra ? h('div', { class: 'ask__row ask__row--note' }, t('views.dedupe.spotify', { n: extra })) : null;
    return h('div', { class: 'ask__body' }, sp, ...rows, more);
}

// Spotify's part runs a while (a request per song put back): its progress in a toast, every few songs.
function progressToast(toast) {
    let last = -1;
    return (p) => {
        if (!p || p.step !== 'spotify' || !p.total) return;
        if (p.done !== p.total && p.done - last < 25 && last >= 0) return;
        last = p.done;
        toast(t('views.dedupe.working', { done: p.done, total: p.total }), 4000);
    };
}

// Spotify's duplicates gone: the mirror's count of them set to 0 now, not at its next pass.
async function spotifyCleaned(db, id) {
    if (!db || !String(id).startsWith('sp_')) return;
    const all = await db.settings.get(GAPS_KEY, null).catch(() => null);
    const sub = String(id).slice(3);
    if (all && all[sub]) await db.settings.set(GAPS_KEY, { ...all, [sub]: { ...all[sub], duplicates: 0 } }).catch(() => {});
}

function said(res) {
    const sp = res && res.spotify;
    const parts = [];
    if (res && res.removed) parts.push(t('views.duplicatesRemoved', { n: res.removed }));
    if (sp && sp.removed) parts.push(t('views.dedupe.spotifyDone', { n: sp.removed }));
    if (sp && sp.mismatch) parts.push(t('views.dedupe.mismatch'));
    else if (sp && !sp.complete) parts.push(t('views.dedupe.stopped'));
    return parts.join(' · ');
}

/** Asked, then done: the playlist's duplicates. `report`: findDuplicates of its songs; `extra`: Spotify's rows. */
export async function openDedupe({ id, title, report, extra = 0, library, db = null, toast, rerender }) {
    const n = report.totalCount + extra;
    if (!n) { toast(t('views.dedupe.none')); return; }
    const ok = await askConfirm(t('views.dedupe.title', { title }), { ok: t('views.dedupe.ok'), danger: true, light: true, body: listOf(report, extra) });
    if (!ok) return;
    try {
        const res = await library.cleanPlaylistDuplicates(id, { spotify: extra > 0, onProgress: progressToast(toast) });
        if (res.spotify && res.spotify.complete) await spotifyCleaned(db, id);
        toast(said(res) || t('views.dedupe.none'), res.spotify && !res.spotify.complete ? 8000 : undefined);
    } catch (e) { toast(e.message || String(e)); }
    if (rerender) rerender();
}

/** « 3 doublons » under the playlist's title, when it has some; null otherwise. */
export function dedupePill({ id, title, tracks, gaps, library, db = null, toast, rerender }) {
    const report = findDuplicates(tracks, { strict: true });
    const extra = String(id).startsWith('sp_') ? spotifyExtra(gaps) : 0;
    const n = report.totalCount + extra;
    if (!n) return null;
    return h('button', { class: 'pl-gaps pl-dupes', type: 'button', 'aria-haspopup': 'dialog', onclick: () => openDedupe({ id, title, report, extra, library, db, toast, rerender }) },
        t('views.dedupe.pill', { n }));
}

/** Every Kaona playlist's duplicates, counted, asked once, then taken out one playlist after the other. */
export async function cleanAllPlaylists({ library, db, toast, rerender }) {
    const gapsAll = db ? await db.settings.get(GAPS_KEY, null).catch(() => null) : null;
    const work = [];
    let total = 0;
    for (const p of library.playlists || []) {
        if (!p || !p.id) continue;
        const report = await library.playlistDuplicates(p.id).catch(() => null);
        const extra = String(p.id).startsWith('sp_') ? spotifyExtra(gapsAll && gapsAll[String(p.id).slice(3)]) : 0;
        const n = (report ? report.totalCount : 0) + extra;
        if (n) { work.push({ p, extra, n }); total += n; }
    }
    if (!work.length) { toast(t('views.dedupe.noneAll')); return; }
    const body = h('div', { class: 'ask__body' }, ...work.map((w) => h('div', { class: 'ask__row' },
        h('span', { class: 'ask__row-main' }, w.p.title || '—'), h('span', { class: 'ask__row-sub' }, t('views.dedupe.pill', { n: w.n })))),
        work.some((w) => w.extra) ? h('div', { class: 'ask__row ask__row--note' }, t('views.dedupe.spotifyAll')) : null);
    if (!(await askConfirm(t('views.dedupe.allTitle', { n: total, playlists: work.length }), { ok: t('views.dedupe.ok'), danger: true, light: true, body }))) return;
    let removed = 0;
    let note = '';
    for (const w of work) {
        try {
            const res = await library.cleanPlaylistDuplicates(w.p.id, { spotify: w.extra > 0, onProgress: progressToast(toast) });
            removed += (res.removed || 0) + ((res.spotify && res.spotify.removed) || 0);
            if (res.spotify && res.spotify.complete) await spotifyCleaned(db, w.p.id);
            // Spotify stopped, or did not do what was expected: the next playlists wait, the count said so far.
            if (res.spotify && !res.spotify.complete) { note = t(res.spotify.mismatch ? 'views.dedupe.mismatch' : 'views.dedupe.stopped'); break; }
        } catch (e) { note = `${w.p.title} : ${e.message || e}`; break; }
    }
    toast([t('views.duplicatesRemoved', { n: removed }), note].filter(Boolean).join(' · '), note ? 8000 : undefined);
    if (rerender) rerender();
}
