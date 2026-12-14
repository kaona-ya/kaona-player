// Découvrir (v2): the day's seeds (discover-seeds.js: three songs he played
// or loved lately, or one to rediscover), and for the one chosen what each
// source names after it — the crossed mix first, then SoundCloud, Last.fm,
// ListenBrainz, Deezer, kindred listeners, the neighbours — as one list
// that plays through, the seed first, the sources mixed rank by rank, each
// row's source a small mark on its right (Lucas, 18 Nov.). Names he has nowhere are ghosts (library.namedTrack) that play
// once clicked, within the day's caps (discover-play.js); his own copies come
// last, or not at all (« Inconnus seulement »). Each seed's page is built
// once a day and kept (discover-cache.js): a chip, another seed or another
// visit asks the sources nothing more. What was shown is noted
// (discover-shown.js) so the next days bring other names. « Plus comme ça »
// adds the song to the playlist « Trouvailles », « moins comme ça » sets it
// aside (feedback.js, the same on every device of the account). A card
// without a cover asks Deezer's (library.findPublicCover) once it is seen.
// The neighbours (ListenBrainz, Last.fm friends: discover.js) are below,
// each one a chip that shows the songs he plays and Lucas has not heard,
// in another order each day (or at « Mélanger »), the artists he likes first.

import { h, art, hash, thumb, fadeInLate } from './dom.js';
import { artistPhoto } from './artist-photos.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { soundcloudMark } from './attribution.js';
import { trackSheet } from './mobile.js';
import { laneLabel } from './reco-why.js';
import { recoSourceLabel, LANE_ORDER } from './recommend.js';
import { dayOf } from './discover-sample.js';
import { entryOfWave, listOfEntry } from './discover-entry.js';
import { nameKey } from './discover-shown.js';
import { soundcloudUsage, SOUNDCLOUD_BUDGET } from '../sources/soundcloud.js';

const NAMES = 50; // names asked per lane, before the deep sample (discover-entry.js)
const LANES = LANE_ORDER.filter((k) => k !== 'radio');
const FINDS_KEY = 'discover:finds'; // the id of the playlist « Trouvailles »
const NEIGHBOUR_CARDS = 24;
const COVER_LOOKUPS = 4; // Deezer's covers asked at once (its quota: 50 calls per 5 s)
const STATE_CLS = { own: 'own', sc: 'sc', ready: 'ready', search: 'search', limit: 'limit', missing: 'missing', offline: 'off' };
const ROW_PX = 96; // a row's cover, asked at twice the size it is shown
// The list's source marks: SoundCloud's own, Deezer's bars, a monogram for
// Last.fm and ListenBrainz, people for the listeners, a spark for the mix.
const DEEZER_BARS = '<svg viewBox="0 0 20 14" aria-hidden="true" focusable="false"><g fill="currentColor">'
    + '<rect x="0" y="11" width="3" height="3" rx=".5"/><rect x="4.25" y="8.5" width="3" height="5.5" rx=".5"/>'
    + '<rect x="8.5" y="6" width="3" height="8" rx=".5"/><rect x="12.75" y="3" width="3" height="11" rx=".5"/>'
    + '<rect x="17" y="0" width="3" height="14" rx=".5"/></g></svg>';
const MONOGRAMS = { lastfm: 'fm', listenbrainz: 'LB' };
function laneMark(k) {
    const cls = 'd2-row__glyph';
    if (k === 'soundcloud') return soundcloudMark(cls);
    if (k === 'deezer') { const s = h('span', { class: cls, 'aria-hidden': 'true' }); s.innerHTML = DEEZER_BARS; return s; }
    if (MONOGRAMS[k]) return h('span', { class: cls + ' d2-row__glyph--txt', 'aria-hidden': 'true' }, MONOGRAMS[k]);
    return icon(k === 'peers' || k === 'neighbours' ? 'together' : 'sparkle', { size: 14, cls: cls + ' d2-row__glyph--icon' });
}

