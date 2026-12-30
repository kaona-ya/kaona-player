// A file opened from the Files app on the iPhone: « Ouvrir un fichier audio… »
// (the system's picker, host-tauri.js pickFiles) and « Ouvrir avec Kaona
// Player » (KaonaEntry.openFile, KaonaAudio.swift → window.kaona.openFiles).
// Either way the page gets a copy in the app's temporary folder. It plays as a
// song of passage, outside the library (an id « file:… » the host answers for,
// like a song of « Écouter ensemble », host-common.js): no like, no listen
// counted, gone at the next start. « Ajouter à ma musique » copies it into the
// app's own folder (Files › Sur mon iPhone › Kaolu Player), where it becomes a
// local track like any other.

import { hash } from './dom.js';
import { t } from './i18n.js';

export const OPENED_PREFIX = 'file:';
export const isOpenedId = (id) => String(id || '').startsWith(OPENED_PREFIX);

const baseName = (p) => String(p || '').split('/').pop().replace(/\.[^.]+$/, '');
const sameVar = (p) => String(p || '').replace(/^\/private(?=\/var\/)/, '');

export function createOpenedFiles({ platform, library, getPlayer, toast, log = () => {} }) {
    const tracks = new Map(); // file:<hash> -> { track (the player's), path }

    async function describe(path) {
        const id = OPENED_PREFIX + hash(path);
        let info = null;
        if (typeof platform.readAudioFile === 'function') { try { info = await platform.readAudioFile(path); } catch (e) { log('fichier ouvert : étiquettes illisibles (' + (e && e.message ? e.message : e) + ')'); } }
        const track = {
            id,
            title: (info && info.title) || baseName(path),
            artist: info && info.artist && info.artist !== 'Artiste inconnu' ? info.artist : '',
            album: (info && info.album) || '',
            cover: info && info.artworkPath ? platform.fileUrl(info.artworkPath) : '',
            duration: ((info && info.durationMs) || 0) / 1000,
            streamUrl: platform.fileUrl(path),
        };
        tracks.set(id, { track, path });
        return track;
    }

    // The song already in the library, when the file opened is one of its folders' own.
    function known(from) {
        if (!from) return null;
        // iOS names the same place /var/… or /private/var/…
        for (const p of [from, sameVar(from), '/private' + sameVar(from)]) {
            const id = library.localIdForPath(p);
            if (library.getTrackSync(id)) return id;
        }
        return null;
    }

    /// Plays the files given (paths of copies in the app's folders); `from`: where the first came from.
    async function open(paths, from = '') {
        const list = (Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === 'string' && p.startsWith('/'));
        const player = getPlayer();
        if (!list.length || !player) return false;
        try {
            const mine = list.length === 1 ? known(from) : null;
            if (mine) { log('fichier ouvert : déjà dans la bibliothèque, son titre joue'); player.playTracks([mine], 0, 'file', t('localMusic.ctx')); return true; }
            const unread = typeof platform.cannotPlayFile === 'function' ? list.filter((p) => platform.cannotPlayFile(p)) : [];
            const playable = list.filter((p) => !unread.includes(p));
            if (!playable.length) { toast(t('localMusic.format', { format: String(unread[0]).split('.').pop().toUpperCase() }), 5000); return false; }
            const made = [];
            for (const p of playable) made.push(await describe(p));
            log(`fichier ouvert : ${made.length} titre(s) de passage, hors bibliothèque`);
            player.playTracks(made.map((x) => x.id), 0, 'file', t('localMusic.ctx'));
            const first = made[0];
            toast(t('localMusic.playing', { title: first.title }), 12000,
                typeof platform.importAudioFile === 'function' ? { label: t('localMusic.add'), onclick: () => { add(first.id); } } : null);
            return true;
        } catch (e) {
            toast(t('localMusic.openFailed', { msg: (e && e.message) || e }), 5000);
            return false;
        }
    }

    /// « Ajouter à ma musique »: the library's id of the song once it is there, or null.
    async function add(id) {
        const entry = tracks.get(id);
        if (!entry || typeof library.importFile !== 'function') return null;
        try {
            const localId = await library.importFile(entry.path);
            if (!localId) throw new Error(t('drop.unplayable'));
            log('fichier ouvert : ajouté à la musique (dossier de l’app)');
            toast(t('localMusic.added'), 3000);
            return localId;
        } catch (e) {
            toast(t('localMusic.openFailed', { msg: (e && e.message) || e }), 5000);
            return null;
        }
    }

    return { open, add, track: (id) => { const e = tracks.get(id); return e ? e.track : null; }, is: isOpenedId };
}
