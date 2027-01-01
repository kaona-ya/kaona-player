// Kaona Music as Kaolu Player shows it on a computer (its places in the bar at the top, the page in a pane), in a
// real browser: what is centred, what overflows, what lines up, what moves under the mouse.
//
//   node scripts/check-desk-layout.mjs [--chrome <path>] [--shots <folder>]
//   npm run check:layout   (after check-phone-layout.mjs)
//
// The page is told it is in Kaolu Player on a Windows PC (`computer` below, data-in-player), signed in to an invented
// account whose kaona-api answers here (layout-browser.mjs: nothing leaves the machine). At 1100, 1500, 1920 and
// 2560 px, in the look of a new installation.
//   settings   the page is in the middle of the window whatever side panel was open; no button leaves its column, in
//              the 15 languages; Kaolu Player's devices only, the other apps folded under one line with their count;
//              Kaona's own colour until one is chosen;
//   narrow     the same settings in the smallest window of a PC (900 px) and on a phone (360 and 390 px): nothing
//              leaves its frame, in the 15 languages; no button of the player bar on another in a phone's browser;
//              a passing notice, the windows and the words of state read in the light theme;
//   the bar    air under it; the bell, Messages, the friends and Réglages are the same circle, at rest, under the
//              mouse and while what they open is shown;
//   an artist  « Tout lire » is the disc of the player bar's Play, on the line of the buttons beside it, « Partager »
//              before « Suivre »; « Changer la photo » opens a small window in the middle;
//   the panel  the queue on the right: its covers on one edge, its remove buttons on one column, nothing cut; its
//              own edge draws nothing and moves nothing under the mouse, sets the width when it is dragged or with the
//              keyboard, and the width is there again at the next start; a song taken out of the queue stays out then.
//
// The music is subsonic-mock.mjs's, on a free port of this machine.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMockServer, demoCatalog } from './subsonic-mock.mjs';
import { md5 } from '../src/sources/md5.js';
import { openLayoutBrowser, option, sleep } from './layout-browser.mjs';
import { LANGS } from '../src/app/i18n.js';
import { LOCALES } from '../packages/music-player/index.js';
import { playerStrings } from '../src/app/player-lang.js';

const WIDTHS = [1100, 1500, 1920, 2560];
const HEIGHT = 940;
const API = 'https://api.example.com';

// The host of a browser tab, said to be a PC: the layouts of a computer are only drawn there (desk-layout.js).
// With « ?phone » in its address, the page stays the one of a phone's browser.
let patched = 0;
const computer = {
    name: 'check-computer',
    enforce: 'pre',
    transform(code, id) {
        if (!id.replace(/\\/g, '/').endsWith('/src/hosts/host-web.js')) return null;
        const parts = code.split("kind: 'web',");
        patched = parts.length - 1;
        return parts.join("kind: 'web', ...(new URLSearchParams(location.search).has('phone') ? {} : { desktop: true, os: 'windows' }),");
    },
};

const NOW = Date.now();
const session = (id, device, app = null, more = {}) => ({ id: 's_' + id, device, app, scope: 'all', createdAt: NOW - 9e8, lastSeenAt: NOW - id * 36e5, expiresAt: NOW + 9e9, current: false, ...more });
const PLAYER_SESSIONS = [
    session(1, 'Kaona bureau · Windows', null, { current: true }), session(2, 'Kaona Video (PC)', null, { scope: 'media' }), session(3, 'Kaona Video (PC)', null, { scope: 'media' }),
    session(4, 'Kaona mobile · iOS'), session(5, 'Kaona mobile · iOS'), session(6, 'Kaona mobile · iOS'),
];
const OTHER_SESSIONS = [
    session(7, 'Kaolu Voice · Poste inventé au nom vraiment très long (PC Windows)', 'kaona-flow'), session(8, 'Kaolu Files · Poste inventé', 'kaona-files'), session(9, 'Kaolu Cam · Poste inventé', 'kaona-lens'),
];
const ARTIST = 'Lumière Test'; // subsonic-mock.mjs's first one
const PHOTOS = Object.fromEntries(['Thumb', 'WideThumb', 'Fanart', 'Fanart2', 'Fanart3', 'Fanart4', 'Cutout'].map((k) => ['strArtist' + k, `https://img.example.com/${k}.jpg`]));
const USER = { id: 'u_1', email: 'test@example.com', handle: 'testeur' };
function answer(url, request) {
    if (url.host === 'www.theaudiodb.com') return { body: { artists: [{ strArtist: ARTIST, ...PHOTOS }] } };
    if (url.origin !== API) return null;
    if (request.method === 'OPTIONS') return { body: null };
    const body = {
        '/v1/auth/me': { user: USER, isAdmin: false, features: { spotify: false }, terms: { version: 1, accepted: 1, needed: false }, suspended: false },
        '/v1/me/sessions': { sessions: [...PLAYER_SESSIONS, ...OTHER_SESSIONS] },
        '/v1/me/blocks': { blocks: [], users: [] },
    }[url.pathname];
    return body ? { body } : { status: 404, body: { error: 'route inconnue' } };
}

// What the page finds at its start: in Kaolu Player, signed in, the look of a new installation.
const boot = (music) => `(() => {
    try {
        const mark = () => !!document.documentElement && !!(document.documentElement.dataset.inPlayer = '1');
        if (!mark()) { const o = new MutationObserver(() => { if (mark()) o.disconnect(); }); o.observe(document, { childList: true }); }
        if (localStorage.getItem('check')) return;
        localStorage.setItem('check', '1');
        localStorage.setItem('kaona:locale', 'fr');
        localStorage.setItem('kaona:db:v1', ${JSON.stringify(JSON.stringify({
            tracks: [], folders: [], servers: [{ id: 's1', kind: 'subsonic', name: 'Maison', url: music, username: 'kaona', token: md5('sesame' + 'abc'), salt: 'abc', addedAt: NOW }], playLog: [], likes: [], playlists: [], playlistItems: {}, seq: 1,
            settings: { 'kaona:onboarded': true, 'theme:mode': 'uppwind', 'kaona:session': { token: 'jeton-invente', user: USER, expiresAt: NOW + 9e9, signedInAt: NOW } },
        }))});
    } catch { /* about:blank */ }
})()`;

// ----- What is measured, in the page ---------------------------------------------------------------------------

const SETTINGS = `(() => {
    const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, height: r.height }; };
    const q = (s) => document.querySelector(s);
    const shown = (el) => el.getBoundingClientRect().height > 0;
    return {
        screen: innerWidth, page: box(q('.kaona__main > .page, .kaona__main .page')), column: box(q('.section--profile .set-acct')),
        buttons: [...document.querySelectorAll('.section--profile > .form > .form__row .btn')].map((b) => ({ text: b.textContent.trim(), ...box(b), cut: b.scrollWidth > b.clientWidth + 1 })),
        rows: [...document.querySelectorAll('.section--profile [data-session]')].filter(shown).map((r) => r.querySelector('b').textContent),
        fold: q('.ksessions__sum') ? q('.ksessions__sum').textContent : '',
        scroll: document.documentElement.scrollWidth - innerWidth,
        tint: getComputedStyle(document.documentElement).getPropertyValue('--kg-tint').trim(), accent: getComputedStyle(document.documentElement).getPropertyValue('--k-accent').trim(),
    };
})()`;

