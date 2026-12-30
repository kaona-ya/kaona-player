// L'Atelier (Lucas, 24 nov.) : des outils pour ses propres fichiers, sur son ordinateur, ouverts à tout
// utilisateur de Kaolu Player. Rien n'y touche le lecteur réseau ni le compte des autres (cela reste dans
// l'Administration et l'Espace VIP) ; un fichier d'origine n'est jamais modifié.
//   - Infos techniques : MediaInfo (livré avec l'app dans lib/, scripts/setup-tools.mjs ; scan.rs) ;
//   - Assembler un film (mkvmerge, atelier.rs) : sa page est atelier-merge.js (#/atelier/assembler) ;
//   - Préparer en 60 i/s : une autre session, sa place est prévue.
// Ordinateur seulement (le téléphone et la box n'ont pas les outils). app.js donne ce qu'il faut :
// le panneau « Informations du fichier » (openInfo) et le choix d'un fichier (pickFile).

import { h, fmtBytes } from './dom.js';
import { L } from './i18n.js';
import { icon } from './icons.js';

/** Ce que dit l'Atelier du MediaInfo de l'appareil (scan.rs, local_tools_status). */
export function mediaInfoStatusLabel(status) {
    const mi = status && status.mediainfo;
    if (!mi) return L('Pas de MediaInfo sur cet ordinateur : Kaolu lit le fichier lui-même, avec moins de détails.');
    const v = mi.version ? ` ${mi.version}` : '';
    return L(mi.bundled ? '{outil}, livré avec Kaolu Player.' : '{outil}, installé sur cet ordinateur.', { outil: `MediaInfo${v}` });
}

/** La carte du lecteur réseau ne se montre que si kaona-api est prêt (`nas` : true, ou une fonction qui le vérifie). */
function nasCard(card, nas) {
    if (typeof nas !== 'function') return card;
    card.style.display = 'none';
    Promise.resolve(nas()).then((ok) => { if (ok) card.style.display = ''; }, () => {});
    return card;
}

/**
 * Ce que l'appli montre du rôle confirmé par kaona-api : `adminReal` (port admin joint), `vipReal` (/v1/video/vip/moi),
 * `accountAdmin` (l'administration ouverte à cette session par /v1/auth/me, null : pas dit), `preview` (« Aperçu utilisateur standard »).
 */
export function staffView({ adminReal = { ok: false, error: '' }, vipReal = false, accountAdmin = null, preview = false } = {}) {
    return {
        admin: { ...adminReal, ok: !!adminReal.ok && !preview && accountAdmin !== false },
        vip: { ok: !!vipReal && !preview },
    };
}

/** L'Atelier du lecteur réseau : l'administrateur et les VIP seulement ; pour les autres, rien ne le montre. */
export const canUseNasAtelier = (view) => !!(view.admin.ok || view.vip.ok);

/** Ce que dit l'Atelier du mkvmerge de l'appareil (atelier.rs, atelier_status). */
export function mkvmergeStatusLabel(status) {
    const m = status && status.mkvmerge;
    if (!m) return L('mkvmerge introuvable sur cet ordinateur : l’assemblage n’est pas possible.');
    const v = m.version ? ` ${m.version}` : '';
    return L(m.bundled ? '{outil}, livré avec Kaolu Player.' : '{outil}, installé sur cet ordinateur.', { outil: `mkvmerge${v} (MKVToolNix)` });
}

/** Les fichiers vidéo qu'on peut ouvrir ici (le reste, un .srt, un .jpg, n'a rien à y faire). */
export const ATELIER_VIDEO_EXT = ['mkv', 'mp4', 'm4v', 'mov', 'ts', 'm2ts', 'avi', 'webm', 'wmv', 'mpg', 'mpeg', 'vob'];
export function isAtelierVideo(path) {
    const ext = String(path || '').split('.').pop().toLowerCase();
    return ATELIER_VIDEO_EXT.includes(ext);
}

/**
 * La page `#/atelier`.
 * @param {{ platform: any, localVideos: any[], openInfo: (v: any) => void, pickFile: () => Promise<string|null>, toast: (m: string) => void }} ctx
 */
