// « Prochainement » (Lucas, 13 Nov.: « voir les artistes que je follow qui
// vont sortir un album prochainement … certaines release dates sont
// publiques »).
//
// Whose releases: the accounts he follows on SoundCloud, the artists he
// follows on Spotify (only once the link has the scope user-follow-read:
// kaona-api does not ask for it yet), his most played on Last.fm and
// ListenBrainz, on this device, among his liked songs (every platform's) and in
// his library: at most 240, a few of each source in turn, the followed ones
// first, but for those he took off the list (« Tes artistes », `upcoming:muted`).
//
// Their dates: MusicBrainz's release groups whose first release is ahead, or
// came out these last 30 days (once out, a release belongs to « Nouveautés »,
// releases-view.js), ten artists a search; and what Spotify's lists date after
// today, read from the daily « Nouveautés » run without a request more
// (Spotify's Web API has no endpoint for its pre-releases, the countdown
// pages, and seldom lists them among an artist's albums). Deezer's public API
// was tried (14 Nov. 2026): an artist's albums never list one before its day,
// so it is not asked.
//
// Once a day, behind (the MusicBrainz queue's low priority), kept on the
// device (`upcoming:kept`). Only names and MusicBrainz ids leave it.
//
// Fast (Lucas, 18 Nov.: « beaucoup trop long à charger »): the page draws
// what is kept at once, whatever its age; the sources of names are asked
// together (they were one after the other, 20 s each at worst); the artists
// he follows in Kaona go in the first searches; each search's answers are
// kept and shown as they come; and once the page is open its searches go
// before the rest of the MusicBrainz queue (covers, which were ahead of them).

import { fold, normalizeTitle, artistNames, isUnknownArtist } from './match.js';
import { sharedMusicBrainz, mbPhrase } from '../sources/musicbrainz.js';
import { spotifyBlocked } from '../sources/spotify.js';
import { loadFollowed, followedNames } from './artist-follow.js';

const DAY = 86400000;
export const RECENT_DAYS = 30;
/// Le calendrier des sorties (Lucas, 22 nov.) : l'année passée aussi, pour voir ce qu'il a raté.
export const CALENDAR_DAYS = 365;
export const MAX_ARTISTS = 240;
const BATCH = 10;
const STALE_MS = 20 * 3600 * 1000;
const FORCE_GAP_MS = 10 * 60 * 1000;
const KEPT = 'upcoming:kept';
const PAST = 'upcoming:past';
const FOLLOW = 'upcoming:spotifyFollow';
const MUTED = 'upcoming:muted';
const MAX_MUTED = 500;
const LB = 'https://api.listenbrainz.org/1';

// ----- Dates ----------------------------------------------------------------------

const pad = (n) => String(n).padStart(2, '0');
/// The day on this device: '2026-11-14'.
export function localDay(ts = Date.now()) {
    const d = new Date(ts);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function addDays(day, n) {
    const [y, m, d] = String(day).split('-').map(Number);
    return localDay(new Date(y, m - 1, d + n).getTime());
}
/// 'day' ('2026-11-20'), 'month' ('2026-11'), 'year' ('2026') or ''.
export function precisionOf(date) {
    const s = String(date || '');
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? 'day' : /^\d{4}-\d{2}$/.test(s) ? 'month' : /^\d{4}$/.test(s) ? 'year' : '';
}

/// 'upcoming' (after today: « Prochainement »), 'released' (out these last
/// `recent` days: « Nouveautés »), or null. A month or a year that has begun
/// may be past already: neither.
export function classify(date, today, recent = RECENT_DAYS) {
    const p = precisionOf(date);
    if (p === 'day') return date > today ? 'upcoming' : date >= addDays(today, -recent) ? 'released' : null;
    if (p === 'month') return date > today.slice(0, 7) ? 'upcoming' : null;
    if (p === 'year') return date > today.slice(0, 4) ? 'upcoming' : null;
    return null;
}
/// The order of the list: a known day before the month or the year that holds it.
export const sortKey = (date) => ({ day: date, month: `${date}-99`, year: `${date}-99-99` }[precisionOf(date)] || '9999');

export function daysUntil(date, today) {
    const [y, m, d] = String(date).split('-').map(Number);
    const [ty, tm, td] = String(today).split('-').map(Number);
    return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / DAY);
}

