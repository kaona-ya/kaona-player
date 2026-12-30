#!/usr/bin/env node
// Paquet MSIX x64 de Kaolu Player pour le Microsoft Store (Partner Center).
// Procédure complète : a-lire/store-msix-kaona-player.md. Même architecture que Kaolu Lab
// (kaona-darkroom 864d9a6), adaptée à l'assemblage du Player.
//
// Ne touche pas au build NSIS (release-player.mjs) : le paquet se fait à part, dans src-tauri/target/msix/,
// à partir de l'exécutable de release `kaolu-player.exe` (tauri build --no-bundle, configs du Player),
// de src-tauri/lib/ (libmpv-2.dll, mkvmerge.exe, mediainfo.exe et leurs licences, posés par
// vendor-video.mjs), du modèle src-tauri/msix/AppxManifest.xml et de src-tauri/msix/Assets/
// (scripts/make-msix-assets.py). Rien n'est publié.
//
//   node scripts/build-msix.mjs [options]
//     --version <x.y.z[-n]>           version du Player (défaut : celle de tauri.conf.json)
//     --skip-build                    réutilise src-tauri/target/release/kaolu-player.exe et dist-player/
//     --identity-name <Name>          Identity Name de Partner Center   (KAONA_MSIX_IDENTITY_NAME)
//     --publisher <CN=…>              Publisher de Partner Center       (KAONA_MSIX_PUBLISHER)
//     --publisher-display-name <txt>  PublisherDisplayName              (KAONA_MSIX_PUBLISHER_DISPLAY_NAME)
//     --pfx <fichier.pfx>             signe le paquet (test local uniquement : le Store re-signe)
//     --pfx-password <mdp>            mot de passe du .pfx              (KAONA_MSIX_PFX_PASSWORD)
//     --out <fichier.msix>            chemin de sortie
//
// Identité par défaut : celle réservée dans Partner Center (`STORE_IDENTITY` plus bas). Les options ci-dessus la remplacent
// (une identité de test comme CN=Kaonaya pour un essai local signé par un .pfx de test).
// Le paquet n'est jamais signé ici : le Store le signe (--pfx seulement pour un essai local).
import fs from 'node:fs';
import path from 'node:path';
import { localConfigArgs, localEnv } from './local-config.mjs';
import { withoutPublishSecrets } from './publish-target.mjs';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { requireServersEnv } from '../video/scripts/servers-env.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);

function opt(name, envName) {
    const i = argv.indexOf(`--${name}`);
    if (i !== -1 && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1];
    return envName ? process.env[envName] || '' : '';
}
const flag = (name) => argv.includes(`--${name}`);

function fail(msg) {
    console.error(`✗ ${msg}`);
    process.exit(1);
}

const xml = (s) => String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** Ce que le paquet doit avoir dans lib\ (à côté de l'exe : mpv.rs, scan.rs bundled_tool, atelier.rs). */
export const REQUIRED_LIB = ['libmpv-2.dll', 'mkvmerge.exe', 'mediainfo.exe', 'mkvtoolnix-COPYING.txt', 'mediainfo-LICENSE.txt', 'libmpv-LICENSE.txt', 'libmpv-SOURCE.txt', 'libmpv-FFmpeg-LGPL-3.0.txt', 'libmpv-FFmpeg-GPL-3.0.txt'];

/**
 * Version Store : 4 nombres, le dernier à 0 (Partner Center réserve la révision), chacun ≤ 65535.
 * Le Player porte des pré-versions (0.2.54-25, une seule version pour toutes les plateformes) que le Store ne
 * connaît pas : le 3e nombre vaut patch × 1000 + n, et 999 pour la version finale, pour que l'ordre
 * reste celui de l'updater (0.2.54-25 < 0.2.54 < 0.2.55-1).
 */
export function msixVersion(semver) {
    const m = /^(\d+)\.(\d+)\.(\d+)(?:-(\d+))?$/.exec(String(semver).trim());
    if (!m) throw new Error(`version invalide pour MSIX : ${semver} (attendu x.y.z ou x.y.z-n)`);
    const [major, minor, patch] = m.slice(1, 4).map(Number);
    const pre = m[4] === undefined ? 999 : Number(m[4]);
    if (m[4] !== undefined && (pre < 1 || pre > 998)) throw new Error(`pré-version hors limites MSIX (1 à 998) : ${semver}`);
    const build = patch * 1000 + pre;
    if ([major, minor, build].some((n) => n > 65535)) throw new Error(`version hors limites MSIX (65535) : ${semver}`);
    return `${major}.${minor}.${build}.0`;
}

/** L'identité réservée dans Partner Center (Identité du produit). */
export const STORE_IDENTITY = Object.freeze({
    name: 'Kaonaya.KaonaPlayer',
    publisher: 'CN=66243D6D-413D-43A7-BA04-C135E4E99682',
    publisherDisplayName: 'Kaonaya',
});

/** Identity Name : 3 à 50 caractères, lettres, chiffres, points et tirets. */
export function validIdentityName(name) {
    return /^[A-Za-z0-9.-]{3,50}$/.test(name) && !/^\.|\.$/.test(name);
}

/** Langues de l'interface (LANGS de src/app/i18n.js) en balises BCP-47, l'anglais en premier (langue par défaut). */
export function manifestLanguages(i18nSource) {
    const m = /export const LANGS = \[([^\]]*)\]/.exec(i18nSource);
    if (!m) throw new Error('LANGS introuvable dans src/app/i18n.js');
    const codes = [...m[1].matchAll(/'([a-z]{2})'/g)].map((x) => x[1]);
    const map = { en: 'en-US', zh: 'zh-Hans', pt: 'pt-PT' };
    const tags = [...new Set(codes)].map((c) => map[c] || c);
    tags.sort((a, b) => (a === 'en-US' ? -1 : b === 'en-US' ? 1 : 0));
    return tags;
}

