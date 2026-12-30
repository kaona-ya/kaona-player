// Les titres manquants retrouvés (Lucas, 22 nov.) : dans la fenêtre « X titres manquants » d'une copie Kaona d'une
// playlist Spotify (views.js openGaps), « Trouver des équivalents » cherche chaque titre ailleurs :
//   1. ses sources et le catalogue Spotify (une autre sortie du même titre), comme le repli (library.findAlternatives) ;
//   2. SoundCloud (son catalogue) ;
//   3. Deezer (sa recherche publique) : le titre y existe, il est gardé par son nom et lu par le repli ;
//   4. YouTube, seulement quand il le demande (ses recherches sont comptées).
// Chaque équivalent trouvé a son « Valider » ; « Tout valider » les prend tous. Un titre validé entre dans la copie à
// sa place, sans repartir vers Spotify, et reste son « jumeau » (spotify-mirror.js keepEquivalent) : la copie
// suivante depuis Spotify ne le compte plus comme manquant.

import { h } from './dom.js';
import { t } from './i18n.js';
import { matchScore, normalizeTitle, fold } from './match.js';
import { keepEquivalent } from './spotify-mirror.js';

/** The best of a list of songs for a missing one (pure): the highest matchScore above 0, or null. */
export function bestMatch(item, candidates) {
    let best = null;
    let score = 0;
    for (const c of candidates || []) {
        const s = matchScore({ title: item.title, artist: item.artist, durationMs: item.durationMs || 0 }, c);
        if (s > score) { score = s; best = c; }
    }
    return best;
}

/** Deezer's answer (search/track) as songs (pure). */
export function deezerSongs(d) {
    return ((d && Array.isArray(d.data)) ? d.data : []).filter((x) => x && x.title && x.artist).map((x) => ({
        title: x.title, artist: x.artist.name || '', album: (x.album && x.album.title) || '', cover: (x.album && (x.album.cover_big || x.album.cover_medium)) || '',
        durationMs: (Number(x.duration) || 0) * 1000, deezer: String(x.id || ''),
    }));
}

/** A YouTube song for a missing one (pure): one whose title holds the song's title, and its artist when known. */
export function youtubeMatch(item, tracks) {
    const want = normalizeTitle(item.title);
    const who = fold(String(item.artist || '').split(/,|&/)[0]);
    return (tracks || []).find((x) => x && x.title && normalizeTitle(x.title).includes(want) && (!who || fold(x.title + ' ' + (x.artist || '')).includes(who))) || null;
}

