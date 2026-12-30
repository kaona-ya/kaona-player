// « Tes plus écoutés »: Lucas's most played songs on Last.fm (all time, this
// year, this month…), as a playlist that plays from his own sources: each
// song is found by its name in the library and on his servers
// (library.matchNamed: Jellyfin, Subsonic, files; no quota spent).
// What he has nowhere is listed under it, with its count.
// « Tes classiques oubliés » (?mode=forgotten&span=…, Home's card): the songs
// of his top of a period he has not played since (forgotten-spans.js): two
// months ago (his top of 3 months less that of the month), six months ago
// (6 less 3), a year ago (12 less 6), or further back (all time less these 3
// months, 1 000 deep, worked out by the account). Last.fm's tops are the
// periods it offers, 50 songs each, so a period is an approximation.

import { LASTFM_LINK } from './lastfm-link.js';
import { h } from './dom.js';
import { trackRows } from './views.js';
import { t as tr, dateLocale } from './i18n.js';
import { SPANS, spanOfDay, spanLabel } from './forgotten-spans.js';

const PERIODS = () => ['overall', '12month', '6month', '3month', '1month', '7day'].map((k) => [k, tr('topView.period.' + k)]);
const KEY = 'kaona:top-period';
const fmt = (n) => Number(n || 0).toLocaleString(dateLocale());

const norm = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const SPAN_PERIODS = { '2m': ['3month', '1month'], '6m': ['6month', '3month'], '1y': ['12month', '6month'] };
const songKey = (t) => norm(t.name) + '|' + norm(t.artist);

/// The forgotten classics: the top of a period less what was played since.
/// Of all time, the list made at night by kaona-api first (prepared-mixes.js):
/// those in his playlists carry their reference, found without a search.
export async function forgottenClassics(kaona, span = 'ever', prepared = null) {
    if (span === 'ever' && prepared) {
        const ready = await prepared.forgotten().catch(() => null);
        if (ready && ready.length) return ready;
    }
    if (SPAN_PERIODS[span]) {
        const [wide, near] = SPAN_PERIODS[span];
        const [a, b] = await Promise.all([kaona.lastfmStats({ period: wide }), kaona.lastfmStats({ period: near }).catch(() => ({ tracks: [] }))]);
        const since = new Set((b.tracks || []).map(songKey));
        return (a.tracks || []).filter((t) => !since.has(songKey(t)));
    }
    // Made by the account (kaona-api): past his top 30, not played these 3 months, 1 000 deep.
    if (typeof kaona.lastfmForgotten === 'function') {
        try { return (await kaona.lastfmForgotten()).tracks || []; } catch (e) { if (e && e.status === 409) throw e; }
    }
    const [all, recent] = await Promise.all([kaona.lastfmStats({ period: 'overall' }), kaona.lastfmStats({ period: '3month' }).catch(() => ({ tracks: [] }))]);
    const lately = new Set((recent.tracks || []).map((t) => norm(t.name) + '|' + norm(t.artist)));
    return (all.tracks || []).filter((t) => !lately.has(norm(t.name) + '|' + norm(t.artist)));
}

/// matchNamed, but a song that comes with its account reference (the night's
/// forgotten classics) is taken as it is: one result per item, in order.
export async function matchTop(library, items, opts) {
    const direct = items.map((it) => {
        if (!it.ref || typeof library.idFromRef !== 'function') return null;
        const id = library.idFromRef(it.ref);
        if (!id) return null;
        const t = library.getTrackSync(id) || (it.snapshot && typeof library.adoptSnapshot === 'function' ? library.adoptSnapshot(id, it.snapshot) : null);
        return t ? { item: it, track: t } : null;
    });
    const rest = items.filter((_, i) => !direct[i]);
    const got = rest.length ? await library.matchNamed(rest, opts) : [];
    let j = 0;
    return direct.map((d) => d || got[j++]);
}

