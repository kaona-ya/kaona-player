// « Trouver des titres similaires » (#/similar/<id>), from a song's menu: the songs like it on a page laid out as a
// playlist's. What the account's index says when it has one (similar-lists.js: its mixed list, or its two readings),
// then what the services say (recommend.js). A name found nowhere yet plays as Découvrir's do.

import { h, art, thumb } from './dom.js';
import { trackRows } from './views.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { idOfName } from './discover-entry.js';
import { createIndexAsk, indexLists, shownLists } from './similar-lists.js';
import { knownCover, fillCover } from './artist-photos.js';
import { strictTrack } from './spotify-strict.js';

const MAX = 40;

/** What the services say of a song: tracks this device can play or look for. */
async function near(seed, { recommender, library }) {
    const wave = await recommender.choices([seed], { n: MAX, names: MAX * 2 });
    const ids = [...((wave.lanes && wave.lanes.mix) || []), ...((wave.names && wave.names.mix) || []).map((n) => idOfName(library, n))];
    return [...new Set(ids)].map((id) => library.getTrackSync(id)).filter(Boolean);
}

const asks = new WeakMap(); // kaona -> its createIndexAsk: what it learned stays from one page to the next

/** The account's index, for the accounts it is open to; nothing otherwise, nor when it does not know the song. */
async function indexed(seed, { kaona, library }) {
    if (!kaona) return {};
    if (!asks.has(kaona)) asks.set(kaona, createIndexAsk({ kaona }));
    return indexLists(await asks.get(kaona)({ artist: seed.artist, title: seed.title }), (x) => library.namedTrack(x));
}

const listCtx = (seed) => ({ key: 'similar:' + seed.id, title: t('similarPage.ctx', { title: seed.title }) });

/** The page's songs in one go, for what plays them without showing it: { ids, key, title }. */
export async function similarList(seed, { library, kaona, recommender, feedback = null, known = null }) {
    if (strictTrack(seed)) return { ids: [], ...listCtx(seed) };
    const [r, close] = await Promise.all([indexed(seed, { kaona, library }), near(seed, { recommender, library }).catch(() => [])]);
    return { ids: shownLists({ ...r, near: close }, seed, { feedback, known }).flatMap((x) => x.tracks).map((x) => x.id), ...listCtx(seed) };
}

export async function viewSimilar(id, { library, player, toast, kaona, recommender, radio = null, feedback = null, known = null, choosePlaylist = null }) {
    const seed = library.getTrackSync(id) || (player && player.getTrack && player.getTrack(id)) || (radio && await radio.seedOf(id).catch(() => null)) || null;
    const status = h('p', { class: 'muted', role: 'status' }, t('mobile.similar.wait'));
    const actions = h('div', { class: 'hero__actions' });
    const count = h('span');
    const lists = h('div', { class: 'similar__lists' });
    const cover = seed ? seed.cover || knownCover({ artist: seed.artist, title: seed.title }) : '';
    const pic = art(thumb(cover || '', 600), { cls: 'hero__art', alt: '' });
    const page = h('div', { class: 'page page--album page--playlist page--similar' },
        h('div', { class: 'hero' }, pic,
            h('div', null, h('div', { class: 'hero__kind' }, t('mobile.similar.title')), h('h1', { class: 'hero__title', dir: 'auto' }, seed ? seed.title : t('mobile.similar.title')),
                h('div', { class: 'hero__sub' }, seed ? h('span', { dir: 'auto' }, seed.artist || '') : null, count), actions)),
        status, lists);
    if (!seed || !recommender || strictTrack(seed)) { status.textContent = t('mobile.similar.none'); return page; }
    if (library.offlineNow) { status.textContent = t('views.plRadio.offline'); return page; }
    // A song known by its name only (one of these lists' own) comes without its cover.
    if (!cover) fillCover(pic, { artist: seed.artist, title: seed.title });

    const got = {};
    const paint = (done) => {
        const shown = shownLists(got, seed, { feedback, known });
        const all = shown.flatMap((x) => x.tracks);
        status.hidden = all.length > 0;
        if (done && !all.length) { status.textContent = t('mobile.similar.none'); lists.replaceChildren(); actions.replaceChildren(); count.textContent = ''; return; }
        if (!all.length) return;
        const ids = all.map((x) => x.id);
        const ctx = listCtx(seed);
        const arm = () => { if (library.armNamed) for (const x of ids) if (String(x).startsWith('named:')) library.armNamed(x); };
        const play = (o) => { arm(); player.playTracks(ids, 0, ctx.key, ctx.title, o); };
        count.textContent = ' · ' + t('common.trackCount', { n: ids.length });
        actions.replaceChildren(
            h('button', { class: 'btn btn--primary hero__play', disabled: !player, onclick: () => play() }, icon('play', { size: 15 }), t('views.play')),
            h('button', { class: 'btn hero__mix', 'aria-label': t('views.shufflePlay'), title: t('views.shufflePlay'), disabled: !player, onclick: () => play({ shuffle: true, random: true }) }, icon('shuffle', { size: 21, cls: 'hero__ico' }), h('span', { class: 'hero__label' }, t('common.shuffle'))),
            choosePlaylist ? h('button', { class: 'btn hero__wide', onclick: () => choosePlaylist(ids) }, t('views.addToPlaylist')) : '');
        // One list and no title when only the services answered.
        const titled = shown.some((x) => x.kind !== 'near');
        lists.replaceChildren(...shown.map(({ kind, tracks }) => h('section', { class: 'section' }, titled ? h('h2', { class: 'section__title' }, t('similarPage.' + kind)) : null,
            trackRows({ tracks, ctx, library, player, toast, covers: true, onPlay: (x) => { arm(); player.playTracks(ids, ids.indexOf(x.id), ctx.key, ctx.title); } }))));
    };
    // The index answers at once, the services take a few seconds: what comes first shows first.
    const a = indexed(seed, { kaona, library }).then((r) => { Object.assign(got, r); paint(false); });
    const b = near(seed, { recommender, library }).then((r) => { got.near = r; }).catch(() => {});
    let whole = false;
    Promise.all([a, b]).then(() => { whole = true; paint(true); });
    // A song turned down, here or anywhere, leaves the page at once, kept for a way back or not (app.js radio.nope).
    page.kaonaSift = () => paint(whole);
    return page;
}
