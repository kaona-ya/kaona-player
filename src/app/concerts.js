// Concerts near Lucas by the artists he plays (Lucas, 13 Nov.: « voir les
// concerts près de chez moi des artistes que je follow », and be told when one
// is announced nearby). The artists: the radio's seeds (Last.fm's top of the
// month, the quarter and all time, then this device's plays), the ones of his
// liked songs, then the library's biggest; 40 at most, « Pas pour moi » left
// out. The place: a city he types, found by Open-Meteo's geocoding (free, no
// key), and a radius of 50, 100, 200 or 500 km, both following the Kaolu Account
// (settings-sync.js). kaona-api looks them up (POST /v1/me/concerts:
// Ticketmaster, and Bandsintown when its app_id is set): only the artists'
// names and the place's coordinates leave the device.
//
// What was found last is kept on this device (`concerts:kept`) so the page
// shows it at once; a light refresh, once a day at most, in the background
// tells of an evening never seen on this device (`concerts:seen`) by a toast.
// No system notification: the app has no such facility, and none is added.
//
//   pickArtists(lists, opts)     the names to ask, in order
//   prepareEvents(events, opts)  what the page lists: to come, in the radius, once, by date
//   concertsState(input)         which empty state, or the list
//   createConcerts(deps)         place, radius, load, kept, seen, the daily refresh

import { fold } from './match.js';
import { isVariousArtists } from './library.js';
import { t, dateLocale, getLang } from './i18n.js';

export const RADII = [50, 100, 200, 500];
export const DEFAULT_RADIUS = 100;
export const MAX_ARTISTS = 40;
const PLACE = 'concerts:place';   // shared: { name, admin1, country, countryCode, lat, lng }
const RADIUS = 'concerts:radius'; // shared: km
const KEPT = 'concerts:kept';     // this device: { at, sig, events }
const SEEN = 'concerts:seen';     // this device: the evenings already shown or told of
const SEEN_MAX = 600;
const REFRESH_MS = 20 * 3600 * 1000; // « at most daily », whatever the hour he opens the app
export const GEOCODER = 'https://geocoding-api.open-meteo.com/v1/search';

/// Great-circle distance in km.
export function distanceKm(a, b) {
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad;
    const dLng = (b.lng - a.lng) * rad;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(x)));
}

/// The local day of a time, as the events write theirs: 'YYYY-MM-DD'.
export function isoDay(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/// The artist a credit names first: « Daft Punk feat. Pharrell Williams » is Daft Punk.
/// Never cut at a comma or « & »: « Earth, Wind & Fire », « AC/DC » are one name each,
/// and a name cut wrong would find another artist's concerts.
export const firstArtist = (name) => String(name || '').split(/\s+(?:feat\.?|ft\.?|featuring)\s+/i)[0].trim();

/// The names to ask about, in order: each list's (the most played first),
/// each artist once (folded), no « Various Artists », none `skip` refuses;
/// `max` at most.
export function pickArtists(lists, { max = MAX_ARTISTS, skip = () => false } = {}) {
    const out = [];
    const seen = new Set();
    for (const list of lists || []) {
        for (const raw of list || []) {
            const name = String((raw && typeof raw === 'object' ? raw.name : raw) || '').trim();
            const key = fold(name);
            if (!key || seen.has(key) || isVariousArtists(name) || name.length > 200 || skip(name)) continue;
            seen.add(key);
            out.push(name);
            if (out.length >= max) return out;
        }
    }
    return out;
}

/// An evening, whichever source told of it: the artist, the day, the city.
export const eventKey = (e) => [fold(e && e.artist), (e && e.date) || '', fold(e && e.city)].join('|');

/// What the page lists: still to come, within the radius of the place (the
/// distance worked out again from the place when the venue is placed), each
/// evening once, by date, the nearest first on the same evening.
export function prepareEvents(events, { place = null, radiusKm = Infinity, today = isoDay(Date.now()) } = {}) {
    const out = [];
    const seen = new Set();
    for (const e of Array.isArray(events) ? events : []) {
        if (!e || !e.artist || !/^\d{4}-\d{2}-\d{2}$/.test(e.date || '') || e.date < today) continue;
        let d = Number.isFinite(e.distanceKm) ? e.distanceKm : null;
        if (place && Number.isFinite(e.lat) && Number.isFinite(e.lng)) d = Math.round(distanceKm(place, e));
        if (d !== null && d > radiusKm) continue;
        const k = eventKey(e);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ ...e, distanceKm: d });
    }
    const far = (e) => (e.distanceKm === null ? Infinity : e.distanceKm);
    return out.sort((a, b) => a.date.localeCompare(b.date) || String(a.time || '99').localeCompare(String(b.time || '99')) || far(a) - far(b) || String(a.artist).localeCompare(String(b.artist)));
}

