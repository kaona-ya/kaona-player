// Kaolu Player's shell (docs/KAONA-PLAYER.md): the top page of the app. Two
// frames of the same origin, Kaona Music (/music/) and Kaona Video (/video/),
// both alive, one on screen; « Musique | Vidéo » swaps them in place.
//
// Étape 2 & 3:
//   - single audio & Lock Screen handoff (Video yields/reclaims KaonaAudio);
//   - unified 3-rubric Settings bar (Général | Musique | Vidéo) + Bug Report modal;
//   - what the two SQLite databases share: Kaolu Account, Jellyfin servers, theme
//     (the rules are in shell-lib.js, above planSharedSync);
//   - the shell's words in the language Kaona Music shows;
//   - unified iOS Liquid Glass UITabBar & landscape unlock only during films.

import {
    MODES, MODE_KEY, LANG_CACHE_KEY, SELFTEST_KEY, SYNC_MEMO_KEY, VIDEO_SETTLE_MS, MUSIC_NAMES, VIDEO_NAMES, BOTH_NAMES,
    SETTINGS_RUBRICS, SUITE_LOCALE_KEY,
    shellLocale, shellStrings, startLocale, settingsFrame, settingsDrawn, phoneSettings, reloadNow,
    routeTarget, normalMode, tauriAlias, isMusicSettings, isVideoSettings, musicSettingsRubric, videoRoute,
    VIDEO_TAB_ROUTES, leavesForVideo,
    pillVisible, pillLabels, pillDock, soundtrackOffer,
    runSharedSync, ownerAway, createAccountHold, clearVideoPerson, clearLeftVideoFiles, createHeldNative, createYieldMachine, closeFilm, bugReportDetails,
    wantsSelfTest, buildWantsSelfTest, isAppObject, withTimeout, plain,
    SLEEP_KEY, SLEEP_CHOICES, createSleepClock, CROSS_KEY, createCrossDesk,
    STALL_TICK_MS, createStallWatch, stallLine, mediaToFilm,
    secureSessionStore, SESSION_SECRET,
} from './shell-lib.js';
import { createServerRows, serverSecretOf, cleanHistory } from './server-secrets.js';
import { setupRoundWindow } from './round-window.js';
import { BUG_REPORT_URL } from './shell-config.js';
import { PLAYER_NAME } from './brand.js';

const SRC = { music: '/music/index.html', video: '/video/index.html' };
const TITLE = { music: PLAYER_NAME, video: PLAYER_NAME };
const APP_GLOBAL = { music: 'kaona', video: 'kaonaVideo' };
const DB = { music: 'sqlite:kaona.db', video: 'sqlite:kaona-video.db' };
const ALLOW = 'autoplay; fullscreen; picture-in-picture; encrypted-media';
const bugReportUrl = () => BUG_REPORT_URL;
const BUG_REPORT_TIMEOUT_MS = 15000;
// What the first sync kept in localStorage (replaced by SYNC_MEMO_KEY): removed at start.
// Not `kaona:locale`: Kaona Music keeps its language there now (i18n.js, 24 Nov.).
const OLD_KEYS = ['kaona:player:had-session', 'kaona:player:synced-jf'];

const root = document.documentElement;
const pill = document.getElementById('player-switch');
const settingsBar = document.getElementById('player-settings-bar');
const rubricsBox = document.getElementById('player-rubrics');
const bugBtn = document.getElementById('player-bug-btn');
const bugBtnLabel = document.getElementById('player-bug-btn-label');
const bugModal = document.getElementById('player-bug-modal');
const bugForm = document.getElementById('player-bug-form');
const bugPreview = document.getElementById('player-bug-preview');
const bugScreens = document.getElementById('player-bug-screens');
const frames = { music: document.getElementById('frame-music'), video: document.getElementById('frame-video') };
let droppedVideoHash = ''; // Kaona Video let go in the background (dropVideoFrame): its screen

let mode = 'music';
let modeSeq = 0;               // one more at each frame shown: a « show Video » that comes late knows it
let settingsOrigin = null;     // null | 'music' | 'video'
let settingsRubric = 'music';  // 'general' | 'music' | 'video'
let settingsTicket = 0;         // one more at each rubric chosen (openSettings): a rubric still waiting knows it
let settingsComing = null;      // the rubric chosen, while its frame draws it hidden (revealSettings)
let borrowedMusicPrevHash = null;
let borrowedVideoPrevHash = null; // the screen Video was on before Réglages
let shellLang = 'en';          // Kaona Music's language (setLanguage)
let buildCache = null;
const modeListeners = new Set();

// ---------------------------------------------------------------- native helpers

function postNative(msg) {
    try {
        const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.kaona;
        if (h && typeof h.postMessage === 'function') h.postMessage(msg);
    } catch { /* not on iOS WebKit */ }
}

function invokeTop(cmd, args) {
    const t = window.__TAURI_INTERNALS__;
    if (!t || typeof t.invoke !== 'function') return Promise.resolve(null);
    return t.invoke(cmd, args);
}

// One sound, one lock screen: the rules are above createYieldMachine (shell-lib.js).
const yieldMachine = createYieldMachine({
    setYield: (on) => {
        try { Promise.resolve(invokeTop('native_audio', { json: JSON.stringify({ cmd: 'yield', on }) })).catch(() => {}); } catch { /* no bridge */ }
    },
    setFilm: (on) => postNative({ type: 'playing', on }),
    pauseMusic: () => pauseMusic(),
});

// ---------------------------------------------------------------- language (Kaona Music's)
//
// The shell has no language setting of its own. It shows the language Kaona
// Music shows: Music's Réglages › Langue (`ui:lang`, src/app/i18n.js), its
// account's settings and iOS's Réglages (src/app/ios-lang.js) all end in
// Music's onLangChange, and the Music frame says each one here (setLanguage,
// called from src/app/app.js). Until its first word: the last language it
// said, else the system's. Only the shell's own elements are written, never a
// frame's `lang` or `dir`: each app says its own (Kaona Video's screens are in
// French, whatever the shell shows).

function strings() {
    return shellStrings(shellLang);
}

function applyLocaleDom() {
    root.lang = shellLang;
    // Arabic reads right to left: the shell's own controls follow (shell.css html[dir="rtl"]).
    root.dir = shellLang === 'ar' ? 'rtl' : 'ltr';
    const s = strings();

    if (pill) {
        const p = shellLang === 'fr' || shellLang === 'en' ? pillLabels(shellLang) : { music: s.music, video: s.video, group: s.modeGroup };
        pill.setAttribute('aria-label', s.modeGroup || p.group);
        for (const seg of pill.querySelectorAll('.p-switch__seg')) {
            seg.textContent = seg.dataset.mode === 'video' ? (s.video || p.video) : (s.music || p.music);
        }
    }
    if (rubricsBox) {
        rubricsBox.setAttribute('aria-label', s.settingsGroup);
        for (const seg of rubricsBox.querySelectorAll('.p-rubrics__seg')) {
            const r = seg.dataset.rubric;
            seg.textContent = r === 'general' ? s.general : r === 'video' ? s.video : s.music;
        }
    }
    if (bugBtn) {
        bugBtn.setAttribute('aria-label', s.reportBug);
        bugBtn.title = s.reportBug;
    }
    if (bugBtnLabel) bugBtnLabel.textContent = s.reportBug;
    const setTxt = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt || ''; };
    setTxt('player-bug-title', s.bugTitle);
    setTxt('player-bug-sub', s.bugSub);
    setTxt('player-bug-cat-label', s.bugCategory);
    setTxt('player-bug-opt-bug', s.bugCatBug);
    setTxt('player-bug-opt-crash', s.bugCatCrash);
    setTxt('player-bug-opt-ui', s.bugCatUi);
    setTxt('player-bug-opt-perf', s.bugCatPerf);
    setTxt('player-bug-opt-other', s.bugCatOther);
    setTxt('player-bug-msg-label', s.bugMessage);
    setTxt('player-bug-contact-label', s.bugContact);
    setTxt('player-bug-data-label', s.bugData);
    setTxt('player-bug-screens-label', s.bugScreens);
    setTxt('player-bug-cancel', s.bugCancel);
    const xEl = document.getElementById('player-bug-x');
    if (xEl) xEl.setAttribute('aria-label', s.bugCancel);
    setTxt('player-bug-submit', s.bugSend);
    const msgEl = document.getElementById('player-bug-message');
    if (msgEl) msgEl.placeholder = s.bugPlaceholder || '';
    const ctEl = document.getElementById('player-bug-contact');
    if (ctEl) ctEl.placeholder = s.bugContactPlaceholder || '';
}

// Kaona Music says the language it shows (a code of its LANGS). Kept for the next start.
function setLanguage(code) {
    const next = shellLocale(code);
    try { localStorage.setItem(LANG_CACHE_KEY, next); } catch { /* private mode */ }
    if (next !== shellLang) {
        shellLang = next;
        applyLocaleDom();
        refreshBugPreview();
        for (const m of MODES) tellLang(m);
    }
    return shellLang;
}

// What the shell writes inside the frames (frame-boot.js: Réglages' row of rubrics, Kaona Video's title of
// Réglages and its notes) follows at once, without loading either frame again.
function tellLang(m) {
    try {
        const w = frameWindow(m);
        if (!w || !frameReady(m)) return;
        w.dispatchEvent(new w.CustomEvent('kaona:shell-lang', { detail: { lang: shellLang } }));
    } catch { /* not our page */ }
}

// ---------------------------------------------------------------- frames

// A frame's window is not read before its first page has started: frame-boot.js says when, and
// the frame's « load » says it too. WebView2 gives a new frame an empty page first. Read there,
// the window gets Tauri's page scripts at once, and the real page that follows keeps that window
// but not what those scripts put on the document: Tauri's title bar (data-tauri-drag-region) no
// longer moves the window. Seen on Windows in Video's frame, which is made when asked for.
const frameStarted = window.__kaonaFrameStarted || (window.__kaonaFrameStarted = {});
function frameWindow(m) {
    try { return (frames[m] && frameStarted[m] && frames[m].contentWindow) || null; } catch { return null; }
}

function frameReady(m) {
    try {
        const w = frameWindow(m);
        return !!w && w.location.pathname.startsWith('/' + m + '/');
    } catch { return false; }
}

function appUp(m) {
    try { return frameReady(m) && isAppObject(frameWindow(m)[APP_GLOBAL[m]]); } catch { return false; }
}

function frameHash(m) {
    try { return frameReady(m) ? String(frameWindow(m).location.hash || '') : ''; } catch { return ''; }
}

// `hash`: the screen the app starts on (« Réglages › Vidéo » opens Kaona Video on its settings).
function ensureFrame(m, hash = '') {
    if (frames[m]) return frames[m];
    // Let go in the background (dropVideoFrame): back on the screen it was on.
    if (m === 'video' && !hash && droppedVideoHash) hash = droppedVideoHash;
    droppedVideoHash = m === 'video' ? '' : droppedVideoHash;
    const el = document.createElement('iframe');
    el.id = 'frame-' + m;
    el.className = 'p-frame is-hidden';
    el.title = TITLE[m];
    el.setAttribute('allow', ALLOW);
    el.setAttribute('allowfullscreen', '');
    el.setAttribute('aria-hidden', 'true');
    el.src = SRC[m] + hash;
    frames[m] = el;
    document.body.insertBefore(el, pill);
    wireFrame(m);
    return el;
}

function pauseMusic() {
    try {
        const mw = frameWindow('music');
        if (mw && isAppObject(mw.kaona) && mw.kaona.player && typeof mw.kaona.player.pause === 'function') {
            mw.kaona.player.pause();
        }
    } catch { /* ignore */ }
}

function pauseVideo() {
    try {
        const vw = frameWindow('video');
        if (!vw || !frameReady('video') || !vw.document) return;
        // A computer: the film is mpv's, not a <video> of the page. Its page reads the pause in mpv's state.
        if (nativeFilm()) window.__TAURI_INTERNALS__.invoke('plugin:video|mpv_set_property', { name: 'pause', value: 'yes' }).catch(() => {});
        for (const v of vw.document.querySelectorAll('video:not(.pair-scan__video)')) {
            if (!v.paused) {
                try { v.pause(); } catch { /* ignore */ }
            }
        }
    } catch { /* ignore */ }
}

