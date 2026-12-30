#!/usr/bin/env node
// Publishes Kaona Video for macOS (Apple Silicon), from the Windows PC:
//   node scripts/release-macos.mjs              build on the Mac, sign, publish
//   node scripts/release-macos.mjs --dry-run    build and sign, publish nothing
//
// 1. The committed HEAD goes to the Mac (ssh host KAONA_MAC_HOST, folder KAONA_VIDEO_MAC_DIR under its home; its
//    src-tauri/lib/ with IINA's libmpv and its target/ stay), which builds the .app.
// 2. scripts/sign-macos.command, opened in the Mac's Terminal (the keychain is open there,
//    not over SSH), signs it with the Developer ID and packs Kaona Video.app.tar.gz.
// 3. Here, scripts/update-signature.mjs signs the archive with Kaona Video's updater key (nothing from node_modules)
//    (the file named by KAONA_VIDEO_UPDATE_SIGNING_KEY, its password in TAURI_SIGNING_PRIVATE_KEY_PASSWORD
//    or _FILE), and the archive goes to kaona-api through KAONA_UPLOAD_SSH_HOST, which sends it to
//    KAONA_UPLOAD_SSH_API (a front that refuses large uploads is skipped), the manifest by HTTPS:
//    platform darwin-aarch64, the other platforms untouched.
// The installed apps then see it at their next check (src/app/updates.js, update.rs).
// The publication token: KAONA_UPDATES_TOKEN_VIDEO or KAONA_UPDATES_TOKEN_VIDEO_FILE (Kaona Video's channel), else
// the shared KAONA_UPDATES_TOKEN or KAONA_UPDATES_TOKEN_FILE (scripts/publish-target.mjs). No host has a default.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { targetOrExit, preflight, tokenOrExit, withoutPublishSecrets, checkAdminUrl } from '../../scripts/publish-target.mjs';
import { updateSignatureOrExit } from '../../scripts/update-signature.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dry = process.argv.includes('--dry-run');
const fail = (msg) => {
    console.error('✗ ' + msg);
    process.exit(1);
};
const sshName = (v, name) => {
    const s = String(v || '').trim();
    if (!s) fail(`${name} absent`);
    if (!/^[A-Za-z0-9_.@-]+$/.test(s) || s.startsWith('-')) fail(`${name} invalide (nom d’hôte ou alias ssh attendu)`);
    return s;
};
const MAC = sshName(process.env.KAONA_MAC_HOST, 'KAONA_MAC_HOST (le Mac, pour ssh)');
// Kaona Video's folder on the Mac, under its home (a relative path, without spaces or quotes).
const REMOTE = String(process.env.KAONA_VIDEO_MAC_DIR || '').trim().replace(/^~\//, '');
if (!REMOTE || !/^[A-Za-z0-9_./-]+$/.test(REMOTE) || REMOTE.startsWith('/') || REMOTE.split('/').includes('..')) fail('KAONA_VIDEO_MAC_DIR absent ou invalide (dossier sous le dossier personnel du Mac)');
const KEY_FILE = String(process.env.KAONA_VIDEO_UPDATE_SIGNING_KEY || '').trim();
if (!KEY_FILE || !fs.existsSync(KEY_FILE)) fail('KAONA_VIDEO_UPDATE_SIGNING_KEY absent : le fichier de la clé de mise à jour de Kaona Video');
// The manifest goes by the admin address when KAONA_API_ADMIN_URL (or KAONA_API_ADMIN_URL_FILE) says so, else the
// public address (scripts/publish-target.mjs); the archive by KAONA_UPLOAD_SSH_HOST (below).
// The token is read at the time of sending.
const target = targetOrExit('video', process.env, { withToken: false });
const api = target.readBase; // reads and links: the address the installed apps use
await preflight(target, { dry });
// What every child gets (git, ssh, scp): no key, no publication token, no admin address.
const env = withoutPublishSecrets(process.env);
const run = (cmd, args, opts = {}) => {
    const r = spawnSync(cmd, args, { stdio: 'inherit', env, ...opts });
    if (r.status !== 0) fail(`${cmd} ${args[0] || ''} : échec`);
    return r;
};
const ssh = (script, opts = {}) => spawnSync('ssh', ['-o', 'ServerAliveInterval=20', MAC, script], { encoding: 'utf8', env, ...opts });

const conf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
const version = conf.version;
const head = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8', env }).stdout.trim();
console.log(`Kaona Video ${version} pour macOS (${head})`);

// 1. Sources and build on the Mac.
const tarball = path.join(os.tmpdir(), `kaona-video-${head}.tar`);
// Lancé depuis video/ (le dossier de Kaona Video dans Kaolu Player), `git archive HEAD` ne prend que
// ce dossier, chemins relatifs à lui. Surtout pas HEAD:video/ ici : vide (essayé le 28 nov.).
// Sans conversion de fin de ligne : depuis video/, git cherche les attributs sans le préfixe video/,
// video/.gitattributes ne joue plus, et core.autocrlf (vrai sous Windows) passait tout en CRLF.
// Le zsh du Mac refusait alors sign-macos.command, et schema.sql changeait de somme de contrôle.
run('git', ['-c', 'core.autocrlf=false', '-c', 'core.eol=lf', 'archive', '--format=tar', '-o', tarball, 'HEAD'], { cwd: root });
run('scp', ['-q', tarball, `${MAC}:/tmp/kaona-video-src.tar`]);
fs.rmSync(tarball, { force: true });
let r = ssh(
    `set -e; mkdir -p ~/${REMOTE}; cd ~/${REMOTE}; tar xf /tmp/kaona-video-src.tar; rm -f /tmp/kaona-video-src.tar; ` +
        `export PATH=$HOME/.local/bin:$HOME/.cargo/bin:$PATH LANG=en_US.UTF-8; ` +
        // Les adresses du Jellyfin et du Seerr par défaut : le .env.local de ce dossier sur le Mac (servers-env.mjs).
        `node scripts/servers-env.mjs; npm ci --no-audit --no-fund >/dev/null; node scripts/setup-mpv.mjs; ` +
        // La passerelle vers Kaolu Player (src/app/passerelle.js) : la dernière version de Kaona Video pour Mac.
        `VITE_KAONA_PASSERELLE=1 npx tauri build --bundles app > /tmp/kaona-video-build.log 2>&1 || { tail -30 /tmp/kaona-video-build.log; exit 1; }; tail -3 /tmp/kaona-video-build.log`,
    { stdio: 'inherit' }
);
if (r.status !== 0) fail('build sur le Mac');

// 2. Developer ID and archive, in the Mac's Terminal.
ssh(`rm -f ~/kaona-video-sign.log; chmod +x ~/${REMOTE}/scripts/sign-macos.command; open ~/${REMOTE}/scripts/sign-macos.command`);
let signed = '';
for (let i = 0; i < 60 && !/SIGN (OK|ECHEC)/.test(signed); i++) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000); // 5 s
    signed = ssh('cat ~/kaona-video-sign.log 2>/dev/null').stdout || '';
}
if (!/SIGN OK/.test(signed)) fail(`signature Developer ID : ${signed.trim().split('\n').pop() || 'pas de réponse du Terminal'}`);

