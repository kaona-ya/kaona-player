// The player bar's cover slides once per song, in a real browser with the player's own bar.
//
//   node scripts/check-bar-art.mjs [--chrome <path>]
//   npm run check:layout
//
// Kaona Music with an invented Subsonic server of this process (layout-browser.mjs: nothing leaves the machine), its
// player on songs Spotify is said to play: the clock is one of this check (`transport`, as spotify-app.js gives it) and
// so are the reports mobile.js setupSpotifyRemote() listens to. Counted: the old cover's way out (.mp-art-old), one for
// each slide. A report still brings the button, the place in the song and the heart up to date.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openLayoutBrowser, sleep } from './layout-browser.mjs';
import { createMockServer, demoCatalog } from './subsonic-mock.mjs';
import { md5 } from '../src/sources/md5.js';

const NOW = Date.now();
const boot = (music) => `(() => {
    try {
        const animate = Element.prototype.animate;
        window.__slides = 0;
        Element.prototype.animate = function (...a) { if (this.classList.contains('mp-art-old')) window.__slides++; return animate.apply(this, a); };
        if (localStorage.getItem('check')) return;
        localStorage.setItem('check', '1');
        localStorage.setItem('kaona:locale', 'fr');
        localStorage.setItem('kaona:db:v1', ${JSON.stringify(JSON.stringify({
            tracks: [], folders: [], servers: [{ id: 's1', kind: 'subsonic', name: 'Maison', url: music, username: 'kaona', token: md5('sesame' + 'abc'), salt: 'abc', addedAt: NOW }], playLog: [], likes: [], playlists: [], playlistItems: {}, seq: 1,
            settings: { 'kaona:onboarded': true },
        }))});
    } catch { /* about:blank */ }
})()`;

// The player's clock is the check's own as soon as it has one.
let patched = 0;
const clock = {
    name: 'check-clock',
    enforce: 'pre',
    transform(code, id) {
        if (!id.replace(/\\/g, '/').endsWith('/src/app/app.js')) return null;
        const parts = code.split('spotifyTransport: () => spotifyApp.transport(),');
        patched = parts.length - 1;
        return parts.join('spotifyTransport: () => window.__clock || spotifyApp.transport(),');
    },
};

const SETUP = `(async () => {
    const { player, library } = window.kaona;
    const albums = await library.albums();
    const ids = [];
    for (const a of albums) { for (const t of await library.albumTracks(a.id)) ids.push(t.id || t); if (ids.length > 5) break; }
    const s = window.__sp = { playing: true, at: 0, ids, watcher: null };
    window.__clock = { time: () => s.at, trackTime: () => s.at, duration: () => 200, paused: () => !s.playing, loading: () => false, play() { s.playing = true; }, pause() { s.playing = false; }, seek(x) { s.at = x; } };
    const { setupSpotifyRemote } = await import('/src/app/mobile.js');
    setupSpotifyRemote({ following: true, ready: true, watch(fn) { s.watcher = fn; return () => {}; } });
    s.report = (at, playing = true) => { s.at = at; s.playing = playing; s.watcher({ id: 'spotify', kind: 'spotify', name: 'Spotify', device: '', at: Date.now(), ageMs: 0, state: { playing, positionMs: at * 1000, durationMs: 200000, track: { ref: 'spotify:track:' + 'a'.repeat(22), title: 'x', artist: 'y', cover: '' } } }); };
    player.playTracks(ids, 0, 'selection', 'Essai');
    return ids;
})()`;
const READ = `(() => {
    const bar = document.querySelector('.mp-bar'), like = bar.querySelector('.mu-np__like');
    return {
        slides: window.__slides, id: window.kaona.player.state().track, covers: bar.querySelectorAll('.mu-np__art > :not(.mp-art-old)').length,
        cover: bar.querySelector('.mu-np__art img').src, title: bar.querySelector('.mu-np__t').textContent, artist: bar.querySelector('.mu-np__a').textContent,
        source: (bar.querySelector('.np-fmt__src') || { dataset: {} }).dataset.kind || '', liked: like.getAttribute('aria-pressed') === 'true' && like.classList.contains('is-on'),
        button: bar.querySelector('.mu-play').getAttribute('aria-label'), at: Number(bar.querySelector('input[type=range]').value),
    };
})()`;

