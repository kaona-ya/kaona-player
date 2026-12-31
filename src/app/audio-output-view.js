// Réglages › Son de cet ordinateur: the output and the Signature equalizer
// (audio-output.js + eq-core.js). Desktop app, and the equalizer alone on
// Android (its native engine); the web version gets the output alone where the
// browser has setSinkId.

import { h } from './dom.js';
import { icon } from './icons.js';
import { syncSelect } from './kaona-select.js';
import { EQ_BANDS, EQ_PRESETS } from './audio-output.js';
import {
    FREQ_COUNT, FREQ_MIN, FREQ_MAX, GAIN_LIMIT,
    freqAt, idxOfFreq, clampGain, drawSegment, flatCurve, defaultNodes,
} from './eq-core.js';
import { t } from './i18n.js';
import { strictPlayingNow, onStrictPlaying } from './spotify-strict.js';

const bandLabel = (f) => (f >= 1000 ? `${f / 1000}k` : String(f));

/// `ask(title, value)`: the app's own question sheet for a preset's name
/// (views.js promptSheet), given on the phones where a web view may have no
/// prompt(); without it, the browser's. `popup`: the equalizer alone, compact, for the bar's sound window (sound-popover.js).
export function audioOutputSection({ audioOut, toast, phone = false, here = null, bitPerfect = false, ask = null, popup = false }) {
    // « ce MacBook », « cet ordinateur » (platform.thisDevice, in the interface's language).
    const where = here || t('audioOutputView.thisComputer');
    if (!audioOut) return null;
    // Bit-perfect (Windows' engine, bit-perfect-view.js): the engine's own
    // outputs replace this list, and the equalizer stays in sight, greyed:
    // nothing may touch the samples.
    const locked = !!bitPerfect;
    const all = locked ? { ...audioOut.supports, output: false, eq: true, glue: true } : audioOut.supports;
    const sup = popup ? { ...all, output: false } : all;
    if (!sup.output && !sup.eq) return null;

    const outBox = h('div', { class: 'form__row aov-out', style: { alignItems: 'center', gap: '12px', marginBottom: '10px' } });
    async function fillOutputs() {
        let r;
        try { r = await audioOut.outputs(); } catch { r = { named: false, list: [] }; }
        const cur = audioOut.output;
        const select = h('select', {
            class: 'select', 'aria-label': t('audioOutputView.output.label'), style: { maxWidth: '340px' },
            onchange: async (e) => {
                const id = e.target.value;
                const label = (r.list.find((d) => d.id === id) || {}).label || '';
                try { await audioOut.setOutput(id, label); toast(id ? t('audioOutputView.output.soundOn', { name: label }) : t('audioOutputView.output.soundOnDefault')); } catch (ex) { toast(t('audioOutputView.output.failed', { msg: ex.message || ex }), 5000); fillOutputs(); }
            },
        },
            r.system ? null : h('option', { value: '' }, t('audioOutputView.output.systemDefault')),
            ...r.list.map((d) => h('option', { value: d.id, selected: d.id === cur.id }, d.label)));
        // Without the permission Windows lists no output at all, only « default ».
        const names = r.named ? null : h('button', {
            class: 'btn',
            title: t('audioOutputView.names.title'),
            onclick: async () => {
                try { await audioOut.unlockNames(); fillOutputs(); } catch { toast(t('audioOutputView.names.denied'), 5000); }
            },
        }, t('audioOutputView.names.show'));
        outBox.replaceChildren(...[h('span', null, t('audioOutputView.output.title')), select, names,
            names ? h('span', { class: 'muted', style: { fontSize: '12px' } }, t('audioOutputView.names.hint')) : null].filter(Boolean));
    }
    if (sup.output) fillOutputs();
    // The Mac's output changed elsewhere (menu bar, AirPods put on): the list
    // follows, unless it is being used. Stops once the page is left.
    let shown = false, seen = '';
    const offOut = sup.output ? audioOut.onChange(() => {
        if (!outBox.isConnected) { if (shown) offOut(); return; }
        shown = true;
        const now = JSON.stringify(audioOut.output);
        if (now !== seen && !outBox.contains(document.activeElement)) { seen = now; fillOutputs(); }
    }) : null;

    let eqBox = null;
    if (sup.eq) {
        const st = audioOut.eq;
        const sliders = EQ_BANDS.map((f, i) => {
            const val = h('span', { class: 'eq__val' }, fmtDb(st.gains[i]));
            const input = h('input', {
                type: 'range', min: '-12', max: '12', step: '0.5', value: String(st.gains[i]), class: 'eq__range', 'aria-label': `${bandLabel(f)} Hz`,
                oninput: (e) => {
                    const gains = audioOut.eq.gains;
                    gains[i] = Number(e.target.value);
                    val.textContent = fmtDb(gains[i]);
                    audioOut.setEq({ gains, on: true });
                    syncControls();
                },
            });
            return { input, val, el: h('label', { class: 'eq__band' }, val, input, h('span', { class: 'eq__f' }, bandLabel(f))) };
        });

        const on = h('input', {
            type: 'checkbox',
            checked: !!st.on,
            onchange: (e) => { audioOut.setEq({ on: !!e.target.checked }); syncControls(); },
        });

        const preset = h('select', {
            class: 'select', 'aria-label': t('audioOutputView.eq.preset'),
            onchange: (e) => {
                const v = e.target.value;
                if (v === 'custom') return;
                if (v.startsWith('user:') && audioOut.applyUserPreset) {
                    audioOut.applyUserPreset(v);
                } else {
                    audioOut.setEq({ preset: v, on: true });
                }
                syncControls();
            },
        });

        // The window's presets: a chip each, his own with a cross.
        const chips = popup ? h('div', { class: 'snd__chips', role: 'group', 'aria-label': t('audioOutputView.eq.preset') }) : null;
        let drawnChips = '';
        function drawChips() {
            const list = [...Object.entries(EQ_PRESETS).map(([id, p]) => ({ id, name: p.label.replace(/\s*[(（].*[)）]$/, ''), full: p.label })), ...(audioOut.userPresets || []).map((u) => ({ id: u.id, name: u.name, own: true }))];
            const key = JSON.stringify(list);
            if (key !== drawnChips) {
                drawnChips = key;
                chips.replaceChildren(...list.map((p) => h('span', { class: 'snd__chip', 'data-preset': p.id },
                    h('button', { type: 'button', title: p.full && p.full !== p.name ? p.full : null, onclick: () => {
                        if (p.own) audioOut.applyUserPreset(p.id); else audioOut.setEq({ preset: p.id, on: true });
                        syncControls();
                    } }, p.name),
                    p.own ? h('button', { type: 'button', class: 'snd__chipx', title: t('audioOutputView.eq.deletePreset'), 'aria-label': t('audioOutputView.eq.deletePreset') + ' : ' + p.name, onclick: () => { audioOut.deleteUserPreset(p.id); syncControls(); } }, icon('close', { size: 11 })) : null)));
            }
            const cur = audioOut.eq;
            for (const c of chips.children) {
                const lit = !!cur.on && c.dataset.preset === cur.preset;
                c.classList.toggle('is-on', lit);
                c.firstElementChild.setAttribute('aria-pressed', String(lit));
            }
        }

        function rebuildPresetOptions() {
            if (chips) { drawChips(); return; }
            const cur = audioOut.eq.preset;
            const userList = audioOut.userPresets || [];
            preset.replaceChildren(
                ...Object.entries(EQ_PRESETS).map(([k, p]) => h('option', { value: k, selected: cur === k }, p.label)),
                ...userList.map((u) => h('option', { value: u.id, selected: cur === u.id }, `★ ${u.name}`)),
                h('option', { value: 'custom', selected: cur === 'custom' }, t('audioOutputView.eq.custom')),
            );
        }

        // Mode switcher: Crayon (draw) / Nœuds (nodes) / Bandes (sliders)
        const modeBtn = (m, label) => h('button', {
            type: 'button',
            class: 'btn sig-eq__mode-btn',
            'data-mode': m,
            onclick: () => {
                audioOut.setEq({ mode: m });
                syncControls();
            },
        }, label);
        const btnDraw = modeBtn('draw', t('audioOutputView.eq.modeDraw'));
        const btnNodes = modeBtn('nodes', t('audioOutputView.eq.modeNodes'));
        const btnSliders = modeBtn('sliders', t('audioOutputView.eq.modeSliders'));

        // Glue button with live Gain Reduction badge
        const grBadge = h('span', { class: 'sig-eq__gr' }, '');
        const glueBtn = h('button', {
            type: 'button',
            class: 'btn sig-eq__glue-btn',
            title: t('audioOutputView.eq.glueHint'),
            onclick: () => {
                const cur = audioOut.eq;
                audioOut.setEq({ glue: !cur.glue, on: true });
                syncControls();
            },
        }, t('audioOutputView.eq.glue'), popup ? null : grBadge);

        const fmBtn = h('button', {
            type: 'button',
            class: 'btn sig-eq__fm-btn',
            title: t('snd.fm'),
            onclick: () => {
                audioOut.setEq({ fm: !audioOut.eq.fm, on: true });
                syncControls();
            },
        }, 'FM');

        // What Glue and FM hold back: in figures in Réglages; in the window, a line under each, whose length follows the
        // music (figures would push the buttons beside them).
        function showHeld() {
            const [glue, fm] = [audioOut.eq.glue && audioOut.glueReductionDb ? audioOut.glueReductionDb() : 0, audioOut.fmReductionDb ? audioOut.fmReductionDb() : 0];
            if (popup) for (const [b, db] of [[glueBtn, glue], [fmBtn, fm]]) b.style.setProperty('--held', Math.min(1, db / 12).toFixed(2));
            else grBadge.textContent = glue > 0.05 ? ` -${glue.toFixed(1)} dB` : '';
        }

        // A/B flat comparison button
        const abBtn = h('button', {
            type: 'button',
            class: 'btn sig-eq__ab-btn',
            title: t('audioOutputView.eq.abHint'),
            onclick: () => {
                const cur = audioOut.eq;
                audioOut.setEq({ ab: !cur.ab });
                syncControls();
            },
        }, t('audioOutputView.eq.ab'));

        // Save / delete user preset buttons
        const saveBtn = h('button', {
            type: 'button',
            class: 'btn',
            onclick: async () => {
                let name = '';
                if (typeof ask === 'function') name = await ask(t('audioOutputView.eq.savePrompt'), '');
                else if (typeof window !== 'undefined' && typeof window.prompt === 'function') name = window.prompt(t('audioOutputView.eq.savePrompt'), '');
                if (!name || !name.trim()) return;
                if (audioOut.saveUserPreset) {
                    audioOut.saveUserPreset(name.trim());
                    rebuildPresetOptions();
                    syncControls();
                }
            },
        }, t('audioOutputView.eq.savePreset'));

        const delBtn = h('button', {
            type: 'button',
            class: 'btn',
            style: { display: 'none' },
            onclick: () => {
                const cur = audioOut.eq.preset;
                if (cur && cur.startsWith('user:') && audioOut.deleteUserPreset) {
                    audioOut.deleteUserPreset(cur);
                    rebuildPresetOptions();
                    syncControls();
                }
            },
        }, t('audioOutputView.eq.deletePreset'));

        // Signature EQ interactive canvas (61-point freehand pencil + parametric nodes + 8192 FFT spectrum)
        const canvas = h('canvas', {
            class: 'sig-eq__canvas',
            width: 620,
            height: 210,
            title: t('audioOutputView.eq.drawHint'),
        });
        const canvasWrap = h('div', { class: 'sig-eq__canvas-wrap' },
            canvas,
            popup ? null : h('div', { class: 'sig-eq__hint muted' }, t('audioOutputView.eq.drawHint')),
        );
        const slidersWrap = h('div', { class: 'eq' }, ...sliders.map((s) => s.el));

        // Interactive canvas state
        let drawing = false;
        let lastIdx = 0;
        let lastGain = 0;
        let dragNodeIdx = -1;
        let hoverNodeIdx = -1;

        const PAD_L = 36, PAD_R = 14, PAD_T = 14, PAD_B = 24;
        // Drawn in CSS pixels on a backing store of the canvas's real size
        // times the screen's pixel ratio: the fixed 620 × 210 stretched to
        // the panel's width blurred the curve and squashed the labels.
        let cssW = 620, cssH = 210, dpr = 1;
        function fitCanvas() {
            const w = Math.round(canvas.clientWidth || 0) || cssW;
            const ht = Math.round(canvas.clientHeight || 0) || cssH;
            const d = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
            if (w === cssW && ht === cssH && d === dpr && canvas.width === Math.round(w * d)) return;
            cssW = w; cssH = ht; dpr = d;
            canvas.width = Math.round(w * d);
            canvas.height = Math.round(ht * d);
        }
        const plotW = () => cssW - PAD_L - PAD_R;
        const plotH = () => cssH - PAD_T - PAD_B;
        const xForIdx = (i) => PAD_L + (i / (FREQ_COUNT - 1)) * plotW();
        const idxForX = (x) => Math.max(0, Math.min(FREQ_COUNT - 1, ((x - PAD_L) / Math.max(1, plotW())) * (FREQ_COUNT - 1)));
        const yForGain = (g) => PAD_T + (0.5 - clampGain(g, 12) / 24) * plotH();
        const gainForY = (y) => clampGain((0.5 - (y - PAD_T) / Math.max(1, plotH())) * 24, 12);

        function canvasCoords(e) {
            const r = canvas.getBoundingClientRect();
            const sx = cssW / Math.max(1, r.width);
            const sy = cssH / Math.max(1, r.height);
            return { x: (e.clientX - r.left) * sx, y: (e.clientY - r.top) * sy };
        }

        // A finger needs more room than a mouse: a node is caught 24 px around
        // it on a touch screen (a 48 px target), and drawn a little larger.
        const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
        const NODE_HIT = coarse ? 24 : 18;
        const NODE_R = coarse ? 7 : 5.5;
        function nearestNode(x, y, nodes) {
            let best = -1;
            let bestDist = NODE_HIT * NODE_HIT;
            nodes.forEach((n, idx) => {
                const nx = xForIdx(idxOfFreq(n.freq));
                const ny = yForGain(n.gain);
                const d2 = (nx - x) ** 2 + (ny - y) ** 2;
                if (d2 < bestDist) { bestDist = d2; best = idx; }
            });
            return best;
        }

        canvas.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            canvas.setPointerCapture(e.pointerId);
            const { x, y } = canvasCoords(e);
            const cur = audioOut.eq;
            if (cur.mode === 'nodes') {
                const nodes = cur.nodes || defaultNodes();
                dragNodeIdx = nearestNode(x, y, nodes);
                if (dragNodeIdx >= 0) {
                    const f = freqAt(idxForX(x));
                    const g = gainForY(y);
                    nodes[dragNodeIdx] = { ...nodes[dragNodeIdx], freq: Math.round(f), gain: Math.round(g * 10) / 10 };
                    audioOut.setEq({ nodes, on: true });
                    syncControls();
                }
            } else {
                drawing = true;
                lastIdx = idxForX(x);
                lastGain = gainForY(y);
                const nextCurve = drawSegment(cur.curve, lastIdx, lastGain, lastIdx, lastGain, 1);
                audioOut.setEq({ curve: nextCurve, on: true });
                syncControls();
            }
        });

        canvas.addEventListener('pointermove', (e) => {
            const { x, y } = canvasCoords(e);
            const cur = audioOut.eq;
            if (cur.mode === 'nodes') {
                const nodes = cur.nodes || defaultNodes();
                if (dragNodeIdx >= 0) {
                    const f = freqAt(idxForX(x));
                    const g = gainForY(y);
                    nodes[dragNodeIdx] = { ...nodes[dragNodeIdx], freq: Math.round(f), gain: Math.round(g * 10) / 10 };
                    audioOut.setEq({ nodes, on: true });
                    syncControls();
                } else {
                    hoverNodeIdx = nearestNode(x, y, nodes);
                }
                return;
            }
            if (!drawing) return;
            const idx = idxForX(x);
            const gain = gainForY(y);
            const nextCurve = drawSegment(cur.curve, lastIdx, lastGain, idx, gain, 2);
            lastIdx = idx;
            lastGain = gain;
            audioOut.setEq({ curve: nextCurve, on: true });
            syncControls();
        });

        const endPointer = () => { drawing = false; dragNodeIdx = -1; };
        canvas.addEventListener('pointerup', endPointer);
        canvas.addEventListener('pointercancel', endPointer);
        canvas.addEventListener('dblclick', () => {
            audioOut.setEq({ preset: 'flat', curve: flatCurve(), nodes: defaultNodes() });
            syncControls();
        });
        canvas.addEventListener('wheel', (e) => {
            const cur = audioOut.eq;
            if (cur.mode !== 'nodes') return;
            const { x, y } = canvasCoords(e);
            const nodes = cur.nodes || defaultNodes();
            const ni = nearestNode(x, y, nodes);
            if (ni < 0) return;
            e.preventDefault();
            const q = Math.max(0.4, Math.min(6, (Number(nodes[ni].q) || 1.2) * (e.deltaY < 0 ? 1.12 : 0.89)));
            nodes[ni] = { ...nodes[ni], q: Math.round(q * 100) / 100 };
            audioOut.setEq({ nodes, on: true });
            syncControls();
        }, { passive: false });

        // Its colours: the window's are the app's (the accent, the ink of its text), read when it opens.
        const ink = (a) => (popup ? `rgba(${look.ink}, ${a})` : `rgba(255,255,255,${a})`);
        const look = { ink: '255, 255, 255', acc: '167, 139, 250' };
        function readLook() {
            const s = popup && canvas.isConnected && typeof getComputedStyle === 'function' ? getComputedStyle(canvas) : null;
            if (!s) return;
            const rgb = (v) => (/^\s*[\d.]+\s*,/.test(v) ? v.trim() : '');
            look.ink = rgb(s.getPropertyValue('--snd-ink')) || look.ink;
            // A mix can be written in any colour space: one pixel painted with it gives its three numbers.
            const dot = document.createElement('canvas').getContext('2d');
            if (!dot || !dot.getImageData) return;
            dot.fillStyle = s.color;
            dot.fillRect(0, 0, 1, 1);
            look.acc = [...dot.getImageData(0, 0, 1, 1).data].slice(0, 3).join(', ');
        }
        const acc = (a) => `rgba(${look.acc}, ${a})`;

        function drawCanvas() {
            const ctx2d = canvas.getContext && canvas.getContext('2d');
            if (!ctx2d) return;
            fitCanvas();
            if (ctx2d.setTransform) ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
            const W = cssW;
            const H = cssH;
            const pw = plotW();
            const ph = plotH();
            ctx2d.clearRect(0, 0, W, H);

            // Background (the window's is its glass)
            if (!popup) {
                ctx2d.fillStyle = 'rgba(12, 12, 18, 0.72)';
                ctx2d.beginPath();
                if (ctx2d.roundRect) ctx2d.roundRect(0, 0, W, H, 10);
                else ctx2d.rect(0, 0, W, H);
                ctx2d.fill();
            }

            // Grid lines (dB)
            const dbSteps = [12, 6, 0, -6, -12];
            ctx2d.font = '10px system-ui, -apple-system, sans-serif';
            ctx2d.textAlign = 'right';
            ctx2d.textBaseline = 'middle';
            for (const db of dbSteps) {
                const y = Math.round(yForGain(db)) + 0.5;
                ctx2d.strokeStyle = db === 0 ? ink(0.22) : ink(0.07);
                ctx2d.lineWidth = 1;
                ctx2d.beginPath();
                ctx2d.moveTo(PAD_L, y);
                ctx2d.lineTo(W - PAD_R, y);
                ctx2d.stroke();
                ctx2d.fillStyle = ink(popup ? 0.5 : 0.45);
                ctx2d.fillText((db > 0 ? '+' : '') + db, PAD_L - 6, y);
            }

            // Grid lines (Frequency)
            ctx2d.textAlign = 'center';
            ctx2d.textBaseline = 'top';
            for (const f of EQ_BANDS) {
                const x = Math.round(xForIdx(idxOfFreq(f))) + 0.5;
                ctx2d.strokeStyle = ink(0.06);
                ctx2d.beginPath();
                ctx2d.moveTo(x, PAD_T);
                ctx2d.lineTo(x, H - PAD_B);
                ctx2d.stroke();
                ctx2d.fillStyle = ink(popup ? 0.5 : 0.45);
                ctx2d.fillText(bandLabel(f), x, H - PAD_B + 6);
            }

            // Real-time 8192-point FFT spectrum backdrop
            const spec = audioOut.spectrum ? audioOut.spectrum(FREQ_COUNT) : null;
            if (spec) {
                const specGrad = ctx2d.createLinearGradient(0, PAD_T, 0, H - PAD_B);
                specGrad.addColorStop(0, popup ? ink(0.16) : 'rgba(139, 92, 246, 0.32)');
                specGrad.addColorStop(1, popup ? ink(0.02) : 'rgba(139, 92, 246, 0.02)');
                ctx2d.fillStyle = specGrad;
                ctx2d.beginPath();
                ctx2d.moveTo(xForIdx(0), H - PAD_B);
                for (let i = 0; i < FREQ_COUNT; i++) {
                    const sx = xForIdx(i);
                    const sy = (H - PAD_B) - spec[i] * ph * 0.92;
                    ctx2d.lineTo(sx, sy);
                }
                ctx2d.lineTo(xForIdx(FREQ_COUNT - 1), H - PAD_B);
                ctx2d.closePath();
                ctx2d.fill();

                ctx2d.strokeStyle = popup ? ink(0.22) : 'rgba(167, 139, 250, 0.45)';
                ctx2d.lineWidth = 1.2;
                ctx2d.beginPath();
                for (let i = 0; i < FREQ_COUNT; i++) {
                    const sx = xForIdx(i);
                    const sy = (H - PAD_B) - spec[i] * ph * 0.92;
                    if (i === 0) ctx2d.moveTo(sx, sy);
                    else ctx2d.lineTo(sx, sy);
                }
                ctx2d.stroke();
            }

            // EQ Curve
            const cur = audioOut.eq;
            const curve = cur.ab ? flatCurve() : (cur.curve || flatCurve());
            const yZero = yForGain(0);
            const active = !!(cur.on && !cur.ab);

            const fillGrad = ctx2d.createLinearGradient(0, PAD_T, 0, H - PAD_B);
            fillGrad.addColorStop(0, active ? (popup ? acc(0.34) : 'rgba(232, 93, 42, 0.34)') : 'rgba(160, 160, 175, 0.14)');
            fillGrad.addColorStop(0.5, popup ? acc(0.04) : 'rgba(232, 93, 42, 0.04)');
            fillGrad.addColorStop(1, active ? (popup ? acc(0.34) : 'rgba(139, 92, 246, 0.30)') : 'rgba(160, 160, 175, 0.14)');

            ctx2d.fillStyle = fillGrad;
            ctx2d.beginPath();
            ctx2d.moveTo(xForIdx(0), yZero);
            for (let i = 0; i < FREQ_COUNT; i++) {
                ctx2d.lineTo(xForIdx(i), yForGain(curve[i] || 0));
            }
            ctx2d.lineTo(xForIdx(FREQ_COUNT - 1), yZero);
            ctx2d.closePath();
            ctx2d.fill();

            ctx2d.strokeStyle = active ? (popup ? acc(1) : '#ff7a45') : popup ? ink(0.4) : 'rgba(200, 200, 214, 0.55)';
            ctx2d.lineWidth = 2.4;
            ctx2d.lineJoin = 'round';
            ctx2d.lineCap = 'round';
            ctx2d.beginPath();
            for (let i = 0; i < FREQ_COUNT; i++) {
                const cx = xForIdx(i);
                const cy = yForGain(curve[i] || 0);
                if (i === 0) ctx2d.moveTo(cx, cy);
                else ctx2d.lineTo(cx, cy);
            }
            ctx2d.stroke();

            // Parametric nodes overlay when in 'nodes' mode
            if (cur.mode === 'nodes') {
                const nodes = cur.nodes || defaultNodes();
                nodes.forEach((n, idx) => {
                    const nx = xForIdx(idxOfFreq(n.freq));
                    const ny = yForGain(n.gain);
                    ctx2d.beginPath();
                    ctx2d.arc(nx, ny, idx === hoverNodeIdx || idx === dragNodeIdx ? NODE_R + 1.5 : NODE_R, 0, Math.PI * 2);
                    ctx2d.fillStyle = idx === dragNodeIdx ? '#fff' : popup ? acc(1) : '#ff7a45';
                    ctx2d.fill();
                    ctx2d.lineWidth = 1.8;
                    ctx2d.strokeStyle = '#121218';
                    ctx2d.stroke();
                });
            }
        }

        function syncControls() {
            const cur = audioOut.eq;
            on.checked = !!cur.on;
            rebuildPresetOptions();
            if (!popup) { preset.value = cur.preset || 'custom'; syncSelect(preset); }
            const g = cur.gains;
            sliders.forEach((s, i) => {
                s.input.value = String(g[i]);
                s.val.textContent = fmtDb(g[i]);
            });
            for (const b of [btnDraw, btnNodes, btnSliders]) {
                const activeMode = b.getAttribute('data-mode') === cur.mode;
                b.classList.toggle('btn--primary', activeMode);
                // The glass dress (dressed once, at first sight) follows the mode chosen since.
                if (/(^| )k-liquid( |$)/.test(b.className || '')) b.classList.toggle('k-liquid--accent', activeMode);
                b.setAttribute('aria-pressed', String(activeMode));
            }
            for (const [b, lit] of [[glueBtn, cur.glue], [fmBtn, cur.fm], [abBtn, cur.ab]]) {
                b.classList.toggle('btn--primary', !!lit);
                b.setAttribute('aria-pressed', String(!!lit));
            }
            delBtn.style.display = cur.preset && String(cur.preset).startsWith('user:') ? '' : 'none';
            canvasWrap.style.display = cur.mode === 'sliders' ? 'none' : '';
            slidersWrap.style.display = cur.mode === 'sliders' ? '' : 'none';
            showHeld();
            drawCanvas();
        }

        rebuildPresetOptions();
        syncControls();
        // Drawn again at its real size once laid out, and when the panel is resized. Its first word
        // can come before the page is in the document (Réglages is built, then shown): the watch waits
        // for it, and stops only once the canvas has been on the page and left it (Lucas, 13 Nov.: the
        // curve drawn at 620 × 210 then stretched to the panel, « très flou »).
        if (typeof ResizeObserver === 'function') {
            let shown = false;
            const ro = new ResizeObserver(() => {
                if (!canvas.isConnected) { if (shown) ro.disconnect(); return; }
                shown = true;
                readLook();
                if (canvasWrap.style.display !== 'none') drawCanvas();
            });
            ro.observe(canvas);
        }

        // Animation loop for real-time FFT spectrum and Glue gain-reduction meter while visible
        let rafId = 0;
        function tick() {
            if (!eqBox || !eqBox.isConnected) { rafId = 0; return; }
            if (audioOut.eq.mode !== 'sliders') drawCanvas();
            showHeld();
            if (typeof requestAnimationFrame === 'function') rafId = requestAnimationFrame(tick);
        }
        if (typeof requestAnimationFrame === 'function') rafId = requestAnimationFrame(tick);

        const offEq = audioOut.onChange(() => {
            if (eqBox && !eqBox.isConnected) { offEq(); return; }
            syncControls();
            if (!rafId && typeof requestAnimationFrame === 'function') rafId = requestAnimationFrame(tick);
        });

        const reset = () => {
            audioOut.setEq({ preset: 'flat', curve: flatCurve(), nodes: defaultNodes(), ab: false });
            syncControls();
        };
        const mini = (name, label, onclick) => h('button', { type: 'button', class: 'snd__ico', title: label, 'aria-label': label, onclick }, icon(name, { size: 15 }));
        on.setAttribute('aria-label', t('audioOutputView.eq.toggle'));
        eqBox = popup ? h('div', { class: 'snd__part snd__eq' },
            h('div', { class: 'snd__head' }, h('h2', { class: 'snd__t' }, t('eqPopover.title')), h('label', { class: 'snd__sw' }, on)),
            chips,
            canvasWrap,
            slidersWrap,
            h('div', { class: 'snd__tools' },
                h('div', { class: 'snd__seg' }, btnDraw, btnNodes, btnSliders),
                sup.glue ? glueBtn : null,
                sup.fm ? fmBtn : null,
                abBtn,
                h('span', { class: 'snd__end' }, mini('reset', t('audioOutputView.eq.reset'), reset), mini('plus', t('audioOutputView.eq.savePreset').replace(/^\+\s*/, ''), () => saveBtn.click())))) : h('div', { class: 'sig-eq' },
            h('div', { class: 'form__row sig-eq__toolbar', style: { alignItems: 'center', gap: '8px', marginBottom: '10px', flexWrap: 'wrap' } },
                h('label', { class: 'check' }, on, t('audioOutputView.eq.toggle')),
                h('div', { class: 'sig-eq__modes', style: { display: 'inline-flex', gap: '4px' } }, btnDraw, btnNodes, btnSliders),
                // « Glue » only where the engine has its compressor (not the phones' native engines).
                sup.glue ? glueBtn : null,
                sup.fm ? fmBtn : null,
                abBtn,
                preset,
                saveBtn,
                delBtn,
                h('button', {
                    type: 'button',
                    class: 'btn',
                    onclick: reset,
                }, t('audioOutputView.eq.reset'))),
            canvasWrap,
            slidersWrap);
    }

    // Strict Spotify: the equalizer stays in sight, greyed, while a Spotify song plays.
    const spotifyNote = h('p', { class: 'muted', role: 'status' }, t('spotifyStrict.effectsOff'));
    const eqHolder = eqBox && !locked ? h('div', null, eqBox) : null;
    if (eqHolder) {
        const follow = (on) => {
            spotifyNote.hidden = !on;
            eqHolder.classList.toggle('is-disabled', on);
            if (on) { eqHolder.setAttribute('aria-disabled', 'true'); eqHolder.setAttribute('inert', ''); } else { eqHolder.removeAttribute('aria-disabled'); eqHolder.removeAttribute('inert'); }
        };
        follow(strictPlayingNow());
        const stop = onStrictPlaying((on) => { if (!eqHolder.isConnected) { stop(); return; } follow(on); });
    }
    if (popup) return h('div', null, eqHolder ? spotifyNote : null, eqHolder || eqBox);
    return h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, phone ? t('audioOutputView.titlePhone') : t('audioOutputView.titleComputer', { here: where })),
        h('p', { class: 'muted' }, phone
            ? t('audioOutputView.introPhone')
            : t('audioOutputView.introComputer', { here: where })),
        sup.output ? outBox : null,
        locked && eqBox ? h('p', { class: 'muted' }, t('bitPerfect.disabled')) : null,
        eqHolder ? spotifyNote : null,
        locked && eqBox ? h('div', { class: 'is-disabled', 'aria-disabled': 'true', inert: true }, eqBox) : (eqHolder || eqBox));
}

function fmtDb(g) { return (g > 0 ? '+' : '') + g; }
