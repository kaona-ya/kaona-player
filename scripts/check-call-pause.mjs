// A call on the PC (call-pause.js): what pauses, what plays again after. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { callStep } from '../src/app/call-pause.js';

export async function callPauseTests(test) {
    await test('call pause: the music pauses for a call and plays again after; a film on screen goes first', () => {
        const start = callStep({ active: true, musicPlaying: true, filmTaken: false, pausedMusic: false, pausedFilm: false });
        assert.deepEqual([start.pauseMusic, start.pauseFilm, start.pausedMusic], [true, false, true]);
        const end = callStep({ active: false, musicPlaying: false, pausedMusic: true, pausedFilm: false });
        assert.deepEqual([end.resumeMusic, end.resumeFilm, end.pausedMusic], [true, false, false]);
        const film = callStep({ active: true, musicPlaying: false, filmTaken: true, pausedMusic: false, pausedFilm: false });
        assert.deepEqual([film.pauseMusic, film.pauseFilm, film.pausedFilm], [false, true, true]);
        assert.equal(callStep({ active: false, musicPlaying: false, pausedMusic: false, pausedFilm: true }).resumeFilm, true);
    });
    await test('call pause: nothing playing, nothing resumed; started again during the call, not touched after', () => {
        const idle = callStep({ active: true, musicPlaying: false, filmTaken: false, pausedMusic: false, pausedFilm: false });
        assert.deepEqual([idle.pauseMusic, idle.pauseFilm, idle.pausedMusic, idle.pausedFilm], [false, false, false, false]);
        assert.equal(callStep({ active: false, musicPlaying: false, pausedMusic: false, pausedFilm: false }).resumeMusic, false);
        assert.equal(callStep({ active: false, musicPlaying: true, pausedMusic: true, pausedFilm: false }).resumeMusic, false, 'he played it himself');
    });
}
