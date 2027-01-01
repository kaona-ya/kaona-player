// « Suite automatique »: the songs that follow a song, when what was asked
// for comes to its end (a title of Home's grid, the last of an album), so
// « Suivant » goes on instead of stopping, on topic. The heart of Kaona:
// several sources crossed, the 👍 / 👎 (feedback.js) and « Pas pour moi »
// (known.js) on top.
//
//   1. SoundCloud's related songs (/tracks/{urn}/related, its API): a song
//      of Jellyfin or elsewhere is found on SoundCloud first (one catalogue
//      search, its answer kept), then its related ones are asked;
//   2. Last.fm's similar songs (kaona-api /v1/lastfm/track-similar);
//   3. ListenBrainz's similar songs (its Labs, people's listening sessions:
//      kaona-api /v1/listenbrainz/similar) and its radio for the artist
//      (/v1/listenbrainz/radio: LB Radio wants a token since December 2025,
//      kaona-api holds it);
//   4. Deezer's radio for the artist and its related artists (/v1/deezer/similar);
//      when Deezer found the artist by its name alone (not the song: maybe a
//      homonym), only if one of its artists is named by another source too;
//   5. kindred listeners (/v1/listenbrainz/peers): the songs of ListenBrainz
//      listeners like him who love this artist too, kept only when their
//      artist is one the sources above (or Deezer's related artists, or the
//      seed's own) name: never random;
//   6. what the neighbours play (Découvrir's Last.fm friends and
//      ListenBrainz neighbours, kept by discover.js), of the same near
//      artists: never off topic.
// (Discogs, the same label or style, was a source until 13 nov.: Lucas, « on
// peut arrêter avec les suggestions de Discogs. Elles sont vraiment pas du
// tout pertinentes. » Nothing asks /v1/discogs/similar for a suggestion any
// more; a song it named before keeps its card, BRANDS below.)
// A song several sources name scores the sum: the cross wins. Each is played
// from his own servers first (the Jellyfin index, no request); a name found
// nowhere of his is left out, unless SoundCloud gave it (playable in full).
// The same wave also gives « suites au choix » (lanes): the songs of one
// source only (SoundCloud, Last.fm, ListenBrainz, Deezer, kindred listeners,
// the neighbours),
// and for each song how it came (« Pourquoi ce titre ? »): each source's
// rank, points and learnt weight, what linked it to the seed. No request more.
// Every new source goes through kaona-api (one cache, the right User-Agent,
// the tokens on the server); a kaona-api without the route (404) puts that
// source aside for six hours, and nothing is asked while offline.
// Never scraped, never YouTube.

import { fold, cleanTitle } from './match.js';
import { t as tr } from './i18n.js';
import { withoutStrict, strictTrack } from './spotify-strict.js';

// « Jamie xx featuring Romy » is Jamie xx (ListenBrainz spells it out).
export const firstArtist = (t) => String((t && t.artist) || '').split(/,|&| feat\.? | ft\.? | featuring | x /i)[0].trim();
const nameKey = (artist, title) => fold(firstArtist({ artist })) + '|' + fold(cleanTitle(title || ''));
// Track-level crossing (Last.fm, ListenBrainz's sessions) above the artist
// radios (LB Radio, Deezer); kindred listeners have passed two gates.
const WEIGHTS = { soundcloud: 3, lastfm: 2, lbsimilar: 2, listenbrainz: 1.5, deezer: 1.5, artists: 1.2, lbpeers: 1.2, neighbours: 1, jellyfin: 0.8 };
const SOURCE_TIMEOUT_MS = 8000;      // a source slower than this gives nothing this time
const GONE_MS = 6 * 3600 * 1000;     // a kaona-api without the route (404): asked again after this
// Below this many songs he can play (his copies of the names, SoundCloud's
// playable ones), the fallbacks join in (like artists, the same artist,
// Jellyfin's instant mix): a song nobody knows still goes on. Names count
// for nothing here: an artist radio names fifty songs he may have none of.
const ENOUGH = 8;
// The lanes besides the mix, and the sources each one reads (the fallbacks
// only ever go into the mix). `radio` is a song's radio (radio.js).
export const RECO_LANES = { soundcloud: ['soundcloud'], lastfm: ['lastfm'], listenbrainz: ['lbsimilar', 'listenbrainz'], deezer: ['deezer'], peers: ['lbpeers'], neighbours: ['neighbours'] };
export const LANE_ORDER = ['radio', 'mix', 'soundcloud', 'lastfm', 'listenbrainz', 'deezer', 'peers', 'neighbours'];
const r2 = (v) => Math.round(v * 100) / 100;
// A kaona-api answer with nothing in it (or computed while some readings
// failed: `partial`) is asked again after this; a useful one is kept for the
// session.
const SHORT_MEMO_MS = 10 * 60 * 1000;

