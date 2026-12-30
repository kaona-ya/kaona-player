// The Tauri platform: SQLite through tauri-plugin-sql, folder picking through
// the dialog plugin, scanning through the Rust command, and file URLs through
// the asset protocol. Everything native the app does lives in this file and in
// src-tauri/.

import { invoke, convertFileSrc } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { openUrl } from '@tauri-apps/plugin-opener';
import Database from '@tauri-apps/plugin-sql';
import { createSqlDb } from '../db/sql-db.js';
import { t } from '../app/i18n.js';
import { iosAppSwitch } from './ios-app-switch.js';
import { createSpotifyRemote, spotifyRemoteWanted } from './spotify-remote.js';
import { secureSessionStore, SESSION_SECRET } from '../../player/shell-lib.js';
import { withServerSecrets, serverSecretOf, readAgainOnScreen } from '../../player/server-secrets.js';
import { releasingFetch } from '../../player/native-fetch.js';
import { ownHostFetch } from '../../player/own-host.js';
import { addressMoved } from '../sources/answering.js';
import { MINI_STATE, MINI_CMD } from '../mini-events.js';
import { PLAYER_NAME } from '../config/brand.js';

// Where the built app sits: at the root (Kaona Music), or under /music/ in
// Kaolu Player's shell. A window opened by name (the mini-player) is asked
// for from the root.
const APP_BASE = ((import.meta.env && import.meta.env.BASE_URL) || '/').replace(/^\/+/, '');

// The Kaolu Account token in the system's keychain (secret_store.rs): one entry, the
// session's. `available`: what the Rust side answers.
// `call`: how it is reached (openDb).
export async function keychainSecret(name = SESSION_SECRET, call = invoke) {
    let available = false;
    try { available = (await invoke('secret_available')) === true; } catch { available = false; }
    return {
        available,
        get: () => call('secret_get', { name }),
        set: (value) => invoke('secret_set', { name, value }),
        del: () => invoke('secret_delete', { name }),
    };
}

// Kaona Music's settings, `kaona:session` through the keychain (shell-lib.js secureSessionStore).
function withSecureSession(db, secret) {
    const KEY = 'kaona:session';
    const plain = db.settings;
    const session = secureSessionStore({
        row: { get: () => plain.get(KEY, null), set: (v) => plain.set(KEY, v) },
        secret,
        warn: (m) => console.warn(m),
    });
    db.settings = {
        ...plain,
        async get(key, fallback = null) {
            if (key !== KEY) return plain.get(key, fallback);
            try {
                const v = await session.get();
                return v == null ? fallback : v;
            } catch (e) {
                // The keychain did not answer: signed out for this run, the row left as it is.
                console.warn('[kaona] trousseau illisible :', (e && e.message) || e);
                return fallback;
            }
        },
        async set(key, value) {
            if (key !== KEY) return plain.set(key, value);
            return session.set(value);
        },
    };
    return db;
}

// Which build this is. A slow start (a busy phone) can refuse the first call:
// asked again, then the browser's own word, never « a desktop » by mistake
// (a phone taken for one plays without its native engine nor lock screen).
async function platformInfo() {
    for (let i = 0; i < 6; i++) {
        try { return await invoke('platform_info'); } catch (e) {
            console.warn('[platform] platform_info', i + 1, e && e.message ? e.message : e);
            await new Promise((r) => setTimeout(r, 150 * (i + 1)));
        }
    }
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
    if (/Android/i.test(ua)) return { mobile: true, os: 'android' };
    if (/iPhone|iPad|iPod/i.test(ua)) return { mobile: true, os: 'ios' };
    return { mobile: false, os: 'unknown' };
}

// Réglages › Bit-perfect (bit-perfect-view.js) and the engine's output.
const BIT_PERFECT_KEY = 'kaona:bit-perfect';
const BIT_PERFECT_DEVICE_KEY = 'kaona:bit-perfect-device';
const readDevice = () => { try { return localStorage.getItem(BIT_PERFECT_DEVICE_KEY) || ''; } catch { return ''; } };
// The Google Play build of the Android app (MainActivity's KaonaTv.store(), from -PkaonaPlay=true): Play updates
// it, so it has no updater of its own. The bridge is in every frame of the page (Kaolu Player's shell too).
export const playStore = (w = typeof window !== 'undefined' ? window : null) => {
    try { return !!(w && w.KaonaTv && typeof w.KaonaTv.store === 'function' && w.KaonaTv.store() === 'play'); } catch { return false; }
};

