// Three small bugs,
// fixed on 24 Oct.: the long press that swallowed the next keyboard
// activation, the voice search that went on after leaving the screen, and the
// artist photos looked up again (and erased when offline) after the prefetch
// had shown them. Run by scripts/check.mjs, after the suites that teach Node
// to import .css and .png files.

import assert from 'node:assert/strict';
import fs from 'node:fs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// An event target that records listeners and dispatches in order (capture
// listeners are kept first, as the browser runs them on the target).
function fakeTarget(extra = {}) {
    const ls = new Map();
    return Object.assign({
        dataset: {},
        addEventListener(type, fn, opts) {
            const list = ls.get(type) || [];
            const capture = opts === true || !!(opts && opts.capture);
            list.push({ fn, capture });
            list.sort((a, b) => Number(b.capture) - Number(a.capture));
            ls.set(type, list);
        },
        removeEventListener(type, fn) { ls.set(type, (ls.get(type) || []).filter((x) => x.fn !== fn)); },
        listeners(type) { return (ls.get(type) || []).length; },
        fire(type, props = {}) {
            const ev = {
                type, defaultPrevented: false, stopped: false,
                preventDefault() { this.defaultPrevented = true; },
                stopImmediatePropagation() { this.stopped = true; },
                stopPropagation() {},
                ...props,
            };
            for (const x of [...(ls.get(type) || [])]) { x.fn(ev); if (ev.stopped) break; }
            return ev;
        },
    }, extra);
}

function fakeClassList() {
    const set = new Set();
    return { add: (...c) => c.forEach((x) => set.add(x)), remove: (...c) => c.forEach((x) => set.delete(x)), contains: (c) => set.has(c), toggle: (c, f) => { const on = f === undefined ? !set.has(c) : !!f; if (on) set.add(c); else set.delete(c); return on; } };
}

function fakeDocument() {
    return {
        createElement(tag) {
            const attrs = new Map();
            return fakeTarget({
                tagName: String(tag).toUpperCase(),
                className: '', innerHTML: '', dataset: {}, isConnected: false,
                style: { setProperty() {} },
                classList: fakeClassList(),
                setAttribute: (k, v) => attrs.set(k, String(v)),
                getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
                removeAttribute: (k) => attrs.delete(k),
                append() {},
            });
        },
        createTextNode: (t) => ({ textContent: String(t) }),
    };
}

function withGlobals(values, fn) {
    const before = {};
    for (const k of Object.keys(values)) { before[k] = Object.getOwnPropertyDescriptor(globalThis, k); Object.defineProperty(globalThis, k, { value: values[k], configurable: true, writable: true }); }
    const restore = () => { for (const k of Object.keys(values)) { if (before[k]) Object.defineProperty(globalThis, k, before[k]); else delete globalThis[k]; } };
    return Promise.resolve().then(fn).finally(restore);
}