// What leaves its frame in Réglages: the account's frame, or the section for the rest of the page. 2 px are left to
// what is drawn a little larger when it is chosen.
const OUTSIDE = `(() => {
    const out = [], page = document.querySelector('.kaona__main .page--settings');
    if (!page) return ['pas de page Réglages'];
    if (page.querySelectorAll('.section--profile > .form > .form__row .btn').length !== 3) out.push('les trois boutons du compte ne sont pas là');
    if (page.querySelectorAll('.section--profile [data-session] .btn').length < 5) out.push('les boutons « Déconnecter » ne sont pas là');
    for (const el of page.querySelectorAll('.section *')) {
        const r = el.getBoundingClientRect(), frame = el.parentElement.closest('.form, .section').getBoundingClientRect();
        if (!r.width || !r.height || el.closest('svg')) continue;
        if (r.left < Math.max(0, frame.left) - 2 || r.right > Math.min(innerWidth, frame.right) + 2) out.push('« ' + el.textContent.trim().slice(0, 40) + ' » va de ' + Math.round(r.left) + ' à ' + Math.round(r.right) + 'px, son cadre de ' + Math.round(frame.left) + ' à ' + Math.round(frame.right) + 'px');
    }
    return out.slice(0, 3);
})()`;

// The windows, the cards and the words of state in the light theme (light-panels.css): each one's words on its own
// glass, laid on the page's ground. What reads under 4.5 comes back.
const LIGHT_PANELS = `(async () => {
    const root = document.documentElement, was = root.dataset.theme;
    root.dataset.theme = 'light';
    const c = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    const light = (fills) => { for (const f of ['#fff', ...fills]) { c.fillStyle = f; c.fillRect(0, 0, 1, 1); } const [r, g, b] = [...c.getImageData(0, 0, 1, 1).data].map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ground = getComputedStyle(root).getPropertyValue('--k-bg').trim();
    const stops = (s) => s.backgroundImage === 'none' ? [] : s.backgroundImage.match(/(?:rgba?|color|oklch)\\([^()]+\\)/g) || [];
    const low = [];
    for (const what of ['ask', 'ask btn btn--primary', 'ask btn btn--danger', 'keys', 'update-banner', 'pl-edit', 'asheet asheet--form', 'ytdock', 'ytdock ytdock__hint', 'k-together', 'sa-sheet', 'ds', 'live__tile', 'otd__year',
        'form__error', 'form__ok', 'off-pill', 'row__off', 'btn btn--danger', 'asheet__item is-danger', 'src-row__state is-down', 'np-fmt is-bitperfect', 'jam-error', 'pf-heart']) {
        const [first, ...rest] = what.split(' '), inside = ['ask', 'ytdock'].includes(first) && rest.length;
        const outer = document.createElement('div'); outer.className = inside ? first : what;
        const el = inside ? outer.appendChild(Object.assign(document.createElement('div'), { className: rest.join(' ') })) : outer;
        document.body.append(outer);
        const fills = [ground]; for (const e of new Set([outer, el])) { const s = getComputedStyle(e); fills.push(s.backgroundColor, ...stops(s)); }
        const a = light(fills), b = light([...fills, getComputedStyle(el).color]), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        if (ratio < 4.5) low.push([what, ratio.toFixed(1)]);
        outer.remove();
    }
    if (was) root.dataset.theme = was; else delete root.dataset.theme;
    return low;
})()`;

// A passing notice in the light theme: how much its words stand out from its glass, laid on the page's ground.
const NOTICE = `(() => {
    const root = document.documentElement, theme = root.dataset.theme;
    root.dataset.theme = 'light';
    const el = document.createElement('div'); el.className = 'toast'; el.textContent = 'Ajouté à la file'; document.body.append(el);
    const c = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
    const light = (...fills) => { for (const f of fills) { c.fillStyle = f; c.fillRect(0, 0, 1, 1); } const [r, g, b] = [...c.getImageData(0, 0, 1, 1).data].map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const s = getComputedStyle(el), ground = getComputedStyle(root).getPropertyValue('--k-bg').trim() || '#fff';
    const a = light('#fff', ground, s.backgroundColor), b = light('#fff', ground, s.backgroundColor, s.color);
    el.remove(); if (theme) root.dataset.theme = theme; else delete root.dataset.theme;
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
})()`;

function centredProblems(m) {
    const p = [];
    const off = (m.page.left + m.page.right) / 2 - m.screen / 2;
    if (Math.abs(off) > 1) p.push(`la page va de ${Math.round(m.page.left)} à ${Math.round(m.page.right)}px sur ${m.screen}px : décalée de ${Math.round(off)}px`);
    if (m.scroll > 1) p.push(`la page défile de côté (${m.scroll}px)`);
    return p;
}

function buttonProblems(m) {
    const p = [];
    if (m.buttons.length < 3) p.push(`${m.buttons.length} bouton(s) sous le compte, attendu 3`);
    for (const b of m.buttons) {
        if (b.right > m.column.right + 1 || b.left < m.column.left - 1) p.push(`« ${b.text} » va de ${Math.round(b.left)} à ${Math.round(b.right)}px, sa colonne de ${Math.round(m.column.left)} à ${Math.round(m.column.right)}px`);
        if (b.cut) p.push(`« ${b.text} » est coupé`);
    }
    return p;
}

const HOME = `(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect();
    const main = r('.kaona__main'), first = document.querySelector('.kaona__main .page').firstElementChild.getBoundingClientRect(), tab = r('.kaona__side .nav__item');
    return { screen: innerWidth, underBar: main.top - tab.bottom, above: first.top - main.top, side: first.left - main.left };
})()`;

function airProblems(m) {
    const p = [];
    if (m.underBar < 14) p.push(`${Math.round(m.underBar)}px entre la barre et la page, 14 au moins`);
    if (m.above < 24 || Math.abs(m.above - m.side) > 1) p.push(`${Math.round(m.above)}px au-dessus de la page, ${Math.round(m.side)}px à côté`);
    return p;
}

// The bar's round buttons, from the bell to Réglages: what is drawn, their size and their line.
const ROUNDS = ['.kbell', '.kinbox__btn', '.fpanel__btn', '.side__foot .nav__item'];
const ROUND = (sel) => `(() => {
    const el = document.querySelector('.desk-right ' + ${JSON.stringify(sel)}), c = getComputedStyle(el), r = el.getBoundingClientRect(), svg = el.querySelector('svg').getBoundingClientRect();
    return {
        look: [r.width, r.height, r.top, c.borderRadius, c.backgroundColor, c.boxShadow, c.backdropFilter, getComputedStyle(el.querySelector('svg')).color, getComputedStyle(el.querySelector('.icon, .nav__icon')).filter, svg.width].join(' ; '),
        off: Math.max(Math.abs((svg.left + svg.right) / 2 - (r.left + r.right) / 2), Math.abs((svg.top + svg.bottom) / 2 - (r.top + r.bottom) / 2)),
        x: r.left + r.width / 2, y: r.top + r.height / 2,
    };
})()`;
function roundProblems(name, all) {
    const p = all.flatMap((m, i) => (m.look === all[3].look ? [] : [`${name}, ${ROUNDS[i]} : ${m.look}\n  Réglages : ${all[3].look}`]));
    if (name === 'au repos') p.push(...all.flatMap((m, i) => (m.off <= 0.5 ? [] : [`${ROUNDS[i]} : son icône est à ${m.off.toFixed(2)}px du milieu`])));
    return p;
}

