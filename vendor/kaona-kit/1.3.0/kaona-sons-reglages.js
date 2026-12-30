/* Kaona Sons, le bloc de reglages 1.4.0 (optionnel) : « Interface sounds » et, en dessous, un interrupteur par type.
   A copier avec kaona-sons.js (1.1.0 ou plus) dans vendor/kaona-kit/1.3.0/, et a charger APRES lui (et apres
   kaona-motion.js pour les interrupteurs du kit ; sans lui, de vraies cases a cocher, qui marchent pareil).
   Aucun texte dedans : les libelles viennent de l'appli (son i18n). Aucun style en ligne, aucun gestionnaire en attribut :
   il passe une CSP stricte (script-src 'self'; style-src 'self'). Sa mise en page : les classes .ksons* de kaona-motion.css.

   Usage :
     const bloc = KaonaSons.reglages(document.getElementById('sounds'), {
         labels: {
             title: 'Interface sounds',                 l'interrupteur general (obligatoire)
             desc: 'Short sounds for clicks, ...',      la phrase sous le titre (facultatif)
             types: 'Sound types',                      le titre de la liste des types (facultatif ; sinon le titre)
             groups: { hover: 'Hover (mouse over)', click: 'Clicks', toggles: 'Switches on / off',
                       notify: 'Notifications and messages', feedback: 'Done, copy, cancel, error',
                       windows: 'Windows, drops, capture' },
             extras: 'Dictation',                       le titre des interrupteurs propres a l'appli (facultatif)
         },
         groupes: ['click', 'toggles', 'notify', 'feedback', 'windows'],   facultatif : les types montres, dans cet ordre
                                                       (un telephone, une TV : sans 'hover') ; par defaut les six
         extras: [{ id: 'dict-start', label: 'Dictation starts', son: 'toggle-on' }],
                                                       facultatif : des sons propres a l'appli, chacun son interrupteur,
                                                       retenus dans la meme cle ; l'appli les joue par jouerBrut()
         onChange: (etat) => {},                       facultatif : { coupe, groupes } apres chaque changement
     });
     → { el, refresh(), destroy() } (null si host manque ou si kaona-sons.js est plus ancien que 1.1.0)

   1.4.0, avec les collections (kaona-sons-collections.js active, kaona-sons-textes.js et kaona-sons-reglages.css charges) :
     le bloc montre aussi le volume, la collection, et sous chaque type ses sons, un par un : ecouter, changer, importer
     le sien, couper. Ses textes viennent de KaonaSons.textes(langue). Sans les collections, le bloc est celui de 1.3.0.
         langue: 'fr'                                  la langue de ces textes (sinon celle de la page)
         volume: false                                 sans la ligne du volume (l'appli a deja la sienne)
         extras: [{ id: 'dict-start', label, son, action: 'start' }]
                                                       action : le son propre a l'appli que cet interrupteur coupe ; il se
                                                       regle alors sur cette ligne

   Le comportement (celui de Kaona Flow) :
     - general eteint : tout se tait (KaonaSons.couper(true)) et la liste des types se cache ; rallume : le son
       toggle-on, et la liste revient avec ses reglages d'avant ;
     - un type rallume joue son premier son, pour qu'on l'entende ; eteint, il se tait ;
     - un changement fait ailleurs (une autre fenetre, l'appli) remet le bloc a jour (l'evenement 'kaona-sons'). */