// Music starts: the video stops, the lock screen is the music's again.
function onMusicStart() {
    pauseVideo();
    yieldMachine.musicStart();
}

const audioWiredDocs = new WeakSet();
const watchedVideos = new WeakSet();
let loudTimer = null;
const stillPlaying = (el) => !!el && el.isConnected !== false && !el.paused && !el.ended;
// A video that counts for the lock screen (yieldMachine.videoPlay said so). Its end is heard on the
// element itself: taken out of the page (a trailer's window closed), it pauses without a word to the
// document. And while one plays outside the film player, it is looked at again now and then: the
// lock screen goes back to the music whatever became of it.
function watchVideo(el) {
    if (!watchedVideos.has(el)) {
        watchedVideos.add(el);
        for (const type of ['pause', 'ended', 'emptied']) el.addEventListener(type, () => yieldMachine.videoStop(el));
    }
    if (!loudTimer && yieldMachine.loud) {
        loudTimer = setInterval(() => {
            yieldMachine.prune(stillPlaying);
            if (!yieldMachine.loud) { clearInterval(loudTimer); loudTimer = null; }
        }, 2000);
    }
}

function wireAudioExclusion(m) {
    try {
        const w = frameWindow(m);
        const doc = w && frameReady(m) ? w.document : null;
        if (!doc || audioWiredDocs.has(doc)) return;
        audioWiredDocs.add(doc);
        if (m === 'video') {
            doc.addEventListener('play', (ev) => {
                const el = ev && ev.target;
                if (!el || el.tagName !== 'VIDEO') return;
                if (el.classList && el.classList.contains('pair-scan__video')) return;
                // A muted preview outside the film player does not count (the machine says no).
                if (yieldMachine.videoPlay(el, { muted: !!el.muted })) watchVideo(el);
            }, true);
        } else {
            doc.addEventListener('play', onMusicStart, true);
        }
    } catch { /* ignore */ }
}

const wiredPlayerObjs = new WeakSet();
function wireMusicPlayerEngine() {
    try {
        const mw = frameWindow('music');
        const audio = mw && isAppObject(mw.kaona) && mw.kaona.player && mw.kaona.player._audio;
        if (!audio || typeof audio.addEventListener !== 'function' || wiredPlayerObjs.has(audio)) return;
        wiredPlayerObjs.add(audio);
        audio.addEventListener('play', onMusicStart);
        audio.addEventListener('playing', onMusicStart);
    } catch { /* ignore */ }
}

// What wires each frame, kept for the moment its page starts (onFrameStarted).
const frameWires = {};

// frame-boot.js, as the first script of a frame's page: its window can be read from now on.
function onFrameStarted(m) {
    if (!MODES.includes(m)) return;
    frameStarted[m] = true;
    // Once that first script has finished: what it listens to is in place.
    Promise.resolve().then(() => {
        if (frameWires[m]) frameWires[m]();
        focusShown();
    });
}

// One listener per frame: a page wired twice hears it once.
const routeChanged = { music: () => onFrameRouteChange('music'), video: () => onFrameRouteChange('video') };
function wireFrame(m) {
    const el = frames[m];
    if (!el) return;
    const wire = () => {
        try {
            const w = frameWindow(m);
            // A new page in this frame: whatever covered the old one went with it. The same page
            // wired a second time (its first script, then « load »): what it last said still holds.
            frameCovered[m] = !!(w && w.__kaonaCovered);
            if (w) {
                w.addEventListener('hashchange', routeChanged[m]);
                w.addEventListener('popstate', routeChanged[m]);
            }
            wireAudioExclusion(m);
            mirrorTabbarTo(m);
            if (m === 'music') whenFrameUp('music');
            if (m === 'video') {
                // A new page in Video's frame: no film on it, and its app is not up yet.
                videoUpAt = 0;
                yieldMachine.frameReload();
                watchVideoBody();
                whenFrameUp('video');
            }
            tellMode(m);
            if (m === 'video') accentSaved = null;
            mirrorAccent();
        } catch { /* not our page */ }
        onFrameRouteChange();
    };
    frameWires[m] = wire;
    el.addEventListener('load', () => { frameStarted[m] = true; wire(); });
    if (frameStarted[m]) wire();
}

// One tint for both modes (a computer; Lucas, 13 Nov.: « le background … légèrement différentes teintes »):
// Kaona Music's accent follows the cover of what plays (its accent.js, on its <html>); Kaona Video's
// frame takes it while there is one, its own (its themes.js, on its <html> too) coming back after.
const ACCENT_VARS = ['--k-accent', '--k-accent-2', '--k-accent-rgb', '--k-accent-2-rgb'];
let accentSaved = null; // Kaona Video's own values, while Music's cover accent is over them
let accentWatch = null;
// Light or dark together too: Kaona Video reads its theme when it starts, and Apparence can change it since.
let themeSaved = 'none'; // Video's own dark theme, while it is light with Music
function copyLight(from, to) {
    const [light, own] = [from.getAttribute('data-theme') === 'light', to.getAttribute('data-theme')];
    if (light === (own === 'light')) return;
    if (light) { themeSaved = own || 'none'; to.setAttribute('data-theme', 'light'); }
    else if (themeSaved === 'none') to.removeAttribute('data-theme');
    else to.setAttribute('data-theme', themeSaved);
}
function copyAccent() {
    try {
        const mw = frameReady('music') ? frameWindow('music') : null;
        const vw = frameReady('video') ? frameWindow('video') : null;
        if (!mw || !mw.document) return;
        // The shell's own touches of the accent (shell.css: the settings' rubrics, its dialogs) take
        // Kaona Music's, whatever gives it (chosen in Apparence, the cover's, Kaona's own).
        const cs = mw.getComputedStyle(mw.document.documentElement);
        const mine = document.documentElement.style;
        // Only what changed: a write to the shell's style wakes mirrorTabbar, which writes to Music's,
        // which wakes this again.
        for (const v of ACCENT_VARS) {
            const value = cs.getPropertyValue(v).trim();
            if (value === mine.getPropertyValue(v).trim()) continue;
            if (value) mine.setProperty(v, value); else mine.removeProperty(v);
        }
        if (!vw || !vw.document) return;
        copyLight(mw.document.documentElement, vw.document.documentElement);
        const from = mw.document.documentElement.style;
        const to = vw.document.documentElement.style;
        if (ACCENT_VARS.some((v) => from.getPropertyValue(v))) {
            if (!accentSaved) accentSaved = Object.fromEntries(ACCENT_VARS.map((v) => [v, to.getPropertyValue(v)]));
            for (const v of ACCENT_VARS) {
                const value = from.getPropertyValue(v) || accentSaved[v];
                if (value) to.setProperty(v, value); else to.removeProperty(v);
            }
        } else if (accentSaved) {
            for (const v of ACCENT_VARS) {
                if (accentSaved[v]) to.setProperty(v, accentSaved[v]); else to.removeProperty(v);
            }
            accentSaved = null;
        }
    } catch { /* a frame between two pages */ }
}
let lightWatch = null; // Video puts its own theme on once it has read its settings
function mirrorAccent() {
    if (!FINE_POINTER) return;
    copyAccent();
    try {
        const el = frameReady('video') ? frameWindow('video').document.documentElement : null;
        if (el && !(lightWatch && lightWatch.el === el)) {
            if (lightWatch) lightWatch.obs.disconnect();
            const obs = new (frameWindow('video').MutationObserver)(copyAccent);
            obs.observe(el, { attributes: true, attributeFilter: ['data-theme'] });
            lightWatch = { el, obs };
        }
    } catch { /* idem */ }
    try {
        const mw = frameReady('music') ? frameWindow('music') : null;
        const el = mw && mw.document ? mw.document.documentElement : null;
        if (!el || (accentWatch && accentWatch.el === el)) return;
        if (accentWatch) accentWatch.obs.disconnect();
        const obs = new mw.MutationObserver(copyAccent);
        obs.observe(el, { attributes: true, attributeFilter: ['style', 'data-theme'] });
        accentWatch = { el, obs };
    } catch { /* idem */ }
}

let bodyWatch = null;
function watchVideoBody() {
    if (bodyWatch) { bodyWatch.disconnect(); bodyWatch = null; }
    const w = frameWindow('video');
    const body = w && frameReady('video') && w.document ? w.document.body : null;
    if (!body) return;
    const check = () => {
        const was = yieldMachine.film;
        // A film opens: the music pauses and lets the lock screen go; it closes: the music has it back.
        yieldMachine.filmChange(videoPlaying());
        // A computer: mpv draws the film under the page, in a transparent window. Nothing of the
        // shell is painted over it (shell.css), as Kaona Video does for its own page.
        root.toggleAttribute('data-native-film', nativeFilm());
        watchNativeFilm();
        // What waited for the film's end (a frame to load again).
        if (was && !yieldMachine.film) flushReloads();
        refreshChrome();
    };
    bodyWatch = new MutationObserver(check);
    bodyWatch.observe(body, { attributes: true, attributeFilter: ['class'] });
    check();
}

function videoPlaying() {
    try {
        const w = frameWindow('video');
        return !!(w && frameReady('video') && w.document.body && w.document.body.classList.contains('is-playing'));
    } catch { return false; }
}

// A computer: mpv tells the page nothing when its film starts again after a pause. While such a
// film is open its state is read once a second, and a film that plays again stops the music,
// as a <video> does through its « play » event (yieldMachine.videoPlay).
let nativeWatch = 0;
let nativePaused = false;
// The film on screen as last seen: its title and where it was, for « Bande originale » at its end.
let nativeSeen = null;
function watchNativeFilm() {
    const on = nativeFilm();
    if (on && !nativeWatch) {
        nativePaused = false;
        nativeSeen = null;
        nativeWatch = setInterval(async () => {
            try {
                const state = await window.__TAURI_INTERNALS__.invoke('plugin:video|mpv_get_state');
                const paused = !state || !state.active || !!state.paused;
                if (nativePaused && !paused) pauseMusic();
                nativePaused = paused;
                if (state && state.active && state.duration > 0) {
                    const doc = frameWindow('video').document;
                    const text = (sel) => String((doc.querySelector(sel) || {}).textContent || '').trim();
                    const title = text('.theater__title');
                    if (title) nativeSeen = { title, subtitle: text('.theater__subtitle'), duration: state.duration, position: Math.max(state.timePos || 0, nativeSeen && nativeSeen.title === title ? nativeSeen.position : 0) };
                }
            } catch { /* no player to ask */ }
        }, 1000);
    } else if (!on && nativeWatch) {
        clearInterval(nativeWatch);
        nativeWatch = 0;
        // Seen to its end: its soundtrack, offered for a moment (never an episode: shell-lib.js).
        const title = soundtrackOffer(nativeSeen);
        nativeSeen = null;
        if (title) offerSoundtrack({ title });
    }
}

// The offer: a small card at the bottom right, gone by itself after 30 s, at a click outside its
// button, or when another film starts. Its button opens Music on the soundtrack (openSoundtrack).
let offerTimer = 0;
function closeSoundtrackOffer() {
    clearTimeout(offerTimer);
    const card = document.getElementById('player-ost');
    if (card) card.remove();
}
function offerSoundtrack(film) {
    const title = String((film && film.title) || '').trim();
    closeSoundtrackOffer();
    if (!title) return;
    const card = document.createElement('div');
    card.id = 'player-ost';
    card.className = 'p-ost';
    card.setAttribute('role', 'status');
    const name = document.createElement('div');
    name.className = 'p-ost__title';
    name.textContent = title;
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'p-ost__go';
    go.textContent = '♪  ' + (strings().soundtrack || 'Soundtrack');
    go.addEventListener('click', () => { closeSoundtrackOffer(); openSoundtrack({ title, year: film.year }); });
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'p-ost__x';
    x.setAttribute('aria-label', 'Close');
    x.textContent = '×';
    x.addEventListener('click', closeSoundtrackOffer);
    card.append(name, go, x);
    document.body.appendChild(card);
    offerTimer = setTimeout(closeSoundtrackOffer, 30000);
}

