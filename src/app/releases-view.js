// « Nouveautés » (#/new): what came out lately where Lucas listens, by
// source. SoundCloud: the songs of the accounts he follows and what they
// repost (/me/feed/tracks: labels and crews pushing newcomers), the last 30
// days. Spotify: the albums and singles of the artists he likes there
// (library.spotifyReleases, once a day). The page notes when it was opened;
// Home's card says how many came since (seenAt). What was found last is kept
// on the device (`releases:kept`, with the songs' snapshots): the page shows
// it at once and reads the sources again behind (Lucas, 3 Nov.: thirty
// seconds with nothing on screen).
//
// « Prochainement » (upcoming-view.js, Lucas, 13 Nov.) is this page's second
// tab: what his artists announced; once out, MusicBrainz's ones come back
// here, under « Sorties de tes artistes » (releasedSection).

import { followedNames } from './artist-follow.js';
import { h } from './dom.js';
import { trackRows } from './views.js';
import { t as tr, dateLocale } from './i18n.js';
import { releaseTabs, releasedSection } from './upcoming-view.js';
import { releaseKey } from './upcoming.js';

const SEEN = 'releases:seen';
const KEPT = 'releases:kept';
const DAYS = 30;
const DAY = 86400000;

function ago(ts) {
    const d = Math.floor((Date.now() - ts) / DAY);
    if (d <= 0) return tr('releasesView.today');
    if (d === 1) return tr('releasesView.yesterday');
    if (d < 7) return tr('releasesView.daysAgo', { n: d });
    return new Date(ts).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' });
}

// His artists for Spotify, most listened first: Last.fm these 3 months, then of all time.
async function artistNames(kaona) {
    // The artists he follows (artist-follow.js) first: their releases are searched whatever Last.fm says.
    const followed = followedNames();
    if (!kaona || !kaona.isSignedIn || !kaona.isSignedIn()) return followed;
    const [recent, all] = await Promise.all(['3month', 'overall'].map((period) => kaona.lastfmStats({ period }).catch(() => ({ artists: [] }))));
    return [...new Set([...followed, ...[...(recent.artists || []), ...(all.artists || [])].map((a) => a.name).filter(Boolean)])];
}

/// What is new, by source: { soundcloud: [track], spotify: [track] }, latest first.
/// SoundCloud's, when the night made them (prepared-mixes.js): no request.
export async function newReleases(library, kaona, db = null, prepared = null) {
    const since = Date.now() - DAYS * DAY;
    const [soundcloud, spotify] = await Promise.all([
        Promise.resolve().then(async () => { const ready = prepared ? await prepared.releases().catch(() => null) : null; return ready && ready.length ? ready : library.soundcloudFeed(); }).then((list) => list.filter((t) => t.createdAt && t.createdAt >= since && (!t.access || t.access === 'playable'))).catch(() => []),
        Promise.resolve().then(() => (typeof library.spotifyReleases === 'function' ? artistNames(kaona).then((names) => library.spotifyReleases({ names })) : [])).then((list) => list.filter((t) => t.createdAt && t.createdAt >= since)).catch(() => []),
    ]);
    soundcloud.sort((a, b) => b.createdAt - a.createdAt);
    spotify.sort((a, b) => b.createdAt - a.createdAt);
    if (db && db.settings && typeof db.settings.set === 'function' && (soundcloud.length || spotify.length)) {
        const snaps = {};
        for (const t of [...soundcloud, ...spotify]) snaps[t.id] = (typeof library.trackSnapshot === 'function' && library.trackSnapshot(t.id)) || t;
        db.settings.set(KEPT, { at: Date.now(), soundcloud: soundcloud.map((t) => t.id), spotify: spotify.map((t) => t.id), snaps }).catch(() => {});
    }
    return { soundcloud, spotify };
}

