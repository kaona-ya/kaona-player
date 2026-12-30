// « Préparer en 60 i/s » (Beta) : un film calculé une fois en 1080p 59,94 i/s sur ce PC (RIFE sur la carte Nvidia,
// encodé en HEVC 10 bits par NVENC, HDR10, toutes les pistes son et sous-titres copiées), puis lu tel quel, sans
// aucun filtre. Le calcul et sa file sont dans src-tauri/src/prepare60.rs ; ici : le bouton de la fiche, sa
// fenêtre, la liste de la page Hors-ligne et le dossier choisi. Les fonctions pures sont testées dans
// scripts/check.mjs.

import { L } from './i18n.js';
import { BRAND, FORMER_BRANDS } from './brand.js';
import { resolveOfflineDownload } from '../sources/jellyfin.js';

export const PREPARE60_DIR_KEY = 'kaona:prepare60:dir';

const ACTIVE = ['attente', 'calcul', 'pause', 'assemblage'];

/** Le PC sait-il préparer ? Le pont Tauri (Windows) et le moteur RIFE prêt (smooth.js : localState 'ready'). */
export function prepare60Available({ hasBridge = false, localState = '' } = {}) {
    return !!hasBridge && localState === 'ready';
}

/** Le travail d'un titre : celui en cours d'abord, sinon le dernier fini, sinon le dernier tout court. */
export function jobOfItem(jobs, itemId) {
    const mine = (jobs || []).filter((j) => j && j.item && j.item.itemId === itemId);
    if (!mine.length) return null;
    const newest = (list) => list.reduce((a, b) => ((b.createdAt || 0) >= (a.createdAt || 0) ? b : a));
    const active = mine.filter((j) => ACTIVE.includes(j.status));
    if (active.length) return newest(active);
    const done = mine.filter((j) => j.status === 'fini');
    if (done.length) return newest(done);
    return newest(mine);
}

