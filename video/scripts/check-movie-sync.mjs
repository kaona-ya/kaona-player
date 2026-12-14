// « Soirée film à deux » (lot 6) : le cœur sans écran (src/app/movie-sync-core.js) et le moteur
// (src/app/movie-sync.js) conduit avec un faux lecteur, une fausse horloge et un faux serveur.

import assert from 'node:assert/strict';
import {
    filmView, cleanFilm, otherOf, firstName, filmSessions, serverNowOf, sharedPosition, decideFilm, localFilmChange, driftOf,
    playbackEvent, presenceEvent, joinPlan, partnerLine, overlayText, parseTime, startAtFrom, startAtProblem, whenLabel,
    countdownLabel, pickablePeople, parseFilmPart, JOIN_EARLY_MS,
} from '../src/app/movie-sync-core.js';
import { createMovieSync } from '../src/app/movie-sync.js';

const T0 = 1_800_000_000_000;
const flush = () => new Promise((r) => setImmediate(r));
const member = (handle, name, extra = {}) => ({ handle, name, avatar: '', ...extra });
const raw = (extra = {}) => ({
    id: 'duo_1', kind: 'film', state: 'scheduled', me: 'a',
    members: [member('alice', 'Alice Martin', { ready: false, hasFilm: null }), member('marc', 'Marc Durand', { ready: false, hasFilm: null })],
    film: { tmdbId: 129, title: 'Le Phare Bleu', year: 2001, posterPath: '/phare.jpg' },
    startAt: T0 + 3600_000, playback: null, version: 3, createdAt: T0 - 1000, now: T0, ...extra,
});