// The iPhone's music folders (KaonaFolders, KaonaAudio.swift): a command of the
// native engine's channel, answered through window.__kaonaFolders({ id, … }).
// No answer within `ms` (0: wait, a picker is on screen) is null.
function folderChannel() {
    const waiting = new Map();
    let seq = 0;
    window.__kaonaFolders = (m) => {
        const done = m && waiting.get(m.id);
        if (done) { waiting.delete(m.id); done(m); }
    };
    return (cmd, args = {}, ms = 0) => new Promise((resolve) => {
        const id = `${Date.now().toString(36)}-${++seq}`;
        waiting.set(id, resolve);
        invoke('native_audio', { cmd, args: { ...args, id } }).catch(() => { if (waiting.delete(id)) resolve(null); });
        if (ms) setTimeout(() => { if (waiting.delete(id)) resolve(null); }, ms);
    });
}
// A file the system's picker gives: a path, or a file:// address (the iPhone).
const pickedPath = (u) => {
    const s = String((u && u.path) || u || '');
    if (!/^file:/i.test(s)) return s;
    try { return decodeURIComponent(new URL(s).pathname); } catch { return ''; }
};
// What the scan lists (scan.rs AUDIO_EXT) and, of it, what the iPhone's player does not read.
// The iPhone itself says so with its folders (KaonaFolders `unread`, from AVFoundation's own
// list: Ogg and Opus are read by recent versions of iOS, not by older ones); until it has
// answered, the older versions' list stands.
const SCAN_AUDIO = ['mp3', 'flac', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'aiff', 'aif', 'alac', 'wma', 'ape'];
let iosUnread = ['ogg', 'opus', 'alac', 'wma', 'ape'];
const extOf = (path) => { const m = /\.([a-z0-9]+)$/i.exec(String(path || '')); return m ? m[1].toLowerCase() : ''; };
const sameVar = (p) => String(p || '').replace(/^\/private(?=\/var\/)/, '').replace(/\/+$/, '');