/** « 1 h 25 min », « 12 min », « moins d'une minute ». */
export function fmtSpan(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    if (s < 60) return L('moins d’une minute');
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min`;
    const hh = Math.floor(m / 60);
    const mm = m % 60;
    return mm ? `${hh} h ${String(mm).padStart(2, '0')}` : `${hh} h`;
}

/** « 13,6 Go », « 850 Mo ». */
export function fmtBytes(n) {
    const b = Number(n) || 0;
    if (b >= 1e9) return `${(b / 1e9).toFixed(1).replace('.', ',')} Go`;
    return `${Math.max(1, Math.round(b / 1e6))} Mo`;
}

/** La hauteur dite comme on la connaît : 1920×1038 (format large) reste un « 1080p ». */
export function resLabel(width, height) {
    const w = Number(width) || 0;
    const hgt = Number(height) || 0;
    if (w >= 1900 || hgt >= 1000) return '1080p';
    if (w >= 1260 || hgt >= 700) return '720p';
    return hgt ? `${hgt}p` : '';
}

const pct = (j) => Math.floor(Number(j && j.progress && j.progress.percent) || 0);

/** La ligne d'état d'un travail (fiche, liste). */
export function jobLine(j) {
    if (!j) return '';
    const p = j.progress || {};
    switch (j.status) {
        case 'attente':
            return L('En attente de son tour');
        case 'calcul':
            return p.etaSec > 0 ? `${pct(j)} % · ${L('encore {duree}', { duree: fmtSpan(p.etaSec) })}${p.fps > 0 ? ` · ${L('{n} i/s', { n: Math.round(p.fps) })}` : ''}` : `${pct(j)} %`;
        case 'pause':
            return L('En pause à {pct} %', { pct: pct(j) });
        case 'assemblage':
            return L('Assemblage du fichier…');
        case 'fini':
            return `${L('Prête')}${j.outBytes ? ` · ${fmtBytes(j.outBytes)}` : ''}`;
        case 'erreur':
            return L('Échec : {e}', { e: j.error || L('erreur inconnue') });
        case 'annule':
            return L('Annulée');
        default:
            return '';
    }
}

/** Le texte du bouton de la fiche. */
export function buttonText(j) {
    if (!j || j.status === 'annule') return L('Préparer en 60 i/s');
    switch (j.status) {
        case 'fini':
            return L('Lire en 60 i/s');
        case 'calcul':
            return L(j.live ? 'Regarder en 60 i/s ({pct} %)' : '60 i/s : {pct} %', { pct: pct(j) });
        case 'assemblage':
            return L('60 i/s : assemblage…');
        case 'pause':
            return L('60 i/s en pause ({pct} %)', { pct: pct(j) });
        case 'attente':
            return L('60 i/s : en attente');
        case 'erreur':
            return L('Préparer en 60 i/s (échec)');
        default:
            return L('Préparer en 60 i/s');
    }
}

/** Ce que donnera la préparation, d'après prepare60_probe. */
export function probeSummary(p) {
    if (!p) return '';
    const hdr = p.hdr && p.hdr !== 'sdr' ? (p.dolbyVision ? 'HDR10 (de la couche Dolby Vision)' : String(p.hdr).toUpperCase()) : 'SDR';
    const parts = [`${resLabel(p.width, p.height)} 59,94 i/s`, hdr];
    if (p.audio) parts.push(`${p.audio} piste${p.audio > 1 ? 's' : ''} son`);
    if (p.subtitles) parts.push(`${p.subtitles} sous-titre${p.subtitles > 1 ? 's' : ''}`);
    return parts.join(' · ');
}

const FPS60 = 60000 / 1001;

/**
 * « Regarder en 60 i/s » : dans combien de secondes la lecture peut partir sans rattraper le calcul (0 : tout de
 * suite ; null : vitesse pas encore connue). `fps` : images calculées par seconde ; à 59,94 le calcul suit la
 * lecture. Plus lent, il faut d'avance ce que la lecture regagnera d'ici la fin : durée × (1 − vitesse).
 * `margin` : la réserve gardée en plus ; il faut aussi la première minute entière.
 */
/** L'avance qu'il faut avant de lancer « Regarder » (secondes de film), à la vitesse `fps`. */
export function liveNeed({ fps = 0, totalSec = 0, margin = 45, first = 60 } = {}) {
    const speed = Number(fps) / FPS60;
    const total = Math.max(0, Number(totalSec) || 0);
    return Math.min(total, Math.max(first, (speed > 0 && speed < 1 ? total * (1 - speed) : 0) + margin));
}

/** « 1:05 », « 12:30 », « 1:02:03 » : une durée de film. */
export function fmtClock(sec) {
    const t = Math.max(0, Math.floor(Number(sec) || 0));
    const hh = Math.floor(t / 3600);
    const mm = Math.floor((t % 3600) / 60);
    const ss = String(t % 60).padStart(2, '0');
    return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

export function liveWait({ readySec = 0, fps = 0, totalSec = 0, margin = 45, first = 60 } = {}) {
    const speed = Number(fps) / FPS60;
    const ready = Math.max(0, Number(readySec) || 0);
    const need = liveNeed({ fps, totalSec, margin, first });
    if (ready >= need) return 0;
    if (!(speed > 0)) return null;
    return Math.ceil((need - ready) / speed);
}

/** Le fichier encore en calcul, pour mpv : lu à mesure qu'il grandit. */
export const liveUrl = (output) => 'appending://' + String(output || '').replace(/\\/g, '/');

/** La durée d'un travail, en secondes de film. */
export const jobSeconds = (j) => (Number(j && j.progress && j.progress.framesTotal) || 0) / FPS60;

const BELL_D = '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2h-14z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>';

/** Le nombre de la bulle rouge de la cloche : les calculs en cours, et ceux finis depuis la dernière ouverture. */
export function bellCount(jobs, seenAt = 0) {
    return (jobs || []).filter((j) => j && (['attente', 'calcul', 'assemblage'].includes(j.status) || ((j.status === 'fini' || j.status === 'erreur') && (j.finishedAt || 0) > seenAt))).length;
}

/**
 * Les notifications d'à côté (les demandes du profil, app.js refreshBellNotes) : celles qui n'ont pas été retirées. Une
 * notification a une clé par état (`req:<id>:<état>`) : retirée, elle revient quand l'état change. Pur.
 */
export function visibleNotes(notes, dismissed = []) {
    const out = new Set(dismissed || []);
    return (notes || []).filter((n) => n && n.key && !out.has(n.key));
}
const FORMER_AT_END = new RegExp(`( )(?:${FORMER_BRANDS.join('|')})$`);
/** Les clés gardées avec les mots d'une version d'avant (« … sur Kaona ») : ceux d'aujourd'hui, une notification retirée le reste. Pur. */
export const currentKeys = (keys) => (keys || []).map((k) => String(k).replace(FORMER_AT_END, `$1${BRAND}`));
/** Combien n'ont pas encore été vues (la liste ouverte les marque toutes vues). Pur. */
export function unseenNotes(notes, seen = []) {
    const known = new Set(seen || []);
    return (notes || []).filter((n) => !known.has(n.key)).length;
}
/** Une clé de plus dans une liste gardée (sans double, les plus récentes, `max` au plus). Pur. */
export function keepKeys(list, keys, max = 300) {
    const all = [...(list || []).filter((k) => !(keys || []).includes(k)), ...(keys || [])];
    return all.slice(-max);
}

/** L'adresse du fichier d'origine d'un titre Jellyfin (le flux direct, sans conversion). */
export function sourceUrlOf(client, item) {
    if (!client || !item || !item.rawId) return '';
    return resolveOfflineDownload({ route: 'origine', baseUrl: client.url, token: client.token, rawId: item.rawId, mediaSourceId: item.mediaSourceId || item.rawId }).url;
}

/**
 * deps : { h, icon, toast, platform, openModal(heading, title, waiting) → { show, close }, clientOf(serverId),
 *          playPrepared(job), storage }
 */
export function createPrepare60(deps) {
    const { h, icon, toast, platform } = deps;
    const hasBridge = typeof platform.prepare60Add === 'function';
    let jobs = [];
    let started = false;
    let localState = '';
    // « Regarder » : la fenêtre d'attente ouverte (la lecture part toute seule à la bonne avance) et le film suivi.
    let watchSheet = null;
    let live = null; // { jobId, timer, held, reloaded }
    // Dans Kaolu Player, les événements de Tauri n'arrivent pas toujours jusqu'au cadre Vidéo (Lucas, 26 nov. : la
    // fenêtre restait à 0 % pendant que le film se calculait) : la file est aussi relue tant qu'un calcul tourne.
    let pollTimer = null;
    const bells = new Set();
    let bellPop = null;
    const SEEN_KEY = 'kaona:prepare60:seen';
    // Les notifications d'à côté (les demandes : app.js setNotes), celles retirées d'un clic et celles déjà vues.
    const DISMISSED_KEY = 'kaona:bell:dismissed';
    const NOTES_SEEN_KEY = 'kaona:bell:seenNotes';
    let notes = [];
    let notesMore = null; // { label, open } : « Toutes mes demandes », en bas de la liste
    const readKeys = (key) => {
        try {
            const v = JSON.parse((deps.storage && deps.storage.getItem(key)) || '[]');
            return Array.isArray(v) ? v : [];
        } catch {
            return [];
        }
    };
    const writeKeys = (key, list) => {
        try {
            deps.storage && deps.storage.setItem(key, JSON.stringify(list));
        } catch {
            /* stockage plein ou absent */
        }
    };
    const shownNotes = () => visibleNotes(notes, currentKeys(readKeys(DISMISSED_KEY)));

    const marked = (attr, id) => (typeof document !== 'undefined' && document.querySelectorAll ? Array.from(document.querySelectorAll(`[${attr}]`)).filter((el) => el.getAttribute(attr) === id) : []);

    function dir() {
        try {
            return (deps.storage && deps.storage.getItem(PREPARE60_DIR_KEY)) || '';
        } catch {
            return '';
        }
    }
    function setDir(v) {
        try {
            if (v) deps.storage.setItem(PREPARE60_DIR_KEY, v);
            else deps.storage.removeItem(PREPARE60_DIR_KEY);
        } catch {
            /* le dossier par défaut */
        }
    }

    function redrawItem(itemId) {
        for (const el of marked('data-p60', itemId)) el.kaonaRedraw?.();
        for (const el of marked('data-p60-panel', '1')) el.kaonaRedraw?.();
    }

    function upsert(job) {
        const i = jobs.findIndex((j) => j.id === job.id);
        const before = i >= 0 ? jobs[i].status : '';
        if (i >= 0) jobs[i] = job;
        else jobs.push(job);
        const itemId = job.item && job.item.itemId;
        if (before !== job.status) {
            redrawItem(itemId);
            if (job.status === 'fini' && before) toast(L('« {titre} » est prêt en 60 i/s', { titre: job.title }));
            if (job.status === 'erreur' && before) toast(L('Préparation en 60 i/s de « {titre} » : échec', { titre: job.title }));
        } else {
            // Juste l'avancement : les textes sur place, sans redessiner.
            for (const el of marked('data-p60-text', job.id)) el.textContent = el.dataset.p60Kind === 'btn' ? buttonText(job) : jobLine(job);
            for (const el of marked('data-p60-bar', job.id)) el.style.width = `${pct(job)}%`;
        }
        if (watchSheet && watchSheet.jobId === job.id) watchSheet.update(job);
        if (before !== job.status) paintBells();
    }

    // ── « Regarder en 60 i/s » ──
    // La vitesse n'est sûre qu'après une demi-minute de calcul (au tout début elle ne compte que quelques images).
    const waitOf = (j) => {
        const pr = j.progress || {};
        return liveWait({ readySec: pr.readySec, fps: (pr.elapsedSec || 0) >= 30 ? pr.fps : 0, totalSec: jobSeconds(j) });
    };
    const waitText = (job) => {
        const w = waitOf(job);
        if (job.status === 'attente') return L('En attente de la carte graphique…');
        if (job.status === 'pause') return L('En pause');
        if (w === 0) return L('Prêt : la lecture démarre');
        if (w == null) return L('Calcul de la première minute…');
        return L('Lecture dans environ {duree}', { duree: fmtSpan(w) });
    };

    function openWatch(job) {
        const { show, close } = deps.openModal('Regarder en 60 i/s', job.title || '', '');
        let started = false;
        const shut = () => {
            if (watchSheet && watchSheet.jobId === job.id) watchSheet = null;
            close();
        };
        const go = (j) => {
            if (started) return;
            started = true;
            shut();
            playLive(j);
        };
        const lead = h('p', { class: 'p60-sheet__lead', 'data-p60-wait': job.id }, waitText(job));
        const bar = h('span', { style: { width: '0%' } });
        const detail = h('p', { class: 'dl-sheet__note p60-sheet__detail' }, '');
        const now = h('button', { class: 'btn', type: 'button', disabled: true, title: 'Possible dès que la première minute est calculée', onClick: () => go(jobs.find((x) => x.id === job.id) || job) }, 'Lancer maintenant');
        show(
            h(
                'div',
                { class: 'dl-sheet p60-sheet' },
                lead,
                h('div', { class: 'hebdo-dl-bar', style: { margin: 0 } }, bar),
                detail,
                h('p', { class: 'dl-sheet__note' }, 'Le film se calcule minute par minute ; la lecture part d’elle-même quand le calcul a assez d’avance pour ne plus être rattrapé. Si la carte graphique ralentit, la lecture s’arrête un instant puis reprend.'),
                h(
                    'div',
                    { class: 'dl-sheet__actions' },
                    h('button', { class: 'btn btn--danger', type: 'button', onClick: () => (shut(), control('cancel', job)) }, 'Arrêter'),
                    now,
                    h('button', { class: 'btn btn--primary', type: 'button', title: 'Le calcul continue ; « Regarder » sur la fiche pour revenir', onClick: shut }, 'Plus tard')
                )
            )
        );
        watchSheet = {
            jobId: job.id,
            update(j) {
                const pr = j.progress || {};
                // L'avance calculée (le morceau en cours compris) sur celle qu'il faut pour lancer sans être rattrapé.
                const have = (Number(pr.framesDone) || 0) / FPS60;
                const sure = (pr.elapsedSec || 0) >= 30;
                const need = liveNeed({ fps: sure ? pr.fps : 0, totalSec: jobSeconds(j) });
                lead.textContent = !sure && j.status === 'calcul' ? L('Calcul de la première minute : {pct} %', { pct: Math.min(100, Math.floor((have / 60) * 100)) }) : waitText(j);
                bar.style.width = `${Math.min(100, (have / Math.max(1, need)) * 100).toFixed(1)}%`;
                detail.textContent =
                    j.status === 'calcul'
                        ? (sure ? L('{a} calculées sur {b} d’avance nécessaire', { a: fmtClock(have), b: fmtClock(need) }) : L('{a} calculées', { a: fmtClock(have) })) + (pr.fps > 0 ? ` · ${L('{n} i/s (la lecture en demande 60)', { n: Math.round(pr.fps) })}` : '')
                        : '';
                now.disabled = !(pr.readySec >= 30);
                now.textContent = L(now.disabled ? 'Lancer maintenant (dès la 1re minute)' : 'Lancer maintenant');
                if (j.status === 'fini' || (j.status === 'calcul' && waitOf(j) === 0)) go(j);
                if (j.status === 'erreur' || j.status === 'annule') shut();
            },
        };
        watchSheet.update(job);
        ensurePoll();
    }

    function stopLive() {
        if (live && live.timer) clearInterval(live.timer);
        // Le cache de mpv rendu à son réglage (les films en ligne en ont besoin).
        if (live) deps.mpvSet('cache', 'auto').catch(() => {});
        live = null;
    }

    // La lecture d'un fichier qui grandit (appending:// de mpv) : tenue derrière le calcul, reprise du fichier
    // fini à la même position quand le calcul s'achève (mpv lit alors sa fin, et le saut devient libre partout).
    async function playLive(job) {
        stopLive();
        if (job.status === 'fini') return deps.playPrepared(job);
        // Sans cache : avec lui, mpv lit le fichier qui grandit des dizaines de secondes devant, bute sur son bord et
        // croit le film fini. Sans, il lit une seconde devant ; la lecture, tenue 6 s avant le bord, ne l'atteint pas.
        // mpv n'existe pas encore au premier film : le cache est alors coupé juste après, puis le film rechargé.
        const before = await deps.mpvSet('cache', 'no').then(() => true, () => false);
        await deps.playPrepared(job, { live: true });
        if (!before) {
            await deps.mpvSet('cache', 'no').catch(() => {});
            await deps.reloadAt(liveUrl(job.output), 0);
        }
        live = { jobId: job.id, held: false, reloaded: false, timer: null };
        const me = live;
        me.timer = setInterval(async () => {
            if (live !== me) return;
            const s = deps.getSession && deps.getSession();
            if (!s || s.p60Job !== job.id) return stopLive();
            const j = jobs.find((x) => x.id === job.id);
            if (!j) return;
            const pos = Number(await deps.mpvGet('time-pos').catch(() => 0)) || 0;
            // mpv lit loin devant : arrivé au bord du fichier, appending:// attend quelques secondes puis croit le
            // film fini (et keep-open met en pause). Ce n'est pas la pause de l'utilisateur : elle est levée.
            const eof = (await deps.mpvGet('eof-reached').catch(() => 'no')) === 'yes';
            if (j.status === 'fini') {
                if (!me.reloaded) {
                    me.reloaded = true;
                    await deps.reloadAt(j.output, pos);
                    if (me.held || eof) await deps.mpvSet('pause', 'no').catch(() => {});
                }
                return stopLive();
            }
            if (j.status === 'erreur' || j.status === 'annule') {
                toast('Le calcul en 60 i/s s’est arrêté : la lecture s’arrête à ce qui est prêt.');
                return stopLive();
            }
            const ready = Number(j.progress && j.progress.readySec) || 0;
            // Un saut au-delà de ce qui est prêt (la barre montre tout le film) : ramené juste avant, puis tenu.
            if (pos > ready - 1) {
                await deps.mpvSeek(Math.max(0, ready - 8)).catch(() => {});
                if (!me.held) {
                    me.held = true;
                    await deps.mpvSet('pause', 'yes').catch(() => {});
                    toast(L('Pas encore calculé : la lecture reprend à {n} min dès que la suite est prête.', { n: Math.floor(Math.max(0, ready - 8) / 60) }));
                }
                if (eof) await deps.reloadAt(liveUrl(j.output), Math.max(0, ready - 8));
                return;
            }
            if (eof) {
                // La suite est prête depuis : le fichier qui grandit est relu à la même position.
                if (ready - pos > 40) {
                    me.held = false;
                    await deps.reloadAt(liveUrl(j.output), pos);
                    await deps.mpvSet('pause', 'no').catch(() => {});
                } else if (!me.held) {
                    me.held = true;
                    toast('Le calcul a pris du retard : la lecture reprend dès que la suite est prête.');
                }
                return;
            }
            if (pos > ready - 6) {
                // Le calcul est rattrapé : pause (le son, déjà dans le fichier, partirait seul sur une image figée).
                if (!me.held) {
                    me.held = true;
                    await deps.mpvSet('pause', 'yes').catch(() => {});
                    toast('Le calcul a pris du retard : la lecture reprend dès que la suite est prête.');
                }
            } else if (me.held && ready - pos > 40) {
                me.held = false;
                await deps.mpvSet('pause', 'no').catch(() => {});
            }
        }, 1000);
    }

    async function startWatch(item, client, input) {
        const item0 = { itemId: item.id, serverId: item.serverId, rawId: item.rawId, mediaSourceId: item.mediaSourceId || '', posterUrl: item.posterUrl || '', year: item.year || null };
        const job = await platform.prepare60Add(input, item.title || 'Film', item0, dir() || null, true);
        upsert(job);
        redrawItem(item.id);
        paintBells();
        openWatch(job);
    }

    async function refresh() {
        if (!hasBridge) return;
        jobs = (await platform.prepare60List().catch(() => [])) || [];
        for (const j of jobs) redrawItem(j.item && j.item.itemId);
        paintBells();
        if (jobs.some((j) => ['attente', 'calcul', 'assemblage'].includes(j.status))) ensurePoll();
    }

    function ensurePoll() {
        if (pollTimer || !hasBridge) return;
        pollTimer = setInterval(async () => {
            const list = await platform.prepare60List().catch(() => null);
            if (!list) return;
            for (const j of list) upsert(j);
            jobs = jobs.filter((j) => list.some((x) => x.id === j.id));
            paintBells();
            const busy = list.some((j) => ['attente', 'calcul', 'assemblage'].includes(j.status)) || !!watchSheet || !!live;
            if (!busy) {
                clearInterval(pollTimer);
                pollTimer = null;
            }
        }, 1500);
    }

    // ── La cloche (Lucas, 26 nov.) : à gauche de Messages, une bulle rouge tant qu'un film se calcule (ou vient de
    // finir), et la liste des calculs avec leur avancement. ──
    const seenAt = () => {
        try {
            return Number(deps.storage && deps.storage.getItem(SEEN_KEY)) || 0;
        } catch {
            return 0;
        }
    };
    function paintBells() {
        for (const b of [...bells]) if (!b.isConnected) bells.delete(b);
        const n = bellCount(jobs, seenAt()) + unseenNotes(shownNotes(), currentKeys(readKeys(NOTES_SEEN_KEY)));
        for (const b of bells) {
            const dot = b.querySelector('.p60-bell__dot');
            dot.textContent = n > 9 ? '9+' : String(n);
            dot.hidden = !n;
            b.setAttribute('aria-label', n ? `${L('Notifications')} (${n})` : L('Notifications'));
        }
        if (bellPop && bellPop.isConnected) bellPop.kaonaRedraw?.();
    }
    function closeBellPop() {
        if (bellPop) bellPop.remove();
        bellPop = null;
        document.removeEventListener('pointerdown', outsideBell, true);
    }
    function outsideBell(e) {
        if (bellPop && !bellPop.contains(e.target) && !(e.target.closest && e.target.closest('.p60-bell'))) closeBellPop();
    }
    function openBellPop(anchor) {
        if (bellPop) return closeBellPop();
        try {
            deps.storage && deps.storage.setItem(SEEN_KEY, String(Math.floor(Date.now() / 1000)));
        } catch {
            /* la bulle reviendra */
        }
        writeKeys(NOTES_SEEN_KEY, keepKeys(readKeys(NOTES_SEEN_KEY), shownNotes().map((n) => n.key)));
        setTimeout(paintBells, 0);
        const dismiss = (key) => {
            writeKeys(DISMISSED_KEY, keepKeys(readKeys(DISMISSED_KEY), [key]));
            paintBells();
        };
        const build = () => {
            const list = [...jobs].filter((j) => j.status !== 'annule').sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 8);
            const shown = shownNotes();
            const noteRows = shown.map((n) =>
                h(
                    'div',
                    { class: 'p60-bellpop__row p60-bellpop__row--note' },
                    h(
                        'button',
                        { class: 'p60-bellpop__open', type: 'button', onClick: () => { closeBellPop(); if (typeof n.open === 'function') n.open(); } },
                        h('span', { class: 'p60-bellpop__name' }, n.title),
                        h('span', { class: 'p60-bellpop__sub' + (n.tone ? ` p60-bellpop__sub--${n.tone}` : '') }, n.sub)
                    ),
                    h('button', { class: 'p60-bellpop__x', type: 'button', title: 'Retirer', 'aria-label': L('Retirer : {titre}', { titre: n.title }), onClick: (e) => { e.stopPropagation(); dismiss(n.key); } }, icon('close', { size: 14 }))
                )
            );
            const more = notesMore && notes.length ? h('button', { class: 'p60-bellpop__more', type: 'button', onClick: () => { closeBellPop(); notesMore.open(); } }, `${notesMore.label} →`) : null;
            const el = h(
                'div',
                { class: 'p60-bellpop', role: 'dialog', 'aria-label': 'Notifications' },
                h('div', { class: 'p60-bellpop__title' }, 'Notifications'),
                list.length || noteRows.length
                    ? h(
                          'div',
                          { class: 'p60-bellpop__list' },
                          list.map((j) =>
                              h(
                                  'button',
                                  {
                                      class: 'p60-bellpop__row',
                                      type: 'button',
                                      onClick: () => {
                                          closeBellPop();
                                          if (j.status === 'fini') deps.playPrepared(j);
                                          else if (j.live && j.status !== 'pause' && j.status !== 'erreur') openWatch(j);
                                          else openJob(j);
                                      },
                                  },
                                  h('span', { class: 'p60-bellpop__name' }, `${L(j.live ? 'Regarder en 60 i/s' : 'Préparer en 60 i/s')} · ${j.title}`),
                                  h('span', { class: 'p60-bellpop__sub', 'data-p60-text': j.id }, jobLine(j)),
                                  ACTIVE.includes(j.status) ? h('span', { class: 'hebdo-dl-bar p60-bellpop__bar' }, h('span', { 'data-p60-bar': j.id, style: { width: `${pct(j)}%` } })) : null
                              )
                          ),
                          noteRows
                      )
                    : h('p', { class: 'p60-bellpop__empty' }, 'Rien pour l’instant.'),
                more
            );
            el.kaonaRedraw = () => {
                if (!el.isConnected) return;
                const fresh = build();
                el.replaceWith(fresh);
                place(fresh);
                bellPop = fresh;
            };
            return el;
        };
        const place = (el) => {
            const r = anchor.getBoundingClientRect();
            el.style.top = `${Math.round(r.bottom + 8)}px`;
            el.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
        };
        bellPop = build();
        document.body.append(bellPop);
        place(bellPop);
        setTimeout(() => document.addEventListener('pointerdown', outsideBell, true), 0);
    }
    /** Le bouton de la barre du haut (ordinateur, Kaolu Player ou Kaona Video). */
    function bell() {
        start();
        if (!hasBridge && !(typeof deps.showBell === 'function' && deps.showBell())) return null;
        const b = h('button', { class: 'nav-icon p60-bell', type: 'button', title: 'Notifications', 'aria-label': 'Notifications', onClick: () => openBellPop(b) });
        const ic = h('span', { class: 'icon', 'aria-hidden': 'true' });
        ic.innerHTML = `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${BELL_D}</svg>`;
        b.append(ic, h('span', { class: 'p60-bell__dot', hidden: true }));
        bells.add(b);
        setTimeout(paintBells, 0);
        return b;
    }

    function start() {
        if (started || !hasBridge) return;
        started = true;
        refresh();
        platform.onPrepare60Progress?.((job) => job && job.id && upsert(job));
        platform.smoothLocalStatus?.()
            .then((st) => {
                localState = st && st.nvidia && st.engineReady ? 'ready' : st && st.nvidia ? 'prepare' : '';
                // Le bouton de la fiche ouverte aussi (Lucas, 26 nov. : il n'apparaissait qu'en revenant sur la fiche).
                if (typeof document !== 'undefined' && document.querySelectorAll) for (const el of document.querySelectorAll('[data-p60], [data-p60-panel]')) el.kaonaRedraw?.();
            })
            .catch(() => {});
    }

    const available = () => prepare60Available({ hasBridge, localState });

    async function control(action, job, { quiet = false } = {}) {
        let input = null;
        if (action === 'resume') {
            const it = job.item || {};
            input = it.path || sourceUrlOf(deps.clientOf(it.serverId), it) || null;
        }
        try {
            jobs = (await platform.prepare60Control(job.id, action, input)) || jobs;
            redrawItem(job.item && job.item.itemId);
            paintBells();
            if (action === 'resume') ensurePoll();
        } catch (e) {
            const msg = String((e && e.message) || e);
            // Kaona relancé : l'adresse Jellyfin n'est pas gardée sur le disque ; sans son serveur, pas de reprise.
            if (!quiet) toast(/source du film est à redonner/.test(msg) ? 'Le serveur Jellyfin de ce film n’est pas joint : reconnectez-le, puis reprenez.' : msg);
        }
    }

    // La fenêtre d'un titre sans préparation : ce qu'elle donnera, puis « Préparer ».
    async function openNew(item, client) {
        const { show, close } = deps.openModal('Regarder en 60 i/s', item.title || '', 'Analyse du film…');
        const input = sourceUrlOf(client, item);
        let p = null;
        try {
            p = await platform.prepare60Probe(input);
        } catch (e) {
            show(h('div', { class: 'dl-sheet p60-sheet' }, h('p', { class: 'dl-sheet__note' }, String((e && e.message) || e)), h('div', { class: 'dl-sheet__actions' }, h('button', { class: 'btn btn--primary', type: 'button', onClick: close }, 'Fermer'))));
            return;
        }
        const where = dir() || 'Vidéos\\Kaona 60 i-s';
        show(
            h(
                'div',
                { class: 'dl-sheet p60-sheet' },
                h('p', { class: 'p60-sheet__lead' }, probeSummary(p)),
                // Où le film se calcule (Lucas, 26 nov.) : la carte de ce PC, ou le serveur Kaona (pas encore prêt).
                h(
                    'div',
                    { class: 'p60-where', role: 'radiogroup', 'aria-label': 'Où calculer' },
                    h('span', { class: 'p60-where__label' }, 'Calcul'),
                    h('button', { class: 'p60-where__opt is-on', type: 'button', role: 'radio', 'aria-checked': 'true' }, 'Ce PC (carte graphique)'),
                    h('button', { class: 'p60-where__opt', type: 'button', role: 'radio', 'aria-checked': 'false', disabled: true, title: 'Le calcul sur le serveur Kaolu arrive bientôt' }, 'Kaolu (serveur) · bientôt')
                ),
                h('p', { class: 'dl-sheet__note' }, L('Environ {taille}, et {duree} de calcul quand la carte graphique est libre (plus si un jeu ou une autre appli s’en sert).', { taille: fmtBytes(p.estimateBytes), duree: fmtSpan(p.estimateSeconds) })),
                h('p', { class: 'dl-sheet__note' }, L('Le film est calculé une fois sur ce PC, puis il se lit tel quel, sans filtre. Kaolu fermé, le calcul s’arrête et reprend où il en était. Enregistré dans {dossier}.', { dossier: where })),
                h('p', { class: 'dl-sheet__note' }, '« Regarder » commence dès que le calcul a assez d’avance : quelques minutes quand la carte est libre, plus si elle travaille déjà.'),
                h(
                    'div',
                    { class: 'dl-sheet__actions' },
                    h('button', { class: 'btn', type: 'button', onClick: close }, 'Annuler'),
                    h(
                        'button',
                        {
                            class: 'btn',
                            type: 'button',
                            title: 'Le calcul se fait en entier, le film se lit ensuite',
                            onClick: async (e) => {
                                e.currentTarget.disabled = true;
                                try {
                                    const item0 = { itemId: item.id, serverId: item.serverId, rawId: item.rawId, mediaSourceId: item.mediaSourceId || '', posterUrl: item.posterUrl || '', year: item.year || null };
                                    const job = await platform.prepare60Add(input, item.title || 'Film', item0, dir() || null);
                                    upsert(job);
                                    redrawItem(item.id);
                                    close();
                                    toast(L('« {titre} » se prépare en 60 i/s', { titre: item.title }));
                                } catch (err) {
                                    close();
                                    toast(String((err && err.message) || err));
                                }
                            },
                        },
                        'Préparer pour plus tard'
                    ),
                    h(
                        'button',
                        {
                            class: 'btn btn--primary',
                            type: 'button',
                            onClick: async (e) => {
                                e.currentTarget.disabled = true;
                                close();
                                try {
                                    await startWatch(item, client, input);
                                } catch (err) {
                                    toast(String((err && err.message) || err));
                                }
                            },
                        },
                        icon('play', { size: 15 }),
                        'Regarder en 60 i/s'
                    )
                )
            )
        );
    }

    // La fenêtre d'un titre en cours, en pause ou en échec : où il en est, pause, reprise, arrêt.
    function openJob(job) {
        const { show, close } = deps.openModal('Préparation en 60 i/s', job.title || '', '');
        const running = ['calcul', 'assemblage', 'attente'].includes(job.status);
        show(
            h(
                'div',
                { class: 'dl-sheet p60-sheet dl-now' },
                h('div', { class: 'dl-now__head' }, h('strong', { class: 'dl-now__pct' }, `${pct(job)} %`), h('span', { class: 'dl-now__sub', 'data-p60-text': job.id }, jobLine(job))),
                h('div', { class: 'hebdo-dl-bar', style: { margin: 0 } }, h('span', { 'data-p60-bar': job.id, style: { width: `${pct(job)}%` } })),
                h(
                    'div',
                    { class: 'dl-sheet__actions dl-now__actions' },
                    h(
                        'button',
                        {
                            class: 'btn btn--danger',
                            type: 'button',
                            onClick: () => {
                                close();
                                control('cancel', job);
                            },
                        },
                        'Arrêter et effacer'
                    ),
                    job.status === 'erreur' || job.status === 'pause'
                        ? h('button', { class: 'btn', type: 'button', onClick: () => (close(), control('resume', job)) }, icon('play', { size: 15 }), job.status === 'erreur' ? 'Réessayer' : 'Reprendre')
                        : running
                        ? h('button', { class: 'btn', type: 'button', onClick: () => (close(), control('pause', job)) }, icon('pause', { size: 15 }), 'Pause')
                        : null,
                    h('button', { class: 'btn btn--primary', type: 'button', onClick: close }, 'Fermer')
                )
            )
        );
    }

    /** Le bouton de la fiche d'un film (null : ce PC ne prépare pas). */
    function button(item, client) {
        start();
        if (!hasBridge || !item || item.type === 'Series' || item.type === 'Episode') return null;
        const build = () => {
            const job = jobOfItem(jobs, item.id);
            const attrs = { type: 'button', style: { padding: '11px 16px' }, 'data-p60': item.id };
            let el;
            if (job && job.status === 'fini') {
                el = h('button', { ...attrs, class: 'btn p60-btn is-done', title: 'La version préparée, lue telle quelle (sans filtre)', onClick: () => deps.playPrepared(job) }, icon('fluid', { size: 17 }), 'Lire en 60 i/s');
            } else if (job && job.live && ['attente', 'calcul', 'assemblage', 'pause'].includes(job.status)) {
                el = h('button', { ...attrs, class: 'btn p60-btn is-busy', onClick: () => (job.status === 'pause' ? openJob(job) : openWatch(job)) }, icon('fluid', { size: 17 }), h('span', { 'data-p60-text': job.id, 'data-p60-kind': 'btn' }, buttonText(job)));
            } else if (job && job.status !== 'annule') {
                el = h('button', { ...attrs, class: 'btn p60-btn is-busy', onClick: () => openJob(job) }, icon('fluid', { size: 17 }), h('span', { 'data-p60-text': job.id, 'data-p60-kind': 'btn' }, buttonText(job)));
            } else if (available()) {
                el = h('button', { ...attrs, class: 'btn p60-btn', title: 'Beta : le film calculé en 60 images par seconde, à regarder pendant le calcul ou plus tard', onClick: () => openNew(item, client) }, icon('fluid', { size: 17 }), 'Regarder en 60 i/s');
            } else {
                // Pas encore su (statut en route) ou pas de moteur RIFE : rien, la fiche se redessine à la réponse.
                el = h('span', { ...attrs, hidden: true });
            }
            el.kaonaRedraw = () => {
                if (el.parentNode) el.replaceWith(build());
            };
            return el;
        };
        return build();
    }

    /** La carte de la page Hors-ligne : le dossier, et chaque film préparé ou en cours. */
    function panel() {
        start();
        if (!hasBridge) return '';
        const build = () => {
            const list = [...jobs].filter((j) => j.status !== 'annule').sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
            const where = dir();
            const el = h(
                'div',
                { class: 'card-panel p60-panel', 'data-p60-panel': '1' },
                h('h3', { class: 'card-panel__title' }, 'Préparés en 60 i/s ', h('span', { class: 'badge' }, 'Beta')),
                h('p', { class: 'card-panel__desc', style: { margin: 0 } }, 'Depuis la fiche d’un film, « Regarder en 60 i/s » le calcule sur ce PC (carte Nvidia) : à regarder pendant le calcul ou plus tard, fluide et sans filtre.'),
                h(
                    'div',
                    { class: 'p60-dir' },
                    h('span', { class: 'p60-dir__label' }, 'Dossier'),
                    h('span', { class: 'p60-dir__path', title: where || L('Vidéos\\Kaona 60 i-s') }, where || L('Vidéos\\Kaona 60 i-s (par défaut)')),
                    typeof platform.pickFolder === 'function'
                        ? h(
                              'button',
                              {
                                  class: 'btn btn--ghost',
                                  type: 'button',
                                  onClick: async () => {
                                      const d = await platform.pickFolder().catch(() => null);
                                      if (d) {
                                          setDir(d);
                                          el.kaonaRedraw();
                                      }
                                  },
                              },
                              icon('folder', { size: 15 }),
                              'Changer…'
                          )
                        : null,
                    where ? h('button', { class: 'btn btn--ghost', type: 'button', onClick: () => (setDir(''), el.kaonaRedraw()) }, 'Par défaut') : null
                ),
                list.length
                    ? h(
                          'div',
                          { class: 'video-list', style: { marginTop: '10px' } },
                          list.map((j) =>
                              h(
                                  'div',
                                  { class: 'video-row offline-row' },
                                  h('div', { class: 'video-row__icon' }, icon('fluid', { size: 20 })),
                                  h(
                                      'div',
                                      { class: 'video-row__main', style: { cursor: j.status === 'fini' ? 'pointer' : 'default' }, onClick: () => (j.status === 'fini' ? deps.playPrepared(j) : null) },
                                      h('div', { class: 'video-row__title' }, j.title),
                                      h('div', { class: 'video-row__sub', 'data-p60-text': j.id }, jobLine(j)),
                                      ACTIVE.includes(j.status) ? h('div', { class: 'hebdo-dl-bar' }, h('span', { 'data-p60-bar': j.id, style: { width: `${pct(j)}%` } })) : null
                                  ),
                                  ...rowActions(j)
                              )
                          )
                      )
                    : h('p', { class: 'card-panel__desc', style: { margin: '10px 0 0' } }, available() ? 'Aucun film préparé pour l’instant.' : 'Il faut une carte Nvidia et le moteur RIFE prêt (menu Vidéo du lecteur, Mode fluide).')
            );
            el.kaonaRedraw = () => {
                if (el.parentNode) el.replaceWith(build());
            };
            return el;
        };
        return build();
    }

    function rowActions(j) {
        const btn = (label, ic, action, cls = 'btn') => h('button', { class: cls, type: 'button', title: label, onClick: action }, ic ? icon(ic, { size: 15 }) : null, label);
        if (j.status === 'fini')
            return [
                btn('Lire', 'play', () => deps.playPrepared(j), 'btn btn--primary'),
                h('button', { class: 'btn btn--ghost', type: 'button', title: 'Supprimer le fichier préparé', 'aria-label': 'Supprimer le fichier préparé', onClick: () => control('delete', j) }, icon('trash', { size: 15 })),
            ];
        if (j.live && (j.status === 'calcul' || j.status === 'attente')) return [btn('Regarder', 'play', () => openWatch(j), 'btn btn--primary'), btn('Pause', 'pause', () => control('pause', j)), btn('Arrêter', null, () => control('cancel', j))];
        if (j.status === 'calcul' || j.status === 'assemblage' || j.status === 'attente') return [btn('Pause', 'pause', () => control('pause', j)), btn('Arrêter', null, () => control('cancel', j))];
        if (j.status === 'pause') return [btn('Reprendre', 'play', () => control('resume', j)), btn('Arrêter', null, () => control('cancel', j))];
        if (j.status === 'erreur') return [btn('Réessayer', 'refresh', () => control('resume', j)), h('button', { class: 'btn btn--ghost', type: 'button', title: 'Retirer de la liste', 'aria-label': 'Retirer de la liste', onClick: () => control('remove', j) }, icon('close', { size: 15 }))];
        return [];
    }

    /** Les notifications d'à côté : [{ key, title, sub, tone, open }], et le lien du bas ({ label, open }). */
    function setNotes(list, moreLink = null) {
        notes = Array.isArray(list) ? list.filter((n) => n && n.key) : [];
        notesMore = moreLink && typeof moreLink.open === 'function' ? moreLink : null;
        paintBells();
    }

    return { start, button, panel, bell, refresh, jobs: () => jobs, stopLive, setNotes };
}
