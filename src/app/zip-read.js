// Lire un .zip sans bibliothèque : l'export Spotify (« my_spotify_data.zip ») et
// celui de ListenBrainz arrivent zippés. Le répertoire central donne les
// fichiers ; un fichier « stocké » se lit tel quel, un fichier « deflate » passe
// par DecompressionStream('deflate-raw') (WebView2, WKWebView, Node 22). Pas de
// ZIP64 ni de chiffrement : un tel fichier est dit illisible, pas deviné.
//
// Bombe de décompression : la sortie est lue morceau par
// morceau et comptée. Un fichier ne donne jamais plus que sa taille annoncée, ni
// plus de `maxFileBytes` ; tous ensemble ne dépassent pas `budget.left` (un
// compteur partagé, que l'appelant peut donner à plusieurs zips) ; le répertoire
// ne compte pas plus de `maxEntries` fichiers. Au-delà : ZipLimitError, rien de
// plus n'est décompressé.
//
//   zipEntries(bytes, { maxEntries, maxFileBytes, budget }) → [{ name, size, read() → Promise<Uint8Array> }]

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MB = 1024 * 1024;

export const ZIP_LIMITS = { maxEntries: 2000, maxFileBytes: 128 * MB, maxTotalBytes: 512 * MB };

/// Un plafond dépassé. `limit` : 'entries' (trop de fichiers), 'file' (un fichier trop gros, ou plus
/// gros qu'annoncé), 'total' (tous ensemble trop gros, une fois décompressés).
export class ZipLimitError extends Error {
    constructor(message, limit) {
        super(message);
        this.name = 'ZipLimitError';
        this.limit = limit;
    }
}

export const isZip = (bytes) => bytes && bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;

/// Décompresse en s'arrêtant dès que la sortie dépasse `limit` octets.
async function inflate(data, limit, name) {
    const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const chunks = [];
    let n = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            n += value.byteLength;
            if (n > limit) throw new ZipLimitError(`${name} : plus gros qu'annoncé`, 'file');
            chunks.push(value);
        }
    } catch (e) {
        reader.cancel().catch(() => {});
        throw e;
    }
    if (chunks.length === 1) return chunks[0];
    const out = new Uint8Array(n);
    let p = 0;
    for (const c of chunks) { out.set(c, p); p += c.byteLength; }
    return out;
}

export function zipEntries(bytes, { maxEntries = ZIP_LIMITS.maxEntries, maxFileBytes = ZIP_LIMITS.maxFileBytes, budget = { left: ZIP_LIMITS.maxTotalBytes } } = {}) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    // La fin du répertoire central : dans les 64 Ko de la fin (commentaire compris).
    let end = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
        if (v.getUint32(i, true) === EOCD) { end = i; break; }
    }
    if (end < 0) throw new Error('zip illisible : fin introuvable');
    const count = v.getUint16(end + 10, true);
    let p = v.getUint32(end + 16, true);
    if (p === 0xffffffff || count === 0xffff) throw new Error('zip64 non pris en charge');
    if (count > maxEntries) throw new ZipLimitError(`zip : ${count} fichiers, ${maxEntries} au plus`, 'entries');
    const names = new TextDecoder('utf-8');
    const out = [];
    for (let n = 0; n < count; n++) {
        if (p + 46 > b.length || v.getUint32(p, true) !== CENTRAL) throw new Error('zip illisible : répertoire abîmé');
        const flags = v.getUint16(p + 8, true);
        const method = v.getUint16(p + 10, true);
        const csize = v.getUint32(p + 20, true);
        const size = v.getUint32(p + 24, true);
        const nlen = v.getUint16(p + 28, true);
        const xlen = v.getUint16(p + 30, true);
        const clen = v.getUint16(p + 32, true);
        const local = v.getUint32(p + 42, true);
        const name = names.decode(b.subarray(p + 46, p + 46 + nlen));
        p += 46 + nlen + xlen + clen;
        if (name.endsWith('/')) continue;
        out.push({
            name, size,
            async read() {
                if (flags & 1) throw new Error(`${name} : fichier chiffré`);
                if (local + 30 > b.length || v.getUint32(local, true) !== LOCAL) throw new Error(`${name} : en-tête abîmé`);
                const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
                if (start + csize > b.length) throw new Error(`${name} : fichier tronqué`);
                // La taille annoncée, avant de rien décompresser ; la sortie réelle est comptée ensuite.
                if (size > maxFileBytes) throw new ZipLimitError(`${name} : trop gros`, 'file');
                if (size > budget.left) throw new ZipLimitError(`${name} : le zip est trop gros une fois décompressé`, 'total');
                const data = b.subarray(start, start + csize);
                let got;
                if (method === 0) {
                    if (csize !== size) throw new Error(`${name} : taille incohérente`);
                    got = data;
                } else if (method === 8) got = await inflate(data, size, name);
                else throw new Error(`${name} : compression ${method} non prise en charge`);
                budget.left -= got.byteLength;
                return got;
            },
        });
    }
    return out;
}
