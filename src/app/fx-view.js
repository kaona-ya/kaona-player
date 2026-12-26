// Réglages › Vitesse et effets (and the desktop bar's panel, fx-popover.js):
// the presets of Uppwind's player, the speed, the reverb, « Club outside »
// (behind the door), and « Stretched »'s own settings. The same section for
// the iPhone's engine (native-fx.js) and the desktop's page (desktop-fx.js):
// each says what it can do (`caps`) and how far it stretches (`stretchMax`).

import { h } from './dom.js';
import { PRESETS, MIN, MAX, PS, DEFAULT_DOOR, IOS_STRETCH_MAX, sliderToStretch, stretchToSlider } from './native-fx.js';
import { t } from './i18n.js';

const fmtNum = (v, d = 2) => String(Math.round(v * 10 ** d) / 10 ** d).replace('.', ',');
const fmtRate = (r) => `×${fmtNum(r)}`;
const fmtStretch = (s) => `${fmtNum(s, 1)}×`;

export function fxSection({ fx, compact = false }) {
    if (!fx || !fx.supported) return null;
    const caps = fx.caps || { keepPitch: true, reverb: true, stretch: true };
    const maxStretch = fx.stretchMax || IOS_STRETCH_MAX;
    const desktop = fx.kind === 'desktop';
    const box = h('div', { class: 'section fx' + (compact ? ' fx--compact' : '') });
    const check = (on, label, onchange) => h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: !!on, onchange: (e) => { onchange(!!e.target.checked); paint(); } }), ' ' + label);
    const slider = (label, value, shown, attrs, oninput) => {
        const val = h('span', { class: 'fx__val' }, shown);
        // min and max before the value: Chromium clamps a value set first to
        // the default 0–100 (×1,2 drew the speed slider at ×1).
        const input = h('input', { type: 'range', class: 'fx__range', ...attrs, value: String(value), 'aria-label': label, oninput: (e) => { val.textContent = oninput(Number(e.target.value)); } });
        return h('label', { class: 'fx__row' }, h('span', { class: 'fx__label' }, label), input, val);
    };

    // « Suivre ma foulée » (stride.js) holds the speed: the control shows the
    // runner's and waits, the user's own setting is named and comes back after.
    let drivenRow = null;
    const showDriven = (d) => {
        if (!drivenRow) return;
        drivenRow.querySelector('input').value = String(Math.round(Math.min(MAX, Math.max(MIN, d.rate)) * 100));
        drivenRow.querySelector('.fx__val').textContent = fmtRate(d.rate);
    };

    function speedControls(st) {
        const d = fx.driven || null;
        drivenRow = null;
        if (d) {
            drivenRow = slider(t('fxView.speed'), 100, '', { min: String(MIN * 100), max: String(MAX * 100), step: '1', disabled: true }, () => '');
            showDriven(d);
            return [h('p', { class: 'fx__driven', role: 'status' }, t('stride.driven', { speed: fmtRate(st.preset === 'stretched' ? 1 : st.rate) })), drivenRow];
        }
        return [
            slider(t('fxView.speed'), Math.round(st.rate * 100), fmtRate(st.rate), { min: String(MIN * 100), max: String(MAX * 100), step: '1' }, (v) => {
                fx.setRate(v / 100);
                markPreset();
                return fmtRate(v / 100);
            }),
            caps.keepPitch ? check(st.keepPitch, t('fxView.keepPitch'), (on) => fx.setKeepPitch(on)) : null,
        ];
    }

    function stretchControls(st) {
        const s = Math.min(maxStretch, Math.max(PS.MIN, st.stretch));
        return [
            slider(t('fxView.stretch'), stretchToSlider(s), fmtStretch(s), { min: '0', max: String(stretchToSlider(maxStretch)), step: '1' }, (v) => {
                const k = Math.min(maxStretch, sliderToStretch(v));
                fx.setStretch({ stretch: k });
                return fmtStretch(k);
            }),
            h('div', { class: 'fx__row' }, h('span', { class: 'fx__label' }, t('fxView.window')),
                h('div', { class: 'chips fx__chips' }, ...PS.WINDOWS.map((w) => h('button', {
                    class: 'chip' + (Math.abs(st.window - w) < 0.001 ? ' is-on' : ''),
                    onclick: () => { fx.setStretch({ window: w }); paint(); },
                }, `${fmtNum(w, 1)} s`)))),
            st.reverb && caps.reverb ? slider(t('fxView.mix'), Math.round(st.wet * 100), `${Math.round(st.wet * 100)} %`, { min: '0', max: '100', step: '1' }, (v) => {
                fx.setStretch({ wet: v / 100 });
                return `${v} %`;
            }) : null,
            status,
        ];
    }

    function clubControls(st) {
        if (!desktop || !caps.reverb || !fx.setClub) return [];
        const doorPct = Math.round((typeof st.door === 'number' ? st.door : DEFAULT_DOOR) * 100);
        const doorLabel = (pct) => `${pct} % (${pct < 40 ? t('fxView.clubMuffled') : pct > 70 ? t('fxView.clubNearDoor') : t('fxView.clubDoor')})`;
        return [
            check(st.club, t('fxView.club'), (on) => fx.setClub(on)),
            st.club && fx.setDoor ? slider(t('fxView.clubDoor'), doorPct, doorLabel(doorPct), { min: '0', max: '100', step: '1' }, (v) => {
                fx.setDoor(v / 100);
                return doorLabel(v);
            }) : null,
        ];
    }

    // What the desktop's stretch is doing (preparing the song, playing):
    // only this line follows the engine, the controls stay as they are.
    const status = h('p', { class: 'muted fx__status' });
    function paintStatus() {
        if (!fx.stretchState) { status.textContent = ''; return; }
        const s = fx.stretchState();
        status.textContent = s.phase === 'idle' ? t('fxView.idle') : (s.note || (s.phase === 'playing' ? t('fxView.playing', { pct: Math.round((s.progress || 0) * 100) }) : ''));
    }
    let wasDriven = !!fx.driven;
    let wasBlocked = !!fx.blocked;
    const off = fx.onChange ? fx.onChange(() => {
        if (!box.isConnected) { if (typeof off === 'function') off(); return; }
        const d = fx.driven || null;
        if (!!d !== wasDriven || !!fx.blocked !== wasBlocked) paint();
        else if (d) showDriven(d);
        paintStatus();
    }) : null;

    let presets = null;
    function markPreset() {
        const id = fx.state().preset;
        if (presets) for (const b of presets.children) b.classList.toggle('is-on', b.dataset.preset === id);
    }

    function note(stretched) {
        if (stretched) {
            return desktop
                ? t('fxView.noteStretchedDesktop', { max: maxStretch })
                : t(fx.kind === 'android' ? 'fxView.noteStretchedAndroid' : 'fxView.noteStretchedIos', { max: maxStretch });
        }
        return desktop
            ? t('fxView.noteDesktop') + (caps.reverb ? '' : ' ' + t('fxView.noteNeedsDesktopApp'))
            : t('fxView.notePhone');
    }

    function paint() {
        const st = fx.state();
        wasDriven = !!fx.driven;
        wasBlocked = !!fx.blocked;
        const stretched = st.preset === 'stretched' && !wasDriven;
        presets = h('div', { class: 'chips fx__chips' }, ...PRESETS.filter((p) => !p.mode || caps.stretch).map((p) => h('button', {
            class: 'chip' + (st.preset === p.id ? ' is-on' : ''),
            disabled: wasDriven,
            dataset: { preset: p.id },
            onclick: () => { fx.setPreset(p.id); paint(); },
        }, p.name)));
        // replaceChildren would write a null as the text « null ».
        const controls = [
            presets,
            ...(stretched ? stretchControls(st) : speedControls(st)),
            caps.reverb ? check(st.reverb, t('fxView.reverb'), (on) => fx.setReverb(on)) : null,
            ...clubControls(st),
            fx.active && !wasDriven ? h('button', { class: 'btn', onclick: () => { fx.reset(); paint(); } }, t('fxView.reset')) : null,
        ].filter(Boolean);
        // Strict Spotify: greyed and out of reach while a Spotify song plays.
        box.replaceChildren(...[
            h('h2', { class: 'section__title' }, t('fxView.title')),
            h('p', { class: 'muted' }, note(stretched)),
            wasBlocked ? h('p', { class: 'muted', role: 'status' }, t('spotifyStrict.effectsOff')) : null,
            wasBlocked ? h('div', { class: 'is-disabled', 'aria-disabled': 'true', inert: true }, ...controls) : null,
            ...(wasBlocked ? [] : controls),
        ].filter(Boolean));
        paintStatus();
    }
    paint();
    return box;
}
