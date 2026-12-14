// The DOM's own append, prepend, replaceChildren… write a null they are
// given as the text « null » (h() in dom.js skips it, they do not). Lucas saw
// « null » beside « Tes nuits » and « Découvertes du jour » (mix-view.js, the
// reroll button of the day's mix only) and under « Kaona Music » on the TV (the
// side bar's « Ouvrir un fichier », computers only), 7 Nov. This reads the
// sources for such a call given `cond ? x : null`. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BS = String.fromCharCode(92);
const CALL = /\.(append|prepend|replaceChildren|before|after|replaceWith)\(/g;

// The top-level arguments of each such call (strings and nested brackets skipped roughly).
function nullArgs(src) {
    const s = src.replace(/(^|[ \t])\/\/[^\n]*/gm, '$1').replace(/\/\*[\s\S]*?\*\//g, '');
    const found = [];
    let m;
    while ((m = CALL.exec(s))) {
        let depth = 1;
        let cur = '';
        let q = null;
        const args = [];
        for (let i = m.index + m[0].length; i < s.length; i++) {
            const c = s[i];
            if (q) {
                cur += c;
                if (c === BS) cur += s[++i];
                else if (c === q) q = null;
                continue;
            }
            if (c === '"' || c === "'" || c === '`') { q = c; cur += c; continue; }
            if ('([{'.includes(c)) depth++;
            if (')]}'.includes(c)) depth--;
            if (depth === 0) break;
            if (c === ',' && depth === 1) { args.push(cur); cur = ''; continue; }
            cur += c;
        }
        args.push(cur);
        for (const a of args) {
            const t = a.trim();
            if (!t.startsWith('...') && (/:\s*null$/.test(t) || t === 'null')) found.push(s.slice(0, m.index).split('\n').length);
        }
    }
    return found;
}

export async function nullAppendTests(test) {
    await test('no « null » written on screen: the DOM’s append and replaceChildren are never given `cond ? x : null`', () => {
        const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
        const bad = [];
        (function walk(dir) {
            for (const f of fs.readdirSync(dir)) {
                const p = path.join(dir, f);
                if (fs.statSync(p).isDirectory()) walk(p);
                else if (p.endsWith('.js')) for (const line of nullArgs(fs.readFileSync(p, 'utf8'))) bad.push(`${path.relative(root, p)}:${line}`);
            }
        })(root);
        assert.deepEqual(bad, [], 'use ...(cond ? [x] : []) instead');
        assert.deepEqual(nullArgs("el.append(a, ok ? b : null, c);"), [1], 'the check itself finds one');
    });
}
