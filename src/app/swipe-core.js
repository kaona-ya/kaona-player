// « Swipe du jour » (Lucas, 24 Nov.), the pure part: no DOM, no network, no sound. swipe-view.js draws it.
//
//   cleanDeck(json)            the server's deck (GET /v1/swipe/paquet?mode=music), checked: 15 cards at most,
//                              https covers and previews only, a title and an id each
//   createDeck(cards)          where he is in the deck: the card on top, a gesture, undo
//   lockOf({ dx, dy })         a press's intent once clear: 'x' (sideways), 'up' (the card), 'scroll' (the page's)
//   decide({ dx, dy, vx, vy, width })  what a drag let go means: 'keep' (right), 'skip' (left), 'see' (up: the song's
//                              release page, the card stays) or null
//   faceOf(dx, dy)             while dragged, the action's word shows (Passer, Garder, Release)
//   dragTransform(dx, dy, w)   the card under the finger, turned a little
//   keyAction(key)             ← skip, → keep, ↑ see the release, Space the preview, Backspace undo
//   serverAction(action)       what kaona-api is told (it knows keep, skip, peek, undo: seeing a release is a peek)
//   releaseRoute(card, albumId) the page of the song's release in Kaolu Player (29 Nov.: up no longer queues)
//   bigCover(url)              the card's cover at a size that stays sharp (Deezer's sized addresses)
//   createPreview({ Audio })   the card's 30 s preview, its Audio class given (tests: a silent fake)
//   createListening({ preview, main, refresh })  listening while swiping: the cover hovered, the explicit listen,
//                              the main player never covered, an expired preview read again
//   previewExpiry(url), previewFresh(url)  Deezer's preview addresses are signed for ~15 min (hdnea=exp=)
//   nudgeFrames()              the top card's one hint that it can be swiped (25 Nov.)
//   createRefill({ fetchMore }) the deck « almost endless » (26 Nov.): the next batch asked before the end, added to
//                              the deck; « Tu as tout vu » only once a batch brought nothing (deckPhase)
//   unseenCards(cards, isOut)  a batch without what he has already (liked, in his library, in the deck)

export const MAX_CARDS = 15;
/** A next batch (more=1): the cards still to come of the day's deck and the new ones (two batches of the server's). */
export const MAX_REFILL_CARDS = 60;
export const ACTIONS = ['keep', 'skip', 'see', 'peek', 'undo'];

