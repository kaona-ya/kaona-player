// Where the sound goes and how it sounds, in the desktop app: the output
// (headphones, speakers, a USB DAC…) and a ten-band equalizer. Both are
// settings of this computer, kept in localStorage, never synced: another
// device has other outputs and other ears. Only the presets one saved under a
// name follow the Kaolu Account (account-prefs.js copies them, by name): which one
// is on, and whether the equalizer is, stay this device's.
//
// The output is the element's setSinkId, or the AudioContext's once the
// graph exists (the equalizer, the reverb or « Stretched » built it). The equalizer is Web Audio between the player's <audio>
// and the speakers: element → ten peaking filters → preamp → output. Once the
// element is in the graph it stays there for the session (Web Audio cannot
// let it go), so « off » sets every band to 0 dB, which leaves the sound as is.
//
// The same graph carries the desktop's speed and effects (graph()):
//   element → elGain ┐
//   inp ─────────────┴→ filters → preamp (bus) → tail → meter → output
// elGain mutes the element when « Stretched » plays its own audio into inp
// (so the equalizer still applies to it); the reverb takes the bus and comes
// back on the meter, beside tail, which is the direct level. All three gains
// rest at 1: a graph nobody touches sounds like the equalizer alone.
//
// Web Audio hears only what CORS lets it: Kaona's own files (asset.localhost),
// blob: (hls.js, the silent clock of YouTube and Spotify), Jellyfin and
// Uppwind (CORS « * »). Any other server's stream goes through the app's
// relay (src-tauri/src/proxy.rs) once the graph exists.
//
// On Android and the iPhone the sound is the phone's own (ExoPlayer,
// AVPlayer, native-audio.js): the same ten bands go to the phone's equalizer
// on that player (KaonaEq.kt, KaonaAudio.swift), the output stays the
// system's (the « Sortie audio » button, AirPlay).
//
// Windows gives the outputs' names only to a page allowed the microphone:
// « Afficher les noms » asks once, stops the microphone at once, and the
// names stay known (WebView2 keeps the permission).

import { createFmStage } from './fm-stage.js';
import { directOnly } from './live-radios.js';
import { t } from './i18n.js';
import { localChanged, onAccountApplied } from './prefs-bus.js';
import {
    FREQ_COUNT, flatCurve, fit10, curveFromGains,
    defaultNodes, curveFromNodes, glueCurve, glueStep, SIGNATURE_CURVES, freqAt,
} from './eq-core.js';

export const EQ_BANDS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const EQ_PRESETS = {
    flat: { get label() { return t('audioOutput.preset.flat'); }, gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
    bass: { get label() { return t('audioOutput.preset.bass'); }, gains: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0] },
    treble: { get label() { return t('audioOutput.preset.treble'); }, gains: [0, 0, 0, 0, 0, 0, 2, 4, 5, 6] },
    loudness: { get label() { return t('audioOutput.preset.loudness'); }, gains: [5, 4, 2, 0, -1, -1, 0, 2, 4, 5] },
    vocal: { get label() { return t('audioOutput.preset.vocal'); }, gains: [-2, -2, -1, 0, 2, 4, 4, 2, 0, -1] },
    electronic: { get label() { return t('audioOutput.preset.electronic'); }, gains: [5, 4, 1, 0, -2, 0, 1, 2, 4, 5] },
    acoustic: { get label() { return t('audioOutput.preset.acoustic'); }, gains: [3, 3, 2, 1, 1, 1, 2, 3, 2, 1] },
    night: { get label() { return t('audioOutput.preset.night'); }, gains: [-6, -5, -3, -1, 0, 0, 0, 0, -1, -2] },
    // Uppwind's « Signature » (the Studio's Uppermost Master chain), its curve
    // only: the mids a touch lower, presence up, the very top softened.
    signature: { get label() { return t('audioOutput.preset.signature'); }, gains: [0, 0, -1, -1, -1, 0, 1, 1, 0, -1] },
    warm: { get label() { return t('audioOutput.preset.warm'); }, gains: [3.5, 4, 3, 1.5, 0, -0.5, -1, -1.5, -2, -2.5] },
    air: { get label() { return t('audioOutput.preset.air'); }, gains: [1, 1, 0, 0, 0, 0.5, 1.5, 3, 4, 4.5] },
    club: { get label() { return t('audioOutput.preset.club'); }, gains: [5, 5.5, 2, -2, -1, 0, 1, 2, 3, 3] },
    smile: { get label() { return t('audioOutput.preset.smile'); }, gains: [4, 4, 1.5, -1, -2.5, -2.5, -1, 1.5, 3.5, 4] },
};
const MAX_DB = 12;
const OUT_KEY = 'kaona:audio-output';
const EQ_KEY = 'kaona:eq';
const EQ_PRESETS_KEY = 'kaona:eq-user-presets';