const ARTIST_PAGE = `(() => {
    const look = (el) => { const c = getComputedStyle(el); return [c.backgroundColor, c.boxShadow, c.color].join(' ; '); };
    const acts = [...document.querySelectorAll('.artist-acts > *')].filter((el) => el.getBoundingClientRect().width > 0);
    const play = document.querySelector('.artist-acts__play'), r = play.getBoundingClientRect(), tri = play.querySelector('svg').getBoundingClientRect(), photo = document.querySelector('.artist-banner .hero__art').getBoundingClientRect();
    return {
        size: [r.width, r.height, parseFloat(getComputedStyle(play).borderRadius) >= 50 || getComputedStyle(play).borderRadius === '50%'], name: play.getAttribute('aria-label') || '', text: play.textContent.trim(),
        look: look(play), bar: look(document.querySelector('.kaona__bar .mu-play')),
        off: [(tri.left + tri.right) / 2 - (r.left + r.right) / 2, (tri.top + tri.bottom) / 2 - (r.top + r.bottom) / 2],
        lines: acts.map((el) => { const b = el.getBoundingClientRect(); return (b.top + b.bottom) / 2; }),
        order: acts.map((el) => ['artist-acts__play', 'hero__mix', 'kshare-btn', 'artist-follow', 'artist-bell'].find((c) => el.classList.contains(c)) || el.className),
        photo: { x: photo.left + photo.width / 2, y: photo.top + photo.height / 2 },
    };
})()`;

function artistProblems(m) {
    const p = [];
    if (m.size[0] !== m.size[1] || m.size[0] < 40 || !m.size[2]) p.push(`« Tout lire » n'est pas un rond : ${m.size.join(' x ')}`);
    if (!m.name || m.text) p.push(`« Tout lire » : nom « ${m.name} », texte « ${m.text} »`);
    if (m.look !== m.bar) p.push(`« Tout lire » : ${m.look}\n  la barre : ${m.bar}`);
    if (Math.abs(m.off[0]) > 2 || Math.abs(m.off[1]) > 0.5) p.push(`le triangle est à ${m.off.map((x) => x.toFixed(1)).join(', ')}px du milieu`);
    if (Math.max(...m.lines) - Math.min(...m.lines) > 0.5) p.push(`les boutons ne sont pas sur une ligne : ${m.lines.join(', ')}`);
    if (m.order.join(' ') !== 'artist-acts__play hero__mix kshare-btn artist-follow') p.push(`ordre des boutons : ${m.order.join(', ')}`);
    return p;
}

const PHOTO_WINDOW = `(() => {
    const el = document.querySelector('.asheet--photos'), r = el.getBoundingClientRect(), one = el.querySelector('.photo-pick__item').getBoundingClientRect();
    return { screen: [innerWidth, innerHeight], w: r.width, h: r.height, off: [(r.left + r.right) / 2 - innerWidth / 2, (r.top + r.bottom) / 2 - innerHeight / 2], one: [one.width, one.height], n: el.querySelectorAll('.photo-pick__item').length };
})()`;

function photoProblems(m) {
    const p = [];
    if (m.w > 520 || m.h > 640) p.push(`la fenêtre fait ${Math.round(m.w)} x ${Math.round(m.h)}px`);
    if (m.off.some((x) => Math.abs(x) > 1)) p.push(`elle est à ${m.off.map(Math.round).join(', ')}px du milieu`);
    if (Math.abs(m.one[0] - m.one[1]) > 1 || m.one[0] > 180) p.push(`une photo fait ${m.one.map(Math.round).join(' x ')}px`);
    return p;
}

const QUEUE = `(() => {
    const P = document.querySelector('.fpanel'), p = P.getBoundingClientRect(), pane = document.querySelector('.fpanel__pane--queue').getBoundingClientRect(), rtl = document.documentElement.dir === 'rtl';
    const start = (el) => { const r = el.getBoundingClientRect(); return Math.round((rtl ? p.right - r.right : r.left - p.left) * 10) / 10; };
    const end = (el) => { const r = el.getBoundingClientRect(); return Math.round((rtl ? r.left - p.left : p.right - r.right) * 10) / 10; };
    const text = (el) => { const g = document.createRange(); g.selectNodeContents(el.firstChild); const r = g.getBoundingClientRect(); return Math.round((rtl ? p.right - r.right : r.left - p.left) * 10) / 10; };
    const rows = [...P.querySelectorAll('.row--q')], all = (s) => rows.map((r) => r.querySelector(s));
    return {
        panel: Math.round(p.width), rows: rows.length,
        covers: all('.row__art').map(start), titles: all('.row__tt').map(start), ends: all('.row__x, .row__playing').map(end), labels: [...P.querySelectorAll('.qlabel')].map(text),
        over: rows.flatMap((r) => [...r.children]).filter((el) => { const b = el.getBoundingClientRect(); return b.width && (b.right > pane.right + 0.5 || b.left < pane.left - 0.5); }).length,
        hidden: all('.row__t').filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow !== 'ellipsis').length,
        tools: P.querySelectorAll('.qtools .btn').length, clear: [...P.querySelectorAll('.qlabel__clear')].some((b) => b.getBoundingClientRect().width > 0),
    };
})()`;

function queueProblems(m) {
    const p = [];
    const one = (name, list) => { if (Math.max(...list) - Math.min(...list) > 0.5) p.push(`${name} sur plusieurs colonnes : ${[...new Set(list)].join(', ')}px`); };
    if (m.rows < 6) p.push(`${m.rows} rangée(s), attendu 6 au moins`);
    one('les pochettes', m.covers); one('les titres', m.titles); one('les croix et la marque de lecture', m.ends);
    for (const l of m.labels) if (Math.abs(l - m.covers[0]) > 1.5) p.push(`un titre de liste à ${l}px, les pochettes à ${m.covers[0]}px`);
    if (m.over) p.push(`${m.over} élément(s) hors du panneau`);
    if (m.hidden) p.push(`${m.hidden} titre(s) coupé(s) sans points de suspension`);
    if (m.tools) p.push(`${m.tools} outils dans le panneau : ils sont dans le clic droit`);
    if (!m.clear) p.push('« Vider » manque sur la ligne de la file');
    return p;
}

// The player bar: `least` controls at least, none over another nor out of the bar, the title readable.
const barMeasure = (least) => `(() => {
    const B = document.querySelector('#player-bar'), b = B.getBoundingClientRect(), out = [];
    const cells = [...B.querySelectorAll('.mu-ib, .mu-play, .k-devices, .np-fmt--bar, .mu-np__t, .mu-range--seek, .mu-time, .mu-range--vol')].filter((e) => e.getClientRects().length).map((e) => [e.getAttribute('aria-label') || e.className, e.getBoundingClientRect()]);
    cells.forEach(([n, r], i) => {
        if (r.left < b.left || r.right > b.right) out.push(n + ' sort de la barre');
        for (const [m, q] of cells.slice(i + 1)) if (Math.min(r.right, q.right) - Math.max(r.left, q.left) > 0.5 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 0.5) out.push(n + ' sur ' + m);
    });
    const t = B.querySelector('.mu-np__t').clientWidth; if (t < 80) out.push('titre : ' + t + 'px');
    return cells.length < ${least} ? ['barre incomplète : ' + cells.length] : out;
})()`;

// The right panel on a phone: it ends above the player bar and its tabs, 8 to 24 px away, inside the screen; the title is seen.
const PANEL_FOOT = `(() => {
    const box = (s) => document.querySelector(s).getBoundingClientRect(), f = box('.fpanel'), b = box('#player-bar'), t = document.querySelector('#player-bar .mu-np__t'), r = t.getBoundingClientRect(), out = [];
    const gap = Math.round(b.top - f.bottom);
    if (gap < 8 || gap > 24) out.push('le panneau finit à ' + Math.round(f.bottom) + 'px, la barre commence à ' + Math.round(b.top) + 'px');
    if (f.left < 0 || f.right > innerWidth || f.height < 300) out.push('le panneau va de ' + Math.round(f.left) + ' à ' + Math.round(f.right) + 'px, haut de ' + Math.round(f.height) + 'px');
    if (!t.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))) out.push('le titre en cours est caché');
    // The covers, 14 px from the panel's first edge as on a computer, and the crosses inside it.
    const rtl = document.documentElement.dir === 'rtl', first = (e) => { const q = e.getBoundingClientRect(); return rtl ? f.right - q.right : q.left - f.left; }, last = (e) => { const q = e.getBoundingClientRect(); return rtl ? q.left - f.left : f.right - q.right; };
    const covers = [...document.querySelectorAll('.fpanel .row--q .row__art')].map(first), ends = [...document.querySelectorAll('.fpanel .row--q > .row__x')].map(last);
    if (!covers.length || covers.some((x) => x < 12 || x > 17)) out.push('les pochettes à ' + covers.map(Math.round) + 'px du bord du panneau');
    if (!ends.length || ends.some((x) => x < 0)) out.push('les croix à ' + ends.map(Math.round) + 'px du bord du panneau');
    return out;
})()`;

