// The « Partager » button of the pages (artist, song, album, playlist): views.js asks this module for it, and the
// menu itself (share-menu.js, with its CSS) is set by app.js. Nothing set (the Node checks, the phone for now), no
// button. `getCard` is called at the click: () → a card of share-card.js (or a Promise of one).

import { h } from './dom.js';
import { t } from './i18n.js';
import { icon } from './icons.js';

let handler = null;

export function setShareHandler(fn) { handler = typeof fn === 'function' ? fn : null; }

/** Is « Partager » set (the menu exists)? A phone's sheets ask before showing their line. */
export function canShare() { return !!handler; }

/** The share menu without a button to hang it on (a phone's « … » sheet): it opens as a sheet at the bottom. */
export function openShare(getCard) { if (handler && typeof getCard === 'function') handler(null, getCard); }

export function shareButton(getCard, { cls = 'btn kshare-hero' } = {}) {
    if (!handler || typeof getCard !== 'function') return null;
    return h('button', {
        type: 'button', class: cls + ' kshare-btn', title: t('kshare.button'), 'aria-label': t('kshare.button'), 'aria-haspopup': 'menu',
        onclick: (e) => { e.stopPropagation(); handler(e.currentTarget, getCard); },
    }, icon('share', { size: 18 }));
}

// The messages' pieces shown outside their panel (inbox.js sets them): a profile's « Message » and « ⋯ »
// (profile-view.js), Réglages › Kaolu Account's blocked people (views.js). Nothing set: nothing shown.
let inbox = null;
export function setInboxHooks(hooks) { inbox = hooks && typeof hooks === 'object' ? hooks : null; }
export function profileMessageActions(person, opts) { try { return inbox && inbox.profileActions ? inbox.profileActions(person, opts) : []; } catch { return []; } }
export function inboxEntryRow() { try { return inbox && inbox.entryRow ? inbox.entryRow() : null; } catch { return null; } }
/** His profile's round « Messages » button, with the unread count (a phone; null elsewhere or without messages). */
export function inboxEntryButton() { try { return inbox && inbox.entryButton ? inbox.entryButton() : null; } catch { return null; } }
export function blockedPeopleSection() { try { return inbox && inbox.blockedSection ? inbox.blockedSection() : null; } catch { return null; } }
