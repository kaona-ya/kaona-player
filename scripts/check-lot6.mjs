// Lot 6 « Soirée film à deux » (23 Nov.), Kaona Music's part: the film night's invitation read from a message, the
// film session's view (kind, film, time, who is ready, who has the film), how its invitation shows as time goes by,
// the reminder 10 min before (once) and the pill's window, the client's routes. Pure: no DOM, nothing audible. Run by
// scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createKaonaClient } from '../src/kaona-client/index.js';
import {
    parseInvite, duoView, duoList, otherOf, filmOf, posterUrl, filmRoute, inFilmWindow, filmLook, untilParts, filmReminders, pruneTold,
    FILM_SOON_MS, FILM_LATE_MS, FILM_REMIND_LATE_MS,
} from '../src/app/duo-core.js';
import social from '../src/app/strings/social.js';

const MIN = 60000;
const T = Date.UTC(2026, 10, 29, 20, 0); // samedi 29 novembre, 21:00 à Paris
const CHIHIRO = { tmdbId: 129, title: 'Le Voyage de Chihiro', year: 2001, posterPath: '/39wmItIWsg5sZMyRUHLkWBcuVCM.jpg' };
const film = (o = {}) => duoView({ id: 'f1', kind: 'film', state: 'scheduled', me: 'a', members: [{ handle: 'lucas', name: 'Lucas' }, { handle: 'bruno', name: 'Bruno', ready: false, hasFilm: null }], film: { ...CHIHIRO }, startAt: T, playback: null, version: 3, now: T - 60 * MIN, ...o });

