// Découvrir: tracks the user's musical neighbours play a lot and the user has
// not heard yet. The neighbours and their listening come from ListenBrainz's
// public API (similar users computed from listening history, then each
// neighbour's most played recordings); nothing is scraped. A Last.fm history
// can be imported into ListenBrainz (listenbrainz.org/settings/import).
//
// The scoring lives in discover-rank.js (pure, tested by scripts/check.mjs).

import { h, art } from './dom.js';
import { icon } from './icons.js';
import { openActionSheet } from './mobile.js';
import { songKey, artistKey, rankDiscoveries } from './discover-rank.js';
import { t } from './i18n.js';
import { queueGesture } from './kit-gestures.js';

const LB = 'https://api.listenbrainz.org/1';
const NEIGHBOURS = 12;
const PER_NEIGHBOUR = 100;
const CACHE_MS = 12 * 3600 * 1000;

async function getJson(fetchImpl, url) {
    const r = await fetchImpl(url, { headers: { Accept: 'application/json' } });
    if (r.status === 204) return null; // stats not computed yet
    if (r.status === 404) throw new Error(t('discover.userNotFound'));
    if (!r.ok) throw new Error(t('discover.httpError', { status: r.status }));
    return r.json();
}

// Everything the screen needs, fetched politely (four requests at a time,
// ListenBrainz allows about thirty per ten seconds). `lastfm`: his Last.fm
// friends as neighbours, as kaona-api computes them (kaona.lastfmNeighbours,
// { neighbours: [{ user_name, similarity }], songs: { name: [...] } }), joined
// to ListenBrainz's similar users; either one alone is enough.
export async function fetchDiscover(user, { fetchImpl = fetch, localPlays = [], lastfm = null } = {}) {
    const u = encodeURIComponent(user || '');
    const sim = user ? await getJson(fetchImpl, `${LB}/user/${u}/similar-users`) : null;
    const neighbours = ((sim && sim.payload) || []).slice(0, NEIGHBOURS).map((n) => ({ ...n, source: 'listenbrainz' }));
    const [mine, myArtists] = user ? await Promise.all([
        getJson(fetchImpl, `${LB}/stats/user/${u}/recordings?range=all_time&count=1000`).catch(() => null),
        getJson(fetchImpl, `${LB}/stats/user/${u}/artists?range=all_time&count=1000`).catch(() => null),
    ]) : [null, null];
    const theirs = {};
    const queue = [...neighbours];
    // His friends: their songs come with them; keyed apart from ListenBrainz names.
    for (const n of (lastfm && lastfm.neighbours) || []) {
        const key = 'lastfm:' + n.user_name;
        neighbours.push({ user_name: key, label: n.user_name, similarity: n.similarity || 0, source: 'lastfm' });
        theirs[key] = ((lastfm.songs && lastfm.songs[n.user_name]) || []).map((s) => ({ ...s, release_name: s.release_name || '' }));
    }
    async function worker() {
        while (queue.length) {
            const n = queue.shift();
            try {
                const d = await getJson(fetchImpl, `${LB}/stats/user/${encodeURIComponent(n.user_name)}/recordings?range=half_yearly&count=${PER_NEIGHBOUR}`);
                theirs[n.user_name] = (d && d.payload && d.payload.recordings) || [];
            } catch { theirs[n.user_name] = []; }
        }
    }
    await Promise.all([worker(), worker(), worker(), worker()]);
    const known = new Set(((mine && mine.payload && mine.payload.recordings) || []).map((r) => songKey(r.artist_name, r.track_name)));
    for (const p of localPlays) known.add(songKey(p.artist, p.title));
    const knownArtists = new Set(((myArtists && myArtists.payload && myArtists.payload.artists) || []).map((a) => artistKey(a.artist_name)));
    for (const p of localPlays) knownArtists.add(artistKey(p.artist));
    return { at: Date.now(), user, neighbours, songs: rankDiscoveries({ neighbours, theirs, known, knownArtists }) };
}

// ----- Screen ---------------------------------------------------------------