// `embedded` : dans la page « Fichiers locaux » de l'ordinateur (app.js, renderLocalView, Lucas 1er déc. : les fichiers,
// « Ouvrir un fichier… » et l'Atelier réunis) : ses outils seulement, sous un titre de rubrique, sans la liste des
// vidéos que la page montre déjà.
export function atelierPage({ platform, localVideos = [], openInfo, pickFile, toast, go = () => {}, assemble = null, nas = false, embedded = false }) {
    const status = h('p', { class: 'atelier__status' }, 'Recherche de MediaInfo…');
    const mergeStatus = h('p', { class: 'atelier__status' }, '');
    if (typeof platform.atelierStatus === 'function') {
        platform
            .atelierStatus()
            .then((s) => {
                mergeStatus.textContent = mkvmergeStatusLabel(s);
            })
            .catch(() => {
                mergeStatus.textContent = mkvmergeStatusLabel(null);
            });
    }
    if (typeof platform.localToolsStatus === 'function') {
        platform
            .localToolsStatus()
            .then((s) => {
                status.textContent = mediaInfoStatusLabel(s);
            })
            .catch(() => {
                status.textContent = mediaInfoStatusLabel(null);
            });
    } else {
        status.textContent = L('Les outils de l’Atelier ne sont disponibles que dans l’application Kaolu Player, sur ordinateur.');
    }

    const choose = async () => {
        let picked = null;
        try {
            picked = await pickFile();
        } catch (err) {
            toast(err?.message || String(err));
            return;
        }
        if (picked) openInfo({ path: picked });
    };

    const tool = (iconName, title, desc, actions, soon = false) =>
        h(
            'div',
            { class: 'atelier__tool' + (soon ? ' is-soon' : '') },
            h('div', { class: 'atelier__tool-icon' }, icon(iconName, { size: 22 })),
            h('div', { class: 'atelier__tool-main' }, h('h3', { class: 'atelier__tool-title' }, title, soon ? h('span', { class: 'atelier__soon' }, 'Bientôt') : null), h('p', { class: 'atelier__tool-desc' }, desc), actions)
        );

    const files = localVideos.slice(0, 200);
    return h(
        embedded ? 'section' : 'div',
        { class: 'atelier' + (embedded ? ' atelier--embedded section' : '') },
        embedded
            ? h('div', { class: 'section__head' }, h('h2', { class: 'section__title' }, 'Atelier'))
            : h('div', { class: 'page__head' }, h('h1', { class: 'page__title' }, 'Atelier')),
        h(
            'p',
            { class: 'atelier__intro' },
            'Des outils pour vos propres fichiers, sur cet ordinateur. Rien n’est envoyé au serveur, et vos fichiers d’origine ne sont jamais modifiés.'
        ),
        h(
            'div',
            { class: 'atelier__tools' },
            tool(
                'info',
                'Infos techniques',
                embedded
                    ? 'Tout ce que contient un fichier : image (résolution, HDR, Dolby Vision), pistes audio (Atmos, canaux, langue), sous-titres et chapitres.'
                    : 'Tout ce que contient un fichier : image (résolution, HDR, Dolby Vision), pistes audio (Atmos, canaux, langue), sous-titres et chapitres. Choisissez un fichier, ou glissez-le sur cette page.',
                h('div', { class: 'atelier__actions' }, h('button', { class: 'btn btn--primary', type: 'button', onClick: choose }, icon('openFile', { size: 16 }), ' Choisir un fichier…'), status)
            ),
            tool(
                'filmStack',
                'Assembler un film',
                'Prendre l’image d’un fichier et le son ou les sous-titres d’un autre, sans ré-encoder : par exemple la piste Atmos d’une autre version. Un nouveau fichier est écrit, l’original ne bouge pas.',
                h('div', { class: 'atelier__actions' }, h('button', { class: 'btn btn--primary', type: 'button', onClick: () => go('#/atelier/assembler') }, icon('filmStack', { size: 16 }), ` ${L('Assembler…')}`), mergeStatus)
            ),
            // Lot 3 : l'administrateur et les VIP, sur les films du lecteur réseau (kaona-api fait le travail).
            nas
                ? nasCard(
                  tool(
                      'server',
                      'Assembler sur le NAS',
                      'La même chose avec les films du NAS, assemblés par le NAS lui-même : le nouveau film est rangé dans le dossier « Atelier », et Jellyfin le montre partout, la box comprise. Réservé à l’administrateur et aux VIP.',
                      h('div', { class: 'atelier__actions' }, h('button', { class: 'btn btn--primary', type: 'button', onClick: () => go('#/atelier/nas') }, icon('server', { size: 16 }), ' Assembler sur le NAS…'))
                  ),
                  nas
              )
                : null
        ),
        embedded ? null : h('h2', { class: 'atelier__subtitle' }, files.length ? L('Les vidéos de cet ordinateur ({n})', { n: localVideos.length }) : 'Les vidéos de cet ordinateur'),
        embedded
            ? null
            : files.length
            ? h(
                  'div',
                  { class: 'video-list' },
                  files.map((v) =>
                      h(
                          'div',
                          { class: 'video-row', tabindex: '0', role: 'button', title: 'Infos techniques', onClick: () => openInfo(v), onKeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openInfo(v); } } },
                          h('div', { class: 'video-row__icon' }, icon('film', { size: 20 })),
                          h('div', { class: 'video-row__main' }, h('div', { class: 'video-row__title' }, v.title || v.path, v.year ? ` (${v.year})` : ''), h('div', { class: 'video-row__sub' }, v.path)),
                          h('div', { class: 'atelier__size' }, v.size ? fmtBytes(v.size) : ''),
                          assemble
                              ? h('button', { class: 'btn btn--ghost', type: 'button', title: 'Assembler un film à partir de ce fichier', onClick: (e) => { e.stopPropagation(); assemble(v.path); } }, icon('filmStack', { size: 16 }))
                              : null,
                          h('span', { class: 'btn btn--ghost atelier__row-btn', 'aria-hidden': 'true' }, icon('info', { size: 16 }))
                      )
                  )
              )
            : h('p', { class: 'atelier__dim' }, 'Aucun dossier vidéo de cet ordinateur dans Kaolu. Ajoutez-en un dans Réglages › Sources, ou choisissez un fichier ci-dessus.')
    );
}