export async function lot6Tests(test) {
    await test('lot 6: the client sends a film night (film and time only when given) and his state in Kaona Video', async () => {
        const calls = [];
        const fetchImpl = async (url, init = {}) => {
            calls.push([init.method || 'GET', String(url).replace('http://api.test', ''), init.body === undefined ? undefined : JSON.parse(init.body)]);
            return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        };
        const store = new Map([['kaona:session', { token: 'tok', user: { id: 'u', handle: 'me' } }]]);
        const db = { settings: { get: async (k) => store.get(k) ?? null, set: async (k, v) => { store.set(k, v); } } };
        const k = createKaonaClient({ db, baseUrl: 'http://api.test', fetchImpl });
        await k.load();
        await k.duoStart('@bruno');
        await k.duoStart('@bruno', { film: CHIHIRO, startAt: T });
        await k.duoReady('f1', { ready: true, hasFilm: true });
        await k.duoReady('f1', { ready: false, hasFilm: false });
        assert.deepEqual(calls.map((c) => c[0] + ' ' + c[1]), ['POST /v1/duo', 'POST /v1/duo', 'PUT /v1/duo/f1/ready', 'PUT /v1/duo/f1/ready']);
        assert.deepEqual(calls[0][2], { with: 'bruno' }, 'listening together: unchanged');
        assert.deepEqual(calls[1][2], { with: 'bruno', film: CHIHIRO, startAt: T });
        assert.deepEqual(calls[2][2], { ready: true, hasFilm: true });
        assert.deepEqual(calls[3][2], { ready: false, hasFilm: false });
        const mock = createKaonaClient({ db: { settings: { get: async () => null, set: async () => {} } } });
        await assert.rejects(() => mock.duoReady('f1', { ready: true }), /Compte Kaolu/);
    });

    await test('lot 6: a film night\'s invitation read from a message; the others unchanged', () => {
        assert.deepEqual(parseInvite({ kind: 'movieNight', session: 'f1', tmdbId: 129, title: 'Le Voyage de Chihiro', startAt: T }), { kind: 'movieNight', session: 'f1', tmdbId: 129, title: 'Le Voyage de Chihiro', startAt: T });
        assert.equal(parseInvite({ kind: 'movieNight', session: 'f1', tmdbId: 'abc' }), null, 'no film: no invitation');
        assert.equal(parseInvite({ kind: 'movieNight', session: '../x', tmdbId: 129 }), null);
        assert.equal(parseInvite({ kind: 'movieNight', session: 'f1', tmdbId: '129' }).tmdbId, 129);
        assert.equal(parseInvite({ kind: 'movieNight', session: 'f1', tmdbId: 129 }).startAt, 0, 'no time said: 0');
        assert.deepEqual(parseInvite({ kind: 'listen', session: 'd1' }), { kind: 'listen', session: 'd1' }, 'never a listening invitation');
    });

    await test('lot 6: a film session\'s view: kind, film cleaned, time, ready and hasFilm (null: not said); a music one unchanged', () => {
        const v = film();
        assert.equal(v.kind, 'film');
        assert.equal(v.state, 'scheduled', 'scheduled kept (not taken for ended)');
        assert.deepEqual(v.film, CHIHIRO);
        assert.equal(v.startAt, T);
        assert.equal(v.playback, null, 'no song: the music engine has nothing to follow');
        assert.deepEqual(otherOf(v), { handle: 'bruno', name: 'Bruno', avatar: '', ready: false }, 'hasFilm null: not said yet');
        assert.equal(film({ members: [{ handle: 'lucas' }, { handle: 'bruno', hasFilm: false }] }).members[1].hasFilm, false);
        assert.equal(duoView({ id: 'f2', kind: 'film', state: 'live', playback: { positionMs: 0, playing: true, at: T, by: 'server', version: 4 } }).playback, null);
        assert.deepEqual(filmOf({ tmdbId: -3, title: 'X', year: 'abc', posterPath: 'https://evil.example/x.jpg' }), { tmdbId: 0, title: 'X', year: 0, posterPath: '' });
        const music = duoView({ id: 'd1', kind: 'music', state: 'live', members: [{ handle: 'a' }], film: null, startAt: null });
        assert.equal(music.kind, 'music');
        assert.equal('film' in music, false);
        assert.equal(duoView({ id: 'd1', state: 'live' }).kind, 'music', 'an older server: music');
        assert.deepEqual(duoList({ sessions: [{ id: 'f1', kind: 'film', state: 'invited', film: CHIHIRO, startAt: T }, { id: 'd1', state: 'live' }] }).map((s) => s.kind), ['film', 'music']);
    });

    await test('lot 6: poster, route to Kaona Video, the window to join', () => {
        assert.equal(posterUrl(CHIHIRO.posterPath), 'https://image.tmdb.org/t/p/w154/39wmItIWsg5sZMyRUHLkWBcuVCM.jpg');
        assert.equal(posterUrl(''), '');
        assert.equal(posterUrl('/../x.jpg'), '');
        assert.equal(filmRoute(129, 'f1'), '#/film/129?duo=f1');
        assert.equal(filmRoute(0, 'f1'), '');
        assert.equal(filmRoute(129, 'a b'), '');
        assert.equal(inFilmWindow(T, T - FILM_SOON_MS - 1), false);
        assert.equal(inFilmWindow(T, T - FILM_SOON_MS), true);
        assert.equal(inFilmWindow(T, T + FILM_LATE_MS), true);
        assert.equal(inFilmWindow(T, T + FILM_LATE_MS + 1), false);
        assert.equal(inFilmWindow(0, T), false);
    });

    await test('lot 6: how the invitation shows: answer, waiting, planned, join from 10 min before, declined, ended', () => {
        const inv = parseInvite({ kind: 'movieNight', session: 'f1', tmdbId: 129, title: 'Le Voyage de Chihiro', startAt: T });
        const at = (state, now, mine = false, o = {}) => filmLook(inv, { mine, sessions: [film({ state, ...o })], now });
        assert.equal(at('invited', T - 600 * MIN), 'answer');
        assert.equal(at('invited', T - 600 * MIN, true), 'waiting');
        assert.equal(at('scheduled', T - 11 * MIN), 'scheduled');
        assert.equal(at('scheduled', T - 10 * MIN), 'join', '« Rejoindre » from 10 min before');
        assert.equal(at('scheduled', T + 60 * MIN, true), 'join', 'late: still joinable');
        assert.equal(at('scheduled', T + FILM_LATE_MS + 1), 'ended', 'never live, 3 h after: over');
        assert.equal(at('live', T + FILM_LATE_MS + 60 * MIN), 'join', 'a film going on: joinable');
        assert.equal(at('declined', T - 600 * MIN, true), 'declined');
        assert.equal(at('ended', T), 'ended');
        assert.equal(filmLook(inv, { sessions: [], now: T }), 'ended', 'gone from the server');
        assert.equal(filmLook(inv, { sessions: [film({ state: 'scheduled', startAt: 0 })], now: T + 9 * MIN }), 'join', 'the invitation\'s time when the view has none');
    });

    await test('lot 6: the countdown, rounded up to the minute', () => {
        assert.deepEqual(untilParts(T, T - (2 * 1440 + 3 * 60 + 20) * MIN), { d: 2, h: 3, m: 20 });
        assert.deepEqual(untilParts(T, T - 59 * MIN - 30000), { d: 0, h: 1, m: 0 });
        assert.deepEqual(untilParts(T, T - 1), { d: 0, h: 0, m: 1 });
        assert.deepEqual(untilParts(T, T + 5 * MIN), { d: 0, h: 0, m: 0 });
    });

    await test('lot 6: the reminder 10 min before (once, even opened late), the pill from then until 3 h after', () => {
        const s = film();
        const music = duoView({ id: 'd1', kind: 'music', state: 'live', members: [{ handle: 'a' }], startAt: T });
        const at = (now, o = {}, list = [s, music]) => filmReminders(list, now, o);
        assert.deepEqual(at(T - 11 * MIN), { remind: [], pill: null }, 'too early');
        let r = at(T - FILM_SOON_MS);
        assert.deepEqual(r.remind.map((x) => x.id), ['f1']);
        assert.equal(r.pill.id, 'f1');
        r = at(T - 5 * MIN, { told: ['f1'] });
        assert.deepEqual(r.remind, [], 'told once');
        assert.equal(r.pill.id, 'f1');
        assert.deepEqual(at(T + FILM_REMIND_LATE_MS).remind.map((x) => x.id), ['f1'], 'opened 30 min late: still told');
        r = at(T + FILM_REMIND_LATE_MS + 1);
        assert.deepEqual(r.remind, [], 'later: not told any more');
        assert.equal(r.pill.id, 'f1', 'the pill still');
        assert.deepEqual(at(T + FILM_LATE_MS + 1), { remind: [], pill: null });
        assert.equal(at(T, { hidden: ['f1'] }).pill, null, 'closed: hidden');
        r = at(T + MIN, {}, [film({ state: 'live' })]);
        assert.deepEqual(r.remind, [], 'live: no reminder');
        assert.equal(r.pill.id, 'f1', 'live: the pill to join it');
        assert.equal(at(T, {}, [film({ state: 'invited' })]).pill, null, 'not accepted: nothing');
        assert.equal(at(T, {}, [music]).pill, null, 'a music session: never');
        const later = film({ id: 'f2', startAt: T + 5 * MIN });
        assert.equal(at(T, {}, [later, s]).pill.id, 'f1', 'the soonest first');
    });

    await test('lot 6: the told reminders kept a day after their time', () => {
        assert.deepEqual(pruneTold({ f1: T, f2: T - 25 * 60 * MIN, '../x': T }, T), { f1: T });
        assert.deepEqual(pruneTold(null, T), {});
    });

    await test('lot 6: duo-ui.js says only texts of strings/social.js, draws the film night and never starts the music engine on it', () => {
        const src = fs.readFileSync(new URL('../src/app/duo-ui.js', import.meta.url), 'utf8');
        const keys = [...src.matchAll(/\bt\('((?:film|duo)\.[A-Za-z]+)'/g)].map((m) => m[1]);
        assert.ok(keys.filter((k) => k.startsWith('film.')).length >= 15);
        for (const k of keys) assert.ok(social[k], 'missing text: ' + k);
        assert.match(src, /inv\.kind === 'movieNight'\) return filmBubble/);
        assert.match(src, /s\.kind === 'film'\)\) throw/);
        assert.match(src, /openIn\('video', route\)/);
        assert.doesNotMatch(src, /\?\s*[^:;]+:\s*null\s*\)/, 'never `cond ? x : null` handed to the DOM');
        const app = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
        assert.match(app, /setupDuo\(\{[^}]*notify: platform\.notify \}\)/, 'the system\'s notification handed over');
    });
}