const name = `Kaona.Video_${version}_aarch64.app.tar.gz`;
const local = path.join(os.tmpdir(), name);
run('scp', ['-q', `${MAC}:${REMOTE}/src-tauri/target/release/bundle/macos/Kaona Video.app.tar.gz`, local]);

// 3. Updater signature, here (the key never leaves this PC).
// Always Kaona Video's own key file, and a new signature: the archive has just come from the Mac.
const data = fs.readFileSync(local);
fs.rmSync(local + '.sig', { force: true });
const signature = updateSignatureOrExit({ file: local, bytes: data, version, pubkey: conf.plugins.updater.pubkey, env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: '' }, keyVar: 'KAONA_VIDEO_UPDATE_SIGNING_KEY' });
console.log(`${name} : ${(data.length / 1048576).toFixed(1)} Mo, signé`);
if (dry) {
    console.log('--dry-run : rien de publié');
    process.exit(0);
}

const token = tokenOrExit('video', process.env);
// The archive goes through KAONA_UPLOAD_SSH_HOST, which sends it on to KAONA_UPLOAD_SSH_API (an origin it reaches).
const UPLOAD = sshName(process.env.KAONA_UPLOAD_SSH_HOST, 'KAONA_UPLOAD_SSH_HOST (envoi des gros fichiers)');
let uploadApi = '';
try { uploadApi = checkAdminUrl(String(process.env.KAONA_UPLOAD_SSH_API || '').trim()); } catch { fail('KAONA_UPLOAD_SSH_API absent ou invalide (origine https, ou http vers la machine elle-même)'); }
const remote = `/tmp/kaona-video-${process.pid}.tar.gz`;
run('scp', ['-q', local, `${UPLOAD}:${remote}`]);
r = spawnSync(
    'ssh',
    [UPLOAD, `curl -sS -f -X PUT -H @- --data-binary @'${remote}' '${uploadApi}/v1/updates/video/files/${encodeURIComponent(name)}'; s=$?; rm -f '${remote}'; exit $s`],
    { input: `Authorization: Bearer ${token}\n`, encoding: 'utf8', env }
);
if (r.status !== 0) fail(`envoi refusé : ${(r.stdout || '') + (r.stderr || '')}`.slice(0, 300));
const res = await fetch(`${target.putBase}/v1/updates/video/manifest`, {
    method: 'PUT',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ version, notes: process.env.RELEASE_NOTES || '', pub_date: new Date().toISOString(), platforms: { 'darwin-aarch64': { file: name, signature } } }),
});
if (!res.ok) fail(`manifeste refusé : ${(await res.json().catch(() => ({}))).error || res.status}`);
fs.rmSync(local, { force: true });
fs.rmSync(local + '.sig', { force: true });
const check = await fetch(`${api}/v1/updates/video/darwin/aarch64/0.0.0?bundle=app`);
console.log(`✓ publié : Kaona Video ${version} pour darwin-aarch64 (${check.status === 200 ? (await check.json()).url : 'vérification : ' + check.status})`);
