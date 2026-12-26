// L'Atelier sur le lecteur réseau (lot 3) : la même page « Assembler un film » (atelier-merge.js), mais les fichiers sont des
// films du lecteur réseau (« nas:<id Jellyfin> ») et c'est kaona-api qui lit et assemble (atelier-nas.js du serveur), dans le
// seul dossier « Atelier ». Pour l'administrateur et les VIP ; kaona-api revérifie le rôle à chaque appel.
// Ici, un « hôte » pour la page, aux mêmes noms que celui de l'ordinateur (host-tauri.js) : la page ne voit pas
// la différence, sauf `nas: true`. L'avancement se lit toutes les 4 s tant que l'assemblage tourne.

import { L } from './i18n.js';

const GB = 1073741824;
export const nasPath = (itemId) => `nas:${String(itemId || '').toLowerCase()}`;
const idOf = (p) => String(p || '').replace(/^nas:/, '');

/**
 * @param {{ call: (path: string, opts?: object) => Promise<any>, search: (q: string) => Promise<any[]> }} deps
 *   call : kaona.vipAtelier(path, jellyfinToken, opts) ; search : les films du serveur Jellyfin.
 */
export function createNasAtelier({ call, search, every = 4000, setTimer = setTimeout }) {
    const meta = new Map();
    const progress = new Set();
    const done = new Set();
    const watching = new Set();

    async function watch(job) {
        if (watching.has(job)) return;
        watching.add(job);
        const tick = async () => {
            let st = null;
            try { st = await call('/etat'); } catch { st = null; }
            const j = st && Array.isArray(st.jobs) ? st.jobs.find((x) => x.id === job) : null;
            if (j && j.state === 'running') {
                for (const fn of progress) fn({ job, percent: j.percent || 0 });
                setTimer(tick, every);
                return;
            }
            if (!j && st) {
                // Plus dans la liste (le serveur a redémarré) : fini sans savoir.
                watching.delete(job);
                for (const fn of done) fn({ job, ok: false, cancelled: false, output: '', warnings: [], errors: [L('kaona-api ne connaît plus cet assemblage (redémarré ?)')] });
                return;
            }
            if (!j) { setTimer(tick, every * 2); return; }
            watching.delete(job);
            for (const fn of done) fn({ job, ok: j.state === 'done', cancelled: j.state === 'cancelled', output: j.name, warnings: j.warnings || [], errors: j.errors || [] });
        };
        setTimer(tick, every);
    }

    return {
        nas: true,
        async atelierStatus() {
            const s = await call('/etat');
            return { mkvmerge: s && s.mkvmerge ? { version: s.mkvmerge, bundled: false, nas: true } : null, configured: !!(s && s.configured), writable: !!(s && s.writable), jobs: (s && s.jobs) || [] };
        },
        /** Prêt : kaona-api a l'Atelier, mkvmerge, et peut écrire dans son dossier (sinon, pas de carte). */
        async ready() {
            try { const s = await call('/etat'); return !!(s && s.configured && s.writable && s.mkvmerge); } catch { return false; }
        },
        /** Un assemblage à soi qui tourne déjà (l'app fermée et rouverte) : repris, avec son avancement. */
        async adopt() {
            let s = null;
            try { s = await call('/etat'); } catch { return null; }
            const j = s && Array.isArray(s.jobs) ? s.jobs.find((x) => x.mine && x.state === 'running') : null;
            if (!j) return null;
            watch(j.id);
            return { job: j.id, percent: j.percent || 0, name: j.name };
        },
        async atelierIdentify(p) {
            const r = await call(`/pistes/${idOf(p)}`, { timeoutMs: 60000 });
            meta.set(idOf(p), r);
            return r.json;
        },
        async localMediaInfo(p) {
            const r = meta.get(idOf(p));
            return { size: (r && r.size) || 0, tracks: (r && r.mi) || [] };
        },
        async atelierFreeSpace() {
            const s = await call('/etat');
            return s && s.freeGb != null ? s.freeGb * GB : null;
        },
        async atelierMerge(args, inputs, output, bytes = 0) {
            const order = new Map(inputs.map((p, i) => [p, `nas:${i}`]));
            const r = await call('/assembler', { method: 'POST', body: { items: inputs.map(idOf), args: args.map((a) => order.get(a) || a), name: output, bytes }, timeoutMs: 20000 });
            const job = r && r.job && r.job.id;
            if (!job) throw new Error('kaona-api n’a pas lancé l’assemblage');
            watch(job);
            return job;
        },
        atelierCancel: (job) => call(`/taches/${job}`, { method: 'DELETE' }),
        onAtelierProgress: (fn) => progress.add(fn),
        onAtelierDone: (fn) => done.add(fn),
        /** Le nom proposé pour le nouveau film : « Titre (année) - Atelier ». */
        outputFor(p) {
            const r = meta.get(idOf(p));
            if (!r) return '';
            return `${r.title || r.name.replace(/\.[^.]+$/, '')}${r.year ? ` (${r.year})` : ''} - Atelier`;
        },
        /** Les films du lecteur réseau pour « Ajouter un film du lecteur réseau » : { path, title, year }. */
        async findFilms(q) {
            const items = await search(q);
            return (items || []).filter((it) => it && it.rawId && (it.type || 'Movie') === 'Movie').slice(0, 12).map((it) => ({ path: nasPath(it.rawId), title: it.title, year: it.year || null }));
        },
    };
}
