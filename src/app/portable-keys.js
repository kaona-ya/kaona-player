// A song's name on the Kaolu Account. A song's id is this device's own
// (`sub:<row of this device>:<the server's id>`): the row is made when the
// source is added, so the same song has another id after the app is installed
// again, and on every other device. What goes to the account names the song
// by its source instead:
//
//   src:<account source>:<the server's id>   a song of a source of the account
//                                            (library.portableRef, as resume.js)
//   uppwind:<the catalogue's id>             a song of the Uppwind catalogue:
//                                            the catalogue is the same for all
//
// A local file has no such name (`local:` + the hash of its path means that
// file on that machine): what is kept about it stays on the device, and
// keyOf answers null.
//
// The same rule read the other way for what the account already holds under
// device ids (likes, listens): each device tells the account what its rows
// are (`rowPrefixes`), and a device id of any of them becomes a name again
// (`keyOfDeviceId`, account-history.js).

const SUB = /^sub:([^:]+):(.+)$/;

/// 'sub:<row>:<song>' with the rows' prefixes -> the song's name; a local id
/// stays itself (it finds its file again on the machine that has it); null
/// for a row nobody described.
export function keyOfDeviceId(id, rows) {
    const s = String(id || '');
    if (s.startsWith('local:')) return s;
    const m = SUB.exec(s);
    if (!m) return null;
    const prefix = rows && rows[m[1]];
    return prefix ? `${prefix}:${m[2]}` : null;
}

export function createPortableKeys(library) {
    const rows = () => library.servers || [];

    /// The song's name on the account; null when it has none (a file, a row that is gone).
    function keyOf(id) {
        const m = SUB.exec(String(id || ''));
        if (!m) return null;
        const row = rows().find((s) => s.id === m[1]);
        if (!row) return library.portableRef(id) || null; // a service's former row (library.js liveRow)
        if (row.kind === 'uppwind') return `uppwind:${m[2]}`;
        return library.portableRef(id) || null;
    }

    /// Back to this device's id; null when its source is not here.
    function idOf(key) {
        const k = String(key || '');
        if (k.startsWith('uppwind:')) {
            const row = rows().find((s) => s.kind === 'uppwind');
            return row ? `sub:${row.id}:${k.slice(8)}` : null;
        }
        if (k.startsWith('src:')) return library.idFromRef(k) || null;
        return null;
    }

    /// What each row of this device is, for the account: `row id -> prefix`
    /// (a random id of this install and the source's id: no address, no secret).
    function rowPrefixes() {
        const out = {};
        for (const s of rows()) {
            if (!s || !s.id) continue;
            const prefix = s.kind === 'uppwind' ? 'uppwind' : (typeof library.accountSourceId === 'function' ? library.accountSourceId(s) : '');
            if (prefix) out[s.id] = prefix;
        }
        return out;
    }

    /// A name or a device id read from the account -> this device's id (null: not here).
    function hereOf(nameOrId, accountRows = {}) {
        const s = String(nameOrId || '');
        if (s.startsWith('local:')) return library.idFromRef(s) || null;
        if (s.startsWith('src:') || s.startsWith('uppwind:')) return idOf(s);
        const m = SUB.exec(s);
        if (!m) return null;
        if (rows().some((r) => r.id === m[1])) return s; // one of this device's rows
        const key = keyOfDeviceId(s, accountRows) || library.portableRef(s);
        return key ? idOf(key) : null;
    }

    return { keyOf, idOf, rowPrefixes, hereOf };
}
