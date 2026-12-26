// The credits on screen (credits.js): « Crédits » under an album's songs, a
// block in a song's technical sheet (mobile.js openTrackInfoSheet, through
// setTrackInfoExtra), and a person's page, #/person/<name>?mb=<MBID>: what the
// library has with their credits, « Produit par … », « Mixé par … » (Lucas,
// 13 Nov.: he wants to find music by its producers and engineers). The page is
// built from what the device kept: each album opened adds to it, nothing is
// asked for it.

import { h, art } from './dom.js';
import { t as tr } from './i18n.js';
import { albumCredits, NOTE_KEYS, albumKey } from './credits.js';
import { albumCard } from './views.js';
import { openExternal } from './attribution.js';
import './credits.css';

const MB_SITE = 'https://musicbrainz.org';
const SHOWN = 12; // people of a role before « + n »

// Literal keys, so the i18n test checks each one.
const ROLE_LABEL = {
    producer: () => tr('credits.role.producer'),
    mix: () => tr('credits.role.mix'),
    mastering: () => tr('credits.role.mastering'),
    engineer: () => tr('credits.role.engineer'),
    recording: () => tr('credits.role.recording'),
    writer: () => tr('credits.role.writer'),
    composer: () => tr('credits.role.composer'),
    lyricist: () => tr('credits.role.lyricist'),
    arranger: () => tr('credits.role.arranger'),
    remixer: () => tr('credits.role.remixer'),
    performer: () => tr('credits.role.performer'),
};
const ROLE_BY = {
    producer: (name) => tr('credits.by.producer', { name }),
    mix: (name) => tr('credits.by.mix', { name }),
    mastering: (name) => tr('credits.by.mastering', { name }),
    engineer: (name) => tr('credits.by.engineer', { name }),
    recording: (name) => tr('credits.by.recording', { name }),
    writer: (name) => tr('credits.by.writer', { name }),
    composer: (name) => tr('credits.by.composer', { name }),
    lyricist: (name) => tr('credits.by.lyricist', { name }),
    arranger: (name) => tr('credits.by.arranger', { name }),
    remixer: (name) => tr('credits.by.remixer', { name }),
    performer: (name) => tr('credits.by.performer', { name }),
};
const NOTE_LABEL = {
    executive: () => tr('credits.note.executive'),
    co: () => tr('credits.note.co'),
    additional: () => tr('credits.note.additional'),
    assistant: () => tr('credits.note.assistant'),
};
export const roleLabel = (role) => (ROLE_LABEL[role] ? ROLE_LABEL[role]() : role);
const noteLabel = (note) => (NOTE_KEYS.includes(note) && NOTE_LABEL[note] ? NOTE_LABEL[note]() : note);

/// The route of a person's page.
export function personRoute({ name, mbid = '' }) {
    return '/person/' + encodeURIComponent(name) + (mbid ? '?mb=' + encodeURIComponent(mbid) : '');
}

// « Mike Dean (co) · 3 titres »: a person, a link to their page.
function personEl(p, { total = 0, go, showTracks = true }) {
    const extra = [];
    if (p.notes && p.notes.length) extra.push(p.notes.slice(0, 3).map(noteLabel).join(', '));
    if (showTracks && !p.album && p.tracks > 0 && total > 1 && p.tracks < total) extra.push(tr('common.trackCount', { n: p.tracks }));
    return h('button', {
        type: 'button', class: 'credit-person', title: p.name,
        onclick: () => go(personRoute(p)),
    }, h('span', { class: 'credit-person__name' }, p.name), extra.length ? h('small', { class: 'credit-person__note' }, extra.join(' · ')) : null);
}

function peopleEls(people, opts) {
    const els = people.slice(0, SHOWN).map((p) => personEl(p, opts));
    if (people.length > SHOWN) {
        const more = h('button', { type: 'button', class: 'credit-person credit-person--more', onclick: () => more.replaceWith(...people.slice(SHOWN).map((p) => personEl(p, opts))) }, tr('credits.more', { n: people.length - SHOWN }));
        els.push(more);
    }
    return els;
}

function sourcesLine(entry, platform) {
    const parts = [];
    const mbUrl = entry.mb ? `${MB_SITE}/release/${entry.mb}` : entry.rec ? `${MB_SITE}/recording/${entry.rec}` : '';
    for (const s of entry.src || []) {
        if (s === 'musicbrainz') parts.push(mbUrl ? h('a', { href: mbUrl, onclick: (e) => { e.preventDefault(); openExternal(platform, mbUrl); } }, 'MusicBrainz ↗') : 'MusicBrainz');
        else if (s === 'discogs') parts.push('Discogs');
        else parts.push(tr('credits.server') + (s === 'jellyfin' ? ' (Jellyfin)' : ''));
    }
    if (!parts.length) return null;
    const line = h('p', { class: 'muted credits__src' }, tr('credits.sources', { list: '' }));
    parts.forEach((p, i) => { if (i) line.append(' · '); line.append(p); });
    return line;
}

