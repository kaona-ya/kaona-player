// Historique (#/recent, #/history): the songs played, day by day, the newest
// first (history.js merges the sources). Récents became this page (Lucas,
// 13 Nov.: « classé par jour, comme ce que propose Last.fm »): one place for
// what was played, the same route for the account panel, the phone's library
// and the links. Each row is a song's row (views.js trackRows): its cover,
// title, artist, album and the time it was played; a tap (a double click
// with a mouse) plays it and what was played before it that day. Older days
// come as the page scrolls; a listen counted meanwhile goes on top.

import { h } from './dom.js';
import { t } from './i18n.js';
import { trackRows } from './views.js';
import { lbUserName } from './recommend.js';
import { createHistoryFeed, deviceSource, accountSource, listenBrainzSource, groupByDay, dayTitle, listenTime, dayKey } from './history.js';
import { hiddenKey, loadHiddenListens, isHiddenListen, hideListens } from './history-hidden.js';
import './history.css';

// The page drawn again (a change of the library, a back) shows what was loaded at once.
const KEEP_MS = 5 * 60 * 1000;
let kept = null; // { sig, at, feed }
// The ListenBrainz name linked to the account, asked once in a while.
const LINK_MS = 10 * 60 * 1000;
let linked = null; // { at, user }

export async function listenBrainzUser({ db, kaona, off }) {
    const typed = lbUserName(await db.settings.get('discover:lb', '').catch(() => ''));
    if (typed || off || !kaona || !kaona.isSignedIn() || typeof kaona.scrobbleStatus !== 'function') return typed;
    if (linked && Date.now() - linked.at < LINK_MS) return linked.user;
    let user = '';
    try {
        const st = await kaona.scrobbleStatus();
        user = st && st.listenbrainz && st.listenbrainz.linked ? lbUserName(st.listenbrainz.user) : '';
    } catch { /* offline, an older kaona-api */ }
    linked = { at: Date.now(), user };
    return user;
}

// A song of the log this session has not loaded: asked for by its id, four at a time.
function resolver(library) {
    return async (rows) => {
        const out = rows.map((r) => library.getTrackSync(r.trackId));
        const missing = out.map((tr, i) => (tr ? -1 : i)).filter((i) => i >= 0).slice(0, 60);
        let k = 0;
        await Promise.all(Array.from({ length: 4 }, async () => {
            while (k < missing.length) {
                const i = missing[k++];
                try { await library.playerTrack(rows[i].trackId); out[i] = library.getTrackSync(rows[i].trackId); } catch { /* gone */ }
            }
        }));
        return out;
    };
}

// What a row plays: this device's song; for a name another player scrobbled,
// his own copy when he has one, else its ghost (the fallback finds it).
function rowTrack(e, library) {
    if (e.row) return e.row;
    let tr = e.track || null;
    if (!tr && e.title) {
        const probe = { id: library.namedId({ title: e.title, artist: e.artist }), title: e.title, artist: e.artist, durationMs: 0 };
        const own = (library.findAlternativesSync(probe) || []).find((r) => r.track && r.track.source !== 'youtube' && r.track.service !== 'spotify' && r.track.service !== 'soundcloud');
        tr = own ? own.track : library.namedTrack({ title: e.title, artist: e.artist, album: e.album, cover: e.cover, mbid: e.mbid, durationMs: e.durationMs });
    }
    if (!tr) return null;
    e.row = { ...tr, cover: tr.cover || e.cover || '', album: tr.album || e.album || '', playedAt: e.at };
    return e.row;
}

// A page is given at once: what takes longer than this comes in it once read.
const FIRST_MS = 160;
// An online source silent this long is left out of the page (said on its note), the others show.
const SOURCE_MS = 7000;
const timed = (source) => ({ ...source, page: (before) => {
    let timer = 0;
    return Promise.race([source.page(before), new Promise((r, no) => { timer = setTimeout(() => no(new Error('timeout')), SOURCE_MS); })]).finally(() => clearTimeout(timer));
} });

