// Import / Export (.m3u8, .json or plain text « Artist - Title » lines).

import { h } from './dom.js';
import { fold } from './match.js';
import { t as tr } from './i18n.js';
import { canShareFile } from './data-export.js';

export function formatM3u8({ title = '', tracks = [], portableRef = null }) {
    const lines = ['#EXTM3U'];
    if (title) lines.push(`#PLAYLIST:${String(title).replace(/[\r\n]+/g, ' ').trim()}`);
    for (const t of tracks) {
        if (!t) continue;
        const dur = Number.isFinite(t.durationMs) && t.durationMs > 0 ? Math.round(t.durationMs / 1000) : -1;
        const label = [t.artist, t.title].filter(Boolean).join(' - ') || t.id || 'Titre';
        lines.push(`#EXTINF:${dur},${String(label).replace(/[\r\n]+/g, ' ')}`);
        const ref = typeof portableRef === 'function' && t.id ? portableRef(t.id) : null;
        if (ref) lines.push(`#KAONA:${ref}`);
        lines.push(String(t.path || t.id || label));
    }
    return lines.join('\n') + '\n';
}

export function formatPlaylistJson({ title = '', tracks = [], portableRef = null }) {
    return JSON.stringify({
        title: title || 'Playlist',
        exportedAt: new Date().toISOString(),
        tracks: tracks.filter(Boolean).map((t) => ({
            title: t.title || '',
            artist: t.artist || '',
            album: t.album || '',
            durationMs: t.durationMs || 0,
            ref: typeof portableRef === 'function' && t.id ? portableRef(t.id) : null,
            path: t.path || null,
        })),
    }, null, 2);
}

// A list from anywhere: so many songs, so long a name, no more.
export const IMPORT_MAX = { songs: 10000, chars: 1000, bytes: 16 * 1024 * 1024 };

export function parsePlaylistImport(raw, fallbackTitle = 'Import') {
    const { title, items } = parseList(raw, fallbackTitle);
    const cut = (v) => (typeof v === 'string' ? v.slice(0, IMPORT_MAX.chars) : v);
    return { title: cut(title), items: items.slice(0, IMPORT_MAX.songs).map((it) => ({ title: cut(it.title), artist: cut(it.artist), ref: cut(it.ref), path: cut(it.path) })) };
}

function parseList(raw, fallbackTitle) {
    const text = String(raw || '').slice(0, IMPORT_MAX.bytes).trim();
    if (!text) return { title: fallbackTitle, items: [] };

    if (text.startsWith('{') || text.startsWith('[')) {
        try {
            const parsed = JSON.parse(text);
            const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.tracks) ? parsed.tracks : []);
            const title = (!Array.isArray(parsed) && parsed.title) ? String(parsed.title).trim() : fallbackTitle;
            return {
                title: title || fallbackTitle,
                items: list.filter(Boolean).map((x) => ({
                    title: String(x.title || x.name || '').trim(),
                    artist: String(x.artist || '').trim(),
                    ref: x.ref ? String(x.ref).trim() : null,
                    path: x.path ? String(x.path).trim() : null,
                })).filter((x) => x.title || x.ref || x.path),
            };
        } catch { /* fall through to line parser */ }
    }

    let title = fallbackTitle;
    const items = [];
    let pendingInf = null;
    let pendingRef = null;

    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.slice(0, 4 * IMPORT_MAX.chars).trim();
        if (!line) continue;
        if (/^#EXTM3U/i.test(line)) continue;
        if (/^#PLAYLIST:/i.test(line)) {
            const t = line.slice(10).trim();
            if (t) title = t;
            continue;
        }
        if (/^#KAONA:/i.test(line)) {
            pendingRef = line.slice(7).trim() || null;
            continue;
        }
        if (/^#EXTINF:/i.test(line)) {
            const comma = line.indexOf(',');
            const info = comma >= 0 ? line.slice(comma + 1).trim() : '';
            pendingInf = splitArtistTitle(info);
            continue;
        }
        if (line.startsWith('#')) continue;

        if (pendingInf || pendingRef) {
            const isPathOrId = /[\\/]|:/.test(line);
            items.push({
                artist: (pendingInf && pendingInf.artist) || '',
                title: (pendingInf && pendingInf.title) || (!isPathOrId ? line : ''),
                ref: pendingRef,
                path: isPathOrId ? line : null,
            });
            pendingInf = null;
            pendingRef = null;
            continue;
        }

        const parsed = splitArtistTitle(line);
        items.push({ ...parsed, ref: null, path: /[\\/]/.test(line) ? line : null });
    }

    if (pendingInf || pendingRef) {
        items.push({
            artist: (pendingInf && pendingInf.artist) || '',
            title: (pendingInf && pendingInf.title) || '',
            ref: pendingRef,
            path: null,
        });
    }

    return { title: title || fallbackTitle, items };
}

