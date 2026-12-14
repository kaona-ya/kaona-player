// Who made a record (Lucas, 13 Nov.: « qui a produit, mixé, masterisé,
// d'après les relations de différentes sources »: he produces music himself
// and wants to find music by its producers and engineers too).
//
// Sources, merged into one list per album:
//   - MusicBrainz's relationships (through the app's one MusicBrainz queue,
//     musicbrainz.js): the release's own (producer, mix, mastering,
//     recording… of the whole album), each recording's (its producer, the
//     instruments, the vocals) and each work's (writer, composer, lyricist,
//     arranger). Two requests for an album: its release found by artist and
//     title, then read with its relationships.
//   - The user's own servers: Jellyfin's People (the files' tags: Composer,
//     Producer, Mixer, Engineer…), OpenSubsonic's `contributors` (Navidrome).
//   - Discogs has rich credits but wants a token, never on a device:
//     `discogs` is the hook for a kaona-api route (the token stays there, as
//     for /v1/discogs/similar), parseDiscogsCredits reads its `extraartists`.
//
// Asked lazily: when an album page or a song's sheet opens, one album at a
// time, never a list ahead. What was found, or that nothing was, is kept on
// the device (`credits:a:<key>`: the key comes from the artist and the title,
// so the same album from two sources shares it), with an index of the names
// in each (`credits:index`): a person's page (credits-view.js) reads only
// the albums that name them.

import { fold, normalizeTitle, artistNames, isUnknownArtist, cleanTitle } from './match.js';
import { sharedMusicBrainz, mbPhrase } from '../sources/musicbrainz.js';

const DAY = 86400000;
const FOUND_MS = 60 * DAY;   // credits found: read again two months later
const NONE_MS = 14 * DAY;    // nothing found: asked again two weeks later
const RETRY_MS = 3600000;    // MusicBrainz busy or away: an hour
const MAX_PER_LIST = 120;
const KEY = 'credits:a:';
const INDEX = 'credits:index';
const RELEASE_INC = ['artist-credits', 'recordings', 'artist-rels', 'recording-level-rels', 'work-rels', 'work-level-rels'];
const RECORDING_INC = ['artist-rels', 'work-rels', 'work-level-rels'];

/// The roles, in the order the screens list them.
export const ROLES = ['producer', 'mix', 'mastering', 'engineer', 'recording', 'writer', 'composer', 'lyricist', 'arranger', 'remixer', 'performer'];
/// The few notes that are words of ours (the others are MusicBrainz's instrument names).
export const NOTE_KEYS = ['executive', 'co', 'additional', 'assistant'];

// MusicBrainz relationship types (artist → release, recording or work) to roles.
const MB_ROLES = {
    producer: 'producer',
    mix: 'mix',
    mastering: 'mastering',
    engineer: 'engineer', audio: 'engineer', sound: 'engineer', balance: 'engineer', editor: 'engineer',
    recording: 'recording',
    arranger: 'arranger', 'instrument arranger': 'arranger', 'vocal arranger': 'arranger', orchestrator: 'arranger',
    remixer: 'remixer',
    writer: 'writer', composer: 'composer', lyricist: 'lyricist', librettist: 'lyricist',
    instrument: 'performer', vocal: 'performer', performer: 'performer', programming: 'performer',
    conductor: 'performer', 'performing orchestra': 'performer', 'chorus master': 'performer',
};
const PERFORMER_NOTES = { conductor: 'conductor', 'performing orchestra': 'orchestra', 'chorus master': 'chorus master' };

function noteOf(rel) {
    const attrs = Array.isArray(rel.attributes) ? rel.attributes.map(String) : [];
    if (MB_ROLES[rel.type] === 'performer') {
        if (PERFORMER_NOTES[rel.type]) return PERFORMER_NOTES[rel.type];
        if (rel.type === 'programming') return ['programming', ...attrs].join(', ');
        if (rel.type === 'vocal') return attrs.length ? attrs.join(', ') : 'vocals';
        return attrs.join(', ');
    }
    return NOTE_KEYS.find((k) => attrs.includes(k)) || '';
}

