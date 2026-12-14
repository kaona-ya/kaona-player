// « Suivre ma foulée »: the iPhone runs the glide itself (KaonaStrideGlide, at
// the end of WidgetBridge.swift), since the page sleeps screen locked. This
// compares it with the page's (src/app/stride-core.js createGlide) on the
// written runs of scripts/check-stride.mjs: the lines between the
// « stride:glide » marks are compiled alone with a few lines that play the
// same words to it, and every step's speed must be the page's.
//
// On a Mac (swiftc): node scripts/check-stride-swift.mjs
// Elsewhere it says so and passes: not part of scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runs, script, play } from './check-stride.mjs';
import { engineArgs } from '../src/app/stride-core.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const HARNESS = `
let input = FileHandle.standardInput.readDataToEndOfFile()
let list = (try! JSONSerialization.jsonObject(with: input)) as! [[String: Any]]
var out: [[Double]] = []
for r in list {
    var g = KaonaStrideGlide(start: (r["start"] as! NSNumber).doubleValue)
    g.points = (r["points"] as! [[NSNumber]]).map { ($0[0].doubleValue, $0[1].doubleValue) }
    g.tau = (r["tau"] as! NSNumber).doubleValue
    g.hold = (r["hold"] as! NSNumber).doubleValue
    g.jump = (r["jump"] as! NSNumber).doubleValue
    var speeds: [Double] = []
    for e in r["events"] as! [[Any]] {
        let kind = e[0] as! String
        let t = (e[1] as! NSNumber).doubleValue
        if kind == "s" { g.sample(t, (e[2] as! NSNumber).doubleValue) }
        else if kind == "p" { g.stopped(t) }
        else { g.step(t); speeds.append(g.speed) }
    }
    out.append(speeds)
}
print(String(data: try! JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
`;

function main() {
    if (spawnSync('swiftc', ['--version'], { encoding: 'utf8' }).status !== 0) {
        console.log('foulée : pas de swiftc ici, comparaison avec le moteur de l’iPhone sautée (à lancer sur le Mac)');
        return;
    }
    const swift = fs.readFileSync(path.join(root, 'src-tauri/gen/apple/Sources/kaona-app/WidgetBridge.swift'), 'utf8').replace(/\r\n/g, '\n');
    const m = swift.match(/\/\/ stride:glide:begin[^\n]*\n([\s\S]*?)\/\/ stride:glide:end/);
    assert.ok(m, 'les marques « stride:glide » de WidgetBridge.swift');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaona-stride-'));
    try {
        const file = path.join(dir, 'main.swift');
        const bin = path.join(dir, 'glide');
        fs.writeFileSync(file, `import Foundation\n\n${m[1]}\n${HARNESS}`);
        const built = spawnSync('swiftc', ['-O', '-o', bin, file], { encoding: 'utf8' });
        assert.equal(built.status, 0, 'swiftc : ' + built.stderr);
        const all = Object.entries(runs()).map(([name, r]) => {
            const events = script(r);
            const a = engineArgs(r.settings || null);
            return { name, start: r.start == null ? 1 : r.start, points: a.points, tau: a.tau, hold: a.hold, jump: a.jump, events, page: play({ ...r, events }).map((l) => l.speed) };
        });
        const ran = spawnSync(bin, [], { input: JSON.stringify(all.map(({ page, name, ...r }) => r)), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        assert.equal(ran.status, 0, 'le glissement compilé : ' + ran.stderr);
        const phone = JSON.parse(ran.stdout);
        let steps = 0;
        all.forEach((r, i) => {
            assert.equal(phone[i].length, r.page.length, `${r.name} : autant de pas`);
            r.page.forEach((v, k) => {
                assert.ok(Math.abs(v - phone[i][k]) <= 1e-9, `${r.name}, pas ${k} : page ${v}, iPhone ${phone[i][k]}`);
                steps++;
            });
        });
        console.log(`foulée : le glissement de l’iPhone donne les vitesses de la page (${all.length} sorties, ${steps} pas)`);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

main();