function splitArtistTitle(line) {
    const clean = String(line || '').replace(/^\d+[\s.)\-]+/, '').trim();
    const m = clean.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    if (m) return { artist: m[1].trim(), title: m[2].trim() };
    return { artist: '', title: clean };
}

export async function resolveImportedItems(items, library) {
    const ids = [];
    const unmatched = [];
    if (!library || !Array.isArray(items)) return { ids, unmatched };

    const listAll = library.allLocalTracks || library.allTracks;
    const all = typeof listAll === 'function' ? listAll.call(library) : [];
    const byPath = new Map();
    const byKey = new Map();
    const byTitle = new Map();
    for (const t of all) {
        if (!t || !t.id || t.unavailable || t.access === 'blocked') continue;
        if (t.path) byPath.set(t.path, t.id);
        const ft = fold(t.title);
        const fa = fold(t.artist);
        if (ft && fa && !byKey.has(`${fa}|${ft}`)) byKey.set(`${fa}|${ft}`, t.id);
        if (ft && !byTitle.has(ft)) byTitle.set(ft, t.id);
    }

    for (const it of items) {
        let found = null;
        // Already a track of the library (a SoundCloud set's own songs).
        if (it.id && typeof library.getTrackSync === 'function' && library.getTrackSync(it.id)) found = it.id;
        if (!found && it.ref && typeof library.idFromRef === 'function') {
            found = library.idFromRef(it.ref);
        }
        if (!found && it.path && byPath.has(it.path)) {
            found = byPath.get(it.path);
        }
        if (!found && it.title) {
            const ft = fold(it.title);
            const fa = fold(it.artist);
            if (fa && ft && byKey.has(`${fa}|${ft}`)) found = byKey.get(`${fa}|${ft}`);
            else if (!fa && ft && byTitle.has(ft)) found = byTitle.get(ft);
        }
        if (!found && it.title && typeof library.matchNamed === 'function') {
            try {
                const m = await library.matchNamed([{ title: it.title, artist: it.artist || '' }]);
                if (m && m[0] && m[0].track && m[0].track.id) found = m[0].track.id;
            } catch { /* ignore */ }
        }
        if (found) ids.push(found);
        else unmatched.push(it);
    }
    return { ids: [...new Set(ids)], unmatched };
}

