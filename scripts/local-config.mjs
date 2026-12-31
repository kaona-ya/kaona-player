// The build's own addresses, kept out of the repository. Two local files, both ignored by git:
//   .env.local                          VITE_* for the web part (Vite reads it itself) and the variables the Rust
//                                       side is built with (KAONA_EMBED_HOSTS, KAONA_APK_HOSTS), see .env.example
//   src-tauri/tauri.local.conf.json     the Tauri settings that carry an address (updater endpoint, frame-src), merged
//   src-tauri/tauri.player.local.conf.json   last into the Player's builds, the first one for the other builds
// Nothing here has a default address: without the files the features that need one are off.

import fs from 'node:fs';
import path from 'node:path';

/** The KEY=value lines of .env.local that are not VITE_ ones (those are Vite's). */
export function localEnv(root, base = process.env) {
    const file = path.join(root, '.env.local');
    const out = { ...base };
    if (!fs.existsSync(file)) return out;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
        if (!m || m[1].startsWith('VITE_') || m[1] in base) continue;
        out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
    return out;
}

/** `--config <file>` for the local Tauri file of that kind ('player' or 'base'), or nothing when there is none. */
export function localConfigArgs(root, kind = 'base') {
    const file = path.join(root, 'src-tauri', kind === 'player' ? 'tauri.player.local.conf.json' : 'tauri.local.conf.json');
    return fs.existsSync(file) ? ['--config', file] : [];
}

/**
 * Where a released Kaolu Player asks for its updates: the local file's addresses, else the committed ones.
 * The committed address is an example: an app built with it never finds an update, so a release refuses it.
 */
export function playerUpdateEndpoints(root) {
    const read = (name) => {
        const file = path.join(root, 'src-tauri', name);
        return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).plugins?.updater?.endpoints : null;
    };
    const endpoints = read('tauri.player.local.conf.json') || read('tauri.player.conf.json') || [];
    if (!endpoints.length) throw new Error('aucune adresse de mise à jour dans la configuration de Kaolu Player');
    for (const endpoint of endpoints) {
        if (/^https?:\/\/(?:[^/]*\.)?example\.(?:com|net|org)(?:[:/]|$)/i.test(endpoint)) {
            throw new Error('l’adresse de mise à jour est celle d’exemple : poser src-tauri/tauri.player.local.conf.json dans ce dossier avant de publier');
        }
        if (!endpoint.includes('/v1/updates/player/{{target}}/{{arch}}/{{current_version}}')) {
            throw new Error('l’app construite demanderait ses mises à jour ailleurs que sur /v1/updates/player/');
        }
    }
    return endpoints;
}

const LIB = /^lib\/[^/]+\/[^/]+\.so$/, DEX = /^classes\d*\.dex$/;

/**
 * What is wrong with the update addresses inside a built APK ('' when nothing is). `entries`: its files, name → a
 * function giving the bytes (zipEntries, check-android-ffmpeg.mjs); `bases`: the public address the phones ask, then
 * the others the files are at (updateBases, publish-target.mjs).
 * Two places carry them: the app's library (the updater endpoint, and the hosts of KAONA_APK_HOSTS) and the dex (the
 * addresses the Video part accepts an update from).
 */
export function apkUpdateProblem(entries, bases) {
    const [base] = bases;
    const all = [...entries];
    const some = (re, text) => all.some(([name, bytes]) => re.test(name) && bytes().includes(text));
    // A host in the list of hosts, not in an address (« https://host/… »).
    const listed = (host) => all.some(([name, bytes]) => {
        if (!LIB.test(name)) return false;
        const b = bytes();
        for (let i = b.indexOf(host); i >= 0; i = b.indexOf(host, i + 1)) if (b[i - 1] !== 0x2f) return true;
        return false;
    });
    if (some(LIB, 'https://updates.example.com/')) return 'l’APK porte l’adresse de mise à jour d’exemple : construire avec la configuration locale (scripts/local-config.mjs)';
    if (!some(LIB, `${base}/v1/updates/{{target}}/{{arch}}/{{current_version}}`)) return `l’APK ne cherche pas ses mises à jour sur ${base}/v1/updates/`;
    for (const b of bases) if (!listed(new URL(b).host)) return `l’APK refuserait les fichiers de ${b} : ajouter son hôte à KAONA_APK_HOSTS`;
    return apkPrefixProblem(all, bases);
}

/** The same for the Video part alone: its dex accepts the files of each of `bases`. */
export function apkPrefixProblem(entries, bases) {
    const dex = [...entries].filter(([name]) => DEX.test(name)).map(([, bytes]) => bytes());
    for (const b of bases) if (!dex.some((d) => d.includes(`${b}/v1/updates/`))) return `l’APK refuserait les mises à jour de ${b} : construire avec KAONA_API et KAONA_UPDATE_FILES_URL`;
    return '';
}