export function movieSyncCoreTests() {
    // La vue : un film, ses membres prêts ou non, une lecture sans morceau.
    const v = filmView(raw({ playback: { positionMs: 0, playing: true, at: T0 + 4000, by: 'server', seq: 0, version: 5 } }));
    assert.equal(v.kind, 'film');
    assert.equal(v.state, 'scheduled');
    assert.equal(v.film.title, 'Le Phare Bleu');
    assert.deepEqual(v.playback, { positionMs: 0, playing: true, at: T0 + 4000, by: 'server', seq: 0, version: 5 });
    assert.equal(v.members[1].hasFilm, null);
    assert.equal(filmView({ session: raw() }).id, 'duo_1');
    assert.equal(filmView({ id: 'x y' }), null);
    assert.equal(filmView(raw({ state: 'bizarre' })).state, 'ended');
    assert.equal(filmView(raw({ kind: undefined })).kind, 'music');
    assert.equal(cleanFilm({ tmdbId: 1, title: 'A', posterPath: 'https://evil/x.jpg' }).posterPath, '');
    assert.equal(cleanFilm({ tmdbId: 0, title: 'A' }), null);
    assert.equal(firstName(otherOf(v)), 'Marc');
    assert.equal(firstName(otherOf(filmView(raw({ me: 'b' })))), 'Alice');
    assert.equal(filmSessions({ sessions: [raw(), raw({ id: 'm1', kind: 'music' })] }).length, 1);

    // L'horloge du serveur et la position partagée.
    assert.equal(serverNowOf({ serverNow: T0, at: 500 }, 1500), T0 + 1000);
    const playing = { positionMs: 60_000, playing: true, at: T0, by: 'marc', version: 9 };
    assert.equal(sharedPosition(playing, T0 + 5000), 65_000);
    assert.equal(sharedPosition({ ...playing, at: T0 + 4000 }, T0), 60_000, 'un départ à venir ne recule pas');
    assert.equal(sharedPosition({ ...playing, playing: false }, T0 + 5000), 60_000);

    // Le départ commun : attendre jusqu'à `at`, appliqué par les deux (by 'server').
    const start = { positionMs: 0, playing: true, at: T0 + 4000, by: 'server', version: 5 };
    assert.deepEqual(decideFilm({ playback: start, local: { playing: false, positionMs: 0 }, me: 'alice', serverNow: T0 }), { act: 'wait', delayMs: 4000, positionMs: 0 });
    assert.deepEqual(decideFilm({ playback: start, local: { playing: false, positionMs: 0 }, me: 'marc', serverNow: T0 + 1000 }), { act: 'wait', delayMs: 3000, positionMs: 0 });
    // Arrivé après le départ : lecture et recalage.
    assert.deepEqual(decideFilm({ playback: start, local: { playing: false, positionMs: 0 }, me: 'alice', serverNow: T0 + 64_000 }), { act: 'sync', play: true, seekMs: 60_000 });
    // Jamais son propre mot, jamais une vieille version.
    assert.equal(decideFilm({ playback: { ...playing, by: 'alice' }, local: null, me: 'Alice', serverNow: T0 }).why, 'echo');
    assert.equal(decideFilm({ playback: playing, local: null, me: 'alice', lastVersion: 9, serverNow: T0 }).why, 'old');
    // Une pause suivie ; un écart de 2 s toléré, de 4 s recalé.
    assert.deepEqual(decideFilm({ playback: { ...playing, playing: false }, local: { playing: true, positionMs: 61_000 }, me: 'alice', serverNow: T0 + 1000 }), { act: 'sync', pause: true });
    assert.equal(decideFilm({ playback: playing, local: { playing: true, positionMs: 63_000 }, me: 'alice', serverNow: T0 + 1000 }).why, 'together');
    assert.deepEqual(decideFilm({ playback: playing, local: { playing: true, positionMs: 57_000 }, me: 'alice', serverNow: T0 + 1000 }), { act: 'sync', seekMs: 61_000 });

    // Ce qui change ici, d'un relevé au suivant.
    const a = { playing: true, positionMs: 10_000 };
    assert.equal(localFilmChange(a, { playing: true, positionMs: 10_500 }, 500), '');
    assert.equal(localFilmChange(a, { playing: true, positionMs: 10_000 }, 500), '', 'un film qui charge n’est pas un saut');
    assert.equal(localFilmChange(a, { playing: false, positionMs: 10_400 }, 500), 'playing');
    assert.equal(localFilmChange(a, { playing: true, positionMs: 40_000 }, 500), 'seek');
    assert.equal(localFilmChange(a, { playing: true, positionMs: 2_000 }, 500), 'seek');
    assert.equal(localFilmChange(null, a, 500), '');

    // Le retard.
    assert.equal(driftOf({ local: { playing: true, positionMs: 60_000 }, playback: playing, serverNow: T0 + 5000 }).catching, true);
    assert.equal(driftOf({ local: { playing: true, positionMs: 64_000 }, playback: playing, serverNow: T0 + 5000 }).catching, false);
    assert.equal(driftOf({ local: { playing: false, positionMs: 0 }, playback: playing, serverNow: T0 + 5000 }).catching, false);
    assert.equal(driftOf({ local: { playing: true, positionMs: 0 }, playback: start, serverNow: T0 }).catching, false);

    // Les toasts : sa pause, son retour, son départ, pas le départ commun.
    assert.equal(playbackEvent(playing, { ...playing, playing: false, version: 10 }, 'alice'), 'paused');
    assert.equal(playbackEvent({ ...playing, playing: false }, { ...playing, version: 10 }, 'alice'), 'resumed');
    assert.equal(playbackEvent(playing, { ...playing, playing: false, by: 'alice', version: 10 }, 'alice'), '');
    assert.equal(playbackEvent(null, start, 'alice'), '');
    const liveV = filmView(raw({ state: 'live', members: [member('alice', 'Alice', { ready: true, hasFilm: true }), member('marc', 'Marc', { ready: true, hasFilm: true })] }));
    const gone = filmView(raw({ state: 'live', members: [member('alice', 'Alice', { ready: true, hasFilm: true }), member('marc', 'Marc', { ready: false, hasFilm: true })] }));
    assert.equal(presenceEvent(liveV, gone), 'left');
    assert.equal(presenceEvent(gone, liveV), 'back');
    assert.equal(presenceEvent(liveV, filmView(raw({ state: 'ended' }))), 'ended');
    assert.equal(presenceEvent(null, filmView(raw({ members: [member('alice', 'L'), member('marc', 'Marc', { hasFilm: false })] }))), 'noFilm');

    // Le panneau.
    assert.equal(joinPlan(filmView(raw({ state: 'invited', me: 'b' })), T0), 'answer');
    assert.equal(joinPlan(filmView(raw({ state: 'invited' })), T0), 'waitAnswer');
    assert.equal(joinPlan(filmView(raw()), T0), 'early');
    assert.equal(joinPlan(filmView(raw()), T0 + 3600_000 - JOIN_EARLY_MS), 'join');
    assert.equal(joinPlan(liveV, T0), 'join');
    assert.equal(joinPlan(filmView(raw({ state: 'declined' })), T0), 'over');
    assert.equal(partnerLine(filmView(raw())), 'En attente de Marc…');
    assert.equal(partnerLine(liveV), 'Marc est prêt');
    assert.equal(partnerLine(filmView(raw({ members: [member('alice', 'L'), member('marc', 'Marc', { hasFilm: false })] }))), 'Marc n’a pas ce film sur son Jellyfin');
    assert.equal(overlayText('sync', liveV), 'Avec Marc');
    assert.equal(overlayText('catch', liveV), 'Rattrapage…');
    assert.equal(overlayText('start', liveV, 2100), 'Avec Marc · départ dans 3 s');

    // L'invitation : jour et heure de l'appareil, bornes du serveur, libellés.
    const now = new Date(2026, 10, 28, 15, 30).getTime(); // samedi 28 novembre, 15 h 30 (heure locale)
    assert.deepEqual(parseTime('21:00'), [21, 0]);
    assert.deepEqual(parseTime('9h05'), [9, 5]);
    assert.equal(parseTime('25:00'), null);
    assert.equal(startAtFrom({ day: 'tonight', time: '21:00' }, now), new Date(2026, 10, 28, 21, 0).getTime());
    assert.equal(startAtFrom({ day: 'tomorrow', time: '20:30' }, now), new Date(2026, 10, 29, 20, 30).getTime());
    assert.equal(startAtFrom({ day: '2026-12-05', time: '21:00' }, now), new Date(2026, 11, 5, 21, 0).getTime());
    assert.equal(startAtFrom({ day: '2026-02-31', time: '21:00' }, now), null);
    assert.equal(startAtProblem(startAtFrom({ day: 'tonight', time: '10:00' }, now), now), 'Cette heure est déjà passée');
    assert.equal(startAtProblem(now - 60_000, now), '');
    assert.equal(startAtProblem(startAtFrom({ day: '2027-02-01', time: '21:00' }, now), now), 'Au plus dans 30 jours');
    assert.equal(whenLabel(new Date(2026, 10, 28, 21, 0).getTime(), now), 'ce soir à 21:00');
    assert.equal(whenLabel(new Date(2026, 10, 29, 21, 0).getTime(), now), 'demain à 21:00');
    assert.equal(whenLabel(new Date(2026, 11, 5, 21, 0).getTime(), now), 'samedi 5 décembre à 21:00');
    assert.equal(whenLabel(new Date(2026, 11, 1, 20, 45).getTime(), now), 'mardi 1er décembre à 20:45');
    assert.equal(countdownLabel(12 * 60_000), 'dans 12 min');
    assert.equal(countdownLabel(125 * 60_000), 'dans 2 h 05');
    assert.equal(countdownLabel(-1), 'maintenant');
    const follows = { following: [{ handle: 'marc', name: 'Marc Durand', state: 'accepted' }, { handle: 'zoe', name: 'Zoé', state: 'pending' }, { handle: 'ana', name: 'Ana' }] };
    assert.deepEqual(pickablePeople(follows).map((p) => p.handle), ['marc', 'ana']);
    assert.deepEqual(pickablePeople(follows, '@MAR').map((p) => p.handle), ['marc']);
    assert.deepEqual(parseFilmPart('129?duo=duo_1'), { tmdbId: 129, duo: 'duo_1' });
    assert.deepEqual(parseFilmPart('129'), { tmdbId: 129, duo: '' });
    assert.deepEqual(parseFilmPart('129?duo=a/b'), { tmdbId: 129, duo: '' });
    assert.equal(parseFilmPart('abc'), null);
}

