// The Android release, tried before it is published: the APK installed in an
// emulator (never a phone), launched, and Kaona's journal read. It fails when
// the app does not start (a crash, the page that never loads), as the 0.2.10 of
// Oct. 21 did: R8 had stripped a class the debug builds keep.
//
//   node scripts/check-android-release.mjs [path/to/app.apk]
//
// Without a path: the APK Gradle built last (release). An emulator running is
// used; else the AVD kaona_api35 (or the first one) is started, then stopped.
// The app is uninstalled there first: its data in the emulator are lost.
// An arm64 APK runs on the x86_64 emulator through Android's translation.
// release-android.mjs runs it before sending anything (--no-smoke to skip).

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = 'fr.lucasmoreau.kaona.player';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Android', 'Sdk');
const exe = (p) => (process.platform === 'win32' ? p + '.exe' : p);
const ADB = path.join(sdk, 'platform-tools', exe('adb'));
const EMULATOR = path.join(sdk, 'emulator', exe('emulator'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function adb(args, { serial = null, timeout = 60000 } = {}) {
    const r = spawnSync(ADB, serial ? ['-s', serial, ...args] : args, { encoding: 'utf8', timeout });
    return { ok: r.status === 0, out: (r.stdout || '') + (r.stderr || '') };
}

// adb's server, started here holding nothing of ours. Started by a plain adb
// call, it inherits our output, and release-all, waiting for that output to
// close, waits for the server (an hour for 0.2.19). A detached spawn is not
// enough on Windows: PowerShell (release-all runs this step through it) hands
// its own output to every child as an extra inheritable handle, node passes
// it on, and adb's server keeps it. Start-Process inherits no handle at all.
export function startAdbServer() {
    if (!fs.existsSync(ADB)) return;
    if (process.platform === 'win32') {
        const cmd = `$p = Start-Process -FilePath '${ADB.replace(/'/g, "''")}' -ArgumentList 'start-server' -WindowStyle Hidden -PassThru; [void]$p.WaitForExit(30000)`;
        spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', cmd], { stdio: 'ignore', windowsHide: true, timeout: 60000 });
    } else {
        spawnSync(ADB, ['start-server'], { stdio: 'ignore', timeout: 60000 });
    }
}

const emulators = () => adb(['devices']).out.split('\n').map((l) => l.trim().split(/\s+/)).filter(([id, st]) => /^emulator-\d+$/.test(id || '') && st === 'device').map(([id]) => id);

// An emulator to try it on: one running, else one started (and stopped after).
async function emulator(log) {
    const running = emulators();
    if (running.length) return { serial: running[0], started: false };
    if (!fs.existsSync(EMULATOR)) throw new Error(`émulateur Android introuvable (${EMULATOR})`);
    const avds = spawnSync(EMULATOR, ['-list-avds'], { encoding: 'utf8' }).stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const avd = avds.includes('kaona_api35') ? 'kaona_api35' : avds[0];
    if (!avd) throw new Error('aucun AVD : en créer un dans Android Studio');
    log(`démarrage de l'émulateur ${avd}…`);
    const child = spawn(EMULATOR, ['-avd', avd, '-no-boot-anim', '-no-snapshot-save', '-gpu', 'auto'], { detached: true, stdio: 'ignore' });
    child.unref();
    for (let i = 0; i < 90; i++) {
        await sleep(2000);
        const [serial] = emulators();
        if (serial && adb(['shell', 'getprop', 'sys.boot_completed'], { serial }).out.trim() === '1') { await sleep(3000); return { serial, started: true }; }
    }
    throw new Error("l'émulateur n'a pas démarré en 3 minutes");
}

/// Installs `apk` in an emulator, launches it, reads the journal: { ok, reason, lines }.
export async function smokeTest({ apk, log = (m) => console.log('  ' + m), waitMs = 45000 } = {}) {
    if (!apk || !fs.existsSync(apk)) return { ok: false, reason: `APK introuvable : ${apk}` };
    if (!fs.existsSync(ADB)) return { ok: false, reason: `adb introuvable (${ADB})` };
    startAdbServer();
    let emu;
    try { emu = await emulator(log); } catch (e) { return { ok: false, reason: e.message }; }
    const { serial } = emu;
    try {
        log(`essai sur ${serial} : ${path.basename(apk)}`);
        adb(['uninstall', PKG], { serial });
        const inst = adb(['install', apk], { serial, timeout: 180000 });
        if (!/Success/.test(inst.out)) return { ok: false, reason: 'installation refusée : ' + inst.out.trim().split('\n').pop() };
        adb(['logcat', '-c'], { serial });
        adb(['logcat', '-b', 'crash', '-c'], { serial });
        adb(['shell', 'am', 'start', '-n', `${PKG}/.MainActivity`], { serial });
        const t0 = Date.now();
        let lines = [];
        while (Date.now() - t0 < waitMs) {
            await sleep(2000);
            const crash = adb(['logcat', '-d', '-b', 'crash'], { serial }).out;
            if (crash.includes(PKG) || /FATAL EXCEPTION/.test(crash) && crash.includes('kaona')) {
                const cause = crash.split('\n').filter((l) => /Exception|Error|Caused by/.test(l)).slice(0, 3).map((l) => l.replace(/^.*?AndroidRuntime:\s*/, '')).join(' / ');
                return { ok: false, reason: 'plantage au lancement : ' + cause, lines: [] };
            }
            lines = adb(['logcat', '-d', '-s', 'Kaona'], { serial }).out.split('\n').map((l) => l.replace(/^.*?Kaona\s*:\s*/, '').trim()).filter(Boolean);
            if (lines.some((l) => l.startsWith('démarrage : bibliothèque'))) {
                // Still alive a moment later (a late crash, a worker at start).
                await sleep(5000);
                const pid = adb(['shell', 'pidof', PKG], { serial }).out.trim();
                if (!pid) return { ok: false, reason: "l'app s'est arrêtée juste après le lancement", lines };
                return { ok: true, reason: lines.find((l) => l.startsWith('démarrage :')), lines };
            }
        }
        return { ok: false, reason: `la page ne s'est pas chargée en ${waitMs / 1000} s (rien de « démarrage » dans le journal)`, lines };
    } finally {
        adb(['shell', 'am', 'force-stop', PKG], { serial });
        if (emu.started) { log("arrêt de l'émulateur"); adb(['emu', 'kill'], { serial }); }
    }
}

// From the command line.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const apk = process.argv[2] || path.join(root, 'src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk');
    const r = await smokeTest({ apk });
    console.log(r.ok ? `✓ la release démarre (${r.reason})` : `✗ ${r.reason}`);
    process.exit(r.ok ? 0 : 1);
}
