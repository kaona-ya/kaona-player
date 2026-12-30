// « Mes télés » dans la Télécommande (8 déc. 2026) : les télés du profil, rangées sur son compte Kaolu Account
// (/v1/me/tv, tv-profiles-core.js). Tous les profils, pas seulement l'administrateur ; la télé du salon pilotée
// par le lecteur réseau (tv-salon.js) reste à part. Rien n'est écrit sans un bouton : ajouter, enregistrer, supprimer
// (confirmé). Les réglages de l'appareil (`tv:*`) ne sont jamais écrits : `deviceTv()` (app.js) donne
// seulement l'adresse et l'entrée de sa télé, pour préremplir « Ajouter la télé de cet appareil ».
// Son CSS est dans theme.css (.tvs pour la carte, .tvp-* pour le reste).

import { L } from './i18n.js';
import { h } from './dom.js';
import { createTvProfiles, deviceTvDraft, deviceTvListed, KIND_LABELS, TV_KINDS } from './tv-profiles-core.js';

const FIELDS = [
    ['name', 'Nom', 'Salon, Box du chalet…'],
    ['brand', 'Marque', 'LG, Xiaomi…'],
    ['model', 'Modèle', 'OLED C3, Mi Box S…'],
    ['place', 'Lieu', 'Salon, chambre…'],
    ['ip', 'Adresse sur le réseau local', '192.0.2.10'],
    ['mac', 'Adresse MAC', '64:e4:a5:…'],
    ['boxInput', 'Entrée de la box', 'HDMI_2'],
];

/**
 * La section « Mes télés » : null sans Kaolu Account ou avec un client sans ces appels.
 * `deviceTv()` : { ip, boxInput } de la télé que connaît cet appareil (lecture seule), ou rien.
 */