/// « Crédits » under an album's songs. Null for what has none to ask
/// (a SoundCloud playlist).
export function albumCreditsSection(album, tracks, { credits, go, platform = null }) {
    if (!credits || !album || !album.title || album.service === 'soundcloud') return null;
    const body = h('div', { class: 'credits__body' }, h('p', { class: 'muted credits__wait' }, tr('credits.loading')));
    const sec = h('section', { class: 'section credits', 'aria-live': 'polite' }, h('h2', { class: 'section__title' }, tr('credits.title')), body);
    const again = (label) => h('button', { type: 'button', class: 'btn btn--mini credits__again', onclick: () => { body.replaceChildren(h('p', { class: 'muted credits__wait' }, tr('credits.loading'))); load(true); } }, label);
    function paint(entry) {
        const groups = albumCredits(entry);
        if (!groups.length) {
            // MusicBrainz off and nothing from the servers: no section at all.
            if (!entry || !entry.mbAsked) { sec.hidden = true; return; }
            const mbUrl = entry.mb ? `${MB_SITE}/release/${entry.mb}` : '';
            body.replaceChildren(
                h('p', { class: 'muted' }, entry.retry ? tr('credits.failed') : tr('credits.none')),
                h('div', { class: 'credits__acts' },
                    again(tr('credits.retry')),
                    mbUrl ? h('button', { type: 'button', class: 'chip', onclick: () => openExternal(platform, mbUrl) }, tr('credits.contribute') + ' ↗') : null));
            return;
        }
        const total = (entry.tracks || []).length;
        const src = sourcesLine(entry, platform);
        body.replaceChildren(
            h('dl', { class: 'credits__list' }, groups.map((g) => h('div', { class: 'credits__row' },
                h('dt', null, roleLabel(g.role)),
                h('dd', null, peopleEls(g.people, { total, go }))))),
            ...(src ? [src] : []));
    }
    function load(force) {
        credits.forAlbum(album, tracks, { force }).then(paint).catch(() => { body.replaceChildren(h('p', { class: 'muted' }, tr('credits.failed')), again(tr('credits.retry'))); });
    }
    load(false);
    return sec;
}

/// The credits block of a song's technical sheet. `go` leaves the sheet
/// (it closes on a new page).
export function trackCreditsBlock(track, { credits, go }) {
    if (!credits || !track || !track.title) return null;
    const body = h('div', { class: 'credits-sheet__body' }, h('p', { class: 'muted' }, tr('credits.loading')));
    const el = h('div', { class: 'credits-sheet' }, h('div', { class: 'credits-sheet__title' }, tr('credits.title')), body);
    credits.forTrack(track).then(({ entry, list }) => {
        if (!list.length) {
            if (!entry || !entry.mbAsked) { el.hidden = true; return; }
            body.replaceChildren(h('p', { class: 'muted' }, entry.retry ? tr('credits.failed') : tr('credits.none')));
            return;
        }
        // The song's own people first, then, once, those of the whole album.
        body.replaceChildren(...list.map((g) => {
            const own = g.people.filter((p) => p.tracks > 0);
            const wide = g.people.filter((p) => !p.tracks);
            return h('div', { class: 'credits-sheet__row' },
                h('span', { class: 'credits-sheet__role' }, roleLabel(g.role)),
                h('span', { class: 'credits-sheet__people' },
                    peopleEls(own, { go, showTracks: false }),
                    wide.length ? h('small', { class: 'credits-sheet__scope' }, tr('credits.albumWide')) : null,
                    peopleEls(wide, { go, showTracks: false })));
        }));
    }).catch(() => { el.hidden = true; });
    return el;
}

// The library's album behind a kept one: one of the ids it was seen with,
// else the same artist and title among the albums.
function libraryAlbum(library, it, byKey) {
    for (const id of it.ids || []) { const a = library.albumById(id); if (a) return a; }
    return byKey.get(it.key) || null;
}

/// A person's page: what the library has with their credits, by role.
export async function viewPerson(name, { credits, library, go, platform }, query = null) {
    const mbid = (query && typeof query.get === 'function' && query.get('mb')) || '';
    const found = credits ? await credits.person({ name, mbid }).catch(() => []) : [];
    const byKey = new Map();
    if (found.length && library && typeof library.albums === 'function') {
        for (const a of library.albums()) { const k = albumKey(a.artist, a.title); if (k && !byKey.has(k)) byKey.set(k, a); }
    }
    const roles = [...new Set(found.flatMap((it) => it.roles))];
    const card = (it, role) => {
        const a = it.recording ? null : libraryAlbum(library, it, byKey);
        const songs = it.album.includes(role) ? [] : it.tracks.filter((x) => x.roles.includes(role)).map((x) => x.title);
        const el = a
            ? albumCard(a, go, library)
            : h('button', { type: 'button', class: 'card', title: it.title, onclick: () => go('/search?q=' + encodeURIComponent(`${it.artist} ${it.title}`)) },
                art('', { alt: it.title }),
                h('div', { class: 'card__title' }, it.title),
                h('div', { class: 'card__sub' }, it.artist || ''));
        if (songs.length && !it.recording) el.append(h('div', { class: 'card__sub person__songs', title: songs.join(' · ') }, songs.slice(0, 4).join(' · ') + (songs.length > 4 ? ' …' : '')));
        return el;
    };
    const mbUrl = mbid ? `${MB_SITE}/artist/${mbid}` : '';
    return h('div', { class: 'page page--person' },
        h('div', { class: 'page__head' },
            h('h1', { class: 'page__title' }, name),
            found.length ? h('span', { class: 'page__count' }, String(found.length)) : null,
            mbUrl ? h('div', { class: 'page__actions' }, h('button', { type: 'button', class: 'btn', onclick: () => openExternal(platform, mbUrl) }, tr('credits.person.onMb') + ' ↗')) : null),
        roles.length ? h('p', { class: 'muted person__roles' }, roles.map(roleLabel).join(' · ')) : null,
        h('p', { class: 'muted' }, tr('credits.person.sub')),
        found.length
            ? roles.map((role) => h('div', { class: 'section' },
                h('h2', { class: 'section__title' }, ROLE_BY[role] ? ROLE_BY[role](name) : role),
                h('div', { class: 'grid' }, found.filter((it) => it.roles.includes(role)).map((it) => card(it, role)))))
            : h('div', { class: 'empty' }, h('strong', null, tr('credits.person.empty', { name }))));
}
