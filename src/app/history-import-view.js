// Réglages › « Historique Kaona » : l'historique d'écoute du compte, qui ne
// dépend plus de Last.fm (Pro exigé pour lire depuis le 1er déc. 2026). On y
// voit ce qu'il contient, on y importe un export (Spotify, ListenBrainz, un CSV
// Last.fm ou autre : lu ici, history-import.js), on annule un import, on exporte
// le tout en JSON. kaona-api fond les imports sans doublons (listen-history.js).

import { h } from './dom.js';
import { t, dateLocale } from './i18n.js';
import { sendHistoryGroup, importLabel, IMPORT_LIMITS, deviceLimits } from './history-import.js';
import { isAndroidTv } from './tv.js';
// La lecture dans un Worker, la page libre ; dans la page s'il n'y en a pas.
import { readHistoryFilesOffThread } from './history-import-thread.js';
import { canShareFile, triggerDownload } from './playlist-io.js';
import { listenSourceOf } from './listen-source.js';

const NO_ROUTE = [404, 405, 501];
const fmt = (n) => Number(n || 0).toLocaleString(dateLocale());
const month = (ms) => new Date(ms).toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric' });
const day = (ms) => new Date(ms).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
const originName = (o) => t('historyImport.origin.' + o);

/// Une ligne « 84 210 écoutes, de mars 2014 à novembre 2026 ».
export function spanText(count, first, last) {
    if (!count) return t('historyImport.empty');
    if (!first || !last) return t('historyImport.count', { n: fmt(count) });
    return t('historyImport.span', { n: fmt(count), from: month(first), to: month(last) });
}

/// Ce qui a été écarté d'un groupe lu : « 12 400 trop courtes, 30 privées… », ou ''.
export function droppedText(stats) {
    const parts = [];
    if (stats.short) parts.push(t('historyImport.short', { n: fmt(stats.short) }));
    if (stats.private) parts.push(t('historyImport.private', { n: fmt(stats.private) }));
    if (stats.notMusic) parts.push(t('historyImport.notMusic', { n: fmt(stats.notMusic) }));
    if (stats.invalid) parts.push(t('historyImport.invalid', { n: fmt(stats.invalid) }));
    return parts.length ? t('historyImport.dropped', { list: parts.join(', ') }) : '';
}

