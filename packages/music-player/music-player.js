/* ═══════════════════════════════════════════════════════════════════════════
   uppwind-music-player — Shared Music Player Engine, Bar, Fullscreen & Media Session
   ───────────────────────────────────────────────────────────────────────────
   Pure standalone module with zero dependency on Uppwind globals or routes.
   All catalogue resolution, account actions, external volume, context menus,
   and optional live radio are injected via `host` and `options`.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (rootGlobal) {
    'use strict';

    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

    /* (5 dec. 2026, CH3, les raccords Chambre / Uppwind OS) un curseur de volume ne se repeint pas tant qu'on le tient — pas
       tant qu'il a le focus : un curseur clique garde le focus de sa page, meme quand on regle le volume ailleurs (le petit
       lecteur de la Chambre, une touche du clavier) ; il montrait alors l'ancien volume, le son ayant change. Tenu : un
       appui en cours, ou une saisie (clavier, molette, glisse) il y a moins de 0,6 s, dans une page qui a le focus. */
    const enMain = (x) => !!x && typeof document !== 'undefined' && document.activeElement === x && document.hasFocus()
        && ((x.matches && x.matches(':active')) || Date.now() - (x.__uwSaisi || 0) < 600);
    const saisi = (x) => { if (x) x.__uwSaisi = Date.now(); };

    /* (1.9.4) The kept state. With storage blocked (a browser setting, a sandboxed frame), naming localStorage is already an
       error, `typeof` included: every access is inside a try. What could not be written stays in memory for the page. */
    const memory = new Map();
    const store = {
        get(key) {
            if (memory.has(key)) return memory.get(key);
            try { return localStorage.getItem(key); } catch (e) { return null; }
        },
        set(key, value) {
            try { localStorage.setItem(key, value); memory.delete(key); } catch (e) { memory.set(key, String(value)); }
        }
    };

    function formatTime(s) {
        if (!Number.isFinite(s) || s < 0) s = 0;
        s = Math.floor(s);
        const h = Math.floor(s / 3600);
        const m = Math.floor((s % 3600) / 60);
        const r = s % 60;
        return h > 0
            ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
            : `${m}:${String(r).padStart(2, '0')}`;
    }

    const S = (d, o) => `<svg class="mu-i${o && o.cls ? ' ' + o.cls : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"${o && o.fill ? ' data-fill' : ''}>${d}</svg>`;

    /* (1.5.0) Lecture ↔ Pause en un seul dessin : deux moities de triangle deviennent deux barres (et l'inverse). Le triangle
       est centre dans le bouton (sa boite de 7 a 18,5 : un demi-point a droite du milieu, le centre optique d'un triangle) */
    const PP_PLAY = [[[7, 5], [12.75, 8.65], [12.75, 15.35], [7, 19]], [[12.75, 8.65], [18.5, 12], [18.5, 12], [12.75, 15.35]]];
    const PP_PAUSE = [[[6.4, 5], [10.2, 5], [10.2, 19], [6.4, 19]], [[13.8, 5], [17.6, 5], [17.6, 19], [13.8, 19]]];
    const ppD = (k) => [0, 1].map((h) => 'M' + PP_PLAY[h].map((p, i) => [p[0] + (PP_PAUSE[h][i][0] - p[0]) * k, p[1] + (PP_PAUSE[h][i][1] - p[1]) * k]
        .map((v) => v.toFixed(2)).join(' ')).join('L') + 'Z').join('');
    const calmMotion = () => typeof document === 'undefined' || document.hidden
        || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
        || (document.documentElement && (document.documentElement.classList.contains('uw-calm') || document.documentElement.classList.contains('uw-lite')));
    // (1.8.0) la meme chose, et les appareils lents (html[data-perf="low"]) : pour les nouveaux mouvements
    const quietMotion = () => calmMotion() || (typeof document !== 'undefined' && !!document.documentElement && document.documentElement.dataset.perf === 'low');

    const ICONS = {
        play: S('<path d="M8 5.6v12.8a1 1 0 0 0 1.53.85l10.1-6.4a1 1 0 0 0 0-1.7L9.53 4.75A1 1 0 0 0 8 5.6z"/>', { fill: 1 }),
        pause: S('<rect x="6.4" y="5" width="3.8" height="14" rx="1.1"/><rect x="13.8" y="5" width="3.8" height="14" rx="1.1"/>', { fill: 1 }),
        prev: S('<rect x="5.2" y="5.2" width="2.3" height="13.6" rx="1"/><path d="M18.8 6.3v11.4a.9.9 0 0 1-1.4.75l-8.3-5.7a.9.9 0 0 1 0-1.5l8.3-5.7a.9.9 0 0 1 1.4.75z"/>', { fill: 1 }),
        next: S('<rect x="16.5" y="5.2" width="2.3" height="13.6" rx="1"/><path d="M5.2 6.3v11.4a.9.9 0 0 0 1.4.75l8.3-5.7a.9.9 0 0 0 0-1.5L6.6 5.55a.9.9 0 0 0-1.4.75z"/>', { fill: 1 }),
        shuffle: S('<path d="M3 7.2h3.3c2.1 0 3.4 1.2 4.4 3l1.9 3.5c1 1.9 2.4 3.1 4.5 3.1H20.5M3 16.8h3.3c1.3 0 2.3-.5 3.1-1.3M20.5 7.2H17c-1.3 0-2.3.5-3.1 1.3"/><path d="M18.2 4.8l2.4 2.4-2.4 2.4M18.2 14.4l2.4 2.4-2.4 2.4"/>'),
        repeat: S('<path d="M4.5 11.2V9.6a3.4 3.4 0 0 1 3.4-3.4h11"/><path d="M16.4 3.8l2.5 2.4-2.5 2.4"/><path d="M19.5 12.8v1.6a3.4 3.4 0 0 1-3.4 3.4h-11"/><path d="M7.6 20.2l-2.5-2.4 2.5-2.4"/>'),
        repeat1: S('<path d="M4.5 11.2V9.6a3.4 3.4 0 0 1 3.4-3.4h11"/><path d="M16.4 3.8l2.5 2.4-2.5 2.4"/><path d="M19.5 12.8v1.6a3.4 3.4 0 0 1-3.4 3.4h-11"/><path d="M7.6 20.2l-2.5-2.4 2.5-2.4"/><path d="M11.1 10.6l1.5-.9v5" stroke-width="1.6"/>'),
        heart: S('<path d="M12 19.6s-6.9-4.3-8.4-8.6C2.6 8 4.5 5.2 7.4 5.2c1.9 0 3.4 1 4.6 2.7 1.2-1.7 2.7-2.7 4.6-2.7 2.9 0 4.8 2.8 3.8 5.8-1.5 4.3-8.4 8.6-8.4 8.6z"/>'),
        heartOn: S('<path d="M12 19.6s-6.9-4.3-8.4-8.6C2.6 8 4.5 5.2 7.4 5.2c1.9 0 3.4 1 4.6 2.7 1.2-1.7 2.7-2.7 4.6-2.7 2.9 0 4.8 2.8 3.8 5.8-1.5 4.3-8.4 8.6-8.4 8.6z"/>', { fill: 1 }),
        addList: S('<path d="M4 6.4h11.5M4 11.2h11.5M4 16h6.6"/><path d="M17.6 13.4v7.2M14 17h7.2"/>'),
        queue: S('<path d="M4 6.2h12M4 11h12M4 15.8h7"/><path d="M15.2 14.2v6.2l5-3.1z" data-solid/>'),
        vol0: S('<path d="M4 9.4v5.2h3.4l4.6 4V5.4L7.4 9.4z" data-solid/><path d="M15.5 9.5l5 5M20.5 9.5l-5 5"/>'),
        vol1: S('<path d="M4 9.4v5.2h3.4l4.6 4V5.4L7.4 9.4z" data-solid/><path d="M15.2 9.6a3.4 3.4 0 0 1 0 4.8"/>'),
        vol2: S('<path d="M4 9.4v5.2h3.4l4.6 4V5.4L7.4 9.4z" data-solid/><path d="M15.2 9.6a3.4 3.4 0 0 1 0 4.8"/><path d="M17.8 7.1a7 7 0 0 1 0 9.8"/>'),
        // (1.6.0) un seul haut-parleur : ses deux ondes s'eteignent une a une avec le volume, une barre se trace en travers en muet
        volLive: S('<path d="M4 9.4v5.2h3.4l4.6 4V5.4L7.4 9.4z" data-solid/><path class="mp-w1" d="M15.2 9.6a3.4 3.4 0 0 1 0 4.8"/><path class="mp-w2" d="M17.8 7.1a7 7 0 0 1 0 9.8"/><path class="mp-sl" d="M3.5 3.5l17 17"/>', { cls: 'mu-i--vol' }),
        full: S('<path d="M4.5 9V4.5H9M19.5 9V4.5H15M4.5 15v4.5H9M19.5 15v4.5H15"/>'),
        close: S('<path d="M6.6 6.6l10.8 10.8M17.4 6.6 6.6 17.4"/>'),
        note: S('<path d="M9.2 17.2V6.6l9.6-1.9v10.6"/><circle cx="6.8" cy="17.2" r="2.4"/><circle cx="16.4" cy="15.3" r="2.4"/>'),
        radio: S('<circle cx="12" cy="12" r="2" data-solid/><path d="M8.3 8.3a5.2 5.2 0 0 0 0 7.4M15.7 8.3a5.2 5.2 0 0 1 0 7.4M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8"/>')
    };

    const DEFAULT_OPTIONS = {
        offline: false,
        mediaSession: true,
        lazyMediaSession: false,
        fullscreen: true,
        canvasVideo: true,
        liveRadio: false,
        storageKey: 'mp-state',
        eventName: '',
        likeButton: true,
        addButton: true,
        queueButton: true,
        fullscreenButton: true,
        defaultRadioTitle: 'Live Radio'
    };

    function normalizeTrack(raw, fallbackId) {
        if (!raw || typeof raw !== 'object') return null;
        const id = String(raw.id || fallbackId || '');
        if (!id) return null;
        const streamUrl = raw.streamUrl != null ? String(raw.streamUrl) : (typeof raw.audio === 'string' ? raw.audio : (raw.src != null ? String(raw.src) : (raw.url != null ? String(raw.url) : '')));
        const album = raw.album != null ? String(raw.album) : (raw.releaseTitle != null ? String(raw.releaseTitle) : '');
        return Object.assign({}, raw, {
            id,
            title: String(raw.title || 'Untitled'),
            artist: String(raw.artist || ''),
            album,
            releaseTitle: raw.releaseTitle != null ? String(raw.releaseTitle) : album,
            cover: String(raw.cover || ''),
            duration: Number.isFinite(raw.duration) && raw.duration > 0 ? +raw.duration : 0,
            streamUrl,
            audio: typeof raw.audio === 'string' ? raw.audio : streamUrl
        });
    }

    /* ═══════════════════════════════════════════════════════════════════════
       1. PLAYBACK ENGINE
       ═══════════════════════════════════════════════════════════════════════ */
    function createEngine(config) {
        const cfg = config || {};
        const host = cfg.host || {};
        const opts = Object.assign({}, DEFAULT_OPTIONS, cfg.options || {});

        const listeners = new Set();
        const trackCache = new Map();
        const indispo = new Set();
        // without a network, a failed load says nothing about the title itself
        // (1.9.9) host.playsOffline(): some of its titles play without a network, a failed one is reported and passed over
        const horsLigne = () => typeof navigator !== 'undefined' && navigator.onLine === false
            && !(typeof host.playsOffline === 'function' && host.playsOffline());
        // titles marked after a playback error: a network that comes back gives them another chance
        const enPanne = new Set();
        const auRetour = () => {
            if (!enPanne.size) return;
            enPanne.forEach((id) => indispo.delete(id));
            enPanne.clear();
            notify();
        };
        if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('online', auRetour);
        const ID_RE = /^[A-Za-z0-9_.:\-[\]() ]{1,160}$/;

        const emitHost = (type, data) => {
            if (typeof host.onEvent === 'function') {
                try { host.onEvent(type, data); } catch (e) { /* ignore host error */ }
            }
        };

        const audio = typeof Audio !== 'undefined' ? new Audio() : {
            preload: 'auto', paused: true, currentTime: 0, duration: 0, readyState: 0, volume: 0.8, muted: false, src: '',
            play: () => Promise.resolve(), pause: () => {}, getAttribute: () => '', removeAttribute: () => {}, load: () => {}, addEventListener: () => {}
        };
        audio.preload = 'auto';

        let items = [];
        let order = [];
        let pos = -1;
        let fileUser = [];
        let ctx = { key: '', name: '', title: '' };
        let lancements = 0; // lists started (playTracks): the same key played again is another run
        let cur = null; // { id, from: 'ctx' | 'queue' }
        let shuffle = false;
        // (1.9.5) titles taken out of the list playing (removeFromNext), in its order: { id, at, n }. `at`: the index in
        // `items` of the title each came before; `n` counts them, the last one taken out goes back first (insertInNext).
        let ecartes = [];
        let nEcartes = 0;
        let repeat = 'off'; // 'off' | 'all' | 'one'
        let vol = 0.8;
        let coupe = false;
        let avantMuet = 0;
        let radioAvant = 0;
        let source = opts.liveRadio ? 'radio' : 'tracks';
        let utilise = !opts.lazyMediaSession;
        let veutJouer = false;
        let extrait = false;
        let erreurs = 0;
        let compte = '';
        let jeton = 0;
        let enAttente = 0;
        let radioLancee = '';
        let attente = false;      // (1.1.0) host.loadSource branche la source : en attente

        const hasMasterGain = () => typeof host.hasMasterVolumeGain === 'function' && !!host.hasMasterVolumeGain();
        /* (1.3.0) host.transport() : une autre horloge que l'element (la version etiree d'Uppwind joue son propre son,
           bien plus long que le titre) — null, ou { time(), duration(), paused(), loading(), play(), pause(), seek(s),
           trackTime() }. Tant qu'il y en a une, l'etat, Play / Pause, la barre et les commandes de l'ecran verrouille
           passent par elle, et la fin de l'element ne fait pas passer au titre suivant : l'hote le dit (trackEnded()). */
        const horloge = () => {
            if (typeof host.transport !== 'function') return null;
            try { const t = host.transport(); return t && typeof t.time === 'function' ? t : null; } catch (e) { return null; }
        };
        const getExternalVol = () => {
            if (typeof host.getVolume === 'function') {
                try {
                    const v = +host.getVolume();
                    if (Number.isFinite(v)) return Math.max(0, Math.min(1, v));
                } catch (e) { /* ignore */ }
            }
            return null;
        };
        const setExternalVol = (v) => {
            if (typeof host.setVolume === 'function') {
                try { host.setVolume(v); } catch (e) { /* ignore */ }
            }
        };

        const volPropre = () => (hasMasterGain() ? 1 : (coupe ? 0 : vol));

        function lire() {
            if (!opts.storageKey) return;
            let p;
            try { p = JSON.parse(store.get(opts.storageKey) || 'null'); } catch (e) { p = null; }
            if (!p || typeof p !== 'object') return;
            if (typeof p.vol === 'number' && p.vol >= 0 && p.vol <= 1) vol = p.vol;
            else if (typeof p.volume === 'number' && p.volume >= 0 && p.volume <= 1) vol = p.volume;
            coupe = !!p.mute;
            shuffle = !!p.shuffle;
            repeat = p.repeat === 'all' || p.repeat === 'one' ? p.repeat : 'off';
            // The whole list and its drawn order, as kept: cut to 500 (and then
            // read in the list's order), a long shuffle came back unshuffled.
            const brut = Array.isArray(p.items) ? p.items.slice(0, 50000) : [];
            const nouvel = new Map(); // index kept -> index here
            const ids = [];
            brut.forEach((x, k) => { if (typeof x === 'string' && ID_RE.test(x)) { nouvel.set(k, ids.length); ids.push(x); } });
            const okOrd = Array.isArray(p.order) && p.order.length === brut.length && p.order.every((i) => Number.isInteger(i) && i >= 0 && i < brut.length);
            const ord = okOrd ? p.order.filter((k) => nouvel.has(k)).map((k) => nouvel.get(k)) : ids.map((_, i) => i);
            if (okOrd && Number.isInteger(p.pos) && p.pos >= 0) p.pos = p.order.slice(0, p.pos + 1).filter((k) => nouvel.has(k)).length - 1;
            items = ids;
            order = ord;
            pos = Number.isInteger(p.pos) && p.pos >= -1 && p.pos < order.length ? p.pos : -1;
            fileUser = Array.isArray(p.queue) ? p.queue.filter((x) => typeof x === 'string' && ID_RE.test(x)).slice(0, 500) : [];
            if (p.ctx && typeof p.ctx.key === 'string') {
                const nm = String(p.ctx.name || p.ctx.title || '').slice(0, 120);
                ctx = { key: p.ctx.key.slice(0, 200), name: nm, title: nm };
            }
            if (p.cur && typeof p.cur.id === 'string' && ID_RE.test(p.cur.id)) {
                cur = { id: p.cur.id, from: p.cur.from === 'queue' ? 'queue' : 'ctx' };
                enAttente = Number.isFinite(+p.time) && +p.time > 0 ? +p.time : 0;
            }
            if (opts.liveRadio) {
                source = cur && p.source !== 'radio' ? 'tracks' : 'radio';
            } else {
                source = cur ? 'tracks' : 'none';
            }
        }
        lire();

        if (!hasMasterGain()) {
            const initExt = getExternalVol();
            if (initExt !== null) {
                vol = initExt;
                if (vol > 0) avantMuet = vol;
            }
        }

        let garderT = 0;
        function garder(vite) {
            if (!opts.storageKey) return;
            clearTimeout(garderT);
            const f = () => {
                // (1.1.0) un contexte que l'hote dit ephemere (host.isTransient) : rien de sa file ni de son titre n'est
                // garde, seulement les reglages (volume, aleatoire, repetition)
                let passager = false;
                if (typeof host.isTransient === 'function') {
                    try { passager = !!host.isTransient(cur ? cur.id : '', ctx.key); } catch (e) { passager = false; }
                }
                if (passager) {
                    store.set(opts.storageKey, JSON.stringify({ v: 1, items: [], order: [], pos: -1, queue: [], ctx: { key: '', name: '' }, cur: null, time: 0, vol, mute: coupe, shuffle, repeat, source: opts.liveRadio ? 'radio' : 'tracks' }));
                    return;
                }
                // (1.3.0) une horloge de l'hote : la position dans le titre, la sienne
                const T = horloge();
                const tt = T && typeof T.trackTime === 'function' ? +T.trackTime() || 0 : (audio.currentTime || enAttente || 0);
                try {
                    store.set(opts.storageKey, JSON.stringify({
                        v: 1,
                        items,
                        order,
                        pos,
                        queue: fileUser,
                        ctx: { key: ctx.key, name: ctx.name },
                        cur,
                        time: cur ? Math.round(tt * 10) / 10 : 0,
                        vol,
                        mute: coupe,
                        shuffle,
                        repeat,
                        source
                    }));
                } catch (e) { /* private browsing or quota */ }
            };
            if (vite) f();
            else garderT = setTimeout(f, 800);
        }
        if (typeof window !== 'undefined') {
            window.addEventListener('pagehide', () => { garder(true); garderEntendus(); });
        }

        function resolveTrackSync(id) {
            if (!id) return null;
            if (typeof host.getTrackSync === 'function') {
                const t = normalizeTrack(host.getTrackSync(id), id);
                if (t) { trackCache.set(id, t); return t; }
            }
            if (typeof host.resolveTrack === 'function') {
                try {
                    const r = host.resolveTrack(id);
                    if (r && typeof r.then !== 'function') {
                        const t = normalizeTrack(r, id);
                        if (t) { trackCache.set(id, t); return t; }
                    } else if (r && typeof r.then === 'function') {
                        r.then((resolved) => {
                            const t = normalizeTrack(resolved, id);
                            if (t) {
                                trackCache.set(id, t);
                                notify();
                            }
                        }).catch(() => {});
                    }
                } catch (e) { /* ignore */ }
            }
            return trackCache.get(id) || null;
        }

        function toTrackId(item) {
            if (typeof item === 'string') return item;
            if (item && typeof item === 'object' && item.id) {
                const t = normalizeTrack(item, item.id);
                if (t) trackCache.set(t.id, t);
                return String(item.id);
            }
            return '';
        }

        function extraitDe(t) {
            if (!t) return '';
            if (typeof host.resolvePreviewUrl === 'function') {
                try { return String(host.resolvePreviewUrl(t) || ''); } catch (e) { return ''; }
            }
            return String(t.previewUrl || '');
        }

        function adresse(t) {
            if (!t) return '';
            if (extrait) return extraitDe(t);
            return String(t.streamUrl || (typeof t.audio === 'string' ? t.audio : '') || '');
        }

        function etatRadio() {
            if (!opts.liveRadio || !host.radio || typeof host.radio.getState !== 'function') return null;
            try { return host.radio.getState(); } catch (e) { return null; }
        }

        function radioNiveau() {
            const r = etatRadio();
            return r && typeof r.volume === 'number' ? r.volume : 1;
        }

        function session(t) {
            if (!opts.mediaSession || typeof navigator === 'undefined') return;
            const ms = navigator.mediaSession;
            if (!ms || typeof MediaMetadata !== 'function' || !t || source !== 'tracks') return;
            let meta = null;
            if (typeof host.getMediaMetadata === 'function') {
                try { meta = host.getMediaMetadata(t); } catch (e) { meta = null; }
            }
            if (!meta) {
                const artUrl = t.cover
                    ? (typeof location !== 'undefined' && !/^https?:|^data:/i.test(t.cover) ? location.origin + t.cover : t.cover)
                    : '';
                meta = {
                    title: t.title,
                    artist: t.artist,
                    album: t.album || t.releaseTitle || '',
                    artwork: artUrl ? [{ src: artUrl, sizes: '640x640', type: 'image/jpeg' }] : []
                };
            }
            try { ms.metadata = new MediaMetadata(meta); } catch (e) { /* ignore */ }
            sessionGestes();
        }

        let gestesPoses = '';
        function sessionGestes() {
            if (!opts.mediaSession || typeof navigator === 'undefined') return;
            const ms = navigator.mediaSession;
            if (!ms || !utilise) return;
            const T = source === 'tracks' ? horloge() : null;
            try {
                ms.playbackState = source === 'radio'
                    ? ((etatRadio() || {}).playing ? 'playing' : 'paused')
                    : ((T ? T.paused() : audio.paused) ? 'paused' : 'playing');
            } catch (e) { /* ignore */ }
            const quoi = source;
            if (gestesPoses === quoi) return;
            gestesPoses = quoi;
            const agir = (a, f) => { try { ms.setActionHandler(a, f); } catch (e) { /* unsupported */ } };
            agir('play', () => play());
            agir('pause', () => pause());
            agir('stop', () => stop());
            const titres = quoi === 'tracks';
            agir('previoustrack', titres ? () => prev() : null);
            agir('nexttrack', titres ? () => next() : null);
            agir('seekto', titres ? (d) => { if (d && Number.isFinite(d.seekTime)) seek(d.seekTime); } : null);
            // iOS shows ±10 s in place of previous/next when these exist.
            const sauts = titres && opts.mediaSeekButtons !== false;
            agir('seekbackward', sauts ? (d) => seek(time() - ((d && d.seekOffset) || 10)) : null);
            agir('seekforward', sauts ? (d) => seek(time() + ((d && d.seekOffset) || 10)) : null);
        }

        function faireTaire() {
            if (opts.liveRadio && host.radio && typeof host.radio.stop === 'function') {
                try {
                    const rs = etatRadio();
                    if (rs && rs.playing) host.radio.stop();
                } catch (e) { /* ignore */ }
            }
            if (typeof host.silenceOthers === 'function') {
                try { host.silenceOthers(audio); } catch (e) { /* ignore */ }
            }
        }

        function charger(id, a, jouer) {
            const t = resolveTrackSync(id);
            // Heard in its context: the next shuffle of it puts it after the others.
            if (t && cur && cur.from === 'ctx' && cur.id === id) entendu(ctx.key, id);
            jeton++;
            extrait = false;
            compte = '';
            enAttente = a > 0 ? a : 0;
            if (!t) {
                cur = null;
                audio.removeAttribute('src');
                try { audio.load(); } catch (e) { /* ignore */ }
                notify();
                return false;
            }
            if (!cur || cur.id !== t.id) cur = { id: t.id, from: 'ctx' };
            if (!t.streamUrl && !(typeof t.audio === 'string' && t.audio)) extrait = !!extraitDe(t);
            const src = adresse(t);
            if (!src) {
                indispo.add(t.id);
                emitHost('error', { trackId: t.id, track: t, reason: 'no-source' });
                notify({ error: 'unavailable', failed: t.id });
                return false;
            }
            attente = false;
            /* (1.1.0) host.loadSource(audio, track, url) : l'hote peut brancher lui-meme la source (une adresse a demander
               d'abord, un flux HLS par MSE). false : rien, le lecteur pose audio.src comme toujours. true : branche, tout de
               suite. Une promesse : le lecteur attend (loading), puis joue si on le lui a demande — sauf si un autre titre
               a ete charge entre-temps ; false ou une erreur : le titre est indisponible. Appele pour CHAQUE titre (l'hote
               defait ainsi ce qu'il avait branche pour le precedent). */
            if (typeof host.loadSource === 'function') {
                let pris = false;
                try { pris = host.loadSource(audio, t, src); } catch (e) { pris = false; }
                if (pris && typeof pris.then === 'function') {
                    const j = jeton;
                    attente = true;
                    veutJouer = !!jouer;
                    if (jouer) { source = 'tracks'; utilise = true; faireTaire(); }
                    session(t);
                    notify();
                    const fini = (ok) => {
                        if (j !== jeton) return;
                        attente = false;
                        if (!ok) {
                            veutJouer = false;
                            if (horsLigne()) { audio.removeAttribute('src'); notify(); return; }
                            indispo.add(t.id);
                            emitHost('error', { trackId: t.id, track: t, reason: 'unavailable' });
                            notify({ error: 'unavailable', failed: t.id });
                            return;
                        }
                        // (Pause pendant l'attente : veutJouer est retombe, on ne lance rien)
                        if (veutJouer) jouer_();
                        else notify();
                        garder();
                    };
                    pris.then((ok) => fini(!!ok), () => fini(false));
                    return true;
                }
                if (pris === true) {
                    session(t);
                    if (jouer) jouer_();
                    else notify();
                    garder();
                    return true;
                }
            }
            audio.src = src;
            try { audio.load(); } catch (e) { /* ignore */ }
            session(t);
            if (jouer) jouer_();
            else notify();
            garder();
            return true;
        }

        function jouer_() {
            if (!cur) return;
            veutJouer = true;
            source = 'tracks';
            utilise = true;
            faireTaire();
            audio.volume = volPropre();
            const p = audio.play();
            if (p && typeof p.catch === 'function') {
                p.catch(() => {
                    if (audio.paused) {
                        veutJouer = false;
                        notify();
                    }
                });
            }
            notify();
        }

        // A true shuffle: a uniform draw (crypto when there is one, without
        // modulo bias), each title once a round, and a round of a context goes on
        // from one play to the next: the titles not yet heard there come first,
        // until all of them have been (then a new round).
        function hasard(n) {
            const c = typeof crypto !== 'undefined' && crypto.getRandomValues ? crypto : null;
            if (!c || n <= 1) return Math.floor(Math.random() * n);
            const lim = Math.floor(0x100000000 / n) * n;
            const b = new Uint32Array(1);
            do c.getRandomValues(b); while (b[0] >= lim);
            return b[0] % n;
        }
        function brasser(a) {
            for (let i = a.length - 1; i > 0; i--) {
                const j = hasard(i + 1);
                const tmp = a[i]; a[i] = a[j]; a[j] = tmp;
            }
            return a;
        }
        // Uppwind's spacing: the next title, among the first twelve left, one of
        // another release and artist than the last where there is one.
        function antiClusterIndices(arr, firstIdx) {
            if (arr.length <= 2) return arr;
            const meta = (idx) => {
                const t = resolveTrackSync(items[idx]) || {};
                const rel = String(t.release || t.single || t.album || t.cover || '').toLowerCase();
                const art = String(t.artist || '').toLowerCase();
                return { rel, art };
            };
            const out = [];
            const pool = arr.slice();
            let prev = firstIdx >= 0 ? meta(firstIdx) : { rel: '', art: '' };
            while (pool.length) {
                let pick = 0;
                for (let k = 0; k < Math.min(pool.length, 12); k++) {
                    const m = meta(pool[k]);
                    const sameRel = prev.rel && m.rel && prev.rel === m.rel;
                    const sameArt = prev.art && m.art && prev.art === m.art;
                    if (!sameRel && !sameArt) { pick = k; break; }
                    if (!sameRel && pick === 0) pick = k;
                }
                const chosen = pool.splice(pick, 1)[0];
                out.push(chosen);
                prev = meta(chosen);
            }
            return out;
        }

        const ENTENDUS_MAX = 20; // contexts remembered
        const cleEntendus = opts.storageKey ? opts.storageKey + ':heard' : '';
        let entendus = null; // { [ctxKey]: [ids] }, the newest context last
        function lesEntendus() {
            if (entendus) return entendus;
            entendus = {};
            if (cleEntendus) {
                try { const v = JSON.parse(store.get(cleEntendus) || 'null'); if (v && typeof v === 'object') entendus = v; } catch (e) { /* none */ }
            }
            return entendus;
        }
        let entendusT = 0;
        function entendu(cle, id) {
            if (!cle || !id) return;
            const e = lesEntendus();
            const l = (e[cle] || []).filter((x) => x !== id);
            l.push(id);
            delete e[cle];
            e[cle] = l.slice(-20000);
            const cles = Object.keys(e);
            for (const k of cles.slice(0, Math.max(0, cles.length - ENTENDUS_MAX))) delete e[k];
            clearTimeout(entendusT);
            entendusT = setTimeout(garderEntendus, 1500);
        }
        function garderEntendus() {
            clearTimeout(entendusT);
            if (!cleEntendus || !entendus) return;
            store.set(cleEntendus, JSON.stringify(entendus));
        }
        // The order of a round: `premier` (the title asked for) first, then the
        // titles not heard yet in this context, then the others; `recents` (the
        // end of the last round) kept out of the start of the next one.
        function melanger(n, premier, cle, recents) {
            const deja = new Set((cle && lesEntendus()[cle]) || []);
            const neufs = [], vus = [], tard = [];
            const loin = new Set(recents || []);
            for (let i = 0; i < n; i++) {
                if (i === premier) continue;
                if (loin.has(items[i])) tard.push(i);
                else if (deja.has(items[i])) vus.push(i);
                else neufs.push(i);
            }
            // All heard: a new round for this context.
            if (!neufs.length && cle && lesEntendus()[cle]) { delete entendus[cle]; neufs.push(...vus.splice(0)); }
            let ordre = [...antiClusterIndices(brasser(neufs), premier), ...antiClusterIndices(brasser(vus), -1)];
            // The last round's end goes into the second half of this one.
            if (tard.length) {
                const tete = ordre.slice(0, Math.min(ordre.length, Math.ceil(n / 2)));
                ordre = [...tete, ...brasser([...ordre.slice(tete.length), ...tard])];
            }
            return premier >= 0 ? [premier, ...ordre] : ordre;
        }

        function playTracks(ids, debut, cle, nom, o) {
            o = o || {};
            const l = (ids || []).map(toTrackId).filter((id) => ID_RE.test(id) && !!resolveTrackSync(id));
            if (!l.length) return false;
            let i = Math.max(0, Math.min(l.length - 1, +debut || 0));
            if (o.shuffle != null) shuffle = !!o.shuffle;
            items = l;
            ecartes = [];
            if (shuffle) {
                // Started at random: the round's first title, not any title.
                order = melanger(l.length, o.random ? -1 : i, String(cle || 'track').slice(0, 200));
                pos = 0;
            } else {
                order = l.map((_, k) => k);
                pos = i;
            }
            const nm = String(nom || '').slice(0, 120);
            ctx = { key: String(cle || 'track').slice(0, 200), name: nm, title: nm, run: ++lancements };
            erreurs = 0;
            cur = { id: items[order[pos]], from: 'ctx' };
            source = 'tracks';
            return charger(items[order[pos]], 0, o.autoPlay !== false);
        }

        function playTrack(id, cle, nom) {
            const tid = toTrackId(id);
            return playTracks(tid ? [tid] : [], 0, cle || 'track', nom || '');
        }

        function suivant(auto) {
            if (fileUser.length) {
                const id = fileUser.shift();
                cur = { id, from: 'queue' };
                return charger(id, 0, true);
            }
            if (!order.length) return false;
            let p = pos + 1;
            if (p >= order.length) {
                if (repeat === 'all') {
                    p = 0;
                    if (shuffle) {
                        const m = Math.min(Math.floor(items.length / 2), 15);
                        order = melanger(items.length, -1, ctx.key, m ? order.slice(-m).map((k) => items[k]) : []);
                    }
                } else if (auto) {
                    veutJouer = false;
                    pos = 0;
                    cur = { id: items[order[0]], from: 'ctx' };
                    charger(items[order[0]], 0, false);
                    return false;
                } else {
                    p = 0;
                }
            }
            pos = p;
            cur = { id: items[order[pos]], from: 'ctx' };
            return charger(items[order[pos]], 0, true);
        }

        function next() {
            if (source === 'radio') return false;
            erreurs = 0;
            return suivant(false);
        }

        function prev() {
            if (source === 'radio' || !cur) return false;
            erreurs = 0;
            const T = horloge();
            if ((T ? T.time() : (audio.currentTime || 0)) > 3 || !order.length) {
                seek(0);
                if (T) { if (T.paused()) play(); } else if (audio.paused) jouer_();
                return true;
            }
            let p = cur.from === 'queue' ? pos : pos - 1;
            if (p < 0) {
                if (repeat === 'all') p = order.length - 1;
                else {
                    seek(0);
                    if (audio.paused) jouer_();
                    return true;
                }
            }
            pos = p;
            cur = { id: items[order[pos]], from: 'ctx' };
            return charger(items[order[pos]], 0, true);
        }

        function toggleShuffle() {
            shuffle = !shuffle;
            if (items.length) {
                const ici = cur && cur.from === 'ctx' ? order[pos] : (order[pos] != null ? order[pos] : 0);
                if (shuffle) {
                    // The titles heard in this context (melanger) come after the others.
                    order = melanger(items.length, ici, ctx.key);
                    pos = 0;
                } else {
                    order = items.map((_, k) => k);
                    pos = ici;
                }
            }
            garder();
            notify();
            return shuffle;
        }

        function cycleRepeat() {
            repeat = repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off';
            garder();
            notify();
            return repeat;
        }

        function addToQueue(ids) {
            const arr = Array.isArray(ids) ? ids : [ids];
            const l = arr.map(toTrackId).filter((id) => ID_RE.test(id) && !!resolveTrackSync(id));
            fileUser = fileUser.concat(l).slice(0, 500);
            let radioJoue = false;
            try { const r = etatRadio(); radioJoue = !!(r && r.playing); } catch (e) { radioJoue = false; }
            if (!cur && fileUser.length && !radioJoue) {
                const id = fileUser.shift();
                cur = { id, from: 'queue' };
                source = 'tracks';
                charger(id, 0, false);
            }
            garder();
            notify();
            return l.length;
        }

        function playNext(ids) {
            const arr = Array.isArray(ids) ? ids : [ids];
            const l = arr.map(toTrackId).filter((id) => ID_RE.test(id) && !!resolveTrackSync(id));
            fileUser = l.concat(fileUser).slice(0, 500);
            let radioJoue = false;
            try { const r = etatRadio(); radioJoue = !!(r && r.playing); } catch (e) { radioJoue = false; }
            if (!cur && fileUser.length && !radioJoue) {
                const id = fileUser.shift();
                cur = { id, from: 'queue' };
                source = 'tracks';
                charger(id, 0, false);
            }
            garder();
            notify();
            return l.length;
        }

        // Titles added at the end of the context (« Suite automatique »: the
        // similar songs the host finds), not to the user's queue; the ones
        // already in it are left out. Gives how many were added.
        function extend(ids) {
            if (source !== 'tracks' || !items.length) return 0;
            const deja = new Set(items);
            const arr = Array.isArray(ids) ? ids : [ids];
            const l = [...new Set(arr.map(toTrackId))].filter((id) => ID_RE.test(id) && !deja.has(id) && !ecarte(id) && !!resolveTrackSync(id));
            if (!l.length) return 0;
            const base = items.length;
            items = items.concat(l);
            order = order.concat(l.map((_, k) => base + k));
            garder();
            notify();
            return l.length;
        }

        // Another way on for the end of the context (« Suite automatique »: a
        // lane chosen): the titles of `drop` not reached yet (after the current
        // one, in the order played, shuffled or not) leave the list, and `ids`
        // come at its end, as extend does (the ones still in it left out). The
        // title playing, those already played and the user's queue stay; the
        // order of the others too. None of `ids` can come in: nothing changes
        // (the titles of `drop` stay). Gives { removed, added, ids } (`ids`:
        // those added).
        function replaceUpcoming(drop, ids) {
            if (source !== 'tracks' || !items.length) return { removed: 0, added: 0, ids: [] };
            const out = new Set((Array.isArray(drop) ? drop : [drop]).map(toTrackId));
            // From the next one on: the title playing from the context is at
            // `pos`; one played from the user's queue and further in the
            // context too leaves it (it would come again right after).
            const partis = new Set();
            for (let k = pos + 1; k < order.length; k++) {
                const i = order[k];
                if (out.has(items[i])) partis.add(i);
            }
            const deja = new Set(items.filter((_, i) => !partis.has(i)));
            const arr = Array.isArray(ids) ? ids : [ids];
            const l = [...new Set(arr.map(toTrackId))].filter((id) => ID_RE.test(id) && !deja.has(id) && !ecarte(id) && !!resolveTrackSync(id));
            if (!l.length) return { removed: 0, added: 0, ids: [] };
            if (partis.size) {
                const nouvel = new Map(); // index before -> index now
                const gardes = [];
                items.forEach((id, i) => { if (!partis.has(i)) { nouvel.set(i, gardes.length); gardes.push(id); } });
                items = gardes;
                order = order.filter((i) => !partis.has(i)).map((i) => nouvel.get(i));
                recaler(partis);
            }
            const base = items.length;
            items = items.concat(l);
            order = order.concat(l.map((_, k) => base + k));
            garder();
            notify();
            return { removed: partis.size, added: l.length, ids: l };
        }

        // The titles of `ids` not reached yet out of the context, nothing in
        // their place (the current title, the played ones and the user queue
        // stay). Gives how many left; none, nothing changed nor notified.
        function dropUpcoming(ids) {
            if (source !== 'tracks' || !items.length) return 0;
            const out = new Set((Array.isArray(ids) ? ids : [ids]).map(toTrackId));
            const partis = new Set();
            for (let k = pos + 1; k < order.length; k++) {
                if (out.has(items[order[k]])) partis.add(order[k]);
            }
            if (!partis.size) return 0;
            const nouvel = new Map();
            const gardes = [];
            items.forEach((id, i) => { if (!partis.has(i)) { nouvel.set(i, gardes.length); gardes.push(id); } });
            items = gardes;
            order = order.filter((i) => !partis.has(i)).map((i) => nouvel.get(i));
            recaler(partis);
            garder();
            notify();
            return partis.size;
        }

        // The titles of the context, in the list's order (played or not).
        function contextIds() {
            return items.slice();
        }

        // (1.9.5) The titles taken out of it since it started (removeFromNext), in the list's order.
        function removedIds() {
            return ecartes.map((x) => x.id);
        }
        const ecarte = (id) => ecartes.some((x) => x.id === id);
        // `partis`: indices that leave `items`; the titles taken out before keep their place among those left.
        function recaler(partis) {
            for (const x of ecartes) { let n = 0; for (const i of partis) if (i < x.at) n++; x.at -= n; }
        }

        function queue() {
            const apres = [];
            if (order.length) {
                for (let k = 1; k <= Math.min(order.length - 1, 80); k++) {
                    const p = pos + k;
                    if (p >= order.length) { if (repeat !== 'all') break; }
                    apres.push(items[order[p % order.length]]);
                }
            }
            const now = cur ? cur.id : '';
            return {
                now,
                current: now,
                queue: fileUser.slice(),
                user: fileUser.slice(),
                next: apres,
                upNext: apres,
                ctx: { key: ctx.key, name: ctx.name, title: ctx.name, run: ctx.run || 0 }
            };
        }

        function removeFromQueue(i) {
            if (!(i >= 0 && i < fileUser.length)) return false;
            fileUser.splice(i, 1);
            garder();
            notify();
            return true;
        }

        function moveInQueue(fromIdx, toIdx) {
            const f = +fromIdx, t = +toIdx;
            if (!Number.isInteger(f) || !Number.isInteger(t) || f < 0 || f >= fileUser.length || t < 0 || t >= fileUser.length || f === t) return false;
            const [moved] = fileUser.splice(f, 1);
            fileUser.splice(t, 0, moved);
            garder();
            notify();
            return true;
        }

        function moveInNext(fromOffset, toOffset) {
            const f = +fromOffset, t = +toOffset;
            if (!Number.isInteger(f) || !Number.isInteger(t) || f < 0 || t < 0 || f === t || !order.length) return false;
            const fi = pos + 1 + f, ti = pos + 1 + t;
            if (fi < 0 || fi >= order.length || ti < 0 || ti >= order.length) return false;
            const [moved] = order.splice(fi, 1);
            order.splice(ti, 0, moved);
            garder();
            notify();
            return true;
        }

        // (1.9.5) A title taken out leaves the list too, or a new order (shuffle turned on or off, another shuffled round)
        // and the next start would bring it back. `ecartes` keeps its place in the list, for insertInNext (undo); extend
        // and replaceUpcoming leave it out until another list plays. `opts.skip`: a title only passed over (a tap further
        // down the queue) or moved to the user's queue leaves this round and stays in the list.
        function removeFromNext(offset, o2) {
            const o = +offset;
            if (!Number.isInteger(o) || o < 0 || !order.length) return false;
            const idx = pos + 1 + o;
            if (idx < 0 || idx >= order.length) return false;
            const [k] = order.splice(idx, 1);
            if (!(o2 && o2.skip) && !order.includes(k)) {
                const n = ecartes.filter((x) => x.at <= k).length; // those taken out before it, in the list's order
                recaler([k]);
                ecartes.splice(n, 0, { id: items[k], at: k, n: ++nEcartes });
                items.splice(k, 1);
                order = order.map((i) => (i > k ? i - 1 : i));
            }
            garder();
            notify();
            return true;
        }

        function insertInQueue(ids, toIdx) {
            const l = (Array.isArray(ids) ? ids : [ids]).map((x) => String(x || '')).filter(Boolean);
            if (!l.length) return 0;
            if (!cur && !radioJoue() && fileUser.length === 0) {
                const first = l[0];
                const rest = l.slice(1);
                if (rest.length) fileUser.push(...rest.slice(0, 200));
                source = 'tracks';
                cur = { id: first, from: 'queue' };
                garder();
                charger(first, 0, true);
                return l.length;
            }
            const t = Number.isInteger(+toIdx) ? Math.max(0, Math.min(fileUser.length, +toIdx)) : fileUser.length;
            const room = Math.max(0, 200 - fileUser.length);
            const slice = l.slice(0, room);
            if (!slice.length) return 0;
            fileUser.splice(t, 0, ...slice);
            garder();
            notify();
            return slice.length;
        }

        function insertInNext(ids, toOffset) {
            const l = (Array.isArray(ids) ? ids : [ids]).map((x) => String(x || '')).filter(Boolean);
            if (!l.length) return 0;
            if (!order.length) return insertInQueue(l, 0);
            const off = Number.isInteger(+toOffset) ? Math.max(0, +toOffset) : Math.max(0, order.length - (pos + 1));
            const ti = Math.max(pos + 1, Math.min(order.length, pos + 1 + off));
            // (1.2.0) order tient des INDICES de items, pas des identifiants : un titre glisse dans « Next from »
            // y entrait comme identifiant, et items[order[p]] ne rendait plus rien
            const idx = [];
            l.forEach((id) => {
                // (1.9.5) one taken out before goes back to its place in the list, even when the list holds it twice
                let e = -1;
                ecartes.forEach((x, i) => { if (x.id === id && (e < 0 || x.n > ecartes[e].n)) e = i; });
                if (e >= 0) {
                    const k = ecartes[e].at;
                    ecartes.splice(e, 1);
                    for (let i = e; i < ecartes.length; i++) ecartes[i].at += 1;
                    items.splice(k, 0, id);
                    order = order.map((i) => (i >= k ? i + 1 : i));
                    idx.forEach((i, m) => { if (i >= k) idx[m] = i + 1; });
                    idx.push(k);
                    return;
                }
                let k = items.indexOf(id);
                if (k < 0) { items.push(id); k = items.length - 1; }
                idx.push(k);
            });
            order.splice(ti, 0, ...idx);
            garder();
            notify();
            return l.length;
        }

        /* (1.2.0) extendContext(ids, cle) : ajoute des titres a la FIN du contexte qui joue (une station sans fin), sans
           rien relancer ; seulement si le contexte est toujours `cle` (une autre lecture lancee entre-temps : rien). */
        function extendContext(ids, cle) {
            if (cle != null && ctx.key !== String(cle)) return 0;
            const l = (Array.isArray(ids) ? ids : [ids]).map(toTrackId).filter((id) => ID_RE.test(id) && !!resolveTrackSync(id));
            let n = 0;
            l.forEach((id) => {
                if (items.length >= 2000) return;
                items.push(id);
                order.push(items.length - 1);
                n++;
            });
            if (n) { garder(); notify(); }
            return n;
        }

        function clearQueue() {
            fileUser = [];
            garder();
            notify();
        }

        function play() {
            if (source === 'radio') {
                if (opts.liveRadio && host.radio && typeof host.radio.play === 'function') host.radio.play();
                return;
            }
            // (1.3.0) l'horloge de l'hote joue a la place de l'element (dans le geste : elle peut y lancer son son)
            const T = cur ? horloge() : null;
            if (T) {
                veutJouer = true;
                utilise = true;
                faireTaire();
                T.play();
                notify();
                return;
            }
            if (!cur) {
                if (fileUser.length) {
                    const id = fileUser.shift();
                    cur = { id, from: 'queue' };
                    charger(id, 0, true);
                } else if (typeof host.getDefaultTracks === 'function') {
                    const def = host.getDefaultTracks();
                    if (def && Array.isArray(def.ids) && def.ids.length) {
                        playTracks(def.ids, 0, def.ctxKey || 'default', def.ctxTitle || '');
                    }
                }
                return;
            }
            // (1.1.0) la source se branche encore (host.loadSource) : elle jouera des qu'elle est prete
            if (attente) { veutJouer = true; notify(); return; }
            if (!audio.getAttribute('src')) {
                charger(cur.id, enAttente, true);
                return;
            }
            // an element in error does not play again: its source is loaded anew, from where it stopped
            if (audio.error) {
                charger(cur.id, enAttente || audio.currentTime || 0, true);
                return;
            }
            jouer_();
        }

        function pause() {
            if (source === 'radio') {
                if (opts.liveRadio && host.radio && typeof host.radio.stop === 'function') host.radio.stop();
                return;
            }
            veutJouer = false;
            const T = horloge();
            if (T) { T.pause(); garder(); notify(); return; }
            audio.pause();
            if (attente) notify();
        }

        function toggle() {
            if (source === 'radio') {
                if (opts.liveRadio && host.radio && typeof host.radio.toggle === 'function') host.radio.toggle();
                return;
            }
            const T = horloge();
            if (T) { if (T.paused()) play(); else pause(); return; }
            if (attente) { if (veutJouer) pause(); else play(); return; }
            if (audio.paused) play();
            else pause();
        }

        function seek(s) {
            if (source === 'radio' || !cur) return;
            const T = horloge();
            if (T) {
                const dt = +T.duration() || 0;
                T.seek(Math.max(0, Math.min(dt > 0 ? dt - 0.25 : Infinity, +s || 0)));
                garder();
                notify();
                return;
            }
            const d = audio.duration;
            const v = Math.max(0, Math.min(Number.isFinite(d) && d > 0 ? d - 0.25 : Infinity, +s || 0));
            if (audio.readyState >= 1) {
                try { audio.currentTime = v; } catch (e) { /* ignore */ }
            } else {
                enAttente = v;
            }
            garder();
            notify();
        }

        let syncingExtVol = false;
        function setVolume(v) {
            const x = Math.max(0, Math.min(1, +v || 0));
            if (hasMasterGain()) {
                setExternalVol(x);
                if (x > 0 && source === 'radio' && host.radio && typeof host.radio.setVolume === 'function' && radioNiveau() === 0) {
                    host.radio.setVolume(radioAvant || 0.25);
                }
                return;
            }
            if (source === 'radio' && host.radio && typeof host.radio.setVolume === 'function') {
                host.radio.setVolume(x);
                return;
            }
            vol = x;
            if (x > 0) { avantMuet = x; coupe = false; }
            else coupe = true;
            audio.volume = volPropre();
            if (!syncingExtVol) {
                syncingExtVol = true;
                setExternalVol(coupe ? 0 : vol);
                syncingExtVol = false;
            }
            garder();
            notify();
        }

        function toggleMute() {
            if (hasMasterGain()) {
                const n = getExternalVol() || 0;
                const rn = source === 'radio' ? radioNiveau() : 1;
                if (n > 0 && rn > 0) {
                    avantMuet = n;
                    setExternalVol(0);
                    return;
                }
                // (5 dec. 2026) le niveau d'avant la coupure, garde par l'hote (il survit au rechargement, et suit une coupure
                // faite ailleurs) ; sinon celui d'ici
                if (n === 0) {
                    let a = NaN;
                    if (typeof host.getVolumeBeforeMute === 'function') { try { a = +host.getVolumeBeforeMute(); } catch (e) { a = NaN; } }
                    setExternalVol(a > 0 && a <= 1 ? a : (avantMuet > 0 ? avantMuet : 0.5));
                }
                if (source === 'radio' && host.radio && typeof host.radio.setVolume === 'function' && rn === 0) {
                    host.radio.setVolume(radioAvant || 0.25);
                }
                return;
            }
            if (source === 'radio' && host.radio && typeof host.radio.setVolume === 'function') {
                const rn = radioNiveau();
                if (rn > 0) { radioAvant = rn; host.radio.setVolume(0); }
                else host.radio.setVolume(radioAvant || 0.25);
                return;
            }
            coupe = !coupe;
            if (!coupe && vol === 0) vol = avantMuet > 0 ? avantMuet : 0.5;
            audio.volume = volPropre();
            if (!syncingExtVol) {
                syncingExtVol = true;
                setExternalVol(coupe ? 0 : vol);
                syncingExtVol = false;
            }
            garder();
            notify();
        }

        function time() {
            if (source === 'radio') {
                const s = etatRadio();
                return s && s.startedAt ? Math.max(0, Math.min(s.duration || Infinity, (Date.now() - s.startedAt) / 1000)) : 0;
            }
            const T = horloge();
            if (T) return Math.max(0, +T.time() || 0);
            return audio.readyState >= 1 ? (audio.currentTime || 0) : enAttente;
        }

        function playRadio(id) {
            if (!opts.liveRadio || !host.radio || typeof host.radio.play !== 'function') return false;
            veutJouer = false;
            audio.pause();
            source = 'radio';
            utilise = true;
            const ok = host.radio.play(id);
            garder();
            notify();
            return ok;
        }

        function stop() {
            veutJouer = false;
            if (source === 'radio' && opts.liveRadio && host.radio && typeof host.radio.stop === 'function') {
                host.radio.stop();
            }
            const T = source === 'tracks' ? horloge() : null;
            if (T) T.pause();
            audio.pause();
            garder(true);
            notify();
        }

        function state() {
            const t = cur ? resolveTrackSync(cur.id) : null;
            const rad = etatRadio();
            const T = source === 'tracks' ? horloge() : null;
            const d = source === 'radio'
                ? (rad ? rad.duration : 0)
                : T ? (+T.duration() || 0) : (Number.isFinite(audio.duration) && audio.duration > 0
                    ? audio.duration
                    : (t && typeof host.getDuration === 'function' ? host.getDuration(t.id) : (t ? t.duration : 0)));
            const master = hasMasterGain();
            const extV = master ? (getExternalVol() || 0) : null;
            return {
                source,
                playing: source === 'radio' ? !!(rad && rad.playing) : T ? !T.paused() : !audio.paused,
                loading: source === 'radio' ? !!(rad && rad.loading) : T ? !!(typeof T.loading === 'function' && T.loading()) : (attente || (!audio.paused && audio.readyState < 3)),
                transport: !!T,
                track: t ? t.id : (cur ? cur.id : ''),
                trackData: t,
                from: cur ? cur.from : '',
                preview: source === 'tracks' && extrait,
                ctx: { key: ctx.key, name: ctx.name, title: ctx.name, run: ctx.run || 0 },
                time: time(),
                duration: d || 0,
                volume: master ? extV : (source === 'radio' ? (rad ? rad.volume : 0.25) : vol),
                muted: master
                    ? !(extV > 0) || (source === 'radio' && !!(rad && rad.volume === 0))
                    : (source === 'radio' ? !!(rad && rad.volume === 0) : coupe),
                shuffle,
                repeat,
                canPrev: source === 'tracks' && !!cur,
                canNext: source === 'tracks' && (fileUser.length > 0 || order.length > 1 || repeat === 'all'),
                queueLen: fileUser.length + Math.max(0, order.length - pos - 1),
                radio: rad,
                unavailable: cur && cur.id ? indispo.has(cur.id) : false
            };
        }

        function notify(extra) {
            // (1.3.0) l'horloge de l'hote : l'ecran verrouille suit son Play / Pause, pas celui de l'element
            if (source === 'tracks' && horloge()) sessionGestes();
            const st = extra ? Object.assign(state(), extra) : state();
            listeners.forEach((cb) => {
                try { cb(st); } catch (e) { /* ignore */ }
            });
            if (opts.eventName && typeof window !== 'undefined' && typeof CustomEvent === 'function') {
                try { window.dispatchEvent(new CustomEvent(opts.eventName, { detail: st })); } catch (e) { /* ignore */ }
            }
            emitHost('state', st);
        }

        /* ── Audio events ── */
        audio.addEventListener('loadedmetadata', () => {
            if (cur && Number.isFinite(audio.duration) && !extrait && typeof host.onDurationLoaded === 'function') {
                try { host.onDurationLoaded(cur.id, audio.duration); } catch (e) { /* ignore */ }
            }
            if (enAttente > 0 && Number.isFinite(audio.duration) && enAttente < audio.duration - 1) {
                try { audio.currentTime = enAttente; } catch (e) { /* ignore */ }
            }
            enAttente = 0;
            notify();
        });

        audio.addEventListener('playing', () => {
            erreurs = 0;
            if (cur) indispo.delete(cur.id);
            // several titles had failed and one plays: that was the network, not the titles
            if (enPanne.size >= 3) auRetour();
            else if (cur) enPanne.delete(cur.id);
            const k = jeton + ':' + (cur ? cur.id : '');
            if (cur && compte !== k) {
                compte = k;
                if (typeof host.onTrackPlayed === 'function') {
                    try { host.onTrackPlayed(cur.id, cur.from === 'queue' ? 'queue' : ctx.key); } catch (e) { /* ignore */ }
                }
            }
            notify();
        });

        ['play', 'pause', 'waiting', 'canplay', 'durationchange'].forEach((n) => audio.addEventListener(n, () => {
            if (n === 'play') {
                const t = cur ? resolveTrackSync(cur.id) : null;
                session(t);
                emitHost('play', { trackId: cur ? cur.id : '', track: t, ctx, state: state() });
            }
            if (n === 'pause') {
                garder();
                emitHost('pause', { trackId: cur ? cur.id : '', track: cur ? resolveTrackSync(cur.id) : null, ctx, state: state() });
            }
            sessionGestes();
            notify();
        }));

        // la fin du titre : la meme, que l'element la dise ou l'horloge de l'hote (trackEnded)
        function trackEnded() {
            emitHost('ended', { trackId: cur ? cur.id : '', ctx });
            if (repeat === 'one') {
                const T = horloge();
                if (T) { T.seek(0); T.play(); notify(); return; }
                try { audio.currentTime = 0; } catch (e) { /* ignore */ }
                jouer_();
                return;
            }
            suivant(true);
        }
        audio.addEventListener('ended', () => {
            // (1.3.0) une horloge de l'hote mene : la fin de l'element n'est pas celle de ce qu'on entend
            if (horloge()) return;
            trackEnded();
        });

        audio.addEventListener('error', () => {
            if (!cur || !audio.getAttribute('src')) return;
            // the network is gone: stay on this title, ready to be played again
            if (horsLigne()) {
                veutJouer = false;
                audio.pause();
                notify();
                return;
            }
            const j = jeton;
            const t = resolveTrackSync(cur.id);
            if (!extrait && t && extraitDe(t)) {
                extrait = true;
                audio.src = adresse(t);
                try { audio.load(); } catch (e) { /* ignore */ }
                if (veutJouer) jouer_();
                else notify();
                return;
            }
            indispo.add(cur.id);
            enPanne.add(cur.id);
            emitHost('error', { trackId: cur.id, track: t, reason: 'unavailable' });
            notify({ error: 'unavailable', failed: cur.id });
            if (veutJouer && erreurs < items.length + fileUser.length) {
                erreurs++;
                setTimeout(() => { if (j === jeton) suivant(true); }, 350);
            } else {
                veutJouer = false;
            }
        });

        /* ── External subscriptions ── */
        let unsubVolume = null;
        if (typeof host.onVolumeChange === 'function') {
            try {
                unsubVolume = host.onVolumeChange((extVol, extMuted) => {
                    if (!hasMasterGain() && !syncingExtVol) {
                        if (typeof extVol === 'number' && Number.isFinite(extVol)) {
                            vol = Math.max(0, Math.min(1, extVol));
                            if (vol > 0) avantMuet = vol;
                        }
                        coupe = extMuted !== undefined ? !!extMuted : (vol === 0);
                        audio.volume = volPropre();
                    }
                    notify();
                });
            } catch (e) { /* ignore */ }
        }

        let unsubRadio = null;
        if (opts.liveRadio && host.radio && typeof host.radio.subscribe === 'function') {
            try {
                unsubRadio = host.radio.subscribe((s) => {
                    const st = s || {};
                    if (st.playing) {
                        if (!audio.paused) {
                            veutJouer = false;
                            audio.pause();
                        }
                        source = 'radio';
                        const id = st.id || st.source || 'radio';
                        if (radioLancee !== id) {
                            radioLancee = id;
                            if (typeof host.onRadioContext === 'function') {
                                try { host.onRadioContext('radio:' + id); } catch (e) { /* ignore */ }
                            }
                        }
                        garder();
                    } else {
                        radioLancee = '';
                    }
                    sessionGestes();
                    notify();
                });
            } catch (e) { /* ignore */ }
        }

        let unsubExternalSilence = null;
        if (typeof host.onExternalAudioStart === 'function') {
            try {
                unsubExternalSilence = host.onExternalAudioStart(() => {
                    if (!audio.paused) {
                        veutJouer = false;
                        audio.pause();
                    }
                });
            } catch (e) { /* ignore */ }
        }

        audio.volume = volPropre();
        if (!opts.lazyMediaSession) sessionGestes();

        setTimeout(() => {
            const rad = etatRadio();
            if (rad && rad.playing) source = 'radio';
            notify();
        }, 0);

        function destroy() {
            clearTimeout(garderT);
            if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('online', auRetour);
            if (typeof unsubVolume === 'function') { try { unsubVolume(); } catch (e) { /* ignore */ } }
            if (typeof unsubRadio === 'function') { try { unsubRadio(); } catch (e) { /* ignore */ } }
            if (typeof unsubExternalSilence === 'function') { try { unsubExternalSilence(); } catch (e) { /* ignore */ } }
            listeners.clear();
            try { audio.pause(); audio.removeAttribute('src'); } catch (e) { /* ignore */ }
        }

        const roomsFn = () => {
            if (host.radio && Array.isArray(host.radio.rooms)) {
                return host.radio.rooms.map((r) => ({ id: r.id, name: r.name }));
            }
            return [];
        };

        return {
            state,
            time,
            playTracks,
            playTrack,
            toggle,
            play,
            pause,
            next,
            prev,
            seek,
            setVolume,
            toggleMute,
            toggleShuffle,
            cycleRepeat,
            addToQueue,
            playNext,
            extend,
            replaceUpcoming,
            dropUpcoming,
            contextIds,
            removedIds,
            queue,
            removeFromQueue,
            moveInQueue,
            moveInNext,
            removeFromNext,
            insertInQueue,
            insertInNext,
            extendContext,
            clearQueue,
            playRadio,
            radio: etatRadio,
            stop,
            trackEnded,
            isUnavailable: (id) => indispo.has(String(id || '')),
            rooms: roomsFn,
            getTrack: resolveTrackSync,
            on: (cb) => {
                if (typeof cb === 'function') listeners.add(cb);
                return () => listeners.delete(cb);
            },
            notify,
            destroy,
            _audio: audio
        };
    }

    /* ═══════════════════════════════════════════════════════════════════════
       2. FULLSCREEN PLAYER VIEW (.npfs)
       ═══════════════════════════════════════════════════════════════════════ */
    const FS_MODES = ['blur', 'aura', 'orb', 'orbit', 'drift', 'warp', 'twirl', 'pulse'];

    /* Interface texts. `options.locale` picks a language (English when
       unknown), `options.strings` overrides any key. */
    const LOCALES = {
        en: {
            nothingPlaying: 'Nothing playing', pickSomething: 'Pick something to play', nowPlaying: 'Now playing', nowPlayingRegion: 'Now Playing',
            music: 'Music', onAir: 'On air', live: 'Live', liveRadio: 'Live Radio', player: 'Player',
            visualSettings: 'Visual settings', backgroundSettings: 'Background settings', visualMode: 'Visual mode', closeFullscreen: 'Close full-screen player',
            mode: 'Mode', motion: 'Motion', grain: 'Grain', vignette: 'Vignette',
            mode_blur: 'Blur', mode_aura: 'Aura', mode_orb: 'Orb', mode_orbit: 'Orbit', mode_drift: 'Drift', mode_warp: 'Warp', mode_twirl: 'Twirl', mode_pulse: 'Pulse',
            seek: 'Seek', shuffle: 'Shuffle', enableShuffle: 'Enable shuffle', disableShuffle: 'Disable shuffle',
            previous: 'Previous', next: 'Next', play: 'Play', pause: 'Pause',
            repeat: 'Repeat', enableRepeat: 'Enable repeat', enableRepeatOne: 'Enable repeat one', disableRepeat: 'Disable repeat',
            mute: 'Mute', unmute: 'Unmute', volume: 'Volume', queue: 'Queue', fullScreen: 'Full screen',
            goToCurrent: 'Go to what is playing', saveLiked: 'Save to Liked Tracks', removeLiked: 'Remove from Liked Tracks',
            addToPlaylist: 'Add to a playlist or a crate', addToPlaylistShort: 'Add to playlist'
        },
        fr: {
            nothingPlaying: 'Rien en cours', pickSomething: 'Choisis quelque chose à écouter', nowPlaying: 'En cours', nowPlayingRegion: 'Lecture en cours',
            music: 'Musique', onAir: "À l'antenne", live: 'Direct', liveRadio: 'Radio en direct', player: 'Lecteur',
            visualSettings: 'Réglages visuels', backgroundSettings: 'Réglages du fond', visualMode: 'Mode visuel', closeFullscreen: 'Fermer le lecteur plein écran',
            mode: 'Mode', motion: 'Mouvement', grain: 'Grain', vignette: 'Vignette',
            mode_blur: 'Flou', mode_aura: 'Aura', mode_orb: 'Orbe', mode_orbit: 'Orbite', mode_drift: 'Dérive', mode_warp: 'Distorsion', mode_twirl: 'Tourbillon', mode_pulse: 'Pulsation',
            seek: 'Position', shuffle: 'Aléatoire', enableShuffle: 'Activer la lecture aléatoire', disableShuffle: 'Désactiver la lecture aléatoire',
            previous: 'Précédent', next: 'Suivant', play: 'Lecture', pause: 'Pause',
            repeat: 'Répéter', enableRepeat: 'Activer la répétition', enableRepeatOne: 'Répéter ce titre', disableRepeat: 'Désactiver la répétition',
            mute: 'Couper le son', unmute: 'Remettre le son', volume: 'Volume', queue: "File d'attente", fullScreen: 'Plein écran',
            goToCurrent: 'Aller au titre en cours', saveLiked: 'Ajouter aux favoris', removeLiked: 'Retirer des favoris',
            addToPlaylist: 'Ajouter à une playlist', addToPlaylistShort: 'Ajouter à une playlist'
        },
        es: {
            nothingPlaying: 'Nada en reproducción', pickSomething: 'Elige algo para escuchar', nowPlaying: 'Sonando ahora', nowPlayingRegion: 'Reproducción actual',
            music: 'Música', onAir: 'En antena', live: 'En directo', liveRadio: 'Radio en directo', player: 'Reproductor',
            visualSettings: 'Ajustes visuales', backgroundSettings: 'Ajustes del fondo', visualMode: 'Modo visual', closeFullscreen: 'Cerrar el reproductor a pantalla completa',
            mode: 'Modo', motion: 'Movimiento', grain: 'Grano', vignette: 'Viñeta',
            mode_blur: 'Desenfoque', mode_aura: 'Aura', mode_orb: 'Orbe', mode_orbit: 'Órbita', mode_drift: 'Deriva', mode_warp: 'Distorsión', mode_twirl: 'Remolino', mode_pulse: 'Pulso',
            seek: 'Posición', shuffle: 'Aleatorio', enableShuffle: 'Activar aleatorio', disableShuffle: 'Desactivar aleatorio',
            previous: 'Anterior', next: 'Siguiente', play: 'Reproducir', pause: 'Pausa',
            repeat: 'Repetir', enableRepeat: 'Activar repetición', enableRepeatOne: 'Repetir esta canción', disableRepeat: 'Desactivar repetición',
            mute: 'Silenciar', unmute: 'Activar sonido', volume: 'Volumen', queue: 'Cola', fullScreen: 'Pantalla completa',
            goToCurrent: 'Ir a lo que suena', saveLiked: 'Guardar en favoritos', removeLiked: 'Quitar de favoritos',
            addToPlaylist: 'Añadir a una lista', addToPlaylistShort: 'Añadir a una lista'
        },
        de: {
            nothingPlaying: 'Nichts wird abgespielt', pickSomething: 'Wähle etwas zum Abspielen', nowPlaying: 'Läuft gerade', nowPlayingRegion: 'Aktuelle Wiedergabe',
            music: 'Musik', onAir: 'Auf Sendung', live: 'Live', liveRadio: 'Live-Radio', player: 'Player',
            visualSettings: 'Visuelle Einstellungen', backgroundSettings: 'Hintergrund-Einstellungen', visualMode: 'Visueller Modus', closeFullscreen: 'Vollbild-Player schließen',
            mode: 'Modus', motion: 'Bewegung', grain: 'Körnung', vignette: 'Vignette',
            mode_blur: 'Unschärfe', mode_aura: 'Aura', mode_orb: 'Kugel', mode_orbit: 'Orbit', mode_drift: 'Drift', mode_warp: 'Verzerrung', mode_twirl: 'Wirbel', mode_pulse: 'Puls',
            seek: 'Position', shuffle: 'Zufällig', enableShuffle: 'Zufallswiedergabe an', disableShuffle: 'Zufallswiedergabe aus',
            previous: 'Zurück', next: 'Weiter', play: 'Abspielen', pause: 'Pause',
            repeat: 'Wiederholen', enableRepeat: 'Wiederholen an', enableRepeatOne: 'Titel wiederholen', disableRepeat: 'Wiederholen aus',
            mute: 'Stumm', unmute: 'Ton an', volume: 'Lautstärke', queue: 'Warteschlange', fullScreen: 'Vollbild',
            goToCurrent: 'Zum aktuellen Titel', saveLiked: 'Zu Favoriten hinzufügen', removeLiked: 'Aus Favoriten entfernen',
            addToPlaylist: 'Zu einer Playlist hinzufügen', addToPlaylistShort: 'Zu einer Playlist hinzufügen'
        }
    };
    function makeTranslator(opts) {
        const lang = String((opts && opts.locale) || 'en').toLowerCase().split('-')[0];
        const dict = Object.assign({}, LOCALES.en, LOCALES[lang] || {}, (opts && opts.strings) || {});
        return (key) => (key in dict ? dict[key] : key);
    }

    function createFullscreen(config) {
        const cfg = config || {};
        const engine = cfg.engine;
        const host = cfg.host || {};
        const opts = Object.assign({}, DEFAULT_OPTIONS, cfg.options || {});
        const tr = makeTranslator(opts);
        const radioTitle = opts.defaultRadioTitle && opts.defaultRadioTitle !== DEFAULT_OPTIONS.defaultRadioTitle ? opts.defaultRadioTitle : tr('liveRadio');

        let root = null;
        let els = null;
        let openState = false;
        let rafId = 0;
        let idleTimer = 0;
        let draggingSeek = false;
        let currentCoverUrl = '';
        let coverImg = null;
        let coverLoaded = false;
        let mode = 'aura';
        let speed = 1;
        let grain = 0.25;
        let vig = 0.5;
        let unsubEngine = null;

        function buildDom() {
            if (root) return;
            root = document.createElement('aside');
            root.className = 'npfs mp-npfs np-transport';
            root.setAttribute('role', 'dialog');
            root.setAttribute('aria-modal', 'true');
            root.setAttribute('aria-label', tr('nowPlayingRegion'));
            root.setAttribute('aria-hidden', 'true');
            root.innerHTML = `
                <canvas class="npfs__cv" aria-hidden="true"></canvas>
                <div class="npfs__shade" aria-hidden="true"></div>
                <header class="npfs__top">
                    <span class="npfs__pill"><span class="npfs__dot"></span><span class="npfs__src">${tr('music')}</span></span>
                    <div class="npfs__top-r">
                        <button type="button" class="npfs__gear" data-np="gear" aria-label="${tr('visualSettings')}" aria-expanded="false" aria-controls="mpNpfsSet">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82-.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
                        </button>
                        <button type="button" class="npfs__close" data-np="close" aria-label="${tr('closeFullscreen')}">
                            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/></svg>
                        </button>
                    </div>
                </header>
                <aside class="npfs__set" id="mpNpfsSet" role="region" aria-label="${tr('backgroundSettings')}" hidden>
                    <div class="npfs__set-g">
                        <span class="npfs__set-k">${tr('mode')}</span>
                        <div class="npfs__modes" role="radiogroup" aria-label="${tr('visualMode')}">
                            ${FS_MODES.map((id) => `<button type="button" class="npfs__mode" role="radio" data-mode="${id}" aria-checked="${id === mode}">${tr('mode_' + id)}</button>`).join('')}
                        </div>
                    </div>
                    <label class="npfs__set-row"><span class="npfs__set-k">${tr('motion')}</span><input type="range" class="npfs__range" data-set="speed" min="0" max="2" step="0.05" value="1"><span class="npfs__set-v" data-val="speed">1.0×</span></label>
                    <label class="npfs__set-row"><span class="npfs__set-k">${tr('grain')}</span><input type="range" class="npfs__range" data-set="grain" min="0" max="0.6" step="0.02" value="0.25"><span class="npfs__set-v" data-val="grain">25%</span></label>
                    <label class="npfs__set-row"><span class="npfs__set-k">${tr('vignette')}</span><input type="range" class="npfs__range" data-set="vig" min="0" max="0.85" step="0.02" value="0.5"><span class="npfs__set-v" data-val="vig">50%</span></label>
                </aside>
                <div class="npfs__stage">
                    <div class="npfs__art" data-empty="1">
                        <img class="npfs__img" alt="" draggable="false">
                        <div class="npfs__vinyl" aria-hidden="true"><span></span></div>
                    </div>
                    <div class="npfs__meta">
                        <div class="npfs__kicker">${tr('nowPlaying')}</div>
                        <h1 class="npfs__title">—</h1>
                        <div class="npfs__artist"></div>
                        <div class="npfs__rel" hidden></div>
                        <div class="npfs__prog">
                            <div class="npfs__bar"><div class="npfs__fill"></div></div>
                            <input type="range" class="npfs__seek" min="0" max="100" step="0.1" value="0" aria-label="${tr('seek')}" tabindex="0">
                            <div class="npfs__times"><span class="npfs__t0">0:00</span><span class="npfs__t1">0:00</span></div>
                        </div>
                        <div class="npfs__ctl">
                            <button type="button" class="npfs__step npfs__modebtn" data-np="shuffle" aria-pressed="false" aria-label="${tr('enableShuffle')}" title="${tr('shuffle')}">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>
                            </button>
                            <button type="button" class="npfs__step" data-np="prev" aria-label="${tr('previous')}" title="${tr('previous')}">
                                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z"/></svg>
                            </button>
                            <button type="button" class="npfs__play" data-np="play" aria-label="${tr('play')}">
                                <svg class="npfs__ic-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.14v13.72a1 1 0 0 0 1.55.83l10.5-6.86a1 1 0 0 0 0-1.66L9.55 4.31A1 1 0 0 0 8 5.14z"/></svg>
                                <svg class="npfs__ic-pause" viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>
                            </button>
                            <button type="button" class="npfs__step" data-np="next" aria-label="${tr('next')}" title="${tr('next')}">
                                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z"/></svg>
                            </button>
                            <button type="button" class="npfs__step npfs__modebtn" data-np="repeat" aria-pressed="false" aria-label="${tr('enableRepeat')}" title="${tr('repeat')}">
                                <svg class="npfs__ic-rp" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m17 1 4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="m7 23-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>
                                <svg class="npfs__ic-rp1" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m17 1 4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="m7 23-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/><path d="M11 10h1v4"/></svg>
                            </button>
                            <div class="npfs__volw">
                                <button type="button" class="npfs__mute" data-np="mute" aria-label="${tr('mute')}">
                                    <svg class="npfs__ic-von" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 7.5h3l4-3.5v12l-4-3.5h-3z" fill="currentColor"/><path d="M13.5 7a4 4 0 0 1 0 6M15.8 4.8a7.2 7.2 0 0 1 0 10.4"/></svg>
                                    <svg class="npfs__ic-voff" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 7.5h3l4-3.5v12l-4-3.5h-3z" fill="currentColor"/><path d="M13.5 7.5l4 5M17.5 7.5l-4 5"/></svg>
                                </button>
                                <input type="range" class="npfs__vol" min="0" max="1" step="0.01" value="0.5" aria-label="${tr('volume')}">
                            </div>
                        </div>
                    </div>
                </div>
            `;
            document.body.appendChild(root);

            const q = (s) => root.querySelector(s);
            els = {
                cv: q('.npfs__cv'),
                src: q('.npfs__src'),
                kicker: q('.npfs__kicker'),
                art: q('.npfs__art'),
                img: q('.npfs__img'),
                title: q('.npfs__title'),
                artist: q('.npfs__artist'),
                rel: q('.npfs__rel'),
                prog: q('.npfs__prog'),
                fill: q('.npfs__fill'),
                seek: q('.npfs__seek'),
                t0: q('.npfs__t0'),
                t1: q('.npfs__t1'),
                play: q('[data-np="play"]'),
                prev: q('[data-np="prev"]'),
                next: q('[data-np="next"]'),
                sh: q('[data-np="shuffle"]'),
                rp: q('[data-np="repeat"]'),
                mute: q('[data-np="mute"]'),
                vol: q('.npfs__vol'),
                close: q('[data-np="close"]'),
                gear: q('[data-np="gear"]'),
                set: q('.npfs__set')
            };

            els.close.addEventListener('click', close);
            els.play.addEventListener('click', () => { engine.toggle(); sync(); });
            els.prev.addEventListener('click', () => { engine.prev(); sync(); });
            els.next.addEventListener('click', () => { engine.next(); sync(); });
            els.sh.addEventListener('click', () => { engine.toggleShuffle(); sync(); });
            els.rp.addEventListener('click', () => { engine.cycleRepeat(); sync(); });
            els.mute.addEventListener('click', () => { engine.toggleMute(); sync(); });

            els.vol.addEventListener('input', () => {
                saisi(els.vol);
                engine.setVolume(+els.vol.value);
                sync();
            });

            els.seek.addEventListener('input', () => {
                draggingSeek = true;
                const d = engine.state().duration || 0;
                const s = Math.max(0, Math.min(d, +els.seek.value || 0));
                els.fill.style.transform = `scaleX(${d > 0 ? (s / d).toFixed(4) : 0})`;
                els.t0.textContent = formatTime(s);
            });
            const finishSeek = () => {
                if (!draggingSeek) return;
                draggingSeek = false;
                engine.seek(+els.seek.value || 0);
                sync();
            };
            els.seek.addEventListener('change', finishSeek);
            els.seek.addEventListener('pointerup', finishSeek);

            els.gear.addEventListener('click', (e) => {
                e.stopPropagation();
                const show = els.set.hidden;
                els.set.hidden = !show;
                els.gear.setAttribute('aria-expanded', show ? 'true' : 'false');
            });

            els.set.addEventListener('click', (e) => {
                const mb = e.target.closest('[data-mode]');
                if (!mb) return;
                mode = mb.dataset.mode;
                els.set.querySelectorAll('[data-mode]').forEach((b) => {
                    b.setAttribute('aria-checked', b.dataset.mode === mode ? 'true' : 'false');
                });
            });

            els.set.addEventListener('input', (e) => {
                const k = e.target.dataset.set;
                const v = parseFloat(e.target.value);
                if (k === 'speed') { speed = v; root.querySelector('[data-val="speed"]').textContent = v.toFixed(1) + '×'; }
                if (k === 'grain') { grain = v; root.querySelector('[data-val="grain"]').textContent = Math.round(v * 100) + '%'; }
                if (k === 'vig') { vig = v; root.querySelector('[data-val="vig"]').textContent = Math.round(v * 100) + '%'; }
            });

            root.addEventListener('pointerdown', (e) => {
                if (!els.set.hidden && !els.set.contains(e.target) && !els.gear.contains(e.target)) {
                    els.set.hidden = true;
                    els.gear.setAttribute('aria-expanded', 'false');
                }
            });

            ['pointermove', 'pointerdown', 'keydown'].forEach((ev) => {
                root.addEventListener(ev, wakeIdle, { passive: true });
            });
        }

        function wakeIdle() {
            if (!root) return;
            root.classList.remove('is-idle');
            clearTimeout(idleTimer);
            idleTimer = setTimeout(() => {
                if (openState && els && els.set.hidden) root.classList.add('is-idle');
            }, 3400);
        }

        function loadCover(url) {
            if (url === currentCoverUrl) return;
            currentCoverUrl = url;
            if (!url) {
                els.img.removeAttribute('src');
                els.art.dataset.empty = '1';
                coverLoaded = false;
                return;
            }
            // CORS first; a server that refuses it (no header, or a CDN that
            // cached another origin's) still gets its cover shown: the canvas
            // only draws it, it never reads its pixels.
            const attempt = (cors) => {
                const im = new Image();
                if (cors) im.crossOrigin = 'anonymous';
                im.onload = () => {
                    if (url !== currentCoverUrl) return;
                    els.img.src = url;
                    els.art.dataset.empty = '0';
                    coverImg = im;
                    coverLoaded = true;
                };
                im.onerror = () => {
                    if (url !== currentCoverUrl) return;
                    if (cors) { attempt(false); return; }
                    els.img.removeAttribute('src');
                    els.art.dataset.empty = '1';
                    coverLoaded = false;
                };
                im.src = url;
            };
            attempt(true);
        }

        function drawCanvas(now) {
            if (!els || !els.cv) return;
            const cv = els.cv;
            const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
            const w = Math.max(1, Math.round(cv.clientWidth * dpr));
            const h = Math.max(1, Math.round(cv.clientHeight * dpr));
            if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
            const ctx2d = cv.getContext('2d');
            if (!ctx2d) return;
            const t = (now || 0) * 0.0003 * speed;
            ctx2d.save();
            ctx2d.fillStyle = '#07080d';
            ctx2d.fillRect(0, 0, w, h);
            if (coverLoaded && coverImg) {
                const cx = w / 2 + Math.cos(t) * w * 0.06;
                const cy = h / 2 + Math.sin(t * 0.8) * h * 0.06;
                const rad = Math.max(w, h) * 1.25;
                ctx2d.filter = 'blur(42px) saturate(1.35) brightness(0.55)';
                ctx2d.drawImage(coverImg, cx - rad / 2, cy - rad / 2, rad, rad);
                ctx2d.filter = 'none';
            } else {
                const g = ctx2d.createRadialGradient(w * 0.5, h * 0.45, 10, w * 0.5, h * 0.5, Math.max(w, h) * 0.7);
                g.addColorStop(0, 'rgba(255, 77, 94, 0.22)');
                g.addColorStop(0.5, 'rgba(64, 92, 168, 0.14)');
                g.addColorStop(1, 'rgba(7, 8, 13, 0.95)');
                ctx2d.fillStyle = g;
                ctx2d.fillRect(0, 0, w, h);
            }
            if (vig > 0) {
                const vg = ctx2d.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.75);
                vg.addColorStop(0, 'rgba(0,0,0,0)');
                vg.addColorStop(1, `rgba(0,0,0,${Math.min(0.95, vig)})`);
                ctx2d.fillStyle = vg;
                ctx2d.fillRect(0, 0, w, h);
            }
            ctx2d.restore();
        }

        function sync() {
            if (!openState || !els) return;
            const st = engine.state();
            const isRadio = st.source === 'radio';
            const t = isRadio ? null : (st.track ? engine.getTrack(st.track) : null);

            root.classList.toggle('np-transport', !isRadio);
            root.classList.toggle('is-playing', !!st.playing);

            els.src.textContent = isRadio && st.radio ? (st.radio.name || radioTitle) : tr('music');
            els.kicker.textContent = isRadio ? tr('onAir') : tr('nowPlaying');

            const title = isRadio ? (st.radio && (st.radio.title || st.radio.name)) || radioTitle : (t ? t.title : tr('nothingPlaying'));
            const artist = isRadio ? (st.radio && st.radio.artist) || tr('live') : (t ? t.artist : '');
            const album = !isRadio && t ? (t.album || t.releaseTitle || '') : '';
            const year = !isRadio && t && t.releaseYear ? String(t.releaseYear) : '';

            els.title.textContent = title;
            els.artist.textContent = artist;
            if (album) {
                els.rel.textContent = year ? `${album} · ${year}` : album;
                els.rel.hidden = false;
            } else {
                els.rel.textContent = '';
                els.rel.hidden = true;
            }

            const cover = isRadio ? (st.radio && st.radio.cover) || '' : (t ? t.cover : '');
            // The full screen shows the cover at 420 to 560 px, on a TV seen from close: Jellyfin's 600 px one came
            // out soft (Lucas, 17 Nov.); ask for 1200 (Jellyfin never enlarges, a small picture stays as it is).
            loadCover(String(cover || '').replace(/([?&])maxWidth=\d+/, '$1maxWidth=1200'));

            els.play.setAttribute('aria-label', st.playing ? tr('pause') : tr('play'));
            els.prev.disabled = isRadio || !st.canPrev;
            els.next.disabled = isRadio || !st.canNext;

            els.sh.setAttribute('aria-pressed', st.shuffle ? 'true' : 'false');
            els.sh.classList.toggle('is-on', !!st.shuffle);
            els.sh.setAttribute('aria-label', st.shuffle ? tr('disableShuffle') : tr('enableShuffle'));

            const rp = st.repeat || 'off';
            els.rp.setAttribute('aria-pressed', rp !== 'off' ? 'true' : 'false');
            els.rp.classList.toggle('is-on', rp !== 'off');
            els.rp.classList.toggle('is-one', rp === 'one');
            els.rp.setAttribute('aria-label', rp === 'off' ? tr('enableRepeat') : rp === 'all' ? tr('enableRepeatOne') : tr('disableRepeat'));

            const d = st.duration || 0;
            const cur = Math.min(d || Infinity, engine.time());
            els.prog.hidden = !(d > 0);
            if (d > 0 && !draggingSeek) {
                const ratio = Math.max(0, Math.min(1, cur / d));
                els.fill.style.transform = `scaleX(${ratio.toFixed(4)})`;
                els.t0.textContent = formatTime(cur);
                els.t1.textContent = formatTime(d);
                els.seek.max = String(d);
                els.seek.value = String(cur);
                els.seek.setAttribute('aria-valuetext', `${formatTime(cur)} of ${formatTime(d)}`);
            }

            const v = st.muted ? 0 : st.volume;
            root.classList.toggle('is-muted', v <= 0.001);
            els.mute.setAttribute('aria-label', v <= 0.001 ? tr('unmute') : tr('mute'));
            if (!enMain(els.vol)) els.vol.value = String(v);     // (5 dec., CH3 : enMain, plus haut)
        }

        function onKey(e) {
            if (!openState) return;
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                if (els && !els.set.hidden) {
                    els.set.hidden = true;
                    els.gear.setAttribute('aria-expanded', 'false');
                    return;
                }
                close();
                return;
            }
            const tag = e.target && e.target.tagName;
            // (1.9.3) a slider (seek, volume, settings) left focused by the mouse is not a text field: Space still plays or pauses
            const inInput = (tag === 'INPUT' && e.target.type !== 'range') || tag === 'TEXTAREA' || tag === 'SELECT';
            // (1.9.2) Space on the Close button focused by open() plays or pauses; a button reached by the user keeps Space
            // (1.9.3) ... reached by the keyboard (:focus-visible): one clicked with the mouse leaves Space to play or pause
            const btnClavier = tag === 'BUTTON' && e.target !== focusAuto && !!(e.target.matches && e.target.matches(':focus-visible'));
            if ((e.key === ' ' || e.code === 'Space') && !e.repeat && !inInput && !btnClavier) {
                e.preventDefault();
                engine.toggle();
                sync();
            } else if ((e.key === 'm' || e.key === 'M') && !e.metaKey && !e.ctrlKey && !e.altKey && !inInput) {
                e.preventDefault();
                engine.toggleMute();
                sync();
            } else if ((e.key === 'n' || e.key === 'N') && !e.metaKey && !e.ctrlKey && !e.altKey && !inInput) {
                e.preventDefault();
                engine.next();
                sync();
            } else if ((e.key === 'p' || e.key === 'P') && !e.metaKey && !e.ctrlKey && !e.altKey && !inInput) {
                e.preventDefault();
                engine.prev();
                sync();
            } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.metaKey && !e.ctrlKey && !e.altKey && !inInput) {
                e.preventDefault();
                const d = engine.state().duration || 0;
                if (d > 0) {
                    engine.seek(Math.max(0, Math.min(d, engine.time() + (e.key === 'ArrowRight' ? 5 : -5))));
                    sync();
                }
            }
        }

        // (1.9.2) Firefox presses a button on Space keyup: not the Close button focused by open()
        function onKeyUp(e) {
            // (1.9.3) ... nor a button clicked with the mouse (Space went to play / pause on keydown)
            const souris = e.target && e.target.tagName === 'BUTTON' && !(e.target.matches && e.target.matches(':focus-visible'));
            if (openState && (e.key === ' ' || e.code === 'Space') && ((focusAuto && e.target === focusAuto) || souris)) e.preventDefault();
        }

        function tick(now) {
            if (!openState) return;
            sync();
            drawCanvas(now);
            rafId = requestAnimationFrame(tick);
        }

        // (1.7.0) le plein ecran qui sort de la petite pochette : sa grande pochette grandit depuis l'element donne (la pochette
        // de la barre), et y retourne a la fermeture si cet element est encore a l'ecran
        let depuis = null;
        let focusAuto = null;   // (1.9.2) the Close button focused by open(), until the focus leaves it
        function voler(el, de, retour) {
            if (!el || !de || !de.isConnected || calmMotion() || typeof el.animate !== 'function') return null;
            const a = de.getBoundingClientRect(), b = el.getBoundingClientRect();
            if (!a.width || !b.width) return null;
            const k = [{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width}, ${a.height / b.height})`, borderRadius: '6px' }, { transform: 'none' }];
            el.style.transformOrigin = '0 0';
            return el.animate(retour ? k.slice().reverse() : k, { duration: retour ? 320 : 460, easing: retour ? 'cubic-bezier(.4,0,.6,1)' : 'cubic-bezier(.2,.8,.2,1)', fill: retour ? 'forwards' : 'none' });
        }
        function open(from) {
            if (!opts.fullscreen) return false;
            if (typeof host.openFullscreen === 'function') {
                const handled = host.openFullscreen(engine, from);
                if (handled === true) return true;
            }
            buildDom();
            if (openState) {
                sync();
                return true;
            }
            openState = true;
            root.classList.add('is-on');
            root.setAttribute('aria-hidden', 'false');
            unsubEngine = engine.on(sync);
            document.addEventListener('keydown', onKey, true);
            document.addEventListener('keyup', onKeyUp, true);
            wakeIdle();
            sync();
            rafId = requestAnimationFrame(tick);
            depuis = from && from.getBoundingClientRect ? from : null;
            if (depuis && els && els.art) voler(els.art, depuis, false);
            setTimeout(() => {
                if (!openState || !els || !els.close) return;
                const b = els.close;
                b.focus({ preventScroll: true });
                // (1.9.2) until this focus moves, Space stays play / pause (onKey) instead of pressing Close
                focusAuto = b;
                b.addEventListener('blur', () => { if (focusAuto === b) focusAuto = null; }, { once: true });
            }, 40);
            return true;
        }

        function close() {
            if (typeof host.closeFullscreen === 'function') {
                try { host.closeFullscreen(); } catch (e) { /* ignore */ }
            }
            if (!openState || !root) return;
            openState = false;
            focusAuto = null;
            const an = depuis && els && els.art ? voler(els.art, depuis, true) : null;
            depuis = null;
            if (an) an.onfinish = an.oncancel = () => { an.cancel(); };
            root.classList.remove('is-on', 'is-idle');
            root.setAttribute('aria-hidden', 'true');
            if (els) {
                els.set.hidden = true;
                els.gear.setAttribute('aria-expanded', 'false');
            }
            clearTimeout(idleTimer);
            cancelAnimationFrame(rafId);
            rafId = 0;
            if (typeof unsubEngine === 'function') { unsubEngine(); unsubEngine = null; }
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener('keyup', onKeyUp, true);
        }

        function isOpen() {
            if (typeof host.isFullscreenOpen === 'function') {
                try { if (host.isFullscreenOpen()) return true; } catch (e) { /* ignore */ }
            }
            return openState;
        }

        function destroy() {
            close();
            if (root && root.parentNode) root.parentNode.removeChild(root);
            root = null;
            els = null;
        }

        return { open, close, isOpen, sync, destroy };
    }

    /* ═══════════════════════════════════════════════════════════════════════
       3. PLAYER BAR (.mu-bar / .mp-bar)
       ═══════════════════════════════════════════════════════════════════════ */
    function createBar(config) {
        const cfg = config || {};
        const mountEl = cfg.root;
        const engine = cfg.engine;
        const host = cfg.host || {};
        const opts = Object.assign({}, DEFAULT_OPTIONS, cfg.options || {});
        const tr = makeTranslator(opts);
        const radioTitle = opts.defaultRadioTitle && opts.defaultRadioTitle !== DEFAULT_OPTIONS.defaultRadioTitle ? opts.defaultRadioTitle : tr('liveRadio');
        const fullscreen = cfg.fullscreen || null;

        if (!mountEl) return null;

        const internalLiked = new Set();
        mountEl.classList.add('mu-bar', 'mp-bar');
        if (!mountEl.getAttribute('role')) mountEl.setAttribute('role', 'region');
        if (!mountEl.getAttribute('aria-label')) mountEl.setAttribute('aria-label', tr('player'));

        mountEl.innerHTML = `
          <div class="mu-np">
            <button type="button" class="mu-np__art" data-mu="np-go" aria-label="${tr('goToCurrent')}"></button>
            <div class="mu-np__txt"><a href="#" class="mu-np__t mu-link" data-mu="np-go"></a><span class="mu-np__a"></span></div>
            <span class="mu-np__acts"><button type="button" class="mu-ib mu-np__like" data-mu="like-current" aria-pressed="false" aria-label="${tr('saveLiked')}" title="${tr('saveLiked')}"${opts.likeButton === false ? ' hidden' : ''}>${ICONS.heart}</button>
            <button type="button" class="mu-ib mu-np__add" data-mu="add-current" aria-haspopup="dialog" aria-expanded="false" aria-label="${tr('addToPlaylist')}" title="${tr('addToPlaylistShort')}"${opts.addButton === false ? ' hidden' : ''}>${ICONS.addList}</button></span>
          </div>
          <div class="mu-ctl">
            <div class="mu-ctl__btns">
              <button type="button" class="mu-ib mu-ctl__sh" data-mu="shuffle" aria-pressed="false" aria-label="${tr('enableShuffle')}" title="${tr('shuffle')}">${ICONS.shuffle}</button>
              <button type="button" class="mu-ib" data-mu="prev" aria-label="${tr('previous')}" title="${tr('previous')}">${ICONS.prev}</button>
              <button type="button" class="mu-play" data-mu="toggle" aria-label="${tr('play')}"><svg class="mu-i mu-i--pp" viewBox="0 0 24 24" aria-hidden="true" focusable="false" data-fill><path d="${ppD(0)}"/></svg></button>
              <button type="button" class="mu-ib" data-mu="next" aria-label="${tr('next')}" title="${tr('next')}">${ICONS.next}</button>
              <button type="button" class="mu-ib mu-ctl__rp" data-mu="repeat" aria-pressed="false" aria-label="${tr('enableRepeat')}" title="${tr('repeat')}">${ICONS.repeat}</button>
            </div>
            <div class="mu-prog"><span class="mu-time mu-time--a">0:00</span>
              <input type="range" class="mu-range mu-range--seek" min="0" max="100" step="0.1" value="0" aria-label="${tr('seek')}" data-mu-range="seek">
              <span class="mu-time mu-time--b">0:00</span></div>
          </div>
          <div class="mu-extra">
            <button type="button" class="mu-ib" data-mu="queue" aria-pressed="false" aria-label="${tr('queue')}" title="${tr('queue')}"${opts.queueButton === false ? ' hidden' : ''}>${ICONS.queue}</button>
            <div class="mu-vol"><button type="button" class="mu-ib" data-mu="mute" aria-label="${tr('mute')}" title="${tr('mute')}" data-vol="2">${ICONS.volLive}</button>
              <input type="range" class="mu-range mu-range--vol" min="0" max="1" step="0.01" value="0.5" aria-label="${tr('volume')}" data-mu-range="vol"></div>
            <button type="button" class="mu-ib" data-mu="full" aria-label="${tr('fullScreen')}" title="${tr('fullScreen')}"${opts.fullscreen === false || opts.fullscreenButton === false ? ' hidden' : ''}>${ICONS.full}</button>
          </div>`;

        const B = {
            art: mountEl.querySelector('.mu-np__art'),
            t: mountEl.querySelector('.mu-np__t'),
            a: mountEl.querySelector('.mu-np__a'),
            like: mountEl.querySelector('[data-mu="like-current"]'),
            toggle: mountEl.querySelector('[data-mu="toggle"]'),
            sh: mountEl.querySelector('[data-mu="shuffle"]'),
            rp: mountEl.querySelector('[data-mu="repeat"]'),
            prev: mountEl.querySelector('[data-mu="prev"]'),
            next: mountEl.querySelector('[data-mu="next"]'),
            seek: mountEl.querySelector('[data-mu-range="seek"]'),
            ta: mountEl.querySelector('.mu-time--a'),
            tb: mountEl.querySelector('.mu-time--b'),
            vol: mountEl.querySelector('[data-mu-range="vol"]'),
            mute: mountEl.querySelector('[data-mu="mute"]'),
            add: mountEl.querySelector('[data-mu="add-current"]'),
            prog: mountEl.querySelector('.mu-prog'),
            queue: mountEl.querySelector('[data-mu="queue"]'),
            full: mountEl.querySelector('[data-mu="full"]')
        };

        const fillRange = (r) => {
            const min = +r.min || 0;
            const max = +r.max || 1;
            const pct = Math.max(0, Math.min(1, ((+r.value) - min) / (max - min || 1))) * 100;
            // (1.8.1) ecrit seulement si la valeur change (une variable reecrite a l'identique refait le style)
            const p = pct.toFixed(2) + '%', pn = (pct / 100).toFixed(3);     // (1.8.0) --pn : la meme chose sans unite (le volume qui chauffe)
            if (r.style.getPropertyValue('--p') !== p) r.style.setProperty('--p', p);
            if (r.style.getPropertyValue('--pn') !== pn) r.style.setProperty('--pn', pn);
        };
        /* (1.8.1) un texte de la barre, seulement s'il change : son noeud de texte garde, sa donnee changee (textContent
           remplace le noeud — un element retire, un ajoute — et Chrome revoit alors les regles :has() de la page hote).
           Compare au DOM lui-meme : l'hote peut ecrire ces textes aussi (les clips de Music). */
        const ecrire = (el, s) => {
            if (!el) return;
            const n = el.firstChild;
            if (n && n.nodeType === 3 && n === el.lastChild) { if (n.data !== s) n.data = s; }
            else if (el.textContent !== s) el.textContent = s;
        };

        /* (1.8.0) le temps qui se retourne : un clic (ou Entree, Espace) sur le temps ecoule le retourne comme une carte pour
           montrer le temps restant (« −2:50 »), et inversement ; le choix est garde (storageKey + ":time") */
        const cleTemps = opts.storageKey ? opts.storageKey + ':time' : '';
        let tempsReste = false, tempsTourne = false;
        if (cleTemps) tempsReste = store.get(cleTemps) === 'left';
        const texteTemps = (t, d, live) => (tempsReste && d > 0 && !live ? '−' + formatTime(Math.max(0, d - t)) : formatTime(t));
        const direTemps = () => {
            const l = tempsReste ? 'Show elapsed time' : 'Show remaining time';
            B.ta.setAttribute('aria-label', l);
            B.ta.title = l;
        };
        B.ta.setAttribute('role', 'button');
        B.ta.tabIndex = 0;
        direTemps();
        function retournerTemps() {
            if (tempsTourne) return;
            const changer = () => {
                tempsReste = !tempsReste;
                if (cleTemps) store.set(cleTemps, tempsReste ? 'left' : 'elapsed');
                direTemps();
                const st = engine.state();
                ecrire(B.ta, texteTemps(draggingSeek ? +B.seek.value : Math.min(st.duration || Infinity, engine.time()), st.duration || 0, st.source === 'radio'));
            };
            if (quietMotion() || typeof B.ta.animate !== 'function') { changer(); return; }
            tempsTourne = true;
            const a = B.ta.animate([{ transform: 'perspective(120px) rotateX(0deg)' }, { transform: 'perspective(120px) rotateX(90deg)' }], { duration: 140, easing: 'ease-in' });
            let fait = false;
            const suite = () => {
                if (fait) return;
                fait = true;
                changer();
                const b = B.ta.animate([{ transform: 'perspective(120px) rotateX(-90deg)' }, { transform: 'perspective(120px) rotateX(0deg)' }], { duration: 180, easing: 'ease-out' });
                b.onfinish = b.oncancel = () => { tempsTourne = false; };
                setTimeout(() => { tempsTourne = false; }, 400);
            };
            a.onfinish = a.oncancel = suite;
            setTimeout(suite, 260);
        }
        B.ta.addEventListener('click', (e) => { e.preventDefault(); retournerTemps(); });
        B.ta.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            e.stopPropagation();
            retournerTemps();
        });

        let seenKey = '';
        let draggingSeek = false;
        // (1.5.0) la morphose du bouton, le sens du dernier saut (suivant +1, precedent -1), la repetition d'avant
        let ppK = 0, ppCible = 0, ppRaf = 0, sautDir = 1, sautT = 0, repeatVu = null, shuffleVu = null;
        function poserPP(cible) {
            if (cible === ppCible && (ppRaf || ppK === cible)) return;
            ppCible = cible;
            const path = B.toggle.querySelector('path');
            if (!path) return;
            if (typeof requestAnimationFrame !== 'function' || calmMotion()) { ppK = cible; path.setAttribute('d', ppD(cible)); return; }
            cancelAnimationFrame(ppRaf);
            const de = ppK, t0 = performance.now();
            const tic = (t) => {
                const x = Math.min(1, (t - t0) / 240), e = 1 - Math.pow(1 - x, 3);
                ppK = de + (cible - de) * e;
                path.setAttribute('d', ppD(ppK));
                ppRaf = x < 1 ? requestAnimationFrame(tic) : 0;
            };
            ppRaf = requestAnimationFrame(tic);
        }
        // (1.5.0) une onde part du bouton de lecture quand on l'enfonce
        const ondePlay = () => { if (calmMotion() || typeof B.toggle.animate !== 'function') return; B.toggle.classList.remove('is-onde'); void B.toggle.offsetWidth; B.toggle.classList.add('is-onde'); setTimeout(() => B.toggle.classList.remove('is-onde'), 560); };
        const tourner = (el, k) => { if (!el || calmMotion() || typeof el.animate !== 'function') return; const i = el.querySelector('svg'); if (i) i.animate([{ transform: 'rotate(0)' }, { transform: `rotate(${k}deg)` }], { duration: 520, easing: 'cubic-bezier(.4,0,.2,1)' }); };
        let loopT = 0;

        function currentInfo() {
            const st = engine.state();
            if (st.source === 'radio') {
                const r = st.radio;
                const defName = radioTitle;
                return {
                    st,
                    live: true,
                    id: r && r.track,
                    title: r ? (r.title || r.name) : defName,
                    artist: r ? (r.title ? r.artist : tr('live')) : tr('live'),
                    cover: r ? r.cover : '',
                    room: r ? r.name : defName,
                    radioId: r ? r.id : 'radio',
                    release: r && r.release
                };
            }
            const t = st.track ? engine.getTrack(st.track) : null;
            return {
                st,
                live: false,
                id: t ? t.id : (st.track || ''),
                title: t ? t.title : '',
                artist: t ? t.artist : '',
                cover: t ? t.cover : '',
                release: t ? (t.release || t.releaseSlug || '') : '',
                track: t
            };
        }

        function defaultCoverHtml(n) {
            if (n.cover) return `<img src="${esc(n.cover)}" alt="" loading="lazy" decoding="async" draggable="false">`;
            if (n.live) return `<span class="mu-tilemini" style="--t1:#ff4d5e;--t2:#24111b">${ICONS.radio}</span>`;
            return `<span class="mu-np__none">${ICONS.note}</span>`;
        }

        function isTrackLiked(id) {
            if (!id) return false;
            if (typeof host.isLiked === 'function') {
                try { return !!host.isLiked(id); } catch (e) { return false; }
            }
            return internalLiked.has(id);
        }

        function toggleTrackLike(id) {
            if (!id) return false;
            if (typeof host.toggleLike === 'function') {
                try { return !!host.toggleLike(id); } catch (e) { return false; }
            }
            if (internalLiked.has(id)) { internalLiked.delete(id); return false; }
            internalLiked.add(id);
            return true;
        }

        /* (1.8.0) la barre qui se rembobine : au changement de morceau, le remplissage redescend a zero en glissant (450 ms) au
           lieu de sauter ; et un clic loin fait glisser le remplissage jusqu'au point vise (220 ms) */
        let rembob = null;
        function glisserBarre(de, a, ms) {
            if (calmMotion() || Math.abs(de - a) < 3) { rembob = null; return; }
            rembob = { de, a, t0: performance.now(), ms };
            const tic = () => { if (!rembob) return; updateTime(); if (rembob) requestAnimationFrame(tic); };
            requestAnimationFrame(tic);
        }
        function updateTime() {
            if (draggingSeek) return;
            const st = engine.state();
            const d = st.duration || 0;
            const t = Math.min(d || Infinity, engine.time());
            const max = String(d > 0 ? d : 100), v = d > 0 ? t : 0;
            if (B.seek.max !== max) B.seek.max = max;
            if (Math.abs(+B.seek.value - v) >= 0.05) B.seek.value = String(v);
            fillRange(B.seek);
            if (rembob) {
                const x = Math.min(1, (performance.now() - rembob.t0) / rembob.ms), e = 1 - Math.pow(1 - x, 3);
                const vrai = d > 0 ? t / d * 100 : 0, cible = rembob.a == null ? vrai : rembob.a;
                B.seek.style.setProperty('--p', (rembob.de + (cible - rembob.de) * e).toFixed(2) + '%');
                if (x >= 1) rembob = null;
            }
            ecrire(B.ta, texteTemps(t, d, st.source === 'radio'));
            ecrire(B.tb, d > 0 ? formatTime(d) : st.source === 'radio' ? '' : '0:00');
            const vt = `${formatTime(t)} of ${formatTime(d)}`;
            if (B.seek.getAttribute('aria-valuetext') !== vt) B.seek.setAttribute('aria-valuetext', vt);
        }

        /* (1.8.1) La barre avance 4 fois par seconde (PAS_BARRE), plus a chaque image de l'ecran : a chaque image, la page
           entiere refaisait son style pour un trait qui bouge d'un demi-pixel (le fil principal occupe a 70-99 % pendant
           l'ecoute). Rien ne tourne en pause, Music fermee, reduite, ailleurs (host.shouldAnimateBar) ou l'onglet cache ;
           paint() la relance. Le glisser du curseur (input) et le rembobinage (glisserBarre) gardent leur propre rythme. */
        const PAS_BARRE = 250;
        const barreVivante = () => (typeof host.shouldAnimateBar === 'function'
            ? !!host.shouldAnimateBar()
            : (typeof document !== 'undefined' && !document.hidden)) && !!engine.state().playing;
        function startLoop() {
            if (loopT || !barreVivante()) return;
            const tick = () => {
                loopT = 0;
                if (!barreVivante()) return;
                updateTime();
                loopT = setTimeout(tick, PAS_BARRE);
            };
            loopT = setTimeout(tick, PAS_BARRE);
        }

        function paint(force) {
            if (force) seenKey = '';
            const n = currentInfo();
            const st = n.st;
            const key = [n.live, n.id, n.title, n.cover, n.room].join('|');
            if (key !== seenKey) {
                seenKey = key;
                // (1.5.0) l'ancienne pochette glisse vers la gauche (suivant) ou la droite (precedent), la nouvelle arrive de l'autre cote
                const vieille = B.art.firstElementChild && seenKey !== '' && B.art.dataset.k ? B.art.firstElementChild.cloneNode(true) : null;
                if (B.art.dataset.k) glisserBarre(parseFloat(B.seek.style.getPropertyValue('--p')) || 0, null, 450);
                B.art.dataset.k = '1';
                B.art.innerHTML = typeof host.renderBarArt === 'function'
                    ? host.renderBarArt(n, ICONS)
                    : defaultCoverHtml(n);
                const neuve = B.art.firstElementChild;
                if (vieille && neuve && !calmMotion() && typeof neuve.animate === 'function') {
                    const dir = Date.now() - sautT < 4000 ? sautDir : 1;
                    sautDir = 1;
                    vieille.classList.add('mp-art-old');
                    vieille.setAttribute('aria-hidden', 'true');
                    B.art.appendChild(vieille);
                    vieille.animate([{ transform: 'translateX(0)', opacity: 1 }, { transform: `translateX(${-dir * 70}%) scale(.9)`, opacity: 0 }], { duration: 360, easing: 'cubic-bezier(.3,0,.2,1)', fill: 'forwards' }).onfinish = () => vieille.remove();
                    neuve.animate([{ transform: `translateX(${dir * 100}%)` }, { transform: 'translateX(0)' }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
                }
                // (1.4.0) host.setBarTitle(el, text) : l'hote peut poser le titre lui-meme (une transition) ; sinon textContent
                if (typeof host.setBarTitle === 'function') host.setBarTitle(B.t, n.title || tr('nothingPlaying'));
                else B.t.textContent = n.title || tr('nothingPlaying');
                // un titre et un artiste gardent leur nom ; les mots de la barre (« Nothing playing », « Live ») se traduisent
                B.t.translate = !n.title;
                B.a.translate = !(n.track && n.artist);
                if (n.live) B.a.setAttribute('data-i18n-nom', n.artist || ''); else B.a.removeAttribute('data-i18n-nom');
                B.t.classList.toggle('is-off', !n.title);
                if (n.live) {
                    B.a.innerHTML = `<span class="mu-live mu-live--inline">${esc(tr('live'))}</span> ${esc(n.artist)} · ${esc(n.room)}`;
                } else if (n.artist) {
                    B.a.innerHTML = typeof host.renderArtistLinks === 'function'
                        ? host.renderArtistLinks(n.artist)
                        : esc(n.artist);
                } else {
                    B.a.innerHTML = `<span class="mu-dim">${esc(tr('pickSomething'))}</span>`;
                }
            }
            const liked = !!(n.id && isTrackLiked(n.id));
            B.like.disabled = !n.id;
            B.like.classList.toggle('is-on', liked);
            B.like.setAttribute('aria-pressed', String(liked));
            B.like.setAttribute('aria-label', liked ? tr('removeLiked') : tr('saveLiked'));
            B.like.title = liked ? tr('removeLiked') : tr('saveLiked');
            if (B.like.dataset.on !== String(liked)) {
                B.like.dataset.on = String(liked);
                B.like.innerHTML = liked ? ICONS.heartOn : ICONS.heart;
            }
            B.add.disabled = !n.id;
            if (!B.toggle.querySelector('.mu-i--pp')) B.toggle.innerHTML = `<svg class="mu-i mu-i--pp" viewBox="0 0 24 24" aria-hidden="true" focusable="false" data-fill><path d="${ppD(ppK)}"/></svg>`;
            poserPP(st.playing ? 1 : 0);
            B.toggle.setAttribute('aria-label', st.playing ? tr('pause') : tr('play'));
            B.toggle.classList.toggle('is-loading', !!st.loading);
            B.sh.setAttribute('aria-pressed', String(st.shuffle));
            B.sh.classList.toggle('is-on', st.shuffle);
            B.sh.setAttribute('aria-label', st.shuffle ? tr('disableShuffle') : tr('enableShuffle'));
            B.rp.setAttribute('aria-pressed', String(st.repeat !== 'off'));
            B.rp.classList.toggle('is-on', st.repeat !== 'off');
            if (repeatVu !== st.repeat) {
                B.rp.innerHTML = st.repeat === 'one' ? ICONS.repeat1 : ICONS.repeat;
                if (repeatVu !== null) tourner(B.rp, 360);     // (1.5.0) un tour a chaque changement
                repeatVu = st.repeat;
            }
            if (shuffleVu !== null && shuffleVu !== !!st.shuffle) tourner(B.sh, st.shuffle ? -14 : 14);
            shuffleVu = !!st.shuffle;
            B.rp.setAttribute('aria-label', st.repeat === 'off' ? tr('enableRepeat') : st.repeat === 'all' ? tr('enableRepeatOne') : tr('disableRepeat'));
            [B.sh, B.rp].forEach((b) => { b.disabled = n.live; });
            B.prev.disabled = !st.canPrev;
            B.next.disabled = !st.canNext;
            B.prog.classList.toggle('is-live', n.live);
            B.seek.disabled = n.live || !n.id;
            if (!enMain(B.vol)) {                                // (5 dec., CH3 : enMain, plus haut)
                B.vol.value = String(st.muted ? 0 : st.volume);
                fillRange(B.vol);
            }
            const v = st.muted ? 0 : st.volume;
            if (!B.mute.querySelector('.mu-i--vol')) B.mute.innerHTML = ICONS.volLive;
            B.mute.dataset.vol = v === 0 ? '0' : v < 0.5 ? '1' : '2';
            B.mute.setAttribute('aria-label', v === 0 ? tr('unmute') : tr('mute'));
            if (typeof host.onBarPaint === 'function') {
                try { host.onBarPaint(st, n); } catch (e) { /* ignore */ }
            }
            updateTime();
            startLoop();
        }

        const onVis = () => { if (typeof document !== 'undefined' && !document.hidden) paint(); };
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);

        B.seek.addEventListener('input', () => {
            draggingSeek = true;
            fillRange(B.seek);
            { const st = engine.state(); ecrire(B.ta, texteTemps(+B.seek.value, st.duration || 0, st.source === 'radio')); }
        });
        let seekAvant = null;
        B.seek.addEventListener('pointerdown', () => { seekAvant = parseFloat(B.seek.style.getPropertyValue('--p')) || 0; });
        B.seek.addEventListener('change', () => {
            if (seekAvant != null) { const max = +B.seek.max || 0; const a = max > 0 ? +B.seek.value / max * 100 : 0; const de = seekAvant; seekAvant = null; setTimeout(() => glisserBarre(de, null, 220), 0); void a; }
            engine.seek(+B.seek.value);
            draggingSeek = false;
            updateTime();
        });
        B.seek.addEventListener('pointerup', () => {
            if (draggingSeek) {
                engine.seek(+B.seek.value);
                draggingSeek = false;
            }
        });
        // (1.5.0) la bulle de la barre de lecture : au survol, le temps vise sous la souris (la barre s'epaissit : music-player.css)
        const bulle = document.createElement('span');
        bulle.className = 'mp-seek-bub';
        bulle.setAttribute('aria-hidden', 'true');
        B.prog.appendChild(bulle);
        B.seek.addEventListener('pointermove', (e) => {
            const max = +B.seek.max || 0;
            if (B.seek.disabled || !(max > 0)) { bulle.classList.remove('is-on'); return; }
            const r = B.seek.getBoundingClientRect(), pr = B.prog.getBoundingClientRect();
            const f = Math.max(0, Math.min(1, (e.clientX - r.left) / (r.width || 1)));
            bulle.textContent = formatTime(f * max);
            bulle.style.left = (r.left - pr.left + f * r.width).toFixed(1) + 'px';
            bulle.classList.add('is-on');
        });
        B.seek.addEventListener('pointerleave', () => bulle.classList.remove('is-on'));
        // (1.7.0) le volume dit son chiffre : une bulle au-dessus du curseur pendant qu'on le regle (curseur, molette, clavier)
        const bulleVol = document.createElement('span');
        bulleVol.className = 'mp-vol-bub';
        bulleVol.setAttribute('aria-hidden', 'true');
        const volBox = mountEl.querySelector('.mu-vol');
        volBox.appendChild(bulleVol);
        let bulleVolT = 0;
        const direVol = () => {
            const v = Math.round((+B.vol.value || 0) * 100);
            bulleVol.textContent = String(v);
            const r = B.vol.getBoundingClientRect(), br = volBox.getBoundingClientRect();
            bulleVol.style.left = (r.left - br.left + 6 + (r.width - 12) * (v / 100)).toFixed(1) + 'px';
            bulleVol.classList.add('is-on');
            clearTimeout(bulleVolT);
            bulleVolT = setTimeout(() => bulleVol.classList.remove('is-on'), 900);
        };
        B.vol.addEventListener('keydown', () => setTimeout(direVol, 0));
        /* (1.8.0) le volume elastique : pousse au-dela du maximum (en glissant ou a la molette), la barre s'etire un peu et
           revient comme un elastique */
        let etire = 0;
        const relacher = () => { if (!etire || calmMotion()) { etire = 0; B.vol.style.transform = ''; return; } B.vol.animate([{ transform: `scaleX(${1 + etire})` }, { transform: 'scaleX(.985)' }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.3,1.5,.5,1)' }); etire = 0; B.vol.style.transform = ''; };
        B.vol.style.transformOrigin = 'left center';
        B.vol.addEventListener('pointermove', (e) => {
            if (!(e.buttons & 1) || calmMotion()) return;
            const r = B.vol.getBoundingClientRect(), over = e.clientX - r.right;
            if (over > 0) { etire = Math.min(0.07, over / r.width * 0.25); B.vol.style.transform = `scaleX(${1 + etire})`; } else if (etire) { etire = 0; B.vol.style.transform = ''; }
        });
        B.vol.addEventListener('pointerup', relacher);
        B.vol.addEventListener('pointercancel', relacher);
        B.vol.addEventListener('input', () => {
            saisi(B.vol);
            fillRange(B.vol);
            engine.setVolume(+B.vol.value);
            direVol();
        });
        mountEl.querySelector('.mu-vol').addEventListener('wheel', (e) => {
            e.preventDefault();
            const st = engine.state();
            if (e.deltaY < 0 && !st.muted && st.volume >= 0.999 && !calmMotion()) B.vol.animate([{ transform: 'none' }, { transform: 'scaleX(1.05)' }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.3,1.5,.5,1)' });
            engine.setVolume(Math.max(0, Math.min(1, (st.muted ? 0 : st.volume) + (e.deltaY < 0 ? 0.05 : -0.05))));
            setTimeout(direVol, 0);
        }, { passive: false });

        if (opts.handleBarClicks !== false) {
            mountEl.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-mu]');
                if (!btn || !mountEl.contains(btn)) return;
                const action = btn.dataset.mu;
                if (action === 'toggle') { engine.toggle(); ondePlay(); return; }
                if (action === 'prev') { sautDir = -1; sautT = Date.now(); engine.prev(); return; }
                if (action === 'next') { sautDir = 1; sautT = Date.now(); engine.next(); return; }
                if (action === 'shuffle') { engine.toggleShuffle(); return; }
                if (action === 'repeat') { engine.cycleRepeat(); return; }
                if (action === 'mute') { engine.toggleMute(); return; }
                if (action === 'like-current') {
                    const n = currentInfo();
                    if (!n.id) return;
                    const liked = toggleTrackLike(n.id);
                    paint();
                    if (typeof host.onEvent === 'function') {
                        try { host.onEvent('like', { id: n.id, trackId: n.id, liked, track: n.track }); } catch (er) { /* ignore */ }
                    }
                    return;
                }
                if (action === 'add-current') {
                    const n = currentInfo();
                    if (!n.id) return;
                    if (typeof host.onAddToPlaylist === 'function') host.onAddToPlaylist(n.id, btn, e);
                    if (typeof host.onEvent === 'function') {
                        try { host.onEvent('addToPlaylist', { id: n.id, trackId: n.id, track: n.track, anchor: btn, event: e }); } catch (er) { /* ignore */ }
                    }
                    return;
                }
                if (action === 'queue') {
                    const pressed = B.queue.getAttribute('aria-pressed') === 'true';
                    B.queue.setAttribute('aria-pressed', String(!pressed));
                    B.queue.classList.toggle('is-on', !pressed);
                    if (typeof host.onQueueToggle === 'function') host.onQueueToggle(btn, !pressed);
                    if (typeof host.onEvent === 'function') {
                        try { host.onEvent('queue', { open: !pressed, anchor: btn, event: e }); } catch (er) { /* ignore */ }
                    }
                    return;
                }
                if (action === 'full') {
                    if (fullscreen) fullscreen.open();
                    return;
                }
                if (action === 'np-go') {
                    e.preventDefault();
                    const n = currentInfo();
                    if (typeof host.onNavigateCurrent === 'function') host.onNavigateCurrent(n, e);
                    if (typeof host.onEvent === 'function') {
                        try { host.onEvent('navigate', n); } catch (er) { /* ignore */ }
                    }
                }
            });

            mountEl.addEventListener('contextmenu', (e) => {
                if (e.defaultPrevented || typeof host.contextMenu !== 'function') return;
                const np = e.target.closest('.mu-np');
                if (!np) return;
                const n = currentInfo();
                if (!n.id) return;
                e.preventDefault();
                const liked = isTrackLiked(n.id);
                const items = [
                    { id: 'toggle', label: n.st.playing ? 'Pause' : 'Play', action: () => engine.toggle() },
                    { id: 'queue', label: 'Add to Queue', action: () => engine.addToQueue([n.id]) },
                    {
                        id: 'like',
                        label: liked ? 'Remove from Liked Tracks' : 'Save to Liked Tracks',
                        action: () => {
                            const nextLiked = toggleTrackLike(n.id);
                            paint();
                            if (typeof host.onEvent === 'function') host.onEvent('like', { id: n.id, trackId: n.id, liked: nextLiked, track: n.track });
                        }
                    }
                ];
                host.contextMenu(items, e, n);
            });
        }

        const unsub = engine.on(() => paint());
        paint(true);

        function destroy() {
            clearTimeout(loopT);
            loopT = 0;
            if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis);
            if (typeof unsub === 'function') unsub();
        }

        return {
            elements: B,
            currentInfo,
            paint,
            updateTime,
            startLoop,
            fillRange,
            destroy
        };
    }

    /* ═══════════════════════════════════════════════════════════════════════
       4. UNIFIED PLAYER FACTORY: createPlayer({ host, root, options })
       ═══════════════════════════════════════════════════════════════════════ */
    function createPlayer(config) {
        const cfg = config || {};
        const host = cfg.host || {};
        const opts = Object.assign({}, DEFAULT_OPTIONS, cfg.options || {});

        const engine = createEngine({ host, options: opts });
        const fullscreen = createFullscreen({ engine, host, options: opts });
        let bar = cfg.root ? createBar({ root: cfg.root, engine, host, options: opts, fullscreen }) : null;

        function mountBar(el, barOpts) {
            if (bar) bar.destroy();
            const mergedHost = barOpts && barOpts.host ? Object.assign({}, host, barOpts.host) : host;
            const mergedOpts = barOpts && barOpts.options ? Object.assign({}, opts, barOpts.options) : opts;
            bar = createBar({ root: el, engine, host: mergedHost, options: mergedOpts, fullscreen });
            return bar;
        }

        return Object.assign({}, engine, {
            mountBar,
            bar: () => bar,
            paintBar: (force) => { if (bar) bar.paint(force); },
            updateTime: () => { if (bar) bar.updateTime(); },
            currentInfo: () => (bar ? bar.currentInfo() : null),
            openFullscreen: (from) => fullscreen.open(from),
            closeFullscreen: () => fullscreen.close(),
            isFullscreenOpen: () => fullscreen.isOpen(),
            destroy: () => {
                if (bar) bar.destroy();
                fullscreen.destroy();
                engine.destroy();
            }
        });
    }

    const api = {
        createPlayer,
        createEngine,
        createBar,
        createFullscreen,
        ICONS,
        LOCALES,
        formatTime
    };

    rootGlobal.UppwindMusicPlayerCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