// An album's people, each once: by MBID when there is one, else by name (a
// server's « Mike Dean » and MusicBrainz's are one person on one album).
function people(list = []) {
    const out = list.map((p) => [String(p[0]), p[1] || '']);
    const byName = new Map();
    out.forEach((p, i) => { const k = fold(p[0]); byName.set(k, [...(byName.get(k) || []), i]); });
    return {
        list: out,
        add(name, mbid = '') {
            const k = fold(name);
            if (!k) return -1;
            const idx = byName.get(k) || [];
            let i = mbid ? idx.find((j) => out[j][1] === mbid) : idx[0];
            if (i === undefined && mbid) i = idx.find((j) => !out[j][1]);
            if (i !== undefined) { if (mbid && !out[i][1]) out[i][1] = mbid; return i; }
            out.push([String(name).trim(), mbid || '']);
            byName.set(k, [...idx, out.length - 1]);
            return out.length - 1;
        },
    };
}

const creditKey = (c) => `${c[0]}|${c[1]}|${c[2] || ''}`;
function push(list, seen, role, pi, note = '') {
    if (!role || pi < 0 || list.length >= MAX_PER_LIST) return;
    const c = note ? [role, pi, note] : [role, pi];
    const k = creditKey(c);
    if (seen.has(k)) return;
    seen.add(k);
    list.push(c);
}

function addRelations(ppl, list, seen, relations) {
    for (const x of relations || []) {
        if (!x || x['target-type'] !== 'artist' || !x.artist || !x.artist.name) continue;
        const role = MB_ROLES[x.type];
        if (role) push(list, seen, role, ppl.add(x.artist.name, x.artist.id || ''), noteOf(x));
    }
}
// A recording's own credits and those of the works it performs.
function recordingCredits(ppl, rec) {
    const list = [];
    const seen = new Set();
    addRelations(ppl, list, seen, rec && rec.relations);
    for (const x of (rec && rec.relations) || []) if (x && x['target-type'] === 'work' && x.work) addRelations(ppl, list, seen, x.work.relations);
    return list;
}

/// A MusicBrainz release read with RELEASE_INC, as an entry: { mb, people:
/// [[name, mbid]], album: [[role, person, note?]], tracks: [{ title, d, n, c }] }.
export function parseRelease(rel) {
    if (!rel || typeof rel !== 'object') return null;
    const ppl = people();
    const album = [];
    addRelations(ppl, album, new Set(), rel.relations);
    const tracks = [];
    for (const m of rel.media || []) {
        for (const t of (m && m.tracks) || []) {
            const rec = (t && t.recording) || {};
            tracks.push({ title: (t && t.title) || rec.title || '', d: m.position || 1, n: (t && t.position) || 0, c: recordingCredits(ppl, rec) });
        }
    }
    return { mb: rel.id || '', people: ppl.list, album, tracks };
}

/// A MusicBrainz recording read with RECORDING_INC (a song with no album), as an entry of one song.
export function parseRecording(rec) {
    if (!rec || typeof rec !== 'object') return null;
    const ppl = people();
    return { mb: '', rec: rec.id || '', people: ppl.list, album: [], tracks: [{ title: rec.title || '', d: 1, n: 1, c: recordingCredits(ppl, rec) }] };
}

// ----- The user's servers ------------------------------------------------------

const SERVER_ROLES = {
    producer: 'producer', mixer: 'mix', mix: 'mix', mastering: 'mastering', engineer: 'engineer',
    writer: 'writer', songwriter: 'writer', composer: 'composer', lyricist: 'lyricist',
    arranger: 'arranger', remixer: 'remixer', conductor: 'performer', performer: 'performer',
};

