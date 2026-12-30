// The speed and its effects in the bar's sound window (sound-popover.js), under the equalizer: the presets in chips, a
// tape that runs at the speed heard, the slider, the reverb, « Stretched »'s own lines, and « Muffled », the club heard
// from behind its door, which opens as one gets nearer. The engine is Réglages' (fx-view.js, desktop-fx.js). The
// drawings only move while a song plays, and never with « réduire les animations ».

import { h } from './dom.js';
import { isMotionReduced as reduceMotion } from './kaona-kit.js';
import { PRESETS, MIN, MAX, PS, DEFAULT_DOOR, IOS_STRETCH_MAX, sliderToStretch, stretchToSlider } from './native-fx.js';
import { t } from './i18n.js';

const num = (v, d = 2) => String(Math.round(v * 10 ** d) / 10 ** d).replace('.', ',');
const rateText = (r) => `×${num(r)}`;

/** How far the tape goes in a second: the cube of the speed, so that slow and fast show at once. */
export const tapePace = (rate) => 64 * rate ** 3;

const WAVES = [9, 5.5, 3.5, 2.2]; // how many turns the wave makes, from the narrowest window to the widest
export function wavePath(k) {
    let d = '';
    for (let i = 0; i <= 90; i++) d += `${i ? 'L' : 'M'}${(1 + (i / 90) * 258).toFixed(1)} ${(12 - Math.sin((i / 90) * Math.PI * 2 * WAVES[k]) * (8 - k)).toFixed(1)}`;
    return d;
}

const DOOR = `<span class="snd__frame"><i class="snd__light"></i><i class="snd__leaf"><b></b></i></span><svg class="snd__waves" viewBox="0 0 34 30" fill="none" stroke-linecap="round"><path class="snd__sub" d="M3 10q7 5 0 10"/><path class="snd__top" style="--k:0" d="M11 7q8 8 0 16"/><path class="snd__top" style="--k:1" d="M18 4q11 11 0 22"/><path class="snd__top" style="--k:2" d="M25 1q14 14 0 28"/></svg>`;

