// What a small window answers, and what is said of a download: words only, no page (views.js, mobile.js,
// bar-offline.js).

import { t } from './i18n.js';

/// What was typed: null when nothing was, unless nothing is an answer (`empty`: an account without a password).
export function sheetAnswer(value, { type = 'text', empty = false } = {}) {
    const typed = type === 'password' ? value : value.trim();
    return typed || (empty ? '' : null);
}

/// The result of library.downloadTracks. `ready` and `failed`: what the page says when the server refused
/// nothing. All refused: said once; some: how many came, were refused, failed.
export function downloadSaid(r, { ready, failed }) {
    if (!r.refused) return r.failed ? failed : ready;
    if (!r.done && !r.failed && !r.skipped) return t('offline.refused');
    return [
        r.done && t('offline.partDone', { n: r.done }),
        t('offline.partRefused', { n: r.refused }),
        r.failed && t('offline.partFailed', { n: r.failed }),
    ].filter(Boolean).join(' · ');
}
