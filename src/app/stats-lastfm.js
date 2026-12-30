// Statistiques › the account's whole history: the « Historique Kaona » first
// (kaona-api /v1/me/history/stats: the listens made in Kaona and the imports,
// merged without duplicates), Last.fm as a fallback (/v1/lastfm/stats, Pro only
// since 1 Dec. 2026); listen-source.js picks. The same shape from both: totals,
// listens per year and per month, tops by period with their covers.
// The pictures come from the library when it has the album or the artist,
// else from Last.fm (it has none for artists any more; Kaona has none at all).

import { LASTFM_LINK } from './lastfm-link.js';
import { h, thumb } from './dom.js';
import { t, dateLocale } from './i18n.js';
import { listenSourceOf } from './listen-source.js';

const PERIODS = () => [
    ['overall', t('statsLastfm.period.overall')],
    ['12month', t('statsLastfm.period.12month')],
    ['6month', t('statsLastfm.period.6month')],
    ['3month', t('statsLastfm.period.3month')],
    ['1month', t('statsLastfm.period.1month')],
    ['7day', t('statsLastfm.period.7day')],
];
const PERIOD_KEY = 'kaona:stats-period';

const fmt = (n) => Number(n || 0).toLocaleString(dateLocale());
const norm = (s) => String(s || '').trim().toLowerCase();
const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

function bars(items, { label, title }) {
    const max = Math.max(1, ...items.map((i) => i.v));
    return h('div', { class: 'bars bars--tall', role: 'img', 'aria-label': title },
        items.map((it) => h('div', { class: 'bar', title: it.title },
            h('div', { class: 'bar__fill', style: { height: `${Math.max(2, Math.round((it.v / max) * 100))}%` } }),
            h('span', { class: 'bar__label' }, label(it)))));
}