(function () {
    'use strict';
    const G = globalThis;
    const S = G.KaonaSons;
    if (!S || typeof S.groupes !== 'function' || S.reglages) return;
    let numero = 0;

    function reglages(host, opts) {
        const D = G.document;
        if (!D || !host || !host.appendChild) return null;
        const o = opts || {};
        const L = o.labels || {};
        const textes = L.groups || {};
        const M = G.KaonaMotion;
        const n = ++numero;
        const tous = S.groupes();
        const voulus = Array.isArray(o.groupes) ? o.groupes.map(String) : tous.map((g) => g.id);
        const groupes = voulus.map((id) => tous.find((g) => g.id === id)).filter(Boolean);
        const P = S.perso && typeof S.textes === 'function' ? S.perso : null;
        const X = P ? S.textes(o.langue || (D.documentElement && D.documentElement.lang)) : null;
        const extras = (Array.isArray(o.extras) ? o.extras : []).filter((x) => x && x.id);
        const lignes = [];   // { input, lire() → coche ? }

        const el = D.createElement('div');
        el.className = 'ksons';

        // une ligne : le libelle (label for) et la case, habillee par le kit s'il est la
        function ligne(parent, id, titre, desc, lire, changer, classe) {
            const r = D.createElement('div');
            r.className = 'ksons__ligne' + (classe ? ' ' + classe : '');
            if (id) r.setAttribute('data-groupe', id);
            const lab = D.createElement('label');
            lab.className = 'ksons__texte';
            const input = D.createElement('input');
            input.type = 'checkbox';
            input.id = 'ksons-' + n + '-' + (id || 'tout');
            lab.htmlFor = input.id;
            const t = D.createElement('span');
            t.className = 'ksons__titre';
            t.textContent = titre == null ? '' : String(titre);
            lab.appendChild(t);
            if (desc) {
                const d = D.createElement('span');
                d.className = 'ksons__desc';
                d.textContent = String(desc);
                lab.appendChild(d);
            }
            input.checked = !!lire();
            r.append(lab, input);
            parent.appendChild(r);
            input.addEventListener('change', () => { changer(input.checked); apres(); });
            const enr = { input, lire, titre: t.textContent, habille: null, rang: r };
            lignes.push(enr);
            return enr;
        }

        const general = ligne(el, '', L.title, L.desc, () => !S.couper(), (on) => {
            S.couper(!on);
            if (on) S.jouer('toggle-on');
        }, 'ksons__ligne--general');

        const types = D.createElement('div');
        types.className = 'ksons__types';
        types.setAttribute('role', 'group');
        if (L.types) {
            const h = D.createElement('div');
            h.className = 'ksons__soustitre';
            h.id = 'ksons-' + n + '-types';
            h.textContent = String(L.types);
            types.appendChild(h);
            types.setAttribute('aria-labelledby', h.id);
        } else if (L.title) types.setAttribute('aria-label', String(L.title));
        el.appendChild(types);
        const majs = [];   // 1.4.0 : ce qui se remet a jour en plus des interrupteurs
        const plus = P ? sonsUnParUn({ D, S, P, X, n, types, ligne, lignes, majs, volume: o.volume !== false }) : null;
        if (plus) plus.tete(el.querySelector('.ksons__soustitre'));
        groupes.forEach((g) => {
            const enr = ligne(types, g.id, textes[g.id] || g.id, '', () => !S.groupeCoupe(g.id), (on) => {
                S.couperGroupe(g.id, !on);
                if (on) S.jouer(g.sons[0]);
            });
            if (plus) plus.sons(enr, plus.du(g.id));
        });
        if (plus) {
            const propres = plus.du('app').filter((id) => !extras.some((x) => x.action === id));
            if (propres.length) {
                const nom = P.appli().replace(/^./, (c) => c.toUpperCase());
                plus.sons(ligne(types, 'app', X.own.replace('{app}', nom), '', () => !S.groupeCoupe('app'), (on) => {
                    S.couperGroupe('app', !on);
                    if (on) P.essayer(propres[0]);
                }), propres);
            }
        }
        if (extras.length) {
            if (L.extras) {
                const h = D.createElement('div');
                h.className = 'ksons__soustitre';
                h.textContent = String(L.extras);
                types.appendChild(h);
            }
            extras.forEach((x) => {
                const id = String(x.id);
                const enr = ligne(types, id, x.label || id, '', () => !S.groupeCoupe(id), (on) => {
                    S.couperGroupe(id, !on);
                    if (on && x.son) S.jouerBrut(String(x.son));
                });
                if (plus && x.action && plus.du('app').includes(x.action)) plus.sons(enr, [x.action]);
            });
        }
        if (plus) plus.pied();
        host.appendChild(el);

        // les interrupteurs du kit (sans leur son : le bloc joue le sien apres avoir change l'etat, jamais avant)
        if (M && M.toggle && typeof M.toggle.enhance === 'function') {
            // le nom de l'interrupteur : le titre de sa ligne seulement (sans la phrase dessous)
            lignes.forEach((l) => { l.habille = M.toggle.enhance(l.input, { label: l.titre, sound: false }); });
        }

        function refresh() {
            lignes.forEach((l) => {
                const v = !!l.lire();
                if (l.input.checked !== v) l.input.checked = v;
                if (l.habille) l.habille.set(v);
            });
            types.hidden = !general.input.checked;
            majs.forEach((f) => f());
        }
        function apres() {
            refresh();
            if (typeof o.onChange === 'function') {
                try { o.onChange({ coupe: S.couper(), groupes: S.groupes().filter((g) => g.coupe).map((g) => g.id) }); } catch (e) { /* l'appli */ }
            }
        }
        const surEvenement = () => refresh();
        if (typeof G.addEventListener === 'function') G.addEventListener('kaona-sons', surEvenement);
        refresh();

        return {
            el,
            refresh,
            destroy() {
                if (typeof G.removeEventListener === 'function') G.removeEventListener('kaona-sons', surEvenement);
                lignes.forEach((l) => { if (l.habille) l.habille.destroy(); });
                el.remove();
            },
        };
    }

    /* ── 1.4.0 : les sons un par un (seulement quand l'appli a active ses collections) ─────────────────────────── */
    const NS = 'http://www.w3.org/2000/svg';
    const TRACES = { bas: 'm4 6 4 4 4-4', jouer: 'M5 3.2v9.6l7.6-4.8z' };
    function sonsUnParUn({ D, S, P, X, n, types, ligne, lignes, majs, volume }) {
        const M = G.KaonaMotion;
        const cree = (nom, classe, texte) => { const e = D.createElement(nom); if (classe) e.className = classe; if (texte != null) e.textContent = texte; return e; };
        const bouton = (classe, texte, f) => { const b = cree('button', classe, texte); b.type = 'button'; b.addEventListener('click', f); return b; };
        function icone(trace) {
            const s = D.createElementNS(NS, 'svg'), p = D.createElementNS(NS, 'path');
            s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'ksons__icone ksons__icone--' + trace);
            p.setAttribute('d', TRACES[trace]); s.appendChild(p);
            return s;
        }
        const etats = () => { const m = new Map(); P.actions().forEach((a) => m.set(a.id, a)); return m; };
        let vus = etats();
        majs.push(() => { vus = etats(); });
        const nomDuChoix = (a) => (a.choix === 'perso' ? a.importe || X.original : X[a.choix] || a.choix);
        const seul = { ferme: null };   // un seul choix ouvert a la fois

        // le volume, la collection
        function tete(avant) {
            const poser = (e) => types.insertBefore(e, avant || null);
            if (volume) {
                const r = cree('div', 'ksons__rang'), l = cree('label', 'ksons__titre', X.volume), v = cree('input', 'ksons__volume');
                v.type = 'range'; v.min = '0'; v.max = '100'; v.step = '1'; v.id = 'ksons-' + n + '-volume'; l.htmlFor = v.id;
                v.addEventListener('input', () => P.volume(+v.value));
                v.addEventListener('change', () => P.essayer('notify'));
                r.append(l, v); poser(r);
                majs.push(() => { const x = String(P.volume()); if (v.value !== x) v.value = x; });
            }
            const r = cree('div', 'ksons__rang ksons__rang--collection'), t = cree('span', 'ksons__titre', X.collection), mix = cree('span', 'ksons__desc ksons__mix', X.mix);
            const seg = cree('div', 'ksons__seg'), bulle = cree('span', 'ksons__bulle');
            t.id = 'ksons-' + n + '-collection';
            seg.setAttribute('role', 'group'); seg.setAttribute('aria-labelledby', t.id);
            bulle.setAttribute('aria-hidden', 'true');
            seg.appendChild(bulle);
            const bs = P.collections().map((id) => { const b = bouton('ksons__part', X[id] || id, () => { P.collection(id); P.essayer('notify'); }); b.setAttribute('data-collection', id); seg.appendChild(b); return [id, b]; });
            const h = cree('span', 'ksons__texte'); h.append(t, mix);
            r.append(h, seg); poser(r);
            majs.push(() => { const c = P.collection(); mix.hidden = !!c; bs.forEach(([id, b]) => b.setAttribute('aria-pressed', String(id === c))); seg.setAttribute('data-rang', String(bs.findIndex((x) => x[0] === c))); });
        }

        // les choix d'une action : ses sons, le sien, et ce qui a rate
        function choisir(id) {
            const boite = cree('div', 'ksons__options'), etat = cree('p', 'ksons__desc ksons__info');
            boite.setAttribute('role', 'group'); boite.setAttribute('aria-label', X[id] || id);
            etat.setAttribute('role', 'status');
            const a0 = vus.get(id);
            const info = X.info.replace('{s}', a0.limite.toLocaleString(D.documentElement.lang || undefined));
            const dire = (texte, rate) => { etat.textContent = texte; etat.classList.toggle('is-rate', !!rate); };
            const prendre = (option) => { if (P.choisir(id, option)) P.essayer(id); dire(info); };
            const bs = a0.options.map((x) => { const b = bouton('ksons__option', X[x] || x, () => prendre(x)); b.setAttribute('data-option', x); boite.appendChild(b); return [x, b]; });
            const mien = bouton('ksons__option ksons__option--mien', '', () => prendre('perso'));
            mien.setAttribute('data-option', 'perso');
            bs.push(['perso', mien]);
            const lab = cree('label', 'ksons__option ksons__option--fichier'), texte = cree('span', '', X.import), f = cree('input', 'ksons__fichier');
            f.type = 'file'; f.accept = 'audio/*'; lab.append(texte, f);
            f.addEventListener('change', async () => {
                const x = f.files && f.files[0];
                if (!x) return;
                try { await P.importer(id, x); dire(info); P.essayer(id); } catch (e) { dire(X['err-' + (e && e.code)] || X['err-lecture'], true); }
                f.value = '';
            });
            const oter = bouton('ksons__option', X.remove, async () => { await P.retirer(id); dire(info); lab.querySelector('input').focus(); });
            boite.append(mien, lab, oter, etat);
            dire(info);
            const maj = () => {
                const a = vus.get(id);
                mien.hidden = oter.hidden = !a.importe;
                mien.textContent = a.importe;
                texte.textContent = a.importe ? X.replace : X.import;
                bs.forEach(([x, b]) => b.setAttribute('aria-pressed', String(x === a.choix && (x !== 'perso' || !!a.importe))));
            };
            maj(); majs.push(maj);
            return boite;
        }
        // un bouton qui ouvre et ferme ce qu'il commande ; le contenu n'est fabrique qu'a la premiere ouverture
        function ouvrir(b, hote, fabrique, exclusif) {
            let contenu = null;
            const mettre = (oui) => {
                if (oui && !contenu) { contenu = fabrique(); hote.after(contenu); }
                if (contenu) contenu.hidden = !oui;
                b.setAttribute('aria-expanded', String(oui));
                if (exclusif) { if (oui) { if (seul.ferme && seul.ferme !== fermer) seul.ferme(); seul.ferme = fermer; } else if (seul.ferme === fermer) seul.ferme = null; }
            };
            const fermer = () => mettre(false);
            b.setAttribute('aria-expanded', 'false');
            b.addEventListener('click', () => mettre(b.getAttribute('aria-expanded') !== 'true'));
        }
        function unSon(id) {
            const bloc = cree('div', 'ksons__son'), r = cree('div', 'ksons__sonligne');
            bloc.setAttribute('data-son', id);
            const b = bouton('ksons__choix', null, () => {}), nom = cree('span', 'ksons__titre', X[id] || id), choix = cree('span', 'ksons__desc');
            b.append(nom, choix, icone('bas'));
            const e = bouton('ksons__ecouter', null, () => P.essayer(id));
            e.setAttribute('aria-label', X.listen + ' : ' + (X[id] || id)); e.appendChild(icone('jouer'));
            const input = cree('input');
            input.type = 'checkbox'; input.setAttribute('aria-label', X[id] || id);
            input.checked = !vus.get(id).coupe;
            input.addEventListener('change', () => { P.couper(id, !input.checked); if (input.checked) P.essayer(id); });
            r.append(b, e, input); bloc.appendChild(r);
            const enr = { input, lire: () => !vus.get(id).coupe, titre: X[id] || id, habille: null };
            lignes.push(enr);
            if (M && M.toggle && typeof M.toggle.enhance === 'function') enr.habille = M.toggle.enhance(input, { label: enr.titre, sound: false });
            const maj = () => { choix.textContent = nomDuChoix(vus.get(id)); };
            maj(); majs.push(maj);
            ouvrir(b, r, () => choisir(id), true);
            return bloc;
        }
        // sous l'interrupteur d'un type : « Regler », ou le nom du son s'il n'y en a qu'un
        function sons(enr, ids) {
            if (!ids.length) return;
            const un = ids.length === 1, b = bouton('ksons__regler', null, () => {}), t = cree('span', '', un ? '' : X.customize);
            b.append(t, icone('bas'));
            if (!un) b.setAttribute('aria-label', X.customize + ' : ' + enr.titre);
            enr.rang.insertBefore(b, enr.input);
            if (un) { const maj = () => { t.textContent = nomDuChoix(vus.get(ids[0])); b.setAttribute('aria-label', enr.titre + ' : ' + t.textContent); }; maj(); majs.push(maj); }
            ouvrir(b, enr.rang, () => {
                if (un) return choisir(ids[0]);
                const l = cree('div', 'ksons__sons');
                ids.forEach((id) => l.appendChild(unSon(id)));
                return l;
            }, un);
        }
        return {
            tete, sons,
            du: (groupe) => P.actions().filter((a) => a.groupe === groupe).map((a) => a.id),
            pied() { types.appendChild(bouton('ksons__option ksons__origine', X.reset, () => { P.origine(); P.essayer('done'); })); },
        };
    }

    S.reglages = reglages;
})();
