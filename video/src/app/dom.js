// Small DOM helpers for Kaona Video Player (no framework, same philosophy as Kaona Music).

import { L } from './i18n.js';
// Les textes écrits en dur (enfants texte, title, aria-label, placeholder) passent par la langue de
// l'interface (i18n.js) : une phrase française connue est traduite, tout le reste (titres de films,
// noms, textes déjà composés) passe tel quel.
const TRANSLATED_ATTRS = new Set(['title', 'aria-label', 'placeholder', 'data-tip']);

export function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
        for (const [k, v] of Object.entries(attrs)) {
            if (v == null || v === false) continue;
            if (k === 'class') el.className = v;
            else if (k === 'style') {
                if (typeof v === 'object') {
                    for (const [p, val] of Object.entries(v)) {
                        if (p.startsWith('--')) el.style.setProperty(p, String(val));
                        else el.style[p] = val;
                    }
                } else {
                    el.style.cssText = String(v);
                }
            } else if (k === 'dataset') Object.assign(el.dataset, v);
            else if (k.startsWith('on') && typeof v === 'function') {
                el.addEventListener(k.slice(2).toLowerCase(), v);
            } else if (v === true) el.setAttribute(k, '');
            else el.setAttribute(k, TRANSLATED_ATTRS.has(k) && typeof v === 'string' ? L(v) : String(v));
        }
    }
    for (const c of children.flat(Infinity)) {
        if (c == null || c === false) continue;
        el.append(c instanceof Node ? c : document.createTextNode(typeof c === 'string' ? L(c) : String(c)));
    }
    return el;
}

export function clear(el) {
    while (el && el.firstChild) el.removeChild(el.firstChild);
}

export function fmtTime(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    const hrs = Math.floor(s / 3600);
    const min = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (hrs > 0) {
        return `${hrs}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
    }
    return `${min}:${String(sec).padStart(2, '0')}`;
}

export function fmtRuntime(seconds) {
    const totalMin = Math.round((Number(seconds) || 0) / 60);
    if (totalMin <= 0) return '';
    if (totalMin >= 60) {
        const hrs = Math.floor(totalMin / 60);
        const rem = totalMin % 60;
        return rem > 0 ? `${hrs} h ${String(rem).padStart(2, '0')} min` : `${hrs} h`;
    }
    return `${totalMin} min`;
}

export function fmtBytes(bytes) {
    const b = Number(bytes) || 0;
    if (b <= 0) return '';
    if (b >= 1073741824) return `${(b / 1073741824).toFixed(1)} ${L('Go')}`;
    if (b >= 1048576) return `${Math.round(b / 1048576)} ${L('Mo')}`;
    return `${Math.round(b / 1024)} ${L('Ko')}`;
}

export function hash(str, seed = 0) {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
    h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
    h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function lastSegment(path) {
    const parts = String(path || '').split(/[\\/]+/).filter(Boolean);
    return parts[parts.length - 1] || path;
}
