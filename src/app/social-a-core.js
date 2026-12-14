// Lot 4 « Social A » (Lucas, 22 Nov.), the part without a screen, read by the Node checks (scripts/check-lot4.mjs):
//   - the song a heart given by his own gesture names (library.js toggleLike → kaona-api writes his friends'
//     « a liké » from it): title, artist, album, a cover only when it is a public picture (share-card.js);
//   - the compatibility with someone (GET /v1/compat/…) cleaned, and asked three at a time, once a session;
//   - the Hub's activity (GET /v1/feed/activity): its items checked, its pages joined, the reactions;
//   - « Tes amis écoutent aussi » (GET /v1/artist-friends): a partial answer joined with the one after it.
// No DOM, no CSS: compat.js, activity-feed.js and artist-friends.js draw them.

import { trackCard } from './share-card.js';

/** The reactions an item may get (kaona-api, as the messages'). */
export const REACTIONS = ['❤️', '🔥', '😮', '😂', '👍'];
export const FEED_KINDS = ['like', 'playlist', 'film', 'review'];
/** TMDB's small posters (the server gives a path). */
export const POSTER_BASE = 'https://image.tmdb.org/t/p/w154';

const str = (v, max = 300) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, max) : '');
const https = (v) => (typeof v === 'string' && /^https:\/\/[^\s"'<>]+$/i.test(v) && v.length <= 1000 ? v : '');
const count = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; };
/** A percentage 0..100, else null (nothing to compare). */
export function pct(v) {
    if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

// ----- the like's snapshot ----------------------------------------------------------------------------------

/**
 * What a heart given or taken by his own gesture tells the account of the song: { title, artist?, album?, cover? }
 * as a shared card names it (share-card.js trackCard: a cover of his own servers, a local file's, never leaves the
 * device). Null when the song has no title. Never throws: a like goes on whatever this says.
 */
export function likeSnapshot(track) {
    let card = null;
    try { card = trackCard(track); } catch { card = null; }
    if (!card || !card.title) return null;
    const out = { title: card.title };
    if (card.artist) out.artist = card.artist;
    if (card.album) out.album = card.album;
    if (card.cover) out.cover = card.cover;
    return out;
}

// ----- compatibility ----------------------------------------------------------------------------------------

/** Who is compared: a Kaona member { kind: 'kaona', handle } or a Last.fm friend { kind: 'lastfm', name }. */
export function compatKey(who) {
    if (!who) return '';
    if (who.kind === 'lastfm') { const n = str(who.name, 64).toLowerCase(); return n ? 'lastfm:' + n : ''; }
    const h = str(who.handle, 64).replace(/^@/, '').toLowerCase();
    return h ? 'kaona:' + h : '';
}

/**
 * An answer of GET /v1/compat/:handle or /v1/compat/lastfm/:name in one shape, nothing taken on trust:
 *   { score, artists: { score, shared: [name], mine, theirs, hidden }, films: { score, shared: [film], hidden } | null }
 * `films` null: nothing of films at all (a Last.fm friend). A part the other one does not show is `hidden`.
 */
export function cleanCompat(r) {
    if (!r || typeof r !== 'object') return null;
    const hidden = Array.isArray(r.hidden) ? r.hidden.filter((x) => typeof x === 'string') : [];
    const a = r.artists && typeof r.artists === 'object' ? r.artists : null;
    const f = r.films && typeof r.films === 'object' ? r.films : null;
    const names = new Set();
    const shared = [];
    for (const x of a && Array.isArray(a.shared) ? a.shared : []) {
        const name = str(typeof x === 'object' && x ? x.name : x, 200);
        if (!name || names.has(name.toLowerCase())) continue;
        names.add(name.toLowerCase());
        shared.push(name);
        if (shared.length >= 24) break;
    }
    const films = [];
    const ids = new Set();
    for (const x of f && Array.isArray(f.shared) ? f.shared : []) {
        if (!x || typeof x !== 'object') continue;
        const id = /^\d{1,10}$/.test(String(x.tmdbId)) ? Number(x.tmdbId) : 0;
        const title = str(x.title, 200);
        if (!title || (id && ids.has(id))) continue;
        if (id) ids.add(id);
        films.push({ tmdbId: id, title, year: count(x.year) || null, posterPath: typeof x.posterPath === 'string' && /^\/[\w.-]{1,200}$/.test(x.posterPath) ? x.posterPath : '' });
        if (films.length >= 24) break;
    }
    const noFilms = r.films == null && !hidden.includes('films');
    return {
        score: pct(r.score),
        artists: { score: a ? pct(a.score) : null, shared, mine: count(a && a.mine), theirs: count(a && a.theirs), hidden: hidden.includes('stats') },
        films: noFilms ? null : { score: f ? pct(f.score) : null, shared: films, hidden: hidden.includes('films') },
    };
}

/** The pill is shown for a percentage worth saying: something in common (1 % and more). */
export const showsCompat = (c) => !!c && Number.isInteger(c.score) && c.score >= 1;

/** A status that will say the same next time (unknown, blocked, himself, no Last.fm): not asked again this session. */
const lasting = (e) => [400, 403, 404, 409].includes(Number(e && e.status));

/**
 * Asks the compatibilities `limit` at a time (the Hub's cards, Lucas: three at a time), each person once for the
 * session: `get(who)` → a Promise of cleanCompat's answer, null when there is none. A failure that may pass (no
 * network, the server busy) is asked again the next time; `first`: before the ones waiting (a profile opened).
 */
export function createCompatAsker({ ask, limit = 3 }) {
    const memo = new Map(); // key -> Promise
    const known = new Map(); // key -> answer (null: none), once resolved
    const waiting = [];
    let busy = 0;
    function pump() {
        while (busy < limit && waiting.length) {
            const job = waiting.shift();
            busy++;
            Promise.resolve()
                .then(() => ask(job.who))
                .then((r) => { const c = cleanCompat(r); known.set(job.key, c); job.done(c); },
                    (e) => { if (lasting(e)) known.set(job.key, null); else memo.delete(job.key); job.done(null); })
                .finally(() => { busy--; pump(); });
        }
    }
    function get(who, { first = false } = {}) {
        const key = compatKey(who);
        if (!key) return Promise.resolve(null);
        if (memo.has(key)) {
            // Waiting behind the Hub's cards while his profile is open: moved to the front.
            if (first) { const i = waiting.findIndex((j) => j.key === key); if (i > 0) waiting.unshift(...waiting.splice(i, 1)); }
            return memo.get(key);
        }
        const p = new Promise((done) => { const job = { key, who, done }; if (first) waiting.unshift(job); else waiting.push(job); });
        memo.set(key, p);
        pump();
        return p;
    }
    return {
        get,
        /** The answer already known (undefined: not yet). */
        peek: (who) => known.get(compatKey(who)),
        clear() { memo.clear(); known.clear(); waiting.length = 0; },
        get busy() { return busy; },
        get waiting() { return waiting.length; },
    };
}

// ----- the Hub's activity -----------------------------------------------------------------------------------

/** A person of the feed: { handle, name, avatar, following: 'accepted'|'pending'|null, followsYou }. */
export function feedPerson(w) {
    if (!w || typeof w !== 'object') return null;
    const handle = str(w.handle, 64).replace(/^@/, '');
    if (!handle) return null;
    const avatar = typeof w.avatar === 'string' && (/^https:\/\//i.test(w.avatar) || /^data:image\//i.test(w.avatar)) ? w.avatar : '';
    return { handle, name: str(w.name, 80) || handle, avatar, following: w.following === 'accepted' || w.following === 'pending' ? w.following : null, followsYou: !!w.followsYou };
}

/** The reactions to show: the known ones, once each, in the picker's order. */
export function cleanReactions(list) {
    const by = new Map();
    for (const r of Array.isArray(list) ? list : []) {
        if (!r || !REACTIONS.includes(r.emoji)) continue;
        const n = count(r.n) || (r.mine ? 1 : 0);
        if (!n) continue;
        const cur = by.get(r.emoji);
        by.set(r.emoji, { emoji: r.emoji, n: cur ? cur.n + n : n, mine: !!(r.mine || (cur && cur.mine)) });
    }
    return REACTIONS.filter((e) => by.has(e)).map((e) => by.get(e));
}

/** What a click on `emoji` sends: '' when it is his reaction already (taken back), else the emoji. */
export function reactionToSend(reactions, emoji) {
    const mine = (Array.isArray(reactions) ? reactions : []).find((r) => r && r.mine);
    return mine && mine.emoji === emoji ? '' : emoji;
}

/** The reactions as they will be once his is `emoji` ('' : none): shown at once, the server's answer after. */
export function withMyReaction(reactions, emoji) {
    const list = cleanReactions(reactions).map((r) => ({ ...r }));
    const mine = list.find((r) => r.mine);
    if (mine) { mine.n -= 1; mine.mine = false; }
    if (emoji && REACTIONS.includes(emoji)) {
        const r = list.find((x) => x.emoji === emoji);
        if (r) { r.n += 1; r.mine = true; } else list.push({ emoji, n: 1, mine: true });
    }
    return cleanReactions(list.filter((r) => r.n > 0));
}

const filmData = (d) => ({
    tmdbId: /^\d{1,10}$/.test(String(d.tmdbId)) ? Number(d.tmdbId) : 0,
    title: str(d.title, 200),
    year: count(d.year) || null,
    rating: Math.max(0, Math.min(5, Math.round((Number(d.rating) || 0) * 2) / 2)),
    liked: !!d.liked,
    rewatch: !!d.rewatch,
    origin: d.origin === 'letterboxd' ? 'letterboxd' : 'kaona',
    posterPath: typeof d.posterPath === 'string' && /^\/[\w.-]{1,200}$/.test(d.posterPath) ? d.posterPath : '',
});

/** One item of GET /v1/feed/activity, checked: null when it cannot be shown (an unknown kind, no name). */
export function feedItem(x) {
    if (!x || typeof x !== 'object' || x.id == null || x.id === '' || !FEED_KINDS.includes(x.kind)) return null;
    const who = feedPerson(x.who);
    const d = x.data && typeof x.data === 'object' ? x.data : {};
    if (!who || !str(d.title)) return null;
    let data;
    if (x.kind === 'like') data = { title: str(d.title, 200), artist: str(d.artist, 200), album: str(d.album, 200), cover: https(d.cover) };
    else if (x.kind === 'playlist') data = { title: str(d.title, 200), count: count(d.count), covers: (Array.isArray(d.covers) ? d.covers : []).map(https).filter(Boolean).slice(0, 4) };
    else data = { ...filmData(d), ...(x.kind === 'review' ? { text: str(d.text, 600) } : {}) };
    return { id: x.id, kind: x.kind, at: Number(x.at) || 0, who, data, reactions: cleanReactions(x.reactions) };
}

/** What plays now for someone (the feed's `now`): { who, track: { title, artist, album, cover }, at, live }. */
export function nowEntry(x) {
    if (!x || typeof x !== 'object') return null;
    const who = feedPerson(x.who);
    const tr = x.track && typeof x.track === 'object' ? x.track : {};
    if (!who || !str(tr.title)) return null;
    return { who, track: { title: str(tr.title, 200), artist: str(tr.artist, 200), album: str(tr.album, 200), cover: https(tr.cover) }, at: Number(x.at) || 0, live: !!x.live };
}

/** A page of the feed: its items and its « en ce moment » checked; `next` given back as it came (« at:id »). */
export function feedPage(r) {
    const items = (r && Array.isArray(r.items) ? r.items : []).map(feedItem).filter(Boolean);
    const seen = new Set();
    const now = [];
    for (const x of r && Array.isArray(r.now) ? r.now : []) {
        const n = nowEntry(x);
        if (!n || seen.has(n.who.handle.toLowerCase())) continue;
        seen.add(n.who.handle.toLowerCase());
        now.push(n);
    }
    now.sort((a, b) => (b.live ? 1 : 0) - (a.live ? 1 : 0));
    const next = r && r.next !== undefined && r.next !== null && r.next !== '' && r.next !== false ? String(r.next) : null;
    return { items, now: now.slice(0, 12), next };
}

/** The pages joined: each item once (by id), in the order the server gave them. */
export function joinFeed(have, more) {
    const seen = new Set((have || []).map((x) => String(x.id)));
    const out = (have || []).slice();
    for (const x of Array.isArray(more) ? more : []) {
        if (!x || seen.has(String(x.id))) continue;
        seen.add(String(x.id));
        out.push(x);
    }
    return out;
}

/** A rating in stars, as the profile's: ★★★½. */
export function starsOf(r) {
    const v = Math.max(0, Math.min(5, Number(r) || 0));
    if (!v) return '';
    return '★'.repeat(Math.floor(v)) + (v % 1 ? '½' : '');
}

/** A film's name with its year: « Paris, Texas (1984) ». */
export const filmName = (d) => (d && d.title ? d.title + (d.year ? ` (${d.year})` : '') : '');

// ----- « Tes amis écoutent aussi » --------------------------------------------------------------------------

/** One friend of GET /v1/artist-friends, checked: { kind, key, handle, name, label, image, plays, track } or null. */
export function artistFriend(x) {
    if (!x || typeof x !== 'object') return null;
    const track = x.track && typeof x.track === 'object' && str(x.track.title) ? { title: str(x.track.title, 200), plays: count(x.track.plays) } : null;
    const plays = count(x.plays);
    if (!plays) return null;
    if (x.kind === 'kaona') {
        const handle = str(x.handle, 64).replace(/^@/, '');
        if (!handle) return null;
        const avatar = typeof x.avatar === 'string' && (/^https:\/\//i.test(x.avatar) || /^data:image\//i.test(x.avatar)) ? x.avatar : '';
        return { kind: 'kaona', key: 'kaona:' + handle.toLowerCase(), handle, name: str(x.name, 80) || handle, label: str(x.name, 80) || handle, image: avatar, lastfm: str(x.lastfm, 64), plays, track };
    }
    if (x.kind === 'lastfm') {
        const name = str(x.name, 64);
        if (!name) return null;
        return { kind: 'lastfm', key: 'lastfm:' + name.toLowerCase(), handle: '', name, label: str(x.realname, 80) || name, image: https(x.image), lastfm: name, plays, track };
    }
    return null;
}

/**
 * A first answer (partial: some friends not read yet) and the one asked a little later, joined: each friend once
 * (the later word wins; a Last.fm friend who is a Kaona member too, once, as the member), the most plays first,
 * twelve at most.
 */
export function joinArtistFriends(...answers) {
    const by = new Map();
    for (const list of answers) for (const f of (Array.isArray(list) ? list : []).map((x) => (x && x.key ? x : artistFriend(x))).filter(Boolean)) by.set(f.key, f);
    const members = new Set([...by.values()].filter((f) => f.kind === 'kaona' && f.lastfm).map((f) => f.lastfm.toLowerCase()));
    return [...by.values()]
        .filter((f) => !(f.kind === 'lastfm' && members.has(f.name.toLowerCase())))
        .sort((a, b) => b.plays - a.plays || a.label.localeCompare(b.label))
        .slice(0, 12);
}
