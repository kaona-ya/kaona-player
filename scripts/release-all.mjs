#!/usr/bin/env node
// One version, every platform: bumps the version of Kaona Music, then
// publishes the web version and the iPhone build, builds the Windows, Android,
// Mac and Linux ones (signed and published afterwards with
// release-desktop.mjs --artifact and release-android.mjs --artifact), each
// from the same commit of main, and says what happened.
//
//   node scripts/release-all.mjs patch            0.2.4 → 0.2.5, everywhere
//   node scripts/release-all.mjs minor            0.2.4 → 0.3.0
//   node scripts/release-all.mjs 0.3.0            an exact version
//   node scripts/release-all.mjs --no-bump        publish the current version where it is missing
//   --only web,windows,android,ios,macos,linux    some platforms only (the version stays shared)
//   --notes "…"                                   release notes (else the commits since the last version)
//   --dry-run                                     say what would be done, do nothing
//                                                 (main is still brought up to date, fast-forward)
//
// Each step stops at its first problem; the others go on, and the summary
// says which ones failed. Nothing is signed or sent to kaona-api here: it
// refuses to start when a release key or its password is in the environment,
// and no step gets a publication token. What each step needs:
//   web      KAONA_WEB_DEPLOY: a PowerShell script of your own that deploys
//            the web version, called with -Message "kaona-player: <version>"
//            and expected to print "OK : production"
//   windows  scripts/release-desktop.mjs (Rust; build only, no updater key in the environment)
//   android  scripts/android-env.ps1 + scripts/release-android.mjs (SDK, NDK;
//            build only, no keystore password in the environment)
//   ios      KAONA_MAC_HOST (ssh name of the Mac), KAONA_MAC_IOS_DIR (its
//            checkout, relative to its home), KAONA_IOS_RELEASE_COMMAND (a
//            script on the Mac, relative to its home, opened in Terminal, that
//            writes its output to ~/kaona-ios-build.log); optional
//            KAONA_IOS_INSTALL_LATER (a script started when the build is ready
//            but the device is not reachable)
//   macos    KAONA_MAC_HOST, KAONA_MAC_DIR (its checkout for the Mac build),
//            scripts/release-macos.command there, run in a signed-in session:
//            the keychain holds the Developer ID certificate and the
//            notarization password
//            For both, the commit goes to the Mac from here (git bundle + scp),
//            so the Mac needs no access to the git remote.
//   linux    scripts/release-linux.mjs (see its header)
// Each step's full output: <temp>/kaona-release-all/<step>.log.
// Production is touched: run it only once the release is agreed.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { localEnv } from './local-config.mjs';
import { signingKeyVarsIn, buildKeyMessage, withoutPublishSecrets } from './publish-target.mjs';
import { releaseNotes } from './release-notes.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const option = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const dryRun = flag('--dry-run');
const PLATFORMS = ['web', 'windows', 'android', 'ios', 'macos', 'linux'];
const only = (option('--only') || PLATFORMS.join(',')).split(',').map((s) => s.trim()).filter(Boolean);
for (const p of only) if (!PLATFORMS.includes(p)) { console.error(`✗ plateforme inconnue : ${p}`); process.exit(1); }
const bumpArg = flag('--no-bump') ? null : (argv.find((a) => /^(patch|minor|major|\d+\.\d+\.\d+)$/.test(a)) || 'patch');

