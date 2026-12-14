// Journal: Historique and the album journal in one place (Lucas, 18 Nov.: « ça devrait pas être un seul
// onglet Journal qui fait également historique, avec une pilule pour différencier les albums notés ou mis en
// favori »). Three pills over the same page: Écoutes (history-view.js, #/recent), Albums notés
// (album-journal-view.js, #/journal), Albums favoris (album-likes.js, #/journal/liked). Each view keeps its
// own page; its title becomes « Journal » and the pills go under it.

import { h } from './dom.js';
import { t } from './i18n.js';
import { viewHistory } from './history-view.js';
import { viewAlbumJournal } from './album-journal-view.js';
import { albumCard } from './views.js';
import { albumLikeKey, likedAlbumKeys } from './album-likes.js';

const TABS = [['listens', 'journal.tab.listens', '/recent'], ['rated', 'journal.tab.rated', '/journal'], ['liked', 'journal.tab.liked', '/journal/liked']];

function likedPage({ library, go }) {
    const byKey = new Map();
    for (const a of library.albums()) { const k = albumLikeKey(a); if (!byKey.has(k)) byKey.set(k, a); }
    const list = likedAlbumKeys().map((k) => byKey.get(k)).filter(Boolean);
    return h('div', { class: 'page page--journal-liked' },
        h('div', { class: 'page__head' }, h('h1', { class: 'page__title' }, t('journal.title')), h('span', { class: 'page__count' }, String(list.length))),
        list.length
            ? h('div', { class: 'grid' }, list.map((a) => albumCard(a, go, library)))
            : h('div', { class: 'empty' }, h('strong', null, t('journal.likedEmpty')), t('journal.likedEmptySub')));
}

export async function viewJournal(ctx, tab = 'listens') {
    const page = tab === 'rated' ? await viewAlbumJournal(ctx) : tab === 'liked' ? likedPage(ctx) : await viewHistory(ctx);
    const head = page.querySelector(':scope > .page__head');
    const title = head && head.querySelector('.page__title');
    if (title) title.textContent = t('journal.title');
    const pills = h('div', { class: 'chips journal-tabs', role: 'tablist' },
        TABS.map(([k, label, route]) => h('button', { type: 'button', role: 'tab', class: 'chip' + (k === tab ? ' is-on' : ''), 'aria-selected': k === tab ? 'true' : 'false', onclick: () => { if (k !== tab) ctx.go(route); } }, t(label))));
    if (head) head.after(pills); else page.prepend(pills);
    page.classList.add('page--journal-all');
    return page;
}
