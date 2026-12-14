// « Ajouter à l'écran d'accueil » (Android): an icon that plays an album or a
// playlist with one tap, as Siri and Shortcuts do on the iPhone. Android asks
// the user first (KaonaShortcuts.kt, command pin-shortcut).
import { thumb } from './dom.js';
import { t as tr } from './i18n.js';

// An item of a « … » sheet, or null where there is no such thing.
export function homeShortcutItem(platform, { kind, id, title, sub = '', cover = '' }) {
    if (!platform || platform.os !== 'android' || typeof platform.audioCommand !== 'function' || !id) return null;
    return {
        icon: '⌂',
        label: tr('views.addToHome'),
        sub: tr('views.addToHomeSub'),
        onclick: () => platform.audioCommand('pin-shortcut', { kind, id, title, sub, cover: cover ? thumb(cover, 300) : '' }),
    };
}