async function main() {
    const songs = fs.mkdtempSync(path.join(os.tmpdir(), 'kaona-check-'));
    const music = createMockServer({ catalog: demoCatalog(songs, { seconds: 1 }), log: () => {} });
    const { url } = await music.listen(0);
    const page = await openLayoutBrowser({ name: 'kaona-bar-chrome', plugins: [clock], local: url });
    const away = async () => { if (page) await page.close(); await music.close(); fs.rmSync(songs, { recursive: true, force: true }); };
    if (!page) { await away(); console.log('✗ aucun navigateur (Chrome, Chromium ou Edge) : pochette non vérifiée (CHROME_PATH ou --chrome)'); return 1; }
    const { cmd, evaluate, until, exceptions } = page;
    let passed = 0;
    let failures = 0;
    const test = async (name, fn) => {
        try { await fn(); passed++; console.log('  ok  ', name); } catch (e) { failures++; console.log('  FAIL', name); console.log('       ' + String(e.message || e).split('\n').join('\n       ')); }
    };
    try {
        await cmd('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
        await cmd('Page.addScriptToEvaluateOnNewDocument', { source: boot(url) });
        await cmd('Page.navigate', { url: `${page.BASE}/` });
        if (!await until(`!!(window.kaona && document.querySelector('.mp-bar') && document.readyState === 'complete' && window.kaona.library.albums().length)`)) throw new Error("l'app n'a pas démarré en 30 s");
        assert.equal(patched, 1, 'src/app/app.js donne une horloge au lecteur');
        const ids = await evaluate(SETUP);
        assert.ok(ids.length > 2, 'trois titres au moins');
        assert.ok(await until(`${READ}.id === ${JSON.stringify(ids[0])} && !!document.querySelector('.mp-bar .np-fmt__src')`), 'le premier titre dans la barre');
        await sleep(500);
        /** What the bar shows after `code`, and how many times its cover slid for it. */
        const after = async (code) => {
            const from = (await evaluate(READ)).slides;
            await evaluate(`(async () => { ${code} })()`);
            await sleep(500); // longer than a slide (420 ms)
            const now = await evaluate(READ);
            return { ...now, slides: now.slides - from };
        };
        const first = await evaluate(READ);

        await test('six rapports de Spotify pour un même titre : la pochette ne glisse pas, la position suit', async () => {
            const r = await after('for (let i = 1; i <= 6; i++) { window.__sp.report(i * 3); await new Promise((r) => setTimeout(r, 30)); }');
            assert.deepEqual(r, { ...first, slides: 0, at: 18 });
        });
        await test('en pause puis en lecture chez Spotify : le bouton suit, la pochette ne glisse pas', async () => {
            const paused = await after('window.__sp.report(20, false)');
            assert.deepEqual([paused.button, paused.at, paused.slides], ['Lecture', 20, 0]);
            const playing = await after('window.__sp.report(21, true)');
            assert.deepEqual([playing.button, playing.slides], ['Pause', 0]);
        });
        await test('un cœur donné puis repris, et un rapport de plus : le cœur suit, la pochette ne glisse pas', async () => {
            for (const liked of [true, false]) {
                const r = await after(`window.kaona.library.toggleLike(${JSON.stringify(ids[0])}); window.__sp.report(24)`);
                assert.deepEqual([r.liked, r.slides], [liked, 0]);
            }
        });
        await test('le titre suivant et ses rapports : un seul glissement, son titre, sa source et sa place', async () => {
            const r = await after('window.__sp.at = 0; window.kaona.player.next(); for (let i = 0; i < 4; i++) { window.__sp.report(i); await new Promise((r) => setTimeout(r, 30)); }');
            assert.equal(r.id, ids[1]);
            assert.notEqual(r.title, first.title);
            assert.deepEqual([r.slides, r.covers, r.artist, r.source, r.button, r.at], [1, 1, first.artist, first.source, 'Pause', 3]);
        });
        await test('aucune exception de la page', () => assert.deepEqual(exceptions, []));
    } finally { await away(); }
    console.log(failures ? `✗ ${failures} défaut(s)` : `✓ pochette de la barre : ${passed} vérifications`);
    return failures ? 1 : 0;
}

process.exit(await main().catch((e) => { console.error('✗', e.message || e); return 1; }));
