// « Swipe du jour » (swipe-core.js, swipe-view.js): the server's deck checked, the gesture a drag means, the deck
// with undo, the day's cache and a missing route, the order of a keep and its undo, the preview with a silent fake
// Audio (never a sound), listening while swiping (25 Nov.), the settings route, the client's two routes and the
// demo's 404, the texts in 15 languages; the deck almost endless (26 Nov.): the next batch asked before the end,
// never the end while there is more, nothing twice; the one card of Home (26 Nov.): left skips, right keeps, up sees the release,
// the intent locked only once clear (the iPhone's scroll), its thresholds, its keys, its sharp cover. Run by check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    cleanCard, cleanDeck, createDeck, decide, isTap, faceOf, dragTransform, throwTransform, keyAction, dayKey, lockOf, SWIPE,
    serverAction, bigCover, releaseRoute, ACTIONS, throwSpeed,
    createDeckCache, isMissingRoute, createSerial, createPreview, createListening, songOfCard, metaOf, MAX_CARDS, likeKept, unlikeKept,
    previewExpiry, previewFresh, nudgeFrames, isRefusal, createRefill, deckPhase, unseenCards, REFILL_AT, REFILL_QUIET_MS, REFILL_RETRY_MS, REFILL_TRIES, MAX_REFILL_CARDS,
    sideMode, SIDE_MIN_PAGE_WIDTH, songLength, clockOf, barOf, seekWhenReady,
} from '../src/app/swipe-core.js';
import { isSettingsHash } from '../src/app/settings-layout.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import swipeStrings, { SWIPE_LANGS } from '../src/app/strings/swipe.js';
import { AREAS, LANGS } from '../src/app/i18n.js';

const card = (i, more = {}) => ({ id: 'dz:' + i, kind: 'track', title: 'Titre ' + i, artist: 'Bonobo', album: 'Black Sands', year: 2010, cover: 'https://e-cdns-images.dzcdn.net/a.jpg', deezerId: String(1000 + i), previewUrl: 'https://cdnt-preview.dzcdn.net/p.mp3', isrc: 'GB0000', why: { text: 'Parce que tu écoutes Four Tet', kind: 'artist' }, ...more });

function memDb(init = {}) {
    const m = new Map(Object.entries(init));
    return { settings: { get: async (k, d) => (m.has(k) ? m.get(k) : d), set: async (k, v) => { m.set(k, v); } } };
}

/** A silent Audio: it never decodes nor plays anything, it only says what a real one would. */
class FakeAudio {
    constructor() { this.paused = true; this.ended = false; this.currentTime = 0; this.duration = NaN; this.muted = false; this.src = ''; this.ls = {}; FakeAudio.made.push(this); }
    addEventListener(ev, f) { (this.ls[ev] = this.ls[ev] || []).push(f); }
    emit(ev) { for (const f of this.ls[ev] || []) f(); }
    play() {
        if (FakeAudio.refuse) return Promise.reject(Object.assign(new Error('play() needs a gesture'), { name: 'NotAllowedError' }));
        // An address Deezer refuses (403, expired): the element's error, its play() rejected.
        if (FakeAudio.dead.has(this.src)) { this.emit('error'); return Promise.reject(Object.assign(new Error('no supported source'), { name: 'NotSupportedError' })); }
        this.paused = false; this.emit('play'); return Promise.resolve();
    }
    pause() { if (!this.paused) { this.paused = true; this.emit('pause'); } }
    removeAttribute(k) { if (k === 'src') this.src = ''; }
    load() {}
}
FakeAudio.made = [];
FakeAudio.refuse = false;
FakeAudio.dead = new Set();

