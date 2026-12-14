// The quality pill (track-info.js qualityBadge, the common one) fed by the
// native engine's word (Windows: `quality` on the audio element), and its
// place in the computer's bar (quality-badge.js): the labels, the colour
// (bit-perfect, lossless, lossy), the « Sortie » words, the pill in a fake
// player bar and its click to the technical sheet.
import assert from 'node:assert/strict';
import { qualityBadge, qualityRows, qualityTitle, qualityFields, normalizeCodec, khzLabel, usualRate, liveQuality, engineOut, playingOut, isBitPerfect, outputRows } from '../src/app/track-info.js';
import { setupQualityBadge, paintPill, makeQualityPill, playingTrack } from '../src/app/quality-badge.js';

// A DOM small enough for h() (dom.js) and the pill: elements with children,
// attributes, classes, listeners; querySelector by class or tag.
function fakeDom() {
    class El {
        constructor(tag) { this.tagName = String(tag).toUpperCase(); this.children = []; this.parentNode = null; this.attrs = new Map(); this.classes = new Set(); this.listeners = new Map(); this.textContent = ''; this.style = {}; this.dataset = {}; this.hidden = false; }
        get className() { return [...this.classes].join(' '); }
        set className(v) { this.classes = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
        get classList() {
            const c = this.classes;
            return { add: (...x) => x.forEach((k) => c.add(k)), remove: (...x) => x.forEach((k) => c.delete(k)), contains: (k) => c.has(k), toggle: (k, f) => { const on = f === undefined ? !c.has(k) : !!f; if (on) c.add(k); else c.delete(k); return on; } };
        }
        setAttribute(k, v) { this.attrs.set(k, String(v)); }
        getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
        removeAttribute(k) { this.attrs.delete(k); }
        set title(v) { this.setAttribute('title', v); }
        get title() { return this.getAttribute('title') || ''; }
        addEventListener(t, fn) { const l = this.listeners.get(t) || []; l.push(fn); this.listeners.set(t, l); }
        dispatch(t, ev = {}) { const e = { type: t, preventDefault() {}, stopPropagation() {}, ...ev }; for (const fn of this.listeners.get(t) || []) fn(e); }
        append(...nodes) { for (const n of nodes) { if (n == null) continue; const el = typeof n === 'string' ? Object.assign(new El('#text'), { textContent: n }) : n; if (el.parentNode) el.parentNode.children.splice(el.parentNode.children.indexOf(el), 1); el.parentNode = this; this.children.push(el); } }
        get lastElementChild() { return this.children[this.children.length - 1] || null; }
        contains(n) { return n === this || this.children.some((c) => c.contains(n)); }
        matches(sel) { const a = /^\[([\w-]+)="([^"]*)"\]$/.exec(sel); if (a) return this.attrs.get(a[1]) === a[2]; return sel.startsWith('.') ? this.classes.has(sel.slice(1)) : this.tagName === sel.toUpperCase(); }
        querySelector(sel) { const last = sel.trim().split(/\s+/).pop(); for (const c of this.children) { if (c.matches(last)) return c; const f = c.querySelector(sel); if (f) return f; } return null; }
        querySelectorAll(sel) { const last = sel.trim().split(/\s+/).pop(); const out = []; for (const c of this.children) { if (c.matches(last)) out.push(c); out.push(...c.querySelectorAll(sel)); } return out; }
        insertBefore(el, ref) { if (!ref || !this.children.includes(ref)) { this.append(el); return el; } if (el.parentNode) el.parentNode.children.splice(el.parentNode.children.indexOf(el), 1); el.parentNode = this; this.children.splice(this.children.indexOf(ref), 0, el); return el; }
        get nextElementSibling() { const p = this.parentNode; if (!p) return null; return p.children[p.children.indexOf(this) + 1] || null; }
        remove() { const p = this.parentNode; if (p) { p.children.splice(p.children.indexOf(this), 1); this.parentNode = null; } }
        replaceChildren(...nodes) { for (const c of this.children) c.parentNode = null; this.children = []; this.append(...nodes); }
    }
    const body = new El('body');
    return { body, createElement: (tag) => new El(tag), createTextNode: (s) => Object.assign(new El('#text'), { textContent: s }), querySelector: (s) => body.querySelector(s), querySelectorAll: (s) => body.querySelectorAll(s), El };
}

// Windows' engine (native_audio.rs) as the audio element says it.
const engine = (q) => ({ _audio: { quality: q, addEventListener: () => {} }, state: () => ({}) });

export async function qualityBadgeTests(test) {
    const flac = { id: 'sub:s1:1', title: 'Horizon', artist: 'A', codec: 'FLAC', sampleRate: 96000, bitDepth: 24, channels: 2, bitRate: 2304, lossless: true };
    const cd = { id: 'local:2', title: 'B', artist: 'A', suffix: 'flac', sampleRate: 44100, bitDepth: 16, channels: 2, bitRate: 900 };
    const mp3 = { id: 'sub:s1:3', title: 'C', artist: 'A', suffix: 'mp3', bitRate: 320 };
    const aac = { id: 'sc:4', title: 'D', artist: 'A', codec: 'AAC', bitRate: 160, lossless: false };
    const pill = (t, out) => qualityBadge(t, { out: engineOut(out, t && t.id) });

    await test('quality pill: labels, codecs and the track fields', () => {
        // The whole word, and its first part for a pill with no room (Lucas, 1 Nov.).
        assert.deepEqual(qualityBadge(flac), { text: 'FLAC 24/96 · 2304 kbps', short: 'FLAC 24/96', lossless: true, converted: false, bitPerfect: false });
        assert.equal(qualityBadge(cd).text, 'FLAC 16/44.1 · 900 kbps');
        assert.deepEqual(qualityBadge(mp3), { text: 'MP3 320 kbps', short: 'MP3 320 kbps', lossless: false, converted: false, bitPerfect: false });
        assert.equal(qualityBadge({ ...mp3, sampleRate: 44100 }).text, 'MP3 320 kbps · 44.1 kHz', 'a lossy file: its rate first, then the sample rate');
        assert.equal(qualityBadge(aac).text, 'AAC 160 kbps');
        assert.equal(qualityBadge({ codec: 'ALAC', sampleRate: 48000, bitDepth: 24 }).text, 'ALAC 24/48', 'no rate known: resolution alone');
        assert.equal(qualityBadge({ suffix: 'wav', sampleRate: 96000, bitDepth: 24 }).text, 'WAV 24/96');
        assert.equal(qualityBadge({ codec: 'OPUS', bitRate: 64 }).text, 'OPUS 64 kbps');
        assert.equal(qualityBadge({ codec: 'MP3' }).text, 'MP3', 'no rate known: the codec alone');
        // A server at a cap: « MP3 128 kbps · converti », the first part without the word.
        assert.deepEqual(qualityBadge({ ...flac, id: 'sub:s1:1' }, { capKbps: 128 }), { text: 'MP3 128 kbps · converti', short: 'MP3 128 kbps', lossless: false, converted: true, bitPerfect: false });
        assert.equal(qualityBadge({ title: 'x' }), null, 'no codec: no pill');
        assert.equal(qualityBadge({ suffix: 'hls' }), null, 'a stream container says nothing');
        assert.equal(qualityBadge(null), null);
        assert.equal(khzLabel(176400), '176.4');
        assert.equal(khzLabel(88200), '88.2');
        assert.equal(khzLabel(0), null);
        // Containers and MIME types to the codec's name.
        assert.equal(normalizeCodec('audio/mpeg'), 'MP3');
        assert.equal(normalizeCodec('audio/x-flac'), 'FLAC');
        assert.equal(normalizeCodec('m4a'), 'AAC');
        assert.equal(normalizeCodec('vorbis'), 'OGG');
        assert.equal(normalizeCodec('pcm_s24le'), 'WAV');
        assert.equal(normalizeCodec('wmav2'), 'WMA');
        assert.equal(normalizeCodec(''), null);
        // The fields a source's song gives (OpenSubsonic names included).
        const q = qualityFields({ suffix: 'flac', bitRate: 1000, samplingRate: 44100, bitDepth: 16, channelCount: 2 });
        assert.deepEqual(q, { codec: 'FLAC', bitRate: 1000, sampleRate: 44100, bitDepth: 16, channels: 2, lossless: true });
        assert.equal(qualityFields({ suffix: 'mp3' }).lossless, false);
        assert.equal(qualityFields({}).lossless, null);
    });

    await test('quality pill: the engine’s word, its rate rounded, a snapshot filled', () => {
        // A snapshot (a suggestion) without figures: the engine decoded the file.
        const bare = { id: 'sub:s1:9', title: 'N' };
        assert.equal(qualityBadge(bare), null, 'nothing known yet: no pill');
        assert.equal(pill(bare, { codec: 'flac', sampleRate: 44100, bitDepth: 24, channels: 2, out: { sampleRate: 44100, bitDepth: 32, exclusive: false } }).text, 'FLAC 24/44.1');
        assert.equal(pill(bare, { codec: 'flac', sampleRate: 44100, bitDepth: 24, kbps: 1020, out: { sampleRate: 44100, exclusive: false } }).text, 'FLAC 24/44.1 · 1020 kbps', 'the engine’s measured rate for a lossless file');
        // The whole file's count (tags, padding): the usual rate.
        assert.equal(usualRate(321), 320);
        assert.equal(usualRate(162), 160);
        assert.equal(usualRate(245), 245, 'a VBR file’s own rate');
        assert.equal(pill({ id: 'x:1' }, { codec: 'mp3', kbps: 321, sampleRate: 44100, out: { sampleRate: 44100, exclusive: true } }).text, 'MP3 320 kbps · 44.1 kHz');
        // The engine's names in the pill's (the iPhone's): bits, fileRate, outRate.
        const o = engineOut({ codec: 'flac', sampleRate: 96000, bitDepth: 24, channels: 2, kbps: 2304, lossless: true, out: { sampleRate: 96000, bitDepth: 24, exclusive: true, device: 'M-Audio' } }, 'a');
        assert.deepEqual(o, { trackId: 'a', codec: 'flac', bits: 24, fileRate: 96000, channels: 2, kbps: 2304, lossless: true, outRate: 96000, outBits: 24, exclusive: true, routeName: 'M-Audio' });
        const ios = { trackId: 'a', codec: 'flac', bits: 24, fileRate: 96000, route: 'usb', outRate: 96000 };
        assert.equal(engineOut(ios, 'b'), ios, 'the iPhone’s reading as it is');
        assert.equal(engineOut(null), null);
        // What the output does: the native engine's word first, else the Web Audio graph.
        assert.deepEqual(liveQuality({ _audio: { quality: { out: { sampleRate: 96000, exclusive: true } } } }, { sampleRate: () => 48000 }), { out: { sampleRate: 96000, exclusive: true } });
        assert.deepEqual(liveQuality({ _audio: {} }, { sampleRate: () => 48000 }), { out: { sampleRate: 48000, exclusive: false } });
        assert.equal(liveQuality(null, { sampleRate: () => null }), null);
        assert.equal(playingOut(engine({ codec: 'mp3', out: { sampleRate: 44100 } }), null, 'z').trackId, 'z', 'the engine speaks of the song playing');
    });

    await test('quality pill: bit-perfect only when lossless, exclusive and at the file’s rate', () => {
        const bp = pill(flac, { codec: 'flac', sampleRate: 96000, bitDepth: 24, out: { sampleRate: 96000, bitDepth: 32, exclusive: true } });
        assert.equal(bp.bitPerfect, true);
        assert.equal(bp.text, 'FLAC 24/96 · 2304 kbps');
        assert.equal(pill(flac, { codec: 'flac', sampleRate: 96000, bitDepth: 24, out: { sampleRate: 96000, bitDepth: 32, exclusive: false } }).bitPerfect, false, 'the mixer: not green');
        assert.equal(pill(flac, { codec: 'flac', sampleRate: 96000, out: { sampleRate: 48000, exclusive: true } }).bitPerfect, false, 'resampled: not bit-perfect');
        assert.equal(pill(flac, { codec: 'flac', sampleRate: 96000, bitDepth: 24, out: { sampleRate: 96000, bitDepth: 16, exclusive: true } }).bitPerfect, false, '16 bits out of 24: not bit-perfect');
        assert.equal(pill(mp3, { codec: 'mp3', sampleRate: 44100, out: { sampleRate: 44100, exclusive: true } }).bitPerfect, false, 'a lossy file is never bit-perfect');
        assert.equal(qualityBadge(flac, { out: engineOut({ codec: 'flac', sampleRate: 96000, out: { sampleRate: 96000, exclusive: true } }, 'other') }).bitPerfect, false, 'another song’s reading is ignored');
        assert.equal(isBitPerfect({ sampleRate: 44100 }, { exclusive: true, outRate: 44100 }), true);
        assert.equal(isBitPerfect({ sampleRate: 44100 }, { outRate: 44100 }), false, 'the iPhone does not say exclusive');
        // The « Sortie » words and the tooltip.
        const out = engineOut({ codec: 'flac', sampleRate: 96000, bitDepth: 24, out: { sampleRate: 96000, bitDepth: 32, exclusive: true } }, flac.id);
        assert.equal(qualityTitle(flac, out), 'FLAC · Sans perte · 24 bits · 96 kHz · stéréo · 2304 kbps → sortie 32 bits · 96 kHz · bit-perfect');
        const mixed = engineOut({ out: { sampleRate: 44100, bitDepth: 32, exclusive: false, mixer: 'Windows' } }, flac.id);
        assert.match(qualityTitle(flac, mixed), /→ sortie 32 bits · 44,1 kHz · mélangeur Windows$/);
        assert.equal(qualityTitle(flac, null), 'FLAC · Sans perte · 24 bits · 96 kHz · stéréo · 2304 kbps', 'no output known: the file alone');
        const rows = outputRows(out, qualityFields(flac));
        assert.deepEqual(rows.map((r) => r.label), ['Fichier lu', 'Sortie']);
        assert.equal(rows[1].value, '32 bits · 96 kHz · bit-perfect');
        assert.equal(outputRows(engineOut({ out: { sampleRate: 96000, exclusive: true } }, 'a'), { sampleRate: 96000, bitDepth: 24 })[0].value, '96 kHz · bit-perfect', 'the track’s rate when the engine leaves it out');
    });

    await test('quality pill: the sheet behind it (codec, resolution, channels, rate, size, output)', () => {
        const rows = qualityRows({ ...flac, fileSize: 15 * 1024 * 1024 }, engineOut({ out: { sampleRate: 44100, bitDepth: 32, exclusive: false, mixer: 'Windows' } }, flac.id));
        assert.deepEqual(rows.map((r) => [r.key, r.label, r.value]), [
            ['codec', 'Codec', 'FLAC · Sans perte'],
            ['resolution', 'Résolution', '24 bits · 96 kHz'],
            ['channels', 'Canaux', 'stéréo'],
            ['bitrate', 'Débit', '2 304 kbps'],
            ['size', 'Taille du fichier', '15.00 Mo'],
            ['output', 'Sortie', '32 bits · 44,1 kHz · mélangeur Windows'],
        ]);
        const bp = qualityRows(flac, engineOut({ codec: 'flac', sampleRate: 96000, bitDepth: 24, out: { sampleRate: 96000, bitDepth: 24, exclusive: true, device: 'M-Audio' } }, flac.id));
        assert.equal(bp.at(-1).value, 'M-Audio · 24 bits · 96 kHz · bit-perfect');
        // Nothing known about the output: the page plays, so the system's mixer.
        const plain = qualityRows(mp3, null);
        assert.equal(plain[0].value, 'MP3 · avec perte');
        assert.match(plain.at(-1).value, /^mélangeur /);
        assert.ok(!plain.some((r) => r.key === 'resolution' || r.key === 'size'), 'unknown rows are left out');
        assert.equal(qualityRows({ title: 'x' }), null);
        assert.equal(qualityRows(null), null);
        // Another song's reading is not this one's.
        assert.match(qualityRows(flac, engineOut({ out: { sampleRate: 96000, exclusive: true } }, 'other')).at(-1).value, /^mélangeur /);
    });

    await test('quality pill: in the computer’s bar, its click and the alternative', () => {
        const prevDoc = globalThis.document;
        const prevMo = globalThis.MutationObserver;
        const doc = fakeDom();
        globalThis.document = doc;
        globalThis.MutationObserver = undefined;
        try {
            const bar = doc.createElement('div');
            bar.className = 'mp-bar';
            const txt = doc.createElement('div');
            txt.className = 'mu-np__txt';
            const via = doc.createElement('button');
            via.className = 'k-via';
            txt.append(via);
            const acts = doc.createElement('span');
            acts.className = 'mu-np__acts';
            const like = doc.createElement('button');
            like.setAttribute('data-mu', 'like-current');
            acts.append(like);
            bar.append(txt, acts);
            doc.body.append(bar);
            const tracks = new Map([[flac.id, flac], [mp3.id, mp3], [cd.id, cd]]);
            let st = { track: null, trackData: null, playing: false };
            const player = { state: () => st, getTrack: () => null, _audio: {} };
            const opened = [];
            let repaints = 0;
            const badge = setupQualityBadge({ bar, getPlayer: () => player, getAudioOut: () => ({ sampleRate: () => 48000 }), library: { getTrackSync: (id) => tracks.get(id) || null }, openInfo: (t) => opened.push(t.id), onQuality: () => repaints++ });
            assert.equal(badge.paint(st), null, 'nothing playing: no pill shown');
            const el = acts.querySelector('.np-fmt');
            assert.ok(el, 'the common pill is among the bar’s buttons');
            assert.equal(txt.querySelector('.np-fmt'), null, 'no longer under the title');
            assert.ok(el.classes.has('np-fmt--bar'), 'the bar’s look');
            assert.equal(el.hidden, true);
            assert.equal(el.nextElementSibling, like, 'just left of the heart (Lucas, 4 nov.)');
            st = { track: flac.id, trackData: { id: flac.id }, playing: true };
            const d = badge.paint(st);
            assert.equal(d.text, 'FLAC · 24 bits · 96 kHz · 2304 kbps');
            assert.equal(el.hidden, false);
            assert.equal(el.textContent, 'FLAC · 24 bits · 96 kHz · 2304 kbps');
            assert.ok(el.classes.has('is-lossless'));
            assert.ok(!el.classes.has('is-bitperfect'));
            assert.equal(el.getAttribute('role'), 'button');
            assert.equal(el.getAttribute('tabindex'), '0');
            assert.match(el.title, /mélangeur/, 'the Web Audio graph: the system’s mixer');
            el.dispatch('click');
            el.dispatch('keydown', { key: 'Enter' });
            el.dispatch('keydown', { key: 'x' });
            assert.deepEqual(opened, [flac.id, flac.id], 'a click or Enter opens the sheet of the song playing');
            // The player's track with an alternative standing for it: the copy's quality.
            st = { track: mp3.id, trackData: { id: mp3.id, via: { id: cd.id, label: 'Dossier' } }, playing: true };
            assert.equal(badge.paint(st).text, 'FLAC · 16 bits · 44.1 kHz · 900 kbps');
            assert.equal(playingTrack(st, { getTrackSync: (id) => tracks.get(id) || null }).id, cd.id);
            // The bar redrawn: the pill comes back at the next paint.
            acts.replaceChildren(like);
            assert.equal(acts.querySelector('.np-fmt'), null);
            badge.paint(st);
            assert.ok(acts.querySelector('.np-fmt'));
            // Something without a codec: hidden again, nothing left in it.
            st = { track: 'yt:1', trackData: { id: 'yt:1', title: 'Y' }, playing: true };
            assert.equal(badge.paint(st), null);
            assert.equal(acts.querySelector('.np-fmt').hidden, true);
            assert.equal(acts.querySelector('.np-fmt').textContent, '');
            // The native engine's word when the card gets the file as it is: green.
            const listeners = [];
            player._audio = { quality: { codec: 'flac', sampleRate: 96000, bitDepth: 24, out: { sampleRate: 96000, bitDepth: 24, exclusive: true } }, addEventListener: (t, fn) => listeners.push([t, fn]) };
            st = { track: flac.id, trackData: { id: flac.id }, playing: true };
            assert.equal(badge.paint(st).bitPerfect, true);
            const green = acts.querySelector('.np-fmt');
            assert.ok(green.classes.has('is-bitperfect'));
            assert.match(green.title, /bit-perfect$/);
            // Its 'quality' event repaints the bar and « en cours ».
            assert.equal(listeners.length, 1);
            listeners[0][1]();
            assert.equal(repaints, 1);
            // The full screen's pill (mobile.js paintQuality) is painted the same way.
            const np = makeQualityPill(() => opened.push('np'), 'np-fmt');
            assert.equal(paintPill(np, qualityBadge(flac)).text, 'FLAC 24/96 · 2304 kbps');
            assert.equal(np.hidden, false);
            assert.equal(paintPill(np, null), null);
            assert.equal(np.hidden, true);
            np.dispatch('click');
            assert.equal(opened.at(-1), 'np');
        } finally {
            globalThis.document = prevDoc;
            globalThis.MutationObserver = prevMo;
        }
    });

    // Lucas, 6 nov.: a song sent to the computer by Kaona Connect, known there
    // by a snapshot only (no codec, no kbps) and played by the page (no engine
    // word): its server is asked, then the pill says it, as when it is played here.
    await test('quality pill: a song known by its snapshot asks its server', async () => {
        const prevDoc = globalThis.document;
        const prevMo = globalThis.MutationObserver;
        const doc = fakeDom();
        globalThis.document = doc;
        globalThis.MutationObserver = undefined;
        try {
            const bar = doc.createElement('div');
            bar.className = 'mp-bar';
            const acts = doc.createElement('span');
            acts.className = 'mu-np__acts';
            const like = doc.createElement('button');
            like.setAttribute('data-mu', 'like-current');
            acts.append(like);
            bar.append(acts);
            doc.body.append(bar);
            const stub = { id: 'sub:jf:9', source: 'sub', serverId: 'jf', title: 'Horizon', artist: 'A' };
            const asked = [];
            const library = {
                getTrackSync: (id) => (id === stub.id ? stub : null),
                serverById: (id) => (id === 'jf' ? { id: 'jf', kind: 'jellyfin' } : null),
                sourceLabel: () => 'my-nas',
                fillQuality: async (id) => { asked.push(id); Object.assign(stub, qualityFields({ codec: 'FLAC', sampleRate: 44100, bitDepth: 16, bitRate: 1000 })); return true; },
            };
            const st = { track: stub.id, trackData: { id: stub.id }, playing: true };
            const player = { state: () => st, getTrack: () => null, _audio: {} };
            let repaints = 0;
            const badge = setupQualityBadge({ bar, getPlayer: () => player, library, openInfo: () => {}, onQuality: () => repaints++ });
            assert.equal(badge.paint(st), null, 'nothing known yet');
            assert.deepEqual(asked, [stub.id], 'its server is asked');
            await new Promise((r) => setTimeout(r, 0));
            assert.equal(acts.querySelector('.np-fmt').textContent, 'FLAC · 16 bits · 44.1 kHz · 1000 kbps');
            assert.equal(repaints, 1, '« en cours » follows');
            // A service's song (SoundCloud) is not asked: its quota is not spent on it.
            const sc = { id: 'sub:sc:1', source: 'sub', serverId: 'sc', title: 'S', artist: 'A' };
            library.getTrackSync = (id) => (id === sc.id ? sc : null);
            library.serverById = () => ({ id: 'sc', kind: 'soundcloud' });
            badge.paint({ track: sc.id, trackData: { id: sc.id }, playing: true });
            assert.deepEqual(asked, [stub.id]);
            // Gone with the test: a later change of language repaints nothing here.
            library.getTrackSync = () => null;
        } finally {
            globalThis.document = prevDoc;
            globalThis.MutationObserver = prevMo;
        }
    });
}
