// « Assembler un film » (Atelier, lot 2) : la page `#/atelier/assembler`. Un film de base, d'autres fichiers
// d'où prendre des pistes, les pistes à garder (ordre, langue, nom, par défaut, forcée, décalage), les
// garde-fous (atelier-core.js, checkPlan), puis mkvmerge (atelier.rs) écrit un NOUVEAU fichier, avec sa
// progression et Annuler. Le calcul est dans atelier-core.js ; ici, l'écran seulement.
// L'état reste en mémoire tant que l'app tourne : aller voir les infos d'un fichier et revenir ne perd rien.
// Deux modes, chacun son état : l'ordinateur (`#/atelier/assembler`, atelier.rs) et le lecteur réseau (`#/atelier/nas`,
// lot 3 : l'hôte vient d'atelier-nas.js, `ctx.platform.nas`, et kaona-api fait le travail ; admin et VIP).

import { h, fmtBytes } from './dom.js';
import { icon } from './icons.js';
import { L } from './i18n.js';
import {
    readFile, newPlan, addFileToPlan, removeFileFromPlan, setDefault, keepTrack, movePlan, checkPlan, mergeArgs,
    outputPathFor, dirOf, trackSummary, langLabel, fmtDuration, TYPE_LABEL, estimateBytes, isMergeSource,
} from './atelier-core.js';

const blank = () => ({ files: [], plan: [], output: '', outputTouched: false, free: null, job: null, percent: 0, result: null, busy: false, find: null });
const states = { local: blank(), nas: blank() };
let state = states.local;
let mounted = null; // { root, ctx, mode }
const modeOf = (ctx) => (ctx.platform && ctx.platform.nas ? 'nas' : 'local');

function redraw() {
    if (mounted && mounted.root.isConnected !== false) mounted.root.replaceChildren(...view(mounted.ctx));
}

/** Ajoute un fichier (le premier devient le film de base). */
async function addFile(ctx, path) {
    if (!path) return;
    if (!ctx.platform.nas && !isMergeSource(path)) {
        ctx.toast('On assemble des vidéos, du son (.mka, .ac3, .dts…) ou des sous-titres (.srt, .ass, .sup)');
        return;
    }
    if (state.files.some((f) => f.path === path)) {
        ctx.toast('Ce fichier est déjà dans la liste');
        return;
    }
    if (state.job) return;
    state.busy = true;
    redraw();
    try {
        const [json, mi] = await Promise.all([
            ctx.platform.atelierIdentify(path),
            ctx.platform.localMediaInfo(path).catch(() => null),
        ]);
        const file = readFile(path, json, { size: (mi && mi.size) || 0, mi: mi && mi.tracks });
        if (!file.tracks.length) throw new Error('aucune piste lisible');
        state.files.push(file);
        state.plan = addFileToPlan(state.plan, file, state.files.length - 1);
        state.result = null;
        if (state.files.length === 1 && !state.outputTouched) state.output = ctx.platform.outputFor ? ctx.platform.outputFor(path) : outputPathFor(path);
        await refreshFree(ctx);
    } catch (err) {
        ctx.toast(`${ctx.platform.nas ? 'NAS' : path.split(/[\\/]/).pop()} : ${err.message || err}`);
    } finally {
        state.busy = false;
        redraw();
    }
}

async function refreshFree(ctx) {
    state.free = null;
    if (!state.output || typeof ctx.platform.atelierFreeSpace !== 'function') return;
    try {
        const free = await ctx.platform.atelierFreeSpace(dirOf(state.output));
        state.free = typeof free === 'number' ? free : null;
    } catch {
        state.free = null;
    }
}

function reset() {
    Object.assign(state, blank());
}

/** Un fichier déposé sur la page (app.js, setupFileDrop). */
export function atelierMergeDrop(paths) {
    if (!mounted || mounted.mode !== 'local') return false;
    (async () => {
        for (const p of paths) await addFile(mounted.ctx, p);
    })();
    return true;
}

