// #/soundtrack?title=…&year=… : the soundtrack of a film, asked from Kaona Player's Video mode
// (frame-boot.js: « Bande originale » on a film's page; soundtrack.js: what counts as its soundtrack).
// The library's albums first (Jellyfin, Subsonic, the files), shown at once; then what Spotify and
// SoundCloud have of it, as songs. Nothing found: said so, with the plain search a click away.

import { h } from './dom.js';
import { albumCard, trackRows } from './views.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { soundtrackQueries, pickSoundtracks, soundtrackTracks } from './soundtrack.js';

export async function viewSoundtrack({ title, year }, { library, player, go, toast }) {
    const film = { title: String(title || '').trim(), year: Number(year) || 0 };
    const label = film.year ? `${film.title} (${film.year})` : film.title;
    const status = h('p', { class: 'muted' }, t('soundtrack.searching'));
    const albumsBox = h('div');
    const tracksBox = h('div');
    const pageEl = h('div', { class: 'page page--soundtrack' },
        h('div', { class: 'page__head' },
            h('div', null,
                h('div', { class: 'hero__kind' }, t('soundtrack.kind')),
                h('h1', { class: 'page__title' }, label || t('soundtrack.kind')))),
        status, albumsBox, tracksBox);
    if (!film.title) { status.textContent = t('soundtrack.none'); return pageEl; }

    const queries = soundtrackQueries(film.title);
    let found = 0;
    const done = () => {
        if (found) { status.remove(); return; }
        status.replaceChildren(
            h('span', null, t('soundtrack.none')),
            h('span', null, ' '),
            h('button', { class: 'btn', style: { marginLeft: '8px' }, onclick: () => go('/search?q=' + encodeURIComponent(film.title)) }, t('soundtrack.searchTitle', { title: film.title })));
    };

    // The library, at once: its albums of that name that say they are film music.
    const fromLibrary = (async () => {
        const seen = new Map();
        for (const a of library.albums()) seen.set(a.id, a);
        for (const q of queries) {
            try { for (const a of (await library.search(q)).albums || []) if (!seen.has(a.id)) seen.set(a.id, a); } catch { /* a server away: the others answer */ }
        }
        const albums = pickSoundtracks([...seen.values()], film).slice(0, 12);
        if (!albums.length) return;
        found += albums.length;
        albumsBox.replaceChildren(
            h('section', { class: 'section' },
                h('h2', { class: 'section__title' }, t('soundtrack.inLibrary')),
                h('div', { class: 'grid' }, albums.map((a) => albumCard(a, go, library)))));
    })();

    // The catalogues behind: the songs whose album is the film's soundtrack.
    const fromCatalogues = (async () => {
        let groups = [];
        try { groups = await library.searchCatalogs(queries[0], { kinds: ['spotify', 'soundcloud'] }); } catch { groups = []; }
        const sections = [];
        for (const g of groups) {
            const tracks = soundtrackTracks(g.tracks, film).slice(0, 60);
            if (!tracks.length) continue;
            found += tracks.length;
            const ids = tracks.map((x) => x.id);
            const ctx = { key: 'soundtrack:' + film.title, title: t('soundtrack.ctx', { title: film.title }) };
            sections.push(h('section', { class: 'section' },
                h('div', { class: 'form__row', style: { alignItems: 'center', gap: '12px' } },
                    h('h2', { class: 'section__title', style: { margin: 0 } }, t('soundtrack.onService', { service: g.name })),
                    h('button', { class: 'btn btn--primary', disabled: !player, onclick: () => player.playTracks(ids, 0, ctx.key, ctx.title) }, icon('play', { size: 15 }), t('soundtrack.play'))),
                trackRows({ tracks, ctx, library, player, toast, covers: true })));
        }
        if (sections.length) tracksBox.replaceChildren(...sections);
    })();

    Promise.allSettled([fromLibrary, fromCatalogues]).then(done);
    // The library's answer is quick: the page comes with it when it has one.
    await Promise.race([fromLibrary, new Promise((r) => setTimeout(r, 1200))]);
    return pageEl;
}
