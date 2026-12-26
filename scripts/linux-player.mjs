#!/usr/bin/env node
// Kaona Player for Linux, built and tried on a Linux host with Docker (an ssh
// name given by KAONA_LINUX_HOST; Ubuntu 24.04 is what it is tried on),
// in a folder and Docker images of its own: ~/kaona-player-linux, images
// kaona-player-linux-builder (Kaona Music's scripts/linux/Dockerfile, Ubuntu
// 22.04, under another name) and kaona-player-linux-test (Ubuntu 24.04, Xvfb,
// scripts/linux/Dockerfile.player-test). Kaona Music's ~/kaona-linux and its
// image kaona-linux-builder are never touched, nor any other container.
// The containers run as the host's user (uid 1000): what they write is theirs.
//
//   node scripts/linux-player.mjs --image             make the two images (once, and when a Dockerfile changes)
//   node scripts/linux-player.mjs --send              HEAD's sources, with dist-player/ and src-tauri/video-src/
//   node scripts/linux-player.mjs --build test        a debug build with the test hooks (kaona-test), no bundle
//   node scripts/linux-player.mjs --build release-test  the AppImage with the test hooks, to try it (never given)
//   node scripts/linux-player.mjs --build deb-test    the .deb with the test hooks, for --run --deb (never given)
//   node scripts/linux-player.mjs --build cargo-test  the Rust crate's unit tests, on Linux
//   node scripts/linux-player.mjs --build release [--version x.y.z-n]
//                                                     the .deb and the AppImage, unsigned (release-player.mjs --artifact signs)
//   node scripts/linux-player.mjs --run <trial> [--out <dir>] [--gpu | --host-x11] [--deb] [--env A=1,B=2] [--film-debug page-hidden|page-half]
//                                                     scripts/linux/trials/<trial> under Xvfb; its out/ fetched back
//                                                     (--deb: the last build's .deb installed beside Kaona Music's first)
//   node scripts/linux-player.mjs --deb-check         the .deb of the last release build beside Kaona Music's, in a throwaway container
//   node scripts/linux-player.mjs --fetch-bundles [--out <dir>]
//                                                     the .deb and the AppImage of the last release build, to this machine
//
// Before --send: node scripts/vendor-video.mjs and node scripts/build-player.mjs --platform linux
// (add --selftest for a trial build). Several steps in one call run in the order above.
// No sound: the test image has no sound server, and the trials start nothing that plays.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { localEnv } from './local-config.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The Linux build host: an ssh name, with Docker, given by KAONA_LINUX_HOST.
const HOST = process.env.KAONA_LINUX_HOST || '';
if (!/^[A-Za-z0-9_.@-]+$/.test(HOST)) { console.error('✗ KAONA_LINUX_HOST absent ou invalide (nom ssh de la machine Linux qui construit)'); process.exit(1); }
const DIR = 'kaona-player-linux'; // in the host user's home
const BUILDER = 'kaona-player-linux-builder';
const TESTER = 'kaona-player-linux-test';
// Gentle with a host that serves other things: a share of its cores only.
const CPUS = process.env.KAONA_LINUX_CPUS || '8';
const argv = process.argv.slice(2);
const option = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const flag = (name) => argv.includes(name);
const fail = (msg) => { console.error('✗ ' + msg); process.exit(1); };
const ssh = (script, opts = {}) => spawnSync('ssh', ['-o', 'ConnectTimeout=15', HOST, script], { encoding: opts.input && Buffer.isBuffer(opts.input) ? undefined : 'utf8', maxBuffer: 256 * 1024 * 1024, ...opts });
const text = (r) => (Buffer.isBuffer(r) ? r.toString('utf8') : r || '');
const lf = (s) => String(s).replace(/\r\n/g, '\n');
const quote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
// Kaona Music's .deb as its own channel offers it now: { url, version }.
async function musicDeb() {
    const api = String(process.env.KAONA_API || '').replace(/\/+$/, '');
    if (!api) fail('KAONA_API absent : l’adresse publique de kaona-api');
    const offer = await fetch(`${api}/v1/updates/linux/x86_64/0.0.0?bundle=deb`).then((res) => (res.ok ? res.json() : null)).catch(() => null);
    if (!offer || !offer.url) fail('le canal de Kaona Music ne propose pas de .deb');
    return offer;
}