// ----- le moteur ------------------------------------------------------------------------------------------------

function harness({ me = 'a' } = {}) {
    let t = 0;
    let timers = [];
    const sent = [];
    const ready = [];
    const reads = [];
    let ended = 0;
    const events = [];
    const p = { paused: true, timePos: 0, duration: 7200, started: false, muted: true, seeks: [], plays: 0, pauses: 0 };
    const player = {
        session: () => (p.gone ? null : p),
        play: () => { p.plays++; p.paused = false; p.started = true; },
        pause: () => { p.pauses++; p.paused = true; },
        seek: (s) => { p.seeks.push(s); p.timePos = s; },
        release: () => { p.muted = false; },
        loaded: () => p.loaded !== false && p.duration > 0,
    };
    const puts = [];
    const server = { now: T0 };
    const kaona = {
        duoRead: () => new Promise((res) => reads.push(res)),
        duoReady: async (id, st) => { ready.push(st); return null; },
        duoPlayback: (id, st) => { sent.push(st); return p.slowPut ? new Promise((res) => puts.push(res)) : Promise.resolve(null); },
        duoEnd: async () => { ended++; return null; },
    };
    const sync = createMovieSync({
        getKaona: () => kaona, player, now: () => t,
        setTimer: (f, d) => { const x = { at: t + Math.max(0, d), f }; timers.push(x); return x; },
        clearTimer: (x) => { timers = timers.filter((y) => y !== x); },
        onEvent: (e) => events.push(e),
        tickMs: 500,
    });
    const advance = (dt) => {
        const end = t + dt;
        for (;;) {
            timers.sort((x, y) => x.at - y.at);
            const next = timers[0];
            if (!next || next.at > end) break;
            timers.shift();
            t = next.at;
            if (p.started && !p.paused) p.timePos += 0; // la position avance plus bas
            next.f();
        }
        t = end;
    };
    // Faire avancer le film en même temps que l'horloge, par pas de 100 ms.
    const play = (dt) => { for (let i = 0; i < dt / 100; i++) { if (!p.paused) p.timePos += 0.1; advance(100); } };
    const view = (extra) => ({ ...raw({ me, state: 'live', ...extra }), now: server.now + t });
    return { puts, sync, p, sent, ready, reads, events, advance, play, view, get ended() { return ended; }, get t() { return t; } };
}

