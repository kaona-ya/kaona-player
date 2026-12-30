// Ce que la page demande à mpv et ce que le natif accepte (PAGE_PROPERTIES, PAGE_READS, page_may_ask de mpv.rs) :
// chaque nom employé dans le code est permis, et rien n'est permis sans être employé. Importé par check.mjs.

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const here = (p) => new URL(p, import.meta.url);
// Propres au lecteur Android (KaonaVideoPlayer.kt), ou lus par Kaona avant mpv : jamais demandés à mpv.
const NOT_MPV = new Set(['match-frame-rate', 'kaona-sub-style', 'kaona-sub-lift']);
// Les seuls appels dont le nom n'est pas écrit sur place : les relais qui le reçoivent, et `set(k, v)` des sous-titres.
const RELAYS = ['mpvSetProperty(name, value)', 'mpvSetProperty(k, String(v))', 'mpvGetProperty(name)', 'mpvCommand(args)'];

export function mpvNames() {
    const files = readdirSync(here('../src/app/')).filter((f) => f.endsWith('.js')).map((f) => here('../src/app/' + f));
    const shell = here('../../player/shell.js'); // Kaolu Player : les touches multimédias
    if (existsSync(shell)) files.push(shell);
    const set = new Set();
    const read = new Set();
    const commands = new Set();
    const unknown = [];
    for (const file of files) {
        const src = readFileSync(file, 'utf8');
        for (const m of src.matchAll(/\b(?:mpvSetProperty|mpvSet)\(\s*'([^']+)'/g)) set.add(m[1]);
        for (const m of src.matchAll(/mpv_set_property', \{ name: '([^']+)'/g)) set.add(m[1]);
        for (const m of src.matchAll(/\bset\('(sub-[a-z-]+)'/g)) set.add(m[1]);
        for (const m of src.matchAll(/\b(?:mpvGetProperty|mpvGet)\(\s*'([^']+)'/g)) read.add(m[1]);
        for (const m of src.matchAll(/(?:mpvCommand\(\[|mpv_command', \{ args: \[)\s*'([a-z-]+)'(?:, '([a-z-]+)')?/g)) commands.add(m[1] === 'cycle' ? `cycle ${m[2]}` : m[1]);
        for (const m of src.matchAll(/\b(?:mpvSetProperty|mpvSet|mpvGetProperty|mpvGet|mpvCommand)\((?!\s*['[])[^\n]{0,60}/g)) {
            if (!RELAYS.some((r) => m[0].startsWith(r)) && !/^mpv(Set|Get)\)/.test(m[0])) unknown.push(`${file.pathname.split('/').pop()} : ${m[0]}`);
        }
    }
    return { set, read, commands, unknown };
}

export function mpvNamesTests() {
    const used = mpvNames();
    assert.deepEqual(used.unknown, [], 'un nom calculé : à écrire sur place, ou à ajouter à RELAYS');
    const rust = readFileSync(here('../src-tauri/src/mpv.rs'), 'utf8');
    const list = (name) => {
        const m = new RegExp(`const ${name}: &\\[&str\\] = &\\[([^\\]]*)\\]`).exec(rust);
        assert.ok(m, `${name} absent de mpv.rs`);
        return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    };
    const wanted = (names) => [...names].filter((n) => !NOT_MPV.has(n)).sort();
    assert.deepEqual(list('PAGE_PROPERTIES').sort(), wanted(used.set));
    assert.deepEqual(list('PAGE_READS').sort(), wanted(used.read));
    const asked = rust.slice(rust.indexOf('fn page_may_ask('), rust.indexOf('fn page_may_ask(') + 2500);
    for (const c of used.commands) {
        if (c.startsWith('cycle ')) assert.ok(list('PAGE_CYCLES').includes(c.slice(6)), c);
        else assert.ok(asked.includes(`["${c}"`), `commande « ${c} » absente de page_may_ask`);
    }
    // Les filtres du son de l'interface sont ceux que le natif connaît (page_may_set).
    const app = readFileSync(here('../src/app/app.js'), 'utf8');
    const night = /const NIGHT_AF = 'lavfi=\[([^\]]+)\]'/.exec(app);
    assert.ok(night, 'NIGHT_AF absent de app.js');
    const filters = night[1].split(',').map((f) => f.split('=')[0]);
    assert.deepEqual(filters.filter((f) => !list('PAGE_AUDIO_FILTERS').includes(f)), []);
    assert.ok(rust.includes(night[0].split("'")[1]), 'le filtre de l’interface est celui essayé dans mpv.rs');
    for (const m of app.matchAll(/mpvSetProperty\('af', ([^)]*)\)/g)) assert.equal(m[1], "nightMode ? NIGHT_AF : ''");
    return used;
}
