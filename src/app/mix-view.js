// A mix of the day on its own page (#/mix/daily, #/mix/discover): its songs
// with their covers, to see before playing, then « Lire » or « Aléatoire ».
// Made in the background at start (radio.js); still being made, the page
// shows the last one kept on the device (yesterday's, said so) and swaps in
// today's when it is ready; nothing kept, it says it is being made.

import { h, mosaic } from './dom.js';
import { trackRows, artistCovers } from './views.js';
import { icon } from './icons.js';
import { t as tr } from './i18n.js';
import { familyOf, genreArt } from './genre-mixes.js';
import { mixArt } from './mix-art.js';
import { firstCovers } from './mix-covers.js';

// The computer's sheet: the fan wears the first songs' covers, or an artist's latest releases, as its card does.
const onSheet = () => document.documentElement.classList.contains('k-sheet');

const MIXES = (radio) => ({
    daily: { kind: 'mix', title: tr('mixView.daily.title'), sub: tr('mixView.daily.sub') },
    discover: { kind: 'discover', title: tr('mixView.discover.title'), sub: tr('mixView.discover.sub') },
    // This time of day (radio.js makeHourMix): its name follows the hour.
    // What he plays again and again, and a mix of one artist (more-mixes.js).
    repeat: { kind: 'repeat', art: 'genre-3', title: tr('mixMore.repeat'), sub: tr('mixMore.repeatSub') },
    hour: { kind: 'hour', title: tr('radio.hour.' + (radio && typeof radio.hourSlot === 'function' ? radio.hourSlot() : 'evening')), sub: tr('mixView.hour.sub') },
});