/// « demain », « dans 5 jours », « dans 3 semaines », « dans 2 mois » (the
/// language's own words, Intl); '' for a date of no known day.
export function countdown(date, today, locale = 'fr') {
    if (precisionOf(date) !== 'day') return '';
    const n = daysUntil(date, today);
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    if (n <= 31) return rtf.format(n, 'day');
    if (n <= 90) return rtf.format(Math.round(n / 7), 'week');
    return rtf.format(Math.round(n / 30.44), 'month');
}

/// « ven. 20 novembre », « décembre 2026 », « 2027 ».
export function dateLabel(date, locale = 'fr') {
    const p = precisionOf(date);
    const [y, m, d] = String(date).split('-').map(Number);
    if (p === 'day') return new Date(y, m - 1, d).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'long' });
    if (p === 'month') return new Date(y, m - 1, 1).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
    return String(date || '');
}
/// The heading of a date's month in the list (« novembre 2026 »), or its year.
export function monthOf(date) {
    const p = precisionOf(date);
    return p === 'year' ? String(date) : String(date).slice(0, 7);
}

// ----- Artists --------------------------------------------------------------------

/// The artists to watch: a few of each source in turn (in the order given,
/// the followed ones first), each once, an MBID kept when a source knew it.
/// `sources`: [{ source, artists: [name | { name, mbid }], first }]. A source
/// marked `first` (the artists he follows in Kaona, artist-follow.js) is taken
/// whole before the others: they are in the first searches. → [{ name, mbid, source }]
export function seedArtists(sources, max = MAX_ARTISTS) {
    const lists = (sources || []).filter((s) => s && Array.isArray(s.artists) && s.artists.length).map((s) => ({ source: s.source, first: !!s.first, items: s.artists.slice() }));
    const out = [];
    const seen = new Map();
    const take = (ls) => {
        for (const l of ls) {
            if (out.length >= max) break;
            while (l.items.length) {
                const a = l.items.shift();
                const name = String((typeof a === 'string' ? a : a && a.name) || '').trim();
                const k = fold(name);
                const mbid = (a && typeof a === 'object' && a.mbid) || '';
                if (!k || isUnknownArtist(name)) continue;
                if (seen.has(k)) { const prev = seen.get(k); if (!prev.mbid && mbid) prev.mbid = mbid; continue; }
                const item = { name, mbid, source: l.source };
                seen.set(k, item);
                out.push(item);
                break;
            }
        }
    };
    const firsts = lists.filter((l) => l.first);
    const rest = lists.filter((l) => !l.first);
    while (out.length < max && firsts.some((l) => l.items.length)) take(firsts);
    while (out.length < max && rest.some((l) => l.items.length)) take(rest);
    return out;
}

/// The artists of a list of songs, the most present first (the first name credited of each song). Pure.
export function artistsBySongs(tracks, max = MAX_ARTISTS) {
    const count = new Map();
    for (const t of tracks || []) {
        const name = t && (t.albumArtist || String(t.artist || '').split(/,|&| feat\.? | ft\.? /i)[0].trim());
        if (!name || isUnknownArtist(name)) continue;
        const k = fold(name);
        const e = count.get(k);
        if (e) e.n += 1; else count.set(k, { name, n: 1 });
    }
    return [...count.values()].sort((a, b) => b.n - a.n).slice(0, max).map((e) => e.name);
}

/// The search for a batch of artists' release groups first out from `from` on.
export function releaseGroupsQuery(batch, from, to = '*') {
    const who = batch.map((a) => (a.mbid ? `arid:${a.mbid}` : `artistname:${mbPhrase(a.name)}`)).join(' OR ');
    return `(${who}) AND firstreleasedate:[${from} TO ${to}]`;
}

