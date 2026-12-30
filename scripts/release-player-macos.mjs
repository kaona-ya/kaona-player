#!/usr/bin/env node
// Kaolu Player for the Mac, from this PC: assembles the app's web half here (Kaona Music and
// Kaona Video in one shell, as release-player.mjs does for Windows), sends the commit and what
// git does not carry to the Mac, then opens scripts/release-player-macos.command in the Mac's
// Terminal, which builds, signs for Apple and notarizes (scripts/release-player-macos-build.mjs).
// This script waits for it, reading its log, says how it went, and takes the update archive and the
// .zip back into livraison/. It publishes nothing: scripts/release-player.mjs --artifact signs the
// update and sends it (the command is printed at the end). It refuses to start with the updater's key
// in the environment, and its children get no token.
//
//   node scripts/release-player-macos.mjs             checks, assembly, build on the Mac, files back
//   node scripts/release-player-macos.mjs --dry-run   a trial build: files not committed are accepted
//   node scripts/release-player-macos.mjs --no-check  without the tests
//   node scripts/release-player-macos.mjs --no-send   nothing sent to the Mac: build what it has
//   node scripts/release-player-macos.mjs --version=0.2.53-1
//                                                     a number of Kaolu Player's own (release-player.mjs)
//
// The Mac (KAONA_MAC_HOST, a name ssh knows) builds in a folder of its own, KAONA_MAC_DIR (a clone
// of this repository there, made once, apart from any other build's). It need not reach GitHub: the commit goes from
// here as a git bundle and is checked out there, detached; dist-player/ and src-tauri/video-src/,
// which git does not carry, go as a tar. The Mac serves the iPhone too: nothing starts while it
// builds or while /tmp/kaona-mac.lock exists (mkdir = taken, rmdir = given back), and this script
// holds that lock until it ends. No secret is needed here: the certificate stays on the Mac.
// Needs here: ssh and scp to KAONA_MAC_HOST, KAONA_MAC_DIR; KAONA_VIDEO_DIR as release-player.mjs.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { localEnv } from './local-config.mjs';
import { signingKeyVarsIn, buildKeyMessage, withoutPublishSecrets } from './publish-target.mjs';
import { requireServersEnv } from '../video/scripts/servers-env.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const dry = argv.includes('--dry-run');
const send = !argv.includes('--no-send');
const check = send && !argv.includes('--no-check');
const asked = (argv.find((a) => a.startsWith('--version=')) || '').slice('--version='.length);

// On the Mac: Kaolu Player's folder, the files this script and the .command share, the lock.
const MAC_DIR = String(process.env.KAONA_MAC_DIR || '').trim();
const COMMAND = `${MAC_DIR}/scripts/release-player-macos.command`;
const LOG = '~/kaona-player-macos-release.log';
const OPTIONS = '~/kaona-player-macos-release.options';
const LOCK = '/tmp/kaona-mac.lock';
const BUNDLE = 'kaona-player-mac.bundle';
const ARCHIVE = 'kaona-player-mac-build.tgz';
// Build and notarization take some 20 minutes; the Terminal starts the .command at once.
const WAIT_MINUTES = 60;
const START_MINUTES = 3;
const POLL_SECONDS = 30;

const SSH = ['-o', 'ConnectTimeout=15', '-o', 'BatchMode=yes'];
// The Mac's name for ssh (a host or an alias of ~/.ssh/config): no default.
const MAC = String(process.env.KAONA_MAC_HOST || '').trim();
if (!MAC || !MAC_DIR) { console.error('✗ KAONA_MAC_HOST (le Mac, pour ssh) et KAONA_MAC_DIR (son dossier de Kaolu Player) doivent être définis'); process.exit(1); }
if (!/^[A-Za-z0-9_.@-]+$/.test(MAC) || MAC.startsWith('-')) { console.error('✗ KAONA_MAC_HOST invalide (nom d’hôte ou alias ssh attendu)'); process.exit(1); }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
class Stop extends Error {}
// Thrown, not exit(): the lock is given back on the way out (finally, below).
const fail = (msg) => { throw new Stop(msg); };
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));