export async function historySettings({ kaona, platform, toast }) {
    const box = h('div', { class: 'hist-import' }, h('span', { class: 'muted' }, t('scrobbleView.checking')));
    const section = h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('historyImport.title')),
        h('p', { class: 'muted' }, t('historyImport.intro')),
        box);
    if (!kaona || !kaona.isSignedIn() || typeof kaona.historySummary !== 'function') {
        box.replaceChildren(h('span', { class: 'muted' }, t('scrobbleView.signInFirst')));
        return section;
    }
    let busy = false;
    let max = IMPORT_LIMITS.maxListens; // le plafond du compte, tel que le résumé le donne

    const fileInput = h('input', { type: 'file', multiple: true, accept: '.json,.jsonl,.csv,.tsv,.zip', style: { display: 'none' }, onchange: () => {
        const files = [...(fileInput.files || [])];
        fileInput.value = '';
        if (files.length) preview(files);
    } });
    const pick = h('button', { class: 'btn btn--primary', onclick: () => { if (!busy) fileInput.click(); } }, t('historyImport.pick'));
    const exportBtn = h('button', { class: 'btn', onclick: () => exportAll() }, t('historyImport.export'));
    const summaryLine = h('p', { class: 'hist-import__summary' });
    // Le compte plein : dit une fois ici, l'appli continue (les écoutes partent encore se scrobbler).
    const fullLine = h('p', { class: 'muted', hidden: true });
    const work = h('div', { class: 'hist-import__work' });
    const importsBox = h('div', { class: 'hist-import__list' });
    const help = h('details', { class: 'hist-import__help' },
        h('summary', null, t('historyImport.helpTitle')),
        h('ul', null,
            h('li', null, t('historyImport.helpSpotify')),
            h('li', null, t('historyImport.helpListenBrainz')),
            h('li', null, t('historyImport.helpLastfm')),
            h('li', null, t('historyImport.helpCsv'))));

    async function refresh() {
        // Un import ajouté ou annulé : Statistiques et Profil refont leur choix de source (listen-source.js).
        listenSourceOf(kaona).forget();
        let s, list;
        try {
            [s, list] = await Promise.all([kaona.historySummary(), kaona.historyImports()]);
        } catch (e) {
            if (e && NO_ROUTE.includes(e.status)) { box.replaceChildren(h('span', { class: 'muted' }, t('historyImport.notYet'))); return false; }
            box.replaceChildren(h('div', { class: 'form__error' }, t('scrobbleView.unreachable', { msg: e.message || e })));
            return false;
        }
        summaryLine.textContent = spanText(s.count, s.first, s.last);
        if (Number(s.max) > 0) max = Number(s.max);
        fullLine.textContent = t('historyImport.full', { max: fmt(max) });
        fullLine.hidden = !(Number(s.max) > 0 && s.count >= s.max);
        importsBox.replaceChildren(...(list.imports || []).map(importRow));
        return true;
    }

    function importRow(imp) {
        const undo = h('button', { class: 'btn btn--danger btn--mini', onclick: async () => {
            if (busy || !confirm(t('historyImport.undoConfirm', { name: originName(imp.origin), n: fmt(imp.added) }))) return;
            undo.disabled = true;
            try {
                const r = await kaona.historyImportUndo(imp.id);
                toast(t('historyImport.undone', { n: fmt(r.removed) }));
            } catch (e) { toast(t('historyImport.failed', { msg: e.message || e }), 5000); }
            await refresh();
        } }, t('historyImport.undo'));
        const what = t('historyImport.result', { added: fmt(imp.added), merged: fmt(imp.merged + imp.known) });
        return h('div', { class: 'hist-import__row' },
            h('strong', null, originName(imp.origin)),
            h('span', { class: 'muted' }, `${day(imp.createdAt)}${imp.label ? ' · ' + imp.label : ''} · ${what}`),
            undo);
    }

    async function preview(files) {
        busy = true;
        work.replaceChildren(h('span', { class: 'muted' }, t('historyImport.reading')));
        let read;
        try { read = await readHistoryFilesOffThread(files, deviceLimits({ tv: isAndroidTv() })); } catch (e) {
            busy = false;
            work.replaceChildren(h('div', { class: 'form__error' }, t('historyImport.failed', { msg: e.message || e })));
            return;
        }
        busy = false;
        const groups = read.groups.filter((g) => g.listens.length);
        const few = (list) => list.slice(0, 5).join(', ') + (list.length > 5 ? '…' : '');
        const skipped = read.skipped.length ? h('p', { class: 'muted' }, t('historyImport.skipped', { list: few(read.skipped) })) : null;
        // Au-delà d'un plafond (taille, nombre de fichiers) : dit comme tel, pas « pas reconnus ».
        const tooBig = read.tooBig && read.tooBig.length ? h('p', { class: 'muted' }, t('historyImport.tooBig', { list: few(read.tooBig) })) : null;
        const capped = read.capped ? h('p', { class: 'muted' }, t('historyImport.over', { n: fmt(IMPORT_LIMITS.maxListens) })) : null;
        if (!groups.length) {
            work.replaceChildren(...[h('div', { class: 'form__error' }, t('historyImport.nothing')), skipped, tooBig].filter(Boolean));
            return;
        }
        const cards = groups.map((g) => h('div', { class: 'hist-import__card' },
            h('strong', null, originName(g.origin)),
            h('span', null, spanText(g.listens.length, g.first, g.last)),
            h('small', { class: 'muted' }, [t('historyImport.files', { n: g.files.length }), droppedText(g.stats)].filter(Boolean).join(' · '))));
        const go = h('button', { class: 'btn btn--primary', onclick: () => send(groups) }, t('historyImport.send'));
        const cancel = h('button', { class: 'btn', onclick: () => work.replaceChildren() }, t('common.cancel'));
        // replaceChildren (le DOM, pas h()) écrirait « null » : seulement ce qui existe.
        work.replaceChildren(...[...cards, h('p', { class: 'muted' }, t('historyImport.noDuplicates')), skipped, tooBig, capped, h('div', { class: 'hist-import__actions' }, go, cancel)].filter(Boolean));
    }

    async function send(groups) {
        if (busy) return;
        busy = true;
        pick.disabled = true;
        const bar = h('progress', { max: 1, value: 0 });
        const label = h('span', { class: 'muted' });
        // Arrêter : ce qui est déjà envoyé reste, relancer ne le compte pas deux fois.
        const stopper = new AbortController();
        const stop = h('button', { class: 'btn btn--mini', onclick: () => { stop.disabled = true; stopper.abort(); } }, t('historyImport.stop'));
        work.replaceChildren(label, bar, stop);
        const all = groups.reduce((n, g) => n + g.listens.length, 0);
        let before = 0;
        const total = { added: 0, merged: 0, known: 0, refused: 0 };
        const sum = (r) => { for (const k of Object.keys(total)) total[k] += Number(r && r[k]) || 0; };
        let full = false;
        let stopped = false;
        const lines = [];
        try {
            for (const g of groups) {
                // Le libellé gardé par le compte : les dates de l'import, jamais le nom d'un fichier.
                const r = await sendHistoryGroup({ kaona, group: g, label: importLabel(g), signal: stopper.signal,
                    onProgress: ({ done }) => {
                        bar.value = (before + done) / all;
                        label.textContent = t('historyImport.sending', { done: fmt(before + done), all: fmt(all) });
                    },
                    onWait: ({ ms }) => { label.textContent = t('historyImport.waiting', { s: Math.round(ms / 1000) }); } });
                before += g.listens.length;
                sum(r);
                if (r.full) full = true;
                if (r.stopped) stopped = true;
                // Plein ou arrêté : les groupes suivants n'iraient pas plus loin.
                if (full || stopped) break;
            }
            lines.push(h('p', null, t(stopped ? 'historyImport.stopped' : 'historyImport.done', { added: fmt(total.added), merged: fmt(total.merged + total.known) })));
        } catch (e) {
            const msg = e && e.stage === 'start' && e.status === 429 ? t('historyImport.tooManyToday') : t('historyImport.failed', { msg: (e && e.message) || e });
            lines.push(h('div', { class: 'form__error' }, msg));
            if (e && e.partial) { sum(e.partial); if (e.partial.full) full = true; }
            if (total.added || total.merged || total.known) lines.push(h('p', null, t('historyImport.stopped', { added: fmt(total.added), merged: fmt(total.merged + total.known) })));
        }
        if (full) lines.push(h('p', { class: 'form__error' }, t('historyImport.full', { max: fmt(max) })));
        work.replaceChildren(...lines);
        busy = false;
        pick.disabled = false;
        await refresh();
    }

    async function exportAll() {
        exportBtn.disabled = true;
        try {
            const data = await kaona.historyExport();
            const name = `kaona-historique-${new Date().toISOString().slice(0, 10)}.json`;
            const text = JSON.stringify(data);
            if (canShareFile(platform)) platform.audioCommand('share-file', { name, text, mime: 'application/json', title: name });
            else if (platform && typeof platform.saveTextFile === 'function') {
                const where = await platform.saveTextFile(name, text);
                if (where) toast(t('historyImport.exported', { n: fmt(data.listens.length) }));
            } else {
                triggerDownload(text, name, 'application/json;charset=utf-8');
                toast(t('historyImport.exported', { n: fmt(data.listens.length) }));
            }
        } catch (e) { toast(t('historyImport.failed', { msg: e.message || e }), 5000); }
        exportBtn.disabled = false;
    }

    if (await refresh()) {
        box.replaceChildren(summaryLine, fullLine, h('div', { class: 'hist-import__actions' }, pick, exportBtn, fileInput), help, work, importsBox);
    }
    return section;
}
