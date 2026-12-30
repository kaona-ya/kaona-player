// The shortcuts the user adds: a key combination for a function of the application (app-actions.js, Réglages ›
// Raccourcis › « Nouveau raccourci ») or for a place of the interface (right click › « Ajouter un raccourci… »: a menu
// entry, a tab, a button). In the app by default; « Partout » makes it global (a computer).
// They are kept in the browser's storage, listed in Réglages › Raccourcis, and one can be changed or removed there.

import { h } from './dom.js';
import { t } from './i18n.js';
import { keyElements, keyWords } from './shortcuts-help.js';
import { PLAYER_NAME } from '../config/brand.js';

const STORE = 'kaona:userShortcuts';
const MODS = ['Ctrl', 'Alt', 'Shift', 'Meta'];
const NAMES = { ' ': 'Space', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Escape: 'Esc', PrintScreen: 'PrintScreen' };

export function loadBindings() {
    try {
        const list = JSON.parse(localStorage.getItem(STORE) || '[]');
        return Array.isArray(list) ? list.filter((b) => b && b.id && b.accel && b.target) : [];
    } catch { return []; }
}
function saveBindings(list) {
    try { localStorage.setItem(STORE, JSON.stringify(list)); } catch { /* private mode */ }
}

const isMacOs = (platform) => !!platform && platform.os === 'macos';
const isLetterOrDigit = (key) => /^[A-Z0-9]$/.test(key);

/** The combination a key event makes, « Ctrl+Shift+K »: modifiers in a fixed order, then the key; null while only a modifier is down. */
export function accelOf(e) {
    const key = e.key;
    if (!key || key === 'Control' || key === 'Alt' || key === 'Shift' || key === 'Meta' || key === 'AltGraph' || key === 'Dead' || key === 'Unidentified') return null;
    const main = NAMES[key] || (key.length === 1 ? key.toUpperCase() : key);
    const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta'].filter(Boolean);
    return [...mods, main].join('+');
}

/** How the combination reads on this computer, one string the keys of which are shown apart (keyElements). */
export function labelOf(accel, mac) {
    const parts = accel.split('+');
    const key = parts.pop();
    const words = keyWords();
    const shown = parts.map((m) => (mac ? { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Meta: '⌘' }[m] : { Ctrl: words.ctrl, Alt: 'Alt', Shift: words.shift, Meta: 'Win' }[m]));
    const arrows = { Left: '←', Right: '→', Up: '↑', Down: '↓', Space: t('shortcutsHelp.space') };
    return [...shown, arrows[key] || key].join(' + ');
}

/** The accelerator the native side reads: the Windows key and the Command key are both « Super ». */
const nativeAccel = (accel) => accel.split('+').map((p) => (p === 'Meta' ? 'Super' : p)).join('+');

// What the other Kaona applications take by default (the same table in each of them).
const KAONA_GLOBALS = ['Ctrl+Meta', 'Ctrl+Meta+Space', 'Alt+Meta', 'PrintScreen', 'Shift+PrintScreen', 'Ctrl+PrintScreen', 'Meta+Shift+2', 'Meta+Shift+7', 'Meta+Shift+8', 'Alt+Space'];

/** The combinations the application itself answers to (shortcuts-help.js), so that a new one does not shadow them. */
function appKeys(mac) {
    const m = mac ? 'Meta' : 'Ctrl';
    return new Set(['Space', 'Left', 'Right', 'Up', 'Down', 'M', 'L', '/', '?', `${m}+Right`, `${m}+Left`, `${m}+Up`, `${m}+Down`, `${m}+K`, `${m}+Shift+M`]);
}

/** Why a combination cannot be used (a key of the problem texts), or null. */
export function problemWith(accel, { mac, everywhere, bindings, ignoreId }) {
    const parts = accel.split('+');
    const key = parts[parts.length - 1];
    const mods = parts.slice(0, -1);
    const fKey = /^F([1-9]|1[0-9]|2[0-4])$/.test(key);
    if (!mods.length && !fKey && key !== 'PrintScreen') return 'shortcuts.needMod';
    if (mods.includes('Ctrl') && mods.includes('Alt') && isLetterOrDigit(key)) return 'shortcuts.altgr';
    if (mac && mods.includes('Alt') && isLetterOrDigit(key)) return 'shortcuts.macAlt';
    if (appKeys(mac).has(accel)) return 'shortcuts.appKey';
    if (everywhere && KAONA_GLOBALS.includes(accel)) return 'shortcuts.kaonaGlobal';
    if (bindings.some((b) => b.accel === accel && b.id !== ignoreId)) return 'shortcuts.dup';
    return null;
}

