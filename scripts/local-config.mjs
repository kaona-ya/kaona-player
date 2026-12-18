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
