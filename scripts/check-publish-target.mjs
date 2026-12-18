// Where the release scripts publish (scripts/publish-target.mjs): the admin address only when asked, the public
// address otherwise; reads and links always on the public address; one token per channel before the shared one;
// every value from the environment (NAME or the file named by NAME_FILE), never from a default place; an admin
// address written wrong or silent stops the script. No network: fake fetches and fake files. Run by check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { publishTarget, checkAdminUrl, describeTarget, ensureReachable, putUpdate, envValue, loadUpdaterKey, missingTokenMessage, missingKeyMessage } from './publish-target.mjs';
import { signedVersion, signedVersionProblem, signArgs } from './signed-version.mjs';

const ADMIN = 'https://admin.example.net:8443';
// The public address has no default: the tests give one, as the environment does.
const PUBLIC_API = 'https://api.example.com';
const pt = (o) => publishTarget({ ...o, env: { KAONA_API: PUBLIC_API, ...(o.env || {}) } });
// A fake file system: the path's content, null when it does not exist (as readText).
const files = (map) => (name) => (name in map ? map[name] : null);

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
        await putUpdate(t, '/v1/updates/player/manifest', '{}', 'application/json', { fetchImpl: async (u, o) => { seen.push([u, o.method, o.headers.Authorization]); return { ok: true, text: async () => 'ok' }; } });
        assert.deepEqual(seen, [[ADMIN + '/v1/updates/player/manifest', 'PUT', 'Bearer p']]);
        await assert.rejects(() => putUpdate(t, '/v1/updates/player/manifest', '{}', 'application/json', { fetchImpl: async () => ({ ok: false, status: 403, text: async () => 'refusé' }) }), /HTTP 403 refusé/);
    });

    await test('publication : chaque script envoie par publish-target.mjs, jamais une adresse admin dans un manifeste', () => {
        const scripts = ['scripts/release-android.mjs', 'scripts/release-desktop.mjs', 'scripts/release-player.mjs', 'scripts/release-player-linux.mjs', 'scripts/release-player-macos-build.mjs', 'video/scripts/release-android.mjs', 'video/scripts/release-desktop.mjs', 'video/scripts/release-macos.mjs'];
        for (const f of scripts) {
            const src = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
            assert.match(src, /import \{ targetOrExit, preflight(?:, [A-Za-z, ]+)? \} from '(\.\/|\.\.\/\.\.\/scripts\/)publish-target\.mjs';/, f);
            assert.match(src, /= targetOrExit\('(root|player|video)', ((process\.)?env|localEnv\(root\))\);/, f + ' : son canal');
            assert.match(src, /await preflight\(/, f + ' : le port admin sondé avant d’envoyer');
            assert.doesNotMatch(src, /fetch\(api \+ pathname, \{ method: 'PUT'/, f + ' : plus de PUT vers l’adresse de lecture');
            assert.doesNotMatch(src, /KAONA_API_ADMIN_URL \|\|/, f + ' : l’adresse admin ne se lit qu’à un endroit');
            const code = src.split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l)).join('\n');
            assert.doesNotMatch(src, /\.tauri\//, f + ' : aucun emplacement par défaut pour une clé ou un jeton');
            assert.doesNotMatch(code, /os\.homedir\(\)[^\n]*\.(key|password|txt|jks)['"`]/, f + ' : rien lu du dossier personnel');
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
            'scripts/release-player.mjs': 'player', 'scripts/release-player-linux.mjs': 'player', 'scripts/release-player-macos-build.mjs': 'player',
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
            assert.match(src, new RegExp(`missingTokenMessage\\('${channel}'\\)`), `${f} : message`);
            assert.ok(src.split(/\r?\n/).some((l) => /^\/\//.test(l) && l.includes(env)), `${f} : l’en-tête nomme ${env}`);
            // Never the token of another channel.
            for (const other of ['ROOT', 'PLAYER', 'VIDEO'].filter((o) => o !== channel.toUpperCase())) {
                assert.doesNotMatch(src, new RegExp(`KAONA_UPDATES_TOKEN_${other}\\b`), `${f} : pas le jeton ${other}`);
            }
        }
        // The Player scripts give their children no token (the Mac build: tauri and xcrun never need it).
        const mac = fs.readFileSync(new URL('./release-player-macos-build.mjs', import.meta.url), 'utf8');
        assert.match(mac, /delete env\.KAONA_UPDATES_TOKEN_PLAYER;/);
        // The CI publishes Kaona Music's channel only (a v* tag: release-desktop.mjs), with the shared token.
        const ci = fs.readFileSync(new URL('../.github/workflows/build.yml', import.meta.url), 'utf8');
        assert.doesNotMatch(ci, /release-player/, 'la CI ne publie pas Kaona Player');
        assert.match(ci, /node scripts\/release-desktop\.mjs --no-build/);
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
        assert.match(signedVersionProblem(sig('timestamp:1	file:a'), '0.3.7'), /--app-version 0\.3\.7/);
        assert.match(signedVersionProblem(sig('timestamp:1	file:a	version:0.3.6'), '0.3.7'), /liée à la version 0\.3\.6/);
        assert.deepEqual(signArgs('a.tar.gz', '0.3.7'), ['signer', 'sign', '--app-version', '0.3.7', 'a.tar.gz']);
        assert.deepEqual(signArgs('a', '1', ['-f', 'k']), ['signer', 'sign', '-f', 'k', '--app-version', '1', 'a']);
        for (const f of ['src-tauri/tauri.conf.json', 'video/src-tauri/tauri.conf.json']) {
            const conf = JSON.parse(fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8'));
            assert.equal(conf.plugins.updater.requireSignedVersion, true, f);
        }
        for (const f of ['scripts/release-desktop.mjs', 'scripts/release-player.mjs', 'scripts/release-player-linux.mjs', 'scripts/release-player-macos-build.mjs', 'video/scripts/release-desktop.mjs', 'video/scripts/release-macos.mjs']) {
            const src = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
            assert.doesNotMatch(src, /'signer', 'sign'/, f + ' : signé par signArgs, donc avec --app-version');
            assert.match(src, /signedVersionProblem\((item\.)?signature, version\)/, f + ' : vérifié avant d’envoyer');
        }
    });
}
