// « Pourquoi ce titre ? » and « suites au choix », the screens' side
// (recommend.js keeps the cards and works out the lanes): explainLines() says
// how a suggested song came, line by line, in his language (no DOM, tested
// by scripts/check-reco-why.mjs); the card over the badge « Suggéré par … »
// on a computer (the bar's pill, the queue's tags: hover or keyboard focus);
// the queue's chips, one per lane; the same lines as an action sheet's items
// (mobile.js openWhySheet, the phone and the « … » menus).

import { h } from './dom.js';
import { t as tr, dateLocale } from './i18n.js';
import { recoSourceLabel, firstArtist } from './recommend.js';
// In a browser only: it brings CSS with it, and this file is also read under Node by the tests.
let soundcloudMark = () => null;
if (typeof document !== 'undefined') import('./attribution.js').then((m) => { soundcloudMark = m.soundcloudMark; }).catch(() => {});

// Brands stay as they are; the radio's own lane, the mix and the kindred
// listeners are said in his language.
// (Discogs: no longer a lane, 13 nov.; its name stays for a card kept from before.)
const LANE_BRANDS = { soundcloud: 'SoundCloud', lastfm: 'Last.fm', listenbrainz: 'ListenBrainz', deezer: 'Deezer', discogs: 'Discogs' };
export const laneLabel = (key) => (key === 'radio' ? tr('reco.lane.radio') : key === 'mix' ? tr('reco.lane.mix') : key === 'peers' ? tr('reco.lane.peers') : key === 'neighbours' ? tr('reco.lane.neighbours') : LANE_BRANDS[key] || String(key || ''));
// Each lane's small mark, one colour (Kaolu Player's sheet: a line of marks, the name on the title's line and the card).
const LANE_MARKS = {
    mix: '<path d="M16 4h4v4"/><path d="M4 20 20 4"/><path d="M20 16v4h-4"/><path d="m14.5 14.5 5.5 5.5"/><path d="M4 4l5 5"/>',
    radio: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1-3.6 3.9-5.6 7.5-5.6s6.5 2 7.5 5.6"/>',
    peers: '<circle cx="8.5" cy="9" r="3"/><circle cx="16.5" cy="10" r="2.4"/><path d="M2.5 19c.9-3 3.1-4.5 6-4.5s5.1 1.5 6 4.5"/><path d="M16.5 15c2.3 0 4 1.2 5 3.5"/>',
    neighbours: '<path d="M3.5 11.5 12 4l8.5 7.5"/><path d="M6 10v9.5h12V10"/>',
    lastfm: '<path fill="currentColor" stroke="none" d="M10.584 17.21l-.88-2.392s-1.43 1.594-3.573 1.594c-1.897 0-3.244-1.649-3.244-4.288 0-3.382 1.704-4.591 3.381-4.591 2.42 0 3.189 1.567 3.849 3.574l.88 2.749c.88 2.666 2.529 4.81 7.285 4.81 3.409 0 5.718-1.044 5.718-3.793 0-2.227-1.265-3.381-3.63-3.931l-1.758-.385c-1.21-.275-1.567-.77-1.567-1.595 0-.934.742-1.484 1.952-1.484 1.32 0 2.034.495 2.144 1.677l2.749-.33c-.22-2.474-1.924-3.492-4.729-3.492-2.474 0-4.893.935-4.893 3.932 0 1.87.907 3.051 3.189 3.601l1.87.44c1.402.33 1.869.907 1.869 1.704 0 1.017-.99 1.43-2.86 1.43-2.776 0-3.93-1.457-4.59-3.464l-.907-2.75c-1.155-3.573-2.997-4.893-6.653-4.893C2.144 5.333 0 7.89 0 12.233c0 4.18 2.144 6.434 5.993 6.434 3.106 0 4.591-1.457 4.591-1.457z"/>',
    listenbrainz: '<path d="M10.5 3 4 6.8v10.4l6.5 3.8z" fill="currentColor"/><path d="M13.5 3 20 6.8v10.4L13.5 21z"/>',
    deezer: '<g fill="currentColor" stroke="none"><rect x="2" y="15.5" width="4.4" height="2.6" rx=".6"/><rect x="7.2" y="15.5" width="4.4" height="2.6" rx=".6"/><rect x="12.4" y="15.5" width="4.4" height="2.6" rx=".6"/><rect x="17.6" y="15.5" width="4.4" height="2.6" rx=".6"/><rect x="7.2" y="12" width="4.4" height="2.6" rx=".6"/><rect x="12.4" y="12" width="4.4" height="2.6" rx=".6"/><rect x="17.6" y="12" width="4.4" height="2.6" rx=".6"/><rect x="7.2" y="8.5" width="4.4" height="2.6" rx=".6"/><rect x="17.6" y="8.5" width="4.4" height="2.6" rx=".6"/><rect x="17.6" y="5" width="4.4" height="2.6" rx=".6"/></g>',
};
function laneMark(key) {
    if (key === 'soundcloud') return soundcloudMark('reco-lane__m');
    const el = h('span', { class: 'reco-lane__m', 'aria-hidden': 'true' });
    el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false">${LANE_MARKS[key] || '<path d="M9 18V6l10-2v11"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="15" r="2.5"/>'}</svg>`;
    return el;
}
// A source heads its line: « Titres proches (ListenBrainz) », not mid-sentence.
const capital = (s) => (s ? s.charAt(0).toLocaleUpperCase() + s.slice(1) : s);