const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const clampDb = (g) => Math.max(-MAX_DB, Math.min(MAX_DB, Number(g) || 0));

/// Whether Web Audio may hear `url` as it is (no relay needed).
export function corsClean(url, { okOrigins = new Set(), here = (typeof location !== 'undefined' ? location.origin : '') } = {}) {
    let u;
    try { u = new URL(url, here || undefined); } catch { return true; }
    if (u.protocol === 'blob:' || u.protocol === 'data:' || u.protocol === 'asset:') return true;
    if (u.hostname === 'asset.localhost' || u.hostname === 'kaonaproxy.localhost' || u.protocol === 'kaonaproxy:') return true;
    if (u.origin === here) return true;
    return okOrigins.has(u.origin);
}

/// The relay's address for `url` (Windows serves custom schemes as
/// http://<scheme>.localhost; Linux has its own server, `media`: platform.mediaBase).
export function relayUrl(url, { headers = null, windows = true, media = '' } = {}) {
    const base = media ? media + '/r' : windows ? 'http://kaonaproxy.localhost/' : 'kaonaproxy://localhost/';
    return base + '?u=' + encodeURIComponent(url) + (headers ? '&h=' + encodeURIComponent(JSON.stringify(headers)) : '');
}

/// A live radio's address through Windows's local relay (live_relay.rs, `base`: platform.liveBase): the
/// custom scheme's relay holds an answer whole before handing it over, and a radio never ends.
export function liveRelayUrl(url, base) {
    return base + '/r?u=' + encodeURIComponent(url);
}

/// The preamp that keeps the loudest boosted band from clipping.
export const preampFor = (gains) => Math.pow(10, -Math.max(0, ...gains.map(clampDb)) / 20);

/// Bit-perfect (Windows' engine): the bar's volume and mute stay greyed at
/// 100 %, the level is set on the card. Run at each paint of the bar (app.js
/// onBarPaint): the player draws its controls again.
export function lockBarVolume(bar) {
    const vol = bar && typeof bar.querySelector === 'function' ? bar.querySelector('.mu-vol') : null;
    if (!vol) return false;
    const title = t('bitPerfect.volumeLocked');
    for (const el of vol.querySelectorAll('button, input')) {
        if (!el.disabled) el.disabled = true;
        if (el.title !== title) el.title = title;
    }
    vol.classList.add('is-disabled');
    vol.setAttribute('aria-disabled', 'true');
    return true;
}