/// What a server says of a song's people, in our roles ([{ role, name, note }]
/// or null): OpenSubsonic's `contributors` ({ role, subRole, artist: { name } })
/// and `displayComposer`, Jellyfin's People ({ name, type, role }: the
/// instrument of a performer is its `role`).
export function serverCreditsOf(s) {
    if (!s || typeof s !== 'object') return null;
    const out = [];
    for (const c of Array.isArray(s.contributors) ? s.contributors : []) {
        const kind = String((c && c.role) || '').toLowerCase();
        const role = SERVER_ROLES[kind];
        const name = c && c.artist && c.artist.name;
        if (role && name) out.push({ role, name, note: role === 'performer' ? (kind === 'conductor' ? 'conductor' : String(c.subRole || '')) : '' });
    }
    if (s.displayComposer && !out.some((c) => c.role === 'composer')) {
        for (const name of String(s.displayComposer).split(/\s*(?:;|\/|•|,)\s*/).filter(Boolean)) out.push({ role: 'composer', name, note: '' });
    }
    for (const p of Array.isArray(s.people) ? s.people : []) {
        const kind = String((p && (p.type || p.Type)) || '').toLowerCase();
        const role = SERVER_ROLES[kind];
        const name = p && (p.name || p.Name);
        if (role && name) out.push({ role, name, note: role === 'performer' ? (kind === 'conductor' ? 'conductor' : String(p.role || p.Role || '')) : '' });
    }
    return out.length ? out : null;
}

/// An album's songs with their server credits ([{ title, track, disc, credits }]) as an entry.
export function serverEntry(songs, src = 'server') {
    const ppl = people();
    const tracks = [];
    for (const s of songs || []) {
        const list = (s && s.credits) || [];
        if (!list.length) continue;
        const c = [];
        const seen = new Set();
        for (const x of list) push(c, seen, x.role, ppl.add(x.name), x.note || '');
        tracks.push({ title: s.title || '', d: s.disc || 1, n: s.track || 0, c });
    }
    return tracks.length ? { mb: '', people: ppl.list, album: [], tracks, src: [src] } : null;
}

// ----- Discogs (a hook: kaona-api holds the token) ------------------------------

const DISCOGS_ROLES = [
    [/^executive[- ]producer/, 'producer', 'executive'],
    [/^co[- ]?producer/, 'producer', 'co'],
    [/^(additional )?produc/, 'producer', ''],
    [/^mix/, 'mix', ''],
    [/^master/, 'mastering', ''],
    [/^record/, 'recording', ''],
    [/engineer/, 'engineer', ''],
    [/^written|^songwriter|^writer/, 'writer', ''],
    [/^compos|^music by/, 'composer', ''],
    [/^lyric|^words by/, 'lyricist', ''],
    [/^arrang|^orchestrat/, 'arranger', ''],
    [/^remix/, 'remixer', ''],
];
const discogsName = (s) => String(s || '').replace(/\*$/, '').replace(/\s+\(\d+\)$/, '').trim();

/// A Discogs release's `extraartists` ({ name, anv, role }: « Mixed By,
/// Producer [Additional] ») in our roles: [{ role, name, note }].
export function parseDiscogsCredits(extraartists) {
    const out = [];
    for (const x of Array.isArray(extraartists) ? extraartists : []) {
        const name = discogsName(x && (x.anv || x.name));
        if (!name) continue;
        for (const part of String((x && x.role) || '').split(',')) {
            const bare = part.replace(/\[[^\]]*\]/g, '').trim().toLowerCase();
            const extra = (/\[([^\]]*)\]/.exec(part) || [])[1] || '';
            const hit = DISCOGS_ROLES.find(([re]) => re.test(bare));
            if (!hit) continue;
            const note = hit[2] || NOTE_KEYS.find((k) => extra.toLowerCase().includes(k)) || '';
            out.push({ role: hit[1], name, note });
        }
    }
    return out;
}
function discogsEntry(credits) {
    const list = Array.isArray(credits) ? credits : parseDiscogsCredits(credits && credits.extraartists);
    if (!list.length) return null;
    const ppl = people();
    const album = [];
    const seen = new Set();
    for (const x of list) push(album, seen, x.role, ppl.add(x.name), x.note || '');
    return { mb: '', people: ppl.list, album, tracks: [], src: ['discogs'] };
}