// The media keys, the tray's and the taskbar's buttons reach Kaona Music's page (host-tauri.js,
// onMediaAction), which asks here first: what plays on screen takes them. False: the music's.
function takeMediaAction(action) {
    if (mode !== 'video' || !videoPlaying()) return false;
    const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke('plugin:video|' + cmd, args).catch(() => {});
    try {
        const w = frameWindow('video');
        return mediaToFilm(action, {
            step: (side) => {
                const app = w[APP_GLOBAL.video];
                return isAppObject(app) && typeof app.stepEpisode === 'function' && !!app.stepEpisode(side);
            },
            mpv: nativeFilm() ? invoke : null,
            video: () => [...w.document.querySelectorAll('video:not(.pair-scan__video)')].find((el) => el.currentSrc),
        });
    } catch { return false; }
}

// A film played by libmpv (Kaona Video's page says so, as it does to make itself transparent).
function nativeFilm() {
    try {
        const w = frameWindow('video');
        return !!(w && frameReady('video') && w.document.body && w.document.body.classList.contains('is-playing-native'));
    } catch { return false; }
}

// ---------------------------------------------------------------- what the two databases share
//
// The rules are in shell-lib.js, above planSharedSync (the Kaolu Account session,
// the Jellyfin servers, the theme). Here: the two stores a run reads and
// writes through, and what follows a run (a frame whose rows changed is
// loaded again, at a moment when that costs nothing).

let sqlLoaded = { music: false, video: false };
async function ensureSqlLoaded(dbName) {
    const key = dbName === DB.video ? 'video' : 'music';
    if (sqlLoaded[key]) return;
    await invokeTop('plugin:sql|load', { db: dbName });
    sqlLoaded[key] = true;
}

async function sqlSelect(dbName, query, values = []) {
    await ensureSqlLoaded(dbName);
    const rows = await invokeTop('plugin:sql|select', { db: dbName, query, values });
    // No list is no answer (no bridge, a database that did not open): an error, never « empty ».
    // A run stops on it before writing anything (runSharedSync).
    if (!Array.isArray(rows)) throw new Error('sql: no rows from ' + dbName);
    return rows;
}

async function sqlExec(dbName, query, values = []) {
    await ensureSqlLoaded(dbName);
    return invokeTop('plugin:sql|execute', { db: dbName, query, values });
}

async function sqlGetSetting(dbName, key) {
    const rows = await sqlSelect(dbName, 'SELECT value FROM settings WHERE key = $1', [key]);
    if (!rows.length || rows[0].value == null) return undefined;
    try { return JSON.parse(rows[0].value); } catch (e) {
        // A value that cannot be read. Where a wrong guess would cost (« no session », « no spare
        // address »): a failed read. Elsewhere its text, as Kaona Video reads its own settings.
        if (key === 'kaona:session' || key === 'servers:spare' || key === 'servers:musicOff') throw e;
        return rows[0].value;
    }
}

async function sqlSetSetting(dbName, key, val) {
    await sqlExec(
        dbName,
        'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        [key, JSON.stringify(val)]
    );
}

async function sqlDelSetting(dbName, key) {
    await sqlExec(dbName, 'DELETE FROM settings WHERE key = $1', [key]);
}

// Music's Kaolu Account token in the keychain (shell-lib.js secureSessionStore): the shell reads and writes
// Music's session as Kaona Music does, never the row alone (a token kept in the keychain is no sign-out).
const SESSION_KEY = 'kaona:session';
let keychainAvailable = null;
const musicSession = secureSessionStore({
    row: {
        get: () => sqlGetSetting(DB.music, SESSION_KEY).then((v) => (v === undefined ? null : v)),
        set: (v) => sqlSetSetting(DB.music, SESSION_KEY, v),
    },
    secret: {
        get available() { return keychainAvailable === true; },
        get: () => invokeTop('secret_get', { name: SESSION_SECRET }),
        set: (value) => invokeTop('secret_set', { name: SESSION_SECRET, value }),
        del: () => invokeTop('secret_delete', { name: SESSION_SECRET }),
    },
    warn: (m) => console.warn(m),
});
async function keychainThere() {
    if (keychainAvailable === null) {
        try { keychainAvailable = (await invokeTop('secret_available')) === true; } catch { keychainAvailable = false; }
    }
    return keychainAvailable;
}
const musicSessionStore = () => keychainThere().then(() => musicSession);
// The servers of both databases, their tokens in the keychain (server-secrets.js).
const serverRows = (dbName, side) => createServerRows({
    select: (q, v) => sqlSelect(dbName, q, v || []),
    execute: (q, v) => sqlExec(dbName, q, v || []),
    side,
    secret: serverSecretOf({ call: invokeTop, side, available: keychainThere }),
    warn: (m) => console.warn(m),
});
const musicServers = serverRows(DB.music, 'music');
const videoServers = serverRows(DB.video, 'video');

const musicStore = {
    getSetting: (key) => (key === SESSION_KEY ? musicSessionStore().then((s) => s.get()) : sqlGetSetting(DB.music, key)),
    setSetting: (key, value) => (key === SESSION_KEY ? musicSessionStore().then((s) => s.set(value)) : sqlSetSetting(DB.music, key, value)),
    delSetting: (key) => (key === SESSION_KEY ? musicSessionStore().then((s) => s.set(null)) : sqlDelSetting(DB.music, key)),
    listServers: musicServers.list,
    insertServer: musicServers.insert,
    // Music's rows are Music's: no run changes or removes one (the servers' rule 2).
    updateServer: () => Promise.reject(new Error('a Music server is not updated from the shell')),
    deleteServer: () => Promise.reject(new Error('a Music server is not deleted from the shell')),
};

// Video's Kaolu Account token in its own keychain entry (secret_store.rs VIDEO_SESSION, reached through the plugin
// `video`): the shell reads and writes Video's session as Video's frame does, so that the
// copy of Music's session (planSharedSync's hand) never lands in clear in kaona-video.db.
const videoSession = secureSessionStore({
    row: {
        get: () => sqlGetSetting(DB.video, SESSION_KEY).then((v) => (v === undefined ? null : v)),
        set: (v) => sqlSetSetting(DB.video, SESSION_KEY, v),
    },
    secret: {
        get available() { return videoKeychainAvailable === true; },
        get: () => invokeTop('plugin:video|session_secret_get'),
        set: (value) => invokeTop('plugin:video|session_secret_set', { value }),
        del: () => invokeTop('plugin:video|session_secret_delete'),
    },
    warn: (m) => console.warn(m),
});
let videoKeychainAvailable = null;
async function videoSessionStore() {
    if (videoKeychainAvailable === null) {
        try { videoKeychainAvailable = (await invokeTop('plugin:video|session_secret_available')) === true; } catch { videoKeychainAvailable = false; }
    }
    return videoSession;
}

const videoStore = {
    getSetting: (key) => (key === SESSION_KEY ? videoSessionStore().then((s) => s.get()) : sqlGetSetting(DB.video, key)),
    setSetting: (key, value) => (key === SESSION_KEY ? videoSessionStore().then((s) => s.set(value)) : sqlSetSetting(DB.video, key, value)),
    delSetting: (key) => (key === SESSION_KEY ? videoSessionStore().then((s) => s.set(null)) : sqlDelSetting(DB.video, key)),
    listServers: videoServers.list,
    insertServer: videoServers.insert,
    updateServer: videoServers.update,
    deleteServer: videoServers.remove,
};

function readMemo() {
    try { return JSON.parse(localStorage.getItem(SYNC_MEMO_KEY) || 'null'); } catch { return null; }
}

function writeMemo(memo) {
    try { localStorage.setItem(SYNC_MEMO_KEY, JSON.stringify(memo)); } catch { /* private mode */ }
}

// A frame is loaded again when a run changed ITS rows, and only then. Video: never under a film
// (then at the film's end, watchVideoBody). Music: never on screen nor while it plays (then at a
// later run or change of mode, or not at all: it reads its database at its next start anyway).
const reloadWanted = { music: false, video: false };
let videoUpAt = 0;      // when Kaona Video's app came up in its frame (0: not up)
const videoSettled = () => videoUpAt > 0 && appUp('video') && Date.now() - videoUpAt >= VIDEO_SETTLE_MS;

function filmShowing() {
    if (videoPlaying()) return true;
    try {
        const app = frameWindow('video')[APP_GLOBAL.video];
        return isAppObject(app) && typeof app.getActiveSession === 'function' && !!app.getActiveSession();
    } catch { return false; }
}

function musicSounding() {
    try {
        const mw = frameWindow('music');
        const audio = mw && isAppObject(mw.kaona) && mw.kaona.player && mw.kaona.player._audio;
        return !!audio && audio.paused === false;
    } catch { return false; }
}

function flushReloads() {
    if (reloadWanted.video) {
        // Not started yet: it reads its database when it does.
        if (!frames.video || !frameReady('video')) reloadWanted.video = false;
        else if (reloadNow('video', { mode, settingsOpen: !!settingsOrigin, film: filmShowing() })) {
            reloadWanted.video = false;
            try { frameWindow('video').location.reload(); } catch { /* gone */ }
        }
    }
    if (reloadWanted.music) {
        if (!frameReady('music')) reloadWanted.music = false;
        else if (reloadNow('music', { mode: laid ? 'music' : mode, sounding: musicSounding() })) {
            reloadWanted.music = false;
            try { frameWindow('music').location.reload(); } catch { /* gone */ }
        }
    }
}

// Auto-Hz of Kaona Video on a computer (its screen_sync.rs): a film on another screen made the main screen
// change its refresh rate; it went black a moment and Windows moved every window to another screen (Lucas,
// 17 Nov.: « coupe-le »). Turned off once, on Windows, before Video reads its settings; a choice made later
// in Réglages › Vidéo stays.
const AUTO_HZ_MEMO = 'kaona:player:autoHzOff';
async function autoHzOffOnce() {
    try {
        if (localStorage.getItem(AUTO_HZ_MEMO) || !/Windows/i.test(navigator.userAgent || '')) return;
        await videoStore.setSetting('video:matchFrameRate', false);
        localStorage.setItem(AUTO_HZ_MEMO, String(Date.now()));
    } catch { /* Video's database not made yet: again at the next start */ }
}

// One account at a time (Kaona Music's account-switch.js): nothing is copied between the two databases until Music
// has said, at each start of its page, that what they hold is the account's of today. Never said: never copied.
// Its owner signed out by the server: Music's page asks them to sign in again (account-lock.js), and Video waits.
const accountHold = createAccountHold({ away: () => withTimeout(ownerAway(musicStore), 5000).catch(() => true) });
let videoAside = false; // its frame emptied by lockAccount
let bootSyncAsked = false;
function openAccount(copies) {
    const videoWaits = accountHold.settle({ copies });
    if (videoAside && frames.video) frames.video.src = SRC.video;
    videoAside = false;
    refreshChrome();
    return videoWaits;
}
function onAccountSettled() {
    const videoWaits = openAccount(true);
    const boot = bootSyncAsked;
    bootSyncAsked = false;
    syncSharedState({ boot }).catch(() => {});
    if (videoWaits) setMode('video');
    // Video's database from here: its page may never be opened in this run. (Music's page sees to its own.)
    if ('__TAURI_INTERNALS__' in window) {
        videoServers.migrate().then(() => cleanHistory({ select: videoOffline.select, execute: videoOffline.exec, warn: (m) => console.warn(m) }));
        clearLeftVideoFiles(videoOffline).catch((e) => console.warn('[compte] film hors ligne :', (e && e.message) || e));
    }
}

