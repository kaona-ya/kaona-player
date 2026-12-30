// Un jour du journal (Lucas, 22 nov.) :
//   - un clic sur une case de « Tes écoutes, jour par jour » (profile-view.js calendarBox) ouvre ce jour-là dans une
//     fenêtre de verre : les titres écoutés (Last.fm), le film vu, les radios écoutées (kaona-api day.js) ; chaque
//     ligne se rejoue d'un clic, « Tout rejouer » lance la journée dans l'ordre où il l'a écoutée ;
//   - « Il y a un an », en haut du journal du profil : ce qu'il écoutait et regardait ce jour-là 1, 2 et 5 ans plus
//     tôt (seulement les années où il y a quelque chose) ; un clic ouvre ce jour-là.
// Les titres sont joués comme ceux du journal Last.fm : par leur nom, sur ses sources (library.namedTrack).

import { LASTFM_LINK } from './lastfm-link.js';
import { h, art, thumb } from './dom.js';
import { t, getLang } from './i18n.js';
import { openExternal } from './attribution.js';
import { daySongs } from './day-songs.js';
import { knownCover, fillCover } from './artist-photos.js';
import './day-sheet.css';

const TMDB_IMG = 'https://image.tmdb.org/t/p/w154';
const tzNow = () => -new Date().getTimezoneOffset();
const longDate = (k) => new Date(k + 'T12:00:00').toLocaleDateString(getLang(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const hourOf = (at) => (at ? new Date(at).toLocaleTimeString(getLang(), { hour: '2-digit', minute: '2-digit' }) : '');

function namedId(library, x) {
    if (!library || typeof library.namedTrack !== 'function') return '';
    const g = library.namedTrack({ title: x.title, artist: x.artist || '', album: x.album || '', cover: x.cover || '' });
    if (!g) return '';
    if (typeof library.armNamed === 'function') library.armNamed(g.id);
    return g.id;
}

function openFilm(f, platform) {
    const id = Number(f && f.tmdbId) || 0;
    if (!id) return;
    try {
        const kp = window.parent !== window ? window.parent.kaonaPlayer : null;
        if (kp && typeof kp.openIn === 'function' && kp.openIn('video', '#/film/' + id)) return;
    } catch { /* not the player's page */ }
    openExternal(platform, 'https://www.themoviedb.org/movie/' + id);
}

// A song's cover, or the one found by its artist and title (Deezer, then Apple) when it comes near the screen.
function coverOf(x, cls = 'ds-pic') {
    const q = !x.cover && x.artist ? { artist: x.artist, album: x.album || '', title: x.title } : null;
    const cover = x.cover || (q && knownCover(q)) || '';
    const pic = art(thumb(cover, 96), { cls, alt: '' });
    if (q && !cover) fillCover(pic, q);
    return pic;
}

let openSheet = null;
/** The window of one day: `date` YYYY-MM-DD. */
export function openDaySheet({ date, kaona, library, player, toast = () => {}, platform = null }) {
    if (openSheet) openSheet();
    const body = h('div', { class: 'ds-body' }, h('p', { class: 'muted ds-wait' }, t('daySheet.loading')));
    const playAll = h('button', { type: 'button', class: 'ds-btn', disabled: true }, t('daySheet.playAll'));
    const card = h('div', { class: 'ds', role: 'dialog', 'aria-modal': 'true', 'aria-label': longDate(date) },
        h('div', { class: 'ds-head' },
            h('div', { class: 'ds-titles' }, h('span', { class: 'ds-kicker' }, t('daySheet.kicker')), h('h2', { class: 'ds-title' }, longDate(date))),
            playAll,
            h('button', { type: 'button', class: 'ds-x', 'aria-label': t('common.close'), onclick: () => close() }, '×')),
        body);
    const wrap = h('div', { class: 'ds-wrap', onmousedown: (e) => { if (e.target === wrap) close(); } }, card);
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    function close() {
        document.removeEventListener('keydown', onKey, true);
        wrap.classList.remove('is-on');
        setTimeout(() => wrap.remove(), 160);
        if (openSheet === close) openSheet = null;
    }
    openSheet = close;
    document.body.append(wrap);
    document.addEventListener('keydown', onKey, true);
    requestAnimationFrame(() => wrap.classList.add('is-on'));

    const play = (list, i, label) => {
        if (!player) return;
        const ids = list.map((x) => namedId(library, x)).filter(Boolean);
        if (!ids.length) { toast(t('daySheet.nothing')); return; }
        player.playTracks(ids, Math.min(i, ids.length - 1), 'day:' + date, label);
    };
    const songRow = (x, onclick, side) => h('button', { type: 'button', class: 'ds-row', onclick },
        coverOf(x),
        h('span', { class: 'ds-txt' }, h('b', null, x.title), h('small', null, x.artist || '')),
        h('span', { class: 'ds-side' }, side));
    const section = (title, n, ...kids) => h('section', { class: 'ds-sec' }, h('h3', { class: 'ds-sec__t' }, title, n ? h('small', null, String(n)) : null), ...kids);

    (kaona && typeof kaona.day === 'function' ? kaona.day({ date, tz: tzNow() }) : Promise.reject(new Error('')))
        .then((d) => {
            const songs = daySongs(d);
            const label = t('daySheet.label', { date: longDate(date) });
            playAll.disabled = !songs.length || !player;
            playAll.onclick = () => { play(songs, 0, label); close(); };
            const parts = [];
            if ((d.films || []).length) {
                parts.push(section(t('daySheet.films'), 0, h('div', { class: 'ds-films' }, d.films.map((f) => h('button', { type: 'button', class: 'ds-film', title: f.title, onclick: () => openFilm(f, platform) },
                    f.posterPath ? h('img', { class: 'ds-poster', src: TMDB_IMG + f.posterPath, alt: '', loading: 'lazy' }) : h('span', { class: 'ds-poster ds-poster--none' }, String(f.title || '?').charAt(0).toUpperCase()),
                    h('span', { class: 'ds-film__t' }, f.title, f.year ? h('small', null, ' ' + f.year) : null),
                    f.rating ? h('span', { class: 'ds-film__r' }, '★ ' + String(f.rating).replace('.', ',')) : null)))));
            }
            const tracks = (d.tracks || []).slice().sort((a, b) => (a.at || 0) - (b.at || 0));
            if (tracks.length) {
                parts.push(section(t('daySheet.listens'), tracks.length, h('div', { class: 'ds-list' }, tracks.map((x) => songRow(x, () => play(songs, Math.max(0, songs.findIndex((s) => s.title === x.title && s.artist === x.artist)), label), hourOf(x.at))))));
            } else if (LASTFM_LINK && d.lastfm === false) {
                parts.push(section(t('daySheet.listens'), 0, h('p', { class: 'muted ds-none' }, t('daySheet.noLastfm'))));
            }
            const radios = (d.radios || []).slice().sort((a, b) => (a.at || 0) - (b.at || 0));
            if (radios.length) {
                parts.push(section(t('daySheet.radios'), radios.length, h('div', { class: 'ds-list' }, radios.map((x) => songRow(x, () => play([x], 0, x.stationName), (x.stationName || '') + ' · ' + hourOf(x.at))))));
            }
            body.replaceChildren(...(parts.length ? parts : [h('p', { class: 'muted ds-none' }, t('daySheet.empty'))]));
        })
        .catch(() => body.replaceChildren(h('p', { class: 'muted ds-none' }, t('daySheet.failed'))));
    return close;
}

// ----- « Il y a un an », at the top of the profile's journal ------------------------------------------------
let otdMemo = null; // { date, p }
/** The card, filled when the server answers; nothing at all when no year has anything. */
export function onThisDayCard({ kaona, open }) {
    const box = h('section', { class: 'otd', hidden: true });
    if (!kaona || typeof kaona.onThisDay !== 'function') return box;
    const today = new Date();
    const key = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
    if (!otdMemo || otdMemo.date !== key) otdMemo = { date: key, p: kaona.onThisDay({ tz: tzNow() }).catch(() => ({ years: [] })) };
    otdMemo.p.then((r) => {
        const years = (r && r.years) || [];
        if (!years.length) return;
        box.hidden = false;
        box.replaceChildren(h('h3', { class: 'otd__t' }, t('daySheet.otdTitle')),
            h('div', { class: 'otd__years' }, years.map((y) => h('button', { type: 'button', class: 'otd__year', onclick: () => open(y.date) },
                h('span', { class: 'otd__ago' }, y.ago === 1 ? t('daySheet.otdOne') : t('daySheet.otdN', { n: y.ago }), h('small', null, longDate(y.date))),
                h('span', { class: 'otd__pics' },
                    ...(y.films || []).slice(0, 2).map((f) => (f.posterPath ? h('img', { class: 'otd__poster', src: TMDB_IMG + f.posterPath, alt: f.title, title: f.title }) : null)),
                    ...[...(y.tracks || []), ...(y.radios || []).filter((x) => x.artist)].slice(0, 4).map((x) => coverOf(x, 'otd__cover'))),
                h('span', { class: 'otd__line' }, [
                    (y.films || []).length ? (y.films || []).map((f) => f.title).join(', ') : '',
                    (y.tracks || []).length ? (y.tracks || []).slice(0, 2).map((x) => x.artist).filter(Boolean).join(', ') : '',
                    !(y.tracks || []).length && (y.radios || []).length ? t('daySheet.otdRadios', { names: [...new Set(y.radios.map((x) => x.stationName))].slice(0, 2).join(', ') }) : '',
                    y.plays ? t('daySheet.otdPlays', { n: y.plays }) : '',
                ].filter(Boolean).join(' · '))))));
    });
    return box;
}