{
    const present = signingKeyVarsIn(localEnv(root));
    if (present.length) { console.error('✗ ' + buildKeyMessage(present)); process.exit(1); }
}
// What every child gets: no key, no publication token, no admin address.
const env = withoutPublishSecrets(process.env);
// A stray quote in the system PATH would keep cmd.exe from finding node.
for (const k of Object.keys(env)) if (k.toUpperCase() === 'PATH') env[k] = env[k].replace(/"/g, '');

function run(cmd, args, options = {}) {
    const r = spawnSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env, ...options });
    if (r.status !== 0) fail(`${[path.basename(cmd), ...args].join(' ').slice(0, 120)} : ${(String(r.stderr || '') + (r.error ? r.error.message : '')).trim()}`);
    return String(r.stdout || '');
}
const git = (...a) => run('git', ['-C', root, ...a]).trim();
function node(script, ...a) {
    const r = spawnSync(process.execPath, [path.join(root, script), ...a], { cwd: root, env, stdio: 'inherit' });
    if (r.status !== 0) fail(`${script} a échoué`);
}
// One command on the Mac, through its login shell. Status 255 (or -1) is ssh's own failure.
function ssh(script, timeout = 120000) {
    const r = spawnSync('ssh', [...SSH, MAC, script], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env, timeout });
    return { status: r.error ? -1 : r.status, out: String(r.stdout || '').replace(/\r\n/g, '\n'), err: (String(r.stderr || '') + (r.error ? r.error.message : '')).trim() };
}
// A file of our temp folder to the Mac's home, by its bare name: scp would read "C:" as a host.
function scp(name) {
    const r = spawnSync('scp', ['-q', ...SSH, name, `${MAC}:${name}`], { cwd: state.tmp, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env, timeout: 15 * 60000 });
    if (r.status !== 0) fail(`scp de ${name} vers le Mac : ${(String(r.stderr || '') + (r.error ? r.error.message : '')).trim()}`);
}
// Windows' own tar (bsdtar, as the Mac's): Git's GNU tar reads "C:" in a name as a host.
const windowsTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
const tarBin = process.platform === 'win32' && fs.existsSync(windowsTar) ? windowsTar : 'tar';

// "1.2.10" > "1.2.9"; a pre-release ("-1") sorts before its release (as kaona-api and the updater do).
function compareVersions(a, b) {
    const parse = (v) => { const [core, pre = ''] = String(v).split('-'); return { nums: core.split('.').map((n) => Number(n) || 0), pre }; };
    const x = parse(a), y = parse(b);
    for (let i = 0; i < 3; i++) if ((x.nums[i] || 0) !== (y.nums[i] || 0)) return (x.nums[i] || 0) > (y.nums[i] || 0) ? 1 : -1;
    if (x.pre === y.pre) return 0;
    if (!x.pre) return 1;
    if (!y.pre) return -1;
    return x.pre > y.pre ? 1 : -1;
}

const state = { locked: false, launched: false, tmp: null };
function cleanup() {
    if (state.tmp) { fs.rmSync(state.tmp, { recursive: true, force: true }); state.tmp = null; }
    if (!state.locked) return;
    state.locked = false;
    const r = ssh(`rmdir ${LOCK}`);
    if (r.status === 0) console.log(`  verrou du Mac rendu (${LOCK})`);
    else console.error(`! verrou du Mac non rendu (${r.err || 'ssh'}) : ssh ${MAC} rmdir ${LOCK}`);
}