const videoOffline = {
    select: (q, v) => sqlSelect(DB.video, q, v),
    exec: (q, v) => sqlExec(DB.video, q, v),
    files: {
        pending: () => invokeTop('plugin:video|offline_pending'),
        cancel: (itemId) => invokeTop('plugin:video|offline_cancel_download', { itemId }),
        ack: (itemId) => invokeTop('plugin:video|offline_ack_download', { itemId }),
        remove: (path) => invokeTop('plugin:video|offline_remove_video', { path }),
    },
    prepared: {
        list: () => invokeTop('plugin:video|prepare60_list'),
        control: (id, action) => invokeTop('plugin:video|prepare60_control', { id, action, input: null }),
    },
};

// Video's page off, its film closed first; its frame stays, empty.
async function takeVideoOff() {
    const el = frames.video;
    if (!el) return;
    if (filmShowing()) await closeFilm({ close: () => frameWindow('video')[APP_GLOBAL.video].closePlayback(), showing: filmShowing });
    await withTimeout(new Promise((resolve) => { el.addEventListener('load', resolve, { once: true }); el.src = 'about:blank'; }), 3000).catch(() => {});
    frameStarted.video = false;
    videoUpAt = 0;
    reloadWanted.video = false;
}

// Called by Music when the device waits for its owner: only its page shows, and nothing of Video runs.
async function lockAccount() {
    accountHold.lock({ shown: mode === 'video' });
    clearTimeout(syncTimer);
    if (settingsOrigin) leaveSettings();
    videoAside = !!frames.video;
    await takeVideoOff();
    if (!accountHold.locked) return; // opened meanwhile
    showFrame('music');
    refreshChrome();
}

// Called by Music while it clears its own: what that person left in Video goes too. Rejects when it could not (Music
// then tries again at its next start). Video's page is taken off first, or it would write back what it holds.
async function clearAccount() {
    accountHold.clearing();
    clearTimeout(syncTimer);
    if (syncPromise) await syncPromise.catch(() => {});
    if (!('__TAURI_INTERNALS__' in window)) return;
    const el = frames.video;
    await takeVideoOff();
    droppedVideoHash = '';
    let storage = null;
    try { storage = localStorage; } catch { /* private mode */ }
    try {
        await videoServers.forget(null, () => clearVideoPerson({ ...videoOffline, clearSession: () => videoStore.delSetting(SESSION_KEY), storage }));
        // Only now: read against Video's old rows, a memo gone would have offered them to Music.
        try { localStorage.removeItem(SYNC_MEMO_KEY); } catch { /* private mode */ }
        crossDesk.forget();
    } finally {
        if (el && !accountHold.locked) el.src = SRC.video;
        else videoAside = !!el;
    }
}

let syncPromise = null;
let syncAsked = false;      // asked again while a run was under way: one more run after it
// `boot`: the run of the app's start (Video's frame not made yet).
function syncSharedState({ boot = false } = {}) {
    if (!('__TAURI_INTERNALS__' in window)) return Promise.resolve({ ok: false, reason: 'no-tauri' });
    if (!accountHold.settled) { bootSyncAsked = bootSyncAsked || boot; return Promise.resolve({ ok: false, reason: 'account' }); }
    if (syncPromise) { syncAsked = true; return syncPromise; }
    const ctx = { boot: !!boot, videoLoaded: !!frames.video, videoSettled: videoSettled(), now: Date.now() };
    syncPromise = autoHzOffOnce()
        .then(() => runSharedSync({ music: musicStore, video: videoStore, readMemo, writeMemo, ctx }))
        .catch((e) => ({ ok: false, error: String((e && e.message) || e), musicChanged: false, videoChanged: false }))
        .then((res) => {
            syncPromise = null;
            if (res.musicChanged) reloadWanted.music = true;
            if (res.videoChanged) reloadWanted.video = true;
            flushReloads();
            if (syncAsked) { syncAsked = false; notifySync(); }
            return res;
        });
    return syncPromise;
}

let syncTimer = null;
// Something changed in one of the databases (Kaona Music says so: its servers, its account, its theme).
function notifySync() {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => { syncSharedState().catch(() => {}); }, 180);
}

// ---------------------------------------------------------------- mode & unified settings

function tellMode(m) {
    try {
        const w = frameWindow(m);
        if (!w || !frameReady(m)) return;
        w.dispatchEvent(new w.CustomEvent('kaona:mode', { detail: { mode, visible: m === mode || (laid && m === 'music') } }));
    } catch { /* not our page */ }
}

function syncNativeBarMode() {
    // A film on screen is Video's, without Réglages over it: a film opened from Réglages › Hors ligne
    // kept the bar shown over its controls (Lucas, 16 Nov.).
    const film = videoPlaying();
    const barMode = film ? 'video' : (settingsOrigin || mode);
    // Réglages' tab, as each app names it in its own bar.
    const activeOverride = settingsOrigin && !film ? (barMode === 'video' ? 'sources' : 'settings') : null;
    postNative({ type: 'mode', mode: barMode, activeOverride });
}

// What covers Home in a frame, as the frame says it (Kaona Music: src/app/overlay-signal.js, which
// reads it from its own page each time, so a layer closed by a drag or by a route cannot leave this
// stuck). A frame loaded again starts with nothing over it (wireFrame).
const frameCovered = { music: false, video: false };
function setCovered(m, on) {
    if (!MODES.includes(m) || frameCovered[m] === !!on) return;
    frameCovered[m] = !!on;
    refreshPill();
}

// The page on screen has « Musique | Vidéo » under the player's name, in its own bar (sheet-bar.js): no pill.
function modeInBar() {
    try { return frameWindow(mode).document.documentElement.classList.contains('k-sheet'); } catch { return false; }
}

function refreshPill() {
    if (!pill) return;
    const hash = frameHash(mode);
    const vis = !settingsOrigin && !accountHold.locked && !modeInBar() && pillVisible({ mode, hash, videoPlaying: videoPlaying(), covered: frameCovered[mode], desktop: FINE_POINTER });
    pill.hidden = !vis;
    dockPill();
    for (const seg of pill.querySelectorAll('.p-switch__seg')) {
        const on = seg.dataset.mode === mode;
        seg.classList.toggle('is-on', on);
        seg.setAttribute('aria-pressed', String(on));
    }
}

// A computer: when the mode on screen has its navigation in a bar at the top (Kaona Video, Music's layouts
// a and b), the pill sits on that bar's line, just left of its round buttons (search, Réglages, profile),
// where it covers nothing (shell-lib.js, pillDock). Elsewhere (Music's side bar, a window too narrow for
// it beside the tabs) it stays in the middle of the title bar (shell.css).
// Without a mouse, only over Kaona Video on a wide screen (a tablet lying down), which has its bar at the top from
// 901 px (its theme.css); elsewhere the pill keeps its corner.
const WIDE_SCREEN = typeof matchMedia === 'function' ? matchMedia('(min-width: 901px)') : null;
function dockPill() {
    if (!pill) return;
    if (!FINE_POINTER && !(mode === 'video' && WIDE_SCREEN && WIDE_SCREEN.matches)) { root.removeAttribute('data-pill-docked'); return; }
    let bar = null;
    const items = [];
    try {
        const w = frameWindow(mode);
        const side = !pill.hidden && w && w.document ? w.document.getElementById('sidebar') : null;
        if (side) {
            bar = side.getBoundingClientRect();
            for (const el of side.querySelectorAll('button, a, [class*="brand"]')) items.push(el.getBoundingClientRect());
        }
    } catch { /* not loaded yet */ }
    // Its width as it would be on the bar (its sizes there, shell.css), then it stays there or goes back.
    const wasDocked = root.hasAttribute('data-pill-docked');
    if (bar) root.setAttribute('data-pill-docked', '');
    const r = pill.getBoundingClientRect();
    const rtl = root.dir === 'rtl';
    let place = bar ? pillDock({ bar, items, pillWidth: r.width, viewWidth: window.innerWidth, rtl }) : null;
    // The window being resized: the frame folds its tabs a frame later, so the pill stays on the bar meanwhile, and
    // the real answer comes once the window has stood still (pillSettle).
    if (!place && bar && wasDocked && Date.now() - pillResizedAt < PILL_SETTLE_MS) {
        place = pillDock({ bar, items, pillWidth: r.width, viewWidth: window.innerWidth, keep: true, rtl });
        pillSettleLater();
    }
    root.toggleAttribute('data-pill-docked', !!place);
    if (!place) {
        // A mode with no bar at the top (Music's side bar): the pill in the middle, at once. A bar with no
        // room for it (a narrow window, shell-lib.js): in the middle too, once that comes twice in a row, and
        // only from a page that has started and drawn its bar: Kaona Video's frame made at the first switch
        // has its empty <aside> first, which is no bar (Lucas, 20 Nov.: the pill in the middle a moment).
        if (pillWaiting && !pill.hidden) {
            const at = bar && items.length && appUp(mode) ? 'none,' + Math.round(bar.width) : '';
            if (at && (pillTrustFirst || at === pillLastAt)) stopPillWait();
            pillLastAt = at;
        }
        return;
    }
    root.style.setProperty('--p-pill-left', place.left + 'px');
    root.style.setProperty('--p-pill-top', Math.round(place.mid - r.height / 2) + 'px');
    // Shown once the same place comes twice in a row (its font may still change its width); at once after a
    // switch to a page already drawn (pillAfterSwitch).
    if (pillWaiting) {
        const at = Math.round(place.left) + ',' + Math.round(place.mid) + ',' + Math.round(r.width);
        if (pillTrustFirst || at === pillLastAt) stopPillWait();
        pillLastAt = at;
    }
}

// The window's last resize, and the pill placed again once it has stood still (dockPill keeps it on the bar meanwhile).
const PILL_SETTLE_MS = 350;
let pillResizedAt = 0;
let pillSettleTimer = null;
function pillSettleLater() {
    if (pillSettleTimer) clearTimeout(pillSettleTimer);
    pillSettleTimer = setTimeout(() => { pillSettleTimer = null; if (pill && !pill.hidden) dockPill(); }, PILL_SETTLE_MS + 20);
}

// At start the pill waits, hidden, for its place on the bar (shell.css, data-pill-wait), looked for every
// 100 ms; six seconds at most, then it shows where it is.
let pillWaiting = false;
let pillLastAt = '';
let pillWaitTimer = null;
let pillTrustFirst = false;
let pillSwitchTimer = null;
function stopPillWait() {
    pillWaiting = false;
    pillTrustFirst = false;
    root.removeAttribute('data-pill-wait');
    if (pillSwitchTimer) { clearInterval(pillSwitchTimer); pillSwitchTimer = null; }
}
// A switch of mode (Lucas, 20 Nov., on the -44: Music → Video showed the pill a moment in the middle of the
// title bar, then on the bar): the mode now on screen may not have drawn its bar yet (Kaona Video's frame,
// made at the first switch, starts empty), and the pill had no place but the middle meanwhile. It waits
// hidden for that place as at start, looked for every 100 ms, six seconds at most; a page already drawn
// gives it in the same moment (refreshChrome, right after), so nothing is hidden then.
function pillAfterSwitch(wasUp) {
    if (!pill || !FINE_POINTER) return;
    pillWaiting = true;
    pillTrustFirst = !!wasUp;
    pillLastAt = '';
    root.setAttribute('data-pill-wait', '');
    const started = Date.now();
    if (pillSwitchTimer) clearInterval(pillSwitchTimer);
    pillSwitchTimer = setInterval(() => {
        if (!pillWaiting || Date.now() - started > 6000) { stopPillWait(); return; }
        if (!pill.hidden) dockPill();
    }, 100);
}
if (typeof window !== 'undefined' && FINE_POINTER_EARLY()) {
    pillWaiting = true;
    root.setAttribute('data-pill-wait', '');
    const started = Date.now();
    // Placed again every 100 ms for those six seconds, shown or not: its font arrives after the first
    // placing and changes its width (it moved 46 px at 1.5 s otherwise).
    pillWaitTimer = setInterval(() => {
        if (Date.now() - started > 6000) { stopPillWait(); clearInterval(pillWaitTimer); pillWaitTimer = null; return; }
        if (pill && !pill.hidden) dockPill();
    }, 100);
    try { document.fonts.ready.then(() => { if (pill && !pill.hidden) dockPill(); }); } catch { /* no font API */ }
}
function FINE_POINTER_EARLY() {
    return typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;
}
if (typeof window !== 'undefined') {
    window.addEventListener('resize', () => { pillResizedAt = Date.now(); dockPill(); });
    // The apps draw their bar after their routes change: the place is read again a moment later.
    setInterval(() => { if (pill && !pill.hidden) dockPill(); }, 1500);
}

