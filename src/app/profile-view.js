// The Kaolu Player profile (Lucas, 17 Nov.: « quand on clique sur l'icône de profil en haut à droite, ça
// n'ouvre pas les paramètres, mais ça ouvre son profil Kaolu Player » ; docs/PROFIL-KAONA.md of kaona-app).
// #/profile: his own; #/u/<handle>: someone else's.
//
// Music (his tops, his listens, a calendar of them), films
// (four favourites, the best rated, the diary by month), and the people (followers, following). What the
// account already has comes from here (his listens on this device, the video journal with Letterboxd's); the
// people come from kaona-api's profiles.js once the server has it: before, the page says so plainly.

import { h, art, thumb } from './dom.js';
import { isScopeRefusal } from '../kaona-client/index.js';
import { t, getLang, dateLocale } from './i18n.js';
import { icon } from './icons.js';
import { openActionSheet } from './mobile.js';
import { playlistArt } from './playlist-art.js';
import { albumLikeKey, likedAlbumKeys } from './album-likes.js';
import { topsOf, daysOf } from './profile-stats.js';
import { artistPhoto, knownCover, fillCover } from './artist-photos.js';
import { publicCover } from './share-card.js';
import { hiddenKey, isHiddenListen, hideListens, loadHiddenListens, hiddenScrobbleKey, isHiddenScrobble, hideScrobbles, loadHiddenScrobbles } from './history-hidden.js';
import { openExternal } from './attribution.js';
import { stillImg } from './friends-panel.js';
import { artistNameRoute } from './sc-artist-view.js';
import { trackRoute, viewArtists } from './views.js';
import { startBlend, loadBlends, blendIdOf, blendRoute } from './social.js';
import './profile.css';
import './hub.css';
import { profileMessageActions, inboxEntryButton } from './share-hook.js';
import { olderKept, keepOlder, periodAhead } from './lastfm-days-cache.js';
import { listenSourceOf, hasAccountStats } from './listen-source.js';
import { radioKeep } from './radio-keep.js';
import { openDaySheet, onThisDayCard } from './day-sheet.js';
// Lot 4: « 73 % en commun » under another member's name (compat.js uses this file's helpers inside functions only).
import { compatPill } from './compat.js';
import { recentMusic, withRecentSongs, foundMoreSongs } from './profile-recent.js';
import { listenBrainzUser } from './history-view.js';
import { listenBrainzSource } from './history.js';
import { peopleToFollow } from './people-list.js';
import { personCard } from './people.js';
import { activitySection } from './activity-feed.js';

const DAY = 86400000;
const tmdb = (path, size = 'w342') => (path ? (String(path).startsWith('http') ? path : `https://image.tmdb.org/t/p/${size}${path}`) : '');
const fold = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
export const nf = (n) => (Number(n) || 0).toLocaleString(dateLocale());
/// « 1 écoute », « 1 234 écoutes ».
const playsText = (n) => (Number(n) === 1 ? t('profile.cal.one') : t('profile.plays', { n: nf(n) }));
const LEVELS = ['public', 'followers', 'private'];
const CATS = ['listens', 'stats', 'films', 'watchlist', 'activity'];
// Everything public by default (Lucas, 18 Nov.), as kaona-api profiles.js; the Hub's activity (lot 4, 22 Nov.):
// his followers by default.
const DEFAULT_PRIVACY = { listens: 'public', stats: 'public', films: 'public', watchlist: 'public', activity: 'followers' };

export function ago(at) {
    const s = Math.max(0, (Date.now() - Number(at)) / 1000);
    if (s < 90) return t('profile.ago.now');
    if (s < 3600) return t('profile.ago.min', { n: Math.round(s / 60) });
    if (s < 86400) return t('profile.ago.hour', { n: Math.round(s / 3600) });
    return daysAgo(Math.floor(s / 86400));
}
// « Il y a X jours » whatever the age, a song's or a film's (Lucas, 18 Nov.: « plutôt que d'afficher la date
// 22-09-2026 […] si ça fait très longtemps, ça affiche le même format »).
function daysAgo(n) { return n <= 0 ? t('profile.ago.today') : n === 1 ? t('profile.ago.day1') : t('profile.ago.day', { n }); }
// A film is logged by its day only: counted in days from today.
function filmAgo(watchedOn) {
    const d = new Date(String(watchedOn || '').slice(0, 10) + 'T12:00:00');
    if (Number.isNaN(d.getTime())) return '';
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    return daysAgo(Math.round((today - d) / DAY));
}
function stars(r) {
    const v = Number(r) || 0;
    if (!v) return '';
    return '★'.repeat(Math.floor(v)) + (v % 1 ? '½' : '');
}

const dayKeyOf = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

// The squares, oldest first, ending today. `since`: Last.fm read only from that day (a listener of more than
// kaona-api's 60 pages), the days before it unknown rather than 0.
function calendar(days, { since = null, now = Date.now() } = {}) {
    const max = Math.max(1, ...days);
    const grid = h('div', { class: 'pf-cal' });
    const end = new Date(now); end.setHours(12, 0, 0, 0);
    const n = days.length;
    days.forEach((x, i) => {
        const k = dayKeyOf(new Date(end.getTime() - (n - 1 - i) * DAY));
        const unknown = !!since && k < since && !x;
        const lvl = x ? Math.min(4, 1 + Math.floor((x / max) * 4)) : 0;
        grid.append(h('i', { class: 'pf-cal__d pf-cal__d--' + (unknown ? 'x' : lvl), dataset: { day: k, n: unknown ? '' : String(x) } }));
    });
    return grid;
}

// The squares' bubble (Lucas, 20 Nov.: Windows' own opaque tooltip): light glass, the day in full words, its
// listens and the day's three artists most played (21 Nov.: « mercredi 12 novembre 2026 · 34 écoutes · Burial,
// Four Tet, Caribou », Last.fm's, else this device's). One for the page, under <body> (the grid's box would clip
// it), gone when the pointer leaves or the grid is drawn again.
let calTip = null;
function calTipShow(cell, topOf) {
    if (!calTip) {
        calTip = h('div', { class: 'pf-caltip', role: 'tooltip' });
        document.body.append(calTip);
        window.addEventListener('scroll', calTipHide, true);
        // The page changed under the pointer (a back, a shortcut): no bubble left behind.
        document.addEventListener('pointerover', (e) => { if (!(e.target && e.target.closest && e.target.closest('.pf-cal__d'))) calTipHide(); }, true);
        window.addEventListener('hashchange', calTipHide);
    }
    const k = cell.dataset.day;
    const n = cell.dataset.n;
    const top = n && Number(n) ? topOf(k) : [];
    calTip.replaceChildren(
        h('b', null, new Date(k + 'T12:00:00').toLocaleDateString(getLang(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })),
        h('span', null, n === '' ? t('profile.cal.unknown') : Number(n) ? playsText(n) : t('profile.cal.none'),
            top.length ? h('span', { class: 'pf-caltip__top' }, ' · ' + top.join(', ')) : null));
    calTip.classList.add('is-on');
    const r = cell.getBoundingClientRect();
    const w = calTip.offsetWidth;
    const x = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    const above = r.top - calTip.offsetHeight - 8;
    calTip.style.left = Math.round(x) + 'px';
    calTip.style.top = Math.round(above > 8 ? above : r.bottom + 8) + 'px';
}
function calTipHide() { if (calTip) calTip.classList.remove('is-on'); }

// A period of the calendar: 26 weeks, `offset` times 26 weeks before the one ending today (Lucas, 21 Nov.: « ‹ »
// to go back, kaona-api reads up to 9 of them back).
const CAL_WEEKS = 26;
const CAL_MAX_OFFSET = 9;
const calEndOf = (offset, now = Date.now()) => now - offset * CAL_WEEKS * 7 * DAY;
// « juin – nov. 2026 », « déc. 2025 – juin 2026 ».
function calLabel(end) {
    const a = new Date(end - (CAL_WEEKS * 7 - 1) * DAY);
    const b = new Date(end);
    const lang = getLang();
    const same = a.getFullYear() === b.getFullYear();
    return a.toLocaleDateString(lang, same ? { month: 'short' } : { month: 'short', year: 'numeric' }) + ' – ' + b.toLocaleDateString(lang, { month: 'short', year: 'numeric' });
}

/**
 * « Tes écoutes, jour par jour »: this device's listens with his Last.fm scrobbles, the ones read last shown at
 * once (kept on the device), then Last.fm's answer in place, with no empty grid between the two (it shimmers
 * softly while the first answer comes). ‹ › above it go from one period of 26 weeks to the one before (read
 * when asked). The Music tab's and the overview's.
 */
