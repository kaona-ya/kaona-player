// La page « Radio » (#/live, live-radios.js ; Lucas, 21 nov.) : les radios en direct en tuiles de verre, une tuile
// lance la radio (un titre de passage du lecteur), celle qui joue est marquée avec ce qu'elle passe. Dans « Plus »
// sur un ordinateur, dans la barre de côté ailleurs, et un dossier « Radios » dans la barre des playlists (app.js).
// Lucas, 21 nov. (soir) :
//   - le titre et l'artiste en direct (live-now.js), dans la barre du lecteur et sur les tuiles ;
//   - « + » discret à côté du titre, visible quand le pointeur est sur la page : une fenêtre de verre pour ajouter
//     une radio et son logo ;
//   - clic droit sur une radio : Écouter, Modifier (logo, nom, lieu, genre ; l'adresse pour une radio à lui),
//     Remettre d'origine, Masquer ou Supprimer.
// Ses radios, ce qu'il a changé des autres, leur ordre : sur cet appareil (réglages `radios:custom`,
// `radios:edits`, `radios:order`) ; une radio masquée l'est comme une playlist (`library:hidden`, `radio:<id>`).

import { h, clear } from './dom.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { STATIONS, PREFIX, CUSTOM_KEY, CUSTOM_MAX, customStation, stationTrack, stationCover, withEdit, orderStations, stationArt, retiredStation, hlsUrl, HLS_PREFIX, feedWay, feedUrls, adFreeUrl, groupStations, liveWay } from './live-radios.js';
import { createLiveNow, nextAskIn } from './live-now.js';
import { openActionSheet } from './mobile.js';
import { attachRadioTouch } from './live-touch.js';
import { pickPlaylistArt } from './playlist-art.js';
import { radioKeep } from './radio-keep.js';
import './radio-keep.css';
import './playlist-glass.css';
import './live.css';

export const EDITS_KEY = 'radios:edits';
export const ORDER_KEY = 'radios:order';
// The picture of a radio playing (Lucas, 21 Nov.): the song's cover when the radio gives one ('song'), or always
// the radio's logo ('station'). In the list and in the player.
export const ART_KEY = 'radios:art';
const HIDDEN_KEY = 'library:hidden';

/**
 * The radios of the app: their tracks for the player (host-common.js asks `track(id)`), play(), what each plays
 * now. `getPlayer()` gives Kaona's player; `db` keeps his own stations; `platform` reads what a radio plays
 * (its fetch, and the stream's own title on a computer).
 */
