// Tauri 2 desktop host for Kaona Video Player:
// - SQLite database (`sqlite:kaona-video.db`)
// - Native file & folder dialogs ("Ouvrir un fichier..." + local folders)
// - Native libmpv Dolby Vision & HDR10 engine (`gpu-next` / `libplacebo`)
// - Rust HTTP client (bypasses CORS for local/LAN Jellyfin servers)

import { invoke, convertFileSrc } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getVersion } from '@tauri-apps/api/app';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import Database from '@tauri-apps/plugin-sql';
import { androidBridge, isAndroidTv, androidHost } from './android-video.js';
// La session Kaolu Account dans le trousseau, comme celle de Musique : la même règle de lecture,
// de migration et de repli (player/shell-lib.js secureSessionStore), une entrée à part (secret_store.rs VIDEO_SESSION).
import { secureSessionStore } from '../../../player/shell-lib.js';
// Les jetons des serveurs, dans le trousseau eux aussi : les mêmes règles pour les deux bases.
import { createServerSecrets, serverSecretOf, readAgainOnScreen, cleanHistory, withoutKey } from '../../../player/server-secrets.js';
// Une réponse que personne ne lit est rendue, avec sa connexion.
import { releasingFetch } from '../../../player/native-fetch.js';
import { ownHostFetch } from '../../../player/own-host.js';
import { addressMoved } from '../sources/answer-within.js';
import { L } from '../app/i18n.js';
import { PLAYER_NAME } from '../app/brand.js';

// Kaolu Player sur iPhone : les dossiers choisis dans l'app Fichiers sont tenus par le natif de l'appli
// (KaonaFolders, KaonaAudio.swift de kaona-player) : un signet gardé, l'accès repris à chaque lancement,
// la même liste que celle de Kaona Music mais à part (`kind: 'video'`). Sa commande est « native_audio »,
// une commande de l'appli et non du plugin « video » : elle passe par le pont de la page du lecteur, que
// frame-boot.js ne préfixe pas. Réponses : window.__kaonaVideoFolders({ id, … }) (VIDEO_NAMES de
// player/shell-lib.js). Sans ce pont (hors Kaolu Player) : null. Sans réponse dans `ms` (0 : attendre, le
// sélecteur est à l'écran) : null.
function deviceFolderChannel() {
    let shell = null;
    try {
        const up = window.parent;
        if (up && up !== window && up.__TAURI_INTERNALS__ && typeof up.__TAURI_INTERNALS__.invoke === 'function') shell = up.__TAURI_INTERNALS__;
    } catch {
        shell = null;
    }
    if (!shell) return null;
    const waiting = new Map();
    let seq = 0;
    window.__kaonaVideoFolders = (m) => {
        const done = m && waiting.get(m.id);
        if (done) {
            waiting.delete(m.id);
            done(m);
        }
    };
    return (cmd, args = {}, ms = 0) =>
        new Promise((resolve) => {
            const id = `v${Date.now().toString(36)}-${++seq}`;
            waiting.set(id, resolve);
            Promise.resolve()
                .then(() => shell.invoke('native_audio', { cmd, args: { ...args, id, kind: 'video' } }))
                .catch(() => {
                    if (waiting.delete(id)) resolve(null);
                });
            if (ms) setTimeout(() => { if (waiting.delete(id)) resolve(null); }, ms);
        });
}

