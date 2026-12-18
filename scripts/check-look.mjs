// The interface's look (Réglages › Apparence, themes.js LOOKS): Uppwind's look only through
// html[data-look="uppwind"], so that Kaona's own look is not changed by a pixel; each of its parts switched
// off on its own (LOOK_PARTS, html[data-look-off]); the timing of « Up next » and where the rail goes
// (look-uppwind.js). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LOOKS, lookOf, lookOfMode, baseThemeOf, THEMES, LOOK_PARTS, lookOffOf } from '../src/app/themes.js';
import { nextTrackId, showsNext, NEXT_LEAD_S, railMode, offParts } from '../src/app/look-uppwind.js';
import look from '../src/app/strings/look.js';

/** A selector list cut at its own commas, not at those inside :is(…), :not(…), :where(…). */
function splitTop(list) {
    const parts = [];
    let depth = 0;
    let from = 0;
    for (let i = 0; i < list.length; i++) {
        if (list[i] === '(') depth++;
        else if (list[i] === ')') depth--;
        else if (list[i] === ',' && depth === 0) { parts.push(list.slice(from, i)); from = i + 1; }
    }
    parts.push(list.slice(from));
    return parts.map((x) => x.trim()).filter(Boolean);
}

/** Every selector of a stylesheet (comments out, at-rule preludes and keyframe steps left aside). */
export function selectorsOf(css) {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const out = [];
    let depth = 0;
    let keyframes = -1;
    let start = 0;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === '{') {
            const prelude = text.slice(start, i).trim();
            if (prelude.startsWith('@')) { if (/^@(-webkit-)?keyframes/.test(prelude)) keyframes = depth; }
            else if (keyframes < 0 && prelude) out.push(...splitTop(prelude));
            depth++;
            start = i + 1;
        } else if (c === '}') {
            depth--;
            if (keyframes === depth) keyframes = -1;
            start = i + 1;
        } else if (c === ';' && depth > 0) start = i + 1;
    }
    return out;
}