const listened = new Set();
function listen(ctx) {
    const mode = modeOf(ctx);
    if (listened.has(ctx.platform)) return;
    listened.add(ctx.platform);
    // Chaque mode écoute son hôte et ne touche qu'à son état ; l'écran seulement s'il est celui affiché.
    const st = states[mode];
    const shown = () => mounted && mounted.mode === mode;
    ctx.platform.onAtelierProgress?.(({ job, percent }) => {
        if (st.job !== job) return;
        st.percent = percent;
        if (!shown()) return;
        const bar = mounted.root.querySelector('.atelier-merge__bar > span');
        const label = mounted.root.querySelector('.atelier-merge__percent');
        if (bar) bar.style.width = `${percent}%`;
        if (label) label.textContent = `${percent} %`;
    });
    ctx.platform.onAtelierDone?.((done) => {
        if (st.job !== done.job) return;
        st.job = null;
        st.result = done;
        if (done.ok) ctx.toast(mode === 'nas' ? 'Film assemblé sur le NAS' : 'Film assemblé');
        else if (!done.cancelled) ctx.toast('L’assemblage a échoué');
        if (shown()) redraw();
    });
}

async function start(ctx) {
    const { args, inputs } = mergeArgs(state.files, state.plan);
    state.result = null;
    try {
        state.job = await ctx.platform.atelierMerge(args, inputs, state.output, estimateBytes(state.files, state.plan));
        state.percent = 0;
    } catch (err) {
        state.job = null;
        ctx.toast(err.message || String(err));
    }
    redraw();
}

/**
 * La page. ctx : { platform, toast, pickFile, pickOutput(defaultPath), openInfo(v), play(path), go(hash) }.
 */
export function atelierMergePage(ctx) {
    const mode = modeOf(ctx);
    state = states[mode];
    const root = h('div', { class: 'atelier atelier-merge' });
    mounted = { root, ctx, mode };
    listen(ctx);
    root.append(...view(ctx));
    if (pending) {
        const p = pending;
        pending = null;
        addFile(ctx, p);
    } else if (mode === 'nas' && !state.job && typeof ctx.platform.adopt === 'function') {
        // Un assemblage lancé avant (l'app fermée entre-temps) : sa progression et Annuler reviennent.
        const st = state;
        ctx.platform.adopt().then((j) => {
            if (!j || st.job) return;
            Object.assign(st, { job: j.job, percent: j.percent, output: j.name, result: null });
            if (mounted && mounted.mode === 'nas') redraw();
        });
    }
    return root;
}

let pending = null;
/** « Assembler… » sur un fichier (Atelier, Fichiers de l'ordinateur) : un nouvel assemblage, ce fichier pour base. */
export function atelierMergeWith(path, { nas = false } = {}) {
    state = states[nas ? 'nas' : 'local'];
    if (state.job) return false;
    reset();
    pending = path;
    return true;
}