/** The feed of what was played: this device's, the account's, ListenBrainz's; the one of a moment ago if it still holds. */
async function openFeed({ library, db, kaona, platform }) {
    const off = !!library.offlineNow;
    const user = await listenBrainzUser({ db, kaona, off });
    const sig = `device|${off ? '' : user}|${!off && kaona && kaona.isSignedIn() ? 'account' : ''}`;
    // A listen logged since (the page was elsewhere): drawn afresh.
    const latest = kept ? (await db.playLog.recent(1).catch(() => []))[0] : null;
    if (!kept || kept.sig !== sig || Date.now() - kept.at > KEEP_MS || (latest && latest.startedAt > kept.mark)) {
        const fetchImpl = (platform && platform.fetchImpl) || fetch.bind(window);
        const sources = [deviceSource({ db, resolve: resolver(library) })];
        // L'« Historique Kaona » du compte : les autres appareils et les imports (history-import.js).
        if (!off && kaona && kaona.isSignedIn() && typeof kaona.historyPage === 'function') sources.push(timed(accountSource({ kaona })));
        if (user && !off) sources.push(timed(listenBrainzSource({ user, fetchImpl })));
        kept = { sig, at: Date.now(), mark: Date.now(), feed: createHistoryFeed({ sources }) };
    }
    await loadHiddenListens(db);
    return { feed: kept.feed, user, off };
}

