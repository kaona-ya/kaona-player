// « Creuser » / « Dig » (Lucas, 30 nov. 2026, a-lire/etude-digdeeper-sons-proches.md, option C): a song's menu
// opens DigDeeper (digdeeper.fm), which finds the tracks that sound alike by their audio, in the browser.
// Nothing is asked of DigDeeper from Kaona (no request, no scraping): only its page is opened, by the address its
// own search uses, `/similar?q=…`. The query is the song's own page when it has one DigDeeper reads (a SoundCloud,
// Bandcamp or YouTube link: the very song, analysed), else « artist title ».

import { openExternal } from './attribution.js';

export const DIGDEEPER = 'https://digdeeper.fm';
const PAGE_HOSTS = /^https:\/\/(?:[\w-]+\.)?(?:soundcloud\.com|bandcamp\.com|youtube\.com|youtu\.be)\//i;

/** DigDeeper's search for a song: its SoundCloud / Bandcamp / YouTube page, else its artist and title; null without either. */
export function digDeeperUrl(track) {
    if (!track) return null;
    const page = [track.permalink, track.pageUrl].find((u) => typeof u === 'string' && PAGE_HOSTS.test(u));
    const artist = String(track.artist || '').split(/\s*(?:,|&|\bfeat\.?|\bft\.?)\s*/i)[0].trim();
    // « (Remastered 2011) » would only blur the search; a remix or an edit is another song and stays.
    const title = String(track.title || '').replace(/\s*[([][^)\]]*remaster[^)\]]*[)\]]/gi, '').trim();
    const q = page || [artist, title].filter(Boolean).join(' ');
    if (!q || (!page && !title)) return null;
    return `${DIGDEEPER}/similar?q=${encodeURIComponent(q)}`;
}

/** Opens DigDeeper on that song, in the system browser (Tauri) or a new tab. */
export function openDig(track, platform = null) {
    const url = digDeeperUrl(track);
    if (url) openExternal(platform, url);
    return url;
}