function calendarBox({ log, kaona, owner, onDay = null }) {
    // His account's days: the Historique Kaona, Last.fm as a fallback (listen-source.js).
    const asking = hasAccountDays(kaona);
    // The artists he played most each day on this device (nothing asked of the server), counted on the first
    // hover: for the days Last.fm gives none of (a server not updated yet, Last.fm not linked).
    let localTops = null;
    const localTopOf = (k) => {
        if (!localTops) {
            localTops = new Map();
            for (const p of log || []) {
                const tr = p && p.track;
                if (!tr || !tr.artist) continue;
                const day = dayKeyOf(new Date(Number(p.startedAt) || 0));
                if (!localTops.has(day)) localTops.set(day, new Map());
                const m = localTops.get(day);
                m.set(tr.artist, (m.get(tr.artist) || 0) + 1);
            }
        }
        const m = localTops.get(k);
        return m ? [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map((x) => x[0]) : [];
    };
    let offset = 0;
    let maxOffset = CAL_MAX_OFFSET;
    let olderOk = true; // false: the server answers only today's period (not updated yet), or nothing before
    let serverTops = null; // the period on screen: { day: [[name, n]] }
    const topOf = (k) => {
        const s = serverTops && serverTops[k];
        return s && s.length ? s.map((x) => x[0]) : localTopOf(k);
    };
    const prev = h('button', { type: 'button', class: 'pf-calnav__b', 'aria-label': t('profile.cal.prev'), title: t('profile.cal.prev') }, '‹');
    const next = h('button', { type: 'button', class: 'pf-calnav__b', 'aria-label': t('profile.cal.next'), title: t('profile.cal.next') }, '›');
    const label = h('span', { class: 'pf-calnav__l' });
    const nav = h('div', { class: 'pf-calnav', hidden: !asking });
    nav.append(prev, label, next);
    const gridBox = h('div');
    const box = h('div', { class: 'pf-calbox' }, nav, gridBox);
    const paint = (byDay, since, loading, tops) => {
        const end = calEndOf(offset);
        serverTops = tops || null;
        const grid = calendar(withLastfmDays(daysOf(log, CAL_WEEKS, end), byDay, end), { since, now: end });
        grid.classList.toggle('is-loading', !!loading);
        calTipHide();
        label.textContent = calLabel(end);
        prev.disabled = !olderOk || offset >= maxOffset;
        next.disabled = offset <= 0;
        gridBox.replaceChildren(grid);
    };
    // A period's answer (null: none) painted when it is still the one asked.
    const show = (asked) => (r) => {
        if (asked !== offset) return;
        if (r && typeof r.maxOffset === 'number') maxOffset = Math.min(CAL_MAX_OFFSET, r.maxOffset);
        // Nothing scrobbled in an older period: nothing before it either, most of the time.
        if (r && asked > 0 && !r.total) olderOk = false;
        if (r) paint(r.days, r.since || null, false, r.tops);
        else paint(null, null, false, null);
    };
    // The period before the one on screen is read ahead, quietly (Lucas, 21 Nov.: « ‹ » took long): by the time
    // he clicks, its answer is here, and the server has read it from Last.fm once and for all.
    const ahead = (asked) => {
        const next = periodAhead(asked, { maxOffset, olderOk });
        if (next && asking) lastfmDaysOlder(kaona, owner, next);
    };
    const load = () => {
        const asked = offset;
        if (asked === 0) {
            const cached = lastfmDaysCached(owner);
            paint(cached && cached.days, cached && cached.since, asking && !cached, cached && cached.tops);
            if (asking) {
                lastfmDays(kaona, owner).then((r) => {
                    if (asked === offset) {
                        if (r) show(asked)(r);
                        else if (!cached) paint(null, null, false, null);
                    }
                    if (r) ahead(0);
                });
            }
            return;
        }
        // A period he has seen is shown at once from what the device kept, then the answer in its place.
        const kept = olderKept(lsOf(), owner, asked);
        if (kept && typeof kept.maxOffset === 'number') maxOffset = Math.min(CAL_MAX_OFFSET, kept.maxOffset);
        paint(kept && kept.days, kept && kept.since, !kept, kept && kept.tops);
        lastfmDaysOlder(kaona, owner, asked).then((r) => {
            // A server not updated yet answers today's period for every one: not painted as an older one.
            if (r && r.offset !== asked) { olderOk = false; if (asked === offset) { offset = 0; load(); } return; }
            if (asked === offset && (r || !kept)) show(asked)(r);
            if (r && r.total) ahead(asked);
        });
    };
    prev.addEventListener('click', () => { if (prev.disabled) return; offset += 1; load(); });
    next.addEventListener('click', () => { if (next.disabled) return; offset -= 1; load(); });
    load();
    box.addEventListener('pointerover', (e) => {
        const cell = e.target && e.target.closest ? e.target.closest('.pf-cal__d') : null;
        if (cell && box.contains(cell)) calTipShow(cell, topOf);
    });
    box.addEventListener('pointerleave', calTipHide);
    // A square clicked: that day opened (day-sheet.js).
    if (onDay) box.addEventListener('click', (e) => { const c = e.target && e.target.closest && e.target.closest('.pf-cal__d'); if (c && c.dataset.day && !c.classList.contains('pf-cal__d--x')) { calTipHide(); onDay(c.dataset.day); } });
    return box;
}

// His Last.fm scrobbles per day for the calendar (kaona-api GET /v1/lastfm/days: { days: { 'YYYY-MM-DD': n },
// tops: { 'YYYY-MM-DD': [[artist, n]] } }, counted in this device's time zone). Lucas, 20 Nov.: every square was
// empty, the calendar counted only this device's listens. Today's period kept on the device (shown at once the
// next time) and asked again after 15 minutes; an older one kept while the app is open, the same day.
// `owner`: his account's @ (another account signed in on this device does not see his days).
const LF_DAYS_KEY = 'kaona:lastfm-days';
const LF_DAYS_MS = 15 * 60 * 1000;
let lfDaysAsked = null; // { at, owner, p }
function lastfmDaysCached(owner = '') {
    try {
        const c = JSON.parse(localStorage.getItem(LF_DAYS_KEY) || 'null');
        return c && c.days && (!c.owner || !owner || c.owner === owner) ? c : null;
    } catch { return null; }
}
// The Historique Kaona's days first (kaona-api /v1/me/history/days, the same shape), Last.fm's when it has none.
const hasAccountRecent = (kaona) => !!(kaona && (typeof kaona.historyRecent === 'function' || typeof kaona.lastfmRecent === 'function'));
const hasAccountDays = (kaona) => !!(kaona && (typeof kaona.historyDays === 'function' || typeof kaona.lastfmDays === 'function'));
function lastfmDays(kaona, owner = '') {
    if (!hasAccountDays(kaona)) return Promise.resolve(null);
    if (lfDaysAsked && lfDaysAsked.owner === owner && Date.now() - lfDaysAsked.at < LF_DAYS_MS) return lfDaysAsked.p;
    const p = listenSourceOf(kaona).days({}).then((r) => {
        if (!r || !r.days) return null;
        // `since` (kaona-api, 20 Nov.): the first day counted whole when he scrobbles more than it reads.
        try { localStorage.setItem(LF_DAYS_KEY, JSON.stringify({ at: Date.now(), owner, days: r.days, tops: r.tops || null, since: r.since || null })); } catch { /* full or private */ }
        return r;
    }).catch(() => { lfDaysAsked = null; return null; });
    lfDaysAsked = { at: Date.now(), owner, p };
    return p;
}
const lsOf = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; } };
const lfOlder = new Map(); // owner|day|offset -> Promise
function lastfmDaysOlder(kaona, owner, offset) {
    if (!hasAccountDays(kaona)) return Promise.resolve(null);
    const key = owner + '|' + dayKeyOf(new Date()) + '|' + offset;
    if (!lfOlder.has(key)) {
        if (lfOlder.size > 30) lfOlder.clear();
        lfOlder.set(key, listenSourceOf(kaona).days({ offset }).then((r) => {
            if (!r || !r.days) return null;
            // Kept on the device (lastfm-days-cache.js): shown at once the next time, unless the server answered another period.
            if (r.offset === offset) keepOlder(lsOf(), owner, offset, r);
            return r;
        }).catch(() => { lfOlder.delete(key); return null; }));
    }
    return lfOlder.get(key);
}
// daysOf's days (oldest first, ending on `now`'s day) with Last.fm's: the larger of the two each day (a listen
// here is scrobbled there too, most of the time).
function withLastfmDays(local, byDay, now = Date.now()) {
    if (!byDay) return local;
    const end = new Date(now); end.setHours(12, 0, 0, 0);
    const n = local.length;
    return local.map((x, i) => {
        const d = new Date(end.getTime() - (n - 1 - i) * DAY);
        return Math.max(x, Number(byDay[dayKeyOf(d)]) || 0);
    });
}

function histogram(films) {
    const bins = new Array(10).fill(0);
    for (const f of films) { const r = Number(f.rating) || 0; if (r) bins[Math.max(0, Math.min(9, Math.round(r * 2) - 1))] += 1; }
    const max = Math.max(1, ...bins);
    return h('div', { class: 'pf-hist' },
        h('span', { class: 'pf-hist__end' }, '★'),
        h('div', { class: 'pf-hist__bars' }, bins.map((n, i) => h('i', { title: `${(i + 1) / 2} ★ · ${n}`, style: { height: Math.max(4, Math.round((n / max) * 100)) + '%' } }))),
        h('span', { class: 'pf-hist__end' }, '★★★★★'));
}

export const section = (title, ...body) => h('section', { class: 'section pf-sec' }, h('h2', { class: 'section__title' }, title), ...body);

function poster(f, { size = 'w342', onclick = null } = {}) {
    const src = f.poster || tmdb(f.posterPath, size);
    return h('button', { type: 'button', class: 'pf-poster', title: [f.title, f.year].filter(Boolean).join(' · '), onclick },
        src ? h('img', { src, alt: f.title || '', loading: 'lazy', decoding: 'async' }) : h('span', { class: 'pf-poster__t' }, f.title || ''),
        f.rating || f.liked ? h('span', { class: 'pf-poster__meta' }, stars(f.rating), f.liked ? h('span', { class: 'pf-heart' }, icon('liked', { size: 12 })) : null) : null);
}

// A favourite album as the profile shows it to others: a cover of a public catalogue only (share-card.js
// publicCover). One of his own servers would give its address, and a Subsonic or Plex one its credentials;
// the page finds the picture by name instead (square, below).
const shownAlbum = (a) => ({ title: a.title, artist: a.artist, cover: publicCover(a.cover) });

function square(a, go, { bare = false } = {}) {
    // No cover (a Last.fm top's album often has Last.fm's grey star only, 18 Nov.: « Cloudburst »): Deezer's, iTunes'.
    const q = !a.cover && a.artist && a.title ? { artist: a.artist, album: a.title } : null;
    const pic = art(thumb(a.cover || (q && knownCover(q)) || '', 400), { cls: 'pf-square__art', alt: '' });
    if (q && !knownCover(q)) fillCover(pic, q);
    return h('button', { type: 'button', class: 'pf-square' + (bare ? ' pf-square--bare' : ''), title: [a.title, a.artist].filter(Boolean).join(' · '), onclick: a.id && go ? () => go('/album/' + encodeURIComponent(a.id)) : null },
        pic,
        bare ? null : h('span', { class: 'pf-square__t' }, a.title || ''),
        bare ? null : a.artist ? h('span', { class: 'pf-square__s' }, a.sub || a.artist) : null);
}

// The small « + » by a showcase's title, seen when the pointer is over it (Lucas, 18 Nov.).
function editPlus(label, onclick) {
    return h('button', { type: 'button', class: 'pf-plus', title: label, 'aria-label': label, onclick }, icon('plus', { size: 14 }));
}

/** The films of the video journal, newest first (kaona-api journal.js, Letterboxd's with Kaona's). */
// The journal last read (this session): the profile shows it at once the next time.
let journalMemo = null;
async function readFilms(kaona) {
    try { const r = await kaona.videoJournal(); return (r && Array.isArray(r.films) ? r.films : []).filter((f) => f && f.title); } catch { return null; }
}

