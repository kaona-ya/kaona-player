// The « Concerts » page (#/concerts, concerts.js; Lucas, 13 Nov.): where he
// is and how far he would go, then the evenings to come by month, each with
// « Billets », the ticket page opened in the browser (platform.openExternal).
// What was found last shows at once; the server is asked again behind, and
// once or twice more while it still looks up some artists (kaona-api answers
// within 8 s and goes on behind).

import { h } from './dom.js';
import { t, getLang } from './i18n.js';
import { fold } from './match.js';
import { RADII, placeLabel, dayParts, eventKey } from './concerts.js';
import './concerts.css';

const SOURCE_NAMES = { ticketmaster: 'Ticketmaster', bandsintown: 'Bandsintown' };
const AGAIN_MS = 9000;

function regionName(code) {
    try { return new Intl.DisplayNames([getLang()], { type: 'region' }).of(code) || code; } catch { return code; }
}
const capital = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

export async function viewConcerts({ concerts, platform, toast, go }) {
    const count = h('span', { class: 'page__count', hidden: true });
    const where = h('div', { class: 'concerts__where' });
    const note = h('p', { class: 'muted concerts__note', hidden: true });
    const body = h('div', { class: 'concerts__body' });
    const foot = h('div', { class: 'concerts__foot muted' });
    const refresh = h('button', { type: 'button', class: 'btn btn--mini', onclick: () => run({ force: true }) }, t('concerts.refresh'));
    const pageEl = h('div', { class: 'page page--concerts' },
        h('div', { class: 'page__head' }, h('h1', { class: 'page__title' }, t('concerts.title')), count, h('div', { class: 'page__actions' }, refresh)),
        h('p', { class: 'muted concerts__intro' }, t('concerts.intro')),
        where, note, body, foot);

    // « Nouveau » on the evenings never seen on this device (none the very first time).
    const seenBefore = await concerts.seenList().catch(() => null);
    const seen = new Set(seenBefore || []);
    const isNew = (e) => seenBefore !== null && !seen.has(eventKey(e));
    let place = await concerts.place();
    let radiusKm = await concerts.radius();
    let seq = 0;
    let tries = 0;
    let again = null;

    const openTickets = (url) => Promise.resolve().then(() => platform.openExternal(url)).catch((e) => toast(e.message || String(e), 4000));
    const hasList = () => !!body.querySelector('.concert');
    const emptyBox = (text, action = null) => h('div', { class: 'empty' }, h('strong', null, text), action);

    // The place and the radius, or the field to find his city.
    function drawWhere(editing = !place, focus = false) {
        if (!editing && place) {
            const select = h('select', {
                class: 'select', 'aria-label': t('concerts.radius'),
                onchange: async (e) => { radiusKm = Number(e.target.value); await concerts.setRadius(radiusKm); run(); },
            }, RADII.map((r) => h('option', { value: String(r), selected: r === radiusKm }, t('concerts.km', { n: r }))));
            where.replaceChildren(
                h('span', { class: 'concerts__place' }, t('concerts.near', { place: placeLabel(place) })),
                h('label', { class: 'concerts__radius' }, h('span', { class: 'muted' }, t('concerts.radius')), select),
                h('button', { type: 'button', class: 'btn btn--mini', onclick: () => drawWhere(true, true) }, t('concerts.change')));
            return;
        }
        const input = h('input', { class: 'search', type: 'search', placeholder: t('concerts.cityPlaceholder'), 'aria-label': t('concerts.cityPlaceholder'), autocomplete: 'off', enterkeyhint: 'search' });
        const results = h('div', { class: 'concerts__results' });
        const choice = (p) => h('button', {
            type: 'button', class: 'concerts__result',
            onclick: async () => { place = await concerts.setPlace(p); drawWhere(false); run(); },
        }, p.name, h('small', null, [p.admin1 !== p.name ? p.admin1 : '', p.country].filter(Boolean).join(', ')));
        const form = h('form', {
            class: 'concerts__find',
            onsubmit: async (e) => {
                e.preventDefault();
                const q = input.value.trim();
                if (q.length < 2) return;
                results.replaceChildren(h('p', { class: 'muted' }, '…'));
                try {
                    const found = await concerts.findPlaces(q);
                    results.replaceChildren(...(found.length ? found.map(choice) : [h('p', { class: 'muted' }, t('concerts.noCity', { q }))]));
                } catch (err) { results.replaceChildren(h('p', { class: 'form__error' }, t('concerts.cityFailed', { msg: err.message || err }))); }
            },
        }, input,
        h('button', { type: 'submit', class: 'btn btn--primary' }, t('concerts.find')),
        place ? h('button', { type: 'button', class: 'btn', onclick: () => drawWhere(false) }, t('common.cancel')) : null);
        where.replaceChildren(form, results);
        if (focus) setTimeout(() => { try { input.focus(); } catch { /* gone */ } }, 0);
    }

    function row(e) {
        const d = dayParts(e.date);
        const city = [e.city, e.country && place && place.countryCode && e.country !== place.countryCode ? regionName(e.country) : ''].filter(Boolean).join(', ');
        return h('div', { class: 'concert', 'data-key': eventKey(e) },
            h('time', { class: 'concert__date', datetime: e.date, title: d.full },
                h('span', { class: 'concert__wd' }, d.weekday), h('span', { class: 'concert__day' }, d.day), h('span', { class: 'concert__mon' }, d.month)),
            h('div', { class: 'concert__main' },
                h('div', { class: 'concert__artist' }, h('span', null, e.artist),
                    isNew(e) ? h('span', { class: 'concert__new' }, t('concerts.new')) : null,
                    e.status ? h('span', { class: 'concert__status' }, t('concerts.changed')) : null),
                e.name && fold(e.name) !== fold(e.artist) ? h('div', { class: 'concert__name', title: e.name }, e.name) : null,
                h('div', { class: 'concert__where' }, [e.venue, city, Number.isFinite(e.distanceKm) ? t('concerts.km', { n: e.distanceKm }) : '', e.time].filter(Boolean).join(' · '))),
            e.url ? h('button', { type: 'button', class: 'btn btn--mini concert__tix', onclick: () => openTickets(e.url) }, t('concerts.tickets')) : null);
    }

    // By month, as a calendar.
    function drawList(events) {
        count.textContent = String(events.length);
        count.hidden = !events.length;
        const months = new Map();
        for (const e of events) {
            const k = e.date.slice(0, 7);
            if (!months.has(k)) months.set(k, []);
            months.get(k).push(e);
        }
        body.replaceChildren(...[...months.entries()].map(([k, list]) => h('section', { class: 'section concerts__month' },
            h('h2', { class: 'section__title' }, capital(dayParts(k + '-01').monthTitle)),
            h('div', { class: 'concerts__list' }, list.map(row)))));
    }

    function drawState(out) {
        const off = out.state === 'demo' || out.state === 'signedOut';
        where.hidden = off;
        refresh.hidden = off || out.state === 'noPlace';
        if (!['list', 'loading', 'error'].includes(out.state)) count.hidden = true;
        switch (out.state) {
            case 'list': drawList(out.events); break;
            case 'loading': if (!hasList()) body.replaceChildren(h('p', { class: 'muted' }, t('concerts.loading'))); break;
            case 'demo': body.replaceChildren(emptyBox(t('concerts.demo'))); break;
            case 'signedOut': body.replaceChildren(emptyBox(t('concerts.signedOut'), h('button', { type: 'button', class: 'btn btn--primary', onclick: () => go('/settings?tab=general') }, t('concerts.signIn')))); break;
            case 'noPlace': body.replaceChildren(emptyBox(t('concerts.noPlace'))); break;
            case 'notConfigured': body.replaceChildren(emptyBox(t('concerts.notConfigured'))); break;
            case 'notDeployed': body.replaceChildren(emptyBox(t('concerts.notDeployed'))); break;
            case 'noArtists': body.replaceChildren(emptyBox(t('concerts.noArtists'))); break;
            case 'nothing': body.replaceChildren(emptyBox(t('concerts.nothing', { km: out.radiusKm, place: out.place ? out.place.name : '' }))); break;
            default: if (!hasList()) body.replaceChildren(emptyBox(t('concerts.failed', { msg: out.error || '' })));
        }
        // Under the place: what is still looked up, the server's daily limit, an error over a kept list.
        const said = out.state === 'error' && hasList() ? t('concerts.failed', { msg: out.error || '' })
            : out.pending > 0 && (out.state === 'list' || out.state === 'loading') ? t('concerts.pending')
                : out.limited ? t('concerts.limited') : '';
        note.textContent = said;
        note.hidden = !said;
        foot.replaceChildren(
            ...(out.sources && out.sources.length ? [h('p', null, t('concerts.sources', { sources: out.sources.map((s) => SOURCE_NAMES[s] || s).join(' · ') }))] : []),
            ...(out.artists && out.artists.length ? [h('details', null, h('summary', null, t('concerts.artistsList', { n: out.artists.length })), h('p', null, out.artists.join(' · ')))] : []));
    }

    async function run({ force = false } = {}) {
        const mine = ++seq;
        clearTimeout(again);
        refresh.disabled = true;
        if (!hasList()) body.replaceChildren(h('p', { class: 'muted' }, t('concerts.loading')));
        let out;
        try { out = await concerts.load({ force }); } catch (e) { out = { state: 'error', error: e.message || String(e), events: [], artists: [], sources: [] }; }
        refresh.disabled = false;
        if (mine !== seq) return;
        // Another place or radius set on another device meanwhile (settings-sync.js).
        if (out.place && (!place || out.place.lat !== place.lat || out.place.lng !== place.lng || out.radiusKm !== radiusKm)) {
            place = out.place;
            radiusKm = out.radiusKm;
            drawWhere(false);
        }
        drawState(out);
        if (out.state === 'list') concerts.markSeen(out.events).catch(() => {});
        if (out.pending > 0 && tries < 3) {
            tries++;
            again = setTimeout(() => { if (pageEl.isConnected) run(); }, AGAIN_MS);
        } else tries = 0;
    }

    drawWhere();
    const kept = place ? await concerts.kept().catch(() => null) : null;
    if (kept && kept.events.length) drawList(kept.events);
    run();
    return pageEl;
}
