// Les rangées horizontales (rubriques de l'accueil, distribution, vidéos, Découvrir…) défilent aussi à la souris
// en cliquant-glissant, avec un peu d'élan au lâcher (Lucas, 20 nov., dans Kaolu Player). Un glissé de plus de
// quelques pixels n'ouvre pas la jaquette sous la souris. Le doigt et le pavé tactile gardent leur défilement
// natif ; la télécommande n'est pas concernée.

const THRESHOLD = 5; // px avant qu'un appui devienne un glissé
const FRICTION = 0.92; // par image de 16 ms
const MIN_SPEED = 0.03; // px/ms : en dessous, l'élan s'arrête

/** L'élément qui défile horizontalement sous `el` : une rangée (flex ou grille) plus large que sa boîte. */
export function horizontalScroller(el, getStyle = (n) => getComputedStyle(n)) {
    for (let n = el; n && n.nodeType === 1 && n !== document.body; n = n.parentElement) {
        if (n.scrollWidth <= n.clientWidth + 1) continue;
        const s = getStyle(n);
        if (s.overflowX !== 'auto' && s.overflowX !== 'scroll') continue;
        if (!/flex|grid/.test(s.display)) continue;
        return n;
    }
    return null;
}

/** La vitesse suivante de l'élan après `dt` ms (px/ms), 0 quand elle est trop faible. */
export function momentumStep(v, dt) {
    const next = v * Math.pow(FRICTION, dt / 16);
    return Math.abs(next) < MIN_SPEED ? 0 : next;
}

export function installDragScroll({ doc = document, win = window } = {}) {
    let row = null;
    let startX = 0;
    let startLeft = 0;
    let dragging = false;
    let pointerId = null;
    let lastX = 0;
    let lastT = 0;
    let speed = 0;
    let glide = 0;
    let glideEl = null;
    const saved = { snap: '', behavior: '' };

    const release = (el) => {
        el.classList.remove('is-drag-scrolling');
        el.style.scrollSnapType = saved.snap;
        el.style.scrollBehavior = saved.behavior;
    };
    const stopGlide = () => {
        if (glide) win.cancelAnimationFrame(glide);
        glide = 0;
        if (glideEl) release(glideEl);
        glideEl = null;
    };
    // Le clic qui suit un glissé (même pointeur, relâché au-dessus d'une jaquette) n'ouvre rien.
    const swallowClick = () => {
        const eat = (e) => {
            e.preventDefault();
            e.stopPropagation();
        };
        win.addEventListener('click', eat, true);
        win.setTimeout(() => win.removeEventListener('click', eat, true), 0);
    };

    doc.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'mouse' || e.button !== 0) return;
        if (doc.documentElement.classList.contains('is-tv')) return;
        const t = e.target && e.target.nodeType === 1 ? e.target : e.target && e.target.parentElement;
        if (!t || t.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), .theater')) return;
        const el = horizontalScroller(t);
        if (!el) return;
        stopGlide();
        row = el;
        pointerId = e.pointerId;
        startX = lastX = e.clientX;
        startLeft = el.scrollLeft;
        lastT = e.timeStamp;
        speed = 0;
        dragging = false;
    });

    doc.addEventListener('pointermove', (e) => {
        if (!row || e.pointerId !== pointerId) return;
        const dx = e.clientX - startX;
        if (!dragging) {
            if (Math.abs(dx) < THRESHOLD) return;
            dragging = true;
            saved.snap = row.style.scrollSnapType;
            saved.behavior = row.style.scrollBehavior;
            // Sans aimantation ni défilement doux pendant le glissé : la rangée suit la souris.
            row.style.scrollSnapType = 'none';
            row.style.scrollBehavior = 'auto';
            row.classList.add('is-drag-scrolling');
            try { row.setPointerCapture(e.pointerId); } catch { /* le pointeur est déjà parti */ }
            const sel = win.getSelection && win.getSelection();
            if (sel && sel.removeAllRanges) sel.removeAllRanges();
        }
        e.preventDefault();
        row.scrollLeft = startLeft - dx;
        const dt = e.timeStamp - lastT;
        if (dt > 0) speed = 0.8 * ((lastX - e.clientX) / dt) + 0.2 * speed;
        lastX = e.clientX;
        lastT = e.timeStamp;
    });

    const end = (e) => {
        if (!row || e.pointerId !== pointerId) return;
        const el = row;
        const was = dragging;
        row = null;
        pointerId = null;
        dragging = false;
        if (!was) return;
        if (e.type === 'pointerup') swallowClick();
        // Immobile depuis un moment avant le lâcher : pas d'élan.
        let v = e.timeStamp - lastT > 80 ? 0 : speed;
        if (!v) { release(el); return; }
        glideEl = el;
        let prev = win.performance.now();
        const step = (now) => {
            const dt = Math.min(48, now - prev);
            prev = now;
            const before = el.scrollLeft;
            el.scrollLeft = before + v * dt;
            v = momentumStep(v, dt);
            // Au bout de la rangée, ou l'élan épuisé.
            if (!v || el.scrollLeft === before) {
                glide = 0;
                glideEl = null;
                release(el);
                return;
            }
            glide = win.requestAnimationFrame(step);
        };
        glide = win.requestAnimationFrame(step);
    };
    doc.addEventListener('pointerup', end);
    doc.addEventListener('pointercancel', end);

    // Une jaquette ou un lien glissés ne partent pas en glisser-déposer du navigateur : la rangée défile.
    doc.addEventListener('dragstart', (e) => {
        const t = e.target && e.target.nodeType === 1 ? e.target : e.target && e.target.parentElement;
        if (t && horizontalScroller(t)) e.preventDefault();
    });
    // La molette ou le pavé tactile reprennent la main : l'élan s'arrête.
    doc.addEventListener('wheel', () => { if (glide) stopGlide(); }, { passive: true, capture: true });
}
