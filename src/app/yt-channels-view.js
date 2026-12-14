// « Chaînes YouTube » in Réglages › Musique (views.js viewSettings, both lists): the list's channels (none by
// default) and those he added, each with its picture, its name, its handle, a box and how far its playlist is (« 214 titres ·
// 37 trouvés sur Spotify/SoundCloud »); ticked, a Kaona playlist of its songs (yt-channels.js). « Ajouter une
// chaîne » takes an address or an @handle; « Mettre à jour » looks at every ticked channel again. Rows change in
// place as the work goes (onChange), never the whole page. Its CSS in yt-channels.css (light glass, translucent,
// no blur nor veil; the accent by var(--k-accent)). « BETA » without an accent, in every language.

import { h } from './dom.js';
import { t } from './i18n.js';
import { ytChannels } from './yt-channels.js';
import { playlistIdOf } from './yt-channels-core.js';

if (typeof document !== 'undefined') import('./yt-channels.css').catch(() => {});

export const YT_SECTION_ID = 'yt-channels';
// The service's news go to the section last drawn (a settings page drawn again replaces the one before).
let listening = null;

function statusLine(svc, c) {
    if (!svc.isTicked(c.id)) return '';
    const s = svc.statusOf(c.id);
    if (s.busy) return t('ytch.reading');
    if (s.queued) return t('ytch.queued');
    if (s.error) return t('ytch.feedError');
    if (Number.isFinite(s.count)) return s.count ? t('ytch.counts', { n: s.count, found: s.found || 0 }) : t('ytch.empty');
    return '';
}

/** The section, drawn at once and kept up to date by the service's news. `go` opens a channel's playlist. */
export function ytChannelsSection({ toast = () => {}, go = null } = {}) {
    const svc = ytChannels();
    if (!svc) return null;
    const list = h('div', { class: 'ytch__list', role: 'list' });
    const rows = new Map(); // channel id -> { el, line, box, open, c }
    const tickedCount = h('span', { class: 'ytch__count' });

    function row(c) {
        const box = h('input', { type: 'checkbox', class: 'ytch__box', checked: svc.isTicked(c.id),
            'aria-label': c.name,
            onchange: async (e) => {
                try { await svc.setTicked(c.id, !!e.target.checked); } catch (ex) { toast((ex && ex.message) || String(ex)); }
                paintRow(c);
                paintCount();
            } });
        const line = h('span', { class: 'ytch__line' });
        const avatar = c.thumb
            ? h('img', { class: 'ytch__avatar', src: c.thumb, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => { e.target.replaceWith(h('span', { class: 'ytch__avatar ytch__avatar--none' }, c.name.slice(0, 1).toUpperCase())); } })
            : h('span', { class: 'ytch__avatar ytch__avatar--none' }, c.name.slice(0, 1).toUpperCase());
        const open = h('button', { type: 'button', class: 'ytch__btn ytch__open', hidden: true, onclick: () => { if (go) go('/playlist/' + encodeURIComponent(playlistIdOf(c.id))); } }, t('ytch.openList'));
        const remove = c.custom ? h('button', { type: 'button', class: 'ytch__btn', onclick: async () => { await svc.removeChannel(c.id).catch(() => {}); rebuild(); } }, t('ytch.remove')) : null;
        const el = h('div', { class: 'ytch__row', role: 'listitem' },
            h('label', { class: 'ytch__pick' },
                box, avatar,
                h('span', { class: 'ytch__txt' },
                    h('span', { class: 'ytch__name' }, c.name),
                    c.handle ? h('span', { class: 'ytch__handle' }, c.handle) : null,
                    line)),
            go ? open : null,
            remove);
        rows.set(c.id, { el, line, box, open, c });
        return el;
    }
    function paintRow(c) {
        const r = rows.get(c.id);
        if (!r) return;
        const on = svc.isTicked(c.id);
        r.box.checked = on;
        r.el.classList.toggle('is-on', on);
        r.line.textContent = statusLine(svc, c);
        const s = svc.statusOf(c.id);
        r.el.classList.toggle('is-busy', !!s.busy);
        r.open.hidden = !(on && s.count);
    }
    const paintCount = () => { tickedCount.textContent = t('ytch.ticked', { n: svc.ticked().length }); };
    function rebuild() {
        rows.clear();
        list.replaceChildren(...svc.channels().map(row));
        for (const r of rows.values()) paintRow(r.c);
        paintCount();
    }

    const addInput = h('input', { class: 'ytch__input', type: 'text', inputmode: 'url', autocomplete: 'off', spellcheck: false, placeholder: t('ytch.addPlaceholder'), 'aria-label': t('ytch.addLabel') });
    const addMsg = h('small', { class: 'ytch__msg muted' });
    const addBtn = h('button', { type: 'submit', class: 'ytch__btn' }, t('ytch.addBtn'));
    const addForm = h('form', { class: 'ytch__add', onsubmit: async (e) => {
        e.preventDefault();
        const v = addInput.value.trim();
        if (!v) return;
        addBtn.disabled = true;
        addMsg.textContent = t('ytch.adding');
        try {
            const c = await svc.addChannel(v);
            addInput.value = '';
            addMsg.textContent = '';
            toast(t('ytch.added', { name: c.name }));
            rebuild();
        } catch (ex) {
            addMsg.textContent = ex && ex.code === 'bad' ? t('ytch.addBad') : ex && ex.code === 'handle' ? t('ytch.addHandle') : ex && ex.code === 'unavailable' ? t('ytch.unavailable') : t('ytch.addNotFound');
        } finally { addBtn.disabled = false; }
    } },
        h('span', { class: 'ytch__label' }, t('ytch.addLabel')),
        h('span', { class: 'ytch__addrow' }, addInput, addBtn),
        addMsg);

    const refreshBtn = h('button', { type: 'button', class: 'ytch__btn', onclick: () => { svc.refresh(); paintBusy(); } }, t('ytch.refresh'));
    const paintBusy = () => {
        const busy = svc.busy();
        refreshBtn.disabled = busy || !svc.canFetch() || !svc.ticked().length;
        refreshBtn.textContent = busy ? t('ytch.refreshing') : t('ytch.refresh');
    };

    const section = h('div', { class: 'section ytch', id: YT_SECTION_ID },
        h('div', { class: 'ytch__head' },
            h('h2', { class: 'section__title' }, t('ytch.title'), h('span', { class: 'ytch__beta' }, 'BETA')),
            tickedCount,
            refreshBtn),
        h('p', { class: 'muted ytch__intro' }, t('ytch.intro')),
        svc.canFetch() ? (svc.viaAccount() ? null : h('p', { class: 'muted ytch__intro' }, t('ytch.rssOnly'))) : h('p', { class: 'muted ytch__intro' }, t('ytch.unavailable')),
        addForm,
        list);

    // The service's news: one row repainted (or all of them), while the section is on the page.
    if (listening) listening();
    listening = svc.onChange((id) => {
        if (id) { const r = rows.get(id); if (r) paintRow(r.c); } else for (const r of rows.values()) paintRow(r.c);
        paintCount();
        paintBusy();
    });
    svc.ready.then(() => { rebuild(); paintBusy(); });
    rebuild();
    paintBusy();
    // Opened from the Kaona folder's menu (#/settings?…&yt=1): brought into view.
    try {
        if (typeof location !== 'undefined' && /[?&]yt=1\b/.test(location.hash)) setTimeout(() => section.scrollIntoView({ block: 'start', behavior: 'smooth' }), 80);
    } catch { /* no location */ }
    return section;
}
