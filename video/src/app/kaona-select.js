// Les listes (<select>) de Kaona Video habillées par le menu en verre de Kaona Kit 1.1.0
// (KaonaMotion.select.enhance ; kaona-os fiche de passation 24 §2.4, 27 nov. 2026), comme dans Kaolu Player.
// Le <select> natif reste dans la page, caché : sa valeur, ses écouteurs `change` et le code qui le lit
// ne changent pas.
//
// - Un passage au démarrage, puis un MutationObserver : les écrans, feuilles et dialogues sont redessinés
//   sans cesse ; une liste est habillée une fois dans la page (enhance a besoin de son parent) et le menu du
//   kit est détruit quand sa liste quitte la page (chaque menu écoute le document).
// - Options ajoutées ou retirées, `disabled` changé : le menu suit. Une valeur posée par le code (sans
//   événement `change`) est relue à l'ouverture du menu ; syncSelect(el) le redessine tout de suite.
// - Jamais sur Google TV (html.is-tv, relu à chaque liste : la classe peut arriver après le démarrage) :
//   tv.js y ouvre sa propre liste pour un <select>.
// - Jamais la liste invisible posée sur la lune du minuteur de veille (.kv-bar__sleep-select : un toucher
//   sur la pastille l'ouvre), ni une liste marquée data-native, multiple ou à plusieurs lignes.
// - Aucun son : kaona-sons.js n'est pas chargé dans Kaona Video (le kit teste sa présence).
// - Ni rAF ni minuterie au repos : l'observateur ne se réveille que quand la page change.

const SKIP = '.kv-bar__sleep-select, [data-native], [multiple], [size]:not([size="0"]):not([size="1"])';
const dressed = new Set();
let observer = null;

function kit() {
    const m = typeof globalThis !== 'undefined' ? globalThis.KaonaMotion : null;
    return m && m.select && typeof m.select.enhance === 'function' ? m.select : null;
}

/** Vrai sur Google TV : les listes y restent natives (tv.js). */
export function onTv(doc = typeof document !== 'undefined' ? document : null) {
    return !!(doc && doc.documentElement && doc.documentElement.classList.contains('is-tv'));
}

/** Vrai quand ce <select> doit garder son aspect natif. */
export const NATIVE_ONLY = SKIP;

export function keepsNative(el) {
    if (!el || el.nodeName !== 'SELECT') return true;
    if (!el.parentNode || !el.isConnected) return true;
    try {
        if (el.matches(SKIP)) return true;
    } catch {
        return true;
    }
    return false;
}

/** Les classes du menu : celles de la liste native, préfixées (les règles de mise en page s'y accrochent). */
export function menuClass(className) {
    const own = String(className || '')
        .split(/\s+/)
        .filter((c) => c && c !== 'kselect-native-sr')
        .map((c) => 'k-sel--' + c);
    return ['k-sel', ...own].join(' ');
}

/** Le nom lu par le bouton du menu : celui de la liste, sinon le texte de son <label>. */
function labelOf(el) {
    const own = el.getAttribute('aria-label') || el.getAttribute('title');
    if (own) return own;
    const lab = el.closest('label');
    if (lab) {
        const span = lab.querySelector(':scope > span');
        return ((span || lab).textContent || '').trim().slice(0, 80);
    }
    return '';
}

function dress(el) {
    const api = kit();
    if (!api || el._kselect || keepsNative(el) || onTv()) return el._kselect || null;
    const inst = api.enhance(el, {
        label: labelOf(el),
        className: menuClass(el.className),
        align: getComputedStyle(el).direction === 'rtl' ? 'right' : undefined,
    });
    if (!inst) return null;
    // Une largeur donnée à la liste elle-même (style="max-width: 340px") reste celle du menu.
    if (el.style && el.style.maxWidth) inst.el.style.maxWidth = el.style.maxWidth;
    const btn = inst.el.querySelector('.kselect__btn');
    if (btn) {
        if (el.title) btn.title = el.title;
        // Une valeur posée par le code depuis (sans `change`) : relue juste avant l'ouverture du menu.
        const fresh = () => {
            if (inst.getValue() !== el.value || inst.el.querySelectorAll('.kselect__opt').length !== el.options.length) inst.refresh();
        };
        btn.addEventListener('pointerdown', fresh, true);
        btn.addEventListener('keydown', fresh, true);
    }
    dressed.add(el);
    return inst;
}

/** Redessine le menu d'une liste dont le code a changé la valeur ou les options sans événement `change`. */
export function syncSelect(el) {
    if (!el || !el._kselect) return;
    el._kselect.refresh();
    const btn = el._kselect.el.querySelector('.kselect__btn');
    if (btn) btn.disabled = !!el.disabled;
}

/** Habille chaque liste sous `root` (toute la page par défaut). */
export function enhanceSelects(root = typeof document !== 'undefined' ? document : null) {
    if (!root || !kit() || onTv()) return 0;
    let n = 0;
    for (const el of root.querySelectorAll('select')) if (!el._kselect && dress(el)) n++;
    return n;
}

function sweep() {
    for (const el of [...dressed]) {
        if (el.isConnected) continue;
        dressed.delete(el);
        try {
            el._kselect && el._kselect.destroy();
        } catch {
            /* déjà parti */
        }
    }
}

let pending = false;
function schedule() {
    if (pending) return;
    pending = true;
    // Un seul passage pour une rafale de changements (un écran dessiné, ce sont des centaines d'insertions).
    queueMicrotask(() => {
        pending = false;
        sweep();
        enhanceSelects(document);
    });
}

/** Au démarrage (main.js), une fois le kit chargé. Rend une fonction qui l'arrête. */
export function installSelects() {
    if (observer || typeof document === 'undefined' || typeof MutationObserver !== 'function') return () => {};
    if (!kit() || onTv()) return () => {};
    enhanceSelects(document);
    observer = new MutationObserver((records) => {
        let structural = false;
        for (const r of records) {
            if (r.type === 'attributes') {
                if (r.target.nodeName === 'SELECT' && r.target._kselect) syncSelect(r.target);
                continue;
            }
            const t = r.target;
            // Les options d'une liste habillée ont changé.
            const sel = t.nodeName === 'SELECT' ? t : t.nodeName === 'OPTGROUP' ? t.parentNode : null;
            if (sel && sel._kselect) {
                sel._kselect.refresh();
                continue;
            }
            if (structural) continue;
            for (const n of r.addedNodes)
                if (n.nodeType === 1) {
                    structural = true;
                    break;
                }
            if (!structural && dressed.size)
                for (const n of r.removedNodes)
                    if (n.nodeType === 1) {
                        structural = true;
                        break;
                    }
        }
        if (structural) schedule();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    return () => {
        if (observer) observer.disconnect();
        observer = null;
    };
}