function refreshSettingsBar() {
    if (!settingsBar) return;
    const mHash = frameHash('music');
    const vHash = frameHash('video');
    const onSettingsScreen = mode === 'music' ? isMusicSettings(mHash) : isVideoSettings(vHash);
    // Never over a film: its player takes the whole screen (Kaona Video, #theater). Never on a computer
    // either: there each frame shows the rubrics under its own title (frame-boot.js, section 4), its bar
    // at the top staying where it is. Nor on a phone: its tabs are in the page too.
    settingsBar.hidden = FINE_POINTER || PHONE_SETTINGS || !(settingsOrigin && onSettingsScreen) || videoPlaying();
    if (rubricsBox) {
        for (const seg of rubricsBox.querySelectorAll('.p-rubrics__seg')) {
            const on = seg.dataset.rubric === settingsRubric;
            seg.classList.toggle('is-on', on);
            seg.setAttribute('aria-selected', String(on));
        }
    }
}

function refreshChrome() {
    if (laid !== layWanted()) showParts(); else layCut();
    refreshPill();
    refreshSettingsBar();
    syncNativeBarMode();
}

// Music's frame lent to Réglages opened from Video: hidden again, it goes back to the screen it was on.
function giveMusicBack() {
    const before = borrowedMusicPrevHash;
    borrowedMusicPrevHash = null;
    if (before === null) return;
    try {
        const w = frameWindow('music');
        if (w && isMusicSettings(w.location.hash)) w.location.hash = before;
    } catch { /* not started yet */ }
}

// Video's frame lent to Réglages opened from Music: back to the screen it was on too, or the pill would show it later
// on its own « Vidéo » rubric, without the row of the others. A frame still starting: asked again by setMode.
function giveVideoBack() {
    if (borrowedVideoPrevHash === null || !frameReady('video')) return;
    try {
        const w = frameWindow('video');
        if (isVideoSettings(w.location.hash)) w.location.hash = borrowedVideoPrevHash;
    } catch { /* gone meanwhile */ }
    borrowedVideoPrevHash = null;
}

// Réglages opened from Video and left from « Général » or « Musique »: Video again, on `route`, else on the screen it
// was on (its Home when that was its own settings, « Vidéo » seen meanwhile).
function returnToVideo(route = '') {
    try {
        const w = frameWindow('video');
        const to = route || (isVideoSettings(w.location.hash) ? borrowedVideoPrevHash || '#/' : '');
        if (to && w.location.hash !== to) w.location.hash = to;
    } catch { /* not started yet */ }
    borrowedVideoPrevHash = null;
    giveMusicBack();
    settingsTicket += 1;
    settingsComing = null;
    setMode('video');
}

// A tab of Music's phone bar touched in Réglages opened from Video: Video's own tab. False: Music goes there.
function leaveSettingsFor(tab) {
    if (settingsOrigin !== 'video' || mode !== 'music' || !VIDEO_TAB_ROUTES[tab]) return false;
    returnToVideo(VIDEO_TAB_ROUTES[tab]);
    return true;
}

// Réglages left from inside a frame (one of its tabs): a rubric still waiting to be shown is not shown, and
// the other frame, woken for it (wakeFrame), is told it is hidden again.
function leaveSettings() {
    settingsOrigin = null;
    if (mode === 'video') { giveMusicBack(); borrowedVideoPrevHash = null; } else giveVideoBack();
    borrowedMusicPrevHash = null;
    dropVideoRubric();
    settingsTicket += 1;
    settingsComing = null;
    for (const m of MODES) if (m !== mode) tellMode(m);
}