// L'intervalle qu'une date couvre, en ms : un jour, un mois entier, une année entière ; null sans date lisible.
function spanOf(date) {
    const p = precisionOf(date);
    const t = (s) => Date.parse(`${s}T00:00:00Z`);
    if (p === 'day') { const a = t(date); return Number.isFinite(a) ? [a, a] : null; }
    if (p === 'month') { const [y, m] = date.split('-').map(Number); return [Date.UTC(y, m - 1, 1), Date.UTC(y, m, 0)]; }
    if (p === 'year') { const y = Number(date); return [Date.UTC(y, 0, 1), Date.UTC(y, 11, 31)]; }
    return null;
}
// L'écart entre deux intervalles (0 s'ils se touchent), en ms.
const gapOf = (a, b) => Math.max(0, Math.max(a[0], b[0]) - Math.min(a[1], b[1]));
// Deux sorties du même nom à plus de 60 jours l'une de l'autre sont deux sorties (un single, puis l'album).
const SAME_RELEASE_DAYS = 60;

const KEEP_TYPES = new Set(['album', 'ep', 'single']);
const SKIP_SECONDARY = new Set(['interview', 'audiobook', 'audio drama', 'spokenword', 'field recording']);

/// A release-group search's answers that are a batch's artists' own
/// releases: the name credited exactly (the search also finds « Justice »
/// in « Angèle & Justice », and namesakes), an MBID when the batch has one;
/// albums, EPs and singles, official.
export function parseReleaseGroups(json, batch) {
    const byName = new Map(batch.map((a) => [fold(a.name), a]));
    const byId = new Map(batch.filter((a) => a.mbid).map((a) => [a.mbid, a]));
    const out = [];
    for (const rg of (json && json['release-groups']) || []) {
        if (!rg || !rg.id || !precisionOf(rg['first-release-date'])) continue;
        const type = String(rg['primary-type'] || '').toLowerCase();
        if (!KEEP_TYPES.has(type)) continue;
        if ((rg['secondary-types'] || []).some((s) => SKIP_SECONDARY.has(String(s).toLowerCase()))) continue;
        const rels = Array.isArray(rg.releases) ? rg.releases : [];
        if (rels.length && rels.every((r) => r && r.status && r.status !== 'Official')) continue;
        const credit = Array.isArray(rg['artist-credit']) ? rg['artist-credit'] : [];
        let seed = null;
        for (const c of credit) {
            const ar = (c && c.artist) || {};
            const named = byName.get(fold(ar.name)) || byName.get(fold(c && c.name));
            const hit = (ar.id && byId.get(ar.id)) || (named && (!named.mbid || !ar.id || named.mbid === ar.id) ? named : null);
            if (hit) { seed = hit; break; }
        }
        if (!seed) continue;
        out.push({
            id: 'mb:' + rg.id,
            mbid: rg.id,
            title: rg.title || '',
            artist: credit.map((c) => String((c && (c.name || (c.artist && c.artist.name))) || '') + String((c && c.joinphrase) || '')).join('').trim() || seed.name,
            date: rg['first-release-date'],
            type,
            sources: ['musicbrainz'],
            seed: fold(seed.name),
            cover: `https://coverartarchive.org/release-group/${rg.id}/front-250`,
            url: `https://musicbrainz.org/release-group/${rg.id}`,
        });
    }
    return out;
}

/// What Spotify's lists dated after today (spotify.js upcomingJson, kept in releases:spotify).
export function spotifyUpcomingItems(list) {
    return (Array.isArray(list) ? list : []).filter((a) => a && a.id && precisionOf(a.date)).map((a) => ({
        id: 'sp:' + a.id,
        title: a.title || '',
        artist: a.artist || '',
        date: a.date,
        type: a.type === 'single' ? 'single' : 'album',
        sources: ['spotify'],
        seed: fold(String(a.artist || '').split(',')[0]),
        cover: a.cover || '',
        spotifyUrl: a.url || '',
    }));
}

