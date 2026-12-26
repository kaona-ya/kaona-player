// Le film que mpv n'ouvre pas (src/app/open-failure.js) : dit une fois, jamais pendant un chargement.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openFailureWatch, IDLE_READS } from '../src/app/open-failure.js';

export function openFailureTests() {
    const idle = { idle: true };
    const busy = { idle: false };
    const film = { streamUrl: 'https://films.example/a.mkv' };
    const times = (w, s, st, n) => Array.from({ length: n }, () => w.see(s, st)).filter(Boolean).length;

    const w = openFailureWatch();
    assert.equal(times(w, film, busy, 200), 0, 'un chargement lent n’est pas un échec');
    assert.equal(times(w, film, idle, IDLE_READS - 1), 0, 'un instant au repos entre deux fichiers non plus');
    assert.equal(times(w, film, busy, 1), 0);
    assert.equal(times(w, film, idle, 50), 1, 'dit une seule fois');
    assert.equal(times(w, film, busy, 1) + times(w, film, idle, 50), 1, '« Réessayer » : dit de nouveau si le lecteur échoue encore');
    w.again();
    assert.equal(times(w, film, idle, 50), 1, '« Réessayer » : un échec immédiat, entre deux lectures, est dit aussi');
    film.streamUrl = 'https://films.example/a.m3u8';
    assert.equal(times(w, film, idle, 50), 1, 'une autre adresse du même film');
    assert.equal(times(w, { streamUrl: '' }, idle, 50), 1, 'un autre film');
    assert.equal(times(openFailureWatch(), film, {}, 50), 0, 'un lecteur qui ne dit pas son repos (Android) : jamais');

    const app = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
    assert.match(app, /openFailure\.see\(activeSession, st\)/);
    const rust = fs.readFileSync(new URL('../src-tauri/src/mpv.rs', import.meta.url), 'utf8');
    assert.match(rust, /pub idle: bool/);
    console.log('  ok   le film que le lecteur du PC n’ouvre pas est annoncé, une fois');
}
