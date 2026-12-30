// Le tableau de bord de l'administrateur, dans la page Administration : ce qui joue en ce moment et pour qui,
// l'état du serveur (démarrage, Jellyfin, demandes en attente, pannes vues par kaona-api), l'historique d'une
// personne avec ses relances (un film relancé plusieurs fois), et les incidents de lecture que les applis
// envoient d'elles-mêmes. Les données viennent de kaona-api (admin-watch.js), par le port admin avec le jeton
// Jellyfin de l'admin. Construit à la main (createElement), comme towatch-video.js ;
// son CSS est dans admin-dash.css (chargé par main.js).

import { L, dateLocale } from './i18n.js';
const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
};

const KIND_NAMES = {
    network: 'Le serveur ne répondait plus',
    server: 'Conversion du serveur en échec',
    auth: 'Session expirée',
    missing: 'Fichier remplacé',
    format: 'Format illisible sur l’appareil',
    audio: 'Son refusé par la sortie',
    unknown: 'Arrêt inattendu',
    fallback: 'Relancé par le serveur (son ou format)',
    stall: 'Image figée',
};
const DEVICE_NAMES = { tv: 'TV', phone: 'téléphone', pc: 'ordinateur', tablet: 'tablette', web: 'navigateur' };

const dateFmt = { format: (d) => new Intl.DateTimeFormat(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d) };
const timeFmt = { format: (d) => new Intl.DateTimeFormat(dateLocale(), { hour: '2-digit', minute: '2-digit' }).format(d) };
const when = (iso) => (iso ? dateFmt.format(new Date(iso)) : '');
const hour = (iso) => (iso ? timeFmt.format(new Date(iso)) : '');
const minutesBetween = (a, b) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 60000));
export function sinceText(iso, nowMs = Date.now()) {
    const s = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 1000));
    if (!Number.isFinite(s)) return '';
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    if (d > 0) return `${d} j ${h} h`;
    const m = Math.floor((s % 3600) / 60);
    return h > 0 ? `${h} h ${m} min` : `${m} min`;
}
const clock = (sec) => {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min`;
};

/** Le résumé d'une séance, en clair : « 15 lancements, dont 12 en 11 min (15:48 à 15:59) ». */
export function viewingNote(v) {
    if (!v || !v.starts) return '';
    if (!v.burst) return v.restarts ? L('{n} lancements', { n: v.starts }) : '';
    return L('{n} lancements, dont {m} en {min} min ({de} à {a})', { n: v.starts, m: v.burst.starts, min: minutesBetween(v.burst.from, v.burst.to) || 1, de: hour(v.burst.from), a: hour(v.burst.to) });
}

/**
 * Envoie un incident de lecture à kaona-api (POST /v1/video/incident) : ce qui jouait, l'erreur, la nature de
 * l'appareil, la version. Jamais d'adresse, de jeton ni de nom d'appareil. Silencieux en cas d'échec.
 */
export async function reportIncident(kaona, { session, kind, code = '', http = 0, device = '', version = '', client = '' } = {}) {
    try {
        if (!kaona || typeof kaona.reportIncident !== 'function' || !kaona.isSignedIn?.()) return false;
        if (!session || session.sourceKind !== 'jellyfin') return false;
        await kaona.reportIncident({
            kind,
            itemId: session.rawId || '',
            title: session.title || '',
            code: String(code || '').slice(0, 80),
            http: Number(http) || 0,
            client,
            device,
            version,
            positionSec: Math.round(Number(session.timePos) || 0),
            playMethod: session.playMethod || '',
        });
        return true;
    } catch {
        return false;
    }
}

/** La carte du tableau de bord (admin seulement). `get(path)` lit une route /admin/v1/suivi/… */
export function adminDashboard({ get }) {
    const card = el('div', 'card-panel kvdash');
    card.append(el('h2', 'card-panel__title', L('Tableau de bord')));
    card.append(el('p', 'card-panel__desc', L('Qui regarde quoi, l’état du serveur et les lectures qui coupent. Réservé à l’administrateur.')));

    const block = (title) => {
        const b = el('section', 'kvdash__block');
        const head = el('div', 'kvdash__head');
        head.append(el('h3', 'kvdash__title', title));
        const body = el('div', 'kvdash__body');
        b.append(head, body);
        card.append(b);
        return { head, body };
    };
    const fail = (body, err) => body.replaceChildren(el('p', 'kvdash__error', L('Erreur : {e}', { e: (err && err.message) || err })));
    // Une réponse inattendue (un champ absent) : le bloc dit l'erreur au lieu de rester sur « Chargement… ».
    const guarded = (body, fn) => (r) => {
        try {
            return fn(r);
        } catch (e) {
            fail(body, e);
        }
    };
    let histTicket = 0;
    const empty = (body, text) => body.replaceChildren(el('p', 'kvdash__dim', text));
    const refreshBtn = (head, fn) => {
        const b = el('button', 'kvdash__refresh', L('Actualiser'));
        b.type = 'button';
        b.addEventListener('click', fn);
        head.append(b);
    };

    // En ce moment
    const now = block('En ce moment');
    const loadSessions = () =>
        get('/sessions').then(
            guarded(now.body, (r) => {
                const list = (r && r.sessions) || [];
                if (!list.length) return empty(now.body, 'Rien ne joue sur le serveur.');
                now.body.replaceChildren(
                    ...list.map((s) => {
                        const row = el('div', 'kvdash__row');
                        row.append(el('span', 'kvdash__who', s.user || '?'), el('span', 'kvdash__what', s.title));
                        const how = [s.client, s.method === 'Transcode' ? 'converti par le serveur' : s.method === 'DirectStream' ? 'remux' : s.method ? 'direct' : '', s.paused ? 'en pause' : '', `${s.progress} %`]
                            .filter(Boolean)
                            .join(' · ');
                        row.append(el('span', 'kvdash__dim', how));
                        if (s.transcode && s.transcode.reasons && s.transcode.reasons.length) row.title = L('Raisons : {e}', { e: s.transcode.reasons.join(', ') });
                        return row;
                    })
                );
            }),
            (e) => fail(now.body, e)
        );
    refreshBtn(now.head, loadSessions);

    // Le serveur
    const nas = block('Le serveur');
    const loadNas = () =>
        get('/nas').then(
            guarded(nas.body, (r) => {
                const rows = [];
                const line = (label, value, warn = false) => {
                    const row = el('div', 'kvdash__row' + (warn ? ' is-warn' : ''));
                    row.append(el('span', 'kvdash__label', label), el('span', 'kvdash__what', value));
                    rows.push(row);
                };
                line('Allumé', `depuis ${sinceText(r.nas.bootAt)} (${when(r.nas.bootAt)})`);
                line('Jellyfin', r.jellyfin.ok ? (r.jellyfin.version ? L('répond, version {v}', { v: r.jellyfin.version }) : L('répond')) : 'ne répond pas', !r.jellyfin.ok);
                line('Demandes Seerr', r.seerr.ok ? `${L('{n} en attente', { n: r.seerr.pending })}${r.seerr.processing ? `, ${L('{n} en cours', { n: r.seerr.processing })}` : ''}` : r.seerr.configured === false ? 'clé absente de la configuration' : 'Seerr ne répond pas', r.seerr.ok && r.seerr.pending > 0);
                const ev = (r.evenements || []).slice(0, 12);
                if (ev.length) {
                    const list = el('ul', 'kvdash__events');
                    for (const e of ev) {
                        const what = e.service === 'nas' ? 'Serveur démarré' : e.kind === 'down' ? 'Jellyfin ne répond plus' : 'Jellyfin répond de nouveau';
                        const li = el('li', e.kind === 'down' ? 'is-warn' : '', `${when(e.at)} · ${what}`);
                        list.append(li);
                    }
                    rows.push(el('p', 'kvdash__subtitle', L('Démarrages et pannes (vus toutes les 5 min par kaona-api)')), list);
                }
                nas.body.replaceChildren(...rows);
            }),
            (e) => fail(nas.body, e)
        );
    refreshBtn(nas.head, loadNas);

    // Historique d'une personne
    const hist = block('Historique de visionnage');
    const pick = el('select', 'select kvdash__select');
    pick.setAttribute('aria-label', L('Personne'));
    const span = el('select', 'select kvdash__select');
    span.setAttribute('aria-label', L('Période'));
    for (const [v, t] of [['7', '7 jours'], ['30', '30 jours'], ['90', '90 jours'], ['365', 'Un an']]) {
        const o = el('option', '', t);
        o.value = v;
        if (v === '30') o.selected = true;
        span.append(o);
    }
    hist.head.append(pick, span);
    const loadHistory = () => {
        if (!pick.value) { histTicket++; return empty(hist.body, 'Choisissez une personne.'); }
        hist.body.replaceChildren(el('p', 'kvdash__dim', L('Lecture du journal de Jellyfin…')));
        const ticket = ++histTicket;
        return get(`/historique?utilisateur=${encodeURIComponent(pick.value)}&jours=${span.value}`).then(
            guarded(hist.body, (r) => {
                if (ticket !== histTicket) return;
                const list = (r && r.viewings) || [];
                if (!list.length) return empty(hist.body, L('Aucune lecture sur {periode}.', { periode: span.options[span.selectedIndex].textContent }));
                const seen = list.filter((v) => v.seen).length;
                const bumpy = list.filter((v) => v.burst).length;
                const sum = el('p', 'kvdash__dim', (bumpy ? L('{a} séances, {b} titres vus en entier, {c} avec des relances en rafale.', { a: list.length, b: seen, c: bumpy }) : L('{a} séances, {b} titres vus en entier.', { a: list.length, b: seen })) + (r.tronque ? L(' Seules les plus récentes sont montrées.') : ''));
                const rows = list.map((v) => {
                    const row = el('div', 'kvdash__row kvdash__viewing' + (v.burst ? ' is-warn' : ''));
                    row.append(el('span', 'kvdash__when', when(v.start)));
                    const what = el('span', 'kvdash__what', v.title);
                    if (v.seen) what.append(el('span', 'kvdash__seen', ' · vu'));
                    row.append(what);
                    const info = [v.runMinutes ? `${v.runMinutes} min` : '', (v.clients || []).join(', '), viewingNote(v)].filter(Boolean).join(' · ');
                    row.append(el('span', 'kvdash__dim', info));
                    return row;
                });
                hist.body.replaceChildren(sum, ...rows);
            }),
            (e) => ticket === histTicket && fail(hist.body, e)
        );
    };
    pick.addEventListener('change', loadHistory);
    span.addEventListener('change', loadHistory);
    const loadUsers = () =>
        get('/utilisateurs').then(
            (r) => {
                const users = (r && r.users) || [];
                pick.replaceChildren(el('option', '', L('Personne…')));
                pick.firstChild.value = '';
                for (const u of users) {
                    const o = el('option', '', u.name);
                    o.value = u.id;
                    pick.append(o);
                }
                empty(hist.body, 'Choisissez une personne.');
            },
            (e) => fail(hist.body, e)
        );

    // Incidents de lecture
    const inc = block('Lectures qui ont coupé');
    const loadIncidents = () =>
        get('/incidents?jours=30').then(
            guarded(inc.body, (r) => {
                const list = (r && r.incidents) || [];
                if (!list.length) return empty(inc.body, 'Aucun incident signalé par les applis ces 30 derniers jours.');
                inc.body.replaceChildren(
                    ...list.slice(0, 100).map((i) => {
                        const row = el('div', 'kvdash__row');
                        row.append(el('span', 'kvdash__when', when(i.at)), el('span', 'kvdash__who', i.user || '?'), el('span', 'kvdash__what', i.title || L('titre inconnu')));
                        const info = [
                            KIND_NAMES[i.kind] || i.kind,
                            i.positionSec ? L('à {time}', { time: clock(i.positionSec) }) : '',
                            [i.client, DEVICE_NAMES[i.device] || '', i.version].filter(Boolean).join(' '),
                            i.code,
                        ]
                            .filter(Boolean)
                            .join(' · ');
                        row.append(el('span', 'kvdash__dim', info));
                        return row;
                    })
                );
            }),
            (e) => fail(inc.body, e)
        );
    refreshBtn(inc.head, loadIncidents);

    for (const b of [now, nas, inc]) b.body.append(el('p', 'kvdash__dim', L('Chargement…')));
    loadSessions();
    loadNas();
    loadUsers();
    loadIncidents();
    return card;
}

// Les âges des profils (kaona-api kids.js) : pour chacun, aucune limite ou un âge, et les films sans
// classification cachés ou non. Kaona applique la limite tout de suite ; le contrôle parental de Jellyfin (la
// bibliothèque elle-même) ne change que sur le bouton, confirmé une seconde fois.
const AGE_CHOICES = [['', 'Aucune limite'], ['6', '6 ans'], ['10', '10 ans'], ['11', '11 ans'], ['12', '12 ans'], ['14', '14 ans'], ['16', '16 ans']];
export function ageLimitsCard({ list, save, applyJellyfin }) {
    const card = el('div', 'card-panel kvdash kvages');
    card.append(el('h2', 'card-panel__title', L('Âge des profils')));
    card.append(el('p', 'card-panel__desc', L('Pour un profil d’enfant : la recherche, Découvrir, « Pour vous », « Prochainement » et les demandes ne gardent que les titres de son âge (classification française, sinon américaine). Le bouton « Jellyfin » règle aussi le contrôle parental de la bibliothèque.')));
    const body = el('div', 'kvdash__block');
    body.append(el('p', 'kvdash__dim', L('Lecture des profils…')));
    card.append(body);

    const rowOf = (u) => {
        const row = el('div', 'kvdash__row kvages__row');
        row.append(el('span', 'kvdash__who', u.name));
        const controls = el('span', 'kvages__controls');
        const age = el('select', 'select kvdash__select');
        age.setAttribute('aria-label', L('Âge de {nom}', { nom: u.name }));
        for (const [v, t] of AGE_CHOICES) {
            const o = el('option', '', t);
            o.value = v;
            if (String(u.maxAge ?? '') === v) o.selected = true;
            age.append(o);
        }
        if (u.maxAge != null && !AGE_CHOICES.some(([v]) => v === String(u.maxAge))) {
            const o = el('option', '', L('{n} ans', { n: u.maxAge }));
            o.value = String(u.maxAge);
            o.selected = true;
            age.append(o);
        }
        const unratedLabel = el('label', 'kvages__check');
        const unrated = el('input');
        unrated.type = 'checkbox';
        unrated.checked = u.hideUnrated !== false;
        unratedLabel.append(unrated, document.createTextNode(L(' cacher les titres sans classification')));
        const jf = el('button', 'kvdash__refresh', 'Jellyfin');
        jf.type = 'button';
        jf.title = L('Régler le contrôle parental de Jellyfin pareil');
        const status = el('span', 'kvdash__dim');
        const paint = () => {
            unratedLabel.hidden = !age.value;
        };
        const store = async () => {
            status.textContent = L('Enregistrement…');
            try {
                const r = await save(u.userId, { maxAge: age.value === '' ? null : Number(age.value), hideUnrated: unrated.checked });
                status.textContent = r.maxAge == null ? L('Aucune limite dans Kaolu.') : L('Limite de {n} ans dans Kaolu.', { n: r.maxAge });
                u.maxAge = r.maxAge;
            } catch (e) {
                status.textContent = L('Erreur : {e}', { e: (e && e.message) || e });
            }
            paint();
        };
        age.addEventListener('change', store);
        unrated.addEventListener('change', store);
        let armed = false;
        jf.addEventListener('click', async () => {
            if (!armed) {
                armed = true;
                jf.textContent = u.maxAge == null ? L('Confirmer : retirer la limite dans Jellyfin') : L('Confirmer : {n} ans dans Jellyfin', { n: u.maxAge });
                setTimeout(() => {
                    armed = false;
                    jf.textContent = 'Jellyfin';
                }, 6000);
                return;
            }
            armed = false;
            jf.disabled = true;
            status.textContent = L('Réglage de Jellyfin…');
            try {
                const r = await applyJellyfin(u.userId);
                status.textContent = r.maxParentalRating == null ? L('Jellyfin : plus de limite.') : (r.blockUnrated || []).length ? L('Jellyfin : classification maximale {n}, titres sans classification bloqués.', { n: r.maxParentalRating }) : L('Jellyfin : classification maximale {n}.', { n: r.maxParentalRating });
            } catch (e) {
                status.textContent = L('Erreur : {e}', { e: (e && e.message) || e });
            }
            jf.disabled = false;
            jf.textContent = 'Jellyfin';
        });
        controls.append(age, unratedLabel, jf);
        row.append(controls, status);
        paint();
        return row;
    };

    list().then(
        (r) => {
            const users = ((r && r.users) || []).filter((u) => !u.admin);
            if (!users.length) return body.replaceChildren(el('p', 'kvdash__dim', L('Aucun profil hors administrateur.')));
            body.replaceChildren(...users.map(rowOf));
        },
        (e) => body.replaceChildren(el('p', 'kvdash__error', L('Erreur : {e}', { e: (e && e.message) || e })))
    );
    return card;
}

// Le fichier d'un film sur le serveur (administrateur, fiche du film) : où il est (dans Jellyfin et sur le disque),
// s'il existe encore, son disque et la place libre, s'il est suivi et si Seerr le connaît ; « Meilleure version… » et
// la suppression, confirmée en tapant le titre, selon le plan du serveur (kaona-api nas-files.js) ; refusée quand
// le serveur la refuse (un dossier partagé, un film mal reconnu, un service injoignable). Après la suppression, le
// film se redemande.
const gb = (n) => (Number(n) > 0 ? `${(Number(n) / 1073741824).toFixed(1).replace('.', ',')} Go` : '');
const titleKey = (s) => String(s || '').normalize('NFC').replace(/[‘’ʼ]/g, "'").trim().toLowerCase();
export function nasFileCard({ load, remove, onQuality = null, onDeleted = () => {}, toast = () => {} }) {
    const card = el('div', 'card-panel kvdash kvfile');
    card.append(el('h2', 'card-panel__title', L('Fichier sur le serveur')));
    const body = el('div', 'kvdash__block');
    card.append(body);
    const line = (label, value, warn = false) => {
        const row = el('div', 'kvdash__row' + (warn ? ' is-warn' : ''));
        row.append(el('span', 'kvdash__label', label), el('span', 'kvdash__what', value));
        return row;
    };
    const refresh = () => {
        body.replaceChildren(el('p', 'kvdash__dim', L('Lecture du serveur…')));
        load().then(paint, (e) => body.replaceChildren(el('p', 'kvdash__error', L('Erreur : {e}', { e: (e && e.message) || e }))));
    };
    const paint = (f) => {
        const plan = f.plan || {};
        const rows = [
            line('Chemin sur le serveur', f.hostPath || f.path || 'inconnu'),
            line(
                'État',
                f.exists === false
                    ? 'introuvable sur le disque : déjà supprimé, Jellyfin ne le sait pas encore'
                    : f.exists
                    ? f.size ? L('présent ({taille})', { taille: gb(f.size) }) : L('présent')
                    : 'non vérifiable d’ici',
                f.exists === false
            ),
            f.disk ? line('Disque', `${f.disk.name} · ${L('{libre} Go libres sur {total} Go', { libre: f.disk.freeGb, total: f.disk.totalGb })}`) : null,
            // `radarr` : le nom du champ de kaona-api (le service qui suit les films).
            line('Suivi', f.radarr ? (f.radarr.hasFile ? 'suivi, fichier présent' : 'suivi, sans fichier') : 'pas suivi'),
            line('Seerr', f.seerr && f.seerr.mediaId ? 'le connaît (disponible ou demandé)' : 'ne le connaît pas : il peut être demandé'),
            plan.refused ? line('Suppression', L('impossible d’ici : {e}', { e: plan.refused }), true) : null,
        ].filter(Boolean);
        const actions = el('div', 'kvfile__actions');
        if (onQuality && f.radarr && f.exists !== false) {
            const q = el('button', 'btn', L('Meilleure version…'));
            q.type = 'button';
            q.title = L('Chercher une autre version et remplacer celle-ci');
            q.addEventListener('click', () => onQuality());
            actions.append(q);
        }
        if (!plan.refused) {
            const del = el('button', 'btn kvfile__danger', f.exists === false ? L('Retirer de Jellyfin…') : L('Supprimer du serveur…'));
            del.type = 'button';
            del.addEventListener('click', () => confirmBox(f));
            actions.append(del);
        }
        body.replaceChildren(...rows, actions);
    };
    // Ce qui va se passer, dit exactement (le plan du serveur).
    const planText = (f) => {
        const p = f.plan || {};
        const parts = [];
        if (p.radarr) parts.push('le service qui suit les films efface le fichier et son dossier (il peut les garder dans sa corbeille, selon son réglage)');
        if (p.jellyfin === 'effacer le dossier') parts.push('Jellyfin efface le dossier du film, sans corbeille');
        else parts.push('Jellyfin le retire de la bibliothèque');
        if (p.seerr) parts.push('Seerr l’oublie');
        return L('« {titre} » : {etapes}. Il pourra ensuite être redemandé.', { titre: f.title, etapes: parts.map((x) => L(x)).join(', ') });
    };
    // La confirmation, sur place : taper le titre exact ; rien ne part avant ; une seule demande à la fois.
    const confirmBox = (f) => {
        if (body.querySelector('.kvfile__confirm')) return;
        const box = el('div', 'kvfile__confirm');
        box.append(el('p', null, planText(f)));
        const input = el('input', 'search-input');
        input.placeholder = L('Tape « {titre} » pour confirmer', { titre: f.title });
        input.setAttribute('aria-label', L('Titre du film, pour confirmer'));
        const go = el('button', 'btn kvfile__danger', f.exists === false ? L('Retirer') : L('Supprimer'));
        go.type = 'button';
        go.disabled = true;
        const cancel = el('button', 'btn', L('Annuler'));
        cancel.type = 'button';
        let busy = false;
        input.addEventListener('input', () => {
            if (!busy) go.disabled = titleKey(input.value) !== titleKey(f.title);
        });
        cancel.addEventListener('click', () => { if (!busy) box.remove(); });
        go.addEventListener('click', async () => {
            if (busy || titleKey(input.value) !== titleKey(f.title)) return;
            busy = true;
            go.disabled = input.disabled = cancel.disabled = true;
            go.textContent = L('Suppression… (jusqu’à 2 minutes)');
            try {
                const r = await remove(input.value.trim());
                box.replaceChildren(...(r.steps || []).map((s) => el('p', 'kvdash__dim', `${s.ok ? L('Fait') : L('Échec')} · ${s.step} : ${s.detail}`)));
                toast(r.ok ? L('« {titre} » supprimé : il peut être redemandé', { titre: f.title }) : L('Suppression incomplète de « {titre} » (voir le détail)', { titre: f.title }));
                if (r.ok) onDeleted(r);
                else {
                    const again = el('button', 'btn', L('Relire l’état'));
                    again.type = 'button';
                    again.addEventListener('click', refresh);
                    box.append(again);
                }
            } catch (e) {
                // L'état a pu changer côté serveur (une demande arrivée au bout du délai) : on le relit.
                toast(L('Suppression impossible : {e}', { e: (e && e.message) || e }));
                refresh();
            }
        });
        const btns = el('div', 'kvfile__actions');
        btns.append(go, cancel);
        box.append(input, btns);
        body.append(box);
        input.focus();
    };
    refresh();
    return card;
}
