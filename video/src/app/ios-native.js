// Pont vers le code natif de l'appli iPhone (src-tauri/ios/KaonaBridge.m).
// Ailleurs (PC, Android, TV, navigateur), window.webkit.messageHandlers.kaona n'existe pas : tout ici ne fait rien.

const listeners = new Map();
let lastTabbar = null;
let installed = false;

function handler() {
    if (typeof window === 'undefined') return null;
    return window.webkit?.messageHandlers?.kaona || null;
}

export function hasNativeBridge() {
    return !!handler();
}

function post(message) {
    const h = handler();
    if (!h) return false;
    try {
        h.postMessage(message);
        return true;
    } catch {
        return false;
    }
}

/** Retour haptique : 'light', 'medium', 'heavy', 'soft', 'rigid', 'selection', 'success', 'warning', 'error'. */
export function haptic(style = 'light') {
    if (post({ type: 'haptic', style })) return;
    // Téléphone Android : une courte vibration, si le système la permet (sans effet ailleurs).
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function' && typeof window !== 'undefined' && window.KaonaAndroidVideo) {
        try {
            navigator.vibrate({ selection: 6, light: 8, soft: 8, medium: 12, rigid: 12, heavy: 18, success: [10, 40, 14], warning: [14, 50, 14], error: [20, 40, 20] }[style] || 8);
        } catch {
            /* rien */
        }
    }
}

/**
 * Luminosité de l'écran et volume du téléphone (KaonaBridge.m) : nativeLevel('brightness' | 'volume', { set: 0..1 }),
 * { get: true } (réponse : événement natif du même nom, { value }), et pour la luminosité { restore: true }
 * (le niveau d'avant le film). Renvoie false hors de l'appli iPhone.
 */
export function nativeLevel(kind, body) {
    return post({ type: kind, ...body });
}

/**
 * Sens de l'écran pendant un film (KaonaBridge.m, « orientation ») : 'landscape' ou 'portrait' tourne l'interface
 * tout de suite, 'auto' rend la main au téléphone. Le natif répond par l'événement « orientation » ({ forced }).
 * Renvoie false hors de l'appli iPhone.
 */
export function nativeOrientation(set) {
    return post({ type: 'orientation', set });
}

/**
 * Les marges sûres vraies de l'écran (encoche, Dynamic Island, barre du bas), demandées au natif : dans la
 * WebView, env(safe-area-inset-*) garde en paysage les valeurs du portrait. Réponse : événement « insets »
 * ({ top, right, bottom, left } en points).
 */
export function askNativeInsets() {
    return post({ type: 'insets' });
}

/** Une ligne dans le journal de l'iPhone (Library/Kaona/debug.log du groupe d'apps, préfixe « page : »). */
export function nativeLog(text) {
    return post({ type: 'log', text: String(text) });
}

/**
 * Le réglage « Image dans l’image automatique », dit au natif (KaonaPip.m) au démarrage et à chaque changement :
 * coupé, il ne demande aucune vignette quand l'appli quitte le premier plan. Un natif qui connaît le réglage
 * répond par l'événement « autoPip » ({ on }) ; sans réponse (une appli plus ancienne), le réglage n'existe pas.
 */
export function nativeAutoPip(on) {
    return post({ type: 'autoPip', on: !!on });
}

/**
 * La page du lecteur entre dans le plein écran d'élément de WebKit, ou en sort (KaonaBridge.m y retire les
 * boutons, le bandeau et les gestes que WebKit ajoute). `why` : la raison, pour le journal.
 */
export function nativeElementFullscreen(on, why = '') {
    return post({ type: 'elementFullscreen', on: !!on, why: String(why) });
}

/**
 * Les notifications de l'appli iPhone (KaonaNotifications, notif.js) : un message, sa réponse. Un canal à
 * part (« kaonaNotif »), parce qu'il porte les secrets remis au trousseau et que rien d'autre ne doit les
 * lire. Répond null hors de l'appli iPhone, ou si le natif ne connaît pas les notifications.
 */
export function nativeNotif(op, body = {}) {
    const h = typeof window === 'undefined' ? null : window.webkit?.messageHandlers?.kaonaNotif;
    if (!h) return Promise.resolve(null);
    try {
        return Promise.resolve(h.postMessage({ op, ...body })).catch(() => null);
    } catch {
        return Promise.resolve(null);
    }
}

/** Écoute un événement venu d'iOS ('ready', 'tab', 'tabbar-height', 'brightness', 'volume', 'orientation', 'insets', 'autoPip'). */
export function onNative(type, fn) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
    return () => listeners.get(type)?.delete(fn);
}

function tabbarVisible() {
    if (typeof document === 'undefined') return false;
    const body = document.body;
    if (!body) return false;
    // Même règle que la barre web : téléphone seulement (pas en paysage large), jamais pendant un film.
    const narrow = typeof matchMedia === 'function' ? matchMedia('(max-width: 900px)').matches : true;
    return narrow && !body.classList.contains('is-playing');
}

function sendTabbar() {
    if (!lastTabbar) return;
    post({ type: 'tabbar', ...lastTabbar, visible: tabbarVisible() });
}