// `from`: the frame whose route changed. The hidden one, sent to Réglages or back to its screen, leaves nothing.
function onFrameRouteChange(from = mode) {
    if (from === 'music' && laid && !isMusicSettings(frameHash('music'))) {
        // One of the bar's tabs, over « Vidéo ».
        if (leavesForVideo({ origin: settingsOrigin, hash: frameHash('music'), before: borrowedMusicPrevHash })) { returnToVideo(); return; }
        showFrame('music');
        leaveSettings();
        refreshChrome();
        return;
    }
    if (from === 'music' && laid && !settingsComing && musicSettingsRubric(frameHash('music')) !== 'video') {
        // « Back » from « Vidéo » to the rubric before it: Music's own page again.
        settingsRubric = musicSettingsRubric(frameHash('music')) || 'general';
        showFrame('music');
        refreshChrome();
        return;
    }
    if (from !== mode) { refreshChrome(); return; }
    // The frame on screen between two pages (loaded again): not a screen of its own yet, so not Réglages left.
    if (!frameReady(mode)) { refreshChrome(); return; }
    const hash = frameHash(mode);
    if (mode === 'music') {
        if (isMusicSettings(hash)) {
            if (!settingsOrigin) settingsOrigin = 'music';
            // « Vidéo » chosen and Kaona Video's frame drawing it: Music's page under it is not the rubric.
            settingsRubric = settingsComing || musicSettingsRubric(hash) || 'music';
            // Back to « Vidéo » by the history.
            if (settingsRubric === 'video' && !settingsComing) { openSettings('video'); return; }
        } else {
            const head = hash.replace(/^#\/?/, '').split(/[/?]/)[0];
            // Keep settingsOrigin while managing #/sources or #/offline from Settings; clear on main tabs.
            if (head !== 'sources' && head !== 'offline' && settingsOrigin) {
                if (leavesForVideo({ origin: settingsOrigin, hash, before: borrowedMusicPrevHash })) { returnToVideo(); return; }
                leaveSettings();
            }
        }
    } else if (mode === 'video') {
        if (isVideoSettings(hash)) {
            if (!settingsOrigin) settingsOrigin = 'video';
            settingsRubric = 'video';
        } else {
            const head = hash.replace(/^#\/?/, '').split(/[/?]/)[0];
            if (head !== 'sources' && head !== 'offline' && head !== 'local' && settingsOrigin) {
                leaveSettings();
            }
        }
    }
    refreshChrome();
}

// A computer (a mouse, not a finger): the keyboard has to follow the mode on screen.
const FINE_POINTER = typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;
// The same answer as each frame's own (frame-boot.js).
const PHONE_SETTINGS = typeof navigator !== 'undefined' && phoneSettings(String(navigator.userAgent || ''), navigator.maxTouchPoints || 0, FINE_POINTER)
    && !(typeof window !== 'undefined' && window.KaonaTv && typeof window.KaonaTv.isTv === 'function' && window.KaonaTv.isTv());

// Space, the arrows, Escape go to the app on screen, not to the one just left.
function focusShown() {
    if (!FINE_POINTER) return;
    try { const w = frameWindow(mode); if (w) w.focus(); } catch { /* not ours to focus */ }
}

function showFrame(next) {
    if (!MODES.includes(next)) return mode;
    if (next === 'video' && accountHold.refuses()) next = 'music';
    modeSeq += 1;
    if (next === 'video') ensureFrame('video');
    // Leaving Video with a film on: it does not go on playing under the music.
    if (mode === 'video' && next !== 'video' && videoPlaying()) pauseVideo();
    // Inside Réglages the pill is not shown (refreshPill): nothing to wait for.
    if (next !== mode && !settingsOrigin) pillAfterSwitch(appUp(next));
    mode = next;
    showParts();
    focusShown();
    return mode;
}

// Which frames show, for the mode on screen.
function showParts() {
    const under = layWanted();
    for (const m of MODES) {
        const el = frames[m];
        if (!el) continue;
        const hidden = m !== mode && !(under && m === 'music');
        el.classList.toggle('is-hidden', hidden);
        el.setAttribute('aria-hidden', String(hidden));
        if (hidden) {
            try {
                const a = frameWindow(m).document.activeElement;
                if (a && a.blur) a.blur();
            } catch { /* nothing held */ }
        }
    }
    root.dataset.mode = mode;
    layVideo();
    for (const m of MODES) tellMode(m);
}

// Kaona Video's frame is made once its database holds what Music shares (its servers, the session):
// it starts with them, with nothing to load again. Not waited for long, and only the first time.
// `then` runs unless the user went elsewhere meanwhile (a frame shown since: modeSeq moved on).
function whenVideoCanStart(hash, then) {
    if (frames.video) { then(); return; }
    const seq = modeSeq;
    accountHold.check().then(async (waits) => {
        if (waits) { if (seq === modeSeq) { leaveSettings(); showFrame('music'); refreshChrome(); } return; }
        await withTimeout(syncSharedState(), 1500, 'sync').catch(() => {});
        if (seq !== modeSeq) return;
        ensureFrame('video', hash);
        then();
    });
}

// `videoHash`: the screen Kaona Video starts on when its frame is made by this call (openVideoRoute).
function setMode(next, videoHash = '') {
    if (!MODES.includes(next)) return mode;
    if (next === 'video' && accountHold.refuses()) return mode;
    settingsOrigin = null;
    borrowedMusicPrevHash = null;
    giveVideoBack();
    dropVideoRubric();
    const shown = () => {
        try { localStorage.setItem(MODE_KEY, mode); } catch { /* private mode */ }
        refreshChrome();
        flushReloads();
        for (const cb of [...modeListeners]) { try { cb(mode); } catch (e) { console.warn('[player] onMode', e); } }
    };
    if (next === 'video' && !frames.video) {
        // The first time: shown when its frame can start. Back to Music before that, and it is not
        // shown over it (whenVideoCanStart).
        modeSeq += 1;
        whenVideoCanStart(videoRoute(videoHash), () => { showFrame('video'); shown(); });
        return mode;
    }
    if (next === 'music' && filmShowing()) {
        // Under a film (a link opened, something shared: the pill is hidden then). The film is closed
        // first and Music shown once it is gone (closeFilm, shell-lib.js): never over it.
        modeSeq += 1;
        const seq = modeSeq;
        closeFilm({ close: () => frameWindow('video')[APP_GLOBAL.video].closePlayback(), showing: filmShowing }).then((closed) => {
            // Still there (it could not be closed): silent at least, the music is what was asked for.
            if (!closed) pauseVideo();
            if (seq !== modeSeq) return;
            showFrame('music');
            shown();
        });
        return mode;
    }
    showFrame(next);
    if (next === 'video') syncSharedState().catch(() => {});
    shown();
    return mode;
}

// ---------------------------------------------------------------- a notification touched (iOS)
//
// « Nouvel épisode », « ta demande est prête » (KaonaNotifications, native): touching one opens Kaona
// Player in Video on that item. The native side keeps the route until it is asked for (`pending`, an
// answer given once): at a cold start this page is not there yet when the touch arrives. Asked at
// start, when the native side says a notification was touched (« notif-open »), and when its channel
// appears (« notif »).

function openVideoRoute(route) {
    const hash = videoRoute(route);
    if (!hash) return false;
    const made = !!frames.video;
    setMode('video', hash);
    if (!made) return true;
    // A frame that is there: its own router takes the route, as soon as its page has started.
    let tries = 0;
    const apply = () => {
        tries += 1;
        try {
            const w = frameWindow('video');
            if (w && frameReady('video')) {
                if (w.location.hash !== hash) w.location.hash = hash;
                return;
            }
        } catch { /* not started yet */ }
        if (tries < 40) setTimeout(apply, 250);
    };
    // A film on: closed first, as its own button closes it (its place is kept for « Reprendre »).
    if (filmShowing()) closeFilm({ close: () => frameWindow('video')[APP_GLOBAL.video].closePlayback(), showing: filmShowing }).then(apply);
    else apply();
    return true;
}

function askPendingNotification() {
    try {
        const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.kaonaNotif;
        if (!h || typeof h.postMessage !== 'function') return;
        Promise.resolve(h.postMessage({ op: 'pending' }))
            .then((answer) => { if (answer && answer.route) openVideoRoute(answer.route); })
            .catch(() => {});
    } catch { /* not on iOS WebKit */ }
}

// Réglages is one page over the two frames: « Général » and « Musique » are Kaona Music's, « Vidéo » Kaona
// Video's. Lucas, 25 Nov.: from one to the other the page flashed, the other frame showing its last screen
// a moment (or loading again) before its settings came. Now the frame to come goes to its rubric while
// hidden and is shown once it draws it (settingsDrawn, shell-lib.js), the frame on screen staying till
// then; a newer choice (another rubric, another mode) wins over one still waiting.
const SETTINGS_WAIT_MS = 900;        // a frame that is up: its router draws the page in a moment
const SETTINGS_FIRST_WAIT_MS = 6000; // Kaona Video's frame made for it: its app starts first

function settingsShownIn(rubric) {
    const m = settingsFrame(rubric);
    try {
        if (!appUp(m)) return false;
        const doc = frameWindow(m).document;
        const row = doc.querySelector('.kp-set-head');
        // The sheet keeps its title and its tabs: the cards under them say which rubric is drawn.
        const sheet = m === 'music' ? doc.querySelector('.page--sheet') : null;
        if (sheet && sheet.dataset.rubric !== rubric) return false;
        return settingsDrawn({ rubric, hash: frameHash(m), head: row ? row.dataset.rubric || null : null, title: !!doc.querySelector('.page__title'), desk: FINE_POINTER || PHONE_SETTINGS });
    } catch { return false; }
}

// The hidden frame works at full speed while it draws (frame-boot.js slows a hidden frame's animation frames).
function wakeFrame(m) {
    try {
        const w = frameWindow(m);
        if (w && frameReady(m)) w.dispatchEvent(new w.CustomEvent('kaona:mode', { detail: { mode: m, visible: true, early: true } }));
    } catch { /* not started yet */ }
}

function goSettingsRoute(rubric) {
    const m = settingsFrame(rubric);
    if (rubric === 'video' && sheetUp('music')) {
        try {
            const w = frameWindow('music');
            if (musicSettingsRubric(w.location.hash) !== 'video') w.location.hash = '#/settings?tab=video';
        } catch { /* not started yet */ }
    }
    try {
        const w = frameWindow(m);
        if (!w || !frameReady(m)) return;
        if (m === 'video') {
            if (!isVideoSettings(w.location.hash)) w.location.hash = '#/settings';
        } else {
            const target = rubric === 'general' ? '#/settings?tab=general' : '#/settings';
            if (w.location.hash !== target) w.location.hash = target;
        }
    } catch { /* not started yet */ }
}

// `seq`: modeSeq when the rubric was chosen. Not shown once Réglages was left meanwhile (a tab, the pill, a
// link, a notification: settingsOrigin cleared), another rubric chosen, or another frame shown.
function revealSettings(rubric, ticket, wait, seq) {
    const m = settingsFrame(rubric);
    const started = Date.now();
    const look = () => {
        if (!settingsOrigin || ticket !== settingsTicket || seq !== modeSeq) {
            if (ticket === settingsTicket) settingsComing = null;
            return;
        }
        goSettingsRoute(rubric);
        if (!settingsShownIn(rubric) && Date.now() - started < wait) {
            wakeFrame(m);
            setTimeout(look, 30);
            return;
        }
        settingsComing = null;
        settingsRubric = rubric;
        showFrame(m);
        refreshChrome();
    };
    settingsComing = rubric;
    look();
}

// On a computer's sheet, « Vidéo » is one more rubric of the page Music draws: the bar, the background, the title and
// the tabs stay Music's, and Kaona Video's frame, see-through and cut to that page, lays its own cards over it.
const LAY_HEAD_MS = 520; // the line under the tabs has slid: Video's own title and tabs, at the same place, scroll with its cards
let laid = false;
let layTimer = 0;
let layWatch = null;
function sheetUp(m) {
    try { return FINE_POINTER && frameWindow(m).document.documentElement.classList.contains('k-sheet'); } catch { return false; }
}
function layWanted(next = mode) {
    return next === 'video' && !!settingsOrigin && !videoPlaying() && isVideoSettings(frameHash('video'))
        // Left for another rubric: till Music has drawn it (revealSettings).
        && (musicSettingsRubric(frameHash('music')) === 'video' || (laid && !!settingsComing && settingsComing !== 'video')) && sheetUp('music') && sheetUp('video');
}
function layClass(m, name, on) {
    try { frameWindow(m).document.documentElement.classList.toggle(name, on); } catch { /* loading again */ }
}
// Whose title and tabs show: Music's while the line slides, then Video's.
function layHead(videos) {
    clearTimeout(layTimer);
    layClass('video', 'kp-laid-head', videos);
    layClass('music', 'kp-under', videos);
}
function layCut() {
    if (!laid) return;
    try {
        const page = frameWindow('music').document.querySelector('.kaona__main');
        const r = page.getBoundingClientRect();
        const [w, ht] = [window.innerWidth, window.innerHeight];
        const free = frameWindow('video').document.querySelector('dialog[open], .modal, .overlay');
        frames.video.style.clipPath = free ? 'none' : `inset(${r.top}px ${w - r.right}px ${ht - r.bottom}px ${r.left}px round 20px)`;
        frameWindow('video').document.documentElement.style.setProperty('--kp-under', `${ht - r.bottom}px`);
    } catch { /* one of them is loading again */ }
}
function layVideo() {
    const on = layWanted();
    if (on === laid) { layCut(); return; }
    laid = on;
    frames.video.classList.toggle('is-laid', on);
    layClass('video', 'kp-laid', on);
    layClass('music', 'kp-over', on);
    layHead(false);
    if (layWatch) { layWatch.disconnect(); layWatch = null; }
    if (!on) { frames.video.style.clipPath = ''; return; }
    layCut();
    layTimer = setTimeout(() => layHead(true), LAY_HEAD_MS);
    try {
        layWatch = new ResizeObserver(layCut);
        layWatch.observe(frameWindow('music').document.querySelector('.kaona__main'));
    } catch { layWatch = null; }
}
// Music left on « Vidéo » without Réglages open: its own rubric, never the empty page.
function dropVideoRubric() {
    try {
        const w = frameWindow('music');
        if (musicSettingsRubric(w.location.hash) === 'video') w.location.hash = '#/settings?tab=general';
    } catch { /* not started yet */ }
}

function openSettings(rubric) {
    if (accountHold.locked) return settingsRubric;
    const r = SETTINGS_RUBRICS.includes(rubric) ? rubric : (mode === 'video' ? 'video' : 'music');
    if (!settingsOrigin) {
        settingsOrigin = mode;
        const curV = mode === 'video' ? frameHash('video') : '';
        borrowedVideoPrevHash = mode === 'video' && !isVideoSettings(curV) ? curV || '#/' : null;
    }
    settingsRubric = r;
    const ticket = ++settingsTicket;
    const m = settingsFrame(r);
    if (laid && r !== 'video') layHead(false);
    if (m === 'video' && mode === 'video' && borrowedMusicPrevHash === null && sheetUp('music')) {
        const curM = frameHash('music');
        borrowedMusicPrevHash = isMusicSettings(curM) ? '#/home' : (curM || '#/home');
    }
    if (m === 'video' && mode === 'music') {
        const curV = frameHash('video') || droppedVideoHash;
        borrowedVideoPrevHash = (isVideoSettings(curV) ? borrowedVideoPrevHash : curV) || '#/';
    }

    if (m === 'music') {
        if (mode === 'video' && borrowedMusicPrevHash === null) {
            const curM = frameHash('music');
            borrowedMusicPrevHash = isMusicSettings(curM) ? '#/home' : (curM || '#/home');
        }
        // Said before Music's address changes: that change is not a « back » from « Vidéo » (onFrameRouteChange).
        if (mode === 'video') settingsComing = r;
        goSettingsRoute(r);
        // Already on screen: Music draws the other rubric in place.
        if (mode === 'music') showFrame('music');
        else revealSettings(r, ticket, SETTINGS_WAIT_MS, modeSeq);
    } else if (!frames.video) {
        // Kaona Video not started yet: it starts on its settings, once its database is ready, and comes on
        // screen once they are drawn.
        modeSeq += 1;
        const seq = modeSeq;
        whenVideoCanStart('#/settings', () => revealSettings(r, ticket, SETTINGS_FIRST_WAIT_MS, seq));
    } else if (mode === 'video') {
        settingsComing = null;
        goSettingsRoute(r);
        if (laid) layHead(true);
        showFrame('video');
    } else {
        // What « Général » changed (the account, the servers, the theme) reaches Kaona Video's database
        // first; its frame, hidden, loads again if it must (flushReloads), and comes once drawn.
        const seq = modeSeq;
        withTimeout(syncSharedState(), 1500, 'sync').catch(() => {}).then(() => revealSettings(r, ticket, appUp('video') ? SETTINGS_WAIT_MS : SETTINGS_FIRST_WAIT_MS, seq));
    }
    refreshChrome();
    warmVideoSettings();
    return settingsRubric;
}

// Réglages open on a computer: Kaona Video's frame is made behind, on its settings, so that « Vidéo » is there at once.
let warmTimer = 0;
function warmVideoSettings() {
    clearTimeout(warmTimer);
    if (frames.video || !sheetUp('music')) return;
    const gone = () => !settingsOrigin || !!frames.video;
    warmTimer = setTimeout(async () => {
        try {
            if (gone() || await accountHold.check()) return;
            await withTimeout(syncSharedState(), 1500, 'sync').catch(() => {});
            if (gone()) return;
            borrowedVideoPrevHash = droppedVideoHash || '#/';
            ensureFrame('video', '#/settings');
        } catch { /* it starts when asked */ }
    }, 350);
}

// ---------------------------------------------------------------- one sleep timer, and what one mode asks the other
//
// The rules are in shell-lib.js (createSleepClock, createCrossDesk). Here: where they are kept
// between two starts of the page, and when the page looks at the time again.

const readJson = (key) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
const writeJson = (key, value) => {
    try { if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch { /* full, or private mode */ }
};

const sleepClock = createSleepClock({ read: () => readJson(SLEEP_KEY), write: (v) => writeJson(SLEEP_KEY, v) });
const crossDesk = createCrossDesk({ read: () => readJson(CROSS_KEY), write: (v) => writeJson(CROSS_KEY, v) });

// A screen of the other mode, opened from this one (« En vidéo » on an artist's page, « La bande
// originale » on a film's): the mode changes and its frame goes to that route, as a link of its own
// would (its own history: « back » there stays there). `hash`: a route of that app, « #/… ».
function openIn(m, hash) {
    if (!MODES.includes(m) || typeof hash !== 'string' || !hash.startsWith('#/')) return false;
    if (accountHold.locked) return false;
    if (m === 'video' && !frames.video) {
        // Kaona Video not started yet: it starts on that screen, once its database is ready (setMode).
        settingsOrigin = null;
        borrowedMusicPrevHash = null;
        modeSeq += 1;
        whenVideoCanStart(hash, () => {
            showFrame('video');
            try { localStorage.setItem(MODE_KEY, mode); } catch { /* private mode */ }
            refreshChrome();
            for (const cb of [...modeListeners]) { try { cb(mode); } catch (e) { console.warn('[player] onMode', e); } }
        });
        return true;
    }
    try {
        const w = frameWindow(m);
        if (!w || !frameReady(m)) return false;
        if (w.location.hash !== hash) w.location.hash = hash;
    } catch { return false; }
    if (m !== mode) setMode(m); else onFrameRouteChange();
    return true;
}

// ---------------------------------------------------------------- native → page

function routeNativeNames() {
    for (const name of [...MUSIC_NAMES, ...VIDEO_NAMES, ...BOTH_NAMES]) {
        try {
            Object.defineProperty(window, name, {
                configurable: true,
                get: () => { try { const w = frameWindow(routeTarget(name, mode)); return w ? w[name] : undefined; } catch { return undefined; } },
                set: (v) => { try { const w = frameWindow(routeTarget(name, mode)); if (w) w[name] = v; } catch { /* no frame yet */ } },
            });
        } catch (e) { console.warn('[player] route', name, e); }
    }
}

function dispatchNativeTo(m, detail) {
    try {
        const w = frameWindow(m);
        if (!w || !frameReady(m)) return;
        w.dispatchEvent(new w.CustomEvent('kaona-native', { detail }));
    } catch { /* gone */ }
}

const heldNative = createHeldNative({ up: appUp, dispatch: dispatchNativeTo });
const sendOrHoldNative = heldNative.send;

function onNative(event) {
    const detail = event && event.detail;
    if (!detail || typeof detail !== 'object') return;
    if (detail.type === 'ready' || detail.type === 'tabbar-height') {
        for (const m of MODES) sendOrHoldNative(m, detail);
        return;
    }
    // A notification was touched, or the notifications' channel has just appeared (which Kaona Video
    // hears too, below): is there a screen to open?
    if (detail.type === 'notif-open' || detail.type === 'notif') askPendingNotification();
    if (detail.type === 'notif-open') return;
    if (detail.type === 'tab' && accountHold.locked) return;
    if (detail.type === 'tab') {
        const targetMode = detail.mode === 'video' ? 'video' : 'music';
        // Leaving unified Settings via the bottom UITabBar restores the originating mode seamlessly.
        if (settingsOrigin) {
            if (detail.id === 'settings' || (targetMode === 'video' && detail.id === 'sources')) {
                openSettings('general');
                return;
            }
            if (borrowedMusicPrevHash && targetMode === 'video') {
                const restoreHash = borrowedMusicPrevHash;
                borrowedMusicPrevHash = null;
                try {
                    const mw = frameWindow('music');
                    if (mw && isMusicSettings(mw.location.hash)) mw.location.hash = restoreHash;
                } catch { /* ignore */ }
            }
            settingsOrigin = null;
            if (targetMode === 'music') giveVideoBack(); else borrowedVideoPrevHash = null;
            if (mode !== targetMode) showFrame(targetMode);
            try { localStorage.setItem(MODE_KEY, targetMode); } catch { /* ignore */ }
        }
        sendOrHoldNative(targetMode, detail);
        refreshChrome();
        return;
    }
    sendOrHoldNative('video', detail);
}

const framePolls = { music: null, video: null };
function whenFrameUp(m) {
    if (framePolls[m]) return;
    let tries = 0;
    framePolls[m] = setInterval(() => {
        tries += 1;
        const up = appUp(m);
        if (!up && tries < 480) return;
        clearInterval(framePolls[m]);
        framePolls[m] = null;
        if (!up) return;
        if (m === 'music') wireMusicPlayerEngine();
        if (m === 'video') {
            // Kaona Video has started. Once it has had the time to open its own profile, a run looks
            // at whether it is still signed out (the Kaolu Account's rule 4, shell-lib.js).
            videoUpAt = Date.now();
            setTimeout(notifySync, VIDEO_SETTLE_MS + 1000);
        }
        heldNative.flush(m);
    }, 250);
}

function mirrorTabbarTo(m) {
    try {
        const w = frameWindow(m);
        if (!w || !frameReady(m) || !w.document.documentElement) return;
        const docEl = w.document.documentElement;
        const style = docEl.style;
        for (const prop of ['--native-tabbar-h', '--k-sa-top', '--k-sa-right', '--k-sa-bottom', '--k-sa-left']) {
            const value = root.style.getPropertyValue(prop);
            if (value) style.setProperty(prop, value);
            else style.removeProperty(prop);
        }
        docEl.classList.toggle('is-keyboard', root.classList.contains('is-keyboard'));
    } catch { /* not our page */ }
}

function mirrorTabbar() {
    for (const m of MODES) mirrorTabbarTo(m);
}

// ---------------------------------------------------------------- bug report modal

// What goes with the user's words: built by one function, shown in the form as it is and sent as it
// is shown (shell-lib.js bugReportDetails: no token, no server address, no journal). The checkbox
// leaves the screens out.
function bugEnvelope() {
    const ua = navigator.userAgent || '';
    const bugPlatform = /Android/i.test(ua) ? 'android' : /iPhone|iPad|iPod/i.test(ua) ? 'ios' : /Windows/i.test(ua) ? 'windows' : /Macintosh/i.test(ua) ? 'macos' : 'linux';
    return {
        app: 'kaona-player',
        version: (buildCache && buildCache.music && buildCache.music.version) || '0.1.0',
        platform: bugPlatform,
        locale: shellLang,
        diagnostics: bugReportDetails({
            mode,
            musicHash: frameHash('music'),
            videoHash: frameHash('video'),
            build: buildCache,
            userAgent: navigator.userAgent,
            includeScreens: !bugScreens || bugScreens.checked,
        }),
    };
}

function refreshBugPreview() {
    if (!bugPreview) return null;
    const envelope = bugEnvelope();
    bugPreview.textContent = JSON.stringify(envelope, null, 2);
    return envelope;
}

function openBugModal() {
    if (!bugModal || !bugReportUrl()) return;
    const statusEl = document.getElementById('player-bug-status');
    if (statusEl) {
        statusEl.textContent = '';
        statusEl.classList.remove('is-error');
    }
    refreshBugPreview();
    bugModal.hidden = false;
    const msgEl = document.getElementById('player-bug-message');
    if (msgEl) setTimeout(() => { try { msgEl.focus(); } catch { /* ignore */ } }, 40);
}

function closeBugModal() {
    if (!bugModal) return;
    bugModal.hidden = true;
}

async function submitBugReport(ev) {
    ev.preventDefault();
    const s = strings();
    const catEl = document.getElementById('player-bug-category');
    const msgEl = document.getElementById('player-bug-message');
    const ctEl = document.getElementById('player-bug-contact');
    const statusEl = document.getElementById('player-bug-status');
    const submitBtn = document.getElementById('player-bug-submit');
    const message = String((msgEl && msgEl.value) || '').trim();
    if (message.length < 8) {
        if (statusEl) {
            statusEl.textContent = s.bugTooShort;
            statusEl.classList.add('is-error');
        }
        return;
    }
    const category = String((catEl && catEl.value) || 'bug');
    const contact = String((ctEl && ctEl.value) || '').trim();
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = s.bugSending;
    }
    if (statusEl) {
        statusEl.textContent = '';
        statusEl.classList.remove('is-error');
    }
    // The request gives up after BUG_REPORT_TIMEOUT_MS: the form never stays on « Envoi… ».
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const giveUp = ctrl ? setTimeout(() => ctrl.abort(), BUG_REPORT_TIMEOUT_MS) : null;
    try {
        // The same lines as the form shows (written again at this very moment), then the user's words.
        const payload = {
            ...(refreshBugPreview() || bugEnvelope()),
            category,
            message: message.slice(0, 2000),
            contact: contact.slice(0, 160),
        };
        const res = await withTimeout(fetch(bugReportUrl(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            ...(ctrl ? { signal: ctrl.signal } : {}),
        }), BUG_REPORT_TIMEOUT_MS + 500, 'bug report');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        if (msgEl) msgEl.value = '';
        if (statusEl) {
            statusEl.textContent = s.bugSent;
            statusEl.classList.remove('is-error');
        }
        setTimeout(closeBugModal, 1100);
    } catch {
        if (statusEl) {
            statusEl.textContent = s.bugFailed;
            statusEl.classList.add('is-error');
        }
    } finally {
        if (giveUp) clearTimeout(giveUp);
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = s.bugSend;
        }
    }
}

// ---------------------------------------------------------------- self-test

const errText = (e) => (e && e.message ? e.message : typeof e === 'string' ? e : JSON.stringify(plain(e)));

async function step(fn, ms) {
    const t0 = performance.now();
    try {
        const value = await withTimeout(Promise.resolve().then(fn), ms, 'no answer');
        return { ok: true, ms: Math.round(performance.now() - t0), value: plain(value) };
    } catch (e) {
        return { ok: false, ms: Math.round(performance.now() - t0), error: errText(e) };
    }
}

function measureSafeArea(w) {
    try {
        const d = w.document;
        const el = d.createElement('div');
        for (const [k, v] of [['position', 'fixed'], ['top', '0'], ['left', '0'], ['width', '0'], ['height', '0'], ['visibility', 'hidden'], ['pointer-events', 'none']]) el.style.setProperty(k, v);
        for (const side of ['top', 'right', 'bottom', 'left']) el.style.setProperty('padding-' + side, 'env(safe-area-inset-' + side + ')');
        (d.body || d.documentElement).appendChild(el);
        const cs = w.getComputedStyle(el);
        const out = { top: parseFloat(cs.paddingTop) || 0, right: parseFloat(cs.paddingRight) || 0, bottom: parseFloat(cs.paddingBottom) || 0, left: parseFloat(cs.paddingLeft) || 0 };
        el.remove();
        return out;
    } catch (e) { return { error: errText(e) }; }
}

// What Tauri put on a frame, under the name the frame's app asks for: Tauri's own, or its
// alias where the build renamed it (frame-boot.js, Windows).
function frameBridge(w, name) {
    const boot = w.__kaonaFrameBoot;
    return w[boot && boot.alias ? tauriAlias(name) : name];
}

async function eventRoundTrip(w, internals, m) {
    const name = 'player-selftest-' + m;
    let heard = null;
    const seen = new Promise((resolve) => { heard = resolve; });
    const handler = internals.transformCallback((ev) => heard(ev));
    const eventId = await internals.invoke('plugin:event|listen', { event: name, target: { kind: 'Any' }, handler });
    try {
        await internals.invoke('plugin:event|emit', { event: name, payload: 'ping' });
        const ev = await withTimeout(seen, 3000, 'no event back');
        if (!ev || ev.payload !== 'ping') throw new Error('unexpected event: ' + JSON.stringify(plain(ev)));
        return { event: ev.event, payload: ev.payload, id: ev.id };
    } finally {
        try { frameBridge(w, '__TAURI_EVENT_PLUGIN_INTERNALS__').unregisterListener(name, eventId); } catch { /* no event plugin on the frame */ }
        Promise.resolve().then(() => internals.invoke('plugin:event|unlisten', { event: name, eventId })).catch(() => {});
    }
}

async function sqlRoundTrip(internals, m) {
    const db = await internals.invoke('plugin:sql|load', { db: DB[m] });
    const rows = await internals.invoke('plugin:sql|select', { db, query: 'SELECT 1 AS one', values: [] });
    if (!(Array.isArray(rows) && rows[0] && Number(rows[0].one) === 1)) throw new Error('unexpected rows: ' + JSON.stringify(plain(rows)));
    return { db, rows };
}

async function testFrame(m) {
    const w = frameWindow(m);
    if (!w || !frameReady(m)) return { loaded: false };
    const out = { loaded: true };
    try {
        out.href = String(w.location.href);
        out.app = appUp(m);
        out.hidden = m !== mode;
        out.frameBoot = plain(w.__kaonaFrameBoot);
        const internals = frameBridge(w, '__TAURI_INTERNALS__');
        // Windows: the frame keeps a bridge of its own beside the one its app uses.
        const own = Object.getOwnPropertyDescriptor(w, '__TAURI_INTERNALS__');
        out.ownBridge = own ? { configurable: !!own.configurable, writable: !!own.writable, used: own.value === internals } : null;
        out.hasInternals = !!internals;
        out.viaParent = !!(internals && window.__TAURI_INTERNALS__ && Object.getPrototypeOf(internals) === window.__TAURI_INTERNALS__);
        out.safeArea = measureSafeArea(w);
        out.viewport = { width: w.innerWidth, height: w.innerHeight };
        if (!internals) {
            out.invoke = out.event = out.sql = { ok: false, error: 'no __TAURI_INTERNALS__ in the frame' };
            return out;
        }
        out.invoke = await step(() => internals.invoke('platform_info'), 5000);
        out.event = await step(() => eventRoundTrip(w, internals, m), 9000);
        out.sql = await step(() => sqlRoundTrip(internals, m), 8000);
    } catch (e) {
        out.error = errText(e);
    }
    return out;
}

async function selfTest() {
    const out = { at: new Date().toISOString(), mode, locale: shellLang, shell: {}, frames: {} };
    try {
        out.shell = {
            tauri: '__TAURI_INTERNALS__' in window,
            userAgent: navigator.userAgent,
            language: navigator.language,
            safeArea: measureSafeArea(window),
            viewport: { width: window.innerWidth, height: window.innerHeight },
        };
        try { out.shell.build = plain(await withTimeout(fetch('/player-build.json').then((r) => (r.ok ? r.json() : null)), 3000)); } catch { out.shell.build = null; }
        for (const m of MODES) out.frames[m] = await testFrame(m);
    } catch (e) {
        out.error = errText(e);
    }
    return out;
}

function showSelfTest(result) {
    let box = document.getElementById('player-selftest');
    if (!box) {
        box = document.createElement('div');
        box.id = 'player-selftest';
        box.className = 'p-selftest';
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'p-selftest__close';
        close.textContent = '×';
        close.setAttribute('aria-label', 'Fermer');
        close.addEventListener('click', () => box.remove());
        const text = document.createElement('pre');
        text.className = 'p-selftest__text';
        box.append(close, text);
        document.body.append(box);
    }
    box.querySelector('.p-selftest__text').textContent = JSON.stringify(result, null, 2);
}

const waitFor = (test, ms) => new Promise((resolve) => {
    const t0 = performance.now();
    const tick = () => {
        if (test()) return resolve(Math.round(performance.now() - t0));
        if (performance.now() - t0 >= ms) return resolve('timeout');
        setTimeout(tick, 100);
    };
    tick();
});

async function runSelfTest() {
    ensureFrame('video');
    const waited = {};
    await Promise.all(MODES.map(async (m) => { waited[m] = await waitFor(() => appUp(m), 20000); }));
    const result = await selfTest();
    result.waited = waited;
    kaonaPlayer.lastSelfTest = result;
    showSelfTest(result);
    try {
        const w = frameWindow('music');
        const internals = w && frameBridge(w, '__TAURI_INTERNALS__');
        if (internals) {
            const sent = await step(() => internals.invoke('widget_update', { json: JSON.stringify({ type: 'log', text: 'player-selftest ' + JSON.stringify(result) }) }), 5000);
            result.journal = sent.ok ? 'sent' : sent.error;
            showSelfTest(result);
        }
    } catch (e) { console.warn('[player] selftest journal', e); }
    return result;
}

// ---------------------------------------------------------------- start

// « Bande originale » on a film's page (frame-boot.js): Music comes on screen on that film's soundtrack
// (Kaona Music, #/soundtrack: its library first, then Spotify and SoundCloud).
function openSoundtrack(film) {
    const title = String((film && film.title) || '').trim();
    if (!title) return;
    const year = Number(film && film.year) || 0;
    const hash = '#/soundtrack?title=' + encodeURIComponent(title) + (year ? '&year=' + year : '');
    setMode('music');
    try {
        const mw = frameWindow('music');
        if (mw && mw.location.hash !== hash) mw.location.hash = hash;
    } catch { /* Music not started: nothing to open */ }
}

const kaonaPlayer = {
    get mode() { return mode; },
    setMode,
    openSettings,
    leaveSettingsFor,
    // The Music bar folded its tabs to leave the pill its room (desk-layout.js): the pill looks for its place at once.
    placePill: refreshPill,
    openSoundtrack,
    // A film ended (this page's own watch of mpv; a frame may say so too): its soundtrack offered.
    offerSoundtrack,
    openBugModal,
    closeBugModal,
    strings,
    get language() { return shellLang; },
    setLanguage,
    syncSharedState,
    notifySync,
    setCovered,
    get buildInfo() { return buildCache; },
    frameStarted: onFrameStarted,
    takeMediaAction,
    // One sleep timer for both modes; what one mode asks the other; a screen of the other mode.
    sleep: {
        choices: SLEEP_CHOICES,
        state: () => sleepClock.state(),
        set: (what, from) => sleepClock.set(what, from),
        cancel: () => sleepClock.cancel(),
        ended: (m) => sleepClock.ended(m),
        join: (m, handlers) => sleepClock.join(m, handlers),
        target: () => sleepClock.target(),
    },
    cross: {
        provide: (m, handlers) => crossDesk.provide(m, handlers),
        has: (m, name) => crossDesk.has(m, name),
        ask: (m, name, arg, options) => crossDesk.ask(m, name, arg, options),
        forget: () => crossDesk.forget(),
    },
    account: { settled: onAccountSettled, clear: clearAccount, lock: lockAccount, open: () => { if (openAccount(false)) setMode('video'); } },
    openIn,
    frames: {
        get music() { return frameWindow('music'); },
        get video() { return frameWindow('video'); },
    },
    onMode(cb) {
        if (typeof cb !== 'function') return () => {};
        modeListeners.add(cb);
        return () => { modeListeners.delete(cb); };
    },
    selfTest,
    lastSelfTest: null,
};
// First of all: Kaona Music looks for it to leave out its own « Musique | Vidéo » (host-tauri.js).
window.kaonaPlayer = kaonaPlayer;

routeNativeNames();
window.addEventListener('kaona-native', onNative);
// Windows: rounded corners while the window is neither maximized nor full screen (round-window.js, shell.css).
setupRoundWindow();
// The one thread of the shell and both frames, watched: a freeze over 1.5 s goes in the iPhone's
// journal once it is over, with the mode and the screen on display (createStallWatch, shell-lib.js).
{
    const clock = typeof performance !== 'undefined' && typeof performance.now === 'function' ? () => performance.now() : () => Date.now();
    const stallWatch = createStallWatch({
        now: clock,
        hidden: () => document.visibilityState === 'hidden',
        report: (late) => {
            const line = stallLine(late, mode, frameHash(mode));
            console.warn('[player] ' + line);
            postNative({ type: 'log', text: line });
        },
    });
    setInterval(() => stallWatch.tick(), STALL_TICK_MS);
    for (const [target, type] of [[document, 'visibilitychange'], [window, 'pagehide'], [window, 'pageshow'], [document, 'freeze'], [document, 'resume']]) {
        target.addEventListener(type, () => stallWatch.sleep());
    }
}
// No browser menu (Imprimer, Enregistrer sous…) on a right click over the shell's own parts, the pill
// and the bug report (Lucas, 13 Nov.); a field keeps its own. The frames see to theirs (frame-boot.js).
if (FINE_POINTER) {
    window.addEventListener('contextmenu', (e) => {
        if (e.defaultPrevented) return;
        const el = e.target && e.target.closest ? e.target : null;
        if (el && el.closest('input, textarea, select')) return;
        e.preventDefault();
    });
}
new MutationObserver(mirrorTabbar).observe(root, { attributes: true, attributeFilter: ['style', 'class'] });

// A page that starts knows nothing of what the native side kept from the page before it (a film cut
// short by a reload: « yield » still on, landscape still allowed, the bar still hidden). Said again
// at each start: no film, the lock screen is the music's.
yieldMachine.boot();
// The sleep timer the page before this one left (its minutes not over yet). And the time looked at
// again each time the page wakes: behind a locked screen it sleeps, and its timers with it.
sleepClock.restore();
for (const [target, type] of [[document, 'visibilitychange'], [window, 'pageshow'], [window, 'focus']]) {
    target.addEventListener(type, () => { sleepClock.check(); });
}

try { for (const key of OLD_KEYS) localStorage.removeItem(key); } catch { /* private mode */ }
try {
    shellLang = startLocale({ setting: localStorage.getItem(SUITE_LOCALE_KEY), cached: localStorage.getItem(LANG_CACHE_KEY), system: navigator.language });
} catch {
    shellLang = shellLocale(typeof navigator !== 'undefined' ? navigator.language : '');
}
applyLocaleDom();

if (pill) {
    pill.addEventListener('click', (e) => {
        const seg = e.target && e.target.closest ? e.target.closest('.p-switch__seg') : null;
        if (seg && seg.dataset.mode !== mode) setMode(seg.dataset.mode);
        // The mode already on screen, clicked with the mouse: the keyboard goes back to its app all the same.
        else if (seg && e.detail > 0) focusShown();
    });
}
if (rubricsBox) {
    rubricsBox.addEventListener('click', (e) => {
        const seg = e.target && e.target.closest ? e.target.closest('.p-rubrics__seg') : null;
        if (seg && seg.dataset.rubric) openSettings(seg.dataset.rubric);
    });
}
if (bugBtn) bugBtn.addEventListener('click', openBugModal);
// No address to send reports to: the button is not offered.
if (bugBtn && !bugReportUrl()) bugBtn.hidden = true;
if (bugForm) bugForm.addEventListener('submit', submitBugReport);
if (bugScreens) bugScreens.addEventListener('change', refreshBugPreview);
for (const closeId of ['player-bug-cancel', 'player-bug-x', 'player-bug-backdrop']) {
    const el = document.getElementById(closeId);
    if (el) el.addEventListener('click', closeBugModal);
}
window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && bugModal && !bugModal.hidden) closeBugModal();
    // Space pressed while nothing of the shell has the keyboard: it is for the app on screen (play, pause).
    if (e.key === ' ' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && (!e.target || e.target === document.body) && !(bugModal && !bugModal.hidden)) {
        const w = frameReady(mode) ? frameWindow(mode) : null;
        if (!w) return;
        e.preventDefault();
        focusShown();
        try { w.document.body.dispatchEvent(new w.KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })); } catch { /* not up yet */ }
    }
});