// ----- Merging and reading -------------------------------------------------------

// A song of an entry: by its title, else by its place (disc, number).
function findTrack(tracks, { title = '', d = 1, n = 0 } = {}) {
    const want = normalizeTitle(title);
    if (want) {
        const hit = tracks.find((t) => normalizeTitle(t.title) === want);
        if (hit) return hit;
    }
    return n > 0 ? tracks.find((t) => t.n === n && (t.d || 1) === (d || 1)) || null : null;
}

/// Two entries as one: each person once (the MBID kept), each credit once.
export function mergeEntries(a, b) {
    if (!a) return b || null;
    if (!b) return a;
    const ppl = people(a.people);
    const pi = (i) => ppl.add(b.people[i][0], b.people[i][1]);
    const album = [...a.album];
    const seenA = new Set(album.map(creditKey));
    for (const c of b.album) push(album, seenA, c[0], pi(c[1]), c[2] || '');
    const tracks = a.tracks.map((t) => ({ ...t, c: [...t.c] }));
    for (const tb of b.tracks) {
        let ta = findTrack(tracks, tb);
        if (!ta) { ta = { title: tb.title, d: tb.d, n: tb.n, c: [] }; tracks.push(ta); }
        const seen = new Set(ta.c.map(creditKey));
        for (const c of tb.c) push(ta.c, seen, c[0], pi(c[1]), c[2] || '');
    }
    return { ...a, mb: a.mb || b.mb || '', people: ppl.list, album, tracks, src: [...new Set([...(a.src || []), ...(b.src || [])])] };
}

// Role -> person -> what they did, in ROLES' order, each person once.
function grouped(entry, lists) {
    const byRole = new Map();
    for (const { credits, album, track } of lists) {
        for (const [role, i, note] of credits || []) {
            if (!entry.people[i]) continue;
            if (!byRole.has(role)) byRole.set(role, new Map());
            const m = byRole.get(role);
            if (!m.has(i)) m.set(i, { album: false, tracks: new Set(), notes: new Set() });
            const x = m.get(i);
            if (album) x.album = true;
            if (track != null) x.tracks.add(track);
            // Each instrument once, whatever order each song listed them in.
            if (note) for (const part of String(note).split(/\s*,\s*/)) if (part) x.notes.add(part);
        }
    }
    return ROLES.filter((r) => byRole.has(r)).map((role) => ({
        role,
        people: [...byRole.get(role).entries()]
            .map(([i, x]) => ({ name: entry.people[i][0], mbid: entry.people[i][1] || '', album: x.album, tracks: x.tracks.size, notes: [...x.notes] }))
            .sort((p, q) => (Number(q.album) - Number(p.album)) || (q.tracks - p.tracks) || p.name.localeCompare(q.name)),
    }));
}

/// An album's credits by role: each person once, with what they did on the
/// whole album (`album`) or on how many of its songs (`tracks`), and their
/// notes (instruments, « executive »). [] when nothing is known.
export function albumCredits(entry) {
    if (!entry || !Array.isArray(entry.people)) return [];
    return grouped(entry, [
        { credits: entry.album, album: true },
        ...(entry.tracks || []).map((t, i) => ({ credits: t.c, track: i })),
    ]);
}

/// A song's credits by role: its own (recording, works), then the album's.
export function trackCredits(entry, track) {
    if (!entry || !Array.isArray(entry.people) || !track) return [];
    const t = findTrack(entry.tracks || [], { title: track.title, d: track.discNo || track.disc || 1, n: track.trackNo || track.track || 0 });
    return grouped(entry, [{ credits: t ? t.c : [], track: 0 }, { credits: entry.album, album: true }]);
}