export async function viewHistory({ library, player, toast, db, kaona, platform }) {
    let feed = null;
    const title = t('history.title');

    const play = (tr, i, view) => {
        if (!player) return;
        const seen = new Set();
        const ids = [];
        for (const x of view.slice(i)) {
            if (x.unavailable || x.access === 'blocked' || seen.has(x.id)) continue;
            seen.add(x.id);
            ids.push(x.id);
        }
        player.playTracks(ids, 0, 'recent', title);
    };

    const days = h('div', { class: 'hist-days' });
    const sections = []; // { day, start, rows, el, list }
    function listOf(sec) {
        return trackRows({ tracks: sec.rows, ctx: { key: 'recent', title }, library, player, toast, covers: true, head: false, timeOf: (x) => listenTime(x.playedAt), onPlay: play,
            // Suppr: the listens selected leave the history (history-hidden.js), on every device.
            onDelete: async (rows) => {
                await hideListens(db, rows.map((x) => hiddenKey(x.playedAt, x.title)));
                sec.rows = sec.rows.filter((x) => !rows.includes(x));
                if (sec.rows.length) paint(sec); else { sec.el.remove(); sections.splice(sections.indexOf(sec), 1); }
                toast(t('history.removed', { n: rows.length }));
            } });
    }
    function paint(sec) {
        const list = listOf(sec);
        sec.head.lastChild.textContent = t('history.count', { n: sec.rows.length });
        if (sec.list) sec.list.replaceWith(list); else sec.el.append(list);
        sec.list = list;
    }
    function section(group, { top = false } = {}) {
        const head = h('div', { class: 'hist-day__head' }, h('h2', { class: 'section__title' }, dayTitle(group.start)), h('span', { class: 'hist-day__n' }));
        const sec = { day: group.day, start: group.start, rows: [], head, el: h('section', { class: 'hist-day' }, head), list: null };
        if (top) { sections.unshift(sec); days.prepend(sec.el); } else { sections.push(sec); days.append(sec.el); }
        return sec;
    }
    function add(entries) {
        for (const g of groupByDay(entries)) {
            const rows = g.entries.filter((e) => !isHiddenListen(e.at, e.title || (e.track && e.track.title))).map((e) => rowTrack(e, library)).filter(Boolean);
            if (!rows.length) continue;
            const last = sections[sections.length - 1];
            const sec = last && last.day === g.day ? last : section(g);
            sec.rows.push(...rows);
            paint(sec);
        }
    }

    const sourcesLine = h('p', { class: 'muted hist-src' });
    const hint = h('p', { class: 'muted hist-hint', hidden: true }, t('history.lbHint'));
    const note = h('p', { class: 'muted hist-note' });
    const foot = h('div', { class: 'hist-foot' });
    const pageEl = h('div', { class: 'page page--history' },
        h('div', { class: 'page__head' }, h('h1', { class: 'page__title' }, title)),
        sourcesLine,
        hint,
        note, days, foot);

    let loading = false;
    let seen = false; // on the page once: a page left for good stops listening
    function paintFoot() {
        foot.replaceChildren();
        if (!feed) { foot.textContent = t('history.loading'); return; }
        const fails = feed.errors();
        note.textContent = fails.length ? t('history.failed', { source: fails.map((f) => f.label).join(', ') }) : '';
        if (loading) { foot.textContent = t('history.loading'); return; }
        if (feed.done) {
            if (!sections.length) foot.append(h('div', { class: 'empty' }, h('strong', null, t('views.recent.empty')), t('views.recent.emptySub')));
            else foot.textContent = t('history.end');
            return;
        }
        foot.append(h('button', { type: 'button', class: 'btn', onclick: () => more() }, t('history.more')));
    }
    const nearEnd = () => foot.isConnected && foot.getBoundingClientRect().top < (window.innerHeight || 800) + 900;
    async function more() {
        if (loading || !feed || feed.done) return;
        loading = true;
        paintFoot();
        try {
            // A batch with nothing new (one source far ahead of the other): the next one, a few times.
            for (let i = 0; i < 4 && !feed.done; i++) {
                const r = await feed.next();
                add(r.entries);
                if (r.entries.length) break;
            }
        } finally {
            loading = false;
            paintFoot();
        }
        if (!feed.done && nearEnd()) setTimeout(more, 0);
    }

    // What was loaded already, then the first page if there was none; the page itself never waits for the network.
    const first = openFeed({ library, db, kaona, platform }).then(async (o) => {
        feed = o.feed;
        sourcesLine.textContent = t('history.from', { list: feed.sources().map((s) => s.label).join(' · ') });
        hint.hidden = !!(o.user || o.off);
        add(feed.shown);
        if (!feed.shown.length) await more();
        else paintFoot();
    });
    first.catch((e) => { console.warn('[history]', e); foot.textContent = t('activity.failed'); });
    paintFoot();
    await Promise.race([first, new Promise((r) => { setTimeout(r, FIRST_MS); })]);
    if (typeof IntersectionObserver === 'function') {
        const io = new IntersectionObserver((list) => {
            if (!pageEl.isConnected && seen) { io.disconnect(); return; }
            if (list.some((x) => x.isIntersecting)) more();
        }, { rootMargin: '900px 0px' });
        io.observe(foot);
    }

    // A listen counted while the page shows: on top of today.
    const offListen = library.onChange((what, data) => {
        if (pageEl.isConnected) seen = true;
        else { if (seen) offListen(); return; }
        if (what !== 'listen' || !data || !data.trackId || !feed) return;
        (async () => {
            let tr = library.getTrackSync(data.trackId);
            if (!tr) { try { await library.playerTrack(data.trackId); tr = library.getTrackSync(data.trackId); } catch { return; } }
            if (!tr) return;
            const e = { source: 'device', at: Number(data.startedAt) || Date.now(), trackId: data.trackId, track: tr, title: tr.title || '', artist: tr.artist || '', album: tr.album || '', cover: tr.cover || '' };
            feed.prepend(e);
            if (kept && kept.feed === feed) kept.mark = Date.now();
            const row = rowTrack(e, library);
            const top = sections[0];
            const sec = top && top.day === dayKey(e.at) ? top : section({ day: dayKey(e.at), start: new Date(new Date(e.at).toDateString()).getTime() }, { top: true });
            sec.rows.unshift(row);
            paint(sec);
            paintFoot();
        })().catch(() => {});
    });
    return pageEl;
}
