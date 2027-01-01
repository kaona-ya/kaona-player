// Le réveil radio (Lucas, 22 nov.) : une radio choisie, à une heure choisie, les jours choisis, le volume qui monte
// doucement depuis le silence. Une cloche dans la barre du lecteur, juste après la lune du minuteur d'arrêt
// (bar-sleep.js), ouvre son réglage dans une petite fenêtre de verre.
// Il sonne tant que Kaolu Player est ouvert, ou rangé dans la zone de notification (la fermeture y range l'app :
// tray.rs), et que le PC est allumé : un PC en veille ne se réveille pas (il faudrait toucher aux réglages de
// Windows). Sorti de veille dans le quart d'heure, il sonne encore ; plus tard, il attend le jour suivant.
// Le réglage reste sur cet appareil (`radio:alarm`) : deux ordinateurs ne sonnent pas ensemble.

import { h } from './dom.js';
import { syncSelect } from './kaona-select.js';
import { t, getLang, onLangChange } from './i18n.js';
import { barAnchor } from './bar-more.js';

export const ALARM_KEY = 'radio:alarm';
export const LATE_MS = 15 * 60000;
export const FADES = [1, 2, 3, 5];
const DEFAULT = { on: false, time: '07:30', days: [1, 2, 3, 4, 5], station: '', fadeMin: 2 };

/** A setting as read back, every field checked. */
export function cleanAlarm(v) {
    const x = v && typeof v === 'object' ? v : {};
    const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(x.time || '')) ? String(x.time) : DEFAULT.time;
    const days = Array.isArray(x.days) ? [...new Set(x.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : DEFAULT.days.slice();
    const fadeMin = FADES.includes(Number(x.fadeMin)) ? Number(x.fadeMin) : DEFAULT.fadeMin;
    return { on: !!x.on && !!days.length, time, days, station: typeof x.station === 'string' ? x.station : '', fadeMin };
}

/** The next ring after `from` (ms, local time), or null when it is off. */
export function nextAlarmAt(cfg, from) {
    const c = cleanAlarm(cfg);
    if (!c.on || !c.station) return null;
    const [hh, mm] = c.time.split(':').map(Number);
    const d = new Date(from);
    for (let i = 0; i < 8; i++) {
        const at = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, hh, mm, 0, 0).getTime();
        if (at > from && c.days.includes(new Date(at).getDay())) return at;
    }
    return null;
}

/** The ring due between two checks (`last` excluded, `now` included), not later than LATE_MS: its time, or null. */
export function dueBetween(cfg, last, now) {
    const from = Math.max(last, now - LATE_MS);
    const at = nextAlarmAt(cfg, from);
    return at !== null && at <= now ? at : null;
}

/** The volume, step by step from silence to `target` over `ms`; stops when `alive()` says so. */
export async function rampUp(p, target, { ms = 120000, steps = 40, alive = () => true, wait = (x) => new Promise((r) => setTimeout(r, x)) } = {}) {
    const n = Math.max(1, steps);
    for (let i = 1; i <= n; i++) {
        await wait(ms / n);
        if (!alive()) return false;
        // A gentle curve: the first steps barely heard.
        p.setVolume(target * Math.pow(i / n, 2));
    }
    return true;
}

