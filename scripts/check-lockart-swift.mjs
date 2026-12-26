// The lock screen's moving cover (KaonaLockFilm, at the end of KaonaAudio.swift)
// is made while the music plays, often in the background, where iOS closes an
// app that keeps the processor busy. The lines between the « lockart:film »
// marks are compiled alone: the film must be whole, take little of one core,
// and stop as soon as another cover is wanted.
//
// On a Mac (swiftc): node scripts/check-lockart-swift.mjs
// Elsewhere it says so and passes: not part of scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const HARNESS = `
func cpu() -> Double {
    var r = rusage()
    getrusage(RUSAGE_SELF, &r)
    return Double(r.ru_utime.tv_sec + r.ru_stime.tv_sec) + Double(r.ru_utime.tv_usec + r.ru_stime.tv_usec) / 1e6
}
func picture(_ n: Int) -> CGImage {
    let c = CGContext(data: nil, width: n, height: n, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    for i in 0..<400 {
        c.setFillColor(red: Double(i % 7) / 7, green: Double(i % 11) / 11, blue: Double(i % 5) / 5, alpha: 1)
        c.fill(CGRect(x: (i * 37) % n, y: (i * 91) % n, width: n / 6, height: n / 9))
    }
    return c.makeImage()!
}
let dir = URL(fileURLWithPath: CommandLine.arguments[1])
var out: [[String: Any]] = []
for n in [Int(CommandLine.arguments[2])!] where n > 0 {
    let url = dir.appendingPathComponent("\\(n).mp4")
    let c0 = cpu(), t0 = Date()
    let film = KaonaLockFilm(picture(n))!
    let still = film.still()!
    let ok = film.write(to: url, while: { true })
    let used = cpu() - c0, took = Date().timeIntervalSince(t0)
    let asset = AVURLAsset(url: url)
    let track = try! await asset.loadTracks(withMediaType: .video)[0]
    let size = try! await track.load(.naturalSize)
    let reader = try! AVAssetReader(asset: asset)
    let frames = AVAssetReaderTrackOutput(track: track, outputSettings: nil)
    reader.add(frames)
    reader.startReading()
    var count = 0
    while let b = frames.copyNextSampleBuffer() { count += CMSampleBufferGetNumSamples(b) }
    out.append(["n": n, "ok": ok, "cpu": used, "took": took, "w": size.width, "h": size.height, "still": [still.width, still.height],
                "seconds": try! await asset.load(.duration).seconds, "frames": count])
}
if CommandLine.arguments[2] == "0" {
    var asked = 0
    let left = KaonaLockFilm(picture(1400))!.write(to: dir.appendingPathComponent("left.mp4"), while: { asked += 1; return asked < 10 })
    out.append(["left": left, "asked": asked])
}
print(String(data: try! JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
`;

async function main() {
    if (spawnSync('swiftc', ['--version'], { encoding: 'utf8' }).status !== 0) {
        console.log('pochette animée : pas de swiftc ici, essai sauté (à lancer sur le Mac)');
        return;
    }
    const swift = fs.readFileSync(path.join(root, 'src-tauri/gen/apple/Sources/kaona-app/KaonaAudio.swift'), 'utf8').replace(/\r\n/g, '\n');
    const m = swift.match(/\/\/ lockart:film:begin[^\n]*\n([\s\S]*?)\/\/ lockart:film:end/);
    assert.ok(m, 'les marques « lockart:film » de KaonaAudio.swift');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaona-lockart-'));
    try {
        const file = path.join(dir, 'main.swift');
        const bin = path.join(dir, 'film');
        fs.writeFileSync(file, `import AVFoundation\nimport CoreGraphics\n\nfunc kaonaLog(_ m: String) {}\n${m[1]}\n${HARNESS}`);
        const built = spawnSync('swiftc', ['-O', '-o', bin, file], { encoding: 'utf8' });
        assert.equal(built.status, 0, 'swiftc : ' + built.stderr);
        // One process each, at the same time: 0 is the film stopped on the way.
        const all = await Promise.all([300, 1400, 3000, 0].map(async (n) => JSON.parse((await promisify(execFile)(bin, [dir, String(n)])).stdout)[0]));
        const left = all.pop();
        for (const f of all) {
            assert.equal(f.ok, true, `${f.n} px : faite`);
            assert.deepEqual([f.w, f.h, f.still, f.frames, Math.round(f.seconds)], [750, 1000, [750, 1000], 360, 12], `${f.n} px : 12 s en 750 × 1000`);
            assert.ok(f.cpu / f.took < 0.5, `${f.n} px : ${Math.round(100 * f.cpu / f.took)} % d'un cœur`);
            console.log(`  ok   ${f.n} px : ${f.cpu.toFixed(2)} s de processeur en ${f.took.toFixed(1)} s (${Math.round(100 * f.cpu / f.took)} %)`);
        }
        assert.deepEqual([left.left, left.asked], [false, 10], 'une autre pochette demandée : arrêt tout de suite');
        assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.mp4')).sort(), ['1400.mp4', '300.mp4', '3000.mp4'], 'rien ne reste d’une pochette arrêtée');
        console.log('  ok   une autre pochette demandée : arrêt, rien ne reste');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

await main();