export async function viewDiscoverPage(ctx, query = new URLSearchParams()) {
    const { db, library, player, go, toast, recommender, feedback, discoverKit } = ctx;
    const { named, seeds, cache, shown } = discoverKit;
    const day = dayOf(Date.now());
    const pageEl = h('div', { class: 'page page--discover2' });
    const head = h('div', { class: 'page__head' }, h('h1', { class: 'page__title' }, t('common.discover')));
    const seedBox = h('div', { class: 'd2-seed' });
    const chips = h('div', { class: 'chips d2-chips', role: 'group' });
    const body = h('div', { class: 'd2-body' });
    const neighboursBox = h('div', { class: 'd2-neighbours' });
    const foot = h('p', { class: 'muted d2-foot' });
    pageEl.append(head, seedBox, chips, body, neighboursBox, foot);

    let onlyNew = !!(await db.settings.get('discover:onlyNew', false));
    let lane = query.get('lane') || 'all';
    let list = [];
    try { list = await seeds.today(); } catch { list = []; }
    // « Découvrir à partir de ce titre » (a song's menu): it becomes a seed of the day.
    const askSeed = query.get('seed');
    if (askSeed) {
        const tr = library.getTrackSync(askSeed) || (player && player.getTrack(askSeed));
        const s = tr ? await seeds.choose(tr).catch(() => null) : null;
        if (s) list = await seeds.today().catch(() => list);
        if (s) query.set('s', s.key);
    }
    let current = list.find((s) => s.key === query.get('s')) || list[0] || null;
    let entry = null;

    const setQuery = () => {
        const q = new URLSearchParams();
        if (current) q.set('s', current.key);
        if (lane !== 'all') q.set('lane', lane);
        history.replaceState(null, '', '#/discover' + (q.toString() ? '?' + q : ''));
    };
    const trackOf = (id) => library.getTrackSync(id) || (player && player.getTrack(id)) || null;
    const ctxKey = (k) => `discover:${current ? current.key : ''}:${k}`.slice(0, 200);
    const visible = (ids) => ids.filter((id) => trackOf(id) && !(onlyNew && entry && entry.names[id] && entry.names[id].own) && !(feedback && feedback.disliked(id)));

    // ----- the seed ------------------------------------------------------------
    // A label without the sign it starts with (« ↻ Autre graine »): the sign is drawn.
    const bare = (s) => String(s || '').replace(/^[^\p{L}\p{N}]+/u, '').trim();
    // « À partir du titre en cours »: the bars of an audio spectrum, moving while a song plays (theme.css).
    const spectrum = () => {
        const s = h('span', { class: 'icon d2-spectrum', 'aria-hidden': 'true' });
        s.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 10v4"/><path d="M8 6v12"/><path d="M12 9v6"/><path d="M16 4v16"/><path d="M20 10v4"/></svg>';
        if (player && player.state().playing) s.classList.add('is-live');
        return s;
    };
    function paintSeed() {
        seedBox.replaceChildren();
        if (!current) {
            seedBox.append(h('p', { class: 'muted' }, t('discover2.noSeed')));
            return;
        }
        const because = current.pool === 'recent' ? t('discover2.because.recent') : current.pool === 'liked' ? t('discover2.because.liked') : current.pool === 'chosen' ? t('discover2.because.chosen') : t('discover2.because.rotating');
        const seedArt = art(thumb(current.cover || (trackOf(current.id) || {}).cover || '', 140), { cls: 'd2-seed__art', alt: '', eager: true });
        // No cover kept for the seed: Deezer's, as for the cards.
        if (seedArt.tagName !== 'IMG' && typeof library.findPublicCover === 'function') {
            const want = current;
            Promise.resolve(library.findPublicCover({ title: want.title, artist: want.artist })).then((url) => {
                if (url && want === current && seedArt.parentNode) seedArt.replaceWith(art(thumb(url, 140), { cls: 'd2-seed__art', alt: '', eager: true }));
            }).catch(() => {});
        }
        seedBox.append(
            seedArt,
            h('div', { class: 'd2-seed__txt' },
                h('div', { class: 'd2-seed__kind' }, because),
                h('div', { class: 'd2-seed__title' }, current.title),
                h('div', { class: 'd2-seed__sub' }, current.artist),
                // One line (Lucas, 22 Nov.): « Autre graine » a drawn ↻ and « À partir du titre en cours » a spectrum,
                // their words beside them on a computer, on a phone only in their title (theme.css, mobile.css).
                h('div', { class: 'd2-seed__acts' },
                    h('button', { class: 'btn btn--primary', onclick: () => playList() }, icon('play', { size: 14 }), ' ' + t('discover2.play')),
                    h('button', { class: 'btn d2-seed__ico', title: bare(t('discover2.another')), 'aria-label': bare(t('discover2.another')), onclick: async () => {
                        const s = await seeds.another(current.key).catch(() => null);
                        if (!s) { toast(t('discover2.noMoreSeeds')); return; }
                        list = await seeds.today().catch(() => list);
                        current = s; lane = 'all'; setQuery(); build();
                    } }, icon('refresh', { size: 16 }), h('span', { class: 'd2-seed__lbl' }, bare(t('discover2.another')))),
                    player && player.state().track ? h('button', { class: 'btn d2-seed__ico', title: bare(t('discover2.fromPlaying')), 'aria-label': bare(t('discover2.fromPlaying')), onclick: async () => {
                        const tr = trackOf(player.state().track) || player.state().trackData;
                        const s = tr ? await seeds.choose(tr).catch(() => null) : null;
                        if (!s) { toast(t('discover2.noMoreSeeds')); return; }
                        list = await seeds.today().catch(() => list);
                        current = s; lane = 'all'; setQuery(); build();
                    } }, spectrum(), h('span', { class: 'd2-seed__lbl' }, bare(t('discover2.fromPlaying')))) : null)),
            h('div', { class: 'd2-seeds' }, list.map((s) => h('button', {
                class: 'chip d2-seeds__one' + (s.key === current.key ? ' is-on' : ''), title: `${s.title} · ${s.artist}`,
                onclick: () => { if (s.key === current.key) return; current = s; lane = 'all'; setQuery(); build(); },
            }, s.title)), h('button', { class: 'chip d2-seeds__pick', 'aria-expanded': 'false', onclick: (e) => togglePicker(e.currentTarget) }, '+ ' + t('discover2.pick'))),
            picker);
    }

    // « + Choisir »: a seed by search — a song of his library, or « Artiste - Titre » typed.
    const picker = h('div', { class: 'd2-pick', hidden: true });
    let pickJob = 0;
    async function useSeed(tr) {
        const s = await seeds.choose(tr).catch(() => null);
        if (!s) { toast(t('discover2.noMoreSeeds')); return; }
        list = await seeds.today().catch(() => list);
        current = s; lane = 'all'; picker.hidden = true; setQuery(); build();
    }
    function togglePicker(btn) {
        picker.hidden = !picker.hidden;
        if (btn) btn.setAttribute('aria-expanded', picker.hidden ? 'false' : 'true');
        if (picker.hidden) return;
        const results = h('div', { class: 'd2-pick__list', role: 'listbox' });
        const input = h('input', { class: 'd2-pick__input', type: 'search', placeholder: t('discover2.pickHint'), 'aria-label': t('discover2.pick'), autocomplete: 'off' });
        const typed = (q) => { const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(q.trim()); return m ? { artist: m[1].trim(), title: m[2].trim() } : null; };
        const paint = async () => {
            const q = input.value.trim();
            const job = ++pickJob;
            if (q.length < 2) { results.replaceChildren(); return; }
            const r = await library.search(q, { localOnly: true }).catch(() => ({ tracks: [] }));
            if (job !== pickJob) return;
            const seen = new Set();
            const rows = [];
            for (const tr of (r.tracks || [])) {
                const k = `${tr.artist}|${tr.title}`.toLowerCase();
                if (!tr.title || !tr.artist || seen.has(k)) continue;
                seen.add(k);
                rows.push(h('button', { type: 'button', class: 'd2-pick__one', role: 'option', onclick: () => useSeed(tr) },
                    art(thumb(tr.cover || '', 40), { cls: 'd2-pick__art', alt: '' }), h('span', { class: 'd2-pick__t' }, tr.title), h('span', { class: 'd2-pick__a' }, tr.artist)));
                if (rows.length >= 8) break;
            }
            const own = typed(q);
            if (own) rows.unshift(h('button', { type: 'button', class: 'd2-pick__one d2-pick__one--typed', role: 'option', onclick: () => useSeed(own) },
                h('span', { class: 'd2-pick__t' }, t('discover2.pickTyped', { title: own.title, artist: own.artist }))));
            results.replaceChildren(...(rows.length ? rows : [h('p', { class: 'muted d2-pick__none' }, t('discover2.pickNone'))]));
        };
        let timer = 0;
        input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(paint, 180); });
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') { picker.hidden = true; if (btn) btn.setAttribute('aria-expanded', 'false'); }
            if (e.key === 'Enter') { const first = results.querySelector('.d2-pick__one'); if (first) first.click(); }
        });
        picker.replaceChildren(input, results);
        setTimeout(() => input.focus(), 0);
    }

    // ----- the chips -----------------------------------------------------------
    function paintChips() {
        const has = (k) => entry && visible(entry.lanes[k] || []).length;
        const chip = (k, label) => h('button', {
            class: 'chip' + (lane === k ? ' is-on' : ''), 'aria-pressed': lane === k ? 'true' : 'false',
            onclick: () => { lane = k; setQuery(); paintChips(); paintBody(); },
        }, label);
        chips.replaceChildren(chip('all', t('common.all')), ...LANES.filter((k) => k !== 'mix' && has(k)).map((k) => chip(k, laneLabel(k))),
            h('button', {
                class: 'chip d2-chips__new' + (onlyNew ? ' is-on' : ''), 'aria-pressed': onlyNew ? 'true' : 'false',
                onclick: async () => { onlyNew = !onlyNew; await db.settings.set('discover:onlyNew', onlyNew).catch(() => {}); paintChips(); paintBody(); },
            }, t('discover2.onlyNew')));
    }

    // ----- playing ---------------------------------------------------------------
    // The list plays through from a row (« Lire »: from the seed): its ghosts
    // may search (armed), within the caps; the player's look-ahead
    // (discover-play.js prepare) takes it from there. By id, not by place: a
    // row set aside (« moins comme ça ») has left the list.
    async function playList(fromId = '') {
        if (!player || !entry || !current) return;
        const rows = rowsNow();
        const ids = rows.map((r) => r.id);
        if (!ids.length) return;
        const start = Math.max(0, fromId ? ids.indexOf(fromId) : 0);
        const first = await named.attempt(ids[start]).catch(() => ({ why: 'later' }));
        if (first.why === 'offline') { toast(t('discover2.offline')); return; }
        if (first.why === 'limit') toast(t('discover2.limitToast'));
        const playable = named.forPlay ? named.forPlay(ids) : ids;
        // Found nowhere: the list plays on from the next song that may play.
        let at = playable.indexOf(ids[start]);
        if (at < 0) {
            const next = ids.slice(start + 1).find((id) => playable.includes(id));
            if (first.why === 'missing') { toast(next ? t('discover2.missingNext') : t('discover2.missing')); paintBody(); }
            if (!next) return;
            at = playable.indexOf(next);
        }
        player.playTracks(playable, at, ctxKey(lane === 'all' ? 'list' : lane), `${t('common.discover')} · ${current.title}${lane === 'all' ? '' : ' · ' + laneLabel(lane)}`);
        if (!rows[start].seed) shown.played([entry.names[ids[start]] ? entry.names[ids[start]].key : ids[start]]).catch(() => {});
    }

    // « Plus comme ça »: kept in « Trouvailles » (made at the first one) and weighed; « moins »: set aside.
    async function findsPlaylist() {
        const id = await db.settings.get(FINDS_KEY, '').catch(() => '');
        if (id && (library.playlists || []).some((p) => p.id === id)) return id;
        const p = await library.createPlaylist(t('discover2.finds'));
        await db.settings.set(FINDS_KEY, p.id).catch(() => {});
        return p.id;
    }
    async function rate(id, value, card) {
        const tr = trackOf(id);
        const now = await feedback.set(id, value, tr);
        if (now === 'up') {
            try { await library.addToPlaylist(await findsPlaylist(), [id]); toast(t('discover2.liked')); } catch (e) { toast(e.message || String(e)); }
        }
        if (now === 'down') {
            toast(t('discover2.disliked'));
            if (card) card.remove();
            cache.removeCard(id).catch(() => {});
        }
        if (card) for (const b of card.querySelectorAll('[data-rate]')) { b.classList.toggle('is-on', b.dataset.rate === now); b.setAttribute('aria-pressed', b.dataset.rate === now ? 'true' : 'false'); }
        return now;
    }
    const rateBox = (id, el, after = null) => (feedback ? h('div', { class: 'd2-card__rate' }, ...['up', 'down'].map((v) => h('button', {
        type: 'button', class: 'reco-rate__btn' + (feedback.of(id) === v ? ' is-on' : ''), dataset: { rate: v },
        title: t(v === 'up' ? 'reco.rate.up' : 'reco.rate.down'), 'aria-label': t(v === 'up' ? 'reco.rate.up' : 'reco.rate.down'), 'aria-pressed': feedback.of(id) === v ? 'true' : 'false',
        onclick: async (e) => { e.stopPropagation(); const now = await rate(id, v, el()); if (after) after(now); },
    }, icon(v === 'up' ? 'more' : 'less', { size: 15 })))) : null);

    // ----- covers ------------------------------------------------------------------
    // A name without a cover: Deezer's (then Apple's), three at a time, every
    // card of the page in its order, the ones on screen first; kept by the
    // library (and on the ghost), so a page built today shows them at once
    // the next time. (Asked only on screen, two at a time, with Deezer's
    // misses waiting 3 s each for Apple, a rail's covers used to crawl in
    // behind the finger on the phone.)
    const coverWait = [];
    let coverBusy = 0;
    let pumpTimer = 0;
    const pumpSoon = () => { if (!pumpTimer) pumpTimer = setTimeout(() => { pumpTimer = 0; pumpCovers(); }, 50); };
    function pumpCovers() {
        while (coverBusy < COVER_LOOKUPS && coverWait.length) {
            const box = coverWait.shift();
            const tr = box.__want;
            if (!box.isConnected || !tr) continue;
            coverBusy++;
            Promise.resolve(library.findPublicCover(tr)).then((url) => {
                // No cover anywhere (Lucas, 4 Nov.: a letter stayed): the artist's photo.
                if (!url) { const was = box.querySelector('.d2-card__initial'); if (was && tr.artist) { const ph = h('span', { class: 'd2-card__img d2-card__initial' }, was.textContent); was.replaceWith(ph); artistPhoto(ph, tr.artist, '', { title: tr.title, album: tr.album }); } return; }
                if (library.namedTrack && String(tr.id || '').startsWith('named:')) library.namedTrack({ title: tr.title, artist: tr.artist, cover: url });
                const was = box.querySelector('.d2-card__initial');
                if (was) was.replaceWith(cardArt(url, { eager: true }));
                box.className = 'd2-card__art';
            }).catch(() => {}).finally(() => { coverBusy--; pumpCovers(); });
        }
    }
    // A card that comes on screen goes to the front of the line.
    const seen = typeof IntersectionObserver === 'function' ? new IntersectionObserver((list) => {
        for (const e of list) if (e.isIntersecting) {
            seen.unobserve(e.target);
            const i = coverWait.indexOf(e.target);
            if (i > 0) coverWait.unshift(...coverWait.splice(i, 1));
        }
        pumpCovers();
    }, { rootMargin: '0px 480px 240px 0px' }) : null;
    function wantCover(box, tr) {
        if (!tr || tr.cover || !tr.title || typeof library.findPublicCover !== 'function') return box;
        box.__want = { id: tr.id, title: tr.title, artist: tr.artist, album: tr.album || '' };
        coverWait.push(box);
        if (seen) seen.observe(box);
        pumpSoon();
        return box;
    }

    // A card's cover at the size it is shown (Lucas, 5 nov.: Discover's covers
    // came whole, 500 to 1000 px, slow, some broken). One that fails tries the
    // full address, then the letter, and the cover lookup above (or the artist's photo).
    const CARD_PX = 180;
    function cardArt(url, { eager = false, box = null, tr = null, px = CARD_PX } = {}) {
        const small = thumb(url, px);
        const img = h('img', { class: 'd2-card__img', src: small, alt: '', loading: eager ? 'eager' : 'lazy', decoding: 'async', fetchpriority: eager ? 'high' : 'auto' });
        fadeInLate(img);
        img.addEventListener('error', () => {
            if (img.src !== url && small !== url && !img.dataset.full) { img.dataset.full = '1'; img.src = url; return; }
            const host = img.closest('.d2-card__art');
            const letter = h('span', { class: 'd2-card__initial' }, initial(tr && tr.artist));
            img.replaceWith(letter);
            if (host && tr && tr.title) { host.classList.add('d2-card__art--mix'); wantCover(host, { ...tr, cover: '' }); }
        });
        return img;
    }

    // ----- cards and rows --------------------------------------------------------
    const initial = (s) => String(s || '?').trim().charAt(0).toUpperCase();
    // A name's cover: its own, else the one of the song known to stand for it (SoundCloud's match).
    const withCover = (tr) => {
        if (!tr || tr.cover || !named.standIn) return tr;
        const alt = named.standIn(tr.id);
        return alt && alt.cover ? { ...tr, cover: alt.cover } : tr;
    };
    // A song's key, the seeds' and the engine's (discover-shown.js nameKey):
    // a song several sources propose shows once (Lucas, 17 Nov.).
    const songKey = (id) => {
        const n = entry.names && entry.names[id];
        if (n && n.key) return n.key;
        const tr = trackOf(id);
        return tr ? nameKey(tr.artist, tr.title) : id;
    };
    // The seed's song: his copy, else its ghost (a seed typed, or from Last.fm).
    function seedId() {
        if (!current) return '';
        if (current.id && trackOf(current.id)) return current.id;
        const g = library.namedTrack ? library.namedTrack({ title: current.title, artist: current.artist, cover: current.cover || '' }) : null;
        return g ? g.id : '';
    }
    /// The list shown and played: the seed, then the sources' songs mixed
    /// rank by rank (discover-entry.js listOfEntry), or one source's (a chip).
    function rowsNow() {
        if (!entry) return [];
        const sid = seedId();
        const rows = listOfEntry(entry, {
            lanes: lane === 'all' ? LANES : [lane], keyOf: songKey,
            keep: (id) => id !== sid && visible([id]).length > 0, skip: current ? [current.key] : [],
        });
        return sid ? [{ id: sid, lane: '', seed: true }, ...rows] : rows;
    }
    function row({ id, lane: k, seed }, i) {
        const tr = withCover(trackOf(id));
        const n = entry.names[id] || {};
        const st = named.state ? named.state(id) : 'ready';
        const w = entry.why[id];
        const from = w && w.parts && w.parts.length ? w.parts.map((p) => recoSourceLabel(p.s)).join(' + ') : laneLabel(k);
        const title = (tr && tr.title) || n.title || (seed ? current.title : '');
        const artist = (tr && tr.artist) || n.artist || (seed ? current.artist : '');
        const el = h('div', {
            class: 'd2-row' + (seed ? ' d2-row--seed' : ''), role: 'button', tabindex: '0', dataset: { trackId: id },
            onclick: (e) => { if (e.target.closest('[data-rate], [data-why-id]')) return; playList(id); },
            onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); playList(id); } },
            // A right click with a mouse: the small menu at the pointer, not the sheet from the bottom (Lucas, 17 Nov.).
            oncontextmenu: (e) => { e.preventDefault(); if (tr) trackSheet(tr, window.matchMedia('(hover: hover)').matches ? { at: { x: e.clientX, y: e.clientY } } : {}); },
        },
            wantCover(h('div', { class: 'd2-card__art' + (tr && tr.cover ? '' : ' d2-card__art--' + (k || 'mix')) },
                tr && tr.cover ? cardArt(tr.cover, { eager: i < 12, tr, px: ROW_PX }) : h('span', { class: 'd2-card__initial' }, initial(artist)),
                h('span', { class: 'd2-card__play', 'aria-hidden': 'true' }, icon('play', { size: 12 }))), tr),
            h('div', { class: 'd2-row__txt' },
                h('div', { class: 'd2-row__title' }, title),
                h('div', { class: 'd2-row__sub' }, artist)),
            st !== 'ready' ? h('span', { class: 'd2-row__state d2-row__state--' + (STATE_CLS[st] || 'ready') }, t('discover2.state.' + st)) : null,
            seed ? null : rateBox(id, () => el),
            // The source, small on the right; « Pourquoi ce titre ? » over it (app.js setupWhyCard).
            seed ? h('span', { class: 'd2-row__seed' }, t('discover2.seedTag'))
                : h('button', { type: 'button', class: 'd2-row__src', dataset: { whyId: id }, title: from, 'aria-label': from }, laneMark(k)));
        return el;
    }
    function paintBody() {
        body.replaceChildren();
        if (!entry) return;
        const rows = rowsNow();
        const songs = rows.filter((r) => !r.seed).length;
        body.append(songs
            ? h('section', { class: 'd2-list' },
                h('div', { class: 'd2-rail__head' },
                    h('h2', { class: 'section__title' }, lane === 'all' ? t('discover2.list') : laneLabel(lane), h('span', { class: 'd2-rail__n' }, ' ' + songs))),
                h('div', { class: 'd2-list__rows' }, rows.map((r, i) => row(r, i))))
            : h('p', { class: 'muted' }, t('discover2.empty')));
        paintFoot();
    }
    function paintFoot() {
        const sp = named.spent ? named.spent() : null;
        const u = soundcloudUsage();
        foot.textContent = t('discover2.spent', { sc: u.search, scMax: SOUNDCLOUD_BUDGET.search, yt: sp ? sp.youtube : 0, ytMax: sp && sp.caps ? sp.caps.youtube : 10, shown: shown.size || 0 });
    }

    // ----- building a seed's page --------------------------------------------------
    let building = 0;
    async function build() {
        const job = ++building;
        paintSeed();
        entry = null;
        chips.replaceChildren();
        if (!current) { body.replaceChildren(); paintFoot(); return; }
        body.replaceChildren(h('p', { class: 'muted d2-wait' }, t('discover2.building', { title: current.title })));
        const show = async (e) => {
            entry = e;
            // Their cards, for « Pourquoi ce titre ? » (app.js whyOf).
            if (discoverKit.whys) { discoverKit.whys.clear(); for (const [id, w] of Object.entries(entry.why || {})) discoverKit.whys.set(id, w); }
            // SoundCloud's kept matches read first (no request): the cards' state and covers.
            if (named.warm) await named.warm(Object.values(entry.lanes).flat()).catch(() => {});
            if (job !== building) return;
            paintChips();
            paintBody();
        };
        let e = await cache.entry(current.key).catch(() => null);
        const redo = e ? await cache.redo(current.key).catch(() => null) : null;
        // The page kept today shows at once; its one rebuild (a source that
        // was late this morning) goes on behind it and replaces it when done.
        if (e && redo) await show(e);
        if (job !== building) return;
        if (!e || redo) {
            const mode = redo || (await seeds.useSeed(current.key).catch(() => null)) || 'kept';
            const seedTrack = trackOf(current.id) || { id: current.id || '', title: current.title, artist: current.artist, cover: current.cover || '' };
            try {
                const wave = await recommender.choices([seedTrack], { names: NAMES, soundcloud: mode });
                const view = await shown.view(day).catch(() => null);
                const fresh = entryOfWave({ library, seed: current, wave, shownView: view, day });
                if (e && redo) fresh.redone = true;
                e = fresh;
                await cache.put(e, {}).catch(() => {});
                // What this page shows, noted once (the next days bring other names).
                const keys = [...new Set(Object.values(e.lanes).flat().map((id) => (e.names[id] || {}).key).filter(Boolean))];
                shown.mark(keys, day).catch(() => {});
            } catch (er) {
                if (job !== building) return;
                if (!entry) body.replaceChildren(h('p', { class: 'muted' }, t('discover2.failed')));
                return;
            }
        }
        if (job !== building) return;
        await show(e);
    }

    // ----- the neighbours ---------------------------------------------------------
    // Découvrir's ListenBrainz neighbours and Last.fm friends (discover.js keeps
    // them, `discover:cache`): each one a chip; touched, the songs he plays a lot
    // and Lucas has not heard, as cards that play (ghosts), no request. Their
    // order changes each day (« Mélanger »: at once), the artists he voted up
    // first, what he set aside left out.
    let mixKey = day;
    async function paintNeighbours() {
        const data = await db.settings.get('discover:cache', null).catch(() => null);
        neighboursBox.replaceChildren();
        if (!data || !Array.isArray(data.neighbours) || !data.neighbours.length) {
            neighboursBox.append(h('h2', { class: 'section__title' }, t('discover.neighboursTitle')),
                h('p', { class: 'muted' }, t('discover2.noNeighbours')),
                h('button', { class: 'btn', onclick: () => go('/discover?v=1') }, t('discover2.neighboursSetup')));
            return;
        }
        let who = '';
        const rowBox = h('div', { class: 'd2-rail__row' });
        // His songs, by the neighbour's name or the label shown for him.
        const songsOf = (nb) => (data.songs || []).filter((s) => !nb || (s.by || []).some((b) => b === nb.user_name || b === nb.label));
        const ghostOf = (s) => (library.namedTrack ? library.namedTrack({ title: s.title, artist: s.artist, cover: s.cover || '' }) : null);
        const paintSongs = () => {
            const nb = data.neighbours.find((x) => x.user_name === who) || null;
            const ids = [];
            for (const s of songsOf(nb)) {
                const g = ghostOf(s);
                if (g && !ids.includes(g.id) && !(feedback && feedback.disliked(g.id))) ids.push(g.id);
            }
            // The artists he likes first, then the day's order (another at « Mélanger »).
            const score = (id) => (feedback ? Math.sign(feedback.artistScore((trackOf(id) || {}).artist || '')) : 0);
            const order = new Map(ids.map((id) => [id, hash(mixKey + '|' + id)]));
            ids.sort((a, b) => score(b) - score(a) || (order.get(a) < order.get(b) ? -1 : 1));
            const shown = ids.slice(0, NEIGHBOUR_CARDS);
            rowBox.replaceChildren(...shown.map((id) => {
                const n = withCover(trackOf(id)) || {};
                let el = null;
                el = h('div', { class: 'd2-card d2-card--n', role: 'button', tabindex: '0', dataset: { trackId: id }, onclick: async (e) => {
                    if (e.target.closest('[data-rate]') || !player) return;
                    const r = await named.attempt(id).catch(() => ({ why: 'later' }));
                    if (r.why === 'limit') toast(t('discover2.limitToast'));
                    if (r.why === 'missing') { toast(t('discover2.missing')); return; }
                    const play = named.forPlay ? named.forPlay(shown) : shown;
                    player.playTracks(play, Math.max(0, play.indexOf(id)), `discover:n:${who || 'all'}`.slice(0, 200), `${t('common.discover')} · ${who || t('discover.neighboursTitle')}`);
                } },
                    wantCover(h('div', { class: 'd2-card__art' + (n.cover ? '' : ' d2-card__art--neighbours') }, n.cover ? cardArt(n.cover, { tr: n }) : h('span', { class: 'd2-card__initial' }, initial(n.artist)),
                        h('span', { class: 'd2-card__play', 'aria-hidden': 'true' }, icon('play', { size: 14 }))), n),
                    h('div', { class: 'd2-card__title' }, n.title || ''),
                    h('div', { class: 'd2-card__sub' }, n.artist || ''),
                    // « Moins comme ça »: the card goes, the rest moves up at the next paint.
                    rateBox(id, () => el, (now) => { if (now === 'up') paintSongs(); }));
                return el;
            }));
        };
        const pills = h('div', { class: 'chips d2-people' });
        const paintPills = () => pills.replaceChildren(
            h('button', { class: 'chip' + (who ? '' : ' is-on'), onclick: () => { who = ''; paintPills(); paintSongs(); } }, t('common.all')),
            ...data.neighbours.map((nb) => {
                const name = nb.label || nb.user_name;
                const key = nb.user_name;
                return h('button', {
                    class: 'chip d2-people__one' + (who === key ? ' is-on' : ''),
                    title: nb.source === 'lastfm' ? t('discover.friendTitle') : t('discover.neighbourTitle'),
                    onclick: () => { who = who === key ? '' : key; paintPills(); paintSongs(); },
                }, '@' + name, h('span', { class: 'chip__n' }, ' ' + Math.round((nb.similarity || 0) * 100) + ' %'));
            }));
        paintPills();
        paintSongs();
        const shuffle = h('button', { class: 'd2-rail__all d2-shuffle', title: t('discover2.shuffle'), onclick: () => { mixKey = day + '|' + Date.now(); paintSongs(); rowBox.scrollLeft = 0; } },
            icon('shuffle', { size: 14 }), ' ' + t('discover2.shuffle'));
        neighboursBox.append(h('div', { class: 'd2-rail__head' }, h('h2', { class: 'section__title' }, t('discover.neighboursTitle')), shuffle), pills, rowBox);
    }

    build();
    paintNeighbours().catch(() => {});
    // The journal read once, for the count at the foot.
    shown.load().then(paintFoot, () => {});
    return pageEl;
}