function view(ctx) {
    const { files, plan } = state;
    const running = state.job != null;
    const nas = !!ctx.platform.nas;
    const head = h(
        'div',
        { class: 'page__head' },
        h('button', { class: 'btn btn--ghost atelier__back', type: 'button', title: 'Atelier', 'aria-label': 'Retour à l’Atelier', onClick: () => ctx.go('#/atelier') }, icon('back', { size: 18 })),
        h('h1', { class: 'page__title' }, nas ? 'Assembler un film sur le NAS' : 'Assembler un film')
    );
    const intro = h(
        'p',
        { class: 'atelier__intro' },
        nas
            ? 'Des films du NAS, assemblés par le NAS lui-même : le film de base, puis les films d’où prendre d’autres pistes (une piste Atmos, des sous-titres…). Rien n’est ré-encodé : un nouveau film est rangé dans le dossier « Atelier » du NAS, les fichiers d’origine ne bougent pas. Réservé à l’administrateur et aux VIP.'
            : 'Choisissez le film de base, puis les fichiers d’où prendre d’autres pistes (une piste Atmos, des sous-titres…). Rien n’est ré-encodé : un nouveau fichier .mkv est écrit, les fichiers d’origine ne bougent pas.'
    );
    if (typeof ctx.platform.atelierIdentify !== 'function') {
        return [head, intro, h('p', { class: 'atelier__dim' }, 'Disponible dans l’application Kaona Player, sur ordinateur.')];
    }

    const addBtn = h(
        'button',
        {
            class: 'btn btn--primary',
            type: 'button',
            disabled: running || state.busy,
            onClick: async () => {
                if (nas) {
                    state.find = state.find ? null : { q: '', results: [], busy: false };
                    redraw();
                    return;
                }
                const p = await ctx.pickFile().catch(() => null);
                if (p) addFile(ctx, p);
            },
        },
        icon('plus', { size: 16 }),
        nas ? (files.length ? ' Ajouter un film du NAS…' : ' Choisir le film de base…') : files.length ? ' Ajouter un fichier…' : ' Choisir le film de base…'
    );
    // lecteur réseau : chercher un film de la bibliothèque (Jellyfin), le choisir l'ajoute.
    let finder = null;
    if (nas && state.find) {
        const results = h('div', { class: 'atelier-merge__found' });
        const showResults = () =>
            results.replaceChildren(
                ...(state.find.busy ? [h('p', { class: 'atelier__dim' }, 'Recherche…')] : []),
                ...state.find.results.map((r) =>
                    h('button', { class: 'btn btn--ghost atelier-merge__found-item', type: 'button', disabled: files.some((f) => f.path === r.path), onClick: () => { state.find = null; addFile(ctx, r.path); } }, icon('film', { size: 16 }), ` ${r.title}${r.year ? ` (${r.year})` : ''}`)
                ),
                ...(!state.find.busy && state.find.q && !state.find.results.length ? [h('p', { class: 'atelier__dim' }, 'Aucun film de ce nom sur le NAS.')] : [])
            );
        let timer = null;
        const input = h('input', {
            class: 'atelier-merge__input atelier-merge__find-input', placeholder: 'Titre du film…', value: state.find.q,
            onInput: (ev) => {
                const q = ev.target.value;
                state.find.q = q;
                clearTimeout(timer);
                timer = setTimeout(async () => {
                    if (!state.find || state.find.q !== q) return;
                    state.find.busy = true;
                    showResults();
                    try { state.find.results = q.trim() ? await ctx.platform.findFilms(q) : []; } catch (err) { ctx.toast(err.message || String(err)); state.find.results = []; }
                    if (!state.find || state.find.q !== q) return;
                    state.find.busy = false;
                    showResults();
                }, 300);
            },
        });
        showResults();
        finder = h('div', { class: 'atelier-merge__find' }, input, results);
        setTimeout(() => input.focus && input.focus(), 0);
    }

    const fileList = h(
        'div',
        { class: 'atelier-merge__files' },
        files.map((f, i) =>
            h(
                'div',
                { class: 'atelier-merge__file' },
                h('span', { class: 'atelier-merge__tag' + (i === 0 ? ' is-base' : '') }, i === 0 ? 'Film de base' : L('Fichier {n}', { n: i + 1 })),
                h('div', { class: 'atelier-merge__file-main' }, h('div', { class: 'atelier-merge__file-name' }, f.name), h('div', { class: 'atelier__dim atelier-merge__file-sub' }, [fmtDuration(f.durationSec), f.size ? fmtBytes(f.size) : '', f.tracks.length > 1 ? `${f.tracks.length} pistes` : '1 piste', f.chapters ? `${f.chapters} chapitres` : ''].filter(Boolean).join(' · '))),
                nas ? null : h('button', { class: 'btn btn--ghost', type: 'button', title: 'Infos techniques', 'aria-label': 'Infos techniques', onClick: () => ctx.openInfo({ path: f.path }) }, icon('info', { size: 16 })),
                i === 0 && files.length > 1
                    ? null
                    : h('button', {
                          class: 'btn btn--ghost', type: 'button', title: 'Retirer', 'aria-label': 'Retirer ce fichier', disabled: running,
                          onClick: () => {
                              state.plan = removeFileFromPlan(state.plan, i);
                              state.files.splice(i, 1);
                              if (!state.files.length) reset();
                              redraw();
                          },
                      }, icon('close', { size: 16 }))
            )
        ),
        h('div', { class: 'atelier__actions' }, addBtn, state.busy ? h('span', { class: 'atelier__status' }, nas ? 'Le NAS lit les pistes…' : 'Lecture des pistes…') : nas ? null : h('span', { class: 'atelier__status' }, files.length ? 'Ou glissez d’autres fichiers sur cette page.' : 'Ou glissez un fichier sur cette page.')),
        finder
    );

    if (!files.length) return [head, intro, fileList];

    const checksBox = h('div', { class: 'atelier-merge__checks' });
    const goBtn = h('button', { class: 'btn btn--primary atelier-merge__go', type: 'button', onClick: () => start(ctx) }, icon('filmStack', { size: 16 }), ` ${L('Assembler')}`);
    const sizeLine = h('span', { class: 'atelier__status' });
    const refreshChecks = () => {
        const checks = checkPlan(files, state.plan, { free: state.free });
        checksBox.replaceChildren(
            ...checks.map((c) => h('p', { class: `atelier-merge__check is-${c.level}` }, icon('info', { size: 15 }), h('span', null, c.text)))
        );
        goBtn.disabled = running || !state.output || checks.some((c) => c.level === 'error');
        sizeLine.textContent = L('Environ {taille}', { taille: fmtBytes(estimateBytes(files, state.plan)) }) + (state.free != null ? ` · ${L('{taille} libres', { taille: fmtBytes(state.free) })}` : '');
    };

    const rows = plan.map((e, idx) => {
        const f = files[e.file];
        const t = f && f.tracks.find((x) => x.id === e.id);
        if (!t) return null;
        const update = (patch) => {
            Object.assign(e, patch);
            refreshChecks();
        };
        const sameTypeIdx = plan.filter((x) => x.type === e.type).indexOf(e);
        const sameTypeCount = plan.filter((x) => x.type === e.type).length;
        return h(
            'div',
            { class: 'atelier-merge__track' + (e.keep ? '' : ' is-off') },
            h('label', { class: 'atelier-merge__keep', title: e.keep ? 'Gardée' : 'Pas gardée' }, h('input', { type: 'checkbox', checked: e.keep, disabled: running, onChange: (ev) => { state.plan = keepTrack(state.plan, e.key, ev.target.checked); redraw(); } })),
            h(
                'div',
                { class: 'atelier-merge__order' },
                h('button', { class: 'btn btn--ghost', type: 'button', title: 'Monter', 'aria-label': 'Monter', disabled: running || sameTypeIdx === 0, onClick: () => { state.plan = movePlan(state.plan, e.key, -1); redraw(); } }, '↑'),
                h('button', { class: 'btn btn--ghost', type: 'button', title: 'Descendre', 'aria-label': 'Descendre', disabled: running || sameTypeIdx === sameTypeCount - 1, onClick: () => { state.plan = movePlan(state.plan, e.key, 1); redraw(); } }, '↓')
            ),
            h(
                'div',
                { class: 'atelier-merge__track-main' },
                h('div', { class: 'atelier-merge__track-title' }, h('span', { class: 'atelier-merge__type' }, TYPE_LABEL[e.type]), ' ', trackSummary(t), t.lang ? ` · ${langLabel(t.lang)}` : ''),
                h('div', { class: 'atelier__dim atelier-merge__file-sub' }, `${e.file === 0 ? 'Film de base' : L('Fichier {n}', { n: e.file + 1 })} · ${f.name}`)
            ),
            h(
                'div',
                { class: 'atelier-merge__fields' },
                h('label', null, 'Langue', h('input', { class: 'atelier-merge__input is-short', value: e.lang, disabled: running, placeholder: 'fr', onChange: (ev) => update({ lang: ev.target.value.trim() }) })),
                h('label', null, 'Nom', h('input', { class: 'atelier-merge__input', value: e.name, disabled: running, onChange: (ev) => update({ name: ev.target.value }) })),
                h('label', { class: 'atelier-merge__flag' }, h('input', { type: 'checkbox', checked: e.default, disabled: running, onChange: (ev) => { state.plan = setDefault(state.plan, e.key, ev.target.checked); redraw(); } }), 'Par défaut'),
                e.type === 'subtitles' ? h('label', { class: 'atelier-merge__flag' }, h('input', { type: 'checkbox', checked: e.forced, disabled: running, onChange: (ev) => update({ forced: ev.target.checked }) }), 'Forcée') : null,
                e.type !== 'video'
                    ? h('label', { title: 'Positif : la piste arrive plus tard ; négatif : plus tôt' }, 'Décalage (ms)', h('input', { class: 'atelier-merge__input is-short', type: 'number', step: '1', value: String(e.delayMs || 0), disabled: running, onChange: (ev) => update({ delayMs: Number(ev.target.value) || 0 }) }))
                    : null
            )
        );
    });

    const outInput = h('input', {
        class: 'atelier-merge__input atelier-merge__out',
        value: state.output,
        disabled: running,
        onChange: async (ev) => {
            state.output = ev.target.value.trim();
            state.outputTouched = true;
            await refreshFree(ctx);
            refreshChecks();
        },
    });
    const outRow = h(
        'div',
        { class: 'atelier-merge__output' },
        h('label', { class: 'atelier-merge__out-label' }, nas ? 'Nom du nouveau film (dossier « Atelier » du NAS)' : 'Nouveau fichier', outInput),
        !ctx.pickOutput ? null : h('button', {
            class: 'btn btn--ghost', type: 'button', disabled: running,
            onClick: async () => {
                const p = await ctx.pickOutput(state.output).catch(() => null);
                if (!p) return;
                state.output = /\.mkv$/i.test(p) ? p : `${p}.mkv`;
                state.outputTouched = true;
                await refreshFree(ctx);
                redraw();
            },
        }, 'Changer…')
    );

    let bottom;
    if (running) {
        bottom = h(
            'div',
            { class: 'atelier-merge__run' },
            h('div', { class: 'atelier-merge__bar' }, h('span', { style: { width: `${state.percent}%` } })),
            h('span', { class: 'atelier-merge__percent' }, `${state.percent} %`),
            h('button', { class: 'btn btn--ghost', type: 'button', onClick: () => ctx.platform.atelierCancel(state.job) }, 'Annuler')
        );
    } else if (state.result && state.result.ok) {
        const out = state.result.output;
        // « Could not keep a track's UID… » : mkvmerge en donne un neuf, sans conséquence ; pas la peine d'en parler.
        const warnings = (state.result.warnings || []).filter((w) => !/track's UID/i.test(w));
        bottom = nas
            ? h(
                  'div',
                  { class: 'atelier-merge__done' },
                  h('p', null, icon('check', { size: 15 }), ' ', L('Nouveau film rangé dans l’Atelier du NAS :'), ' ', h('strong', null, out)),
                  h('p', { class: 'atelier__dim' }, 'Jellyfin l’ajoute aux films (quelques minutes au plus) ; il se lit ensuite partout, la box comprise.'),
                  warnings.length ? h('p', { class: 'atelier__dim' }, L('mkvmerge a signalé : {e}', { e: warnings.slice(0, 3).join(' · ') })) : null,
                  h('div', { class: 'atelier__actions' }, h('button', { class: 'btn btn--ghost', type: 'button', onClick: () => { reset(); redraw(); } }, 'Nouvel assemblage'))
              )
            : h(
            'div',
            { class: 'atelier-merge__done' },
            h('p', null, icon('check', { size: 15 }), ' ', L('Nouveau fichier écrit :'), ' ', h('strong', null, out.split(/[\\/]/).pop())),
            warnings.length ? h('p', { class: 'atelier__dim' }, L('mkvmerge a signalé : {e}', { e: warnings.slice(0, 3).join(' · ') })) : null,
            h(
                'div',
                { class: 'atelier__actions' },
                h('button', { class: 'btn btn--primary', type: 'button', onClick: () => ctx.play(out) }, icon('play', { size: 16 }), ' Lire'),
                h('button', { class: 'btn btn--ghost', type: 'button', onClick: () => ctx.openInfo({ path: out }) }, icon('info', { size: 16 }), ` ${L('Infos techniques')}`),
                h('button', { class: 'btn btn--ghost', type: 'button', onClick: () => ctx.platform.atelierReveal(out).catch((err) => ctx.toast(err.message || String(err))) }, icon('folder', { size: 16 }), ' Afficher dans le dossier'),
                h('button', { class: 'btn btn--ghost', type: 'button', onClick: () => { reset(); redraw(); } }, 'Nouvel assemblage')
            )
        );
    } else {
        bottom = h(
            'div',
            { class: 'atelier-merge__run' },
            goBtn,
            sizeLine,
            state.result && state.result.cancelled ? h('span', { class: 'atelier__status' }, 'Annulé : le fichier incomplet a été effacé.') : null,
            state.result && !state.result.ok && !state.result.cancelled ? h('p', { class: 'atelier-merge__check is-error' }, icon('info', { size: 15 }), h('span', null, state.result.errors.slice(0, 3).join(' · ') || 'Échec')) : null
        );
    }

    // Les garde-fous, le nouveau fichier et le bouton en haut, sous les fichiers : visibles sans descendre
    // au-delà d'une longue liste de pistes.
    const out = [head, intro, fileList, checksBox, outRow, bottom, h('h2', { class: 'atelier__subtitle' }, 'Pistes du nouveau fichier'), h('div', { class: 'atelier-merge__tracks' }, rows)];
    refreshChecks();
    return out;
}
