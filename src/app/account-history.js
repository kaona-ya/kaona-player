// Hearts and listens back from the Kaolu Account. The app has always sent them
// (library.js setLike → PUT /v1/me/likes/track/:id, syncPending → POST
// /v1/ingest/listens) and never read them: installed again, « Titres likés »
// lost the hearts no platform keeps (the Uppwind catalogue, a file) and the
// statistics began at zero.
//
// The account keeps them under each device's own song ids
// (`sub:<row of that install>:<the server's id>`), which mean nothing on
// another install. So every device tells the account what its rows are
// (portable-keys.js rowPrefixes: `row id -> src:<account source>` or
// `uppwind`), and with that list an id of any install names its song:
//
//   sub:<row>:<song>  +  row -> src:ab12cd   =  src:ab12cd:<song>   (here: this device's id)
//   local:<hash>                              =  itself: the same file on the same machine
//
// What is not portable, said plainly: a heart or a listen of a local file
// comes back only on the machine that has that file at that path; one sent by
// an install that never described its rows (an app from before this) cannot
// be named, its listens still count in the totals.
//
// Nothing here runs against a kaona-api from before the routes (see
// docs/SYNC-KAONA-ID.md): the first question, GET /v1/me/source-rows, answers
// 404 and the rest is not asked until the app starts again.
//
//   hearts   the account's latest word for each song wins: one given on
//            another device appears here, one taken back there leaves; one
//            this device has and the account lacks (given offline) goes up,
//            with its own time. No platform is told: Jellyfin, Spotify and
//            SoundCloud keep their own hearts and are read as before.
//   listens  read by pages after a cursor kept on the device, written into
//            the log as already sent (never sent back, never scrobbled
//            again); one this device already has (same start, to the
//            millisecond) is left out. The log becomes the account's: the
//            statistics count what was played on every device.

import { createPortableKeys, keyOfDeviceId } from './portable-keys.js';

const STATE_KEY = 'account:history'; // this device: { who, after }
const PAGE = 500;
const MAX_PAGES = 400;
const NO_ROUTE = [400, 404, 405, 501];

/// A song id as the account holds it -> its name (null: a row nobody described).
export const accountName = (trackId, rows) => {
    const s = String(trackId || '');
    return s.startsWith('src:') || s.startsWith('uppwind:') ? s : keyOfDeviceId(s, rows);
};

/// What to do with the hearts. `remote`: the account's [{ trackId, liked,
/// updatedAt }]; `liked` / `unliked`: this device's [{ id, at }]; `hereOf(name)`:
/// this device's id for a name (null: not here); `nameOfHere(id)`: the name of
/// one of this device's ids (null: none).
export function planLikes({ remote = [], liked = [], unliked = [], rows = {}, hereOf, nameOfHere }) {
    const byName = new Map(); // the account's latest word for each song
    const raw = new Map(); // and for each id as sent
    for (const l of Array.isArray(remote) ? remote : []) {
        const at = Number(l && l.updatedAt) || 0;
        const word = { liked: !!(l && l.liked), at };
        const id = String((l && l.trackId) || '');
        if (!id) continue;
        if (!raw.has(id) || at > raw.get(id).at) raw.set(id, word);
        const name = accountName(id, rows);
        if (name && (!byName.has(name) || at > byName.get(name).at)) byName.set(name, word);
    }
    const mine = new Map(liked.map((l) => [l.id, l.at || 0]));
    const gone = new Map(unliked.map((l) => [l.id, l.at || 0]));
    const add = [], remove = [], send = [];
    for (const [name, l] of byName) {
        const id = hereOf(name);
        if (!id) continue;
        if (l.liked) { if (!mine.has(id) && !((gone.get(id) || 0) > l.at)) add.push({ id, at: l.at }); }
        else if (mine.has(id) && mine.get(id) < l.at) remove.push(id);
    }
    const wordFor = (id) => { const name = nameOfHere(id); return name ? byName.get(name) : raw.get(id); };
    for (const [id, at] of mine) {
        if (remove.includes(id)) continue;
        const r = wordFor(id);
        if (!r || (!r.liked && r.at < at)) send.push({ trackId: id, liked: true, at: at || 1 });
    }
    for (const [id, at] of gone) {
        const r = wordFor(id);
        if (r && r.liked && r.at < at && !mine.has(id)) send.push({ trackId: id, liked: false, at });
    }
    return { add, remove, send };
}

