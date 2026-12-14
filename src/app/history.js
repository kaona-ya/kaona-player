// Historique (Lucas, 13 Nov.: « un journal d'écoute … une sorte de scrobble
// history : que je puisse retrouver les recently played tracks … classé par
// jour, comme ce que propose Last.fm »): the songs he played, the newest
// first, day by day. Two sources, one listen shown once:
//   - this device's play log (src/db, play_log): what the listen rule counted
//     here (src/listens/listen-rule.js), with the song itself, playable at once.
//     Once the account's listens come down into it (account-history.js, branch
//     kaona-player), it holds every device's plays by itself;
//   - ListenBrainz's public listens (its official API, /1/user/<name>/listens)
//     of the name in `discover:lb`, or of the one linked to the account: what
//     his other players scrobbled there too.
// kaona-api scrobbles a listen with the second it started, so the copies of
// one listen meet within a few seconds: it is kept once, the device's copy
// first, the other lending it a cover or an album.
//
// Pure, but for the sources' readers (their db, client or fetch are given):
//   mergeListens(entries)           one entry per listen, the newest first
//   groupByDay(entries)             [{ day, start, entries }]
//   dayTitle(start, now)            « Aujourd'hui », « Hier », « Jeudi 12 novembre »
//   createHistoryFeed({ sources })  the merged history, a page at a time
//   deviceSource, listenBrainzSource
//
// An entry: { source, at (ms), title, artist, album, cover, mbid, url,
// trackId, track } (trackId and track for this device's own listens).

import { fold, cleanTitle } from './match.js';
import { t, dateLocale } from './i18n.js';

/// Two copies this close are one listen, whatever their names (a SoundCloud
/// title is cleaned before it is scrobbled, a service may correct a spelling).
export const SAME_START_MS = 3000;
/// Two copies of the same song this close are one listen too.
export const TOLERANCE_MS = 120000;
const RANK = { device: 0, account: 1, lastfm: 2, listenbrainz: 3 };
const rank = (e) => (e.source in RANK ? RANK[e.source] : 3);
const text = (v) => (typeof v === 'string' ? v.trim() : '');

export const titleKey = (title) => fold(cleanTitle(title));

export function sameListen(a, b, tolerance = TOLERANCE_MS) {
    const dt = Math.abs(a.at - b.at);
    if (dt <= SAME_START_MS) return true;
    if (dt > tolerance) return false;
    const ta = titleKey(a.title);
    if (!ta || ta !== titleKey(b.title)) return false;
    const aa = fold(a.artist);
    const ab = fold(b.artist);
    return !aa || !ab || aa === ab || aa.includes(ab) || ab.includes(aa);
}

/// One entry per listen, the newest first. Copies from different sources
/// melt into the best one (this device's, then a service's),
/// never two of the same source (a song played twice is two listens).
/// Each kept entry lists its `sources` and the `members` it was made of.
export function mergeListens(entries, { tolerance = TOLERANCE_MS } = {}) {
    const list = (entries || []).filter((e) => e && Number.isFinite(e.at) && e.at > 0 && (e.title || e.track));
    list.sort((a, b) => (rank(a) - rank(b)) || (b.at - a.at));
    const slot = Math.max(tolerance, SAME_START_MS);
    const buckets = new Map();
    const out = [];
    for (const e of list) {
        const k = Math.floor(e.at / slot);
        let best = null;
        for (const b of [k - 1, k, k + 1]) {
            for (const x of buckets.get(b) || []) {
                if (x.sources.includes(e.source) || !sameListen(x, e, tolerance)) continue;
                if (!best || Math.abs(x.at - e.at) < Math.abs(best.at - e.at)) best = x;
            }
        }
        if (best) {
            best.sources.push(e.source);
            best.members.push(e);
            for (const f of ['album', 'cover', 'mbid', 'url']) if (!best[f] && e[f]) best[f] = e[f];
            continue;
        }
        const m = { ...e, sources: [e.source], members: [e] };
        out.push(m);
        if (!buckets.has(k)) buckets.set(k, []);
        buckets.get(k).push(m);
    }
    return out.sort((a, b) => b.at - a.at);
}

// ----- Days ------------------------------------------------------------------

