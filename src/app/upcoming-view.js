// « Prochainement » on screen (upcoming.js): #/upcoming, the releases his
// artists announced, by date, with how long until each (« dans 5 jours »).
// It is the second tab of « Nouveautés » (releases-view.js): once out, a
// release leaves this page for that one's « Sorties de tes artistes ».

import { h, art } from './dom.js';
import { t as tr, dateLocale } from './i18n.js';
import { countdown, dateLabel, monthOf, precisionOf, RECENT_DAYS, releaseKey } from './upcoming.js';
import { calendarBody } from './upcoming-calendar.js';
import { openExternal } from './attribution.js';
import { toggleFollow } from './artist-follow.js';
import { icon } from './icons.js';
import './upcoming.css';

const TYPE = {
    album: () => tr('upcoming.type.album'),
    ep: () => tr('upcoming.type.ep'),
    single: () => tr('upcoming.type.single'),
};
const typeLabel = (type) => (TYPE[type] ? TYPE[type]() : tr('upcoming.type.other'));
const SEED = {
    soundcloud: () => 'SoundCloud',
    spotify: () => 'Spotify',
    lastfm: () => 'Last.fm',
    listenbrainz: () => 'ListenBrainz',
    followed: () => tr('upcoming.seed.followed'),
    plays: () => tr('upcoming.seed.plays'),
    liked: () => tr('upcoming.seed.liked'),
    library: () => tr('upcoming.seed.library'),
};

/// « Nouveautés | Prochainement », at the top of both pages.
export function releaseTabs(active) {
    const tab = (key, label, href) => h('a', { class: 'chip' + (active === key ? ' is-on' : ''), href, role: 'tab', 'aria-selected': String(active === key) }, label);
    return h('div', { class: 'chips releases-tabs', role: 'tablist' },
        tab('new', tr('views.home.newReleases'), '#/new'),
        tab('upcoming', tr('upcoming.title'), '#/upcoming'));
}

function ago(at) {
    const rtf = new Intl.RelativeTimeFormat(dateLocale(), { numeric: 'auto' });
    const min = Math.round((Date.now() - at) / 60000);
    if (min < 60) return rtf.format(-Math.max(0, min), 'minute');
    if (min < 48 * 60) return rtf.format(-Math.round(min / 60), 'hour');
    return rtf.format(-Math.round(min / 1440), 'day');
}

// One release: its cover, title, artist and kind, its date and how long until
// it, its pages (MusicBrainz, Spotify: the countdown page lives there).
function releaseRow(it, { today, platform, go, released = false }) {
    const link = (label, url) => h('button', { type: 'button', class: 'chip upc__link', onclick: () => openExternal(platform, url) }, label + ' ↗');
    const left = released ? '' : countdown(it.date, today, dateLocale());
    return h('div', { class: 'upc' + (precisionOf(it.date) === 'day' ? '' : ' upc--vague') },
        art(it.cover, { cls: 'upc__art', alt: '' }),
        h('div', { class: 'upc__txt' },
            h('div', { class: 'upc__title', title: it.title }, it.title),
            h('div', { class: 'upc__sub' }, [it.artist, typeLabel(it.type)].filter(Boolean).join(' · '))),
        h('div', { class: 'upc__when' },
            h('div', { class: 'upc__date' }, dateLabel(it.date, dateLocale())),
            left ? h('div', { class: 'upc__count' }, left) : null),
        h('div', { class: 'upc__links' },
            released && go ? h('button', { type: 'button', class: 'chip', onclick: () => go('/search?q=' + encodeURIComponent(`${it.artist} ${it.title}`)) }, tr('upcoming.find')) : null,
            it.url ? link('MusicBrainz', it.url) : null,
            it.spotifyUrl ? link('Spotify', it.spotifyUrl) : null));
}

function monthHeading(key) {
    if (/^\d{4}$/.test(key)) return key;
    const [y, m] = key.split('-').map(Number);
    const s = new Date(y, m - 1, 1).toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
}

// An artist's page, asked on the click (sc-artist-view.js brings the whole of the app's lists with it).
const openArtist = (name, go, library) => import('./sc-artist-view.js').then((m) => go(m.artistNameRoute(name, library))).catch(() => {});