/// The listens of a page this device lacks, as rows of its log. `have`: the
/// start times it already has (filled as rows are taken).
export function planListens(listens, { have, rows = {}, hereOf }) {
    const out = [];
    for (const l of Array.isArray(listens) ? listens : []) {
        const startedAt = Math.round(Number(l && l.startedAt));
        const raw = String((l && l.trackId) || '');
        if (!raw || !Number.isFinite(startedAt) || startedAt <= 0 || have.has(startedAt)) continue;
        const name = accountName(raw, rows);
        have.add(startedAt);
        // This device's id when the source is here; else the name (the log's readers find the song once it is); else as sent.
        out.push({ trackId: (name && hereOf(name)) || name || raw, ctxKey: l.ctxKey || null, startedAt, msPlayed: Math.max(0, Number(l.msPlayed) || 0), durationMs: Math.max(0, Number(l.durationMs) || 0) });
    }
    return out;
}

export function createAccountHistory({ db, kaona, library, log = () => {}, pageDelayMs = 150, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    const keys = createPortableKeys(library);
    let capable = null; // false: this kaona-api has no such routes (asked again when the app starts)
    let running = null;

    // What the account says the rows are, this device's own told to it first.
    async function accountRows() {
        let account;
        try { account = await kaona.getSourceRows(); } catch (e) {
            if (e && NO_ROUTE.includes(e.status)) { capable = false; return null; }
            throw e;
        }
        if (!account || !account.rows || typeof account.rows !== 'object' || Array.isArray(account.rows)) { capable = false; return null; }
        capable = true;
        const mine = keys.rowPrefixes();
        const news = Object.fromEntries(Object.entries(mine).filter(([id, prefix]) => account.rows[id] !== prefix));
        if (Object.keys(news).length) await kaona.putSourceRows({ rows: news });
        const rows = { ...account.rows, ...mine };
        if (typeof library.setAccountRows === 'function') await library.setAccountRows(rows);
        return rows;
    }

    async function syncLikes(rows) {
        const remote = await kaona.listLikes();
        const state = await library.likeState();
        const plan = planLikes({
            remote, liked: state.liked, unliked: state.unliked, rows,
            hereOf: (name) => keys.hereOf(name, rows),
            nameOfHere: (id) => keys.keyOf(id) || (String(id).startsWith('local:') ? String(id) : null),
        });
        if (plan.add.length || plan.remove.length) await library.adoptAccountLikes({ add: plan.add, remove: plan.remove });
        for (let i = 0; i < plan.send.length; i += 200) await kaona.putLikes(plan.send.slice(i, i + 200));
        return { added: plan.add.length, removed: plan.remove.length, sent: plan.send.length };
    }

    async function pullListens(rows) {
        const me = (typeof kaona.me === 'function' && kaona.me()) || {};
        const who = String(me.id || me.email || '');
        let state = await db.settings.get(STATE_KEY, null);
        if (!state || state.who !== who) state = { who, after: 0 };
        const have = new Set(await library.playLogTimes());
        let added = 0;
        for (let page = 0; page < MAX_PAGES; page++) {
            const r = await kaona.listListens({ after: state.after, limit: PAGE });
            if (!r || !Array.isArray(r.listens)) break; // an answer of before the cursor: nothing to read with
            added += await library.adoptAccountListens(planListens(r.listens, { have, rows, hereOf: (name) => keys.hereOf(name, rows) }));
            const next = Number(r.next) || 0;
            if (next <= state.after) break;
            state = { who, after: next };
            await db.settings.set(STATE_KEY, state);
            if (!r.more) break;
            if (pageDelayMs) await wait(pageDelayMs);
        }
        return { added };
    }

    async function once() {
        if (capable === false || !kaona.isSignedIn() || typeof kaona.getSourceRows !== 'function') return { ok: false };
        const rows = await accountRows();
        if (!rows) return { ok: false };
        const likes = await syncLikes(rows);
        const listens = await pullListens(rows);
        if (likes.added || likes.removed || likes.sent || listens.added) log(`compte : ${likes.added} cœur(s) repris, ${likes.removed} retiré(s), ${likes.sent} envoyé(s), ${listens.added} écoute(s) reprise(s)`);
        return { ok: true, likes, listens };
    }

    /// At start and when the account's sources change. One run at a time.
    function sync() {
        if (!running) running = once().finally(() => { running = null; });
        return running;
    }

    return { sync, get capable() { return capable; } };
}
