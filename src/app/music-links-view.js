// Les samples d'un titre et tout ce qu'une personne a fait (Lucas, 22 nov. : « ce qu'un titre reprend et qui l'a
// repris, lisible d'un clic » ; « chacun ouvrant une page personne avec tout ce qu'il a fait, jouable par mes
// sources »). Les données viennent de kaona-api (music-links.js, relations de MusicBrainz) ; un titre qui n'est
// pas dans la bibliothèque est joué comme ceux de Découvrir : un « fantôme » (library.namedTrack) que le lecteur
// nommé (named-player.js) cherche dans les sources de l'utilisateur.
//
//   trackSamplesBlock(track, deps)       le bloc « Samples » de la fiche d'un titre (mobile.js openTrackInfoSheet)
//   personWorksSection(mbid, name, deps) la section « Tout son travail » de la page d'une personne (credits-view.js)

import { h } from './dom.js';
import { t as tr } from './i18n.js';
import './music-links.css';

// Les rôles de kaona-api → les mots de credits-view.js (les mêmes clés).
const ROLE_KEYS = {
    producer: 'credits.role.producer', mix: 'credits.role.mix', mastering: 'credits.role.mastering', engineer: 'credits.role.engineer',
    recording: 'credits.role.recording', writer: 'credits.role.writer', composer: 'credits.role.composer', lyricist: 'credits.role.lyricist',
    arranger: 'credits.role.arranger', remixer: 'credits.role.remixer', performer: 'credits.role.performer',
};
const roleWord = (r) => (ROLE_KEYS[r] ? tr(ROLE_KEYS[r]) : r);

/** Le fantôme d'un titre (library.namedTrack) : le lecteur nommé y trouve sa copie, sinon une de ses sources. */
export function idForName(library, it) {
    if (!library || !it || !it.title || !it.artist) return '';
    const g = typeof library.namedTrack === 'function' ? library.namedTrack({ title: it.title, artist: it.artist }) : null;
    return g ? g.id : '';
}

// Une liste jouée depuis l'élément i : ses copies, puis les fantômes trouvés dans ses sources (comme compare-view.js).
async function playFrom(items, i, label, { library, named, player, go, toast }) {
    const p = typeof player === 'function' ? player() : player;
    const it = items[i];
    const search = () => go('/search?q=' + encodeURIComponent([it.artist, it.title].filter(Boolean).join(' ')));
    if (!p) return search();
    const ids = items.map((x) => idForName(library, x));
    const id = ids[i];
    if (!id) return search();
    if (named) {
        const r = await named.attempt(id).catch(() => ({ why: 'later' }));
        if (r.why === 'offline') { if (toast) toast(tr('discover2.offline')); return; }
        if (r.why === 'limit' && toast) toast(tr('discover2.limitToast'));
        if (r.why === 'missing') { if (toast) toast(tr('discover2.missing')); return search(); }
    }
    const list = ids.filter(Boolean);
    const playable = named && named.forPlay ? named.forPlay(list) : list;
    const at = playable.indexOf(id);
    if (at < 0) return search();
    p.playTracks(playable, at, ('links:' + label).slice(0, 200), label);
}

const row = (it, onclick, extra = '') =>
    h('button', { type: 'button', class: 'mlinks__row', title: tr('mlinks.play'), onclick },
        h('b', null, it.title || '—'),
        h('span', null, [it.artist, extra].filter(Boolean).join(' · ')));

/** Le bloc « Samples » de la fiche d'un titre : ce qu'il reprend, qui l'a repris ; rien quand il n'y a rien. */
export function trackSamplesBlock(track, deps) {
    const { kaona } = deps || {};
    if (!track || !track.title || !track.artist || !kaona || typeof kaona.musicSamples !== 'function' || !kaona.isSignedIn()) return null;
    const body = h('div', { class: 'credits-sheet__body' }, h('p', { class: 'muted' }, tr('mlinks.loading')));
    const el = h('div', { class: 'credits-sheet mlinks' }, h('div', { class: 'credits-sheet__title' }, tr('mlinks.title')), body);
    kaona.musicSamples({ artist: track.artist, title: track.title }).then((r) => {
        const uses = (r && r.uses) || [];
        const usedBy = (r && r.usedBy) || [];
        if (!uses.length && !usedBy.length) { el.hidden = true; return; }
        const group = (label, list, tag) => {
            if (!list.length) return null;
            const items = list.filter((x) => x.title);
            return h('div', { class: 'mlinks__group' },
                h('span', { class: 'credits-sheet__role' }, label),
                h('div', { class: 'mlinks__list' }, items.map((it, i) => row(it, () => playFrom(items, i, `${tag} · ${track.title}`, deps)))));
        };
        body.replaceChildren(
            group(tr('mlinks.uses'), uses, tr('mlinks.uses')),
            group(tr('mlinks.usedBy'), usedBy, tr('mlinks.usedBy')),
            h('p', { class: 'muted mlinks__src' }, tr('mlinks.source')));
    }).catch(() => { el.hidden = true; });
    return el;
}

/** La section « Tout son travail » d'une page personne : ce que MusicBrainz connaît, au-delà de la bibliothèque. */
export function personWorksSection(mbid, name, deps) {
    const { kaona } = deps || {};
    if (!mbid || !kaona || typeof kaona.musicPerson !== 'function' || !kaona.isSignedIn()) return null;
    const list = h('div', { class: 'mlinks__list mlinks__list--wide' }, h('p', { class: 'muted' }, tr('mlinks.loading')));
    const sec = h('div', { class: 'section mlinks' }, h('h2', { class: 'section__title' }, tr('mlinks.allWork', { name })), list);
    kaona.musicPerson(mbid).then((r) => {
        // Une œuvre écrite n'a pas d'artiste : un clic la cherche par son titre.
        const works = ((r && r.works) || []).filter((w) => w.title);
        if (!works.length) { sec.hidden = true; return; }
        list.replaceChildren(...works.map((w, i) => row(w, () => playFrom(works, i, `${name}`, deps), (w.roles || []).map(roleWord).join(', '))));
        if (r.more) list.append(h('p', { class: 'muted' }, tr('mlinks.more')));
        list.append(h('p', { class: 'muted mlinks__src' }, tr('mlinks.source')));
    }).catch(() => { sec.hidden = true; });
    return sec;
}