export async function viewProfile(handleArg, { library, kaona, db, go, toast, player, platform, rerender, choosePlaylist = null }) {
    const me = kaona && kaona.me ? kaona.me() : null;
    if (!me) {
        return h('div', { class: 'page' }, h('div', { class: 'empty' }, h('strong', null, t('profile.signIn')), h('p', null, t('profile.signInSub')),
            h('button', { class: 'btn btn--primary', onclick: () => go('/settings?tab=general') }, t('profile.signInBtn'))));
    }
    const handle = String(handleArg || me.handle || '').replace(/^@/, '');
    const self = !handleArg || handle.toLowerCase() === String(me.handle || '').toLowerCase();
    // The server's profile (profiles.js): absent on a server without it (404), then the page is made from
    // what this device and the account have.
    let remote = null;
    try { remote = await kaona.profile(handle); } catch { remote = null; }
    if (!self && !remote) {
        return h('div', { class: 'page' }, h('div', { class: 'empty' }, h('strong', null, t('profile.notFound', { handle })), h('p', null, t('profile.socialSoon'))));
    }
    const local = {
        bio: (await db.settings.get('profile:bio', '')) || '',
        favFilms: (await db.settings.get('profile:favFilms', [])) || [],
        favAlbums: (await db.settings.get('profile:favAlbums', [])) || [],
        privacy: { ...DEFAULT_PRIVACY, ...((await db.settings.get('profile:privacy', null)) || {}) },
    };
    const avatar = (remote && remote.avatar) || (self ? (() => { try { return localStorage.getItem('kaona:profileAvatar') || ''; } catch { return ''; } })() : '');
    const name = (remote && remote.name) || (self ? me.handle : handle);
    const bio = remote ? remote.bio : local.bio;
    const counts = remote ? remote.counts : { followers: 0, following: 0 };
    // His Last.fm friends (kaona-api scrobble.js friendsActivity): counted beside Kaona's followers, listed in
    // the Friends tab (Lucas, 18 Nov.: « ça affiche pas zéro abonnés, zéro abonnement »).
    let lfFriends = null;
    const lfFriendsP = self && kaona && typeof kaona.lastfmFriends === 'function' ? kaona.lastfmFriends().catch(() => null) : Promise.resolve(null);
    // His Letterboxd name (« Voir sur Letterboxd »).
    let lbName = '';
    if (self && kaona && typeof kaona.letterboxdStatus === 'function') kaona.letterboxdStatus().then((r) => { lbName = (r && r.username) || ''; }).catch(() => {});

    // Music: his listens on this device (the account's log comes down to it). `log`: those whose song is known
    // here (tops, feed); `all`: every listen, to count them (18 Nov.: « que 4 écoutes en 2026 »: a song of a
    // server not opened in this session was left out of the count).
    const log = self ? await library.recentPlays(6000).catch(() => []) : [];
    const all = self && typeof library.recentListens === 'function' ? await library.recentListens(6000).catch(() => log) : log;
    // The listens and scrobbles taken out of the journal (history-hidden.js): read before it is drawn.
    if (self) await Promise.all([loadHiddenListens(db), loadHiddenScrobbles(db)]).catch(() => {});
    const albumIds = new Map();
    for (const a of library.albums()) { const k = albumLikeKey(a); if (!albumIds.has(k)) albumIds.set(k, a.id); }
    const albumIdOf = (k) => albumIds.get(k) || null;
    const yearStart = new Date(new Date().getFullYear(), 0, 1).getTime();
    let yearPlays = all.filter((p) => (Number(p.startedAt) || 0) >= yearStart).length;
    // His account knows more (every device, his imports): the Historique Kaona's numbers, Last.fm's as a fallback
    // (listen-source.js; the same shape, kaona-api listen-stats.js and scrobble.js stats).
    let lfStats = null;
    const lfPeriods = new Map();
    const lastfm = (period) => {
        if (!self || !kaona || !hasAccountStats(kaona)) return Promise.resolve(null);
        if (!lfPeriods.has(period)) lfPeriods.set(period, listenSourceOf(kaona).stats({ period }).catch(() => null));
        return lfPeriods.get(period);
    };
    // Films: his journal (self), or what the friend lets him see (remote.films).
    // His journal can take a while (its films' cards, kaona-api journal.js): the page shows at once, with the one
    // read last if any, and the film tabs fill in when it answers.
    let films = self ? journalMemo : (remote.films || null);
    let filmsLoading = self;
    const yearFilmsOf = () => (films || []).filter((f) => String(f.watchedOn || '').slice(0, 4) === String(new Date().getFullYear())).length;
    let yearFilms = yearFilmsOf();

    // ----- the header -----
    const av = h('div', { class: 'pf-avatar' }, avatar ? h('img', { src: avatar, alt: '', referrerpolicy: 'no-referrer' }) : h('span', null, (name || '?').charAt(0).toUpperCase()));
    // Following him (Lucas, 20 Nov.): « Suivre »; « Abonné » once followed (« Ne plus suivre » under the pointer);
    // « Demande envoyée » when his account approves each follower (« Annuler la demande » under the pointer).
    const followBtn = !self && remote ? h('button', { type: 'button', class: 'pf-follow' }) : null;
    if (followBtn) {
        const paint = (state) => {
            followBtn.classList.toggle('is-on', state === 'accepted');
            followBtn.classList.toggle('is-pending', state === 'pending');
            const label = state === 'pending' ? t('profile.pending') : state ? t('profile.following') : t('profile.follow');
            const undo = state === 'pending' ? t('profile.cancelRequest') : state ? t('profile.unfollow') : '';
            followBtn.setAttribute('aria-pressed', String(!!state));
            followBtn.setAttribute('aria-label', undo ? label + ' · ' + undo : label);
            followBtn.replaceChildren(icon(state === 'accepted' ? 'following' : 'follow', { size: 16 }),
                h('span', { class: 'pf-follow__l' }, label), ...(undo ? [h('span', { class: 'pf-follow__undo' }, undo)] : []));
        };
        let state = (remote.relation && remote.relation.following) || null;
        paint(state);
        followBtn.addEventListener('click', async () => {
            if (followBtn.disabled) return;
            followBtn.disabled = true;
            try {
                const r = state ? await kaona.unfollow(handle) : await kaona.follow(handle);
                const was = state;
                state = (r && r.state) || null;
                paint(state);
                // Followed or not any more: what he lets his followers see changes (his films, his listens).
                if (rerender && (was === 'accepted' || state === 'accepted')) rerender();
            } catch (e) { toast(e.message || String(e)); }
            followBtn.disabled = false;
        });
    }
    // « Blend » (Lucas, 20 Nov.: a Blend starts only from someone's profile): his side is his Last.fm, which
    // the server gives with his listens (remote.lastfm); none, the button says why. One already made: opened.
    const blendBtn = !self && remote ? blendButton({ kind: 'kaona', handle, name, avatar, lastfm: remote.lastfm || '' }, { db, kaona, toast, go }) : null;
    const statsLine = counts.followers || counts.following ? h('div', { class: 'pf-counts' },
        counts.followers ? h('button', { type: 'button', class: 'pf-count', onclick: () => setTab('friends') }, h('b', null, nf(counts.followers)), ' ', t('profile.followers')) : null,
        counts.following ? h('button', { type: 'button', class: 'pf-count', onclick: () => setTab('friends') }, h('b', null, nf(counts.following)), ' ', t('profile.followingCount')) : null) : null;
    lfFriendsP.then((r) => {
        if (!r) return;
        lfFriends = r;
        if (page.isConnected && tab === 'friends' && friendsRepaint) friendsRepaint();
    });
    // Compact (Lucas, 18 Nov.: « ça prend trop de hauteur comparé à la taille de l'avatar »): the name, the @
    // and the counts beside the picture, the buttons on the right, the bio under the counts in one line.
    const head = h('div', { class: 'pf-head' },
        av,
        h('div', { class: 'pf-head__txt' },
            h('h1', { class: 'pf-name' }, name),
            h('div', { class: 'pf-handle' }, '@' + handle, remote && remote.relation && remote.relation.followsYou ? h('span', { class: 'pf-badge' }, t('profile.followsYou')) : null,
                self && remote && remote.privateUntil > Date.now() ? h('span', { class: 'pf-private' }, t('profile.privateOn')) : null),
            // « Suivre » and « Blend » right under the name (Lucas, 21 Nov.), not far on the right.
            self ? null : h('div', { class: 'pf-acts pf-acts--under' }, followBtn, blendBtn,
                // « Message » and « ⋯ » (bloquer) of the messages (inbox.js through share-hook.js).
                ...(remote ? profileMessageActions({ handle, name: remote.name || handle, avatar: remote.avatar || '' }, { rerender }) : []),
                remote ? compatPill({ kind: 'kaona', handle, name }, { kaona, go, library, platform }) : null),
            statsLine,
            bio ? h('p', { class: 'pf-bio' }, bio) : null,
            self ? h('button', { type: 'button', class: 'pf-edit-pill', onclick: () => editProfile() }, icon('pencil', { size: 13 }), h('span', null, t('profile.edit'))) : null),
        // A phone: his Messages at the top right of his profile (Lucas, 22 Nov.), the head on the back arrow's line (mobile.css).
        self ? inboxEntryButton() : null);
    if (self) {
        lastfm('overall').then((r) => {
            if (!r) return;
            lfStats = r;
            const y = (r.years || []).find((x) => Number(x.year) === new Date().getFullYear());
            if (y && Number(y.count) > yearPlays) yearPlays = Number(y.count);
            if (page.isConnected && (tab === 'overview' || tab === 'stats')) setTab(tab);
        });
    }

    // « Activité récente » with his Last.fm scrobbles (Lucas, 25 Nov.: the iPhone's listens did not show here):
    // the first page of his journal (the diary's too), the overview drawn again when it answers. Not linked or
    // no answer: the overview as before, this device's listens only.
    // The first page of his Last.fm journal, asked once while the profile is open (null: not linked, no answer).
    let lfFirstP = null;
    const lastfmFirst = () => {
        if (!self || !hasAccountRecent(kaona)) return Promise.resolve(null);
        if (!lfFirstP) lfFirstP = listenSourceOf(kaona).recent({ page: 1 }).catch(() => null);
        return lfFirstP;
    };
    let lfRecent = null;
    // Lucas, 26 Nov. (« Activité récente » 7 days old though he played yesterday and today): Last.fm answered
    // « Operation failed » for hours (/v1/lastfm/recent 503), and the listens of this device whose song this
    // session had not loaded were left out. His ListenBrainz listens (public) stand in for Last.fm's, and the
    // newest listens of the log are asked for by their id (withRecentSongs).
    let recentLog = log;
    if (self) {
        const fetchImpl = (platform && platform.fetchImpl) || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
        const listenBrainzRecent = async () => {
            if (!fetchImpl || (typeof library.offlineNow === 'function' && library.offlineNow())) return [];
            const user = await listenBrainzUser({ db, kaona, off: false });
            if (!user) return [];
            const r = await listenBrainzSource({ user, fetchImpl, count: 50 }).page(0);
            return (r && r.items) || [];
        };
        lastfmFirst().then(async (r) => {
            let list = r && Array.isArray(r.tracks) ? r.tracks.filter((x) => x && x.title) : [];
            if (!r) list = await listenBrainzRecent().catch(() => []);
            if (!list.length) return;
            lfRecent = list;
            if (page.isConnected && tab === 'overview') setTab(tab);
        });
        withRecentSongs(all, { load: library.playerTrack, getTrackSync: library.getTrackSync }).then((rows) => {
            if (!foundMoreSongs(all, rows)) return;
            recentLog = rows;
            if (page.isConnected && tab === 'overview') setTab(tab);
        }).catch(() => {});
    }
    // A scrobble of « Activité récente » not known by its id here: shown by its name, played and opened as the
    // diary's rows (namedOf, playNamed).
    function scrobbleRow(x) {
        const own = !x.cover && x.album ? albumsByKey(library).get(albumLikeKey({ artist: x.artist, title: x.album })) : null;
        const cover = x.cover || (own && own.cover) || (x.artist ? knownCover({ artist: x.artist, album: x.album || '', title: x.title }) : '') || '';
        const route = x.artist ? artistRouteOf(x.artist) : null;
        const row = activityRow({ cover, q: x, verb: t('profile.act.listened'),
            title: [x.artist ? textLink(x.artist, () => { if (route) go(route); }) : null, x.artist ? ' - ' : null, textLink(x.title || '', () => openTrack(() => namedOf({ ...x, cover })))],
            at: x.at, live: !!x.live, onclick: player ? () => playNamed(x) : null });
        rowTools(row, () => namedOf({ ...x, cover }));
        return row;
    }

    function openSettings() {
        try {
            if (window.parent !== window && window.parent.kaonaPlayer && typeof window.parent.kaonaPlayer.openSettings === 'function') { window.parent.kaonaPlayer.openSettings('general'); return; }
        } catch { /* not the player's page */ }
        go('/settings?tab=general');
    }

    // ----- the tabs -----
    // « Artistes » entre Journal et Statistiques, sur son propre profil (1er déc., Lucas : l'onglet Artistes quitte la
    // barre du haut pour le profil) : ses artistes, ceux de sa bibliothèque.
    const tabs = [['overview', t('profile.tab.overview')], ['music', t('profile.tab.music')], ['films', t('profile.tab.films')], ['diary', t('profile.tab.diary')], ...(self ? [['artists', t('common.artists')]] : []), ['stats', t('profile.tab.stats')], ['friends', t('profile.tab.friends')]];
    let tab = new URLSearchParams(location.hash.split('?')[1] || '').get('tab') || 'overview';
    const bar = h('div', { class: 'pf-tabs', role: 'tablist' });
    const body = h('div', { class: 'pf-body' });
    // A tab he opened is in the address: the page drawn again, or come back to, opens on it.
    function pickTab(k) {
        const [path] = location.hash.split('?');
        if (/^#\/(profile|u\/)/.test(path)) history.replaceState(history.state, '', path + (k === 'overview' ? '' : '?tab=' + k));
        setTab(k);
    }
    function setTab(k) {
        tab = k;
        bar.replaceChildren(...tabs.map(([key, label]) => h('button', { type: 'button', role: 'tab', class: 'pf-tab' + (key === tab ? ' is-on' : ''), 'aria-selected': key === tab ? 'true' : 'false', onclick: () => pickTab(key) }, label)));
        body.replaceChildren(...(PAINT[tab] || PAINT.overview)());
        // A phone's row of tabs scrolls: the open one is in sight.
        requestAnimationFrame(() => {
            const on = bar.querySelector('.is-on');
            if (on && bar.scrollWidth > bar.clientWidth) bar.scrollLeft = on.offsetLeft - bar.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2;
        });
    }

    // Favourite films: the four he chose (synced, or the server's), else his best rated liked ones. Someone
    // else's: the server's only (Lucas, 21 Nov.: a friend's page showed his own four, this device's).
    const favFilms = () => {
        const theirs = remote && remote.favorites && remote.favorites.films && remote.favorites.films.length ? remote.favorites.films : null;
        const chosen = theirs || (self ? local.favFilms : null);
        if (chosen && chosen.length) {
            const byId = new Map((films || []).map((f) => [f.tmdbId, f]));
            return chosen.slice(0, 5).map((c) => {
                const j = byId.get(c.tmdbId);
                const poster = c.poster && !/\/undefined$|\/null$/.test(c.poster) ? c.poster : (j ? (j.poster || tmdb(j.posterPath)) : '');
                return { ...(j || {}), ...c, poster };
            });
        }
        return (films || []).filter((f) => f.liked || Number(f.rating) >= 4.5).sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0)).slice(0, 5);
    };
    // Favourite albums: the four he chose (« + », synced), else his hearts (album-likes.js), the newest; a
    // friend's from the server.
    const favAlbums = () => {
        if (!self) return ((remote && remote.favorites && remote.favorites.albums) || []).slice(0, 5);
        const byKey = albumsByKey(library);
        const chosen = (local.favAlbums || []).map((k) => byKey.get(k)).filter(Boolean);
        return (chosen.length ? chosen : likedAlbums(library)).slice(0, 5);
    };

    const PAINT = {
        artists() {
            // La page Artistes elle-même (views.js viewArtists, tri compris), dans le corps du profil.
            const box = h('div', { class: 'pf-artistspage' });
            viewArtists({ library, go, platform, db, rerender: () => { if (tab === 'artists') setTab('artists'); } })
                .then((el) => { box.replaceChildren(el); })
                .catch(() => {});
            return [box];
        },
        overview() {
            const ff = favFilms();
            const fa = favAlbums();
            // Films (2:3) and albums (1:1) side by side, the same height (Lucas, 18 Nov.): the albums' column is
            // 1.5 times wider (pf-favs in profile.css).
            // Someone else's page: a column he has nothing in is left out (21 Nov.: a member with no Kaona films).
            const filmsCol = self || ff.length ? h('div', { class: 'pf-favs__col' }, h('h3', null, t('profile.favFilms'), self ? editPlus(t('profile.chooseFilms'), () => chooseFilms()) : null),
                ff.length ? h('div', { class: 'pf-favs__films' }, ...ff.map((f) => poster(f, { onclick: () => openFilm(f) }))) : h('p', { class: 'pf-favs__none' }, t('profile.favNone'))) : null;
            const albumsCol = self || fa.length ? h('div', { class: 'pf-favs__col' }, h('h3', null, t('profile.favAlbums'), self ? editPlus(t('profile.chooseAlbums'), () => chooseAlbums()) : null),
                fa.length ? h('div', { class: 'pf-favs__albums' }, ...fa.map((a) => square(a, go, { bare: true }))) : h('p', { class: 'pf-favs__none' }, t('profile.favNone'))) : null;
            const favRow = filmsCol || albumsCol ? h('div', { class: 'pf-favs' + (filmsCol && albumsCol ? '' : ' pf-favs--one') }, filmsCol, albumsCol) : null;
            // Recent: his listens and his films, mixed by date.
            // His Last.fm scrobbles with them once Last.fm answers (every device's, profile-recent.js), each song once.
            const recent = recentMusic(recentLog, lfRecent && lfRecent.filter((x) => x.live || !isHiddenScrobble(x.artist, x.title, x.at)));
            for (const f of (films || []).slice().sort((a, b) => String(b.watchedOn).localeCompare(String(a.watchedOn))).slice(0, 6)) recent.push({ at: Date.parse(f.watchedOn) || 0, kind: 'film', f });
            recent.sort((a, b) => b.at - a.at);
            const listening = remote && remote.listening;
            const month = topsOf(log, Date.now() - 30 * DAY, albumIdOf);
            // This month's artists: this device's listens at once, Last.fm's when it answers with more (18 Nov.:
            // « ça fetche uniquement quelques écoutes »), ten of them.
            const monthList = h('div', { class: 'pf-mini-list' }, month.artists.slice(0, 10).map((a, i) => miniArtist(a, i, go)));
            const monthCard = h('section', { class: 'pf-card', hidden: !month.artists.length }, h('h3', null, t('profile.thisMonth')), monthList);
            lastfm('1month').then((r) => {
                if (!r || !monthList.isConnected) return;
                const lf = fromLastfm(r, library, albumIdOf);
                if (lf.artists.length && lf.n > month.artists.reduce((x, y) => x + (y.n || 0), 0)) {
                    monthList.replaceChildren(...lf.artists.slice(0, 10).map((a, i) => miniArtist(a, i, go)));
                    monthCard.hidden = false;
                }
            });
            // The right column (« ça fait un peu vide à droite »): his numbers and this month's artists.
            // His listens day by day here too (Lucas, 20 Nov.), under his numbers.
            const calCard = self ? h('section', { class: 'pf-card pf-card--cal' }, h('h3', null, t('profile.calendar')), calendarBox({ log, kaona, owner: me.handle, onDay: openDay })) : null;
            const side = h('aside', { class: 'pf-side' }, self ? numbersCard() : null, calCard, monthCard);
            const main = h('div', { class: 'pf-main' }, ...[
                favRow,
                !self && listening ? section(listening.live ? t('profile.nowListening') : t('profile.lastListened'), activityRow({ cover: listening.cover, q: listening, title: [listening.artist, listening.title].filter(Boolean).join(' - '), sub: listening.album || '', at: listening.at, live: listening.live })) : null,
                recent.length ? section(t('profile.recent'), h('div', { class: 'pf-feed' }, recent.slice(0, 10).map((x) => {
                    if (x.kind === 'lastfm') return scrobbleRow(x.x);
                    if (x.kind !== 'music') {
                        return activityRow({ cover: tmdb(x.f.posterPath, 'w154') || x.f.poster, verb: t('profile.act.watched'), title: filmLink(x.f, x.f.title + (x.f.year ? ` (${x.f.year})` : '')), extra: [stars(x.f.rating), x.f.liked ? '♥' : '', x.f.rewatch ? '↻' : ''].filter(Boolean).join(' '), when: filmAgo(x.f.watchedOn), film: true });
                    }
                    // « a écouté Artiste — Titre » (Lucas, 18 Nov.), not the artist alone; the artist opens his page
                    // and the title the song's (20 Nov.), the row's background plays it, as before.
                    const tr = x.tr;
                    const row = activityRow({ cover: tr.cover, q: tr, verb: t('profile.act.listened'),
                        title: [tr.artist ? textLink(tr.artist, () => go(artistRouteOf(tr.artist))) : null, tr.artist ? ' - ' : null, textLink(tr.title || '', () => openTrack(() => tr))],
                        at: x.at, onclick: player ? () => player.playTracks([tr.id], 0, 'profile', name) : null });
                    rowTools(row, () => tr);
                    return row;
                }))) : null,
            ].filter(Boolean));
            return [h('div', { class: 'pf-overview' }, main, side)];
        },
        music() {
            if (!self) return [hiddenOrEmpty('listens')];
            let period = 'month';
            const left = h('div', { class: 'pf-music__main' });
            const right = h('aside', { class: 'pf-music__side' });
            const chips = h('div', { class: 'chips pf-period' });
            const LF = { month: '1month', half: '6month', all: 'overall' };
            const pls = (library.playlists || []).slice(0, 12);
            const playlistsSec = pls.length ? section(t('profile.playlists'), h('div', { class: 'pf-grid' }, pls.map((p) => h('button', { type: 'button', class: 'pf-square', onclick: () => go('/playlist/' + encodeURIComponent(p.id)) },
                art(thumb(playlistArt(library, p.id) || ((library.playlistCovers && library.playlistCovers(p.id)) || [])[0] || '', 300), { cls: 'pf-square__art', alt: '' }),
                h('span', { class: 'pf-square__t' }, p.title), h('span', { class: 'pf-square__s' }, t('common.trackCount', { n: p.count || 0 })))))) : null;
            // This device's listens with his Last.fm scrobbles (the last ones read at once, then Last.fm's answer).
            const calendarSec = section(t('profile.calendar'), calendarBox({ log, kaona, owner: me.handle, onDay: openDay }), h('div', { class: 'pf-cal__legend muted' }, t('profile.calendarSub')));
            const paint = () => {
                const since = period === 'month' ? Date.now() - 28 * DAY : period === 'half' ? Date.now() - 182 * DAY : 0;
                let tp = topsOf(log, since, albumIdOf);
                const asked = period;
                // Last.fm's (every scrobble) once it answers, when it knows more than this device.
                lastfm(LF[period]).then((r) => {
                    if (!r || asked !== period || !left.isConnected) return;
                    const lf = fromLastfm(r, library, albumIdOf);
                    const here = tp.artists.reduce((x, y) => x + (y.n || 0), 0);
                    if (lf.artists.length && lf.n > here) { tp = lf; draw(); }
                });
                draw();
                function draw() {
                    chips.replaceChildren(...[['month', t('profile.period.month')], ['half', t('profile.period.half')], ['all', t('profile.period.all')]].map(([k, l]) => h('button', { type: 'button', class: 'chip' + (k === period ? ' is-on' : ''), onclick: () => { period = k; paint(); } }, l)));
                    left.replaceChildren(...[
                        tp.artists.length ? section(t('profile.topArtists'), h('div', { class: 'pf-artists' }, tp.artists.slice(0, 10).map((a) => artistBubble(a, go)))) : null,
                        tp.albums.length ? section(t('profile.topAlbums'), h('div', { class: 'pf-grid' }, tp.albums.slice(0, 10).map((a) => square({ ...a, sub: playsText(a.n) }, go)))) : null,
                        !tp.artists.length ? h('p', { class: 'muted' }, t('profile.noListens')) : null,
                        playlistsSec].filter(Boolean));
                    right.replaceChildren(...[
                        tp.songs.length ? section(t('profile.topSongs'), h('ol', { class: 'pf-songs' }, tp.songs.slice(0, 15).map((x, i) => h('li', null,
                            h('span', { class: 'pf-songs__n' }, String(i + 1)),
                            songArt(x.track),
                            h('span', { class: 'pf-songs__t' }, x.track.title, h('small', null, x.track.artist || '')),
                            h('span', { class: 'pf-songs__c' }, nf(x.n)))))) : null,
                        calendarSec].filter(Boolean));
                }
            };
            paint();
            return [chips, h('div', { class: 'pf-music' }, left, right)];
        },
        // Statistiques (Lucas, 18 Nov.: « si on veut avoir plus de statistiques, on peut rajouter un onglet
        // statistiques à côté de Amis »): Last.fm's whole history, then the films.
        stats() {
            if (!self) return [hiddenOrEmpty('stats')];
            const out = [];
            const u = lfStats && lfStats.user;
            if (u) {
                const since = u.registered ? new Date(u.registered) : null;
                const days = since ? Math.max(1, Math.round((Date.now() - since.getTime()) / DAY)) : 0;
                out.push(section(t('profile.stats.music'), h('div', { class: 'astats__grid pf-filmstats' },
                    tileOf(t('profile.num.scrobbles'), nf(u.playcount), since ? t('profile.stats.since', { year: since.getFullYear() }) : ''),
                    u.artists ? tileOf(t('profile.num.artists'), nf(u.artists), '') : null,
                    u.albums ? tileOf(t('profile.stats.albums'), nf(u.albums), '') : null,
                    u.tracks ? tileOf(t('profile.stats.tracks'), nf(u.tracks), '') : null,
                    days ? tileOf(t('profile.stats.perDay'), nf(Math.round(u.playcount / days)), t('profile.stats.perDaySub')) : null)));
                // One year alone says nothing its months do not: the months then.
                if ((lfStats.years || []).length > 1 || ((lfStats.years || []).length && !(lfStats.months || []).length)) out.push(section(t('profile.stats.years'), bars(lfStats.years.map((y) => [String(y.year), y.count]))));
                if ((lfStats.months || []).length) out.push(section(t('profile.stats.months'), bars(lfStats.months.map((m) => [new Date(m.month + '-15T12:00:00').toLocaleDateString(getLang(), { month: 'short' }), m.count]))));
            } else {
                out.push(section(t('profile.stats.music'), h('div', { class: 'astats__grid pf-filmstats' }, tileOf(t('profile.num.plays', { year: new Date().getFullYear() }), nf(yearPlays), ''))));
                if (!lfStats) out.push(h('p', { class: 'muted' }, t('profile.stats.historyHint')));
            }
            if (films && films.length) {
                const rated = films.filter((f) => Number(f.rating) > 0);
                const avg = rated.length ? rated.reduce((x, f) => x + Number(f.rating), 0) / rated.length : 0;
                const hours = Math.round(films.reduce((x, f) => x + (Number(f.runtime) || 0), 0) / 60);
                const perYear = new Map();
                for (const f of films) { const y = String(f.watchedOn || '').slice(0, 4); if (y) perYear.set(y, (perYear.get(y) || 0) + 1); }
                out.push(section(t('profile.stats.films'), h('div', { class: 'astats__grid pf-filmstats' },
                    tileOf(t('profile.films.total'), nf(films.length), t('profile.films.yearN', { n: yearFilmsOf() })),
                    avg ? tileOf(t('profile.films.avg'), avg.toFixed(1).replace('.', ',') + ' ★', t('profile.films.rated', { n: rated.length })) : null,
                    hours ? tileOf(t('profile.films.hours'), nf(hours) + ' h', '') : null,
                    h('div', { class: 'astats__tile astats__tile--wide' }, h('div', { class: 'astats__label' }, t('profile.films.ratings')), histogram(films)))));
                if (perYear.size > 1) out.push(section(t('profile.stats.filmYears'), bars([...perYear.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([y, n]) => [y, n]))));
            }
            return out;
        },
        films() {
            if (!films) return [filmsLoading ? h('p', { class: 'muted' }, t('profile.loading')) : hiddenOrEmpty('films')];
            if (!films.length) return [h('p', { class: 'muted' }, t('profile.noFilms'))];
            const rated = films.filter((f) => Number(f.rating) > 0);
            const avg = rated.length ? rated.reduce((s, f) => s + Number(f.rating), 0) / rated.length : 0;
            const hours = Math.round(films.filter((f) => String(f.watchedOn || '').slice(0, 4) === String(new Date().getFullYear())).reduce((s, f) => s + (Number(f.runtime) || 0), 0) / 60);
            const best = rated.slice().sort((a, b) => Number(b.rating) - Number(a.rating) || (b.liked ? 1 : 0) - (a.liked ? 1 : 0)).slice(0, 12);
            const liked = films.filter((f) => f.liked).slice(0, 12);
            return [
                h('div', { class: 'astats__grid pf-filmstats' },
                    tileOf(t('profile.films.total'), nf(films.length), t('profile.films.yearN', { n: yearFilms })),
                    tileOf(t('profile.films.avg'), avg ? avg.toFixed(1).replace('.', ',') + ' ★' : '–', t('profile.films.rated', { n: rated.length })),
                    hours ? tileOf(t('profile.films.hours'), nf(hours) + ' h', t('profile.films.thisYear')) : null,
                    h('div', { class: 'astats__tile astats__tile--wide' }, h('div', { class: 'astats__label' }, t('profile.films.ratings')), histogram(films))),
                best.length ? section(t('profile.films.best'), h('div', { class: 'pf-posters' }, best.map((f) => poster(f, { onclick: () => openFilm(f) })))) : null,
                liked.length ? section(t('profile.films.liked'), h('div', { class: 'pf-posters' }, liked.map((f) => poster(f, { onclick: () => openFilm(f) })))) : null,
            ].filter(Boolean);
        },
        diary() {
            // « Radios » (radio-keep.js): his own journal only, what passed on the radios he listened to.
            const kinds = [['music', t('profile.diary.music')], ['films', t('profile.diary.films')], ...(self && radioKeep() ? [['radios', t('radioKeep.diaryPill')]] : [])];
            const pills = h('div', { class: 'chips pf-period' }, kinds.map(([k, l]) => h('button', { type: 'button', class: 'chip' + (k === diaryKind ? ' is-on' : ''), onclick: () => { diaryKind = k; setTab('diary'); } }, l)));
            // « Il y a un an » (day-sheet.js) above his own journal.
            return [self ? onThisDayCard({ kaona, open: openDay }) : null, pills, ...(diaryKind === 'music' ? musicDiary() : diaryKind === 'radios' && self && radioKeep() ? radioDiary() : filmDiary())].filter(Boolean);
        },
    };
    let diaryKind = 'music';
    // A day of his journal (day-sheet.js): a square of the grid, a year of « Il y a un an ».
    function openDay(date) { openDaySheet({ date, kaona, library, player, toast, platform }); }
    // The music diary: his Last.fm scrobbles when he linked it (18 Nov.: the diary showed only Kaolu Player's
    // few listens; Last.fm has every device's), 50 a page with « Voir plus », day by day; Kaona's own listens
    // meanwhile, and when Last.fm is not linked or does not answer (kaona-api scrobble.js recent).
    // `lfDiary`: the pages read, kept while the profile is open (tabs drawn again).
    let lfDiary = null; // { tracks, page, pages, total, failed, loading }
    let lfRepaint = null; // the diary on screen now, drawn again when the first page comes
    function musicDiary() {
        if (!self) return [hiddenOrEmpty('listens')];
        if (!hasAccountRecent(kaona) || (lfDiary && lfDiary.failed)) {
            const own = h('div', { class: 'pf-diary-own' });
            const paintOwn = () => own.replaceChildren(...kaonaDiary(paintOwn));
            paintOwn();
            return [own];
        }
        const box = h('div', { class: 'pf-diary-lf' });
        const paintBox = () => {
            if (!box.isConnected && box.childNodes.length) return;
            if (lfDiary && lfDiary.failed) { box.replaceChildren(...kaonaDiary(paintBox)); return; }
            if (!lfDiary || !lfDiary.tracks.length) {
                // Not answered yet: his Kaona listens meanwhile (no empty page); nothing scrobbled: the same.
                box.replaceChildren(...kaonaDiary(paintBox));
                return;
            }
            box.replaceChildren(...lastfmDiary(paintBox));
        };
        lfRepaint = () => { if (box.isConnected) paintBox(); };
        if (!lfDiary) {
            lfDiary = { tracks: [], page: 0, pages: 1, total: 0, failed: false, loading: true };
            lastfmFirst().then((r) => {
                if (!r) throw new Error('lastfm');
                const list = (r && Array.isArray(r.tracks)) ? r.tracks : [];
                lfDiary = { tracks: dedupeScrobbles([], list), page: 1, pages: Number(r && r.pages) || 1, total: Number(r && r.total) || list.length, failed: !list.length, loading: false, source: r.source || 'lastfm' };
            }).catch(() => { lfDiary = { tracks: [], page: 0, pages: 0, total: 0, failed: true, loading: false }; })
                .then(() => { if (lfRepaint) lfRepaint(); });
        }
        paintBox();
        return [box];
    }
    // Every scrobble once (a page may repeat the last ones of the one before when he scrobbled meanwhile).
    function dedupeScrobbles(have, more) {
        const seen = new Set(have.map((x) => (x.live ? 'live' : x.at) + '|' + x.artist + '|' + x.title));
        const out = have.slice();
        for (const x of more) {
            if (!x || !x.title) continue;
            const k = (x.live ? 'live' : x.at) + '|' + x.artist + '|' + x.title;
            if (seen.has(k)) continue;
            seen.add(k);
            out.push(x);
        }
        return out;
    }
    function lastfmDiary(repaint) {
        const d = lfDiary;
        const dayOf = (at) => { const x = new Date(at); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
        // Without the ones he took out (hidden in Kaona: Last.fm cannot delete a scrobble from an app).
        const rows = d.tracks.filter((x) => x.live || !x.at || !isHiddenScrobble(x.artist, x.title, x.at)).map((x) => ({ x, dk: dayOf(x.live || !x.at ? Date.now() : x.at) }));
        const groups = new Map();
        for (const r of rows) { const k = r.dk.slice(0, 7); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
        const byKey = albumsByKey(library);
        const more = d.page < d.pages ? h('button', { type: 'button', class: 'btn pf-diary__more' }, t('profile.diary.more')) : null;
        if (more) {
            more.addEventListener('click', async () => {
                if (d.loading) return;
                d.loading = true;
                more.disabled = true;
                try {
                    const r = await listenSourceOf(kaona).recent({ page: d.page + 1 });
                    d.tracks = dedupeScrobbles(d.tracks, (r && r.tracks) || []);
                    d.page += 1;
                    d.pages = Number(r && r.pages) || d.page;
                    d.loading = false;
                    repaint();
                } catch {
                    d.loading = false;
                    more.disabled = false;
                    if (toast) toast(t('profile.diary.moreError'));
                }
            });
        }
        return [
            h('p', { class: 'pf-diary__src muted' }, t(d.source === 'kaona' ? 'profile.diary.kaona' : 'profile.diary.lastfm', { n: nf(d.total || d.tracks.length) })),
            ...[...groups.entries()].map(([ym, rs]) => h('section', { class: 'pf-diary' },
                h('h3', { class: 'pf-diary__m' }, new Date(ym + '-01T12:00:00').toLocaleDateString(getLang(), { month: 'long', year: 'numeric' })),
                ...rs.map((r, i) => {
                    const x = r.x;
                    // His library's cover of that album when Last.fm has none, else Deezer's or iTunes' (looked up when
                    // the row comes near the screen, artist-photos.js namedCover).
                    const own = !x.cover && x.album ? byKey.get(albumLikeKey({ artist: x.artist, title: x.album })) : null;
                    const q = !x.cover && !(own && own.cover) && x.artist ? { artist: x.artist, album: x.album || '', title: x.title } : null;
                    const cover = x.cover || (own && own.cover) || (q && knownCover(q)) || '';
                    const pic = art(thumb(cover, 96), { cls: 'pf-diary__p pf-diary__p--sq', alt: '' });
                    if (q && !cover) fillCover(pic, q);
                    const route = artistRouteOf(x.artist);
                    const artistLink = x.artist ? textLink(x.artist, () => { if (route) go(route); }) : null;
                    const row = h('div', { class: 'pf-diary__row pf-diary__row--music pf-diary__row--lf', role: 'button', tabindex: '0', title: [x.artist, x.title].filter(Boolean).join(' - ') },
                        h('span', { class: 'pf-diary__d' }, i && rs[i - 1].dk === r.dk ? '' : String(Number(r.dk.slice(8, 10)))),
                        pic,
                        // « Artiste — Titre », as the overview (Lucas, 19 Nov.); the title opens the song's page (20 Nov.).
                        h('span', { class: 'pf-diary__t' }, artistLink, artistLink ? ' - ' : null, textLink(x.title, () => openTrack(() => namedOf({ ...x, cover })))),
                        rowEnd(h('span', { class: 'pf-diary__c' + (x.live ? ' is-live' : '') }, x.live ? t('profile.live') : x.at ? ago(x.at) : '')));
                    // The song playing now has no date yet: nothing to hide.
                    rowTools(row, () => namedOf({ ...x, cover }));
                    return diaryRow(row, { title: x.title, artist: x.artist, cover,
                        play: () => playNamed(x), route,
                        lf: !x.live && x.at ? hiddenScrobbleKey(x.artist, x.title, x.at) : null, repaint });
                }))),
            more,
        ].filter(Boolean);
    }
    // The radios' journal (Lucas, 22 Nov.): each song heard on a radio, its radio and its hour, day by day, with
    // the same buttons on hover as the other rows (♥, + Playlist, + File); a click plays it on his sources.
    function radioDiary() {
        const keep = radioKeep();
        const box = h('div', { class: 'pf-diary-radio' }, h('p', { class: 'muted' }, t('profile.loading')));
        keep.entries({ limit: 300 }).then((list) => {
            if (!list.length) { box.replaceChildren(h('p', { class: 'muted' }, t('radioKeep.diaryEmpty'))); return; }
            const dayOf = (at) => { const x = new Date(at); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
            const groups = new Map();
            for (const x of list) { const dk = dayOf(x.at); const k = dk.slice(0, 7); if (!groups.has(k)) groups.set(k, []); groups.get(k).push({ x, dk }); }
            const hour = (at) => new Date(at).toLocaleTimeString(getLang(), { hour: '2-digit', minute: '2-digit' });
            box.replaceChildren(h('p', { class: 'pf-diary__src muted rk-note' }, t('radioKeep.diaryNote', { n: nf(list.length) })),
                ...[...groups.entries()].map(([ym, rs]) => h('section', { class: 'pf-diary' },
                    h('h3', { class: 'pf-diary__m' }, new Date(ym + '-01T12:00:00').toLocaleDateString(getLang(), { month: 'long', year: 'numeric' })),
                    ...rs.map((r, i) => {
                        const x = r.x;
                        const q = !x.cover && x.artist ? { artist: x.artist, album: x.album || '', title: x.title } : null;
                        const cover = x.cover || (q && knownCover(q)) || '';
                        const pic = art(thumb(cover, 96), { cls: 'pf-diary__p pf-diary__p--sq', alt: '' });
                        if (q && !cover) fillCover(pic, q);
                        const route = artistRouteOf(x.artist);
                        const artistLink = x.artist ? textLink(x.artist, () => { if (route) go(route); }) : null;
                        const row = h('div', { class: 'pf-diary__row pf-diary__row--music pf-diary__row--lf', role: 'button', tabindex: '0', title: [x.artist, x.title].filter(Boolean).join(' - ') },
                            h('span', { class: 'pf-diary__d' }, i && rs[i - 1].dk === r.dk ? '' : String(Number(r.dk.slice(8, 10)))),
                            pic,
                            h('span', { class: 'pf-diary__t' }, artistLink, artistLink ? ' - ' : null, textLink(x.title, () => openTrack(() => namedOf({ ...x, cover })))),
                            rowEnd(h('span', { class: 'pf-diary__radio' }, x.stationName + ' · ' + hour(x.at))));
                        rowTools(row, () => namedOf({ ...x, cover }));
                        return diaryRow(row, { title: x.title, artist: x.artist, cover, play: () => playNamed(x), route });
                    }))));
        }).catch(() => box.replaceChildren(h('p', { class: 'muted' }, t('radioKeep.diaryEmpty'))));
        return [box];
    }
    // His listens in Kaolu Player: the albums he played, day by day (every one: recentListens).
    function kaonaDiary(repaint = () => setTab('diary')) {
        const rows = [];
        const seen = new Set();
        for (const p of all) {
            const tr = p.track || p;
            const at = Number(p.startedAt) || 0;
            if (!at || !(tr.title || tr.album)) continue;
            if (isHiddenListen(at, tr.title)) continue;
            const day = new Date(at);
            const dk = day.getFullYear() + '-' + String(day.getMonth() + 1).padStart(2, '0') + '-' + String(day.getDate()).padStart(2, '0');
            const what = tr.album && !/playlist/i.test(String(tr.albumKey || '')) ? 'a|' + fold(tr.artist) + '|' + fold(tr.album) : 't|' + fold(tr.artist) + '|' + fold(tr.title);
            const key = dk + '|' + what;
            if (seen.has(key)) { const r = rows.find((x) => x.key === key); if (r) { r.n += 1; r.hide.push(hiddenKey(at, tr.title)); } continue; }
            seen.add(key);
            rows.push({ key, dk, at, tr, n: 1, album: what.startsWith('a|'), hide: [hiddenKey(at, tr.title)] });
            if (rows.length >= 160) break;
        }
        if (!rows.length) return [h('p', { class: 'muted' }, t('profile.noListens'))];
        const groups = new Map();
        for (const r of rows) { const k = r.dk.slice(0, 7); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
        return [...groups.entries()].map(([ym, rs]) => h('section', { class: 'pf-diary' },
            h('h3', { class: 'pf-diary__m' }, new Date(ym + '-01T12:00:00').toLocaleDateString(getLang(), { month: 'long', year: 'numeric' })),
            ...rs.map((r, i) => {
                const albumId = r.album ? albumIdOf(albumLikeKey({ artist: r.tr.artist, title: r.tr.album })) : null;
                const q = !r.tr.cover && r.tr.artist ? (r.album ? { artist: r.tr.artist, album: r.tr.album } : { artist: r.tr.artist, title: r.tr.title }) : null;
                const cover = r.tr.cover || (q && knownCover(q)) || '';
                const pic = art(thumb(cover, 96), { cls: 'pf-diary__p pf-diary__p--sq', alt: '' });
                if (q && !cover) fillCover(pic, q);
                const row = h('div', { class: 'pf-diary__row pf-diary__row--music', role: 'button', tabindex: '0', title: [r.tr.artist, r.album ? r.tr.album : r.tr.title].filter(Boolean).join(' - ') },
                    h('span', { class: 'pf-diary__d' }, i && rs[i - 1].dk === r.dk ? '' : String(Number(r.dk.slice(8, 10)))),
                    pic,
                    // The artist opens his page; the title its album's page, or the song's (20 Nov.).
                    h('span', { class: 'pf-diary__t' },
                        r.tr.artist ? textLink(r.tr.artist, () => go(artistRouteOf(r.tr.artist))) : null, r.tr.artist ? ' - ' : null,
                        r.album
                            ? (albumId ? textLink(r.tr.album, () => go('/album/' + encodeURIComponent(albumId))) : r.tr.album)
                            : textLink(r.tr.title, () => openTrack(() => (r.tr.id ? r.tr : namedOf(r.tr))))),
                    rowEnd(h('span', { class: 'pf-diary__c' }, playsText(r.n))));
                // An album played that day: played from its start (its page when its songs cannot be read); a song: itself.
                const play = albumId
                    ? () => playAlbum(albumId)
                    : (player && r.tr.id ? () => player.playTracks([r.tr.id], 0, 'profile:' + r.tr.id, name) : () => playNamed(r.tr));
                if (!r.album) rowTools(row, () => (r.tr.id ? r.tr : namedOf(r.tr)));
                return diaryRow(row, { title: r.album ? r.tr.album : r.tr.title, artist: r.tr.artist, cover,
                    play, route: artistRouteOf(r.tr.artist), album: albumId, kaona: r.hide, repaint });
            })));
    }
    // A diary row (Lucas, 18 Nov.): with a mouse a click selects it (Ctrl adds, Shift a range), a double click plays
    // it; Suppr or ⌫ takes the ones selected out of the journal; a right click opens their menu. A touch screen
    // keeps its one tap to play, and its long press for the menu.
    const mouse = () => typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(hover: hover)').matches;
    const rowActs = new WeakMap(); // row -> { title, artist, cover, play, route, album, lf, kaona, repaint }
    let anchor = null; // the last row clicked (Shift: the range from it)
    const diaryRows = (from) => [...((from && from.closest('.pf-body')) || body).querySelectorAll('.pf-diary__row--music')];
    const selected = (from) => diaryRows(from).filter((x) => x.classList.contains('is-selected'));
    function selectRow(row, e) {
        const list = diaryRows(row);
        if (e && e.shiftKey && anchor && anchor.isConnected && anchor !== row) {
            const a = list.indexOf(anchor);
            const b = list.indexOf(row);
            if (!(e.ctrlKey || e.metaKey)) for (const x of list) x.classList.remove('is-selected');
            for (const x of list.slice(Math.min(a, b), Math.max(a, b) + 1)) x.classList.add('is-selected');
        } else if (e && (e.ctrlKey || e.metaKey)) {
            row.classList.toggle('is-selected');
            anchor = row;
        } else {
            for (const x of list) if (x !== row) x.classList.remove('is-selected');
            row.classList.add('is-selected');
            anchor = row;
        }
        try { row.focus({ preventScroll: true }); } catch { /* gone */ }
    }
    function diaryRow(row, acts) {
        rowActs.set(row, acts);
        row.addEventListener('click', (e) => {
            if (e.target.closest('.pf-diary__a, .pf-diary__acts')) return;
            if (!mouse()) { acts.play(); return; }
            selectRow(row, e);
        });
        row.addEventListener('dblclick', (e) => {
            if (!mouse() || e.target.closest('.pf-diary__a, .pf-diary__acts')) return;
            row.classList.remove('is-selected');
            acts.play();
        });
        row.addEventListener('keydown', (e) => {
            if (e.target !== row) return;
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); acts.play(); return; }
            // Only the rows selected, once per press (a key held down does not empty the journal).
            if (e.key === 'Delete' || e.key === 'Backspace') {
                e.preventDefault();
                if (e.repeat) return;
                const sel = selected(row);
                if (sel.length) removeRows(sel);
            }
        });
        row.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            if (!row.classList.contains('is-selected')) selectRow(row, null);
            const sel = selected(row);
            const many = sel.length > 1;
            const removable = sel.filter((x) => { const a = rowActs.get(x); return a && (a.lf || (a.kaona && a.kaona.length)); });
            const lfOnes = removable.some((x) => rowActs.get(x).lf);
            // The picture now in the row (a cover found later replaced the placeholder there).
            const shown = row.querySelector('img.pf-diary__p');
            const cover = (shown && shown.getAttribute('src')) || acts.cover || '';
            openActionSheet({
                cover: cover || '', title: acts.title || '', sub: acts.artist || '',
                at: mouse() ? { x: e.clientX, y: e.clientY } : null,
                items: [
                    { icon: '▶︎', label: t('profile.diary.menuPlay'), onclick: () => acts.play() },
                    removable.length ? { icon: '−', danger: true, label: removable.length > 1 ? t('profile.diary.menuRemoveN', { n: removable.length }) : t('profile.diary.menuRemove'),
                        sub: lfOnes ? t('profile.diary.removeLfSub') : t('profile.diary.removeKaonaSub'), onclick: () => removeRows(removable) } : null,
                    !many && acts.album ? { icon: '◼', label: t('profile.diary.menuAlbum'), onclick: () => go('/album/' + encodeURIComponent(acts.album)) } : null,
                    !many && acts.artist ? { icon: '◉', label: t('profile.diary.menuArtist'), onclick: () => go(acts.route || artistRouteOf(acts.artist)) } : null,
                ].filter(Boolean),
            });
        });
        return row;
    }
    // A song's page (views.js trackRoute), the song found when clicked (namedOf looks in the whole library).
    function openTrack(getTrack) {
        let tr = null;
        try { tr = getTrack(); } catch { /* not known */ }
        if (tr && tr.id) go(trackRoute(tr));
        else if (toast) toast(t('views.track.notFound'));
    }
    // A film's page in Kaona Video (the player's Vidéo mode: #/film/<TMDB id>, its router), Kaona Video coming on
    // screen; Kaona Music alone, or a film without its TMDB id: its page on TMDB, or a search on Letterboxd.
    function openFilm(f) {
        const id = Number(f && f.tmdbId) || 0;
        if (id) {
            try {
                const kp = window.parent !== window ? window.parent.kaonaPlayer : null;
                if (kp && typeof kp.openIn === 'function' && kp.openIn('video', '#/film/' + id)) return;
            } catch { /* not the player's page */ }
            openExternal(platform, 'https://www.themoviedb.org/movie/' + id);
            return;
        }
        if (f && f.title) openExternal(platform, 'https://letterboxd.com/search/films/' + encodeURIComponent(f.title) + '/');
    }
    const filmLink = (f, text) => textLink(text, () => openFilm(f), t('profile.openFilm'));
    // A song row's buttons on hover (Lucas, 20 Nov.), as the songs' rows (views.js queueActions): ♥, « + Playlist »
    // (app.js choosePlaylist: every playlist with a tick where the song already is), « + Queue », just before
    // « il y a X », which stays in sight. Made on the first hover only (a journal of hundreds of rows), the song
    // found then: getTrack().
    function rowTools(row, getTrack) {
        if (!player && !choosePlaylist && typeof library.toggleLike !== 'function') return;
        let built = false;
        const build = () => {
            if (built) return;
            built = true;
            let tr = null;
            try { tr = getTrack(); } catch { /* not known: no buttons */ }
            if (!tr || !tr.id) return;
            const id = tr.id;
            const stop = (f) => (e) => { e.stopPropagation(); f(); };
            const btn = (label, title, onclick, cls = '') => h('button', { type: 'button', class: 'btn btn--mini pf-diary__btn' + (cls ? ' ' + cls : ''), title, 'aria-label': title, onclick: stop(onclick) }, label);
            const liked = () => !!(typeof library.isLiked === 'function' && library.isLiked(id));
            const like = typeof library.toggleLike === 'function' ? btn(icon('liked', { size: 15 }), t('views.rows.like'), () => {
                const on = library.toggleLike(id);
                like.classList.toggle('is-on', on);
                like.setAttribute('aria-pressed', String(on));
                if (player && typeof player.paintBar === 'function') player.paintBar();
            }, 'pf-diary__like' + (liked() ? ' is-on' : '')) : null;
            if (like) like.setAttribute('aria-pressed', String(liked()));
            const acts = h('span', { class: 'pf-diary__acts' },
                like,
                choosePlaylist ? btn('+ Playlist', t('views.row.playlistTitle'), () => choosePlaylist([id])) : null,
                player ? btn(t('views.row.queue'), t('views.row.queueTitle'), () => {
                    // A song known by name: its search may go as far as a play's (views.js queueActions).
                    if (typeof library.armNamed === 'function' && String(id).startsWith('named:')) library.armNamed(id);
                    player.addToQueue([id]);
                    if (toast) toast(t('views.addedToQueue'));
                }) : null);
            const end = row.querySelector('.pf-row-end');
            if (end) end.prepend(acts); else row.append(acts);
        };
        row.addEventListener('pointerenter', build);
        row.addEventListener('focus', build);
    }
    // A scrobble as a song of Kaona: the library's own copy when it holds one (its likes and playlists are that
    // copy's: « déjà dans une playlist » shows), else the song known by name that the row's play uses (playNamed).
    function namedOf(x) {
        if (!library.namedTrack || !x || !x.title) return null;
        const g = library.namedTrack({ title: x.title, artist: x.artist, album: x.album || '', cover: x.cover || '' });
        if (!g) return null;
        let own = null;
        try { own = typeof library.findAlternativesSync === 'function' ? (library.findAlternativesSync(g)[0] || {}).track : null; } catch { /* the named one */ }
        return own && own.id && own.source !== 'youtube' ? own : g;
    }
    // Out of the journal: a Last.fm scrobble is hidden in Kaona on this device (Last.fm's API cannot delete one);
    // Kaona's own listens leave Historique too (history-hidden.js, as its Suppr).
    async function removeRows(rows) {
        const acts = rows.map((x) => rowActs.get(x)).filter(Boolean);
        const lf = acts.map((a) => a.lf).filter(Boolean);
        const own = acts.flatMap((a) => a.kaona || []);
        if (!lf.length && !own.length) return;
        try {
            if (lf.length) await hideScrobbles(db, lf);
            if (own.length) await hideListens(db, own);
        } catch (e) { toast(e.message || String(e)); return; }
        anchor = null;
        toast(lf.length ? t('profile.diary.hiddenLf') : t('profile.diary.removed'));
        const repaint = acts.find((a) => a.repaint);
        if (repaint) repaint.repaint();
    }
    function artistRouteOf(artist) {
        if (!artist) return null;
        return artistNameRoute(artist, library) || '/artist/' + encodeURIComponent('name:' + artist);
    }
    async function playAlbum(albumId) {
        try {
            const ids = typeof library.albumTracks === 'function' ? (await library.albumTracks(albumId)).map((x) => x.id) : [];
            if (player && ids.length) { player.playTracks(ids, 0, 'album:' + albumId, name); return; }
        } catch { /* its page instead */ }
        go('/album/' + encodeURIComponent(albumId));
    }
    function filmDiary() {
            if (!films) return [filmsLoading ? h('p', { class: 'muted' }, t('profile.loading')) : hiddenOrEmpty('films')];
            const list = films.filter((f) => f.watchedOn).slice().sort((a, b) => String(b.watchedOn).localeCompare(String(a.watchedOn))).slice(0, 120);
            if (!list.length) return [h('p', { class: 'muted' }, t('profile.noFilms'))];
            const groups = new Map();
            for (const f of list) { const k = String(f.watchedOn).slice(0, 7); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(f); }
            return [...groups.entries()].map(([ym, fs]) => h('section', { class: 'pf-diary' },
                h('h3', { class: 'pf-diary__m' }, new Date(ym + '-01T12:00:00').toLocaleDateString(getLang(), { month: 'long', year: 'numeric' })),
                ...fs.map((f) => h('div', { class: 'pf-diary__row' },
                    h('span', { class: 'pf-diary__d' }, String(Number(String(f.watchedOn).slice(8, 10)) || '')),
                    (() => { const src = f.poster || tmdb(f.posterPath, 'w92'); return src ? h('img', { class: 'pf-diary__p', src, alt: '', loading: 'lazy' }) : h('span', { class: 'pf-diary__p' }); })(),
                    h('span', { class: 'pf-diary__t' }, filmLink(f, f.title), f.year ? h('small', null, ' ' + f.year) : null),
                    h('span', { class: 'pf-diary__r' }, stars(f.rating)),
                    h('span', { class: 'pf-diary__l' }, f.liked ? icon('liked', { size: 13 }) : ''),
                    h('span', { class: 'pf-diary__w' }, f.rewatch ? icon('refresh', { size: 13 }) : '')))));
    }
    let friendsRepaint = null;
    Object.assign(PAINT, {
        friends() {
            const box = h('div', { class: 'pf-friends' }, h('p', { class: 'muted' }, t('profile.loading')));
            if (!remote) { box.replaceChildren(socialSoon()); return [box]; }
            if (!self) { box.replaceChildren(h('p', { class: 'muted' }, t('profile.friendsOwn'))); return [box]; }
            const search = h('input', { class: 'search pf-search', type: 'search', placeholder: t('profile.searchPeople'), autocomplete: 'off', spellcheck: 'false' });
            const found = h('div', { class: 'pf-people' });
            let timer = 0;
            search.addEventListener('input', () => {
                clearTimeout(timer);
                timer = setTimeout(async () => {
                    const q = search.value.trim();
                    if (q.length < 2) { found.replaceChildren(); return; }
                    try { const r = await kaona.searchPeople(q); found.replaceChildren(...(r.people || []).map((p) => personRow(p, go)), ...(!(r.people || []).length ? [h('p', { class: 'muted' }, t('profile.nobody'))] : [])); } catch (e) { found.replaceChildren(h('p', { class: 'muted' }, e.message || String(e))); }
                }, 250);
            });
            // The members to follow, his Blends and what his friends do: made once, their places kept as the lists come.
            const discover = h('section', { class: 'section pf-sec', hidden: true });
            const blends = h('div', { hidden: true });
            const ctx = { library, kaona, db, go, toast, player, platform, rerender };
            const activity = activitySection(ctx);
            // A phone has no right panel: what his friends play now is here.
            const live = platform && platform.mobile && typeof window !== 'undefined' ? window.__kaonaFriends : null;
            const now = live && typeof live.inline === 'function' ? section(t('friends.title'), live.inline()) : null;
            peopleToFollow(kaona).then((people) => {
                if (!people) return;
                discover.hidden = false;
                discover.replaceChildren(h('h2', { class: 'section__title' }, t('people.title')), h('p', { class: 'muted pf-discover__sub' }, t(people.length ? 'people.sub' : 'people.none')),
                    ...(people.length ? [h('div', { class: 'hub-grid' }, people.map((p) => personCard(p, ctx)))] : []));
            });
            loadBlends(db).then((list) => {
                if (!list.length) return;
                blends.hidden = false;
                blends.replaceChildren(h('button', { type: 'button', class: 'hub-blends', onclick: () => go('/blend') },
                    icon('blend', { size: 16 }), h('span', null, t('hub.blends', { n: list.length })), icon('next', { size: 14 })));
            }).catch(() => {});
            // His friends only (Lucas, 18 Nov.: no « 0 abonnés », « 0 abonnements »): a list shown when it has
            // someone, Kaona's and Last.fm's; nobody anywhere, one quiet line.
            let lastFollows = null;
            const paintFriends = (r) => {
                lastFollows = r;
                const following = (r && r.following) || [];
                const followers = (r && r.followers) || [];
                const lf = (lfFriends && lfFriends.friends) || [];
                const lists = [
                    following.length ? section(t('profile.followingTitle', { n: following.length }), h('div', { class: 'pf-people' }, following.map((p) => personRow(p, go)))) : null,
                    followers.length ? section(t('profile.followersTitle', { n: followers.length }), h('div', { class: 'pf-people' }, followers.map((p) => personRow(p, go)))) : null,
                    lf.length ? section(t('profile.lfFriendsTitle', { n: lfFriends.total || lf.length }), h('div', { class: 'pf-people' }, lf.map((f) => lastfmPerson(f)))) : null,
                ].filter(Boolean);
                box.replaceChildren(...[
                    h('div', { class: 'pf-invite' }, search, found),
                    blends,
                    now,
                    r && (r.pending || []).length ? section(t('profile.requests'), h('div', { class: 'pf-people' }, r.pending.map((p) => personRow(p, go, h('span', { class: 'pf-people__acts' },
                        h('button', { class: 'btn', onclick: async () => { await kaona.answerFollower(p.handle, true); rerender && rerender(); } }, t('profile.accept')),
                        h('button', { class: 'btn', onclick: async () => { await kaona.answerFollower(p.handle, false); rerender && rerender(); } }, t('profile.decline'))))))) : null,
                    ...lists,
                    r && !lists.length && !(r.pending || []).length ? h('p', { class: 'muted pf-friends__none' }, t('profile.friendsNone')) : null,
                    discover,
                    activity].filter(Boolean));
            };
            // His Last.fm friends come later, or never: only the lists are drawn again.
            friendsRepaint = () => { if (box.isConnected && painted) paintFriends(lastFollows); };
            let painted = false;
            // Kaolu's lists unreadable: the rest of the tab all the same.
            kaona.follows().then((r) => r, () => null).then((r) => { painted = true; paintFriends(r); });
            return [box];
        },
    });

    // A Last.fm friend: his page on Last.fm, and his last song, played here (found on Spotify, SoundCloud,
    // YouTube… as any song known by name: library.namedTrack).
    function lastfmPerson(f) {
        const tr = f.track;
        return h('div', { class: 'pf-person' },
            // His page in Kaona, made from his Last.fm (hub-view.js, 20 Nov.); Last.fm's own is linked from there.
            h('button', { type: 'button', class: 'pf-person__main', title: f.url, onclick: () => go('/lastfm/' + encodeURIComponent(f.name)) },
                h('span', { class: 'pf-person__av' + (tr && tr.live ? ' is-live' : '') }, f.image ? stillImg(f.image, (f.realname || f.name).charAt(0).toUpperCase()) : (f.realname || f.name).charAt(0).toUpperCase()),
                h('span', { class: 'pf-person__t' }, f.realname || f.name, h('small', null, 'Last.fm · ' + f.name))),
            tr ? h('button', { type: 'button', class: 'pf-person__song', title: t('friends.playIt'), onclick: () => playNamed(tr) },
                icon('playing', { size: 12 }), h('span', null, h('b', null, tr.title), ' · ', tr.artist),
                h('small', null, tr.live ? t('profile.live') : tr.at ? ago(tr.at) : '')) : null);
    }
    function playNamed(tr) {
        if (!player || !library.namedTrack) return;
        const g = library.namedTrack({ title: tr.title, artist: tr.artist, album: tr.album || '', cover: tr.cover || '' });
        if (!g) return;
        library.armNamed(g.id);
        player.playTracks([g.id], 0, 'friends:' + g.id, t('friends.title'));
    }

    function hiddenOrEmpty(cat) {
        return h('div', { class: 'pf-locked' }, h('span', { class: 'pf-locked__i' }, icon('lock', { size: 26 })), h('p', null, self ? t('profile.nothingYet') : t('profile.hidden.' + cat, { name })));
    }
    function socialSoon() {
        return h('div', { class: 'pf-locked' }, h('span', { class: 'pf-locked__i' }, '✦'), h('p', null, t('profile.socialSoon')));
    }

    // ----- choosing his four films -----
    async function chooseFilms() {
        const all = (films || []).slice().sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0) || (b.liked ? 1 : 0) - (a.liked ? 1 : 0));
        let picked = favFilms().map((f) => f.tmdbId).filter(Boolean);
        const grid = h('div', { class: 'pf-pick' });
        const paint = () => grid.replaceChildren(...all.slice(0, 80).map((f) => {
            const on = picked.includes(f.tmdbId);
            const b = poster(f, { size: 'w154', onclick: () => {
                picked = on ? picked.filter((x) => x !== f.tmdbId) : [...picked, f.tmdbId].slice(-5);
                paint();
            } });
            b.classList.toggle('is-on', on);
            return b;
        }));
        paint();
        openActionSheet({
            cover: null, title: t('profile.chooseFilms'), sub: t('profile.chooseFilmsSub'), items: [], extra: grid, className: 'asheet--pick',
            footer: { label: t('profile.save'), onclick: async () => {
                const chosen = picked.map((id) => all.find((f) => f.tmdbId === id)).filter(Boolean).map((f) => ({ tmdbId: f.tmdbId, title: f.title, year: f.year || null, poster: f.poster || tmdb(f.posterPath) }));
                await db.settings.set('profile:favFilms', chosen);
                const refused = remote ? await putFavorites({ films: chosen, albums: favAlbums().map(shownAlbum) }) : '';
                toast(refused || t('profile.saved'));
                if (rerender) rerender();
            } },
        });
    }

    /** Kept on this device either way; what the account refuses for the kind of session is said ('' otherwise). */
    async function putFavorites(favorites) {
        try { await kaona.putProfile({ favorites }); return ''; } catch (e) { return isScopeRefusal(e) ? e.message : ''; }
    }

    // ----- choosing his four albums (Lucas, 18 Nov.: « un petit plus à côté de l'album favori ») -----
    async function chooseAlbums() {
        const byKey = albumsByKey(library);
        // His hearts first, then the most played of this device's listens, then the rest of the library.
        const keys = [];
        const add = (k) => { if (k && byKey.has(k) && !keys.includes(k)) keys.push(k); };
        likedAlbumKeys().forEach(add);
        topsOf(log, 0, albumIdOf).albums.forEach((a) => add(albumLikeKey({ artist: a.artist, title: a.title })));
        for (const k of byKey.keys()) { if (keys.length >= 240) break; add(k); }
        let picked = favAlbums().map((a) => albumLikeKey(a));
        const grid = h('div', { class: 'pf-pick pf-pick--albums' });
        const paint = () => grid.replaceChildren(...keys.map((k) => {
            const a = byKey.get(k);
            const on = picked.includes(k);
            const b = h('button', { type: 'button', class: 'pf-pick__album' + (on ? ' is-on' : ''), title: [a.title, a.artist].filter(Boolean).join(' · '), onclick: () => {
                picked = on ? picked.filter((x) => x !== k) : [...picked, k].slice(-5);
                paint();
            } }, art(thumb(a.cover, 200), { cls: 'pf-pick__art', alt: '' }), h('span', null, a.title));
            return b;
        }));
        paint();
        openActionSheet({
            cover: null, title: t('profile.chooseAlbums'), sub: t('profile.chooseAlbumsSub'), items: [], extra: grid, className: 'asheet--pick',
            footer: { label: t('profile.save'), onclick: async () => {
                await db.settings.set('profile:favAlbums', picked);
                const albums = picked.map((k) => byKey.get(k)).filter(Boolean).map(shownAlbum);
                const refused = remote ? await putFavorites({ films: favFilms(), albums }) : '';
                toast(refused || t('profile.saved'));
                if (rerender) rerender();
            } },
        });
    }

    // « En chiffres », in the right column of the overview.
    function numbersCard() {
        const u = lfStats && lfStats.user;
        const rows = [
            [t('profile.num.plays', { year: new Date().getFullYear() }), nf(yearPlays)],
            u && u.playcount ? [t('profile.num.scrobbles'), nf(u.playcount)] : null,
            u && u.artists ? [t('profile.num.artists'), nf(u.artists)] : null,
            films && films.length ? [t('profile.num.filmsAll'), nf(films.length)] : null,
        ].filter(Boolean);
        const link = (url, label) => h('a', { class: 'pf-card__link', href: url, onclick: (e) => { e.preventDefault(); openExternal(platform, url); } }, label);
        const lb = lbName ? 'https://letterboxd.com/' + encodeURIComponent(lbName) + '/' : '';
        return h('section', { class: 'pf-card' }, h('h3', null, t('profile.numbers')),
            h('dl', { class: 'pf-nums' }, ...rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
            u && u.url || lb ? h('div', { class: 'pf-card__links' }, u && u.url ? link(u.url, t('profile.num.onLastfm')) : null, lb ? link(lb, t('profile.num.onLetterboxd')) : null) : null);
    }

    // ----- editing the profile -----
    function editProfile() {
        const privacy = { ...local.privacy, ...((remote && remote.privacy) || {}) };
        const nameIn = h('input', { class: 'search', value: name || '', maxlength: '60', placeholder: t('profile.namePh') });
        // His @ (Lucas, 18 Nov.), checked by the server (3 to 24 of a-z 0-9 _ ., not taken).
        const handleIn = h('input', { class: 'search', value: handle || '', maxlength: '24', placeholder: 'pseudo', autocomplete: 'off', spellcheck: 'false' });
        const handleNote = h('small', { class: 'muted pf-edit__hint' }, t('profile.handleHint'));
        handleIn.addEventListener('input', () => { handleIn.value = handleIn.value.toLowerCase().replace(/[^a-z0-9_.]/g, ''); });
        const bioIn = h('textarea', { class: 'search pf-bioin', maxlength: '300', rows: '3', placeholder: t('profile.bioPh') }, bio || '');
        const sel = (k) => h('label', { class: 'form__row' }, h('span', null, t('profile.privacy.' + k)),
            h('select', { class: 'select', dataset: { cat: k } }, LEVELS.map((l) => h('option', { value: l, selected: privacy[k] === l ? true : null }, t('profile.level.' + l)))));
        const approve = h('input', { type: 'checkbox', checked: remote && remote.approve ? true : null });
        const form = h('div', { class: 'pf-edit' },
            h('label', { class: 'pf-edit__l' }, t('profile.name')), nameIn,
            remote ? h('label', { class: 'pf-edit__l' }, t('profile.handle')) : null, remote ? h('div', { class: 'pf-edit__handle' }, h('span', null, '@'), handleIn) : null, remote ? handleNote : null,
            h('label', { class: 'pf-edit__l' }, t('profile.bio')), bioIn,
            h('h3', null, t('profile.privacyTitle')),
            ...CATS.map(sel),
            h('p', { class: 'muted pf-edit__hint sa-privacy-note' }, t('profile.privacy.activityNote')),
            h('label', { class: 'form__row' }, h('span', null, t('profile.approve')), approve),
            h('div', { class: 'pf-edit__private' },
                h('span', null, t('profile.privateSession')),
                h('button', { class: 'btn', onclick: () => privateFor(1) }, '1 h'),
                h('button', { class: 'btn', onclick: () => privateFor(6) }, '6 h'),
                h('button', { class: 'btn', onclick: () => privateFor(0) }, t('profile.privateStop'))),
            // « Ne pas déranger » (kaona-api profiles.js) : les amis le voient, les notifications se taisent.
            h('div', { class: 'pf-edit__private' },
                h('span', null, t('profile.dnd')),
                h('button', { class: 'btn', onclick: () => dndFor(1) }, '1 h'),
                h('button', { class: 'btn', onclick: () => dndFor(8) }, '8 h'),
                h('button', { class: 'btn', onclick: () => dndFor(0) }, t('profile.privateStop'))),
            !remote ? h('p', { class: 'muted pf-edit__note' }, t('profile.socialSoon')) : null);
        async function dndFor(hours) {
            if (!remote) { toast(t('profile.socialSoon')); return; }
            try { await kaona.putProfile({ dndHours: hours }); toast(hours ? t('profile.dndToast', { n: hours }) : t('profile.dndEnded')); if (rerender) rerender(); } catch (e) { toast(e.message || String(e)); }
        }
        async function privateFor(hours) {
            if (!remote) { toast(t('profile.socialSoon')); return; }
            try { await kaona.putProfile({ privateHours: hours }); toast(hours ? t('profile.privateToast', { n: hours }) : t('profile.privateEnded')); if (rerender) rerender(); } catch (e) { toast(e.message || String(e)); }
        }
        openActionSheet({
            cover: null, title: t('profile.edit'), items: [], extra: form, className: 'asheet--form',
            footer: { label: t('profile.save'), onclick: async () => {
                const next = {};
                for (const s of form.querySelectorAll('select[data-cat]')) next[s.dataset.cat] = s.value;
                await db.settings.set('profile:bio', bioIn.value.trim().slice(0, 300));
                await db.settings.set('profile:privacy', next);
                if (remote) {
                    const wanted = handleIn.value.trim();
                    try { await kaona.putProfile({ name: nameIn.value.trim(), bio: bioIn.value.trim(), privacy: next, approve: approve.checked, ...(wanted && wanted !== handle ? { handle: wanted } : {}) }); }
                    catch (e) { toast(e.message || String(e)); return; }
                }
                toast(t('profile.saved'));
                if (rerender) rerender();
            } },
        });
    }

    const page = h('div', { class: 'page page--profile' }, head, bar, body);
    setTab(tab);
    if (self) {
        readFilms(kaona).then((f) => {
            filmsLoading = false;
            if (f) { journalMemo = f; films = f; }
            yearFilms = yearFilmsOf();
            if (page.isConnected && ['overview', 'films', 'diary', 'stats'].includes(tab)) setTab(tab);
        });
    }
    return page;
}