/** The place of the interface under the pointer, as something that can be run again later: { kind, … } and a name. */
export function targetOf(el) {
    const node = el && el.closest && el.closest('[data-path], [data-mu], button, a[href^="#/"], [role="tab"]');
    if (!node || node.closest('.k-ctx, dialog, .sheet')) return null;
    const label = (node.getAttribute('aria-label') || node.getAttribute('title') || node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const path = node.getAttribute('data-path');
    if (path) return { label: label || path, target: { kind: 'route', path } };
    const href = node.getAttribute('href');
    if (href && href.startsWith('#/')) return { label: label || href, target: { kind: 'route', path: href.slice(1) } };
    const attr = ['data-mu', 'data-tab', 'data-np', 'id'].find((a) => node.getAttribute(a));
    if (attr) return { label: label || node.getAttribute(attr), target: { kind: 'click', sel: `[${attr}="${CSS.escape(node.getAttribute(attr))}"]` } };
    if (!label) return null;
    const cls = [...node.classList].find((c) => /^(btn|tab|chip|lf-chip|fpanel__tab)$/.test(c)) || null;
    return cls ? { label, target: { kind: 'text', tag: node.tagName.toLowerCase(), cls, text: label } } : null;
}

function findTarget(target) {
    if (target.kind === 'click') return document.querySelector(target.sel);
    if (target.kind === 'text') {
        return [...document.querySelectorAll(`${target.tag}.${CSS.escape(target.cls)}`)].find((n) => (n.getAttribute('aria-label') || n.getAttribute('title') || n.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60) === target.text) || null;
    }
    return null;
}

/** `actions()`: what a shortcut can do (app-actions.js), read each time: their names follow the language. */
export function createUserShortcuts({ platform, go, toast, actions = () => [] }) {
    const mac = isMacOs(platform);
    let bindings = loadBindings();
    const failed = new Map(); // id → reason, for the global ones the system refused
    const changed = new Set();

    const actionOf = (b) => (b.target.kind === 'action' ? actions().find((a) => a.id === b.target.id) || null : null);
    const labelFor = (b) => { const a = actionOf(b); return a ? a.name() : b.label; };

    const run = (b) => {
        const tg = b.target;
        const action = actionOf(b);
        if (action) { action.run(); return true; }
        if (tg.kind === 'route') { go(tg.path); return true; }
        const el = findTarget(tg);
        if (el) { el.click(); return true; }
        toast(t('shortcuts.gone', { name: labelFor(b) }));
        return false;
    };

    async function syncGlobal() {
        if (!platform.desktop || typeof platform.setGlobalShortcuts !== 'function') return;
        const list = bindings.filter((b) => b.global).map((b) => ({ id: b.id, accel: nativeAccel(b.accel) }));
        failed.clear();
        try {
            for (const f of (await platform.setGlobalShortcuts(list)) || []) failed.set(f.id, f.reason);
        } catch (e) { console.warn('[shortcuts]', e); for (const b of list) failed.set(b.id, 'taken'); }
        changed.forEach((cb) => cb());
    }

    // In the app: a key combination typed outside a field.
    document.addEventListener('keydown', (e) => {
        if (e.defaultPrevented || e.repeat) return;
        const tag = (e.target && e.target.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) return;
        if (document.querySelector('dialog[open].k-sc')) return;
        const accel = accelOf(e);
        const b = accel && bindings.find((x) => x.accel === accel);
        if (b && run(b)) e.preventDefault();
    });
    if (platform.desktop && typeof platform.onShortcutFire === 'function') {
        platform.onShortcutFire((id) => { const b = bindings.find((x) => x.id === id); if (b) run(b); }).catch(() => {});
    }
    syncGlobal();

    // The right click on a place of the interface offers « Ajouter un raccourci… ».
    let menu = null;
    const closeMenu = () => { if (menu) { menu.remove(); menu = null; } };
    document.addEventListener('contextmenu', (e) => {
        closeMenu();
        if (e.defaultPrevented) return;
        const found = targetOf(e.target);
        if (!found || e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
        e.preventDefault();
        menu = h('div', { class: 'k-ctx', role: 'menu', style: { left: Math.min(e.clientX, window.innerWidth - 230) + 'px', top: Math.min(e.clientY, window.innerHeight - 52) + 'px' } },
            h('button', { type: 'button', role: 'menuitem', onclick: () => { closeMenu(); openDialog(found); } }, t('shortcuts.add')));
        document.body.append(menu);
        menu.firstChild.focus();
    });
    document.addEventListener('pointerdown', (e) => { if (menu && !menu.contains(e.target)) closeMenu(); }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); }, true);
    window.addEventListener('blur', closeMenu);

    /** « Nouveau raccourci »: the function first, then its keys. */
    function openPicker() {
        const groups = [['play', t('setSheet.playback')], ['pages', t('app.sidebar.browse')], ['app', PLAYER_NAME]];
        const all = actions();
        const pick = (a) => { dlg.close(); openDialog({ label: a.name(), target: { kind: 'action', id: a.id } }); };
        const list = h('div', { class: 'k-sc__list' }, groups.flatMap(([g, name]) => {
            const of = all.filter((a) => a.group === g);
            return of.length ? [h('h4', { class: 'k-sc__group' }, name), ...of.map((a) => h('button', { type: 'button', class: 'k-sc__act', onclick: () => pick(a) },
                h('span', null, a.name()), a.keys ? h('span', { class: 'sc-row__keys' }, keyElements(a.keys)) : null))] : [];
        }));
        const dlg = h('dialog', { class: 'sheet k-sc', 'aria-label': t('shortcuts.new') },
            h('h3', { class: 'k-sc__title' }, t('shortcuts.new')),
            h('p', { class: 'muted k-sc__for' }, t('shortcuts.pick')),
            list,
            h('div', { class: 'k-sc__foot' }, h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, t('common.cancel'))));
        dlg.addEventListener('close', () => dlg.remove());
        document.body.append(dlg);
        dlg.showModal();
    }

    function openDialog({ label, target }, existing = null) {
        const title = t(existing ? 'shortcuts.edit' : target.kind === 'action' ? 'shortcuts.new' : 'shortcuts.add');
        let accel = existing ? existing.accel : null;
        let everywhere = existing ? !!existing.global : false;
        const keys = h('div', { class: 'k-sc__keys', tabindex: '0', 'aria-live': 'polite' });
        const msg = h('p', { class: 'k-sc__msg', role: 'alert' });
        const every = h('input', { type: 'checkbox', checked: everywhere ? '' : null, onchange: () => { everywhere = every.checked; check(); } });
        const okBtn = h('button', { type: 'button', class: 'btn btn--primary', onclick: save }, t(existing ? 'shortcuts.save2' : 'shortcuts.save'));
        const dlg = h('dialog', { class: 'sheet k-sc', 'aria-label': title },
            h('h3', { class: 'k-sc__title' }, title),
            h('p', { class: 'muted k-sc__for' }, label),
            keys,
            msg,
            platform.desktop ? h('label', { class: 'check k-sc__every' }, every, h('span', null, t('shortcuts.everywhere')), h('small', { class: 'muted' }, t('shortcuts.everywhereSub'))) : null,
            h('div', { class: 'k-sc__foot' }, h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, t('common.cancel')), okBtn));
        function paint() {
            keys.replaceChildren(...(accel ? keyElements(labelOf(accel, mac)) : [h('span', { class: 'muted' }, t('shortcuts.press'))]));
        }
        function check() {
            const why = accel ? problemWith(accel, { mac, everywhere, bindings, ignoreId: existing && existing.id }) : null;
            msg.textContent = why ? t(why) : '';
            okBtn.disabled = !accel || !!why;
        }
        function save() {
            if (!accel) return;
            const b = { id: existing ? existing.id : 'sc' + Date.now().toString(36), accel, label, target, global: everywhere };
            // One changed keeps its place in the list.
            bindings = existing ? bindings.map((x) => (x.id === b.id ? b : x)) : [...bindings, b];
            saveBindings(bindings);
            dlg.close();
            syncGlobal().then(() => {
                if (failed.get(b.id)) toast(t('shortcuts.taken'));
                else toast(t(existing ? 'common.saved' : 'shortcuts.added'));
            });
            changed.forEach((cb) => cb());
        }
        // The keys are heard only while the box that shows them has the focus (Tab leaves it).
        dlg.addEventListener('keydown', (e) => {
            if (e.target !== keys || e.key === 'Tab' || e.key === 'Escape') return;
            const a = accelOf(e);
            if (!a) return;
            e.preventDefault();
            accel = a;
            paint();
            check();
        });
        dlg.addEventListener('close', () => dlg.remove());
        document.body.append(dlg);
        paint();
        check();
        dlg.showModal();
        keys.focus();
    }

    return {
        list: () => bindings.map((b) => ({ ...b, label: labelFor(b) })),
        failure: (id) => failed.get(id) || null,
        remove(id) { bindings = bindings.filter((b) => b.id !== id); saveBindings(bindings); syncGlobal(); changed.forEach((cb) => cb()); },
        onChange(cb) { changed.add(cb); return () => changed.delete(cb); },
        openPicker,
        edit: (b) => openDialog({ label: labelFor(b), target: b.target }, b),
        mac,
    };
}