// What the bar says with nothing playing, in a language: its title, its line.
const idle = (l) => { const s = playerStrings(l) || LOCALES[l]; return [s.nothingPlaying, s.pickSomething]; };

// ----- The run -------------------------------------------------------------------------------------------------

async function main() {
    const shots = option('--shots');
    if (shots) fs.mkdirSync(shots, { recursive: true });
    const songs = fs.mkdtempSync(path.join(os.tmpdir(), 'kaona-check-'));
    const music = createMockServer({ catalog: demoCatalog(songs, { seconds: 1 }), log: () => {} });
    const { url: MUSIC } = await music.listen(0);
    const away = async () => { await music.close(); fs.rmSync(songs, { recursive: true, force: true }); };
    const page = await openLayoutBrowser({ name: 'kaona-desk-chrome', api: API, plugins: [computer], answer, local: MUSIC });
    if (!page) {
        await away();
        console.log('✗ aucun navigateur (Chrome, Chromium ou Edge) : mise en page non vérifiée (CHROME_PATH ou --chrome)');
        return 1;
    }
    const { BASE, cmd, evaluate, until, exceptions } = page;
    let passed = 0;
    const failures = [];
    const test = async (name, fn) => {
        try {
            const p = (await fn()) || [];
            if (p.length) throw new Error(p.join('\n'));
            passed++; console.log('  ok  ', name);
        } catch (e) { failures.push(name); console.log('  FAIL', name); console.log('       ' + String(e.message || e).split('\n').join('\n       ')); }
    };
    const width = async (w) => { await cmd('Emulation.setDeviceMetricsOverride', { width: w, height: HEIGHT, deviceScaleFactor: 1, mobile: false }); await sleep(120); };
    const shot = async (name) => { if (shots) await page.shot(path.join(shots, name + '.png')); };
    const settled = () => evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))).then(() => true)');
    const go = async (hash, ready) => {
        await evaluate(`location.hash = '#/vide', new Promise((r) => setTimeout(r, 60)).then(() => { location.hash = ${JSON.stringify(hash)}; return true; })`);
        if (!await until(ready, 10000)) { await shot('absent'); throw new Error(`${hash} ne s'affiche pas`); }
        await settled();
    };

    try {
        await cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'dark' }] });
        await width(1500);
        await cmd('Page.addScriptToEvaluateOnNewDocument', { source: boot(MUSIC) });
        await cmd('Page.navigate', { url: `${BASE}/` });
        const up = await until(`!!(window.kaona && document.querySelector('.desk-right .nav__item') && document.readyState === 'complete')`);
        let is = null;
        try { is = await evaluate(`({ layout: document.documentElement.dataset.deskLayout, look: document.documentElement.dataset.look, inPlayer: document.documentElement.dataset.inPlayer })`); } catch { /* said below */ }
        await test('la page est celle de Kaolu Player sur un ordinateur', () => {
            const p = [];
            if (patched !== 1) p.push(`host-web.js : « kind: 'web', » trouvé ${patched} fois, attendu une`);
            if (!up || !is || is.layout !== 'a' || is.look !== 'uppwind' || is.inPlayer !== '1') p.push(`page inattendue : ${JSON.stringify(is)}`, ...exceptions.slice(0, 3).map((e) => String(e).split('\n')[0]));
            return p;
        });
        if (failures.length) return 1;
        await evaluate('document.fonts.ready.then(() => true)');
        const lang = (l) => evaluate(`import('/src/app/i18n.js').then(async (m) => { await m.ensureLang(${JSON.stringify(l)}); m.setLangSetting(${JSON.stringify(l)}); return m.getLang() === ${JSON.stringify(l)}; })`);
        const settings = () => go('#/settings', `document.querySelectorAll('.section--profile [data-session]').length > 0`);

        // The bar at the top, over Accueil.
        const home = () => go('#/', `document.querySelector('.kaona__main .page').children.length > 0`);
        await home();
        await test('accueil : de l’air sous la barre, autant au-dessus de la page qu’à côté', async () => {
            const p = [];
            for (const w of WIDTHS) { await width(w); p.push(...airProblems(await evaluate(HOME)).map((x) => `${w}px : ${x}`)); await shot(`accueil-${w}`); }
            return p;
        });
        const mouse = async (x, y) => { await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(260); };
        const click = async (x, y) => { await mouse(x, y); for (const type of ['mousePressed', 'mouseReleased']) await cmd('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); await sleep(260); };
        await test('les quatre boutons ronds de la barre sont pareils', async () => {
            const p = [];
            for (const theme of ['dark', 'light']) {
                for (const w of WIDTHS) {
                    await width(w);
                    await evaluate(`document.documentElement.dataset.theme = '${theme}'`);
                    await mouse(600, 700);
                    const rest = []; for (const s of ROUNDS) rest.push(await evaluate(ROUND(s)));
                    const over = []; for (const s of ROUNDS) { await mouse(rest[ROUNDS.indexOf(s)].x, rest[0].y); over.push(await evaluate(ROUND(s))); }
                    p.push(...[...roundProblems('au repos', rest), ...roundProblems('sous la souris', over)].map((x) => `${theme}, ${w}px, ${x}`));
                    if (over[3].look === rest[3].look) p.push(`${theme}, ${w}px : rien ne change sous la souris`);
                }
                await width(1500); await home(); await evaluate(`document.documentElement.dataset.theme = '${theme}'`);
                const open = [];
                for (const s of ROUNDS) {
                    const at = await evaluate(ROUND(s));
                    await click(at.x, at.y); await mouse(600, 60);
                    open.push(await evaluate(ROUND(s)));
                    await shot(`rond-${theme}-${ROUNDS.indexOf(s)}`);
                    if (s !== ROUNDS[3]) { await click(at.x, at.y); await mouse(600, 60); }
                }
                p.push(...roundProblems('ouvert', open).map((x) => `${theme}, ${x}`));
                await home();
            }
            await evaluate(`document.documentElement.dataset.theme = 'dark'`);
            return p;
        });

        // An artist's page.
        const artist = async () => {
            if (!await until(`window.kaona.library.artists().some((a) => a.name === ${JSON.stringify(ARTIST)})`, 10000)) throw new Error('la musique du faux serveur ne vient pas');
            const id = await evaluate(`window.kaona.library.artists().find((a) => a.name === ${JSON.stringify(ARTIST)}).id`);
            await go('#/artist/' + encodeURIComponent(id), `!!document.querySelector('.artist-cat :is(.card, .row)')`);
        };
        await test('page d’un artiste : « Tout lire » est le rond de la barre, sur la ligne des autres boutons', async () => {
            const p = [];
            await width(1500); await artist();
            for (const theme of ['dark', 'light']) {
                await evaluate(`document.documentElement.dataset.theme = '${theme}'`);
                for (const w of WIDTHS) { await width(w); await mouse(5, 5); p.push(...artistProblems(await evaluate(ARTIST_PAGE)).map((x) => `${theme}, ${w}px : ${x}`)); await shot(`artiste-${theme}-${w}`); }
            }
            await evaluate(`document.documentElement.dataset.theme = 'dark'`);
            return p;
        });
        await test('page d’un artiste : les titres populaires se lisent dans une colonne étroite', async () => {
            await width(1500); await artist();
            return evaluate(`(async () => {
                const { trackRows } = await import('/src/app/views.js'), L = window.kaona.library, out = [];
                const rows = trackRows({ tracks: await L.albumTracks(L.albums()[0].id), ctx: { key: 'check', title: 'check' }, library: L, player: window.kaona.player, toast: () => {}, covers: true, subHead: 'Streams' });
                const box = document.createElement('div'); box.className = 'artist-top__list'; box.append(rows);
                const top = document.createElement('section'); top.className = 'artist-top'; top.append(box);
                document.querySelector('.page--artist').append(top);
                for (const own of [false, true]) for (const w of [420, 460, 630]) {
                    box.classList.toggle('artist-top__list--own', own);
                    top.style.width = w + 'px'; await new Promise((r) => setTimeout(r, 60));
                    const row = box.querySelector('.row:not(.row--head)'), title = row.querySelector('.row__title').getBoundingClientRect().width, menu = row.querySelector('.row__more').getBoundingClientRect();
                    if (title < 130) out.push(w + 'px : ' + Math.round(title) + 'px pour la pochette et le titre');
                    if (menu.width !== 30) out.push(w + 'px : pas de menu de la rangée');
                    if (row.scrollWidth > row.clientWidth + 1) out.push(w + 'px : la rangée déborde');
                }
                top.remove();
                return out;
            })()`);
        });
        await test('« Changer la photo » : une petite fenêtre au milieu', async () => {
            const p = [];
            for (const w of WIDTHS) {
                await width(w); await artist();
                const { photo } = await evaluate(ARTIST_PAGE);
                for (const type of ['mousePressed', 'mouseReleased']) await cmd('Input.dispatchMouseEvent', { type, x: photo.x, y: photo.y, button: 'right', clickCount: 1 });
                if (!await until(`!!document.querySelector('.asheet--menu .asheet__item')`, 3000)) { p.push(`${w}px : pas de menu au clic droit`); continue; }
                await evaluate(`document.querySelector('.asheet--menu .asheet__item').click()`);
                if (!await until(`document.querySelectorAll('.asheet--photos .photo-pick__item').length > 3`, 5000)) { p.push(`${w}px : pas de photo à choisir`); continue; }
                await sleep(300);
                p.push(...photoProblems(await evaluate(PHOTO_WINDOW)).map((x) => `${w}px : ${x}`));
                await shot(`photos-${w}`);
                await evaluate(`document.querySelector('.asheet--photos').parentNode._close(), new Promise((r) => setTimeout(r, 260))`);
            }
            return p;
        });

        // Réglages.
        await width(1500); await settings();
        for (const [name, cls] of [['aucun panneau', []], ['playlists', ['has-plpanel']], ['file', ['has-fpanel']], ['playlists et file', ['has-plpanel', 'has-fpanel']]]) {
            await test(`réglages au milieu de la fenêtre, ${name}`, async () => {
                const p = [];
                await evaluate(`for (const c of ['has-plpanel', 'has-fpanel']) document.documentElement.classList.toggle(c, ${JSON.stringify(cls)}.includes(c))`);
                for (const w of WIDTHS) { await width(w); p.push(...centredProblems(await evaluate(SETTINGS)).map((x) => `${w}px : ${x}`)); await shot(`reglages-${cls.join('-') || 'seuls'}-${w}`); }
                return p;
            });
        }
        await evaluate(`document.documentElement.classList.remove('has-fpanel'), document.documentElement.classList.add('has-plpanel')`);
        await test('réglages : aucun bouton ne sort de sa colonne, dans les 15 langues', async () => {
            const p = [];
            if (LANGS.length !== 15) p.push(`${LANGS.length} langues`);
            for (const l of LANGS) {
                await lang(l); await settings();
                for (const w of [1000, 1100, 1500]) { await width(w); const m = await evaluate(SETTINGS); p.push(...[...buttonProblems(m), ...centredProblems(m)].map((x) => `${l}, ${w}px : ${x}`)); }
            }
            await lang('fr'); await width(1500); await settings();
            return p;
        });
        await test('réglages : les appareils de Kaolu Player, les autres applis sur une ligne', async () => {
            const p = [];
            let m = await evaluate(SETTINGS);
            if (m.rows.join('|') !== 'Kaolu Player · Windows|Kaona Video (PC)|Kaolu Player · iOS') p.push(`appareils montrés : ${m.rows.join(', ')}`);
            if (m.fold !== 'Autres applis' + OTHER_SESSIONS.length) p.push(`ligne des autres applis : « ${m.fold} »`);
            await evaluate(`document.querySelector('.ksessions__sum').click(), new Promise((r) => setTimeout(r, 80))`);
            m = await evaluate(SETTINGS);
            if (m.rows.length !== 3 + OTHER_SESSIONS.length) p.push(`${m.rows.length} rangées une fois ouverte`);
            const n = await evaluate(`document.querySelectorAll('.ksessions__list [data-session] .btn').length`);
            if (n !== OTHER_SESSIONS.length) p.push(`${n} bouton(s) « Déconnecter » pour ${OTHER_SESSIONS.length} appareils`);
            return [...p, ...centredProblems(m)];
        });
        await test('réglages : la couleur de Kaona tant que rien n’est choisi', async () => {
            const m = await evaluate(SETTINGS);
            return m.tint && m.tint === m.accent ? [] : [`titres ${m.tint}, accent ${m.accent}`];
        });

        // The panel on the right.
        const panelWidth = () => evaluate(`document.querySelector('.fpanel').getBoundingClientRect().width`);
        await test('file d’attente : une seule grille, les croix sur une colonne', async () => {
            const p = [];
            await width(1500); await home();
            await evaluate(`(async () => {
                const L = window.kaona.library, ids = [];
                for (const a of L.albums()) ids.push(...(await L.albumTracks(a.id)).map((x) => x.id));
                await window.kaona.player.playTracks(ids, 0, 'check', 'Un nom de liste bien trop long pour le panneau');
                window.kaona.player.pause();
                window.kaona.player.addToQueue(ids.slice(1, 3));
                document.querySelector('.fpanel__btn').click();
                document.querySelector('.fpanel__tab[data-tab="queue"]').click();
            })()`);
            if (!await until(`document.querySelectorAll('.fpanel.is-open .row--q').length > 5`, 5000)) return ['la file ne s’affiche pas'];
            await evaluate(`for (const el of [...document.querySelectorAll('.fpanel .row__t')].slice(0, 3)) el.textContent = 'La route longue et tranquille qui mène à la mer'`);
            for (const l of ['fr', 'de', 'ar']) {
                await lang(l); await sleep(300);
                const tabs = await evaluate(`import('/src/app/i18n.js').then(({ t }) => [document.querySelector('.fpanel__tab').textContent, t('common.queue')])`);
                if (tabs[0] !== tabs[1]) p.push(`${l} : l'onglet dit « ${tabs[0]} », attendu « ${tabs[1]} »`);
                await evaluate(`(() => { const el = document.querySelectorAll('.fpanel .row__t'); for (const i of [1, 2]) el[i].textContent = 'La route longue et tranquille qui mène à la mer'; })()`);
                for (const w of WIDTHS) { await width(w); p.push(...queueProblems(await evaluate(QUEUE)).map((x) => `${l}, ${w}px : ${x}`)); await shot(`file-${l}-${w}`); }
            }
            await lang('fr'); await width(1500);
            return p;
        });
        await test('panneaux des deux côtés : hors de l’écran fermés, chacun à sa place ouverts, en arabe aussi', async () => {
            const p = [];
            const at = (s) => evaluate(`(() => { const e = document.querySelector('${s}'); if (!e) return null; const r = e.getBoundingClientRect(); return { left: r.left, right: r.right }; })()`);
            const out = (r) => !r || r.right <= 0 || r.left >= 1500;
            // A panel has finished sliding when its place stays the same from one reading to the next.
            const still = async (s) => { let a = '', b = null; for (let i = 0; i < 40 && a !== b; i++) { b = a; await sleep(90); a = JSON.stringify(await at(s)); } };
            const file = async (open) => { await evaluate(`window.__kaonaFriends.toggle(${open}), true`); await still('.fpanel'); };
            for (const l of ['fr', 'ar']) {
                await lang(l); await width(1500); await home(); await file(true);
                for (const s of ['.plpanel', '.kaona__main']) await still(s);
                const page = await at('.kaona__main'), a = await at('.fpanel'), b = await at('.plpanel');
                const [first, last] = l === 'ar' ? [a, b] : [b, a];
                if (!first || !last || first.left < 0 || last.right > 1500 || first.right > page.left || last.left < page.right) p.push(`${l}, ouverts : ${JSON.stringify({ first, page, last })}`);
                await settings();
                for (const s of ['.fpanel', '.plpanel']) await still(s);
                if (!out(await at('.fpanel'))) p.push(`${l}, réglages : .fpanel reste à l'écran`);
                if (await evaluate(`getComputedStyle(document.querySelector('.plpanel')).visibility`) !== 'hidden') p.push(`${l}, réglages : la barre des playlists reste à l'écran`);
                await home(); await file(false);
                for (const s of ['.plpanel', '.kaona__main']) await still(s);
                if (!out(await at('.fpanel'))) p.push(`${l} : la file fermée reste à l'écran`);
            }
            await lang('fr'); await file(true);
            return p;
        });
        await test('barre des playlists : ses deux côtés sur la ligne des onglets de droite, les genres de radios sans dossier au-dessus', async () => {
            const p = [];
            await lang('fr'); await width(1500); await home(); await evaluate(`window.__kaonaFriends.toggle(true), true`);
            const side = (id) => evaluate(`(() => { document.querySelector('.plpanel__tabs [data-side="${id}"]').click(); return true; })()`);
            const seen = () => evaluate(`(() => { const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return [b.top, b.height]; };
                const shown = (s) => [...document.querySelectorAll('.plpanel ' + s)].filter((e) => e.offsetParent).length;
                return { a: r('.plpanel__tabs'), b: r('.fpanel__tabs'), top: shown('.nav__folder'), genres: shown('.nav__subfold'), add: shown('.plpanel__addone') }; })()`);
            await side('radios');
            const radios = await seen();
            await side('playlists');
            const lists = await seen();
            if (radios.a.join() !== radios.b.join()) p.push(`onglets : ${radios.a} à gauche, ${radios.b} à droite`);
            if (radios.top || !radios.genres || radios.add !== 1) p.push(`radios : ${JSON.stringify(radios)}`);
            if (!lists.top || lists.genres || lists.add) p.push(`playlists : ${JSON.stringify(lists)}`);
            return p;
        });
        await test('barre de lecture : aucun bouton sur un autre, à toutes les largeurs', async () => {
            const p = [];
            for (const l of ['fr', 'ar']) {
                await lang(l);
                await evaluate(`document.querySelector('#player-bar .mu-np__t').textContent = 'La route longue et tranquille qui mène à la mer'`);
                for (const w of [1001, 1040, 1100, 1160, 1220, 1260, 1500]) {
                    await width(w);
                    p.push(...(await evaluate(barMeasure(12))).map((x) => `${l}, ${w}px : ${x}`));
                }
            }
            await lang('fr'); await width(1500);
            return p;
        });
        await test('barre de lecture étroite : titre, artiste et avancement gardent leur place, les deux habillages, 15 langues', async () => {
            const p = [];
            const measure = () => evaluate(`(() => {
                const B = document.querySelector('#player-bar'), t = B.querySelector('.mu-np__t'), a = B.querySelector('.mu-np__a'), s = B.querySelector('.mu-range--seek').getBoundingClientRect().width, out = [];
                for (const [n, e] of [['titre', t], ['artiste', a]]) if (e.scrollWidth > e.clientWidth) out.push(n + ' coupé de ' + (e.scrollWidth - e.clientWidth) + 'px (' + e.textContent + ')');
                if (s < 100) out.push('avancement : ' + Math.round(s) + 'px');
                return out;
            })()`);
            const look = (l) => evaluate(`(document.documentElement.dataset.look = ${JSON.stringify(l)}, true)`);
            for (const k of ['uppwind', 'kaona']) {
                await look(k);
                for (const l of LANGS) {
                    await lang(l);
                    await evaluate(`(([a, b]) => { const B = document.querySelector('#player-bar'); B.querySelector('.mu-np__t').textContent = a; B.querySelector('.mu-np__a').textContent = b; const q = B.querySelector('.np-fmt--bar'); if (q) q.hidden = true; return true; })(${JSON.stringify(idle(l))})`);
                    for (const w of [1001, 1119, 1120, 1239, 1240, 1400, 1401]) {
                        await width(w);
                        p.push(...(await measure()).map((x) => `${k}, ${l}, ${w}px : ${x}`), ...(await evaluate(barMeasure(8))).filter((x) => !x.startsWith('titre')).map((x) => `${k}, ${l}, ${w}px : ${x}`));
                    }
                }
            }
            // A long title beside its quality: more than a word is read.
            await lang('fr');
            await evaluate(`(() => { const B = document.querySelector('#player-bar'), q = B.querySelector('.np-fmt--bar'); B.querySelector('.mu-np__t').textContent = 'La route longue et tranquille qui mène à la mer'; q.hidden = false; q.classList.remove('is-mark-only'); q.innerHTML = 'FLAC 24 bits / 96 kHz<span class="np-fmt__src" data-kind="jellyfin"><svg viewBox="0 0 24 24"></svg></span>'; return true; })()`);
            for (const k of ['uppwind', 'kaona']) {
                await look(k);
                for (const w of [1001, 1119, 1120, 1239, 1240, 1400]) {
                    await width(w);
                    const t = await evaluate(`document.querySelector('#player-bar .mu-np__t').clientWidth`);
                    if (t < 150) p.push(`${k}, ${w}px : titre de ${t}px à côté de sa qualité`);
                    p.push(...(await evaluate(barMeasure(8))).map((x) => `${k}, ${w}px, qualité : ${x}`));
                    if (w === 1001 || w === 1240) await shot(`barre-qualite-${k}-${w}`);
                }
            }
            await look('uppwind'); await width(1500);
            return p;
        });
        await test('barre de lecture étroite : « … » dit les boutons rangés, au-dessus de la barre, et les actionne', async () => {
            const p = [];
            const menu = () => evaluate(`(() => { const s = [...document.querySelectorAll('.asheet-wrap.is-on .asheet--menu')].pop(); if (!s) return null; const r = s.getBoundingClientRect(), b = document.querySelector('#player-bar').getBoundingClientRect(); return { rows: [...s.querySelectorAll('.asheet__item')].map((e) => e.textContent.trim()), out: r.left < 8 || r.right > innerWidth - 8 || r.top < 8, over: r.bottom > b.top, cut: [...s.querySelectorAll('.asheet__item')].some((e) => e.scrollWidth > e.clientWidth) }; })()`);
            // A row by the button it stands for (its words), or by its rank.
            const press = (n) => evaluate(`(() => { const s = [...document.querySelectorAll('.asheet-wrap.is-on .asheet--menu')].pop(), n = ${JSON.stringify(n)}, r = s ? [...s.querySelectorAll('.asheet__item')] : [], say = typeof n === 'string' ? document.querySelector(n).title : ''; const e = say ? r.find((x) => x.textContent.trim() === say) : r[n]; if (e) e.click(); return !!e; })()`);
            const more = `document.querySelector('#player-bar .k-barmore')`;
            await width(1500);
            if (await evaluate(`${more}.getClientRects().length`)) p.push('« … » dans une fenêtre large');
            for (const l of ['fr', 'de', 'ar']) {
                await lang(l); await width(1001);
                const rest = await evaluate(`getComputedStyle(${more}).color`);
                await evaluate(`${more}.click(), true`); await sleep(260);
                const m = await menu();
                if (!m || m.rows.length < 3 || m.rows.some((r) => !r)) p.push(`${l} : menu ${JSON.stringify(m)}`);
                else if (m.out || m.over || m.cut) p.push(`${l} : menu mal placé ${JSON.stringify(m)}`);
                if (l !== 'fr' && m && m.rows.includes('Vitesse et effets')) p.push(`${l} : le bouton du son reste en français`);
                await shot(`barre-menu-${l}`);
                // The sleep timer, whose choices are a second menu; the second choice starts it.
                if (!await press('#player-bar .k-sleepbtn')) p.push(`${l} : pas de minuteur dans le menu`);
                await sleep(300);
                const c = await menu();
                if (!c || c.rows.length < 4 || c.over) p.push(`${l} : choix du minuteur ${JSON.stringify(c)}`);
                await shot(`barre-minuteur-${l}`);
                await press(1); await sleep(300);
                const on = await evaluate(`({ on: document.querySelector('#player-bar .k-sleepbtn').classList.contains('is-on'), told: getComputedStyle(${more}).color !== ${JSON.stringify(rest)}, left: document.querySelectorAll('.asheet-wrap').length })`);
                if (!on.on || !on.told || on.left) p.push(`${l} : le minuteur choisi dans le menu ${JSON.stringify(on)}`);
                await evaluate(`(() => { const s = document.querySelector('#player-bar .k-sleepbtn select'); s.value = 'off'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
                // The others open their own window, over « … ».
                await evaluate(`${more}.click(), true`); await sleep(260);
                if (!await press('#player-bar .rk-bell')) p.push(`${l} : pas de réveil dans le menu`);
                await sleep(300);
                const w = await evaluate(`(() => { const e = document.querySelector('.rk-alarm'); if (!e) return null; const r = e.getBoundingClientRect(), b = ${more}.getBoundingClientRect(); return { off: Math.abs(r.left + r.width / 2 - b.left - b.width / 2), gap: b.top - r.bottom }; })()`);
                if (!w || w.off > 4 || w.gap < 0 || w.gap > 30) p.push(`${l} : la fenêtre du réveil ${JSON.stringify(w)}`);
                await shot(`barre-reveil-${l}`);
                await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`); await sleep(200);
            }
            await lang('fr'); await width(1500);
            return p;
        });
        await test('le bord du panneau : rien ne bouge sous la souris, sa largeur se tire et se garde', async () => {
            const p = [];
            const at = () => evaluate(`(() => { const e = document.querySelector('.fpanel__grip'), r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: 500, title: e.title, cursor: getComputedStyle(e).cursor, now: Number(e.getAttribute('aria-valuenow')), max: Number(e.getAttribute('aria-valuemax')), name: e.getAttribute('aria-label') }; })()`);
            const picture = async (x) => (await cmd('Page.captureScreenshot', { format: 'png', clip: { x: x - 40, y: 160, width: 80, height: 600, scale: 1 } })).data;
            // The pixels that differ to the eye between two pictures (an icon drawn again differs by a hair at its tips).
            const changed = (a, b) => evaluate(`(async () => {
                const px = async (d) => { const i = await createImageBitmap(new Blob([Uint8Array.from(atob(d), (x) => x.charCodeAt(0))], { type: 'image/png' })); const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0); return c.getImageData(0, 0, i.width, i.height).data; };
                const [a, b] = [await px(${JSON.stringify(a)}), await px(${JSON.stringify(b)})]; let n = 0;
                for (let i = 0; i < a.length; i += 4) if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > 12) n++;
                return n;
            })()`);
            const g = await at();
            await mouse(700, 500);
            const before = [await panelWidth(), await picture(g.x)];
            for (const x of [g.x, g.x + 2, g.x - 2]) {
                await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: 500 });
                for (const ms of [0, 100, 500]) {
                    await sleep(ms);
                    if (await panelWidth() !== before[0]) p.push(`survol : ${before[0]} puis ${await panelWidth()}px`);
                    const n = await changed(before[1], await picture(g.x));
                    if (n) p.push(`survol à ${x}px, ${ms} ms plus tard : ${n} pixels changent`);
                }
            }
            if (g.cursor !== 'ew-resize' || g.title || !g.name) p.push(`curseur ${g.cursor}, bulle « ${g.title} », nom « ${g.name} »`);
            // A press without a move, then a drag of 80 px.
            const press = (type, x, buttons) => cmd('Input.dispatchMouseEvent', { type, x, y: 500, button: 'left', buttons, clickCount: 1 });
            await press('mousePressed', g.x + 3, 1); await press('mouseReleased', g.x + 3, 0);
            if (await panelWidth() !== before[0]) p.push(`un clic seul change la largeur : ${await panelWidth()}px`);
            await press('mousePressed', g.x + 3, 1); await press('mouseMoved', g.x - 40, 1); await press('mouseMoved', g.x - 77, 1); await press('mouseReleased', g.x - 77, 0);
            await mouse(700, 500);
            if (Math.abs(await panelWidth() - before[0] - 80) > 0.5) p.push(`tiré de 80px : ${before[0]} puis ${await panelWidth()}px`);
            const key = async (k) => { for (const type of ['keyDown', 'keyUp']) await cmd('Input.dispatchKeyEvent', { type, key: k, code: k }); await sleep(40); };
            await evaluate(`document.querySelector('.fpanel__grip').focus(), true`);
            await key('ArrowLeft');
            const wide = await panelWidth();
            if (Math.abs(wide - before[0] - 96) > 0.5 || (await at()).now !== wide) p.push(`flèche gauche : ${wide}px, annoncé ${(await at()).now}`);
            await key('End'); if (await panelWidth() !== g.max) p.push(`fin : ${await panelWidth()}px, attendu ${g.max}`);
            await key('Home'); if (await panelWidth() !== before[0]) p.push(`début : ${await panelWidth()}px, attendu ${before[0]}`);
            for (let i = 0; i < 4; i++) await key('ArrowLeft');
            await evaluate('window.beforeReload = true');
            await cmd('Page.reload');
            if (!await until(`!window.beforeReload && !!document.querySelector('.fpanel.is-open')`, 10000)) return [...p, 'au redémarrage : le panneau ne se rouvre pas'];
            await sleep(500);
            if (await panelWidth() !== before[0] + 64) p.push(`au redémarrage : ${await panelWidth()}px, attendu ${before[0] + 64}`);
            await evaluate(`window.__kaonaFriends.toggle(false), true`);
            return p;
        });
        await test('file d’attente : un titre retiré ne revient pas à la relance', async () => {
            await home();
            await evaluate(`(async () => {
                const L = window.kaona.library, ids = [];
                for (const a of L.albums()) ids.push(...(await L.albumTracks(a.id)).map((x) => x.id));
                await window.kaona.player.playTracks(ids, 0, 'check', 'Une liste');
                window.kaona.player.pause(); window.kaona.player.clearQueue();
                window.__kaonaFriends.toggle(true, 'queue');
            })()`);
            const next = () => evaluate(`window.kaona.player.queue().next`);
            const all = await next();
            if (!await until(`document.querySelectorAll('.fpanel .row--q [data-unqueue]').length === ${all.length}`, 5000)) return ['la file ne s’affiche pas'];
            await evaluate(`document.querySelectorAll('.fpanel .row--q [data-unqueue]')[1].click(), true`);
            const want = all.filter((_, i) => i !== 1);
            if (!await until(`window.kaona.player.queue().next.join() === ${JSON.stringify(want.join())}`, 3000)) return [`le titre n’est pas retiré : ${(await next()).length} au lieu de ${want.length}`];
            await evaluate('window.beforeReload = true');
            await cmd('Page.reload');
            if (!await until(`!window.beforeReload && !!window.kaona && window.kaona.player.queue().next.length > 0`, 10000)) return ['au redémarrage : la file est vide'];
            const back = await next();
            return back.join() === want.join() ? [] : [`au redémarrage : ${back.length} titres à suivre, attendu ${want.length}`];
        });
        await test('un avis se lit en thème clair', async () => {
            const r = await evaluate(NOTICE);
            return r >= 4.5 ? [] : [`contraste de ${r.toFixed(1)}, 4,5 au moins`];
        });
        await test('thème clair : les fenêtres et les mots d’état se lisent', async () => {
            const low = await evaluate(LIGHT_PANELS);
            return low.map(([what, ratio]) => `${what} : contraste ${ratio}`);
        });
        await test('réglages dans une petite fenêtre et sur un téléphone : rien ne sort de son cadre, dans les 15 langues', async () => {
            const p = [];
            // The other apps' line opened, with its devices, and the list not drawn again since the reading before.
            const OPENED = `(() => { const f = document.querySelector('.ksessions__others'), same = f === window.checkFold; window.checkFold = f; f.open = true; return same && f.querySelectorAll('.btn').length === ${OTHER_SESSIONS.length}; })()`;
            const look = async (widths, set) => {
                for (const l of LANGS) {
                    await lang(l); await settings();
                    if (!await until(`document.documentElement.lang === ${JSON.stringify(l)}`, 3000)) p.push(`${l} : la page n'est pas dans cette langue`);
                    for (const w of widths) { await set(w); await until(OPENED, 5000); p.push(...(await evaluate(OUTSIDE)).map((x) => `${l}, ${w}px : ${x}`)); if (l === 'fr' || l === 'de') await shot(`reglages-${l}-${w}`); }
                }
            };
            await width(900); await look([900], width);
            const phone = async (w) => { await cmd('Emulation.setDeviceMetricsOverride', { width: w, height: 844, deviceScaleFactor: 1, mobile: true }); await sleep(80); };
            await phone(390);
            await cmd('Page.navigate', { url: `${BASE}/?phone` });
            if (!await until(`location.search === '?phone' && !!window.kaona && document.readyState === 'complete' && !!document.querySelector('.kaona__main .page')`, 10000)) return [...p, 'la page du téléphone ne s’ouvre pas'];
            await look([390, 360], phone);
            return p;
        });
        await test('barre de lecture dans le navigateur d’un téléphone : aucun bouton sur un autre', async () => {
            const p = [];
            await evaluate(`(async () => {
                const L = window.kaona.library, ids = [];
                for (const a of L.albums()) ids.push(...(await L.albumTracks(a.id)).map((x) => x.id));
                await window.kaona.player.playTracks(ids, 0, 'check', 'Une liste');
                window.kaona.player.pause();
            })()`);
            for (const l of ['fr', 'ar']) {
                await lang(l); await go('#/', `document.querySelector('.kaona__main .page').children.length > 0`);
                if (!await until(`!!document.querySelector('#player-bar .k-thumb') && document.querySelector('#player-bar .mu-np__t').textContent.length > 0`, 5000)) return [...p, `${l} : la barre est vide`];
                for (const w of [320, 360, 390, 430, 660, 661, 768]) {
                    await cmd('Emulation.setDeviceMetricsOverride', { width: w, height: 844, deviceScaleFactor: 1, mobile: true }); await sleep(120);
                    p.push(...(await evaluate(barMeasure(5))).map((x) => `${l}, ${w}px : ${x}`));
                    await shot(`barre-${l}-${w}`);
                }
            }
            return p;
        });
        await test('file d’attente dans le navigateur d’un téléphone : elle s’arrête au-dessus de la barre de lecture', async () => {
            const p = [];
            for (const l of ['fr', 'ar']) {
                await lang(l); await go('#/', `document.querySelector('.kaona__main .page').children.length > 0`);
                await evaluate(`window.__kaonaFriends.toggle(true, 'queue'), true`);
                if (!await until(`document.querySelectorAll('.fpanel.is-open .row--q').length > 5`, 5000)) return [...p, `${l} : la file ne s'affiche pas`];
                for (const w of [320, 390, 660, 860]) {
                    await cmd('Emulation.setDeviceMetricsOverride', { width: w, height: 844, deviceScaleFactor: 1, mobile: true }); await sleep(400);
                    p.push(...(await evaluate(PANEL_FOOT)).map((x) => `${l}, ${w}px : ${x}`));
                    await shot(`file-telephone-${l}-${w}`);
                }
                await evaluate(`window.__kaonaFriends.toggle(false), true`);
                for (const w of [320, 390, 660, 860]) {
                    await cmd('Emulation.setDeviceMetricsOverride', { width: w, height: 844, deviceScaleFactor: 1, mobile: true }); await sleep(400);
                    const [left, right] = await evaluate(`(() => { const r = document.querySelector('.fpanel').getBoundingClientRect(); return [r.left, r.right]; })()`);
                    if (right > 0 && left < w) p.push(`${l}, ${w}px : fermé, le panneau reste à l'écran (${Math.round(left)} à ${Math.round(right)}px)`);
                }
            }
            return p;
        });
        await test('playlist collaborative : le jeton attendu se lit en entier dans son champ, dans les 15 langues', async () => {
            const p = [];
            for (const l of LANGS) {
                await lang(l);
                for (const [w, mobile] of [[1024, false], [390, true]]) {
                    await cmd('Emulation.setDeviceMetricsOverride', { width: w, height: 844, deviceScaleFactor: 1, mobile }); await sleep(80);
                    p.push(...(await evaluate(`import('/src/app/social.js').then(async (m) => {
                        const db = { settings: { get: async (k, d) => d, set: async () => {} } };
                        await m.openCollabPlaylistModal({ playlistId: 'x', playlistTitle: 'Route du sud', tracks: [], db, library: window.kaona.library, kaona: null, toast: () => {} });
                        const d = document.querySelector('dialog.collab-modal');
                        d.querySelector('input[type=checkbox]').click();
                        await new Promise((r) => setTimeout(r, 60));
                        const field = [...d.querySelectorAll('.collab__input')].pop(), c = getComputedStyle(field), pen = document.createElement('canvas').getContext('2d');
                        pen.font = c.font;
                        const need = pen.measureText(field.placeholder).width, room = field.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight);
                        d.close(); d.remove();
                        return field.placeholder.includes('KAONA-BLEND') && need <= room ? [] : [field.placeholder + ' : ' + Math.ceil(need) + 'px dans ' + Math.floor(room) + 'px'];
                    })`)).map((x) => `${l}, ${w}px : ${x}`));
                    if (l === 'fr' || l === 'ar') await shot(`jeton-${l}-${w}`);
                }
            }
            return p;
        });
        await test('aucune exception de la page', () => exceptions.slice(0, 3).map((e) => String(e).split('\n')[0]));
    } finally {
        await page.close();
        await away();
    }
    console.log(failures.length ? `✗ mise en page de Kaolu Player : ${failures.length} échec(s), ${passed} passed` : `✓ mise en page de Kaolu Player : ${passed} passed`);
    return failures.length ? 1 : 0;
}

main().then((code) => process.exit(code), (e) => { console.log(`✗ mise en page de Kaolu Player : ${e.message || e}`); process.exit(1); });
