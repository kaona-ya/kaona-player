// What the app's own logs show of an address: its scheme, host and path, on every platform. The page's and
// the native sides' own patterns (Kotlin, Swift, Objective-C), read from their sources, run on the same invented
// lines; Rust has its tests beside its code (log_text.rs, engine/mod.rs, prepare60.rs). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { shortAddresses } from '../src/app/journal.js';
import { createIosBridge } from '../src/app/ios-bridge.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

const LINES = [
    ['erreur sur https://music.example.com/Audio/12/stream?static=true&api_key=invented', 'erreur sur https://music.example.com/Audio/12/stream'],
    ['http://alice:invented@music.example.com:4533/rest/stream.view?u=alice&t=aa&s=bb fin', 'http://music.example.com:4533/rest/stream.view fin'],
    ['https://music.example.com?token=invented', 'https://music.example.com'],
    ['https://music.example.com/a#access_token=invented', 'https://music.example.com/a'],
    ['échec "https://a.example.com/1?k=v" puis <https://b.example.com/2?k=v>', 'échec "https://a.example.com/1" puis <https://b.example.com/2>'],
    ['sortie rouverte ? oui @ 48000', 'sortie rouverte ? oui @ 48000'],
];

export async function logTextTests(test) {
    await test('logs: an address shows its host and path only, the same on every platform', () => {
        const K = '/gen/android/app/src/main/java/fr/lucasmoreau/kaona/';
        const raw = (file, re) => { const m = read(file).match(re); assert.ok(m, file); return m[1]; };
        const patterns = {
            page: null,
            'LogText.kt': raw('src-tauri' + K + 'player/LogText.kt', /Regex\("""(.+)"""\)/),
            'KaonaVideoPlayer.kt': raw('src-tauri' + K + 'video/android/KaonaVideoPlayer.kt', /fun redactUrl\(url: String\): String =\n\s*Regex\("""(.+)"""\)\.replace\(url\)/),
            'KaonaVideoPlayer.kt (video)': raw('video/src-tauri' + K + 'video/android/KaonaVideoPlayer.kt', /fun redactUrl\(url: String\): String =\n\s*Regex\("""(.+)"""\)\.replace\(url\)/),
            'KaonaShared.swift': raw('src-tauri/gen/apple/Shared/KaonaShared.swift', /replacingOccurrences\(of: #"(.+)"#, with: ":\/\/\$1"/),
        };
        // An Objective-C string: \\ and \" are written escaped.
        for (const f of ['src-tauri/gen/apple/Sources/kaona-app/KaonaPip.m', 'video/src-tauri/ios/KaonaPip.m']) patterns[f] = raw(f, /msg = \[msg stringByReplacingOccurrencesOfString:@"(.+)"\n/).replace(/\\(["\\])/g, '$1');
        for (const [where, source] of Object.entries(patterns)) {
            const short = source ? (t) => t.replace(new RegExp(source, 'g'), '://$1') : shortAddresses;
            for (const [line, shown] of LINES) assert.equal(short(line), shown, where);
        }
    });

    await test('logs: the page’s lines of an earlier version are cut when it starts, and none is lost', async () => {
        const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
        const kept = new Map([['kaona:journal', JSON.stringify(['1 début', '2 https://music.example.com/a?jwt=invented fin'])]]);
        Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); }, removeItem: (k) => { kept.delete(k); } } });
        try {
            const journal = await import('../src/app/journal.js?earlier');
            assert.deepEqual(journal.journalLines().slice(0, 2), ['1 début', '2 https://music.example.com/a fin']);
            assert.deepEqual(JSON.parse(kept.get('kaona:journal')).slice(0, 2), ['1 début', '2 https://music.example.com/a fin']);
        } finally {
            if (before) Object.defineProperty(globalThis, 'localStorage', before); else delete globalThis.localStorage;
        }
    });

    await test('logs: every line goes through it', () => {
        const kt = 'src-tauri/gen/android/app/src/main/java/fr/lucasmoreau/kaona/player/';
        assert.match(read(kt + 'KaonaPlugin.kt'), /"log" -> android\.util\.Log\.i\("Kaona", LogText\.short\(/);
        assert.match(read(kt + 'KaonaAudio.kt'), /erreur \$\{error\.errorCodeName\} sur \$\{LogText\.short\(src\)\}/);
        assert.ok(read('src-tauri/gen/apple/Shared/KaonaShared.swift').includes('\\(kaonaShort(message))\\n'));
        for (const f of ['src-tauri/src/engine/mod.rs', 'src-tauri/src/update.rs']) assert.ok(read(f).includes('lines.push(format!("{secs} {}", crate::log_text::short(what)));'), f);
        assert.ok(read('video/src-tauri/src/update.rs').includes('lines.push(format!("{secs} {}", crate::prepare60::redact(what)));'));
        // The network's errors, told without the address they name.
        const source = read('src-tauri/src/engine/source.rs');
        assert.equal((source.match(/(?:serveur injoignable|flux interrompu) : \{\}", e\.without_url\(\)/g) || []).length, 4);
        assert.doesNotMatch(source, /(?:serveur injoignable|flux interrompu) : \{e\}/);
    });

    await test('logs: a line the page sends to the phone is cut before it leaves', () => {
        for (const os of ['android', 'ios']) {
            const sent = [];
            const platform = { mobile: true, os, updateWidget: async (msg) => { sent.push(msg); } };
            const bridge = createIosBridge({ library: {}, platform, getPlayer: () => null, go: () => {}, toast: () => {} });
            bridge.log('playlist : échec (subsonic http://alice:invented@music.example.com) : /rest/ping?t=aa&s=bb ; https://music.example.com/rest/ping?p=invented');
            assert.deepEqual(sent, [{ type: 'log', text: 'playlist : échec (subsonic http://music.example.com) : /rest/ping?t=•••&s=••• ; https://music.example.com/rest/ping' }], os);
        }
    });
}