export async function createTauriPlatform() {
    // Rust says which build this is: on the phone there is no folder dialog,
    // no watcher and no save dialog; servers, the catalogue and the account
    // work the same.
    const info = await platformInfo();
    // Kaolu Player (branch kaona-player, player/shell.js): this page is one of
    // the two frames of one app, whose shell has its own « Musique | Vidéo ».
    // No button here to open a separate Kaona Video.
    const inPlayer = (() => { try { return window.parent !== window && !!window.parent.kaonaPlayer; } catch { return false; } })();
    // The desktop's own engine (engine/: WASAPI exclusive, CoreAudio hog mode on a Mac, the file's
    // format to the card): the player's sound goes there when Réglages ›
    // Bit-perfect is on (kaona:bit-perfect = 'on', read at start: the player's
    // element is made once). Its words come back as 'native-audio' events.
    const nativeEngine = !!info.native_engine;
    const bitPerfect = nativeEngine && (info.os === 'windows' || info.os === 'macos') && (() => { try { return localStorage.getItem(BIT_PERFECT_KEY) === 'on'; } catch { return false; } })();
    if (bitPerfect) {
        listen('native-audio', (e) => { if (window.__kaonaAudio) window.__kaonaAudio(e.payload); }).catch(() => {});
        // The output chosen last time: the engine only keeps it while it runs.
        const device = readDevice();
        if (device) invoke('native_audio', { cmd: 'setDevice', args: { id: device } }).catch(() => {});
    }
    const iosFolders = info.os === 'ios' ? folderChannel() : null;
    const iosDocs = async () => { const p = await import('@tauri-apps/api/path'); return p.documentDir(); };
    return {
        kind: 'tauri',
        mobile: !!info.mobile,
        os: info.os || 'unknown',
        // The iPhone's Spotify app by the SDK's App Remote (spotify-remote.js, SpotifyBridge.swift), when turned on.
        spotifyRemote: info.os === 'ios' && info.mobile && spotifyRemoteWanted()
            ? createSpotifyRemote({ send: (m) => invoke('widget_update', { json: JSON.stringify(m) }) }) : null,
        desktop: !info.mobile,
        // What the app calls this device: « ce MacBook » on a Mac (Rust tells
        // a laptop from a desktop Mac), « cet ordinateur » elsewhere.
        // « ce MacBook », in the interface's language when it is read.
        get thisDevice() { return info.device ? t('hostTauri.thisNamed', { device: info.device }) : t(info.mobile ? 'hostTauri.thisPhone' : 'hostTauri.thisComputer'); },
        deviceKind: info.device || '',
        simulator: !!info.simulator,
        // Updates outside any store: the desktop (updater) and Android (APK);
        // the iPhone updates from the App Store side, and so does the Google Play
        // build on Android (playStore(): MainActivity's KaonaTv.store()).
        // The Microsoft Store package (packaging.rs): the Store updates it, Réglages says so.
        distribution: info.distribution === 'msix' ? 'msix' : 'direct',
        get canUpdate() { return info.distribution !== 'msix' && (!info.mobile || (info.os === 'android' && !playStore())); },
        // Android: the player's sound comes from the phone (native-audio.js,
        // android.rs native_audio): it plays with the phone locked.
        // The iPhone too (KaonaAudio.swift), unless turned off in Réglages
        // (kaona:native-audio = 'off', read at start).
        // Windows too, in bit-perfect (above).
        nativeAudio: info.os === 'android' || (info.os === 'ios' && (() => { try { return localStorage.getItem('kaona:native-audio') !== 'off'; } catch { return true; } })()) || bitPerfect,
        audioCommand: (cmd, args) => { invoke('native_audio', { cmd, args: args || null }).catch(() => {}); },
        // This build has Windows' engine (Réglages shows the choice), and it plays now.
        nativeEngine,
        bitPerfect,
        // The engine's outputs (WASAPI render devices, [{ id, name, default }]):
        // asked with `devices`, they come back as a 'native-audio-devices'
        // event; no answer in 3 s is an empty list.
        engineDevices: nativeEngine ? () => new Promise((resolve) => {
            let done = false;
            let off = null;
            const end = (list) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                if (off) off();
                resolve(Array.isArray(list) ? list : []);
            };
            const timer = setTimeout(() => end([]), 3000);
            listen('native-audio-devices', (e) => end(e.payload))
                .then((un) => { off = un; if (done) { un(); return null; } return invoke('native_audio', { cmd: 'devices', args: null }); })
                .catch(() => end([]));
        }) : undefined,
        // '' is the system's default output. Kept here for the next start.
        engineDevice: nativeEngine ? readDevice : undefined,
        setEngineDevice: nativeEngine ? (id) => {
            const v = String(id || '');
            try { if (v) localStorage.setItem(BIT_PERFECT_DEVICE_KEY, v); else localStorage.removeItem(BIT_PERFECT_DEVICE_KEY); } catch { /* private */ }
            return invoke('native_audio', { cmd: 'setDevice', args: { id: v } }).catch(() => {});
        } : undefined,
        // The Mac's outputs (mac_output.rs, CoreAudio): its WebKit view can
        // neither list nor pick one, so choosing one changes the Mac's output.
        // Linux's (linux_output.rs, PipeWire): Kaona's sound alone moves, as
        // on Windows; choosing the default output follows the system's.
        systemOutputs: info.os === 'macos' ? {
            list: () => invoke('mac_audio_outputs'),
            set: (id) => invoke('mac_set_audio_output', { id }),
            onChange: (cb) => listen('audio-outputs:changed', () => cb()),
        } : info.linux_outputs ? {
            list: () => invoke('linux_audio_outputs'),
            set: (id) => invoke('linux_set_audio_output', { id }),
            onChange: (cb) => listen('audio-outputs:changed', () => cb()),
        } : undefined,
        // Kaona's language in System Settings › Langue et région (macos.rs, mac-locale.js).
        appLanguage: info.os === 'macos' ? {
            read: () => invoke('mac_app_language'),
            write: (lang) => invoke('mac_set_app_language', { lang }),
        } : undefined,
        // The system's audio output picker (mobile.js, beside the volume).
        showAudioOutputs: info.os === 'android' ? () => invoke('native_audio', { cmd: 'outputs', args: null }).catch(() => {}) : undefined,
        // The phones: downloads they make by themselves, app closed, on Wi-Fi
        // (offline-keep.js; KaonaDownloads.kt on Android, KaonaAudio.swift's
        // background session on the iPhone, told where offline.rs puts files).
        backgroundDownloads: info.os === 'android' || info.os === 'ios' ? {
            // The iPhone hands over even while the page downloads: iOS stops the page in the background.
            always: info.os === 'ios',
            schedule: async (items, { wifiOnly = true } = {}) => {
                let dir;
                if (info.os === 'ios') { try { const p = await import('@tauri-apps/api/path'); dir = await p.join(await p.appDataDir(), 'offline'); } catch { return; } }
                invoke('native_audio', { cmd: 'downloads', args: { items, wifiOnly, ...(dir ? { dir } : {}) } }).catch(() => {});
            },
            collect: () => new Promise((resolve) => {
                const done = (list) => { window.__kaonaDownloaded = null; resolve(Array.isArray(list) ? list : []); };
                window.__kaonaDownloaded = done;
                invoke('native_audio', { cmd: 'downloads-collect', args: null }).catch(() => done([]));
                setTimeout(() => { if (window.__kaonaDownloaded === done) done([]); }, 5000);
            }),
            ack: (ids) => { invoke('native_audio', { cmd: 'downloads-ack', args: { ids } }).catch(() => {}); },
        } : null,
        // Android and iPhone: whether the network is metered (mobile data), now
        // and at each change, as the system sees it through a VPN (stream-quality.js).
        onNetwork: info.os === 'android' || info.os === 'ios' ? (cb) => {
            window.__kaonaNet = (metered) => cb({ metered: !!metered });
            invoke('native_audio', { cmd: 'network', args: null }).catch(() => {});
        } : undefined,
        // Android: the phone's storage, once its permission is given (pickFolders).
        // The iPhone: its own Documents folder, seen in the Files app (project.yml UIFileSharingEnabled).
        canScanFolders: !info.mobile || info.os === 'android' || info.os === 'ios',
        // No folder watching on a phone: what changed is read again at each start.
        rescanAtStart: !!info.mobile,
        // Music servers are reached from Rust, so they need no CORS headers
        // and the webview's origin never shows up in their logs.
        // An answer nobody reads is given back, with its connection (player/native-fetch.js); redirections keep to
        // the host asked for (player/own-host.js).
        fetchImpl: releasingFetch(ownHostFetch(tauriFetch, { say: addressMoved })),
        // A live radio's own title, read from its stream (radio_icy.rs, live-now.js): '' when it sends none.
        radioIcy: (url) => invoke('radio_icy', { url }).then((s) => String(s || '')).catch(() => ''),

        async openDb() {
            const raw = await Database.load('sqlite:kaona.db');
            const conn = {
                execute: (sql, params = []) => raw.execute(sql, params),
                select: (sql, params = []) => raw.select(sql, params),
            };
            const call = info.os === 'ios' ? readAgainOnScreen(invoke, {
                again: () => location.reload(),
                busy: () => { const p = window.kaona && window.kaona.player; return !!(p && p._audio && p._audio.paused === false); },
            }) : invoke;
            const session = await keychainSecret(SESSION_SECRET, call);
            const secret = serverSecretOf({ call, side: 'music', available: () => session.available });
            const db = withServerSecrets(createSqlDb(conn), { ...conn, secret, warn: (m) => console.warn(m) });
            return withSecureSession(db, session);
        },

        async pickFolders() {
            // Android: no folder picker, the whole storage of the phone (scan.rs
            // leaves out Android/ and hidden folders), once Android allows it.
            if (info.os === 'android') {
                const r = await invoke('media_access');
                if (!r || !r.granted) throw new Error(t('hostTauri.folders.androidDenied'));
                return r.root ? [r.root] : [];
            }
            // iPhone: the app's Documents folder, where Files (and the Finder) put audio files,
            // and a folder chosen in Files (KaonaFolders keeps its bookmark; cancelled: the first alone).
            if (info.os === 'ios') {
                const docs = await iosDocs();
                const r = await iosFolders('folders-pick', {});
                if (r && r.error) throw new Error(t('localMusic.pickFailed'));
                if (!r || !r.picked || !r.picked.path) return [docs];
                // Inside the app's own folder, or around another chosen one: the same files twice.
                const inDocs = sameVar(r.picked.path) === sameVar(docs) || sameVar(r.picked.path).startsWith(sameVar(docs) + '/');
                if (inDocs || r.nested) {
                    if (!r.existing) await iosFolders('folders-remove', { key: r.picked.key }, 4000);
                    if (inDocs && sameVar(r.picked.path) === sameVar(docs)) return [docs];
                    throw new Error(t('localMusic.nested'));
                }
                return [docs, r.picked.path];
            }
            if (info.mobile) throw new Error(t('hostTauri.folders.mobile'));
            const picked = await open({ directory: true, multiple: true, title: t('hostTauri.folders.pickerTitle') });
            if (!picked) return [];
            return Array.isArray(picked) ? picked : [picked];
        },

        // « Ouvrir un fichier » (the sidebar, Ctrl+O): audio files of the computer,
        // played as if dropped on the window (drop.js).
        async pickFiles() {
            // iPhone: one file of the Files app, copied by the system's picker into the app's
            // temporary folder (it stays readable, with no access to keep).
            if (info.os === 'ios') {
                const picked = await open({ multiple: false, directory: false, filters: [{ name: 'Audio', extensions: SCAN_AUDIO.filter((e) => !iosUnread.includes(e)) }] });
                return (!picked ? [] : Array.isArray(picked) ? picked : [picked]).map(pickedPath).filter(Boolean);
            }
            if (info.mobile) return [];
            const picked = await open({ multiple: true, directory: false, title: t('hostTauri.files.pickerTitle'),
                filters: [{ name: 'Audio', extensions: ['mp3', 'flac', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'aif', 'aiff', 'alac', 'wma', 'ape'] }] });
            if (!picked) return [];
            return Array.isArray(picked) ? picked : [picked];
        },

        // The iPhone's music folders: the app's own and those chosen in Files, where iOS gives
        // them today (their bookmarks are resolved at launch and their access kept for the
        // session, KaonaFolders). `folders` null: iOS has not answered. local-ids.js, library.js.
        ...(info.os === 'ios' ? {
            localRoots: async () => {
                const docs = await iosDocs();
                const r = await iosFolders('folders', {}, 8000);
                if (r && Array.isArray(r.unread)) iosUnread = r.unread.map((e) => String(e).toLowerCase());
                return { docs, folders: r && Array.isArray(r.folders) ? r.folders : null };
            },
            forgetRoot: async (key) => { await iosFolders('folders-remove', { key }, 4000); },
            // « Choisir à nouveau »: the folder picked takes the key (and so the songs' ids) of the lost one.
            relinkRoot: async (key) => {
                const r = await iosFolders('folders-pick', { key });
                if (r && r.error) throw new Error(t('localMusic.pickFailed'));
                return r && r.picked ? r.picked : null;
            },
            cannotPlayFile: (path) => iosUnread.includes(extOf(path)),
            // A file opened from Files (opened-files.js): its tags, and its copy into the app's folder.
            readAudioFile: (path) => invoke('read_audio_file', { path }),
            importAudioFile: (path) => invoke('import_audio_file', { path }),
        } : {}),

        // Rust walks the folders, reads the tags and writes the covers to the
        // app cache; progress arrives as 'scan:progress' events. With `known`
        // (path, modifiedMs, fileSize), unchanged files come back in
        // `unchanged` instead of being read again.
        async scanFolders(folders, onProgress, known) {
            let unlisten = null;
            if (onProgress) unlisten = await listen('scan:progress', (e) => onProgress(e.payload));
            try {
                return await invoke('scan_folders', { folders, known: known || null });
            } finally {
                if (unlisten) unlisten();
            }
        },

        // Folder watching: Rust watches the roots and reports, debounced, which
        // of them changed; the library rescans those.
        async watchFolders(folders) {
            if (info.mobile) return [];
            return invoke('watch_folders', { folders });
        },
        // Files and folders dropped on the window (Tauri's native drop: it
        // gives their paths, which a page's own drop does not).
        async onFileDrop({ enter = () => {}, leave = () => {}, drop = () => {} } = {}) {
            if (info.mobile) return () => {};
            const offs = await Promise.all([
                listen('tauri://drag-enter', (e) => enter((e.payload && e.payload.paths) || [])),
                listen('tauri://drag-leave', () => leave()),
                listen('tauri://drag-drop', (e) => { leave(); drop((e.payload && e.payload.paths) || []); }),
            ]);
            return () => offs.forEach((off) => off());
        },
        async onFoldersChanged(cb) {
            return listen('folders:changed', (e) => cb((e.payload && e.payload.folders) || []));
        },

        // Linux: GStreamer cannot read asset:, so files (and the relay) come
        // from the app's own server on 127.0.0.1 (local_media.rs).
        mediaBase: info.media_base || '',
        // Windows and the iPhone: a live radio comes through a local relay (live_relay.rs): heard by the
        // equalizer (Windows), its stream titles filtered (both).
        liveBase: info.live_base || '',
        fileUrl(path) {
            if (!path) return '';
            return info.media_base ? `${info.media_base}/f/${encodeURIComponent(path)}` : convertFileSrc(path);
        },

        // The Spotify app of this computer (spotify-engine.js, when Spotify has no device here).
        async openSpotifyApp() { return openUrl('spotify:'); },

        // The system browser: SoundCloud's authorization page, a track's page.
        async openExternal(url) {
            if (!/^https?:\/\//i.test(String(url || ''))) throw new Error(t('hostTauri.openExternal.refused', { url }));
            return openUrl(url);
        },

        async coversDir() {
            return invoke('covers_dir');
        },

        // Saves a text file where the user chooses; the dialog runs in Rust.
        // Offline listening (src-tauri/src/offline.rs): Rust downloads, names
        // and deletes the files, never outside the app's offline folder.
        canDownload: true,
        // The iPhone moves the app's folder when the app is installed again:
        // the downloads are found where they are now (library.loadOffline).
        offlineDir: info.os === 'ios' ? async () => { const p = await import('@tauri-apps/api/path'); return p.join(await p.appDataDir(), 'offline'); } : undefined,
        downloadFile: (url, name, ext) => invoke('offline_download', { url, name, ext }),
        removeFiles: (paths) => invoke('offline_remove', { paths }),
        offlineUsage: () => invoke('offline_usage'),

        async saveTextFile(suggestedName, contents) {
            return invoke('save_text_file', { suggestedName, contents });
        },

        // Desktop: media keys and the tray menu arrive as
        // actions ("toggle", "prev", "next", "stop", "mini"); the tooltip of
        // the tray icon names what plays; the close button may hide the window.
        // The mini-player: a small always-on-top window (mini.html) that
        // shows the state the main window sends and sends commands back.
        async openMini() {
            if (info.mobile) return false;
            const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
            const existing = await WebviewWindow.getByLabel('mini');
            if (existing) { await existing.show(); await existing.setFocus(); return true; }
            const w = new WebviewWindow('mini', {
                url: `${APP_BASE}mini.html`, title: PLAYER_NAME, width: 420, height: 92,
                resizable: true, decorations: false, alwaysOnTop: true, skipTaskbar: false, transparent: false, theme: 'Dark', backgroundColor: '#0c0b12',
            });
            await new Promise((res, rej) => { w.once('tauri://created', res); w.once('tauri://error', (e) => rej(new Error(String(e.payload || 'mini')))); });
            // The Mac: over full-screen apps too (macos.rs).
            if (info.os === 'macos') invoke('mac_mini_everywhere').catch(() => {});
            return true;
        },
        async sendMini(state) {
            if (info.mobile) return;
            const { emitTo } = await import('@tauri-apps/api/event');
            return emitTo('mini', MINI_STATE, state).catch(() => {});
        },
        // A kaona:// link that opened Kaona or reached it (open_url.rs,
        // desktop): each handed over once, those from before the page included.
        async onOpenUrl(cb) {
            if (info.mobile) return () => {};
            const take = async () => { for (const u of await invoke('open_urls_take').catch(() => [])) cb(u); };
            const un = await listen('open-url', () => { take(); });
            take();
            return un;
        },
        // A call on a computer (call_watch.rs: Windows, the Mac, Linux): { active, app } at each change;
        // nothing elsewhere (a phone pauses for a call by itself).
        async onCallState(cb) {
            if (info.mobile || !['windows', 'macos', 'linux'].includes(info.os)) return () => {};
            return listen('call:state', (e) => cb(e.payload || {}));
        },
        async onMiniCommand(cb) {
            if (info.mobile) return () => {};
            return listen(MINI_CMD, (e) => cb(e.payload || {}));
        },
        // MyDiscover laid over the content area (embed.rs): Windows, macOS, Linux.
        // embedShow says whether it made the page; embedSelect opens a pick
        // of Digging in it (its #fragment, Kaona's playlists with it when
        // `lists`), false while the page is elsewhere. onDiggingOpen: a Kaona
        // tile clicked in the page ({ kind: 'kaona'|'kaona-liked', id }).
        ...(info.mobile || !['windows', 'macos', 'linux'].includes(info.os) ? {} : {
            embedShow: ({ url, x, y, width, height }) => invoke('embed_show', { url, x, y, width, height }),
            embedSelect: ({ kind, id = '', lists = '', n }) => invoke('embed_select', { kind, id, lists: lists || null, n }),
            onDiggingOpen: (cb) => listen('digging:open', (e) => cb(e.payload || {})),
            embedBounds: ({ x, y, width, height }) => invoke('embed_bounds', { x, y, width, height }),
            embedHide: () => invoke('embed_hide'),
        }),
        // The taskbar button's menu (Windows, jumplist.rs) and the Dock icon's (macOS, macos.rs):
        // the pinned playlists, the recent plays, their words.
        async setJumpList(pins, recent = [], labels = null) {
            if (info.mobile || (info.os !== 'windows' && info.os !== 'macos')) return;
            return invoke('jumplist_set', { pins, recent, labels });
        },
        async setFullscreen(on) {
            if (info.mobile) return;
            const { getCurrentWindow } = await import('@tauri-apps/api/window');
            return getCurrentWindow().setFullscreen(!!on);
        },
        async showMain() {
            const { getCurrentWindow } = await import('@tauri-apps/api/window');
            const w = getCurrentWindow();
            await w.show(); await w.unminimize(); await w.setFocus();
        },
        async onMediaAction(cb) {
            if (info.mobile) return () => {};
            // Inside Kaolu Player (player/shell.js): a film on screen takes the keys first.
            const take = (action, from) => {
                try {
                    const shell = window.parent !== window ? window.parent.kaonaPlayer : null;
                    if (shell && typeof shell.takeMediaAction === 'function' && shell.takeMediaAction(action)) return;
                } catch { /* not the player's page */ }
                cb(action, from);
            };
            const offs = await Promise.all([
                listen('media:action', (e) => take(String(e.payload || ''), 'keys')),
                listen('tray:action', (e) => take(String(e.payload || ''), 'tray')),
            ]);
            return () => offs.forEach((off) => off());
        },
        async setTrayTooltip(text) {
            if (info.mobile) return;
            return invoke('tray_set_tooltip', { text: String(text || '') });
        },
        // The tray menu's entries in the interface's language (tray.rs).
        async setTrayLabels(labels) {
            if (info.mobile) return;
            return invoke('tray_set_labels', { labels });
        },
        // The taskbar preview's play/pause button (taskbar.rs, Windows).
        async setTaskbarPlaying(playing) {
            if (info.mobile) return;
            return invoke('taskbar_set_playing', { playing: !!playing });
        },
        // The song's progress under the taskbar button (taskbar.rs, Windows):
        // done from 0 to 1, below 0 for nothing.
        async setTaskbarProgress(done, playing) {
            if (info.mobile || info.os !== 'windows') return;
            return invoke('taskbar_set_progress', { done: Number(done), playing: !!playing });
        },
        // « Musique | Vidéo » (app_switch.rs, app-switch.js): Kaona Video as the
        // other mode of one app, an essay on Windows. Absent elsewhere.
        ...(!inPlayer && info.os === 'windows' && !info.mobile ? {
            appSwitch: {
                available: () => invoke('app_switch_available'),
                go: () => invoke('app_switch_go'),
                playing: () => invoke('app_switch_playing'),
                // "done": this window gave way; "failed": Kaona Video never showed.
                onResult: (cb) => listen('app-switch', (e) => cb(String(e.payload || ''))),
            },
        } : {}),
        // iPhone (PONT-MUSIQUE-VIDEO.md §7): only the button and the link. iOS
        // pauses the other app's sound itself, so neither playing nor onResult.
        // WidgetBridge.swift answers through window.__kaonaVideoThere.
        ...(inPlayer ? {} : info.os === 'ios' ? { appSwitch: iosAppSwitch((msg) => invoke('widget_update', { json: JSON.stringify(msg) })) } : {}),
        // The system's notification (tauri-plugin-notification, desktop only:
        // WebView2 answers « denied » to the web's Notification). Always
        // silent. True when shown, false otherwise (the caller then says it
        // in the app).
        ...(info.mobile ? {} : {
            async notify({ title = '', body = '' } = {}) {
                try {
                    // Linux: notify-rust itself (linux_notify.rs), with the desktop entry and « no sound », and an
                    // error when no notification server took it (the plugin answered « shown » all the same).
                    if (info.os === 'linux') { await invoke('linux_notify', { title: String(title || PLAYER_NAME), body: String(body || '') }); return true; }
                    let granted = await invoke('plugin:notification|is_permission_granted');
                    if (granted !== true) granted = (await invoke('plugin:notification|request_permission')) === 'granted';
                    if (!granted) return false;
                    await invoke('plugin:notification|notify', { options: { title: String(title || PLAYER_NAME), body: String(body || ''), silent: true } });
                    return true;
                } catch (e) {
                    console.warn('[notify]', (e && e.message) || e);
                    return false;
                }
            },
        }),
        // « Démarrer avec Windows » (startup.rs): null where it cannot.
        async autostart() {
            if (info.mobile) return null;
            return invoke('autostart_get');
        },
        async setAutostart(enabled) {
            return invoke('autostart_set', { enabled: !!enabled });
        },
        async setCloseToTray(enabled) {
            if (info.mobile) return;
            return invoke('set_close_to_tray', { enabled: !!enabled });
        },
        // « Démarrer réduit » (8 Dec.): a marker file read by Rust before the window shows (tray.rs).
        async setStartHidden(enabled) {
            if (info.mobile) return;
            return invoke('set_start_hidden', { enabled: !!enabled });
        },
        // « Masquer du Dock quand réduit » (the Mac; nothing elsewhere).
        async setHideDock(enabled) {
            if (info.mobile) return;
            return invoke('set_hide_dock', { enabled: !!enabled });
        },
        async setMediaKeys(enabled) {
            if (info.mobile) return;
            return invoke('set_media_keys', { enabled: !!enabled });
        },
        // The shortcuts the user made global ([{ id, accel }]); resolves with the ones that could not be registered.
        async setGlobalShortcuts(bindings) {
            if (info.mobile) return [];
            return invoke('set_global_shortcuts', { bindings: Array.isArray(bindings) ? bindings : [] });
        },
        // A global shortcut of the user was pressed: its id.
        async onShortcutFire(cb) {
            if (info.mobile) return () => {};
            return listen('shortcut:fire', (e) => cb(String(e.payload || '')));
        },
        // Discord Rich Presence (src-tauri/src/discord.rs); presence null clears it.
        async setDiscordPresence(clientId, presence) {
            if (info.mobile) return false;
            return invoke('discord_presence', { clientId: String(clientId || ''), presence: presence || null });
        },
        // Updates of the desktop app (src-tauri/src/update.rs).
        async appVersion() {
            const { getVersion } = await import('@tauri-apps/api/app');
            return getVersion();
        },
        async checkUpdate() {
            if (info.mobile && (info.os !== 'android' || playStore())) return null;
            return invoke('update_check');
        },
        async installUpdate() {
            if (info.mobile && (info.os !== 'android' || playStore())) return;
            return invoke('update_install');
        },
        async onUpdateProgress(cb) {
            return listen('update:progress', (e) => cb(e.payload || {}));
        },
        // The iPhone widget, the Android media session: { title, artist, cover,
        // playing } (src-tauri/src/widget.rs).
        async updateWidget(np) {
            if (!info.mobile) return;
            return invoke('widget_update', { json: JSON.stringify(np || {}) });
        },
        // Linux: the desktop's media controls, Kaona's own (src-tauri/src/mpris.rs);
        // Windows: its own too while the native engine plays (smtc.rs), the page
        // then playing nothing for WebView2 to show:
        // { id, title, artist, album, cover, playing, position, duration, seeked }.
        // The Mac: « À l'écoute » while the bit-perfect engine plays
        // (mac_now_playing.rs); an empty title gives it back to WebKit.
        async setNowPlaying(np) {
            if (info.os === 'macos') return invoke('now_playing_update', { json: JSON.stringify(np || {}) });
            if (info.mobile || (info.os !== 'linux' && info.os !== 'windows')) return;
            return invoke('mpris_update', { json: JSON.stringify(np || {}) });
        },
    };
}