if (!argv.length) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 25).join('\n'));
    process.exit(0);
}

const reach = ssh('true');
if (reach.status === 255) fail(`${HOST} injoignable par ssh : ${text(reach.stderr).trim()}`);

// ---------------------------------------------------------------- the images

function image(tag, dockerfile) {
    console.log(`→ image ${tag} sur ${HOST} (${path.relative(root, dockerfile)})`);
    const r = ssh(`mkdir -p ~/${DIR}/ctx/${tag} && cat > ~/${DIR}/ctx/${tag}/Dockerfile && cd ~/${DIR}/ctx/${tag} && nice -n 10 docker build -t ${tag} . > image.log 2>&1; s=$?; tail -4 image.log; exit $s`, { input: lf(fs.readFileSync(dockerfile, 'utf8')) });
    process.stdout.write(text(r.stdout));
    if (r.status !== 0) fail(`image ${tag} non construite (~/${DIR}/ctx/${tag}/image.log sur ${HOST}) ${text(r.stderr)}`.trim());
    console.log(`✓ ${tag}`);
}
if (flag('--image')) {
    image(BUILDER, path.join(root, 'scripts/linux/Dockerfile'));
    image(TESTER, path.join(root, 'scripts/linux/Dockerfile.player-test'));
}

// ---------------------------------------------------------------- the sources

if (flag('--send')) {
    const build = path.join(root, 'dist-player', 'player-build.json');
    if (!fs.existsSync(build)) fail('dist-player/ absent : node scripts/build-player.mjs --platform linux');
    const built = JSON.parse(fs.readFileSync(build, 'utf8'));
    if (built.platform !== 'linux') fail(`dist-player/ a été assemblé pour « ${built.platform} » : node scripts/build-player.mjs --platform linux`);
    if (!fs.existsSync(path.join(root, 'src-tauri', 'video-src', 'COMMIT'))) fail('src-tauri/video-src/ absent : node scripts/vendor-video.mjs');
    const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim();
    if (built.music.commit !== head) console.log(`(dist-player/ vient de ${built.music.commit.slice(0, 7)}, HEAD est ${head.slice(0, 7)} : le frontend envoyé n'est pas celui de HEAD)`);
    console.log(`→ sources ${head.slice(0, 7)} (+ dist-player ${built.selftest ? 'avec auto-test' : 'sans auto-test'}, video-src) vers ${HOST}:~/${DIR}/src`);
    const archive = spawnSync('git', ['archive', '--format=tar', 'HEAD'], { cwd: root, maxBuffer: 512 * 1024 * 1024 });
    if (archive.status !== 0) fail('git archive a échoué');
    // The Player's local Tauri file (updater address, frame-src) is ignored by git: it goes with the sources, as the Windows build takes it.
    const localConf = fs.existsSync(path.join(root, 'src-tauri', 'tauri.player.local.conf.json')) ? ['src-tauri/tauri.player.local.conf.json'] : [];
    const extra = spawnSync('tar', ['-cf', '-', 'dist-player', 'src-tauri/video-src', ...localConf], { cwd: root, maxBuffer: 512 * 1024 * 1024 });
    if (extra.status !== 0) fail('tar de dist-player et video-src : ' + text(extra.stderr));
    let r = ssh(`rm -rf ~/${DIR}/src && mkdir -p ~/${DIR}/src ~/${DIR}/target ~/${DIR}/cargo && tar -x -C ~/${DIR}/src`, { input: archive.stdout });
    if (r.status !== 0) fail('envoi des sources : ' + text(r.stderr));
    r = ssh(`tar -x -C ~/${DIR}/src`, { input: extra.stdout });
    if (r.status !== 0) fail('envoi de dist-player et video-src : ' + text(r.stderr));
    console.log('✓ sources en place');
}

// ---------------------------------------------------------------- the build