const httpsOnly = (u) => (/^https:\/\//i.test(String(u || '')) ? String(u) : '');
const str = (v, max = 300) => (v == null ? '' : String(v).slice(0, max));

/** A music card of the contract, checked; null when it cannot be shown. */
export function cleanCard(c) {
    if (!c || typeof c !== 'object') return null;
    const id = str(c.id, 200);
    const title = str(c.title).trim();
    if (!id || !title) return null;
    const why = c.why && typeof c.why === 'object' ? { text: str(c.why.text, 200), kind: str(c.why.kind, 40) } : { text: '', kind: '' };
    const year = Number(c.year) || 0;
    return {
        id, kind: 'track', title,
        artist: str(c.artist).trim(), album: str(c.album).trim(), year: year > 1000 && year < 3000 ? year : 0,
        cover: httpsOnly(c.cover), deezerId: str(c.deezerId, 40).replace(/[^0-9]/g, ''), previewUrl: httpsOnly(c.previewUrl),
        isrc: str(c.isrc, 20), why,
        // The whole song's length in seconds (kaona-api since 30 Nov.; else read from Deezer by the view): 0 unknown.
        duration: songLength(c.duration),
    };
}

/** A whole song's length (s) worth a bar: more than the 30 s preview, at most two hours; else 0. */
export function songLength(d) {
    const n = Math.round(Number(d) || 0);
    return n > 30 && n <= 7200 ? n : 0;
}

/** « 3:07 », « 1:02:05 ». */
export function clockOf(s) {
    const n = Math.max(0, Math.floor(Number(s) || 0));
    const hh = Math.floor(n / 3600);
    const mm = Math.floor((n % 3600) / 60);
    const ss = String(n % 60).padStart(2, '0');
    return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

/**
 * The card's bar (Lucas, 30 Nov.: « la barre de lecture du son entier ») when the song's length is known: the bar is
 * the whole song, a point on it plays the whole song from there in the main player, on his sources (the preview is
 * Deezer's 30 s and nothing more: never the rest of the song from Deezer). Where Deezer takes its 30 s from is not
 * known, so the preview is never drawn as a part of the bar: its time is written apart (« Extrait 0:12 / 0:30 »).
 * Returns { full, length, left, right }: `full` false when the length is unknown (the preview's own bar, as before).
 */
export function barOf({ duration = 0, mine = false, t = 0, d = 30, seekP = null } = {}) {
    const length = songLength(duration);
    if (!length) return { full: false, length: 0, left: '', right: '' };
    const right = clockOf(length);
    if (seekP != null) return { full: true, length, left: clockOf(seekP * length), right };
    return { full: true, length, left: mine && t > 0 ? `${clockOf(t)} / ${clockOf(d)}` : '', right };
}

/**
 * The whole song started in the main player, then moved to `p` (0 to 1) of its length once it plays (the player
 * has no start position: as resume.js). Waits for `id` to be its track, playing, with a length, `stepMs` at a time,
 * `maxMs` in all; gives up (false) when another song took its place.
 * 1er déc. (Lucas : « j'arrive pas à lire les autres passages ») : la durée connue ne suffisait pas. Avant que le son
 * soit chargé, le lecteur donne déjà la durée du titre (celle de Deezer) et `loading: false` : le saut partait dans
 * le vide, puis le repli (fallback.js) relançait le titre depuis 0. On attend donc qu'il joue (`playing`, une
 * position), puis on vérifie que la position a pris, et on recommence (3 fois au plus) quand il est reparti du début.
 * `wait`: setTimeout (the tests: a fake clock). `alive()`: false once a later click replaced this one (it stops).
 * `same(state)`: whether the player is still on this song, when its id alone does not say so (a copy found elsewhere).
 */
export function seekWhenReady({ player, id, p, wait = (f, ms) => setTimeout(f, ms), stepMs = 200, maxMs = 30000, tries = 3, alive = () => true, same = null } = {}) {
    const at = Math.max(0, Math.min(0.995, Number(p) || 0));
    if (!player || !id) return Promise.resolve(at < 0.005);
    // From the start of a song started just now there is nothing to move; one already going has to go back.
    if (at < 0.005 && !same) return Promise.resolve(true);
    const onIt = (st) => (typeof same === 'function' ? same(st) : st.track === id);
    return new Promise((done) => {
        let spent = 0;
        let sent = 0;
        let checks = 0;
        const step = () => {
            // A later click took over (4 Dec.: several clicks left several of these moving the song for 30 s).
            if (!alive()) { done(false); return; }
            let st = null;
            try { st = player.state(); } catch { st = null; }
            if (st && st.track && !onIt(st)) { done(false); return; }
            const dur = st ? Number(st.duration) || 0 : 0;
            const playing = !!(st && st.track && onIt(st) && dur > 0 && !st.loading && st.playing !== false && Number(st.time) > 0);
            if (playing) {
                const target = at * dur;
                const pos = Number(st.time) || 0;
                // Already there: the move made at the click was taken.
                if (!sent && same && Math.abs(pos - target) < 3) { done(true); return; }
                // Sent and taken (a few seconds of slack: the song plays on meanwhile).
                if (sent && pos >= target - 3) { done(true); return; }
                // Not sent yet, or the song started again from its beginning (a new source): once more.
                if (!sent || (checks >= 3 && pos < target - 3)) {
                    if (sent >= tries) { done(false); return; }
                    try { player.seek(target); } catch { done(false); return; }
                    sent += 1;
                    checks = 0;
                } else checks += 1;
            }
            spent += stepMs;
            if (spent > maxMs) { done(sent > 0); return; }
            wait(step, stepMs);
        };
        wait(step, stepMs);
    });
}

/** The server's answer, checked: { date, total, remaining, cards }. */
export function cleanDeck(json, { max = MAX_CARDS } = {}) {
    const j = json && typeof json === 'object' ? json : {};
    const seen = new Set();
    const cards = [];
    for (const c of Array.isArray(j.cards) ? j.cards : []) {
        const k = cleanCard(c);
        if (!k || seen.has(k.id)) continue;
        seen.add(k.id);
        cards.push(k);
        if (cards.length >= max) break;
    }
    const total = Math.max(cards.length, Number(j.total) || 0);
    return { date: str(j.date, 20), total, remaining: cards.length, cards };
}

/** The song of a card, as radio-keep.js resolves it on his sources. */
export const songOfCard = (c) => (c ? { title: c.title, artist: c.artist || '', album: c.album || '', cover: c.cover || '' } : null);

/** « Artiste · Album · 2010 ». */
export const metaOf = (c) => (c ? [c.artist, c.album, c.year || ''].filter(Boolean).join(' · ') : '');

/** The gestures that move to the next card: kept (♥), skipped (✕). Up (see the release) and the + (a playlist) move nothing. */
const MOVES = ['keep', 'skip'];

/**
 * Where he is in the deck. `apply('keep'|'skip')` moves to the next card and returns the step ({ card, action,
 * index }); `undo()` takes the last one back and returns it (null when nothing to take back). A peek moves nothing.
 */
export function createDeck(cards = []) {
    const list = Array.isArray(cards) ? cards.slice() : [];
    let i = 0;
    const done = [];
    return {
        get index() { return i; },
        get size() { return list.length; },
        get remaining() { return Math.max(0, list.length - i); },
        get kept() { return done.filter((s) => s.action === 'keep').length; },
        get canUndo() { return done.length > 0; },
        current: () => list[i] || null,
        /** The card on top and the next two behind it, top first. */
        stack: (n = 3) => list.slice(i, i + n),
        apply(action) {
            if (!MOVES.includes(action)) return null;
            const card = list[i];
            if (!card) return null;
            const step = { card, action, index: i };
            done.push(step);
            i++;
            return step;
        },
        undo() {
            const step = done.pop();
            if (!step) return null;
            i = step.index;
            return step;
        },
        last: () => done[done.length - 1] || null,
        /** A next batch put at the end (a card already in the deck once only); how many came. */
        append(more = []) {
            const have = new Set(list.map((c) => c.id));
            let n = 0;
            for (const c of Array.isArray(more) ? more : []) {
                if (!c || !c.id || have.has(c.id)) continue;
                have.add(c.id);
                list.push(c);
                n++;
            }
            return n;
        },
        has: (id) => list.some((c) => c.id === id),
    };
}

/** The cards he has not got already: `isOut(card)` true (liked, in his library) leaves it out; once each. */
export function unseenCards(cards = [], isOut = () => false) {
    const seen = new Set();
    return (Array.isArray(cards) ? cards : []).filter((c) => {
        if (!c || !c.id || seen.has(c.id)) return false;
        seen.add(c.id);
        try { return !isOut(c); } catch { return true; }
    });
}

/** Cards left when the next batch is asked: early enough that he never waits on an empty deck. */
export const REFILL_AT = 3;
/** A batch that brought nothing: not asked again for this long (the server has nothing; an old kaona-api). */
export const REFILL_QUIET_MS = 10 * 60000;
/** A batch that failed (the network, the server's sources down): asked again after this, three times before the end. */
export const REFILL_RETRY_MS = 30000;
export const REFILL_TRIES = 3;

/**
 * The deck « almost endless » (Lucas, 26 Nov.: « pouvoir swiper un peu à l'infini »). `fetchMore(state)` gives the
 * server's next cards, or { cards, retry } (kaona-api's paquet with more=1; `retry`: its sources were down; an old
 * kaona-api gives the day's deck again, nothing new); `isOut(card)`: what he has already. `run(state)` (createDeck's)
 * adds them to the deck and resolves to how many came. `due(state)`: few cards left, nothing being asked, not dry,
 * not waiting to try again. An answer with nothing new makes it dry for `quietMs` (a missing route: for good): only
 * then is the deck done. A failure (the network, `retry`) is not « nothing left »: asked again after `retryMs`
 * (`retrying`, `retryIn()`), `tries` times in a row before it counts as dry.
 */
export function createRefill({ fetchMore, isOut = () => false, at = REFILL_AT, quietMs = REFILL_QUIET_MS, retryMs = REFILL_RETRY_MS, tries = REFILL_TRIES, now = () => Date.now() } = {}) {
    let loading = null;
    let dryUntil = 0;
    let retryAt = 0;
    let failures = 0;
    let gone = false;
    const dry = () => gone || now() < dryUntil;
    return {
        get loading() { return !!loading; },
        get dry() { return dry(); },
        /** A failed batch to be asked again (the deck says « D'autres titres arrivent… » meanwhile). */
        get retrying() { return !gone && !dry() && failures > 0; },
        retryIn: () => Math.max(0, retryAt - now()),
        due: (state) => !!state && typeof fetchMore === 'function' && !loading && !dry() && now() >= retryAt && state.remaining <= at,
        run(state) {
            if (loading) return loading;
            if (!this.due(state)) return Promise.resolve(0);
            loading = (async () => {
                let n = 0;
                let failed = false;
                try {
                    const got = await fetchMore(state);
                    const list = Array.isArray(got) ? got : (got && got.cards) || [];
                    n = state.append(unseenCards(list, isOut).filter((c) => !state.has(c.id)));
                    failed = !n && !!(got && got.retry);
                } catch (e) {
                    if (isMissingRoute(e)) gone = true;
                    else failed = true;
                }
                if (n) { failures = 0; retryAt = 0; return n; }
                if (failed && ++failures < tries) { retryAt = now() + retryMs; return 0; }
                failures = 0;
                retryAt = 0;
                dryUntil = now() + quietMs;
                return 0;
            })().finally(() => { loading = null; });
            return loading;
        },
    };
}

/** What the deck shows: 'cards', 'loading' (none left, the next batch coming) or 'done' (« Tu as tout vu »). */
export function deckPhase(state, refill = null) {
    if (state && state.remaining > 0) return 'cards';
    if (refill && (refill.loading || refill.retrying || refill.due(state))) return 'loading';
    return 'done';
}

/**
 * The thresholds of a drag (Lucas, 26 Nov.: one card on Home, « gauche, droite ou vers le haut »). Sideways: a third
 * of the width, or a quick throw once it has really moved (`throwMin`). Up: 90 px, or a quick flick past `upMin`.
 * `lock`: the move after which the intent is taken (sideways: |dx| > 10 and wider than tall; up a little sooner, so
 * WebKit's scroll has not begun when the card takes it). `face`: the move at which the word is fully shown.
 */
export const SWIPE = { share: 0.32, speed: 0.55, throwMin: 40, up: 90, upSpeed: 0.6, upMin: 50, lock: 10, upLock: 8, tap: 8, face: 90 };

/**
 * A press's intent, from its move so far: '' (not clear yet), 'x' (sideways: the card follows), 'up' (up and
 * clearly so: the card follows, the page does not scroll), 'scroll' (down or along the page: the page's own).
 */
export function lockOf({ dx = 0, dy = 0 } = {}) {
    const ax = Math.abs(Number(dx) || 0);
    const y = Number(dy) || 0;
    if (ax > SWIPE.lock && ax > Math.abs(y)) return 'x';
    if (-y > SWIPE.upLock && -y > ax * 1.2) return 'up';
    if (Math.abs(y) > SWIPE.lock && Math.abs(y) >= ax) return 'scroll';
    return '';
}

/**
 * What a drag let go means. dx, dy: the move in px (dy < 0 is up); vx, vy: px per ms; width: the card's.
 * Up wins when it is the larger move; a short move is no gesture (null: the card springs back).
 */
export function decide({ dx = 0, dy = 0, vx = 0, vy = 0, width = 300 } = {}) {
    const w = Math.max(1, Number(width) || 300);
    if (-dy > Math.abs(dx)) {
        if (-dy >= SWIPE.up || (vy < -SWIPE.upSpeed && -dy >= SWIPE.upMin)) return 'see';
        return null;
    }
    const thrown = Math.abs(dx) >= SWIPE.throwMin;
    if (dx > w * SWIPE.share || (thrown && dx > 0 && vx > SWIPE.speed)) return 'keep';
    if (dx < -w * SWIPE.share || (thrown && dx < 0 && vx < -SWIPE.speed)) return 'skip';
    return null;
}

/**
 * The speed of a drag let go (px per ms): from its last samples ([time, x, y], oldest first), and none when the
 * pointer held still before letting go (its last sample older than `maxAgeMs`): a card held then let go springs
 * back, it is not thrown by the speed it had before.
 */
export function throwSpeed(pts = [], now = 0, maxAgeMs = 80) {
    if (!Array.isArray(pts) || pts.length < 2) return { vx: 0, vy: 0 };
    const [t0, x0, y0] = pts[0];
    const [t1, x1, y1] = pts[pts.length - 1];
    if (now - t1 > maxAgeMs) return { vx: 0, vy: 0 };
    const ms = Math.max(1, t1 - t0);
    return { vx: (x1 - x0) / ms, vy: (y1 - y0) / ms };
}

/** Whether a press that ends here was a tap (no real move): a tap on the cover plays or pauses the preview. */
export const isTap = (dx, dy) => Math.hypot(Number(dx) || 0, Number(dy) || 0) < SWIPE.tap;

/** While dragged: each action word's opacity (0 to 1), how far the card is (`p`: the card behind rises); `armed`. */
export function faceOf(dx = 0, dy = 0, width = 300) {
    const up = -dy > Math.abs(dx);
    const p = Math.min(1, Math.max(Math.abs(dx), -dy, 0) / SWIPE.face);
    const armed = decide({ dx, dy, width }) || '';
    return {
        p: Math.round(p * 1000) / 1000,
        keep: !up && dx > 0 ? p : 0,
        skip: !up && dx < 0 ? p : 0,
        see: up ? p : 0,
        armed,
    };
}

/** The card under the finger: moved, turned a little (never in 3D: the cover stays sharp). */
export function dragTransform(dx = 0, dy = 0, width = 300) {
    const w = Math.max(1, Number(width) || 300);
    const r = (n) => Math.round(n * 100) / 100 + 0;
    return `translate3d(${r(dx)}px, ${r(dy)}px, 0) rotate(${r(dx / w * 9)}deg)`;
}

/** Where a card flies once kept (right) or skipped (left): a card sent to its release page (up) stays. */
export const throwTransform = (action) => {
    const d = action === 'keep' ? 1 : -1;
    return `translate3d(${d * 135}%, 0, 0) rotate(${d * 16}deg)`;
};

/** The keys of the card (focused, or the pointer over the section). */
export function keyAction(key) {
    switch (key) {
        case 'ArrowRight': return 'keep';
        case 'ArrowLeft': return 'skip';
        case 'ArrowUp': return 'see';
        case ' ': case 'Spacebar': return 'play';
        case 'Backspace': return 'undo';
        default: return null;
    }
}

/** What kaona-api is told of a gesture: it knows keep, skip, peek and undo; the release page opened is a peek. */
export const serverAction = (action) => (action === 'see' ? 'peek' : action);

/**
 * Where the song's release is in Kaolu Player (Lucas, 29 Nov.: up no longer puts the song in the queue, it offers the
 * release's page): Deezer's album `albumId` when known (views.js viewRelease, #/release/dz:<id>), else a search of the
 * artist and the album (or the title), as a card received does (share-card.js cardTarget).
 */
export function releaseRoute(card, albumId = '') {
    const id = String(albumId || (card && card.albumId) || '').replace(/[^0-9]/g, '');
    if (id) return '/release/dz:' + id;
    if (!card) return '';
    const q = [card.artist, card.album || card.title].filter(Boolean).join(' ').trim();
    return q ? '/search?q=' + encodeURIComponent(q) : '';
}

/**
 * The card's cover big and sharp (« grande et nette »): Deezer's sized addresses (…/250x250-000000-80-0-0.jpg) asked
 * at `px`; any other address as it is.
 */
export function bigCover(url, px = 600) {
    const u = String(url || '');
    if (!/^https:\/\/[^/]*dzcdn\.net\//i.test(u)) return u;
    return u.replace(/\/(\d{2,4})x(\d{2,4})-/, (m, a, b) => (a === b && Number(a) < px ? `/${px}x${px}-` : m));
}

/** The day of a deck in his own time zone (« 2026-11-24 »): a new deck the next day. */
export function dayKey(now = Date.now()) {
    const d = new Date(now);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * The deck kept in memory for the day (Home rerenders often): `get(mode)` gives { state, deck } when this day's is
 * held; a 404 is remembered (`missing`) so the route is not asked again until the app restarts.
 */
export function createDeckCache({ now = () => Date.now() } = {}) {
    const held = new Map(); // mode -> { day, deck, state }
    let missing = false;
    return {
        get missing() { return missing; },
        markMissing() { missing = true; },
        get(mode) { const e = held.get(mode); return e && e.day === dayKey(now()) ? e : null; },
        put(mode, deck) { const e = { day: dayKey(now()), deck, state: createDeck(deck.cards) }; held.set(mode, e); return e; },
        drop(mode) { held.delete(mode); },
    };
}

/** Whether an error is « this kaona-api has no such route » (or the demo, which answers the same). */
export const isMissingRoute = (e) => !!(e && (e.status === 404 || e.status === 501));

/**
 * When a Deezer preview address stops working, in ms (0: not said). Deezer signs them for about 15 minutes
 * (« …mp3?hdnea=exp=1795612164~acl=…~hmac=… »), then answers 403; the deck is kept all day (createDeckCache), so a
 * card's address is read again before it is played (createListening's `refresh`).
 */
export function previewExpiry(url) {
    const m = /[?&~=]exp=(\d{9,11})/.exec(String(url || ''));
    return m ? Number(m[1]) * 1000 : 0;
}
/** A preview address that still works for at least `marginMs` (an address that says no expiry: yes). */
export function previewFresh(url, now = Date.now(), marginMs = 45000) {
    if (!/^https:\/\//i.test(String(url || ''))) return false;
    const exp = previewExpiry(url);
    return !exp || exp - now > marginMs;
}

/**
 * The top card's hint that it can be swiped (Lucas, 25 Nov.): once, a few px and degrees left then right, back
 * still. Keyframes for Element.animate (swipe-view.js plays them once a session, never with reduced motion).
 */
export function nudgeFrames(px = 14, deg = 1.6) {
    const f = (x, o) => ({ transform: `translate3d(${x}px, 0, 0) rotateZ(${Math.round(x / px * deg * 100) / 100}deg)`, offset: o });
    return [f(0, 0), f(-px, 0.22), f(px * 0.75, 0.55), f(-px * 0.2, 0.8), f(0, 1)];
}

/**
 * One operation after another (a keep resolving its song, then an undo of it): `run(fn)` queues fn and returns
 * its promise; an error does not stop the ones after.
 */
export function createSerial() {
    let tail = Promise.resolve();
    return {
        run(fn) {
            const p = tail.then(() => fn());
            tail = p.catch(() => {});
            return p;
        },
        idle: () => tail,
    };
}

/** Whether a play() refused is the browser's autoplay rule (not the address). */
export const isRefusal = (e) => !!e && (e.name === 'NotAllowedError' || /NotAllowed/.test(String(e.message || '')));

/**
 * The card's 30 s preview. `Audio`: the class to play with (window.Audio in the app; a silent fake in
 * the tests). `onTick({ playing, t, d, p, failed, blocked })` at each change. play() must be called from the click
 * itself (iOS). stop() rewinds and lets go of the element. `muted`: the tests' (never a sound).
 * `failed`: the address did not play (none, expired, unreadable); `blocked`: the browser refused to start sound
 * without his gesture (NotAllowedError, a hover before any click): a click will.
 */
export function createPreview({ Audio: AudioClass = null, onTick = () => {}, maxS = 30, muted = false } = {}) {
    let el = null;
    let url = '';
    let failed = false;
    let blocked = false;
    const state = () => {
        const t = el ? Number(el.currentTime) || 0 : 0;
        const dRaw = el ? Number(el.duration) : NaN;
        const d = Number.isFinite(dRaw) && dRaw > 0 ? Math.min(dRaw, maxS) : maxS;
        return { playing: !!(el && !el.paused && !el.ended), t, d, p: Math.max(0, Math.min(1, t / d)), failed, blocked };
    };
    const tell = () => { try { onTick(state()); } catch { /* the view is gone */ } };
    const make = () => {
        if (el || !AudioClass || !url) return el;
        const a = new AudioClass();
        el = a;
        try { a.preload = 'auto'; if (muted) a.muted = true; } catch { /* a fake */ }
        // An element let go (stop) may still speak: not heard any more.
        for (const ev of ['play', 'pause', 'timeupdate', 'ended', 'loadedmetadata']) a.addEventListener(ev, () => { if (a === el) tell(); });
        a.addEventListener('error', () => { if (a !== el) return; failed = true; blocked = false; tell(); });
        a.src = url;
        return a;
    };
    return {
        load(u) { this.stop(); url = /^https:\/\//i.test(String(u || '')) ? String(u) : ''; failed = false; blocked = false; tell(); return !!url; },
        get url() { return url; },
        play() {
            if (!make()) { failed = !url || !AudioClass; tell(); return Promise.resolve(false); }
            failed = false;
            blocked = false;
            const a = el;
            const refused = (e) => {
                if (a !== el) return false;
                // The autoplay rule: the address is fine, his click is wanted. Anything else: the address.
                if (isRefusal(e)) blocked = true; else failed = true;
                tell();
                return false;
            };
            let r;
            try { r = a.play(); } catch (e) { return Promise.resolve(refused(e)); }
            return Promise.resolve(r).then(() => true, refused);
        },
        pause() { if (el) { try { el.pause(); } catch { /* gone */ } } tell(); },
        /** The bar dragged (Lucas, 26 Nov.: « naviguer dans l'extrait »): `p` from 0 to 1 of the preview's length. */
        seek(p) {
            if (!el) return false;
            const st = state();
            const at = Math.max(0, Math.min(1, Number(p) || 0)) * st.d;
            try { el.currentTime = Math.min(at, Math.max(0, st.d - 0.05)); } catch { return false; }
            tell();
            return true;
        },
        toggle() { return state().playing ? (this.pause(), Promise.resolve(false)) : this.play(); },
        stop() {
            if (el) {
                const a = el;
                el = null;
                try { a.pause(); } catch { /* gone */ }
                try { if (a.removeAttribute) a.removeAttribute('src'); else a.src = ''; if (a.load) a.load(); } catch { /* gone */ }
            }
            tell();
        },
        state,
    };
}

/**
 * Listening while swiping (Lucas, 25 Nov.), the rules without the DOM. One preview (createPreview's) for the deck:
 *   hover(card)    the pointer on the top card's cover: its preview, unless the main player plays (never over it)
 *                  or listening is already on;
 *   unhover()      the pointer left: silence (listening on keeps playing);
 *   toggle(card)   his explicit gesture (a click on the cover, the listen pill): listening on, this card now and
 *                  each next one as he swipes, the main player paused for it (and only then); again: off;
 *   next(card)     the top card changed (a gesture, an undo): listening on, its preview; else silence;
 *   hold()         the peek window takes the sound (its own preview): this one stops, listening stays on;
 *   off()          the page left, the window hidden, listening turned off: silence, and the main player
 *                  played again if this paused it;
 *   mainState(on)  the main player's state (player.on): started by him (off → on, not this resuming it),
 *                  the preview gives way and listening goes off, nothing resumed;
 *   freshen(card)  the card's address read again ahead (the card on top), so his click plays at once.
 * `main`: { playing(), pause(), play() }, the app's player (tests: a fake).
 * `refresh(card)`: the card's preview address read again (Deezer's /track/<id>; '' when it cannot be), written on
 * the card. The deck is kept all day and Deezer signs its addresses for ~15 min (25 Nov.: Lucas heard nothing, every
 * address of the morning's deck answered 403): an address past its time is read again before it plays, one that
 * fails is read again once and played again.
 * `status`: '' | 'loading' (the address being read) | 'blocked' (the browser wants his click: a hover before any)
 * | 'none' (no preview for this card): what the deck says instead of a silent failure.
 */
export function createListening({ preview, main = null, refresh = null, now = () => Date.now() } = {}) {
    let auto = false;
    let hovering = false;
    let cardId = '';
    let pausedMain = false;
    let resuming = false;
    let status = '';
    let seq = 0; // each start and each silence: a start left behind by them never plays
    const mainOn = () => { try { return !!(main && main.playing()); } catch { return false; } };
    let mainWas = mainOn();
    const playing = () => !!(preview && preview.state().playing);
    const pending = new Map(); // card id -> the address being read
    function reread(card) {
        if (!refresh || !card) return Promise.resolve('');
        if (pending.has(card.id)) return pending.get(card.id);
        const p = Promise.resolve().then(() => refresh(card)).then((u) => {
            const url = /^https:\/\//i.test(String(u || '')) ? String(u) : '';
            if (url) card.previewUrl = url;
            return url;
        }, () => '').finally(() => pending.delete(card.id));
        pending.set(card.id, p);
        return p;
    }

    function begin(card, mine) {
        if (mine !== seq) return Promise.resolve(false);
        if (!preview.load(card.previewUrl)) { status = 'none'; return Promise.resolve(false); }
        if (mainOn()) {
            try { main.pause(); pausedMain = true; mainWas = false; } catch { /* no player */ }
        }
        return preview.play();
    }
    function start(card) {
        if (!preview) return Promise.resolve(false);
        if (card && cardId === card.id && playing()) return Promise.resolve(true);
        const mine = ++seq;
        cardId = card ? card.id : '';
        status = '';
        if (!card) { preview.stop(); return Promise.resolve(false); }
        const settle = (ok) => {
            if (mine !== seq) return false;
            const st = preview.state();
            status = ok ? '' : st.blocked ? 'blocked' : 'none';
            return ok;
        };
        // A fresh address plays within his click (no wait before play(): iOS, and the autoplay rule).
        if (previewFresh(card.previewUrl, now())) {
            return begin(card, mine).then((ok) => {
                if (ok || mine !== seq || !refresh || preview.state().blocked) return settle(ok);
                // Refused by Deezer all the same (an old address without its time, a clock off): read again once.
                status = 'loading';
                const was = card.previewUrl;
                return reread(card).then((u) => (u && u !== was ? begin(card, mine).then(settle) : settle(false)));
            });
        }
        if (!refresh) { preview.stop(); return Promise.resolve(settle(false)); }
        preview.stop();
        status = 'loading';
        return reread(card).then((u) => (u ? begin(card, mine).then(settle) : settle(false)));
    }
    function silence() { seq++; if (preview) preview.stop(); cardId = ''; status = ''; }
    function resume() {
        if (!pausedMain) return;
        pausedMain = false;
        if (mainOn()) return;
        resuming = true;
        try { main.play(); } catch { /* gone */ } finally { resuming = false; }
    }
    return {
        get auto() { return auto; },
        get hovering() { return hovering; },
        get cardId() { return cardId; },
        get pausedMain() { return pausedMain; },
        get status() { return status; },
        playing,
        hover(card) {
            hovering = true;
            if (auto || mainOn()) return Promise.resolve(false);
            return start(card);
        },
        unhover() {
            hovering = false;
            if (!auto) silence();
        },
        toggle(card) {
            if (auto) { this.off(); return Promise.resolve(false); }
            auto = true;
            return start(card);
        },
        next(card) {
            hovering = false;
            if (auto) return start(card);
            silence();
            return Promise.resolve(false);
        },
        hold() { silence(); },
        /**
         * The whole song goes to the main player (30 Nov.): the preview stops, listening is off, and the main player
         * is not given back what it played before (it is about to play this song).
         */
        handOver() {
            auto = false;
            hovering = false;
            pausedMain = false;
            silence();
        },
        /**
         * The card's ▶ (Lucas, 26 Nov.): this card's preview, now, one at a time (another card's
         * stops). Paused on this card: it goes on where it was. The main player paused for it, as toggle().
         */
        play(card) {
            hovering = false;
            if (!card) { silence(); return Promise.resolve(false); }
            const st = preview ? preview.state() : null;
            if (st && cardId === card.id && !st.playing && preview.url && !st.failed && st.t > 0 && st.t < st.d - 0.1) {
                const mine = ++seq;
                status = '';
                if (mainOn()) { try { main.pause(); pausedMain = true; mainWas = false; } catch { /* no player */ } }
                return preview.play().then((ok) => { if (mine === seq) status = ok ? '' : preview.state().blocked ? 'blocked' : 'none'; return ok; });
            }
            return start(card);
        },
        /** Paused where it is (the card kept: play() goes on); the main player stays paused, off() gives it back. */
        pause() { seq++; if (preview) preview.pause(); status = ''; },
        /** Play this card or, playing it already, pause it. */
        flip(card) { return card && cardId === card.id && playing() ? (this.pause(), Promise.resolve(false)) : this.play(card); },
        /** The bar dragged: the card playing (or paused) moved to `p` (0 to 1). */
        seek(p) { return !!(preview && typeof preview.seek === 'function' && preview.seek(p)); },
        progress: () => (preview ? preview.state() : { playing: false, t: 0, d: 30, p: 0 }),
        off() {
            auto = false;
            hovering = false;
            silence();
            resume();
        },
        mainState(on) {
            const was = mainWas;
            mainWas = !!on;
            if (!on || was || resuming) return;
            if (!auto && !cardId) return;
            pausedMain = false;
            auto = false;
            hovering = false;
            silence();
        },
        freshen(card) {
            if (!card || !card.deezerId || previewFresh(card.previewUrl, now(), 120000)) return Promise.resolve(card ? card.previewUrl : '');
            return reread(card);
        },
        reread,
    };
}

/**
 * A keep likes the song (Lucas, 25 Nov.: « Titres likés », by library.toggleLike as every ♥). Returns the id it
 * liked, '' when it was liked already (or cannot be): undo unlikes only what a keep liked (`unlikeKept`).
 */
export function likeKept(library, id) {
    if (!id || !library || typeof library.isLiked !== 'function' || typeof library.toggleLike !== 'function') return '';
    if (library.isLiked(id)) return '';
    return library.toggleLike(id) ? id : '';
}
/**
 * The narrowest Home page (its own width, px) where the card stands beside the carousel. 3 Dec. (Lucas: « Swipes
 * n'apparaît plus sur la même ligne que le carrousel ») : the gate was the window's 1320 px, and Kaolu Player opens
 * at 1280 (tauri.conf.json); it also ignored the playlists' bar and the friends' panel, which take the page's room.
 * Now the page itself: 900 px leaves the carousel about 370 px beside a 220 px card and 260 px of shortcuts
 * (swipe.css), so 1280 px fits, the playlists' bar pinned too; both side panels out at 1400 px do not.
 */
export const SIDE_MIN_PAGE_WIDTH = 900;
export const SIDE_MIN_SHEET_WIDTH = 640;

/**
 * The card beside the carousel (Home, wide computer, 29 Nov. 2026, Lucas: « intégrer la case Swipe du jour juste à
 * droite du carrousel »): only in the top-bar layout (« a »), on a page wide enough for three columns, with the
 * carousel and the shortcut tiles on it. Anywhere else the card keeps its own full-width section.
 */
export function sideMode({ deskLayout, pageWidth, hasHero, hasTiles, sheet = false } = {}) {
    // On the sheet (sheet.css) the row is the carousel and the card alone: a narrower page holds them.
    if (sheet) return deskLayout === 'a' && Number(pageWidth) >= SIDE_MIN_SHEET_WIDTH && !!hasHero;
    return deskLayout === 'a' && Number(pageWidth) >= SIDE_MIN_PAGE_WIDTH && !!hasHero && !!hasTiles;
}

/** Undo of a keep: the like it gave taken back (true), nothing when it gave none or it was unliked since. */
export function unlikeKept(library, likedId) {
    if (!likedId || !library || typeof library.isLiked !== 'function' || !library.isLiked(likedId)) return false;
    library.toggleLike(likedId);
    return true;
}
