// « Trouver des titres similaires » (#/similar/<id>), from a song's menu: the songs like it on a page laid out as a
// playlist's. Two readings of the account's catalogue when it has them (loved by the same people; little known, for
// the same taste), then what the services say (recommend.js). A name found nowhere yet plays as Découvrir's do.

import { h, art, thumb } from './dom.js';
import { trackRows } from './views.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { idOfName } from './discover-entry.js';
import { onceEach } from './more-mixes.js';
import { knownCover } from './artist-photos.js';

const MAX = 40;

/** What the services say of a song: tracks this device can play or look for. */
async function near(seed, { recommender, library }) {
    const wave = await recommender.choices([seed], { n: MAX, names: MAX * 2 });
    const ids = [...((wave.lanes && wave.lanes.mix) || []), ...((wave.names && wave.names.mix) || []).map((n) => idOfName(library, n))];
    return [...new Set(ids)].map((id) => library.getTrackSync(id)).filter(Boolean);
}

/** The account's own index, for the accounts it is open to; nothing otherwise, nor when it does not know the song. */
async function indexed(seed, { kaona, library }) {
    if (!kaona || typeof kaona.similarSongs !== 'function' || typeof kaona.isAdmin !== 'function' || kaona.isAdmin() !== true) return { fans: [], gems: [] };
    const r = await kaona.similarSongs({ artist: seed.artist, title: seed.title }).catch(() => null);
    const named = (list) => (Array.isArray(list) ? list : []).filter((x) => x && x.title && x.artist).map((x) => library.namedTrack({ title: x.title, artist: x.artist, cover: x.cover || '' })).filter(Boolean);
    return { fans: named(r && r.fans), gems: named(r && r.gems) };
}

export async function viewSimilar(id, { library, player, toast, kaona, recommender, choosePlaylist = null }) {
    const seed = library.getTrackSync(id) || (player && player.getTrack && player.getTrack(id)) || null;
    const status = h('p', { class: 'muted', role: 'status' }, t('mobile.similar.wait'));
    const actions = h('div', { class: 'hero__actions' });
    const count = h('span');
    const lists = h('div', { class: 'similar__lists' });
    const cover = seed ? seed.cover || knownCover({ artist: seed.artist, title: seed.title }) : '';
    const page = h('div', { class: 'page page--album page--playlist page--similar' },
        h('div', { class: 'hero' }, art(thumb(cover || '', 600), { cls: 'hero__art', alt: '' }),
            h('div', null, h('div', { class: 'hero__kind' }, t('mobile.similar.title')), h('h1', { class: 'hero__title', dir: 'auto' }, seed ? seed.title : t('mobile.similar.title')),
                h('div', { class: 'hero__sub' }, seed ? h('span', { dir: 'auto' }, seed.artist || '') : null, count), actions)),
        status, lists);
    if (!seed || !recommender) { status.textContent = t('mobile.similar.none'); return page; }
    if (library.offlineNow) { status.textContent = t('views.plRadio.offline'); return page; }

    const got = { fans: [], gems: [], near: [] };
    const paint = (done) => {
        const [fans, gems, close] = onceEach([got.fans, got.gems, got.near], seed);
        const all = [...fans, ...gems, ...close];
        status.hidden = all.length > 0;
        if (done && !all.length) { status.textContent = t('mobile.similar.none'); return; }
        if (!all.length) return;
        const ids = all.map((x) => x.id);
        const ctx = { key: 'similar:' + seed.id, title: t('similarPage.ctx', { title: seed.title }) };
        const arm = () => { if (library.armNamed) for (const x of ids) if (String(x).startsWith('named:')) library.armNamed(x); };
        const play = (o) => { arm(); player.playTracks(ids, 0, ctx.key, ctx.title, o); };
        count.textContent = ' · ' + t('common.trackCount', { n: ids.length });
        actions.replaceChildren(
            h('button', { class: 'btn btn--primary hero__play', disabled: !player, onclick: () => play() }, icon('play', { size: 15 }), t('views.play')),
            h('button', { class: 'btn hero__mix', 'aria-label': t('views.shufflePlay'), title: t('views.shufflePlay'), disabled: !player, onclick: () => play({ shuffle: true, random: true }) }, icon('shuffle', { size: 21, cls: 'hero__ico' }), h('span', { class: 'hero__label' }, t('common.shuffle'))),
            choosePlaylist ? h('button', { class: 'btn hero__wide', onclick: () => choosePlaylist(ids) }, t('views.addToPlaylist')) : '');
        // One list and no title when only the services answered.
        const titled = fans.length || gems.length;
        const block = (title, tracks) => (tracks.length ? h('section', { class: 'section' }, titled ? h('h2', { class: 'section__title' }, title) : null,
            trackRows({ tracks, ctx, library, player, toast, covers: true, onPlay: (x) => { arm(); player.playTracks(ids, ids.indexOf(x.id), ctx.key, ctx.title); } })) : null);
        lists.replaceChildren(...[block(t('similarPage.fans'), fans), block(t('similarPage.gems'), gems), block(t('similarPage.near'), close)].filter(Boolean));
    };
    // The index answers at once, the services take a few seconds: what comes first shows first.
    const a = indexed(seed, { kaona, library }).then((r) => { Object.assign(got, r); paint(false); });
    const b = near(seed, { recommender, library }).then((r) => { got.near = r; }).catch(() => {});
    Promise.all([a, b]).then(() => paint(true));
    return page;
}