/// Découvrir's ListenBrainz name (free text) as kaona-api takes it: a pasted
/// profile address gives its name (« https://listenbrainz.org/user/lucas/ »
/// → « lucas »), trimmed; '' when it cannot be one (kaona-api would answer
/// 400 at every list end).
export function lbUserName(v) {
    const s = String(v || '').trim();
    if (!s) return '';
    let name = s;
    if (/[/\\?#]/.test(s)) {
        let path = s.replace(/[?#].*$/, '');
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) { try { path = new URL(s).pathname; } catch { return ''; } }
        const parts = path.split(/[/\\]+/).filter(Boolean);
        const at = parts.findIndex((x) => x.toLowerCase() === 'user');
        name = (at >= 0 && parts[at + 1]) || parts[parts.length - 1] || '';
        try { name = decodeURIComponent(name); } catch { /* as it is */ }
        name = name.trim();
    }
    const ok = name.length <= 64 && !!name && !/[\u0000-\u001f\u007f-\u009f/\\?#]/.test(name) && !/^[.\s]+$/.test(name);
    return ok ? name : '';
}

// The ways to ask for a song: as it is, without its brackets, and for a
// cover or a remix (« Come Down To Us (Burial Cover) »), the original.
export function seedVariants(t) {
    const artist = firstArtist(t);
    const title = cleanTitle(t.title || '');
    const out = [{ artist, title }];
    const bare = title.replace(/\s*[([][^()[\]]*[)\]]\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (bare && bare !== title) out.push({ artist, title: bare });
    const m = /[([]\s*([^()[\]]+?)\s+(?:cover|remix|edit|rework|version|bootleg|flip)\s*[)\]]/i.exec(title);
    if (m && bare && fold(m[1]) !== fold(artist)) out.push({ artist: m[1].trim(), title: bare });
    return out;
}
const SC_MATCH = 'reco:soundcloud';    // nameKey -> { id: SoundCloud track id ('' : none, `said` by SoundCloud), at }, 30 days
const SC_MATCH_MS = 30 * 86400000;

export function createRecommender({ library, kaona = null, db = null, known = null, feedback = null, book = null, fetchImpl = (typeof fetch === 'function' ? fetch : null), now = () => Date.now(), ghostLanes = true }) {
    const short = (t) => { const sec = Number(t.duration) || (Number(t.durationMs) || 0) / 1000; return !sec || sec <= 600; };
    const related = new Map(); // SoundCloud id -> its related songs, for the session

    // ----- 1. SoundCloud ------------------------------------------------------
    let matches = null;
    async function scMatches() {
        if (matches) return matches;
        matches = (db ? await db.settings.get(SC_MATCH, null).catch(() => null) : null) || {};
        // A « none » without `said` may come from a search that never answered: asked again.
        for (const [k, m] of Object.entries(matches)) if (!m || (!m.id && !m.said)) delete matches[k];
        return matches;
    }
    // The song on SoundCloud: itself, or its best match in the catalogue.
    // `ask` false: only a match kept, never a search (SoundCloud's quota).
    // Throws when a search failed (the network, a timeout, a 429, offline) and nothing was found: that is no « none »,
    // nothing is kept.
    async function onSoundcloud(t, ask = true) {
        if (t.service === 'soundcloud') return t.id;
        const key = nameKey(t.artist, t.title);
        const kept = (await scMatches())[key];
        if (kept && now() - kept.at < SC_MATCH_MS) return kept.id || '';
        if (!ask) return '';
        let hit = null;
        let error = null;
        // Two searches at most (SoundCloud's quota): as it is, then without brackets.
        for (const v of seedVariants(t).slice(0, 2)) {
            let groups = [];
            try { groups = await library.searchCatalogs(`${v.artist} ${v.title}`, { kinds: ['soundcloud'] }); } catch (e) { error = e || new Error('soundcloud'); break; }
            const sc = (groups || []).find((g) => g.kind === 'soundcloud');
            if (sc && sc.error) { error = Object.assign(new Error(sc.error), { quota: !!sc.quota }); break; }
            const want = fold(v.title);
            const who = fold(v.artist);
            hit = sc && sc.tracks.find((x) => {
                const title = fold(cleanTitle(x.title));
                // « Artist - Title » uploads count: the artist in the title.
                return title.includes(want) && (fold(x.artist).includes(who) || title.includes(who) || fold(x.uploader || '').includes(who));
            });
            if (hit) break;
        }
        if (!hit && !error && library.offlineNow) error = new Error('offline');
        if (!hit && error) throw error;
        matches[key] = hit ? { id: hit.id, at: now() } : { id: '', at: now(), said: true };
        if (db) db.settings.set(SC_MATCH, Object.fromEntries(Object.entries(matches).slice(-2000))).catch(() => {});
        return hit ? hit.id : '';
    }
    async function fromSoundcloud(t, ask = true) {
        const id = await onSoundcloud(t, ask).catch(() => '');
        if (!id) return [];
        if (!related.has(id)) {
            if (!ask) return [];
            related.set(id, await library.relatedTracks(id, { limit: 30 }).catch(() => []));
        }
        const out = related.get(id).filter((x) => (!x.access || x.access === 'playable') && short(x)).map((x) => ({ ...upload(x), track: x, link: { k: 'related' } }));
        // The seed's genre on SoundCloud, for the gate in choices().
        const self = t.service === 'soundcloud' ? t : (typeof library.getTrackSync === 'function' ? library.getTrackSync(id) : null);
        out.genre = String((self && self.genre) || t.genre || '');
        return out;
    }
    // Two genres alike: a word of one in the other (« Ambient » and « ambient / drone »).
    const genreWords = (g) => fold(g).split(/[^a-z0-9]+/).filter((w) => w.length > 2);
    const sameGenre = (a, b) => { const w = new Set(genreWords(a)); return w.size > 0 && genreWords(b).some((x) => w.has(x)); };
    // The way of asking was the original of a cover: the link the card says.
    const original = (v, t) => (fold(v.artist) !== fold(firstArtist(t)) ? { k: 'original', artist: v.artist, title: v.title } : null);
    const linked = (list, link) => (link ? list.map((c) => ({ ...c, link })) : list);
    // A SoundCloud upload named « Artist - Title [OUT NOW] » by another account
    // (a channel, a fan): the song's own artist and title, to find his copy.
    function upload(x) {
        const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(String(x.title || ''));
        const by = fold(x.artist);
        if (!m || (by && fold(m[1]).includes(by))) return { title: x.title, artist: x.artist };
        const title = m[2].replace(/\s*[[(](?:out now|free download|free dl|premiere|official[^)\]]*)[)\]].*$/i, '').replace(/^['"«]+|['"»]+$/g, '').trim();
        return { title: title || x.title, artist: m[1].trim() };
    }

    // ----- 2. Last.fm -------------------------------------------------------------
    async function fromLastfm(t) {
        if (!kaona || typeof kaona.lastfmTrackSimilar !== 'function' || !kaona.isSignedIn()) return [];
        for (const v of seedVariants(t)) {
            try {
                const list = (((await kaona.lastfmTrackSimilar(v)) || {}).similar || []).map((s) => ({ title: s.name, artist: s.artist }));
                if (list.length) return linked(list, original(v, t));
            } catch { /* the next way */ }
        }
        return [];
    }

    // ----- kaona-api's sources: ListenBrainz and Deezer ---------------------------
    // One question per seed and session (memo, like `related`), 8 s at most,
    // never offline. A 404 means this kaona-api has not the route yet (it
    // answers 200 with nothing for an unknown song): that source sits out six
    // hours. Any other failure: nothing from it this time, asked again later.
    // An empty answer, or one kaona-api says is partial (some readings
    // failed), is kept ten minutes only: it may be empty for a while only.
    const gone = new Map(); // method -> until when it sits out
    const memo = new Map(); // `${method}|${seed key}` -> { p: its answer (a promise), until }
    const offline = () => !!(library && library.offlineNow);
    const pass = (list) => list.filter((x) => x && x.title && x.artist);
    // Something to go on: songs, names or related artists.
    const useful = (r) => ['similar', 'tracks', 'radio', 'related', 'songs'].some((k) => Array.isArray(r[k]) && r[k].length);
    function capped(promise, empty) {
        let timer = null;
        const late = new Promise((resolve) => { timer = setTimeout(() => resolve(empty), SOURCE_TIMEOUT_MS); });
        return Promise.race([Promise.resolve(promise).catch(() => empty), late]).finally(() => clearTimeout(timer));
    }
    function api(name, args, key, keep = () => true) {
        if (!kaona || typeof kaona[name] !== 'function' || typeof kaona.isSignedIn !== 'function' || !kaona.isSignedIn()) return Promise.resolve(null);
        if (offline() || (gone.get(name) || 0) > now()) return Promise.resolve(null);
        const mk = name + '|' + key;
        const kept = memo.get(mk);
        if (kept && kept.until > now()) return kept.p;
        const entry = { p: null, until: Infinity };
        entry.p = capped((async () => {
            try { return await kaona[name](args); } catch (e) {
                if (e && e.status === 404) gone.set(name, now() + GONE_MS);
                return null;
            }
        })(), null).then((r) => {
            if (!r || !keep(r)) { if (memo.get(mk) === entry) memo.delete(mk); } else if (r.partial || !useful(r)) entry.until = now() + SHORT_MEMO_MS;
            return r;
        });
        memo.delete(mk);
        memo.set(mk, entry);
        if (memo.size > 500) memo.delete(memo.keys().next().value);
        return entry.p;
    }

    // ----- 3. ListenBrainz: its radio for the artist, its similar songs -----------
    // `fetchImpl` stays in the signature: LB Radio answers 401 without a token
    // since December 2025, so it goes through kaona-api now.
    async function fromListenbrainz(t) {
        const a = firstArtist(t);
        if (!a) return [];
        const r = await api('listenbrainzRadio', { artist: a }, fold(a));
        return pass(((r && r.tracks) || []).map((x) => ({ title: x.title || '', artist: x.artist || '', link: { k: 'radio', artist: a } })));
    }
    // Songs people play in the same sessions (Labs similar-recordings): as
    // it is, without its brackets, then the original of a cover.
    async function fromLbSimilar(t) {
        for (const v of seedVariants(t)) {
            if (!v.artist || !v.title) continue;
            const r = await api('listenbrainzSimilar', v, nameKey(v.artist, v.title));
            const list = pass(((r && r.similar) || []).map((x) => ({ title: x.title || '', artist: x.artist || '' })));
            if (list.length) return linked(list, original(v, t));
        }
        return [];
    }

    // ----- 4. Deezer: the artist's radio and its related artists -------------------
    // `exact`: Deezer found the song itself; else the artist by its name
    // alone, the most followed of its homonyms, maybe not his (next() then
    // asks the other sources to vouch for it). A way of asking that finds
    // the song wins over one that finds only the artist.
    async function fromDeezer(t) {
        let byName = null;
        for (const v of seedVariants(t).slice(0, 2)) {
            if (!v.artist) continue;
            const r = await api('deezerSimilar', v, nameKey(v.artist, v.title));
            if (!r || !r.seed) continue;
            const exact = !!r.seed.track_id;
            // The artist's radio: found by the song itself (`exact`), or by its name and vouched for.
            const link = { k: 'radio', artist: String(r.seed.artist || v.artist), exact };
            const songs = pass((r.radio || []).map((x) => ({ title: (x && x.title) || '', artist: (x && x.artist) || '', link })));
            const related = (r.related || []).map((a) => String((a && a.name) || '')).filter(Boolean);
            if (!songs.length && !related.length) continue;
            if (exact) return { songs, related, exact };
            if (!byName) byName = { songs, related, exact };
        }
        return byName || { songs: [], related: [], exact: false };
    }

    // ----- 5. Kindred listeners (ListenBrainz) -------------------------------------
    // Computed by kaona-api in the background: « pending » the first time an
    // artist comes up (not kept, asked again at the next list end), « ready »
    // then. The ListenBrainz name of Découvrir goes along when the account
    // has none linked (kaona-api prefers the link).
    async function fromPeers(t) {
        const artist = firstArtist(t);
        if (!artist) return { status: '', songs: [] };
        // A pasted profile address gives its name; a name that cannot be one is not sent.
        const lbUser = db ? lbUserName(await db.settings.get('discover:lb', '').catch(() => '')) : '';
        const title = cleanTitle(t.title || '');
        const r = await api('listenbrainzPeers', { artist, title, user: lbUser || undefined }, nameKey(artist, title) + '|' + fold(lbUser), (x) => x.status !== 'pending');
        return { status: (r && r.status) || '', songs: pass(((r && r.songs) || []).map((x) => ({ title: x.title || '', artist: x.artist || '' }))) };
    }

    // ----- 6. The neighbours ------------------------------------------------------
    async function fromNeighbours(artists) {
        if (!db || !artists.size) return [];
        const cache = await db.settings.get('discover:cache', null).catch(() => null);
        return ((cache && cache.songs) || []).filter((s) => artists.has(fold(firstArtist({ artist: s.artist })))).map((s) => ({ title: s.title, artist: s.artist }));
    }

    // ----- Fallbacks: like artists, the same artist, Jellyfin's mix ---------------
    // His songs by artist (the Jellyfin index and local files), made once a call.
    function songsByArtist() {
        const map = new Map();
        const all = [...(library.allLocalTracks ? library.allLocalTracks() : []), ...(library.knownServerTracks ? library.knownServerTracks() : [])];
        for (const x of all) {
            if (!x || !x.title || x.unavailable || !short(x)) continue;
            const k = fold(firstArtist(x));
            if (!map.has(k)) map.set(k, []);
            map.get(k).push(x);
        }
        return map;
    }
    const pick = (list, n) => { const a = list.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, n); };
    // Last.fm's artists like this one (or like the original of a cover), his songs of them.
    async function fromArtists(t, byArtist) {
        if (!kaona || typeof kaona.lastfmArtist !== 'function' || !kaona.isSignedIn()) return [];
        const names = [...new Set(seedVariants(t).map((v) => v.artist))];
        const out = [];
        for (const name of names) {
            let similar = [];
            try { similar = ((await kaona.lastfmArtist(name)) || {}).similar || []; } catch { continue; }
            // The original artist of a cover is near too.
            if (fold(name) !== fold(firstArtist(t))) out.push(...pick(byArtist.get(fold(name)) || [], 2).map((x) => ({ title: x.title, artist: x.artist, track: x, link: { k: 'original', artist: name } })));
            for (const sim of similar.slice(0, 20)) out.push(...pick(byArtist.get(fold(sim.name)) || [], 2).map((x) => ({ title: x.title, artist: x.artist, track: x, link: { k: 'like', artist: sim.name, of: name } })));
        }
        return out;
    }
    // Jellyfin's own instant mix of the song (its server's genres and tags).
    async function fromJellyfin(t) {
        if (!library.instantMix || !/^sub:/.test(String(t.id))) return [];
        try { return (await library.instantMix(t.id, { limit: 30 })).filter((x) => x.id !== t.id && short(x)).map((x) => ({ title: x.title, artist: x.artist, track: x, link: { k: 'mix' } })); } catch { return []; }
    }

    // His own copy of a name (the Jellyfin index, local files: no request).
    function owned(c) {
        const own = (x) => x && x.source !== 'youtube' && x.service !== 'spotify' && x.service !== 'soundcloud' && library.isPlayable(x);
        if (c.track && own(c.track)) return c.track;
        const hit = (library.findAlternativesSync({ id: 'reco:' + nameKey(c.artist, c.title), title: c.title, artist: c.artist, durationMs: 0 }) || []).find((r) => own(r.track));
        return hit ? hit.track : null;
    }

    let lastCounts = {};
    const noLanes = () => Object.fromEntries(['mix', ...Object.keys(RECO_LANES)].map((k) => [k, []]));
    // Where the song played comes from: his library (a server, his files) or a discovery.
    const originOf = (t) => ({ kind: String(t.source || t.service || ''), name: typeof library.sourceLabel === 'function' ? String(library.sourceLabel(t) || '') : '' });
    /// The songs that may follow `seeds` (the newest last), none of `avoid`
    /// (ids already in the list or played), none of `avoidNames` (nameKeys),
    /// from one wave of the sources: `lanes.mix` (all crossed, what next()
    /// gives) and one lane per kind of source (RECO_LANES), up to `n` each;
    /// `why[id]` how each came. Nothing goes in the book here (next() and the
    /// controller mark what is added). `soundcloud: 'kept'`: SoundCloud only
    /// from what is known already (a match kept, its related songs of the
    /// session), never a search nor a request more (a song's radio).
    async function choices(seeds0, { n = 15, avoid = new Set(), avoidNames = new Set(), soundcloud = 'ask', names = 0 } = {}) {
        // Strict Spotify: a Spotify song is never a seed, and nothing about it leaves the device.
        const seeds = withoutStrict(seeds0 || []);
        const seed = seeds[seeds.length - 1];
        if (!seed || !seed.title) return { lanes: noLanes(), why: {}, seed: null };
        if (known && typeof known.refreshNopes === 'function') await known.refreshNopes().catch(() => {});
        // Wave 1, side by side, 8 s each at most; offline, nothing is asked.
        const noDeezer = { songs: [], related: [], exact: false };
        const noPeers = { status: '', songs: [] };
        const off = offline();
        const [scAll, lfm, lb, lbs, dzAny, pr] = off ? [[], [], [], [], noDeezer, noPeers] : await Promise.all([
            capped(fromSoundcloud(seed, soundcloud !== 'kept'), []), capped(fromLastfm(seed), []), capped(fromListenbrainz(seed), []),
            capped(fromLbSimilar(seed), []), capped(fromDeezer(seed), noDeezer), capped(fromPeers(seed), noPeers),
        ]);
        // SoundCloud's related songs of a little-known song are often its
        // trending ones (Lucas, 29 oct.: Hammock followed by Brazilian funk).
        // With no other source to back them, only the seed's artist and the
        // songs of its genre stay; the fallbacks below fill the rest. A seed
        // of no known genre: as before, nothing to judge by.
        const scAlone = scAll.length > 0 && genreWords(scAll.genre).length > 0 && ![lfm, lb, lbs, dzAny.songs, dzAny.related].some((l) => l.length);
        const sc = scAlone ? scAll.filter((c) => fold(firstArtist(c)) === fold(firstArtist(seed)) || sameGenre(scAll.genre, c.track && c.track.genre)) : scAll;
        // Deezer found the artist by its name alone (a SoundCloud-only song, a
        // cover): maybe a homonym, whose radio and related artists would widen
        // the gate below with a stranger's cluster. Kept only when one of its
        // artists is named by another source too (or is the original of a
        // cover); the name in doubt itself vouches for nothing.
        const vouch = new Set([sc, lfm, lb, lbs].flat().map((c) => fold(firstArtist(c))));
        for (const v of seedVariants(seed)) vouch.add(fold(v.artist));
        vouch.delete(fold(firstArtist(seed)));
        vouch.delete('');
        const dzCluster = [...dzAny.related.map((name) => ({ artist: name })), ...dzAny.songs].map((c) => fold(firstArtist(c)));
        const dzUnsure = !dzAny.exact && dzCluster.length > 0 && !dzCluster.some((a) => vouch.has(a));
        const dz = dzUnsure ? noDeezer : dzAny;
        // The artists near the seed: its own (a cover's original too), those
        // the sources name, Deezer's related ones. Kindred listeners never add
        // to it: their songs must meet it (the second gate; kaona-api's is
        // Labs' artists like the seed). Each with what put it there (the card's gate).
        const nearBy = new Map();
        const nearAdd = (a, what) => { if (!a) return; if (!nearBy.has(a)) nearBy.set(a, []); if (!nearBy.get(a).includes(what)) nearBy.get(a).push(what); };
        for (const [list, src] of [[sc, 'soundcloud'], [lfm, 'lastfm'], [lb, 'listenbrainz'], [lbs, 'lbsimilar'], [dz.songs, 'deezer']]) for (const c of list) nearAdd(fold(firstArtist(c)), src);
        for (const name of dz.related) nearAdd(fold(firstArtist({ artist: name })), 'deezerRelated');
        for (const v of seedVariants(seed)) nearAdd(fold(v.artist), fold(v.artist) === fold(firstArtist(seed)) ? 'seed' : 'original');
        nearAdd(fold(firstArtist(seed)), 'seed');
        const near = new Set(nearBy.keys());
        const gate = (c) => ({ k: 'near', artist: firstArtist(seed), gate: (nearBy.get(fold(firstArtist(c))) || []).slice() });
        const nb = (await fromNeighbours(near)).map((c) => ({ ...c, link: gate(c) }));
        const peers = pr.songs.filter((c) => near.has(fold(firstArtist(c)))).map((c) => ({ ...c, link: gate(c) }));
        const scored = new Map();
        const add = (list, source) => list.forEach((c, i) => {
            const key = nameKey(c.artist, c.title);
            if (!c.title || !c.artist || avoidNames.has(key)) return;
            const s = scored.get(key) || { key, title: c.title, artist: c.artist, track: null, score: 0, by: [], parts: [] };
            // Each source's weight, times how well its songs did so far (the book).
            const f = book ? book.factor(source) : 1;
            const p = WEIGHTS[source] * f * (1 - 0.5 * i / Math.max(1, list.length));
            s.score += p;
            if (!s.by.includes(source)) s.by.push(source);
            // Its part: rank in that source's list, points, weight, link (named twice there: the points add up).
            const part = s.parts.find((x) => x.s === source);
            if (part) part.p += p;
            else s.parts.push({ s: source, r: i + 1, n: list.length, p, f, ...(c.link ? { l: c.link } : {}) });
            if (c.track && !s.track) s.track = c.track;
            scored.set(key, s);
        });
        add(sc, 'soundcloud'); add(lfm, 'lastfm'); add(lbs, 'lbsimilar'); add(lb, 'listenbrainz');
        add(dz.songs, 'deezer'); add(peers, 'lbpeers'); add(nb, 'neighbours');
        const seenSeeds = new Set(seeds.map((t) => nameKey(t.artist, t.title)));
        // His copy of each name, looked up once (again only if a track came since).
        const ownMemo = new Map();
        const ownOf = (c) => {
            const k = c.key + '|' + (c.track ? c.track.id : '');
            if (!ownMemo.has(k)) ownMemo.set(k, owned(c));
            return ownMemo.get(k);
        };
        // The names that can go out (not a seed, not « Pas pour moi », not an
        // artist 👎 twice), each with the 👍 / 👎 on the artist it names (`fb`)
        // and his copy (`own`). Two names of one song he can play (« Calvin
        // Harris & Dua Lipa – One Kiss » by Last.fm, « Dua Lipa – One Kiss » on
        // SoundCloud) are one, crossed as one name is: the points add up, each
        // source keeps its part (the card, the lanes, the book).
        function entries() {
            const out = [];
            const bySong = new Map();
            for (const c of scored.values()) {
                if (seenSeeds.has(c.key) || (known && known.isNope && known.isNope(c.artist, c.title))) continue;
                const fb = feedback ? feedback.artistScore(firstArtist(c)) : 0;
                if (fb <= -2) continue;
                const own = ownOf(c);
                const t = own || (c.track && library.isPlayable(c.track) ? c.track : null);
                const was = t ? bySong.get(t.id) : null;
                if (!was) {
                    const e = { ...c, by: c.by.slice(), parts: c.parts.map((x) => ({ ...x })), own, fb };
                    if (t) bySong.set(t.id, e);
                    out.push(e);
                    continue;
                }
                was.score += c.score;
                for (const s of c.by) if (!was.by.includes(s)) was.by.push(s);
                for (const x of c.parts) {
                    const part = was.parts.find((y) => y.s === x.s);
                    if (part) { part.p += x.p; part.r = Math.min(part.r, x.r); } else was.parts.push({ ...x });
                }
            }
            return out;
        }
        // The songs that can go out, in order: his own songs first and
        // SoundCloud's discoveries, the crossed ones on top. `laneOf`: a lane's
        // points for a song (null: none of its sources named it), else all of them.
        function playable(laneOf = null) {
            const ranked = entries().map((c) => {
                const base = laneOf ? laneOf(c) : c.score;
                return base == null ? null : { ...c, score: base + 0.75 * c.fb, total: c.score + 0.75 * c.fb };
            }).filter(Boolean).sort((a, b) => b.score - a.score);
            const mine = [], found = [];
            const perArtist = new Map();
            const taken = new Set();
            // His own first: an artist's two places go to his songs before a remix of SoundCloud.
            const withOwn = ranked.map((c) => ({ c, own: c.own }));
            for (const { c, own } of [...withOwn.filter((x) => x.own), ...withOwn.filter((x) => !x.own)]) {
                const t = own || (c.track && library.isPlayable(c.track) ? c.track : null);
                if (!t || avoid.has(t.id) || taken.has(t.id)) continue;
                if (feedback && feedback.disliked(t.id)) continue;
                const a = fold(firstArtist(c));
                if ((perArtist.get(a) || 0) >= 2) continue; // two at most of one artist in a batch
                perArtist.set(a, (perArtist.get(a) || 0) + 1);
                taken.add(t.id);
                (own ? mine : found).push({ t, c, own: !!own });
            }
            return { mine, found };
        }
        // Two of his for one of SoundCloud's discoveries (as the radio), not
        // twice the same artist in a row where it can be helped.
        function arrange(picked) {
            const mine = picked.mine.slice(), found = picked.found.slice();
            const out = [];
            while (out.length < n && (mine.length || found.length)) {
                if (mine.length) out.push(mine.shift());
                if (mine.length && out.length < n) out.push(mine.shift());
                if (found.length && out.length < n) out.push(found.shift());
            }
            const artistOf = (x) => fold(firstArtist(x.t));
            for (let i = 1; i < out.length; i++) {
                if (artistOf(out[i]) !== artistOf(out[i - 1])) continue;
                const j = out.findIndex((x, k) => k > i && artistOf(x) !== artistOf(out[i - 1]));
                if (j > 0) [out[i], out[j]] = [out[j], out[i]];
            }
            return out;
        }
        let picked = playable();
        // Too few he can play (the names were of songs he has nowhere): the fallbacks, then again.
        let art = [], jf = [], same = [];
        if (picked.mine.length + picked.found.length < ENOUGH) {
            const byArtist = songsByArtist();
            if (!off) [art, jf] = await Promise.all([fromArtists(seed, byArtist), fromJellyfin(seed)]);
            same = pick(byArtist.get(fold(firstArtist(seed))) || [], 3).map((x) => ({ title: x.title, artist: x.artist, track: x, link: { k: 'same', artist: firstArtist(seed) } }));
            add(art, 'artists'); add(same, 'artists'); add(jf, 'jellyfin');
            picked = playable();
        }
        lastCounts = {
            soundcloud: sc.length, lastfm: lfm.length, lbsimilar: lbs.length, listenbrainz: lb.length, deezer: dz.songs.length,
            lbpeers: peers.length, neighbours: nb.length, artists: art.length + same.length, jellyfin: jf.length,
            ...(pr.status === 'pending' ? { lbpeersPending: true } : {}),
            ...(dzUnsure ? { deezerUnsure: true } : {}),
            ...(scAlone && sc.length < scAll.length ? { soundcloudGated: scAll.length - sc.length } : {}),
        };
        // How each came (« Pourquoi ce titre ? »): the same for a song in any lane.
        const seedOf = { id: String(seed.id || ''), title: seed.title || '', artist: seed.artist || '' };
        const why = {};
        const at = now();
        const note = ({ t, c, own }) => {
            if (why[t.id]) return;
            const parts = c.parts.map(({ s: src, r, n: len, p, f, l }) => ({ s: src, r, n: len, p: r2(p), f: r2(f), ...(l ? { l } : {}) }));
            const fbp = r2(0.75 * c.fb);
            why[t.id] = {
                seed: seedOf,
                parts,
                // `fa`: the artist the 👍 / 👎 were read for (a channel's upload: the song's artist, not the account).
                // The score the card shows: the sum of the lines it shows, as rounded (the ranking keeps the exact points).
                fb: c.fb, fbp, ...(c.fb ? { fa: firstArtist(c) } : {}), score: r2(parts.reduce((sum, x) => sum + x.p, 0) + fbp),
                own, from: originOf(t), at,
            };
        };
        // Each lane: the songs its sources named, ranked by their points alone (and the 👍 / 👎).
        const laneOf = (srcs) => (c) => {
            const ps = c.parts.filter((x) => srcs.includes(x.s));
            return ps.length ? ps.reduce((sum, x) => sum + x.p, 0) : null;
        };
        // A lane short of songs he can play: the names its sources gave that he
        // has nowhere, as ghosts (library.namedTrack) found when they come up,
        // as Découvrir's (discover-play.js prepare). Never in the mix, which
        // goes on by itself: a lane is chosen. Not on the iPhone for now
        // (`ghostLanes`: its native queue plays only what is found).
        function ghosts(srcs, out) {
            if (!ghostLanes || typeof library.namedTrack !== 'function' || out.length >= n) return [];
            const pts = laneOf(srcs);
            const perArtist = new Map();
            for (const x of out) { const a = fold(firstArtist(x.t)); perArtist.set(a, (perArtist.get(a) || 0) + 1); }
            const taken = new Set(out.map((x) => x.t.id));
            const add = [];
            const ranked = entries().map((c) => { const b = pts(c); return b == null ? null : { c, score: b + 0.75 * c.fb }; }).filter(Boolean).sort((a, b) => b.score - a.score);
            for (const { c } of ranked) {
                if (out.length + add.length >= n) break;
                if (c.own || (c.track && library.isPlayable(c.track))) continue;
                const a = fold(firstArtist(c));
                if ((perArtist.get(a) || 0) >= 2) continue;
                const g = library.namedTrack({ title: c.title, artist: c.artist });
                if (!g || taken.has(g.id) || avoid.has(g.id) || (feedback && feedback.disliked(g.id))) continue;
                perArtist.set(a, (perArtist.get(a) || 0) + 1);
                taken.add(g.id);
                add.push({ t: g, c, own: false });
            }
            return add;
        }
        const lanes = {};
        for (const [key, out] of [['mix', arrange(picked)], ...Object.entries(RECO_LANES).map(([key, srcs]) => { const o = arrange(playable(laneOf(srcs))); return [key, o.concat(ghosts(srcs, o))]; })]) {
            out.forEach(note);
            lanes[key] = out.map((x) => x.t.id);
        }
        if (!names) return { lanes, why, seed: seedOf };
        // Découvrir (discover-page.js): each lane's names as well, played or
        // not — his own copies marked and last, two at most of one artist,
        // up to `names` — with their card, keyed by name.
        const named = {};
        const nameWhy = {};
        for (const [key, srcs] of [['mix', null], ...Object.entries(RECO_LANES)]) {
            const pts = srcs ? laneOf(srcs) : (c) => c.score;
            const ranked = entries().map((c) => { const b = pts(c); return b == null ? null : { c, score: b + 0.75 * c.fb }; })
                .filter(Boolean).sort((a, b) => b.score - a.score);
            const perArtist = new Map();
            const list = [];
            for (const { c, score } of [...ranked.filter((x) => !x.c.own), ...ranked.filter((x) => x.c.own)]) {
                // A SoundCloud song stays one while SoundCloud pauses Kaona (a 429): it
                // plays again once the pause ends, where its name alone would be searched
                // in vain (an upload, « Artist - Title [Label] », is on no other service).
                const sc = c.track && (library.isPlayable(c.track) || (c.track.service === 'soundcloud' && (!c.track.access || c.track.access === 'playable'))) ? c.track.id : '';
                if (c.own && avoid.has(c.own.id)) continue;
                // Known by its name only: it was turned down under the id of its name.
                if (feedback && [c.own && c.own.id, sc, typeof library.namedId === 'function' ? library.namedId(c) : ''].some((x) => x && feedback.disliked(x))) continue;
                const a = fold(firstArtist(c));
                if ((perArtist.get(a) || 0) >= 2) continue;
                perArtist.set(a, (perArtist.get(a) || 0) + 1);
                list.push({ key: c.key, title: c.title, artist: c.artist, own: c.own ? c.own.id : '', sc, score: r2(score) });
                if (!nameWhy[c.key]) {
                    const parts = c.parts.map(({ s: src, r, n: len, p, f, l }) => ({ s: src, r, n: len, p: r2(p), f: r2(f), ...(l ? { l } : {}) }));
                    const fbp = r2(0.75 * c.fb);
                    nameWhy[c.key] = { seed: seedOf, parts, fb: c.fb, fbp, ...(c.fb ? { fa: firstArtist(c) } : {}), score: r2(parts.reduce((sum, x) => sum + x.p, 0) + fbp), own: !!c.own, at };
                }
                if (list.length >= names) break;
            }
            named[key] = list;
        }
        return { lanes, why, seed: seedOf, names: named, nameWhy, counts: { ...lastCounts } };
    }

    /// Up to `n` ids that follow `seeds`: the mix of choices(), marked in the
    /// book (who suggested each one: the badge, the card, each source's score).
    async function next(seeds, opts = {}) {
        const c = await choices(seeds, opts);
        if (book) book.mark(c.lanes.mix.map((id) => [id, c.why[id].parts.map((x) => x.s)]), c.why);
        return c.lanes.mix;
    }

    // How many each source gave the last time (the phone's journal).
    // soundcloudRelated: SoundCloud's related songs alone (« Comparer les recommandations » used it until 30 nov.).
    // soundcloudOf: the SoundCloud match of a name (`ask` false: only one kept), for Découvrir's ghosts (discover-play.js).
    return { next, choices, nameKey, soundcloudRelated: fromSoundcloud, soundcloudOf: onSoundcloud, get lastCounts() { return lastCounts; } };
}

// The book of suggestions: which source named each song added, and how
// those songs did, per source — played, kept (heard past the listen rule's
// threshold), skipped (left in the first 30 seconds), 👍 and 👎. Its factor
// (½ to 2) weighs each source in the next suggestions: the best one takes
// more room. And how each came (« Pourquoi ce titre ? »: the seed, each
// source's rank, points and weight, the link), for the last songs added.
// Kept on this device only ('reco:by', 'reco:stats', 'reco:why': never
// shared by the account, settings-sync.js).
export const RECO_SOURCES = ['soundcloud', 'lastfm', 'lbsimilar', 'listenbrainz', 'deezer', 'lbpeers', 'neighbours', 'artists', 'jellyfin'];
// Brands stay as they are; the kinds of suggestion are said in his language.
// Discogs is no longer a source (13 nov.): its name stays for the songs it named before.
const BRANDS = { soundcloud: 'SoundCloud', lastfm: 'Last.fm', listenbrainz: 'ListenBrainz', deezer: 'Deezer', discogs: 'Discogs', jellyfin: 'Jellyfin' };
export const recoSourceLabel = (s) => (s === 'neighbours' ? tr('reco.neighbours') : s === 'artists' ? tr('reco.artists') : s === 'lbsimilar' ? tr('reco.lbsimilar') : s === 'lbpeers' ? tr('reco.lbpeers') : BRANDS[s] || s);
const BY_KEY = 'reco:by';
const STATS_KEY = 'reco:stats';
const BY_MAX = 600;
const WHY_KEY = 'reco:why';
// As many cards as badges: a badge of these days never says « the detail will be noted ».
const WHY_MAX = BY_MAX;
const empty = () => ({ played: 0, kept: 0, skipped: 0, up: 0, down: 0 });

export function createSuggestionBook({ db = null } = {}) {
    let by = {};      // id -> [sources]
    let stats = {};   // source -> counts
    let why = {};     // id -> how it came, the newest last
    const shown = new Map(); // id -> how it came, the lanes' songs shown and not added (memory only)
    let loaded = false;
    async function load() {
        if (loaded || !db) { loaded = true; return; }
        loaded = true;
        by = (await db.settings.get(BY_KEY, null).catch(() => null)) || {};
        stats = (await db.settings.get(STATS_KEY, null).catch(() => null)) || {};
        why = (await db.settings.get(WHY_KEY, null).catch(() => null)) || {};
    }
    let timer = 0;
    let whyChanged = false;
    const save = () => {
        if (!db) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
            db.settings.set(BY_KEY, Object.fromEntries(Object.entries(by).slice(-BY_MAX))).catch(() => {});
            db.settings.set(STATS_KEY, stats).catch(() => {});
            // The cards only when they changed (a list end), not at each song played.
            if (whyChanged) { whyChanged = false; db.settings.set(WHY_KEY, { ...why }).catch(() => {}); }
        }, 1000);
        if (timer && timer.unref) timer.unref();
    };
    const count = (id, field) => { for (const src of by[id] || []) { stats[src] = { ...empty(), ...stats[src] }; stats[src][field] += 1; } save(); };
    const factor = (src) => {
        const c = { ...empty(), ...stats[src] };
        const rate = (c.kept + 2 * c.up + 1) / (c.kept + c.skipped + 2 * c.up + 2 * c.down + 2);
        return Math.max(0.5, Math.min(2, rate / 0.5));
    };
    return {
        load, factor,
        /// `pairs`: [id, sources] of the songs added; `whys` (id -> how it came), their cards.
        mark(pairs, whys = null) {
            for (const [id, srcs] of pairs) {
                if (!srcs.length) continue;
                delete by[id]; by[id] = srcs;
                if (whys && whys[id]) { delete why[id]; why[id] = whys[id]; whyChanged = true; }
            }
            const ks = Object.keys(why);
            for (const k of ks.slice(0, Math.max(0, ks.length - WHY_MAX))) delete why[k];
            // The badges as many in memory as kept: a card never outlives its badge, nor the reverse.
            const bs = Object.keys(by);
            for (const k of bs.slice(0, Math.max(0, bs.length - BY_MAX))) delete by[k];
            save();
        },
        /// The cards of the songs a lane shows (not added): for the moment only.
        show(whys) {
            for (const [id, w] of Object.entries(whys || {})) { shown.delete(id); shown.set(id, w); }
            for (const k of [...shown.keys()].slice(0, Math.max(0, shown.size - WHY_MAX))) shown.delete(k);
        },
        by: (id) => by[id] || null,
        /// How a song came (« Pourquoi ce titre ? »), or null (suggested before the cards were kept).
        /// A lane's card shown only for a song with no badge: a badge has its own card or none
        /// (another wave's would contradict it).
        why: (id) => why[id] || (by[id] ? null : shown.get(id)) || null,
        /// « Last.fm + SoundCloud »
        label: (id) => (by[id] ? by[id].map(recoSourceLabel).join(' + ') : ''),
        played: (id) => { if (by[id]) count(id, 'played'); },
        /// A suggested song left: kept when heard enough, skipped when left early.
        left: (id, heardSec, durationSec) => {
            if (!by[id]) return;
            if (heardSec < 30 && (!durationSec || durationSec > 45)) count(id, 'skipped');
            else if (heardSec >= Math.min(240, (durationSec || 0) / 2)) count(id, 'kept');
        },
        feedback: (id, value) => { if (by[id] && (value === 'up' || value === 'down')) count(id, value); },
        get stats() { return Object.fromEntries(RECO_SOURCES.map((s) => [s, { ...empty(), ...stats[s], factor: factor(s) }])); },
    };
}

// The controller: watches the player, and when the list comes to its end
// (fewer than two titles after this one, nothing queued by hand, no repeat)
// adds what follows. Setting « autoplay:on » (Réglages › Lecture), on by default.
// `log`: a line in the phone's journal each time (ios-bridge.js log).
//
// It keeps the lanes the last list end offered (« suites au choix », in
// memory, for the context playing): choose(lane) puts that lane's songs in
// place of those the suite added and not played yet (the song playing, the
// queue made by hand and the context's own songs stay), and the next list
// ends of this context go on with that lane, the mix of the same wave after
// its songs (a lane of one source may have a few only: a list end adds as
// many as before, not a wave of requests at each song). A list Lucas starts
// goes back to the mix. A song's radio (radio.js) is the lane « radio »:
// radio(track, r) works out the others for its song in the background (its
// list end does, when it comes at once). onChange(fn) says when lanes come
// ('choices') or one is chosen ('chosen'), with choices().
export function createAutoplay({ player, recommender, db, library = null, book = null, log = () => {} }) {
    const played = [];          // ids started this session, newest last
    let now = { id: '', heard: 0, duration: 0 }; // the song playing, for the book
    let busy = false;           // a list end's wave at work, whatever the list (one at a time: the sources' quotas)
    const working = new Map();  // list (ctxOf) -> its song's radio's waves at work (in the background)
    let missed = false;         // the player moved while one worked: looked at again once done
    let doneFor = '';           // the list end already worked on
    let on = true;
    const refresh = async () => { on = (db ? await db.settings.get('autoplay:on', true).catch(() => true) : true) !== false; };
    refresh();

    // A context: its key and its run (the engine counts the lists started: an album played again is another).
    const ctxOf = (st) => (st && st.ctx ? `${st.ctx.key}#${st.ctx.run || 0}` : '');
    // Every song of the list playing, played or not (the engine's), else those to come.
    const inList = () => new Set(typeof player.contextIds === 'function' ? player.contextIds() : (player.queue().next || []));
    // Those he took out of it: not offered again while it plays.
    const removed = () => (typeof player.removedIds === 'function' ? player.removedIds() : []);
    // A wave done (a list end's, or a song's radio for list `ctx`): if the
    // player moved meanwhile (its end come, another list started), the list
    // playing is looked at now; nothing else would ask. One list end's wave
    // at a time, whatever the list: lists started one after another ask one
    // wave, then one for the list playing (not one each, thrown away).
    function settle(ctx) {
        if (ctx === null) busy = false;
        else { const n = (working.get(ctx) || 1) - 1; if (n > 0) working.set(ctx, n); else working.delete(ctx); }
        if (missed && !busy && !working.get(ctxOf(player.state()))) { missed = false; Promise.resolve().then(check); }
    }
    // { ctx, seed, lanes: { lane: ids }, why, chosen, current, added: Set of the ids the suite put in, pending, radio }
    let offer = null;
    const subs = new Set();
    const waiting = new Set(); // (ctx) => …: a short radio waiting for its list end's wave
    const emit = (what) => { const c = choices(); for (const f of subs) { try { f(what, c); } catch (e) { console.warn('[suite]', e.message || e); } } };
    const getTrack = (id) => (library ? library.getTrackSync(id) : null) || (player.getTrack ? player.getTrack(id) : null);
    // The songs added from `lane`, in the book: their badge and their card (the lane said when one was chosen).
    function mark(ids, why, lane) {
        if (!book || !why || !ids.length) return;
        const mine = ids.filter((id) => why[id]);
        const cards = Object.fromEntries(mine.map((id) => [id, lane && lane !== 'mix' ? { ...why[id], lane } : why[id]]));
        book.mark(mine.map((id) => [id, why[id].parts.map((x) => x.s)]), cards);
    }

    // What a lane can put in now: not played yet, not the song playing, not a
    // song of the list's own (before where it started, or after a restart):
    // a lane takes the place of the suite's songs only.
    // Nor a song queued by hand (it would play twice).
    function open(ids, st) {
        const gone = new Set([...played, st.track, ...(player.queue().queue || []), ...removed()]);
        const list = inList();
        return ids.filter((id) => !gone.has(id) && (!list.has(id) || offer.added.has(id)));
    }

    // A lane's songs first, then the mix of the same wave (those not in it)
    // up to as many as the mix alone: a list end, or a lane chosen, adds what
    // the mix did and the next wave comes no sooner (no request more); a lane
    // of fifteen stays itself. Over the whole batch, as the recommender's
    // lists each: two at most of one artist, not twice in a row where it can be helped.
    const artistOf = (id) => { const t = getTrack(id); return (t && fold(firstArtist(t))) || '#' + id; };
    function fill(first, mix) {
        const per = new Map();
        const count = (id) => { const a = artistOf(id); per.set(a, (per.get(a) || 0) + 1); };
        first.forEach(count);
        const then = [];
        for (const id of mix) {
            if (then.length >= mix.length - first.length) break;
            if (first.includes(id) || (per.get(artistOf(id)) || 0) >= 2) continue;
            count(id);
            then.push(id);
        }
        const out = [...first, ...then];
        for (let i = 1; i < out.length; i++) {
            if (artistOf(out[i]) !== artistOf(out[i - 1])) continue;
            const j = out.findIndex((x, k) => k > i && artistOf(x) !== artistOf(out[i - 1]));
            if (j > 0) [out[i], out[j]] = [out[j], out[i]];
        }
        return out;
    }

    /// The lanes offered for the context playing, or null: each with the ids
    /// it would put in now (none played yet, none of the list's own), the one
    /// playing (`current`), the one Lucas chose (`chosen`, '' for none), the
    /// seed; `pending` while a song's radio still works out its others.
    function choices() {
        const st = player.state();
        if (!offer || offer.ctx !== ctxOf(st)) return null;
        const lanes = LANE_ORDER.map((key) => ({ key, ids: open(offer.lanes[key] || [], st) })).filter((x) => x.ids.length).map((x) => ({ ...x, count: x.ids.length }));
        return { lanes, current: offer.current, chosen: offer.chosen, seed: offer.seed, pending: offer.pending, radio: offer.radio };
    }

    let readAt = 0;
    async function check() {
        // The setting can come from another device (settings-sync.js): read again now and then.
        if (Date.now() - readAt > 30000) { readAt = Date.now(); refresh().catch(() => {}); }
        const st = player.state();
        // The book: a suggested song started, then left (heard how long).
        if (book && st.track !== now.id) {
            if (now.id) book.left(now.id, now.heard, now.duration);
            now = { id: st.track || '', heard: 0, duration: 0 };
            if (now.id) book.played(now.id);
        }
        if (book && st.track) { now.heard = Math.max(now.heard, Number(st.time) || 0); now.duration = Number(st.duration) || now.duration; }
        // Another list started: its lanes will be its own, the mix first.
        if (offer && offer.ctx !== ctxOf(st)) { offer = null; emit('choices'); }
        if (!on) return;
        const ctx = ctxOf(st);
        // A wave at work (a list end's, any list; this one's radio): its end is looked at once it is done (settle).
        if (busy || working.get(ctx)) { missed = true; return; }
        if (st.source !== 'tracks' || !st.track || st.repeat !== 'off') return;
        if (library && library.offlineNow) return;
        if (played[played.length - 1] !== st.track) { played.push(st.track); if (played.length > 300) played.shift(); }
        const q = player.queue();
        if ((q.queue || []).length || (q.next || []).length >= 2) return;
        const end = `${ctx}|${st.track}|${(q.next || []).length}`;
        if (end === doneFor) return;
        doneFor = end;
        busy = true;
        try {
            const seeds = [...played.slice(-3).map(getTrack), ...(q.next || []).map(getTrack)].filter(Boolean);
            // Nothing of the list again: the songs to come, those before where it started (or before a restart), those played.
            const avoid = new Set([...played, ...inList(), ...removed(), ...(q.next || [])]);
            const avoidNames = new Set(played.map(getTrack).filter(Boolean).map((t) => recommender.nameKey(t.artist, t.title)));
            const c = typeof recommender.choices === 'function'
                ? await recommender.choices(seeds, { avoid, avoidNames })
                : { lanes: { mix: await recommender.next(seeds, { avoid, avoidNames }) }, why: null, seed: null };
            // Lucas started another list meanwhile: nothing goes into it (its own end is looked at once this wave is done: settle).
            if (ctxOf(player.state()) !== ctx) return;
            // The lane chosen for this context goes on (a song's radio: the mix
            // after its own songs); one with nothing this time gives way to the mix.
            const was = offer && offer.ctx === ctx ? offer : null;
            const want = was && was.chosen && was.chosen !== 'radio' ? was.chosen : 'mix';
            const lane = (c.lanes[want] || []).length ? want : 'mix';
            // Its songs first, then the mix of the same wave (fill).
            const first = c.lanes[lane] || [];
            const ids = lane === 'mix' ? first : fill(first, c.lanes.mix || []);
            if (book && c.why) book.show(c.why);
            // What really came in (not a song of the list already): the suite's songs, those a lane may replace.
            const had = inList();
            if (ids.length) player.extend(ids);
            const list = inList();
            const put = ids.filter((id) => !had.has(id) && list.has(id));
            const radioLeft = was && was.lanes.radio ? { radio: was.lanes.radio } : {};
            offer = { ctx, seed: c.seed, lanes: { ...radioLeft, ...c.lanes }, why: c.why || {}, chosen: was ? was.chosen : '', current: lane, added: new Set([...(was ? was.added : []), ...put]), pending: false, radio: !!(was && was.radio) };
            mark(put.filter((id) => first.includes(id)), c.why, lane);
            mark(put.filter((id) => !first.includes(id)), c.why, 'mix');
            const last = getTrack(st.track);
            const counts = recommender.lastCounts || {};
            // « lbpeers pending »: kaona-api is still working out the kindred listeners of this artist.
            // « deezer unsure »: Deezer found an artist of that name only, which no other source vouched for.
            const per = Object.entries(counts).filter(([k]) => k !== 'lbpeersPending' && k !== 'deezerUnsure').map(([k, v]) => (k === 'lbpeers' && counts.lbpeersPending ? 'lbpeers pending' : k === 'deezer' && counts.deezerUnsure ? 'deezer unsure' : `${k} ${v}`)).join(', ');
            const lanes = Object.keys(c.lanes).filter((k) => k !== 'mix' && c.lanes[k].length).map((k) => `${k} ${c.lanes[k].length}`).join(', ');
            const fromMix = put.filter((id) => !first.includes(id)).length;
            log(`suite${lane !== 'mix' ? ' (' + lane + ')' : ''} : ${put.length} titre(s) ajouté(s)${lane !== 'mix' && fromMix ? ` dont ${fromMix} du mélange` : ''} après « ${(last && last.title) || st.track} » (${per})${lanes ? ' ; au choix : ' + lanes : ''}`);
            emit('choices');
        } catch (e) { console.warn('[suite]', e.message || e); log(`suite : échec (${e.message || e})`); } finally { settle(null); for (const f of [...waiting]) f(ctx); }
    }

    /// Another lane for what follows: its songs (none played yet, none of the
    /// list's own) in place of those the suite put in and not reached yet,
    /// then the mix of the same wave as at a list end (fill: a lane of a song
    /// or two asks no wave at each click); the next list ends of this context
    /// go on with it. Gives how many of the lane came in: none, and nothing changed.
    function choose(key) {
        const st = player.state();
        if (!offer || offer.ctx !== ctxOf(st) || !offer.lanes[key] || typeof player.replaceUpcoming !== 'function') return 0;
        const lane = open(offer.lanes[key], st);
        if (!lane.length) return 0;
        const ids = key === 'mix' || key === 'radio' ? lane : fill(lane, open(offer.lanes.mix || [], st));
        const drop = [...offer.added];
        const before = { chosen: offer.chosen, current: offer.current, doneFor };
        // Chosen before the list changes: a list end it brings goes on with it.
        offer.chosen = key;
        offer.current = key;
        if (ids.length < 2) doneFor = '';
        const r = player.replaceUpcoming(drop, ids);
        // None could come in: the engine changed nothing (nor told anything), nor does the choice.
        if (!r.added) { offer.chosen = before.chosen; offer.current = before.current; doneFor = before.doneFor; return 0; }
        const put = Array.isArray(r.ids) ? r.ids : [];
        offer.added = new Set([...drop, ...put]);
        // A radio's own songs are no suggestion (no badge); the others are marked as added.
        const mine = put.filter((id) => lane.includes(id));
        if (key !== 'radio') { mark(mine, offer.why, key); mark(put.filter((id) => !lane.includes(id)), offer.why, 'mix'); }
        const fromMix = put.length - mine.length;
        log(`suite : « ${key} » choisie, ${r.added} titre(s)${fromMix ? ` dont ${fromMix} du mélange` : ''} (${r.removed} retiré(s))`);
        emit('chosen');
        return put.length ? mine.length : r.added;
    }

    /// A song's radio just started (radio.js's { ids, key }): its songs are the
    /// lane « radio », the others are worked out for its song in the
    /// background (the playing is not held up). SoundCloud only from what is
    /// known already: no search nor request more for a radio (its quota).
    /// Nothing while « Suite automatique » is off; a radio whose list end
    /// comes at once (a song or two) leaves it to that list end (one wave)
    /// and gives what it offers once done (the toast « … suites au choix »).
    async function radio(track, r) {
        const st = player.state();
        if (!on || !track || strictTrack(track) || !r || !Array.isArray(r.ids) || !st.ctx || st.ctx.key !== r.key || typeof recommender.choices !== 'function') return null;
        if (library && library.offlineNow) return null;
        const own = r.ids.filter((id) => id !== track.id);
        const q = player.queue();
        const atEnd = st.repeat === 'off' && !(q.queue || []).length && (q.next || []).length < 2;
        const mine = { ctx: ctxOf(st), seed: { id: String(track.id || ''), title: track.title || '', artist: track.artist || '' }, lanes: { radio: own }, why: {}, chosen: '', current: 'radio', added: new Set(own), pending: !atEnd, radio: true };
        offer = mine;
        emit('choices');
        if (atEnd) {
            return new Promise((resolve) => {
                let timer = 0;
                const f = (ctx) => {
                    if (ctx !== mine.ctx) return;
                    waiting.delete(f);
                    clearTimeout(timer);
                    resolve(offer && offer !== mine && offer.ctx === mine.ctx ? choices() : null);
                };
                waiting.add(f);
                // No wave came (it could not start): nothing to say.
                timer = setTimeout(() => { waiting.delete(f); resolve(null); }, 120000);
                if (timer.unref) timer.unref();
            });
        }
        let c = null;
        working.set(mine.ctx, (working.get(mine.ctx) || 0) + 1);
        try {
            const names = [track, ...played.map(getTrack)].filter(Boolean).map((t) => recommender.nameKey(t.artist, t.title));
            c = await recommender.choices([track], { avoid: new Set([track.id, ...played, ...inList()]), avoidNames: new Set(names), soundcloud: 'kept' });
        } catch (e) { console.warn('[suite]', e.message || e); } finally { settle(mine.ctx); }
        // Another list since (or its list end already worked them out).
        if (offer !== mine) return null;
        mine.pending = false;
        if (c) { mine.lanes = { radio: own, ...c.lanes }; mine.why = c.why || {}; if (book) book.show(mine.why); }
        const out = choices();
        log(`radio : « ${track.title || track.id} », au choix : ${out ? out.lanes.map((x) => `${x.key} ${x.count}`).join(', ') : '-'}`);
        emit('choices');
        return out;
    }

    /// A song the suite or a song's radio put in (and not played yet): the
    /// queue's 👍 / 👎 are for these.
    const suggested = (id) => {
        const st = player.state();
        return !!(offer && offer.ctx === ctxOf(st) && offer.added.has(id) && id !== st.track && !played.includes(id));
    };
    /// 👎 on one of them (the queue): it leaves what follows, and the next of
    /// the lane playing not in the list yet comes at the end in its place (no
    /// request: the wave's own songs). Gives the id put in, '' for none.
    function dismiss(id) {
        if (!suggested(id)) return '';
        const st = player.state();
        const upcoming = new Set(player.queue().next || []);
        const lane = offer.lanes[offer.current] || offer.lanes.mix || [];
        const spare = open(lane, st).find((x) => x !== id && !upcoming.has(x));
        const r = spare && typeof player.replaceUpcoming === 'function' ? player.replaceUpcoming([id], [spare]) : null;
        const put = r && Array.isArray(r.ids) ? r.ids : [];
        if (!put.length && typeof player.dropUpcoming === 'function') player.dropUpcoming([id]);
        offer.added.delete(id);
        for (const x of put) offer.added.add(x);
        if (put.length && offer.current !== 'radio') mark(put, offer.why, offer.current);
        log(`suite : 👎 « ${(getTrack(id) || {}).title || id} » retiré${put.length ? ', remplacé' : ''}`);
        return put[0] || '';
    }

    const off = player.on(() => { check(); });
    return {
        check, refresh, stop: off, book, choices, choose, radio, suggested, dismiss,
        onChange: (fn) => { subs.add(fn); return () => subs.delete(fn); },
        /// How a song came: the book's card, else one of the lanes shown (a song with no badge only).
        why: (id) => (book && book.why(id)) || (offer && !(book && book.by(id)) && offer.why[id]) || null,
        get played() { return played.slice(); },
    };
}