export async function viewDiscover({ db, library, player, platform, go, toast, rerender, kaona, radio }) {
    // The ListenBrainz name linked to the account (Réglages › Scrobbling),
    // unless one was typed here.
    let user = await db.settings.get('discover:lb', '');
    // Last.fm linked: his friends are neighbours too (kaona-api, /v1/lastfm/neighbours).
    let friends = false;
    if (kaona && kaona.isSignedIn() && typeof kaona.scrobbleStatus === 'function') {
        try {
            const st = await kaona.scrobbleStatus();
            if (!user) user = (st && st.listenbrainz && st.listenbrainz.user) || '';
            friends = !!(st && st.lastfm && st.lastfm.linked) && typeof kaona.lastfmNeighbours === 'function';
        } catch { /* offline */ }
    }
    const onlyNew = !!(await db.settings.get('discover:onlyNew', false));
    const pageEl = h('div', { class: 'page page--discover' });
    const head = h('div', { class: 'page__head' }, h('h1', { class: 'page__title' }, t('common.discover')));
    pageEl.append(head);

    if (!user && !friends) {
        const input = h('input', { class: 'search', type: 'text', placeholder: t('discover.userPlaceholder'), autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go' });
        pageEl.append(
            h('p', { class: 'muted' }, t('discover.intro')),
            h('form', { class: 'form__row', style: { marginTop: '12px' }, onsubmit: async (e) => { e.preventDefault(); const v = input.value.trim(); if (!v) return; await db.settings.set('discover:lb', v); rerender(); } },
                input, h('button', { class: 'btn btn--primary', type: 'submit' }, t('discover.submit'))),
            h('p', { class: 'muted', style: { fontSize: '12px', marginTop: '14px' } }, t('discover.importHint')));
        return pageEl;
    }

    const fetchImpl = (platform && platform.fetchImpl) || fetch.bind(window);
    let data = await db.settings.get('discover:cache', null);
    const cacheKey = user + (friends ? '|lastfm' : '');
    // v2: the results kept before kaona-api had the friends route lack them.
    const stale = !data || data.v !== 2 || (data.key || data.user) !== cacheKey || Date.now() - data.at > CACHE_MS;
    const body = h('div', { class: 'discover' });
    const refresh = async () => {
        body.replaceChildren(h('p', { class: 'muted' }, t('discover.searching')));
        try {
            const localPlays = (await library.recentPlays(3000)).map((p) => ({ artist: p.track.artist, title: p.track.title }));
            // His friends: missing (an older kaona-api, Last.fm down) is no error, only fewer neighbours.
            const lastfm = friends ? await kaona.lastfmNeighbours().catch(() => null) : null;
            // Without his friends (the call failed), the result is not kept as
            // the full one: the next visit asks again.
            data = { ...(await fetchDiscover(user, { fetchImpl, localPlays, lastfm })), key: friends && !lastfm ? user : cacheKey, v: 2 };
            await db.settings.set('discover:cache', data);
            paint();
        } catch (e) {
            body.replaceChildren(h('div', { class: 'empty' }, h('strong', null, t('discover.unavailable')), String(e.message || e)));
        }
    };
    head.append(h('div', { class: 'page__actions' },
        h('button', { class: 'view-toggle', 'aria-label': t('discover.refresh'), title: t('discover.refresh'), onclick: refresh }, icon('refresh', { size: 18 }) || '↻')));

    function paint() {
        body.replaceChildren();
        if (!data.neighbours.length) {
            // ListenBrainz does not know his listening yet (his history is on
            // Last.fm), and no friend shares his artists: say how to bring it,
            // and offer what Last.fm gives now.
            const friendsNote = friends ? ' ' + t('discover.friendsNote') : '';
            body.append(h('div', { class: 'empty' },
                h('strong', null, user ? t('discover.noNeighbours') : t('discover.noFriendNeighbours')),
                user
                    ? h('p', null, t('discover.noNeighboursText') + friendsNote)
                    : h('p', null, t('discover.addFriends')),
                user ? h('a', { class: 'btn', href: 'https://listenbrainz.org/settings/import/', target: '_blank', rel: 'noopener noreferrer' }, t('discover.importLastfm')) : null,
                radio ? h('p', { style: { marginTop: '16px' } }, t('discover.meanwhile')) : null,
                radio ? h('div', { class: 'form__row', style: { justifyContent: 'center' } },
                    h('button', { class: 'btn btn--primary', onclick: () => radio.discover() }, t('discover.dailyDiscoveries')),
                    h('button', { class: 'btn', onclick: () => radio.daily() }, t('discover.dailyMix'))) : null));
            return;
        }
        const songs = data.songs.filter((s) => !onlyNew || s.newArtist);
        body.append(
            h('div', { class: 'chips' },
                h('button', { class: 'chip' + (onlyNew ? '' : ' is-on'), onclick: async () => { await db.settings.set('discover:onlyNew', false); rerender(); } }, t('common.all')),
                h('button', { class: 'chip' + (onlyNew ? ' is-on' : ''), onclick: async () => { await db.settings.set('discover:onlyNew', true); rerender(); } }, t('discover.newArtistsOnly')),
                user ? h('button', { class: 'chip', onclick: async () => { await db.settings.set('discover:lb', ''); await db.settings.set('discover:cache', null); rerender(); } }, '@' + user) : null),
            h('h2', { class: 'section__title' }, t('discover.neighboursTitle')),
            h('div', { class: 'neighbours' }, data.neighbours.map((n) => {
                const name = n.label || n.user_name;
                const friend = n.source === 'lastfm';
                return h('div', { class: 'neighbour', title: friend ? t('discover.friendTitle') : t('discover.neighbourTitle') },
                    h('span', { class: 'neighbour__orb', style: '--n-h: ' + hue(name) }, name.slice(0, 1).toUpperCase()),
                    h('span', { class: 'neighbour__name' }, name),
                    h('span', { class: 'neighbour__sim' }, (friend ? t('discover.friendPrefix') : '') + t('discover.similarity', { n: Math.round((n.similarity || 0) * 100) })));
            })),
            h('h2', { class: 'section__title', style: { marginTop: '22px' } }, songs.length ? t('discover.toDiscover') : t('discover.nothingNew')),
            h('div', { class: 'shelves' }, songs.map((s) => songRow(s))));
    }

    function songRow(s) {
        const who = s.by.length > 1 ? t('discover.neighbourCount', { n: s.by.length }) : s.by[0];
        return h('button', { class: 'shelf', onclick: () => openSong(s) },
            art(s.cover, { cls: 'shelf__art', alt: '' }),
            h('span', { class: 'shelf__txt' },
                h('span', { class: 'shelf__title' }, s.title),
                h('span', { class: 'shelf__sub' }, `${s.artist} · ${who}${s.newArtist ? t('discover.newArtist') : ''}`)),
            h('span', { class: 'shelf__go', 'aria-hidden': 'true' }, '›'));
    }

    // In the library already (another spelling, an album never played)? Play
    // it. Otherwise: search the library for the artist, or keep a note.
    async function openSong(s) {
        const r = await library.search(s.title + ' ' + s.artist).catch(() => ({ tracks: [] }));
        const hit = (r.tracks || []).find((t) => songKey(t.artist, t.title) === s.key);
        openActionSheet({
            cover: s.cover, title: s.title, sub: `${s.artist}${s.release ? ' · ' + s.release : ''}`,
            items: [
                hit && player && { icon: '▶', label: t('discover.sheet.play'), onclick: () => player.playTracks([hit.id], 0, 'discover', t('common.discover')) },
                hit && player && { icon: '≡', label: t('discover.sheet.addToQueue'), onclick: () => { player.addToQueue([hit.id]); queueGesture(); toast(t('discover.sheet.addedToQueue')); } },
                { icon: '⌕', label: t('discover.sheet.searchArtist', { artist: s.artist }), onclick: () => go('/search?q=' + encodeURIComponent(s.artist)) },
                { icon: '⧉', label: t('discover.sheet.copy'), onclick: () => { navigator.clipboard && navigator.clipboard.writeText(`${s.title} · ${s.artist}`).then(() => toast(t('discover.sheet.copied')), () => toast(t('discover.sheet.copyFailed'))); } },
                { icon: '♪', label: t('discover.sheet.listenedBy', { names: s.by.join(', ') }), onclick: () => {} },
            ],
        });
    }

    pageEl.append(body);
    if (stale) refresh(); else paint();
    return pageEl;
}

function hue(name) {
    let x = 7;
    for (const ch of String(name)) x = (x * 31 + ch.codePointAt(0)) % 360;
    return x;
}
