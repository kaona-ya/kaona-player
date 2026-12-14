// « Titres manquants »: the songs of his Spotify playlists that his own
// servers (Jellyfin, Subsonic, files) do not have, playlist by playlist, to
// know what to add to them. Each song is looked for once on the servers
// (library.localCopy; a « none » is kept a week on the device), with the
// progress shown; then one section per playlist, the most incomplete first,
// a filter, and the whole list to copy (title — artist).

import { h, art, thumb } from './dom.js';
import { t as tr } from './i18n.js';

const own = (alt) => !!alt && alt.source !== 'youtube' && !alt.service;

export async function viewMissing({ library, toast, go }) {
    const pageEl = h('div', { class: 'page page--missing' });
    const head = h('div', { class: 'page__head' }, h('h1', { class: 'page__title' }, tr('missingView.title')));
    const intro = h('p', { class: 'muted missing__intro' }, tr('missingView.intro'));
    const status = h('div', { class: 'missing__status' }, tr('missingView.searching'));
    const body = h('div', { class: 'missing__body' });
    pageEl.append(head, intro, status, body);

    const groups = library.playlistGroups().filter((g) => g.kind === 'spotify');
    const lists = groups.flatMap((g) => g.playlists).filter((p) => !p.locked && p.count > 0);
    if (!lists.length) {
        status.replaceChildren(tr('missingView.noPlaylists'));
        return pageEl;
    }
    // Once the page is on screen (it is left: the search stops).
    setTimeout(() => run().catch((e) => { status.textContent = tr('missingView.error', { msg: e.message || e }); }), 30);
    return pageEl;

    async function run() {
        // The songs of each playlist.
        const per = [];
        for (const p of lists) {
            if (!pageEl.isConnected && per.length) return;
            try { per.push({ p, tracks: await library.serverPlaylistTracks(p.id) }); } catch { /* skipped */ }
        }
        const all = [...new Set(per.flatMap((x) => x.tracks.map((t) => t.id)))];
        // Each song looked for once on the servers, two at a time.
        let done = 0;
        let i = 0;
        const worker = async () => {
            while (i < all.length) {
                if (!pageEl.isConnected) return;
                const id = all[i++];
                await library.localCopy(id).catch(() => null);
                done++;
                if (done % 10 === 0 || done === all.length) status.textContent = tr('missingView.progress', { done, total: all.length });
            }
        };
        await Promise.all([worker(), worker()]);
        if (!pageEl.isConnected) return;
        render(per);
    }

    function render(per) {
        const rows = per.map(({ p, tracks }) => {
            const missing = tracks.filter((t) => !own(library.activeAlternative(t)) && !(t.source === 'sub' && !t.service));
            return { p, total: tracks.length, missing };
        }).filter((r) => r.missing.length)
            .sort((a, b) => b.missing.length / b.total - a.missing.length / a.total || b.missing.length - a.missing.length);
        const uniq = new Map();
        for (const r of rows) for (const t of r.missing) uniq.set(t.id, t);
        if (!rows.length) {
            status.replaceChildren(h('strong', null, tr('missingView.nothing')), tr('missingView.nothingText'));
            return;
        }
        status.replaceChildren(h('strong', null, tr('missingView.count', { n: uniq.size })), tr('missingView.inPlaylists', { n: rows.length }));
        const filter = h('input', { class: 'search missing__filter', type: 'search', placeholder: tr('missingView.filter'), autocapitalize: 'off', autocorrect: 'off' });
        const copy = h('button', { class: 'btn', onclick: async () => {
            const text = [...uniq.values()].map((t) => `${t.title} — ${t.artist}${t.album ? ` (${t.album})` : ''}`).sort().join('\n');
            try { await navigator.clipboard.writeText(text); toast(tr('missingView.copied')); } catch { toast(tr('missingView.copyFailed')); }
        } }, tr('missingView.copy'));
        const sections = rows.map(({ p, total, missing }) => {
            const pct = Math.round(((total - missing.length) / total) * 100);
            const list = h('ol', { class: 'missing__list' }, missing.map((t) => h('li', { 'data-q': `${t.title} ${t.artist} ${t.album || ''}`.toLowerCase() },
                art(thumb(t.cover || '', 96), { cls: 'missing__art', alt: '' }),
                h('span', { class: 'missing__txt' }, h('span', { class: 'missing__title' }, t.title), h('small', null, [t.artist, t.album].filter(Boolean).join(' · '))))));
            return h('details', { class: 'missing__group', open: rows.length <= 3 },
                h('summary', null,
                    art(thumb(p.cover || '', 120), { cls: 'missing__cover', alt: '' }),
                    h('span', { class: 'missing__head' },
                        h('span', { class: 'missing__name' }, p.title),
                        h('small', null, tr('missingView.groupSub', { n: missing.length, total, pct })),
                        h('span', { class: 'missing__bar' }, h('i', { style: `width:${pct}%` }))),
                    h('button', { class: 'missing__open', 'aria-label': tr('missingView.open'), onclick: (e) => { e.preventDefault(); go('/server-playlist/' + encodeURIComponent(p.id)); } }, '›')),
                list);
        });
        filter.addEventListener('input', () => {
            const q = filter.value.trim().toLowerCase();
            for (const li of body.querySelectorAll('.missing__list li')) li.hidden = !!q && !li.dataset.q.includes(q);
            for (const d of body.querySelectorAll('.missing__group')) {
                const any = [...d.querySelectorAll('li')].some((li) => !li.hidden);
                d.hidden = !any;
                if (q && any) d.open = true;
            }
        });
        body.replaceChildren(h('div', { class: 'missing__tools' }, filter, copy), ...sections);
    }
}