for (const m of MODES) wireFrame(m);
syncSharedState({ boot: true }).catch(() => {});

let storedMode = null;
let storedTest = null;
try { storedMode = localStorage.getItem(MODE_KEY); storedTest = localStorage.getItem(SELFTEST_KEY); } catch { /* private mode */ }
setMode(normalMode(storedMode));
// Started by a touch on a notification: the screen it asks for, over the mode just restored.
askPendingNotification();
// The build (the two commits, the date): for the self-test and for « Signaler un bug ».
const buildRead = withTimeout(fetch('/player-build.json').then((r) => (r.ok ? r.json() : null)), 5000)
    .then((build) => { buildCache = plain(build); return build; });
if (wantsSelfTest(location.search, storedTest)) {
    buildRead.catch(() => {});
    runSelfTest().catch((e) => console.warn('[player] selftest', e));
}
// A test build says so in /player-build.json (build-player.mjs --selftest).
else {
    buildRead
        .then((build) => (buildWantsSelfTest(build) ? runSelfTest() : null))
        .catch((e) => console.warn('[player] selftest', e));
}

// The phone in the background (Lucas, 24 Nov.: « l'application crashe et redémarre », the page started again
// after a while in the background, iOS letting go of a web page that weighs too much): Kaona Video, opened once
// and kept beside Music, is let go when the app leaves the screen in Music with no film playing. It loads again,
// on the screen it was on, when Vidéo is chosen. iOS may stop the page's timers in the background: at once.
function dropVideoFrame() {
    const el = frames.video;
    if (!el || FINE_POINTER || mode === 'video' || videoPlaying()) return;
    try { const w = frameWindow('video'); if (w && w.document && w.document.pictureInPictureElement) return; } catch { /* another origin */ }
    droppedVideoHash = frameHash('video');
    try { el.src = 'about:blank'; } catch { /* gone */ }
    el.remove();
    frames.video = null;
    frameCovered.video = false;
    try { const mw = frameWindow('music'); if (mw && mw.kaona && typeof mw.kaona.log === 'function') mw.kaona.log(`arrière-plan : Kaona Video déchargée pour alléger l'app (écran ${droppedVideoHash || 'accueil'})`); } catch { /* no journal */ }
}
// Turned off (26 Nov.): a frame taken away with requests under way made wry answer a stopped request, and the app
// stopped (src-tauri/.cargo/config.toml). Kept for when that is safe.
// document.addEventListener('visibilitychange', () => { if (document.hidden) dropVideoFrame(); });