async function main() {
    for (const a of argv) if (!/^--(dry-run|no-check|no-send|version=.+)$/.test(a)) fail(`option inconnue : ${a}`);
    if (process.platform === 'darwin') fail('à lancer sur le PC ; sur le Mac, c’est scripts/release-player-macos.command qui construit');
    if (asked && !/^\d+\.\d+\.\d+-[0-9A-Za-z.]+$/.test(asked)) fail(`--version=${asked} : un numéro de Kaolu Player seul est une pré-version (x.y.z-n)`);

    let branch = '', head = '', musicVersion = '';
    if (send) {
        // As release-player.mjs: one number everywhere, and what is published comes from a commit.
        musicVersion = readJson('src-tauri/tauri.conf.json').version;
        const cargoVersion = (/^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m.exec(fs.readFileSync(path.join(root, 'src-tauri/Cargo.toml'), 'utf8')) || [])[1];
        if (readJson('package.json').version !== musicVersion || cargoVersion !== musicVersion) fail(`versions différentes : tauri.conf.json ${musicVersion}, package.json ${readJson('package.json').version}, Cargo.toml ${cargoVersion}`);
        if (asked && compareVersions(asked, musicVersion) <= 0) fail(`--version=${asked} n’est pas plus récente que ${musicVersion}`);
        if (!fs.existsSync(path.join(root, 'src-tauri/tauri.player.macos.conf.json'))) fail('src-tauri/tauri.player.macos.conf.json absent');
        if (git('status', '--porcelain', '--untracked-files=no')) {
            if (!dry) fail('des fichiers suivis ne sont pas commités dans ce dépôt (git status)');
            console.log('(essai : des fichiers suivis ne sont pas commités ; le Mac construit le dernier commit)');
        }
        branch = git('branch', '--show-current');
        // It is written into a command on the Mac.
        if (!/^[A-Za-z0-9._/-]+$/.test(branch)) fail(`branche courante inattendue (« ${branch} ») : HEAD détachée ?`);
        head = git('rev-parse', 'HEAD');
    }
    const version = asked || musicVersion;
    console.log(`→ Kaolu Player${version ? ' ' + version : ''} pour macOS (darwin-aarch64)${dry ? ', essai' : ''} : ${send ? `${branch} ${head.slice(0, 7)}` : 'ce que le Mac a déjà (--no-send)'}`);

    // Les adresses du Jellyfin et du Seerr par défaut viennent de video/.env.local du PC (servers-env.mjs), avant le Mac.
    if (send) requireServersEnv(path.resolve(process.env.KAONA_VIDEO_DIR || path.join(root, 'video')), { who: 'release-player-macos' });
    takeMac();
    if (send) {
        assemble(musicVersion, head);
        sendToMac(branch, head);
    } else {
        showMac();
    }
    return runOnMac();
}

// The Mac builds one thing at a time (an iPhone build, Kaona Music's release, another session's
// work). The brackets keep pgrep from finding the very shell that runs it.
function takeMac() {
    const r = ssh(`busy=$(pgrep -fl '[x]codebuild|[c]argo |[n]otarytool|[r]elease-desktop|[r]elease-macos|[r]elease-player'); if [ -n "$busy" ]; then echo '#busy'; echo "$busy"; elif mkdir ${LOCK} 2>/dev/null; then echo '#locked'; else echo '#taken'; ls -ld ${LOCK}; fi`);
    if (r.status !== 0) fail(`le Mac ne répond pas (ssh ${MAC}) : ${r.err}`);
    const [first, ...rest] = r.out.trim().split('\n');
    if (first === '#busy') fail(`le Mac travaille déjà, rien n’est lancé :\n  ${rest.join('\n  ')}`);
    if (first === '#taken') fail(`le Mac est pris par une autre session (verrou ${LOCK}, ${rest.join(' ').trim()}) ; s’il reste d’une session interrompue : ssh ${MAC} rmdir ${LOCK}`);
    if (first !== '#locked') fail(`réponse inattendue du Mac : ${r.out.trim()}`);
    state.locked = true;
    console.log(`→ Mac libre, verrou ${LOCK} pris`);
}

// The web half for the Mac (build-player.mjs --platform macos: no renaming of Tauri's globals) and
// Kaona Video's Rust, as release-player.mjs assembles them for Windows, then the tests.
function assemble(musicVersion, head) {
    console.log('→ assemblage : le code natif de Kaona Video, puis les deux interfaces sous la coquille');
    node('scripts/vendor-video.mjs');
    node('scripts/build-player.mjs', '--platform', 'macos');
    const made = readJson('dist-player/player-build.json');
    if (made.platform !== 'macos' || made.tauriAlias || made.selftest) fail('dist-player/ n’est pas un assemblage macOS sans auto-test');
    if (made.video.servers !== true) fail('dist-player/ : Kaona Video construit sans ses adresses de serveur (video/.env.local)');
    if (made.music.version !== musicVersion || made.music.commit !== head) fail(`dist-player/ porte Kaona Music ${made.music.version} ${made.music.commit.slice(0, 7)}, pas ${musicVersion} ${head.slice(0, 7)} (un commit pendant l’assemblage ?)`);
    if ((made.music.dirty || made.video.dirty) && !dry) fail(`des fichiers suivis non commités dans Kaona Music ou Kaona Video (${env.KAONA_VIDEO_DIR || 'video/'}) pendant l’assemblage`);
    console.log(`  Kaona Music ${head.slice(0, 7)}, Kaona Video ${made.video.version} ${made.video.commit.slice(0, 7)}`);
    if (check) {
        console.log('→ tests');
        node('scripts/check-player.mjs');
        node('scripts/check.mjs');
    }
}

