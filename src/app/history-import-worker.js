// « Historique Kaona » : la lecture des exports (history-import.js readHistoryFiles : décompression,
// analyse JSON/CSV, tri) dans un Worker, hors du fil de la page : un
// historique Spotify étendu de dix ans (des centaines de milliers d'écoutes) gèlerait la page pendant la
// lecture, qui ne rendrait la main qu'entre deux fichiers. La page l'appelle par history-import-thread.js.
//
//   message reçu : { files: [File | { name, bytes } | { name, text }], limits }
//   au chargement : { ready: true }
//   réponse      : { ok: true, result } (celui de readHistoryFiles) ou { ok: false, message }

import { readHistoryFiles } from './history-import.js';

/** La réponse à un message de la page. Une erreur de lecture reste une réponse, jamais une exception. */
export async function answer(data) {
    try {
        return { ok: true, result: await readHistoryFiles((data && data.files) || [], (data && data.limits) || {}) };
    } catch (e) {
        return { ok: false, message: String((e && e.message) || e || 'lecture impossible') };
    }
}

// Dans un Worker seulement : importé par la page ou par les tests (node), ce fichier n'écoute rien.
if (typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && self instanceof WorkerGlobalScope) {
    self.onmessage = async (e) => self.postMessage(await answer(e.data));
    // Chargé : la page sait qu'une erreur venue d'ici est un plantage en cours de lecture (fichier piégé,
    // mémoire), pas un Worker qui ne démarre pas, et ne relit pas les mêmes fichiers dans la page.
    self.postMessage({ ready: true });
}