/** `fallback()`: this device's own statistics, shown when the account's do not come. */
export function lastfmStats({ kaona, library, go, fallback = null }) {
    const box = h('div', { class: 'lfstats' }, h('p', { class: 'muted' }, t('statsLastfm.loadingHistory')));
    let period = 'overall';
    try { period = localStorage.getItem(PERIOD_KEY) || 'overall'; } catch { /* private mode */ }

    // The library's own pictures, by artist and by album.
    const artistCover = new Map(library.artists().filter((a) => a.cover).map((a) => [norm(a.name), a.cover]));
    const albumCover = new Map(library.albums().filter((a) => a.cover).map((a) => [norm(a.artist) + '|' + norm(a.title), a.cover]));

    let job = 0;
    async function render() {
        const mine = ++job;
        let s;
        try {
            s = await listenSourceOf(kaona).stats({ period });
            if (!s) throw new Error(t('statsLastfm.noAnswer'));
        } catch (e) {
            if (mine !== job) return;
            // His Historique Kaona is empty and Last.fm does not stand in: importing his history is the way.
            const here = typeof fallback === 'function' ? await Promise.resolve(fallback()).catch(() => null) : null;
            if (mine !== job) return;
            if ((e && e.historyEmpty) || (!LASTFM_LINK && !here && /Relie Last\.fm/.test(String((e && e.message) || e)))) {
                box.replaceChildren(...[h('div', { class: 'empty' },
                    h('strong', null, t('statsLastfm.emptyTitle')),
                    h('p', { class: 'muted' }, t('statsLastfm.emptyText')),
                    go ? h('button', { class: 'btn btn--primary', onclick: () => go('/settings') }, t('statsLastfm.import')) : null), here].filter(Boolean));
                return;
            }
            const unlinked = LASTFM_LINK && /Relie Last\.fm/.test(String(e.message || e));
            // No answer: this device's listens in its place, without a word of the failure.
            if (!unlinked && here) { box.replaceChildren(here); return; }
            box.replaceChildren(h('div', { class: 'empty' },
                h('strong', null, unlinked ? t('statsLastfm.unlinkedTitle') : t('statsLastfm.noAnswer')),
                unlinked ? h('p', { class: 'muted' }, t('statsLastfm.unlinkedText')) : null,
                unlinked && go ? h('button', { class: 'btn btn--primary', onclick: () => go('/settings') }, t('statsLastfm.link')) : null));
            return;
        }
        if (mine !== job) return;
        const fromKaona = s.source === 'kaona';
        const u = s.user;
        const days = u.registered ? Math.max(1, Math.round((Date.now() - u.registered) / 86400000)) : 0;
        const since = u.registered ? new Date(u.registered).toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric' }) : '—';
        const tiles = h('div', { class: 'stat-grid' },
            h('div', { class: 'stat' }, h('div', { class: 'stat__v' }, fmt(u.playcount)), h('div', { class: 'stat__k' }, fromKaona ? t('statsLastfm.tile.playsKaona') : t('statsLastfm.tile.plays'))),
            h('div', { class: 'stat' }, h('div', { class: 'stat__v' }, since), h('div', { class: 'stat__k' }, t('statsLastfm.tile.since'))),
            // Kaona counts the artists of the period asked (Last.fm, of all time): the tile only for « all time ».
            u.artists && (!fromKaona || s.period === 'overall') ? h('div', { class: 'stat' }, h('div', { class: 'stat__v' }, fmt(u.artists)), h('div', { class: 'stat__k' }, t('statsLastfm.tile.artists'))) : null,
            days ? h('div', { class: 'stat' }, h('div', { class: 'stat__v' }, fmt(Math.round(u.playcount / days))), h('div', { class: 'stat__k' }, t('statsLastfm.tile.perDay'))) : null);

        const years = s.years && s.years.length ? h('div', { class: 'section' },
            h('h2', { class: 'section__title' }, t('statsLastfm.perYear')),
            bars(s.years.map((y) => ({ v: y.count, title: t('statsLastfm.yearTitle', { year: y.year, n: fmt(y.count) }), year: y.year })), { label: (it) => String(it.year), title: t('statsLastfm.perYear') })) : null;
        const months = s.months && s.months.length ? h('div', { class: 'section' },
            h('h2', { class: 'section__title' }, t('statsLastfm.lastTwelve')),
            bars(s.months.map((m) => ({ v: m.count, title: t('statsLastfm.monthTitle', { month: new Date(m.month + '-01').toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric' }), n: fmt(m.count) }), m: m.month })), { label: (it) => new Date(it.m + '-01').toLocaleDateString(dateLocale(), { month: 'short' }), title: t('statsLastfm.perMonth') })) : null;

        const chips = h('div', { class: 'lf-chips', role: 'tablist', 'aria-label': t('statsLastfm.period') },
            PERIODS().map(([k, label]) => h('button', {
                class: 'lf-chip' + (k === period ? ' is-on' : ''), role: 'tab', 'aria-selected': k === period ? 'true' : 'false',
                onclick: () => { period = k; try { localStorage.setItem(PERIOD_KEY, k); } catch { /* private mode */ } box.classList.add('is-loading'); const cur = job + 1; render().finally(() => { if (job === cur) box.classList.remove('is-loading'); }); },
            }, label)));

        const top = (s.artists[0] && s.artists[0].playcount) || 1;
        const artistRow = (a, i) => {
            const pic = artistCover.get(norm(a.name));
            return h('div', { class: 'lf-artist' },
                h('span', { class: 'stat-row__n' }, String(i + 1)),
                pic ? h('img', { class: 'lf-artist__pic', src: thumb(pic, 96), alt: '', loading: 'lazy' }) : h('span', { class: 'lf-artist__pic lf-artist__pic--none' }, initials(a.name)),
                h('span', { class: 'lf-artist__main' }, h('span', { class: 'lf-artist__name' }, a.name),
                    h('span', { class: 'lf-meter' }, h('span', { class: 'lf-meter__fill', style: { width: `${Math.max(3, Math.round((a.playcount / top) * 100))}%` } }))),
                h('span', { class: 'stat-row__v' }, fmt(a.playcount)));
        };
        const trackRow = (t, i) => h('div', { class: 'stat-row' },
            h('span', { class: 'stat-row__n' }, String(i + 1)),
            h('span', { class: 'stat-row__main' }, t.name, h('small', null, t.artist)),
            h('span', { class: 'stat-row__v' }, fmt(t.playcount)));
        const albumCard = (a) => {
            const pic = albumCover.get(norm(a.artist) + '|' + norm(a.name)) || a.image;
            return h('div', { class: 'lf-album', title: t('statsLastfm.albumTitle', { name: a.name, artist: a.artist, n: fmt(a.playcount) }) },
                pic ? h('img', { class: 'lf-album__art', src: thumb(pic, 240), alt: '', loading: 'lazy' }) : h('div', { class: 'lf-album__art lf-album__art--none' }, initials(a.name)),
                h('div', { class: 'lf-album__title' }, a.name),
                h('div', { class: 'lf-album__sub' }, `${a.artist} · ${fmt(a.playcount)}`));
        };

        box.replaceChildren(...[tiles, years, months,
            h('div', { class: 'section' }, h('div', { class: 'lf-head' }, h('h2', { class: 'section__title' }, t('statsLastfm.top')), chips)),
            s.albums.length ? h('div', { class: 'lf-albums' }, s.albums.slice(0, 12).map(albumCard)) : null,
            h('div', { class: 'stat-cols' },
                h('div', { class: 'section' }, h('h2', { class: 'section__title' }, t('common.artists')), ...s.artists.slice(0, 25).map(artistRow)),
                h('div', { class: 'section' }, h('div', { class: 'lf-head' }, h('h2', { class: 'section__title' }, t('common.tracks')), go ? h('button', { class: 'btn btn--mini', onclick: () => go('/top') }, t('statsLastfm.listen')) : null), ...s.tracks.slice(0, 25).map(trackRow))),
            // Kaona's tops count only the listens with a name (its own from before 2 Nov. have only their id).
            fromKaona && Number(s.listens) > Number(s.named) ? h('p', { class: 'muted', style: { fontSize: '12px' } }, t('statsLastfm.unnamed', { n: fmt(Number(s.listens) - Number(s.named)) })) : null,
            fromKaona
                ? h('p', { class: 'muted', style: { fontSize: '12px' } }, t('statsLastfm.fromKaona'))
                : h('p', { class: 'muted', style: { fontSize: '12px' } }, t('statsLastfm.from'), h('a', { href: u.url, target: '_blank', rel: 'noopener noreferrer' }, `last.fm/user/${u.name}`), t('statsLastfm.updated')),
        ].filter(Boolean));
    }
    render();
    return box;
}
