// Android : le lecteur natif (Media3/ExoPlayer, KaonaVideoPlayer.kt) remplace libmpv.
// MainActivity expose window.KaonaAndroidVideo ; il comprend un sous-ensemble des commandes
// et propriétés de mpv (pause, piste, volume, vitesse, position, sous-titres) et ignore le reste.

/** Le pont vers le lecteur natif, ou null hors de l'appli Android. */
export function androidBridge() {
    return typeof window !== 'undefined' && window.KaonaAndroidVideo ? window.KaonaAndroidVideo : null;
}

// Les ordres qui règlent l'appareil (AppOrders.kt) : le serveur de la télécommande, un toucher de l'écran, une mise à
// jour, les réglages de la box (son accueil, la tuile de l'ordinateur, la fréquence de l'interface, le grain et le
// voile, l'image de la télé, l'écran d'accessibilité), l'Accueil Kaona à ouvrir, ses rangées et la liste de l'écran
// de veille. Android ne donne window.KaonaAndroidOrders qu'aux pages de l'appli, jamais au cadre d'un autre site.
const androidOrders = () => (typeof window !== 'undefined' && typeof window.KaonaAndroidOrders?.postMessage === 'function' ? window.KaonaAndroidOrders : null);
export const hasAndroidOrders = () => !!androidOrders();

/** Envoie un ordre (`androidOrder('tapAt', x, y)`) ; vrai s'il est parti. Sa suite, s'il en a une, vient par window.__kaona…. */
export function androidOrder(name, ...args) {
    const port = androidOrders();
    if (!port) return false;
    port.postMessage(JSON.stringify({ name, args }));
    return true;
}

/** Vrai sur une Google TV / Android TV. */
export function isAndroidTv(bridge = androidBridge()) {
    try {
        if (bridge && typeof bridge.isTv === 'function' && bridge.isTv()) return true;
    } catch {
        /* rien */
    }
    return typeof navigator !== 'undefined' && /GoogleTV|Android TV|AFT|BRAVIA|sdk_google_atv|Leanback/i.test(navigator.userAgent || '');
}

const json = (fn, fallback) => {
    try {
        return JSON.parse(fn());
    } catch {
        return fallback;
    }
};

// The update server: kaona-api's address from the build (VITE_KAONA_API); without it, no update is looked for.
const UPDATES_API = (import.meta.env && import.meta.env.VITE_KAONA_API) ? String(import.meta.env.VITE_KAONA_API).replace(/\/+$/, '') + '/v1/updates/video' : '';
let pendingUpdate = null;

/** Kaolu Player sur un téléphone : une seule appli pour Musique et Vidéo, donc une seule mise à jour. */
const phoneInPlayer = (bridge) => !isAndroidTv(bridge) && typeof document !== 'undefined' && document.documentElement.getAttribute('data-in-player') === '1';

/** L'appli de Google Play (window.KaonaTv.store() de MainActivity) : c'est Play qui la met à jour. */
const playStore = () => {
    try {
        return typeof window !== 'undefined' && !!window.KaonaTv && typeof window.KaonaTv.store === 'function' && window.KaonaTv.store() === 'play';
    } catch {
        return false;
    }
};

/** Les méthodes de l'hôte Tauri remplacées sur Android. */
export function androidHost(bridge, invoke) {
    const host = androidMethods(bridge, invoke);
    if (!phoneInPlayer(bridge)) return host;
    // Le téléphone, dans Kaolu Player : les commandes de l'hôte Tauri restent (update_check, update_install), les
    // mêmes que Réglages de Musique (src-tauri/src/android.rs). La recherche du jour et son bandeau sont à Musique :
    // ici, seulement le bouton.
    for (const name of ['checkUpdate', 'installUpdate', 'onUpdateProgress']) delete host[name];
    return Object.assign(host, { canUpdate: !playStore(), updatesOnDemand: true });
}

