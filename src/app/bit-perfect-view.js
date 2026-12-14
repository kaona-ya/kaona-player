// Réglages › Bit-perfect (Windows and macOS, engine/): the player's sound goes
// to the card through WASAPI in exclusive mode (a Mac: CoreAudio, hog mode),
// in the file's own format. The
// choice is read at start (host-tauri.js: the player's element is made once),
// hence the restart. While it is on, the engine's own outputs are listed here
// and audioOutputSection greys the equalizer (audio-output-view.js).

import { h } from './dom.js';
import { t } from './i18n.js';

export const BIT_PERFECT_KEY = 'kaona:bit-perfect';

const row = { alignItems: 'center', gap: '12px', marginBottom: '10px' };

export function bitPerfectSection({ platform, toast = () => {}, reload = () => window.location.reload() }) {
    if (!platform || !platform.nativeEngine) return null;
    let on = false;
    try { on = localStorage.getItem(BIT_PERFECT_KEY) === 'on'; } catch { /* private */ }

    // Shown while the choice differs from what plays now.
    const restart = h('div', { class: 'form__row', style: { ...row, display: on === !!platform.bitPerfect ? 'none' : '' } },
        h('span', { class: 'muted' }, t('bitPerfect.restart')),
        h('button', { type: 'button', class: 'btn', onclick: () => reload() }, t('bitPerfect.restartNow')));
    const box = h('input', {
        type: 'checkbox', checked: on,
        onchange: (e) => {
            const want = !!e.target.checked;
            try { if (want) localStorage.setItem(BIT_PERFECT_KEY, 'on'); else localStorage.removeItem(BIT_PERFECT_KEY); } catch { /* private */ }
            restart.style.display = want === !!platform.bitPerfect ? 'none' : '';
            toast(t('bitPerfect.restart'), 4000);
        },
    });

    // The engine's outputs (WASAPI), in place of the page's while it plays.
    let outBox = null;
    if (platform.bitPerfect && typeof platform.engineDevices === 'function') {
        outBox = h('div', { class: 'form__row', style: row }, h('span', null, t('bitPerfect.output')));
        (async () => {
            let list = [];
            try { list = await platform.engineDevices(); } catch { list = []; }
            const cur = typeof platform.engineDevice === 'function' ? platform.engineDevice() : '';
            const select = h('select', {
                class: 'select', 'aria-label': t('bitPerfect.output'), style: { maxWidth: '340px' },
                onchange: async (e) => {
                    const id = e.target.value;
                    const name = (list.find((d) => d.id === id) || {}).name || '';
                    try { await platform.setEngineDevice(id); } catch { /* the engine says it in its log */ }
                    toast(id ? t('bitPerfect.outputOn', { name }) : t('bitPerfect.outputOnDefault'));
                },
            },
                h('option', { value: '' }, t(platform.os === 'macos' ? 'bitPerfect.outputDefaultMac' : 'bitPerfect.outputDefault')),
                ...list.filter((d) => d && d.id).map((d) => h('option', { value: d.id, selected: d.id === cur }, d.name || d.id)));
            outBox.replaceChildren(h('span', null, t('bitPerfect.output')), select);
        })();
    }

    return h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('bitPerfect.title')),
        h('label', { class: 'check' }, box, ' ' + t(platform.os === 'macos' ? 'bitPerfect.labelMac' : 'bitPerfect.label')),
        h('p', { class: 'muted', style: { fontSize: '12px', margin: '2px 0 12px' } }, t('bitPerfect.note')),
        restart,
        outBox);
}