const say = (m) => console.log(m);
const fail = (m) => { console.error('✗ ' + m); process.exit(1); };
// Before anything runs, as release-desktop.mjs: the tests and the builds run the code of every dependency.
{
    const present = signingKeyVarsIn(localEnv(root));
    if (present.length) fail(buildKeyMessage(present));
}
// What every child gets: no key, no publication token, no admin address.
const childEnv = withoutPublishSecrets(process.env);
// A step's output goes to its log file, not to a pipe: a process the step
// leaves running (adb's server, a Gradle or Kotlin daemon) holds that output,
// and spawnSync waits for a pipe to close, for as long as that process lives
// (an hour for Android 0.2.19). With a file it returns when the step ends.
const logDir = path.join(os.tmpdir(), 'kaona-release-all');
const logOf = (step) => path.join(logDir, `${step}.log`);
let step = 'release';
function run(cmd, args, { cwd = root, env = childEnv, quiet = false } = {}) {
    if (dryRun) { say(`  (à blanc) ${cmd} ${args.join(' ')}`); return { status: 0, out: '' }; }
    fs.mkdirSync(logDir, { recursive: true });
    // A file of its own, opened for writing, then added to the step's log:
    // Windows' ssh.exe writes nothing at all into a file opened for appending
    // (the ios and macos steps of 0.2.23 read back an empty output).
    const part = logOf(step) + '.part';
    const fd = fs.openSync(part, 'w');
    let r;
    try { r = spawnSync(cmd, args, { cwd, env, stdio: ['ignore', fd, fd] }); } finally { fs.closeSync(fd); }
    const out = fs.readFileSync(part, 'utf8') + (r.error ? `\nError: ${r.error.message}` : '');
    fs.appendFileSync(logOf(step), out);
    fs.rmSync(part, { force: true });
    if (!quiet) process.stdout.write(out.split('\n').filter((l) => /✓|✗|OK :|ECHEC|INSTALLE|passed|publié|--artifact=|Error|error:/i.test(l)).map((l) => '  ' + l.trim()).join('\n') + '\n');
    return { status: r.status, out };
}
const git = (...a) => spawnSync('git', a, { cwd: root, encoding: 'utf8', env: childEnv });