const kind = option('--build');
if (kind) {
    if (!['test', 'release', 'release-test', 'deb-test', 'cargo-test'].includes(kind)) fail('--build test, release, release-test, deb-test ou cargo-test');
    // The local file, when there is one, last (as release-player.mjs: localConfigArgs).
    const hasLocalConf = fs.existsSync(path.join(root, 'src-tauri', 'tauri.player.local.conf.json'));
    const confs = '--config src-tauri/tauri.player.conf.json --config src-tauri/tauri.player.linux.conf.json' + (hasLocalConf ? ' --config src-tauri/tauri.player.local.conf.json' : '');
    // The addresses the Rust side is built with (.env.local, see .env.example), as the Windows build gets them.
    const localVars = localEnv(root, {});
    const buildEnv = ['KAONA_EMBED_HOSTS', 'KAONA_APK_HOSTS'].filter((k) => localVars[k]).map((k) => `-e ${k}=${quote(localVars[k])}`).join(' ');
    // --version x.y.z-n: a number of Kaona Player's own (release-player-linux.mjs).
    const asked = option('--version');
    if (asked && !/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(asked)) fail(`--version ${asked} : x.y.z ou x.y.z-n`);
    const versioned = asked ? { version: asked } : {};
    const noUpdater = `--config '${JSON.stringify({ ...versioned, bundle: { createUpdaterArtifacts: false } })}'`;
    // The AppImage apart, without the .deb's .desktop template, as Kaona Music's release-linux.mjs does
    // (linuxdeploy finds no icon with it); the second build only bundles.
    const appimage = `--config '${JSON.stringify({ ...versioned, bundle: { createUpdaterArtifacts: false, linux: { deb: { desktopTemplate: null } } } })}'`;
    const tauri = 'node node_modules/@tauri-apps/cli/tauri.js build';
    // The finished AppImage carries what plays sound, under the licences announced (appimage-sound.sh, in LF).
    const sound = `tr -d '\\r' < scripts/linux/appimage-sound.sh > /tmp/appimage-sound.sh && sh /tmp/appimage-sound.sh "$(ls src-tauri/target/release/bundle/appimage/*.AppImage | head -1)"`;
    // release-test: the AppImage as a user gets it, with the test hooks (kaona-test), to try a film in it;
    // never given to anyone (it is built where the release's AppImage is: the next release build replaces it).
    const steps = kind === 'test'
        ? `${tauri} --debug --no-bundle --features kaona-test ${confs} ${noUpdater}`
        : kind === 'release-test'
            ? `rm -rf src-tauri/target/release/bundle && ${tauri} --bundles appimage --features kaona-test ${confs} ${appimage} && ${sound}`
            // deb-test: the .deb with the test hooks, installed in a throwaway container by --run --deb (desktop
            // entry, default applications, a second launch); never given, replaced by the next release build.
            : kind === 'deb-test'
            ? `rm -rf src-tauri/target/release/bundle && ${tauri} --bundles deb --features kaona-test ${confs} ${noUpdater}`
            // cargo-test: the crate's unit tests on Linux (linux.rs, call_watch.rs…), the page taken from dist-player/.
            : kind === 'cargo-test'
            ? `cd src-tauri && TAURI_CONFIG='{"build":{"frontendDist":"../dist-player"}}' cargo test --lib`
            : `rm -rf src-tauri/target/release/bundle && ${tauri} --bundles deb ${confs} ${noUpdater} && ${tauri} --bundles appimage ${confs} ${appimage} && ${sound}`;
    // As the host's user: HOME and CARGO_HOME of its own (the image's /usr/local/cargo is root's).
    const inner = `set -e; cd /src; npm ci --no-audit --no-fund >/dev/null 2>&1; ${steps}`;
    console.log(`→ build ${kind} sur ${HOST} (Docker, ${CPUS} processeurs)`);
    const started = Date.now();
    const r = ssh(`cd ~/${DIR} && mkdir -p home && docker run --rm --cpus ${CPUS} --user 1000:1000 -e HOME=/w/home -e CARGO_HOME=/w/cargo -e CARGO_BUILD_JOBS=${CPUS} -e PATH=/usr/local/cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin -e RUSTUP_HOME=/usr/local/rustup ${buildEnv} -v $PWD:/w -v $PWD/src:/src -v $PWD/target:/src/src-tauri/target ${BUILDER} bash -c ${quote(inner)} > build-${kind}.log 2>&1; s=$?; tail -12 build-${kind}.log; exit $s`);
    process.stdout.write(text(r.stdout));
    if (r.status !== 0) fail(`build ${kind} en échec (~/${DIR}/build-${kind}.log sur ${HOST}) ${text(r.stderr)}`.trim());
    console.log(`✓ build ${kind} en ${Math.round((Date.now() - started) / 1000)} s`);
}

// ---------------------------------------------------------------- a trial under Xvfb

