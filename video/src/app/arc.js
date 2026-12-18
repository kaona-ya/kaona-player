// Une barre de son branchée derrière une télé ou un projecteur par sa prise HDMI ARC (par exemple un
// projecteur 1080p et une barre de son Atmos). L'ARC ne transporte que le Dolby Digital et le
// Dolby Digital Plus, Atmos compris (DD+ JOC), et du stéréo décodé ; jamais le TrueHD, ni le DTS-HD, ni du
// multicanal décodé (il arrive en stéréo). Le Dolby Atmos ne tient pas à la 4K : un projecteur 1080p le passe
// très bien, à condition que le son arrive en Dolby Digital Plus.
//
// Réglage « Barre de son par le projecteur (ARC) » :
//   1. parmi les pistes de la langue retenue, celle en Dolby Digital Plus (Atmos d'abord), puis en Dolby
//      Digital, plutôt que le TrueHD ou le DTS (pickArcAudio) ;
//   2. une piste que l'ARC ne prend pas (TrueHD, DTS, multicanal décodé) : Jellyfin convertit le son en
//      E-AC-3 5.1 et garde l'image telle quelle (needsArcConversion, puis l'adresse HLS du lecteur réseau) ;
//   3. sur le PC, mpv envoie le Dolby Digital et le Dolby Digital Plus tels quels (arcAudioOutput).

import { sameLang as sameLangOf } from './profile.js';

// Les sons que l'ARC transporte tels quels.
export const ARC_PASSTHROUGH = ['ac3', 'eac3'];
// Ce que le flux du lecteur réseau garde tel quel en mode ARC ; tout autre son y est converti en E-AC-3 (le premier).
export const ARC_AUDIO_CODECS = 'eac3,ac3';
// Les images que le lecteur réseau copie telles quelles dans un flux HLS (VideoCodec=hevc,h264) ; une autre serait réencodée.
const COPYABLE_VIDEO = /^(hevc|h265|h264|avc|avc1)$/i;