/** Associations de fichiers de tauri.player.windows.conf.json → uap:FileTypeAssociation. */
export function fileTypeAssociations(assocs) {
    const out = [];
    const seenExt = new Set();
    for (const a of assocs || []) {
        const exts = [...new Set((a.ext || []).map((e) => String(e).toLowerCase().replace(/^\./, '')))]
            .filter((e) => /^[a-z0-9]{1,16}$/.test(e) && !seenExt.has(e));
        if (!exts.length) continue;
        exts.forEach((e) => seenExt.add(e));
        const name = `kaonaplayer.${exts[0]}`;
        out.push([
            '        <uap:Extension Category="windows.fileTypeAssociation">',
            `          <uap:FileTypeAssociation Name="${xml(name)}">`,
            `            <uap:DisplayName>${xml(String(a.description || a.name || exts[0]).slice(0, 200))}</uap:DisplayName>`,
            '            <uap:SupportedFileTypes>',
            ...exts.map((e) => `              <uap:FileType>.${e}</uap:FileType>`),
            '            </uap:SupportedFileTypes>',
            '          </uap:FileTypeAssociation>',
            '        </uap:Extension>',
        ].join('\n'));
    }
    return out.join('\n');
}

/** Schémas du lien profond (plugins.deep-link.desktop.schemes) → uap:Protocol : `kaoluplayer:` et les plus anciens arrivent en argument. */
export function protocols(schemes) {
    return [...new Set((schemes || []).map((s) => String(s).toLowerCase()))]
        .filter((s) => /^[a-z][a-z0-9.+-]{1,38}$/.test(s))
        .map((s) => [
            '        <uap:Extension Category="windows.protocol">',
            `          <uap:Protocol Name="${xml(s)}">`,
            '            <uap:DisplayName>Kaolu Player</uap:DisplayName>',
            '          </uap:Protocol>',
            '        </uap:Extension>',
        ].join('\n'))
        .join('\n');
}

export function renderManifest(template, values) {
    // Le commentaire d'en-tête du modèle (qui cite les {{JETONS}}) ne va pas dans le paquet.
    const body = template.replace(/<!--[\s\S]*?-->\s*/, '');
    return body.replace(/\{\{([A-Z_]+)\}\}/g, (all, key) => {
        if (!(key in values)) throw new Error(`jeton inconnu dans AppxManifest.xml : ${all}`);
        return values[key];
    });
}

/** Dossier du SDK Windows le plus récent qui contient makeappx.exe et makepri.exe (x64). */
function findSdkBin() {
    if (process.env.WINDOWS_SDK_BIN) return process.env.WINDOWS_SDK_BIN;
    const base = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Windows Kits', '10', 'bin');
    if (!fs.existsSync(base)) return '';
    const versions = fs.readdirSync(base).filter((d) => /^10\.\d+\.\d+\.\d+$/.test(d))
        .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    for (const v of versions) {
        const dir = path.join(base, v, 'x64');
        if (['makeappx.exe', 'makepri.exe'].every((t) => fs.existsSync(path.join(dir, t)))) return dir;
    }
    return '';
}

