// Browser fallback host for Kaona Video Player (for `npm run dev` in a web browser
// or `npm run check` tests). Note: true Dolby Vision MKV/RPU playback requires the
// Tauri desktop app (`npm run tauri dev`) with native `libmpv` (`gpu-next`).

import { pageFetch } from '../sources/answer-within.js';
import { withoutKey } from '../../../player/server-secrets.js';
import { PLAYER_NAME } from '../app/brand.js';

const STORAGE_KEY = 'kaona:video:db:v1';

export function createWebPlatform(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
    let mem = { settings: {}, servers: [], folders: [], local_videos: [], watch_history: [], offline_videos: [] };
    const offlineBlobs = new Map(); // itemId -> { blobUrl, size, container }
    const blobMeta = new Map(); // blobUrl -> { name, size, ext, text }
    let currentOrientation = 'portrait';

    // Le texte d'une base abîmée, tant que sa copie n'est pas écrite à côté : rien ne va sur l'original avant.
    let damaged = '';
    const setAside = () => {
        if (damaged) storage.setItem(STORAGE_KEY + ':abimee', damaged);
        damaged = '';
    };
    if (storage) {
        let raw = null;
        try { raw = storage.getItem(STORAGE_KEY); } catch { /* pas de stockage (navigation privée) */ }
        if (raw) {
            // Chaque liste dans sa forme : ce qui n'y est pas garde sa valeur vide, le reste est lu.
            let whole = true;
            try {
                const read = JSON.parse(raw);
                if (!read || typeof read !== 'object' || Array.isArray(read)) throw new Error('forme');
                for (const [k, v] of Object.entries(read)) {
                    if (k in mem && (!v || typeof v !== 'object' || Array.isArray(v) !== Array.isArray(mem[k]))) whole = false;
                    else mem[k] = v;
                }
            } catch { whole = false; }
            if (!whole) {
                damaged = raw;
                try { setAside(); } catch { /* pas la place pour deux : retenté à chaque enregistrement */ }
            }
        }
    }
    let saveFailed = !!damaged;
    let onSaveFailed = null;
    const persist = () => {
        if (storage) {
            try { setAside(); storage.setItem(STORAGE_KEY, JSON.stringify(mem)); saveFailed = false; } catch {
                if (!saveFailed && onSaveFailed) onSaveFailed();
                saveFailed = true;
            }
        }
    };

    const isIosUserAgent =
        typeof navigator !== 'undefined' &&
        (/iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
            (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
    const isMobileViewport =
        isIosUserAgent || (typeof window !== 'undefined' && window.innerWidth <= 900);

    return {
        name: 'web',
        /** `cb` apprend le premier enregistrement qui échoue (app.js le dit à l'écran). */
        whenSaveFails(cb) { onSaveFailed = cb; if (saveFailed && cb) cb(); },
        os: isIosUserAgent ? 'ios' : 'web',
        arch: 'wasm',
        mobile: isMobileViewport,
        nativeMpv: false,
        // La fenêtre du navigateur garde ses propres boutons.
        windowControls: false,
        appVersion: async () => (typeof __KAONA_VERSION__ !== 'undefined' ? __KAONA_VERSION__ : '0.3.25'),
        // Le site se met à jour tout seul : pas de recherche de mise à jour.
        canUpdate: false,
        fetchImpl: pageFetch,
        fileUrl: (p) => p,
        getBlobMeta: (url) => blobMeta.get(url) || null,

        async openDb() {
            return {
                settings: {
                    async get(key, fallback = null) {
                        return Object.prototype.hasOwnProperty.call(mem.settings, key) ? mem.settings[key] : fallback;
                    },
                    async set(key, value) {
                        mem.settings[key] = value;
                        persist();
                    },
                },
                async getServers() { return [...mem.servers]; },
                async saveServer(srv) {
                    const idx = mem.servers.findIndex((s) => s.id === srv.id);
                    const row = {
                        id: srv.id,
                        name: srv.name,
                        kind: srv.kind || 'jellyfin',
                        url: srv.url,
                        fallback_url: srv.fallback_url || '',
                        username: srv.username || '',
                        token: srv.token || '',
                        user_id: srv.user_id || '',
                        added_at: srv.added_at || Date.now(),
                    };
                    if (idx >= 0) mem.servers[idx] = row;
                    else mem.servers.push(row);
                    persist();
                },
                async removeServer(id) {
                    mem.servers = mem.servers.filter((s) => s.id !== id);
                    mem.watch_history = mem.watch_history.filter((h) => h.server_id !== id);
                    persist();
                },
                async getFolders() { return [...mem.folders]; },
                async addFolder(path) {
                    if (!mem.folders.includes(path)) mem.folders.push(path);
                    persist();
                },
                async removeFolder(path) {
                    mem.folders = mem.folders.filter((f) => f !== path);
                    mem.local_videos = mem.local_videos.filter((v) => v.folder !== path);
                    persist();
                },
                async getLocalVideos() { return [...mem.local_videos]; },
                async pruneLocalVideos(folder, keepIds) {
                    const keep = new Set(keepIds);
                    const before = mem.local_videos.length;
                    mem.local_videos = mem.local_videos.filter((v) => v.folder !== folder || keep.has(v.id));
                    persist();
                    return before - mem.local_videos.length;
                },
                async upsertLocalVideos(videos) {
                    for (const v of videos) {
                        const idx = mem.local_videos.findIndex((x) => x.id === v.id);
                        const row = {
                            id: v.id,
                            path: v.path,
                            folder: v.folder || '',
                            title: v.title,
                            year: v.year || null,
                            container: v.container || '',
                            size: v.size || 0,
                            mtime: v.mtime || 0,
                            dv_profile: v.dvProfile || '',
                            hdr_type: v.hdrType || '',
                            resolution: v.resolution || '',
                            audio_tag: v.audioTag || '',
                            duration_sec: 0,
                            position_sec: idx >= 0 ? mem.local_videos[idx].position_sec : 0,
                            watched: idx >= 0 ? mem.local_videos[idx].watched : 0,
                        };
                        if (idx >= 0) mem.local_videos[idx] = row;
                        else mem.local_videos.push(row);
                    }
                    persist();
                },
                async updateLocalProgress(id, positionSec, durationSec) {
                    const row = mem.local_videos.find((x) => x.id === id);
                    if (row) {
                        row.position_sec = positionSec;
                        if (durationSec > 0) row.duration_sec = durationSec;
                        if (durationSec > 60 && positionSec / durationSec >= 0.9) row.watched = 1;
                        persist();
                    }
                },
                async getHistory() {
                    return [...mem.watch_history].sort((a, b) => b.updated_at - a.updated_at);
                },
                async removeHistory(itemId) {
                    mem.watch_history = mem.watch_history.filter((x) => x.item_id !== itemId);
                    persist();
                },
                async saveHistory(entry) {
                    const idx = mem.watch_history.findIndex((h) => h.item_id === entry.itemId);
                    const row = {
                        item_id: entry.itemId,
                        title: entry.title,
                        subtitle: entry.subtitle || '',
                        source_kind: entry.sourceKind || 'local',
                        server_id: entry.serverId || '',
                        poster_url: entry.posterUrl || '',
                        backdrop_url: entry.backdropUrl || '',
                        stream_url: withoutKey(entry.streamUrl),
                        local_path: entry.localPath || '',
                        dv_profile: entry.dvProfile || '',
                        hdr_type: entry.hdrType || '',
                        resolution: entry.resolution || '',
                        position_sec: entry.positionSec || 0,
                        duration_sec: entry.durationSec || 0,
                        updated_at: Date.now(),
                    };
                    if (idx >= 0) mem.watch_history[idx] = row;
                    else mem.watch_history.unshift(row);
                    persist();
                },
                async getOfflineVideos() {
                    return [...(mem.offline_videos || [])];
                },
                async saveOfflineVideo(v) {
                    const row = {
                        item_id: v.itemId,
                        server_id: v.serverId || '',
                        raw_id: v.rawId || '',
                        title: v.title,
                        subtitle: v.subtitle || '',
                        poster_url: v.posterUrl || '',
                        path: v.path,
                        container: v.container || 'MKV',
                        size: v.size || 0,
                        dv_profile: v.dvProfile || '',
                        hdr_type: v.hdrType || '',
                        resolution: v.resolution || '',
                        duration_sec: v.durationSec || 0,
                        added_at: Date.now(),
                    };
                    const idx = mem.offline_videos.findIndex((x) => x.item_id === v.itemId);
                    if (idx >= 0) mem.offline_videos[idx] = row;
                    else mem.offline_videos.unshift(row);
                    persist();
                },
                async removeOfflineVideoRow(itemId) {
                    mem.offline_videos = (mem.offline_videos || []).filter((x) => x.item_id !== itemId);
                    persist();
                },
            };
        },

        async pickVideoFile() {
            return new Promise((resolve) => {
                const input = document.createElement('input');
                input.type = 'file';
                input.accept = 'video/*,.mkv,.mp4,.m4v,.mov,.avi,.webm';
                input.onchange = () => {
                    const f = input.files && input.files[0];
                    if (!f) {
                        resolve(null);
                        return;
                    }
                    const url = URL.createObjectURL(f);
                    const ext = (f.name.split('.').pop() || 'mp4').toUpperCase();
                    blobMeta.set(url, { name: f.name, size: f.size || 0, ext, text: '' });
                    resolve(url);
                };
                input.click();
            });
        },
        async pickSubtitleFile() {
            return new Promise((resolve) => {
                const input = document.createElement('input');
                input.type = 'file';
                input.accept = '.srt,.vtt,.ass,.ssa,.sub';
                input.onchange = async () => {
                    const f = input.files && input.files[0];
                    if (!f) {
                        resolve(null);
                        return;
                    }
                    let text = '';
                    try {
                        text = await f.text();
                    } catch { /* ignore */ }
                    const url = URL.createObjectURL(f);
                    const ext = (f.name.split('.').pop() || 'srt').toLowerCase();
                    blobMeta.set(url, { name: f.name, size: f.size || 0, ext, text });
                    resolve(url);
                };
                input.click();
            });
        },
        // A text file to keep: the browser's own download.
        async saveTextFile(name, text) {
            const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
            const a = document.createElement('a');
            a.href = url;
            a.download = name;
            document.body.append(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 10000);
            return name;
        },
        async pickFolder() { return null; },
        async scanFolders() { return []; },
        async inspectLocalVideo(path) {
            const meta = blobMeta.get(path);
            const rawName = meta?.name || path.split(/[\\/]/).pop() || 'Vidéo locale';
            const cleanTitle = rawName
                .replace(/\.[a-z0-9]{2,4}$/i, '')
                .replace(/[._]+/g, ' ')
                .trim();
            const yearMatch = cleanTitle.match(/\b(19\d{2}|20\d{2})\b/);
            return {
                id: 'local:' + (meta?.name || path),
                path,
                folder: '',
                title: cleanTitle || 'Vidéo locale',
                year: yearMatch ? Number(yearMatch[1]) : null,
                container: meta?.ext || 'MP4',
                size: meta?.size || 0,
                mtime: Date.now(),
                dvProfile: /dovi|dv\b|dolby[.\s-]*vision/i.test(rawName) ? 'P8' : '',
                hdrType: /dovi|dv\b|dolby[.\s-]*vision/i.test(rawName)
                    ? 'Dolby Vision · HDR10'
                    : /hdr10\+|hdr10plus/i.test(rawName)
                    ? 'HDR10+'
                    : /\bhdr\b|hdr10/i.test(rawName)
                    ? 'HDR10'
                    : '',
                resolution: /2160p|4k|uhd/i.test(rawName) ? '4K UHD' : /1080p/i.test(rawName) ? '1080p' : '',
                audioTag: /truehd[.\s-]*atmos/i.test(rawName)
                    ? 'TrueHD Atmos'
                    : /atmos/i.test(rawName)
                    ? 'Dolby Atmos'
                    : /dts[.\s-]*hd/i.test(rawName)
                    ? 'DTS-HD MA'
                    : '',
            };
        },
        async mpvStatus() {
            return {
                available: false,
                error: 'Mode navigateur web : lancez `npm run tauri dev` pour activer le moteur natif libmpv Dolby Vision.',
            };
        },
        async mpvDisplayHdr() {
            return { supported: false, enabled: false, bitsPerChannel: 8, refreshHz: 0 };
        },
        async mpvPlay() {},
        async mpvCommand() {},
        async mpvSetProperty() {},
        async mpvStop() {},
        async mpvGetState() { return { available: false, active: false }; },
        async toggleFullscreen() {
            if (!document.fullscreenElement) {
                await document.documentElement.requestFullscreen().catch(() => {});
                return true;
            }
            await document.exitFullscreen().catch(() => {});
            return false;
        },
        async setFullscreen(on) {
            if (on && !document.fullscreenElement) await document.documentElement.requestFullscreen().catch(() => {});
            if (!on && document.fullscreenElement) await document.exitFullscreen().catch(() => {});
            return !!on;
        },
        async isFullscreen() { return !!document.fullscreenElement; },
        async setWindowTitle(title) {
            if (typeof document !== 'undefined') document.title = title || PLAYER_NAME;
        },
        async setAlwaysOnTop() { return false; },
        async setOrientation(mode = 'portrait') {
            currentOrientation = mode === 'landscape' ? 'landscape' : 'portrait';
            return currentOrientation;
        },
        getOrientation() {
            return currentOrientation;
        },
        async downloadOfflineVideo(itemId, url, container = 'mp4', onProgress = null, customFetch = null) {
            const ext = String(container || 'mp4').toLowerCase().replace(/^\./, '');
            const notify = (percent, loadedBytes, totalBytes) => {
                if (typeof onProgress === 'function') {
                    onProgress({
                        itemId,
                        percent: Math.max(0, Math.min(100, Math.round(percent))),
                        loadedBytes,
                        totalBytes,
                    });
                }
            };

            notify(5, 0, 0);
            const doFetch = customFetch || (typeof fetch === 'function' ? fetch : null);

            if (doFetch && /^https?:\/\//i.test(String(url || ''))) {
                try {
                    const res = await doFetch(url);
                    if (res && res.ok) {
                        const totalBytes = Number(res.headers?.get?.('content-length') || 0);
                        if (res.body && typeof res.body.getReader === 'function') {
                            const reader = res.body.getReader();
                            const chunks = [];
                            let loadedBytes = 0;
                            while (true) {
                                const { done, value } = await reader.read();
                                if (done) break;
                                if (value) {
                                    chunks.push(value);
                                    loadedBytes += value.byteLength || value.length || 0;
                                    const pct =
                                        totalBytes > 0
                                            ? Math.min(99, (loadedBytes / totalBytes) * 100)
                                            : Math.min(95, 15 + chunks.length * 10);
                                    notify(pct, loadedBytes, totalBytes || loadedBytes);
                                }
                            }
                            const mime = ext === 'mkv' ? 'video/x-matroska' : 'video/mp4';
                            let localUri = `offline://${itemId}.${ext}`;
                            if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
                                const blob = new Blob(chunks, { type: mime });
                                localUri = URL.createObjectURL(blob);
                            }
                            offlineBlobs.set(itemId, { path: localUri, size: loadedBytes, container: ext });
                            notify(100, loadedBytes, totalBytes || loadedBytes);
                            return { itemId, path: localUri, size: loadedBytes, offlineReady: true };
                        } else if (typeof res.arrayBuffer === 'function') {
                            notify(50, 0, totalBytes);
                            const buf = await res.arrayBuffer();
                            const size = buf.byteLength || totalBytes || 0;
                            let localUri = `offline://${itemId}.${ext}`;
                            if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
                                const blob = new Blob([buf], { type: 'video/mp4' });
                                localUri = URL.createObjectURL(blob);
                            }
                            offlineBlobs.set(itemId, { path: localUri, size, container: ext });
                            notify(100, size, size);
                            return { itemId, path: localUri, size, container: ext, offlineReady: true };
                        }
                    }
                } catch {
                    // Fallback below when offline or CORS-restricted in browser preview
                }
            }

            // Fallback offline cache descriptor (with progressive steps for UI feedback)
            notify(35, 350_000_000, 1_000_000_000);
            notify(75, 750_000_000, 1_000_000_000);
            const fallbackPath = `offline://${String(itemId).replace(/[^a-zA-Z0-9_-]/g, '_')}.${ext}`;
            offlineBlobs.set(itemId, { path: fallbackPath, size: 1_000_000_000, container: ext });
            notify(100, 1_000_000_000, 1_000_000_000);
            return { itemId, path: fallbackPath, size: 1_000_000_000, offlineReady: true };
        },
        async removeOfflineFile(pathOrItemId) {
            for (const [k, v] of offlineBlobs.entries()) {
                if (k === pathOrItemId || v.path === pathOrItemId) {
                    if (typeof URL !== 'undefined' && String(v.path).startsWith('blob:')) {
                        try { URL.revokeObjectURL(v.path); } catch { /* ignore */ }
                    }
                    offlineBlobs.delete(k);
                }
            }
        },
        onFileDrop(callback) {
            if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
                return () => {};
            }
            const onDragOver = (e) => {
                if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) {
                    e.preventDefault();
                }
            };
            const onDrop = async (e) => {
                const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
                if (!files.length) return;
                e.preventDefault();
                const paths = [];
                for (const f of files) {
                    const ext = (f.name.split('.').pop() || '').toLowerCase();
                    let text = '';
                    if (['srt', 'vtt', 'ass', 'ssa', 'sub'].includes(ext)) {
                        try {
                            text = await f.text();
                        } catch { /* ignore */ }
                    }
                    const url = URL.createObjectURL(f);
                    blobMeta.set(url, { name: f.name, size: f.size || 0, ext: ext.toUpperCase(), text });
                    paths.push(url);
                }
                if (paths.length && typeof callback === 'function') {
                    callback(paths);
                }
            };
            window.addEventListener('dragover', onDragOver);
            window.addEventListener('drop', onDrop);
            return () => {
                window.removeEventListener('dragover', onDragOver);
                window.removeEventListener('drop', onDrop);
            };
        },
    };
}