/// The evenings not seen yet; all of them when nothing was ever kept (null).
export function unseen(events, seen) {
    const s = new Set(seen || []);
    return (events || []).filter((e) => !s.has(eventKey(e)));
}

/// What the page shows: 'demo', 'signedOut', 'noPlace', 'notDeployed' (a
/// kaona-api without the route), 'error', 'notConfigured' (no key on the
/// server), 'noArtists', 'loading', 'nothing' or 'list'.
export function concertsState({ demo = false, signedIn = false, place = null, artists = [], answer = null, error = null } = {}) {
    if (demo) return 'demo';
    if (!signedIn) return 'signedOut';
    if (!place) return 'noPlace';
    if (error) return error.status === 404 ? 'notDeployed' : 'error';
    if (answer && answer.configured === false) return 'notConfigured';
    if (!artists || !artists.length) return 'noArtists';
    if (!answer) return 'loading';
    if (answer.events && answer.events.length) return 'list';
    return answer.pending ? 'loading' : 'nothing';
}

const round = (n, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

/// A place as kept, or null (a value from another version, from nowhere).
export function cleanPlace(p) {
    if (!p || typeof p !== 'object') return null;
    const lat = Number(p.lat);
    const lng = Number(p.lng);
    if (typeof p.lat !== 'number' || typeof p.lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    const name = String(p.name || '').trim().slice(0, 120);
    if (!name) return null;
    return { name, admin1: String(p.admin1 || '').slice(0, 120), country: String(p.country || '').slice(0, 80), countryCode: /^[A-Za-z]{2}$/.test(p.countryCode || '') ? p.countryCode.toUpperCase() : '', lat: round(lat), lng: round(lng) };
}

/// Open-Meteo's answer as places.
export function parsePlaces(json) {
    const rows = json && Array.isArray(json.results) ? json.results : [];
    return rows.map((r) => cleanPlace(r && { name: r.name, admin1: r.admin1, country: r.country, countryCode: r.country_code, lat: r.latitude, lng: r.longitude })).filter(Boolean);
}

/// « Lyon, Auvergne-Rhône-Alpes, France ».
export const placeLabel = (p) => (p ? [p.name, p.admin1 && p.admin1 !== p.name ? p.admin1 : '', p.country].filter(Boolean).join(', ') : '');

/// A day of the events ('YYYY-MM-DD') in the interface's language: its parts, and in full.
export function dayParts(date) {
    const [y, m, d] = String(date).split('-').map(Number);
    const at = new Date(y, (m || 1) - 1, d || 1);
    const loc = dateLocale();
    const fmt = (o) => { try { return at.toLocaleDateString(loc, o); } catch { return at.toDateString(); } };
    return {
        weekday: fmt({ weekday: 'short' }), day: String(d || ''), month: fmt({ month: 'short' }),
        full: fmt({ weekday: 'long', day: 'numeric', month: 'long', ...(y !== new Date().getFullYear() ? { year: 'numeric' } : {}) }),
        short: fmt({ weekday: 'short', day: 'numeric', month: 'short' }),
        monthTitle: fmt({ month: 'long', year: 'numeric' }),
    };
}

const sigOf = (place, radiusKm) => (place ? `${place.lat},${place.lng}|${radiusKm}` : '');

export function createConcerts({ db, kaona, library = null, known = null, seedArtists = null, fetchImpl = null, toast = () => {}, go = () => {}, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    const doFetch = fetchImpl || ((...a) => fetch(...a));
    let memo = null; // { at, names }

    const demo = () => !!(kaona && kaona.kind === 'mock');
    const signedIn = () => !!(kaona && typeof kaona.isSignedIn === 'function' && kaona.isSignedIn());
    const get = (key, fallback) => Promise.resolve(db.settings.get(key, fallback)).catch(() => fallback);

    async function place() { return cleanPlace(await get(PLACE, null)); }
    async function setPlace(p) { const c = cleanPlace(p); await db.settings.set(PLACE, c); return c; }
    async function radius() { const r = Number(await get(RADIUS, DEFAULT_RADIUS)); return RADII.includes(r) ? r : DEFAULT_RADIUS; }
    async function setRadius(r) { if (RADII.includes(Number(r))) await db.settings.set(RADIUS, Number(r)); }

    /// The artists to ask about (an hour in memory).
    async function artists({ force = false } = {}) {
        if (!force && memo && now() - memo.at < 3600000) return memo.names;
        const lists = [];
        if (typeof seedArtists === 'function') {
            try { lists.push(((await seedArtists(MAX_ARTISTS)) || []).map((a) => (a && typeof a === 'object' ? a.name : a))); } catch { /* no Last.fm, no plays */ }
        }
        if (library) {
            // His liked songs' artists, the most liked first, then what he owns most.
            const count = new Map();
            const credit = (tr) => (tr && tr.albumArtist && !isVariousArtists(tr.albumArtist) ? tr.albumArtist : tr && tr.artist);
            try { for (const tr of library.likedTracks() || []) { const n = firstArtist(credit(tr)); if (n) count.set(n, (count.get(n) || 0) + 1); } } catch { /* none */ }
            lists.push([...count.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n));
            try { lists.push(library.artists().slice().sort((a, b) => (b.trackCount || 0) - (a.trackCount || 0)).map((a) => a.name)); } catch { /* none */ }
        }
        const skip = (name) => !!(known && typeof known.isNope === 'function' && known.isNope(name, ''));
        const names = pickArtists(lists, { skip });
        memo = { at: now(), names };
        return names;
    }

    /// Cities for what he typed (Open-Meteo, in the interface's language).
    async function findPlaces(q) {
        const name = String(q || '').trim().slice(0, 100);
        if (name.length < 2) return [];
        const res = await doFetch(`${GEOCODER}?name=${encodeURIComponent(name)}&count=5&language=${encodeURIComponent(getLang())}&format=json`, { headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error(`Open-Meteo : HTTP ${res.status}`);
        return parsePlaces(await res.json());
    }

    /// The page's answer: { state, place, radiusKm, artists, events, pending, limited, sources, at, error }.
    async function load({ force = false } = {}) {
        const [p, r] = await Promise.all([place(), radius()]);
        const out = { place: p, radiusKm: r, artists: [], events: [], pending: 0, limited: false, sources: [], at: 0, error: '' };
        const base = { demo: demo(), signedIn: signedIn(), place: p };
        if (base.demo || !base.signedIn || !p) return { ...out, state: concertsState({ ...base, artists: [] }) };
        if (library && library.offlineNow) return { ...out, state: 'error', error: t('concerts.offline') };
        out.artists = await artists({ force });
        if (!out.artists.length) return { ...out, state: concertsState({ ...base, artists: out.artists }) };
        let answer;
        try {
            answer = await kaona.concerts({ lat: p.lat, lng: p.lng, radiusKm: r, artists: out.artists });
        } catch (e) {
            return { ...out, state: concertsState({ ...base, artists: out.artists, error: e }), error: e.message || String(e) };
        }
        out.events = prepareEvents(answer && answer.events, { place: p, radiusKm: r, today: isoDay(now()) });
        out.pending = Number(answer && answer.pending) || 0;
        out.limited = !!(answer && answer.limited);
        out.sources = (answer && answer.sources) || [];
        out.at = now();
        out.state = concertsState({ ...base, artists: out.artists, answer: { ...answer, events: out.events } });
        if (answer && answer.configured !== false) await Promise.resolve(db.settings.set(KEPT, { at: out.at, sig: sigOf(p, r), events: out.events })).catch(() => {});
        return out;
    }

    /// What was found last for this place and radius, or null.
    async function kept() {
        const [k, p, r] = await Promise.all([get(KEPT, null), place(), radius()]);
        if (!k || !Array.isArray(k.events) || !p || k.sig !== sigOf(p, r)) return null;
        return { at: k.at || 0, events: prepareEvents(k.events, { place: p, radiusKm: r, today: isoDay(now()) }) };
    }

    /// The evenings already shown or told of on this device; null before the first time.
    async function seenList() { const v = await get(SEEN, null); return Array.isArray(v) ? v : null; }
    async function markSeen(events) {
        const list = (await seenList()) || [];
        const have = new Set(list);
        const add = [...new Set((events || []).map(eventKey))].filter((k) => !have.has(k));
        await db.settings.set(SEEN, [...list, ...add].slice(-SEEN_MAX));
    }

    function tell(fresh) {
        const e = fresh[0];
        const text = fresh.length === 1
            ? t('concerts.newOne', { artist: e.artist, date: dayParts(e.date).short, city: e.city || e.venue || '…' })
            : t('concerts.newMany', { n: fresh.length });
        toast(text, 9000, { label: t('concerts.see'), onclick: () => go('/concerts') });
    }

    // Once a day at most: the place's concerts asked again, what was never
    // seen on this device told. The first time here tells nothing (it would
    // all be « new »); the page shows them.
    let running = null;
    let tried = 0; // a server without the route or the key, or out of reach: asked again an hour later at most
    function refreshIfDue() {
        if (running) return running;
        running = (async () => {
            if (demo() || !signedIn() || (library && library.offlineNow)) return null;
            const [p, r, k] = await Promise.all([place(), radius(), get(KEPT, null)]);
            if (!p) return null;
            if (k && k.sig === sigOf(p, r) && now() - (k.at || 0) < REFRESH_MS) return null;
            if (now() - tried < 3600000) return null;
            tried = now();
            let out = await load();
            // What kaona-api still looks up comes with a later ask (it answers within 8 s).
            for (let i = 0; i < 3 && out.pending > 0 && (out.state === 'list' || out.state === 'loading'); i++) {
                await sleep(10000);
                out = await load();
            }
            if (out.state !== 'list') return out;
            const before = await seenList();
            const fresh = before === null ? [] : unseen(out.events, before);
            await markSeen(out.events);
            if (fresh.length) tell(fresh);
            return out;
        })().catch((e) => { console.warn('[concerts]', e.message || e); return null; }).finally(() => { running = null; });
        return running;
    }

    // At start once the library is there, and when the app comes back to the front.
    let timer = null;
    const soon = (ms) => { clearTimeout(timer); timer = setTimeout(() => { refreshIfDue(); }, ms); };
    function watch() {
        if (library && typeof library.onChange === 'function') library.onChange((what) => { if (what === 'ready') soon(45000); });
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') soon(15000); });
        soon(120000);
    }

    return { place, setPlace, radius, setRadius, artists, findPlaces, load, kept, seenList, markSeen, refreshIfDue, watch, get signedIn() { return signedIn(); }, get demo() { return demo(); } };
}