// Numbers as his language writes them (2,8 in French, 2.8 in English).
function num(v, opts = {}) {
    const x = Number(v) || 0;
    try { return new Intl.NumberFormat(dateLocale(), { maximumFractionDigits: 2, ...opts }).format(x); } catch { return String(x); }
}
const signed = (v) => num(v, { signDisplay: 'exceptZero' });

// What put the artist of a kindred listener's song near the seed (recommend.js `gate`).
function gateText(gate, seed) {
    const g = Array.isArray(gate) ? gate : [];
    if (g.includes('seed')) return tr('reco.why.gateSeed', { title: seed.title || '' });
    const who = g.map((s) => (s === 'deezerRelated' ? tr('reco.why.deezerRelated') : s === 'original' ? tr('reco.why.gateOriginal') : recoSourceLabel(s)));
    return who.length ? tr('reco.why.gate', { who: who.join(', ') }) : '';
}

// What linked the song to the seed, for one source (its `l`, else what that source does).
function linkText(part, seed) {
    const l = part.l || null;
    const k = l && l.k;
    const title = seed.title || '';
    if (k === 'related') return tr('reco.why.related', { title });
    if (k === 'original') return l.title ? tr('reco.why.viaOriginal', { title: l.title, artist: l.artist || '' }) : tr('reco.why.original', { artist: l.artist || '' });
    if (k === 'radio') return l.exact === undefined ? tr('reco.why.radio', { artist: l.artist || '' }) : tr(l.exact ? 'reco.why.radioExact' : 'reco.why.radioByName', { artist: l.artist || '' });
    if (k === 'near') {
        const who = part.s === 'neighbours' ? tr('reco.why.neighbours') : tr('reco.why.peers', { artist: l.artist || seed.artist || '' });
        const gate = gateText(l.gate, seed);
        return gate ? `${who} · ${gate}` : who;
    }
    // Discogs: the same label (the release's year), the same style.
    if (k === 'label' || k === 'style') {
        const what = k === 'label' ? tr('reco.why.label', { label: l.label || '' }) : tr('reco.why.style', { style: l.style || '' });
        return l.year ? `${what} · ${l.year}` : what;
    }
    if (k === 'like') return tr('reco.why.like', { artist: l.artist || '', of: l.of || '' });
    if (k === 'same') return tr('reco.why.same', { artist: l.artist || '' });
    if (k === 'mix') return tr('reco.why.mix', { title });
    // No link noted: the seed itself was asked.
    if (part.s === 'lastfm') return tr('reco.why.similar', { title });
    if (part.s === 'lbsimilar') return tr('reco.why.sessions', { title });
    return '';
}