export async function createTauriPlatform() {
    const info = await invoke('platform_info').catch(() => ({ os: 'windows', arch: 'x86_64', mobile: false }));
    const appWindow = getCurrentWindow();
    const isMobile =
        !!info.mobile ||
        info.os === 'ios' ||
        info.os === 'android' ||
        (typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || ''));
    const bridge = androidBridge();
    const tv = !!bridge && isAndroidTv(bridge);
    const folderChannel = info.os === 'ios' ? deviceFolderChannel() : null;

    const host = {
        name: 'tauri',
        os: info.os || 'windows',
        arch: info.arch || 'x86_64',
        mobile: isMobile && !tv,
        android: !!bridge,
        tv,
        hardwareDecoder: bridge ? 'MediaCodec (Media3)' : 'libmpv gpu-next (libplacebo)',
        nativeMpv: !isMobile || !!bridge,
        fetchImpl: releasingFetch(ownHostFetch(tauriFetch, { say: addressMoved }), { silent: () => L('Le serveur ne répond pas') }),
        fileUrl: (path) => convertFileSrc(path),

        async openDb() {
            const sql = await Database.load('sqlite:kaona-video.db');
            // iPhone : la page relancée au retour à l'écran si le trousseau n'a pas répondu, jamais sous un film.
            const call = info.os === 'ios' ? readAgainOnScreen(invoke, {
                again: () => location.reload(),
                busy: () => { const app = window.kaonaVideo; return !!(app && app.getActiveSession && app.getActiveSession()); },
            }) : invoke;
            const session = await videoSessionSecret(call);
            const db = withServerSecrets(wrapSqlDb(sql), serverSecretOf({ call, available: () => session.available }));
            return withSecureSession(db, session);
        },

        async pickVideoFile() {
            // Sur iOS, pas de filtre : le plugin traduit chaque extension en type Apple, et .mkv,
            // sans type d'iOS, devient un type provisoire que l'app Fichiers n'attribue jamais
            // aux vrais .mkv (déclarés par VLC, Infuse…) : ils restaient grisés. Tout fichier
            // est donc choisissable, inspectLocalVideo juge ensuite ce qui a été pris.
            const ios = info.os === 'ios';
            const selected = await openDialog({
                multiple: false,
                directory: false,
                title: 'Ouvrir un fichier vidéo (Dolby Vision / HDR / MKV / MP4)',
                ...(ios
                    ? {}
                    : {
                          filters: [
                              {
                                  name: 'Fichiers vidéo',
                                  extensions: ['mkv', 'mp4', 'm4v', 'mov', 'avi', 'webm', 'ts', 'm2ts', 'wmv'],
                              },
                          ],
                      }),
            });
            return selected || null;
        },

        async pickSubtitleFile() {
            const selected = await openDialog({
                multiple: false,
                directory: false,
                title: 'Charger un fichier de sous-titres externe',
                filters: [
                    {
                        name: 'Sous-titres',
                        extensions: ['srt', 'ass', 'ssa', 'vtt', 'sub'],
                    },
                ],
            });
            return selected || null;
        },

        // A text file to keep (the films seen, for Letterboxd's import): where, in the « Enregistrer »
        // dialog, opened by the Rust side on a computer. null when the dialog is closed.
        async saveTextFile(name, text) {
            if (!info.mobile) return invoke('save_text_file', { suggestedName: name, contents: text });
            const path = await saveDialog({ title: L('Enregistrer'), defaultPath: name, filters: [{ name: 'CSV', extensions: ['csv'] }] });
            if (!path) return null;
            await invoke('save_text_file', { path, contents: text });
            return path;
        },

        async pickFolder() {
            // iPhone (Kaolu Player) : le sélecteur de dossiers du système, et un signet gardé par l'appli.
            if (folderChannel) {
                const r = await folderChannel('folders-pick', {});
                if (r && r.error) throw new Error('iOS n’a pas donné accès à ce dossier. Réessaie, ou choisis-en un autre.');
                if (!r || !r.picked || !r.picked.path) return null;
                // Dans un dossier déjà choisi, ou autour : les mêmes vidéos deux fois.
                if (r.nested) {
                    if (!r.existing) await folderChannel('folders-remove', { key: r.picked.key }, 4000);
                    throw new Error('Ce dossier est déjà dans un dossier choisi, ou il en contient un.');
                }
                return r.picked.path;
            }
            const selected = await openDialog({
                multiple: false,
                directory: true,
                title: 'Ajouter un dossier de films / vidéos locales',
            });
            return selected || null;
        },

        // Les dossiers de l'iPhone, là où iOS les donne aujourd'hui ([{ key, name, path, missing }]) ; null : pas
        // de réponse (ou hors Kaolu Player). `forgetDeviceFolder` rend son signet. app.js syncDeviceFolders.
        ...(folderChannel
            ? {
                  async deviceFolders() {
                      const r = await folderChannel('folders', {}, 8000);
                      return r && Array.isArray(r.folders) ? r.folders : null;
                  },
                  async forgetDeviceFolder(key) {
                      await folderChannel('folders-remove', { key }, 4000);
                  },
              }
            : {}),

        async scanFolders(folders) {
            return invoke('scan_video_folders', { folders });
        },

        async inspectLocalVideo(path) {
            return invoke('inspect_local_video', { path });
        },

        async localMediaInfo(path, { asText = false } = {}) {
            return invoke('local_media_info', { path, asText: !!asText });
        },

        // L'Atelier (atelier.js) : le MediaInfo de cet appareil (livré avec l'app, installé ou aucun).
        async localToolsStatus() {
            return invoke('local_tools_status');
        },

        // « Assembler un film » (atelier.rs, atelier-merge.js) : mkvmerge sur les fichiers de l'ordinateur.
        atelierStatus: () => invoke('atelier_status'),
        atelierIdentify: (path) => invoke('atelier_identify', { path }),
        atelierFreeSpace: (dir) => invoke('atelier_free_space', { dir }),
        atelierMerge: (args, inputs, output) => invoke('atelier_merge', { args, inputs, output }),
        atelierCancel: (job) => invoke('atelier_cancel', { job }),
        atelierReveal: (path) => invoke('atelier_reveal', { path }),
        onAtelierProgress: (fn) => listen('atelier:progress', (e) => fn(e.payload || {})),
        onAtelierDone: (fn) => listen('atelier:done', (e) => fn(e.payload || {})),
        async pickMergeFile() {
            const selected = await openDialog({
                multiple: false,
                directory: false,
                title: 'Ajouter un fichier à assembler',
                filters: [
                    { name: 'Vidéo, son ou sous-titres', extensions: ['mkv', 'mp4', 'm4v', 'mov', 'ts', 'm2ts', 'avi', 'webm', 'mka', 'mks', 'ac3', 'eac3', 'ec3', 'dts', 'thd', 'flac', 'm4a', 'srt', 'ass', 'ssa', 'sup'] },
                ],
            });
            return selected || null;
        },
        async pickSaveMkv(defaultPath) {
            const path = await saveDialog({ title: L('Nouveau fichier'), defaultPath, filters: [{ name: 'Matroska', extensions: ['mkv'] }] });
            return path || null;
        },

        async mpvStatus() {
            return invoke('mpv_status');
        },

        async mpvDisplayHdr(enable = null) {
            return invoke('mpv_display_hdr', { enable });
        },

        async mpvPlay(url, options = {}) {
            return invoke('mpv_play', { url, options });
        },

        async mpvCommand(args) {
            return invoke('mpv_command', { args: args.map(String) });
        },

        async mpvSetProperty(name, value) {
            return invoke('mpv_set_property', { name: String(name), value: String(value) });
        },

        // Le veilleur de la télé LG (veille.rs) : sa configuration et son lancement avec Windows.
        async lgWatchConfigure(ip, key, input, enabled) {
            return invoke('lg_watch_configure', { ip: String(ip || ''), key: String(key || ''), input: String(input || ''), enabled: !!enabled });
        },

        async mpvGetProperty(name) {
            return invoke('mpv_get_property', { name: String(name) });
        },

        async mpvStop() {
            return invoke('mpv_stop');
        },

        // Le mode Smooth en local (mpv.rs, smooth_local_*) : VapourSynth dans mpv, RIFE sur une carte Nvidia,
        // MVTools sinon. Sur le PC seulement (smooth.js le vérifie) ; ailleurs ces commandes répondent une erreur.
        ...(!isMobile && !bridge
            ? {
                  smoothLocalStatus: () => invoke('smooth_local_status'),
                  smoothLocalSet: (on, engine = null) => invoke('smooth_local_set', { on: !!on, engine: engine || null }),
                  smoothLocalPrepare: () => invoke('smooth_local_prepare'),
                  smoothLocalCancel: () => invoke('smooth_local_cancel'),
                  // « Préparer en 60 i/s » (prepare60.rs, prepare60.js) : la file des films calculés sur ce PC.
                  // L'adresse d'un film Jellyfin n'est jamais renvoyée ni écrite sur le disque (elle porte le jeton).
                  prepare60Probe: (input) => invoke('prepare60_probe', { input: String(input || '') }),
                  prepare60Add: (input, title, item = null, dir = null, live = false) => invoke('prepare60_add', { input: String(input || ''), title: String(title || ''), item, dir: dir || null, live: !!live }),
                  prepare60List: () => invoke('prepare60_list'),
                  prepare60Control: (id, action, input = null) => invoke('prepare60_control', { id: String(id), action: String(action), input: input || null }),
                  onPrepare60Progress: (fn) => listen('prepare60:progress', (e) => fn(e.payload || null)),
              }
            : {}),

        async mpvGetState() {
            return invoke('mpv_get_state');
        },

        async toggleFullscreen() {
            const cur = await appWindow.isFullscreen();
            await appWindow.setFullscreen(!cur);
            return !cur;
        },

        async setFullscreen(on) {
            await appWindow.setFullscreen(!!on);
            return !!on;
        },

        async isFullscreen() {
            return appWindow.isFullscreen();
        },

        async setWindowTitle(title) {
            await appWindow.setTitle(title || PLAYER_NAME);
        },

        // Windows : la fenêtre n'a pas de barre de titre (tauri.windows.conf.json), ses trois
        // boutons sont dans l'appli (renderWindowQuickBar), comme dans Kaona Music.
        windowControls: !isMobile && (info.os || 'windows') === 'windows',
        minimizeWindow: () => appWindow.minimize(),
        toggleMaximizeWindow: () => appWindow.toggleMaximize(),
        closeWindow: () => appWindow.close(),
        isWindowMaximized: () => appWindow.isMaximized(),
        onWindowResized: (fn) => appWindow.onResized(fn),
        onWindowFocus: (fn) => appWindow.onFocusChanged(({ payload }) => fn(!!payload)),
        appVersion: () => getVersion(),

        // Les mises à jour de l'appli de bureau (src-tauri/src/update.rs, src/app/updates.js) ;
        // les téléphones et le paquet du Microsoft Store passent par leurs magasins.
        canUpdate: !isMobile && info.distribution !== 'msix',
        checkUpdate: () => invoke('update_check'),
        installUpdate: () => invoke('update_install'),
        onUpdateProgress: (fn) => listen('update:progress', (e) => fn(e.payload || {})),

        // La télé LG du salon (src-tauri/src/lgtv.rs), pour « Lire sur la TV » : seulement sur le PC.
        canLgTv: !isMobile,
        lgtvRequest: (ip, key, requests) => invoke('lgtv_request', { ip, key: key || null, requests }),
        lgtvDiscover: () => invoke('lgtv_discover'),
        // Les fenêtres restées sur la télé (passée sur la box) reviennent sur l'écran principal.
        moveWindowsOffScreen: (hint) => invoke('move_windows_off_screen', { hint }),

        async setAlwaysOnTop(on) {
            await appWindow.setAlwaysOnTop(!!on).catch(() => {});
            return !!on;
        },

        async setOrientation(mode = 'portrait') {
            return mode;
        },

        // Le téléchargement se fait côté Rust (src-tauri/src/offline.rs), qui suit aussi une liste HLS.
        // `onProgress` reçoit son état brut ({ loadedBytes, totalBytes, doneMs, totalMs, stage, permille }),
        // demandé chaque seconde : app.js en tire le pourcentage (offlineProgress). `options.sidecars` : les
        // fichiers à garder à côté du film ([{ name, url }] : sous-titres, affiche) ; `options.remux` : le
        // fichier d'origine, refait en MP4 sur l'appareil avec ces pistes ({ video, audio } : rangs).
        canCancelDownload: true,
        async downloadOfflineVideo(itemId, url, container = 'mkv', onProgress = null, _fetch = null, options = {}) {
            const tell = (status) => {
                if (typeof onProgress === 'function') onProgress({ itemId, ...status });
            };
            tell({ loadedBytes: 0, totalBytes: 0, doneMs: 0, totalMs: 0, stage: 'start' });
            const poll = setInterval(() => {
                invoke('offline_download_status', { itemId })
                    .then((status) => status && tell(status))
                    .catch(() => {});
            }, 1000);
            try {
                // `title` : le nom du film pour le système (iPhone) ; `context` : ce que la page veut retrouver
                // si le film finit ou s'arrête sans elle (pendingOfflineDownloads le lui rend).
                return await invoke('offline_download_video', { itemId, url, container, sidecars: options.sidecars || [], title: options.title || '', context: options.context || null, remux: options.remux || null });
            } finally {
                clearInterval(poll);
            }
        },
        // La place libre du dossier des films hors ligne, en octets (null : l'appareil ne le dit pas).
        offlineFreeSpace: () => invoke('offline_free_space'),
        // Les films finis sans la page ({ state: 'done', result, context }) et les téléchargements interrompus
        // qui reprendront où ils se sont arrêtés ({ state: 'partial', permille, stopped }) ; `ack` : c'est noté.
        pendingOfflineDownloads: () => invoke('offline_pending'),
        ackOfflineDownload: (itemId) => invoke('offline_ack_download', { itemId }),

        // iPhone : l'adresse d'un film hors ligne pour le <video>, par le protocole « kaonafilm » (offline.rs,
        // film_response). Celui des fichiers (« asset ») arrête chaque réponse à 1 000 Ko : une image 4K ou
        // les tables d'un long film n'y tiennent pas.
        offlineFileUrl: info.os === 'ios' ? (path) => convertFileSrc(path, 'kaonafilm') : null,
        cancelOfflineDownload: (itemId) => invoke('offline_cancel_download', { itemId }),
        // Ce que sont les fichiers hors ligne ([{ path, exists, size, kind }]) et le texte d'un sous-titre gardé.
        inspectOfflineFiles: (paths) => invoke('offline_inspect', { paths }),
        readOfflineText: (path) => invoke('offline_read_text', { path }),

        async removeOfflineFile(path) {
            return invoke('offline_remove_video', { path });
        },

        onFileDrop(callback) {
            let unlisten = null;
            appWindow.onDragDropEvent((event) => {
                if (event.payload.type === 'drop' && Array.isArray(event.payload.paths) && event.payload.paths.length > 0) {
                    callback(event.payload.paths);
                }
            }).then((fn) => { unlisten = fn; });
            return () => { if (unlisten) unlisten(); };
        },
    };
    // Android : le lecteur natif à la place de libmpv (src/hosts/android-video.js).
    return bridge ? Object.assign(host, androidHost(bridge, invoke)) : host;
}

