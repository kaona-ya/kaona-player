// MusicBrainz, the open music encyclopedia, for every part of Kaona that asks
// it something: the covers of local albums (coverart.js), who made a record
// (credits.js) and the releases Lucas's artists announced (upcoming.js).
//
// Its rules (musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting): one request a
// second on average from one address, a User-Agent naming the application and
// a way to reach its makers (a page, no personal e-mail), a 503 to whoever
// asks faster. So the app has one queue for all of them: a request at a time,
// 1.1 s apart; what a person opened (an album's credits) goes before what runs
// behind (the covers, the daily look for releases); after a 503 everything
// waits a while, and the request is asked again once or twice before giving
// up. Nothing is sent but names (artist, album, title) and MusicBrainz ids.
// The same answer asked twice within minutes (a page drawn again) is the
// first one.

import { userAgent as userAgentOf } from '../config/services.js';

export const MB_API = 'https://musicbrainz.org/ws/2';
// The User-Agent MusicBrainz asks for (the configured contact page, when there is one).
export const mbClient = () => userAgentOf();
export const MB_SPACING_MS = 1100;

const RANK = { high: 0, normal: 1, low: 2 };
const MEMO_MS = 10 * 60 * 1000;
const MEMO_MAX = 200;

/// A phrase of a search query: quotes and backslashes would end it (Lucene).
export const mbPhrase = (s) => `"${String(s ?? '').replace(/[\\"]/g, ' ').replace(/\s+/g, ' ').trim()}"`;

export function createMusicBrainz({
    fetchImpl,
    spacingMs = MB_SPACING_MS,
    userAgent = mbClient(),
    timeoutMs = 20000,
    retries = 2,
    now = () => Date.now(),
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
    const doFetch = fetchImpl || ((...a) => fetch(...a));
    const queue = [];          // { url, rank, tries, resolve, reject }, by rank then in order
    const inflight = new Map(); // url -> promise, while it waits or runs
    const memo = new Map();     // url -> { at, value }
    let running = false;
    let last = -Infinity;
    let pausedUntil = 0;
    let backoff = 4000;

    function remember(url, value) {
        memo.set(url, { at: now(), value });
        if (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value);
    }

    async function fetchJson(url) {
        let timer = null;
        const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('MusicBrainz: timeout'), { timeout: true })), timeoutMs); });
        try {
            const res = await Promise.race([doFetch(url, { headers: { Accept: 'application/json', 'User-Agent': userAgent } }), timeout]);
            if (res.status === 503 || res.status === 429) {
                const after = Number(res.headers && typeof res.headers.get === 'function' ? res.headers.get('Retry-After') : 0) || 0;
                throw Object.assign(new Error(`MusicBrainz ${res.status}`), { busy: true, status: res.status, retryAfterMs: after * 1000 });
            }
            if (!res.ok) throw Object.assign(new Error(`MusicBrainz ${res.status}`), { status: res.status });
            return await res.json();
        } finally {
            clearTimeout(timer);
        }
    }

    async function pump() {
        if (running) return;
        running = true;
        try {
            while (queue.length) {
                const job = queue.shift();
                const wait = Math.max(0, last + spacingMs - now(), pausedUntil - now());
                if (wait > 0) await sleep(wait);
                last = now();
                try {
                    const value = await fetchJson(job.url);
                    backoff = 4000;
                    remember(job.url, value);
                    job.resolve(value);
                } catch (e) {
                    if (e && e.busy) {
                        // Told to slow down: everyone waits, this one is asked again.
                        pausedUntil = now() + Math.max(backoff, e.retryAfterMs || 0);
                        backoff = Math.min(backoff * 2, 60000);
                        if (job.tries < retries) { job.tries += 1; queue.unshift(job); continue; }
                    }
                    job.reject(e);
                }
            }
        } finally {
            running = false;
        }
    }

    /// GET `path` (`/release/…`) with `query`, as JSON. `priority`: 'high'
    /// (what Lucas opened), 'normal', 'low' (what runs behind).
    function get(path, query = {}, { priority = 'normal' } = {}) {
        const u = new URL(MB_API + path);
        for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
        u.searchParams.set('fmt', 'json');
        const url = u.href;
        const kept = memo.get(url);
        if (kept && now() - kept.at < MEMO_MS) return Promise.resolve(kept.value);
        if (inflight.has(url)) {
            // Asked again, sooner: the waiting one moves up.
            const job = queue.find((j) => j.url === url);
            const rank = RANK[priority] ?? 1;
            if (job && rank < job.rank) { queue.splice(queue.indexOf(job), 1); job.rank = rank; place(job); }
            return inflight.get(url);
        }
        const p = new Promise((resolve, reject) => {
            place({ url, rank: RANK[priority] ?? 1, tries: 0, resolve, reject });
            pump();
        });
        inflight.set(url, p);
        const done = () => inflight.delete(url);
        p.then(done, done);
        return p;
    }

    function place(job) {
        let i = queue.length;
        while (i > 0 && queue[i - 1].rank > job.rank) i--;
        queue.splice(i, 0, job);
    }

    return {
        get,
        /// A search (`entity`: release, release-group, recording, artist) in Lucene's syntax.
        search(entity, query, { limit = 25, offset = 0, priority = 'normal' } = {}) {
            return get(`/${entity}/`, { query, limit, offset: offset || undefined }, { priority });
        },
        /// One entity by its MBID, with `inc` (an array or a '+' list).
        lookup(entity, mbid, inc = [], { priority = 'normal' } = {}) {
            const list = Array.isArray(inc) ? inc.join('+') : String(inc || '');
            return get(`/${entity}/${encodeURIComponent(mbid)}`, { inc: list || undefined }, { priority });
        },
        /// How many requests wait (the tests, a page that says it is busy).
        get pending() { return queue.length + (running ? 1 : 0); },
    };
}

// The app's one queue: every caller of a device shares it, so their requests
// together keep to MusicBrainz's pace.
let shared = null;
export function sharedMusicBrainz({ fetchImpl } = {}) {
    if (!shared) shared = createMusicBrainz({ fetchImpl });
    return shared;
}
