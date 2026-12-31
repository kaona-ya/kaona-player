// Where the release scripts publish (scripts/publish-target.mjs): the admin address only when asked, the public
// address otherwise; reads and links always on the public address; one token per channel before the shared one;
// every value from the environment (NAME or the file named by NAME_FILE), never from a default place; an admin
// address written wrong or silent stops the script. No network: fake fetches and fake files. Run by check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { publishTarget, checkAdminUrl, describeTarget, ensureReachable, putUpdate, envValue, loadUpdaterKey, missingTokenMessage, missingKeyMessage, signingKeyVarsIn, withoutPublishSecrets, dropPublishSecrets, buildKeyMessage, channelToken, SIGNING_KEY_VARS, updateBases, onlineFileProblem } from './publish-target.mjs';
import { signedVersion, signedVersionProblem } from './signed-version.mjs';
import { openPrivateKey, signUpdate, signatureProblem, updateSignature } from './update-signature.mjs';
import { releaseKey, signedApk } from './android-sign.mjs';

const ADMIN = 'https://admin.example.net:8443';
// The public address has no default: the tests give one, as the environment does.
const PUBLIC_API = 'https://api.example.com';
const pt = (o) => publishTarget({ ...o, env: { KAONA_API: PUBLIC_API, ...(o.env || {}) } });
// A fake file system: the path's content, null when it does not exist (as readText).
const files = (map) => (name) => (name in map ? map[name] : null);


// An updater key pair made for the test, in the format of `tauri signer generate`.
function inventedKey(password) {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
    const seed = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32), raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
    const id = crypto.randomBytes(8), salt = crypto.randomBytes(32), cost = Buffer.alloc(16);
    cost.writeBigUInt64LE(524288n, 0); cost.writeBigUInt64LE(16777216n, 8); // N 16384, r 8, p 1
    const secret = Buffer.concat([id, seed, raw, Buffer.alloc(32)]);
    const stream = crypto.scryptSync(password, salt, secret.length, { N: 16384, r: 8, p: 1 });
    const text = (b) => Buffer.from(`untrusted comment: essai\n${b.toString('base64')}\n`).toString('base64');
    return { key: text(Buffer.concat([Buffer.from('EdScB2'), salt, cost, secret.map((b, i) => b ^ stream[i])])), pub: text(Buffer.concat([Buffer.from('Ed'), id, raw])) };
}

