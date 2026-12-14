// Dropping on the window (desktop app): a folder joins the library, songs
// play. Songs opened with Kaona (« Ouvrir avec », open_url.rs) go the same way.
// A song outside the library's folders is read once its folder is
// added, which Kaona asks first: a dropped download should not bring the
// whole Downloads folder in unasked.

import { askConfirm } from './dialog.js';
import { h } from './dom.js';
import { t, onLangChange } from './i18n.js';

const AUDIO = /\.(mp3|flac|wav|m4a|aac|ogg|opus|aiff?|alac|wma|ape)$/i;
const OTHER_FILE = /\.[a-z0-9]{1,5}$/i;

const parentOf = (p) => p.replace(/[\\/][^\\/]*$/, '');
const lastSegment = (p) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
const norm = (p) => p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
const under = (file, folder) => norm(file).startsWith(norm(folder) + '\\');

/// What a drop holds: audio files, folders (no extension), and the rest.
export function sortDropped(paths) {
    // Only full paths (C:\…, /home/…): anything else is not a place on the disk.
    const all = paths.length;
    paths = paths.filter((p) => typeof p === 'string' && /^([a-z]:[\\/]|[\\/])/i.test(p));
    const files = paths.filter((p) => AUDIO.test(p));
    const folders = paths.filter((p) => !AUDIO.test(p) && !OTHER_FILE.test(lastSegment(p)));
    return { files, folders, ignored: all - files.length - folders.length };
}

/// The folders to add so that `files` are in the library (none if they are).
export function foldersFor(files, libraryFolders) {
    const outside = files.filter((f) => !libraryFolders.some((d) => under(f, d)));
    return [...new Set(outside.map(parentOf))];
}

/// Returns open(paths): songs opened with Kaona, played as if dropped.
export function setupDrop({ platform, library, getPlayer, toast, root }) {
    async function handle(paths, ctx = 'drop.ctx') {
        const { files, folders, ignored } = sortDropped(paths);
        if (!files.length && !folders.length) { toast(t('drop.nothing'), 4000); return; }
        if (folders.length) {
            toast(t('drop.adding', { n: folders.length, name: lastSegment(folders[0]) }), 2500);
            const r = await library.addFolderPaths(folders);
            toast(r.picked.length ? t('drop.added', { n: r.count }) : t('drop.already'), 4000);
        }
        if (!files.length) return;
        const add = foldersFor(files, library.folders.map((f) => f.path));
        if (add.length) {
            if (!await askConfirm(t('drop.addFolders', { files: files.length, names: add.map(lastSegment) }))) return;
            await library.addFolderPaths(add);
        }
        const ids = files.map((p) => library.localIdForPath(p)).filter((id) => library.getTrackSync(id));
        const p = getPlayer();
        if (!ids.length || !p) { toast(t('drop.unplayable'), 4000); return; }
        p.playTracks(ids, 0, 'drop', t(ctx, { n: ids.length }));
        if (ignored) toast(t('drop.ignored', { n: ignored }), 3500);
    }

    const open = (paths) => { handle(paths, 'drop.openedCtx').catch((e) => toast(t('drop.openFailed', { msg: e.message || e }), 5000)); };
    if (!platform.onFileDrop) return open;
    const box = () => h('div', { class: 'drop-veil__box' },
        h('strong', null, t('drop.title')),
        h('span', null, t('drop.hint')));
    const veil = h('div', { class: 'drop-veil', hidden: true }, box());
    (root || document.body).append(veil);
    onLangChange(() => veil.replaceChildren(box()));

    platform.onFileDrop({
        enter: () => { veil.hidden = false; },
        leave: () => { veil.hidden = true; },
        drop: (paths) => { handle(paths).catch((e) => toast(t('drop.failed', { msg: e.message || e }), 5000)); },
    }).catch(() => {});
    return open;
}
