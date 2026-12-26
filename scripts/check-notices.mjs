// Contrôle des notices jointes aux applis : THIRD-PARTY-NOTICES.md, NOTICE et licenses/ doivent partir avec
//   - les builds d'ordinateur de Kaona Player (tauri.player.windows/macos/linux.conf.json) ;
//   - ceux de Kaona Music (tauri.windows/macos/linux.conf.json, fusionnés aussi sous ceux de Player) ;
//   - le build seul de Kaona Video (video/src-tauri/tauri.conf.json) ;
//   - les deux APK Android (src-tauri/gen/android et video/src-tauri/gen/android : tâche kaonaNotices) ;
//   - l'appli iPhone (src-tauri/gen/apple/project.yml, cible kaona-app_iOS, phase « resources ») ;
//   - la version web (npm run build:web, web-notices.mjs).
// Chaque lien licenses/… de THIRD-PARTY-NOTICES.md doit aussi exister. missingInApk relit un APK construit
// (scripts/release-android.mjs, avant toute publication).
// Les listes des bibliothèques npm et Rust suivent les fichiers lock (third-party-lib.mjs).
// La licence est dite partout pareil (checkLicence) : LICENSE, NOTICE et chaque paquet.
//
//   node scripts/check-notices.mjs        (appelé aussi par npm run check)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkLibraries } from './third-party-lib.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const NOTICE_FILES = ['THIRD-PARTY-NOTICES.md', 'NOTICE', 'licenses'];
export const TAURI_CONFIGS = [
    'src-tauri/tauri.player.windows.conf.json',
    'src-tauri/tauri.player.macos.conf.json',
    'src-tauri/tauri.player.linux.conf.json',
    'src-tauri/tauri.windows.conf.json',
    'src-tauri/tauri.macos.conf.json',
    'src-tauri/tauri.linux.conf.json',
    'video/src-tauri/tauri.conf.json',
];
export const GRADLE_FILES = ['src-tauri/gen/android/app/build.gradle.kts', 'video/src-tauri/gen/android/app/build.gradle.kts'];
export const XCODEGEN = 'src-tauri/gen/apple/project.yml';
export const IOS_TARGET = 'kaona-app_iOS';
export const LICENCE = 'GPL-3.0-only';
export const MANIFESTS = ['package.json', 'video/package.json', 'packages/music-player/package.json', 'src-tauri/Cargo.toml', 'video/src-tauri/Cargo.toml'];

const defaultRead = (rel) => {
    const file = path.join(root, rel);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
};
// A path written in `fromFile`, relative to that file's folder, as a path from the repository root.
const fromRoot = (fromFile, rel) => path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), rel.replace(/\/\*$/, '')));

// Tauri : "resources" en table { source: destination } avec les trois éléments.
export function checkTauriResources(rel, text) {
    if (text == null) return [`${rel} : introuvable`];
    let resources;
    try {
        resources = JSON.parse(text)?.bundle?.resources;
    } catch (e) {
        return [`${rel} : JSON illisible (${e.message})`];
    }
    if (!resources || Array.isArray(resources)) return [`${rel} : bundle.resources doit être une table qui joint ${NOTICE_FILES.join(', ')}`];
    const sources = Object.keys(resources).map((k) => fromRoot(rel, k));
    return NOTICE_FILES.filter((f) => !sources.includes(f)).map((f) => `${rel} : ${f} absent de bundle.resources`);
}

// Gradle : la tâche kaonaNotices lit les trois éléments à la racine et ajoute sa sortie aux assets.
export function checkGradle(rel, text) {
    if (text == null) return [`${rel} : introuvable`];
    const errors = [];
    const setters = { 'THIRD-PARTY-NOTICES.md': 'thirdPartyNotices', NOTICE: 'notice', licenses: 'licenses' };
    for (const [file, prop] of Object.entries(setters)) {
        const m = new RegExp(`\\b${prop}\\.set\\(file\\("([^"]+)"\\)\\)`).exec(text);
        if (!m) errors.push(`${rel} : ${prop}.set(file(…)) manquant (${file})`);
        else if (fromRoot(rel, m[1]) !== file) errors.push(`${rel} : ${prop} pointe vers ${m[1]}, pas vers ${file} à la racine`);
    }
    if (!/addGeneratedSourceDirectory\(\s*kaonaNotices\s*,\s*KaonaNotices::outputDir\s*\)/.test(text)) {
        errors.push(`${rel} : la sortie de kaonaNotices n'est pas ajoutée aux assets`);
    }
    return errors;
}

