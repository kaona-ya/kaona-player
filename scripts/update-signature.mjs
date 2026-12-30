// The updater's signature (minisign, as `tauri signer sign` writes it), made and checked with Node alone: nothing
// from node_modules runs in the step that holds the key, and the key goes to no other process.
//
//   key       the file of `tauri signer generate` (its base64 text, or a path to it), with its password
//   .sig      base64 of four lines: an untrusted comment, "ED" + key id + Ed25519 signature of the file's BLAKE2b-512,
//             the trusted comment (time, file, version), and the signature of the two together
//
// A file goes out only with a signature that the installed apps accept: made by the key of their `pubkey`, matching
// the file, and naming its version (signed-version.mjs). A .sig already beside the file is held to the same.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { signedVersionProblem } from './signed-version.mjs';
import { loadUpdaterKey, missingKeyMessage } from './publish-target.mjs';

const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex');
const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex');
const TRUSTED = 'trusted comment: ';
const lines = (b64) => Buffer.from(String(b64 || '').trim(), 'base64').toString('utf8').split(/\r?\n/);
const digest = (bytes) => crypto.createHash('blake2b512').update(bytes).digest();

/** The app's `pubkey` (tauri.conf.json): { id, raw, key }. */
export function readPublicKey(pubB64) {
    const pk = Buffer.from(lines(pubB64)[1] || '', 'base64'); // "Ed", key id (8), key (32)
    if (pk.length !== 42) throw new Error('clé publique illisible');
    const raw = pk.subarray(10);
    return { id: pk.subarray(2, 10), raw, key: crypto.createPublicKey({ key: Buffer.concat([SPKI_ED25519, raw]), format: 'der', type: 'spki' }) };
}

// The scrypt cost written in the key file (libsodium's opslimit and memlimit), as N, r and p.
function scryptCost(opslimit, memlimit) {
    const ops = Math.max(32768, opslimit), r = 8;
    const log2 = (max) => { let n = 1; while (n < 63 && 2 ** n <= max / 2) n++; return n; };
    if (ops < memlimit / 32) return { N: 2 ** log2(ops / (r * 4)), r, p: 1 };
    const N = 2 ** log2(memlimit / (r * 128));
    return { N, r, p: Math.max(1, Math.floor(Math.min(0x3fffffff, ops / 4 / N) / r)) };
}

/** The updater's private key opened with its password: { id, key, raw } (raw: its public half). Errors never quote it. */
export function openPrivateKey(text, password = '') {
    let value = String(text || '').trim();
    // tauri takes the key itself or the path of its file.
    if (value.length < 1024 && fs.existsSync(value)) value = fs.readFileSync(value, 'utf8').trim();
    const sk = Buffer.from(lines(value)[1] || '', 'base64');
    // "Ed", "Sc" (scrypt) or zeros (no password), "B2", salt (32), opslimit (8), memlimit (8), then key id (8), key (64), checksum (32).
    if (sk.length !== 158 || sk.toString('latin1', 0, 2) !== 'Ed') throw new Error('clé de signature illisible (format de « tauri signer generate » attendu)');
    let secret = Buffer.from(sk.subarray(54));
    const kdf = sk.toString('latin1', 2, 4);
    if (kdf === 'Sc') {
        const { N, r, p } = scryptCost(Number(sk.readBigUInt64LE(38)), Number(sk.readBigUInt64LE(46)));
        if (N > 2 ** 21) throw new Error('clé de signature illisible (coût scrypt inattendu)');
        const stream = crypto.scryptSync(Buffer.from(password, 'utf8'), sk.subarray(6, 38), secret.length, { N, r, p, maxmem: 128 * r * (N + p + 2) + 1024 * 1024 });
        secret = Buffer.from(secret.map((b, i) => b ^ stream[i]));
    } else if (kdf !== '\0\0') throw new Error('clé de signature illisible (chiffrement inconnu)');
    const key = crypto.createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, secret.subarray(8, 40)]), format: 'der', type: 'pkcs8' });
    const raw = crypto.createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32);
    // A wrong password gives noise: the public half stored with the key says so.
    if (!raw.equals(secret.subarray(40, 72))) throw new Error('mot de passe de la clé de signature refusé');
    return { id: secret.subarray(0, 8), key, raw };
}

