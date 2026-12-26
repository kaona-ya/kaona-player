// A SoundCloud uploader's page (#/sc-artist/<its page's address>), as an
// artist's: its picture, its followers, « Populaires » (its most played
// uploads) and « Récents » (its latest), from the linked SoundCloud account
// (library.soundcloudArtist), plus the multi-platform catalog (C11).
// Reached from the artist's name in the player bar or on the full-screen
// screen when the song comes from SoundCloud (artistRoute). SoundCloud's
// terms: its name and a link to its page.

import { h, art } from './dom.js';
import { trackRows } from './views.js';
import { fetchArtistCatalog, renderArtistCatalogSection } from './artist-catalog.js';
import { t } from './i18n.js';
import { lineIcon } from './library-playlists-ui.js';

/// Where a song's artist leads: its SoundCloud uploader's page for a
/// SoundCloud song, the library's artist page otherwise (its key, or its name
/// matched), else the page made from the name alone (#/artist/name:<name>,
/// views.js viewArtist: Last.fm's songs, the catalogues). Never a search any
/// more (Lucas, 18 Nov.: « ça m'a directement placé une recherche »).
export function artistRoute(track, library) {
    if (!track) return null;
    if (track.service === 'soundcloud' && track.uploaderUrl) return '/sc-artist/' + encodeURIComponent(track.uploaderUrl);
    if (track.artistKey && library.artistById && library.artistById(track.artistKey)) return '/artist/' + encodeURIComponent(track.artistKey);
    return artistNameRoute(track.artist, library);
}

/// The first artist of « A, B feat. C » (a page is one artist's).
export const firstArtist = (name) => String(name || '').split(/\s*(?:,|;|\bfeat\.?|\bft\.|\bfeaturing\b|\sx\s|\swith\s)\s*/i)[0].trim();

/// An artist's page from its name: the library's when it knows him, else the page by name.
export function artistNameRoute(name, library) {
    const full = String(name || '').trim();
    if (!full) return null;
    const named = typeof library.artistNamed === 'function' ? (library.artistNamed(full) || library.artistNamed(firstArtist(full))) : null;
    if (named && named.id) return '/artist/' + encodeURIComponent(named.id);
    return '/artist/' + encodeURIComponent('name:' + firstArtist(full));
}

export async function viewScArtist(url, { library, player, toast, platform, go, kaona }) {
    const status = h('p', { class: 'muted' }, t('scArtist.loading'));
    const pageEl = h('div', { class: 'page page--artist page--sc-artist' }, status);
    let data;
    try {
        data = await library.soundcloudArtist(url);
    } catch (e) {
        status.textContent = t('scArtist.failed', { msg: e.message || e });
        return pageEl;
    }
    const open = (e) => {
        e.preventDefault();
        if (platform && typeof platform.openExternal === 'function') platform.openExternal(data.permalinkUrl).catch(() => window.open(data.permalinkUrl, '_blank', 'noopener'));
        else window.open(data.permalinkUrl, '_blank', 'noopener');
    };
    const play = (list, key, title) => () => { if (player && list.length) player.playTracks(list.map((x) => x.id), 0, key, title); };
    const all = [...data.top, ...data.recent.filter((x) => !data.top.some((y) => y.id === x.id))];
    const sub = [
        t('scArtist.followers', { n: data.followers.toLocaleString() }),
        t('common.trackCount', { n: data.trackCount }),
        data.city,
    ].filter(Boolean).join(' · ');
    const section = (title, list, key) => (list.length ? h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, title),
        trackRows({ tracks: list, ctx: { key, title: `${data.name} · ${title}` }, library, player, toast, showAlbum: false, covers: true })) : ''); // replaceChildren écrirait « null »
    const catalogSlot = h('div', { class: 'artist-catalog-slot' });
    pageEl.replaceChildren(
        h('div', { class: 'hero' },
            art(data.avatar, { cls: 'hero__art hero__art--round', alt: data.name }),
            h('div', null,
                h('div', { class: 'hero__kind' }, t('scArtist.kind')),
                h('h1', { class: 'hero__title' }, data.name),
                h('div', { class: 'hero__sub' }, sub),
                h('div', { class: 'hero__actions artist-acts' },
                    h('button', { type: 'button', class: 'hero__play artist-acts__play', 'aria-label': t('views.playAll'), title: t('views.playAll'), disabled: !player || !all.length, onclick: play(all, 'sc-artist:' + url, data.name) }, lineIcon('play', 18)),
                    h('a', { class: 'btn sc-artist__open', href: data.permalinkUrl, onclick: open }, t('scArtist.open'))))),
        section(t('scArtist.top'), data.top, 'sc-artist-top:' + url),
        section(t('scArtist.recent'), data.recent, 'sc-artist-recent:' + url),
        catalogSlot,
        all.length ? '' : h('p', { class: 'muted' }, t('scArtist.empty')));
    let sec = null;
    const show = (catalog, loading) => {
        if (sec) sec.update(catalog, { loading });
        else if (catalog) { sec = renderArtistCatalogSection({ catalog, library, player, toast, go, trackRows, art, loading }); if (sec) catalogSlot.replaceChildren(sec); }
    };
    fetchArtistCatalog({
        artistName: data.name,
        scUserId: url,
        library,
        kaona,
        fetchImpl: platform && platform.fetchImpl,
        onUpdate: (catalog) => show(catalog, true),
    }).then((catalog) => show(catalog, false)).catch(() => show(null, false));
    return pageEl;
}