/// The same release once: its first artist and its title.
export const releaseKey = (it) => `${artistNames(it && it.artist)[0] || fold(it && it.artist)}|${normalizeTitle(it && it.title)}`;
const RANK = { day: 3, month: 2, year: 1 };

/// One item per release: the most precise date (Spotify's on a tie: the day it
/// goes out there), every source and link, Spotify's picture (the Cover Art
/// Archive seldom has one before the day), MusicBrainz's « EP ».
export function mergeReleases(items) {
    const map = new Map();
    const out = [];
    for (const it of items || []) {
        if (!it || !it.title) continue;
        const k = releaseKey(it);
        const list = map.get(k) || [];
        const at = spanOf(it.date);
        // La même sortie : des dates proches (« 2027 » et « 2027-03-14 » se recouvrent ; un report de deux mois
        // aussi), ou inconnues ; sinon une autre du même nom (un single, puis l'album), gardée à part.
        const prev = list.find((x) => { const b = spanOf(x.date); return !at || !b || gapOf(at, b) <= SAME_RELEASE_DAYS * DAY; });
        if (!prev) { const fresh = { ...it, sources: [...(it.sources || [])] }; list.push(fresh); map.set(k, list); out.push(fresh); continue; }
        const spotify = (it.sources || []).includes('spotify');
        const a = RANK[precisionOf(it.date)] || 0;
        const b = RANK[precisionOf(prev.date)] || 0;
        if (a > b || (a === b && spotify && it.date !== prev.date)) prev.date = it.date;
        prev.sources = [...new Set([...prev.sources, ...(it.sources || [])])];
        if (!prev.url && it.url) prev.url = it.url;
        if (!prev.mbid && it.mbid) prev.mbid = it.mbid;
        if (it.spotifyUrl) prev.spotifyUrl = it.spotifyUrl;
        if (it.cover && (!prev.cover || spotify)) prev.cover = it.cover;
        if (it.type === 'ep') prev.type = 'ep';
    }
    return out;
}

/// Ce qu'il a écouté, en clés de sortie (releaseKey) : l'album de chaque titre joué, et le titre lui-même (un
/// single porte son nom). `tracks` : les titres de son historique. Pure.
export function heardKeys(tracks) {
    const keys = new Set();
    for (const t of tracks || []) {
        if (!t || !t.artist) continue;
        const who = artistNames(t.artist)[0] || fold(t.artist);
        if (t.album) keys.add(`${who}|${normalizeTitle(t.album)}`);
        if (t.title) keys.add(`${who}|${normalizeTitle(t.title)}`);
    }
    return keys;
}

/// Le calendrier : les mois, des plus lointains à venir aux plus anciens passés (une frise), chaque sortie
/// marquée `heard` quand il l'a écoutée (seulement les passées). Les dates à la seule année ou au seul mois
/// déjà passés n'y sont pas (on ne sait pas les placer). Pure.
export function calendarOf(items, today, heard = new Set(), days = CALENDAR_DAYS) {
    const from = addDays(today, -days);
    const months = new Map();
    for (const it of items || []) {
        const kind = classify(it.date, today, days);
        if (!kind) continue;
        if (kind === 'released' && it.date < from) continue;
        const k = monthOf(it.date);
        if (!months.has(k)) months.set(k, []);
        months.get(k).push({ ...it, past: kind === 'released', heard: kind === 'released' && heard.has(releaseKey(it)) });
    }
    return [...months.entries()]
        .sort((a, b) => b[0].localeCompare(a[0]))
        .map(([key, list]) => ({ key, items: list.sort((a, b) => sortKey(b.date).localeCompare(sortKey(a.date)) || String(a.artist).localeCompare(String(b.artist))) }));
}

/// What is announced, soonest first.
export function upcomingOf(items, today) {
    return (items || []).filter((it) => classify(it.date, today) === 'upcoming')
        .sort((a, b) => sortKey(a.date).localeCompare(sortKey(b.date)) || String(a.artist).localeCompare(String(b.artist)));
}
/// What came out these last days, latest first.
export function releasedOf(items, today) {
    return (items || []).filter((it) => classify(it.date, today) === 'released')
        .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(a.artist).localeCompare(String(b.artist)));
}

