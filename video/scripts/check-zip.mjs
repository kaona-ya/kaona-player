// Un .zip dont la taille annoncée ment n'est pas décompressé au-delà (zip.js). Importé par check.mjs.

import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { zipEntries, zipRead, zipTexts } from '../src/app/zip.js';

/** Un .zip d'un seul fichier, à la taille annoncée voulue. */
function zipOf(name, content, said = content.length) {
    const data = deflateRawSync(content);
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(said, 22);
    local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(said, 24);
    central.writeUInt16LE(n.length, 28);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 8);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(46 + n.length, 12);
    end.writeUInt32LE(30 + n.length + data.length, 16);
    return new Uint8Array(Buffer.concat([local, n, data, central, n, end]));
}

export async function zipTests() {
    const text = 'Date,Name\n2026-01-01,Aube\n';
    assert.deepEqual(await zipTexts(zipOf('diary.csv', Buffer.from(text)), ['diary.csv']), { 'diary.csv': text });
    // 40 Mo de zéros annoncés à 100 octets : arrêté dès qu'il dépasse.
    const liar = zipOf('diary.csv', Buffer.alloc(40 * 1024 * 1024), 100);
    await assert.rejects(zipTexts(liar, ['diary.csv']), /plus gros qu’annoncé/);
    const big = zipOf('diary.csv', Buffer.alloc(17 * 1024 * 1024));
    await assert.rejects(zipRead(big, zipEntries(big)[0]), /trop gros/);
}
