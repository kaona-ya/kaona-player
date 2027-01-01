// Artists' own photos, instead of one of their album covers. In order:
//  1. his Jellyfin servers: their artists are matched by MusicBrainz, and they
//     are the library's own, so their photo is the right one;
//  2. kaona-api's verdict (GET /v1/music/artist-photo, signed in only): Deezer's
//     artist confirmed by a song or an album of his, from what this device
//     knows and from the account's own listens (its 20 000 last), so it may
//     confirm an artist this device has no song of; « none » (image null) is
//     not the last word: the checks below are asked too;
//  3. Deezer's public API, confirmed by a song or an album he played (a search
//     by name alone shows a famous namesake's face): its search for « <artist> <album> »
//     or « <artist> <title> » gives the very artist who made it, with his
//     picture; never the first namesake of a search by name alone;
//  4. TheAudioDB (a free, open music database: its public key), the photo of
//     the artist of exactly that name, kept only when one of its albums is one
//     he played.
// Only documented APIs: no web page is read for a photo (Last.fm's API has no
// artist photos any more, and its pages are not an API). Not Spotify's search: a search by name alone (and Spotify limits an app in
// development mode to a few calls).
// What « he played »: the library's albums of that artist, the songs of the
// listening log (noteArtistWork, app.js), and the song a card shows him for
// (artistPhoto's hint). Nothing confirms him: no photo; the card keeps the
// cover of a song of his (its fallback), else a neutral silhouette (img.is-none,
// theme.css). Answers are cached on the device: a photo for 30 days, « none »
// for a day; prefetch() warms the cache at start, so the cards show their photo
// at once instead of changing under the finger.
//
//   setupArtistPhotos({ kaona, fetchImpl, library })   once (app.js)
//   artistPhoto(el, name, fallback, hint)              a card's picture
//   noteArtistWork(name, { title, album })             a song he played
//   prefetchArtistPhotos(names)                        in the background
//   artistPhotoChoices(name), chooseArtistPhoto(name, url)
//                                  the photo picked by hand (a long press on
//                                  the artist's page): it follows the Kaona
//                                  ID (account-prefs.js copies CHOICE_KEY),
//                                  the cache of the photos found does not
//   hideArtistPhoto(name), resetArtistPhoto(name)
//                                  « Masquer l'image » (his cover or the
//                                  silhouette everywhere: a choice of its own in
//                                  CHOICE_KEY, so it follows the Kaolu Account too)
//                                  and « Réinitialiser l'image » (choice, mask
//                                  and cache forgotten, looked for again)
//   namedCover(q), knownCover(q), fillCover(el, q)
//                                  a song's or an album's cover known by name
//                                  only (the profile's Last.fm diary and tops):
//                                  Deezer, then iTunes, cached on the device

import { localChanged } from './prefs-bus.js';
import { t } from './i18n.js';

// v3 (8 Dec.): the photos found by a name alone are forgotten, every artist confirmed again by his songs.
const KEY = 'kaona:artist-photos-v3';
const CHOICE_KEY = 'kaona:artist-photo-choice'; // folded name -> url chosen by hand, or HIDDEN_PHOTO
/** « Masquer l'image »: kept with the photos chosen by hand. */
export const HIDDEN_PHOTO = 'kaona:none';
const AUDIODB = 'https://www.theaudiodb.com/api/v1/json/123/';
const HIT_MS = 30 * 24 * 3600 * 1000;
// A miss is asked again after a day.
const MISS_MS = 24 * 3600 * 1000;
const RETRY_MS = 10 * 60 * 1000; // no source answered: asked again after this
// A miss is kept only when marked with this version: a source that failed (a quota, a timeout) next to one
// that said « none » is not « nobody has a photo ». Unmarked misses are asked again; the version goes up when
// a source that may find more is added.
const MISS_VER = 5;
const PARALLEL = 3;

let cfg = null;
let cache = null;
let saveTimer = 0;
const queue = [];
let running = 0;
const waiting = new Map(); // name key -> [{ el, fallback }]
const queued = new Set();
const fronts = new Set(); // name keys asked for a card on screen (kaona-api's verdict has a larger budget for them)

const fold = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// A name without its punctuation and « the » (« The xx », « A$AP »).
const loose = (x) => fold(x).replace(/^the\s+/, '').replace(/[^\p{L}\p{N}]+/gu, '');
const sameName = (a, b) => { const x = fold(a); const y = fold(b); return !!x && !!y && (x === y || (!!loose(a) && loose(a) === loose(b))); };