export function createGapFill({ library, db, playlistId, fetchImpl = null, toast = () => {}, onKept = () => {} }) {
    const found = new Map(); // item -> { id, title, artist, label } | null (nothing found) | 'busy'
    const slots = new Map(); // item -> its element in the row
    let youtube = false;

    async function search(it) {
        const named = library.namedTrack({ title: it.title, artist: it.artist, album: it.album || '', cover: it.cover || '' });
        // 1. His sources and Spotify's catalogue.
        try {
            const alts = await library.findAlternatives(named, { remote: true, spotify: true });
            const own = (alts || []).map((a) => a.track).find((x) => x && x.id && x.id !== it.id && x.source !== 'youtube' && !String(x.id).startsWith('named:'));
            if (own) return { id: own.id, title: own.title, artist: own.artist, label: library.sourceLabel ? library.sourceLabel(own) : '' };
        } catch { /* the next */ }
        // 2. SoundCloud.
        try {
            const groups = await library.searchCatalogs(`${String(it.artist || '').split(/,|&/)[0].trim()} ${it.title}`, { kinds: ['soundcloud'] });
            const sc = bestMatch(it, groups.flatMap((g) => g.tracks || []));
            if (sc) return { id: sc.id, title: sc.title, artist: sc.artist, label: 'SoundCloud' };
        } catch { /* the next */ }
        // 3. Deezer: the song exists there; kept by its name, played by the fallback.
        if (fetchImpl) {
            try {
                const r = await fetchImpl('https://api.deezer.com/search/track?limit=10&q=' + encodeURIComponent(`${String(it.artist || '').split(/,|&/)[0].trim()} ${it.title}`), { headers: { Accept: 'application/json' } });
                const dz = r.ok ? bestMatch(it, deezerSongs(await r.json())) : null;
                if (dz) {
                    const g = library.namedTrack({ title: dz.title, artist: dz.artist, album: dz.album, cover: dz.cover, durationMs: dz.durationMs });
                    if (g) return { id: g.id, title: dz.title, artist: dz.artist, label: 'Deezer' };
                }
            } catch { /* the next */ }
        }
        // 4. YouTube, asked.
        if (youtube && typeof library.searchYouTube === 'function') {
            try {
                const yt = youtubeMatch(it, await library.searchYouTube(`${it.artist || ''} ${it.title}`));
                if (yt) return { id: yt.id, title: yt.title, artist: yt.artist || '', label: 'YouTube' };
            } catch { /* nothing */ }
        }
        return null;
    }

    function paintSlot(it) {
        const el = slots.get(it);
        if (!el) return;
        const f = found.get(it);
        if (f === undefined) { el.replaceChildren(); return; }
        if (f === 'busy') { el.replaceChildren(h('span', { class: 'gf-wait' }, t('gapFill.searching'))); return; }
        if (!f) { el.replaceChildren(h('span', { class: 'gf-none' }, t('gapFill.none'))); return; }
        const ok = h('button', { type: 'button', class: 'pl-gaps__btn gf-ok' }, t('gapFill.keep'));
        ok.onclick = () => keep(it, ok);
        el.replaceChildren(...(f.label ? [h('span', { class: 'gf-src' }, f.label)] : []), h('span', { class: 'gf-found', title: f.title + ' - ' + f.artist }, h('b', null, f.title), f.artist ? ' · ' + f.artist : ''), ok);
    }
    async function keep(it, btn) {
        const f = found.get(it);
        if (!f || f === 'busy') return false;
        if (btn) btn.disabled = true;
        try {
            if (String(f.id).startsWith('named:') && typeof library.armNamed === 'function') library.armNamed(f.id);
            const ok = await keepEquivalent({ library, db, playlistId, item: it, trackId: f.id });
            if (!ok) { if (btn) btn.disabled = false; return false; }
            found.delete(it);
            onKept(it);
            return true;
        } catch (e) { toast(e.message || String(e)); if (btn) btn.disabled = false; return false; }
    }

    // The bar above the list: search, then « Tout valider », then YouTube for what is left.
    const findBtn = h('button', { type: 'button', class: 'pl-gaps__btn gf-find' }, t('gapFill.find'));
    const allBtn = h('button', { type: 'button', class: 'pl-gaps__btn gf-all', hidden: true }, t('gapFill.keepAll'));
    const ytBtn = h('button', { type: 'button', class: 'pl-gaps__btn gf-yt', hidden: true }, t('gapFill.youtube'));
    const bar = h('div', { class: 'gf-bar' }, findBtn, allBtn, ytBtn);
    let items = [];
    async function run(list) {
        findBtn.disabled = true; ytBtn.disabled = true;
        for (const it of list) { found.set(it, 'busy'); paintSlot(it); }
        // Two at a time: the servers and Spotify answer in a few seconds each.
        let i = 0;
        const worker = async () => { while (i < list.length) { const it = list[i++]; let f = null; try { f = await search(it); } catch { f = null; } found.set(it, f); paintSlot(it); } };
        await Promise.all([worker(), worker()]);
        const hits = items.filter((it) => found.get(it) && found.get(it) !== 'busy').length;
        const misses = items.filter((it) => found.get(it) === null).length;
        allBtn.hidden = hits < 2;
        allBtn.textContent = t('gapFill.keepAllN', { n: hits });
        ytBtn.hidden = youtube || !misses || typeof library.searchYouTube !== 'function';
        findBtn.hidden = true;
        toast(hits ? t('gapFill.foundN', { n: hits, total: list.length }) : t('gapFill.foundNone'));
    }
    findBtn.onclick = () => run(items.filter((it) => it.title && it.why !== 'removed'));
    ytBtn.onclick = () => { youtube = true; ytBtn.hidden = true; run(items.filter((it) => found.get(it) === null)); };
    allBtn.onclick = async () => {
        allBtn.disabled = true;
        let n = 0;
        for (const it of items.filter((x) => found.get(x) && found.get(x) !== 'busy')) if (await keep(it, null)) n++;
        toast(t('gapFill.keptN', { n }));
        allBtn.hidden = true;
    };

    return {
        /** The bar, given the items shown. */
        bar(list) { items = list.slice(); findBtn.hidden = !items.some((it) => it.title && it.why !== 'removed'); return bar; },
        /** A row's place for its equivalent. */
        slot(it) { const el = h('div', { class: 'gf-slot' }); slots.set(it, el); paintSlot(it); return el; },
        search, keep,
    };
}
