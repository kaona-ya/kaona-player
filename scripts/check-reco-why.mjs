// « Pourquoi ce titre ? » and « suites au choix », the screens' side
// (src/app/reco-why.js): explainLines() in French and English, numbers as
// each language writes them, the old songs without a card, every kind of
// link, the texts in the 11 languages; the card over a badge (hover, focus,
// Escape, the sheet on a click, a lane's first songs), the queue's chips
// and viewQueue with them, on a small fake DOM. Run by scripts/check.mjs.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { explainLines, whySheetItems, whyCard, laneChips, laneLabel, setupWhyCard } from '../src/app/reco-why.js';
import { createRecommender, createSuggestionBook, LANE_ORDER } from '../src/app/recommend.js';
import { LANGS, setLangSetting, getLang, ensureLang } from '../src/app/i18n.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const T = (id, artist, title, extra = {}) => ({ id, artist, title, durationMs: 200000, source: 'sub', ...extra });
const memoryDb = () => { const m = new Map(); return { settings: { get: async (k, f = null) => (m.has(k) ? m.get(k) : f), set: async (k, v) => { m.set(k, v); } } }; };

// A card with every kind of source (recommend.js's shape).
const SEED = { id: 'sub:jf:seed', title: 'Kerala', artist: 'Bonobo' };
const CARD = {
    seed: SEED,
    parts: [
        { s: 'lastfm', r: 2, n: 2, p: 2, f: 1.33, l: { k: 'original', artist: 'Tycho', title: 'Awake' } },
        { s: 'soundcloud', r: 3, n: 30, p: 2.8, f: 1.4, l: { k: 'related' } },
        { s: 'lbsimilar', r: 2, n: 3, p: 1.67, f: 1 },
        { s: 'deezer', r: 1, n: 3, p: 1.5, f: 1, l: { k: 'radio', artist: 'Bonobo', exact: true } },
    ],
    fb: 1, fbp: 0.75, score: 8.72, own: true, from: { kind: 'sub', name: 'NAS' }, at: 1, lane: 'lastfm',
};
const part = (s, l, p = 1) => ({ s, r: 1, n: 10, p, f: 1, ...(l ? { l } : {}) });
const oneLink = (s, l) => explainLines({ seed: SEED, parts: [part(s, l)], fb: 0, fbp: 0, score: 1, own: true, from: { name: '' } })
    .find((x) => x.kind === 'source').link;

// ----- A small DOM: elements, text, classes, attributes, selectors, events with capture and bubbling.
class FakeNode {}
function fakeDom({ hover = true } = {}) {
    const doc = { listeners: [], nodeType: 9 };
    const parse = (sel) => sel.split(',').map((one) => {
        const s = one.trim();
        const tag = (/^[a-z]+/i.exec(s) || [''])[0].toUpperCase();
        const classes = [...s.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
        const attrs = [...s.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].map((m) => [m[1], m[2]]);
        return { tag, classes, attrs, pseudo: /:/.test(s.replace(/\[[^\]]*\]/g, '')) ? s : '' };
    });
    const matchOne = (el, q) => {
        if (q.pseudo) throw new Error('pseudo-class ' + q.pseudo);
        if (q.tag && el.tagName !== q.tag) return false;
        if (q.classes.some((c) => !el.classList.contains(c))) return false;
        return q.attrs.every(([k, v]) => { const got = el.getAttribute(k); return got != null && (v === undefined || got === v); });
    };
    function createElement(tag) {
        const el = new FakeNode();
        const attrs = new Map();
        const classes = new Set();
        const ls = [];
        const kids = [];
        Object.assign(el, {
            nodeType: 1, tagName: String(tag).toUpperCase(), childNodes: kids, parentNode: null, dataset: {}, hidden: false, _rect: null,
            offsetWidth: 300, offsetHeight: 200,
            style: { setProperty(k, v) { this[k] = v; } },
            classList: {
                add: (...c) => c.forEach((x) => classes.add(x)), remove: (...c) => c.forEach((x) => classes.delete(x)), contains: (c) => classes.has(c),
                toggle: (c, f) => { const on = f === undefined ? !classes.has(c) : !!f; if (on) classes.add(c); else classes.delete(c); return on; },
            },
            setAttribute(k, v) {
                if (k === 'hidden') { el.hidden = true; return; }
                if (k.startsWith('data-')) { el.dataset[k.slice(5).replace(/-(\w)/g, (m, c) => c.toUpperCase())] = String(v); return; }
                attrs.set(k, String(v));
            },
            getAttribute(k) {
                if (k === 'hidden') return el.hidden ? '' : null;
                if (k.startsWith('data-')) { const v = el.dataset[k.slice(5).replace(/-(\w)/g, (m, c) => c.toUpperCase())]; return v == null ? null : v; }
                return attrs.has(k) ? attrs.get(k) : null;
            },
            removeAttribute: (k) => attrs.delete(k),
            addEventListener: (type, fn, opts) => ls.push({ type, fn, capture: opts === true || !!(opts && opts.capture) }),
            removeEventListener: (type, fn) => { const i = ls.findIndex((x) => x.type === type && x.fn === fn); if (i >= 0) ls.splice(i, 1); },
            _ls: ls,
            append: (...nodes) => nodes.forEach((n) => el.appendChild(n)),
            appendChild(n) { if (n.parentNode) n.remove(); n.parentNode = el; kids.push(n); return n; },
            removeChild(n) { const i = kids.indexOf(n); if (i >= 0) kids.splice(i, 1); n.parentNode = null; return n; },
            replaceChildren: (...nodes) => { for (const k of kids.slice()) el.removeChild(k); nodes.forEach((n) => el.appendChild(n)); },
            remove: () => { if (el.parentNode) el.parentNode.removeChild(el); },
            contains: (o) => { for (let n = o; n; n = n.parentNode) if (n === el) return true; return false; },
            matches: (sel) => parse(sel).some((q) => matchOne(el, q)),
            closest: (sel) => { for (let n = el; n && n.nodeType === 1; n = n.parentNode) if (n.matches(sel)) return n; return null; },
            querySelectorAll: (sel) => { const out = []; const walk = (n) => { for (const k of n.childNodes) if (k.nodeType === 1) { if (k.matches(sel)) out.push(k); walk(k); } }; walk(el); return out; },
            querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
            getBoundingClientRect: () => el._rect || { top: 100, bottom: 120, left: 100, right: 200, width: 100, height: 20 },
            click: () => dispatch(el, 'click'),
        });
        Object.defineProperty(el, 'className', { get: () => [...classes].join(' '), set: (v) => { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); } });
        Object.defineProperty(el, 'textContent', { get: () => kids.map((k) => k.textContent).join(''), set: (v) => { el.replaceChildren(); if (v) el.appendChild(doc.createTextNode(v)); } });
        Object.defineProperty(el, 'firstChild', { get: () => kids[0] || null });
        Object.defineProperty(el, 'isConnected', { get: () => { for (let n = el; n; n = n.parentNode) if (n === doc.body) return true; return false; } });
        return el;
    }
    // Capture from the document down, then the target and back up (no capture); stopPropagation stops it.
    function dispatch(target, type, props = {}) {
        const ev = { type, target, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...props };
        const path = [];
        for (let n = target; n && n.nodeType === 1; n = n.parentNode) path.push(n);
        const run = (list, node, capture) => { for (const x of list.filter((y) => y.type === type && y.capture === capture)) { ev.currentTarget = node; x.fn(ev); } };
        run(doc.listeners, doc, true);
        for (const n of path.slice().reverse()) { if (ev.stopped) return ev; run(n._ls, n, true); }
        for (const n of path) { if (ev.stopped) return ev; run(n._ls, n, false); }
        if (!ev.stopped) run(doc.listeners, doc, false);
        return ev;
    }
    Object.assign(doc, {
        createElement,
        createTextNode: (text) => Object.assign(new FakeNode(), { nodeType: 3, textContent: String(text), parentNode: null, remove() { if (this.parentNode) this.parentNode.removeChild(this); } }),
        addEventListener: (type, fn, opts) => doc.listeners.push({ type, fn, capture: opts === true || !!(opts && opts.capture) }),
        removeEventListener: (type, fn, opts) => { const capture = opts === true || !!(opts && opts.capture); const i = doc.listeners.findIndex((x) => x.type === type && x.fn === fn && x.capture === capture); if (i >= 0) doc.listeners.splice(i, 1); },
        dispatch,
    });
    doc.body = createElement('body');
    doc.documentElement = doc.body;
    const win = { innerWidth: 1280, innerHeight: 800, matchMedia: (q) => ({ matches: /hover/.test(q) ? hover : false, addEventListener() {}, removeEventListener() {} }) };
    return { doc, win };
}
async function withDom(opts, fn) {
    const { doc, win } = fakeDom(opts);
    const before = { document: globalThis.document, window: globalThis.window, Node: globalThis.Node };
    Object.assign(globalThis, { document: doc, window: win, Node: FakeNode });
    try { return await fn(doc, win); } finally { Object.assign(globalThis, before); }
}