/**
 * The « Blend » button of someone's profile (a Kaona one, or a Last.fm friend's page: hub-view.js). `friend`:
 * social.js startBlend's. No Last.fm to read his songs from: disabled, its title says why.
 */
export function blendButton(friend, { db, kaona, toast, go }) {
    const can = !!friend.lastfm;
    const label = h('span', { class: 'pf-follow__l' }, t('blend.start'));
    const btn = h('button', { type: 'button', class: 'pf-follow pf-blend', disabled: !can, title: can ? t('blend.startSub', { name: friend.name || friend.handle }) : t('blend.needLastfm') }, icon('blend', { size: 16 }), label);
    let made = false;
    loadBlends(db).then((list) => { if (list.some((b) => b.id === blendIdOf(friend))) { made = true; label.textContent = t('blend.open'); } }).catch(() => {});
    btn.addEventListener('click', async () => {
        if (made) { go(blendRoute(blendIdOf(friend))); return; }
        btn.disabled = true;
        try { await startBlend({ db, kaona, toast, go }, friend); } catch (e) { toast(e.message || String(e)); }
        btn.disabled = !can;
    });
    return btn;
}

export function tileOf(label, value, sub) {
    return h('div', { class: 'astats__tile' }, h('div', { class: 'astats__label' }, label), h('div', { class: 'astats__value' }, value), sub ? h('div', { class: 'astats__sub' }, sub) : null);
}