/// The lines of « Pourquoi ce titre ? » for a song: `why` its card
/// (recommend.js, book.why), `by` its sources (book.by) for a song suggested
/// before the cards were kept, `track` the song (its artist for the 👍 / 👎).
/// Each line { kind, text, … }: 'seed', 'source' (one per source, the most
/// points first: name, link, rank, points, weight), 'feedback' (the 👍 / 👎
/// on its artist), 'total', 'origin' (his copy or a discovery), 'lane' (a
/// lane chosen), or 'old' alone. [] for none.
export function explainLines(why, by = null, track = null) {
    if (!why || !Array.isArray(why.parts)) {
        const srcs = Array.isArray(by) ? by.filter(Boolean) : [];
        return srcs.length ? [{ kind: 'old', text: tr('reco.why.old', { sources: srcs.map(recoSourceLabel).join(' + ') }) }] : [];
    }
    const seed = why.seed || {};
    const out = [];
    if (seed.title) out.push({ kind: 'seed', text: seed.artist ? tr('reco.why.after', { title: seed.title, artist: seed.artist }) : tr('reco.why.afterTitle', { title: seed.title }) });
    for (const x of why.parts.slice().sort((a, b) => (Number(b.p) || 0) - (Number(a.p) || 0))) {
        const line = {
            kind: 'source', source: x.s, name: capital(recoSourceLabel(x.s)), link: linkText(x, seed),
            rank: x.r && x.n ? tr('reco.why.rank', { r: num(x.r), n: num(x.n) }) : '',
            points: signed(x.p), weight: tr('reco.why.weight', { f: num(x.f) }),
        };
        line.text = [line.name, line.link, line.rank, line.points, line.weight].filter(Boolean).join(' · ');
        out.push(line);
    }
    if (why.fb) {
        // The artist the engine weighed (`fa`: a channel's upload is its song's
        // artist, not the account's), else the first one the song names.
        const artist = why.fa || firstArtist(track) || tr('reco.why.thisArtist');
        const text = tr(why.fb > 0 ? 'reco.why.fbUp' : 'reco.why.fbDown', { artist });
        out.push({ kind: 'feedback', text, points: signed(why.fbp) });
    }
    out.push({ kind: 'total', text: tr('reco.why.total'), points: num(why.score) });
    const name = (why.from && why.from.name) || '';
    out.push({ kind: 'origin', own: !!why.own, text: why.own ? (name ? tr('reco.why.own', { name }) : tr('reco.why.ownPlain')) : (name ? tr('reco.why.found', { name }) : tr('reco.why.foundPlain')) });
    if (why.lane && why.lane !== 'mix') out.push({ kind: 'lane', text: tr('reco.why.lane', { lane: laneLabel(why.lane) }) });
    return out;
}

/// The lines as an action sheet's items (mobile.js openActionSheet): lines
/// to read (`readonly`: no button, the points read out too), nothing to do.
export function whySheetItems(lines) {
    const ICONS = { seed: '↳', feedback: '±', total: 'Σ', origin: '◉', lane: '⇢', old: '✦' };
    return lines.map((x) => (x.kind === 'source'
        ? { icon: '✦', label: x.name, sub: [x.link, x.rank, x.weight].filter(Boolean).join(' · '), trailing: x.points, readonly: true }
        : { icon: ICONS[x.kind] || '·', label: x.text, trailing: x.points || null, readonly: true }));
}

/// The card's content: the lines, then « Voir les scores des sources ».
export function whyCard(lines, { onStats = null } = {}) {
    const row = (x) => {
        if (x.kind === 'seed') return h('div', { class: 'k-why__seed' }, x.text);
        if (x.kind === 'source') {
            return h('div', { class: 'k-why__part', dataset: { source: x.source } },
                h('div', { class: 'k-why__line' }, h('span', { class: 'k-why__src' }, x.name), h('span', { class: 'k-why__pts' }, x.points)),
                h('div', { class: 'k-why__sub' }, [x.link, x.rank, x.weight].filter(Boolean).join(' · ')));
        }
        if (x.kind === 'feedback' || x.kind === 'total') {
            return h('div', { class: 'k-why__line k-why__' + (x.kind === 'total' ? 'total' : 'fb') }, h('span', null, x.text), h('span', { class: 'k-why__pts' }, x.points));
        }
        return h('div', { class: 'k-why__note' }, x.text);
    };
    return h('div', { class: 'k-why__body' },
        h('div', { class: 'k-why__head' }, tr('reco.why.title')),
        lines.map(row),
        onStats ? h('button', { type: 'button', class: 'k-why__stats', onclick: (e) => { e.stopPropagation(); onStats(); } }, tr('reco.why.stats')) : null);
}

// A lane's first songs, over its chip.
function lanePreview(key, items) {
    if (!items || !items.length) return null;
    return h('div', { class: 'k-why__body' },
        h('div', { class: 'k-why__head' }, laneLabel(key)),
        h('ol', { class: 'k-why__list' }, items.map((x) => h('li', null, h('span', null, x.title), x.artist ? h('span', { class: 'k-why__a' }, x.artist) : null))));
}

