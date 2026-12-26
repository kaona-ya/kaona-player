// « Télécharger pour écouter hors ligne » in the player bar, right after the
// sleep timer's moon (desktop; Lucas, 20 Nov.): the song playing kept on this
// device as a playlist's ⤓ does (library.downloadTracks, offline-keep.js).
// Three looks: an arrow in a ring (not here), the ring turning (coming down),
// a full disc with a tick (here: a click asks, then removes it). Only for a
// song a server of his can give as a file (source 'sub', no streaming
// service), as downloadTracks takes; hidden otherwise. The bar is drawn by
// the player: the button goes in once it is there, and again if it is
// redrawn (as bar-sleep.js).

import { h } from './dom.js';
import { t, onLangChange } from './i18n.js';
import { askConfirm } from './dialog.js';

const RING = '<circle cx="12" cy="12" r="8.5"/>';
const ARROW = '<path d="M12 7.8v7.4M8.9 12.1 12 15.2l3.1-3.1"/>';
const SVG = {
    off: `<svg class="k-offbtn__i" viewBox="0 0 24 24" aria-hidden="true">${RING}${ARROW}</svg>`,
    busy: `<svg class="k-offbtn__i" viewBox="0 0 24 24" aria-hidden="true"><circle class="k-offbtn__track" cx="12" cy="12" r="8.5"/><circle class="k-offbtn__arc" cx="12" cy="12" r="8.5"/>${ARROW}</svg>`,
    on: '<svg class="k-offbtn__i" viewBox="0 0 24 24" aria-hidden="true"><circle class="k-offbtn__disc" cx="12" cy="12" r="8.5"/><path class="k-offbtn__tick" d="m8.4 12.3 2.6 2.6 4.6-5.2"/></svg>',
};

export function setupBarOffline({ bar, library, getPlayer, toast }) {
    if (!bar || !library || !library.canDownload) return { paint: () => {} };
    let btn = null;
    let shown = '';               // the state drawn: '', 'off', 'busy' or 'on', with the song's id
    const busy = new Set();       // songs coming down

    const current = () => {
        const p = getPlayer();
        const id = p ? p.state().track || '' : '';
        if (!id) return null;
        const tr = library.getTrackSync(id) || (typeof p.getTrack === 'function' ? p.getTrack(id) : null);
        return { id, track: tr };
    };
    const eligible = (tr) => !!(tr && tr.source === 'sub' && !tr.service);

    function paint() {
        if (!btn) return;
        const cur = current();
        const state = !cur || !eligible(cur.track) ? '' : busy.has(cur.id) ? 'busy' : library.isOffline(cur.id) ? 'on' : library.mayDownload(cur.id) ? 'off' : '';
        const sig = state + '|' + (cur ? cur.id : '');
        if (sig === shown) return; // nothing to write: the bar's observer is not woken for nothing
        shown = sig;
        btn.hidden = !state;
        if (!state) return;
        btn.innerHTML = SVG[state];
        btn.classList.toggle('is-on', state === 'on');
        btn.classList.toggle('is-busy', state === 'busy');
        btn.setAttribute('aria-pressed', state === 'on' ? 'true' : 'false');
        btn.setAttribute('aria-busy', state === 'busy' ? 'true' : 'false');
        const title = state === 'on' ? t('views.offline.isHere', { label: (cur.track && cur.track.title) || '' })
            : state === 'busy' ? t('views.album.downloading')
                : t('views.offline.download');
        btn.title = title;
        btn.setAttribute('aria-label', title);
    }

    async function click() {
        const cur = current();
        if (!cur || !eligible(cur.track) || busy.has(cur.id)) return;
        const { id, track } = cur;
        if (library.isOffline(id)) {
            if (!await askConfirm(t('views.offline.removeConfirm', { label: track.title || '' }), { light: true })) return;
            await library.removeOffline([id]);
            toast(t('views.offline.removed'));
            paint();
            return;
        }
        busy.add(id);
        paint();
        try {
            const r = await library.downloadTracks([id]);
            const ok = r && (r.done || r.skipped);
            toast(r && r.refused ? t('offline.refused') : ok ? t('views.offline.available') : t('views.offline.doneFailed', { n: 0, failed: 1 }));
        } catch (e) {
            toast(t('views.offline.failed', { msg: (e && e.message) || e }));
        }
        busy.delete(id);
        paint();
    }

    function place() {
        if (btn && bar.contains(btn)) { paint(); return; }
        // Lucas (20 Nov.): right of the sleep timer's moon (bar-sleep.js), else after « + ».
        const anchor = bar.querySelector('.k-sleepbtn') || bar.querySelector('[data-mu="add-current"]');
        if (!anchor) return;
        btn = h('button', { type: 'button', class: 'mu-ib k-offbtn', onclick: (e) => { e.stopPropagation(); click(); } });
        shown = '';
        anchor.after(btn);
        paint();
    }

    place();
    // The bar redrawn, or its song changed (its title is rewritten): placed again, painted again.
    if (typeof MutationObserver !== 'undefined') new MutationObserver(place).observe(bar, { childList: true, subtree: true });
    library.onChange((what) => { if (what === 'offline') paint(); });
    onLangChange(() => { shown = ''; paint(); });
    return { paint };
}