export function createRadioAlarm({ db, liveRadios, getPlayer, platform = {}, toast = () => {}, onChange = () => {}, now = () => Date.now(), wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    let cfg = cleanAlarm(null);
    let last = now();
    let ringing = 0; // its id while the volume rises
    const ready = (async () => { try { cfg = cleanAlarm(await db.settings.get(ALARM_KEY, null)); } catch { cfg = cleanAlarm(null); } })();
    const listeners = new Set();
    const told = () => { for (const f of [...listeners]) { try { f(); } catch { /* gone */ } } onChange(); };

    async function set(patch) {
        cfg = cleanAlarm({ ...cfg, ...patch });
        try { await db.settings.set(ALARM_KEY, cfg); } catch { /* kept in memory */ }
        last = now();
        told();
        return cfg;
    }
    async function ring() {
        const p = getPlayer();
        // The radio chosen is no longer in the list: the first of his list wakes him, and it is said.
        const asked = liveRadios.byId(cfg.station);
        const st = asked && asked.retired ? liveRadios.all()[0] : asked;
        if (!p || !st) return;
        const id = ++ringing;
        let target = 0.7;
        try { const v = p.state().volume; if (Number.isFinite(v) && v > 0.05) target = v; } catch { /* the default */ }
        p.setVolume(0);
        liveRadios.play(st);
        try { if (platform && typeof platform.showMain === 'function') platform.showMain().catch(() => {}); } catch { /* stays where it is */ }
        toast(asked === st ? t('radioAlarm.ringing', { name: st.name }) : [asked.name, t('live.gone')].join(' · '), 6000);
        // He touches the volume, or pauses the radio once it plays: the rise ends there. A radio slow to start goes on
        // rising meanwhile (the volume is set all the same).
        let expect = 0;
        let started = false;
        let moved = false; // he set the volume himself: his level stays
        const alive = () => {
            if (id !== ringing) return false;
            try {
                const s = p.state();
                if (Number.isFinite(s.volume) && Math.abs(s.volume - expect) > 0.08) { moved = true; return false; }
                if (s.playing) started = true;
                else if (started) return false;
            } catch { return false; }
            return true;
        };
        const done = await rampUp({ setVolume: (v) => { expect = v; p.setVolume(v); } }, target, { ms: cfg.fadeMin * 60000, steps: 40, alive, wait });
        // Stopped on the way (a pause, an error): the volume back to its level for what plays next (Lucas would
        // otherwise find his music almost silent), unless he set it himself.
        if (!done && !moved && id === ringing) { try { p.setVolume(target); } catch { /* no player */ } }
        if (id === ringing) ringing = 0;
    }
    function check() {
        const t1 = now();
        const due = dueBetween(cfg, last, t1);
        last = t1;
        if (due !== null) ring().catch(() => {});
    }
    if (typeof window !== 'undefined') {
        const timer = setInterval(check, 15000);
        if (timer && typeof timer.unref === 'function') timer.unref();
    }
    ready.then(() => { last = now(); told(); });

    /** « Réveil à 7:30 » (the next one, today, tomorrow or its day), or ''. */
    function tip() {
        const at = nextAlarmAt(cfg, now());
        if (at === null) return '';
        const d = new Date(at);
        const hour = d.toLocaleTimeString(getLang(), { hour: '2-digit', minute: '2-digit' });
        const today = new Date(now());
        const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(today.getFullYear(), today.getMonth(), today.getDate())) / 86400000);
        if (days === 0) return t('radioAlarm.tipToday', { hour });
        if (days === 1) return t('radioAlarm.tipTomorrow', { hour });
        return t('radioAlarm.tipDay', { hour, day: d.toLocaleDateString(getLang(), { weekday: 'long' }) });
    }
    return { ready, get: () => ({ ...cfg, days: cfg.days.slice() }), set, check, tip, ring, onChange: (f) => { listeners.add(f); return () => listeners.delete(f); } };
}

// ----- The bell in the player bar, and its window -----------------------------------------------------------
const BELL = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5h-14z"/><path d="M10 20.5a2 2 0 0 0 4 0"/></svg>';