export async function movieSyncEngineTests() {
    // Le départ commun : en pause à 0 et sans son, puis lecture à `at` pour les deux.
    {
        const H = harness();
        H.sync.start('duo_1', raw({ state: 'scheduled' }));
        H.play(1000);
        assert.equal(H.sent.length, 0, 'rien n’est envoyé avant le départ');
        H.reads.shift()(H.view({ version: 5, playback: { positionMs: 0, playing: true, at: T0 + 1000 + 4000, by: 'server', seq: 0, version: 5 } }));
        await flush();
        assert.equal(H.sync.state().phase, 'start');
        H.play(3500);
        assert.equal(H.p.paused, true);
        assert.equal(H.p.muted, true, 'pas de son avant le départ commun');
        H.play(1000);
        assert.equal(H.p.paused, false, 'parti à l’heure commune');
        assert.equal(H.p.muted, false);
        assert.equal(H.sync.state().phase, 'sync');
        H.play(3000);
        assert.equal(H.sent.length, 0, 'le départ appliqué n’est pas renvoyé');

        // Il met en pause ici : envoyé une fois.
        H.p.paused = true;
        H.play(1000);
        assert.equal(H.sent.length, 1);
        assert.equal(H.sent[0].playing, false);
        // Un saut à la main : envoyé.
        H.p.timePos += 120;
        H.play(1000);
        assert.equal(H.sent.length, 2);
        assert.ok(Math.abs(H.sent[1].positionMs - H.p.timePos * 1000) < 1500);

        // Le lecteur fermé : la session finie pour les deux.
        H.sync.leave();
        await flush();
        assert.equal(H.ended, 1);
        assert.equal(H.sync.id, '');
    }

    // Sa pause (by marc) suivie ici, sans écho, avec un toast.
    {
        const H = harness();
        H.p.paused = false; H.p.started = true; H.p.muted = false; H.p.timePos = 600;
        H.sync.start('duo_1', H.view({ version: 7, playback: { positionMs: 600_000, playing: true, at: T0, by: 'alice', seq: 1, version: 7 } }));
        H.play(1000);
        H.reads.shift()(H.view({ version: 8, playback: { positionMs: 601_000, playing: false, at: T0 + 1000, by: 'marc', seq: 2, version: 8 } }));
        await flush();
        assert.equal(H.p.paused, true);
        assert.deepEqual(H.events, ['paused']);
        H.play(3000);
        assert.equal(H.sent.length, 0, 'jamais renvoyé');
    }

    // Arrivé en retard (déjà en cours depuis une minute) : lecture à sa position, le son rendu.
    {
        const H = harness();
        H.sync.start('duo_1', H.view({ version: 6, playback: { positionMs: 0, playing: true, at: T0 - 60_000, by: 'server', seq: 0, version: 6 } }));
        assert.equal(H.p.paused, false);
        assert.equal(H.p.muted, false);
        assert.ok(Math.abs(H.p.timePos - 60) < 0.5);
    }

    // Le film pas encore chargé ici : sa lecture attend le film, puis s'applique.
    {
        const H = harness();
        H.p.duration = 0;
        H.sync.start('duo_1', H.view({ version: 6, playback: { positionMs: 0, playing: true, at: T0 - 30_000, by: 'server', seq: 0, version: 6 } }));
        assert.equal(H.p.paused, true);
        H.p.duration = 7200;
        H.play(600);
        assert.equal(H.p.paused, false);
        assert.ok(Math.abs(H.p.timePos - 30.6) < 1);
    }

    // Tombé en retard (le film a calé ici) : rattrapage sans rien envoyer.
    {
        const H = harness();
        H.p.paused = false; H.p.started = true; H.p.muted = false; H.p.timePos = 100;
        H.sync.start('duo_1', H.view({ version: 7, playback: { positionMs: 100_000, playing: true, at: T0, by: 'marc', seq: 1, version: 7 } }));
        H.play(2000);
        // Calé : la position ne bouge plus pendant 5 s, relevé après relevé (pas un saut).
        for (let i = 0; i < 10; i++) { const at = H.p.timePos; H.advance(500); H.p.timePos = at; }
        H.play(600);
        assert.equal(H.sync.state().phase === 'catch' || H.p.seeks.length > 0, true);
        assert.ok(H.p.seeks.length >= 1, 'un recalage');
        assert.equal(H.sent.length, 0, 'le rattrapage n’est pas envoyé');
    }

    // Un saut fait ici pendant que le serveur tarde à répondre : jamais ramené en arrière.
    {
        const H = harness();
        H.p.paused = false; H.p.started = true; H.p.muted = false; H.p.timePos = 100; H.p.slowPut = true;
        H.sync.start('duo_1', H.view({ version: 7, playback: { positionMs: 100_000, playing: true, at: T0, by: 'marc', seq: 1, version: 7 } }));
        H.play(1000);
        H.p.timePos += 120;
        H.play(2000);
        assert.equal(H.sent.length, 1);
        assert.equal(H.p.seeks.length, 0, 'pas de rattrapage vers l’ancienne position');
        H.puts.shift()(H.view({ version: 8, playback: { positionMs: H.sent[0].positionMs, playing: true, at: T0 + 1000, by: 'alice', seq: 1, version: 8 } }));
        await flush();
        H.play(3000);
        assert.equal(H.p.seeks.length, 0);
        assert.equal(H.sent.length, 1);
    }

    // La session du lecteur créée, le film pas encore chargé : rien n'est appliqué (ni lecture ni son).
    {
        const H = harness();
        H.p.loaded = false;
        H.sync.start('duo_1', H.view({ version: 6, playback: { positionMs: 0, playing: true, at: T0 - 30_000, by: 'server', seq: 0, version: 6 } }));
        H.play(2000);
        assert.equal(H.p.paused, true);
        assert.equal(H.p.muted, true);
        assert.equal(H.p.seeks.length, 0);
        H.p.loaded = true;
        H.play(600);
        assert.equal(H.p.paused, false);
        assert.equal(H.p.muted, false);
    }

    // Il est parti : fin de la session, un toast, le son rendu.
    {
        const H = harness();
        H.sync.start('duo_1', raw({ state: 'scheduled' }));
        H.reads.shift()({ ...raw({ state: 'ended', version: 9 }) });
        await flush();
        assert.deepEqual(H.events, ['ended', 'finished']);
        assert.equal(H.p.muted, false);
        assert.equal(H.sync.id, '');
    }
}