export async function lookTests(test) {
    await test('look: Kaona by default, Uppwind on demand, anything else is Kaona', () => {
        assert.deepEqual(LOOKS, ['kaona', 'uppwind']);
        assert.equal(lookOf('uppwind'), 'uppwind');
        for (const v of [undefined, null, '', 'spotify', 42, 'UPPWIND']) assert.equal(lookOf(v), 'kaona', String(v));
    });

    await test('look: the Uppwind theme is a theme of the list, drawn on the dark palette, with the Uppwind look', () => {
        assert.deepEqual(THEMES.map(([id]) => id), ['dark', 'light', 'oled', 'warm', 'violet', 'glass', 'dynamic', 'uppwind']);
        assert.equal(lookOfMode('uppwind'), 'uppwind');
        for (const m of ['dark', 'oled', 'warm', 'violet', 'glass', 'dynamic', undefined, 'nope']) assert.equal(lookOfMode(m), 'kaona', String(m));
        assert.equal(baseThemeOf('uppwind'), 'dark', 'the room, the phone and the TV are the dark palette');
        assert.equal(baseThemeOf('oled'), 'oled');
        assert.equal(baseThemeOf('nope'), 'dark');
        assert.equal(look['themes.uppwind'][0], 'Uppwind');
    });

    await test('look: every rule of look-uppwind.css waits for html[data-look="uppwind"] (its own parts, card and rail apart)', () => {
        const css = fs.readFileSync(new URL('../src/app/look-uppwind.css', import.meta.url), 'utf8');
        const sels = selectorsOf(css);
        assert.ok(sels.length > 40, `${sels.length} selectors read`);
        const OWN = /^\.(look-parts|lk-next|lk-rail|lk-fold)/;
        const loose = sels.filter((s) => !s.includes('html[data-look="uppwind"]') && !OWN.test(s));
        assert.deepEqual(loose, [], 'a rule that would change Kaona’s own look');
        // The parts, the card and the rail are this feature's own elements: no rule reaches the rest of
        // the page through them.
        for (const s of sels.filter((x) => OWN.test(x))) {
            const classes = [...s.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
            assert.deepEqual(classes.filter((c) => !/^(look-parts|lk-next|lk-rail|lk-fold)/.test(c) && c !== 'is-on'), [], s);
        }
    });

    await test('look: the stylesheet is loaded after the others, and the setting follows the account', () => {
        const main = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
        assert.ok(main.indexOf("'./app/look-uppwind.css'") > main.indexOf("'./app/glass-polish.css'"), 'after glass-polish.css');
        const sync = fs.readFileSync(new URL('../src/app/settings-sync.js', import.meta.url), 'utf8');
        assert.ok(!sync.includes("'theme:look'"), 'the look follows the theme, no setting of its own');
        assert.ok(sync.includes("'theme:mode'"), 'the theme is synced');
        assert.ok(sync.includes("'theme:lookOff'"), 'theme:lookOff is synced');
    });

    await test('look: each part of the Uppwind look is switched off on its own, a part unknown is dropped', () => {
        assert.deepEqual(LOOK_PARTS, ['ribbon', 'glow', 'halo', 'next', 'doze', 'ring', 'room', 'glass', 'rail', 'topbar', 'pane']);
        assert.deepEqual(lookOffOf(['rail', 'nope', 'glow']), ['glow', 'rail'], 'in their own order, the unknown out');
        for (const v of [undefined, null, '', 'rail', {}]) assert.deepEqual(lookOffOf(v), [], String(v));
        assert.deepEqual([...offParts(' glow  rail ')], ['glow', 'rail']);
        assert.equal(offParts(undefined).size, 0);
        const css = fs.readFileSync(new URL('../src/app/look-uppwind.css', import.meta.url), 'utf8');
        for (const p of LOOK_PARTS) {
            assert.ok(css.includes(`:not([data-look-off~="${p}"])`), `look-uppwind.css waits for the part ${p}`);
            assert.ok(look[`look.part.${p}`] && look[`look.part.${p}.note`], `its name and note in Réglages (${p})`);
        }
        // Every part off is Kaona's own look: a rule without a part's gate reaches only this feature's own elements.
        const ungated = selectorsOf(css).filter((x) => x.includes('html[data-look="uppwind"]') && !x.includes('data-look-off')
            && !/\.(lk-next|lk-halo|lk-hero-lit|lk-fold|lk-rail__b)\b/.test(x));
        assert.deepEqual(ungated, [], 'a rule that stays with every part off');
    });

    await test('look: the rail is beside the pages in a sidebar, beside the playlists panel under tabs, never twice', () => {
        assert.equal(railMode(''), 'side', 'the web version');
        assert.equal(railMode('d'), 'side');
        assert.equal(railMode('a'), 'panel');
        assert.equal(railMode('b'), 'panel');
        assert.equal(railMode('c'), '', 'already a thin rail');
    });

    await test('look: « Up next » shows in a song’s last seconds, playing, with a next one', () => {
        const base = { playing: true, duration: 200, hasNext: true, live: false };
        assert.equal(showsNext({ ...base, time: 200 - NEXT_LEAD_S - 1 }), false, 'too early');
        assert.equal(showsNext({ ...base, time: 200 - NEXT_LEAD_S + 0.5 }), true);
        assert.equal(showsNext({ ...base, time: 199.9 }), false, 'the very end: the next one is coming');
        assert.equal(showsNext({ ...base, time: 195, playing: false }), false, 'paused');
        assert.equal(showsNext({ ...base, time: 195, hasNext: false }), false, 'nothing after');
        assert.equal(showsNext({ ...base, time: 195, live: true }), false, 'a live radio');
        assert.equal(showsNext({ ...base, duration: 20, time: 15 }), false, 'a song under 30 s');
        assert.equal(showsNext({ ...base, duration: 0, time: 0 }), false, 'no duration yet');
    });

    await test('look: the next song is the user’s queue first, then the context', () => {
        assert.equal(nextTrackId({ user: ['a'], next: ['b'] }), 'a');
        assert.equal(nextTrackId({ user: [], next: ['b', 'c'] }), 'b');
        assert.equal(nextTrackId({ user: [], next: [{ id: 'sub:x:1' }] }), 'sub:x:1');
        assert.equal(nextTrackId({ user: [], next: [] }), '');
        assert.equal(nextTrackId(null), '');
    });
}