export function setupBarAlarm({ bar, alarm, radios }) {
    if (!bar || !alarm || !radios) return () => {};
    let btn = null;
    let panel = null;
    function paint() {
        if (!btn) return;
        const tip = alarm.tip();
        btn.classList.toggle('is-on', !!tip);
        btn.title = tip || t('radioAlarm.title');
        btn.setAttribute('aria-label', btn.title);
    }
    function place() {
        if (btn && bar.contains(btn)) return;
        const after = bar.querySelector('.k-sleepbtn') || bar.querySelector('[data-mu="add-current"]');
        if (!after) return;
        btn = h('button', { type: 'button', class: 'mu-ib rk-bell', onclick: (e) => { e.stopPropagation(); if (panel) close(); else open(); } });
        btn.innerHTML = BELL;
        after.after(btn);
        paint();
    }
    function close() {
        if (!panel) return;
        const p = panel;
        panel = null;
        p.classList.remove('is-on');
        setTimeout(() => p.remove(), 160);
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('keydown', onKey, true);
    }
    const outside = (e) => { if (panel && !panel.contains(e.target) && !(btn && btn.contains(e.target))) close(); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    function open() {
        const c = alarm.get();
        const stations = radios.all();
        const chosen = c.station ? radios.byId(c.station) : null;
        const next = h('p', { class: 'rk-alarm__next' });
        const paintNext = () => { const tip = alarm.tip(); next.textContent = tip || t('radioAlarm.off'); };
        const sw = h('input', { type: 'checkbox', class: 'rk-alarm__sw', checked: c.on, onchange: async () => { if (sw.checked && !radioSel.value) { radioSel.value = stations[0] ? stations[0].id : ''; syncSelect(radioSel); } await alarm.set({ on: sw.checked, station: radioSel.value }); sw.checked = alarm.get().on; paintNext(); } });
        const timeIn = h('input', { type: 'time', class: 'rk-alarm__time', value: c.time, onchange: async () => { await alarm.set({ time: timeIn.value }); paintNext(); } });
        // The week from Monday, in his language.
        const order = [1, 2, 3, 4, 5, 6, 0];
        const dayName = (d) => new Date(2026, 10, 15 + d).toLocaleDateString(getLang(), { weekday: 'short' }).replace('.', '');
        const days = h('div', { class: 'rk-alarm__days', role: 'group', 'aria-label': t('radioAlarm.days') }, order.map((d) => {
            const b = h('button', { type: 'button', class: 'rk-alarm__day' + (c.days.includes(d) ? ' is-on' : ''), 'aria-pressed': String(c.days.includes(d)), onclick: async () => {
                const have = new Set(alarm.get().days);
                if (have.has(d)) have.delete(d); else have.add(d);
                await alarm.set({ days: [...have] });
                const on = alarm.get().days.includes(d);
                b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on));
                sw.checked = alarm.get().on; paintNext();
            } }, dayName(d));
            return b;
        }));
        const radioSel = h('select', { class: 'rk-alarm__sel', onchange: async () => { await alarm.set({ station: radioSel.value }); paintNext(); } },
            h('option', { value: '' }, t('radioAlarm.pick')),
            ...stations.map((st) => h('option', { value: st.id, selected: st.id === c.station }, st.name)),
            // The one chosen before, no longer in the list: its name, not to be chosen again.
            chosen && chosen.retired ? h('option', { value: chosen.id, selected: true, disabled: true }, [chosen.name, t('live.gone')].join(' · ')) : null);
        const fadeSel = h('select', { class: 'rk-alarm__sel', onchange: async () => { await alarm.set({ fadeMin: Number(fadeSel.value) }); } },
            ...FADES.map((m) => h('option', { value: String(m), selected: m === c.fadeMin }, t('radioAlarm.fadeN', { n: m }))));
        const row = (label, el) => h('label', { class: 'rk-alarm__row' }, h('span', { class: 'rk-alarm__label' }, label), el);
        panel = h('div', { class: 'rk-alarm', role: 'dialog', 'aria-label': t('radioAlarm.title') },
            h('div', { class: 'rk-alarm__head' }, h('span', { class: 'rk-alarm__title' }, t('radioAlarm.title')), h('label', { class: 'rk-alarm__toggle' }, sw, h('span', { class: 'rk-alarm__knob' }))),
            row(t('radioAlarm.hour'), timeIn),
            days,
            row(t('radioAlarm.radio'), radioSel),
            row(t('radioAlarm.fade'), fadeSel),
            next,
            h('p', { class: 'rk-alarm__note' }, t('radioAlarm.note')));
        paintNext();
        document.body.append(panel);
        // Above the bell, inside the window.
        const r = barAnchor(bar, btn).getBoundingClientRect();
        const w = panel.offsetWidth;
        panel.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
        panel.style.bottom = Math.max(8, window.innerHeight - r.top + 10) + 'px';
        requestAnimationFrame(() => panel && panel.classList.add('is-on'));
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('keydown', onKey, true);
    }
    place();
    const obs = typeof MutationObserver !== 'undefined' ? new MutationObserver(place) : null;
    if (obs) obs.observe(bar, { childList: true, subtree: true });
    const off = alarm.onChange(paint);
    const offLang = onLangChange(paint);
    const tick = setInterval(paint, 60000);
    return () => { if (obs) obs.disconnect(); off(); offLang(); clearInterval(tick); close(); };
}