/**
 * Remplace la barre d'onglets web par la vraie barre iOS.
 * tabs : [{ id, label, symbol (SF Symbol), badge }], active : id de l'onglet courant.
 * Renvoie false hors de l'appli iPhone : la page garde alors sa barre web.
 */
export function setNativeTabbar(tabs, active) {
    if (!hasNativeBridge()) return false;
    lastTabbar = { tabs, active };
    document.documentElement.classList.add('has-native-tabbar');
    sendTabbar();
    return true;
}

// Boutons qui méritent un petit retour au toucher, et lequel.
const HAPTIC_RULES = [
    ['.osd-btn--play, .kv-bar__play, .tile__play, .poster-card__play, .item-hero__play, .hero-card__play', 'medium'],
    ['[data-haptic]', null],
    ['.ios-subnav__pill, .seg__btn, .chip-toggle', 'selection'],
    ['.osd-btn, .thumb-btn, .poster__thumb, .btn--primary', 'light'],
];

/** À appeler une fois au démarrage. */
export function installNativeBridge() {
    // Faux navigateur des tests, vieux moteur : sans écouteurs, rien à brancher.
    if (installed || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    installed = true;
    // Diagnostic (journal de l'iPhone, Documents/kaona-pip.log) : où commence le haut de chaque page.
    const logLayout = () => {
        if (!hasNativeBridge() || typeof document === 'undefined') return;
        const mainEl = document.querySelector('.kaona__main');
        const first = mainEl && mainEl.querySelector('.page__title, .ios-subnav, .hebdo-hero, .hero-cards, .detail-hero, h1, h2');
        const cs = mainEl && typeof getComputedStyle === 'function' ? getComputedStyle(mainEl) : null;
        const safe = typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement).getPropertyValue('--safe-top').trim() : '';
        post({
            type: 'log',
            text: `mise en page ${location.hash || '#/'} : --safe-top=${safe} main.padding-top=${cs ? cs.paddingTop : '?'} premier=${first ? first.className || first.tagName : 'aucun'} haut=${first ? Math.round(first.getBoundingClientRect().top) : '?'} px, écran ${window.innerWidth}×${window.innerHeight}`,
        });
    };
    let layoutTimer = null;
    window.addEventListener('hashchange', () => {
        clearTimeout(layoutTimer);
        layoutTimer = setTimeout(logLayout, 1500);
    });
    setTimeout(logLayout, 4000);
    // Le fondu sous l'heure (theme.css, body::before) seulement quand la page a défilé : en haut, le carrousel
    // part du bord de l'écran sans voile (Lucas, 9 nov.).
    if (typeof document.addEventListener === 'function') {
        document.addEventListener(
            'scroll',
            (event) => {
                const el = event.target;
                if (!el || !el.classList || !el.classList.contains('kaona__main') || !document.body) return;
                document.body.classList.toggle('is-scrolled', el.scrollTop > 12);
            },
            { capture: true, passive: true }
        );
    }
    window.addEventListener('kaona-native', (event) => {
        const detail = event.detail || {};
        if (detail.type === 'ready') {
            sendTabbar();
            setTimeout(logLayout, 2500);
        }
        for (const fn of listeners.get(detail.type) || []) {
            try {
                fn(detail);
            } catch (err) {
                console.warn('[ios-native]', err);
            }
        }
    });
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
    // La barre native suit l'ouverture du lecteur (body.is-playing) et la largeur de l'écran.
    let lastVisible = null;
    const refresh = () => {
        const visible = tabbarVisible();
        if (visible === lastVisible) return;
        lastVisible = visible;
        sendTabbar();
    };
    const watchBody = () => {
        if (typeof MutationObserver === 'function' && document.body) {
            new MutationObserver(refresh).observe(document.body, { attributes: true, attributeFilter: ['class'] });
        }
    };
    if (document.body) watchBody();
    else document.addEventListener('DOMContentLoaded', watchBody, { once: true });
    window.addEventListener('resize', refresh);
    // Sans le pont (PC, Android…), haptic() ne fait rien : l'écouteur ne coûte qu'un test.
    document.addEventListener(
        'click',
        (event) => {
            const el = event.target?.closest?.('button, a, [role="button"]');
            if (!el || el.disabled) return;
            for (const [selector, style] of HAPTIC_RULES) {
                if (el.matches(selector)) {
                    haptic(style || el.dataset.haptic || 'light');
                    return;
                }
            }
        },
        true
    );
}

const activityLast = new Map();

/**
 * Activité en direct (Dynamic Island, écran verrouillé) : id stable, data = { action: 'start' | 'update' | 'end',
 * kind: 'download' | 'tv', title, subtitle, progress (0–1 ou -1), detail, playbackStart, playbackEnd (ms), done }.
 * Les mises à jour sont limitées à une par seconde (iOS en ignore au-delà).
 */
export function liveActivity(id, data) {
    if (!hasNativeBridge() || !id) return;
    if (data.action === 'update') {
        const now = Date.now();
        if (now - (activityLast.get(id) || 0) < 1000) return;
        activityLast.set(id, now);
    }
    if (data.action === 'end') activityLast.delete(id);
    post({ type: 'activity', id: String(id), ...data });
}
