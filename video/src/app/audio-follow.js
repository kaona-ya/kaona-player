// « Écouter sur ce PC » : la box (ou un téléphone Android) garde l'image et coupe son son ; ce PC joue la
// même piste audio dans mpv, sur la sortie choisie (casque Bluetooth, carte son et enceintes…), calée
// sur la position que la box diffuse sur le réseau local (AudioShare.kt, http://<box>:47830/sync/<jeton>).
//
// Le calage :
// - l'écart d'horloge : chaque message porte l'heure de la box ; (heure d'arrivée ici − heure de la box)
//   vaut l'écart des horloges plus le temps de trajet. Le plus petit des 60 derniers est le meilleur
//   (le trajet le plus court sur le réseau local, quelques ms) ;
// - la position attendue maintenant = position envoyée + temps écoulé depuis, + le décalage choisi sur la
//   box (« Retard du son ») ;
// - un petit écart se rattrape en lisant le son un poil plus vite ou plus lentement : au plus ±0,5 %, par
//   simple rééchantillonnage (sans l'étirement qui garde la hauteur : ses ±4 % d'avant faisaient
//   « désaccordé », comme un direct Twitch qui rattrape, 7 nov.) ; 0,5 %, c'est 8 centièmes de demi-ton,
//   inaudible. L'écart est lissé, pour ne pas suivre chaque à-coup du réseau ;
// - un grand écart (plus de 0,3 s) se corrige d'un saut.

import { L } from './i18n.js';

const OFFSETS = 60;
const SEEK_MS = 300;
const FINE_MS = 20;
const MAX_STEP = 0.005;

/** La vitesse de lecture pour rattraper `errMs` (positif : ce PC est en retard). */
export function catchUpSpeed(errMs) {
    if (Math.abs(errMs) < FINE_MS) return 1;
    // 100 ms d'écart : 0,2 % plus vite ; plafonné à ±0,5 %. Par pas de 0,05 % (moins de changements).
    const raw = Math.max(-MAX_STEP, Math.min(MAX_STEP, (errMs / 1000) * 0.02));
    return 1 + Math.round(raw / 0.0005) * 0.0005;
}

/** La meilleure estimation de l'écart d'horloge : le plus petit écart vu (le trajet le plus court). */
export function bestOffset(samples) {
    return samples.length ? Math.min(...samples) : 0;
}

/** Où devrait en être le son maintenant (ms), d'après le dernier message de la box. */
export function expectedPositionMs(msg, offset, nowMs) {
    if (!msg || typeof msg.pos !== 'number') return null;
    const sentLocal = msg.t + offset;
    const elapsed = msg.playing ? Math.max(0, nowMs - sentLocal) * (msg.speed || 1) : 0;
    return msg.pos + elapsed - (Number(msg.delay) || 0);
}

export function createAudioFollower({ platform, toast = () => {}, now = () => performance.now() }) {
    let es = null;
    let timer = null;
    let last = null;
    let samples = [];
    let speed = 1;
    let smooth = null; // l'écart lissé (ms)
    let paused = false;
    let seeking = false;
    let title = '';

    async function stop(silent = false) {
        if (es) es.close();
        es = null;
        clearInterval(timer);
        timer = null;
        last = null;
        samples = [];
        await platform.mpvCommand(['stop']).catch(() => {});
        await platform.mpvSetProperty('speed', '1').catch(() => {});
        if (!silent && title) toast(L('Son de « {titre} » rendu à la TV', { titre: title }));
        title = '';
    }

    async function correct() {
        if (!last || seeking) return;
        if (last.stopped) return stop();
        if (!!last.playing === paused) {
            paused = !last.playing;
            await platform.mpvSetProperty('pause', paused ? 'yes' : 'no').catch(() => {});
        }
        const want = expectedPositionMs(last, bestOffset(samples), now());
        if (want == null) return;
        const posText = await platform.mpvGetProperty('time-pos').catch(() => null);
        const have = Number(posText) * 1000;
        if (!Number.isFinite(have)) return;
        const err = want - have;
        smooth = smooth == null ? err : smooth * 0.8 + err * 0.2;
        if (Math.abs(err) > SEEK_MS) {
            smooth = null;
            seeking = true;
            // Le saut prend un peu de temps : on vise un peu plus loin.
            await platform.mpvCommand(['seek', String((want + 150) / 1000), 'absolute+exact']).catch(() => {});
            setTimeout(() => (seeking = false), 600);
            return;
        }
        const next = paused ? 1 : catchUpSpeed(smooth);
        if (Math.abs(next - speed) > 0.001) {
            speed = next;
            await platform.mpvSetProperty('speed', next.toFixed(4)).catch(() => {});
        }
    }

    /**
     * `streamUrl` : le film sur Jellyfin (lu avec les droits de ce PC) ; `syncUrl` : le flux de position
     * de la box ; `aid` : la piste audio (numéro mpv), `startSec` : où commencer.
     */
    async function start({ streamUrl, syncUrl, aid = 'auto', alang = '', startSec = 0, title: t = '' }) {
        await stop(true);
        title = t;
        paused = false;
        speed = 1;
        smooth = null;
        // La langue écoutée sur la box (fr, en…) ; sinon la piste par défaut du fichier.
        const track = /^[a-z]{2,3}$/i.test(alang) ? `alang=${alang}` : `aid=${aid || 'auto'}`;
        const opts = [`start=${Math.max(0, startSec).toFixed(2)}`, 'vid=no', 'sid=no', track, 'audio-pitch-correction=no'];
        await platform.mpvCommand(['loadfile', streamUrl, 'replace', '-1', opts.join(',')]).catch(async () => {
            // mpv d'avant la 0.38 : pas d'index dans loadfile.
            await platform.mpvCommand(['loadfile', streamUrl, 'replace', opts.join(',')]);
        });
        await platform.mpvSetProperty('pause', 'no').catch(() => {});
        es = new EventSource(syncUrl);
        es.onmessage = (e) => {
            try {
                const m = JSON.parse(e.data);
                samples.push(now() - m.t);
                if (samples.length > OFFSETS) samples.shift();
                last = m;
                if (m.stopped) stop();
            } catch {
                /* message illisible */
            }
        };
        es.onerror = () => {
            // La box a coupé (film fini, Wi-Fi) : EventSource réessaie seul ; sans nouvelles 10 s, on arrête.
            const seen = last?.t;
            setTimeout(() => {
                if (es && last?.t === seen) stop();
            }, 10000);
        };
        timer = setInterval(correct, 250);
        toast(t ? L('Le son de « {titre} » joue sur ce PC', { titre: t }) : 'Le son du film joue sur ce PC');
    }

    return {
        start,
        stop,
        get active() {
            return !!es;
        },
    };
}