export function speedPanel({ fx, isPlaying = () => false }) {
    if (!fx || !fx.supported) return null;
    const caps = fx.caps || {};
    const maxStretch = fx.stretchMax || IOS_STRETCH_MAX;

    const value = h('output', { class: 'snd__v' });
    const head = h('div', { class: 'snd__head' }, h('h2', { class: 'snd__t' }, t('fxView.speed')), value);
    const tape = h('div', { class: 'snd__tape', 'aria-hidden': 'true' });
    const chips = h('div', { class: 'snd__chips', role: 'group', 'aria-label': t('fxView.title') }, ...PRESETS.filter((p) => !p.mode || caps.stretch).map((p) => h('span', { class: 'snd__chip', 'data-preset': p.id },
        h('button', { type: 'button', onclick: () => { const had = fx.state().reverb; fx.setPreset(p.id); if (!had && fx.state().reverb) echo(); } }, p.name))));
    const range = (label, max, oninput) => h('input', { type: 'range', class: 'snd__range', min: '0', max: String(max), step: '1', 'aria-label': label, oninput: (e) => oninput(Number(e.target.value)) });
    const line = (label, control, out = null) => h('div', { class: 'snd__line' }, h('span', { class: 'snd__k' }, label), control, out);

    const rate = range(t('fxView.speed'), 100, (v) => fx.setRate(v / 100));
    rate.min = String(MIN * 100);
    rate.max = String(MAX * 100);
    const sw = (label, onchange) => {
        const input = h('input', { type: 'checkbox', onchange: (e) => onchange(!!e.target.checked) });
        return { input, el: h('label', { class: 'snd__sw' }, input, h('span', null, label)) };
    };
    const reverb = caps.reverb ? sw(t('snd.reverb'), (on) => { fx.setReverb(on); if (on) echo(); }) : null;
    const pitch = caps.keepPitch ? sw(t('snd.pitch'), (on) => fx.setKeepPitch(on)) : null;

    // « Stretched »: how far, its window with the wave it softens, the reverb's part.
    const outS = h('output', { class: 'snd__v' });
    const stretch = range(t('fxView.stretch'), stretchToSlider(maxStretch), (v) => fx.setStretch({ stretch: Math.min(maxStretch, sliderToStretch(v)) }));
    const outW = h('output', { class: 'snd__v' });
    const wet = range(t('fxView.mix'), 100, (v) => fx.setStretch({ wet: v / 100 }));
    const windows = h('div', { class: 'snd__seg' }, ...PS.WINDOWS.map((w) => h('button', { type: 'button', class: 'btn', 'data-w': String(w), onclick: () => fx.setStretch({ window: w }) }, `${num(w, 1)} s`)));
    const wave = h('span', { class: 'snd__wave', 'aria-hidden': 'true' });
    wave.innerHTML = '<svg viewBox="0 0 260 24" preserveAspectRatio="none"><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>';
    const status = h('p', { class: 'snd__note', role: 'status' });
    const wetLine = line(t('fxView.mix'), wet, outW);
    const stretched = h('div', { class: 'snd__more' }, line(t('fxView.stretch'), stretch, outS), line(t('fxView.window'), windows, wave), wetLine, status);

    // « Muffled »: its door.
    const club = caps.reverb && fx.setClub ? sw('Muffled', (on) => fx.setClub(on)) : null;
    const scene = h('span', { class: 'snd__door', 'aria-hidden': 'true' });
    scene.innerHTML = DOOR;
    const door = range(t('fxView.clubDoor'), 100, (v) => fx.setDoor(v / 100));
    const clubBox = club ? h('div', { class: 'snd__club' },
        h('div', { class: 'snd__clubtop' }, club.el, scene),
        h('div', { class: 'snd__fold' }, h('div', { class: 'snd__line' }, h('span', { class: 'snd__k' }, t('fxView.clubMuffled')), door, h('span', { class: 'snd__k' }, t('fxView.clubNearDoor'))))) : null;
    if (club) club.el.title = t('fxView.club').trim();

    const driven = h('p', { class: 'snd__note', role: 'status' });
    const rateRow = h('div', { class: 'snd__line' }, rate);
    const box = h('div', { class: 'snd__part snd__speed' }, head, tape, chips, driven, rateRow, stretched,
        reverb || pitch ? h('div', { class: 'snd__sws' }, reverb && reverb.el, pitch && pitch.el) : null, clubBox);

    let windowAt = -1;
    function paint() {
        const st = fx.state();
        const d = fx.driven || null;
        const far = st.preset === 'stretched' && !d;
        const s = Math.min(maxStretch, Math.max(PS.MIN, st.stretch));
        value.textContent = far ? `${num(s, 1)}×` : rateText(d ? d.rate : st.rate);
        for (const c of chips.children) {
            const on = c.dataset.preset === st.preset;
            c.classList.toggle('is-on', on);
            c.firstElementChild.setAttribute('aria-pressed', String(on));
            c.firstElementChild.disabled = !!d;
        }
        driven.hidden = !d;
        if (d) driven.textContent = t('stride.driven', { speed: rateText(far ? 1 : st.rate) });
        rateRow.hidden = far;
        rate.disabled = !!d;
        rate.value = String(Math.round(Math.min(MAX, Math.max(MIN, d ? d.rate : st.rate)) * 100));
        stretched.hidden = !far;
        if (far) {
            stretch.value = String(stretchToSlider(s));
            outS.textContent = `${num(s, 1)}×`;
            wet.value = String(Math.round(st.wet * 100));
            outW.textContent = `${Math.round(st.wet * 100)} %`;
            wetLine.hidden = !st.reverb;
            const k = Math.max(0, PS.WINDOWS.findIndex((w) => Math.abs(w - st.window) < 0.001));
            for (const b of windows.children) { const on = b === windows.children[k]; b.classList.toggle('btn--primary', on); b.setAttribute('aria-pressed', String(on)); }
            if (k !== windowAt) softer(windowAt, k);
            windowAt = k;
            const e = fx.stretchState ? fx.stretchState() : null;
            status.textContent = !e ? '' : e.phase === 'idle' ? t('fxView.idle') : (e.note || (e.phase === 'playing' ? t('fxView.playing', { pct: Math.round((e.progress || 0) * 100) }) : ''));
        }
        if (reverb) reverb.input.checked = !!st.reverb;
        if (pitch) { pitch.input.checked = !!st.keepPitch; pitch.el.hidden = far; }
        if (club) {
            const pct = Math.round((typeof st.door === 'number' ? st.door : DEFAULT_DOOR) * 100);
            club.input.checked = !!st.club;
            clubBox.classList.toggle('is-on', !!st.club);
            clubBox.style.setProperty('--door', String(pct / 100));
            door.value = String(pct);
            door.disabled = !st.club;
        }
        run();
    }

    // The wave of the window before becomes the one of the window chosen.
    function softer(from, to) {
        const p = wave.querySelector('path');
        p.setAttribute('d', wavePath(to));
        if (from < 0 || reduceMotion() || !p.animate) return;
        try { p.animate([{ d: `path("${wavePath(from)}")` }, { d: `path("${wavePath(to)}")` }], { duration: 480, easing: 'cubic-bezier(.3, 1, .4, 1)' }); } catch { /* not animated here */ }
    }

    // The reverb put on: the figure of the speed is heard twice more, further away.
    function echo() {
        if (reduceMotion() || !value.isConnected || typeof value.animate !== 'function') return;
        for (const i of [0, 1]) {
            const e = h('span', { class: 'snd__echo', 'aria-hidden': 'true' }, value.textContent);
            head.append(e);
            const a = e.animate([{ transform: 'none', opacity: 0.6 }, { transform: `translate(${-10 - i * 10}px, ${-3 - i * 3}px) scale(${1.06 + i * 0.06})`, opacity: 0 }], { duration: 620 + i * 120, delay: i * 130, easing: 'cubic-bezier(.2, .6, .3, 1)', fill: 'both' });
            a.onfinish = a.oncancel = () => e.remove();
        }
    }

    // The tape: it takes its speed and loses it gently, and rests with the song.
    let [raf, x, v, last] = [0, 0, 0, 0];
    const heard = () => {
        if (!isPlaying()) return 0;
        const st = fx.state();
        if (fx.driven) return fx.driven.rate;
        return st.preset === 'stretched' ? 1 / Math.max(1, st.stretch) : st.rate;
    };
    function step(now) {
        raf = 0;
        if (!box.isConnected || reduceMotion()) return;
        const dt = last ? Math.min(100, now - last) : 16;
        last = now;
        const to = heard();
        v += (to - v) * Math.min(1, dt / 260);
        x = (x - (tapePace(v) * dt) / 1000) % 480;
        tape.style.backgroundPositionX = `${x.toFixed(2)}px`;
        tape.classList.toggle('is-moving', to > 0);
        const pace = to <= 0 ? '' : to < 0.97 ? 'slow' : to > 1.03 ? 'fast' : 'normal';
        if (tape.dataset.pace !== pace) tape.dataset.pace = pace;
        if (!to && v < 0.004) { v = 0; last = 0; return; }
        raf = requestAnimationFrame(step);
    }
    function run() { if (!raf && box.isConnected && !reduceMotion() && (heard() || v)) { last = 0; raf = requestAnimationFrame(step); } }
    // A song started or paused while the window is open.
    const watch = setInterval(() => { if (!box.isConnected) { if (wasIn) clearInterval(watch); return; } wasIn = true; run(); }, 400);
    let wasIn = false;

    const off = fx.onChange ? fx.onChange(() => { if (!box.isConnected && wasIn) { if (typeof off === 'function') off(); return; } paint(); }) : null;
    paint();
    return box;
}
