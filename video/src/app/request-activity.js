// L'activité en direct d'une demande au lecteur réseau sur l'iPhone (Lucas, 23 nov. : « voir où est-ce que ça en est »,
// écran verrouillé et Dynamic Island) : titre, pourcentage, temps restant, puis « Arrivée sur Kaona… » et
// « Disponible sur Kaona ».
//
// Deux moteurs, une seule règle (notif-core.js, `activity`) :
// - ici, l'appli à l'écran : GET /v1/video/demandes/en-cours relu toutes les 20 s tant qu'une demande avance
//   (ou dans les 3 minutes après « Demander »), sinon toutes les 5 minutes ; c'est seulement d'ici qu'une
//   activité peut commencer (iOS refuse d'en commencer une en arrière-plan) ;
// - le natif (KaonaNotifications), appli en arrière-plan : il relit la même route à ses réveils et met à jour
//   ou termine les activités déjà là, sans en commencer.
// Une activité n'est commencée qu'une fois par demande (`start: true`) : fermée de la main sur l'écran
// verrouillé, elle ne revient pas à chaque relevé. Seulement pour ce qui se télécharge vraiment ou arrive sur
// Kaona (une demande en attente ou bloquée n'occupe pas l'écran verrouillé), ou ce qui vient d'être demandé
// d'ici ; celles déjà commencées suivent toutes les étapes.

import { notifCore } from './notif-core.js';
import { notifTexts } from './notif.js';

const MAX_ACTIVE = 3; // iOS limite le nombre d'activités d'une appli ; la lecture en cours en a déjà une
const START_STAGES = new Set(['telechargement', 'rangement']);

/**
 * `load()` : la liste de en-cours (lance une erreur si elle ne peut pas être lue : rien ne change alors) ;
 * `send(msg)` : l'activité au natif (liveActivity) ; `readStarted()` / `saveStarted(ids)` : les demandes dont
 * l'activité a déjà été commencée sur cet appareil ; `onStart()` : une activité vient d'être commencée ; `log(text)` :
 * le journal (des nombres et des étapes, jamais un titre).
 */
export function createRequestActivities({ load, send, readStarted, saveStarted, onStart = () => {}, log = () => {}, now = () => Date.now() }) {
    const core = notifCore();
    let started = null;
    let busy = false;
    let kickUntil = 0;
    let active = 0;

    async function tick() {
        if (busy) return null;
        busy = true;
        try {
            if (!started) {
                let ids = [];
                try {
                    ids = (await readStarted()) || [];
                } catch {
                    ids = [];
                }
                started = new Set(Array.isArray(ids) ? ids : []);
            }
            let list;
            try {
                list = await load();
            } catch {
                return null;
            }
            const items = Array.isArray(list) ? list : (list && list.results) || [];
            const t = now();
            const seen = new Set();
            const stages = {};
            let starts = 0;
            const texts = notifTexts();
            active = 0;
            for (const p of items) {
                const a = core.activity(p, t, texts);
                if (!a) continue;
                seen.add(a.id);
                if (a.action === 'update') {
                    active += 1;
                    const stage = String(p.stage || '').toLowerCase();
                    stages[stage] = (stages[stage] || 0) + 1;
                    const first = !started.has(a.id) && started.size < MAX_ACTIVE && (START_STAGES.has(stage) || t < kickUntil);
                    if (first) {
                        started.add(a.id);
                        starts += 1;
                    }
                    send({ ...a, start: first });
                } else if (started.has(a.id)) {
                    send(a);
                    started.delete(a.id);
                }
            }
            for (const id of [...started]) {
                if (seen.has(id)) continue;
                send({ id, kind: 'request', action: 'end', title: '', subtitle: '', detail: '', progress: -1, playbackStart: 0, playbackEnd: 0, done: false, staleAt: 0 });
                started.delete(id);
            }
            try {
                await saveStarted([...started]);
            } catch {
                /* rien */
            }
            if (starts) {
                log(`suivi (page) : ${active} en cours (${Object.entries(stages).map(([k, n]) => `${k} ${n}`).join(', ')}), ${starts} activité(s) commencée(s), ${started.size} suivie(s)`);
                try {
                    onStart();
                } catch {
                    /* rien */
                }
            }
            return { active, starts };
        } finally {
            busy = false;
        }
    }

    return {
        tick,
        /** Après « Demander » : la demande met un moment à apparaître, relue de près pendant 3 minutes. */
        kick() {
            kickUntil = now() + 3 * 60000;
        },
        /** Le prochain relevé : 20 s si une demande avance ou vient d'être faite, sinon 5 minutes. */
        nextDelay: () => (active > 0 || now() < kickUntil ? 20000 : 5 * 60000),
    };
}
