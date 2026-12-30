// Réglages › Icône (iPhone): Kaona's orb in another colour, or the colour of
// the cover playing. iOS only switches between icons built into the app
// (Assets.xcassets: AppIcon, AppIcon-Blue…), never a picture made on the
// fly: no cover as the icon, the nearest orb instead. iOS shows its own
// notice at each switch and refuses it in the background, so « Suivre la
// pochette » switches in the foreground only, and not more than every few
// minutes. Kept on this device (kaona:app-icon), never synced.

import { h } from './dom.js';
import { coverHue } from './accent.js';
import { t } from './i18n.js';
import { PLAYER_NAME } from '../config/brand.js';

const KEY = 'kaona:app-icon';
const AUTO = 'auto';
const FOLLOW_GAP_MS = 5 * 60 * 1000;
// [native name, label key, hue] ('': the pink orb, the app's own icon).
export const ICONS = [
    ['', 'appIcon.pink', 330], ['AppIcon-Red', 'appIcon.red', 356], ['AppIcon-Gold', 'appIcon.gold', 38],
    ['AppIcon-Green', 'appIcon.green', 150], ['AppIcon-Cyan', 'appIcon.cyan', 188], ['AppIcon-Blue', 'appIcon.blue', 215],
    ['AppIcon-Violet', 'appIcon.violet', 272], ['AppIcon-Night', 'appIcon.night', null],
];

// Kaolu Player's own icon is not the pink orb: Music's rose melting into Video's indigo, as on
// Windows (Lucas, 13 nov.). Its entry is named after the app there, in every language.
const inKaonaPlayer = () => { try { return typeof window !== 'undefined' && window.parent !== window && !!window.parent.kaonaPlayer; } catch { return false; } };
const read = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
const write = (v) => { try { localStorage.setItem(KEY, v); } catch { /* private mode */ } };

/// The orb nearest a cover's colour: a grey or dark one (no colour found) is the night one.
export function nearestIcon(hsl) {
    if (!hsl) return 'AppIcon-Night';
    const [hue, s, l] = hsl;
    if (s < 0.18 || l < 0.12) return 'AppIcon-Night';
    let best = '';
    let gap = Infinity;
    for (const [name, , at] of ICONS) {
        if (at == null) continue;
        const d = Math.min(Math.abs(hue - at), 360 - Math.abs(hue - at));
        if (d < gap) { gap = d; best = name; }
    }
    return best;
}

let send = null;
let shown = null;     // the icon asked last, this session
let lastSwitch = 0;
function apply(name) {
    if (!send || name === shown) return;
    shown = name;
    lastSwitch = Date.now();
    send({ type: 'icon', name });
}

export function setupAppIcon({ platform }) {
    if (!platform || platform.os !== 'ios' || typeof platform.updateWidget !== 'function') return null;
    send = (msg) => platform.updateWidget(msg).catch(() => {});
    const v = read();
    if (v !== AUTO) apply(v);
    return {
        /// The cover playing changed (app.js): followed when asked.
        async onCover(url) {
            if (read() !== AUTO || !url) return;
            if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
            if (shown != null && Date.now() - lastSwitch < FOLLOW_GAP_MS) return;
            apply(nearestIcon(await coverHue(url).catch(() => null)));
        },
    };
}

/// Its row in Réglages (iPhone only).
export function appIconSettings(platform, onCover) {
    if (!platform || platform.os !== 'ios') return null;
    const select = h('select', {
        class: 'select', 'aria-label': t('appIcon.title'), title: t('appIcon.title'),
        onchange: (e) => {
            const v = e.target.value;
            write(v);
            if (v === AUTO) { shown = null; if (onCover) onCover(); } else apply(v);
        },
    }, [...ICONS.map(([name, key]) => [name, name === '' && inKaonaPlayer() ? PLAYER_NAME : t(key)]), [AUTO, t('appIcon.follow')]]
        .map(([k, label]) => h('option', { value: k, selected: k === read() ? true : null }, label)));
    return h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('appIcon.title')),
        h('p', { class: 'muted' }, t('appIcon.sub')),
        h('div', { class: 'form__row' }, select));
}