// Le jeton Kaolu Account de Vidéo dans le trousseau du système (Windows, Mac, iPhone, Android) : dans Kaolu Player, les commandes
// session_secret_* du plugin « video » (frame-boot.js les préfixe), qui ne joignent que l'entrée de Vidéo.
// `available` : ce que répond le côté Rust.
async function videoSessionSecret(call = invoke) {
    let available = false;
    try { available = (await invoke('session_secret_available')) === true; } catch { available = false; }
    return {
        available,
        get: () => call('session_secret_get'),
        set: (value) => invoke('session_secret_set', { value }),
        del: () => invoke('session_secret_delete'),
    };
}

// `kaona:session` de la base par le trousseau ; une ligne en clair (d'avant) y est déplacée à la première lecture,
// relue, puis retirée de la base. Le trousseau muet : déconnecté pour ce lancement, la ligne laissée telle quelle.
export function withSecureSession(db, secret) {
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

// Les serveurs de la base avec leurs jetons dans le trousseau (player/server-secrets.js), et « Reprendre » sans la
// clé du serveur dans ses adresses. Ce qui reste d'avant est rangé en arrière-plan, sans retenir l'ouverture.
export function withServerSecrets(db, secret) {
    const { sql, getServers, saveServer, removeServer, saveHistory } = db;
    const conn = { select: (q, v = []) => sql.select(q, v), execute: (q, v = []) => sql.execute(q, v), warn: (m) => console.warn(m) };
    const secrets = createServerSecrets({ ...conn, secret });
    db.getServers = async () => secrets.open(await getServers());
    db.saveServer = (srv) => secrets.save({ id: srv.id, kind: srv.kind || 'jellyfin', token: srv.token, secretUnread: srv.secretUnread }, ({ token }) => saveServer({ ...srv, token }));
    db.removeServer = (id) => secrets.forget([id], () => removeServer(id));
    db.saveHistory = (e) => saveHistory({ ...e, streamUrl: withoutKey(e.streamUrl), posterUrl: withoutKey(e.posterUrl), backdropUrl: withoutKey(e.backdropUrl) });
    secrets.migrate().then(() => cleanHistory(conn));
    return db;
}

export function wrapSqlDb(sql) {
    return {
        sql,
        settings: {
            async get(key, fallback = null) {
                const rows = await sql.select('select value from settings where key = $1', [key]);
                if (!rows || !rows.length) return fallback;
                try { return JSON.parse(rows[0].value); } catch { return rows[0].value; }
            },
            async set(key, value) {
                await sql.execute(
                    'insert into settings (key, value) values ($1, $2) on conflict(key) do update set value = excluded.value',
                    [key, JSON.stringify(value)]
                );
            },
        },
        async getServers() {
            return sql.select('select * from servers order by added_at asc');
        },
        async saveServer(srv) {
            await sql.execute(
                `insert into servers (id, name, kind, url, fallback_url, username, token, user_id, added_at)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                 on conflict(id) do update set
                    name = excluded.name,
                    url = excluded.url,
                    fallback_url = excluded.fallback_url,
                    username = excluded.username,
                    token = excluded.token,
                    user_id = excluded.user_id`,
                [
                    srv.id,
                    srv.name,
                    srv.kind || 'jellyfin',
                    srv.url,
                    srv.fallback_url || '',
                    srv.username || '',
                    srv.token || '',
                    srv.user_id || '',
                    srv.added_at || Date.now(),
                ]
            );
        },
        async removeServer(id) {
            await sql.execute('delete from servers where id = $1', [id]);
            await sql.execute('delete from watch_history where server_id = $1', [id]);
        },
        async getFolders() {
            const rows = await sql.select('select path from folders order by added_at asc');
            return rows.map((r) => r.path);
        },
        async addFolder(path) {
            await sql.execute(
                'insert into folders (path, added_at) values ($1, $2) on conflict(path) do nothing',
                [path, Date.now()]
            );
        },
        async removeFolder(path) {
            await sql.execute('delete from folders where path = $1', [path]);
            await sql.execute('delete from local_videos where folder = $1', [path]);
        },
        async getLocalVideos() {
            return sql.select('select * from local_videos order by title collate nocase asc');
        },
        // Les vidéos d'un dossier qui n'y sont plus (le scan ne les a pas revues) : retirées de la bibliothèque.
        async pruneLocalVideos(folder, keepIds) {
            const rows = await sql.select('select id from local_videos where folder = $1', [folder]);
            const keep = new Set(keepIds);
            let removed = 0;
            for (const r of rows) {
                if (keep.has(r.id)) continue;
                await sql.execute('delete from local_videos where id = $1', [r.id]);
                removed++;
            }
            return removed;
        },
        async upsertLocalVideos(videos) {
            const seen = new Set();
            for (const v of videos) {
                seen.add(v.id);
                await sql.execute(
                    `insert into local_videos (id, path, folder, title, year, container, size, mtime, dv_profile, hdr_type, resolution, audio_tag)
                     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
                     on conflict(id) do update set
                        path = excluded.path,
                        folder = excluded.folder,
                        title = excluded.title,
                        year = excluded.year,
                        container = excluded.container,
                        size = excluded.size,
                        mtime = excluded.mtime,
                        dv_profile = excluded.dv_profile,
                        hdr_type = excluded.hdr_type,
                        resolution = excluded.resolution,
                        audio_tag = excluded.audio_tag`,
                    [
                        v.id,
                        v.path,
                        v.folder || '',
                        v.title,
                        v.year || null,
                        v.container || '',
                        v.size || 0,
                        v.mtime || 0,
                        v.dvProfile || '',
                        v.hdrType || '',
                        v.resolution || '',
                        v.audioTag || '',
                    ]
                );
            }
        },
        async updateLocalProgress(id, positionSec, durationSec) {
            const watched = durationSec > 60 && positionSec / durationSec >= 0.9 ? 1 : 0;
            await sql.execute(
                `update local_videos set position_sec = $2, duration_sec = case when $3 > 0 then $3 else duration_sec end,
                 watched = case when $4 = 1 then 1 else watched end, last_played_at = $5 where id = $1`,
                [id, positionSec, durationSec || 0, watched, Date.now()]
            );
        },
        async getHistory() {
            return sql.select('select * from watch_history order by updated_at desc limit 40');
        },
        async removeHistory(itemId) {
            await sql.execute('delete from watch_history where item_id = $1', [itemId]);
        },
        async saveHistory(entry) {
            await sql.execute(
                `insert into watch_history (item_id, title, subtitle, source_kind, server_id, poster_url, backdrop_url, stream_url, local_path, dv_profile, hdr_type, resolution, position_sec, duration_sec, updated_at)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
                 on conflict(item_id) do update set
                    title = excluded.title,
                    subtitle = excluded.subtitle,
                    poster_url = excluded.poster_url,
                    backdrop_url = excluded.backdrop_url,
                    stream_url = excluded.stream_url,
                    local_path = excluded.local_path,
                    dv_profile = excluded.dv_profile,
                    hdr_type = excluded.hdr_type,
                    resolution = excluded.resolution,
                    position_sec = excluded.position_sec,
                    duration_sec = case when excluded.duration_sec > 0 then excluded.duration_sec else watch_history.duration_sec end,
                    updated_at = excluded.updated_at`,
                [
                    entry.itemId,
                    entry.title,
                    entry.subtitle || '',
                    entry.sourceKind || 'local',
                    entry.serverId || '',
                    entry.posterUrl || '',
                    entry.backdropUrl || '',
                    entry.streamUrl || '',
                    entry.localPath || '',
                    entry.dvProfile || '',
                    entry.hdrType || '',
                    entry.resolution || '',
                    entry.positionSec || 0,
                    entry.durationSec || 0,
                    Date.now(),
                ]
            );
        },
        async getOfflineVideos() {
            return sql.select('select * from offline_videos order by added_at desc');
        },
        async saveOfflineVideo(v) {
            await sql.execute(
                `insert into offline_videos (item_id, server_id, raw_id, title, subtitle, poster_url, path, container, size, dv_profile, hdr_type, resolution, duration_sec, added_at)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
                 on conflict(item_id) do update set
                    path = excluded.path,
                    size = excluded.size,
                    added_at = excluded.added_at`,
                [
                    v.itemId,
                    v.serverId || '',
                    v.rawId || '',
                    v.title,
                    v.subtitle || '',
                    v.posterUrl || '',
                    v.path,
                    v.container || 'MKV',
                    v.size || 0,
                    v.dvProfile || '',
                    v.hdrType || '',
                    v.resolution || '',
                    v.durationSec || 0,
                    Date.now(),
                ]
            );
        },
        async removeOfflineVideoRow(itemId) {
            await sql.execute('delete from offline_videos where item_id = $1', [itemId]);
        },
    };
}