// The commit, then what git does not carry. Work of the Mac's own (a tracked file changed in its
// folder) is never touched: nothing is sent then.
function sendToMac(branch, head) {
    const probe = ssh([
        `cd ${MAC_DIR} 2>/dev/null && test -e .git || { echo '#none'; exit 0; }`,
        `git status --porcelain --untracked-files=no | sed 's/^/#dirty /'`,
        `git cat-file -e '${head}^{commit}' 2>/dev/null && echo '#has'`,
        `git for-each-ref --format='#ref %(objectname)' refs/heads refs/remotes`,
        `echo "#ref $(git rev-parse -q --verify HEAD)"`,
    ].join('; '));
    if (probe.status !== 0) fail(`le Mac ne répond pas : ${probe.err}`);
    const lines = probe.out.split('\n');
    if (lines.includes('#none')) fail(`${MAC_DIR} n’existe pas sur le Mac (ou n’est pas un dépôt git) : à créer une fois (un clone de ce dépôt)`);
    const dirty = lines.filter((l) => l.startsWith('#dirty ')).map((l) => l.slice(7));
    if (dirty.length) fail(`des fichiers suivis sont modifiés dans ${MAC_DIR} sur le Mac ; rien n’est envoyé ni écrasé :\n  ${dirty.join('\n  ')}`);

    state.tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kaona-player-mac-'));
    let fetch = '';
    if (!lines.includes('#has')) {
        // The bundle carries only what the Mac lacks: its commits known here are left out.
        const theirs = [...new Set(lines.filter((l) => /^#ref [0-9a-f]{40}$/.test(l)).map((l) => l.slice(5)))];
        const known = theirs.length
            ? run('git', ['-C', root, 'cat-file', '--batch-check'], { input: theirs.map((s) => `${s}^{commit}`).join('\n') + '\n', stdio: ['pipe', 'pipe', 'pipe'] })
                .split('\n').filter((l) => / commit \d+$/.test(l)).map((l) => l.split(' ')[0])
            : [];
        // Read from stdin: a clone of kaona-app has many branches, and Windows a short command line.
        run('git', ['-C', root, 'bundle', 'create', '-q', path.join(state.tmp, BUNDLE), '--stdin'], { input: [branch, ...known.map((s) => `^${s}`)].join('\n') + '\n', stdio: ['pipe', 'pipe', 'pipe'] });
        console.log(`→ ${branch} ${head.slice(0, 7)} vers le Mac (git bundle, ${(fs.statSync(path.join(state.tmp, BUNDLE)).size / 1e6).toFixed(1)} Mo)`);
        scp(BUNDLE);
        fetch = `git fetch -q ~/${BUNDLE} ${branch}; s=$?; rm -f ~/${BUNDLE}; [ $s = 0 ] || exit 3; `;
    }
    const co = ssh(`cd ${MAC_DIR} && test -z "$(git status --porcelain --untracked-files=no)" || exit 2; ${fetch}git checkout -q --detach ${head} && test "$(git rev-parse HEAD)" = ${head}`);
    if (co.status === 2) fail(`des fichiers suivis viennent de changer dans ${MAC_DIR} sur le Mac ; rien n’est écrasé`);
    if (co.status === 3) fail(`git fetch du bundle sur le Mac : ${co.err}`);
    if (co.status !== 0) fail(`${MAC_DIR} ne passe pas à ${head.slice(0, 7)} sur le Mac : ${co.err}`);
    console.log(`  ${MAC_DIR} : ${head.slice(0, 7)} (détaché)`);

    // The web half and Kaona Video's Rust, assembled here: the old folders go first.
    run(tarBin, ['-czf', ARCHIVE, '-C', root, 'dist-player', 'src-tauri/video-src'], { cwd: state.tmp });
    console.log(`→ dist-player/ et src-tauri/video-src/ vers le Mac (${(fs.statSync(path.join(state.tmp, ARCHIVE)).size / 1e6).toFixed(1)} Mo)`);
    scp(ARCHIVE);
    const x = ssh(`cd ${MAC_DIR} && rm -rf dist-player src-tauri/video-src && tar -xzf ~/${ARCHIVE}; s=$?; rm -f ~/${ARCHIVE}; exit $s`);
    if (x.status !== 0) fail(`dépaquetage sur le Mac : ${x.err}`);
}

// --no-send: what the Mac will build from.
function showMac() {
    const r = ssh(`cd ${MAC_DIR} 2>/dev/null && test -e .git || { echo '#none'; exit 0; }; git log -1 --format='#head %h %s'; cat dist-player/player-build.json 2>/dev/null; exit 0`);
    if (r.status !== 0) fail(`le Mac ne répond pas : ${r.err}`);
    if (r.out.includes('#none')) fail(`${MAC_DIR} n’existe pas sur le Mac : rien à construire`);
    const [first, ...rest] = r.out.split('\n');
    let made = null;
    try { made = JSON.parse(rest.join('\n')); } catch { /* said below */ }
    if (!made) fail('dist-player/ absent sur le Mac : relancer sans --no-send');
    console.log(`  le Mac est à ${first.replace(/^#head /, '')} ; dist-player/ : Kaona Music ${made.music.version} ${String(made.music.commit).slice(0, 7)}, Kaona Video ${made.video.version} ${String(made.video.commit).slice(0, 7)}`);
}

// The .command reads its options from a file (open passes none), the log starts again, and the
// Terminal opens it. Then its log, every 30 s, until its last line says how it went.
async function runOnMac() {
    const mark = crypto.randomBytes(4).toString('hex');
    const opts = [`--run=${mark}`, ...(dry ? ['--dry-run'] : []), ...(asked ? [`--version=${asked}`] : [])];
    const launch = ssh([
        `test -x ${COMMAND} || { echo '#noexec'; exit 0; }`,
        `printf '%s\\n' ${opts.join(' ')} > ${OPTIONS}`,
        `: > ${LOG}`,
        `open -a Terminal ${COMMAND} || { rm -f ${OPTIONS}; echo '#noopen'; exit 0; }`,
        `echo '#open'`,
    ].join('; '));
    if (launch.out.includes('#noexec')) fail(`${COMMAND} absent ou pas exécutable sur le Mac : le mode +x doit être dans git (git add --chmod=+x scripts/release-player-macos.command, puis commit)`);
    if (launch.status !== 0 || !launch.out.includes('#open')) fail(`le Mac n’a pas ouvert le Terminal (${launch.err || launch.out.trim()}) : la session de Lucas est-elle ouverte sur le Mac ?`);
    state.launched = true;
    console.log(`→ ${COMMAND} ouvert dans le Terminal du Mac ; j’attends sa fin (au plus ${WAIT_MINUTES} min)`);

    const started = Date.now();
    let shown = 0, header = false, stopped = 0, unreachable = 0, end = null, reason = '';
    while (!end) {
        await sleep(POLL_SECONDS * 1000);
        const minutes = (Date.now() - started) / 60000;
        const p = ssh(`grep -nE '^(==|→|✓|✗|!|PLAYER MACOS)' ${LOG} 2>/dev/null; pgrep -fq '[r]elease-player-macos' && echo '#running'; exit 0`);
        if (p.status !== 0) {
            if (++unreachable >= 6) { end = 'ECHEC'; reason = `le Mac ne répond plus depuis 3 min (${p.err})`; }
            continue;
        }
        unreachable = 0;
        const lines = p.out.split('\n');
        const running = lines.includes('#running');
        for (const l of lines) {
            const m = /^(\d+):(.*)$/.exec(l);
            if (!m || Number(m[1]) <= shown) continue;
            shown = Number(m[1]);
            console.log('    ' + m[2]);
            if (m[2].startsWith('== ')) {
                header = true;
                if (!m[2].includes(`--run=${mark}`)) { end = 'ECHEC'; reason = 'le journal du Mac vient d’un autre lancement'; }
            }
            const done = /^PLAYER MACOS (OK|ECHEC)$/.exec(m[2]);
            if (done && !end) end = done[1];
        }
        if (end) break;
        if (!header && minutes > START_MINUTES) { end = 'ECHEC'; reason = `le .command n’a pas démarré dans le Terminal du Mac (journal vide après ${START_MINUTES} min)`; }
        else if (header && !running && ++stopped >= 2) { end = 'ECHEC'; reason = 'le .command s’est arrêté sans écrire PLAYER MACOS OK ni ECHEC (fenêtre fermée ?)'; }
        else if (running) stopped = 0;
        if (!end && minutes > WAIT_MINUTES) { end = 'ECHEC'; reason = `pas de fin après ${WAIT_MINUTES} min ; le build continue peut-être dans le Terminal du Mac`; }
    }

    const tail = ssh(`tail -n 25 ${LOG}`);
    if (tail.out.trim()) console.log(`\n--- fin du journal du Mac (${LOG}) ---\n${tail.out.trimEnd()}\n---`);
    if (end === 'OK') {
        console.log(`✓ OK${dry ? ' (essai)' : ''} : Kaolu Player pour macOS construite, signée pour Apple, notarisée et vérifiée ; rien n’est publié`);
        console.log(`  copie à installer à la main sur le Mac : ${MAC_DIR}/livraison/Kaolu Player.app`);
        if (!dry) takeBack();
        return 0;
    }
    console.error(`✗ ÉCHEC : ${reason || 'voir le journal du Mac'} (journal complet : ssh ${MAC} cat ${LOG})`);
    return 1;
}

// The update archive and the .zip, from the Mac's livraison/ to this one, checked on arrival.
function takeBack() {
    const r = ssh(`cat ${MAC_DIR}/livraison/kaona-player-macos.json`);
    let made = null;
    try { made = JSON.parse(r.out); } catch { /* said below */ }
    if (r.status !== 0 || !made || !Array.isArray(made.files) || made.files.length !== 2) fail(`les fichiers construits ne sont pas décrits sur le Mac (livraison/kaona-player-macos.json) ${r.err}`);
    const to = path.join(root, 'livraison');
    fs.mkdirSync(to, { recursive: true });
    for (const f of made.files) {
        // The name goes into a command on the Mac and a path here.
        if (!/^KaoluPlayer_[0-9A-Za-z.-]+_darwin-aarch64\.(app\.tar\.gz|zip)$/.test(String(f.name))) fail(`nom de fichier inattendu sur le Mac : ${f.name}`);
        const dest = path.join(to, f.name);
        // A .sig of an earlier build of this version would not match the new file.
        for (const old of [dest, `${dest}.sig`]) fs.rmSync(old, { force: true });
        const fd = fs.openSync(dest, 'w');
        const got = spawnSync('ssh', [...SSH, MAC, `cat ${MAC_DIR}/livraison/${f.name}`], { stdio: ['ignore', fd, 'pipe'], env, timeout: 15 * 60000 });
        fs.closeSync(fd);
        const sha256 = got.status === 0 ? crypto.createHash('sha256').update(fs.readFileSync(dest)).digest('hex') : '';
        if (!sha256 || sha256 !== f.sha256) {
            fs.rmSync(dest, { force: true });
            fail(`${f.name} n’est pas arrivé entier du Mac ${String(got.stderr || '').trim()}`);
        }
        console.log(`  livraison/${f.name}\n    SHA-256 ${sha256}`);
    }
    const archive = made.files.find((f) => f.name.endsWith('.app.tar.gz'));
    if (!archive) fail('l’archive de mise à jour manque parmi les fichiers du Mac');
    console.log(`  signer et publier : node scripts/release-player.mjs --artifact="livraison/${archive.name}"${asked ? ` --version=${asked}` : ''}`);
}

process.on('SIGINT', () => {
    console.error('\n(interrompu)' + (state.launched ? ` : le Mac continue dans son Terminal (ssh ${MAC} cat ${LOG})` : ''));
    cleanup();
    process.exit(130);
});
let code = 1;
try {
    code = await main();
} catch (e) {
    console.error('✗ ' + (e instanceof Stop ? e.message : (e && e.stack) || e));
} finally {
    cleanup();
}
process.exit(code);