const trial = option('--run');
if (trial) {
    const from = path.join(root, 'scripts', 'linux', 'trials', trial);
    if (!fs.existsSync(path.join(from, 'steps'))) fail(`scripts/linux/trials/${trial}/steps absent`);
    const out = path.resolve(option('--out') || path.join(os.tmpdir(), 'kaona-player-linux', trial));
    // The trial's files, in LF (this checkout may be in CRLF).
    const files = { 'run.sh': lf(fs.readFileSync(path.join(root, 'scripts', 'linux', 'player-trial.sh'), 'utf8')), steps: lf(fs.readFileSync(path.join(from, 'steps'), 'utf8')) };
    const js = fs.readdirSync(from).filter((f) => f.endsWith('.js'));
    for (const f of js) files[`js/${f}`] = lf(fs.readFileSync(path.join(from, f), 'utf8'));
    // What a trial sets up before the app starts (player-trial.sh), when it has it.
    if (fs.existsSync(path.join(from, 'before.sh'))) files['before.sh'] = lf(fs.readFileSync(path.join(from, 'before.sh'), 'utf8'));
    console.log(`→ essai ${trial} sur ${HOST} (Xvfb, ${Object.keys(files).length} fichier(s))`);
    // Written in a folder here, sent as one tar on ssh's input (a long command line is cut short on the way).
    const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'kpl-trial-'));
    for (const [name, body] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(stage, name)), { recursive: true });
        fs.writeFileSync(path.join(stage, name), body);
    }
    const packed = spawnSync('tar', ['-cf', '-', '.'], { cwd: stage, maxBuffer: 64 * 1024 * 1024 });
    fs.rmSync(stage, { recursive: true, force: true });
    if (packed.status !== 0) fail('tar de l’essai : ' + text(packed.stderr));
    let r = ssh(`rm -rf ~/${DIR}/trial && mkdir -p ~/${DIR}/trial/out && tar -x -C ~/${DIR}/trial && ls ~/${DIR}/trial/js | wc -l`, { input: packed.stdout });
    if (r.status !== 0) fail('envoi de l’essai : ' + text(r.stderr));
    if (Number(text(r.stdout).trim()) !== js.length) fail(`envoi de l’essai : ${text(r.stdout).trim()} script(s) arrivé(s) sur ${js.length}`);
    const app = option('--app') || '/t/debug/kaona-player';
    // A diagnosis of a film's layers (linux_render.rs, test builds): page-hidden, page-half.
    const filmDebug = option('--film-debug') || '';
    // Variables for the app, for a trial (--env A=1,B=2), WebKit's own for instance.
    const extraEnv = (option('--env') || '').split(',').filter(Boolean).map((kv) => `-e ${quote(kv)}`).join(' ');
    // --gpu: the host's GPU, its render node only (no display touched), for a headless
    // Wayland compositor in the container (player-trial.sh, TRIAL_DISPLAY=wayland).
    // --host-x11: the host's own screen and X server (GNOME's session), only when its user agrees: the trial's
    // window shows on that desktop. GPU through the render node; the trial keeps its own session bus and no sound server.
    const hostX = '--device /dev/dri/renderD128 --device /dev/dri/card1 --group-add $(getent group render | cut -d: -f3) --group-add $(getent group video | cut -d: -f3) -v /run/udev:/run/udev:ro --hostname $(hostname) -v /tmp/.X11-unix:/tmp/.X11-unix:ro -v /run/user/1000/gdm/Xauthority:/xauth:ro -e XAUTHORITY=/xauth -e DISPLAY=:0 -e TRIAL_DISPLAY=host';
    const gpu = flag('--host-x11') ? hostX : flag('--gpu') ?'--device /dev/dri/renderD128 --group-add $(getent group render | cut -d: -f3) -e TRIAL_DISPLAY=wayland' : '';
    // --deb: Kaona Player as an installed app. The last build's .deb and Kaona Music's published one, installed as
    // root in this throwaway container (with xdg-utils and gio, to ask the desktop what opens what); then the
    // trial runs as the host's user, as before, nothing written as root in the trial's folder.
    let who = `--user 1000:1000 -e APP=${quote(app)}`;
    let command = 'sh /w/run.sh';
    if (flag('--deb')) {
        const music = await musicDeb();
        r = ssh(`set -e; cd ~/${DIR} && rm -rf debtrial && mkdir debtrial && cp "$(ls target/release/bundle/deb/*.deb | head -1)" debtrial/kaona-player.deb && curl -fsSL -o debtrial/kaona-music.deb ${quote(music.url)} && ls debtrial | wc -l`);
        if (r.status !== 0 || text(r.stdout).trim() !== '2') fail('les deux .deb de l’essai : ' + text(r.stderr).trim());
        console.log(`  .deb installés d’abord : Kaona Player (dernier build) et Kaona Music ${music.version}`);
        const install = 'export DEBIAN_FRONTEND=noninteractive; { apt-get update -qq && apt-get install -y -qq /debs/kaona-music.deb /debs/kaona-player.deb xdg-utils libglib2.0-bin desktop-file-utils; } >/tmp/apt.log 2>&1 || { tail -20 /tmp/apt.log; exit 1; }; exec setpriv --reuid=1000 --regid=1000 --clear-groups sh /w/run.sh';
        who = '--user 0 -v $PWD/debtrial:/debs:ro -e APP=/usr/bin/kaona-player';
        command = `sh -c ${quote(install)}`;
    }
    r = ssh(`cd ~/${DIR} && docker run --rm --cpus ${CPUS} ${who} --shm-size=1g -e KAONA_FILM_DEBUG=${quote(filmDebug)} ${extraEnv} ${gpu} -v $PWD/trial:/w -v $PWD/target:/t:ro -v $PWD/src:/src:ro ${TESTER} ${command} > trial.log 2>&1; s=$?; cat trial.log; exit $s`, { timeout: 30 * 60 * 1000 });
    process.stdout.write(text(r.stdout));
    fs.rmSync(out, { recursive: true, force: true });
    fs.mkdirSync(out, { recursive: true });
    const got = spawnSync('scp', ['-q', '-r', `${HOST}:${DIR}/trial/out/.`, out], { encoding: 'utf8' });
    if (got.status !== 0) console.log(`(rapatriement de out/ : ${got.stderr.trim()})`);
    console.log(`${r.status === 0 ? '✓' : '✗'} essai ${trial} : ${out}`);
    if (r.status !== 0) process.exit(1);
}

