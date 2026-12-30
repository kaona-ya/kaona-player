// The main window's keyboard: Spotify's own shortcuts where Kaona has the
// same action, YouTube-style seek keys (←/→ ±5 s, Shift+←/→ or J ±10 s, 0–9
// to jump to 0 %–90 % of the track, M to mute), Ctrl/⌘+K for the command
// palette, and « ? » that lists them all. The full-screen « en cours » keeps
// its own (space, N, P, M, arrows: music-player.js).

import { h } from './dom.js';
import { t, onLangChange } from './i18n.js';
import { volumeHud } from './kit-gestures.js';

const typingIn = (e) => {
    const t = e.target;
    const tag = (t && t.tagName) || '';
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable);
};

// On a Mac, Spotify's Ctrl is ⌘ (Ctrl + arrows switch desktops there).
export const isMac = (platform) => !!platform && platform.os === 'macos';

/** A shortcut as its keys: « Ctrl + ↑ / ↓ » → ['Ctrl', '↑', '/', '↓'] (the « / » and « – » between keys are
 *  text, not keys); « + » only joins them. A phrase without those separators is one piece. */
export function keyParts(text) {
    const out = [];
    if (String(text || '').trim() === '/') return [{ key: '/' }];
    for (const piece of String(text || '').split(/\s\+\s|(\s[/–]\s)/)) {
        if (piece === undefined || piece === '') continue;
        const sep = piece.trim();
        out.push(sep === '/' || sep === '–' ? { text: sep } : { key: piece.trim() });
    }
    return out;
}

/** The keys as small separate keys (<kbd>), the separators between them as plain text. */
export function keyElements(text) {
    return keyParts(text).map((p) => (p.key ? h('kbd', null, p.key) : h('span', { class: 'keys__sep' }, p.text)));
}

/** Ctrl and Shift, written the way this language's keyboards do. */
export function keyWords() {
    const [ctrl = 'Ctrl', shift = 'Shift'] = String(t('shortcutsHelp.miniKeys')).split(' + ');
    return { ctrl, shift };
}

export function shortcutList({ desktop, mac = false }) {
    const mod = mac ? '⌘' : keyWords().ctrl;
    return [
        [t('shortcutsHelp.space'), t('shortcutsHelp.playPause')],
        ['← / →', t('shortcutsHelp.seek')],
        ['0 – 9', t('shortcutsHelp.jump')],
        ['M', t('shortcutsHelp.mute')],
        [`${mod} + →`, t('shortcutsHelp.next')],
        [`${mod} + ←`, t('shortcutsHelp.prev')],
        [`${mod} + ↑ / ↓`, t('shortcutsHelp.volume')],
        [`${mod} + K`, t('shortcutsHelp.palette')],
        [mac ? t('shortcutsHelp.slashOrCmdF') : '/', t('shortcutsHelp.search')],
        ['L', t('shortcutsHelp.lyrics')],
        ['?', t('shortcutsHelp.thisList')],
        ...(desktop ? [
            [mac ? '⌘ + ⇧ + M' : t('shortcutsHelp.miniKeys'), t('shortcutsHelp.mini')],
            [mac ? t('shortcutsHelp.macMediaKeys') : t('shortcutsHelp.mediaKeys'), mac ? t('shortcutsHelp.macMedia') : t('shortcutsHelp.media')],
        ] : []),
        [t('shortcutsHelp.nowPlaying'), t('shortcutsHelp.nowPlayingKeys')],
    ];
}