// XcodeGen : dans la cible kaona-app_iOS, une source par élément, en phase « resources ».
export function checkXcodegen(rel, text, target = IOS_TARGET) {
    if (text == null) return [`${rel} : introuvable`];
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const start = lines.findIndex((l) => l === `  ${target}:`);
    if (start < 0) return [`${rel} : cible ${target} introuvable`];
    let end = lines.findIndex((l, i) => i > start && /^ {0,2}\S/.test(l));
    if (end < 0) end = lines.length;
    const block = lines.slice(start + 1, end);
    const sources = [];
    for (let i = 0; i < block.length; i++) {
        const m = /^(\s*)- path: (.+)$/.exec(block[i]);
        if (!m) continue;
        const entry = { path: m[2].trim(), phase: null };
        for (let j = i + 1; j < block.length; j++) {
            const ind = /^(\s*)/.exec(block[j])[1].length;
            if (block[j].trim() && ind <= m[1].length) break;
            const phase = /^\s*buildPhase: (\S+)/.exec(block[j]);
            if (phase) entry.phase = phase[1];
        }
        sources.push(entry);
    }
    const errors = [];
    for (const file of NOTICE_FILES) {
        const entry = sources.find((s) => fromRoot(rel, s.path) === file);
        if (!entry) errors.push(`${rel} : ${file} absent des sources de ${target}`);
        else if (entry.phase !== 'resources') errors.push(`${rel} : ${file} doit être en buildPhase: resources`);
    }
    return errors;
}

// Les fichiers eux-mêmes, et chaque lien licenses/… des notices.
export function checkFiles(exists = (rel) => fs.existsSync(path.join(root, rel)), read = defaultRead) {
    const errors = [];
    for (const f of NOTICE_FILES) if (!exists(f)) errors.push(`${f} : manquant à la racine du dépôt`);
    const notices = read('THIRD-PARTY-NOTICES.md') || '';
    for (const m of notices.matchAll(/\]\((licenses\/[^)#\s]+)\)/g)) {
        if (!exists(m[1])) errors.push(`THIRD-PARTY-NOTICES.md : lien vers ${m[1]}, fichier absent`);
    }
    return errors;
}

// LICENSE est le texte joint aux applis, NOTICE donne le titulaire, l'adresse du code et la permission pour les
// modules fermés, et chaque paquet est offert sous la même licence (seule, ou au choix : « A OR B »).
export function checkLicence(read = defaultRead) {
    const text = (rel) => (read(rel) || '').replace(/\r\n/g, '\n');
    const errors = [];
    if (!text('LICENSE') || text('LICENSE') !== text('licenses/GPL-3.0.txt')) errors.push('LICENSE : doit être le texte de licenses/GPL-3.0.txt');
    const parts = {
        'le titulaire': /^Copyright \(C\) 2026 Lucas Moreau \(Kaonaya\)$/m,
        "l'adresse du code": /^Source code: https:\/\/github\.com\/kaonaya-studio\/kaona-player$/m,
        'la permission supplémentaire': /^Additional permission under GNU GPL version 3 section 7$/m,
    };
    for (const [name, re] of Object.entries(parts)) if (!re.test(text('NOTICE'))) errors.push(`NOTICE : ${name} manque`);
    for (const rel of MANIFESTS) {
        const found = /^\s*"?license"?\s*[:=]\s*"([^"]+)"/m.exec(text(rel))?.[1];
        if (!(found || '').replace(/[()]/g, '').split(' OR ').includes(LICENCE)) errors.push(`${rel} : licence ${found || 'absente'}, attendu ${LICENCE}`);
    }
    return errors;
}

// What an APK must hold (assets/notices/…), from what the repository has.
export function noticeAssetNames(prefix = 'assets/notices/') {
    const dir = path.join(root, 'licenses');
    const names = [`${prefix}THIRD-PARTY-NOTICES.md`, `${prefix}NOTICE`];
    for (const f of fs.readdirSync(dir)) if (fs.statSync(path.join(dir, f)).isFile()) names.push(`${prefix}licenses/${f}`);
    return names;
}

// The notice files a built APK lacks (entries: the names in the archive).
export function missingInApk(entries, expected = noticeAssetNames()) {
    const have = new Set(entries);
    return expected.filter((name) => !have.has(name));
}

// La version web : sa construction écrit notices/ (web-notices.mjs), au lieu de ressources jointes.
export function checkWeb(read = defaultRead) {
    const build = JSON.parse(read('package.json')).scripts?.['build:web'] || '';
    const out = /--outDir (\S+)/.exec(build)?.[1];
    return out && build.endsWith(` && node scripts/web-notices.mjs ${out}`) ? [] : ['package.json : build:web doit finir par « node scripts/web-notices.mjs » sur son dossier de sortie'];
}

export function checkNotices(read = defaultRead) {
    return [
        ...checkFiles(undefined, read),
        ...checkLicence(read),
        ...checkLibraries(read),
        ...checkWeb(read),
        ...TAURI_CONFIGS.flatMap((rel) => checkTauriResources(rel, read(rel))),
        ...GRADLE_FILES.flatMap((rel) => checkGradle(rel, read(rel))),
        ...checkXcodegen(XCODEGEN, read(XCODEGEN)),
    ];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const errors = checkNotices();
    if (errors.length) {
        for (const e of errors) console.error('✗ ' + e);
        process.exit(1);
    }
    console.log('✓ notices : Kaona Player et Kaona Music sur ordinateur, Kaona Video seul, deux APK Android, appli iPhone, version web');
}
