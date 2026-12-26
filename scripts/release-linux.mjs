#!/usr/bin/env node
// Kaona for Linux (Ubuntu 22.04 and later), built in Docker on the Linux host
// named by KAONA_LINUX_HOST (an ssh name)
// (scripts/linux/Dockerfile, image kaona-linux-builder) from the commit in
// HEAD, then copied back here: this script only builds, signs nothing and
// publishes nothing (each file is then signed and published by
// scripts/release-desktop.mjs --artifact, the commands are printed at the end).
// It refuses to start with the updater's key in the environment. Two builds of the same version:
//   linux-x86_64       the AppImage (updates itself in place)
//   linux-x86_64-deb   the .deb (the updater installs the next one with dpkg)
// Both stay downloadable at kaona-api /v1/updates/files/Kaona_<v>_linux-….
//
//   node scripts/release-linux.mjs            build and copy back
//   node scripts/release-linux.mjs --image    make the image on that host, once
//                                             (and again when the Dockerfile changes)

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { signingKeyVarsIn, buildKeyMessage } from './publish-target.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const present = signingKeyVarsIn(process.env);
if (present.length) { console.error('✗ ' + buildKeyMessage(present)); process.exit(1); }
const version = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')).version;
// The Linux build host: an ssh name, with Docker, given by KAONA_LINUX_HOST.
const HOST = process.env.KAONA_LINUX_HOST || '';
if (!/^[A-Za-z0-9_.@-]+$/.test(HOST)) { console.error('✗ KAONA_LINUX_HOST absent ou invalide (nom ssh de la machine Linux qui construit)'); process.exit(1); }
const fail = (msg) => { console.error('✗ ' + msg); process.exit(1); };
const ssh = (script, opts = {}) => spawnSync('ssh', ['-o', 'ConnectTimeout=15', HOST, script], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });

// 0. The image: Ubuntu 22.04, WebKitGTK, Node and Rust (~2 GB, ~10 min the first time).
// Made again when it is missing (a Docker clean-up may remove it): a release
// never fails for want of it.
function buildImage() {
    console.log(`→ image kaona-linux-builder sur ${HOST} (scripts/linux/Dockerfile)`);
    const dockerfile = fs.readFileSync(path.join(root, 'scripts/linux/Dockerfile'));
    const r = ssh('mkdir -p ~/kaona-linux/ctx && cat > ~/kaona-linux/ctx/Dockerfile && cd ~/kaona-linux/ctx && docker build -t kaona-linux-builder . > image.log 2>&1; s=$?; tail -4 image.log; exit $s', { input: dockerfile });
    process.stdout.write(r.stdout || '');
    if (r.status !== 0) fail(`l'image n'a pas été construite (~/kaona-linux/ctx/image.log sur ${HOST}) ${r.stderr || ''}`.trim());
    console.log(`✓ image kaona-linux-builder prête sur ${HOST}`);
}
if (process.argv.includes('--image')) { buildImage(); process.exit(0); }
const image = ssh('docker image inspect kaona-linux-builder > /dev/null 2>&1');
if (image.status === 255) fail(`${HOST} injoignable par ssh : ${image.stderr.trim()}`);
if (image.status !== 0) buildImage();

// 1. The sources of HEAD, sent as they are committed.
console.log(`→ sources ${version} vers ${HOST}`);
const archive = spawnSync('git', ['archive', '--format=tar', 'HEAD'], { cwd: root, maxBuffer: 512 * 1024 * 1024 });
if (archive.status !== 0) fail('git archive a échoué');
// The last build's files are root's (the container's): removed from inside one.
const put = ssh('mkdir -p ~/kaona-linux && docker run --rm -v ~/kaona-linux:/w kaona-linux-builder rm -rf /w/src && mkdir -p ~/kaona-linux/src ~/kaona-linux/target ~/kaona-linux/cargo && tar -x -C ~/kaona-linux/src', { input: archive.stdout });
if (put.status !== 0) fail('envoi des sources : ' + put.stderr);

// 2. The build, without updater artifacts (no key there): .deb and AppImage.
console.log('→ build Linux (Docker, ~4 min)');
// The AppImage apart, without the .deb's .desktop template (tauri.linux.conf.json):
// Tauri gives it to the AppImage too, and linuxdeploy then finds no icon
// (« Could not find suitable icon for Icon entry », 0.2.37). The second build
// only bundles: the binary is already there.
const config = JSON.stringify({ bundle: { createUpdaterArtifacts: false }, build: { beforeBuildCommand: 'node node_modules/vite/bin/vite.js build' } });
const appimageConfig = JSON.stringify({ bundle: { createUpdaterArtifacts: false, linux: { deb: { desktopTemplate: null } } }, build: { beforeBuildCommand: '' } });
const inner = `npm ci --no-audit --no-fund >/dev/null 2>&1 && rm -rf src-tauri/target/release/bundle && node node_modules/@tauri-apps/cli/tauri.js build --bundles deb --config '${config}' && node node_modules/@tauri-apps/cli/tauri.js build --bundles appimage --config '${appimageConfig}'`;
const build = ssh(`cd ~/kaona-linux && docker run --rm -v $PWD/src:/src -v $PWD/target:/src/src-tauri/target -v $PWD/cargo:/usr/local/cargo/registry kaona-linux-builder bash -lc ${JSON.stringify(inner)} > build.log 2>&1; s=$?; tail -6 build.log; exit $s`);
process.stdout.write(build.stdout);
if (build.status !== 0) fail('le build Linux a échoué (~/kaona-linux/build.log sur ' + HOST + ')');

// 3. Back here, to be signed and published as a separate step.
const out = path.join(root, 'src-tauri/target/linux');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const files = [`appimage/Kaona_${version}_amd64.AppImage`, `deb/Kaona_${version}_amd64.deb`];
for (const f of files) {
    const r = spawnSync('scp', ['-q', `${HOST}:kaona-linux/target/release/bundle/${f}`, out], { stdio: 'inherit' });
    if (r.status !== 0) fail('copie de ' + f);
}
console.log(`✓ Linux ${version} construit, pas publié. Pour signer et publier :`);
for (const [f, target] of [[files[0], 'linux-x86_64'], [files[1], 'linux-x86_64-deb']]) {
    console.log(`  node scripts/release-desktop.mjs --artifact="src-tauri/target/linux/${path.basename(f)}" --target=${target}`);
}
