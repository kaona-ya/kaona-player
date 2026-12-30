// Réglages › Raccourcis: the shortcuts the user added (user-shortcuts.js), each to change or to remove, « Nouveau
// raccourci », then the keys the application answers to.

import { h } from './dom.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { shortcutList, keyElements } from './shortcuts-help.js';
import { labelOf } from './user-shortcuts.js';

export function shortcutsSettings({ platform, userShortcuts }) {
    if (platform.mobile) return null;
    const mac = platform.os === 'macos';
    const builtIn = h('div', { class: 'sc-list' }, shortcutList({ desktop: !!platform.desktop, mac }).map(([keys, what]) =>
        h('div', { class: 'sc-row' }, h('span', { class: 'sc-row__what' }, what), h('span', { class: 'sc-row__keys' }, keyElements(keys)))));
    const mine = h('div', { class: 'sc-list' });
    const draw = () => {
        const list = userShortcuts ? userShortcuts.list() : [];
        mine.replaceChildren(...(list.length ? list.map((b) => {
            const why = userShortcuts.failure(b.id);
            return h('div', { class: 'sc-row' },
                h('span', { class: 'sc-row__what' }, b.label,
                    h('small', { class: 'muted' }, b.global ? t('shortcuts.scopeAll') : t('shortcuts.scopeApp')),
                    why ? h('small', { class: 'sc-row__warn' }, t(why === 'taken' ? 'shortcuts.taken' : 'shortcuts.refused')) : null),
                h('span', { class: 'sc-row__keys' }, keyElements(labelOf(b.accel, mac))),
                h('button', { type: 'button', class: 'btn btn--mini', 'aria-label': t('shortcuts.edit') + ' : ' + b.label, onclick: () => userShortcuts.edit(b) }, t('shortcuts.edit')),
                h('button', { type: 'button', class: 'btn btn--mini', 'aria-label': t('common.delete') + ' : ' + b.label, onclick: () => userShortcuts.remove(b.id) }, t('common.delete')));
        }) : [h('p', { class: 'muted sc-empty' }, t('shortcuts.empty'))]));
    };
    draw();
    if (userShortcuts) userShortcuts.onChange(draw);
    return h('div', { class: 'section', id: 'settings-shortcuts' },
        h('h2', { class: 'section__title' }, t('shortcuts.title')),
        h('p', { class: 'muted section__sub' }, t('shortcuts.sub')),
        mine,
        userShortcuts ? h('div', { class: 'sc-new' }, h('button', { type: 'button', class: 'btn', onclick: () => userShortcuts.openPicker() }, icon('plus', { size: 16 }), h('span', null, t('shortcuts.new')))) : null,
        h('h3', { class: 'sc-sub' }, t('shortcuts.builtIn')),
        builtIn);
}