export async function viewMix(which, { library, player, toast, radio, platform = null }) {
    const mixes = MIXES(radio);
    // #/mix/genre/<family> (« Pour toi », genre-mixes.js): a genre's mix, its own colours.
    const fam = String(which || '').startsWith('genre:') ? familyOf(String(which).slice(6)) : null;
    const who = String(which || '').startsWith('artist:') ? String(which).slice(7) : '';
    const m = who ? { kind: 'artist', slug: who, art: genreArt(who), title: tr('genre.mix', { genre: who }), sub: tr('mixMore.artistSub', { artist: who }) } : fam
        ? { kind: 'genre', slug: fam.slug, art: genreArt(fam.slug), title: tr('genre.mix', { genre: fam.label }), sub: tr('genre.sub', { genre: fam.label }) }
        : (mixes[which] || mixes.daily);
    const art0 = mixArt(m.art || m.kind, [], { cls: 'hero__art' });
    const setArt = (covers) => {
        const old = pageEl.querySelector('.hero > .hero__art');
        if (old && covers.length) old.replaceWith(mixArt(m.art || m.kind, covers, { cls: 'hero__art' }));
    };
    let latest = null; // an artist's latest covers, asked once
    const sheetArt = async (tracks) => {
        latest = latest || (who ? artistCovers(who, library, platform).catch(() => []) : Promise.resolve([]));
        const [a, b] = await Promise.all([latest, firstCovers(library, tracks)]);
        if (last && last.tracks === tracks) setArt([...new Set([...a, ...b])].slice(0, 3));
    };
    const status = h('p', { class: 'muted' }, tr('mixView.preparing'));
    const actions = h('div', { class: 'hero__actions' });
    const list = h('div');
    const pageEl = h('div', { class: 'page page--album page--playlist page--mix' },
        h('div', { class: 'hero' }, art0,
            h('div', null,
                h('div', { class: 'hero__kind' }, 'Mix'),
                h('h1', { class: 'hero__title' }, m.title),
                h('div', { class: 'hero__sub' }, m.sub),
                actions)),
        status, list);
    if (!radio || typeof radio.make !== 'function') { status.textContent = tr('mixView.needsId'); return pageEl; }
    let fresh = false;
    let shownSig = '';
    let last = null; // what is shown: { r, stale }
    let heroN = 0; // covers on the hero
    // `kept`: the page may be off screen, kept for a back (app.js): drawn all the same.
    const show = (r, stale = false, kept = false) => {
        if (!kept && !pageEl.isConnected && !pageEl.parentNode) return;
        const tracks = r.ids.map((id) => library.getTrackSync(id)).filter(Boolean);
        if (!tracks.length) { if (!stale) status.textContent = tr('mixView.empty'); return; }
        last = { r, stale, tracks };
        const sig = tracks.map((t) => t.id).join();
        if (sig === shownSig && !stale) return;
        shownSig = sig;
        // The covers of the mix, of different albums (Lucas, 17 Nov.: the picture was empty), from the
        // first list shown: the one kept from the night or the device, at once.
        // Fewer than four (« Tes soirées », Lucas, 17 Nov.: no picture at all): the first, whole.
        const covers = [];
        if (onSheet()) sheetArt(tracks);
        else for (const t of tracks) { if (t.cover && !covers.includes(t.cover)) covers.push(t.cover); if (covers.length >= 4) break; }
        if (covers.length > heroN && heroN < 4) {
            heroN = covers.length;
            setArt(covers);
        }
        if (stale) { status.textContent = tr('mixView.stale'); status.classList.add('mix__stale'); if (!status.isConnected) pageEl.insertBefore(status, list); }
        else status.remove();
        const ids = tracks.map((t) => t.id);
        const ctx = { key: r.key, title: r.title };
        actions.replaceChildren(
            h('button', { class: 'btn btn--primary hero__play', 'aria-label': tr('mixView.play'), title: tr('mixView.play'), disabled: !player, onclick: () => player.playTracks(ids, 0, ctx.key, ctx.title) }, icon('play', { size: 15 }), tr('mixView.play')),
            h('button', { class: 'btn hero__mix', 'aria-label': tr('mixView.shuffle'), title: tr('mixView.shuffle'), disabled: !player, onclick: () => player.playTracks(ids, 0, ctx.key, ctx.title, { shuffle: true, random: true }) }, icon('shuffle', { size: 22, cls: 'hero__ico' }), h('span', { class: 'hero__label' }, tr('common.shuffle'))),
            // The day's mix only: other artists, other songs (radio.js rerollDaily).
            ...(m.kind === 'mix' && typeof radio.reroll === 'function' ? [h('button', { class: 'btn hero__mix hero__reroll', 'aria-label': tr('mixView.reroll'), title: tr('mixView.rerollTitle'), onclick: (e) => {
                const b = e.currentTarget;
                b.disabled = true;
                b.classList.add('is-busy');
                radio.reroll().then((r2) => { if (r2.ids.length) show(r2); else toast && toast(tr('mixView.rerollEmpty')); }).catch((err) => toast && toast(tr('mixView.error', { msg: err.message || err }))).finally(() => { b.disabled = false; b.classList.remove('is-busy'); });
            } }, icon('refresh', { size: 22, cls: 'hero__ico' }), h('span', { class: 'hero__label' }, tr('mixView.reroll')))] : []),
            h('span', { class: 'muted mix__count' }, tr('mixView.count', { n: ids.length })));
        list.replaceChildren(trackRows({ tracks, ctx, library, player, toast, covers: true }));
    };
    // « Pas pour moi » on one of its songs (Lucas, 13 nov.: « ça agirait comme un bouton
    // "supprimer du mix" »): the list shown loses it at once (app.js radio.nope, which gives
    // radio.js' own sifting); the mix kept for the day is sifted the same when asked again.
    pageEl.kaonaSift = (keeps) => {
        if (!last) return;
        const ids = keeps(last.r.ids);
        if (ids.length !== last.r.ids.length) show({ ...last.r, ids }, last.stale, true);
    };
    radio.make(m.kind, m.slug).then((r) => { fresh = true; show(r); }).catch((e) => { status.textContent = tr('mixView.error', { msg: e.message || e }); });
    if ((m.kind === 'mix' || m.kind === 'discover') && typeof radio.quick === 'function') radio.quick(m.kind).then((r) => { if (r && !fresh && r.ids.length) show(r, !!r.stale); }).catch(() => {});
    return pageEl;
}