/// What `who` ({ name, mbid }) did on an album: the roles on the whole album,
/// on each song, all of them; null when they are not credited there. With an
/// MBID, a namesake of another MBID is someone else.
export function personOn(entry, who) {
    if (!entry || !who || !who.name) return null;
    const k = fold(who.name);
    const mine = new Set();
    (entry.people || []).forEach((p, i) => { if (who.mbid && p[1] ? p[1] === who.mbid : fold(p[0]) === k) mine.add(i); });
    if (!mine.size) return null;
    const album = new Set((entry.album || []).filter((c) => mine.has(c[1])).map((c) => c[0]));
    const tracks = [];
    for (const t of entry.tracks || []) {
        const roles = new Set((t.c || []).filter((c) => mine.has(c[1])).map((c) => c[0]));
        if (roles.size) tracks.push({ title: t.title, roles: ROLES.filter((r) => roles.has(r)) });
    }
    if (!album.size && !tracks.length) return null;
    const all = new Set([...album, ...tracks.flatMap((t) => t.roles)]);
    return { album: ROLES.filter((r) => album.has(r)), tracks, roles: ROLES.filter((r) => all.has(r)) };
}

// The folded names of an entry, for the index: '|rick rubin|mike dean|'.
const namesOf = (entry) => '|' + [...new Set((entry.people || []).map((p) => fold(p[0])).filter(Boolean))].join('|') + '|';

// ----- Finding the release ----------------------------------------------------------