function safeFileName(title, ext) {
    const base = String(title || 'playlist').replace(/[<>:"/\\|?*\x00-\x1F]/g, '-').trim() || 'playlist';
    return `${base}.${ext}`;
}

export function triggerDownload(content, filename, mime = 'audio/x-mpegurl;charset=utf-8') {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// The phones hand a file to their share sheet: data-export.js, with
// « Exporter mes données ».
export { canShareFile };

export async function exportPlaylist({ title, tracks, library, platform = null, format = 'm3u8', toast }) {
    const portableRef = library && typeof library.portableRef === 'function' ? (id) => library.portableRef(id) : null;
    const content = format === 'json'
        ? formatPlaylistJson({ title, tracks, portableRef })
        : formatM3u8({ title, tracks, portableRef });
    const ext = format === 'json' ? 'json' : 'm3u8';
    const mime = format === 'json' ? 'application/json;charset=utf-8' : 'audio/x-mpegurl;charset=utf-8';
    // The phones: no save dialog, the share sheet (share-file).
    if (canShareFile(platform)) {
        platform.audioCommand('share-file', { name: safeFileName(title, ext), text: content, mime: mime.split(';')[0], title });
        return;
    }
    // The app's own save dialog (Tauri), as « Exporter mes données » does.
    if (platform && typeof platform.saveTextFile === 'function') {
        try {
            const where = await platform.saveTextFile(safeFileName(title, ext), content);
            if (toast) toast(where ? tr('playlistIo.exported', { ext }) : tr('playlistIo.exportCancelled'));
        } catch (e) { if (toast) toast(tr('playlistIo.exportFailed', { msg: e.message || e })); }
        return;
    }
    triggerDownload(content, safeFileName(title, ext), mime);
    if (toast) toast(tr('playlistIo.exported', { ext }));
}

// ----- A playlist by its link ------------------------------------------------
// Deezer (playlist, album: its public API, no key), Spotify (playlist,
// through the account's Spotify in the Sources) and Apple Music (album: the
// public iTunes lookup API, no key): the songs by name, then found on his own
// servers like a pasted list. SoundCloud (a set, through the account's
// SoundCloud): its own songs, played from SoundCloud. { title, items } or
// null when the link is not one of these. An Apple Music playlist needs a
// MusicKit key (not there yet): refused with `applePlaylist`.
const DEEZER_LINK = /deezer\.com\/(?:[a-z]{2}\/)?(playlist|album)\/(\d+)/i;
const SPOTIFY_LINK = /(?:open\.spotify\.com\/(?:intl-[a-z]+\/)?playlist\/|spotify:playlist:)([A-Za-z0-9]{22})/;
const SOUNDCLOUD_LINK = /https?:\/\/(?:(?:www\.|m\.)?soundcloud\.com\/[^\s/?#]+\/sets\/[^\s?#]+|on\.soundcloud\.com\/[A-Za-z0-9]+)/i;
const APPLE_LINK = /music\.apple\.com\/([a-z]{2})\/(album|playlist)\/(?:[^\s/?#]*\/)?((?:pl\.)?[A-Za-z0-9.-]+)/i;
const LINKS = [DEEZER_LINK, SPOTIFY_LINK, SOUNDCLOUD_LINK, APPLE_LINK];
export const isPlaylistLink = (text) => LINKS.some((re) => re.test(String(text || '')));

export async function readPlaylistLink(text, { library, platform = null, fetchImpl = null } = {}) {
    const raw = String(text || '').trim();
    const doFetch = fetchImpl || (platform && platform.fetchImpl) || ((...a) => fetch(...a));
    let m = DEEZER_LINK.exec(raw);
    if (m) {
        const [, kind, id] = m;
        const head = await (await doFetch(`https://api.deezer.com/${kind}/${id}`, { headers: { Accept: 'application/json' } })).json();
        if (!head || head.error) throw new Error((head && head.error && head.error.message) || 'Deezer');
        const items = [];
        let url = `https://api.deezer.com/${kind}/${id}/tracks?limit=500`;
        for (let page = 0; url && page < 20; page++) {
            const r = await (await doFetch(url, { headers: { Accept: 'application/json' } })).json();
            for (const t of (r && r.data) || []) if (t && t.title) items.push({ title: t.title, artist: (t.artist && t.artist.name) || '', album: (t.album && t.album.title) || head.title || '' });
            url = r && r.next ? r.next : '';
        }
        return { title: head.title || '', items, source: 'deezer' };
    }
    m = SPOTIFY_LINK.exec(raw);
    if (m) {
        const server = library && Array.isArray(library.servers) ? library.servers.find((s) => s.kind === 'spotify') : null;
        const client = server && typeof library.clientOf === 'function' ? library.clientOf(server.id) : null;
        if (!client || typeof client.playlist !== 'function') throw Object.assign(new Error('spotify'), { needsSpotify: true });
        const r = await client.playlist(m[1]);
        const items = ((r && r.entry) || []).map((s) => ({ title: s.title || '', artist: s.artist || '', album: s.album || '' })).filter((s) => s.title);
        return { title: (r && (r.title || r.name)) || '', items, source: 'spotify' };
    }
    m = SOUNDCLOUD_LINK.exec(raw);
    if (m) {
        const server = library && Array.isArray(library.servers) ? library.servers.find((s) => s.kind === 'soundcloud') : null;
        const client = server && typeof library.clientOf === 'function' ? library.clientOf(server.id) : null;
        if (!client || typeof client.playlistByUrl !== 'function') throw Object.assign(new Error('soundcloud'), { needsSoundcloud: true });
        const r = await client.playlistByUrl(m[0]);
        const songs = ((r && r.entry) || []).filter((s) => s && s.title);
        // Its own songs: known to the library, kept by their ids.
        const ids = typeof library.adoptSongs === 'function' ? library.adoptSongs(server.id, songs) : [];
        const items = songs.map((s, i) => ({ id: ids[i] || null, title: s.title, artist: s.artist || '', album: s.album || '' }));
        return { title: (r && r.title) || '', items, source: 'soundcloud' };
    }
    m = APPLE_LINK.exec(raw);
    if (m) {
        const [, country, kind, id] = m;
        if (kind.toLowerCase() === 'playlist') throw Object.assign(new Error('apple'), { applePlaylist: true });
        const r = await (await doFetch(`https://itunes.apple.com/lookup?id=${encodeURIComponent(id)}&entity=song&country=${country.toLowerCase()}&limit=500`, { headers: { Accept: 'application/json' } })).json();
        const results = (r && r.results) || [];
        const head = results.find((x) => x && x.wrapperType === 'collection');
        if (!head) throw new Error('Apple Music');
        const songs = results.filter((x) => x && x.wrapperType === 'track' && x.trackName)
            .sort((a, b) => ((a.discNumber || 1) - (b.discNumber || 1)) || ((a.trackNumber || 0) - (b.trackNumber || 0)));
        const items = songs.map((x) => ({ title: x.trackName, artist: x.artistName || head.artistName || '', album: x.collectionName || head.collectionName || '' }));
        return { title: head.collectionName || '', items, source: 'apple' };
    }
    return null;
}

export function openImportSheet({ library, go, toast, platform = null }) {
    document.querySelectorAll('dialog.sheet').forEach((d) => d.remove());
    const dlg = h('dialog', { class: 'sheet' });
    const close = () => { try { dlg.close(); } catch { /* closed */ } dlg.remove(); };

    const nameInput = h('input', { type: 'text', placeholder: tr('playlistIo.namePlaceholder'), 'aria-label': tr('playlistIo.name') });
    const textArea = h('textarea', {
        rows: 6,
        placeholder: tr('playlistIo.pastePlaceholder'),
        'aria-label': tr('playlistIo.content'),
        style: { width: '100%', resize: 'vertical', padding: '8px 10px', borderRadius: '8px', background: 'var(--k-panel-2)', color: 'var(--k-fg)', border: '1px solid rgba(255,255,255,0.14)', fontFamily: 'inherit', fontSize: '13px' },
    });
    const fileInput = h('input', {
        type: 'file',
        accept: '.m3u,.m3u8,.json,.txt',
        style: { display: 'none' },
        onchange: async () => {
            const f = fileInput.files && fileInput.files[0];
            if (!f) return;
            try {
                textArea.value = await f.slice(0, IMPORT_MAX.bytes).text();
                if (!nameInput.value.trim()) nameInput.value = f.name.replace(/\.(m3u8?|json|txt)$/i, '');
            } catch (e) { if (toast) toast(tr('playlistIo.readFailed', { msg: e.message || e })); }
        },
    });
    const submitBtn = h('button', { class: 'btn btn--primary', type: 'submit' }, tr('playlistIo.import'));

    const runImport = async (e) => {
        e.preventDefault();
        const raw = textArea.value.trim();
        if (!raw) { textArea.focus(); return; }
        submitBtn.disabled = true;
        try {
            // A link: the playlist read there, then its songs found here.
            let parsed = null;
            if (isPlaylistLink(raw)) {
                if (toast) toast(tr('playlistIo.linkReading'));
                try { parsed = await readPlaylistLink(raw, { library, platform }); }
                catch (e) { if (toast) toast(e && e.needsSpotify ? tr('playlistIo.spotifyNeeds') : e && e.needsSoundcloud ? tr('playlistIo.soundcloudNeeds') : e && e.applePlaylist ? tr('playlistIo.applePlaylist') : tr('playlistIo.importFailed', { msg: e.message || e })); submitBtn.disabled = false; return; }
            }
            if (!parsed) parsed = parsePlaylistImport(raw, nameInput.value.trim() || tr('playlistIo.defaultTitle'));
            const finalTitle = nameInput.value.trim() || parsed.title || tr('playlistIo.defaultTitle');
            const { ids, unmatched } = await resolveImportedItems(parsed.items, library);
            if (!ids.length) {
                if (toast) toast(tr('playlistIo.noMatch'));
                submitBtn.disabled = false;
                return;
            }
            const created = await library.createPlaylist(finalTitle);
            await library.addToPlaylist(created.id, ids);
            close();
            if (toast) {
                toast(tr('playlistIo.imported', { n: ids.length }) + (unmatched.length ? ' ' + tr('playlistIo.notFound', { n: unmatched.length }) : ''));
            }
            if (go) go('/playlist/' + encodeURIComponent(created.id));
        } catch (err) {
            if (toast) toast(tr('playlistIo.importFailed', { msg: err.message || err }));
            submitBtn.disabled = false;
        }
    };

    dlg.append(
        h('div', { class: 'sheet__head' }, tr('playlistIo.title'), h('small', null, tr('playlistIo.formats'))),
        h('form', { onsubmit: runImport, style: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '8px 10px' } },
            h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
                nameInput,
                h('button', { class: 'btn', type: 'button', onclick: () => fileInput.click() }, tr('playlistIo.chooseFile')),
                fileInput),
            textArea,
            h('div', { style: { display: 'flex', gap: '8px', justifyContent: 'flex-end' } },
                submitBtn,
                h('button', { class: 'btn', type: 'button', onclick: close }, tr('common.cancel')))));
    dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dlg);
    dlg.showModal();
}