export function createLiveRadios({ db, getPlayer, toast = () => {}, platform = null, findCover = null }) {
    let custom = [];
    let edits = {};
    let order = [];
    let hidden = new Set();
    let artMode = 'song';
    const listeners = new Set();
    // `what`: 'list' (a station added, changed, moved, hidden) or 'now' (what one plays): the side bar only
    // listens to the first.
    const changed = (what = 'list') => { for (const f of [...listeners]) { try { f(what); } catch { /* a page gone */ } } };
    const base = () => [...STATIONS.map((s) => withEdit(s, edits[s.id])), ...custom];
    /** Every station in his order; `withHidden`: the hidden ones too. */
    const all = ({ withHidden = false } = {}) => orderStations(base(), order).filter((s) => withHidden || !hidden.has('radio:' + s.id));
    const byId = (id) => base().find((s) => PREFIX + s.id === id || s.id === id) || retiredStation(String(id || '').replace(PREFIX, ''), edits);
    /** « SomaFM Lush · This station is no longer in the list ». */
    const goneLine = (st) => [st.name, t('live.gone')].join(' · ');
    const saveCustom = () => db.settings.set(CUSTOM_KEY, custom.map(({ id, name, url, where, tag, art }) => ({ id, name, url, where, tag, art })));
    async function load() {
        try { custom = ((await db.settings.get(CUSTOM_KEY, [])) || []).map(customStation).filter(Boolean); } catch { custom = []; }
        try { const e = await db.settings.get(EDITS_KEY, {}); edits = e && typeof e === 'object' ? e : {}; } catch { edits = {}; }
        try { const o = await db.settings.get(ORDER_KEY, []); order = Array.isArray(o) ? o : []; } catch { order = []; }
        try { artMode = (await db.settings.get(ART_KEY, 'song')) === 'station' ? 'station' : 'song'; } catch { artMode = 'song'; }
        await refreshHidden();
    }
    async function refreshHidden() {
        try { hidden = new Set(((await db.settings.get(HIDDEN_KEY, [])) || []).filter((k) => String(k).startsWith('radio:'))); } catch { hidden = new Set(); }
    }
    const ready = load();
    // In the full-screen player, beside its own buttons: the song's cover or the radio's logo (Lucas, 21 Nov.: « dans
    // la page de Lecteur de radio on peut choisir »). Shown only while a radio plays.
    const ART_ICONS = {
        song: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="3"/><circle cx="12" cy="12" r="3.2"/><circle cx="12" cy="12" r=".6"/></svg>',
        station: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="1.6"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8"/></svg>',
    };
    let artBtn = null;
    function paintArtBtn() {
        if (!artBtn) return;
        const radio = !!playing();
        artBtn.hidden = !radio;
        // The button says what a click gives: the other picture.
        const next = artMode === 'song' ? 'station' : 'song';
        artBtn.innerHTML = ART_ICONS[next];
        const label = t(next === 'song' ? 'live.showSong' : 'live.showStation');
        artBtn.title = label;
        artBtn.setAttribute('aria-label', label);
    }
    function mountArtBtn() {
        const right = document.querySelector('.mp-npfs .npfs__top-r');
        if (!right || (artBtn && artBtn.isConnected)) return !!right;
        artBtn = document.createElement('button');
        artBtn.type = 'button';
        artBtn.className = 'npfs__gear live__artbtn';
        artBtn.addEventListener('click', () => setArtMode(artMode === 'song' ? 'station' : 'song'));
        right.prepend(artBtn);
        paintArtBtn();
        return true;
    }
    if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
        if (!mountArtBtn()) {
            const mo = new MutationObserver(() => { if (mountArtBtn()) mo.disconnect(); });
            mo.observe(document.body, { childList: true, subtree: true });
        }
    }
    // The player's station followed: a radio started, changed or stopped (checked every 2 s, nothing asked of the
    // radios while none plays).
    if (typeof window !== 'undefined') {
        const follow = setInterval(() => { if (playing() !== watching) notePlaying(); }, 2000);
        if (follow && typeof follow.unref === 'function') follow.unref();
        const art = setInterval(paintArtBtn, 1000);
        if (art && typeof art.unref === 'function') art.unref();
    }

    // ----- What it plays now (live-now.js) -----------------------------------------------------------------
    const reader = createLiveNow({
        fetchJson: async (url) => {
            const f = (platform && platform.fetchImpl) || ((...a) => fetch(...a));
            const r = await f(url, { headers: { Accept: 'application/json' } });
            return r.ok ? r.json() : null;
        },
        icy: platform && typeof platform.radioIcy === 'function' ? (url) => platform.radioIcy(url) : null,
    });
    const now = new Map(); // station id -> { title, artist, album, cover, until, at }
    const nowOf = (id) => now.get(String(id || '').replace(PREFIX, '')) || null;
    const same = (a, b) => !!a && !!b && a.title === b.title && a.artist === b.artist && a.cover === b.cover;
    // What each played, kept on the device (Lucas, 21 Nov., iPhone: the page waited for every radio before showing
    // a song): shown at once when the page opens again, while it is surely still on (its song not over, or read
    // less than three minutes ago), then read again.
    const KEPT_KEY = 'kaona:radios:now';
    const stillOn = (n, t0 = Date.now()) => !!n && !!n.title && (n.until ? n.until > t0 : t0 - (n.at || 0) < 180000);
    try {
        const kept = JSON.parse(localStorage.getItem(KEPT_KEY) || '{}');
        for (const [id, n] of Object.entries(kept && typeof kept === 'object' ? kept : {})) if (stillOn(n)) now.set(id, n);
    } catch { /* no storage */ }
    let keepSoon = 0;
    const keep = () => {
        if (keepSoon) return;
        keepSoon = setTimeout(() => {
            keepSoon = 0;
            try { localStorage.setItem(KEPT_KEY, JSON.stringify(Object.fromEntries([...now].filter(([, n]) => stillOn(n))))); } catch { /* full */ }
        }, 1000);
    };
    // A song a radio names without its cover (a stream's title, most feeds): the cover found by its artist and
    // title (library.findPublicCover: Deezer, then Apple), once per song (Lucas, 22 Nov.: « l'artwork, la pochette
    // du morceau qui est joué si c'est possible »).
    const coverOf = new Map(); // « artist|title » -> https address or ''
    async function withCover(got) {
        if (!got || got.cover || !got.artist || !got.title || typeof findCover !== 'function') return got;
        const key = (got.artist + '|' + got.title).toLowerCase();
        if (!coverOf.has(key)) {
            let url = '';
            try { url = String((await findCover({ title: got.title, artist: got.artist })) || ''); } catch { url = ''; }
            coverOf.set(key, /^https:\/\//i.test(url) ? url : '');
            if (coverOf.size > 400) coverOf.delete(coverOf.keys().next().value);
        }
        return coverOf.get(key) ? { ...got, cover: coverOf.get(key) } : got;
    }
    async function readOne(st) {
        const got = await withCover(await reader.readNow(st));
        const was = now.get(st.id) || null;
        if (got) now.set(st.id, { ...got, at: Date.now() }); else now.delete(st.id);
        keep();
        return !(got ? same(got, was) : !was);
    }
    // The station playing: asked at the end of its song (or every 30 s), its new title painted in the player's
    // bar (the player reads the track again from host-common.js at each painting).
    let watchTimer = 0;
    let watching = '';
    let reading = false; // a reading under way: one chain of askings at a time
    async function watchTick() {
        watchTimer = 0;
        const id = playing();
        if (!id) { watching = ''; return; }
        const st = byId(id);
        if (!st || st.retired) return;
        watching = id;
        reading = true;
        let moved = false;
        try { moved = await readOne(st); } catch { moved = false; } finally { reading = false; }
        if (moved) {
            const p = getPlayer();
            try { if (p && typeof p.paintBar === 'function') p.paintBar(true); } catch { /* no bar */ }
            changed('now');
        }
        if (playing() === id && !watchTimer) watchTimer = setTimeout(watchTick, nextAskIn(now.get(st.id)));
    }
    /** Called when the player's state changes: a radio started, or none plays any more. */
    function notePlaying() {
        const id = playing();
        if (id === watching && (watchTimer || reading || !id)) return;
        if (watchTimer) { clearTimeout(watchTimer); watchTimer = 0; }
        watching = id;
        if (id) watchTick();
    }
    // The page open: the stations' now, each once a minute at most, a few at a time, each one painted as it comes.
    // `only`: the ids of the stations on screen (Lucas, 22 Nov.: some ninety radios, each reading opening a stream:
    // not all of them each minute). Nothing asked while the app is behind (a phone in a pocket).
    const readAt = new Map();
    let allBusy = false;
    let paintSoon = 0;
    const nowMoved = () => { if (!paintSoon) paintSoon = setTimeout(() => { paintSoon = 0; changed('now'); }, 120); };
    async function refreshAll(only = null) {
        if (typeof document !== 'undefined' && document.hidden) return;
        if (allBusy) return;
        const wanted = only ? new Set(only) : null;
        const t0 = Date.now();
        const list = all().filter((st) => (!wanted || wanted.has(st.id)) && t0 - (readAt.get(st.id) || 0) >= 60000);
        if (!list.length) return;
        allBusy = true;
        for (const st of list) readAt.set(st.id, t0);
        let i = 0;
        const worker = async () => { while (i < list.length) { const st = list[i++]; try { if (await readOne(st)) nowMoved(); } catch { /* next */ } } };
        try { await Promise.all(Array.from({ length: 3 }, worker)); } finally { allBusy = false; }
    }

    function track(id) {
        const st = byId(String(id || ''));
        if (!st) return null;
        const n = nowOf(st.id);
        return stationTrack(st, { liveWord: t('live.live'), goneWord: t('live.gone'), now: n && artMode === 'station' ? { ...n, cover: '' } : n, songArt: artMode === 'song', hls: useHls, relay: way.relay, feed: fed });
    }
    // FIP by HLS and the local relay: Windows and the iPhone (live-radios.js liveWay).
    const way = liveWay(platform);
    const useHls = way.hls;
    const fed = feedWay(platform);
    /** The player's `kaona-stream:radio:<id>`: its HLS address, or its Icecast stream when the playlist does not answer. */
    async function resolveStream(placeholder) {
        const st = byId(String(placeholder || '').slice(HLS_PREFIX.length));
        if (!st || st.retired) throw new Error(t('live.gone'));
        const url = useHls ? hlsUrl(st) : '';
        if (url) {
            const ctl = typeof AbortController === 'function' ? new AbortController() : null;
            const timer = ctl ? setTimeout(() => ctl.abort(), 6000) : null;
            try {
                const r = await fetch(url, { signal: ctl ? ctl.signal : undefined, cache: 'no-store' });
                if (r.ok && /#EXTM3U/.test(await r.text())) return { url, hls: true };
            } catch { /* the Icecast stream below */ } finally { if (timer) clearTimeout(timer); }
        }
        return { url: st.url, hls: false, ...(fed ? { feed: feedUrls(st, way.relay) } : {}) };
    }
    function play(st) {
        const player = getPlayer();
        if (!player) return;
        if (st.retired) { toast(goneLine(st), 6000); return; }
        player.playTracks([PREFIX + st.id], 0, 'live:' + st.id, st.name);
        setTimeout(notePlaying, 300);
    }

    // ----- His stations, and what he changed of the others -------------------------------------------------
    async function add(raw) {
        await ready;
        const st = customStation(raw);
        if (!st) throw new Error(t('live.badUrl'));
        if (!custom.some((s) => s.id === st.id) && custom.length >= CUSTOM_MAX) throw new Error(t('live.tooMany'));
        custom = [...custom.filter((s) => s.id !== st.id), st];
        await saveCustom();
        changed();
        return st;
    }
    /** Changes a station: his own (any field, its id kept), or one of the list (name, place, kind, picture). */
    async function update(id, fields) {
        await ready;
        const mine = custom.find((s) => s.id === id);
        if (mine) {
            const st = customStation({ ...mine, ...fields, id });
            if (!st) throw new Error(t('live.badUrl'));
            custom = custom.map((s) => (s.id === id ? st : s));
            await saveCustom();
        } else {
            const src = STATIONS.find((s) => s.id === id);
            if (!src) return null;
            const e = { ...(edits[id] || {}) };
            for (const k of ['name', 'where', 'tag']) if (fields[k] != null) e[k] = String(fields[k]);
            if (fields.art !== undefined) { if (stationArt(fields.art)) e.art = fields.art; else delete e.art; }
            // What equals the radio's own is not kept as a change.
            if (e.name === src.name) delete e.name;
            if (e.where === src.where) delete e.where;
            if (e.tag === src.tag) delete e.tag;
            edits = { ...edits };
            if (Object.keys(e).length) edits[id] = e; else delete edits[id];
            await db.settings.set(EDITS_KEY, edits);
        }
        changed();
        return byId(id);
    }
    async function reset(id) {
        await ready;
        if (!edits[id]) return;
        edits = { ...edits };
        delete edits[id];
        await db.settings.set(EDITS_KEY, edits);
        changed();
    }
    async function remove(id) {
        await ready;
        custom = custom.filter((s) => s.id !== id);
        await saveCustom();
        changed();
    }
    async function setOrder(ids) {
        await ready;
        order = (Array.isArray(ids) ? ids : []).filter((x) => typeof x === 'string').slice(0, 200);
        await db.settings.set(ORDER_KEY, order);
        changed();
    }
    async function setArtMode(mode) {
        artMode = mode === 'station' ? 'station' : 'song';
        await db.settings.set(ART_KEY, artMode);
        const p = getPlayer();
        try { if (p && typeof p.paintBar === 'function') p.paintBar(true); } catch { /* no bar */ }
        paintArtBtn();
        changed('now');
    }
    /** The picture of a station on screen: what it plays (its cover) when he chose so and the radio gives one. */
    const coverNow = (st) => { const n = nowOf(st.id); return artMode === 'song' && n && n.cover ? n.cover : stationCover(st); };
    async function hide(id) {
        await ready;
        const list = [...new Set([...((await db.settings.get(HIDDEN_KEY, [])) || []), 'radio:' + id])].slice(-500);
        await db.settings.set(HIDDEN_KEY, list);
        await refreshHidden();
        changed();
    }

    const playing = () => {
        const p = getPlayer();
        let id = '';
        try { const st = p && typeof p.state === 'function' ? p.state() || {} : {}; id = typeof st.track === 'string' ? st.track : ''; } catch { id = ''; }
        return typeof id === 'string' && id.startsWith(PREFIX) ? id : '';
    };
    // A station's stream (the equalizer relays it as it comes: audio-output.js, liveVia).
    // (A station heard through the local relay is one too: live-radios.js adFreeUrl.)
    const isStream = (url) => !!url && base().some((s) => s.url === url || (platform && platform.liveBase && adFreeUrl(s, platform.liveBase) === url));
    return {
        ready, all, byId, track, play, add, update, reset, remove, setOrder, hide, playing, isStream, nowOf, notePlaying, refreshAll, resolveStream,
        setArtMode, coverNow, get artMode() { return artMode; },
        refreshHidden: async () => { await refreshHidden(); changed(); },
        is: (id) => String(id || '').startsWith(PREFIX),
        onChange: (f) => { listeners.add(f); return () => listeners.delete(f); },
    };
}

/** What a station plays, in one line (« Spa · Anna Erhard »), or ''. */
export function nowLine(n) {
    return n && n.title ? [n.title, n.artist].filter(Boolean).join(' · ') : '';
}

// ----- The window to add or change a station (light glass, as « Modifier la playlist ») -----------------------
export function openRadioEditor({ radios, station = null, toast = () => {} }) {
    document.querySelectorAll('.pl-edit-wrap').forEach((el) => el._close && el._close());
    const editing = !!station;
    const mine = !station || !!station.custom;
    const prev = document.activeElement;
    let art; // undefined: unchanged; '': the radio's own logo; a data: address: the one chosen
    // A new station: its initials as he types its name, until he picks a logo.
    const shown = () => (art === undefined && station ? stationCover(station) : art || stationCover({ ...(station || { name: nameIn.value.trim() || '?', colors: ['#334155', '#0f172a'] }), art: '' }));
    const pic = h('span', { class: 'pl-edit__art' });
    const ownBtn = h('button', { type: 'button', class: 'pl-edit__link', onclick: () => { art = ''; paintArt(); } }, t('live.logoOwn'));
    const paintArt = () => {
        pic.replaceChildren(h('img', { class: 'pl-edit__img', src: shown(), alt: '' }));
        ownBtn.hidden = !(art ? true : art === undefined && station && station.art);
    };
    const choose = async () => { const src = await pickPlaylistArt(); if (src) { art = src; paintArt(); } };
    const field = (label, input) => h('label', { class: 'pl-edit__field' }, h('span', { class: 'pl-edit__label' }, label), input);
    const nameIn = h('input', { type: 'text', class: 'pl-edit__input', maxlength: '80', value: station ? station.name : '', placeholder: t('live.addName'), 'aria-label': t('live.name') });
    const urlIn = h('input', { type: 'url', class: 'pl-edit__input', value: station ? station.url : '', placeholder: 'https://…', 'aria-label': t('live.addUrl'), disabled: !mine });
    const whereIn = h('input', { type: 'text', class: 'pl-edit__input', maxlength: '60', value: station ? station.where || '' : '', placeholder: t('live.wherePh'), 'aria-label': t('live.where') });
    const tagIn = h('input', { type: 'text', class: 'pl-edit__input', maxlength: '60', value: station ? station.tag || '' : '', placeholder: t('live.tagPh'), 'aria-label': t('live.tag') });
    if (!station) nameIn.addEventListener('input', () => { if (!art) paintArt(); });
    let busy = false;
    const save = async (e) => {
        if (e) e.preventDefault();
        if (busy) return;
        busy = true;
        try {
            const fields = { name: nameIn.value, where: whereIn.value, tag: tagIn.value, ...(mine ? { url: urlIn.value } : {}), ...(art !== undefined ? { art } : {}) };
            const st = editing ? await radios.update(station.id, fields) : await radios.add(fields);
            toast(t(editing ? 'live.saved' : 'live.added', { name: (st && st.name) || nameIn.value }));
            close();
        } catch (err) { toast(err.message || String(err)); } finally { busy = false; }
    };
    const extra = !editing ? null
        : mine ? h('button', { type: 'button', class: 'pl-edit__delete', onclick: async () => { await radios.remove(station.id); toast(t('live.removed', { name: station.name })); close(); } }, t('live.delete'))
            : station.edited ? h('button', { type: 'button', class: 'pl-edit__delete', onclick: async () => { await radios.reset(station.id); toast(t('live.resetDone', { name: station.name })); close(); } }, t('live.reset'))
                : null;
    const card = h('form', { class: 'pl-edit live-edit', role: 'dialog', 'aria-modal': 'true', 'aria-label': editing ? t('live.editTitle') : t('live.addOne'), onsubmit: save },
        h('div', { class: 'pl-edit__head' }, editing ? t('live.editTitle') : t('live.addOne')),
        h('div', { class: 'pl-edit__body' },
            h('div', { class: 'pl-edit__side' },
                h('button', { type: 'button', class: 'pl-edit__pick', title: t('live.logoPick'), onclick: choose }, pic, h('span', { class: 'pl-edit__pickhint' }, t('live.logoPick'))),
                ownBtn),
            h('div', { class: 'pl-edit__fields' },
                field(t('live.name'), nameIn),
                field(t('live.addUrl'), urlIn),
                h('div', { class: 'live-edit__two' }, field(t('live.where'), whereIn), field(t('live.tag'), tagIn)))),
        h('div', { class: 'pl-edit__acts' },
            extra,
            h('button', { type: 'button', class: 'btn pl-edit__btn', onclick: () => close() }, t('common.cancel')),
            h('button', { type: 'submit', class: 'btn pl-edit__btn pl-edit__btn--ok' }, editing ? t('live.save') : t('live.add'))));
    const wrap = h('div', { class: 'pl-edit-wrap', onmousedown: (e) => { if (e.target === wrap) close(); } }, card);
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    function close() {
        document.removeEventListener('keydown', onKey, true);
        wrap.classList.remove('is-on');
        setTimeout(() => wrap.remove(), 180);
        if (prev && prev.focus) { try { prev.focus(); } catch { /* gone */ } }
    }
    wrap._close = close;
    paintArt();
    document.body.append(wrap);
    document.addEventListener('keydown', onKey, true);
    // A phone: no keyboard over a station opened to be changed (only a new one starts typing).
    const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    requestAnimationFrame(() => { wrap.classList.add('is-on'); if (!(editing && touch)) nameIn.focus(); });
    return close;
}

const LINE = {
    play: '<path d="M8 5.5v13l10.5-6.5z"/>',
    edit: '<path d="M4.5 19.5l.9-3.6L15.8 5.5a1.9 1.9 0 0 1 2.7 2.7L8.1 18.6z"/><path d="M14 7.3l2.7 2.7"/>',
    hide: '<path d="M3 3l18 18"/><path d="M10.6 6.2A9.9 9.9 0 0 1 12 6c5 0 8.5 4.5 9.5 6a17 17 0 0 1-2.6 3.2M6.6 7.6A16.6 16.6 0 0 0 2.5 12c1 1.5 4.5 6 9.5 6a9.6 9.6 0 0 0 4.1-.9"/><path d="M9.9 10a3 3 0 0 0 4.1 4.1"/>',
    reset: '<path d="M4 12a8 8 0 1 0 2.3-5.6"/><path d="M4 4v4h4"/>',
    heart: '<path d="M12 19.5s-7-4.3-7-9.5a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.2-7 9.5-7 9.5z"/>',
    plus: '<path d="M12 5.5v13M5.5 12h13"/>',
    trash: '<path d="M4.5 6.5h15"/><path d="M9.5 6.5V4.5h5v2"/><path d="M6.5 6.5l.8 12a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9l.8-12"/>',
};
const lineSvg = (name) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${LINE[name] || ''}</svg>`;

/** A right click on a station (its tile, its line in the side bar): its menu at the pointer. */
export function openRadioMenu({ radios, station, at = null, toast = () => {} }) {
    if (!station) return;
    const n = radios.nowOf(station.id);
    openActionSheet({
        cover: stationCover(station), title: station.name, sub: nowLine(n) || [station.tag, station.where].filter(Boolean).join(' · '),
        className: 'asheet--plmenu', at,
        items: [
            { iconHtml: lineSvg('play'), label: t('live.listen'), onclick: () => radios.play(station) },
            // The song it plays now, kept (radio-keep.js): liked, or into « Entendu à la radio ».
            n && n.title && n.artist && radioKeep() && { iconHtml: lineSvg('heart'), label: radioKeep().isLiked(PREFIX + station.id) ? t('radioKeep.unlikeIt') : t('radioKeep.likeIt'), sub: nowLine(n), onclick: () => radioKeep().like(PREFIX + station.id, n) },
            n && n.title && n.artist && radioKeep() && { iconHtml: lineSvg('plus'), label: t('radioKeep.heardTitle'), sub: t('radioKeep.addSub'), onclick: () => radioKeep().addHeard(PREFIX + station.id, n) },
            { iconHtml: lineSvg('edit'), label: t('live.edit'), onclick: () => openRadioEditor({ radios, station, toast }) },
            station.edited && !station.custom && { iconHtml: lineSvg('reset'), label: t('live.reset'), onclick: async () => { await radios.reset(station.id); toast(t('live.resetDone', { name: station.name })); } },
            !station.custom && { iconHtml: lineSvg('hide'), label: t('live.hide'), onclick: async () => { await radios.hide(station.id); toast(t('app.sidebar.hidden', { title: station.name }), 3500); } },
            station.custom && { iconHtml: lineSvg('trash'), label: t('live.delete'), danger: true, onclick: async () => { await radios.remove(station.id); toast(t('live.removed', { name: station.name })); } },
        ].filter(Boolean),
    });
}

/** `first`: what a phone shows above the stations (a promise of an element or null). */
export async function viewLive({ radios, toast = () => {}, first = null }) {
    await radios.ready;
    const top = await Promise.resolve(first).catch(() => null);
    const grid = h('div', { class: 'live__groups' });
    const plus = h('button', { type: 'button', class: 'live__plus', title: t('live.addOne'), 'aria-label': t('live.addOne'), onclick: () => openRadioEditor({ radios, toast }) }, icon('plus', { size: 16 }) || '+');

    function tile(st) {
        const on = radios.playing() === PREFIX + st.id;
        const now = radios.nowOf(st.id);
        const n = nowLine(now);
        const logo = stationCover(st);
        const song = now && now.cover ? now.cover : '';
        const songFirst = !!song && radios.artMode === 'song';
        const pic = (src, cls) => {
            const img = h('img', { class: cls, src, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', draggable: 'false' });
            img.addEventListener('error', () => { if (src !== logo) img.src = logo; else img.remove(); }, { once: true });
            return img;
        };
        // What it plays now, on a computer and a phone alike (Lucas, 21 Nov.: « le logo de la radio, mais également
        // l'artwork et le titre qui est joué »): the picture he chose large, the other one in its corner.
        const art = h('span', { class: 'live__pics' }, pic(songFirst ? song : logo, 'live__art'), song ? pic(songFirst ? logo : song, 'live__badge') : null);
        const b = h('button', {
            type: 'button', class: 'live__tile' + (on ? ' is-on' : ''), title: t('live.playIt', { name: st.name }),
            onclick: () => { radios.play(st); setTimeout(paint, 400); },
            oncontextmenu: (e) => {
                e.preventDefault();
                // A finger held: live-touch.js opens the menu as a sheet (Android sends this event too).
                if (e.pointerType === 'touch' || (e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents)) return;
                openRadioMenu({ radios, station: st, at: { x: e.clientX, y: e.clientY }, toast });
            },
        },
        art,
        h('span', { class: 'live__txt' },
            // Its style beside its name (Lucas, 22 Nov.: « une petite indication avant de lancer la lecture »).
            h('b', null, h('span', { class: 'live__name' }, st.name), st.tag ? h('span', { class: 'live__genre' }, st.tag) : null),
            n ? h('small', { class: 'live__now', title: n }, n) : h('small', null, st.where || (st.tag ? '' : t('live.mine')))),
        on ? h('span', { class: 'live__on' }, icon('playing', { size: 14 }) || '●', ' ', t('live.live')) : null);
        b.dataset.id = st.id;
        // Its song now, kept from the tile (shown on hover): ♥ and « + Entendu à la radio ».
        const heard = radios.nowOf(st.id);
        const keep = radioKeep();
        const keepBtns = heard && heard.title && heard.artist && keep ? h('span', { class: 'rk-tile' },
            h('button', { type: 'button', class: 'rk-tile__btn' + (keep.isLiked(PREFIX + st.id) ? ' is-on' : ''), title: t('radioKeep.likeIt'), 'aria-label': t('radioKeep.likeIt'), onclick: (e) => { e.stopPropagation(); const on = keep.like(PREFIX + st.id, heard); e.currentTarget.classList.toggle('is-on', on); } }),
            h('button', { type: 'button', class: 'rk-tile__btn', title: t('radioKeep.addIt'), 'aria-label': t('radioKeep.addIt'), onclick: (e) => { e.stopPropagation(); keep.addHeard(PREFIX + st.id, heard); } })) : null;
        // Thin line icons, as the menu's.
        if (keepBtns) { keepBtns.children[0].innerHTML = lineSvg('heart'); keepBtns.children[1].innerHTML = lineSvg('plus'); }
        const wrap = h('div', { class: 'live__wrap' }, b, keepBtns);
        // A touch screen: held, its menu; slid to the left, Modifier and Masquer (Supprimer for one of his).
        attachRadioTouch(wrap, b, {
            onHold: () => openRadioMenu({ radios, station: st, toast }),
            actions: [
                { label: t('live.edit'), iconHtml: lineSvg('edit'), onclick: () => openRadioEditor({ radios, station: st, toast }) },
                st.custom
                    ? { label: t('live.delete'), iconHtml: lineSvg('trash'), danger: true, onclick: async () => { await radios.remove(st.id); toast(t('live.removed', { name: st.name })); } }
                    : { label: t('live.hide'), iconHtml: lineSvg('hide'), danger: true, onclick: async () => { await radios.hide(st.id); toast(t('app.sidebar.hidden', { title: st.name }), 3500); } },
            ],
        });
        return wrap;
    }
    // A part per kind of music (live-radios.js groupStations), as the folders of the bar.
    function paint() {
        clear(grid);
        for (const g of groupStations(radios.all())) {
            grid.append(h('section', { class: 'live__group' },
                h('h2', { class: 'live__gtitle' }, g.name, h('small', null, String(g.stations.length))),
                h('div', { class: 'live__grid' }, ...g.stations.map(tile))));
        }
    }
    paint();
    // The pictures: the song's cover or the radio's logo, here and in the player (Lucas, 21 Nov.).
    const artBtn = (mode, label) => h('button', { type: 'button', class: 'live__seg' + (radios.artMode === mode ? ' is-on' : ''), 'aria-pressed': String(radios.artMode === mode), onclick: async () => { await radios.setArtMode(mode); for (const b of seg.children) { const on = b.dataset.mode === radios.artMode; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); } } }, label);
    const seg = h('div', { class: 'live__segs', role: 'group', 'aria-label': t('live.artLabel') }, artBtn('song', t('live.artSong')), artBtn('station', t('live.artStation')));
    seg.children[0].dataset.mode = 'song';
    seg.children[1].dataset.mode = 'station';
    // A phone (Lucas, 22 Nov.: « fusionner le bouton plus et la pilule morceau radio … avec un petit bouton
    // paramètres en haut à droite de la page radio »): one round button opens both as a sheet; live.css shows it
    // instead of the « + » and the switch under 860 px.
    const gearHtml = (name) => { const i = icon(name, { size: 18 }); return i ? i.innerHTML : ''; };
    const gear = h('button', {
        type: 'button', class: 'live__gear', title: t('common.settings'), 'aria-label': t('common.settings'),
        onclick: () => openActionSheet({
            cover: null, title: t('live.title'), className: 'asheet--plmenu',
            items: [
                { iconHtml: gearHtml('plus'), label: t('live.addOne'), onclick: () => openRadioEditor({ radios, toast }) },
                ...[['song', t('live.artSong')], ['station', t('live.artStation')]].map(([mode, label]) => ({
                    iconHtml: gearHtml(mode === 'song' ? 'playing' : 'radio'), label, sub: t('live.artLabel'),
                    active: radios.artMode === mode, trailing: radios.artMode === mode ? icon('check', { size: 14 }) : '',
                    onclick: async () => { await radios.setArtMode(mode); for (const b of seg.children) { const on = b.dataset.mode === radios.artMode; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); } },
                })),
            ],
        }),
    }, icon('settings', { size: 19 }) || '⚙');
    const page = h('div', { class: 'page page--live' },
        h('div', { class: 'page__head' }, h('div', { class: 'live__head' }, h('h1', { class: 'page__title' }, t('live.title')), plus), h('div', { class: 'page__actions' }, h('span', { class: 'live__seglabel' }, t('live.artLabel')), seg, gear)),
        h('p', { class: 'muted live__intro' }, t('live.intro')),
        top,
        grid);
    // Painted again when a station changes or says what it plays, while the page is on screen.
    const off = radios.onChange(() => { if (!page.isConnected) { off(); clearInterval(tick); return; } paint(); });
    // Only the tiles on screen are asked (some ninety stations).
    const onScreen = () => [...grid.querySelectorAll('.live__tile[data-id]')].filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight && r.width > 0; }).map((el) => el.dataset.id);
    setTimeout(() => radios.refreshAll(onScreen()), 300);
    let scrollTimer = 0;
    const onScroll = () => { clearTimeout(scrollTimer); scrollTimer = setTimeout(() => { if (page.isConnected) radios.refreshAll(onScreen()); }, 800); };
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    const tick = setInterval(() => { if (!page.isConnected) { off(); clearInterval(tick); window.removeEventListener('scroll', onScroll, { capture: true }); return; } radios.refreshAll(onScreen()); }, 30000);
    return page;
}
