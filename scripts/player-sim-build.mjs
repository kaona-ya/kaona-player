// Kaolu Player (prototype): a debug build for the iOS SIMULATOR, without « tauri ios build ».
//
//   node scripts/player-sim-build.mjs [--destination <xcodebuild destination>]
//
// Why not « npx tauri ios build --debug --target aarch64-sim --config src-tauri/tauri.player.conf.json »:
// tauri-cli 2.12 (cargo-mobile2 0.22, Target::validate_sdk) refuses to build when no simulator
// runtime is at least Xcode's simulator SDK (« Xcode Simulator SDK 27.1 is not installed », with
// the iOS 27.0 runtime installed). Xcode itself builds for that runtime without complaint.
//
// So xcodebuild is run here as tauri-cli runs it (scheme kaona-app_iOS, -sdk iphonesimulator,
// -configuration debug, build), and the project's « Build Rust Code » phase
// (tauri ios xcode-script) is given what it asks the CLI for: the options of the build, over
// the small JSON-RPC WebSocket server tauri-cli keeps while Xcode builds
// (src-tauri/gen/apple/.tauri/cli-options-server.json: its address and a token; method
// « options », the token as its one parameter). The options are those of
// « tauri ios build --config src-tauri/tauri.player.conf.json »: dev false, features
// tauri/custom-protocol, args --lib, the config to merge.
//
// The app is left in src-tauri/gen/apple/build/sim/Build/Products/debug-iphonesimulator/.
// No signing identity is needed (a simulator build is signed « to run locally »).

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { withoutPublishSecrets } from './publish-target.mjs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apple = path.join(root, 'src-tauri', 'gen', 'apple');
const argv = process.argv.slice(2);
const option = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
const destination = option('--destination', 'generic/platform=iOS Simulator');
const derived = path.join(apple, 'build', 'sim');

for (const need of ['dist-player/player-build.json', 'src-tauri/video-src/COMMIT']) {
    if (!fs.existsSync(path.join(root, need))) { console.error('player-sim-build: ' + need + ' absent (vendor-video.mjs, build-player.mjs)'); process.exit(1); }
}

const playerConf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri', 'tauri.player.conf.json'), 'utf8'));
// An OsString as serde writes it on a Unix.
const osString = (s) => ({ Unix: [...Buffer.from(String(s), 'utf8')] });
const options = {
    dev: false,
    features: ['tauri/custom-protocol'],
    args: ['--lib'],
    noise_level: 'Polite',
    vars: { RUST_LOG_STYLE: osString('always'), PATH: osString(process.env.PATH || '') },
    config: [playerConf],
    target_device: null,
};
const token = crypto.randomBytes(24).toString('hex');

// ---------------------------------------------------------------- the options server (a text frame in, one out)

function frame(text) {
    const body = Buffer.from(text, 'utf8');
    let head;
    if (body.length < 126) head = Buffer.from([0x81, body.length]);
    else if (body.length < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(body.length, 2); }
    else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(body.length), 2); }
    return Buffer.concat([head, body]);
}

function serve(socket) {
    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        for (;;) {
            if (buf.length < 2) return;
            const op = buf[0] & 0x0f;
            const masked = (buf[1] & 0x80) !== 0;
            let len = buf[1] & 0x7f;
            let at = 2;
            if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4; }
            else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); at = 10; }
            const need = at + (masked ? 4 : 0) + len;
            if (buf.length < need) return;
            let body = Buffer.from(buf.subarray(at + (masked ? 4 : 0), need));
            if (masked) { const mask = buf.subarray(at, at + 4); for (let i = 0; i < body.length; i += 1) body[i] ^= mask[i % 4]; }
            buf = buf.subarray(need);
            if (op === 0x8) { socket.end(Buffer.from([0x88, 0])); return; }
            if (op === 0x9) { socket.write(Buffer.concat([Buffer.from([0x8a, body.length]), body])); continue; }
            if (op !== 0x1) continue;
            let request = null;
            try { request = JSON.parse(body.toString('utf8')); } catch { continue; }
            const given = Array.isArray(request.params) ? request.params[0] : null;
            const known = request.method === 'options';
            const answer = known && given === token
                ? { jsonrpc: '2.0', id: request.id, result: options }
                : { jsonrpc: '2.0', id: request.id, error: { code: known ? -32001 : -32601, message: known ? 'invalid options server token' : 'Method not found' } };
            console.log('player-sim-build: « ' + request.method + ' » demandé par le script de build' + (answer.result ? '' : ' (refusé)'));
            socket.write(frame(JSON.stringify(answer)));
        }
    });
    socket.on('error', () => {});
}

const server = http.createServer((req, res) => { res.writeHead(426); res.end(); });
server.on('upgrade', (req, socket) => {
    // As tauri-cli: a page (it always says where it comes from) is refused.
    if (req.headers.origin || !req.headers['sec-websocket-key']) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    serve(socket);
});

const serverFile = path.join(apple, '.tauri', 'cli-options-server.json');
function cleanUp() { try { fs.rmSync(serverFile, { force: true }); } catch { /* gone */ } }

server.listen(0, '127.0.0.1', () => {
    const addr = '127.0.0.1:' + server.address().port;
    fs.mkdirSync(path.dirname(serverFile), { recursive: true });
    const ignore = path.join(path.dirname(serverFile), '.gitignore');
    if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n');
    fs.rmSync(serverFile, { force: true });
    fs.writeFileSync(serverFile, JSON.stringify({ addr, token }), { mode: 0o600, flag: 'wx' });

    // xcodegen and Xcode both want the two folders there (git does not keep them).
    for (const dir of ['Externals', 'assets']) fs.mkdirSync(path.join(apple, dir), { recursive: true });
    const args = [
        '-scheme', 'kaona-app_iOS',
        '-workspace', path.join(apple, 'kaona-app.xcodeproj', 'project.xcworkspace'),
        '-sdk', 'iphonesimulator',
        '-configuration', 'debug',
        '-destination', destination,
        '-derivedDataPath', derived,
        'build',
    ];
    console.log('player-sim-build: options sur ' + addr + ' ; xcodebuild ' + args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' '));
    const t0 = Date.now();
    const child = spawn('xcodebuild', args, { cwd: apple, stdio: 'inherit', env: { ...withoutPublishSecrets(process.env), FORCE_COLOR: '--force-color' } });
    const stop = (signal) => { try { child.kill(signal); } catch { /* gone */ } };
    process.on('SIGINT', () => stop('SIGINT'));
    process.on('SIGTERM', () => stop('SIGTERM'));
    child.on('exit', (code, signal) => {
        cleanUp();
        server.close();
        const seconds = Math.round((Date.now() - t0) / 1000);
        if (code === 0) {
            const products = path.join(derived, 'Build', 'Products', 'debug-iphonesimulator');
            const app = fs.existsSync(products) ? fs.readdirSync(products).find((n) => n.endsWith('.app')) : null;
            console.log('\nKP_SIM_BUILD_OK ' + seconds + ' s ' + (app ? path.join(products, app) : '(app introuvable dans ' + products + ')'));
            process.exit(0);
        }
        console.log('\nKP_SIM_BUILD_FAILED ' + seconds + ' s (code ' + code + (signal ? ', ' + signal : '') + ')');
        process.exit(code || 1);
    });
});
