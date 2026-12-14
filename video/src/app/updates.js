// Les mises à jour de l'appli de bureau, hors magasin, comme dans Kaona Music (src/app/updates.js) :
// une recherche discrète au lancement (au plus une fois par jour), puis chaque heure tant que l'appli
// reste ouverte, un bandeau quand une version attend, et la même recherche dans Réglages. Le travail
// est fait en Rust (src-tauri/src/update.rs) ; ici, seulement ce que voit l'utilisateur.

import { h } from './dom.js';

const DAY = 86400000;
const HOUR = 3600000;
const LAST_CHECK = 'video:updateCheckedAt';

export function createUpdates({
    platform,
    db,
    toast,
    onChange = () => {},
    every = (fn, ms) => setInterval(fn, ms),
    later = (fn, ms) => setTimeout(fn, ms),
    // Réglages, « Mettre à jour automatiquement » : la version trouvée s'installe seule, quand rien ne
    // joue (Android demande quand même le dernier « Installer » à l'écran, c'est le système).
    isAuto = () => false,
    isBusy = () => false,
}) {
    let available = null; // { version, current, notes }
    let installing = false;
    let banner = null;

    function showBanner() {
        if (!available || banner) return;
        banner = h(
            'div',
            { class: 'update-banner', role: 'status' },
            h('span', null, `Kaona Player ${available.version} est disponible.`),
            h('button', { class: 'btn btn--primary', type: 'button', onClick: () => install() }, platform.android ? 'Installer' : 'Installer et relancer'),
            h('button', { class: 'btn', type: 'button', onClick: () => hideBanner() }, 'Plus tard')
        );
        document.body.append(banner);
    }
    function hideBanner() {
        if (!banner) return;
        banner.remove();
        banner = null;
    }

    // `quiet` : rien à dire quand il n'y a rien de neuf ou que le serveur ne répond pas.
    async function check({ quiet = false } = {}) {
        if (!platform.canUpdate) return null;
        try {
            available = await platform.checkUpdate();
            await db.settings.set(LAST_CHECK, Date.now());
            if (available && isAuto() && !isBusy()) {
                later(() => install(), 1500);
            } else if (available) showBanner();
            else if (!quiet) toast('Kaona Player est à jour');
            return available;
        } catch (e) {
            if (!quiet) toast(`Vérification impossible : ${e.message || e}`);
            return null;
        } finally {
            onChange();
        }
    }

    async function install() {
        if (installing) return;
        installing = true;
        hideBanner();
        onChange();
        toast('Téléchargement de la mise à jour…');
        let off = null;
        try {
            off = await platform.onUpdateProgress(({ received, total }) => {
                if (total) toast(`Mise à jour : ${Math.round((received / total) * 100)} %`);
            });
            // L'appli se ferme, l'installeur montre sa barre puis la relance.
            await platform.installUpdate();
            // Android : l'installeur du système s'ouvre, c'est lui qui demande la dernière confirmation.
            if (platform.android) toast('Confirme l’installation dans la fenêtre d’Android : tes réglages sont gardés');
        } catch (e) {
            toast(`Mise à jour impossible : ${e.message || e}`);
        } finally {
            installing = false;
            if (off) off();
            onChange();
        }
    }

    // Une recherche discrète si la dernière date d'un jour.
    async function due() {
        if (installing) return false;
        // Une version qui attend, en automatique : installée dès que rien ne joue plus.
        if (available) {
            if (isAuto() && !isBusy()) install();
            return false;
        }
        const last = await db.settings.get(LAST_CHECK, 0);
        // En automatique : toutes les 6 h (une mise à jour publiée le soir arrive dans la nuit).
        if (Date.now() - last < (isAuto() ? 6 * HOUR : DAY)) return false;
        await check({ quiet: true });
        return true;
    }

    // Peu après le lancement, puis chaque heure : l'appli peut rester ouverte des jours, et l'heure
    // rattrape aussi la sortie de veille de l'ordinateur.
    function startup() {
        if (!platform.canUpdate) return;
        every(() => due().catch(() => {}), HOUR);
        later(() => due().catch(() => {}), 8000);
    }

    return {
        check,
        install,
        due,
        startup,
        get available() {
            return available;
        },
        get installing() {
            return installing;
        },
    };
}
