// Redirections on the iPhone (OwnHost, in KaonaTogether.swift): what names a session goes to the host it was made for,
// as player/own-host.js does. The lines between the « own-host » marks are compiled alone, then ask two small servers of
// this computer; what these were sent is compared.
//
// On a Mac (swiftc): node scripts/check-own-host-swift.mjs
// Elsewhere it says so and passes: not part of scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const HARNESS = `
let session = URLSession(configuration: .ephemeral, delegate: OwnHost(), delegateQueue: nil)
var request = URLRequest(url: URL(string: CommandLine.arguments[1])!, timeoutInterval: 8)
request.setValue("made-up", forHTTPHeaderField: "Authorization")
request.setValue("made-up", forHTTPHeaderField: "X-Jellyfin-Token")
request.setValue("application/json", forHTTPHeaderField: "Accept")
let done = DispatchSemaphore(value: 0)
session.dataTask(with: request) { _, response, _ in
    print("\\((response as? HTTPURLResponse)?.statusCode ?? 0) \\(OwnHost.same(request.url, response?.url))")
    done.signal()
}.resume()
done.wait()
`;

async function main() {
    if (spawnSync('swiftc', ['--version'], { encoding: 'utf8' }).status !== 0) {
        console.log('redirections : pas de swiftc ici, règle de l’iPhone non essayée (à lancer sur le Mac)');
        return;
    }
    const swift = fs.readFileSync(path.join(root, 'src-tauri/gen/apple/Sources/kaona-app/KaonaTogether.swift'), 'utf8').replace(/\r\n/g, '\n');
    const m = swift.match(/\/\/ own-host:begin[^\n]*\n([\s\S]*?)\/\/ own-host:end/);
    assert.ok(m, 'les marques « own-host » de KaonaTogether.swift');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaona-own-host-'));
    let got = [];
    const serve = (name) => new Promise((ok) => {
        const s = http.createServer((q, r) => {
            const names = [q.headers.authorization, q.headers['x-jellyfin-token']].filter(Boolean).length;
            got.push(`${name} ${q.url} ${names}`);
            const to = s.sites[q.url];
            if (to) r.writeHead(to[0], { location: to[1] }); else r.writeHead(names === 2 ? 200 : 401);
            r.end();
        }).listen(0, '127.0.0.1', () => ok(s));
        s.sites = {};
    });
    const own = await serve('own');
    const other = await serve('other');
    const at = `http://127.0.0.1:${own.address().port}`;
    const elsewhere = `http://localhost:${other.address().port}`;
    try {
        const file = path.join(dir, 'main.swift');
        const bin = path.join(dir, 'own-host');
        fs.writeFileSync(file, `import Foundation\n\n${m[1]}\n${HARNESS}`);
        const built = spawnSync('swiftc', ['-O', '-o', bin, file], { encoding: 'utf8' });
        assert.equal(built.status, 0, 'swiftc : ' + built.stderr);
        const ask = (sites, there = {}) => new Promise((ok) => {
            got = [];
            own.sites = sites;
            other.sites = there;
            let said = '';
            const p = spawn(bin, [at + '/a']);
            p.stdout.on('data', (d) => { said += d; });
            p.on('close', () => ok(said.trim()));
        });
        for (const status of [301, 302, 303, 307, 308]) {
            assert.equal(await ask({ '/a': [status, '/b'] }), '200 true', `${status}, même hôte`);
            assert.deepEqual(got, ['own /a 2', 'own /b 2']);
            assert.equal(await ask({ '/a': [status, elsewhere + '/x'] }), '401 false', `${status}, autre hôte`);
            assert.deepEqual(got, ['own /a 2', 'other /x 0']);
        }
        assert.equal(await ask({ '/a': [302, elsewhere + '/x'] }, { '/x': [302, at + '/b'] }), '302 false', 'jamais de retour');
        assert.deepEqual(got, ['own /a 2', 'other /x 0']);
        console.log('redirections : la règle de l’iPhone suit celle de la page');
    } finally {
        for (const s of [own, other]) s.close();
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

await main();
