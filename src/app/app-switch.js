// « Musique | Vidéo » (Lucas, 12 nov., an essay on Windows): Kaona Music and
// Kaona Video stay two apps and behave as the two modes of one
// (docs/PONT-MUSIQUE-VIDEO.md). Two segments under the brand, in the sidebar:
// « Vidéo » opens Kaona Video where this window is, and this window goes to
// the tray once Kaona Video is there (app_switch.rs), the music going on.
// Shown only where Kaona Video answers its link: never a dead button.
// Both apps are called « Kaolu Player » in their top left corner (Lucas,
// 12 nov.), with or without the button: one app to the eye, the segments say
// which of its two modes this is.
// One sound at a time: the music starting says so, Kaona Video pauses its film.

import { h } from './dom.js';
import { t } from './i18n.js';

// The name Kaona Music and Kaona Video both wear beside the orb.
export { PLAYER_NAME } from '../config/brand.js';

export function createAppSwitch({ platform, toast = () => {}, onChange = () => {} }) {
    const host = platform && platform.appSwitch ? platform.appSwitch : null;
    let available = false;
    let busy = false;
    let wasPlaying = false;
    // Each place that shows the two segments (the sidebar; a phone's top bar,
    // whose drawer holds the sidebar too): all painted, those gone forgotten.
    let els = [];

    const paint = () => {
        els = els.filter((el) => el.isConnected !== false);
        for (const el of els) el.classList.toggle('is-busy', busy);
    };
    const failed = () => { busy = false; paint(); toast(t('app.switch.failed'), 5000); };

    // Kaona Video installed or removed since: the button comes or goes.
    async function refresh() {
        if (!host) return false;
        const now = !!(await host.available().catch(() => false));
        if (now !== available) { available = now; onChange(); }
        return available;
    }

    async function go() {
        if (!host || busy) return;
        busy = true;
        paint();
        // "done" or "failed" comes later (onResult): Kaona Video closed takes a few
        // seconds to open. A host that says nothing more (a phone, where the
        // other app is in front at once) is done as soon as it has gone.
        try {
            await host.go();
            if (typeof host.onResult !== 'function') { busy = false; paint(); }
        } catch { failed(); refresh(); }
    }

    // The two segments, or null where there is no Kaona Video to go to.
    function control() {
        els = els.filter((el) => el.isConnected !== false);
        if (!host || !available) return null;
        const el = h('div', { class: 'k-switch' + (busy ? ' is-busy' : ''), role: 'group', 'aria-label': t('app.switch.label') },
            h('button', { type: 'button', class: 'k-switch__seg is-on', 'aria-pressed': 'true' }, t('app.switch.music')),
            h('button', { type: 'button', class: 'k-switch__seg', 'aria-pressed': 'false', title: t('app.switch.toVideo'), onclick: go }, t('app.switch.video')));
        els.push(el);
        return el;
    }

    // The player's state at each change: only a start (or a resume) is said.
    function onPlayer(playing) {
        const now = !!playing;
        // Not on a phone: there the system pauses the other app's sound itself.
        if (host && typeof host.playing === 'function' && now && !wasPlaying) host.playing().catch(() => {});
        wasPlaying = now;
    }

    async function start() {
        if (!host) return;
        if (typeof host.onResult === 'function') {
            await host.onResult((result) => {
                if (result === 'failed') failed();
                else { busy = false; paint(); }
            }).catch(() => {});
        }
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('focus', () => { refresh(); });
        // The iPhone: back from the home screen (Kaona Video installed or removed).
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
        await refresh();
    }

    return { start, refresh, control, go, onPlayer, get available() { return available; }, get busy() { return busy; } };
}