/// The queue's « Choisir la suite »: one chip per lane offered for the
/// context playing (autoplay.choices()), the one playing lit; a click puts
/// that lane after the song playing (`choose`, autoplay.choose). Null with
/// fewer than two lanes, unless a song's radio still works out its others.
export function laneChips(choices, { choose, resolve = () => null, toast = null } = {}) {
    if (!choices || !Array.isArray(choices.lanes)) return null;
    const many = choices.lanes.length >= 2;
    const small = typeof document !== 'undefined' && !!document.documentElement && !!document.documentElement.classList && document.documentElement.classList.contains('k-sheet');
    if (!many && !choices.pending) return null;
    const chip = (lane) => {
        const on = lane.key === choices.current;
        const el = h('button', {
            type: 'button', class: 'chip reco-lane' + (on ? ' is-on' : ''), 'aria-pressed': String(on), dataset: { lane: lane.key },
            onclick: () => {
                if (on || typeof choose !== 'function') return;
                const n = choose(lane.key);
                if (toast) toast(n ? tr('reco.lanes.chosen', { lane: laneLabel(lane.key), n }) : tr('reco.lanes.none'));
            },
        ...(small ? { 'aria-label': laneLabel(lane.key) } : {}),
        }, ...(small ? [laneMark(lane.key)] : [laneLabel(lane.key), h('span', { class: 'chip__n' }, num(lane.count))]));
        // Its first songs, for the card over it (setupWhyCard).
        el._preview = lane.ids.slice(0, 5).map(resolve).filter(Boolean).map((t) => ({ title: t.title || '', artist: t.artist || '' }));
        return el;
    };
    return h('div', { class: 'reco-lanes', role: 'group', 'aria-label': tr('reco.lanes.title') },
        h('div', { class: 'reco-lanes__title' }, tr('reco.lanes.title') + (small && choices.current ? ' · ' + laneLabel(choices.current) : '')),
        many ? h('div', { class: 'chips reco-lanes__chips' }, choices.lanes.map(chip)) : null,
        choices.pending ? h('p', { class: 'muted reco-lanes__wait' }, tr('reco.lanes.pending')) : null);
}

