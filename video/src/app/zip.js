// Lecture d'un .zip sur l'appareil (l'export de Letterboxd) : son répertoire central, puis les
// fichiers voulus seulement, décompressés par le moteur web (DecompressionStream « deflate-raw »).
// Rien d'autre du .zip n'est lu ; pas de .zip chiffré ni de Zip64 (inutiles pour un export).

const END = 0x06054b50; // fin du répertoire central
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_FILE = 16 * 1024 * 1024; // un fichier décompressé, au plus

const bytesOf = (buf) => (buf instanceof Uint8Array ? buf : new Uint8Array(buf));
const viewOf = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const unreadable = () => new Error('fichier .zip illisible');

// Les entrées du .zip : nom, méthode (0 stocké, 8 deflate), tailles, position de l'en-tête local.
export function zipEntries(buf) {
    const b = bytesOf(buf);
    const v = viewOf(b);
    // La fin du répertoire central : 22 octets, suivis d'un commentaire d'au plus 64 Ko.
    let end = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
        if (v.getUint32(i, true) === END) {
            end = i;
            break;
        }
    }
    if (end < 0) throw unreadable();
    const count = v.getUint16(end + 10, true);
    let at = v.getUint32(end + 16, true);
    const utf8 = new TextDecoder();
    const entries = [];
    for (let n = 0; n < count; n++) {
        if (at + 46 > b.length || v.getUint32(at, true) !== CENTRAL) throw unreadable();
        const nameLen = v.getUint16(at + 28, true);
        entries.push({
            name: utf8.decode(b.subarray(at + 46, at + 46 + nameLen)),
            encrypted: !!(v.getUint16(at + 8, true) & 1),
            method: v.getUint16(at + 10, true),
            size: v.getUint32(at + 20, true),
            rawSize: v.getUint32(at + 24, true),
            offset: v.getUint32(at + 42, true),
        });
        at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    }
    return entries;
}

// Le contenu d'une entrée, en octets.
export async function zipRead(buf, entry) {
    const b = bytesOf(buf);
    const v = viewOf(b);
    if (entry.encrypted) throw new Error(`${entry.name} est chiffré`);
    if (entry.rawSize > MAX_FILE) throw new Error(`${entry.name} est trop gros`);
    if (entry.offset + 30 > b.length || v.getUint32(entry.offset, true) !== LOCAL) throw unreadable();
    const start = entry.offset + 30 + v.getUint16(entry.offset + 26, true) + v.getUint16(entry.offset + 28, true);
    const data = b.subarray(start, start + entry.size);
    if (entry.method === 0) return data;
    if (entry.method !== 8) throw new Error(`${entry.name} : compression non prise en charge`);
    // Lu morceau par morceau et compté : la taille annoncée n'est pas crue sur parole.
    const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const out = new Uint8Array(entry.rawSize);
    let n = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (n + value.byteLength > out.length) throw new Error(`${entry.name} est plus gros qu’annoncé`);
            out.set(value, n);
            n += value.byteLength;
        }
    } catch (e) {
        reader.cancel().catch(() => {});
        throw e;
    }
    return out.subarray(0, n);
}

// Le texte des fichiers nommés, les autres ne sont pas lus : { nom: texte }.
export async function zipTexts(buf, names) {
    const utf8 = new TextDecoder();
    const out = {};
    for (const e of zipEntries(buf)) if (names.includes(e.name)) out[e.name] = utf8.decode(await zipRead(buf, e));
    return out;
}