function androidMethods(bridge, invoke) {
    const isLandscape = () => document.documentElement.classList.contains('is-immersive-landscape');

    async function enterImmersiveLandscape() {
        if (typeof bridge.enterImmersiveLandscape === 'function') bridge.enterImmersiveLandscape();
        document.documentElement.classList.add('is-immersive-landscape');
        document.body.classList.add('is-immersive-landscape');
        return true;
    }

    async function exitImmersiveLandscape() {
        document.documentElement.classList.remove('is-immersive-landscape');
        document.body.classList.remove('is-immersive-landscape');
        if (typeof bridge.exitImmersiveLandscape === 'function') bridge.exitImmersiveLandscape();
        return false;
    }

    return {
        async mpvStatus() {
            return json(() => bridge.getStatusJson(), { available: true, version: 'Media3' });
        },
        async mpvDisplayHdr() {
            const st = json(() => bridge.getStatusJson(), null);
            if (st && st.displayHdr && typeof st.displayHdr === 'object') {
                return st.displayHdr;
            }
            return { supported: true, enabled: true, bitsPerChannel: 12, colorSpace: 'BT2020_PQ (MediaCodec)', refreshHz: 0 };
        },
        async mpvPlay(url, options = {}) {
            bridge.play(JSON.stringify({ url, ...options }));
        },
        async mpvCommand(args) {
            bridge.command(JSON.stringify(args.map(String)));
        },
        async mpvSetProperty(name, value) {
            bridge.setProperty(String(name), String(value));
        },
        async mpvStop() {
            bridge.stop();
        },
        async mpvGetState() {
            return json(() => bridge.getStateJson(), {
                active: false,
                paused: true,
                timePos: 0,
                duration: 0,
                volume: 100,
                muted: false,
                speed: 1,
                tracks: [],
            });
        },
        async setScreenBrightness(level) {
            if (typeof bridge.setScreenBrightness === 'function') bridge.setScreenBrightness(Number(level));
        },
        async enterPictureInPicture() {
            return typeof bridge.enterPictureInPicture === 'function' ? !!bridge.enterPictureInPicture() : false;
        },
        async toggleFullscreen() {
            if (isLandscape()) await exitImmersiveLandscape();
            else await enterImmersiveLandscape();
            return isLandscape();
        },
        async setFullscreen(on) {
            if (on) await enterImmersiveLandscape();
            else await exitImmersiveLandscape();
            return !!on;
        },
        async isFullscreen() {
            return isLandscape();
        },
        async setWindowTitle() {},
        async setOrientation(mode = 'portrait') {
            if (mode === 'landscape') await enterImmersiveLandscape();
            else await exitImmersiveLandscape();
            return mode;
        },
        async setAlwaysOnTop(on) {
            if (on && typeof bridge.enterPictureInPicture === 'function') return !!bridge.enterPictureInPicture();
            return false;
        },
        enterImmersiveLandscape,
        exitImmersiveLandscape,
        async getOfflineStorageStats() {
            return invoke('offline_storage_stats').catch(() => ({ usedBytes: 0, fileCount: 0 }));
        },
        async clearAllOfflineFiles() {
            return invoke('offline_clear_all').catch(() => 0);
        },
        // Mises à jour sur Android : kaona-api sert l'APK publiée (scripts/release-android.mjs --publish),
        // une seule pour téléphone et TV (android-universal). L'appli la télécharge, vérifie son empreinte
        // et ouvre l'installeur d'Android : même clé de signature, donc les données restent (comptes, sources).
        canUpdate: true,
        async checkUpdate() {
            if (!UPDATES_API) return null;
            const current = await this.appVersion();
            const ask = async (target) => {
                const res = await this.fetchImpl(`${UPDATES_API}/${target}/universal/${encodeURIComponent(current)}`, { method: 'GET', headers: { Accept: 'application/json' } });
                if (res.status === 204) return null;
                if (!res.ok) throw new Error(`serveur HTTP ${res.status}`);
                const u = await res.json();
                return u && u.url && u.signature ? u : null;
            };
            // Les Google TV ont leur propre suite de versions (« androidtv ») : Kaolu Player, qui
            // réunit Musique et Vidéo, y remplace Kaona Video par une mise à jour ; les téléphones gardent la leur.
            // Dans Kaolu Player, seulement cette suite : celle des téléphones y remettrait l'appli vidéo seule.
            let tv = false;
            try { tv = !!(bridge && typeof bridge.isTv === 'function' && bridge.isTv()); } catch { /* rien */ }
            const inPlayer = typeof document !== 'undefined' && document.documentElement.getAttribute('data-in-player') === '1';
            let u = tv ? await ask('androidtv').catch((e) => { if (inPlayer) throw e; return null; }) : null;
            if (!u && !inPlayer) u = await ask('android');
            if (!u) return null;
            pendingUpdate = u;
            return { version: u.version, current, notes: u.notes || '' };
        },
        async installUpdate() {
            if (!pendingUpdate) throw new Error('aucune mise à jour trouvée');
            if (!hasAndroidOrders()) throw new Error('mise à jour impossible sur cette version');
            await new Promise((resolve, reject) => {
                window.__kaonaUpdateDone = (err) => {
                    window.__kaonaUpdateDone = null;
                    if (!err) resolve();
                    else if (err === 'permission') reject(new Error('Autorise Kaolu Player à installer des applis, puis reviens : l’installation reprendra seule'));
                    else reject(new Error(err));
                };
                androidOrder('downloadAndInstallUpdate', pendingUpdate.url, pendingUpdate.signature);
            });
        },
        async onUpdateProgress(cb) {
            window.__kaonaUpdateProgress = (pct) => cb({ received: pct, total: 100 });
            return () => {
                window.__kaonaUpdateProgress = null;
            };
        },
    };
}