export async function swipeTests(test) {
    await test('swipe: the server’s deck checked (15 cards at most, https only, an id and a title each, no twice)', () => {
        const raw = { date: '2026-11-24', total: 20, remaining: 20, cards: [
            card(1), card(1), { id: '', title: 'x' }, { id: 'a' }, null,
            card(2, { cover: 'http://x/a.jpg', previewUrl: 'javascript:alert(1)', deezerId: '12ab3', year: 'n', why: 'oops' }),
            ...Array.from({ length: 20 }, (_, i) => card(10 + i)),
        ] };
        const d = cleanDeck(raw);
        assert.equal(d.cards.length, MAX_CARDS);
        assert.equal(d.cards[0].id, 'dz:1');
        assert.equal(d.cards.filter((c) => c.id === 'dz:1').length, 1, 'once');
        const c2 = d.cards[1];
        assert.equal(c2.id, 'dz:2');
        assert.equal(c2.cover, '', 'http cover dropped');
        assert.equal(c2.previewUrl, '', 'not a https preview');
        assert.equal(c2.deezerId, '123');
        assert.equal(c2.year, 0);
        assert.deepEqual(c2.why, { text: '', kind: '' });
        assert.equal(d.total, 20);
        assert.deepEqual(cleanDeck(null), { date: '', total: 0, remaining: 0, cards: [] });
        assert.equal(cleanCard({ id: 'x', title: '<b>T</b>' }).title, '<b>T</b>', 'kept as text (the view writes it as text)');
        assert.equal(metaOf(cleanCard(card(3))), 'Bonobo · Black Sands · 2010');
        assert.deepEqual(songOfCard(cleanCard(card(3))), { title: 'Titre 3', artist: 'Bonobo', album: 'Black Sands', cover: 'https://e-cdns-images.dzcdn.net/a.jpg' });
    });

    await test('swipe: what a drag let go means (right keep, left skip, up see the release, a throw, a short move nothing)', () => {
        const width = 300;
        assert.equal(decide({ dx: 120, dy: 0, width }), 'keep');
        assert.equal(decide({ dx: -120, dy: 0, width }), 'skip');
        assert.equal(decide({ dx: 10, dy: -95, width }), 'see');
        assert.equal(decide({ dx: 10, dy: -80, width }), null, 'up but short of 90 px: springs back');
        assert.equal(decide({ dx: 90, dy: -80, width }), null, 'mostly sideways, not past the third');
        assert.equal(decide({ dx: 40, dy: -30, width }), null);
        assert.equal(decide({ dx: 40, dy: 0, vx: 0.8, width }), 'keep', 'a quick throw');
        assert.equal(decide({ dx: -40, dy: 0, vx: -0.8, width }), 'skip');
        assert.equal(decide({ dx: 20, dy: 0, vx: 1.2, width }), null, 'a quick nudge that has not really moved');
        assert.equal(decide({ dx: -60, dy: 0, vx: 0.9, width }), null, 'a throw the other way than the move');
        assert.equal(decide({ dx: 95, dy: 0, width }), null);
        assert.equal(decide({ dx: 97, dy: 0, width }), 'keep');
        assert.ok(isTap(3, -2));
        assert.ok(!isTap(10, 0));
        const f = faceOf(45, 0);
        assert.equal(f.p, 0.5);
        assert.equal(f.keep, 0.5);
        assert.equal(f.skip, 0);
        assert.equal(f.see, 0);
        assert.equal(f.armed, '');
        assert.equal(faceOf(-200, 0).skip, 1);
        assert.equal(faceOf(-200, 0).armed, 'skip');
        assert.equal(faceOf(0, -100).see, 1);
        assert.equal(faceOf(0, -100).armed, 'see');
        assert.equal(faceOf(0, -60).armed, '', 'not armed before 90 px');
        assert.equal(faceOf(0, 60).p, 0, 'down says nothing');
        assert.equal(dragTransform(150, -10, 300), 'translate3d(150px, -10px, 0) rotate(4.5deg)');
        assert.equal(dragTransform(0, 0, 300), 'translate3d(0px, 0px, 0) rotate(0deg)');
        assert.doesNotMatch(dragTransform(150, 0, 300), /rotate[XY]/, 'never in 3D: the cover stays sharp');
        assert.match(throwTransform('keep'), /^translate3d\(135%/);
        assert.match(throwTransform('skip'), /^translate3d\(-135%/);
        assert.equal(keyAction('ArrowRight'), 'keep');
        assert.equal(keyAction('ArrowLeft'), 'skip');
        assert.equal(keyAction('ArrowUp'), 'see');
        assert.equal(keyAction(' '), 'play');
        assert.equal(keyAction('Backspace'), 'undo');
        assert.equal(keyAction('ArrowDown'), null, 'down is the page’s');
        assert.equal(keyAction('Enter'), null);
        assert.equal(keyAction('Escape'), null, 'no window to close any more');
    });

    await test('swipe: the card’s intent locked only once clear (the iPhone’s vertical scroll), the up gesture’s thresholds', () => {
        assert.equal(SWIPE.lock, 10);
        assert.equal(SWIPE.up, 90);
        assert.equal(lockOf({ dx: 0, dy: 0 }), '');
        assert.equal(lockOf({ dx: 9, dy: 2 }), '', 'sideways but not past 10 px: not yet');
        assert.equal(lockOf({ dx: 11, dy: 3 }), 'x');
        assert.equal(lockOf({ dx: -11, dy: -6 }), 'x');
        assert.equal(lockOf({ dx: 12, dy: 13 }), 'scroll', 'taller than wide, going down: the page');
        assert.equal(lockOf({ dx: 3, dy: 14 }), 'scroll', 'down is always the page’s');
        assert.equal(lockOf({ dx: 2, dy: -9 }), 'up', 'up and clearly so, a little sooner than WebKit’s scroll');
        assert.equal(lockOf({ dx: 8, dy: -9 }), '', 'up and sideways alike: not yet');
        assert.equal(lockOf({ dx: 10, dy: -11 }), 'scroll', 'up but not clearly: the page');
        assert.equal(lockOf({ dx: 6, dy: -7 }), '', 'a few px: nothing taken');
        // Up: 90 px, or a quick flick past 50 px; a slow drag short of it springs back.
        assert.equal(decide({ dy: -89, vy: -0.2 }), null);
        assert.equal(decide({ dy: -90, vy: -0.1 }), 'see');
        assert.equal(decide({ dy: -55, vy: -0.9 }), 'see', 'a quick flick');
        assert.equal(decide({ dy: -45, vy: -1.5 }), null, 'a flick too short');
        assert.equal(decide({ dy: -70, vy: 0.4 }), null, 'going back down when let go');
        assert.equal(decide({ dy: 200, vy: 2 }), null, 'down: no gesture');
    });

    await test('swipe: the throw’s speed from the last moves, none once held still before letting go', () => {
        const pts = [[1000, 0, 0], [1010, 10, -2], [1020, 25, -4], [1040, 50, -8]];
        const v = throwSpeed(pts, 1045);
        assert.equal(v.vx, 1.25);
        assert.equal(v.vy, -0.2);
        assert.deepEqual(throwSpeed(pts, 1121), { vx: 0, vy: 0 }, 'held still 81 ms: no throw');
        assert.equal(throwSpeed(pts, 1120).vx, 1.25, '80 ms: still its speed');
        assert.deepEqual(throwSpeed([[0, 0, 0]], 1), { vx: 0, vy: 0 });
        assert.deepEqual(throwSpeed([], 1), { vx: 0, vy: 0 });
        // 50 px with the speed it had, held, then let go: springs back (not past the third of 300).
        assert.equal(decide({ dx: 50, ...throwSpeed(pts, 1300), width: 300 }), null);
        assert.equal(decide({ dx: 50, ...throwSpeed(pts, 1050), width: 300 }), 'keep', 'let go while moving: thrown');
    });

    await test('swipe: up opens the song’s release (kaona-api told a peek), the card stays; the release’s route by Deezer’s album or a search', () => {
        assert.ok(ACTIONS.includes('see') && !ACTIONS.includes('queue'));
        assert.equal(serverAction('see'), 'peek', 'kaona-api knows keep, skip, peek, undo');
        assert.equal(serverAction('skip'), 'skip');
        assert.equal(serverAction('keep'), 'keep');
        assert.equal(serverAction('undo'), 'undo');
        const d = createDeck([card(1), card(2), card(3)]);
        assert.equal(d.apply('see'), null, 'seeing a release moves nothing');
        assert.equal(d.apply('queue'), null, 'and there is no queue gesture any more');
        assert.equal(d.current().id, 'dz:1', 'the card stays on top');
        assert.equal(d.canUndo, false);
        assert.equal(d.apply('keep').card.id, 'dz:1');
        assert.equal(d.kept, 1);
        assert.equal(d.undo().card.id, 'dz:1');
        assert.equal(releaseRoute({ title: 'T', artist: 'A', album: 'B' }, '302127'), '/release/dz:302127', 'Deezer’s album: the release page (views.js viewRelease)');
        assert.equal(releaseRoute({ albumId: '55' }), '/release/dz:55', 'the album kept on the card');
        assert.equal(releaseRoute({ title: 'T', artist: 'A', album: 'B' }, 'x/../9'), '/release/dz:9', 'digits only');
        assert.equal(releaseRoute({ title: 'T', artist: 'A', album: 'Black Sands' }), '/search?q=' + encodeURIComponent('A Black Sands'), 'else a search of the artist and the album');
        assert.equal(releaseRoute({ title: 'Titre', artist: 'A' }), '/search?q=' + encodeURIComponent('A Titre'), 'no album: the title');
        assert.equal(releaseRoute(null), '');
        assert.equal(releaseRoute({}), '');
    });

    await test('swipe: the card’s cover big and sharp (Deezer’s sized addresses), any other as it is', () => {
        const dz = 'https://e-cdns-images.dzcdn.net/images/cover/0123abcd/250x250-000000-80-0-0.jpg';
        assert.equal(bigCover(dz), 'https://e-cdns-images.dzcdn.net/images/cover/0123abcd/600x600-000000-80-0-0.jpg');
        assert.equal(bigCover(dz, 1000), 'https://e-cdns-images.dzcdn.net/images/cover/0123abcd/1000x1000-000000-80-0-0.jpg');
        const big = 'https://e-cdns-images.dzcdn.net/images/cover/0123abcd/1000x1000-000000-80-0-0.jpg';
        assert.equal(bigCover(big), big, 'never smaller');
        assert.equal(bigCover('https://cdn.example.com/250x250-a.jpg'), 'https://cdn.example.com/250x250-a.jpg', 'another host: as it is');
        assert.equal(bigCover('https://e-cdns-images.dzcdn.net/a.jpg'), 'https://e-cdns-images.dzcdn.net/a.jpg');
        assert.equal(bigCover(''), '');
        assert.equal(bigCover(null), '');
    });

    await test('swipe: the deck, a gesture after another, and undo back to the card', () => {
        const d = createDeck([card(1), card(2), card(3), card(4)]);
        assert.equal(d.remaining, 4);
        assert.deepEqual(d.stack().map((c) => c.id), ['dz:1', 'dz:2', 'dz:3']);
        assert.equal(d.canUndo, false);
        assert.equal(d.apply('peek'), null, 'a peek moves nothing');
        const s1 = d.apply('keep');
        assert.deepEqual([s1.card.id, s1.action, s1.index], ['dz:1', 'keep', 0]);
        d.apply('skip');
        assert.equal(d.current().id, 'dz:3');
        assert.equal(d.kept, 1);
        const u = d.undo();
        assert.equal(u.action, 'skip');
        assert.equal(d.current().id, 'dz:2');
        d.apply('keep'); d.apply('keep'); d.apply('keep');
        assert.equal(d.remaining, 0);
        assert.equal(d.apply('keep'), null, 'nothing left');
        assert.equal(d.current(), null);
        assert.equal(d.kept, 4);
        for (let i = 0; i < 4; i++) assert.ok(d.undo());
        assert.equal(d.undo(), null);
        assert.equal(d.current().id, 'dz:1');
        assert.equal(createDeck(null).remaining, 0);
    });

    await test('swipe: the day’s deck kept in memory, a new one the next day, a 404 remembered', () => {
        let now = new Date(2026, 10, 24, 23, 0).getTime();
        assert.equal(dayKey(now), '2026-11-24');
        const c = createDeckCache({ now: () => now });
        assert.equal(c.get('music'), null);
        const e = c.put('music', cleanDeck({ cards: [card(1), card(2)] }));
        e.state.apply('keep');
        assert.equal(c.get('music').state.current().id, 'dz:2', 'the place kept across rerenders');
        assert.equal(c.get('video'), null);
        now += 2 * 3600000;
        assert.equal(c.get('music'), null, 'the next day: asked again');
        assert.ok(!c.missing);
        c.markMissing();
        assert.ok(c.missing);
        assert.ok(isMissingRoute({ status: 404 }));
        assert.ok(!isMissingRoute({ status: 500 }));
        assert.ok(!isMissingRoute(null));
    });

    await test('swipe: an undo pressed during a keep runs after it, an error does not stop the queue', async () => {
        const s = createSerial();
        const log = [];
        let release;
        const gate = new Promise((r) => { release = r; });
        const keep = s.run(async () => { await gate; log.push('keep'); });
        const bad = s.run(async () => { log.push('bad'); throw new Error('x'); });
        const undo = s.run(async () => { log.push('undo'); });
        await new Promise((r) => setTimeout(r, 5));
        assert.deepEqual(log, []);
        release();
        await keep;
        await assert.rejects(bad);
        await undo;
        assert.deepEqual(log, ['keep', 'bad', 'undo']);
    });

    await test('swipe: the preview (a silent fake Audio, muted): play, its progress, stop lets go, a refusal or an error quietly', async () => {
        FakeAudio.made.length = 0;
        const ticks = [];
        const p = createPreview({ Audio: FakeAudio, muted: true, onTick: (s) => ticks.push(s) });
        assert.equal(p.load('http://x/p.mp3'), false, 'https only');
        assert.equal(await p.play(), false);
        assert.equal(FakeAudio.made.length, 0, 'nothing made without a url');
        assert.ok(p.load('https://cdnt-preview.dzcdn.net/p.mp3'));
        assert.equal(FakeAudio.made.length, 0, 'made only on play (the click itself, for iOS)');
        assert.equal(await p.play(), true);
        const a = FakeAudio.made[0];
        assert.equal(a.muted, true);
        assert.equal(a.src, 'https://cdnt-preview.dzcdn.net/p.mp3');
        assert.equal(p.state().playing, true);
        a.duration = 30; a.currentTime = 15; a.emit('timeupdate');
        assert.equal(ticks.at(-1).p, 0.5);
        assert.equal(ticks.at(-1).d, 30);
        await p.toggle();
        assert.equal(p.state().playing, false);
        await p.toggle();
        assert.equal(p.state().playing, true);
        p.stop();
        assert.equal(a.paused, true);
        assert.equal(a.src, '', 'let go');
        assert.equal(p.state().playing, false);
        a.emit('error');
        assert.equal(p.state().failed, false, 'an element let go no longer speaks');
        // A preview URL that expired: the error shows, nothing thrown.
        await p.play();
        FakeAudio.made.at(-1).emit('error');
        assert.equal(p.state().failed, true);
        p.stop();
        // The browser's autoplay rule: not the address (« Clique pour écouter »), not « no preview ».
        FakeAudio.refuse = true;
        assert.equal(await p.play(), false);
        assert.equal(p.state().failed, false);
        assert.equal(p.state().blocked, true);
        FakeAudio.refuse = false;
        assert.equal(await p.play(), true, 'his click: it plays');
        assert.equal(p.state().blocked, false);
        p.stop();
        assert.equal(createPreview({ Audio: null }).load('https://a/b.mp3'), true);
        assert.equal(await createPreview({ Audio: null }).play(), false, 'no Audio: nothing');
        assert.ok(FakeAudio.made.every((x) => x.muted), 'every element muted');
    });

    await test('swipe: listening while swiping (silent fake Audio): hover never over the main player, the explicit listen pauses it and gives it back, the next cards, silence on leaving', async () => {
        FakeAudio.made.length = 0;
        const mk = (playing) => {
            const log = [];
            const main = { on: playing, playing() { return this.on; }, pause() { this.on = false; log.push('pause'); }, play() { this.on = true; log.push('play'); } };
            const preview = createPreview({ Audio: FakeAudio, muted: true });
            return { main, log, preview, l: createListening({ preview, main }) };
        };
        const c1 = cleanCard(card(1));
        const c2 = cleanCard(card(2));
        const none = cleanCard(card(3, { previewUrl: '' }));

        // The main player silent: the cover hovered plays, the pointer gone stops it.
        let { main, log, preview, l } = mk(false);
        assert.equal(await l.hover(c1), true);
        assert.equal(l.playing(), true);
        assert.equal(l.cardId, 'dz:1');
        l.unhover();
        assert.equal(l.playing(), false);
        assert.equal(FakeAudio.made.at(-1).src, '', 'let go');
        // A gesture under the pointer (hover only): silence, nothing for the next card until it is hovered.
        await l.hover(c1);
        assert.equal(await l.next(c2), false);
        assert.equal(l.playing(), false);
        assert.deepEqual(log, [], 'the main player never touched');

        // The main player playing: a hover stays silent (never over it).
        ({ main, log, preview, l } = mk(true));
        assert.equal(await l.hover(c1), false);
        assert.equal(l.playing(), false);
        assert.equal(main.on, true);
        // His explicit listen: the main player paused, this card heard, then each next one as he swipes.
        assert.equal(await l.toggle(c1), true);
        assert.equal(l.auto, true);
        assert.deepEqual(log, ['pause']);
        l.mainState(false); // the player says it paused: not his play
        assert.equal(l.playing(), true);
        assert.equal(await l.next(c2), true);
        assert.equal(l.cardId, 'dz:2');
        assert.equal(await l.next(c2), true, 'the same card: kept playing');
        const made = FakeAudio.made.length;
        await l.next(c2);
        assert.equal(FakeAudio.made.length, made, 'not loaded again');
        // A card without a preview: silence, listening stays on for the next.
        assert.equal(await l.next(none), false);
        assert.equal(l.auto, true);
        await l.next(c1);
        assert.equal(l.playing(), true);
        // The hover changes nothing while listening is on; the pointer leaving neither.
        l.unhover();
        assert.equal(l.playing(), true);
        // The peek window takes the sound: this one stops, listening stays on.
        l.hold();
        assert.equal(l.playing(), false);
        assert.equal(l.auto, true);
        await l.next(c1);
        // Off (the page left, the window hidden, the pill): silence, the main player given back once.
        l.off();
        assert.equal(l.playing(), false);
        assert.equal(l.auto, false);
        assert.deepEqual(log, ['pause', 'play']);
        l.mainState(true); // our own resume: nothing more
        l.off();
        assert.deepEqual(log, ['pause', 'play'], 'given back once only');

        // He plays the main player himself while listening: the preview gives way, nothing resumed after.
        ({ main, log, preview, l } = mk(true));
        await l.toggle(c1);
        main.on = true;
        l.mainState(true);
        assert.equal(l.playing(), false);
        assert.equal(l.auto, false);
        l.off();
        assert.deepEqual(log, ['pause'], 'not played a second time');

        // A hovered preview while the main player is paused, then he plays it: silence.
        ({ main, log, preview, l } = mk(false));
        await l.hover(c1);
        main.on = true;
        l.mainState(true);
        assert.equal(l.playing(), false);
        // A refused play (autoplay): quietly false.
        ({ main, log, preview, l } = mk(false));
        FakeAudio.refuse = true;
        assert.equal(await l.hover(c1), false);
        FakeAudio.refuse = false;
        l.off();
        // The toggle again: off.
        ({ main, log, preview, l } = mk(false));
        await l.toggle(c1);
        assert.equal(await l.toggle(c1), false);
        assert.equal(l.auto, false);
        assert.equal(l.playing(), false);
        assert.deepEqual(log, [], 'the main player was not playing: never played');
        assert.ok(createListening({ preview: null }).hover(c1) instanceof Promise, 'no preview: nothing');
        assert.ok(FakeAudio.made.every((x) => x.muted), 'every element muted');
    });

    await test('swipe: Deezer’s signed previews (~15 min): an address past its time read again, a refused one read again once, never a silent failure', async () => {
        const T = 1795611266000;
        const url = (exp, n = 'a') => `https://cdnt-preview.dzcdn.net/api/1/1/6/a/${n}.mp3?hdnea=exp=${exp}~acl=/api/1/1/6/a/${n}.mp3*~data=user_id=0,application_id=42~hmac=78`;
        assert.equal(previewExpiry(url(1795612164)), 1795612164000);
        assert.equal(previewExpiry('https://cdnt-preview.dzcdn.net/p.mp3'), 0);
        assert.equal(previewFresh(url(1795612164), T), true, '15 min left');
        assert.equal(previewFresh(url(1795611280), T), false, '14 s left: read again');
        assert.equal(previewFresh(url(1795600000), T), false, 'past');
        assert.equal(previewFresh('https://cdnt-preview.dzcdn.net/p.mp3', T), true, 'no time said');
        assert.equal(previewFresh('', T), false);
        assert.ok(isRefusal({ name: 'NotAllowedError' }) && !isRefusal({ name: 'NotSupportedError' }));

        FakeAudio.made.length = 0;
        FakeAudio.dead.clear();
        const mk = ({ playing = false, fresh = url(1795612164, 'new') } = {}) => {
            const log = [];
            const asked = [];
            const main = { on: playing, playing() { return this.on; }, pause() { this.on = false; log.push('pause'); }, play() { this.on = true; log.push('play'); } };
            let release = null;
            const held = new Promise((r) => { release = r; });
            const gate = { hold: false };
            const refresh = (c) => {
                asked.push(c.deezerId);
                return gate.hold ? held.then(() => fresh) : Promise.resolve(fresh);
            };
            const preview = createPreview({ Audio: FakeAudio, muted: true });
            return { main, log, asked, gate, release: () => release(), l: createListening({ preview, main, refresh, now: () => T }) };
        };

        // The morning's address, expired: read again, written on the card, then heard.
        let m = mk();
        const old = cleanCard(card(1, { previewUrl: url(1795600000, 'old') }));
        FakeAudio.dead.add(old.previewUrl);
        assert.equal(await m.l.toggle(old), true);
        assert.deepEqual(m.asked, ['1001']);
        assert.equal(old.previewUrl, url(1795612164, 'new'), 'kept on the card (the deck held all day)');
        assert.equal(FakeAudio.made.at(-1).src, old.previewUrl);
        assert.equal(m.l.playing(), true);
        assert.equal(m.l.status, '');
        m.l.off();

        // An address without its time that Deezer refuses all the same: read again once, then heard.
        m = mk();
        const bad = cleanCard(card(2, { previewUrl: 'https://cdnt-preview.dzcdn.net/bad.mp3' }));
        FakeAudio.dead.add(bad.previewUrl);
        assert.equal(await m.l.toggle(bad), true);
        assert.equal(m.asked.length, 1);
        assert.equal(m.l.playing(), true);
        m.l.off();

        // Still refused after the new address: « no preview », said (not a silent failure), asked once only.
        m = mk({ fresh: url(1795612164, 'gone') });
        FakeAudio.dead.add(url(1795612164, 'gone'));
        const gone = cleanCard(card(3, { previewUrl: 'https://cdnt-preview.dzcdn.net/gone0.mp3' }));
        FakeAudio.dead.add(gone.previewUrl);
        assert.equal(await m.l.toggle(gone), false);
        assert.equal(m.asked.length, 1);
        assert.equal(m.l.status, 'none');
        assert.equal(m.l.auto, true, 'listening stays on for the next card');
        m.l.off();
        assert.equal(m.l.status, '');

        // No address, none read again (nothing back): « none ».
        m = mk({ fresh: '' });
        const none = cleanCard(card(4, { previewUrl: '' }));
        assert.equal(await m.l.hover(none), false);
        assert.equal(m.l.status, 'none');
        m.l.unhover();

        // A hover the browser refuses (no click yet): « blocked », the address not read again for it.
        m = mk();
        FakeAudio.refuse = true;
        const c5 = cleanCard(card(5));
        assert.equal(await m.l.hover(c5), false);
        assert.equal(m.l.status, 'blocked');
        assert.deepEqual(m.asked, []);
        FakeAudio.refuse = false;
        m.l.unhover();
        assert.equal(await m.l.toggle(c5), true, 'then his click plays');
        m.l.off();

        // The pointer gone while the address is read: nothing heard after it (no late sound).
        m = mk();
        m.gate.hold = true;
        const late = cleanCard(card(6, { previewUrl: url(1795600000, 'late') }));
        const p = m.l.hover(late);
        assert.equal(m.l.status, 'loading');
        m.l.unhover();
        m.release();
        assert.equal(await p, false);
        assert.equal(m.l.playing(), false);
        assert.equal(m.l.status, '');
        // The main player started by him meanwhile: nothing either.
        m = mk();
        m.gate.hold = true;
        const late2 = cleanCard(card(7, { previewUrl: url(1795600000, 'late2') }));
        const p2 = m.l.toggle(late2);
        m.main.on = true;
        m.l.mainState(true);
        m.release();
        assert.equal(await p2, false);
        assert.equal(m.l.playing(), false);
        assert.deepEqual(m.log, [], 'his player left alone');

        // Ahead: the top card's address read again before it is wanted, once.
        m = mk();
        const ahead = cleanCard(card(8, { previewUrl: url(1795611300, 'soon') }));
        await Promise.all([m.l.freshen(ahead), m.l.freshen(ahead)]);
        assert.deepEqual(m.asked, ['1008'], 'once');
        assert.equal(ahead.previewUrl, url(1795612164, 'new'));
        await m.l.freshen(ahead);
        assert.equal(m.asked.length, 1, 'fresh now: not asked');
        FakeAudio.dead.clear();
        assert.ok(FakeAudio.made.every((x) => x.muted), 'every element muted');
    });

    await test('swipe: the nudge (it can be swiped): a few px and degrees, back still', () => {
        const f = nudgeFrames();
        assert.equal(f[0].transform, 'translate3d(0px, 0, 0) rotateZ(0deg)');
        assert.equal(f.at(-1).transform, f[0].transform, 'ends where it was');
        assert.equal(f.at(-1).offset, 1);
        for (const k of f) {
            const [, x, r] = /translate3d\((-?[\d.]+)px, 0, 0\) rotateZ\((-?[\d.]+)deg\)/.exec(k.transform);
            assert.ok(Math.abs(Number(x)) <= 14 && Math.abs(Number(r)) <= 2, k.transform);
        }
        assert.ok(f.some((k) => Number(/translate3d\((-?[\d.]+)/.exec(k.transform)[1]) < 0) && f.some((k) => Number(/translate3d\((-?[\d.]+)/.exec(k.transform)[1]) > 0), 'left then right');
    });

    await test('swipe: the settings route (settings-layout.js) is #/settings and #/sources only', () => {
        for (const h of ['#/settings', '#/settings?tab=general', '#settings', '#/sources/jellyfin']) assert.ok(isSettingsHash(h), h);
        for (const h of ['', '#/home', '#/settingsx', '#/playlist/settings', '#/search?q=settings']) assert.ok(!isSettingsHash(h), h);
    });

    await test('swipe: the account client asks the two routes, the demo answers 404 (the section stays hidden)', async () => {
        const calls = [];
        const fetchImpl = async (url, opts) => {
            const u = new URL(url);
            calls.push([opts.method, u.pathname + u.search, opts.body ? JSON.parse(opts.body) : null]);
            const body = u.pathname === '/v1/swipe/paquet' ? { date: '2026-11-24', total: 1, remaining: 1, cards: [card(1)] } : { ok: true, remaining: 0 };
            return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
        };
        const db = memDb({ 'kaona:session': { token: 'tok', user: { id: 'u1', email: 'a@b.c', handle: 'a' }, expiresAt: Date.now() + 3600000 } });
        const http = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl });
        const demo = createKaonaClient({ db: memDb() });
        for (const k of ['swipeDeck', 'swipeGesture']) {
            assert.equal(typeof http[k], 'function', k);
            assert.equal(typeof demo[k], 'function', 'demo ' + k);
        }
        await assert.rejects(() => http.swipeDeck('music'), 'signed out');
        assert.equal(calls.length, 0);
        await http.load();
        const d = await http.swipeDeck('music');
        assert.equal(d.cards[0].id, 'dz:1');
        await http.swipeGesture({ mode: 'music', id: 'dz:1', action: 'keep' });
        assert.deepEqual(calls[0].slice(0, 2), ['GET', '/v1/swipe/paquet?mode=music']);
        assert.deepEqual(calls[1], ['POST', '/v1/swipe/geste', { mode: 'music', id: 'dz:1', action: 'keep' }]);
        await http.swipeDeck('music', { more: true, have: 2 });
        assert.deepEqual(calls[2].slice(0, 2), ['GET', '/v1/swipe/paquet?mode=music&more=1&have=2'], 'the next batch (26 Nov.)');
        await http.swipeDeck('music', { have: 2 });
        assert.deepEqual(calls[3].slice(0, 2), ['GET', '/v1/swipe/paquet?mode=music'], 'have only with more');
        await assert.rejects(() => demo.swipeDeck('music'), (e) => isMissingRoute(e));
        await assert.rejects(() => demo.swipeGesture({ mode: 'music', id: 'x', action: 'skip' }), (e) => isMissingRoute(e));
    });

    await test('swipe: every text in the 15 languages, in AREAS', () => {
        assert.equal(LANGS.length, 15);
        assert.ok(AREAS.swipe, 'an area of i18n.js');
        const keys = Object.keys(swipeStrings);
        assert.ok(keys.length >= 20);
        for (const k of keys) {
            assert.ok(swipeStrings[k][0] && swipeStrings[k][1], k);
            for (const lang of LANGS.filter((l) => l !== 'fr' && l !== 'en')) assert.ok(SWIPE_LANGS[lang][k], lang + ' ' + k);
        }
        assert.equal(swipeStrings['swipe.title'][0], 'Swipes du jour', 'plural (Lucas, 25 Nov.)');
        assert.equal(swipeStrings['swipe.keptList'], undefined, 'no playlist of its own any more (a keep likes)');
    });

    await test('swipe: a keep likes the song (Titres likés), its undo unlikes only what the keep liked', () => {
        const fake = (liked = []) => {
            const likes = new Set(liked);
            const calls = [];
            return { likes, calls, isLiked: (id) => likes.has(id), toggleLike: (id) => { calls.push(id); if (likes.has(id)) { likes.delete(id); return false; } likes.add(id); return true; } };
        };
        const lib = fake();
        const got = likeKept(lib, 'sub:j:1');
        assert.equal(got, 'sub:j:1');
        assert.ok(lib.isLiked('sub:j:1'), 'liked by the library’s own toggleLike (synced as any heart)');
        assert.equal(unlikeKept(lib, got), true);
        assert.ok(!lib.isLiked('sub:j:1'), 'undo unlikes it');
        const already = fake(['named:a|b']);
        assert.equal(likeKept(already, 'named:a|b'), '', 'liked before: nothing to take back');
        assert.equal(unlikeKept(already, ''), false);
        assert.ok(already.isLiked('named:a|b'), 'undo leaves a heart given before the keep');
        assert.deepEqual(already.calls, []);
        const since = fake();
        const id = likeKept(since, 'x');
        since.toggleLike('x'); // unliked by hand since
        assert.equal(unlikeKept(since, id), false, 'not liked again by an undo');
        assert.ok(!since.isLiked('x'));
        assert.equal(likeKept(null, 'x'), '');
        assert.equal(likeKept(fake(), ''), '');
    });

    // ----- The deck « almost endless » (Lucas, 26 Nov.: « pouvoir swiper un peu à l'infini ») -------------------

    /** A kaona-api with more=1: each call gives a new batch of `size` cards from its mixed sources, `batches` in all. */
    const fakeServer = ({ batches = 5, size = 15 } = {}) => {
        let made = 0;
        let calls = 0;
        const kinds = ['similar-track', 'similar', 'deezer', 'new', 'friend', 'radio'];
        return {
            get calls() { return calls; },
            fetchMore: async () => {
                calls++;
                if (made >= batches) return [];
                const b = made++;
                return Array.from({ length: size }, (_, i) => card(1000 + b * 100 + i, { why: { text: 'x', kind: kinds[i % kinds.length] } }));
            },
        };
    };

    await test('swipe: a deck gets more cards at its end, once each (append)', () => {
        const d = createDeck([card(1), card(2)]);
        assert.equal(d.append([card(2), card(3), null, { id: '' }, card(3)]), 1);
        assert.equal(d.size, 3);
        d.apply('keep'); d.apply('skip'); d.apply('keep');
        assert.equal(d.remaining, 0);
        assert.equal(d.append([card(4)]), 1);
        assert.equal(d.current().id, 'dz:4', 'the next batch follows the cards swiped');
        assert.equal(d.undo().card.id, 'dz:3', 'undo still goes back into the batch before');
        assert.deepEqual(unseenCards([card(1), card(1), card(2), null], (c) => c.id === 'dz:2').map((c) => c.id), ['dz:1']);
        assert.deepEqual(unseenCards([card(5)], () => { throw new Error('x'); }).map((c) => c.id), ['dz:5'], 'a check that fails keeps the card');
        const big = { cards: Array.from({ length: 40 }, (_, i) => card(100 + i)) };
        assert.equal(cleanDeck(big).cards.length, MAX_CARDS, 'the day’s deck: 15');
        assert.equal(cleanDeck(big, { max: MAX_REFILL_CARDS }).cards.length, 40, 'a next batch: the cards to come and the new ones');
    });

    await test('swipe: never « Tu as tout vu » while there is something to recommend, nothing twice', async () => {
        const server = fakeServer({ batches: 5 });
        const state = createDeck(await server.fetchMore());
        const refill = createRefill({ fetchMore: server.fetchMore });
        const swipedIds = [];
        for (let guard = 0; guard < 300; guard++) {
            if (deckPhase(state, refill) === 'done') break;
            if (refill.due(state)) {
                assert.ok(state.remaining <= REFILL_AT, 'asked a little before the end, never earlier');
                const before = state.size;
                const p = refill.run(state);
                if (!state.remaining) assert.equal(deckPhase(state, refill), 'loading', 'the end shows the next batch coming');
                const n = await p;
                assert.equal(state.size, before + n);
            }
            if (state.remaining) {
                assert.equal(deckPhase(state, refill), 'cards');
                const step = state.apply(swipedIds.length % 2 ? 'keep' : 'skip');
                swipedIds.push(step.card.id);
            }
        }
        assert.equal(swipedIds.length, 5 * 15, 'every batch swiped before the end');
        assert.equal(new Set(swipedIds).size, swipedIds.length, 'no card twice');
        assert.equal(deckPhase(state, refill), 'done', 'the end once the server has nothing more');
        // Dry: not asked again at once (no loop against a server with nothing).
        const calls = server.calls;
        assert.equal(refill.due(state), false);
        assert.equal(await refill.run(state), 0);
        assert.equal(server.calls, calls);
    });

    await test('swipe: the next batch leaves out what he has already and what the deck holds; an old kaona-api or a 404 ends quietly', async () => {
        let clock = 1_000_000;
        const liked = new Set(['dz:7']);
        // A kaona-api without more=1 gives the day's deck again: nothing new.
        let calls = 0;
        const state = createDeck([card(1), card(2)]);
        const refill = createRefill({ fetchMore: async () => { calls++; return [card(1), card(2), card(7)]; }, isOut: (c) => liked.has(c.id), now: () => clock });
        assert.equal(refill.due(state), true, `${state.remaining} cards left, at most ${REFILL_AT}`);
        assert.equal(await refill.run(state), 0, 'nothing new: the day’s cards and a liked one');
        assert.equal(state.size, 2);
        state.apply('skip'); state.apply('skip');
        assert.equal(deckPhase(state, refill), 'done', '« Tu as tout vu »: nothing more to recommend');
        assert.equal(await refill.run(state), 0);
        assert.equal(calls, 1, 'not asked again while quiet');
        clock += REFILL_QUIET_MS + 1;
        assert.equal(refill.due(state), true, 'asked again later');
        // A liked card among new ones: left out, the others come.
        const s4 = createDeck([]);
        const r4 = createRefill({ fetchMore: async () => [card(7), card(8)], isOut: (c) => liked.has(c.id) });
        assert.equal(await r4.run(s4), 1);
        assert.equal(s4.current().id, 'dz:8');
        // A kaona-api without the route: for good.
        const gone = createRefill({ fetchMore: async () => { throw Object.assign(new Error('404'), { status: 404 }); }, now: () => clock });
        const s2 = createDeck([]);
        assert.equal(deckPhase(s2, gone), 'loading');
        assert.equal(await gone.run(s2), 0);
        clock += 10 * REFILL_QUIET_MS;
        assert.equal(gone.due(s2), false);
        assert.equal(deckPhase(s2, gone), 'done');
        // Two calls at once: one request.
        let n = 0;
        const slow = createRefill({ fetchMore: async () => { n++; return [card(50)]; } });
        const s3 = createDeck([]);
        await Promise.all([slow.run(s3), slow.run(s3)]);
        assert.equal(n, 1);
        assert.equal(s3.size, 1);
    });

    await test('swipe: a batch that fails is not « nothing left »: more is coming, asked again, the end after three failures', async () => {
        let clock = 5_000_000;
        let mode = 'down';
        let calls = 0;
        const held = [];
        const refill = createRefill({
            fetchMore: async (state) => {
                calls++;
                held.push(state.remaining);
                if (mode === 'down') throw Object.assign(new Error('fetch failed'), { status: 0 });
                if (mode === 'retry') return { cards: [], retry: true };
                return { cards: [card(300 + calls)] };
            },
            now: () => clock,
        });
        const state = createDeck([]);
        assert.equal(await refill.run(state), 0);
        assert.equal(refill.retrying, true);
        assert.equal(deckPhase(state, refill), 'loading', '« D’autres titres arrivent… », not « Tu as tout vu »');
        assert.equal(refill.due(state), false, 'not at once');
        assert.equal(refill.retryIn(), REFILL_RETRY_MS);
        clock += REFILL_RETRY_MS;
        assert.equal(refill.due(state), true);
        mode = 'up';
        assert.equal(await refill.run(state), 1, 'back once the network is');
        assert.equal(refill.retrying, false);
        assert.deepEqual(held, [0, 0], 'what the app still holds is said (have)');
        // The server's sources down (retry) counts as a failure too; three in a row: the end, quietly.
        state.apply('skip');
        mode = 'retry';
        for (let i = 0; i < REFILL_TRIES; i++) {
            assert.equal(deckPhase(state, refill), 'loading');
            assert.equal(await refill.run(state), 0);
            clock += REFILL_RETRY_MS;
        }
        assert.equal(refill.retrying, false);
        assert.equal(deckPhase(state, refill), 'done');
        assert.equal(calls, 2 + REFILL_TRIES);
    });

    await test('swipe: one card at a time: the one on top only, the next ones behind it in order, undo gives it back', () => {
        const d = createDeck([card(1), card(2), card(3), card(4), card(5)]);
        assert.equal(d.front, undefined, 'no tile brings a card forward any more');
        assert.deepEqual(d.stack(3).map((c) => c.id), ['dz:1', 'dz:2', 'dz:3'], 'the card on top and the two behind it');
        assert.equal(d.apply('skip').card.id, 'dz:1');
        assert.equal(d.apply('keep').card.id, 'dz:2');
        assert.equal(d.apply('skip').card.id, 'dz:3');
        assert.deepEqual(d.stack(3).map((c) => c.id), ['dz:4', 'dz:5'], 'two left: one behind');
        assert.equal(d.remaining, 2);
        assert.equal(d.undo().action, 'skip');
        assert.equal(d.undo().action, 'keep');
        assert.deepEqual(d.stack(3).map((c) => c.id), ['dz:2', 'dz:3', 'dz:4'], 'nothing lost, nothing twice');
        assert.equal(d.append([card(6), card(3)]), 1);
    });

    await test('swipe: the card’s ▶ (silent fake Audio): one preview at a time, pause goes on where it was, the bar moves it', async () => {
        FakeAudio.made.length = 0;
        const log = [];
        const main = { on: true, playing() { return this.on; }, pause() { this.on = false; log.push('pause'); }, play() { this.on = true; log.push('play'); } };
        const preview = createPreview({ Audio: FakeAudio, muted: true });
        const l = createListening({ preview, main });
        const c1 = cleanCard(card(1, { previewUrl: 'https://cdnt-preview.dzcdn.net/1.mp3' }));
        const c2 = cleanCard(card(2, { previewUrl: 'https://cdnt-preview.dzcdn.net/2.mp3' }));
        assert.equal(await l.flip(c1), true);
        assert.equal(l.cardId, 'dz:1');
        assert.equal(l.playing(), true);
        assert.deepEqual(log, ['pause'], 'the main player paused for it');
        const a1 = FakeAudio.made.at(-1);
        a1.duration = 30; a1.currentTime = 12; a1.emit('timeupdate');
        assert.equal(await l.flip(c1), false, 'its ▶ again: paused');
        assert.equal(l.playing(), false);
        assert.equal(l.cardId, 'dz:1', 'still its card');
        assert.equal(await l.flip(c1), true, 'and again: it goes on');
        assert.equal(FakeAudio.made.at(-1), a1, 'the same element, not loaded again');
        assert.equal(a1.currentTime, 12, 'where it was');
        assert.equal(l.seek(0.5), true, 'the bar dragged');
        assert.equal(a1.currentTime, 15);
        assert.equal(l.progress().p, 0.5);
        l.seek(2);
        assert.ok(a1.currentTime < 30 && a1.currentTime > 29, 'never past its end');
        assert.equal(await l.play(c2), true, 'the next card: this one only');
        assert.equal(a1.paused, true);
        assert.equal(a1.src, '', 'the first let go');
        assert.equal(l.cardId, 'dz:2');
        assert.equal(l.seek(0.1), true);
        l.off();
        assert.equal(l.playing(), false);
        assert.deepEqual(log, ['pause', 'play'], 'the main player given back once, when it ends');
        assert.equal(l.seek(0.3), false, 'nothing to move once silent');
        assert.ok(FakeAudio.made.every((x) => x.muted), 'every element muted');
    });

    await test('swipe: Home draws one card (no tiles, no window), dragged with pan-y and its touchmove taken only once locked', () => {
        const src = (f) => fs.readFileSync(new URL('../src/app/' + f, import.meta.url), 'utf8');
        const view = src('swipe-view.js');
        const css = src('swipe.css');
        assert.doesNotMatch(view, /openSwipe|sw-tile|sw-peek|openPlaylistPicker/, 'the tiles and the window are gone');
        assert.doesNotMatch(css, /\.sw-tile|\.sw-peek/, 'and their styles');
        assert.match(css, /\.sw-card \{[^}]*touch-action: pan-y/, 'the page keeps its vertical scroll');
        assert.match(css, /\.sw-seek__bar \{[^}]*touch-action: none/, 'the bar is never a swipe nor a scroll');
        assert.match(view, /addEventListener\('pointercancel'/, 'a pointer the browser takes springs back');
        assert.match(view, /addEventListener\('touchmove', \(e\) => \{[\s\S]{0,300}e\.cancelable\) e\.preventDefault\(\);\s*\}, \{ passive: false \}\)/, 'touchmove non-passive, prevented only once locked');
        assert.doesNotMatch(view + css, /sw-seek__t(?:imes)?\b/, 'no time written over the buttons');
        assert.match(view, /fromControl[\s\S]{0,120}\.sw-seek/, 'a press on the bar or a button is not a drag');
        assert.doesNotMatch(css, /backdrop-filter/, 'no blur over what is behind');
        assert.doesNotMatch(src('mobile.js'), /sw-peek-wrap/, 'the edge swipe spares the card, not the old window');
        for (const k of ['swipe.see', 'swipe.tagSee', 'swipe.noRelease', 'swipe.cardLabel', 'swipe.skip', 'swipe.keep']) {
            assert.ok(view.includes("t('" + k + "'"), k + ' used');
        }
        for (const k of ['swipe.gridLabel', 'swipe.openCard', 'swipe.previewKicker', 'swipe.openAlbum']) assert.equal(swipeStrings[k], undefined, k + ' gone with the tiles');
    });

    await test('swipe: the card beside the carousel only in the top-bar layout, on a page wide enough, with its carousel and tiles (29 Nov., 3 Dec.)', () => {
        const ok = { deskLayout: 'a', pageWidth: 1348, hasHero: true, hasTiles: true };
        assert.equal(SIDE_MIN_PAGE_WIDTH, 900);
        assert.equal(sideMode(ok), true);
        // 3 Dec.: the page's width, not the window's. Kaolu Player opens at 1280 px (page 1228), the playlists' bar
        // pinned leaves 924: both beside the carousel; with the friends' panel too at 1400 px (772): its own section.
        assert.equal(sideMode({ ...ok, pageWidth: 1228 }), true, 'the 1280 px window the app opens with');
        assert.equal(sideMode({ ...ok, pageWidth: 924 }), true, '1280 px with the playlists bar pinned');
        assert.equal(sideMode({ ...ok, pageWidth: SIDE_MIN_PAGE_WIDTH }), true);
        assert.equal(sideMode({ ...ok, pageWidth: SIDE_MIN_PAGE_WIDTH - 1 }), false, 'a narrow page: its own section');
        assert.equal(sideMode({ ...ok, pageWidth: 772 }), false, 'both side panels out at 1400 px');
        assert.equal(sideMode({ ...ok, width: 1440, pageWidth: undefined }), false, 'the window width alone decides nothing any more');
        for (const l of ['b', 'c', '', undefined]) assert.equal(sideMode({ ...ok, deskLayout: l }), false, 'layout ' + l);
        assert.equal(sideMode({ ...ok, hasHero: false }), false, 'no carousel to stand beside');
        assert.equal(sideMode({ ...ok, sheet: true, hasTiles: false, pageWidth: SIDE_MIN_PAGE_WIDTH - 1 }), true, 'on the sheet: the carousel and the card alone, in a narrower page');
        assert.equal(sideMode({ ...ok, sheet: true, hasHero: false }), false);
        assert.equal(sideMode({ ...ok, hasTiles: false }), false, 'no shortcut column: the carousel is full width');
        assert.equal(sideMode(), false);
    });

    await test('swipe: beside the carousel its words and buttons go onto the cover (same elements), a third grid column, no blur', () => {
        const src = (f) => fs.readFileSync(new URL('../src/app/' + f, import.meta.url), 'utf8');
        const view = src('swipe-view.js');
        const css = src('swipe.css');
        assert.match(view, /if \(on\) card\.append\(words, acts\);\s*else one\.append\(words, acts\);/, 'moved, never copied');
        assert.match(view, /window\.removeEventListener\('resize', syncSide\)/, 'its listener leaves with the section');
        assert.match(view, /sideWatch\.disconnect\(\)/, 'and its observer');
        assert.match(view, /querySelectorAll\('\[id\]'\)\.forEach/, 'the flying copy keeps no id of the real card');
        assert.match(css, /\.sw\.sw--side:not\(\[hidden\]\)\) \{\s*grid-template-columns: minmax\(0, 1fr\) clamp\(220px, 17vw, 290px\) clamp\(260px, 24%, 420px\)/, 'carousel | card | shortcuts');
        // One gate (3 Dec.): the class sideMode puts, never a media query beside it (the cover styles would follow the
        // class and the grid the window: a full-width card dressed for the side).
        assert.doesNotMatch(css, /@media \(min-width: 1320px\)/, 'no window gate left in the CSS');
        assert.match(view, /pageWidth: page && page\.isConnected \? page\.getBoundingClientRect\(\)\.width : 0/, 'the page\'s own width');
        assert.match(view, /pageWatch = new ResizeObserver\(\(\) => requestAnimationFrame\(syncSide\)\);\s*pageWatch\.observe\(page\)/, 'looked at again when the page changes width');
        assert.match(view, /pageWatch\.disconnect\(\)/, 'its observer leaves with the section');
        for (const col of ['\.desk-hero \{ grid-column: 1; grid-row: 1', '\.sw\.sw--side \{ grid-column: 2; grid-row: 1', '\.tiles \{ grid-column: 3; grid-row: 1']) assert.match(css, new RegExp(col), col);
        assert.match(css, /\.sw--side \.sw-acts \{[^}]*position: absolute; right: 54px/, '✕ ↑ ♥ left of the ▶');
        assert.match(css, /\.sw--side \.sw-card__words \{[^}]*position: absolute; top: 12px; left: 12px/, 'words top left');
        assert.doesNotMatch(css, /backdrop-filter/, 'still no blur');
        assert.doesNotMatch(view, /style:|\.style\.cssText|innerHTML/, 'no inline style or markup string added');
    });

    await test('swipe: the pointer on the card plays the preview at once with no click, ▶ plays from the start, the + offers his playlists (29 Nov.)', () => {
        const src = (f) => fs.readFileSync(new URL('../src/app/' + f, import.meta.url), 'utf8');
        const view = src('swipe-view.js');
        // Hover: a mouse only, after a rest, never over his music (createListening.hover), stopped on leaving unless ▶ was pressed.
        assert.doesNotMatch(view, /HOVER_MS|hoverTimer/, 'no delay: the sound starts with the pointer');
        assert.match(view, /one\.addEventListener\('pointerenter', \(e\) => \{ if \(e\.pointerType === 'mouse'\)/, 'a mouse, never a finger');
        assert.match(view, /heard\(ctl\.hover\(shown\)\);\s*byHover = ctl\.cardId === shown\.id;/, 'hover plays; remembered only when it really started');
        assert.match(view, /if \(byHover\) \{ byHover = false; ctl\.unhover\(\); \}\s*repaint\(\);/, 'left: stopped at once, but not what ▶ started (and the whole song’s bar goes with the pointer)');
        assert.match(view, /warmPreviews\(state\.stack\(2\)\)/, 'the top two previews are fetched ahead');
        assert.match(view, /\(hover: hover\) and \(pointer: fine\)/, 'only where there is a mouse');
        assert.match(view, /if \(next && !wasOn && pointerIn\) startHover\(\);/, 'the next card too while the pointer stays');
        assert.match(view, /warmPreviews\(\[\]\);\s*window\.removeEventListener/, 'its timer leaves with the section');
        // ▶ from the start: again from 0 when it plays by hover or is paused, a pause only when a click started it.
        assert.match(view, /if \(mine && ctl\.playing\(\) && !byHover\) \{ heard\(ctl\.flip\(shown\)\); return; \}\s*byHover = false;\s*if \(mine\) ctl\.seek\(0\);\s*heard\(ctl\.play\(shown\)\);/);
        // Up and the ↗: the release page, the card stays; no queue left.
        assert.match(view, /if \(action === 'see'\) \{ place\(0, 0, false\); deck\.see\(cur\)/, 'the card springs back');
        assert.match(view, /go\(route\)/);
        assert.doesNotMatch(view, /addToQueue|queueKept|unqueueKept|swipe\.queue/, 'nothing puts a song in the queue any more');
        // The +: the shell’s playlist chooser , only where it is given.
        assert.match(view, /typeof deps\.addToPlaylist === 'function'\s*\?\s*h\('button'/, 'no + without a chooser');
        assert.match(view, /const id = await songId\(library, cur\);\s*if \(!id\) \{ toast\(t\('radioKeep\.notFound'\)\); return false; \}\s*return addToPlaylist\(\[id\]\);/);
        assert.match(src('views.js'), /swipeSection\(\{[\s\S]*?addToPlaylist: openPlaylistPicker/, 'Home hands the chooser over');
        assert.match(view, /if \(j && j\.album && j\.album\.id && !card\.albumId\) card\.albumId/, 'the album is kept from the track request');
    });

    await test("swipe: the card's bar is the whole song (30 Nov.): its length, the preview's time apart, a point plays the whole song in the main player from there", async () => {
        assert.equal(songLength(225), 225);
        assert.equal(songLength(30), 0, 'no longer than the preview: no whole-song bar');
        assert.equal(songLength('x'), 0);
        assert.equal(songLength(9000), 0);
        assert.equal(cleanCard(card(1, { duration: 187 })).duration, 187);
        assert.equal(cleanCard(card(1)).duration, 0, 'an old deck: unknown');
        assert.equal(clockOf(187), '3:07');
        assert.equal(clockOf(3725), '1:02:05');
        assert.deepEqual(barOf({ duration: 0 }), { full: false, length: 0, left: '', right: '' }, 'unknown length: the preview’s own bar');
        assert.deepEqual(barOf({ duration: 187 }), { full: true, length: 187, left: '', right: '3:07' });
        assert.equal(barOf({ duration: 187, mine: true, t: 12.4, d: 30 }).left, '0:12 / 0:30', 'the preview’s time, never placed on the song');
        assert.equal(barOf({ duration: 200, mine: true, t: 12, seekP: 0.5 }).left, '1:40', 'dragged: the point of the song');
        // Started, then moved once loaded (a fake clock; the player has no start position).
        const timers = [];
        const wait = (f) => timers.push(f);
        const run = async () => { for (let i = 0; i < 100 && timers.length; i++) timers.shift()(); await Promise.resolve(); };
        let st = { track: 'other', duration: 0, loading: true };
        const seeks = [];
        const player = { state: () => st, seek: (s) => seeks.push(s) };
        st = { track: '', duration: 0, loading: true };
        let r = seekWhenReady({ player, id: 'sub:1:a', p: 0.5, wait, maxMs: 2000 });
        timers.shift()();
        st = { track: 'sub:1:a', duration: 0, loading: true };
        timers.shift()();
        // 1er déc. : une durée connue mais rien qui joue encore (le son pas chargé, le repli qui cherche) : pas de saut.
        st = { track: 'sub:1:a', duration: 240, loading: false, playing: false, time: 0 };
        timers.shift()();
        assert.deepEqual(seeks, [], 'not playing yet: the seek would be lost');
        st = { track: 'sub:1:a', duration: 240, loading: false, playing: true, time: 0.4 };
        timers.shift()();
        assert.deepEqual(seeks, [120]);
        // Le repli relance le titre depuis 0 : le saut est refait.
        st = { track: 'sub:1:a', duration: 236, loading: false, playing: true, time: 0.6 };
        for (let i = 0; i < 4; i++) timers.shift()();
        assert.deepEqual(seeks, [120, 118], 'started again from 0: moved once more');
        st = { track: 'sub:1:a', duration: 236, loading: false, playing: true, time: 118.2 };
        timers.shift()();
        assert.equal(await r, true);
        r = seekWhenReady({ player, id: 'sub:1:a', p: 0.5, wait });
        st = { track: 'sub:1:b', duration: 240, loading: false };
        await run();
        assert.equal(await r, false, 'another song took its place: left alone');
        assert.equal(await seekWhenReady({ player, id: 'x', p: 0, wait }), true, 'from the start: nothing to move');
        assert.deepEqual(seeks, [120, 118]);
        // A later click took over: the older loop stops at its next step, nothing moved.
        let alive = true;
        r = seekWhenReady({ player, id: 'sub:1:c', p: 0.5, wait, alive: () => alive });
        st = { track: 'sub:1:c', duration: 240, loading: false, playing: true, time: 0.5 };
        alive = false;
        await run();
        assert.equal(await r, false, 'replaced: it stops');
        assert.deepEqual(seeks, [120, 118], 'and never moves the song');
        // A copy found elsewhere (another id), and a click while the song loads: `same` says it is still this song, the
        // point asked for is reached once it plays, and the song put back to its start is moved again.
        seeks.length = 0;
        const ctx = { key: 'swipe:dz:1' };
        const same = (s) => !!s.ctx && s.ctx.key === ctx.key;
        r = seekWhenReady({ player, id: 'sub:1:d', p: 0.5, wait, same });
        st = { track: 'sub:1:d', ctx, duration: 200, loading: true, playing: true, time: 0 };
        timers.shift()();
        assert.deepEqual(seeks, [], 'its length known, nothing plays yet');
        st = { track: 'web:other', ctx, duration: 210, loading: false, playing: true, time: 0.3 };
        timers.shift()();
        assert.deepEqual(seeks, [105], 'the copy is this song');
        st = { ...st, time: 105.4 };
        timers.shift()();
        assert.equal(await r, true);
        r = seekWhenReady({ player, id: 'sub:1:d', p: 0.2, wait, same });
        st = { ...st, time: 42.2 };
        timers.shift()();
        assert.equal(await r, true, 'already there: not moved twice');
        assert.deepEqual(seeks, [105]);
        r = seekWhenReady({ player, id: 'sub:1:d', p: 0, wait, same });
        timers.shift()();
        assert.deepEqual(seeks, [105, 0], 'back to the start of a song that goes on');
        st = { ...st, time: 0.4 };
        timers.shift()();
        assert.equal(await r, true);
        r = seekWhenReady({ player, id: 'sub:1:d', p: 0.5, wait, same });
        st = { track: 'sub:1:z', ctx: { key: 'album:1' }, duration: 200, loading: false, playing: true, time: 3 };
        timers.shift()();
        assert.equal(await r, false, 'something else plays: left alone');
        // handOver: the preview stops, the main player is not given back what it played (it plays the song now).
        FakeAudio.made.length = 0;
        const log = [];
        const main = { on: true, playing() { return this.on; }, pause() { this.on = false; log.push('pause'); }, play() { this.on = true; log.push('play'); } };
        const preview = createPreview({ Audio: FakeAudio, muted: true });
        const l = createListening({ preview, main });
        const c1 = cleanCard(card(1, { duration: 200 }));
        await l.play(c1);
        assert.deepEqual(log, ['pause'], 'his ▶ pauses his music');
        l.handOver();
        assert.equal(l.playing(), false);
        assert.equal(l.cardId, '');
        assert.equal(l.pausedMain, false);
        l.off();
        assert.deepEqual(log, ['pause'], 'off() after the hand-over plays nothing back');
        main.on = true;
        assert.equal(await l.hover(c1), false, 'the whole song plays: a hover never covers it');
        // The view: the whole song by songId (his sources), the main player, the toast when not found; strings.
        const view = fs.readFileSync(new URL('../src/app/swipe-view.js', import.meta.url), 'utf8');
        assert.match(view, /if \(!cancel && shown && full\) wholeAt\(shown, seekP\);/);
        // 4 déc. (Lucas : le curseur revenait au début, plusieurs clics, une lecture qu'il ne pouvait plus arrêter) :
        // le titre déjà dans le lecteur est déplacé, pas relancé ; la barre suit le lecteur ; ▶ le met en pause ;
        // un départ plus ancien s'efface ; les chiffres seuls sur la pochette.
        assert.match(view, /if \(w\) \{\s*const mine = \+\+handing;[^\n]*\n\s*if \(w\.d > 0\) \{ try \{ player\.seek\([\s\S]*?settle\(c, w\.id, p, mine\);\s*return;/, 'in the player already, loaded or not: never started again');
        assert.match(view, /if \(pending && pending\.card === c\.id && pending\.looking\) \{ pending\.p = p; repaint\(\); return; \}/, 'a click during the search only changes the point');
        assert.match(view, /st\.ctx\.key !== \('swipe:' \+ card\.id\)\.slice\(0, 200\)/);
        assert.match(view, /if \(whole\) \{ try \{ if \(whole\.playing\) player\.pause\(\); else player\.play\(\); \}/);
        assert.match(view, /seekWhenReady\(\{ player, id, p, alive: \(\) => mine === handing, same: /);
        assert.match(view, /c\._noWhole = true;/, 'not found: the bar is the preview’s own');
        assert.doesNotMatch(view, /t\('swipe\.previewAt'/, 'the figures only, no « Extrait »');
        assert.match(view, /id = await songId\(deps\.library, c\);/);
        assert.match(view, /ctl\.handOver\(\);\s*try \{ return player\.playTracks\(\[id\], 0,/);
        assert.match(view, /deps\.toast\(t\('swipe\.fullNone'\)\)/);
        assert.match(view, /if \(j && !card\.duration\) card\.duration = songLength\(j\.duration\);/, 'an old deck reads the length from Deezer');
        for (const k of ['swipe.full', 'swipe.fullNone', 'swipe.previewAt']) {
            assert.ok(swipeStrings[k] && swipeStrings[k][0] && swipeStrings[k][1], k);
            for (const lang of Object.keys(SWIPE_LANGS)) assert.ok(SWIPE_LANGS[lang][k], `${lang} ${k}`);
        }
    });
}
