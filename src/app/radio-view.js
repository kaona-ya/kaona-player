// A song's radio on its own page (#/radio/<id>), and the radios kept in the
// library (#/radios): the ones made before « Trouver des titres similaires »
// took their place in the menus (similar-view.js). Its songs to see first, then
// « Lire » or « Aléatoire »; « Renouveler » makes it anew. One that holds no
// more than its own song opens the songs like it instead.

import { h, art, thumb } from './dom.js';
import { trackRows } from './views.js';
import { icon } from './icons.js';
import { mixArt } from './mix-art.js';
import { t as tr } from './i18n.js';

export async function viewRadio(id, { library, player, toast, radio, go }) {
    const status = h('p', { class: 'muted' }, tr('radioView.preparing'));
    const actions = h('div', { class: 'hero__actions' });
    const list = h('div');
    const cover = mixArt('radio', [], { cls: 'hero__art' });
    const titleEl = h('h1', { class: 'hero__title' }, tr('radioView.kind'));
    const subEl = h('div', { class: 'hero__sub' });
    const pageEl = h('div', { class: 'page page--album page--playlist page--mix page--radio' },
        h('div', { class: 'hero' }, cover,
            h('div', null, h('div', { class: 'hero__kind' }, tr('radioView.kind')), titleEl, subEl, actions)),
        status, list);
    if (!radio || typeof radio.build !== 'function') { status.textContent = tr('mixView.needsId'); return pageEl; }
    const seed = await radio.seedOf(id).catch(() => null);
    if (!seed) { status.textContent = tr('radioView.gone'); return pageEl; }
    titleEl.textContent = seed.title || tr('radioView.kind');
    subEl.textContent = tr('radioView.sub', { artist: seed.artist || '' });
    if (seed.cover) cover.replaceWith(art(thumb(seed.cover, 600), { cls: 'hero__art', alt: '' }));

    const show = (r) => {
        const tracks = r.ids.map((x) => library.getTrackSync(x)).filter(Boolean);
        if (!tracks.length) { status.textContent = tr('app.radio.nothing'); return; }
        status.remove();
        const built = { ...r, ids: tracks.map((x) => x.id) };
        const iconBtn = (name, label, onclick, cls = '') => h('button', { class: 'btn hero__mix ' + cls, 'aria-label': label, title: label, onclick }, icon(name, { size: 22, cls: 'hero__ico' }), h('span', { class: 'hero__label' }, label));
        actions.replaceChildren(
            h('button', { class: 'btn btn--primary hero__play', 'aria-label': tr('mixView.play'), disabled: !player, onclick: () => radio.play(seed, built) }, icon('play', { size: 15 }), tr('mixView.play')),
            iconBtn('shuffle', tr('common.shuffle'), () => radio.play(seed, built, { shuffle: true })),
            iconBtn('refresh', tr('radioView.renew'), (e) => {
                const b = e.currentTarget;
                b.disabled = true;
                b.classList.add('is-busy');
                radio.build(seed, { fresh: true }).then((r2) => (r2.ids.length ? show(r2) : toast(tr('app.radio.nothing'))))
                    .catch((err) => toast(tr('mixView.error', { msg: err.message || err })))
                    .finally(() => { b.disabled = false; b.classList.remove('is-busy'); });
            }, 'hero__reroll'),
            h('button', { class: 'btn radio__forget', onclick: async () => { await radio.forget(seed.id || id); toast(tr('radioView.forgotten')); go('/radios'); } }, tr('radioView.forget')),
            h('span', { class: 'muted mix__count' }, tr('mixView.count', { n: built.ids.length })));
        list.replaceChildren(trackRows({ tracks, ctx: { key: built.key, title: built.title }, library, player, toast, covers: true }));
    };
    radio.build(seed).then(show).catch((e) => { status.textContent = tr('mixView.error', { msg: e.message || e }); });
    return pageEl;
}

export async function viewRadios({ radio, go }) {
    const kept = radio && typeof radio.saved === 'function' ? await radio.saved().catch(() => []) : [];
    const rows = kept.map((e) => h('button', { class: 'shelf', onclick: () => go((e.count > 1 ? '/radio/' : '/similar/') + encodeURIComponent(e.id)) },
        e.seed && e.seed.cover ? art(thumb(e.seed.cover, 168), { cls: 'shelf__art', alt: '' }) : h('span', { class: 'shelf__icon', 'aria-hidden': 'true' }, '📻'),
        h('span', { class: 'shelf__txt' },
            h('span', { class: 'shelf__title' }, (e.seed && e.seed.title) || e.title),
            h('span', { class: 'shelf__sub' }, [tr('radioView.kind'), e.seed && e.seed.artist, e.count ? tr('common.trackCount', { n: e.count }) : null].filter(Boolean).join(' · ')))));
    return h('div', { class: 'page' },
        h('div', { class: 'page__head' }, h('h1', { class: 'page__title' }, tr('radioView.list'))),
        rows.length ? h('div', { class: 'shelves' }, rows) : h('div', { class: 'empty' }, h('p', null, tr('radioView.none'))));
}