// ----- 1. main, clean, up to date, tests green -----------------------------
if (git('branch', '--show-current').stdout.trim() !== 'main') fail('à lancer sur main');
const dirty = !!git('status', '--porcelain').stdout.trim();
if (dirty) {
    if (dryRun) say('! des changements non commités (ignoré à blanc)');
    else fail('des changements non commités : commite ou mets-les de côté d’abord');
}
// The pull may bring a newer version of this script or of what it imports,
// and this process would go on with the one it had loaded (Linux 0.2.20 went
// out that way, without the layout test). When main moves, the files just
// pulled run instead, with the same arguments, and do not pull again. A dry
// run pulls too (fast-forward, clean tree only): it tries what a real run
// would run.
if (!process.env.KAONA_RELEASE_PULLED) {
    const before = git('rev-parse', 'HEAD').stdout.trim();
    if (!dryRun) { const p = git('pull', '-q', '--rebase', 'origin', 'main'); if (p.status) fail('git pull : ' + p.stderr); }
    else if (!dirty) { const p = git('pull', '-q', '--ff-only', 'origin', 'main'); if (p.status) say('! git pull --ff-only impossible (ignoré à blanc) : ' + p.stderr.trim()); }
    const after = git('rev-parse', 'HEAD').stdout.trim();
    if (after !== before) {
        say(`• main a avancé (${before.slice(0, 7)} → ${after.slice(0, 7)}) : relance avec les fichiers à jour`);
        const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...argv], { cwd: root, stdio: 'inherit', env: { ...childEnv, KAONA_RELEASE_PULLED: '1' } });
        process.exit(r.status ?? 1);
    }
}
say('• Tests');
const tests = spawnSync(process.execPath, ['scripts/check.mjs'], { cwd: root, env: childEnv, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const last = ((tests.stdout || '').trim().split('\n').pop() || '');
if (tests.status || !/passed/.test(last) || /failures/.test(last)) {
    // check.mjs writes the name of a failing group to stderr: keep it, the
    // failure of a Mac step cannot be found again without it.
    fs.mkdirSync(logDir, { recursive: true });
    fs.writeFileSync(logOf('tests'), (tests.stdout || '') + '\n--- stderr ---\n' + (tests.stderr || ''));
    const failed = (tests.stderr || '').split('\n').filter((l) => /^ {2}FAIL /.test(l)).join('\n');
    fail('tests : ' + last + (failed ? '\n' + failed : '') + '\n  journal : ' + logOf('tests'));
}
say('  ' + last);
// The layout at a phone's size and a desktop's, in a headless browser (the
// 0.2.19 went out with a phone page 75 px wide): scripts/check-phone-layout.mjs,
// then Kaolu Player's own page on a computer: scripts/check-desk-layout.mjs.
say('• Mise en page (téléphone, bureau)');
for (const script of ['scripts/check-phone-layout.mjs', 'scripts/check-desk-layout.mjs']) {
    const layout = spawnSync(process.execPath, [script], { cwd: root, env: childEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 5 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 });
    const layoutLines = (layout.stdout || '').trim().split('\n');
    if (layout.status !== 0) fail('mise en page :\n' + (layoutLines.filter((l) => /FAIL|^ {7}|✗/.test(l)).join('\n') || (layout.error && layout.error.message) || layout.stderr));
    say('  ' + layoutLines.pop());
}

// ----- 2. the version, shared by every platform ------------------------------
const confPath = path.join(root, 'src-tauri/tauri.conf.json');
const current = JSON.parse(fs.readFileSync(confPath, 'utf8')).version;
function next(v, how) {
    if (/^\d+\.\d+\.\d+$/.test(how)) return how;
    const [a, b, c] = v.split('.').map(Number);
    return how === 'major' ? `${a + 1}.0.0` : how === 'minor' ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`;
}
const version = bumpArg ? next(current, bumpArg) : current;
const lastTag = git('log', '-1', '--format=%H', '-S', `"version": "${current}"`, '--', 'src-tauri/tauri.conf.json').stdout.trim();
// What the update says (release-notes.mjs): no « Merge remote-tracking branch… ».
const notes = option('--notes') || releaseNotes(git('log', '--format=%s', `${lastTag || 'HEAD~10'}..HEAD`).stdout.split('\n')) || `Kaona ${version}`;
say(`• Version ${current}${bumpArg ? ' → ' + version : ' (inchangée)'} pour : ${only.join(', ')}`);

if (bumpArg && version !== current) {
    const swap = (file, from, to) => {
        const f = path.join(root, file);
        const s = fs.readFileSync(f, 'utf8');
        const out = s.replace(from, to);
        if (out === s) fail(`version introuvable dans ${file}`);
        if (!dryRun) fs.writeFileSync(f, out);
    };
    swap('src-tauri/tauri.conf.json', `"version": "${current}"`, `"version": "${version}"`);
    swap('package.json', `"version": "${current}"`, `"version": "${version}"`);
    swap('src-tauri/Cargo.toml', new RegExp(`^version = "${current.replace(/\./g, '\\.')}"`, 'm'), `version = "${version}"`);
    swap('src-tauri/Cargo.lock', new RegExp(`(name = "kaona-app"\\r?\\nversion = )"${current.replace(/\./g, '\\.')}"`), `$1"${version}"`);
    if (!dryRun) {
        git('add', 'package.json', 'src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock');
        const c = git('commit', '-q', '-m', `chore: version ${version}\n\n${notes}`);
        if (c.status) fail('commit de version : ' + c.stderr);
        const p = git('push', '-q', 'origin', 'main');
        if (p.status) fail('push : ' + p.stderr);
    }
}

// ----- 3. each platform from that commit -------------------------------------
const home = process.env.USERPROFILE || process.env.HOME || '';
// Windows spells it Path or PATH: a copy of the environment may hold both,
// and the child would get the old one. One PATH, with Rust first, without
// a stray quote some Windows PATHs carry.
const basePath = String(process.env.Path || process.env.PATH || '').replace(/"/g, '');
const withRust = Object.fromEntries(Object.entries(childEnv).filter(([k]) => k.toUpperCase() !== 'PATH'));
withRust.PATH = `${path.join(home, '.cargo', 'bin')}${path.delimiter}${basePath}`;
withRust.RELEASE_NOTES = notes;
const results = {};
const ps = (script) => run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], { env: withRust });

// An ssh login on the Mac may not reach the git remote (its key often lives
// in the agent of the graphical session only). So the commit goes from here:
// a git bundle of what the Mac's checkout `dir` lacks, copied by scp. Returns
// the commands that bring that checkout to it, for the step's script on the
// Mac, in place of a git pull.
const macHost = () => {
    const h = process.env.KAONA_MAC_HOST || '';
    if (!/^[A-Za-z0-9_.@-]+$/.test(h)) throw new Error('KAONA_MAC_HOST absent ou invalide (nom ssh du Mac)');
    return h;
};
// A folder or script on the Mac, relative to its home: no spaces, no quotes.
const macPath = (name) => {
    const v = process.env[name] || '';
    if (!/^[A-Za-z0-9_./-]+$/.test(v) || v.split('/').includes('..')) throw new Error(`${name} absent ou invalide (chemin sous le dossier personnel du Mac)`);
    return '~/' + v.replace(/^\/+/, '');
};
function toMac(dir) {
    const head = git('rev-parse', 'HEAD').stdout.trim();
    const name = `${path.basename(dir)}.bundle`;
    const there = `git fetch -q ~/${name} main && git merge -q --ff-only FETCH_HEAD; s=$?; rm -f ~/${name}; [ $s = 0 ] || { echo "✗ ${dir} ne passe pas à ${head.slice(0, 7)} (merge --ff-only)"; exit 2; }`;
    const mac = macHost();
    if (dryRun) { say(`  (à blanc) git bundle de ${head.slice(0, 7)} → ${mac}:${name}`); return there; }
    const q = spawnSync('ssh', ['-o', 'ConnectTimeout=15', mac, `cd ${dir} && git rev-parse HEAD && git branch --show-current`], { encoding: 'utf8', env: childEnv, timeout: 60000 });
    const [base, branch] = (q.stdout || '').trim().split(/\s+/);
    if (q.status !== 0 || !/^[0-9a-f]{40}$/.test(base || '')) throw new Error(`le Mac ne dit pas où en est ${dir} : ${(q.stderr || '').trim()}`);
    if (branch !== 'main') throw new Error(`${dir} est sur la branche ${branch || '(détachée)'}, pas sur main`);
    if (base === head) return `: déjà à ${head.slice(0, 7)}`;
    if (git('merge-base', '--is-ancestor', base, head).status !== 0) throw new Error(`${dir} est à ${base.slice(0, 7)}, absent de main ici (commits faits sur le Mac ?)`);
    const file = path.join(os.tmpdir(), name);
    const b = git('bundle', 'create', '-q', file, 'main', `^${base}`);
    if (b.status) throw new Error('git bundle : ' + b.stderr.trim());
    // A bare name from the temp folder: scp would read "C:" as a host.
    const c = spawnSync('scp', ['-q', '-o', 'ConnectTimeout=15', name, `${mac}:${name}`], { cwd: os.tmpdir(), encoding: 'utf8', env: childEnv, timeout: 300000 });
    fs.rmSync(file, { force: true });
    if (c.status !== 0) throw new Error('scp du bundle : ' + (c.stderr || c.error?.message || '').trim());
    say(`  ${dir} : ${base.slice(0, 7)} → ${head.slice(0, 7)} (bundle)`);
    return there;
}

const steps = {
    web: () => {
        const deploy = process.env.KAONA_WEB_DEPLOY;
        if (!deploy || !fs.existsSync(deploy)) throw new Error('KAONA_WEB_DEPLOY absent ou introuvable (script de mise en ligne de la version web)');
        const r = run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.resolve(deploy), '-Message', `kaona-player: ${version}`], { env: withRust });
        return r.status === 0 && (dryRun || /OK : production/.test(r.out));
    },
    windows: () => {
        const r = run(process.execPath, ['scripts/release-desktop.mjs'], { env: withRust });
        return r.status === 0 && (dryRun || /construit/.test(r.out));
    },
    android: () => {
        const r = ps(`Set-Location '${root}'; . .\\scripts\\android-env.ps1; node scripts/release-android.mjs`);
        // Gradle rewrites its wrapper's line endings: back as committed.
        if (!dryRun) git('checkout', '--', 'src-tauri/gen/android/gradlew');
        return r.status === 0 && (dryRun || /construit/.test(r.out));
    },
    ios: () => {
        // The Mac's checkout: the plists the build stamps go back first.
        const dir = macPath('KAONA_MAC_IOS_DIR');
        const command = macPath('KAONA_IOS_RELEASE_COMMAND');
        const later = process.env.KAONA_IOS_INSTALL_LATER ? macPath('KAONA_IOS_INSTALL_LATER') : '';
        const script = [
            `cd ${dir}`,
            'git checkout -- src-tauri/gen/apple/KaonaWidget/Info.plist src-tauri/gen/apple/kaona-app_iOS/Info.plist 2>/dev/null',
            toMac(dir),
            ': > ~/kaona-ios-build.log',
            `open ${command}`,
            'for i in $(seq 1 90); do grep -qE "INSTALLE ET LANCE|^ERROR:|FAILED \\*\\*|Termine" ~/kaona-ios-build.log && break; sleep 10; done',
            'if grep -q "INSTALLE ET LANCE" ~/kaona-ios-build.log; then echo "INSTALLE sur l\'iPhone"; ok=0',
            later
                ? `elif grep -q "^IPA:" ~/kaona-ios-build.log; then nohup ${later} > ~/kaona-iphone-install.log 2>&1 & echo "IPA prête, iPhone injoignable : installation dès qu'il revient"; ok=0`
                : 'elif grep -q "^IPA:" ~/kaona-ios-build.log; then echo "IPA prête, iPhone injoignable : pas installée"; ok=0',
            'else tail -5 ~/kaona-ios-build.log; ok=1; fi',
            'git checkout -- src-tauri/gen/apple/KaonaWidget/Info.plist src-tauri/gen/apple/kaona-app_iOS/Info.plist 2>/dev/null',
            'exit $ok',
        ].join('; ');
        const r = run('ssh', ['-o', 'ConnectTimeout=15', macHost(), script]);
        say('  ' + r.out.split('\n').filter((l) => /INSTALLE|IPA prête/.test(l)).join(' ').trim());
        return r.status === 0;
    },
    macos: () => {
        // Its own checkout (the iPhone builds from KAONA_MAC_IOS_DIR), run in
        // Terminal: codesign and notarytool need the session's keychain, which
        // an ssh login does not unlock. Build, notarization and upload: ~15 min.
        const script = [
            `cd ${macPath('KAONA_MAC_DIR')}`,
            toMac(macPath('KAONA_MAC_DIR')),
            ': > ~/kaona-macos-release.log',
            'open scripts/release-macos.command',
            'for i in $(seq 1 240); do grep -qE "^MACOS (OK|ECHEC)" ~/kaona-macos-release.log && break; sleep 10; done',
            'grep -E "✓|✗|→ signé|--artifact=" ~/kaona-macos-release.log',
            'grep -q "^MACOS OK" ~/kaona-macos-release.log || { tail -5 ~/kaona-macos-release.log; exit 1; }',
        ].join('; ');
        const r = run('ssh', ['-o', 'ConnectTimeout=15', macHost(), script]);
        return r.status === 0 && (dryRun || /construit/.test(r.out));
    },
    linux: () => {
        const r = run(process.execPath, ['scripts/release-linux.mjs', ...(dryRun ? ['--dry-run'] : [])], { env: withRust });
        return r.status === 0 && (dryRun || /✓ Linux .* construit/.test(r.out));
    },
};

for (const p of only) {
    say(`• ${p}`);
    step = p;
    if (!dryRun) { fs.mkdirSync(logDir, { recursive: true }); fs.writeFileSync(logOf(p), ''); }
    try { results[p] = steps[p]() ? 'ok' : 'échec'; } catch (e) { results[p] = 'échec : ' + (e.message || e); }
}

say(`\nKaona ${version} :`);
for (const p of only) say(`  ${results[p] === 'ok' ? '✓' : '✗'} ${p}${results[p] === 'ok' ? '' : ' — ' + results[p] + (dryRun ? '' : ` (journal : ${logOf(p)})`)}`);
const toSign = ['windows', 'android', 'macos', 'linux'].filter((p) => results[p] === 'ok');
if (toSign.length && !dryRun) say(`\nConstruits, pas publiés : ${toSign.join(', ')}. Signer et envoyer chaque fichier avec la commande « --artifact= » affichée plus haut (RELEASE_NOTES : « ${notes} »).`);
process.exit(Object.values(results).every((r) => r === 'ok') ? 0 : 1);