/// The card on a computer: over any [data-why-id] (the bar's pill, the
/// queue's tags) after a quarter of a second of hover, or at once on its
/// keyboard focus; over a lane's chip ([data-lane]) its first songs. One
/// element, role=tooltip, kept in the screen (over a badge low on it: the
/// bar). Escape, a scroll or the badge gone closes it. A click (or Enter)
/// on a badge opens the explanation as a sheet (`open(id)`), which a touch
/// screen reaches by the « … » menus instead.
export function setupWhyCard({ why, by = () => null, track = () => null, open = null, stats = null } = {}) {
    if (typeof document === 'undefined' || typeof why !== 'function') return () => {};
    const ID = 'k-why';
    const mouse = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover)').matches;
    let card = null;
    let anchor = null;
    let showTimer = 0;
    let hideTimer = 0;
    let watch = 0;
    let shown = '';        // what the card says: the badge's song, or the chip's lane
    let quiet = null;      // the badge a sheet was opened from: the focus it gets back opens no card

    function el() {
        if (card && card.isConnected) return card;
        card = h('div', { class: 'k-why', id: ID, role: 'tooltip', hidden: true });
        // The pointer may go over the card (its link): it stays.
        card.addEventListener('pointerenter', () => clearTimeout(hideTimer));
        card.addEventListener('pointerleave', () => later());
        document.body.append(card);
        return card;
    }
    const badgeOf = (node) => (node && typeof node.closest === 'function' ? node.closest('[data-why-id], [data-lane]') : null);
    const keyOf = (a) => (a.dataset.whyId ? 'id:' + a.dataset.whyId : 'lane:' + (a.dataset.lane || ''));
    function content(a) {
        if (a.dataset.whyId) {
            const id = a.dataset.whyId;
            const lines = explainLines(why(id), by(id), track(id));
            return lines.length ? whyCard(lines, { onStats: stats ? () => { hide(); stats(); } : null }) : null;
        }
        return lanePreview(a.dataset.lane, a._preview);
    }
    function place(c, a) {
        const r = a.getBoundingClientRect();
        const vw = window.innerWidth || 1024;
        const vh = window.innerHeight || 768;
        c.style.left = '0px';
        c.style.top = '0px';
        const w = c.offsetWidth || 320;
        const ht = c.offsetHeight || 200;
        // Over a badge low on the screen (the bar is at the bottom), else under it.
        const above = r.top > vh / 2;
        const top = above ? r.top - ht - 8 : r.bottom + 8;
        c.style.left = `${Math.round(Math.max(8, Math.min(r.left, vw - w - 8)))}px`;
        c.style.top = `${Math.round(Math.max(8, Math.min(top, vh - ht - 8)))}px`;
        c.classList.toggle('is-above', above);
    }
    function show(a) {
        clearTimeout(showTimer);
        clearTimeout(hideTimer);
        const body = content(a);
        if (!body) return;
        const c = el();
        if (anchor && anchor !== a) anchor.removeAttribute('aria-describedby');
        anchor = a;
        shown = keyOf(a);
        c.replaceChildren(body);
        c.hidden = false;
        a.setAttribute('aria-describedby', ID);
        place(c, a);
        clearInterval(watch);
        // The page drew again under it (the queue follows the player), or the
        // badge now says another song (the bar's pill, the next song) or
        // none: it goes.
        watch = setInterval(() => { if (!anchor || !anchor.isConnected || anchor.hidden || keyOf(anchor) !== shown) hide(); }, 400);
    }
    function hide() {
        clearTimeout(showTimer);
        clearTimeout(hideTimer);
        clearInterval(watch);
        if (anchor) anchor.removeAttribute('aria-describedby');
        anchor = null;
        if (card) card.hidden = true;
    }
    function later() {
        clearTimeout(hideTimer);
        hideTimer = setTimeout(hide, 180);
    }

    const onOver = (e) => {
        if (e.pointerType === 'touch' || !mouse()) return;
        const a = badgeOf(e.target);
        if (!a) return;
        if (a === anchor) { clearTimeout(hideTimer); return; }
        clearTimeout(showTimer);
        showTimer = setTimeout(() => { if (a.isConnected) show(a); }, 250);
    };
    const onOut = (e) => {
        const a = badgeOf(e.target);
        if (!a) return;
        const to = e.relatedTarget;
        // Still in the badge (its own text), or on the way to the card.
        if (to && (a.contains(to) || (card && card.contains(to)))) return;
        clearTimeout(showTimer);
        if (a === anchor) later();
    };
    // The keyboard's focus only (a click focuses the pill too, then opens the sheet).
    const visible = (a) => { try { return a.matches(':focus-visible'); } catch { return true; } };
    // The focus a sheet gives back when it closes (Escape: the browser says
    // :focus-visible) is no keyboard's: no card, unless Tab came in between.
    const onFocus = (e) => {
        const a = badgeOf(e.target);
        if (a && a === quiet) { quiet = null; return; }
        if (a && a === e.target && visible(a)) show(a);
    };
    const onBlur = (e) => {
        const a = badgeOf(e.target);
        if (a && a === anchor && !(card && e.relatedTarget && card.contains(e.relatedTarget))) hide();
    };
    const openFor = (a) => { hide(); quiet = a; open(a.dataset.whyId); };
    const onKey = (e) => {
        if (e.key === 'Tab') quiet = null;
        if (e.key === 'Escape' && anchor) { e.preventDefault(); e.stopPropagation(); hide(); return; }
        if ((e.key === 'Enter' || e.key === ' ') && open) {
            const a = badgeOf(e.target);
            if (a && a === e.target && a.dataset.whyId) { e.preventDefault(); e.stopPropagation(); openFor(a); }
        }
    };
    // Before the row's own click (it would play the song): the capture phase.
    const onClick = (e) => {
        if (!open || !mouse()) return;
        const a = badgeOf(e.target);
        if (!a || !a.dataset.whyId) return;
        e.preventDefault();
        e.stopPropagation();
        openFor(a);
    };
    // What holds the badge scrolled (the page, the queue), not a panel elsewhere (the lyrics).
    const onScroll = (e) => { const box = e.target && e.target.nodeType === 9 ? e.target.documentElement : e.target; if (anchor && (!box || typeof box.contains !== 'function' || box.contains(anchor))) hide(); };
    document.addEventListener('pointerover', onOver);
    document.addEventListener('pointerout', onOut);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onBlur);
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onClick, true);
    document.addEventListener('scroll', onScroll, true);
    return () => {
        hide();
        document.removeEventListener('pointerover', onOver);
        document.removeEventListener('pointerout', onOut);
        document.removeEventListener('focusin', onFocus);
        document.removeEventListener('focusout', onBlur);
        document.removeEventListener('keydown', onKey);
        document.removeEventListener('click', onClick, true);
        document.removeEventListener('scroll', onScroll, true);
        if (card) card.remove();
        card = null;
    };
}