// « (Deluxe Edition) », « [Remastered 2011] », « - Expanded »: the same album.
const EDITION = /\b(deluxe|edition|expanded|anniversary|remaster(ed)?|remasteris(e|é)e?|bonus|version|explicit|special|collector'?s?|reissue|standard|digital|extended|super|limited|anniversaire)\b/i;
export function stripEdition(title) {
    return String(title || '')
        .replace(/\s*[([]([^()[\]]*)[)\]]/g, (all, inner) => (EDITION.test(inner) ? '' : all))
        .replace(/\s+[-–—]\s+[^-–—]*$/, (all) => (EDITION.test(all) ? '' : all))
        .trim();
}

/// The key of an album on the device: its first artist and its title, folded
/// (« Daft Punk » + « Discovery (Deluxe) » → 'daft punk|discovery').
export function albumKey(artist, title) {
    const t = normalizeTitle(stripEdition(title));
    if (!t) return '';
    const who = isUnknownArtist(artist) ? 'various' : (artistNames(artist)[0] || fold(artist));
    return `${who}|${t}`;
}

const creditNames = (credit) => (credit || []).flatMap((c) => [c && c.name, c && c.artist && c.artist.name]).filter(Boolean).flatMap(artistNames);
const VARIOUS = /^(various artists|artistes divers|divers|va)$/;
// An album of nobody known (« Artiste inconnu »): its title alone would find someone else's.
const nobody = (artist) => isUnknownArtist(artist) && !VARIOUS.test(fold(artist));

/// Among a release search's answers, the one that is this album: same title
/// (an edition's words aside) and artist, the same number of songs first,
/// then an official one, then its year. Null when none is.
export function pickRelease(releases, { artist = '', title = '', trackCount = 0, year = 0 } = {}) {
    const want = normalizeTitle(title);
    const loose = normalizeTitle(stripEdition(title));
    const names = artistNames(artist);
    let best = null;
    for (const r of releases || []) {
        if (!r || !r.id || (r.score != null && r.score < 80)) continue;
        const rt = normalizeTitle(r.title);
        if (rt !== want && rt !== loose && normalizeTitle(stripEdition(r.title)) !== loose) continue;
        // A compilation is credited to « Various Artists » there too.
        if (!names.length && !(r['artist-credit'] || []).some((c) => VARIOUS.test(fold(c && (c.name || (c.artist && c.artist.name)))))) continue;
        const credit = creditNames(r['artist-credit']);
        if (names.length && !names.some((n) => credit.includes(n))) continue;
        let s = (r.score || 0) / 100;
        const n = Number(r['track-count']) || 0;
        if (trackCount && n === trackCount) s += 4;
        else if (trackCount && n && Math.abs(n - trackCount) <= 2) s += 1;
        if (r.status === 'Official') s += 2;
        else if (r.status === 'Bootleg' || r.status === 'Pseudo-Release') s -= 3;
        if (year && String(r.date || '').startsWith(String(year))) s += 1;
        if (rt === want) s += 0.5;
        if (!best || s > best.s) best = { r, s };
    }
    return best ? best.r : null;
}

/// Among a recording search's answers, this song: same title and artist, its
/// length within 5 % when both are known.
export function pickRecording(recordings, { artist = '', title = '', durationMs = 0 } = {}) {
    const want = normalizeTitle(title);
    const names = artistNames(artist);
    let best = null;
    for (const r of recordings || []) {
        if (!r || !r.id || (r.score != null && r.score < 85) || normalizeTitle(r.title) !== want) continue;
        const credit = creditNames(r['artist-credit']);
        if (names.length && !names.some((n) => credit.includes(n))) continue;
        if (durationMs > 0 && r.length > 0 && Math.abs(r.length - durationMs) > durationMs * 0.05) continue;
        const s = (r.score || 0) / 100 + (r.length > 0 ? 0.5 : 0);
        if (!best || s > best.s) best = { r, s };
    }
    return best ? best.r : null;
}

const firstArtist = (artist) => String(artist || '').split(/,|&| feat\.? | ft\.? /i)[0].trim();

// ----- The service --------------------------------------------------------------------

/// `discogs`: ({ artist, album }) => promise of [{ role, name, note }] (or of
/// { extraartists }), or null; kaona-api's route when it has one.
export function createCredits({ db, library = null, fetchImpl, mb = null, discogs = null, now = () => Date.now(), maxKept = 0 } = {}) {
    const brainz = mb || sharedMusicBrainz({ fetchImpl });
    const memory = new Map();   // key -> entry
    const running = new Map();  // key -> promise
    // A browser keeps a few MB in all (local-db.js): fewer albums there.
    const cap = maxKept || (db && db.small ? 80 : 2000);
    let index = null;
    let indexTimer = null;

    const online = async () => !!(await db.settings.get('credits:online', true).catch(() => true));
    const offline = () => !!(library && library.offlineNow);

    async function loadIndex() {
        if (!index) index = (await db.settings.get(INDEX, null).catch(() => null)) || {};
        return index;
    }
    function saveIndex() {
        clearTimeout(indexTimer);
        indexTimer = setTimeout(() => { db.settings.set(INDEX, index).catch(() => {}); }, 600);
    }
    async function read(key) {
        if (memory.has(key)) return memory.get(key);
        const e = await db.settings.get(KEY + key, null).catch(() => null);
        if (e) memory.set(key, e);
        return e;
    }
    async function write(key, entry, albumId = '') {
        memory.set(key, entry);
        await db.settings.set(KEY + key, entry).catch(() => {});
        const idx = await loadIndex();
        const prev = idx[key] || {};
        idx[key] = { at: entry.at, ids: [...new Set([...(prev.ids || []), albumId].filter(Boolean))].slice(-6), title: entry.title || '', artist: entry.artist || '', n: namesOf(entry) };
        const keys = Object.keys(idx);
        if (keys.length > cap) {
            keys.sort((x, y) => (idx[x].at || 0) - (idx[y].at || 0));
            for (const k of keys.slice(0, keys.length - cap)) {
                delete idx[k];
                memory.delete(k);
                db.settings.set(KEY + k, null).catch(() => {});
            }
        }
        saveIndex();
    }
    // Another id of the same album (another source): the person's page finds it there too.
    async function touch(key, albumId) {
        if (!albumId) return;
        const idx = await loadIndex();
        const it = idx[key];
        if (it && !(it.ids || []).includes(albumId)) { it.ids = [...(it.ids || []), albumId].slice(-6); saveIndex(); }
    }
    function fresh(e, mbOn) {
        if (!e) return false;
        if (mbOn && !e.mbAsked) return false;
        if (e.retry) return now() - e.at < RETRY_MS;
        return now() - e.at < (e.none ? NONE_MS : FOUND_MS);
    }
    const hasCredits = (e) => !!e && ((e.album && e.album.length > 0) || (e.tracks || []).some((t) => t.c && t.c.length));

    // What the album's own server says (free: asked even with MusicBrainz off).
    async function serverPart(album, tracks) {
        if (album.source === 'sub' && album.serverId && album.subId && library && typeof library.clientOf === 'function') {
            const c = library.clientOf(album.serverId);
            if (c && typeof c.albumPeople === 'function') {
                const songs = await c.albumPeople(album.subId);
                return serverEntry((songs || []).map((s) => ({ ...s, credits: serverCreditsOf({ people: s.people }) || [] })), c.kind || 'server');
            }
        }
        const withCredits = (tracks || []).filter((t) => t && Array.isArray(t.serverCredits) && t.serverCredits.length);
        return withCredits.length ? serverEntry(withCredits.map((t) => ({ title: t.title, track: t.trackNo, disc: t.discNo, credits: t.serverCredits })), 'subsonic') : null;
    }
    async function musicbrainzPart(album, tracks, priority) {
        if (nobody(album.artist)) return null;
        const by = isUnknownArtist(album.artist) ? '' : ` AND artist:${mbPhrase(firstArtist(album.artist))}`;
        const found = await brainz.search('release', `release:${mbPhrase(album.title)}${by}`, { limit: 10, priority });
        const r = pickRelease(found && found.releases, { artist: album.artist, title: album.title, trackCount: (tracks && tracks.length) || album.trackCount || 0, year: album.year || 0 });
        if (!r) return null;
        const part = parseRelease(await brainz.lookup('release', r.id, RELEASE_INC, { priority }));
        return part ? { ...part, src: ['musicbrainz'] } : null;
    }

    async function build(key, { title, artist }, parts, { mbAsked, failed, stale, albumId }) {
        const merged = parts.filter(Boolean).reduce((acc, p) => mergeEntries(acc, p), null);
        const entry = {
            v: 1, at: now(), title, artist: artist || '',
            mb: (merged && merged.mb) || '', ...(merged && merged.rec ? { rec: merged.rec } : {}),
            src: (merged && merged.src) || [], people: merged ? merged.people : [], album: merged ? merged.album : [], tracks: merged ? merged.tracks : [],
            none: !hasCredits(merged), mbAsked, ...(failed ? { retry: true } : {}),
        };
        // MusicBrainz away this time: what was known stays.
        if (failed && stale && hasCredits(stale) && !hasCredits(entry)) return stale;
        // MusicBrainz off and nothing from the servers: nothing worth keeping.
        if (!mbAsked && !hasCredits(entry)) return entry;
        await write(key, entry, albumId);
        return entry;
    }

    /// An album's credits (its page, a song's sheet): kept, or asked now.
    /// `album`: { id, title, artist, year, source, serverId, subId, service, trackCount };
    /// `tracks`: its songs in the library (their number, their servers' credits).
    async function forAlbum(album, tracks = [], { force = false, priority = 'high' } = {}) {
        if (!album || !album.title || album.service === 'soundcloud') return null;
        const key = albumKey(album.artist, album.title);
        if (!key) return null;
        const mbOn = (await online()) && !offline();
        const kept = await read(key);
        if (!force && fresh(kept, mbOn)) { touch(key, album.id).catch(() => {}); return kept; }
        if (running.has(key)) return running.get(key);
        const job = (async () => {
            let failed = false;
            const srv = await serverPart(album, tracks).catch(() => null);
            let mbPart = null;
            if (mbOn) {
                try { mbPart = await musicbrainzPart(album, tracks, priority); } catch { failed = true; }
            }
            let dg = null;
            if (discogs && mbOn) {
                try { const r = await discogs({ artist: album.artist, album: album.title }); dg = r ? discogsEntry(r) : null; } catch { /* no route yet */ }
            }
            return build(key, album, [mbPart, srv, dg], { mbAsked: mbOn, failed, stale: kept, albumId: album.id });
        })();
        running.set(key, job);
        const done = () => running.delete(key);
        job.then(done, done);
        return job;
    }

    /// A song with no album known to MusicBrainz (a SoundCloud upload): its recording's credits.
    async function forRecording(track, { force = false, priority = 'high' } = {}) {
        const key = 'r:' + albumKey(track.artist, cleanTitle(track.title));
        if (key === 'r:') return null;
        const mbOn = (await online()) && !offline();
        const kept = await read(key);
        if (!force && fresh(kept, mbOn)) return kept;
        if (!mbOn) return kept || null;
        if (running.has(key)) return running.get(key);
        if (nobody(track.artist)) return kept || null;
        const job = (async () => {
            let part = null;
            let failed = false;
            try {
                const by = isUnknownArtist(track.artist) ? '' : ` AND artist:${mbPhrase(firstArtist(track.artist))}`;
                const found = await brainz.search('recording', `recording:${mbPhrase(cleanTitle(track.title))}${by}`, { limit: 10, priority });
                const r = pickRecording(found && found.recordings, { artist: track.artist, title: track.title, durationMs: track.durationMs || 0 });
                if (r) { part = parseRecording(await brainz.lookup('recording', r.id, RECORDING_INC, { priority })); if (part) part.src = ['musicbrainz']; }
            } catch { failed = true; }
            return build(key, { title: track.title, artist: track.artist }, [part], { mbAsked: true, failed, stale: kept, albumId: '' });
        })();
        running.set(key, job);
        const done = () => running.delete(key);
        job.then(done, done);
        return job;
    }

    /// A song's credits (its sheet): its album's when it has one, else its
    /// recording's. → { entry, list } (list: trackCredits).
    async function forTrack(track, { priority = 'high' } = {}) {
        if (!track || !track.title) return { entry: null, list: [] };
        let entry = null;
        const album = track.albumKey && library && typeof library.albumById === 'function' ? library.albumById(track.albumKey) : null;
        if (album || track.album) {
            const a = album || { id: track.albumKey || '', title: track.album, artist: track.albumArtist || track.artist, year: track.year || 0 };
            const tracks = album && library && typeof library.albumTracks === 'function' ? await library.albumTracks(album.id).catch(() => []) : [];
            entry = await forAlbum(a, tracks, { priority });
            const list = trackCredits(entry, track);
            if (list.length || (entry && !entry.none)) return { entry, list };
        }
        const rec = await forRecording(track, { priority });
        if (!rec) return { entry, list: [] };
        return { entry: rec, list: trackCredits(rec, track) };
    }

    /// Everything kept with a person ({ name, mbid }), album by album:
    /// [{ key, title, artist, ids, recording, album, tracks, roles }].
    async function person({ name, mbid = '' } = {}) {
        const k = fold(name);
        if (!k) return [];
        const idx = await loadIndex();
        const out = [];
        for (const [key, it] of Object.entries(idx)) {
            if (!it || !String(it.n || '').includes('|' + k + '|')) continue;
            const entry = await read(key);
            const on = entry && personOn(entry, { name, mbid });
            if (on) out.push({ key, title: it.title || entry.title, artist: it.artist || entry.artist, ids: it.ids || [], recording: key.startsWith('r:'), ...on });
        }
        return out.sort((a, b) => String(a.artist).localeCompare(String(b.artist)) || String(a.title).localeCompare(String(b.title)));
    }

    return {
        forAlbum, forTrack, forRecording, person,
        /// What is kept for an album, without asking anyone.
        cached: (album) => { const key = album ? albumKey(album.artist, album.title) : ''; return key ? read(key) : Promise.resolve(null); },
        keyOf: (album) => (album ? albumKey(album.artist, album.title) : ''),
    };
}