export async function viewTopLastfm({ kaona, library, player, toast, go, prepared = null }) {
    let period = 'overall';
    try { period = localStorage.getItem(KEY) || 'overall'; } catch { /* private mode */ }
    const params = new URLSearchParams(location.hash.split('?')[1] || '');
    const forgotten = params.get('mode') === 'forgotten';
    let span = SPANS().some(([k]) => k === params.get('span')) ? params.get('span') : spanOfDay();
    const pageEl = h('div', { class: 'page' });
    const head = h('div', { class: 'page__head' }, h('h1', { class: 'page__title' }, forgotten ? tr('topView.forgotten') : tr('topView.title')));
    const body = h('div');
    pageEl.append(head, body);
    if (!kaona || !kaona.isSignedIn() || typeof kaona.lastfmStats !== 'function') {
        body.append(h('div', { class: 'empty' }, h('strong', null, tr('topView.link')), tr('topView.linkText')));
        return pageEl;
    }
    let job = 0;
    async function render() {
        const mine = ++job;
        const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);
        const chips = forgotten ? h('div', null,
            h('div', { class: 'lf-chips', role: 'tablist', 'aria-label': tr('topView.forgotten') }, SPANS().map(([k, label]) => h('button', {
                class: 'lf-chip' + (k === span ? ' is-on' : ''), role: 'tab', 'aria-selected': k === span ? 'true' : 'false',
                onclick: () => { span = k; render(); },
            }, label))),
            h('p', { class: 'muted' }, tr('topView.spanIntro', { when: lower(spanLabel(span)) }), ' ', h('a', { href: '#/top' }, tr('topView.title')))) : h('div', { class: 'lf-chips', role: 'tablist', 'aria-label': tr('topView.period') },
            PERIODS().map(([k, label]) => h('button', {
                class: 'lf-chip' + (k === period ? ' is-on' : ''), role: 'tab', 'aria-selected': k === period ? 'true' : 'false',
                onclick: () => { period = k; try { localStorage.setItem(KEY, k); } catch { /* private mode */ } render(); },
            }, label)));
        const status = h('p', { class: 'muted' }, tr('topView.reading'));
        body.replaceChildren(chips, status);
        let s;
        try { s = forgotten ? { tracks: await forgottenClassics(kaona, span, prepared) } : await kaona.lastfmStats({ period }); } catch (e) {
            const unlinked = /Relie Last\.fm/.test(String(e.message));
            status.replaceWith(h('div', { class: 'empty' }, h('strong', null, !unlinked ? tr('topView.down') : LASTFM_LINK ? tr('topView.link') : tr('statsLastfm.emptyTitle')), unlinked && !LASTFM_LINK ? tr('statsLastfm.emptyText') : String(e.message || e),
                go ? h('div', { style: { marginTop: '10px' } }, h('button', { class: 'btn', onclick: () => go('/settings') }, tr('common.settings'))) : null));
            return;
        }
        if (mine !== job) return;
        const items = (s.tracks || []).map((t) => ({ title: t.name, artist: t.artist, playcount: t.playcount, ref: t.ref, snapshot: t.snapshot }));
        status.textContent = tr('topView.searching', { n: items.length });
        const found = await matchTop(library, items, { onProgress: (n, of) => { if (mine === job) status.textContent = tr('topView.progress', { n, of }); } });
        if (mine !== job) return;
        const hits = found.filter((r) => r.track);
        const misses = found.filter((r) => !r.track);
        const tracks = hits.map((r) => ({ ...r.track, album: tr('topView.plays', { n: fmt(r.item.playcount), count: Number(r.item.playcount || 0) }) }));
        const ids = tracks.map((t) => t.id);
        const label = (PERIODS().find(([k]) => k === period) || [])[1] || '';
        const ctx = forgotten ? { key: 'lastfm-forgotten:' + span, title: tr('topView.forgotten') + ' · ' + spanLabel(span) } : { key: 'lastfm-top:' + period, title: tr('topView.ctxTitle', { period: label }) };
        const actions = h('div', { class: 'form__row', style: { margin: '4px 0 14px', gap: '10px' } },
            h('button', { class: 'btn btn--primary', disabled: !ids.length || !player, onclick: () => player.playTracks(ids, 0, ctx.key, ctx.title) }, tr('topView.play')),
            h('button', { class: 'btn', disabled: !ids.length || !player, onclick: () => player.playTracks(ids, 0, ctx.key, ctx.title, { shuffle: true, random: true }) }, tr('common.shuffle')),
            h('span', { class: 'muted' }, tr('topView.found', { n: hits.length, of: found.length })));
        const missing = misses.length ? h('details', { class: 'section', style: { marginTop: '20px' } },
            h('summary', { class: 'muted', style: { cursor: 'pointer' } }, tr('topView.missing', { n: misses.length })),
            h('div', null, misses.map((r) => h('div', { class: 'stat-row' },
                h('span', { class: 'stat-row__n' }, ''),
                h('span', { class: 'stat-row__main' }, r.item.title, h('small', null, r.item.artist)),
                h('span', { class: 'stat-row__v' }, fmt(r.item.playcount)))))) : null;
        status.replaceWith(...[actions,
            tracks.length ? trackRows({ tracks, ctx, library, player, toast, covers: true }) : h('div', { class: 'empty' }, tr('topView.noneOnServer')),
            missing].filter(Boolean));
    }
    render();
    return pageEl;
}
