// « Remplacer par… »: the sheet where the user sees what stands, or could
// stand, for a track, picks another copy, refuses one, or keeps the track as
// it is. YouTube is searched only on demand here (a search costs 100 units of
// the day's 10,000), unless its answer is already in the cache.

import { h, fmtTime } from './dom.js';
import { t as tr, onLangChange } from './i18n.js';

export function openReplaceSheet({ id, library, toast, getPlayer, restart }) {
    const t = library.getTrackSync(id);
    if (!t) return;
    const prev = document.activeElement;
    document.querySelectorAll('dialog.sheet').forEach((d) => d.remove());
    const dlg = h('dialog', { class: 'sheet sheet--wide' });
    const close = () => {
        offLang();
        try { dlg.close(); } catch { /* closed */ }
        dlg.remove();
        if (prev && typeof prev.focus === 'function') { try { prev.focus(); } catch { /* gone */ } }
    };
    // A new language closes the sheet (it is opened again in the new one).
    const offLang = onLangChange(() => close());
    const isCurrent = () => { const p = getPlayer(); return !!p && p.state().track === id; };
    // A new choice for the track that plays applies at once.
    const applied = (msg) => {
        toast(msg);
        if (isCurrent() && restart) restart(id);
        close();
    };

    const time = (ms) => (ms ? fmtTime(ms / 1000) : '');
    const choice = library.choiceFor(id);
    const active = library.activeAlternative(t);
    const status = h('div', { class: 'sheet__status' });
    if (choice && choice.none) status.append(tr('replaceSheet.status.never'));
    else if (active) status.append(tr('replaceSheet.status.active', { source: library.sourceLabel(active), how: choice && !choice.auto ? tr('replaceSheet.status.yourChoice') : tr('replaceSheet.status.automatic'), track: `${active.title}${active.artist ? ' · ' + active.artist : ''}` }));
    else if (!library.isPlayable(t)) status.append(tr('replaceSheet.status.unplayable'));
    else status.append(tr('replaceSheet.status.from', { source: library.sourceLabel(t) }));

    const item = (alt, label, extra = null) => h('div', { class: 'alt' },
        alt.cover ? h('img', { class: 'alt__art', src: alt.cover, alt: '', loading: 'lazy' }) : h('span', { class: 'alt__art art--empty', 'aria-hidden': 'true' }, '♪'),
        h('span', { class: 'alt__txt' },
            h('strong', null, alt.title),
            h('small', null, [label, alt.artist, time(alt.durationMs)].filter(Boolean).join(' · ')),
            extra),
        h('span', { class: 'alt__acts' },
            active && active.id === alt.id
                ? h('span', { class: 'alt__on' }, tr('replaceSheet.alt.current'))
                : h('button', { class: 'btn btn--mini btn--primary', type: 'button', onclick: () => { library.chooseAlternative(id, alt.id); applied(tr('replaceSheet.alt.chosen', { title: t.title, source: label })); } }, tr('replaceSheet.alt.choose')),
            h('button', { class: 'btn btn--mini', type: 'button', title: tr('replaceSheet.alt.refuseTitle'), onclick: () => { library.refuseAlternative(id, alt.id); applied(tr('replaceSheet.alt.refused')); } }, tr('replaceSheet.alt.refuse'))));

    const sources = h('div', { class: 'sheet__list' }, h('p', { class: 'muted sheet__p' }, tr('replaceSheet.sources.searching')));
    library.findAlternatives(t, { remote: true }).then((found) => {
        sources.replaceChildren();
        if (!found.length) sources.append(h('p', { class: 'muted sheet__p' }, tr('replaceSheet.sources.none')));
        for (const r of found) sources.append(item(r.track, r.label));
    }).catch((e) => { sources.replaceChildren(h('p', { class: 'muted sheet__p' }, tr('replaceSheet.sources.error', { msg: e.message || e }))); });

    let ytBlock = null;
    if (library.youtubeOn) {
        const list = h('div', { class: 'sheet__list' });
        const show = (vids) => {
            list.replaceChildren();
            if (!vids.length) list.append(h('p', { class: 'muted sheet__p' }, tr('replaceSheet.yt.none')));
            for (const r of vids) {
                list.append(item(r.track, 'YouTube',
                    h('a', { class: 'alt__link', href: r.track.url, target: '_blank', rel: 'noopener noreferrer', onclick: (e) => e.stopPropagation() }, tr('replaceSheet.yt.watch'))));
            }
        };
        const search = async (force) => {
            list.replaceChildren(h('p', { class: 'muted sheet__p' }, tr('replaceSheet.yt.searching')));
            try { show(await library.youtubeAlternatives(t, { strict: false, force })); } catch (e) { list.replaceChildren(h('p', { class: 'form__error sheet__p' }, e.message || String(e))); }
        };
        let cached = false;
        const btn = h('button', { class: 'btn btn--mini', type: 'button', onclick: () => search(cached) }, tr('replaceSheet.yt.search'));
        ytBlock = h('div', null, h('div', { class: 'sheet__sub' }, tr('replaceSheet.yt.title'), btn), list);
        // A song already searched shows its videos at once, for free.
        library.youtube.readCache().then(() => {
            cached = !!library.youtube.cached(t);
            if (cached) { btn.textContent = tr('replaceSheet.yt.again'); search(false); }
            else list.append(h('p', { class: 'muted sheet__p' }, tr('replaceSheet.yt.cost')));
        }).catch(() => {});
    }

    // h() skips null children; append() would write "null".
    dlg.append(...[
        h('div', { class: 'sheet__head' }, tr('replaceSheet.head', { title: t.title }), h('small', null, [t.artist, library.sourceLabel(t)].filter(Boolean).join(' · '))),
        status,
        h('div', { class: 'sheet__sub' }, tr('replaceSheet.inSources')),
        sources,
        ytBlock,
        h('div', { class: 'sheet__new' },
            h('button', { class: 'btn', type: 'button', title: tr('replaceSheet.auto.title'), onclick: () => { library.clearChoice(id); applied(tr('replaceSheet.auto.done')); } }, tr('replaceSheet.auto.label')),
            h('button', { class: 'btn', type: 'button', title: tr('replaceSheet.never.title'), onclick: () => { library.keepOriginal(id); applied(tr('replaceSheet.never.done')); } }, tr('replaceSheet.never.label')),
            h('button', { class: 'btn', type: 'button', onclick: close }, tr('common.close'))),
    ].filter(Boolean));
    dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dlg);
    dlg.showModal();
}