// A name in a row's text that opens its own page (an artist, a song, an album, a film), the row's click left to
// the rest of the row (diaryRow and activityRow skip .pf-diary__a).
// Inline text (not a button): a long title still ends in « … » in its line.
function textLink(text, onclick, label = null) {
    if (!text) return null;
    return h('span', { class: 'pf-diary__a', role: 'link', tabindex: '0', 'aria-label': label ? text + ' · ' + label : null,
        onclick: (e) => { e.stopPropagation(); onclick(); },
        onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); onclick(); } } }, text);
}
// A row's right end: rowTools puts the song's buttons there, before « il y a X », which stays in sight.
const rowEnd = (...kids) => h('span', { class: 'pf-row-end' }, ...kids);

// One line (Lucas, 18 Nov.): « a écouté Artiste — Titre », « a vu Film (année) ★★★★ », and « il y a X jours ».
// `title`: text, or nodes (the artist's and the song's links). A row that plays is a div, not a button: links and
// the song's buttons sit in it.
/** `q` { artist, album, title }: a song without its cover, looked up by its name as in the journal. */
export function activityRow({ cover, q = null, verb = '', title, sub = '', extra = '', at, when = '', live = false, film = false, onclick = null }) {
    const row = h('div', { class: 'pf-act' + (film ? ' pf-act--film' : '') + (onclick ? ' is-playable' : ''), role: onclick ? 'button' : null, tabindex: onclick ? '0' : null },
        activityPicture(cover, q),
        h('span', { class: 'pf-act__txt' },
            h('span', { class: 'pf-act__t' }, verb ? h('span', { class: 'pf-act__v' }, verb + ' ') : null, h('b', null, ...[].concat(title || '')), extra ? h('span', { class: 'pf-act__x' }, ' ' + extra) : null),
            sub ? h('span', { class: 'pf-act__s' }, sub) : null),
        rowEnd(h('span', { class: 'pf-act__at' + (live ? ' is-live' : '') }, live ? t('profile.live') : when || (at ? ago(at) : ''))));
    if (onclick) {
        row.addEventListener('click', (e) => { if (!e.target.closest('.pf-diary__a, .pf-diary__acts')) onclick(); });
        row.addEventListener('keydown', (e) => { if (e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onclick(); } });
    }
    return row;
}