// ----- The service --------------------------------------------------------------------

const followedOnDevice = async (db) => { await loadFollowed(db); return followedNames(); };

export function createUpcoming({ db, library = null, kaona = null, fetchImpl, mb = null, now = () => Date.now(), followed = () => followedOnDevice(db), seedTimeoutMs = 10000 } = {}) {
    const brainz = mb || sharedMusicBrainz({ fetchImpl });
    const doFetch = fetchImpl || ((...a) => fetch(...a));
    const listeners = new Set();
    let running = null;
    let lastForced = 0;
    // The rank of this run's searches: 'low' behind, 'high' once the page waits for them.
    let rank = 'low';
    let asking = null; // the query of the search on its way
    const ask = (query, priority) => brainz.search('release-group', query, { limit: 100, priority });
    /// The page is open: this run's searches go first, the one waiting included
    /// (asked again at a higher rank, the queue moves it up: musicbrainz.js).
    function hurry() {
        if (rank === 'high') return;
        rank = 'high';
        if (asking) Promise.resolve().then(() => ask(asking, 'high')).catch(() => {});
    }

    const kept = () => Promise.resolve(db.settings.get(KEPT, null)).catch(() => null);
    const timed = (p, ms = 20000) => {
        let timer = null;
        return Promise.race([p, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); })]).finally(() => clearTimeout(timer));
    };
    const signedIn = () => !!(kaona && typeof kaona.isSignedIn === 'function' && kaona.isSignedIn());
    const sourceClient = (server) => (server && library && typeof library.clientOf === 'function' ? library.clientOf(server.id) : null);

    // Followed on Spotify: only with user-follow-read; refused, asked again a week later.
    async function spotifyFollowed() {
        const c = sourceClient(library && library.spotifyServer);
        if (!c || typeof c.followedArtists !== 'function') return { names: [], state: '' };
        const f = await Promise.resolve(db.settings.get(FOLLOW, null)).catch(() => null);
        if (f && now() - f.at < (f.refused ? 7 * DAY : STALE_MS)) return { names: f.names || [], state: f.refused ? 'scope' : 'ok' };
        if (spotifyBlocked('library')) return { names: (f && f.names) || [], state: f && f.refused ? 'scope' : '' };
        try {
            const list = await timed(c.followedArtists({ max: 200 }));
            const names = list.map((a) => a.name);
            await db.settings.set(FOLLOW, { at: now(), names }).catch(() => {});
            return { names, state: 'ok' };
        } catch (e) {
            if (e && (e.status === 403 || e.status === 401)) { await db.settings.set(FOLLOW, { at: now(), refused: true }).catch(() => {}); return { names: [], state: 'scope' }; }
            return { names: (f && f.names) || [], state: '' };
        }
    }

    async function listenbrainzTop() {
        let user = await Promise.resolve(db.settings.get('discover:lb', '')).catch(() => '');
        if (!user && signedIn() && typeof kaona.scrobbleStatus === 'function') {
            const st = await timed(kaona.scrobbleStatus()).catch(() => null);
            user = (st && st.listenbrainz && st.listenbrainz.user) || '';
        }
        if (!user) return [];
        const r = await timed(doFetch(`${LB}/stats/user/${encodeURIComponent(user)}/artists?range=quarter&count=50`, { headers: { Accept: 'application/json' } }));
        if (!r.ok || r.status === 204) return [];
        const d = await r.json();
        return ((d && d.payload && d.payload.artists) || []).map((a) => ({
            name: a.artist_name,
            mbid: a.artist_mbid || (Array.isArray(a.artist_mbids) && a.artist_mbids.length === 1 ? a.artist_mbids[0] : ''),
        }));
    }

    // The artists he took off the list, by name.
    const muted = async () => { const m = await Promise.resolve(db.settings.get(MUTED, null)).catch(() => null); return Array.isArray(m) ? m.filter((n) => typeof n === 'string' && n) : []; };
    /// Takes an artist off the list, or puts it back; what is shown follows at once (list()).
    async function mute(name, on = true) {
        const k = fold(name);
        const next = (await muted()).filter((n) => fold(n) !== k);
        await db.settings.set(MUTED, (on ? [String(name), ...next] : next).slice(0, MAX_MUTED));
    }
    // His liked songs, on every platform; not Spotify's where that account's content stays on its own.
    function likedSongs() {
        if (!library) return [];
        const all = (typeof library.likedEverywhereKept === 'function' && library.likedEverywhereKept()) || (typeof library.likedTracks === 'function' ? library.likedTracks() : []) || [];
        const apart = typeof library.spotifyStrictNow === 'function' && library.spotifyStrictNow();
        return apart ? all.filter((t) => t && t.service !== 'spotify') : all;
    }

    /// The artists to watch, and how many each source gave. The sources are
    /// asked together (each `seedTimeoutMs` at most), then taken in this order.
    async function seeds() {
        const sources = [];
        const counts = {};
        const add = (source, artists, first = false) => { const list = (artists || []).filter((a) => a && (typeof a === 'string' || a.name)); if (list.length) { sources.push({ source, artists: list, first }); counts[source] = list.length; } };
        const quick = (p) => timed(Promise.resolve().then(p), seedTimeoutMs);
        const sc = sourceClient(library && library.soundcloudServer);
        const [mine, scList, sp, lastfm, lb, plays] = await Promise.all([
            quick(followed).catch(() => []),
            sc && typeof sc.followings === 'function' ? quick(() => sc.followings({ limit: 200 })).catch(() => []) : [],
            spotifyFollowed().catch(() => ({ names: [], state: '' })),
            signedIn() && typeof kaona.lastfmStats === 'function'
                ? Promise.all(['3month', 'overall'].map((period) => quick(() => kaona.lastfmStats({ period })).catch(() => ({ artists: [] }))))
                : null,
            quick(listenbrainzTop).catch(() => []),
            library && typeof library.recentPlays === 'function' ? quick(() => library.recentPlays(3000)).catch(() => []) : null,
        ]);
        add('followed', mine, true);
        add('soundcloud', scList);
        add('spotify', sp.names);
        if (lastfm) {
            const [recent, ever] = lastfm;
            add('lastfm', [...((recent && recent.artists) || []), ...((ever && ever.artists) || [])].map((a) => ({ name: a.name, mbid: a.mbid || '' })));
        }
        add('listenbrainz', lb);
        if (plays) {
            add('plays', artistsBySongs((plays || []).map((p) => p && p.track)));
        }
        add('liked', artistsBySongs(likedSongs()));
        if (library && typeof library.artists === 'function') {
            add('library', library.artists().filter((a) => a && a.name && !isUnknownArtist(a.name))
                .sort((a, b) => (b.albumCount - a.albumCount) || (b.trackCount - a.trackCount)).slice(0, MAX_ARTISTS).map((a) => a.name));
        }
        // Followed: always. The others: not those he took off.
        const off = new Set((await muted()).map(fold));
        if (off.size) for (const s of sources) if (!s.first) s.artists = s.artists.filter((a) => !off.has(fold(typeof a === 'string' ? a : a.name)));
        return { artists: seedArtists(sources), counts, spotifyFollow: sp.state };
    }

    /// Asks again when the last look is a day old (`force`: « Actualiser »,
    /// ten minutes apart at least). One run at a time. `priority: 'high'`: the
    /// page waits (its searches go first, a run already going too). Each
    /// search's answers are kept and told (onChange) as they come, `at`
    /// unchanged until the end.
    function refresh({ force = false, priority = 'low' } = {}) {
        if (priority === 'high') hurry();
        if (running) return running;
        running = (async () => {
            const prev = await kept();
            if (library && library.offlineNow) return prev;
            // Kept before the artists were (`who`): looked for again.
            if (prev && prev.who && now() - prev.at < (force ? FORCE_GAP_MS : STALE_MS)) return prev;
            if (force && now() - lastForced < FORCE_GAP_MS) return prev;
            // MusicBrainz off (Réglages): nobody to ask; Spotify's dates still show (list()).
            if (!(await Promise.resolve(db.settings.get('credits:online', true)).catch(() => true))) return prev;
            if (force) lastForced = now();
            const { artists, counts, spotifyFollow } = await seeds();
            const today = localDay(now());
            const from = addDays(today, -RECENT_DAYS);
            const found = [];
            const asked = new Set();
            let complete = true;
            // What is known so far: this run's answers, and for the artists not
            // asked (yet, or this time) what was found for them before.
            const keep = async (at, done) => {
                const items = found.slice();
                for (const it of (prev && prev.items) || []) if (!asked.has(it.seed) && classify(it.date, today)) items.push(it);
                const next = { v: 1, at, items: mergeReleases(items), artists: artists.length, who: artists.map((a) => ({ n: a.name, s: a.source })), counts, spotifyFollow };
                await db.settings.set(KEPT, next).catch(() => {});
                for (const fn of listeners) { try { fn(next, { done, total: artists.length }); } catch { /* a page gone */ } }
                return next;
            };
            for (let i = 0; i < artists.length; i += BATCH) {
                const batch = artists.slice(i, i + BATCH);
                try {
                    asking = releaseGroupsQuery(batch, from);
                    const r = await ask(asking, rank);
                    for (const it of parseReleaseGroups(r, batch)) if (classify(it.date, today)) found.push(it);
                    for (const a of batch) asked.add(fold(a.name));
                } catch {
                    complete = false;
                    break;
                } finally {
                    asking = null;
                }
                // Shown as it comes, the last look's date kept until the end.
                if (i + BATCH < artists.length) await keep((prev && prev.at) || 0, i + batch.length);
            }
            // Stopped half-way (MusicBrainz busy, offline): asked again in an hour.
            return keep(complete ? now() : now() - STALE_MS + 3600000, asked.size);
        })().finally(() => { running = null; rank = 'low'; asking = null; });
        return running;
    }

    /// What to show today: { at, today, upcoming, released, artists, counts, spotifyFollow }.
    async function list() {
        const k = await kept();
        const sp = await Promise.resolve(db.settings.get('releases:spotify', null)).catch(() => null);
        const today = localDay(now());
        const gone = await muted();
        const off = new Set(gone.map(fold));
        const who = ((k && k.who) || []).filter((a) => a.s === 'followed' || !off.has(fold(a.n)));
        const kept1 = new Set(who.filter((a) => a.s === 'followed').map((a) => fold(a.n)));
        const items = mergeReleases([...((k && k.items) || []), ...spotifyUpcomingItems(sp && sp.upcoming)]).filter((it) => !off.has(it.seed) || kept1.has(it.seed));
        return {
            who, muted: gone,
            at: (k && k.at) || 0, today,
            upcoming: upcomingOf(items, today), released: releasedOf(items, today),
            artists: (k && k.artists) || 0, counts: (k && k.counts) || {}, spotifyFollow: (k && k.spotifyFollow) || '',
        };
    }

    /// One artist added by hand: asked at once, its releases put with the rest.
    async function look(name) {
        const batch = [{ name: String(name), mbid: '' }];
        const today = localDay(now());
        const r = await ask(releaseGroupsQuery(batch, addDays(today, -RECENT_DAYS)), 'high');
        const found = parseReleaseGroups(r, batch).filter((it) => classify(it.date, today));
        const k = (await kept()) || { v: 1, at: 0, items: [], artists: 0, counts: {}, spotifyFollow: '' };
        const who = [{ n: batch[0].name, s: 'followed' }, ...(k.who || []).filter((a) => fold(a.n) !== fold(name))];
        await db.settings.set(KEPT, { ...k, items: mergeReleases([...found, ...(k.items || [])]), who: k.who ? who : undefined, artists: Math.max(k.artists || 0, who.length) });
        return found.length;
    }

    /// L'année passée des mêmes artistes, pour le calendrier seulement : gardée à part (`upcoming:past`), lue au
    /// plus une fois par semaine quand le calendrier s'ouvre, en priorité basse, trois pages de 100 par lot au plus
    /// (un lot d'artistes prolifiques en a souvent plus que 100 sur un an). « Prochainement » n'en dépend pas.
    let pastRun = null;
    function refreshPast({ force = false } = {}) {
        if (pastRun) return pastRun;
        pastRun = (async () => {
            const prev = await Promise.resolve(db.settings.get(PAST, null)).catch(() => null);
            if (library && library.offlineNow) return prev;
            if (prev && now() - prev.at < (force ? FORCE_GAP_MS : 7 * DAY)) return prev;
            if (!(await Promise.resolve(db.settings.get('credits:online', true)).catch(() => true))) return prev;
            const { artists } = await seeds();
            const today = localDay(now());
            // Jusqu'à aujourd'hui : le recouvrement avec « Prochainement » est fusionné, et rien ne tombe entre deux.
            const to = today;
            const from = addDays(today, -CALENDAR_DAYS);
            const found = [];
            const done = new Set();
            let complete = true;
            for (let i = 0; i < artists.length; i += BATCH) {
                const batch = artists.slice(i, i + BATCH);
                const q = releaseGroupsQuery(batch, from, to);
                try {
                    let whole = true;
                    for (let offset = 0, page = 0; ; page++, offset += 100) {
                        const r = await brainz.search('release-group', q, { limit: 100, offset, priority: 'low' });
                        found.push(...parseReleaseGroups(r, batch));
                        if (offset + 100 >= (Number(r && r.count) || 0)) break;
                        if (page === 2) { whole = false; break; }
                    }
                    if (whole) for (const a of batch) done.add(fold(a.name)); else complete = false;
                } catch {
                    complete = false;
                    break;
                }
            }
            // Ce qui était connu d'un artiste pas relu cette fois reste.
            for (const it of (prev && prev.items) || []) if (!done.has(it.seed)) found.push(it);
            // Coupé (MusicBrainz occupé, un lot de plus de 300) : redemandé dans l'heure, pas dans une semaine.
            const next = { at: complete ? now() : done.size ? now() - 7 * DAY + 3600000 : (prev && prev.at) || 0, items: mergeReleases(found) };
            await db.settings.set(PAST, next).catch(() => {});
            for (const fn of listeners) { try { fn(next, { past: true }); } catch { /* a page gone */ } }
            return next;
        })().finally(() => { pastRun = null; });
        return pastRun;
    }

    /// Le calendrier des sorties : { today, months: [{ key, items }] }, chaque sortie passée marquée écoutée ou
    /// non d'après l'historique de lecture de cet appareil (son album, ou son titre pour un single).
    async function calendar() {
        const k = await kept();
        const past = await Promise.resolve(db.settings.get(PAST, null)).catch(() => null);
        const sp = await Promise.resolve(db.settings.get('releases:spotify', null)).catch(() => null);
        const today = localDay(now());
        const items = mergeReleases([...((k && k.items) || []), ...((past && past.items) || []), ...spotifyUpcomingItems(sp && sp.upcoming)]);
        let played = [];
        try {
            const log = (db.playLog && typeof db.playLog.all === 'function') ? await db.playLog.all() : [];
            const seen = new Set();
            for (const e of log || []) {
                if (!e || !e.trackId || seen.has(e.trackId)) continue;
                seen.add(e.trackId);
                const t = library && typeof library.getTrackSync === 'function' ? library.getTrackSync(e.trackId) : null;
                if (t) played.push(t);
            }
        } catch { played = []; }
        return { today, at: (k && k.at) || 0, months: calendarOf(items, today, heardKeys(played)) };
    }

    return {
        refresh, list, seeds, calendar, refreshPast, mute, look,
        onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
        get running() { return !!running; },
    };
}