export function tvProfilesSection({ getKaona, toast = () => {}, haptic = () => {}, deviceTv = async () => null }) {
    const kaona = getKaona();
    if (!kaona || typeof kaona.myTvs !== 'function' || (kaona.isSignedIn && !kaona.isSignedIn())) return null;
    const store = createTvProfiles({ kaona });
    const count = h('span', { class: 'tvs__status' });
    const body = h('div', { class: 'tvs__body' });
    const section = h('section', { class: 'tvs tvp' }, h('div', { class: 'tvs__head' }, h('h2', { class: 'tvs__title' }, 'Mes télés'), count), body);
    let busy = false;
    let editing = null; // { tv | null, form values } : un formulaire ouvert n'est pas redessiné par une relecture

    const run = async (fn) => {
        if (busy) return null;
        busy = true;
        section.classList.add('is-busy');
        try {
            return await fn();
        } catch (e) {
            toast('Télés : ' + String((e && e.message) || e));
            return null;
        } finally {
            busy = false;
            section.classList.remove('is-busy');
        }
    };

    function form(tv, values, note = '') {
        const inputs = {};
        const field = ([key, label, placeholder]) => {
            const input = h('input', { type: 'text', placeholder, autocapitalize: 'off', spellcheck: 'false' });
            input.value = values[key] || '';
            inputs[key] = input;
            return h('label', { class: 'tvs__field' }, h('span', null, label), input);
        };
        const kind = h('select', { class: 'tvp__select' }, ...TV_KINDS.map((k) => h('option', { value: k }, KIND_LABELS[k] || k)));
        kind.value = TV_KINDS.includes(values.kind) ? values.kind : 'autre';
        inputs.kind = kind;
        const notes = h('textarea', { rows: '2', placeholder: 'Ce qu’il faut savoir pour la piloter' });
        notes.value = values.notes || '';
        inputs.notes = notes;
        const read = () => Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value]));
        const cancel = h('button', { type: 'button', class: 'tvp__link' }, 'Annuler');
        cancel.addEventListener('click', () => { editing = null; paint(); });
        const el = h(
            'form',
            { class: 'tvs__form' },
            note ? h('p', { class: 'tvs__hint tvp__note' }, note) : null,
            field(FIELDS[0]),
            h('label', { class: 'tvs__field' }, h('span', null, 'Type'), kind),
            ...FIELDS.slice(1).map(field),
            h('label', { class: 'tvs__field' }, h('span', null, 'Notes'), notes),
            h('div', { class: 'tvp__actions' }, h('button', { type: 'submit', class: 'btn' }, tv ? 'Enregistrer' : 'Ajouter'), cancel)
        );
        el.addEventListener('submit', async (e) => {
            e.preventDefault();
            const values = read();
            editing = { tv, values };
            haptic('light');
            const r = await run(() => (tv ? store.save(tv, values) : store.add(values)));
            if (!r || r.switched) return;
            if (r.limit) { toast(r.message); return; }
            if (r.uncertain) {
                // La liste relue montre si elle a été créée : rien n'est renvoyé tout seul.
                editing = null;
                toast('Pas de réponse du serveur : vérifiez la liste avant de l’ajouter à nouveau.');
                paint();
                return;
            }
            if (r.gone) {
                editing = null;
                toast('Cette télé a été supprimée depuis un autre appareil.');
                paint();
                return;
            }
            if (r.conflict) {
                // La version du compte devient la base ; ce qui a été tapé reste dans le formulaire.
                editing = { tv: r.server, values, note: r.fields.length
                    ? 'Cette télé a été changée depuis un autre appareil. Vos changements sont gardés ci-dessous ; enregistrez pour les appliquer à sa nouvelle version.'
                    : 'Cette télé a été changée depuis un autre appareil, de la même façon.' };
                paint();
                return;
            }
            editing = null;
            if (!r.unchanged) toast(tv ? 'Télé enregistrée' : 'Télé ajoutée');
            paint();
        });
        return el;
    }

    function card(tv) {
        const sub = [KIND_LABELS[tv.kind] || '', [tv.brand, tv.model].filter(Boolean).join(' '), tv.place].filter(Boolean).join(' · ');
        const edit = h('button', { type: 'button', class: 'tvs-chip' }, 'Modifier');
        edit.addEventListener('click', () => { editing = { tv, values: { ...tv } }; paint(); });
        const del = h('button', { type: 'button', class: 'tvs-chip tvp__del' }, 'Supprimer');
        let armed = 0;
        del.addEventListener('click', async () => {
            // Deux touchers : « Supprimer », puis « Confirmer » dans les 4 s.
            if (!armed) {
                del.textContent = L('Confirmer la suppression');
                armed = setTimeout(() => { armed = 0; del.textContent = L('Supprimer'); }, 4000);
                return;
            }
            clearTimeout(armed);
            armed = 0;
            haptic('medium');
            if (await run(() => store.remove(tv))) { toast('Télé supprimée'); paint(); }
        });
        return h(
            'div',
            { class: 'tvp__tv' },
            h('div', { class: 'tvp__main' }, h('strong', null, tv.name), sub ? h('span', { class: 'tvp__sub' }, sub) : null, tv.ip ? h('span', { class: 'tvp__sub' }, tv.ip + (tv.boxInput ? ' · ' + tv.boxInput.replace('_', ' ') : '')) : null, tv.notes ? h('span', { class: 'tvp__notes' }, tv.notes) : null),
            h('div', { class: 'tvp__buttons' }, edit, del)
        );
    }

    let device = null;
    function paint() {
        const st = store.state();
        section.hidden = !!st.unsupported;
        count.textContent = st.user ? `${st.tvs.length}/${st.max}` : '';
        if (editing) {
            body.replaceChildren(form(editing.tv, editing.values, editing.note || ''));
            return;
        }
        const list = st.tvs.map(card);
        const add = h('button', { type: 'button', class: 'tvs-btn tvs-btn--wide' }, 'Ajouter une télé');
        add.disabled = st.tvs.length >= st.max;
        add.addEventListener('click', () => { editing = { tv: null, values: { kind: 'autre' } }; paint(); });
        const draft = deviceTvDraft(device || {});
        const mine = draft && !deviceTvListed(st.tvs, draft) && st.tvs.length < st.max ? h('button', { type: 'button', class: 'tvp__link' }, 'Ajouter la télé de cet appareil') : null;
        if (mine) mine.addEventListener('click', () => { editing = { tv: null, values: draft, note: 'Préremplie avec la télé réglée sur cet appareil. Rien n’est envoyé avant « Ajouter ».' }; paint(); });
        body.replaceChildren(
            st.error && !st.tvs.length ? h('p', { class: 'tvs__hint' }, 'Liste indisponible pour le moment.') : '', // replaceChildren écrirait « null »
            !st.tvs.length && !st.error ? h('p', { class: 'tvs__hint' }, 'Les télés de votre profil, gardées sur votre Compte Kaolu : chaque profil a les siennes.') : '',
            ...list,
            add,
            mine || ''
        );
    }

    Promise.resolve()
        .then(() => deviceTv())
        .then((d) => { device = d || null; }, () => { device = null; })
        .then(() => run(() => store.load()))
        .then(() => paint());
    return section;
}