// ---------------------------------------------------------------- the .deb beside Kaona Music's

// Kaona Player's .deb and Kaona Music's published one (kaona-api), installed together in a throwaway
// container of the test image, as root there only: no file in common, the right names (trials/deb/install.sh).
if (flag('--deb-check')) {
    const script = lf(fs.readFileSync(path.join(root, 'scripts', 'linux', 'trials', 'deb', 'install.sh'), 'utf8'));
    const offer = await musicDeb();
    const music = offer.url;
    console.log(`→ .deb de Kaona Player à côté de celui de Kaona Music ${offer.version} (conteneur jetable)`);
    const r = ssh(`set -e; cd ~/${DIR} && rm -rf debcheck && mkdir debcheck && cat > debcheck/install.sh && cp "$(ls target/release/bundle/deb/*.deb | head -1)" debcheck/kaona-player.deb && curl -fsSL -o debcheck/kaona-music.deb ${quote(music)} && docker run --rm --user 0 -v $PWD/debcheck:/w ${TESTER} sh /w/install.sh`, { input: script, timeout: 20 * 60 * 1000 });
    process.stdout.write(text(r.stdout));
    if (r.status !== 0) fail('installation des deux .deb : ' + text(r.stderr).trim());
}

// ---------------------------------------------------------------- the bundles, back here

if (flag('--fetch-bundles')) {
    const out = path.resolve(option('--out') || path.join(os.tmpdir(), 'kaona-player-linux', 'bundles'));
    fs.mkdirSync(out, { recursive: true });
    for (const sub of ['deb', 'appimage']) {
        const got = spawnSync('scp', ['-q', `${HOST}:${DIR}/target/release/bundle/${sub}/*.${sub === 'deb' ? 'deb' : 'AppImage'}`, out], { encoding: 'utf8' });
        if (got.status !== 0) fail(`${sub} : ${got.stderr.trim()}`);
    }
    for (const f of fs.readdirSync(out)) console.log(`  ${f}  ${(fs.statSync(path.join(out, f)).size / 1048576).toFixed(1)} Mo`);
    console.log(`✓ paquets dans ${out}`);
}