function load() {
    if (cache) return cache;
    try { cache = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { cache = {}; }
    // The caches of before: photos found by a name alone (a namesake's face, « raphaël »).
    try { localStorage.removeItem('kaona:artist-photos'); localStorage.removeItem('kaona:artist-photos-v2'); } catch { /* private */ }
    return cache;
}
function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* full or private */ } }, 800);
}

/**
 * `works(name)` (optional): more { titles, albums } of that artist the user played, added to the library's
 * albums and to noteArtistWork's.
 */
export function setupArtistPhotos({ kaona, fetchImpl, library = null, works = null }) {
    cfg = { kaona, library, works, fetch: fetchImpl || ((...a) => fetch(...a)) };
    worksIndex = null;
}

// ----- What he played -------------------------------------------------------------------------------------------
// The library's albums (indexed again at most once a minute: albums() builds a new list at each call), the songs
// noted by noteArtistWork (the listening log, a card's song) and cfg.works.
const hints = new Map(); // folded name -> { titles: Set, albums: Set }
let worksIndex = null; // { at, byArtist: Map(folded name -> Set of album titles) }
const WORKS_INDEX_MS = 60 * 1000;
function libraryAlbumsOf(k) {
    const lib = cfg && cfg.library;
    if (!lib || typeof lib.albums !== 'function') return [];
    if (!worksIndex || Date.now() - worksIndex.at > WORKS_INDEX_MS) {
        const byArtist = new Map();
        try {
            for (const a of lib.albums() || []) {
                const ak = fold(a && a.artist);
                if (!ak || !a.title) continue;
                (byArtist.get(ak) || byArtist.set(ak, new Set()).get(ak)).add(String(a.title));
            }
        } catch { /* no library yet */ }
        worksIndex = { at: Date.now(), byArtist };
    }
    return [...(worksIndex.byArtist.get(k) || [])];
}

/** A song or an album of `name` the user played (or a card shows him for): it may confirm his photo. */
export function noteArtistWork(name, { title = '', album = '' } = {}) {
    const k = fold(name);
    if (!k || (!title && !album)) return;
    const w = hints.get(k) || hints.set(k, { titles: new Set(), albums: new Set() }).get(k);
    const before = w.titles.size + w.albums.size;
    if (title && bare(title)) w.titles.add(String(title));
    if (album && bare(album)) w.albums.add(String(album));
    while (w.titles.size > 12) w.titles.delete(w.titles.values().next().value);
    while (w.albums.size > 12) w.albums.delete(w.albums.values().next().value);
    // Something new to confirm him with: a sure miss made without it is asked again.
    const hit = load()[k];
    if (w.titles.size + w.albums.size > before && hit && !hit.url) { delete cache[k]; save(); }
}

/** { titles, albums } of `name` known here, a few of each: what may confirm his photo. */
export function artistWorks(name) {
    const k = fold(name);
    const titles = [];
    const albums = [];
    for (const a of libraryAlbumsOf(k)) albums.push(a);
    const h = hints.get(k);
    if (h) { titles.push(...h.titles); albums.push(...h.albums); }
    if (cfg && typeof cfg.works === 'function') {
        try { const w = cfg.works(name) || {}; titles.push(...(w.titles || [])); albums.push(...(w.albums || [])); } catch { /* none */ }
    }
    const pick = (list) => {
        const seen = new Set();
        const out = [];
        for (const x of list) { const b = bare(x); if (b && !seen.has(b)) { seen.add(b); out.push(String(x)); } }
        return out.slice(0, 6);
    };
    return { titles: pick(titles), albums: pick(albums) };
}

// A photo whose address did not load (a server reached by a VPN that is off, an image gone): its artist is
// asked again without Jellyfin.
const noJellyfin = new Set();
// Jellyfin waited for 4 seconds at most: an address that hangs held the whole queue of photos.
const JF_MS = 4000;
async function fromJellyfin(name) {
    if (noJellyfin.has(fold(name))) return '';
    let timer = 0;
    try {
        return await Promise.race([fromJellyfin0(name), new Promise((r) => { timer = setTimeout(() => r(''), JF_MS); })]);
    } finally { clearTimeout(timer); }
}
async function fromJellyfin0(name) {
    const lib = cfg.library;
    if (!lib || typeof lib.clientOf !== 'function') return '';
    for (const s of lib.servers || []) {
        if (s.kind !== 'jellyfin') continue;
        const c = lib.clientOf(s.id);
        if (!c || typeof c.artistImage !== 'function') continue;
        try { const url = await c.artistImage(name); if (url) return url; } catch { /* that server is down */ }
    }
    return '';
}

