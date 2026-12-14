// La radio qui se renouvelle (Lucas, 22 nov.) : « Radio · {titre} » reste fixe, comme il l'a gardée. Dans son
// menu, « Rendre vivante » la change en « Radio fraîche · {titre} » : chaque semaine (à partir du lundi), de
// nouveaux titres proches de la playlist d'origine la remplacent, en gardant ceux qu'il a likés (dix au plus).
// « Rendre fixe » la fige telle qu'elle est et lui rend son nom de « Radio · {titre} ».
// Qui est vivante, d'où elle vient et la semaine de son dernier renouvellement : `radios:living`, qui suit le Kaona
// ID (settings-sync.js) ; l'appareil qui l'ouvre le premier dans la semaine la renouvelle, les autres voient la
// semaine déjà faite.

import { t } from './i18n.js';

export const LIVING_KEY = 'radios:living';
export const LIVING_MAX = 50;
export const KEEP_LIKED = 10;
// Its menu line's icon: two thin arrows going round.
export const LIVING_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 0 1-13.7 5.6"/><path d="M4 12a8 8 0 0 1 13.7-5.6"/><path d="M17.5 2.8v3.9h-3.9"/><path d="M6.5 21.2v-3.9h3.9"/></svg>';

/** The week of a date, from Monday (local time): « 2026-W48 ». Pure. */
export function weekKey(at = Date.now()) {
    const d = new Date(at);
    const day = (d.getDay() + 6) % 7; // Monday 0
    const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - day);
    // ISO week number of that Monday (its Thursday's year).
    const thu = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 3);
    const jan4 = new Date(thu.getFullYear(), 0, 4);
    const week = 1 + Math.round(((thu - jan4) / 86400000 - 3 + ((jan4.getDay() + 6) % 7)) / 7);
    return thu.getFullYear() + '-W' + String(week).padStart(2, '0');
}

/**
 * This week's songs (pure): his liked songs of the list kept (KEEP_LIKED at most, in their order), then the fresh
 * draw without what the list had, then, when the draw is short, the list's other songs to stay about the same size.
 */
export function planRenew({ current = [], fresh = [], isLiked = () => false, max = LIVING_MAX, keepLiked = KEEP_LIKED }) {
    const out = [];
    const seen = new Set();
    const put = (id) => { if (id && !seen.has(id) && out.length < max) { seen.add(id); out.push(id); } };
    current.filter((id) => isLiked(id)).slice(0, keepLiked).forEach(put);
    const had = new Set(current);
    fresh.filter((id) => !had.has(id)).forEach(put);
    const target = Math.min(max, Math.max(current.length, out.length));
    for (const id of current) { if (out.length >= target) break; put(id); }
    return out;
}

/** Whether a living radio is due this week (pure). */
export const dueThisWeek = (entry, at = Date.now()) => !!entry && entry.week !== weekKey(at);

let current = null;
export const livingRadios = () => current;

/**
 * `idOf(sourceId)`: the radio playlist's id of a playlist (library-playlists-ui.js radioPlaylistId); `maker()`: the
 * app's radio (radio.js), its playlistRadio(sourceId, { fresh }).
 */
export function createLivingRadios({ library, db, maker, idOf, toast = () => {}, now = () => Date.now() }) {
    let reg = {};
    const ready = (async () => { try { const v = await db.settings.get(LIVING_KEY, {}); reg = v && typeof v === 'object' ? v : {}; } catch { reg = {}; } })();
    const save = async () => { try { await db.settings.set(LIVING_KEY, reg); } catch { /* kept in memory */ } };
    /** Read again (another device's change came by settings-sync). */
    const reload = async () => { try { const v = await db.settings.get(LIVING_KEY, {}); reg = v && typeof v === 'object' ? v : {}; } catch { /* as it was */ } };

    const isRadio = (id) => String(id || '').startsWith('rd_');
    const isLiving = (id) => !!reg[id];
    /** The playlist a radio playlist came from: every playlist's radio id compared to it. */
    function sourceOf(rid) {
        const all = [...(library.playlists || []), ...(typeof library.serverPlaylists === 'function' ? library.serverPlaylists() : [])];
        const p = all.find((x) => x && x.id && !x.folder && idOf(x.id) === rid);
        return p ? { id: p.id, title: p.title || 'Playlist' } : null;
    }
    const livingTitle = (srcTitle) => t('livingRadio.title', { title: srcTitle });
    /** The name to keep when « Radio » is asked again on its playlist (library-playlists-ui.js radioPlaylist). */
    const titleOf = (rid) => (reg[rid] ? livingTitle(reg[rid].title) : null);

    async function renew(rid) {
        const e = reg[rid];
        if (!e || !maker) return false;
        const r = await maker.playlistRadio(e.src, { fresh: true });
        const fresh = ((r && r.ids) || []).slice(0, LIVING_MAX * 2);
        if (!fresh.length) return false;
        const ids = planRenew({ current: await library.playlistItemIds(rid).catch(() => []), fresh, isLiked: (id) => !!library.isLiked(id) });
        await library.setPlaylistTracks(rid, ids);
        reg = { ...reg, [rid]: { ...e, week: weekKey(now()), at: now() } };
        await save();
        return true;
    }

    async function makeLiving(rid) {
        await ready;
        const src = sourceOf(rid);
        if (!src) { toast(t('livingRadio.noSource')); return false; }
        reg = { ...reg, [rid]: { src: src.id, title: src.title, week: weekKey(now()), at: now() } };
        await save();
        await library.renamePlaylist(rid, livingTitle(src.title)).catch(() => {});
        toast(t('livingRadio.madeLiving', { title: livingTitle(src.title) }), 5000);
        return true;
    }
    async function makeFixed(rid) {
        await ready;
        const e = reg[rid];
        if (!e) return false;
        const { [rid]: _gone, ...rest } = reg;
        reg = rest;
        await save();
        await library.renamePlaylist(rid, t('radio.title', { title: e.title })).catch(() => {});
        toast(t('livingRadio.madeFixed', { title: t('radio.title', { title: e.title }) }), 4000);
        return true;
    }

    /** Each living radio not renewed this week yet, one after the other (a playlist gone: forgotten). */
    let running = false;
    async function renewDue() {
        if (running || (library.offlineNow && library.offlineNow())) return 0;
        running = true;
        let n = 0;
        try {
            await ready;
            await reload();
            for (const [rid, e] of Object.entries(reg)) {
                if (!library.playlistById(rid)) { const { [rid]: _x, ...rest } = reg; reg = rest; await save(); continue; }
                if (!dueThisWeek(e, now())) continue;
                try { if (await renew(rid)) n++; } catch { /* next time */ }
            }
        } finally { running = false; }
        return n;
    }
    if (typeof window !== 'undefined') {
        setTimeout(() => renewDue().catch(() => {}), 45000);
        const timer = setInterval(() => renewDue().catch(() => {}), 6 * 3600000);
        if (timer && typeof timer.unref === 'function') timer.unref();
    }

    /** The playlist menu's line (side bar, playlist page): null for a playlist that is no radio. */
    function menuItem(rid, iconHtml = LIVING_ICON) {
        if (!isRadio(rid)) return null;
        return isLiving(rid)
            ? { iconHtml, label: t('livingRadio.fix'), sub: t('livingRadio.fixSub'), onclick: () => makeFixed(rid) }
            : { iconHtml, label: t('livingRadio.live'), sub: t('livingRadio.liveSub'), onclick: () => makeLiving(rid) };
    }

    const api = { ready, isLiving, makeLiving, makeFixed, renew, renewDue, titleOf, menuItem, sourceOf };
    current = api;
    return api;
}