export async function viewUpcoming({ upcoming, go, platform, library = null }) {
    // « À venir » (ce qui est annoncé) ou « Calendrier » (la frise de l'année, upcoming-calendar.js) ; déclarés
    // avant la page, qui dessine ses onglets en se construisant.
    let mode = 'list';
    let missedOnly = false;
    let pastAsked = false;
    const count = h('span', { class: 'page__count', hidden: true });
    const body = h('div', { class: 'upcoming__body' });
    const foot = h('div', { class: 'upcoming__foot muted' });
    const refreshBtn = h('button', { type: 'button', class: 'btn', onclick: () => run(true) }, tr('upcoming.refresh'));
    const pageEl = h('div', { class: 'page page--upcoming' },
        h('div', { class: 'page__head' }, h('h1', { class: 'page__title' }, tr('upcoming.title')), count, h('div', { class: 'page__actions' }, refreshBtn)),
        releaseTabs('upcoming'),
        h('p', { class: 'muted' }, tr('upcoming.intro')),
        modeChips(),
        body, foot);
    if (!upcoming) { body.append(h('p', { class: 'muted' }, tr('upcoming.noArtists'))); refreshBtn.hidden = true; return pageEl; }
    // A search under way: how many artists were asked (« 20 artistes sur 60 »).
    let progress = null;
    function modeChips() {
        const chip = (key, label) => h('button', { type: 'button', class: 'chip' + (mode === key ? ' is-on' : ''), 'aria-pressed': String(mode === key), onclick: () => { mode = key; pageEl.querySelector('.upc-modes').replaceWith(modeChips()); redraw(); } }, label);
        return h('div', { class: 'chips upc-modes', role: 'group' },
            chip('list', tr('upcoming.modeList')),
            chip('calendar', tr('upcoming.modeCalendar')),
            chip('artists', tr('upcoming.modeArtists')),
            mode === 'calendar' ? h('label', { class: 'chip upc-missed' }, h('input', { type: 'checkbox', checked: missedOnly ? true : null, onchange: (e) => { missedOnly = !!e.target.checked; redraw(); } }), ' ', tr('upcoming.missedOnly')) : null);
    }
    function draw(l) {
        if (mode === 'artists') { drawArtists(l); return; }
        if (mode === 'calendar') return;
        count.textContent = String(l.upcoming.length);
        count.hidden = !l.upcoming.length;
        if (!l.upcoming.length) {
            body.replaceChildren(h('div', { class: 'empty' }, h('strong', null, l.artists ? tr('upcoming.empty') : tr('upcoming.noArtists'))));
        } else {
            const months = new Map();
            for (const it of l.upcoming) { const k = monthOf(it.date); if (!months.has(k)) months.set(k, []); months.get(k).push(it); }
            body.replaceChildren(...[...months.entries()].map(([k, list]) => h('div', { class: 'section upcoming__month' },
                h('h2', { class: 'section__title' }, monthHeading(k)),
                h('div', { class: 'upc-list' }, list.map((it) => releaseRow(it, { today: l.today, platform, go }))))));
        }
        const seeds = Object.entries(l.counts || {}).filter(([k, n]) => SEED[k] && n).map(([k, n]) => `${SEED[k]()} (${n})`).join(' · ');
        foot.replaceChildren(
            ...(progress ? [h('p', null, tr('upcoming.progress', { n: progress.done, total: progress.total }))] : []),
            ...(l.at ? [h('p', null, tr('upcoming.watched', { n: l.artists, when: ago(l.at) }))] : []),
            ...(seeds ? [h('p', null, tr('upcoming.sources', { list: seeds }))] : []));
    }
    // « Tes artistes »: whose releases are looked for, by where each was found; one is taken off with its cross,
    // put back below, or added by hand (followed then: artist-follow.js).
    function drawArtists(l) {
        count.hidden = true;
        foot.replaceChildren();
        const field = h('input', { type: 'text', class: 'upa__field', placeholder: tr('upcoming.addArtist'), 'aria-label': tr('upcoming.addArtist'), maxlength: '80' });
        const add = async (e) => {
            e.preventDefault();
            const name = field.value.trim();
            if (!name) return;
            field.disabled = true;
            await upcoming.mute(name, false).catch(() => {});
            await toggleFollow(name, true).catch(() => {});
            await upcoming.look(name).catch(() => {});
            await redraw();
            const again = body.querySelector('.upa__field');
            if (again) again.focus();
        };
        const one = (a, off = false) => h('span', { class: 'upa__one' + (off ? ' is-off' : '') },
            h('button', { type: 'button', class: 'upa__name', dir: 'auto', onclick: () => openArtist(a.n, go, library) }, a.n),
            h('button', {
                type: 'button', class: 'upa__x', title: tr(off ? 'upcoming.putBack' : 'upcoming.takeOff'), 'aria-label': `${tr(off ? 'upcoming.putBack' : 'upcoming.takeOff')} : ${a.n}`,
                onclick: async () => {
                    if (a.s === 'followed') await toggleFollow(a.n, false).catch(() => {});
                    await upcoming.mute(a.n, !off).catch(() => {});
                    if (off) await upcoming.look(a.n).catch(() => {});
                    redraw();
                },
            }, icon(off ? 'plus' : 'close', { size: 12 })));
        const by = new Map(Object.keys(SEED).map((k) => [k, []]));
        for (const a of l.who || []) if (by.has(a.s)) by.get(a.s).push(a);
        const order = ['followed', ...Object.keys(SEED).filter((k) => k !== 'followed')];
        const shown = (l.who || []).length;
        body.replaceChildren(h('div', { class: 'upa' },
            h('p', { class: 'muted upa__note' }, tr('upcoming.artistsNote', { n: shown })),
            h('form', { class: 'upa__add', onsubmit: add }, field, h('button', { type: 'submit', class: 'btn' }, tr('upcoming.add')),
                go ? h('button', { type: 'button', class: 'btn', onclick: () => go('/sources') }, tr('upcoming.linkMore')) : null),
            ...order.filter((k) => by.get(k).length).map((k) => h('section', { class: 'upa__group' },
                h('h2', { class: 'upa__head' }, h('span', null, SEED[k]()), h('small', null, String(by.get(k).length))),
                h('div', { class: 'upa__list' }, by.get(k).map((a) => one(a))))),
            (l.muted || []).length ? h('section', { class: 'upa__group' },
                h('h2', { class: 'upa__head' }, h('span', null, tr('upcoming.taken')), h('small', null, String(l.muted.length))),
                h('div', { class: 'upa__list' }, l.muted.map((n) => one({ n, s: '' }, true)))) : null));
    }
    // Drawn even off screen: app.js keeps a page for a back, it is then up to date.
    async function redraw() {
        if (!upcoming) return;
        if (mode === 'calendar' && typeof upcoming.calendar === 'function') {
            const c = await upcoming.calendar().catch(() => null);
            if (c) body.replaceChildren(calendarBody(c, { missedOnly, go, platform }));
            // L'année passée, lue au plus une fois par semaine (upcoming.js refreshPast) : redessinée une fois lue.
            if (!pastAsked && typeof upcoming.refreshPast === 'function') {
                pastAsked = true;
                upcoming.refreshPast().then(() => { if (mode === 'calendar') redraw(); }, () => {});
            }
            return;
        }
        const l = await upcoming.list().catch(() => null);
        if (l) draw(l);
    }
    async function run(force) {
        refreshBtn.disabled = true;
        refreshBtn.textContent = tr('upcoming.refreshing');
        // Each search's answers as they come (upcoming.js keeps them as it goes), for this run only.
        const off = typeof upcoming.onChange === 'function' ? upcoming.onChange((_, p) => {
            if (p && p.past) return; // l'année passée du calendrier : pas la progression de cette recherche
            progress = p && p.done < p.total ? p : null;
            redraw();
        }) : null;
        try {
            // The page waits: its searches go before the covers' (priority 'high').
            await upcoming.refresh({ force, priority: 'high' });
            progress = null;
            await redraw();
        } catch { /* kept list stays */ } finally {
            if (off) off();
            refreshBtn.disabled = false;
            refreshBtn.textContent = tr('upcoming.refresh');
        }
    }
    // What is kept, whatever its age, and Spotify's dates: at once.
    const first = await upcoming.list().catch(() => null);
    if (first && (first.at || first.upcoming.length)) draw(first); else body.append(h('p', { class: 'muted' }, tr('upcoming.reading')));
    // A day old (or never asked): looked for again, the page follows as it comes.
    run(false);
    return pageEl;
}

/// « Sorties de tes artistes » for « Nouveautés »: what « Prochainement »
/// announced and came out these last days (MusicBrainz's dates). `exclude()`:
/// the keys (releaseKey) the page shows already (its Spotify releases).
export function releasedSection({ upcoming, go = null, platform = null }, exclude = () => null) {
    if (!upcoming) return null;
    const sec = h('div', { class: 'section upcoming-released', hidden: true });
    upcoming.list().then((l) => {
        const skip = exclude() || new Set();
        const list = l.released.filter((it) => !skip.has(releaseKey(it)));
        if (!list.length) return;
        sec.replaceChildren(
            h('h2', { class: 'section__title' }, tr('upcoming.releasedTitle')),
            h('p', { class: 'muted' }, tr('upcoming.releasedSub', { days: RECENT_DAYS })),
            h('div', { class: 'upc-list' }, list.map((it) => releaseRow(it, { today: l.today, platform, go, released: true }))));
        sec.hidden = false;
    }).catch(() => {});
    return sec;
}