export function createAudioOutput({ platform, library, toast = () => {}, AudioCtx = (typeof AudioContext !== 'undefined' ? AudioContext : null), isLive = () => false }) {
    let audio = null;
    let stream = null;       // stream-element's api (setRoute)
    let ctx = null;
    let reloading = null;    // { src, t, playing } of reloadCurrent (relayAfterCorsError)
    let filters = [];
    let preamp = null;
    let elGain = null;       // the element's way in, muted while something else plays
    let inp = null;          // generated audio's way in (before the equalizer)
    let tail = null;         // the direct level, after the preamp
    let meter = null;        // what reaches the output, for level()
    let glueNodes = null;    // { input, output, comp, mk, wired, timer } when Glue is used
    let fmStage = null;      // fm-stage.js, when FM is used
    let stages = [];         // what stands between the preamp and the tail: Glue, FM
    let ab = false;          // A/B flat comparison toggle (session only)
    let out = platform.systemOutputs ? { id: '', label: '' } : read(OUT_KEY, { id: '', label: '' });
    const storedEq = read(EQ_KEY, {});
    let eq = {
        on: false,
        preset: 'flat',
        gains: EQ_PRESETS.flat.gains.slice(),
        glue: false,
        fm: false,
        mode: 'draw',
        curve: null,
        nodes: null,
        ...storedEq,
    };
    eq.gains = EQ_BANDS.map((_, i) => clampDb(eq.gains && eq.gains[i]));
    eq.glue = !!eq.glue;
    eq.fm = !!eq.fm;
    eq.mode = eq.mode === 'nodes' || eq.mode === 'sliders' ? eq.mode : 'draw';
    if (!Array.isArray(eq.curve) || eq.curve.length !== FREQ_COUNT) {
        eq.curve = SIGNATURE_CURVES[eq.preset]
            ? SIGNATURE_CURVES[eq.preset].slice()
            : curveFromGains(eq.gains);
    }
    if (!Array.isArray(eq.nodes) || !eq.nodes.length) {
        eq.nodes = defaultNodes();
    }
    let userPresets = Array.isArray(read(EQ_PRESETS_KEY, null)) ? read(EQ_PRESETS_KEY, []) : [];
    const listeners = new Set();
    const changed = () => { for (const f of listeners) { try { f(); } catch { /* ignore */ } } };
    // The presets saved on another device arrived (account-prefs.js wrote them): the
    // list is read again; the one that was on and is gone leaves its curve as « custom ».
    onAccountApplied(EQ_PRESETS_KEY, () => {
        userPresets = Array.isArray(read(EQ_PRESETS_KEY, null)) ? read(EQ_PRESETS_KEY, []) : [];
        if (String(eq.preset).startsWith('user:') && !userPresets.some((p) => p.id === eq.preset)) { eq.preset = 'custom'; write(EQ_KEY, eq); }
        changed();
    });

    const desktop = platform.kind === 'tauri' && !platform.mobile;
    // The Mac's WebKit has no mediaDevices to list the outputs: Rust lists
    // the Mac's (CoreAudio) and choosing one changes the Mac's output
    // (platform.systemOutputs). Nothing kept here: the Mac remembers it.
    const sys = (desktop && platform.systemOutputs) || null;
    const canOutput = () => !!audio && !audio.__native && (!!sys || (typeof audio.setSinkId === 'function' && !!(navigator.mediaDevices && navigator.mediaDevices.enumerateDevices)));
    // Android: the native engine's own equalizer (platform.audioCommand 'eq').
    const nativeEq = () => !!audio && !!audio.__native && (platform.os === 'android' || platform.os === 'ios') && typeof platform.audioCommand === 'function';
    // Web Audio between the element and the speakers: the desktop only.
    const canGraph = () => desktop && !!AudioCtx && !!audio && !audio.__native;
    const canEq = () => canGraph() || nativeEq();

    // ----- Output -------------------------------------------------------------

    async function outputs() {
        if (sys) {
            const list = (await sys.list()).map((d) => ({ id: d.id, label: d.label, airplay: !!d.airplay, current: !!d.current }));
            const cur = list.find((d) => d.current);
            out = cur ? { id: cur.id, label: cur.label } : { id: '', label: '' };
            return { named: true, system: true, list };
        }
        if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return { named: false, list: [] };
        const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput');
        const named = list.some((d) => d.label);
        return {
            named,
            list: list
                // « default » and « communications » are Windows' own choices, shown once as « Par défaut ».
                .filter((d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
                .map((d) => ({ id: d.deviceId, label: d.label || t('audioOutput.unnamed') })),
        };
    }

    async function unlockNames() {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        for (const t of s.getTracks()) t.stop();
    }

    async function applySink(id) {
        if (ctx && typeof ctx.setSinkId === 'function') await ctx.setSinkId(id || '');
        else if (canOutput()) await audio.setSinkId(id || '');
    }

    async function setOutput(id, label = '') {
        if (sys) {
            if (!id) return;
            await sys.set(id);
            out = { id, label };
            changed();
            return;
        }
        await applySink(id);
        out = { id: id || '', label: id ? label : '' };
        write(OUT_KEY, out);
        changed();
    }

    // The chosen output unplugged: back to Windows' default, said once.
    async function checkGone() {
        if (!out.id || sys) return;
        const { list } = await outputs().catch(() => ({ list: [] }));
        if (list.some((d) => d.id === out.id)) return;
        const was = out.label;
        await setOutput('').catch(() => {});
        toast(t('audioOutput.unplugged', { name: was || t('audioOutput.chosenOutput') }), 5000);
    }

    // ----- Equalizer ----------------------------------------------------------

    function okOrigins() {
        const set = new Set();
        for (const s of (library && library.servers) || []) {
            if ((s.kind === 'jellyfin' || s.kind === 'uppwind') && s.url) { try { set.add(new URL(s.url).origin); } catch { /* odd url */ } }
        }
        // Linux: the app's own server (files, relay) answers with CORS.
        if (platform.mediaBase) { try { set.add(new URL(platform.mediaBase).origin); } catch { /* odd url */ } }
        // Windows: the live radios' relay answers with CORS too.
        if (platform.liveBase) { try { set.add(new URL(platform.liveBase).origin); } catch { /* odd url */ } }
        return set;
    }
    // A live radio (live-view.js) on Windows: relayed as it comes (Lucas, 21 Nov.: with the equalizer on, a
    // radio never started; the custom scheme's relay waited for the end of a stream that has none).
    const liveSrc = (url) => { try { return !!isLive(url); } catch { return false; } };
    const liveVia = (url) => (platform.liveBase && liveSrc(url) ? liveRelayUrl(url, platform.liveBase) : '');

    /// What a fetch from the page (or the element) should ask to read `url`:
    /// the relay for a server Web Audio may not hear, `url` itself otherwise.
    function routeUrl(url, s = null) {
        if (!desktop || directOnly(url) || corsClean(url, { okOrigins: okOrigins() })) return url;
        return liveVia(url) || relayUrl(url, { headers: s && s.headers, windows: platform.os === 'windows', media: platform.mediaBase });
    }

    function build() {
        if (nativeEq()) return false;
        if (ctx || !canGraph()) return !!ctx;
        // From now on the element asks with CORS, and the relay takes the others.
        audio.crossOrigin = 'anonymous';
        if (stream && stream.setRoute) stream.setRoute(routeUrl);
        let src;
        try {
            ctx = new AudioCtx({ latencyHint: 'playback' });
            src = ctx.createMediaElementSource(audio);
        } catch (e) {
            // No graph after all (an element already taken, no audio device):
            // the next call may try again, nothing half-built stays.
            console.warn('[audio] graphe impossible :', (e && e.message) || e);
            try { if (ctx && ctx.close) ctx.close(); } catch { /* ignore */ }
            ctx = null;
            return false;
        }
        const unity = () => { const g = ctx.createGain(); g.gain.value = 1; return g; };
        elGain = unity();
        inp = unity();
        filters = EQ_BANDS.map((f, i) => {
            const b = ctx.createBiquadFilter();
            b.type = i === 0 ? 'lowshelf' : i === EQ_BANDS.length - 1 ? 'highshelf' : 'peaking';
            b.frequency.value = f;
            b.Q.value = 1.1;
            b.gain.value = 0;
            return b;
        });
        preamp = ctx.createGain();
        tail = unity();
        src.connect(elGain);
        elGain.connect(filters[0]);
        inp.connect(filters[0]);
        for (let i = 1; i < filters.length; i++) filters[i - 1].connect(filters[i]);
        filters[filters.length - 1].connect(preamp);
        preamp.connect(tail);
        meter = ctx.createAnalyser();
        meter.fftSize = 2048;
        if (typeof meter.getFloatFrequencyData === 'function') {
            try {
                meter.fftSize = 8192;
                meter.smoothingTimeConstant = 0.78;
                meter.minDecibels = -90;
                meter.maxDecibels = -10;
            } catch { /* fallback 2048 */ }
        }
        tail.connect(meter);
        meter.connect(ctx.destination);
        // The page's audio starts only from a touch, a key or a play.
        const resume = () => { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); };
        audio.addEventListener('play', resume);
        document.addEventListener('pointerdown', resume, true);
        document.addEventListener('keydown', resume, true);
        resume();
        if (out.id && !sys) applySink(out.id).catch(() => {});
        // Before the player's own listener (capture runs first on the element).
        audio.addEventListener('error', relayAfterCorsError, true);
        reloadCurrent();
        return true;
    }

    // In CORS mode the element errs at once on a server that sends no CORS
    // headers for this song, even one taken for CORS-clean (Jellyfin
    // redirecting a song it converts, say): the player would take it for
    // unplayable and the fallback would play another copy. It is asked again,
    // once, through the relay, where it was; if the relay fails too, the
    // player hears that error as before.
    function relayAfterCorsError(e) {
        if (!ctx || !audio || !audio.crossOrigin) return;
        const src = audio.getAttribute('src') || '';
        if (!/^https?:/i.test(src) || directOnly(src)) return;
        let host = '';
        try { host = new URL(src).hostname; } catch { return; }
        if (host === 'kaonaproxy.localhost' || host === 'asset.localhost' || (platform.mediaBase && src.startsWith(platform.mediaBase)) || (platform.liveBase && src.startsWith(platform.liveBase))) return;
        if (e && e.stopImmediatePropagation) e.stopImmediatePropagation();
        // A reload keeps its place; a new song had been asked to play (paused is still false then).
        const back = reloading && reloading.src === src ? reloading : { t: 0, playing: !audio.paused };
        reloading = null;
        const via = liveVia(src) || relayUrl(src, { windows: platform.os === 'windows', media: platform.mediaBase });
        audio.src = via;
        audio.load();
        audio.addEventListener('loadedmetadata', () => {
            if (audio.getAttribute('src') !== via) return;
            if (back.t > 0) { try { audio.currentTime = back.t; } catch { /* not seekable */ } }
            if (back.playing) audio.play().catch(() => {});
        }, { once: true });
    }

    // The song playing was loaded without CORS: loaded again, where it was.
    function reloadCurrent() {
        const src = audio.getAttribute('src');
        // hls.js (SoundCloud) feeds the element from a blob: already heard.
        if (!src || /^(blob|data):/.test(src) || (stream && stream.usingHls)) return;
        // A live radio has no place to go back to: asked where it was, the element waited for a second of the
        // stream that never comes again (the equalizer switched on while a radio played: it froze until a pause).
        const t = liveSrc(src) ? 0 : audio.currentTime;
        const playing = !audio.paused;
        reloading = { src, t, playing };
        audio.src = src;
        audio.load();
        const back = () => {
            if (audio.getAttribute('src') !== src) return;
            if (t > 0) { try { audio.currentTime = t; } catch { /* not seekable */ } }
            if (playing) audio.play().catch(() => {});
        };
        audio.addEventListener('loadedmetadata', back, { once: true });
    }

    function applyGlueStage() {
        if (!ctx || !preamp || !tail) return;
        const wantGlue = !!(eq.on && eq.glue && !ab && typeof ctx.createDynamicsCompressor === 'function' && typeof ctx.createWaveShaper === 'function');
        if (wantGlue && !glueNodes) {
            const drive = ctx.createGain();
            drive.gain.value = Math.pow(10, 1.5 / 20);
            const comp = ctx.createDynamicsCompressor();
            comp.threshold.value = -16;
            comp.knee.value = 18;
            comp.ratio.value = 2.2;
            comp.attack.value = 0.025;
            comp.release.value = 0.16;
            const trim = ctx.createGain();
            trim.gain.value = 1;
            const sat = ctx.createWaveShaper();
            sat.curve = glueCurve(4097);
            sat.oversample = '2x';
            const mk = ctx.createGain();
            mk.gain.value = 1.08;
            drive.connect(comp);
            comp.connect(trim);
            trim.connect(sat);
            sat.connect(mk);
            glueNodes = { input: drive, output: mk, comp, mk, wired: false, curMk: 1.08, timer: null };
        }
        const wantFm = !!(eq.on && eq.fm && !ab && typeof ctx.createDynamicsCompressor === 'function' && typeof ctx.createWaveShaper === 'function');
        if (wantFm && !fmStage) fmStage = createFmStage(ctx);
        wire([wantGlue ? glueNodes : null, wantFm ? fmStage : null].filter(Boolean));
        if (wantGlue && !glueNodes.timer && typeof setInterval === 'function') {
            glueNodes.timer = setInterval(() => {
                if (!glueNodes || !glueNodes.wired || !ctx) return;
                const gr = typeof glueNodes.comp.reduction === 'number' ? glueNodes.comp.reduction : 0;
                glueNodes.curMk = glueStep(glueNodes.curMk, gr);
                glueNodes.mk.gain.setTargetAtTime(glueNodes.curMk, ctx.currentTime, 0.06);
            }, 100);
        } else if (!wantGlue && glueNodes && glueNodes.timer) {
            clearInterval(glueNodes.timer);
            glueNodes.timer = null;
        }
        if (glueNodes) glueNodes.wired = wantGlue;
        if (fmStage) { if (wantFm) fmStage.start(); else fmStage.stop(); }
    }

    // preamp → the stages asked for, in order → tail. The preamp's other listeners (reverb.js) stay.
    function wire(next) {
        if (next.length === stages.length && next.every((s, i) => s === stages[i])) return;
        const path = (list) => [preamp, ...list.flatMap((s) => [s.input, s.output]), tail];
        const links = (list) => { const p = path(list); return p.filter((_, i) => i % 2 === 0).map((from, i) => [from, p[i * 2 + 1]]); };
        for (const [from, to] of links(stages)) { try { from.disconnect(to); } catch { /* not joined */ } }
        for (const [from, to] of links(next)) from.connect(to);
        stages = next;
    }

    function applyEq() {
        const active = !!(eq.on && !ab);
        if (nativeEq()) {
            platform.audioCommand('eq', { on: active, bands: EQ_BANDS, gains: eq.gains, preampDb: active ? -Math.max(0, ...eq.gains) : 0 });
            return;
        }
        if (!ctx) return;
        const gains = active ? eq.gains : EQ_BANDS.map(() => 0);
        const now = ctx.currentTime;
        filters.forEach((b, i) => b.gain.setTargetAtTime(gains[i], now, 0.03));
        preamp.gain.setTargetAtTime(active ? preampFor(gains) : 1, now, 0.03);
        applyGlueStage();
    }

    function setEq(next) {
        if (next && typeof next.ab === 'boolean') ab = next.ab;
        const prevPreset = eq.preset;
        eq = { ...eq, ...next };
        delete eq.ab;
        eq.glue = !!eq.glue;
        eq.fm = !!eq.fm;
        if (eq.mode !== 'nodes' && eq.mode !== 'sliders') eq.mode = 'draw';
        if (next.curve && Array.isArray(next.curve)) {
            eq.curve = next.curve.slice(0, FREQ_COUNT);
            const fitted = fit10(eq.curve, (ctx && ctx.sampleRate) || 48000, EQ_BANDS, 1.1, MAX_DB);
            eq.gains = fitted.map((b) => clampDb(Math.round(b.gain * 2) / 2));
            if (!next.preset) eq.preset = 'custom';
        } else if (next.nodes && Array.isArray(next.nodes)) {
            eq.nodes = next.nodes.map((n) => ({ ...n }));
            eq.curve = curveFromNodes(eq.nodes, (ctx && ctx.sampleRate) || 48000);
            const fitted = fit10(eq.curve, (ctx && ctx.sampleRate) || 48000, EQ_BANDS, 1.1, MAX_DB);
            eq.gains = fitted.map((b) => clampDb(Math.round(b.gain * 2) / 2));
            if (!next.preset) eq.preset = 'custom';
        } else if (next.preset && EQ_PRESETS[next.preset] && !next.gains) {
            eq.gains = EQ_PRESETS[next.preset].gains.slice();
            eq.curve = SIGNATURE_CURVES[next.preset]
                ? SIGNATURE_CURVES[next.preset].slice()
                : curveFromGains(eq.gains, EQ_BANDS);
        }
        eq.gains = EQ_BANDS.map((_, i) => clampDb(eq.gains[i]));
        if (next.gains && !next.curve && !next.nodes) {
            if (!next.preset) {
                eq.preset = Object.keys(EQ_PRESETS).find((k) => EQ_PRESETS[k].gains.every((g, i) => g === eq.gains[i])) || 'custom';
            }
            eq.curve = curveFromGains(eq.gains, EQ_BANDS);
        } else if (!Array.isArray(eq.curve) || eq.curve.length !== FREQ_COUNT || (next.preset && next.preset !== prevPreset && !next.curve)) {
            eq.curve = SIGNATURE_CURVES[eq.preset]
                ? SIGNATURE_CURVES[eq.preset].slice()
                : curveFromGains(eq.gains, EQ_BANDS);
        }
        write(EQ_KEY, eq);
        if (eq.on) build();
        applyEq();
        changed();
    }

    function saveUserPreset(name) {
        const cleanName = String(name || '').trim().slice(0, 40);
        if (!cleanName) return null;
        const id = 'user:' + Date.now().toString(36);
        const item = {
            id,
            name: cleanName,
            gains: eq.gains.slice(),
            curve: Array.isArray(eq.curve) ? eq.curve.slice() : curveFromGains(eq.gains, EQ_BANDS),
            glue: !!eq.glue,
            fm: !!eq.fm,
        };
        userPresets = [...userPresets.filter((p) => p.name.toLowerCase() !== cleanName.toLowerCase()), item];
        write(EQ_PRESETS_KEY, userPresets);
        localChanged(EQ_PRESETS_KEY);
        eq.preset = id;
        write(EQ_KEY, eq);
        changed();
        return item;
    }

    function deleteUserPreset(id) {
        userPresets = userPresets.filter((p) => p.id !== id);
        write(EQ_PRESETS_KEY, userPresets);
        localChanged(EQ_PRESETS_KEY);
        if (eq.preset === id) {
            eq.preset = 'custom';
            write(EQ_KEY, eq);
        }
        changed();
    }

    function applyUserPreset(id) {
        const p = userPresets.find((u) => u.id === id);
        if (!p) return false;
        setEq({
            on: true,
            preset: p.id,
            gains: p.gains.slice(),
            curve: Array.isArray(p.curve) ? p.curve.slice() : curveFromGains(p.gains, EQ_BANDS),
            glue: !!p.glue,
            fm: !!p.fm,
        });
        return true;
    }

    function attach(el, streamApi = null) {
        audio = el;
        stream = streamApi;
        if (sys && !attach.watching) {
            // Another output chosen on the Mac (menu bar, AirPods put on): the
            // pickers follow.
            attach.watching = true;
            sys.onChange(() => { outputs().then(changed, () => {}); });
            outputs().then(changed, () => {});
        } else if (out.id && canOutput() && !sys) applySink(out.id).catch(() => {
            const was = out.label;
            out = { id: '', label: '' };
            write(OUT_KEY, out);
            toast(t('audioOutput.unplugged', { name: was || t('audioOutput.chosenOutput') }), 5000);
            changed();
        });
        if (eq.on && canEq()) { build(); applyEq(); }
        if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', () => { checkGone().catch(() => {}); changed(); });
        changed();
    }

    return {
        attach, outputs, unlockNames, setOutput, setEq, routeUrl,
        saveUserPreset, deleteUserPreset, applyUserPreset,
        onChange: (f) => { listeners.add(f); return () => listeners.delete(f); },
        get output() { return out; },
        get eq() {
            return {
                ...eq,
                ab,
                gains: eq.gains.slice(),
                curve: Array.isArray(eq.curve) ? eq.curve.slice() : flatCurve(),
                nodes: Array.isArray(eq.nodes) ? eq.nodes.map((n) => ({ ...n })) : defaultNodes(),
            };
        },
        get userPresets() { return userPresets.map((p) => ({ ...p, gains: p.gains.slice(), curve: (p.curve || []).slice() })); },
        // `glue`: the bus compressor is Web Audio's (applyGlueStage); the phones'
        // native engines have the ten bands only, so its button is not shown there. `fm`: the same.
        get supports() { return { output: canOutput(), eq: canEq(), graph: canGraph(), glue: canGraph(), fm: canGraph() }; },
        get inGraph() { return !!ctx; },
        /// The graph's sample rate (what the system mixer runs at), null without a graph.
        sampleRate() { return ctx && Number.isFinite(ctx.sampleRate) ? ctx.sampleRate : null; },
        /// The graph built if it can be (as the equalizer would build it, at
        /// 0 dB when the equalizer is off); true once there is one.
        ensureGraph() {
            if (ctx) return true;
            if (!build()) return false;
            applyEq();
            changed();
            return true;
        },
        /// The nodes the speed and effects plug into; null outside the graph.
        graph() {
            if (!ctx) return null;
            return { ctx, input: inp, element: elGain, bus: preamp, tail, end: meter };
        },
        /// A second element (the crossfade's, gapless.js's) through the same
        /// equalizer and output, by way of `through` ({ input, output }) if
        /// given; false outside the graph.
        addSource(el, through = null) {
            if (!ctx || !filters.length) return false;
            try {
                const s = ctx.createMediaElementSource(el);
                if (through) { s.connect(through.input); through.output.connect(filters[0]); } else s.connect(filters[0]);
                return true;
            } catch { return false; }
        },
        /// The level (RMS, 0–1) going out now; null outside the graph. A silent
        /// stream Web Audio may not hear reads 0 while the clock runs.
        level() {
            if (!meter) return null;
            const buf = new Float32Array(meter.fftSize);
            meter.getFloatTimeDomainData(buf);
            let sum = 0;
            for (const v of buf) sum += v * v;
            return Math.sqrt(sum / buf.length);
        },
        /// Real-time log-spaced FFT spectrum (0..1 per point across FREQ_COUNT)
        /// for the Signature EQ canvas backdrop; null outside the graph.
        spectrum(count = FREQ_COUNT) {
            if (!meter || !ctx || typeof meter.getFloatFrequencyData !== 'function') return null;
            const bins = meter.frequencyBinCount || (meter.fftSize >> 1);
            const raw = new Float32Array(bins);
            meter.getFloatFrequencyData(raw);
            const sr = ctx.sampleRate || 48000;
            const nyq = sr / 2;
            const outBins = new Float32Array(count);
            for (let i = 0; i < count; i++) {
                const f = freqAt(i);
                const idx = Math.max(1, Math.min(bins - 1, Math.round((f / nyq) * bins)));
                const db = raw[idx];
                // Map -90..-15 dB -> 0..1
                const norm = Number.isFinite(db) ? (db + 90) / 75 : 0;
                outBins[i] = Math.max(0, Math.min(1, norm));
            }
            return outBins;
        },
        /// What FM's middle band holds back now, in dB (0 when it is off).
        fmReductionDb: () => (fmStage && stages.includes(fmStage) ? fmStage.reductionDb() : 0),
        /// Current Glue compressor gain reduction in dB (0 when Glue is inactive).
        glueReductionDb() {
            if (!glueNodes || !glueNodes.wired || !glueNodes.comp) return 0;
            const r = Number(glueNodes.comp.reduction);
            return Number.isFinite(r) ? Math.abs(r) : 0;
        },
    };
}