function activityPicture(cover, song) {
    if (!song) return cover ? h('img', { class: 'pf-act__art', src: thumb(cover, 120), alt: '', loading: 'lazy' }) : h('span', { class: 'pf-act__art' });
    const q = !cover && song.artist ? { artist: song.artist, album: song.album || '', title: song.title || '' } : null;
    const known = cover || (q && knownCover(q)) || '';
    const pic = art(thumb(known, 120), { cls: 'pf-act__art', alt: '' });
    if (q && !known) fillCover(pic, q);
    return pic;
}

// Bars, one per [label, count] (the statistics' years and months).
function bars(list) {
    const max = Math.max(1, ...list.map((x) => Number(x[1]) || 0));
    return h('div', { class: 'pf-bars' }, list.map(([label, n]) => h('div', { class: 'pf-bars__c', title: `${label} · ${nf(n)}` },
        h('span', { class: 'pf-bars__n' }, nf(n)),
        // Its share of what the number and the label leave.
        h('i', { style: { height: `calc((100% - 40px) * ${Math.max(0.02, (Number(n) || 0) / max).toFixed(3)})` } }),
        h('span', { class: 'pf-bars__l' }, label))));
}

// A top song's cover: its own, else the one of the song in the library (a Last.fm top has none).
function songArt(tr) {
    const q = !tr.cover && tr.artist && tr.title ? { artist: tr.artist, title: tr.title } : null;
    const pic = art(thumb(tr.cover || (q && knownCover(q)) || '', 96), { cls: 'pf-songs__art', alt: '' });
    if (q && !knownCover(q)) fillCover(pic, q);
    return pic;
}

