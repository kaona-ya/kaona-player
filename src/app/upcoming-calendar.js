// Le calendrier des sorties (Lucas, 22 nov. : « les albums de mes artistes, passés — cochés si je les ai écoutés,
// pour voir ce que j'ai raté — et à venir, en calendrier ou frise par mois »). Une frise : les mois à venir en
// haut, puis l'année passée, mois par mois ; chaque sortie passée porte « écouté » ou « pas écouté » (l'historique
// de cet appareil, upcoming.js calendar) ; « Ce que j'ai raté » ne garde que les secondes.

import { h, art } from './dom.js';
import { icon } from './icons.js';
import { t as tr, dateLocale } from './i18n.js';
import { dateLabel, countdown } from './upcoming.js';
import { openExternal } from './attribution.js';

function monthTitle(key) {
    if (/^\d{4}$/.test(key)) return key;
    const [y, m] = key.split('-').map(Number);
    const s = new Date(y, m - 1, 1).toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
}

function card(it, { today, go, platform }) {
    const find = () => go('/search?q=' + encodeURIComponent(`${it.artist} ${it.title}`));
    const mark = it.past
        ? h('span', { class: 'upcal__mark' + (it.heard ? ' is-heard' : '') }, it.heard ? [icon('check', { size: 12 }), ' ' + tr('upcoming.heard')] : tr('upcoming.notHeard'))
        : h('span', { class: 'upcal__mark is-ahead' }, countdown(it.date, today, dateLocale()) || dateLabel(it.date, dateLocale()));
    return h('div', { class: 'upcal__card' + (it.past && !it.heard ? ' is-missed' : '') },
        h('button', { type: 'button', class: 'upcal__art', title: tr('upcoming.find'), onclick: it.past ? find : () => (it.url ? openExternal(platform, it.url) : find()) }, art(it.cover, { cls: 'upcal__img', alt: '' })),
        h('div', { class: 'upcal__title', title: it.title }, it.title),
        h('div', { class: 'upcal__sub' }, it.artist || ''),
        h('div', { class: 'upcal__when' }, dateLabel(it.date, dateLocale())),
        mark);
}

/** Le corps du calendrier : `c` = upcoming.calendar(). */
export function calendarBody(c, { missedOnly = false, go, platform }) {
    const months = (c.months || [])
        .map((m) => ({ ...m, items: missedOnly ? m.items.filter((it) => it.past && !it.heard) : m.items }))
        .filter((m) => m.items.length);
    if (!months.length) return h('div', { class: 'empty' }, h('strong', null, tr('upcoming.calendarEmpty')));
    return h('div', { class: 'upcal' },
        h('p', { class: 'muted upcal__note' }, tr('upcoming.calendarNote')),
        ...months.map((m) => {
            const past = m.items.filter((it) => it.past);
            const heard = past.filter((it) => it.heard).length;
            return h('section', { class: 'upcal__month' + (past.length ? '' : ' is-ahead') },
                h('div', { class: 'upcal__head' },
                    h('h2', { class: 'section__title' }, monthTitle(m.key)),
                    past.length ? h('span', { class: 'muted' }, tr('upcoming.monthCount', { heard, n: past.length })) : null),
                h('div', { class: 'upcal__row' }, m.items.map((it) => card(it, { today: c.today, go, platform }))));
        }));
}
