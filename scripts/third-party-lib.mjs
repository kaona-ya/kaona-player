// Ce que les listes licenses/THIRD-PARTY-{npm,rust}.txt doivent contenir, lu dans les seuls fichiers lock.
// Partagé par le générateur (third-party-licenses.mjs) et le contrôle (check-notices.mjs, sans node_modules ni cargo).

export const NPM_LIST = 'licenses/THIRD-PARTY-npm.txt';
export const RUST_LIST = 'licenses/THIRD-PARTY-rust.txt';
export const EMBEDDED = 'vendor/npm-licenses/embedded.json';
export const NPM_LOCKS = ['package-lock.json', 'video/package-lock.json'];
export const CARGO_LOCKS = ['src-tauri/Cargo.lock', 'video/src-tauri/Cargo.lock'];
export const REGENERATE = 'node scripts/third-party-licenses.mjs';

// Licences qui peuvent entrer dans une appli sous GPL 3.
const COMPATIBLE = new Set([
    '0BSD', 'Apache-2.0', 'Apache-2.0 WITH LLVM-exception', 'BSD-2-Clause', 'BSD-3-Clause', 'BSL-1.0', 'CC0-1.0',
    'CDLA-Permissive-2.0', 'ISC', 'LGPL-2.1-or-later', 'MIT', 'MIT-0', 'MPL-2.0', 'Unicode-3.0', 'Unlicense', 'Zlib',
]);

// Expression SPDX (« A OR B », « A AND (B OR C) », ancienne forme « A/B ») : vrai si un choix compatible existe.
export function gplCompatible(expression) {
    const tokens = String(expression).replace(/\//g, ' OR ').match(/\(|\)|[^\s()]+/g) || [];
    let i = 0;
    const atom = () => {
        if (tokens[i] === '(') { i++; const v = either(); i++; return v; }
        let id = tokens[i++];
        if (tokens[i] === 'WITH') { id += ` WITH ${tokens[i + 1]}`; i += 2; }
        return COMPATIBLE.has(id);
    };
    const both = () => { let v = atom(); while (tokens[i] === 'AND') { i++; v = atom() && v; } return v; };
    const either = () => { let v = both(); while (tokens[i] === 'OR') { i++; v = both() || v; } return v; };
    return either() && i === tokens.length;
}

// Paquets npm livrés : les « dependencies » et ce qu'elles entraînent. Le code de Kaona (lien local) n'en est pas.
export function npmExpected(read) {
    const out = new Set();
    for (const rel of NPM_LOCKS) {
        for (const [key, p] of Object.entries(JSON.parse(read(rel)).packages)) {
            const at = key.lastIndexOf('node_modules/');
            if (at < 0 || p.dev || p.link) continue;
            out.add(`${p.name || key.slice(at + 13)} ${p.version}`);
        }
    }
    return out;
}

// Crates venus d'ailleurs : ceux qui ont une « source » (les deux crates de Kaona n'en ont pas).
export function rustExpected(read) {
    const out = new Set();
    for (const rel of CARGO_LOCKS) {
        for (const block of read(rel).replace(/\r\n/g, '\n').split('[[package]]').slice(1)) {
            const field = (k) => new RegExp(`^${k} = "([^"]+)"`, 'm').exec(block)?.[1];
            if (field('source')) out.add(`${field('name')} ${field('version')}`);
        }
    }
    return out;
}

// L'index d'une liste : « - nom version | licence | … ».
export function listed(text) {
    const out = new Map();
    for (const m of String(text).matchAll(/^- (\S+ \S+) \| ([^|\r\n]+?) \|/gm)) out.set(m[1], m[2]);
    return out;
}

export function checkLibraries(read) {
    const errors = [];
    const embedded = JSON.parse(read(EMBEDDED) || '{}');
    for (const [list, expected] of [[NPM_LIST, npmExpected(read)], [RUST_LIST, rustExpected(read)]]) {
        const have = listed(read(list) || '');
        if (list === NPM_LIST) {
            for (const [parent, entry] of Object.entries(embedded)) {
                if (!expected.has(`${parent} ${entry.version}`)) errors.push(`${EMBEDDED} : ${parent} ${entry.version} n'est plus la version installée, revoir ce qu'elle regroupe`);
                for (const p of entry.packages) expected.add(`${p.name} ${p.version}`);
            }
        }
        const missing = [...expected].filter((k) => !have.has(k));
        if (missing.length) errors.push(`${list} : ${missing.length} bibliothèque(s) absente(s) (${missing.slice(0, 5).join(', ')}), lancer ${REGENERATE}`);
        for (const [key, licence] of have) if (!gplCompatible(licence)) errors.push(`${list} : ${key}, licence ${licence} non reconnue comme compatible avec la GPL 3`);
    }
    return errors;
}
