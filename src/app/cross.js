// Kaolu Player: what Musique and Vidéo tell each other, Kaona Music's side.
// The two apps are frames of one page; they ask each other through the shell
// (window.parent.kaonaPlayer.cross: player/shell-lib.js, createCrossDesk), and
// nothing of it leaves the device.
//
// Music answers:
//   - `taste`: the artists listened to most (the play log and the likes), and
//     whether the network is mobile data (Kaona Video then asks its server
//     nothing for this);
//   - `soundtrackFor(film)`: the album of the library that is that film's
//     soundtrack, with the liked songs on it;
//   - `likedFilms`: the films named by the soundtrack albums of liked songs.
// Music asks: `aboutArtist` (« En vidéo » on an artist's page: the films,
// documentaries, concerts and clips Kaona Video has about them).
//
// The matching itself is in cross-match.js. Kaona Music on its own (no shell
// above it): nothing here does anything.

import { h, art } from './dom.js';
import { t } from './i18n.js';
import { tasteArtists, bestSoundtrack, likedSoundtracks, isArtistName } from './cross-match.js';

const shellOf = () => {
    try { return typeof window !== 'undefined' && window.parent !== window && window.parent.kaonaPlayer ? window.parent.kaonaPlayer : null; } catch { return null; }
};

// How a video is about the artist, in Music's words (Kaona Video gives the kind).
const WHY = { clip: 'views.cross.clip', doc: 'views.cross.doc', music: 'views.cross.music', composer: 'views.cross.composer', actor: 'views.cross.actor', credit: 'views.cross.credit' };

export function createCross({ library, shell = shellOf, retryMs = 500 } = {}) {
    let provided = false;
    // The shell with its desk, or null (Kaona Music alone, or a shell not there yet).
    const desk = () => { const kp = shell(); return kp && kp.cross && typeof kp.cross.ask === 'function' ? kp : null; };

    async function taste() {
        let log = [];
        try { log = await library.recentPlays(1500); } catch { log = []; }
        // The album artist's name (« Nina Simone »), not the song's line (« Nina Simone, Hal Mooney »).
        const names = new Map(library.artists().map((a) => [a.id, a.name]));
        const nameOf = (tr) => (tr && ((tr.artistKey && names.get(tr.artistKey)) || tr.artist)) || '';
        return {
            artists: tasteArtists({
                plays: log.map((p) => ({ at: p.startedAt, artist: nameOf(p.track) })),
                liked: library.likedTracks().map((tr) => ({ artist: nameOf(tr) })),
            }),
            metered: !!(library.quality && library.quality.metered),
        };
    }

    function soundtrackFor(film) {
        const album = bestSoundtrack(film, library.albums());
        if (!album) return null;
        const liked = library.likedTracks().filter((tr) => tr.albumKey === album.id).map((tr) => tr.title).filter(Boolean).slice(0, 4);
        return {
            album: { id: album.id, title: album.title, artist: album.artist || '', year: album.year || 0, cover: album.cover || '' },
            route: '#/album/' + encodeURIComponent(album.id),
            liked,
        };
    }

    const likedFilms = () => likedSoundtracks(library.likedTracks(), (id) => library.albumById(id))
        .map((e) => ({ ...e, route: '#/album/' + encodeURIComponent(e.albumId) }));

    // While a server's albums are still coming, « no album » (or « no artist »: the play log's songs are
    // not known yet) would be kept as the answer: no answer yet, and Kaona Video asks again.
    const ready = (fn) => (arg) => (library.loadingServers ? undefined : fn(arg));

    function provide() {
        if (provided) return true;
        const kp = desk();
        if (!kp) return false;
        provided = true;
        kp.cross.provide('music', { taste: ready(taste), soundtrackFor: ready(soundtrackFor), likedFilms: ready(likedFilms) });
        return true;
    }

    function start() {
        if (provide() || typeof document === 'undefined' || !document.documentElement || document.documentElement.dataset.inPlayer !== '1') return;
        // Inside the player, the shell's module may come after this page's: looked for a few times.
        let tries = 0;
        const again = setInterval(() => { if (provide() || ++tries > 40) clearInterval(again); }, retryMs);
    }

    function videoCard(v, kp) {
        const sub = [WHY[v.why] ? t(WHY[v.why]) : '', v.year || ''].filter(Boolean).join(' · ');
        return h('button', { class: 'card card--video', title: v.title, onclick: () => { kp.openIn('video', v.route); } },
            art(v.poster || '', { alt: v.title }),
            h('div', { class: 'card__title' }, v.title),
            h('div', { class: 'card__sub' }, sub));
    }

    /// « En vidéo » on an artist's page: filled when Kaona Video has something about them, and
    /// left empty otherwise (no title over nothing). Asked after the page is drawn.
    async function fillArtistVideos(slot, artistName) {
        const kp = desk();
        if (!kp || !slot || !isArtistName(artistName)) return false;
        let list = null;
        try { list = await kp.cross.ask('video', 'aboutArtist', { name: String(artistName).trim() }); } catch { list = null; }
        const shown = (Array.isArray(list) ? list : []).filter((v) => v && v.title && typeof v.route === 'string' && v.route.startsWith('#/')).slice(0, 8);
        if (!shown.length || (!slot.isConnected && !slot.parentNode)) return false;
        slot.replaceChildren(h('div', { class: 'section artist-videos' },
            h('h2', { class: 'section__title' }, t('views.cross.inVideo')),
            h('div', { class: 'grid grid--carousel' }, shown.map((v) => videoCard(v, kp)))));
        return true;
    }

    return { start, taste, soundtrackFor, likedFilms, fillArtistVideos, get active() { return !!desk(); } };
}