/// What was found last, kept on the device, its songs found again; null when nothing is kept.
export async function keptReleases(library, db) {
    if (!db || !db.settings || typeof db.settings.get !== 'function') return null;
    const k = await Promise.resolve(db.settings.get(KEPT, null)).catch(() => null);
    if (!k || !k.snaps) return null;
    const back = (id) => library.getTrackSync(id) || (k.snaps[id] && typeof library.adoptSnapshot === 'function' ? library.adoptSnapshot(id, k.snaps[id]) : null) || k.snaps[id] || null;
    return { at: k.at, soundcloud: (k.soundcloud || []).map(back).filter(Boolean), spotify: (k.spotify || []).map(back).filter(Boolean) };
}

/// How many came since the page was last opened (Home's card).
export async function unseenCount(library, db, kaona) {
    const seen = Number(await db.settings.get(SEEN, 0)) || 0;
    const r = (await keptReleases(library, db)) || await newReleases(library, kaona, db);
    return [...r.soundcloud, ...r.spotify].filter((t) => t.createdAt > seen).length;
}

export async function viewReleases({ library, player, toast, db, kaona, prepared = null, upcoming = null, go = null, platform = null }) {
    const seen = Number(await db.settings.get(SEEN, 0)) || 0;
    await db.settings.set(SEEN, Date.now());
    const fresh = (ts) => (ts > seen ? tr('releasesView.fresh') : '');
    const count = h('span', { class: 'page__count', hidden: true });
    const body = h('div');
    const status = h('p', { class: 'muted' }, tr('releasesView.reading'));
    // The Spotify releases shown, so « Sorties de tes artistes » does not repeat them.
    let spotifyKeys = new Set();
    const pageEl = h('div', { class: 'page page--releases' },
        h('div', { class: 'page__head' }, h('h1', { class: 'page__title' }, tr('releasesView.title')), count),
        upcoming ? releaseTabs('new') : null,
        h('p', { class: 'muted' }, tr('releasesView.intro', { days: DAYS })),
        body,
        releasedSection({ upcoming, go, platform }, () => spotifyKeys));
    let shownSig = '';
    const draw = (r) => {
        const sc = r.soundcloud.map((t) => ({ ...t, album: ago(t.createdAt) + fresh(t.createdAt) }));
        const sp = r.spotify.map((t) => ({ ...t, album: `${t.album || ''} · ${ago(t.createdAt)}${fresh(t.createdAt)}` }));
        spotifyKeys = new Set(r.spotify.map((t) => releaseKey({ artist: t.albumArtist || t.artist, title: t.album })));
        const sig = [...sc, ...sp].map((t) => t.id).join();
        if (sig === shownSig) return;
        shownSig = sig;
        const total = sc.length + sp.length;
        count.textContent = String(total);
        count.hidden = !total;
        body.replaceChildren(
            h('div', { class: 'section' },
                h('h2', { class: 'section__title' }, tr('releasesView.scTitle')),
                sc.length
                    ? trackRows({ tracks: sc, ctx: { key: 'releases:soundcloud', title: tr('releasesView.scCtx') }, library, player, toast, covers: true })
                    : h('p', { class: 'muted' }, tr('releasesView.scEmpty'))),
            h('div', { class: 'section' },
                h('h2', { class: 'section__title' }, tr('releasesView.spTitle')),
                sp.length
                    ? trackRows({ tracks: sp, ctx: { key: 'releases:spotify', title: tr('releasesView.spCtx') }, library, player, toast, covers: true })
                    : h('p', { class: 'muted' }, tr('releasesView.spEmpty'))));
    };
    // What was kept at once; the sources read again behind, the page follows.
    const kept = await keptReleases(library, db).catch(() => null);
    if (kept && (kept.soundcloud.length || kept.spotify.length)) draw(kept); else body.append(status);
    newReleases(library, kaona, db, prepared).then((r) => { if (pageEl.isConnected || !shownSig) draw(r); }).catch((e) => { if (!shownSig) status.textContent = tr('mixView.error', { msg: e.message || e }); });
    return pageEl;
}