/** The .sig text of `bytes`, named `name`, for `version`. */
export function signUpdate(bytes, { name, version, privateKey, now = Date.now() }) {
    const signature = crypto.sign(null, digest(bytes), privateKey.key);
    const trusted = `timestamp:${Math.floor(now / 1000)}\tfile:${name}\tversion:${version}`;
    const global = crypto.sign(null, Buffer.concat([signature, Buffer.from(trusted, 'utf8')]), privateKey.key);
    const text = ['untrusted comment: signature from tauri secret key', Buffer.concat([Buffer.from('ED'), privateKey.id, signature]).toString('base64'), TRUSTED + trusted, global.toString('base64'), ''].join('\n');
    return Buffer.from(text, 'utf8').toString('base64');
}

/** The check the installed app makes before installing: why it would refuse this signature of `bytes`, or ''. */
export function signatureProblem(bytes, sigB64, pubB64) {
    try {
        const pub = readPublicKey(pubB64);
        const sig = lines(sigB64);
        const s = Buffer.from(sig[1] || '', 'base64'); // algorithm (2), key id (8), signature (64)
        const alg = s.toString('latin1', 0, 2);
        if (s.length !== 74 || !['ED', 'Ed'].includes(alg) || !String(sig[2] || '').startsWith(TRUSTED)) return 'format inattendu';
        if (!s.subarray(2, 10).equals(pub.id)) return 'signée par une autre clé que celle de l’app (tauri.conf.json)';
        if (!crypto.verify(null, alg === 'ED' ? digest(bytes) : bytes, pub.key, s.subarray(10))) return 'ne correspond pas au fichier';
        const trusted = Buffer.from(sig[2].slice(TRUSTED.length), 'utf8');
        if (!crypto.verify(null, Buffer.concat([s.subarray(10), trusted]), pub.key, Buffer.from(sig[3] || '', 'base64'))) return 'commentaire signé faux';
        return '';
    } catch (e) {
        return `illisible (${e.message})`;
    }
}

/**
 * The signature to publish with `file` (`bytes`: its content, the one that is sent): the .sig beside it, checked, else
 * a new one, written there. `env` is only read when there is something to sign. Throws, saying why, and writes nothing.
 */
export function updateSignature({ file, bytes, version, pubkey, env, keyVar = 'KAONA_UPDATE_SIGNING_KEY', log = console.log }) {
    const sigFile = file + '.sig';
    const base = path.basename(sigFile);
    const problemOf = (signature) => signedVersionProblem(signature, version) || signatureProblem(bytes, signature, pubkey);
    if (fs.existsSync(sigFile)) {
        const signature = fs.readFileSync(sigFile, 'utf8').trim();
        const problem = problemOf(signature);
        if (problem) throw new Error(`${base}, déjà là, refusée : ${problem}. La supprimer pour signer à nouveau`);
        log(`→ signature déjà là, vérifiée et réutilisée (${base})`);
        return signature;
    }
    const keyed = { ...env };
    if (!loadUpdaterKey(keyed, { keyVar })) throw new Error(missingKeyMessage(keyVar));
    const privateKey = openPrivateKey(keyed.TAURI_SIGNING_PRIVATE_KEY, keyed.TAURI_SIGNING_PRIVATE_KEY_PASSWORD);
    if (!privateKey.raw.equals(readPublicKey(pubkey).raw)) throw new Error('la clé de signature n’est pas celle de l’app (pubkey de tauri.conf.json) : rien n’est signé');
    const signature = signUpdate(bytes, { name: path.basename(file), version, privateKey });
    const problem = problemOf(signature);
    if (problem) throw new Error(`signature de ${path.basename(file)} : ${problem}`);
    fs.writeFileSync(sigFile, signature);
    log(`→ signé et vérifié (${base})`);
    return signature;
}

/** For the scripts: updateSignature, or the reason on stderr and exit 1. */
export function updateSignatureOrExit(options) {
    try { return updateSignature(options); } catch (e) { console.error('✗ ' + e.message); process.exit(1); }
}
