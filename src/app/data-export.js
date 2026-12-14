// A file the user takes out of Kaona: « Exporter mes données » (Réglages ›
// Données) and a playlist's file (playlist-io.js). On a computer the app's
// own save dialog (platform.saveTextFile); on the phones there is none, the
// file goes to the system's share sheet (« Enregistrer dans Fichiers »,
// AirDrop, Mail…) through the native engine's `share-file` command
// (KaonaAudio.swift KaonaShare.presentFile, KaonaAudio.kt).
//
// Nothing here imports the rest of the app: library.js uses exportableServer.

/// The phones hand a file to their share sheet (KaonaAudio.kt and
/// KaonaAudio.swift "share-file"): no save dialog there.
export const canShareFile = (platform) => !!platform && !!platform.mobile && typeof platform.audioCommand === 'function' && (platform.os === 'android' || (platform.os === 'ios' && !!platform.nativeAudio));

// What an exported server may say of itself. A list of what goes, not of what
// stays: a column added later (a key, a token) is left out until named here.
const SERVER_FIELDS = ['id', 'kind', 'name', 'url', 'username', 'addedAt', 'lastOkAt'];

/// An address without the `user:password@` some type in front of the host.
export function withoutUserinfo(url) {
    const raw = String(url || '');
    if (!/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i.test(raw)) return raw;
    try {
        const u = new URL(raw);
        u.username = '';
        u.password = '';
        return u.href;
    } catch {
        return raw.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, '$1');
    }
}

/// A row of `servers` as the export writes it: its address, name, kind and
/// user; never its token, its salt (a Jellyfin's access token and user id
/// are kept there), nor a password typed in the address.
export function exportableServer(row) {
    const out = {};
    for (const k of SERVER_FIELDS) if (row && row[k] !== undefined) out[k] = row[k];
    if (typeof out.url === 'string') out.url = withoutUserinfo(out.url);
    return out;
}

export const exportFileName = (date = new Date()) => `kaona-export-${date.toISOString().slice(0, 10)}.json`;

/// « Exporter mes données »: library.exportData() as a JSON file. On a phone
/// it is handed to the share sheet ({ shared: true }, the sheet says the
/// rest); elsewhere saved where the user chooses ({ where }: the path, or
/// null when the dialog was cancelled).
export async function exportMyData({ library, platform, date = new Date() }) {
    const data = await library.exportData();
    const name = exportFileName(date);
    const text = JSON.stringify(data, null, 2);
    if (canShareFile(platform)) {
        platform.audioCommand('share-file', { name, text, mime: 'application/json', title: name });
        return { shared: true, name, where: null };
    }
    const where = await platform.saveTextFile(name, text);
    return { shared: false, name, where: where || null };
}
