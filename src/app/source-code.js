// Where the source code and the licences of the libraries are (the GPL 3 asks for both; NOTICE gives the same address).

export const SOURCE_URL = 'https://github.com/kaonaya-studio/kaona-player';

// The web version's own copy, written next to its page by scripts/web-notices.mjs.
export const WEB_NOTICES = 'notices/index.html';

// The installed apps carry the texts as files, which a page cannot open: the same list, with the source code.
export function noticesUrl(platform, page = globalThis.location?.href) {
    const built = !((typeof import.meta !== 'undefined' && import.meta.env) || {}).DEV;
    if (platform?.kind === 'web' && page && built) return new URL(WEB_NOTICES, page).href;
    return `${SOURCE_URL}/blob/main/THIRD-PARTY-NOTICES.md`;
}
