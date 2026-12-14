// Réglages › Suivre ma foulée, under « Vitesse et effets » (stride.js): the
// mode's switch, what the phone hears now (cadence, speed, what the runner is
// doing), « C'est mon allure normale », and the sliders: the normal cadence,
// the sprint's threshold, the three speeds, how quick it reacts. Nothing is
// drawn where the phone has no pedometer for the page (stride.available).

import { h } from './dom.js';
import { t } from './i18n.js';
import { LIMITS, SENSES, SPRINT_GAP, walkBelow } from './stride-core.js';

export const fmtSpeed = (r) => `×${(Math.round(r * 100) / 100).toFixed(2).replace('.', ',')}`;

/// What the phone hears now, in a few words; '' when the mode is off.
export function strideLive(st) {
    if (!st || !st.on) return '';
    if (st.status !== 'on' || st.cadence == null) return t('stride.waiting');
    return `${t('stride.live', { cadence: Math.round(st.cadence), speed: fmtSpeed(st.speed) })} · ${t('stride.zone.' + (st.zone || 'still'))}`;
}

export function strideSection({ stride, toast = () => {} }) {
    if (!stride || !stride.available) return null;
    const box = h('div', { class: 'section fx fx--stride' });
    const live = h('p', { class: 'stride__live', role: 'status' });
    const spm = (n) => t('stride.spm', { n });
    const check = (on, label, onchange) => h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: !!on, onchange: (e) => onchange(!!e.target.checked) }), ' ' + label);
    // A slider says its value as it moves; let go, the section is drawn again
    // (another slider's bounds may have moved with it).
    const slider = (label, value, shown, attrs, oninput) => {
        const val = h('span', { class: 'fx__val' }, shown);
        const input = h('input', { type: 'range', class: 'fx__range', ...attrs, step: '1', value: String(value), 'aria-label': label, oninput: (e) => { val.textContent = oninput(Number(e.target.value)); }, onchange: () => paint() });
        return h('label', { class: 'fx__row' }, h('span', { class: 'fx__label' }, label), input, val);
    };
    const pct = (key, value, min, max) => slider(t(key === 'slow' ? 'stride.zone.slow' : key === 'fast' ? 'stride.fast' : 'stride.zone.sprint'),
        Math.round(value * 100), fmtSpeed(value), { min: String(Math.round(min * 100)), max: String(Math.round(max * 100)) },
        (v) => { stride.set({ [key]: v / 100 }); return fmtSpeed(stride.state().settings[key]); });

    let drawn = '';
    function paint() {
        const st = stride.state();
        const s = st.settings;
        drawn = st.status;
        live.textContent = strideLive(st);
        // replaceChildren would write a null as the text « null ».
        box.replaceChildren(...[
            h('h2', { class: 'section__title' }, t('stride.title')),
            h('p', { class: 'muted' }, t('stride.intro')),
            check(st.on, t('stride.toggle'), (on) => { if (on) stride.turnOn(); else stride.turnOff(); }),
            st.status === 'denied' ? h('p', { class: 'stride__warn' }, t('stride.denied')) : null,
            st.status === 'unavailable' ? h('p', { class: 'stride__warn' }, t('stride.unavailable')) : null,
            st.on ? live : null,
            st.on ? h('button', {
                class: 'btn stride__capture',
                onclick: () => {
                    if (!stride.capture()) { toast(t('stride.captureNone'), 4000); return; }
                    toast(t('stride.captured', { n: stride.state().settings.ref }), 3000);
                    paint();
                },
            }, t('stride.capture')) : null,
            slider(t('stride.ref'), s.ref, spm(s.ref), { min: String(LIMITS.ref[0]), max: String(LIMITS.ref[1]) },
                (v) => { stride.set({ ref: v }); return spm(stride.state().settings.ref); }),
            slider(t('stride.sprintAt'), s.sprintAt, spm(s.sprintAt), { min: String(Math.max(LIMITS.sprintAt[0], s.ref + SPRINT_GAP)), max: String(LIMITS.sprintAt[1]) },
                (v) => { stride.set({ sprintAt: v }); return spm(stride.state().settings.sprintAt); }),
            pct('slow', s.slow, LIMITS.slow[0], LIMITS.slow[1]),
            pct('fast', s.fast, LIMITS.fast[0], LIMITS.fast[1]),
            pct('sprint', s.sprint, Math.max(LIMITS.sprint[0], s.fast), LIMITS.sprint[1]),
            h('div', { class: 'fx__row' }, h('span', { class: 'fx__label' }, t('stride.sense')),
                h('div', { class: 'chips fx__chips' }, ...Object.keys(SENSES).map((k) => h('button', {
                    class: 'chip' + (s.sense === k ? ' is-on' : ''),
                    onclick: () => { stride.set({ sense: k }); paint(); },
                }, t('stride.sense.' + k))))),
            check(s.keepPitch, t('stride.keepPitch'), (on) => stride.set({ keepPitch: on })),
            h('p', { class: 'muted' }, t('stride.note', { n: walkBelow(s) })),
        ].filter(Boolean));
    }

    // The engine speaks about once a second: only the line that says so
    // follows it; the section is drawn again when the mode itself changes.
    let seen = false;
    const off = stride.onChange(() => {
        if (box.isConnected) seen = true;
        else if (seen) { off(); return; }
        const st = stride.state();
        if (st.status !== drawn) paint();
        else live.textContent = strideLive(st);
    });
    paint();
    return box;
}