export async function recoWhyTests(test) {
    const lang = getLang();

    await test('pourquoi ce titre: the lines in French — the seed, each source by its points (link, rank, points, weight), 👍, the score, his copy, the lane', () => {
        setLangSetting('fr');
        const lines = explainLines(CARD, ['lastfm', 'soundcloud', 'lbsimilar', 'deezer']);
        assert.deepEqual(lines.map((x) => x.kind), ['seed', 'source', 'source', 'source', 'source', 'feedback', 'total', 'origin', 'lane']);
        assert.equal(lines[0].text, 'Après « Kerala » de Bonobo');
        const src = lines.filter((x) => x.kind === 'source');
        assert.deepEqual(src.map((x) => x.source), ['soundcloud', 'lastfm', 'lbsimilar', 'deezer'], 'the most points first');
        assert.deepEqual([src[0].name, src[0].link, src[0].rank, src[0].points, src[0].weight], ['SoundCloud', 'liés à « Kerala »', 'rang 3/30', '+2,8', 'poids ×1,4']);
        assert.equal(src[1].link, 'par l’original, « Awake » de Tycho', 'Last.fm asked for the original of a cover');
        assert.equal(src[2].name, 'Titres proches (ListenBrainz)');
        assert.equal(src[2].link, 'écouté dans les mêmes sessions que « Kerala »', 'no link noted: what the source does with the seed');
        assert.deepEqual([src[2].points, src[2].weight], ['+1,67', 'poids ×1']);
        assert.equal(src[3].link, 'radio de Bonobo (trouvé par le titre)');
        assert.equal(src[0].text, 'SoundCloud · liés à « Kerala » · rang 3/30 · +2,8 · poids ×1,4');
        assert.deepEqual(lines[5], { kind: 'feedback', text: 'Tes « plus comme ça » sur cet artiste', points: '+0,75' });
        assert.equal(explainLines(CARD, null, T('x', 'Four Tet & Burial', 'Nova')).find((x) => x.kind === 'feedback').text, 'Tes « plus comme ça » sur Four Tet', 'the artist the engine weighs: the first one');
        assert.deepEqual(lines[6], { kind: 'total', text: 'Score total', points: '8,72' });
        assert.deepEqual(lines[7], { kind: 'origin', own: true, text: 'Dans ta bibliothèque (NAS)' });
        assert.equal(lines[8].text, 'Suite choisie : Last.fm');
        // A discovery, a 👎, no lane chosen (the mix), a seed without artist.
        const other = explainLines({ ...CARD, seed: { title: 'Kerala', artist: '' }, fb: -1, fbp: -0.75, own: false, from: { kind: 'soundcloud', name: 'SoundCloud' }, lane: 'mix' });
        assert.equal(other[0].text, 'Après « Kerala »');
        assert.equal(explainLines({ ...CARD, fb: -1, fbp: -0.75 }, null, { artist: 'Muse' }).find((x) => x.kind === 'feedback').text, 'Tes « moins comme ça » sur Muse');
        assert.match(other.find((x) => x.kind === 'feedback').points, /^[-−]0,75$/);
        assert.equal(other.find((x) => x.kind === 'origin').text, 'Découverte (SoundCloud)');
        assert.ok(!other.some((x) => x.kind === 'lane'), 'the mix is no lane chosen');
        assert.equal(explainLines({ ...CARD, own: false, from: null }).find((x) => x.kind === 'origin').text, 'Découverte');
        assert.ok(!explainLines({ ...CARD, fb: 0 }).some((x) => x.kind === 'feedback'), 'no 👍 / 👎: no line');
    });

    await test('pourquoi ce titre: numbers as each language writes them (English, German, Japanese)', async () => {
        try {
            setLangSetting('en');
            const en = explainLines(CARD);
            assert.equal(en[0].text, 'After “Kerala” by Bonobo');
            const sc = en.find((x) => x.source === 'soundcloud');
            assert.deepEqual([sc.link, sc.rank, sc.points, sc.weight], ['related to “Kerala”', 'rank 3/30', '+2.8', 'weight ×1.4']);
            assert.deepEqual(en.find((x) => x.kind === 'total'), { kind: 'total', text: 'Total score', points: '8.72' });
            assert.equal(en.find((x) => x.kind === 'origin').text, 'In your library (NAS)');
            assert.equal(en.find((x) => x.kind === 'lane').text, 'List chosen: Last.fm');
            await ensureLang('de');
            setLangSetting('de');
            const de = explainLines(CARD);
            assert.equal(de.find((x) => x.source === 'soundcloud').points, '+2,8');
            assert.equal(de.find((x) => x.kind === 'total').points, '8,72');
            assert.equal(de[0].text, 'Nach „Kerala“ von Bonobo');
            await ensureLang('ja');
            setLangSetting('ja');
            assert.equal(explainLines(CARD).find((x) => x.kind === 'total').points, '8.72');
        } finally { setLangSetting('fr'); }
    });

    await test('pourquoi ce titre: a song suggested before the cards were kept says who, and that the details come next time', () => {
        setLangSetting('fr');
        assert.deepEqual(explainLines(null, ['lastfm', 'soundcloud']), [{ kind: 'old', text: 'Suggéré par Last.fm + SoundCloud. Le détail sera noté pour les prochains titres suggérés.' }]);
        assert.deepEqual(explainLines(null, null), []);
        assert.deepEqual(explainLines({}, []), [], 'nothing known');
        try {
            setLangSetting('en');
            assert.equal(explainLines(null, ['neighbours'])[0].text, 'Suggested by your neighbours. The details will be noted for the next suggested songs.');
        } finally { setLangSetting('fr'); }
    });

    await test('pourquoi ce titre: each kind of link — radios, kindred listeners and their gate, the neighbours, like artists, the original, the same artist, Jellyfin’s mix', () => {
        setLangSetting('fr');
        assert.equal(oneLink('listenbrainz', { k: 'radio', artist: 'Bonobo' }), 'radio de Bonobo');
        assert.equal(oneLink('deezer', { k: 'radio', artist: 'Bonobo', exact: false }), 'radio de Bonobo (trouvé par le nom de l’artiste)');
        assert.equal(oneLink('lbpeers', { k: 'near', artist: 'Bonobo', gate: ['lastfm', 'deezerRelated'] }), 'des auditeurs de Bonobo l’écoutent · artiste cité par Last.fm, les artistes liés de Deezer');
        assert.equal(oneLink('lbpeers', { k: 'near', artist: 'Bonobo', gate: ['seed', 'lastfm'] }), 'des auditeurs de Bonobo l’écoutent · même artiste que « Kerala »');
        assert.equal(oneLink('neighbours', { k: 'near', artist: 'Bonobo', gate: ['original'] }), 'tes voisins l’écoutent · artiste cité par l’original de la reprise');
        assert.equal(oneLink('neighbours', { k: 'near', artist: 'Bonobo', gate: [] }), 'tes voisins l’écoutent');
        assert.equal(oneLink('artists', { k: 'like', artist: 'Holly Herndon', of: 'Burial' }), 'Holly Herndon ressemble à Burial');
        assert.equal(oneLink('artists', { k: 'original', artist: 'Burial' }), 'l’original de la reprise : Burial');
        assert.equal(oneLink('artists', { k: 'same', artist: 'Malibu' }), 'même artiste : Malibu');
        assert.equal(oneLink('jellyfin', { k: 'mix' }), 'mix instantané de « Kerala »');
        assert.equal(oneLink('lastfm'), 'semblable à « Kerala »');
        assert.equal(oneLink('lbsimilar', { k: 'original', artist: 'Nina Simone', title: 'Feeling Good' }), 'par l’original, « Feeling Good » de Nina Simone');
        assert.equal(oneLink('deezer'), '', 'nothing to say: no link');
    });

    await test('pourquoi ce titre and the lanes: every text in the 11 languages (no key shown, no {placeholder} left)', async () => {
        const links = [
            { k: 'related' }, { k: 'original', artist: 'A', title: 'B' }, { k: 'original', artist: 'A' }, { k: 'radio', artist: 'A' }, { k: 'radio', artist: 'A', exact: true },
            { k: 'radio', artist: 'A', exact: false }, { k: 'near', artist: 'A', gate: ['seed'] }, { k: 'near', artist: 'A', gate: ['lastfm', 'deezerRelated', 'original'] },
            { k: 'like', artist: 'A', of: 'B' }, { k: 'same', artist: 'A' }, { k: 'mix' },
        ];
        const card = (fb, own, name, lane, artist = 'Bonobo') => ({ seed: { title: 'Kerala', artist }, parts: [...links.map((l, i) => part(i % 2 ? 'lbpeers' : 'neighbours', l, i)), part('lastfm'), part('lbsimilar')], fb, fbp: 0.75 * fb, score: 3.5, own, from: { name }, lane });
        try {
            for (const code of LANGS) {
                await ensureLang(code);
                setLangSetting(code);
                const all = [
                    ...explainLines(card(1, true, 'NAS', 'peers')), ...explainLines(card(-2, false, '', 'radio', ''), null, { artist: 'Muse' }), ...explainLines(card(0, true, '', 'soundcloud')),
                    ...explainLines(card(0, false, 'SoundCloud', 'deezer')), ...explainLines(null, ['lbpeers', 'artists']),
                ];
                const texts = [...all.flatMap((x) => [x.text, x.link, x.rank, x.weight, x.points]), ...LANE_ORDER.map(laneLabel)].filter((x) => x != null);
                for (const s of texts) {
                    assert.ok(!/\breco\.|\{\w+\}|undefined/.test(s), `${code}: « ${s} »`);
                }
                assert.ok(LANE_ORDER.every((k) => laneLabel(k)), code + ': a name for each lane');
            }
        } finally { setLangSetting('fr'); }
        assert.deepEqual(LANE_ORDER.map(laneLabel), ['Artistes proches', 'Mélange', 'SoundCloud', 'Last.fm', 'ListenBrainz', 'Deezer', 'Auditeurs proches', 'Tes voisins']);
    });

    await test('pourquoi ce titre: the engine’s own cards read out — the parts make the score, the book keeps them for the songs added', async () => {
        setLangSetting('fr');
        const OWN = [T('sub:jf:seed', 'Bonobo', 'Kerala'), T('sub:jf:baby', 'Four Tet', 'Baby'), T('sub:jf:awake', 'Tycho', 'Awake'), T('sub:jf:cirrus', 'Bonobo', 'Cirrus')];
        const all = new Map(OWN.map((t) => [t.id, t]));
        const library = {
            getTrackSync: (id) => all.get(id) || null, isPlayable: (t) => !!t, sourceLabel: () => 'NAS',
            searchCatalogs: async () => [], relatedTracks: async () => [], instantMix: async () => [],
            findAlternativesSync: (g) => OWN.filter((t) => t.title === g.title && t.artist === g.artist).map((track) => ({ track })),
            allLocalTracks: () => [], knownServerTracks: () => OWN,
        };
        const kaona = {
            isSignedIn: () => true,
            lastfmTrackSimilar: async () => ({ similar: [{ name: 'Awake', artist: 'Tycho' }, { name: 'Baby', artist: 'Four Tet' }] }),
            deezerSimilar: async () => ({ seed: { track_id: 1, artist: 'Bonobo' }, radio: [{ title: 'Baby', artist: 'Four Tet' }, { title: 'Cirrus', artist: 'Bonobo' }], related: [] }),
        };
        const book = createSuggestionBook({ db: memoryDb() });
        await book.load();
        const r = createRecommender({ library, kaona, db: memoryDb(), book, feedback: { artistScore: (a) => (a === 'Four Tet' ? 1 : 0), disliked: () => false }, fetchImpl: null });
        const ids = await r.next([OWN[0]]);
        assert.ok(ids.includes('sub:jf:baby'));
        const lines = explainLines(book.why('sub:jf:baby'), book.by('sub:jf:baby'), OWN[1]);
        assert.equal(lines[0].text, 'Après « Kerala » de Bonobo');
        assert.deepEqual(lines.filter((x) => x.kind === 'source').map((x) => x.name), ['Last.fm', 'Deezer'], 'Last.fm 2 × (1 − ¼) = 1.5 ≥ Deezer 1.5: the badge’s order for a tie');
        assert.equal(lines.find((x) => x.source === 'deezer').link, 'radio de Bonobo (trouvé par le titre)');
        assert.equal(lines.find((x) => x.source === 'lastfm').link, 'semblable à « Kerala »');
        assert.deepEqual(lines.find((x) => x.kind === 'feedback'), { kind: 'feedback', text: 'Tes « plus comme ça » sur Four Tet', points: '+0,75' });
        assert.equal(lines.find((x) => x.kind === 'total').points, '3,75');
        assert.equal(lines.find((x) => x.kind === 'origin').text, 'Dans ta bibliothèque (NAS)');
        // The sheet's items: to read, the points on the right.
        const items = whySheetItems(lines);
        assert.equal(items.length, lines.length);
        const lf = items.find((x) => x.label === 'Last.fm');
        assert.deepEqual([lf.sub, lf.trailing], ['semblable à « Kerala » · rang 2/2 · poids ×1', '+1,5']);
        assert.ok(items.every((x) => x.readonly), 'lines to read, no action');
    });

    await test('pourquoi ce titre: the card over a badge — a quarter second of hover, at once on keyboard focus, Escape, over the bar, the sheet on a click', async () => {
        setLangSetting('fr');
        await withDom({ hover: true }, async (doc) => {
            const opened = [];
            let statsAsked = 0;
            const off = setupWhyCard({ why: (id) => (id === 'x' ? CARD : null), by: (id) => (id === 'old' ? ['soundcloud'] : null), track: (id) => (id === 'x' ? T('x', 'Tycho', 'Awake') : null), open: (id) => opened.push(id), stats: () => { statsAsked++; } });
            try {
                const row = doc.createElement('div');
                let rowClicks = 0;
                row.addEventListener('click', () => { rowClicks++; });
                const pill = doc.createElement('span');
                pill.dataset.whyId = 'x';
                pill.textContent = 'Suggéré par Last.fm';
                pill._rect = { top: 760, bottom: 776, left: 1100, right: 1200, width: 100, height: 16 };
                row.append(pill);
                doc.body.append(row);
                const card = () => doc.body.querySelector('.k-why');

                doc.dispatch(pill, 'pointerover', { pointerType: 'mouse' });
                assert.equal(card(), null, 'not at once');
                await wait(300);
                const c = card();
                assert.ok(c && !c.hidden, 'shown after 250 ms');
                assert.equal(c.getAttribute('role'), 'tooltip');
                assert.equal(pill.getAttribute('aria-describedby'), c.getAttribute('id'));
                assert.match(c.textContent, /Pourquoi ce titre \?/);
                assert.match(c.textContent, /Après « Kerala » de Bonobo/);
                assert.match(c.textContent, /SoundCloud\+2,8liés à « Kerala » · rang 3\/30 · poids ×1,4/);
                assert.match(c.textContent, /Tes « plus comme ça » sur Tycho\+0,75Score total8,72/);
                assert.match(c.textContent, /Voir les scores des sources/);
                // Low on the screen (the bar): over it, kept in the screen.
                assert.ok(c.classList.contains('is-above'));
                assert.deepEqual([c.style.top, c.style.left], [`${760 - 200 - 8}px`, `${1280 - 300 - 8}px`]);

                doc.dispatch(doc.body, 'keydown', { key: 'Escape' });
                assert.ok(c.hidden, 'Escape closes it');
                assert.equal(pill.getAttribute('aria-describedby'), null);

                // (The fake DOM knows no :focus-visible: the card takes any focus then.)
                doc.dispatch(pill, 'focusin');
                assert.ok(!c.hidden, 'keyboard focus: at once');
                doc.dispatch(pill, 'focusout', { relatedTarget: null });
                assert.ok(c.hidden);

                // A click: the sheet, and the row does not play the song.
                doc.dispatch(pill, 'click');
                assert.deepEqual(opened, ['x']);
                assert.equal(rowClicks, 0, 'the row’s own click never comes');
                doc.dispatch(pill, 'keydown', { key: 'Enter' });
                assert.deepEqual(opened, ['x', 'x'], 'Enter too');

                // « Voir les scores des sources » (back on the badge with Tab: the sheet's focus given back opens none)
                doc.dispatch(doc.body, 'keydown', { key: 'Tab' });
                doc.dispatch(pill, 'focusin');
                const link = c.querySelector('.k-why__stats');
                doc.dispatch(link, 'click');
                assert.equal(statsAsked, 1);
                assert.ok(c.hidden);

                // A song of before: who, and the details next time.
                const old = doc.createElement('span');
                old.dataset.whyId = 'old';
                doc.body.append(old);
                doc.dispatch(old, 'focusin');
                assert.match(c.textContent, /Suggéré par SoundCloud\. Le détail sera noté pour les prochains titres suggérés\./);
                assert.equal(c.style.top, `${120 + 8}px`, 'high on the screen: under it');
                // Its badge gone (the queue drew again): the card goes too.
                old.remove();
                await wait(450);
                assert.ok(c.hidden);

                // A lane's chip: its first songs.
                const chip = doc.createElement('button');
                chip.dataset.lane = 'lastfm';
                chip._preview = [{ title: 'Awake', artist: 'Tycho' }];
                doc.body.append(chip);
                doc.dispatch(chip, 'pointerover', { pointerType: 'mouse' });
                await wait(300);
                assert.ok(!c.hidden);
                assert.equal(c.textContent, 'Last.fmAwakeTycho');
                doc.dispatch(chip, 'pointerout', { relatedTarget: doc.body });
                await wait(250);
                assert.ok(c.hidden, 'the pointer left: gone');

                // A finger: nothing (the phone has its sheet).
                doc.dispatch(pill, 'pointerover', { pointerType: 'touch' });
                await wait(300);
                assert.ok(c.hidden);
            } finally { off(); }
            assert.equal(doc.body.querySelector('.k-why'), null, 'cleaned up');
            assert.equal(doc.listeners.length, 0, 'no listener left');
        });
        // Without a mouse (a phone), a tap on a badge stays the row's.
        await withDom({ hover: false }, async (doc) => {
            const opened = [];
            const off = setupWhyCard({ why: () => CARD, open: (id) => opened.push(id) });
            try {
                const tag = doc.createElement('span');
                tag.dataset.whyId = 'x';
                doc.body.append(tag);
                doc.dispatch(tag, 'click');
                assert.deepEqual(opened, []);
            } finally { off(); }
        });
    });

    await test('suites au choix: the queue’s chips — one per lane with its count, the one playing lit, a click chooses, the radio’s others on their way', async () => {
        setLangSetting('fr');
        await withDom({}, async () => {
            const lanes = [{ key: 'radio', ids: ['a', 'b'], count: 2 }, { key: 'mix', ids: ['c', 'd', 'e'], count: 12 }, { key: 'lastfm', ids: ['d'], count: 1 }];
            const tracks = { a: T('a', 'Tycho', 'Awake'), d: T('d', 'Four Tet', 'Baby') };
            const chosen = [];
            const toasts = [];
            const el = laneChips({ lanes, current: 'mix', chosen: '', pending: false, radio: true }, { choose: (k) => { chosen.push(k); return k === 'lastfm' ? 1 : 0; }, resolve: (id) => tracks[id] || null, toast: (m) => toasts.push(m) });
            assert.equal(el.getAttribute('role'), 'group');
            assert.equal(el.querySelector('.reco-lanes__title').textContent, 'Choisir la suite');
            const chips = el.querySelectorAll('.reco-lane');
            assert.deepEqual(chips.map((c) => c.textContent), ['Artistes proches2', 'Mélange12', 'Last.fm1']);
            assert.deepEqual(chips.map((c) => c.getAttribute('aria-pressed')), ['false', 'true', 'false']);
            assert.ok(chips[1].classList.contains('is-on'));
            assert.deepEqual(chips[0]._preview, [{ title: 'Awake', artist: 'Tycho' }], 'its first songs, those known');
            chips[1].click();
            assert.deepEqual(chosen, [], 'the lane playing: nothing to do');
            chips[2].click();
            assert.deepEqual(chosen, ['lastfm']);
            assert.deepEqual(toasts, ['Suite : Last.fm, 1 titre']);
            chips[0].click();
            assert.deepEqual(toasts.at(-1), 'Rien de nouveau dans cette suite');
            assert.equal(el.querySelector('.reco-lanes__wait'), null);
            // One lane only: nothing to choose; a song's radio still working out its others: it says so.
            assert.equal(laneChips({ lanes: [lanes[0]], current: 'radio', pending: false }, {}), null);
            assert.equal(laneChips(null, {}), null);
            const pending = laneChips({ lanes: [lanes[0]], current: 'radio', pending: true, radio: true }, {});
            assert.equal(pending.querySelectorAll('.reco-lane').length, 0);
            assert.equal(pending.querySelector('.reco-lanes__wait').textContent, 'Les autres suites arrivent…');
            // The card's content, built alone.
            assert.match(whyCard(explainLines(CARD)).textContent, /^Pourquoi ce titre \?Après « Kerala » de Bonobo/);
        });
    });

    await test('suites au choix: viewQueue shows the chips of the context playing under « Ensuite », and the suggested rows’ badges open the card', async () => {
        setLangSetting('fr');
        await withDom({ hover: true }, async () => {
            const { viewQueue } = await import('../src/app/views.js');
            const tracks = new Map([T('a', 'Bonobo', 'Kerala'), T('b', 'Tycho', 'Awake'), T('c', 'Four Tet', 'Baby')].map((t) => [t.id, t]));
            const library = { getTrackSync: (id) => tracks.get(id) || null };
            const player = {
                queue: () => ({ now: 'a', queue: [], next: ['b', 'c'], ctx: { key: 'radio:a', name: 'Radio · Kerala', title: 'Radio · Kerala', run: 1 } }),
                state: () => ({ track: 'a', from: 'ctx', trackData: tracks.get('a'), ctx: { key: 'radio:a', run: 1 } }),
                getTrack: (id) => tracks.get(id) || null,
            };
            const book = { label: (id) => (id === 'c' ? 'Last.fm' : '') };
            const chosen = [];
            const autoplay = {
                choices: () => ({ lanes: [{ key: 'radio', ids: ['b'], count: 1 }, { key: 'mix', ids: ['c'], count: 1 }], current: 'radio', chosen: '', seed: { id: 'a' }, pending: false, radio: true }),
                choose: (k) => { chosen.push(k); return 1; },
            };
            const toasts = [];
            const page = viewQueue({ library, player, go: () => {}, toast: (m) => toasts.push(m), sleep: null, platform: null, book, autoplay });
            const lanes = page.querySelector('.reco-lanes');
            assert.ok(lanes, 'the chips are there');
            const section = lanes.parentNode;
            assert.equal(section.querySelector('.section__title').textContent, 'Ensuite dans « Radio · Kerala »');
            const chips = lanes.querySelectorAll('.reco-lane');
            assert.deepEqual(chips.map((c) => c.textContent), ['Artistes proches1', 'Mélange1']);
            chips[1].click();
            assert.deepEqual(chosen, ['mix']);
            assert.deepEqual(toasts, ['Suite : Mélange, 1 titre']);
            const tags = page.querySelectorAll('.reco-tag');
            assert.equal(tags.length, 1);
            assert.deepEqual([tags[0].dataset.whyId, tags[0].getAttribute('tabindex'), tags[0].textContent], ['c', '0', ' · ✦ Last.fm']);
            // A button (Space opens the sheet, not the play / pause shortcut), said as such.
            assert.equal(tags[0].getAttribute('role'), 'button');
            assert.equal(tags[0].getAttribute('aria-label'), 'Pourquoi ce titre ? · Suggéré par Last.fm');
            // No suite, no chips.
            const plain = viewQueue({ library, player, go: () => {}, toast: () => {}, sleep: null, platform: null, book, autoplay: null });
            assert.equal(plain.querySelector('.reco-lanes'), null);
        });
    });

    await test('pourquoi ce titre: on a touch screen the queue’s badge is no button (VoiceOver / TalkBack would say « Pourquoi ce titre ? » and play the row): its text only', async () => {
        setLangSetting('fr');
        await withDom({ hover: false }, async () => {
            const { viewQueue } = await import('../src/app/views.js');
            const tracks = new Map([T('a', 'Bonobo', 'Kerala'), T('c', 'Four Tet', 'Baby')].map((t) => [t.id, t]));
            const library = { getTrackSync: (id) => tracks.get(id) || null };
            const player = {
                queue: () => ({ now: 'a', queue: [], next: ['c'], ctx: { key: 'track:a', name: 'Kerala', title: 'Kerala', run: 1 } }),
                state: () => ({ track: 'a', from: 'ctx', trackData: tracks.get('a'), ctx: { key: 'track:a', run: 1 } }),
                getTrack: (id) => tracks.get(id) || null,
            };
            const book = { label: (id) => (id === 'c' ? 'Last.fm' : '') };
            const page = viewQueue({ library, player, go: () => {}, toast: () => {}, sleep: null, platform: null, book, autoplay: null });
            const tags = page.querySelectorAll('.reco-tag');
            assert.equal(tags.length, 1);
            assert.equal(tags[0].textContent, ' · ✦ Last.fm');
            assert.deepEqual([tags[0].getAttribute('role'), tags[0].getAttribute('tabindex'), tags[0].getAttribute('aria-label')], [null, null, null]);
        });
    });

    await test('pourquoi ce titre: the 👍 / 👎 line names the artist the engine weighed (a channel’s upload: the song’s artist, not the account)', async () => {
        setLangSetting('fr');
        const seed = T('sub:jf:seed', 'Bonobo', 'Kerala');
        const up = T('sub:sc:mc', 'Majestic Casual', 'Tycho - Awake', { service: 'soundcloud', source: 'soundcloud' });
        const scSeed = T('sub:sc:seed', 'Bonobo', 'Kerala', { service: 'soundcloud', source: 'soundcloud' });
        const all = new Map([seed, up, scSeed].map((t) => [t.id, t]));
        const library = {
            getTrackSync: (id) => all.get(id) || null, isPlayable: (t) => !!t, sourceLabel: (t) => (t.service === 'soundcloud' ? 'SoundCloud' : 'NAS'),
            searchCatalogs: async () => [{ kind: 'soundcloud', tracks: [scSeed] }], relatedTracks: async () => [up], instantMix: async () => [],
            findAlternativesSync: () => [], allLocalTracks: () => [], knownServerTracks: () => [seed],
        };
        // 👍 on Tycho, 👎 on the channel.
        const feedback = { artistScore: (a) => (a === 'Tycho' ? 1 : a === 'Majestic Casual' ? -1 : 0), disliked: () => false };
        const c = await createRecommender({ library, kaona: { isSignedIn: () => true }, db: memoryDb(), feedback, fetchImpl: null }).choices([seed]);
        const w = c.why['sub:sc:mc'];
        assert.deepEqual([w.fb, w.fa, w.own], [1, 'Tycho', false], 'weighed: Tycho, the song’s artist');
        assert.equal(explainLines(w, null, up).find((x) => x.kind === 'feedback').text, 'Tes « plus comme ça » sur Tycho', 'not « sur Majestic Casual »');
        assert.equal(explainLines({ ...CARD, fa: undefined }, null, up).find((x) => x.kind === 'feedback').text, 'Tes « plus comme ça » sur Majestic Casual', 'a card of before: the song’s first artist');
    });

    await test('pourquoi ce titre: the sheet’s lines are read out whole (points and score too), and are no buttons', async () => {
        setLangSetting('fr');
        const items = whySheetItems(explainLines(CARD));
        assert.ok(items.every((x) => x.readonly && !x.onclick), 'lines to read');
        await withDom({ hover: false }, async (doc, win) => {
            const { openActionSheet, closeActionSheet } = await import('../src/app/mobile.js');
            const had = { raf: globalThis.requestAnimationFrame, location: globalThis.location };
            let frame = null;
            Object.assign(globalThis, { requestAnimationFrame: (f) => { frame = f; }, location: { hash: '#/' } });
            win.addEventListener = () => {};
            try {
                let closed = 0;
                openActionSheet({ title: '', items, footer: { label: 'Voir les scores des sources', onclick: () => { closed++; } }, className: 'asheet--why' });
                const sheet = doc.body.querySelector('.asheet');
                const rows = sheet.querySelectorAll('.asheet__item');
                assert.equal(rows.length, items.length);
                assert.ok(rows.every((r) => r.tagName === 'DIV' && r.classList.contains('is-readonly')), 'no button for a line to read');
                const pts = sheet.querySelectorAll('.asheet__trailing');
                assert.ok(pts.length >= 5 && pts.every((x) => x.getAttribute('aria-hidden') == null), 'the points not hidden from a screen reader');
                const sc = rows.find((r) => /^✦SoundCloud/.test(r.textContent));
                assert.match(sc.textContent, /liés à « Kerala » · rang 3\/30 · poids ×1,4\+2,8$/, 'its points read with it');
                assert.match(rows.find((r) => /Score total/.test(r.textContent)).textContent, /Score total8,72$/);
                // Focus on the sheet itself (its lines then), not its foot.
                let focused = null;
                sheet.focus = () => { focused = sheet; };
                frame();
                assert.equal(focused, sheet);
                assert.equal(closed, 0);
                closeActionSheet({ restoreFocus: false });
                // The other sheets keep their buttons.
                openActionSheet({ title: '', items: [{ icon: '↳', label: 'Lire ensuite', trailing: '›', onclick: () => {} }] });
                const btn = doc.body.querySelectorAll('.asheet__item').at(-1);
                assert.equal(btn.tagName, 'BUTTON');
                assert.equal(btn.querySelector('.asheet__trailing').getAttribute('aria-hidden'), 'true');
                closeActionSheet({ restoreFocus: false });
            } finally { Object.assign(globalThis, { requestAnimationFrame: had.raf, location: had.location }); }
        });
    });

    await test('pourquoi ce titre: the card follows its badge — the bar’s pill now says another song, or none: it goes', async () => {
        setLangSetting('fr');
        await withDom({ hover: true }, async (doc) => {
            const other = { ...CARD, seed: { id: 's2', title: 'Cirrus', artist: 'Bonobo' } };
            const off = setupWhyCard({ why: (id) => (id === 'a' ? CARD : id === 'b' ? other : null) });
            try {
                const pill = doc.createElement('span');
                pill.dataset.whyId = 'a';
                doc.body.append(pill);
                const card = () => doc.body.querySelector('.k-why');
                doc.dispatch(pill, 'focusin');
                assert.match(card().textContent, /Après « Kerala »/);
                // The next song, suggested too: the same pill, another id (app.js paintSuggested).
                pill.dataset.whyId = 'b';
                await wait(450);
                assert.ok(card().hidden, 'not the card of the song before under the new badge');
                doc.dispatch(pill, 'focusin');
                assert.match(card().textContent, /Après « Cirrus »/);
                // A song not suggested: the pill hidden, still there.
                pill.hidden = true;
                await wait(450);
                assert.ok(card().hidden, 'no card without its badge');
            } finally { off(); }
        });
    });

    await test('pourquoi ce titre: a sheet opened from a badge and closed (Escape, its foot) gives the focus back without the card; Tab still shows it', async () => {
        setLangSetting('fr');
        await withDom({ hover: true }, async (doc) => {
            const opened = [];
            const off = setupWhyCard({ why: () => CARD, open: (id) => opened.push(id) });
            try {
                const pill = doc.createElement('span');
                pill.dataset.whyId = 'x';
                doc.body.append(pill);
                const card = () => doc.body.querySelector('.k-why');
                doc.dispatch(pill, 'click');
                assert.deepEqual(opened, ['x']);
                // The sheet closes (mobile.js): Escape caught by it, the focus back on the badge.
                doc.dispatch(pill, 'focusin');
                assert.ok(!card() || card().hidden, 'no card over the badge it came back to');
                doc.dispatch(pill, 'focusout', { relatedTarget: null });
                // The keyboard, later: Tab onto it.
                doc.dispatch(doc.body, 'keydown', { key: 'Tab' });
                doc.dispatch(pill, 'focusin');
                assert.ok(card() && !card().hidden, 'Tab: the card');
                doc.dispatch(pill, 'focusout', { relatedTarget: null });
                // Opened with Enter, Tab in the sheet, then closed: keyboard all along, the card.
                doc.dispatch(pill, 'keydown', { key: 'Enter' });
                assert.deepEqual(opened, ['x', 'x']);
                doc.dispatch(doc.body, 'keydown', { key: 'Tab' });
                doc.dispatch(pill, 'focusin');
                assert.ok(!card().hidden);
            } finally { off(); }
        });
    });

    await test('pourquoi ce titre: Italian and Portuguese say who named the artist without a wrong preposition (da gli, por os)', async () => {
        const gates = [['deezerRelated'], ['original'], ['lastfm', 'deezerRelated']];
        try {
            for (const [code, bad] of [['it', /\bda (gli|l’|il|la|i)\b/], ['pt', /\bpor (os|o|a|as)\b/]]) {
                await ensureLang(code);
                setLangSetting(code);
                for (const gate of gates) {
                    const text = oneLink('lbpeers', { k: 'near', artist: 'Bonobo', gate });
                    assert.ok(!bad.test(text), `${code}: « ${text} »`);
                }
            }
            setLangSetting('it');
            assert.match(oneLink('lbpeers', { k: 'near', artist: 'Bonobo', gate: ['deezerRelated'] }), /artista citato da: gli artisti correlati di Deezer$/);
        } finally { setLangSetting('fr'); }
    });

    await test('suites au choix: the toast « Choisir » shows over « en cours » (under the sheets); the ⓘ of « Suggéré par » is never cut by the « … »', async () => {
        const css = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        const z = (text, sel) => {
            const rules = [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(',').some((x) => x.trim() === sel));
            const zs = rules.map((m) => /z-index:\s*(\d+)/.exec(m[2])).filter(Boolean).map((m) => Number(m[1]));
            return zs.length ? zs.at(-1) : null;
        };
        const theme = css('src/theme.css');
        const npfs = z(css('packages/music-player/music-player.css'), '.mp-npfs');
        const sheets = z(css('src/mobile.css'), '.asheet-wrap');
        const act = z(theme, '.toast--act');
        assert.ok(npfs && sheets, 'the layers found');
        assert.ok(act > npfs && act < sheets, `.toast--act ${act}: over .mp-npfs ${npfs}, under .asheet-wrap ${sheets}`);
        const mobile = css('src/mobile.css');
        const info = [...mobile.matchAll(/([^{}]+)\{([^{}]*content:\s*'[^']*ⓘ[^']*'[^{}]*)\}/g)].map((m) => m[1].trim());
        assert.equal(info.length, 1);
        assert.ok(!/np-ctx__t/.test(info[0]), 'not in the line that ends in « … »: ' + info[0]);
        assert.match(info[0], /\.np-ctx\.is-why \.np-ctx__k::after$/);
    });

    await test('Creuser / Dig (30 nov.): DigDeeper opened on the song, its own page first, else artist and title; no Comparer any more', async () => {
        const { digDeeperUrl } = await import('../src/app/dig.js');
        const q = (u) => decodeURIComponent(new URL(u).searchParams.get('q'));
        assert.equal(q(digDeeperUrl({ title: 'Fly', artist: 'Uppermost' })), 'Uppermost Fly');
        assert.equal(new URL(digDeeperUrl({ title: 'Fly', artist: 'Uppermost' })).origin + new URL(digDeeperUrl({ title: 'Fly', artist: 'Uppermost' })).pathname, 'https://digdeeper.fm/similar');
        assert.equal(q(digDeeperUrl({ title: 'Fly', artist: 'Uppermost, Lemaitre', permalink: 'https://soundcloud.com/uppermost/fly' })), 'https://soundcloud.com/uppermost/fly', 'the very song');
        assert.equal(q(digDeeperUrl({ title: 'Kerala (Edit)', artist: 'Bonobo feat. X', pageUrl: 'https://open.spotify.com/track/1' })), 'Bonobo Kerala (Edit)', 'a Spotify page is not read by DigDeeper; the first artist');
        assert.equal(q(digDeeperUrl({ title: 'Yesterday (Remastered 2009)', artist: 'The Beatles' })), 'The Beatles Yesterday');
        assert.equal(digDeeperUrl({ artist: 'Nobody' }), null);
        assert.equal(digDeeperUrl(null), null);
        const root = new URL('../', import.meta.url);
        assert.ok(!existsSync(new URL('src/app/compare-view.js', root)), 'the Comparer page is gone');
        const mobile = readFileSync(new URL('src/app/mobile.js', root), 'utf8');
        assert.equal((mobile.match(/tr\('dig\.title'\)/g) || []).length, 2, 'in the song sheet and the now-playing sheet');
        assert.ok(!/compare\./.test(mobile) && !/'\/compare/.test(readFileSync(new URL('src/app/app.js', root), 'utf8')));
    });

    setLangSetting(lang);
}