async function audioDb(name) {
    const res = await cfg.fetch(AUDIODB + 'search.php?s=' + encodeURIComponent(name), { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('TheAudioDB ' + res.status); // not an answer (a 429, a server down)
    const list = (await res.json()).artists || [];
    return list.find((a) => fold(a.strArtist) === fold(name)) || null;
}

// TheAudioDB's public key is limited (a 429): left aside a minute then, not counted as an answer.
let audioDbRestUntil = 0;

// TheAudioDB's artist of that name, kept only when one of its albums is one he played (it has one artist a name).
async function fromAudioDb(name, works) {
    if (!works.albums.length && !works.titles.length) return '';
    const a = await audioDb(name);
    if (!a || !a.strArtistThumb || !a.idArtist) return '';
    const res = await cfg.fetch(AUDIODB + 'album.php?i=' + encodeURIComponent(a.idArtist), { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('TheAudioDB ' + res.status);
    const theirs = ((await res.json()).album || []).map((x) => x && x.strAlbum).filter(Boolean);
    const mine = [...works.albums, ...works.titles]; // a single is an album named as its song
    return mine.some((w) => theirs.some((x) => sameTitle(x, w))) ? a.strArtistThumb : '';
}

// Deezer's « no picture » is a grey silhouette (an empty image hash): such an artist has no photo.
const deezerPicture = (a) => { const u = a && (a.picture_big || a.picture_medium); return u && !/\/images\/artist\/\/|\/artist\/\/\d/.test(u) ? u : ''; };

// Deezer allows 50 requests per 5 seconds: its calls spaced, and once more after a pause on its quota answer.
const DEEZER_GAP_MS = 130;
let deezerNext = 0;
/** Waits its turn: every Deezer request of the pictures goes through here, under its quota. */
export async function deezerTurn() {
    const now = Date.now();
    const at = Math.max(now, deezerNext);
    deezerNext = at + DEEZER_GAP_MS;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
}
async function deezerJson(url) {
    for (let i = 0; ; i++) {
        await deezerTurn();
        try {
            const res = await cfg.fetch(url, { headers: { Accept: 'application/json' } });
            if (!res.ok) throw new Error('Deezer ' + res.status);
            const body = await res.json();
            if (body.error) throw new Error('Deezer ' + (body.error.message || 'error')); // its quota answers 200
            return body;
        } catch (e) {
            if (i >= 1 || !/quota/i.test(String(e && e.message))) throw e;
            deezerNext = Math.max(deezerNext, Date.now() + 5500);
        }
    }
}

/**
 * The artist who made one of his albums or songs, as Deezer's search gives it: { url, artist } (`artist`: Deezer's
 * artist of that name who made it, photo or not), or { url: '' } when none of them is found under that name.
 * An album first (the library knows them), then songs; three searches at most.
 */
async function fromDeezer(name, works) {
    const asks = [
        ...works.albums.slice(0, 2).map((album) => ({ kind: 'album', work: album })),
        ...works.titles.slice(0, 2).map((title) => ({ kind: 'track', work: title })),
    ].slice(0, 3);
    let found = null;
    for (const { kind, work } of asks) {
        const body = await deezerJson(`https://api.deezer.com/search${kind === 'album' ? '/album' : ''}?limit=10&q=` + encodeURIComponent(`${name} ${work}`));
        const hits = (body.data || []).filter((x) => x && x.artist && sameName(x.artist.name, name) && sameTitle(x.title, work));
        const pictured = hits.find((x) => deezerPicture(x.artist));
        if (pictured) return { url: deezerPicture(pictured.artist), artist: pictured.artist };
        if (!found && hits[0]) found = hits[0].artist;
    }
    return { url: '', artist: found };
}

// kaona-api's verdict (GET /v1/music/artist-photo): signed in only. Its route takes 600 calls per 15 minutes; the
// background prefetch (hundreds of the library's artists) keeps half of them, a card on screen may take the rest.
// A failure (Deezer down: a 503, a quota: a 429, a kaona-api without the route: a 404, no network) is not « none »:
// the source rests, the others decide, and the miss is not kept for sure.
const SERVER_WINDOW_MS = 15 * 60 * 1000;
const SERVER_BUDGET = { back: 280, all: 560 };
let serverRestUntil = 0;
let serverCalls = []; // times of the calls of the last window
function serverReady(front) {
    const k = cfg && cfg.kaona;
    if (!k || typeof k.artistPhoto !== 'function') return false;
    if (typeof k.isSignedIn === 'function' && !k.isSignedIn()) return false;
    const now = Date.now();
    if (now < serverRestUntil) return false;
    serverCalls = serverCalls.filter((t) => now - t < SERVER_WINDOW_MS);
    return serverCalls.length < (front ? SERVER_BUDGET.all : SERVER_BUDGET.back);
}
// { url } (url '' when nothing confirms him), or null when the route did not answer.
async function fromServer(name, works) {
    serverCalls.push(Date.now());
    try {
        const r = await cfg.kaona.artistPhoto(name, { titles: works.titles.slice(0, 5), albums: works.albums.slice(0, 5) });
        return { url: (r && r.confirmed !== false && r.image) || '' };
    } catch (e) {
        const status = e && e.status;
        serverRestUntil = Date.now() + (status === 404 ? 6 * 3600 * 1000 : status === 429 ? SERVER_WINDOW_MS : 10 * 60 * 1000);
        return null;
    }
}

// { url, answered }: answered is true only when every source asked said « none » (none failed: no
// network, a quota, a server down), so that « nothing » is taken for sure only then. Nothing he played to
// confirm him with: « none » for sure (until noteArtistWork brings a song). `front`: a card on screen.
async function look(name, { front = false } = {}) {
    let answered = true;
    const works = artistWorks(name);
    const any = works.titles.length + works.albums.length > 0;
    try { const url = await fromJellyfin(name); if (url) return { url, answered: true }; } catch { /* says nothing when down */ }
    // kaona-api knows the account's listens: it may confirm him with no song of his here (a card on screen only
    // then, the prefetch does not ask for artists this device knows nothing of).
    if ((any || front) && serverReady(front)) {
        const r = await fromServer(name, works);
        if (r && r.url) return { url: r.url, answered: true };
        if (!r) answered = false;
    }
    if (!any) return { url: '', answered };
    try {
        const r = await fromDeezer(name, works);
        if (r.url) return { url: r.url, answered: true };
    } catch { answered = false; }
    if (Date.now() >= audioDbRestUntil) {
        try { const url = await fromAudioDb(name, works); if (url) return { url, answered: true }; } catch (e) {
            if (/429/.test(String(e && e.message))) audioDbRestUntil = Date.now() + 60 * 1000;
            answered = false;
        }
    } else answered = false;
    return { url: '', answered };
}

// A cached answer still good: a photo for 30 days, a sure miss (of this version) for a day.
function fresh(hit, now = Date.now()) {
    if (!hit) return false;
    if (hit.url) return now - hit.at < HIT_MS;
    return hit.v === MISS_VER && now - hit.at < MISS_MS;
}

function pump() {
    while (running < PARALLEL && queue.length) {
        const name = queue.shift();
        const k = fold(name);
        const front = fronts.has(k);
        fronts.delete(k);
        running++;
        look(name, { front }).then(({ url, answered }) => {
            const known = (load()[k] || {}).url || '';
            const now = Date.now();
            // A photo found before is never erased; the next try only waits:
            // 10 minutes when no source answered, 7 days when none has it any more.
            if (url) load()[k] = { url, at: now };
            else if (!answered) load()[k] = { url: known, at: now - (known ? HIT_MS : MISS_MS) + RETRY_MS, v: MISS_VER };
            else if (known) load()[k] = { url: known, at: now - HIT_MS + MISS_MS };
            else load()[k] = { url: '', at: now, v: MISS_VER };
            save();
            // Shown: no longer watched (show() may replace a placeholder, so first). Taken out of `waiting` here,
            // in the same task: a card drawn between this and finally() was dropped unanswered.
            const list = waiting.get(k) || [];
            waiting.delete(k);
            for (const w of list) { if (io) io.unobserve(w.el); if (url || known) show(w.el, url || known); else noPhoto(w.el, w.fallback); }
        }).catch(() => {}).finally(() => { queued.delete(k); running--; pump(); });
    }
}

// `front`: on screen now, asked before the background prefetch (hundreds of the library's artists).
function want(name, front = false) {
    const k = fold(name);
    if (!k) return;
    if (front) fronts.add(k);
    if (queued.has(k)) return;
    queued.add(k);
    if (front) queue.unshift(name); else queue.push(name);
}

// The picture in place, faded in once loaded (no flash of a wrong one).
// A detached <img> is filled too (20 Nov.: the profile builds its pictures before putting them on the page, and
// every artist whose photo was in the cache kept his initial: only a placeholder to replace needs a parent).
function show(el, url) {
    if (!el || (el.tagName !== 'IMG' && !el.isConnected && !el.parentNode)) return;
    let img = el;
    if (el.tagName !== 'IMG') {
        img = document.createElement('img');
        img.className = el.className.replace(/\bart--empty\b/, '').trim();
        img.alt = '';
        img.decoding = 'async';
        el.replaceWith(img);
    }
    img.classList.remove('is-pending');
    if (!url) { img.classList.add('is-none'); return; }
    if (img.getAttribute('src') === url) return;
    img.classList.add('is-fading');
    img.onload = () => img.classList.remove('is-fading');
    img.onerror = () => {
        img.classList.remove('is-fading');
        // A photo of the cache that does not load: forgotten, its artist asked again (without Jellyfin).
        const name = el.dataset && el.dataset.artistPhoto || img.dataset.artistPhoto;
        const k = fold(name);
        if (!k || noJellyfin.has(k)) { img.classList.add('is-none'); return; }
        noJellyfin.add(k);
        const hit = load()[k];
        if (hit && hit.url === url) { delete load()[k]; save(); }
        (waiting.get(k) || waiting.set(k, []).get(k)).push({ el: img, fallback: '' });
        want(name, true);
        pump();
    };
    if (el.dataset && el.dataset.artistPhoto && !img.dataset.artistPhoto) img.dataset.artistPhoto = el.dataset.artistPhoto;
    img.src = url;
}

const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver((entries) => {
    for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        const name = e.target.dataset.artistPhoto;
        const k = fold(name);
        // Answered meanwhile (the prefetch, or a photo chosen by hand): shown, not asked again (it was left
        // as a blank placeholder).
        const hit = load()[k];
        const chosen = choices()[k];
        if (chosen || fresh(hit)) {
            const w = (waiting.get(k) || []).find((x) => x.el === e.target);
            const fallback = w ? w.fallback : '';
            show(e.target, chosen === HIDDEN_PHOTO ? fallback : (chosen || hit.url || fallback));
            continue;
        }
        // Moved to the front: what is on screen first; not queued yet, put first too.
        const i = queue.findIndex((n) => fold(n) === k);
        if (i > 0) queue.unshift(...queue.splice(i, 1));
        want(name, true);
    }
    pump();
}, { rootMargin: '400px', scrollMargin: '400px' }) : null;

function choices() {
    try { return JSON.parse(localStorage.getItem(CHOICE_KEY) || '{}') || {}; } catch { return {}; }
}

/// Every photo of an artist the sources have, for choosing one by hand:
/// [{ url, from }], the one shown now first.
export async function artistPhotoChoices(name) {
    if (!cfg) return [];
    const out = [];
    const add = (url, from) => { if (url && !out.some((x) => x.url === url)) out.push({ url, from }); };
    const lib = cfg && cfg.library;
    const jobs = [];
    for (const s of (lib && lib.servers) || []) {
        if (s.kind !== 'jellyfin') continue;
        const c = lib.clientOf(s.id);
        if (c && typeof c.artistImages === 'function') jobs.push(c.artistImages(name).then((l) => l.map((u) => ['Jellyfin', u])).catch(() => []));
    }
    jobs.push(audioDb(name).then((a) => (a ? ['strArtistThumb', 'strArtistWideThumb', 'strArtistFanart', 'strArtistFanart2', 'strArtistFanart3', 'strArtistFanart4', 'strArtistCutout'].map((k) => ['TheAudioDB', a[k]]) : [])).catch(() => []));
    jobs.push(cfg.fetch('https://api.deezer.com/search/artist?limit=10&q=' + encodeURIComponent(name)).then((r) => r.json()).then((d) => {
        const hit = (d.data || []).filter((a) => fold(a.name) === fold(name)).sort((a, b) => (b.nb_fan || 0) - (a.nb_fan || 0))[0];
        return hit && hit.picture_xl && !/\/images\/artist\/\//.test(hit.picture_xl) ? [['Deezer', hit.picture_xl]] : [];
    }).catch(() => []));
    const picked = choices()[fold(name)];
    const now = (picked !== HIDDEN_PHOTO && picked) || (load()[fold(name)] || {}).url;
    if (now) add(now, t('views.photo.current'));
    for (const list of await Promise.all(jobs)) for (const [from, url] of list) add(url, from);
    return out;
}

/// The photo chosen by hand: shown everywhere for that artist from now on.
export function chooseArtistPhoto(name, url) {
    const c = choices();
    c[fold(name)] = url;
    try { localStorage.setItem(CHOICE_KEY, JSON.stringify(c)); } catch { /* private */ }
    localChanged(CHOICE_KEY);
    load()[fold(name)] = { url, at: Date.now() };
    save();
}

/// Whether a photo of this artist was chosen by hand (« Photo d'origine » on his page).
export const hasChosenArtistPhoto = (name) => { const c = choices()[fold(name)]; return !!c && c !== HIDDEN_PHOTO; };

/// Whether his photo was hidden (« Masquer l'image »).
export const isArtistPhotoHidden = (name) => choices()[fold(name)] === HIDDEN_PHOTO;

/// « Masquer l'image » (8 Dec.): no photo of him anywhere, his cover or the silhouette instead; it follows the
/// Kaolu Account as a photo chosen by hand does.
export function hideArtistPhoto(name) {
    const k = fold(name);
    if (!k) return;
    const c = choices();
    c[k] = HIDDEN_PHOTO;
    try { localStorage.setItem(CHOICE_KEY, JSON.stringify(c)); } catch { /* private */ }
    localChanged(CHOICE_KEY);
}

/// « Réinitialiser l'image » (8 Dec.): the choice or the mask, and the photo found, forgotten; he is looked for
/// again (confirmed by his songs).
export function resetArtistPhoto(name) {
    const k = fold(name);
    if (!k) return;
    const c = choices();
    if (k in c) {
        delete c[k];
        try { localStorage.setItem(CHOICE_KEY, JSON.stringify(c)); } catch { /* private */ }
        localChanged(CHOICE_KEY);
    }
    if (load()[k]) { delete cache[k]; save(); }
    noJellyfin.delete(k);
}

/// Back to the photo the sources give (Lucas, 20 Nov.: « Photo d'origine »): the choice and the photo it put in
/// the cache are forgotten, the artist looked for again.
export function forgetArtistPhoto(name) {
    const k = fold(name);
    const c = choices();
    if (!k || !(k in c)) return;
    const url = c[k];
    delete c[k];
    try { localStorage.setItem(CHOICE_KEY, JSON.stringify(c)); } catch { /* private */ }
    localChanged(CHOICE_KEY);
    const cache = load();
    if (cache[k] && cache[k].url === url) { delete cache[k]; save(); }
}

// No photo for him: the cover of a song of his (`fallback`), or the neutral silhouette (an <img> marked is-none);
// a placeholder of the caller's own (his initial) stays as it is.
function noPhoto(el, fallback) {
    if (fallback) show(el, fallback);
    else if (el.tagName === 'IMG') { el.removeAttribute('src'); show(el, ''); }
}

/// The picture of an artist's card: its photo now if known; otherwise a
/// quiet placeholder until it is (then the photo, or `fallback`: the cover).
/// `hint` ({ title, album }): the song or album the card shows him for, which
/// may confirm him (noteArtistWork).
export function artistPhoto(el, name, fallback = '', hint = null) {
    if (!cfg || !el || !name) return el;
    const k = fold(name);
    if (!k) return el;
    if (hint) noteArtistWork(name, hint);
    // Its name on the picture: a photo of the cache that does not load is looked for again (show's onerror).
    if (el.dataset) el.dataset.artistPhoto = name;
    const chosen = choices()[k];
    if (chosen === HIDDEN_PHOTO) { noPhoto(el, fallback); return el; }
    if (chosen) { show(el, chosen); return el; }
    const hit = load()[k];
    if (hit && hit.url && fresh(hit)) { show(el, hit.url); return el; }
    if (hit && !hit.url && fresh(hit)) { noPhoto(el, fallback); return el; }
    if (!io) return el;
    // Not known yet: no album cover meanwhile (it would change under the finger).
    if (el.tagName === 'IMG') { el.removeAttribute('src'); el.classList.add('is-pending'); }
    if (!waiting.has(k)) waiting.set(k, []);
    waiting.get(k).push({ el, fallback: fallback || '' });
    io.observe(el);
    return el;
}

/// The library's artists, looked up in the background (a few at a time).
export function prefetchArtistPhotos(names) {
    if (!cfg) return;
    const now = Date.now();
    const c = load();
    const chosen = choices();
    for (const n of names) {
        if (chosen[fold(n)]) continue; // chosen by hand (or hidden): shown whatever the sources say
        if (fresh(c[fold(n)], now)) continue;
        want(n);
    }
    pump();
}

// ----- Covers known by name only -----------------------------------------------------------------------------
// The profile's Last.fm diary and tops (Lucas, 18 Nov.: « beaucoup de pochettes manquent alors qu'on peut les
// trouver », « Cloudburst » without its cover): a song's or an album's cover looked up by its artist and title.
// A song: the library's public cover lookup first (library.lookPublicCover: Deezer's song, its album, Apple's,
// cached with the folder songs' covers); an album, or a song still without: Deezer's album search (the same pace
// as the artists' photos: one quota), then iTunes Search.
// Cached on the device: a cover 30 days, « none » a day; a failed source (offline, a quota) is not « none ».
// q: { artist, album?, title? } (an album when known: the rows of one album ask once).

const COVER_KEY = 'kaona:named-covers-v1';
const COVER_HIT_MS = 30 * 24 * 3600 * 1000;
const COVER_MISS_MS = 24 * 3600 * 1000;
let covers = null;
let coverSaveTimer = 0;
const coverAsked = new Map(); // cover key -> Promise<string>

function loadCovers() {
    if (covers) return covers;
    try { covers = JSON.parse(localStorage.getItem(COVER_KEY) || '{}') || {}; } catch { covers = {}; }
    return covers;
}
function saveCovers() {
    clearTimeout(coverSaveTimer);
    coverSaveTimer = setTimeout(() => {
        try {
            const all = Object.entries(covers || {});
            // Kept small: the newest 4000.
            if (all.length > 4000) covers = Object.fromEntries(all.sort((a, b) => b[1].at - a[1].at).slice(0, 4000));
            localStorage.setItem(COVER_KEY, JSON.stringify(covers));
        } catch { /* full or private */ }
    }, 800);
}

const coverKey = (q) => (q.album ? 'a|' + fold(q.artist) + '|' + fold(q.album) : 't|' + fold(q.artist) + '|' + fold(q.title));
// A title without its « (Remastered) », « [Live] », « - Single » for comparing.
const bare = (s) => fold(String(s || '').replace(/\s*[([].*?[)\]]/g, '').replace(/\s+-\s+.*$/, ''));
const sameArtist = (a, b) => { const x = fold(a); const y = fold(b); return !!x && !!y && (x === y || x.includes(y) || y.includes(x)); };
const sameTitle = (a, b) => { const x = bare(a); const y = bare(b); return !!x && !!y && (x === y || x.startsWith(y) || y.startsWith(x)); };

async function deezerSearch(kind, q) {
    await deezerTurn();
    // The plain search: Deezer's advanced form (artist:"…") answers nothing through the apps' HTTP client
    // (library.js deezerCover); the answers are checked by artist and title below.
    const query = `${q.artist} ${kind === 'album' ? q.album : q.title}`;
    const res = await cfg.fetch(`https://api.deezer.com/search${kind === 'album' ? '/album' : ''}?limit=10&q=` + encodeURIComponent(query), { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('Deezer ' + res.status);
    const body = await res.json();
    if (body.error) throw new Error('Deezer ' + (body.error.message || 'error'));
    const list = body.data || [];
    // Deezer's « no cover » has an empty image hash.
    const pic = (a) => { const u = a && (a.cover_big || a.cover_medium); return u && !/\/images\/cover\/\//.test(u) ? u : ''; };
    if (kind === 'album') {
        const mine = list.filter((a) => sameArtist(a.artist && a.artist.name, q.artist));
        const hit = mine.find((a) => sameTitle(a.title, q.album) && pic(a));
        return hit ? pic(hit) : '';
    }
    const mine = list.filter((x) => sameArtist(x.artist && x.artist.name, q.artist) && pic(x.album));
    const hit = mine.find((x) => sameTitle(x.title, q.title)) || mine[0];
    return hit ? pic(hit.album) : '';
}

// iTunes Search allows about 20 calls a minute: spaced, and left alone a minute after a refusal.
const ITUNES_GAP_MS = 3000;
let itunesNext = 0;
let itunesRestUntil = 0;
async function itunesSearch(q) {
    if (Date.now() < itunesRestUntil) throw new Error('iTunes resting');
    const now = Date.now();
    const at = Math.max(now, itunesNext);
    itunesNext = at + ITUNES_GAP_MS;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
    const entity = q.album ? 'album' : 'song';
    const res = await cfg.fetch(`https://itunes.apple.com/search?media=music&entity=${entity}&limit=10&term=` + encodeURIComponent(q.artist + ' ' + (q.album || q.title)), { headers: { Accept: 'application/json' } });
    if (!res.ok) { if (res.status === 403 || res.status === 429) itunesRestUntil = Date.now() + 60 * 1000; throw new Error('iTunes ' + res.status); }
    const list = ((await res.json()).results || []).filter((x) => sameArtist(x.artistName, q.artist) && x.artworkUrl100);
    const hit = q.album ? list.find((x) => sameTitle(x.collectionName, q.album)) : (list.find((x) => sameTitle(x.trackName, q.title)) || list[0]);
    return hit ? hit.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.') : '';
}

// { url, answered } as look() above.
async function lookCover(q) {
    let answered = true;
    const tries = [];
    const lib = cfg.library;
    const shared = q.title && lib && typeof lib.lookPublicCover === 'function';
    // It says when a catalogue failed: that is not « none », the song is asked again next time.
    if (shared) {
        tries.push(async () => {
            const r = await lib.lookPublicCover({ title: q.title, artist: q.artist, album: q.album || '' });
            if (!r.url && !r.answered) answered = false;
            return r.url;
        });
    }
    if (q.album) tries.push(() => deezerSearch('album', q));
    if (q.title && !shared) tries.push(() => deezerSearch('track', q));
    if (q.album) tries.push(() => itunesSearch({ artist: q.artist, album: q.album }));
    if (q.title && !shared) tries.push(() => itunesSearch({ artist: q.artist, title: q.title }));
    for (const f of tries) {
        try { const url = await f(); if (url) return { url, answered: true }; } catch { answered = false; }
    }
    return { url: '', answered };
}

/** The cover already known for q (cached), or ''. */
export function knownCover(q) {
    if (!q || !q.artist || !(q.album || q.title)) return '';
    const hit = loadCovers()[coverKey(q)];
    return hit && hit.url && Date.now() - hit.at < COVER_HIT_MS ? hit.url : '';
}

/** A song's or an album's cover by name: a Promise of its URL ('' when none is found). */
export function namedCover(q) {
    if (!cfg || !q || !q.artist || !(q.album || q.title)) return Promise.resolve('');
    const k = coverKey(q);
    const hit = loadCovers()[k];
    if (hit && Date.now() - hit.at < (hit.url ? COVER_HIT_MS : COVER_MISS_MS)) return Promise.resolve(hit.url);
    if (!coverAsked.has(k)) {
        coverAsked.set(k, lookCover(q).then(({ url, answered }) => {
            if (url || answered) { loadCovers()[k] = { url, at: Date.now() }; saveCovers(); }
            return url;
        }).catch(() => '').finally(() => coverAsked.delete(k)));
    }
    return coverAsked.get(k);
}

// Looked up when the row comes near the screen (a diary of hundreds of songs asks only for what is seen).
const coverJobs = new WeakMap(); // element -> { q, found }
const coverIo = typeof IntersectionObserver === 'function' ? new IntersectionObserver((entries) => {
    for (const e of entries) {
        if (!e.isIntersecting) continue;
        coverIo.unobserve(e.target);
        const job = coverJobs.get(e.target);
        if (job) drawCover(e.target, job);
    }
}, { rootMargin: '300px', scrollMargin: '300px' }) : null;

function drawCover(el, { q, found }) {
    namedCover(q).then((url) => { if (!url) return; if (found) found(url); show(el, url); });
}

/** The picture `el` (an <img>, or art()'s ♪ placeholder) gets q's cover once found, when near the screen.
 *  `found(url)`: told it too, for whoever keeps it with the song. */
export function fillCover(el, q, found = null) {
    if (!cfg || !el || !q || !q.artist || !(q.album || q.title)) return el;
    const hit = loadCovers()[coverKey(q)];
    if (hit && !hit.url && Date.now() - hit.at < COVER_MISS_MS) return el; // none lately
    coverJobs.set(el, { q, found });
    if (coverIo) coverIo.observe(el);
    else drawCover(el, { q, found });
    return el;
}