// No child gets a release key or a publication token: the build runs the code of every dependency.
function run(exe, args, label, env = process.env) {
    const res = spawnSync(exe, args, { cwd: root, stdio: 'inherit', env: withoutPublishSecrets(env) });
    if (res.status !== 0) fail(`${label} a échoué (code ${res.status ?? res.error?.message})`);
}

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));

async function main() {
    if (process.platform !== 'win32') fail('le paquet MSIX se construit sous Windows (SDK Windows 10/11 requis).');

    const music = readJson('src-tauri/tauri.conf.json');
    const player = readJson('src-tauri/tauri.player.conf.json');
    const playerWin = readJson('src-tauri/tauri.player.windows.conf.json');
    const semver = opt('version') || music.version;
    const version = msixVersion(semver);

    const identityName = opt('identity-name', 'KAONA_MSIX_IDENTITY_NAME') || STORE_IDENTITY.name;
    const publisher = opt('publisher', 'KAONA_MSIX_PUBLISHER') || STORE_IDENTITY.publisher;
    const publisherDisplayName = opt('publisher-display-name', 'KAONA_MSIX_PUBLISHER_DISPLAY_NAME') || STORE_IDENTITY.publisherDisplayName;
    const storeIdentity = identityName === STORE_IDENTITY.name && publisher === STORE_IDENTITY.publisher;
    if (!validIdentityName(identityName)) fail(`Identity Name invalide : ${identityName}`);
    if (!/^CN=/.test(publisher)) fail(`Publisher doit commencer par CN= (valeur de Partner Center) : ${publisher}`);

    const sdk = findSdkBin();
    if (!sdk) fail('SDK Windows introuvable (makeappx.exe + makepri.exe). Installer le Windows SDK ou définir WINDOWS_SDK_BIN.');

    // 1. Exécutable de release du Player (les deux cadres embarqués), sans installeur : le NSIS n'est pas touché.
    const exeName = `${playerWin.mainBinaryName || 'kaolu-player'}.exe`;
    const targetDir = path.resolve(root, 'src-tauri', process.env.CARGO_TARGET_DIR || 'target');
    const exePath = path.join(targetDir, 'release', exeName);
    if (!flag('skip-build')) {
        // Les adresses du Jellyfin et du Seerr par défaut viennent de video/.env.local (servers-env.mjs).
        requireServersEnv(path.resolve(process.env.KAONA_VIDEO_DIR || path.join(root, 'video')), { who: 'build-msix' });
        console.log('→ Kaona Video (vendor-video.mjs), puis les deux cadres (build-player.mjs --platform windows)…');
        run(process.execPath, [path.join(root, 'scripts/vendor-video.mjs')], 'vendor-video');
        run(process.execPath, [path.join(root, 'scripts/build-player.mjs'), '--platform', 'windows'], 'build-player');
        const made = readJson('dist-player/player-build.json');
        if (made.platform !== 'windows' || !made.tauriAlias || made.selftest) fail('dist-player/ n’est pas un assemblage Windows sans auto-test');
        if (made.video.servers !== true) fail('dist-player/ : Kaona Video construit sans ses adresses de serveur (video/.env.local)');
        console.log('→ Exécutable de release (tauri build --no-bundle, configs du Player)…');
        run(process.execPath, [
            path.join(root, 'node_modules/@tauri-apps/cli/tauri.js'),
            'build', '--no-bundle',
            '--config', path.join(root, 'src-tauri/tauri.player.conf.json'),
            '--config', path.join(root, 'src-tauri/tauri.player.windows.conf.json'),
            '--config', JSON.stringify({ version: semver }),
            ...localConfigArgs(root, 'player'),
        ], 'tauri build', localEnv(root));
    }
    if (!fs.existsSync(exePath)) fail(`exécutable absent : ${exePath} (lancer sans --skip-build)`);

    // 2. Dossier de préparation : l'exe, lib\ à côté (lecture seule dans WindowsApps : rien n'y est écrit), Assets\.
    const work = path.join(targetDir, 'msix');
    const stage = path.join(work, 'stage');
    fs.rmSync(stage, { recursive: true, force: true });
    fs.mkdirSync(path.join(stage, 'Assets'), { recursive: true });
    fs.mkdirSync(path.join(stage, 'lib'), { recursive: true });
    fs.copyFileSync(exePath, path.join(stage, exeName));
    const libDir = path.join(root, 'src-tauri', 'lib');
    for (const f of REQUIRED_LIB) {
        if (!fs.existsSync(path.join(libDir, f))) fail(`src-tauri/lib/${f} manque : node scripts/vendor-video.mjs (npm run setup:tools dans Kaona Video)`);
    }
    for (const f of fs.readdirSync(libDir)) {
        if (fs.statSync(path.join(libDir, f)).isFile()) fs.copyFileSync(path.join(libDir, f), path.join(stage, 'lib', f));
    }
    // Les notices du code tiers et les textes de leurs licences, comme dans l'installateur (bundle.resources).
    fs.copyFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), path.join(stage, 'THIRD-PARTY-NOTICES.md'));
    fs.copyFileSync(path.join(root, 'NOTICE'), path.join(stage, 'NOTICE'));
    fs.cpSync(path.join(root, 'licenses'), path.join(stage, 'licenses'), { recursive: true });
    const assetsDir = path.join(root, 'src-tauri', 'msix', 'Assets');
    const assets = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.png'));
    if (!assets.length) fail('aucun asset dans src-tauri/msix/Assets (python scripts/make-msix-assets.py)');
    for (const f of assets) fs.copyFileSync(path.join(assetsDir, f), path.join(stage, 'Assets', f));

    // 3. Manifeste.
    const languages = manifestLanguages(fs.readFileSync(path.join(root, 'src', 'app', 'i18n.js'), 'utf8'));
    const description = 'Music and video player: local files, Jellyfin, Subsonic and your Kaolu Account, in one app.';
    const manifest = renderManifest(
        fs.readFileSync(path.join(root, 'src-tauri', 'msix', 'AppxManifest.xml'), 'utf8'),
        {
            IDENTITY_NAME: xml(identityName),
            PUBLISHER: xml(publisher),
            PUBLISHER_DISPLAY_NAME: xml(publisherDisplayName),
            VERSION: version,
            EXECUTABLE: xml(exeName),
            DESCRIPTION: xml(description),
            RESOURCES: languages.map((l) => `    <Resource Language="${l}" />`).join('\n'),
            PROTOCOLS: protocols(playerWin.plugins?.['deep-link']?.desktop?.schemes),
            FILE_TYPE_ASSOCIATIONS: fileTypeAssociations(playerWin.bundle?.fileAssociations),
        },
    );
    fs.writeFileSync(path.join(stage, 'AppxManifest.xml'), manifest, 'utf8');

    // 4. Index des ressources (resources.pri) : relie Assets\X.png à ses variantes scale-/targetsize-.
    const priConfig = path.join(work, 'priconfig.xml');
    run(path.join(sdk, 'makepri.exe'), ['createconfig', '/cf', priConfig, '/dq', languages.join('_'), '/pv', '10.0.0', '/o'], 'makepri createconfig');
    // Paquet unique (pas de .msixbundle) : toutes les variantes restent dans resources.pri.
    fs.writeFileSync(priConfig, fs.readFileSync(priConfig, 'utf8').replace(/\s*<packaging>[\s\S]*?<\/packaging>/, ''), 'utf8');
    run(path.join(sdk, 'makepri.exe'), ['new', '/pr', stage, '/cf', priConfig, '/mn', path.join(stage, 'AppxManifest.xml'), '/of', path.join(stage, 'resources.pri'), '/o'], 'makepri new');

    // 5. Paquet.
    const out = opt('out') || path.join(targetDir, 'release', 'bundle', 'msix', `${player.productName}_${semver}_x64.msix`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    run(path.join(sdk, 'makeappx.exe'), ['pack', '/o', '/h', 'SHA256', '/d', stage, '/p', out], 'makeappx pack');

    // 6. Signature locale facultative (installation de test). Le Store re-signe le paquet soumis.
    const pfx = opt('pfx');
    if (pfx) {
        const pwd = opt('pfx-password', 'KAONA_MSIX_PFX_PASSWORD');
        run(path.join(sdk, 'signtool.exe'), ['sign', '/fd', 'SHA256', '/f', pfx, ...(pwd ? ['/p', pwd] : []), out], 'signtool sign');
    }

    const sha = crypto.createHash('sha256').update(fs.readFileSync(out)).digest('hex');
    console.log(`\n✓ Paquet MSIX : ${out}`);
    console.log(`  Version ${semver} → ${version} · ${identityName} · ${publisher} · ${languages.length} langues · SHA-256 ${sha}`);
    if (!storeIdentity) console.log(`  ⚠ Identité différente de celle de Partner Center (${STORE_IDENTITY.name}, ${STORE_IDENTITY.publisher}) : Partner Center refusera ce paquet.`);
    if (!pfx) console.log('  Non signé : à soumettre tel quel à Partner Center (le Store signe), ou --pfx pour un test local.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch((e) => fail(e?.message || String(e)));
}
