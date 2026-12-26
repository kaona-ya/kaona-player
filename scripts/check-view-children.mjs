// Les morceaux d'une page posés par append(), prepend() ou replaceChildren() : ces méthodes du navigateur écrivent
// « null » ou « undefined » à l'écran quand un morceau manque. Un morceau facultatif vaut donc '' (h() sait les ignorer).
// Lancé par scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseAst } from 'rollup/parseAst';

const DIRS = ['../src/app/', '../video/src/app/'];
const NATIVE = /^(append|prepend|replaceChildren|before|after)$/;

const empty = (n) => (n.type === 'Literal' && (n.value === null || n.value === false)) || (n.type === 'Identifier' && n.name === 'undefined');
const maybeEmpty = (n) => !!n && (empty(n)
    || (n.type === 'ConditionalExpression' && (maybeEmpty(n.consequent) || maybeEmpty(n.alternate)))
    || (n.type === 'LogicalExpression' && (n.operator === '&&' || maybeEmpty(n.right)))); // `a && b` rend `a` quand il est faux

function walk(node, fn) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const n of node) walk(n, fn); return; }
    if (node.type) fn(node);
    for (const k of Object.keys(node)) if (k !== 'type' && k !== 'start' && k !== 'end') walk(node[k], fn);
}

export function emptyChildren(source) {
    const found = [];
    walk(parseAst(source).body, (n) => {
        if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression' || !NATIVE.test(n.callee.property.name || '')) return;
        for (const a of n.arguments) if (maybeEmpty(a)) found.push(source.slice(0, a.start).split('\n').length);
    });
    return found;
}

export async function viewChildrenTests(test) {
    await test('pages: no optional part is written as « null » by a native append', async () => {
        assert.deepEqual(emptyChildren("el.append(a, b ? h('p') : null);\nel.replaceChildren(c && d);\nel.append(e ? f : '');"), [1, 2]);
        const bad = [];
        for (const dir of DIRS) {
            for (const f of fs.readdirSync(new URL(dir, import.meta.url)).filter((x) => x.endsWith('.js'))) {
                for (const line of emptyChildren(fs.readFileSync(new URL(dir + f, import.meta.url), 'utf8'))) bad.push(`${dir.slice(3)}${f}:${line}`);
            }
        }
        assert.deepEqual(bad, []);
    });
}