const startOfDay = (ts) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
const pad = (n) => String(n).padStart(2, '0');
/// The day of a time, on this device's clock: 'YYYY-MM-DD'.
export function dayKey(ts) {
    const d = new Date(ts);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/// The entries (newest first) by day: [{ day, start, entries }], in their order.
export function groupByDay(entries) {
    const out = [];
    for (const e of entries || []) {
        const day = dayKey(e.at);
        const last = out[out.length - 1];
        if (last && last.day === day) last.entries.push(e);
        else out.push({ day, start: startOfDay(e.at), entries: [e] });
    }
    return out;
}

/// A day's heading: « Aujourd'hui », « Hier », then « Jeudi 12 novembre »
/// (with its year when it is not this one's).
export function dayTitle(start, now = Date.now()) {
    const today = startOfDay(now);
    const d = new Date(today);
    d.setDate(d.getDate() - 1);
    if (start >= today) return t('history.today');
    if (start >= d.getTime()) return t('history.yesterday');
    const day = new Date(start);
    const opts = { weekday: 'long', day: 'numeric', month: 'long' };
    if (day.getFullYear() !== new Date(now).getFullYear()) opts.year = 'numeric';
    const s = day.toLocaleDateString(dateLocale(), opts);
    return s.charAt(0).toUpperCase() + s.slice(1);
}

/// The time of a listen: « 14:32 ».
export const listenTime = (ts) => new Date(ts).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' });

// ----- The sources -----------------------------------------------------------
// Each one: { name, label, page(before) → { items, more, oldest } }: its
// entries older than `before` (ms; 0: from now), the newest first; `oldest`
// how far back that page went (a row left out still counts).

/// This device's play log. `resolve(rows)` gives each row's song (null when
/// this device no longer knows it: the row is left out).
export function deviceSource({ db, resolve, limit = 200 }) {
    return {
        name: 'device',
        label: t('history.thisDevice'),
        async page(before) {
            const rows = await playLogBefore(db, before, limit);
            const tracks = rows.length ? await resolve(rows) : [];
            const items = [];
            rows.forEach((r, i) => {
                const tr = tracks[i];
                if (!tr) return;
                items.push({ source: 'device', at: Number(r.startedAt), trackId: r.trackId, track: tr, title: tr.title || '', artist: tr.artist || '', album: tr.album || '', cover: tr.cover || '' });
            });
            return { items, more: rows.length >= limit, oldest: rows.length ? Number(rows[rows.length - 1].startedAt) : undefined };
        },
    };
}

async function playLogBefore(db, before, limit) {
    const until = before > 0 ? before : Number.MAX_SAFE_INTEGER;
    if (typeof db.playLog.before === 'function') return db.playLog.before(until, limit);
    // A db without `before`: the latest ones, cut here.
    return (await db.playLog.recent(5000)).filter((r) => r.startedAt < until).slice(0, limit);
}

export const LISTENBRAINZ_API = 'https://api.listenbrainz.org/1';
const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/// A listen as ListenBrainz gives it; its cover from the Cover Art Archive
/// when ListenBrainz matched the release (as its own pages show it).
export function fromListenBrainz(l) {
    const m = (l && l.track_metadata) || {};
    const map = m.mbid_mapping || {};
    const info = m.additional_info || {};
    const at = Number(l && l.listened_at) * 1000;
    const title = text(m.track_name);
    if (!Number.isFinite(at) || at <= 0 || !title) return null;
    const release = String(map.caa_release_mbid || '');
    const caa = String(map.caa_id || '');
    const cover = MBID.test(release) && /^\d{1,20}$/.test(caa) ? `https://coverartarchive.org/release/${release}/${caa}-250.jpg` : '';
    const mbid = String(map.recording_mbid || info.recording_mbid || '');
    return { source: 'listenbrainz', at, title, artist: text(m.artist_name), album: text(m.release_name), cover, mbid: MBID.test(mbid) ? mbid : '', durationMs: Number(info.duration_ms) || 0 };
}

/// The public listens of a ListenBrainz name (no token: they are public).
export function listenBrainzSource({ user, fetchImpl, count = 100 }) {
    return {
        name: 'listenbrainz',
        label: `ListenBrainz (@${user})`,
        async page(before) {
            const q = `count=${count}` + (before > 0 ? `&max_ts=${Math.floor(before / 1000)}` : '');
            const r = await fetchImpl(`${LISTENBRAINZ_API}/user/${encodeURIComponent(user)}/listens?${q}`, { headers: { Accept: 'application/json' } });
            if (!r.ok) throw Object.assign(new Error(`ListenBrainz : HTTP ${r.status}`), { status: r.status });
            const d = await r.json();
            const listens = (d && d.payload && Array.isArray(d.payload.listens)) ? d.payload.listens : [];
            const items = listens.map(fromListenBrainz).filter(Boolean);
            return { items, more: listens.length >= count };
        },
    };
}

/// L'« Historique Kaona » du compte (kaona-api /v1/me/history) : les écoutes de
/// tous les appareils et celles des imports (Spotify, ListenBrainz, Last.fm…),
/// déjà fondues entre elles. Un kaona-api d'avant cette route (404) : rien, sans
/// erreur affichée.
///
/// Les pages suivent le `cursor` du serveur (« début:id », kaona-api#7) : il reprend
/// exactement où la page d'avant s'est arrêtée, même entre deux écoutes du même
/// instant. Le fil (createHistoryFeed) ne connaît qu'un instant et ne prend que
/// ce qui est plus ancien que ce qu'il a déjà : la source garde donc pour la page
/// suivante les écoutes du dernier instant lu, et ne rend que des instants complets.
/// Un kaona-api sans `cursor` : `before`, comme avant.
export function accountSource({ kaona, limit = 200, maxReads = 20 }) {
    let missing = false;
    let cursor = null; // où le serveur reprend ; null : au début, ou un serveur sans cursor
    let held = []; // les écoutes du dernier instant lu, pas encore rendues
    const toItem = (l) => ({ source: 'account', at: Number(l.at), title: text(l.title), artist: text(l.artist), album: text(l.album), durationMs: Number(l.durationMs) || 0 });
    return {
        name: 'account',
        label: t('historyImport.title'),
        async page(before) {
            if (missing) return { items: [], more: false };
            let acc = held;
            held = [];
            for (let reads = 0; reads < maxReads; reads++) {
                let r;
                try { r = await kaona.historyPage(cursor ? { cursor, limit } : { before, limit }); } catch (e) {
                    if (e && [404, 405, 501].includes(e.status)) { missing = true; return { items: acc, more: false }; }
                    held = acc; // rendues au prochain essai
                    throw e;
                }
                const rows = r && Array.isArray(r.listens) ? r.listens : [];
                const items = rows.filter((l) => l && l.title && Number(l.at) > 0).map(toItem);
                const next = r && typeof r.cursor === 'string' && r.cursor ? r.cursor : null;
                if (!next || next === cursor || !rows.length) {
                    // Le bout de l'historique, ou un serveur sans cursor (la page s'arrête où `before` la coupe).
                    const old = !r || !('cursor' in r);
                    cursor = null;
                    return { items: acc.concat(items), more: old && rows.length >= limit && r.next != null, oldest: rows.length ? Number(rows[rows.length - 1].at) : undefined };
                }
                cursor = next;
                acc = acc.concat(items);
                // Le dernier instant de la page peut continuer sur la suivante : gardé pour elle.
                const lastAt = Number(rows[rows.length - 1].at);
                const ready = acc.filter((e) => e.at !== lastAt);
                const rest = acc.filter((e) => e.at === lastAt);
                if (ready.length) { held = rest; return { items: ready, more: true }; }
                acc = rest; // une page d'un seul instant : la suivante
            }
            return { items: acc, more: false };
        },
    };
}

// ----- The feed --------------------------------------------------------------

/// The sources merged, a page at a time, the newest first. An entry goes out
/// once every source still reading has gone back past it (by the tolerance),
/// so its copies are all there to melt into it: nothing is inserted above
/// what was shown, and nothing shows twice. A source that fails is left out
/// (its error kept for the page to say so).
///   next() → { entries, done }     (`entries` the next ones, `done` at the very start)
export function createHistoryFeed({ sources, tolerance = TOLERANCE_MS, batch = 60, maxPulls = 10 }) {
    const state = (sources || []).filter(Boolean).map((s) => ({ s, buf: [], oldest: Infinity, more: true, error: null }));
    const shown = [];
    let done = state.length === 0;
    let running = null;

    async function pull(x) {
        try {
            const r = (await x.s.page(Number.isFinite(x.oldest) ? x.oldest : 0)) || {};
            const items = (Array.isArray(r.items) ? r.items : []).filter((e) => e && Number.isFinite(e.at) && e.at < x.oldest);
            let low = Number.isFinite(r.oldest) ? Math.min(r.oldest, x.oldest) : x.oldest;
            for (const e of items) if (e.at < low) low = e.at;
            x.buf.push(...items);
            // No step back in time: nothing more to read there (never the same page twice).
            x.more = !!r.more && low < x.oldest;
            x.oldest = low;
        } catch (e) {
            x.error = e;
            x.more = false;
        }
    }

    function horizon() {
        const live = state.filter((x) => x.more);
        return live.length ? Math.max(...live.map((x) => x.oldest)) : -Infinity;
    }

    async function step() {
        for (let pulls = 0; ; pulls++) {
            const h = horizon();
            const merged = mergeListens(state.flatMap((x) => x.buf), { tolerance });
            const line = h === -Infinity ? -Infinity : h + tolerance;
            const safe = merged.filter((m) => m.at >= line);
            if (safe.length >= batch || h === -Infinity || pulls >= maxPulls) {
                const gone = new Set(safe.flatMap((m) => m.members));
                for (const x of state) x.buf = x.buf.filter((e) => !gone.has(e));
                shown.push(...safe);
                done = h === -Infinity && state.every((x) => !x.buf.length);
                return { entries: safe, done };
            }
            // The sources holding the line back read one page further.
            await Promise.all(state.filter((x) => x.more && x.oldest === h).map(pull));
        }
    }

    return {
        next() {
            if (done) return Promise.resolve({ entries: [], done: true });
            if (!running) running = step().finally(() => { running = null; });
            return running;
        },
        get done() { return done; },
        /// Everything shown so far, the newest first (a page drawn again shows it at once).
        get shown() { return shown; },
        /// A listen of this device just counted: on top of what was shown.
        prepend(entry) { shown.unshift({ ...entry, sources: [entry.source], members: [entry] }); },
        /// The sources that failed: [{ name, label, error }].
        errors: () => state.filter((x) => x.error).map((x) => ({ name: x.s.name, label: x.s.label, error: x.error })),
        /// The sources read: [{ name, label }].
        sources: () => state.map((x) => ({ name: x.s.name, label: x.s.label })),
    };
}