export async function smallFixesTests(test) {
    await test('long press: a context menu opens once and never swallows the next keyboard activation', async () => {
        const { onLongPress } = await import('../src/app/library-playlists-ui.js');
        const press = () => { const p = { calls: 0 }; p.el = onLongPress(fakeTarget(), () => { p.calls += 1; }); return p; };
        const at = { button: 0, clientX: 0, clientY: 0 };

        // The Menu key (or Shift+F10), then Escape, then Enter: the card opens;
        // a menu opened without a press (TalkBack) opens again the next time.
        const keys = press();
        keys.el.fire('contextmenu');
        assert.equal(keys.calls, 1);
        await wait(450);
        assert.equal(keys.el.fire('click').defaultPrevented, false, 'the keyboard click after a context menu goes through');
        keys.el.fire('contextmenu');
        assert.equal(keys.calls, 2, 'a second context menu without a press opens it again');

        // A right button held down: no timer of its own, the context menu opens it once.
        const right = press();
        right.el.fire('pointerdown', { ...at, button: 2 });
        await wait(520);
        assert.equal(right.calls, 0, 'no long-press timer for the right button');
        right.el.fire('contextmenu');
        assert.equal(right.calls, 1);

        // A long touch press, then the late contextmenu of Android: once, and
        // the click that ends the press does not open the row.
        const late = press();
        late.el.fire('pointerdown', at);
        await wait(520);
        assert.equal(late.calls, 1, 'the long press opens it');
        late.el.fire('contextmenu');
        assert.equal(late.calls, 1, 'not a second time');
        late.el.fire('pointerup');
        assert.equal(late.el.fire('click').defaultPrevented, true, 'the click that ends a long press is swallowed');

        // Android sends contextmenu before the timer (or a Ctrl+click on a Mac): once.
        const early = press();
        early.el.fire('pointerdown', at);
        early.el.fire('contextmenu');
        await wait(520);
        assert.equal(early.calls, 1, 'the timer does not open it again');
        early.el.fire('pointerup');
        assert.equal(early.el.fire('click').defaultPrevented, true, 'the click that ends that press is swallowed too');
    });

    await test('voice search: stops when the field leaves the page or the screen changes', async () => {
        let last = null;
        let failStart = false;
        class FakeRec {
            constructor() { last = this; this.aborted = 0; this.stopped = 0; }
            start() { if (failStart) throw new Error('no microphone'); }
            stop() { this.stopped += 1; if (this.onend) this.onend(); }
            abort() { this.aborted += 1; if (this.onend) this.onend(); }
        }
        const win = fakeTarget({ SpeechRecognition: FakeRec });
        await withGlobals({ window: win, document: fakeDocument(), Node: class {} }, async () => {
            const { voiceButton } = await import('../src/app/views.js');
            const sent = [];
            const input = { isConnected: true, value: '', dispatchEvent: (ev) => sent.push(ev.type) };
            const btn = voiceButton(input, () => {});
            const said = (text) => ({ results: [Object.assign([{ transcript: text }], { isFinal: true })] });

            btn.fire('click');
            assert.equal(win.listeners('hashchange'), 1, 'listens for another screen while it listens');
            last.onresult(said('daft punk'));
            assert.equal(input.value, 'daft punk');
            assert.deepEqual(sent, ['input', 'change']);

            // The search drawn again, or left: nothing goes into the old field.
            input.isConnected = false;
            last.onresult(said('justice'));
            assert.equal(input.value, 'daft punk', 'a detached field is not written');
            assert.deepEqual(sent, ['input', 'change'], 'no search for a screen nobody sees');
            assert.equal(last.aborted, 1);
            assert.equal(win.listeners('hashchange'), 0, 'its listener goes with it');

            // Another screen while listening: abort (not stop, which can still answer).
            input.isConnected = true;
            btn.fire('click');
            const rec = last;
            win.fire('hashchange');
            assert.equal(rec.aborted, 1);
            assert.equal(win.listeners('hashchange'), 0);

            // The button still stops (a final result may come), it does not abort.
            btn.fire('click');
            const own = last;
            btn.fire('click');
            assert.equal(own.stopped, 1);
            assert.equal(own.aborted, 0);
            assert.equal(win.listeners('hashchange'), 0);

            // A microphone that does not start leaves no listener behind.
            failStart = true;
            btn.fire('click');
            assert.equal(win.listeners('hashchange'), 0);
        });
    });

    await test('artist photos: a card shown by the prefetch is not looked up again, and no network never erases a photo', async () => {
        let ioCallback = null;
        const observed = new Set();
        class FakeIO {
            constructor(cb) { ioCallback = cb; }
            observe(el) { observed.add(el); }
            unobserve(el) { observed.delete(el); }
        }
        const store = new Map([['kaona:artist-photos-v3', JSON.stringify({ arca: { url: 'https://img/arca.jpg', at: 0 }, old: { url: 'https://img/old.jpg', at: 0 } })]]);
        const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
        const img = () => {
            const attrs = new Map();
            return { tagName: 'IMG', isConnected: true, parentNode: {}, className: '', dataset: {}, classList: fakeClassList(), getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null), setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k), set src(v) { attrs.set('src', v); }, get src() { return attrs.get('src'); } };
        };
        let online = true;
        let fetches = 0;
        const fetchImpl = async (url) => {
            fetches += 1;
            if (!online) throw new Error('offline');
            const body = /album.php/.test(url) ? { album: [{ strAlbum: 'Album of Nina' }] } : /theaudiodb/.test(url) ? { artists: [{ idArtist: '1', strArtist: 'Nina', strArtistThumb: 'https://img/nina.jpg' }] } : { data: [] };
            return { ok: true, json: async () => body };
        };
        await withGlobals({ IntersectionObserver: FakeIO, localStorage }, async () => {
            // A module of its own: its observer and its cache are this test's.
            const m = await import('../src/app/artist-photos.js?small-fixes');
            m.setupArtistPhotos({ kaona: null, fetchImpl, library: null, works: (n) => ({ albums: ['Album of ' + n] }) });

            const nina = img();
            m.artistPhoto(nina, 'Nina', 'cover.jpg');
            assert.ok(observed.has(nina), 'an unknown artist is watched');
            m.prefetchArtistPhotos(['Nina']);
            await wait(250);
            assert.equal(nina.src, 'https://img/nina.jpg', 'the prefetch shows the photo');
            assert.ok(!observed.has(nina), 'shown: no longer watched');
            const ninaCalls = fetches;
            assert.equal(ninaCalls, 3, 'Deezer by his album, then TheAudioDB and its albums');
            // Even if the observer still answered for it, nothing is looked up again.
            ioCallback([{ isIntersecting: true, target: nina }]);
            await wait(250);
            assert.equal(fetches, ninaCalls, 'no second lookup for an artist just found');

            // An old photo to refresh, and no network: the photo stays.
            online = false;
            const arca = img();
            m.artistPhoto(arca, 'Arca', 'cover.jpg');
            m.prefetchArtistPhotos(['Arca']);
            await wait(250);
            assert.equal(arca.src, 'https://img/arca.jpg', 'the known photo, not the album cover');
            const choices = await m.artistPhotoChoices('Arca');
            assert.deepEqual(choices, [{ url: 'https://img/arca.jpg', from: 'Actuelle' }], 'still the photo in the cache');
            const offlineCalls = fetches;
            m.prefetchArtistPhotos(['Arca']);
            await wait(250);
            assert.equal(fetches, offlineCalls, 'no source answered: asked again later, not at every screen');
            const again = img();
            m.artistPhoto(again, 'Arca', 'cover.jpg');
            assert.equal(again.src, 'https://img/arca.jpg', 'the card shows the kept photo at once, not a blank');

            // The sources answer that they have nothing any more: the photo stays, asked again in 7 days.
            online = true;
            const old = img();
            m.artistPhoto(old, 'Old', 'cover.jpg');
            m.prefetchArtistPhotos(['Old']);
            await wait(250);
            assert.equal(old.src, 'https://img/old.jpg');
            const answeredCalls = fetches;
            m.prefetchArtistPhotos(['Old']);
            await wait(250);
            assert.equal(fetches, answeredCalls, 'not asked again at once');

            // A photo chosen by hand is never looked up again.
            m.chooseArtistPhoto('Bob', 'https://img/bob.jpg');
            store.set('kaona:artist-photo-choice', JSON.stringify({ bob: 'https://img/bob.jpg' }));
            m.prefetchArtistPhotos(['Bob']);
            await wait(250);
            assert.equal(fetches, answeredCalls, 'a hand-picked photo is not prefetched');
        });
    });

    // « raphaël » (Lucas, 8 Dec.): the famous namesake's face on an artist he listens to. A photo is kept only for
    // the artist who made a song or an album he played; nothing confirms him: his cover, else the silhouette.
    await test('artist photos: a namesake is never shown, only the artist of a song he played', async () => {
        class FakeIO { observe() {} unobserve() {} }
        const store = new Map();
        const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
        const img = () => {
            const attrs = new Map();
            return { tagName: 'IMG', isConnected: true, parentNode: {}, className: '', dataset: {}, classList: fakeClassList(), getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null), setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k), set src(v) { attrs.set('src', v); }, get src() { return attrs.get('src'); } };
        };
        const famous = { id: 1, name: 'Raphaël', nb_fan: 900000, picture_big: 'https://img/famous.jpg' };
        const mine = { id: 2, name: 'Raphael', nb_fan: 120, picture_big: 'https://img/mine.jpg' };
        const asked = [];
        const fetchImpl = async (url) => {
            asked.push(url);
            const q = decodeURIComponent((url.split('q=')[1] || '')).toLowerCase();
            let body = { data: [] };
            if (/\/search\/artist/.test(url)) body = { data: [famous, mine] };
            else if (/\/search\/album/.test(url)) body = { data: q.includes('caravane') ? [{ title: 'Caravane', artist: famous }] : [] };
            else if (/deezer\.com\/search\?/.test(url)) body = { data: q.includes('nuit sur la ville') ? [{ title: 'Nuit sur la ville', artist: mine }, { title: 'Caravane', artist: famous }] : [] };
            else if (/album\.php/.test(url)) body = { album: [{ strAlbum: 'Caravane' }] };
            else if (/theaudiodb/.test(url)) body = { artists: [{ idArtist: '9', strArtist: 'Raphaël', strArtistThumb: 'https://img/famous-adb.jpg' }] };
            return { ok: true, json: async () => body };
        };
        const works = new Map();
        await withGlobals({ IntersectionObserver: FakeIO, localStorage }, async () => {
            const m = await import('../src/app/artist-photos.js?raphael');
            m.setupArtistPhotos({ kaona: null, fetchImpl, library: null, works: (n) => works.get(n) || { titles: [], albums: [] } });

            // Nothing he played of him: no lookup by name alone, the cover of his song instead.
            const a = img();
            m.artistPhoto(a, 'Raphaël', 'cover.jpg');
            m.prefetchArtistPhotos(['Raphaël']);
            await wait(250);
            assert.equal(asked.length, 0, 'no search by a name alone');
            assert.equal(a.src, 'cover.jpg', 'his cover, not the famous face');
            const n = img();
            m.artistPhoto(n, 'Raphaël', '');
            assert.ok(!n.src && n.classList.contains('is-none'), 'no cover: the neutral silhouette');

            // A song he played: the very artist who made it, not the namesake with the most fans.
            m.noteArtistWork('Raphaël', { title: 'Nuit sur la ville' });
            const b = img();
            m.artistPhoto(b, 'Raphaël', 'cover.jpg');
            m.prefetchArtistPhotos(['Raphaël']);
            await wait(300);
            assert.equal(b.src, 'https://img/mine.jpg', 'the artist of « Nuit sur la ville »');
            assert.ok(!asked.some((u) => /\/search\/artist/.test(u)), 'never the search by name');

            // A song that only the namesake has: no photo (Deezer and TheAudioDB find his, not this one).
            works.set('Raphaël Two', { titles: ['Une chanson à lui'], albums: [] });
            const c = img();
            m.artistPhoto(c, 'Raphaël Two', 'cover2.jpg');
            m.prefetchArtistPhotos(['Raphaël Two']);
            await wait(300);
            assert.equal(c.src, 'cover2.jpg', 'unconfirmed: his cover');

            // « Masquer l'image », then « Réinitialiser l'image ».
            m.hideArtistPhoto('Raphaël');
            const d = img();
            m.artistPhoto(d, 'Raphaël', 'cover.jpg');
            assert.equal(d.src, 'cover.jpg', 'hidden: his cover');
            assert.ok(m.isArtistPhotoHidden('Raphaël') && !m.hasChosenArtistPhoto('Raphaël'));
            m.resetArtistPhoto('Raphaël');
            assert.ok(!m.isArtistPhotoHidden('Raphaël'));
            const before = asked.length;
            m.prefetchArtistPhotos(['Raphaël']);
            await wait(300);
            assert.ok(asked.length > before, 'reset: looked for again');
        });
    });

    // A catalogue that fails (offline, past its quota) is not « no cover »: kept as such for a day, a whole list stayed on ♪.
    await test('covers by name: a failed lookup is asked again, a real miss is kept a day, a cover found is given back', async () => {
        const store = new Map();
        const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
        const asked = [];
        let answer = { url: '', answered: false };
        const library = { lookPublicCover: async (q) => { asked.push(q.title); return answer; } };
        await withGlobals({ localStorage, IntersectionObserver: undefined }, async () => {
            const m = await import('../src/app/artist-photos.js?covers-by-name');
            m.setupArtistPhotos({ kaona: null, library, works: () => ({ titles: [], albums: [] }), fetchImpl: async () => { throw new Error('nothing else is asked'); } });
            const q = { artist: 'Vela Nord', title: 'Low Tide' };
            assert.equal(await m.namedCover(q), '');
            answer = { url: 'https://img.example.com/1.jpg', answered: true };
            assert.equal(await m.namedCover(q), 'https://img.example.com/1.jpg', 'asked again after the failure');
            assert.equal(m.knownCover(q), 'https://img.example.com/1.jpg');
            answer = { url: '', answered: true };
            const none = { artist: 'Vela Nord', title: 'Unknown Song' };
            assert.equal(await m.namedCover(none), '');
            assert.equal(await m.namedCover(none), '');
            assert.deepEqual(asked, ['Low Tide', 'Low Tide', 'Unknown Song'], 'a real miss is asked once');
            // The song keeps the cover its row found.
            answer = { url: 'https://img.example.com/2.jpg', answered: true };
            const el = { tagName: 'IMG', isConnected: true, parentNode: {}, className: '', dataset: {}, classList: fakeClassList(), getAttribute: () => null, setAttribute() {}, removeAttribute() {}, src: '' };
            const url = await new Promise((found) => m.fillCover(el, { artist: 'Aster', title: 'Kelp' }, found));
            assert.equal(url, 'https://img.example.com/2.jpg');
        });
    });

    // kaona-api's verdict (GET /v1/music/artist-photo, 8 Dec.), as well as the local filter: it knows the account's
    // listens, so it may confirm an artist this device has no song of; its « none » or its failure leaves the local
    // checks to decide, and a failure is never kept as a sure miss.
    await test('artist photos: kaona-api confirms by the songs he plays, the local filter stays behind it', async () => {
        class FakeIO { constructor(cb) { this.cb = cb; } observe(el) { FakeIO.by.set(el, this.cb); } unobserve() {} }
        FakeIO.by = new Map(); // the photos' observer and the covers' (fillCover): the one that watches the card
        const onScreen = (el) => FakeIO.by.get(el)([{ isIntersecting: true, target: el }]);
        const store = new Map();
        const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
        const img = () => {
            const attrs = new Map();
            return { tagName: 'IMG', isConnected: true, parentNode: {}, className: '', dataset: {}, classList: fakeClassList(), getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null), setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k), set src(v) { attrs.set('src', v); }, get src() { return attrs.get('src'); } };
        };
        const mine = { id: 2, name: 'Raphael', picture_big: 'https://img/mine-local.jpg' };
        const deezer = [];
        const fetchImpl = async (url) => {
            deezer.push(url);
            const q = decodeURIComponent((url.split('q=')[1] || '')).toLowerCase();
            let body = { data: [] };
            if (/deezer\.com\/search\?/.test(url)) body = { data: q.includes('nuit sur la ville') ? [{ title: 'Nuit sur la ville', artist: mine }] : [] };
            return { ok: true, json: async () => body };
        };
        const server = [];
        let signedIn = true;
        let answer = async (name) => ({ name, image: name === 'Inconnu Ici' ? 'https://img/by-listens.jpg' : null, confirmed: name === 'Inconnu Ici' });
        const kaona = { isSignedIn: () => signedIn, artistPhoto: async (name, hints) => { server.push({ name, hints }); return answer(name, hints); } };
        const works = new Map([['Raphaël', { titles: ['Nuit sur la ville', 't2', 't3', 't4', 't5', 't6'], albums: [] }]]);
        await withGlobals({ IntersectionObserver: FakeIO, localStorage }, async () => {
            const m = await import('../src/app/artist-photos.js?server-verdict');
            m.setupArtistPhotos({ kaona, fetchImpl, library: null, works: (n) => works.get(n) || { titles: [], albums: [] } });

            // A card on screen of an artist this device knows no song of: kaona-api confirms him by the listens.
            const a = img();
            m.artistPhoto(a, 'Inconnu Ici', 'cover.jpg');
            onScreen(a);
            await wait(200);
            assert.equal(a.src, 'https://img/by-listens.jpg', 'confirmed by the account’s listens');
            assert.deepEqual(server[0].hints, { titles: [], albums: [] });
            assert.equal(deezer.length, 0, 'nothing local to confirm him with: no search by name');

            // kaona-api says « none »: the local filter is asked too (complement, not replacement); hints sent, five at most.
            m.prefetchArtistPhotos(['Raphaël']);
            await wait(300);
            const asked = server.find((x) => x.name === 'Raphaël');
            assert.deepEqual(asked.hints.titles, ['Nuit sur la ville', 't2', 't3', 't4', 't5'], 'five titles at most');
            const b = img();
            m.artistPhoto(b, 'Raphaël', 'cover.jpg');
            assert.equal(b.src, 'https://img/mine-local.jpg', 'the local filter found him after kaona-api’s none');

            // The background prefetch does not ask kaona-api for an artist this device knows nothing of.
            const n = server.length;
            m.prefetchArtistPhotos(['Personne']);
            await wait(200);
            assert.equal(server.length, n, 'no call for a name alone in the background');

            // kaona-api failing (Deezer down on its side: a 503): not « none », the source rests, the local filter decides.
            answer = async () => { throw Object.assign(new Error('Deezer ne répond pas'), { status: 503 }); };
            works.set('Autre', { titles: ['Nuit sur la ville'], albums: [] });
            m.prefetchArtistPhotos(['Autre']);
            await wait(300);
            const failed = server.length;
            works.set('Encore', { titles: ['Nuit sur la ville'], albums: [] });
            m.prefetchArtistPhotos(['Encore']);
            await wait(300);
            assert.equal(server.length, failed, 'resting after a failure');

            // Signed out: never asked.
            signedIn = false;
            const c = img();
            m.artistPhoto(c, 'Hors Ligne', 'cover.jpg');
            onScreen(c);
            await wait(150);
            assert.ok(!server.some((x) => x.name === 'Hors Ligne'), 'signed out: kaona-api not asked');
        });
    });
    // Only documented APIs for a photo: Jellyfin, kaona-api's verdict, Deezer's and TheAudioDB's APIs. An artist
    // Deezer confirms without a picture keeps his cover: no web page (Last.fm's) is read for him, here or by kaona-api.
    await test('artist photos: an artist confirmed without a picture keeps his cover, no web page asked', async () => {
        class FakeIO { constructor(cb) { this.cb = cb; } observe(el) { FakeIO.by.set(el, this.cb); } unobserve() {} }
        FakeIO.by = new Map();
        const onScreen = (el) => FakeIO.by.get(el)([{ isIntersecting: true, target: el }]);
        const store = new Map();
        const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
        const img = () => {
            const attrs = new Map();
            return { tagName: 'IMG', isConnected: true, parentNode: {}, className: '', dataset: {}, classList: fakeClassList(), getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null), setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k), set src(v) { attrs.set('src', v); }, get src() { return attrs.get('src'); } };
        };
        // Deezer's artist of that song has its grey silhouette only (an empty image hash).
        const bare = { id: 3, name: 'Nadir Fell', picture_big: 'https://e-cdns-images.dzcdn.net/images/artist//500x500-000000-80-0-0.jpg' };
        const asked = [];
        const fetchImpl = async (url) => {
            asked.push(url);
            const q = decodeURIComponent((url.split('q=')[1] || '')).toLowerCase();
            let body = { data: [] };
            if (/\/search\/artist/.test(url)) body = { data: [bare] };
            else if (/deezer\.com\/search\?/.test(url)) body = { data: q.includes('marées') ? [{ title: 'Marées', artist: bare }] : [] };
            else if (/theaudiodb/.test(url)) body = { artists: null };
            return { ok: true, json: async () => body };
        };
        const pages = [];
        const kaona = { isSignedIn: () => true, artistPhoto: async (name) => ({ name, image: null, confirmed: false }), lastfmArtistImage: async (name) => { pages.push(name); return { name, image: 'https://img/page.jpg' }; } };
        const works = new Map([['Nadir Fell', { titles: ['Marées'], albums: [] }]]);
        await withGlobals({ IntersectionObserver: FakeIO, localStorage }, async () => {
            const m = await import('../src/app/artist-photos.js?documented-only');
            m.setupArtistPhotos({ kaona, fetchImpl, library: null, works: (n) => works.get(n) || { titles: [], albums: [] } });
            const a = img();
            m.artistPhoto(a, 'Nadir Fell', 'cover.jpg');
            onScreen(a);
            await wait(300);
            assert.equal(a.src, 'cover.jpg', 'his cover');
            assert.deepEqual(pages, [], 'no page read through kaona-api');
            assert.ok(asked.length > 0 && asked.every((u) => /^https:\/\/(api\.deezer\.com|www\.theaudiodb\.com)\//.test(u)), asked.join(' '));
        });
        const src = fs.readFileSync(new URL('../src/app/artist-photos.js', import.meta.url), 'utf8');
        assert.doesNotMatch(src, /lastfmArtistImage|last\.fm\/music/i, 'no Last.fm page for a photo');
        const client = fs.readFileSync(new URL('../src/kaona-client/index.js', import.meta.url), 'utf8');
        assert.doesNotMatch(client, /\/v1\/lastfm\/artist-image/, 'the app never asks kaona-api for a page');
    });
}