export function artistBubble(a, go) {
    return h('button', { type: 'button', class: 'pf-artist', onclick: go ? () => go(a.id ? '/artist/' + encodeURIComponent(a.id) : '/artist/' + encodeURIComponent('name:' + a.name)) : null },
        withPhoto('pf-artist__art', a),
        h('span', { class: 'pf-artist__n' }, a.name || ''),
        h('span', { class: 'pf-artist__c' }, playsText(a.n)));
}

function personRow(p, go, extra = null) {
    return h('div', { class: 'pf-person' },
        h('button', { type: 'button', class: 'pf-person__main', onclick: () => go('/u/' + encodeURIComponent(p.handle)) },
            h('span', { class: 'pf-person__av' }, p.avatar ? h('img', { src: p.avatar, alt: '', referrerpolicy: 'no-referrer' }) : (p.name || p.handle || '?').charAt(0).toUpperCase()),
            h('span', { class: 'pf-person__t' }, p.name || p.handle, h('small', null, '@' + p.handle))),
        extra);
}

/** The library's albums by artist and title (album-likes.js albumLikeKey). */
function albumsByKey(library) {
    const byKey = new Map();
    for (const a of library.albums()) { const k = albumLikeKey(a); if (!byKey.has(k)) byKey.set(k, a); }
    return byKey;
}