// Pure helper for YouTube-style seek and mute shortcuts on the active player.
export function handleYoutubeSeekKey(p, key, { shiftKey = false, memory = null } = {}) {
    if (!p || typeof p.state !== 'function') return false;
    const st = p.state() || {};
    const cur = typeof p.time === 'function' ? Number(p.time()) || 0 : Number(st.time) || 0;
    const dur = Number(st.duration) || (st.trackData && Number(st.trackData.durationMs) / 1000) || 0;

    if (key === 'ArrowLeft' || key === 'ArrowRight') {
        if (!st.track || typeof p.seek !== 'function') return false;
        const step = (shiftKey ? 10 : 5) * (key === 'ArrowLeft' ? -1 : 1);
        const next = dur > 0 ? Math.max(0, Math.min(dur, cur + step)) : Math.max(0, cur + step);
        p.seek(next);
        return true;
    }
    if (key === 'j' || key === 'J') {
        if (!st.track || typeof p.seek !== 'function') return false;
        p.seek(Math.max(0, cur - 10));
        return true;
    }
    if (!shiftKey && key >= '0' && key <= '9') {
        if (!st.track || !(dur > 0) || typeof p.seek !== 'function') return false;
        const pct = Number(key) / 10;
        p.seek(Math.max(0, Math.min(dur, Math.round(dur * pct * 10) / 10)));
        return true;
    }
    if (key === 'm' || key === 'M') {
        if (typeof p.setVolume !== 'function') return false;
        const now = Number.isFinite(Number(st.volume)) ? Number(st.volume) : 1;
        if (now > 0) {
            if (memory) memory.lastVolume = now;
            p.setVolume(0);
            volumeHud(0, true);
        } else {
            const restore = memory && memory.lastVolume > 0 ? memory.lastVolume : 0.8;
            p.setVolume(restore);
            volumeHud(restore);
        }
        return true;
    }
    return false;
}

/** The level « M » gives back, shared by every way to mute. */
export const volumeMemory = { lastVolume: 0.8 };
/** The volume, a step louder or softer, with the kit's square that shows it. */
export function stepVolume(p, by) {
    const v = Number(p.state().volume);
    const next = Math.max(0, Math.min(1, Math.round(((Number.isFinite(v) ? v : 1) + by) * 10) / 10));
    p.setVolume(next);
    volumeHud(next);
}

export function setupShortcuts({ getPlayer, platform, onOpenPalette = null }) {
    let veil = null;
    let prevFocus = null;
    const close = () => {
        if (!veil) return;
        veil.remove();
        veil = null;
        if (prevFocus && typeof prevFocus.focus === 'function') {
            try { prevFocus.focus(); } catch { /* gone */ }
        }
        prevFocus = null;
    };
    function open() {
        const prev = document.activeElement;
        close();
        prevFocus = prev;
        const closeBtn = h('button', { class: 'btn btn--mini', onclick: close }, t('common.close'));
        veil = h('div', { class: 'keys-veil', onclick: (e) => { if (e.target === veil) close(); } },
            h('div', { class: 'keys', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('shortcutsHelp.title') },
                h('div', { class: 'keys__head' }, h('strong', null, t('shortcutsHelp.title')), closeBtn),
                h('dl', { class: 'keys__list' }, shortcutList({ desktop: !!platform.desktop, mac: isMac(platform) }).flatMap(([k, what]) => [h('dt', null, ...keyElements(k)), h('dd', null, what)]))));
        document.body.append(veil);
        closeBtn.focus();
    }

    // Réglages › Langue: an open list closes (« ? » shows it again).
    onLangChange(close);
    const mac = isMac(platform);
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && veil) { e.preventDefault(); close(); return; }
        const mod = mac ? e.metaKey : e.ctrlKey;
        if (mod && !e.shiftKey && !e.altKey && (e.key === 'k' || e.key === 'K') && typeof onOpenPalette === 'function') {
            e.preventDefault();
            onOpenPalette();
            return;
        }
        if (typingIn(e) || e.altKey || (mac ? e.ctrlKey : e.metaKey)) return;
        // The full-screen « en cours » handles its own keys first.
        if (e.defaultPrevented || document.querySelector('.mp-npfs.is-on') || document.querySelector('.cmd-palette-veil')) return;
        const p = getPlayer();
        if (e.key === '?') { e.preventDefault(); veil ? close() : open(); return; }
        if (!p) return;
        const tag = (e.target && e.target.tagName) || '';
        const interactive = tag === 'BUTTON' || tag === 'SUMMARY' || tag === 'A' || (e.target && e.target.getAttribute && e.target.getAttribute('role') === 'button');
        if (e.key === ' ' && !mod && !interactive) { e.preventDefault(); p.toggle(); return; }
        if (!mod) {
            if (handleYoutubeSeekKey(p, e.key, { shiftKey: e.shiftKey, memory: volumeMemory })) {
                e.preventDefault();
            }
            return;
        }
        if (e.key === 'ArrowRight') { e.preventDefault(); p.next(); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); p.prev(); }
        else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            stepVolume(p, e.key === 'ArrowUp' ? 0.1 : -0.1);
        }
    });
}
