// Dresses the app's buttons (.btn and its variants) with the shared glass classes (.k-liquid for actions, .k-aura for quiet and icon buttons) (aura-g.css),
// so one rule set draws every button. Brand buttons (SoundCloud, Spotify) keep their own look.
// Runs on the buttons already there and on every one added after, at the root of the page.

const BRAND = ['btn--soundcloud', 'btn--spotify'];

export function auraClasses(el) {
    const c = el.classList;
    if (!c.contains('btn') || BRAND.some((b) => c.contains(b))) return [];
    const ghost = c.contains('btn--ghost') || c.contains('btn--quiet') || (el.closest('.sheet__new') && !c.contains('btn--primary'));
    const iconOnly = (c.contains('btn--icon') || c.contains('btn--ico')) && !(el.textContent || '').trim();
    const small = c.contains('btn--mini') || c.contains('btn--small');
    // Action buttons are drop glass (.k-liquid); toolbar icons and quiet buttons stay light Aura (.k-aura).
    if (ghost || iconOnly) {
        const add = ['k-aura'];
        if (small) add.push('k-aura--sm');
        if (ghost) add.push('k-aura--ghost');
        if (iconOnly) add.push('k-aura--icon');
        return add;
    }
    const add = ['k-liquid'];
    if (c.contains('btn--primary') || c.contains('btn--accent')) add.push('k-liquid--accent');
    if (small) add.push('k-liquid--sm');
    return add;
}

function dress(el) {
    for (const cls of auraClasses(el)) el.classList.add(cls);
}

// Groups of exclusive choices drawn as the glass bubble selector (.k-seg, aura-g.css). aura-g.js places the bubble
// from aria-pressed, so the state the app keeps in aria-selected or .is-on is copied there.
const SEG = '.lf-chips, .fpanel__tabs, .plpanel__tabs';
const isOn = (b) => b.getAttribute('aria-selected') === 'true' || b.classList.contains('is-on');
function mirror(box) {
    for (const b of box.children) if (b.tagName === 'BUTTON') b.setAttribute('aria-pressed', isOn(b) ? 'true' : 'false');
}
function dressSeg(box) {
    if (box.classList.contains('k-seg')) return;
    box.classList.add('k-seg');
    const th = document.createElement('span');
    th.className = 'k-seg__th';
    box.prepend(th);
    mirror(box);
    const flag = () => box.classList.toggle('is-scroll', box.scrollWidth - box.clientWidth > 1 && Math.abs(box.scrollLeft) + box.clientWidth < box.scrollWidth - 1);
    // A phone's row slides: painted again after a choice, it shows the chosen word at once.
    let seen = false;
    const reveal = () => {
        if (seen || !box.clientWidth) return;
        seen = true;
        const on = box.classList.contains('lf-chips') && matchMedia('(max-width: 860px)').matches && box.scrollWidth - box.clientWidth > 1 && box.querySelector('.is-on');
        if (!on) return;
        const b = box.getBoundingClientRect(); const o = on.getBoundingClientRect();
        if (o.left < b.left || o.right > b.right) box.scrollLeft += (o.left + o.right - b.left - b.right) / 2;
    };
    new ResizeObserver(() => { reveal(); flag(); }).observe(box);
    box.addEventListener('scroll', flag, { passive: true });
    new MutationObserver(() => mirror(box)).observe(box, { subtree: true, attributes: true, attributeFilter: ['aria-selected', 'class'] });
}

function scan(node) {
    if (node.nodeType !== 1) return;
    if (node.matches(SEG)) dressSeg(node);
    node.querySelectorAll?.(SEG).forEach(dressSeg);
    if (node.classList.contains('btn')) dress(node);
    node.querySelectorAll?.('.btn').forEach(dress);
}

export function setupAura(root = document.body) {
    scan(root);
    // A language read the other way: each bubble goes back under its choice (aura-g.js places it on aria-pressed).
    new MutationObserver(() => document.querySelectorAll(SEG).forEach(mirror)).observe(document.documentElement, { attributes: true, attributeFilter: ['dir'] });
    const mo = new MutationObserver((list) => {
        for (const m of list) m.addedNodes.forEach(scan);
    });
    mo.observe(root, { childList: true, subtree: true });
    return () => mo.disconnect();
}