export async function publishTargetTests(test) {
    await test('publication : sans KAONA_API_ADMIN_URL, adresse publique ; le jeton commun par sa variable ou son fichier', () => {
        const t = pt({ app: 'player', env: { KAONA_UPDATES_TOKEN_FILE: '/run/jeton' }, readFile: files({ '/run/jeton': 'commun\n' }) });
        assert.deepEqual(t, { app: 'player', putBase: PUBLIC_API, readBase: PUBLIC_API, token: 'commun', via: 'public' });
        const custom = pt({ app: 'root', env: { KAONA_API: 'http://127.0.0.1:8080/', KAONA_UPDATES_TOKEN: 'env' }, readFile: files({}) });
        assert.equal(custom.putBase, 'http://127.0.0.1:8080', 'KAONA_API seul garde son rôle');
        assert.equal(custom.readBase, 'http://127.0.0.1:8080');
        assert.equal(custom.token, 'env');
        assert.match(describeTarget(t), /adresse publique/);
    });

    await test('publication : sans KAONA_API le script s’arrête, aucune adresse par défaut', () => {
        assert.throws(() => publishTarget({ app: 'player', env: {}, readFile: files({}) }), /KAONA_API absent/);
    });

    await test('publication : rien n’est lu d’un emplacement par défaut', () => {
        const asked = [];
        const t = pt({ app: 'video', env: {}, readFile: (name) => { asked.push(name); return 'ne doit pas servir'; } });
        assert.deepEqual(asked, [], 'aucun fichier lu sans variable _FILE');
        assert.equal(t.token, '');
        assert.equal(t.via, 'public');
        assert.throws(() => envValue('KAONA_UPDATES_TOKEN', { env: { KAONA_UPDATES_TOKEN_FILE: '/absent' }, readFile: files({}) }), /KAONA_UPDATES_TOKEN_FILE : fichier illisible/);
        assert.equal(envValue('X', { env: { X: ' direct ', X_FILE: '/f' }, readFile: files({ '/f': 'fichier' }) }), 'direct', 'la variable avant son fichier');
        assert.match(missingTokenMessage('player'), /KAONA_UPDATES_TOKEN_PLAYER, KAONA_UPDATES_TOKEN_PLAYER_FILE, KAONA_UPDATES_TOKEN ou KAONA_UPDATES_TOKEN_FILE/);
    });

    await test('publication : la clé de l’updater vient de TAURI_SIGNING_PRIVATE_KEY ou du fichier nommé, jamais d’ailleurs', () => {
        const none = {};
        assert.equal(loadUpdaterKey(none, { readFile: () => { throw new Error('ne doit pas lire'); } }), '');
        const env = { KAONA_UPDATE_SIGNING_KEY: '/k/updater.key', TAURI_SIGNING_PRIVATE_KEY_PASSWORD_FILE: '/k/pw' };
        assert.equal(loadUpdaterKey(env, { readFile: files({ '/k/updater.key': 'CLE\n', '/k/pw': 'mdp\n' }) }), 'KAONA_UPDATE_SIGNING_KEY');
        assert.equal(env.TAURI_SIGNING_PRIVATE_KEY, 'CLE');
        assert.equal(env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD, 'mdp');
        const video = { KAONA_VIDEO_UPDATE_SIGNING_KEY: '/k/video.key', TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '' };
        assert.equal(loadUpdaterKey(video, { keyVar: 'KAONA_VIDEO_UPDATE_SIGNING_KEY', readFile: files({ '/k/video.key': 'V' }) }), 'KAONA_VIDEO_UPDATE_SIGNING_KEY');
        assert.equal(video.TAURI_SIGNING_PRIVATE_KEY_PASSWORD, '', 'un mot de passe vide est permis');
        assert.throws(() => loadUpdaterKey({ KAONA_UPDATE_SIGNING_KEY: '/absent' }, { readFile: files({}) }), /fichier de clé illisible/);
        assert.match(missingKeyMessage(), /TAURI_SIGNING_PRIVATE_KEY, ou KAONA_UPDATE_SIGNING_KEY/);
    });

    await test('publication : construction sans clé, et aucun secret de publication pour un enfant qui ne signe ni n’envoie', () => {
        for (const name of SIGNING_KEY_VARS) assert.deepEqual(signingKeyVarsIn({ [name]: 'valeur-inventee' }), [name]);
        assert.deepEqual(signingKeyVarsIn({ tauri_signing_private_key: 'x' }), ['tauri_signing_private_key'], 'quelle que soit la casse');
        assert.deepEqual(signingKeyVarsIn({ TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '', PATH: '/bin' }), []);
        assert.ok(!buildKeyMessage(signingKeyVarsIn({ TAURI_SIGNING_PRIVATE_KEY_PASSWORD: 'valeur-inventee' })).includes('valeur-inventee'), 'les noms seuls');
        const env = { PATH: '/bin', KAONA_API: PUBLIC_API, KAONA_UPDATE_SIGNING_KEY: '/k', Kaona_Updates_Token_Root: 't', KAONA_UPDATES_TOKEN_FILE: '/j', KAONA_API_ADMIN_URL_FILE: '/a', KAONA_ANDROID_KEYSTORE: '/s', KAONA_ANDROID_KEY_ALIAS: 'a' };
        for (const name of ['TAURI_PRIVATE_KEY', 'TAURI_KEY_PASSWORD', 'KAONA_ANDROID_KEYSTORE_PASSWORD', 'KAONA_ANDROID_KEYSTORE_PASSWORD_FILE']) { assert.ok(SIGNING_KEY_VARS.includes(name), name); env[name] = 'x'; }
        assert.deepEqual(withoutPublishSecrets(env), { PATH: '/bin', KAONA_API: PUBLIC_API });
        dropPublishSecrets(env);
        assert.deepEqual(env, { PATH: '/bin', KAONA_API: PUBLIC_API }, 'retirés de l’environnement lui-même');
    });

    await test('publication : le jeton peut n’être lu qu’au moment d’envoyer, par sa variable ou son fichier', () => {
        const env = { KAONA_UPDATES_TOKEN_ROOT_FILE: '/run/jeton' };
        const early = pt({ app: 'root', env, withToken: false, readFile: () => { throw new Error('ne doit pas lire'); } });
        assert.equal(early.token, '');
        assert.equal(channelToken({ app: 'root', env, readFile: files({ '/run/jeton': 'racine\n' }) }), 'racine');
        assert.equal(channelToken({ app: 'root', env: {}, readFile: files({}) }), '');
    });

    await test('publication : release-desktop ne construit pas avec la clé, ne la donne qu’au signataire, lit le jeton après', () => {
        const src = fs.readFileSync(new URL('./release-desktop.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
        assert.match(src, /if \(!prebuilt\) \{\n\s+const present = signingKeyVarsIn\(env\);/);
        assert.match(src, /createUpdaterArtifacts: false \} \}\)\], \{ cwd: root, env: withoutPublishSecrets\(env\)/);
        assert.equal((src.match(/updateSignatureOrExit\(/g) || []).length, 1);
        assert.ok(src.indexOf("tokenOrExit('root', env)") > src.indexOf("args.has('--dry-run')) {"), 'le jeton après la sortie de l’essai à blanc');
        const linux = fs.readFileSync(new URL('./release-linux.mjs', import.meta.url), 'utf8');
        assert.match(linux, /signingKeyVarsIn\(process\.env\)/);
        assert.doesNotMatch(linux, /spawnSync\([^\n]*release-desktop/, 'la construction Linux ne signe pas');
    });

    await test('publication : Kaona Player et Kaona Video se construisent sans la clé, un seul script les signe et les envoie', () => {
        const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
        // The two that sign: as release-desktop.mjs.
        for (const [f, app] of [['scripts/release-player.mjs', 'player'], ['video/scripts/release-desktop.mjs', 'video']]) {
            const src = read(f);
            assert.match(src, /if \(!prebuilt\) \{\n(?:[^\n]*\n)?\s+const present = signingKeyVarsIn\((?:env|process\.env)\);/, f + ' : refuse la clé pour construire');
            assert.match(src, /createUpdaterArtifacts: false \}/, f);
            assert.doesNotMatch(src, /createUpdaterArtifacts: true/, f);
            assert.doesNotMatch(src, /\benv, stdio/, f + ' : aucun enfant ne reçoit l’environnement entier');
            assert.equal((src.match(/updateSignatureOrExit\(/g) || []).length, 1, f);
            assert.ok(src.indexOf(`tokenOrExit('${app}', env)`) > src.indexOf('(essai : rien n’est envoyé)'), f + ' : le jeton après la sortie de l’essai à blanc');
        }
        // Kaona Music and Kaona Player share the updater's key: neither channel takes the other's file.
        const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/TOKEN|SIGNING|KAONA/i.test(k)));
        for (const [f, name] of [['scripts/release-player.mjs', 'Kaona Music_1.0.0_x64-setup.exe'], ['scripts/release-desktop.mjs', 'Kaona Player_1.0.0_x64-setup.exe'], ['scripts/release-desktop.mjs', 'Kaolu Player_1.0.0_x64-setup.exe'], ['scripts/release-desktop.mjs', 'KaoPlayer_1.0.0_windows-x86_64.exe'], ['scripts/release-desktop.mjs', 'KaoluPlayer_1.0.0_windows-x86_64.exe']]) {
            const r = spawnSync(process.execPath, [fileURLToPath(new URL('../' + f, import.meta.url)), `--artifact=${name}`, '--dry-run', '--target=windows-x86_64'], { encoding: 'utf8', timeout: 20000, env: { ...clean, KAONA_API: PUBLIC_API } });
            assert.equal(r.status, 1, f);
            assert.match(r.stderr, /n’est pas un fichier de (?:Kaolu Player|Kaona Music)/, f);
        }
        // The ones that only build: no key, no token, nothing sent.
        for (const f of ['scripts/release-player-linux.mjs', 'scripts/release-player-macos.mjs', 'scripts/release-player-macos-build.mjs']) {
            const src = read(f);
            assert.match(src, /signingKeyVarsIn\(/, f + ' : refuse la clé');
            assert.match(src, /const env = withoutPublishSecrets\(/, f);
            assert.doesNotMatch(src, /updateSignature|tokenOrExit|targetOrExit|createUpdaterArtifacts: true|method: 'PUT'/, f + ' : ni signature ni envoi');
        }
        {
            const guard = read('video/scripts/garde-publication.mjs');
            assert.match(guard, /const env = withoutPublishSecrets\(process\.env\);/);
            assert.equal((guard.match(/spawnSync\(/g) || []).length, (guard.match(/encoding: 'utf8', env \}/g) || []).length, 'la garde lance tout sans secret');
        }
        for (const f of ['scripts/release-player-macos.command', 'scripts/release-macos.command']) {
            const command = read(f);
            for (const name of SIGNING_KEY_VARS) assert.match(command, new RegExp(` ${name}[ ;]`), `${f} connaît ${name}`);
            const unset = command.indexOf("unset -m 'KAONA_UPDATES_TOKEN*' 'KAONA_API_ADMIN_URL*' 'KAONA_ANDROID_KEY*'");
            assert.ok(unset > 0 && unset < command.indexOf('npm ci --no-audit'), f + ' : avant npm ci');
        }
    });

    await test('publication : aucun script ne signe avec un outil de node_modules, ni ne donne la clé à un autre processus', () => {
        const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
        for (const f of ['scripts/release-desktop.mjs', 'scripts/release-player.mjs', 'video/scripts/release-desktop.mjs', 'video/scripts/release-macos.mjs']) {
            const src = read(f);
            assert.match(src, /import \{ updateSignatureOrExit \} from '(\.\/|\.\.\/\.\.\/scripts\/)update-signature\.mjs';/, f);
            assert.match(src, /updateSignatureOrExit\(\{[^\n]*pubkey: conf\.plugins\.updater\.pubkey/, f + ' : vérifié avec la clé publique de l’app');
            assert.doesNotMatch(src, /signer['"]?,? ?['"]?sign|signerEnv/, f);
        }
        for (const f of ['scripts/update-signature.mjs', 'scripts/android-sign.mjs', 'scripts/signed-version.mjs', 'scripts/publish-target.mjs']) {
            for (const [, from] of read(f).matchAll(/^import [^\n]* from '([^']+)';/gm)) assert.match(from, /^(node:|\.\/)/, `${f} : ${from}`);
        }
        assert.doesNotMatch(read('scripts/update-signature.mjs'), /child_process/);
        const all = read('scripts/release-all.mjs');
        assert.ok(all.indexOf('signingKeyVarsIn(localEnv(root))') > 0 && all.indexOf('signingKeyVarsIn(localEnv(root))') < all.indexOf('spawnSync('), 'release-all refuse avant de lancer quoi que ce soit');
        assert.equal((all.match(/process\.env[,)} ]/g) || []).length, 1, 'release-all : process.env entier seulement pour en faire la copie des enfants');
        for (const f of ['scripts/release-android.mjs', 'video/scripts/release-android.mjs']) {
            const src = read(f);
            assert.match(src, /if \(!prebuilt\) \{\n\s+const present = signingKeyVarsIn\(/, f);
            assert.match(src, /dropPublishSecrets\(process\.env\);/, f);
            assert.match(src, /\.\.\.childEnv,\s+GRADLE_OPTS/, f + ' : Gradle sans secret');
            assert.ok(src.indexOf('signedApk(given') > src.indexOf("'android', 'build'"), f);
            assert.ok(src.indexOf('tokenOrExit(') > src.lastIndexOf('if (dry) {'), f + ' : le jeton juste avant l’envoi');
        }
    });

    await test('construction : tauri.mjs, build-msix, build-player et player-sim-build ne transmettent ni clé ni jeton', () => {
        const read = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
        assert.match(read('./build-msix.mjs'), /spawnSync\(exe, args, \{ cwd: root, stdio: 'inherit', env: withoutPublishSecrets\(env\) \}\)/);
        assert.equal((read('./build-msix.mjs').match(/spawnSync\(/g) || []).length, 1, 'build-msix lance tout par run()');
        assert.match(read('./build-player.mjs'), /function buildEnv\(\) \{\n\s+const env = withoutPublishSecrets\(process\.env\);/);
        assert.match(read('./player-sim-build.mjs'), /env: \{ \.\.\.withoutPublishSecrets\(process\.env\)/);
        // tauri.mjs, run with a fake CLI that prints the names it gets.
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaona-tauri-'));
        try {
            const cli = path.join(dir, 'node_modules/@tauri-apps/cli');
            fs.mkdirSync(cli, { recursive: true });
            fs.mkdirSync(path.join(dir, 'scripts'));
            for (const f of ['tauri.mjs', 'local-config.mjs', 'publish-target.mjs']) fs.copyFileSync(new URL('./' + f, import.meta.url), path.join(dir, 'scripts', f));
            fs.writeFileSync(path.join(cli, 'tauri.js'), 'console.log(JSON.stringify(Object.keys(process.env)));');
            // One of them from .env.local, the others from the shell.
            fs.writeFileSync(path.join(dir, '.env.local'), 'KAONA_UPDATES_TOKEN_PLAYER=invente\nKAONA_EMBED_HOSTS=example.com\n');
            const secret = { TAURI_SIGNING_PRIVATE_KEY: 'x', KAONA_UPDATES_TOKEN: 'x', KAONA_ANDROID_KEYSTORE_PASSWORD: 'x', KAONA_API_ADMIN_URL: 'x' };
            const names = (...args) => JSON.parse(spawnSync(process.execPath, [path.join(dir, 'scripts/tauri.mjs'), ...args], { encoding: 'utf8', timeout: 20000, env: { ...process.env, ...secret } }).stdout);
            for (const args of [['build'], ['android', 'build'], ['dev']]) {
                const got = names(...args);
                assert.ok(got.includes('KAONA_EMBED_HOSTS'), 'les autres réglages passent');
                assert.deepEqual(got.filter((n) => n in secret || n.startsWith('KAONA_UPDATES_TOKEN')), [], args.join(' '));
            }
            assert.ok(names('signer', 'sign').includes('TAURI_SIGNING_PRIVATE_KEY'), 'signer garde la clé');
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    });

    await test('mises à jour : signature faite et vérifiée sans outil externe, .sig déjà là vérifiée avant d’être réutilisée', () => {
        const { key, pub } = inventedKey('essai');
        const bytes = Buffer.from('un installeur inventé');
        const sig = signUpdate(bytes, { name: 'a.exe', version: '1.2.3', privateKey: openPrivateKey(key, 'essai'), now: 5000 });
        assert.match(Buffer.from(sig, 'base64').toString(), /\ntrusted comment: timestamp:5\tfile:a\.exe\tversion:1\.2\.3\n/);
        assert.equal(signatureProblem(bytes, sig, pub), '');
        assert.match(signatureProblem(Buffer.from('autre'), sig, pub), /ne correspond pas/);
        assert.match(signatureProblem(bytes, sig, inventedKey('x').pub), /autre clé/);
        const renamed = Buffer.from(Buffer.from(sig, 'base64').toString().replace('version:1.2.3', 'version:9.9.9')).toString('base64');
        assert.match(signatureProblem(bytes, renamed, pub), /commentaire signé faux/);
        assert.match(signatureProblem(bytes, '', pub), /inattendu|illisible/);
        assert.throws(() => openPrivateKey(key, 'faux'), /mot de passe/);
        assert.throws(() => openPrivateKey('pas une clé', ''), /illisible/);
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaona-sig-'));
        try {
            const file = path.join(dir, 'a.exe');
            fs.writeFileSync(file, bytes);
            const o = { file, bytes, version: '1.2.3', pubkey: pub, log: () => {} };
            const env = { TAURI_SIGNING_PRIVATE_KEY: key, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: 'essai' };
            assert.throws(() => updateSignature({ ...o, env: {} }), /clé de signature des mises à jour absente/);
            assert.throws(() => updateSignature({ ...o, env, pubkey: inventedKey('x').pub }), /n’est pas celle de l’app/);
            assert.ok(!fs.existsSync(file + '.sig'), 'rien d’écrit sur un refus');
            const made = updateSignature({ ...o, env });
            assert.equal(updateSignature({ ...o, env: {} }), made, 'réutilisée sans clé');
            assert.throws(() => updateSignature({ ...o, env, bytes: Buffer.from('autre') }), /déjà là, refusée : ne correspond pas au fichier/);
            assert.throws(() => updateSignature({ ...o, env, version: '1.2.4' }), /liée à la version 1\.2\.3/);
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    });

    await test('Android : la clé de l’APK vient de l’environnement seul, ce qui manque est nommé', () => {
        const store = fileURLToPath(import.meta.url); // any file that exists
        assert.throws(() => releaseKey({}), /KAONA_ANDROID_KEYSTORE /);
        assert.throws(() => releaseKey({ KAONA_ANDROID_KEYSTORE: store }), /KAONA_ANDROID_KEYSTORE_PASSWORD/);
        assert.throws(() => releaseKey({ KAONA_ANDROID_KEYSTORE: store, KAONA_ANDROID_KEYSTORE_PASSWORD: 'x' }), /KAONA_ANDROID_KEY_ALIAS/);
        assert.deepEqual(releaseKey({ KAONA_ANDROID_KEYSTORE: store, KAONA_ANDROID_KEYSTORE_PASSWORD: 'x', KAONA_ANDROID_KEY_ALIAS: 'a' }), { store, password: 'x', alias: 'a' });
        assert.throws(() => signedApk('app-unsigned.apk', {}), /KAONA_ANDROID_KEYSTORE/);
    });

    // The real scripts, run with an invented key: refused before anything is built.
    await test('publication : lancés avec une clé dans l’environnement, les scripts refusent de construire', () => {
        const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/TOKEN|SIGNING|KAONA/i.test(k)));
        for (const f of ['scripts/release-player.mjs', 'scripts/release-player-linux.mjs', 'scripts/release-player-macos.mjs', 'video/scripts/release-desktop.mjs', 'scripts/release-all.mjs', 'scripts/release-android.mjs', 'video/scripts/release-android.mjs']) {
            // Elsewhere than on Windows, the platform check comes first.
            const r = spawnSync(process.execPath, [fileURLToPath(new URL('../' + f, import.meta.url))], { encoding: 'utf8', timeout: 20000, env: { ...clean, KAONA_API: PUBLIC_API, KAONA_MAC_HOST: 'mac.example', KAONA_MAC_DIR: 'dossier', KAONA_LINUX_HOST: 'linux.example', TAURI_SIGNING_PRIVATE_KEY: 'cle-inventee' } });
            assert.equal(r.status, 1, f);
            if (process.platform === 'win32') assert.match(r.stderr, /TAURI_SIGNING_PRIVATE_KEY/, f);
            assert.ok(!(r.stdout + r.stderr).includes('cle-inventee'), f + ' : jamais sa valeur');
        }
    });

    await test('publication : KAONA_API_ADMIN_URL envoie par le port admin, la lecture reste publique', () => {
        const t = pt({ app: 'player', env: { KAONA_API_ADMIN_URL: ADMIN + '/', KAONA_UPDATES_TOKEN: 'commun' }, readFile: files({}) });
        assert.equal(t.putBase, ADMIN);
        assert.equal(t.readBase, PUBLIC_API, 'ce que les applis installées liront, et les liens montrés');
        assert.equal(t.via, 'admin');
        // The same from files named by the environment (a machine that keeps them apart).
        const fromFile = pt({ app: 'video', env: { KAONA_API_ADMIN_URL_FILE: '/run/admin', KAONA_UPDATES_TOKEN_FILE: '/run/jeton' }, readFile: files({ '/run/admin': ADMIN, '/run/jeton': 'jeton-secret' }) });
        assert.equal(fromFile.putBase, ADMIN);
        assert.ok(!describeTarget(fromFile).includes('jeton-secret'), 'jamais le jeton à l’écran');
        assert.match(describeTarget(fromFile), /adresse admin https:\/\/admin\.example\.net:8443/);
    });

    await test('publication : un jeton par appli avant le jeton commun', () => {
        const env = { KAONA_UPDATES_TOKEN: 'commun', KAONA_UPDATES_TOKEN_PLAYER: 'player-env' };
        assert.equal(pt({ app: 'player', env, readFile: files({}) }).token, 'player-env');
        assert.equal(pt({ app: 'video', env, readFile: files({}) }).token, 'commun', 'pas celui d’une autre appli');
        assert.equal(pt({ app: 'video', env: { ...env, KAONA_UPDATES_TOKEN_VIDEO_FILE: '/run/video' }, readFile: files({ '/run/video': 'video-fichier' }) }).token, 'video-fichier');
        assert.equal(pt({ app: 'root', env: {}, readFile: files({}) }).token, '', 'aucun : le script le dit et s’arrête');
    });

    await test('publication : une adresse admin mal écrite est refusée, jamais devinée', () => {
        assert.equal(checkAdminUrl(ADMIN + '/'), ADMIN);
        assert.equal(checkAdminUrl('http://127.0.0.1:8080'), 'http://127.0.0.1:8080', 'la machine elle-même');
        for (const bad of ['http://admin.example.net:8443', 'admin:8443', 'https://user:pw@admin.example:8443', 'https://admin.example:8443/v1/updates', 'ftp://admin.example']) {
            assert.throws(() => checkAdminUrl(bad), Error, bad);
            assert.throws(() => pt({ env: { KAONA_API_ADMIN_URL: bad }, readFile: files({}) }), Error, bad);
        }
    });

    await test('publication : KAONA_API mal écrite arrête le script, comme l’adresse admin', () => {
        assert.equal(pt({ env: { KAONA_API: PUBLIC_API + '/' }, readFile: files({}) }).readBase, PUBLIC_API);
        for (const bad of ['http://api.example.com', 'api.example.com', 'https://user:pw@api.example.com', 'https://api.example.com/v1', 'https://api.example.com/?a=1', 'ftp://api.example.com']) {
            assert.throws(() => pt({ env: { KAONA_API: bad }, readFile: files({}) }), /KAONA_API/, bad);
        }
    });

    await test('publication : le port admin muet arrête avant la construction, l’adresse publique n’est pas sondée', async () => {
        const admin = pt({ app: 'player', env: { KAONA_API_ADMIN_URL: ADMIN }, readFile: files({}) });
        const asked = [];
        assert.equal(await ensureReachable(admin, { fetchImpl: async (u) => { asked.push(u); return { status: 401 }; } }), true, 'une réponse HTTP suffit');
        assert.deepEqual(asked, [ADMIN + '/v1/updates/player/manifest']);
        await assert.rejects(() => ensureReachable(admin, { fetchImpl: async () => { throw new TypeError('fetch failed'); } }), /ne répond pas[\s\S]*joignable d’ici/);
        const pub = pt({ app: 'root', env: {}, readFile: files({}) });
        assert.equal(await ensureReachable(pub, { fetchImpl: async () => { throw new Error('ne doit pas être appelé'); } }), true);
    });

    await test('publication : PUT par l’adresse d’envoi avec le jeton, l’erreur du serveur rendue', async () => {
        const t = pt({ app: 'player', env: { KAONA_API_ADMIN_URL: ADMIN, KAONA_UPDATES_TOKEN_PLAYER: 'p' }, readFile: files({}) });
        const seen = [];
        await putUpdate(t, '/v1/updates/player/manifest', '{}', 'application/json', { fetchImpl: async (u, o) => { seen.push([u, o.method, o.redirect, o.headers.Authorization]); return { ok: true, text: async () => 'ok' }; } });
        assert.deepEqual(seen, [[ADMIN + '/v1/updates/player/manifest', 'PUT', 'error', 'Bearer p']]);
        await assert.rejects(() => putUpdate(t, '/v1/updates/player/manifest', '{}', 'application/json', { fetchImpl: async () => ({ ok: false, status: 403, text: async () => 'refusé' }) }), /HTTP 403 refusé/);
    });

    await test('publication Android : une version qui refuserait les fichiers en ligne ne part pas', async () => {
        const files = 'https://files.kaona.test';
        assert.deepEqual(updateBases({ KAONA_API: PUBLIC_API + '/', KAONA_UPDATE_FILES_URL: files }), [PUBLIC_API, files]);
        assert.deepEqual(updateBases({ KAONA_API: PUBLIC_API, KAONA_UPDATE_FILES_URL: PUBLIC_API }), [PUBLIC_API], 'un serveur à un seul nom');
        assert.throws(() => updateBases({ KAONA_API: PUBLIC_API }), /KAONA_UPDATE_FILES_URL absent/);
        assert.throws(() => updateBases({ KAONA_UPDATE_FILES_URL: files }), /KAONA_API absent/);
        assert.throws(() => updateBases({ KAONA_API: PUBLIC_API, KAONA_UPDATE_FILES_URL: 'files' }), /KAONA_UPDATE_FILES_URL/);
        for (const bad of ['http://127.0.0.1:8080', 'https://files.kaona.test:8443']) assert.throws(() => updateBases({ KAONA_API: PUBLIC_API, KAONA_UPDATE_FILES_URL: bad }), /sans port ni chemin/, bad);
        const asked = [];
        const online = (status, url) => ({ fetchImpl: async (u) => { asked.push(u); return { status, json: async () => ({ url }) }; } });
        const at = files + '/v1/updates/files/a.apk';
        assert.equal(await onlineFileProblem(PUBLIC_API, 'android/aarch64', [PUBLIC_API, files], online(200, at)), '');
        assert.deepEqual(asked, [PUBLIC_API + '/v1/updates/android/aarch64/0.0.0']);
        assert.match(await onlineFileProblem(PUBLIC_API, 'android/aarch64', [PUBLIC_API], online(200, at)), /refuserait les fichiers en ligne/);
        assert.match(await onlineFileProblem(PUBLIC_API, 'android/aarch64', [PUBLIC_API, files], online(200, undefined)), /sans adresse/);
        assert.equal(await onlineFileProblem(PUBLIC_API, 'android/aarch64', [PUBLIC_API], online(204)), '', 'rien en ligne');
        assert.match(await onlineFileProblem(PUBLIC_API, 'android/aarch64', [PUBLIC_API], online(502)), /HTTP 502/);
        assert.match(await onlineFileProblem(PUBLIC_API, 'android/aarch64', [PUBLIC_API], { fetchImpl: async () => { throw new Error('coupé'); } }), /coupé/);
        for (const f of ['scripts/release-android.mjs', 'video/scripts/release-android.mjs']) {
            const src = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
            const seen = src.indexOf('await onlineFileProblem(');
            assert.ok(seen > 0 && seen < src.indexOf('= signedApk(') && seen < src.indexOf('tokenOrExit('), f + ' : avant de signer et d’envoyer');
            assert.match(src, /bases = updateBases\(/, f);
        }
    });

    await test('publication : chaque script envoie par publish-target.mjs, jamais une adresse admin dans un manifeste', () => {
        const scripts = ['scripts/release-android.mjs', 'scripts/release-desktop.mjs', 'scripts/release-player.mjs', 'video/scripts/release-android.mjs', 'video/scripts/release-desktop.mjs', 'video/scripts/release-macos.mjs'];
        for (const f of scripts) {
            const src = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
            assert.match(src, /import \{ targetOrExit, preflight(?:, [A-Za-z, ]+)? \} from '(\.\/|\.\.\/\.\.\/scripts\/)publish-target\.mjs';/, f);
            assert.match(src, /= targetOrExit\('(root|player|video)', (process\.env|env|secretEnv), \{ withToken: false \}\);/, f + ' : son canal');
            assert.match(src, /await preflight\(/, f + ' : le port admin sondé avant d’envoyer');
            assert.doesNotMatch(src, /fetch\(api \+ pathname, \{ method: 'PUT'/, f + ' : plus de PUT vers l’adresse de lecture');
            assert.doesNotMatch(src, /KAONA_API_ADMIN_URL \|\|/, f + ' : l’adresse admin ne se lit qu’à un endroit');
            const code = src.split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l)).join('\n');
            assert.doesNotMatch(src, /\.tauri\//, f + ' : aucun emplacement par défaut pour une clé ou un jeton');
            assert.doesNotMatch(code, /os\.homedir\(\)[^\n]*\.(key|password|txt|jks)['"`]/, f + ' : rien lu du dossier personnel');
            const puts = src.match(/method: 'PUT'/g) || [];
            assert.equal((src.match(/method: 'PUT',\s+redirect: 'error'/g) || []).length, puts.length, f + ' : aucun envoi ne suit une redirection');
            // Manifests name files only; kaona-api writes their address.
            assert.doesNotMatch(src, /platforms[^\n]*url:/, f);
        }
        // Every script that PUTs to /v1/updates is in the list above.
        const all = [...fs.readdirSync(new URL('./', import.meta.url)).filter((n) => /^release-.*\.mjs$/.test(n)).map((n) => 'scripts/' + n),
            ...fs.readdirSync(new URL('../video/scripts/', import.meta.url)).filter((n) => /^release-.*\.mjs$/.test(n)).map((n) => 'video/scripts/' + n)];
        for (const f of all) {
            const src = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
            if (/method: 'PUT'/.test(src)) assert.ok(scripts.includes(f), f + ' publie : il doit passer par publish-target.mjs');
        }
    });

    // Kaona Player's own token (KAONA_UPDATES_TOKEN_PLAYER) is read by every script that publishes to its channel,
    // and only by them; each script's channel is the one its addresses name.
    await test('publication : chaque script lit le jeton de son canal (KAONA_UPDATES_TOKEN_PLAYER pour Kaona Player), celui de ses adresses', () => {
        const channelOf = {
            'scripts/release-desktop.mjs': 'root', 'scripts/release-android.mjs': 'root',
            'scripts/release-player.mjs': 'player',
            'video/scripts/release-android.mjs': 'video', 'video/scripts/release-desktop.mjs': 'video', 'video/scripts/release-macos.mjs': 'video',
        };
        for (const [f, channel] of Object.entries(channelOf)) {
            const src = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
            const env = `KAONA_UPDATES_TOKEN_${channel.toUpperCase()}`;
            assert.match(src, new RegExp(`= targetOrExit\\('${channel}', `), `${f} : canal ${channel}`);
            // Every /v1/updates/… address of the script is its channel's (root: no channel segment).
            const paths = [...src.matchAll(/\/v1\/updates\/([a-z]+)\//g)].map((m) => m[1]).filter((s) => s !== 'files' && s !== 'manifest');
            if (channel === 'root') assert.deepEqual(paths, [], `${f} : adresses du canal principal seulement`);
            else {
                assert.ok(paths.length > 0, `${f} : publie sous /v1/updates/${channel}/`);
                assert.ok(paths.every((p) => p === channel), `${f} : ${paths.join(', ')}`);
            }
            // The message when no token is found names the channel's own first, and the header comment says so.
            assert.match(src, new RegExp(`tokenOrExit\\('${channel}', `), `${f} : message`);
            assert.ok(src.split(/\r?\n/).some((l) => /^\/\//.test(l) && l.includes(env)), `${f} : l’en-tête nomme ${env}`);
            // Never the token of another channel.
            for (const other of ['ROOT', 'PLAYER', 'VIDEO'].filter((o) => o !== channel.toUpperCase())) {
                assert.doesNotMatch(src, new RegExp(`KAONA_UPDATES_TOKEN_${other}\\b`), `${f} : pas le jeton ${other}`);
            }
        }
        // The CI only builds: no updater key, no publication token, no release script, no updater artifacts.
        const ci = fs.readFileSync(new URL('../.github/workflows/build.yml', import.meta.url), 'utf8');
        assert.doesNotMatch(ci, /TAURI_SIGNING|UPDATE_SIGNING_KEY|KAONA_UPDATES_TOKEN/, 'ni clé ni jeton en CI');
        assert.doesNotMatch(ci, /release-[a-z-]*\.mjs|tauri\.release\.conf|\/v1\/updates/, 'la CI ne publie rien');
    });
    // The apps refuse a signature that does not name the version announced (requireSignedVersion); the scripts
    // never publish one. A Mac or Linux archive signed without it would be refused.
    await test('mises à jour : chaque signature nomme sa version, les apps l’exigent, les scripts la vérifient avant d’envoyer', () => {
        const sig = (comment) => Buffer.from(`untrusted comment: signature from tauri secret key
RUQ=
trusted comment: ${comment}
QUJD
`).toString('base64');
        assert.equal(signedVersion(sig('timestamp:1796587951	file:Kaona Player_0.3.6_x64-setup.exe	version:0.3.6')), '0.3.6');
        assert.equal(signedVersion(sig('timestamp:1796588599	file:Kaona Player.app.tar.gz')), '', 'the Mac 0.3.6: none');
        assert.equal(signedVersion('not base64 at all ***'), '');
        assert.equal(signedVersionProblem(sig('timestamp:1	file:a	version:0.3.7'), '0.3.7'), '');
        assert.match(signedVersionProblem(sig('timestamp:1	file:a'), '0.3.7'), /ne nomme pas sa version/);
        assert.match(signedVersionProblem(sig('timestamp:1	file:a	version:0.3.6'), '0.3.7'), /liée à la version 0\.3\.6/);
        for (const f of ['src-tauri/tauri.conf.json', 'video/src-tauri/tauri.conf.json']) {
            const conf = JSON.parse(fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8'));
            assert.equal(conf.plugins.updater.requireSignedVersion, true, f);
        }
        for (const f of ['scripts/release-desktop.mjs', 'scripts/release-player.mjs', 'video/scripts/release-desktop.mjs', 'video/scripts/release-macos.mjs']) {
            const src = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
            assert.match(src, /updateSignatureOrExit\(\{[^\n]* version,/, f + ' : la signature nomme la version, vérifiée avant d’envoyer');
        }
    });
}
