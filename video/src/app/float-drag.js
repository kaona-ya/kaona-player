// Un panneau flottant qu'on déplace par son en-tête (le panneau « Signal et diagnostic » du lecteur, Lucas,
// 24 nov.) : à la souris, au doigt ou au stylet (pointer events), gardé dans la fenêtre, sa place retenue par
// appareil (localStorage, lu et écrit prudemment). Rien n'est lu au chargement du module (node le lit aussi).

/**
 * La place d'un panneau `size` { w, h } ramenée dans une vue `view` { w, h }, à `margin` px des bords. Un panneau
 * plus grand que la vue reste collé en haut à gauche (son en-tête toujours à portée). { x, y } en px entiers.
 */
export function clampPanelPos(pos, size, view, margin = 8) {
    const w = Math.max(0, Number(size && size.w) || 0);
    const hgt = Math.max(0, Number(size && size.h) || 0);
    const vw = Math.max(0, Number(view && view.w) || 0);
    const vh = Math.max(0, Number(view && view.h) || 0);
    const m = Math.max(0, Number(margin) || 0);
    const maxX = Math.max(m, vw - w - m);
    const maxY = Math.max(m, vh - hgt - m);
    const x = Number(pos && pos.x);
    const y = Number(pos && pos.y);
    return {
        x: Math.round(Math.min(Math.max(Number.isFinite(x) ? x : m, m), maxX)),
        y: Math.round(Math.min(Math.max(Number.isFinite(y) ? y : m, m), maxY)),
    };
}

export function loadPanelPos(storage, key) {
    try {
        const raw = storage && storage.getItem(key);
        const p = raw ? JSON.parse(raw) : null;
        return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : null;
    } catch {
        return null;
    }
}

export function savePanelPos(storage, key, pos) {
    try {
        if (storage && pos) storage.setItem(key, JSON.stringify({ x: Math.round(pos.x), y: Math.round(pos.y) }));
    } catch {
        /* stockage plein ou refusé : la place n'est simplement pas retenue */
    }
}

const safeStorage = () => {
    try {
        return globalThis.localStorage || null;
    } catch {
        return null;
    }
};

/**
 * Rend `panel` (position absolute dans son parent) déplaçable par `handle`. `key` : la clé de stockage.
 * `initial` : une place déjà connue (gardée en mémoire par l'appelant, le panneau étant refait au rendu).
 * `onMove(pos)` : appelé à chaque déplacement. Un bouton de l'en-tête (×) ne lance jamais de déplacement.
 */
export function makeDraggable(panel, handle, { key = '', initial = null, onMove = null, storage = safeStorage() } = {}) {
    if (!panel || !handle || typeof handle.addEventListener !== 'function') return;
    const parentOf = () => panel.offsetParent || panel.parentElement || null;
    const viewOf = () => {
        const p = parentOf();
        const w = (p && p.clientWidth) || (globalThis.window && globalThis.window.innerWidth) || 0;
        const hgt = (p && p.clientHeight) || (globalThis.window && globalThis.window.innerHeight) || 0;
        return { w, h: hgt };
    };
    const sizeOf = () => ({ w: panel.offsetWidth || 440, h: panel.offsetHeight || 320 });
    const place = (pos) => {
        if (!panel.style) return;
        panel.style.left = `${pos.x}px`;
        panel.style.top = `${pos.y}px`;
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
    };
    const start = initial || (key ? loadPanelPos(storage, key) : null);
    if (start) place(clampPanelPos(start, sizeOf(), viewOf()));

    let drag = null;
    handle.addEventListener('pointerdown', (e) => {
        if (e.button != null && e.button !== 0) return;
        if (e.target && typeof e.target.closest === 'function' && e.target.closest('button')) return;
        const rect = panel.getBoundingClientRect ? panel.getBoundingClientRect() : { left: 0, top: 0 };
        const p = parentOf();
        const pr = p && p.getBoundingClientRect ? p.getBoundingClientRect() : { left: 0, top: 0 };
        drag = { id: e.pointerId, dx: e.clientX - rect.left, dy: e.clientY - rect.top, ox: pr.left, oy: pr.top, pos: null };
        try {
            handle.setPointerCapture(e.pointerId);
        } catch {
            /* rien */
        }
        if (panel.classList) panel.classList.add('is-dragging');
        e.preventDefault();
        e.stopPropagation();
    });
    handle.addEventListener('pointermove', (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const pos = clampPanelPos({ x: e.clientX - drag.ox - drag.dx, y: e.clientY - drag.oy - drag.dy }, sizeOf(), viewOf());
        drag.pos = pos;
        place(pos);
        if (onMove) onMove(pos);
        // Retenue aussi en route (4 fois par seconde au plus) : un rendu du lecteur peut refaire le panneau en
        // plein déplacement, et son « pointerup » ne viendrait jamais.
        const now = Date.now();
        if (key && now - (drag.savedAt || 0) > 250) {
            drag.savedAt = now;
            savePanelPos(storage, key, pos);
        }
        e.stopPropagation();
    });
    const end = (e) => {
        if (!drag || (e && e.pointerId !== drag.id)) return;
        const pos = drag.pos;
        drag = null;
        if (panel.classList) panel.classList.remove('is-dragging');
        if (pos && key) savePanelPos(storage, key, pos);
        if (e) e.stopPropagation();
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    // Un clic sur l'en-tête ne doit rien faire au lecteur derrière (pause, saut).
    handle.addEventListener('click', (e) => e.stopPropagation());
    handle.addEventListener('dblclick', (e) => e.stopPropagation());
}
