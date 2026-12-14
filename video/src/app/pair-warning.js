// Ce que montre l'appareil qui valide un code d'appairage (kaona-api POST /v1/auth/device-code/lookup),
// contre l'hameçonnage par code : quelqu'un lance un appairage sur sa machine, la nomme « Kaona Player —
// Salon » et fait taper son code à la victime. kaona-api dit deux choses du code :
//   - `sameNetwork` : false quand le code a été demandé depuis une autre adresse que celle qui valide,
//     null sinon. Jamais true (un relais met deux inconnus derrière une même adresse) : seul `false`
//     met en garde.
//   - `requestedAt` : le moment de la demande, en millisecondes.
// Un kaona-api sans ces champs (avant kaonaya-studio/kaona-api#2) donne { otherNetwork: false,
// ageMs: null } : rien ne change à l'écran. Même fonction côté Musique : src/app/pair-warning.js.

export function pairCodeNotice(info, now = Date.now()) {
    const otherNetwork = !!info && info.sameNetwork === false;
    const at = info && typeof info.requestedAt === 'number' ? info.requestedAt : NaN;
    const ageMs = Number.isFinite(at) && at > 0 ? Math.max(0, now - at) : null;
    return { otherNetwork, ageMs };
}

/** Les minutes entières depuis la demande, pour « il y a {n} min » ; 0 sous la minute. */
export const ageMinutes = (ageMs) => Math.floor(ageMs / 60000);