/** His liked albums (album-likes.js), as the library's albums, the newest liked first. */
function likedAlbums(library) {
    const byKey = albumsByKey(library);
    return likedAlbumKeys().map((k) => byKey.get(k)).filter(Boolean);
}

/** Last.fm's tops (kaona-api scrobble.js stats) in topsOf's shape, matched with the library to open them. */
function fromLastfm(r, library, albumIdOf) {
    const artistOf = (name) => (typeof library.artistNamed === 'function' ? library.artistNamed(name) : null);
    const artists = (r.artists || []).map((a) => { const own = artistOf(a.name); return { name: a.name, n: a.playcount, id: own ? own.id : null, cover: own ? own.cover : '' }; });
    const albums = (r.albums || []).map((a) => ({ title: a.name, artist: a.artist, n: a.playcount, cover: a.image || '', id: albumIdOf(albumLikeKey({ artist: a.artist, title: a.name })) }));
    const songs = (r.tracks || []).map((x) => ({ n: x.playcount, track: { title: x.name, artist: x.artist, cover: '' } }));
    return { artists, albums, songs, n: artists.reduce((s, a) => s + (a.n || 0), 0) };
}

export function miniArtist(a, i, go) {
    return h('button', { type: 'button', class: 'pf-mini-row', onclick: go ? () => go(a.id ? '/artist/' + encodeURIComponent(a.id) : '/artist/' + encodeURIComponent('name:' + a.name)) : null },
        h('span', { class: 'pf-mini-row__n' }, String(i + 1)),
        withPhoto('pf-mini-row__art', a),
        h('span', { class: 'pf-mini-row__t' }, a.name || ''),
        h('span', { class: 'pf-mini-row__c' }, playsText(a.n)));
}

// An artist's photo as elsewhere in the app (artist-photos.js: the one he chose, Jellyfin, TheAudioDB, Deezer).
// Never one of his album covers (18 Nov.: « certains affichent une pochette d'album »: the library's artist
// `cover` is an album's, and was the fallback): an <img> the photo search fills; none found, his initial in a
// circle (18 Nov.: « ça fait des images cassées »).
export function withPhoto(cls, a) {
    const img = h('img', { class: cls, alt: '', decoding: 'async' });
    const letter = letterPicture((a && a.name) || '?');
    img.addEventListener('error', () => { if (img.getAttribute('src') !== letter) img.src = letter; });
    if (a && a.name) { try { artistPhoto(img, a.name, letter); } catch { /* shown with his letter */ } }
    if (!img.getAttribute('src') && !img.classList.contains('is-pending')) img.src = letter;
    return img;
}

// An artist's initial on a soft colour of his name, as a picture (an <img> src).
function letterPicture(name) {
    const n = String(name || '?').trim();
    let hue = 0;
    for (const ch of n) hue = (hue * 31 + ch.codePointAt(0)) % 360;
    const c = (n.match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase();
    return 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="hsl(${hue},28%,26%)"/><text x="50" y="50" dy=".35em" text-anchor="middle" font-family="Segoe UI,sans-serif" font-size="44" font-weight="700" fill="hsl(${hue},40%,82%)">${c.replace(/[<&>]/g, '')}</text></svg>`);
}
