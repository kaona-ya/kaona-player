// « Historique Kaona » : lire les exports dans un Worker (history-import-worker.js), la page restant libre
// pendant la lecture. Même résultat que readHistoryFiles (history-import.js), même bornes.
//
// Repli dans la page, comme pour Stretched (stretch-engine.js defaultWorker) : pas de Worker (WebView
// ancienne), un Worker qui ne se crée pas ou ne se charge pas (CSP d'une page qui l'interdit : la version
// web est servie par le portfolio, avec sa propre CSP), des fichiers qui ne passent pas au Worker. Une
// erreur de LECTURE rendue par le Worker reste une erreur : elle n'est pas rejouée dans la page. Un Worker
// qui a démarré (il l'annonce par { ready: true }) puis tombe en cours de lecture (fichier piégé, mémoire)
// n'est pas rejoué non plus : la page aurait fait le même travail sur son propre fil, et gelé ou planté à
// son tour. Le Worker est arrêté dès sa réponse.

import { readHistoryFiles } from './history-import.js';

/** Le Worker de lecture (Vite le construit à part : la forme `new Worker(new URL(…), { type: 'module' })`). */
function defaultWorker() {
    if (typeof Worker === 'undefined') return null;
    return new Worker(new URL('./history-import-worker.js', import.meta.url), { type: 'module' });
}

/// readHistoryFiles, dans un Worker quand il y en a un. `makeWorker` et `inPage` : pour les tests.
export function readHistoryFilesOffThread(files, limits = {}, { makeWorker = defaultWorker, inPage = readHistoryFiles } = {}) {
    const list = [...(files || [])];
    let worker = null;
    try { worker = makeWorker(); } catch { worker = null; }
    if (!worker) return inPage(list, limits);
    return new Promise((resolve, reject) => {
        let done = false;
        const finish = (then) => {
            if (done) return;
            done = true;
            try { worker.terminate(); } catch { /* déjà parti */ }
            then();
        };
        let started = false;
        const inThePage = () => finish(() => { Promise.resolve().then(() => inPage(list, limits)).then(resolve, reject); });
        const broken = () => finish(() => reject(new Error('lecture interrompue')));
        worker.onmessage = (e) => {
            const m = e && e.data;
            if (m && m.ready) { started = true; return; }
            finish(() => (m && m.ok ? resolve(m.result) : reject(new Error((m && m.message) || 'lecture impossible'))));
        };
        // Le Worker ne se charge pas : la page lit. Il tombe après avoir démarré : une erreur, pas une relecture.
        worker.onerror = (ev) => {
            if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
            if (started) broken(); else inThePage();
        };
        worker.onmessageerror = () => (started ? broken() : inThePage());
        try { worker.postMessage({ files: list, limits }); } catch { inThePage(); }
    });
}