const codecOf = (t) => String(t?.codec || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const isDolby = (t) => ['ac3', 'eac3'].includes(codecOf(t));
const isDdPlus = (t) => codecOf(t) === 'eac3';
const channelsOf = (t) => Number(t?.channels) || 2;
// Les langues comme le profil les compare (fre = fra = fr, ger = deu…), une piste sans langue avec une autre sans langue.
const sameLang = (a, b) => (!a || a === 'und') && (!b || b === 'und') ? true : sameLangOf(a, b);

// Une piste passe-t-elle par l'ARC sans rien perdre ? Le Dolby tel quel, et le stéréo décodé.
export function arcFriendly(track) {
    if (!track) return true;
    if (isDolby(track)) return true;
    return channelsOf(track) <= 2;
}

// La piste à lire, dans la langue de celle choisie : Dolby Digital Plus Atmos, puis Dolby Digital Plus, puis
// Dolby Digital (les plus riches d'abord), sinon celle choisie. `chosen` est la piste retenue par le profil
// ou le fichier ; un choix fait à la main ne passe pas ici.
export function pickArcAudio(audioTracks = [], chosen = null) {
    const tracks = Array.isArray(audioTracks) ? audioTracks : [];
    if (!chosen || isDdPlus(chosen)) return chosen;
    // Pas un commentaire, ni une piste plus pauvre que ce que donnerait la conversion (5.1) : mieux vaut
    // convertir un TrueHD 7.1 en E-AC-3 5.1 que lire un Dolby Digital stéréo.
    const enough = Math.min(6, channelsOf(chosen));
    const same = tracks.filter(
        (t) => t !== chosen && sameLang(t.lang, chosen.lang) && isDolby(t) && channelsOf(t) >= enough && !/comment/i.test(t.title || '')
    );
    const rank = (t) => (isDdPlus(t) ? 4 : 0) + (t.isAtmos ? 2 : 0) + Math.min(channelsOf(t), 8) / 10;
    const best = same.sort((a, b) => rank(b) - rank(a))[0];
    if (!best) return chosen;
    // Déjà en Dolby Digital : on ne change que pour du Dolby Digital Plus.
    if (isDolby(chosen) && !isDdPlus(best)) return chosen;
    return best;
}

// La piste ne passe pas par l'ARC : Jellyfin doit convertir le son (E-AC-3 5.1, image intacte).
export function needsArcConversion(track) {
    return !!track && !arcFriendly(track);
}

// Ce que mpv reçoit sur le PC en mode ARC : la sortie réservée, le Dolby tel quel, le reste décodé.
// Le mode nuit décode tout, comme ailleurs.
export function arcAudioOutput({ night = false } = {}) {
    return { audioExclusive: true, audioSpdif: night ? '' : ARC_PASSTHROUGH.join(',') };
}

// Le plan d'une lecture en mode ARC, à partir de la piste et du sous-titre voulus, numérotés comme dans le
// fichier (aid, sid : numéros de mpv, 'auto', 'no' ou ext:<n>) :
//   { convert: false, aid, sid } : le fichier tel quel ;
//   { convert: true, audioStreamIndex, subtitleStreamIndex, aid: 'auto', sid, source: { aid, sid } } : le son
//     converti par le lecteur réseau (HLS), `source` gardant la piste et le sous-titre du fichier pour revenir en arrière ;
//   { convert: false, reason: 'image-subs', … } : il faudrait convertir, mais un sous-titre en image (PGS,
//     VobSub) ne suivrait pas : on garde les sous-titres, le son est décodé ici (stéréo par l'ARC).
export function arcPlan({ audioTracks = [], subtitleTracks = [], aid = 'auto', sid = 'no', videoCodec = '' } = {}) {
    const tracks = Array.isArray(audioTracks) ? audioTracks : [];
    const track =
        tracks.find((a) => String(a.mpvAid) === String(aid)) ||
        (aid === 'auto' || aid == null ? tracks.find((a) => a.isDefault) || tracks[0] : null) ||
        null;
    const keep = { convert: false, aid: String(aid ?? 'auto'), sid: String(sid ?? 'no') };
    if (!track || !needsArcConversion(track)) return keep;
    // Une image que le lecteur réseau ne copie pas (VC-1, AV1, MPEG-2…) serait réencodée : on n'y touche pas.
    if (videoCodec && !COPYABLE_VIDEO.test(String(videoCodec))) return { ...keep, reason: 'video' };
    const sub = hlsSubtitlePick(subtitleTracks, sid);
    const wanted = String(sid ?? 'no');
    if (sub.sid === 'no' && wanted !== 'no' && wanted !== 'auto' && !wanted.startsWith('ext:')) return { ...keep, reason: 'image-subs' };
    return {
        convert: true,
        audioStreamIndex: track.index,
        subtitleStreamIndex: sub.subtitleStreamIndex,
        aid: 'auto',
        sid: wanted.startsWith('ext:') ? wanted : sub.sid,
        source: { aid: track.mpvAid != null ? String(track.mpvAid) : String(aid ?? 'auto'), sid: wanted },
    };
}

// Les sous-titres image (PGS, VobSub…) ne suivent pas une lecture HLS du lecteur réseau ; un sous-titre texte intégré y
// devient une piste du flux, numérotée par son rang parmi les sous-titres texte de la source. Rend le
// sous-titre à joindre (son index Jellyfin) et le numéro à donner au lecteur.
const IMAGE_SUBS = /^(PGS|PGSSUB|DVDSUB|DVBSUB|DVB_SUBTITLE|VOBSUB|XSUB)$/i;
export function hlsSubtitlePick(subtitleTracks = [], sid = 'no') {
    const subs = Array.isArray(subtitleTracks) ? subtitleTracks : [];
    if (!sid || sid === 'no' || sid === 'auto' || String(sid).startsWith('ext:')) return { subtitleStreamIndex: null, sid: String(sid || 'no') };
    const chosen = subs.find((t) => !t.isExternal && String(t.mpvSid) === String(sid));
    if (!chosen) return { subtitleStreamIndex: null, sid: String(sid) };
    // Toutes les pistes texte de la source, externes comprises, comme Jellyfin les met dans le manifeste.
    const texts = subs.filter((t) => !IMAGE_SUBS.test(t.codec || '')).sort((a, b) => a.index - b.index);
    const rank = texts.indexOf(chosen) + 1;
    return rank > 0 ? { subtitleStreamIndex: chosen.index, sid: String(rank) } : { subtitleStreamIndex: null, sid: 'no' };
}

// L'inverse : le sous-titre choisi dans une lecture HLS du lecteur réseau (son rang parmi les sous-titres texte), tel que
// le fichier le numérote (numéro de mpv), pour le retrouver quand le son repasse tel quel.
export function sourceSidFromHls(subtitleTracks = [], hlsSid = 'no') {
    const sid = String(hlsSid ?? 'no');
    if (sid === 'no' || sid === 'auto' || sid.startsWith('ext:')) return sid;
    const subs = Array.isArray(subtitleTracks) ? subtitleTracks : [];
    const texts = subs.filter((t) => !IMAGE_SUBS.test(t.codec || '')).sort((a, b) => a.index - b.index);
    const t = texts[Number(sid) - 1];
    if (!t) return 'no';
    // Un sous-titre externe du flux : sa place dans la liste (ext:<n>), comme le fait pickTracksForProfile.
    if (t.isExternal) return t.externalUrl ? `ext:${subs.indexOf(t)}` : 'no';
    return t.mpvSid != null ? String(t.mpvSid) : 'no';
}

// L'identifiant de lecture (PlaySessionId) d'une adresse HLS du lecteur réseau, pour arrêter sa conversion ensuite.
export function playSessionOf(url) {
    const m = /[?&]PlaySessionId=([^&]+)/.exec(String(url || ''));
    return m ? decodeURIComponent(m[1]) : '';
}

// La piste qui joue quand le lecteur réseau convertit le son (arc.js) : celle du fichier, devenue un Dolby Digital Plus 5.1
// sans Atmos, pour les badges du lecteur.
export function arcAudioMeta(audioTracks = [], source = null) {
    const tracks = Array.isArray(audioTracks) ? audioTracks : [];
    const t = (source && tracks.find((a) => String(a.mpvAid) === String(source.aid))) || tracks.find((a) => a.isDefault) || tracks[0] || {};
    return { ...t, codec: 'EAC3', channels: Math.min(6, Number(t.channels) || 6), isAtmos: false, badge: 'Dolby Digital Plus (converti)' };
}
