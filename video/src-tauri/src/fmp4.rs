//! Un MP4 fragmenté refait en MP4 ordinaire, sur place.
//!
//! Pour un MKV, Jellyfin sert à l'iPhone du HLS en fMP4 : un en-tête (`moov` sans échantillons) puis des
//! segments (`moof` + `mdat`). Mis bout à bout dans un fichier, ils forment un MP4 fragmenté, que le lecteur
//! doit parcourir fragment par fragment pour connaître la durée et se déplacer. Ici le fichier téléchargé
//! devient un MP4 ordinaire : les tables d'échantillons de tous les fragments sont réunies dans un `moov`
//! neuf, écrit à la fin, et tout ce qui précède (ancien `moov`, `moof`, `sidx`…) est enveloppé dans un seul
//! `mdat`. Les données des images et du son ne bougent pas : seize octets réécrits et un `moov` ajouté.
//!
//! Le fichier va de `ftyp · moov · (styp · sidx · moof · mdat)…` à `ftyp · mdat · moov`.
//!
//! Ce module ne dépend de rien d'autre (il est copié tel quel dans Kaolu Player). mkv2mp4.rs, son voisin,
//! se sert de ses boîtes et de ses tables d'échantillons (`mk`, `children`, `Track`, `sample_tables`).

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

/// Ce qu'un fichier est, d'après ses premiers octets.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FileKind {
    /// Un MP4 (ou MOV) : une boîte `ftyp`, `styp`, `moov`, `moof`…
    Mp4,
    /// Un Matroska (MKV, WebM).
    Matroska,
    /// Une liste de lecture HLS, enregistrée par erreur à la place du film.
    Playlist,
    /// Du texte (page d'erreur HTML, réponse JSON).
    Text,
    Unknown,
}

impl FileKind {
    pub fn as_str(self) -> &'static str {
        match self {
            FileKind::Mp4 => "mp4",
            FileKind::Matroska => "matroska",
            FileKind::Playlist => "playlist",
            FileKind::Text => "text",
            FileKind::Unknown => "unknown",
        }
    }
}

const TOP_BOXES: [&[u8; 4]; 9] = [b"ftyp", b"styp", b"moov", b"moof", b"mdat", b"free", b"skip", b"sidx", b"wide"];

/// Les premiers octets d'un fichier (ou d'une réponse du serveur) : film, liste de lecture, texte ?
pub fn sniff(head: &[u8]) -> FileKind {
    let text = {
        let mut t = head;
        if t.starts_with(&[0xEF, 0xBB, 0xBF]) {
            t = &t[3..];
        }
        while let Some((first, rest)) = t.split_first() {
            if first.is_ascii_whitespace() {
                t = rest;
            } else {
                break;
            }
        }
        t
    };
    if text.starts_with(b"#EXTM3U") {
        return FileKind::Playlist;
    }
    if head.len() >= 8 && TOP_BOXES.iter().any(|k| &head[4..8] == *k) {
        return FileKind::Mp4;
    }
    if head.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]) {
        return FileKind::Matroska;
    }
    if text.starts_with(b"<") || text.starts_with(b"{") || text.starts_with(b"[") {
        return FileKind::Text;
    }
    FileKind::Unknown
}

/// Ce qui a été fait d'un fichier.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Report {
    pub fragments: u32,
    pub tracks: u32,
    pub samples: u64,
    pub duration_ms: u64,
}

pub(crate) fn be32(b: &[u8], at: usize) -> Result<u32, String> {
    b.get(at..at + 4)
        .map(|s| u32::from_be_bytes([s[0], s[1], s[2], s[3]]))
        .ok_or_else(|| "boîte MP4 tronquée".to_string())
}

pub(crate) fn be64(b: &[u8], at: usize) -> Result<u64, String> {
    b.get(at..at + 8)
        .map(|s| u64::from_be_bytes([s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7]]))
        .ok_or_else(|| "boîte MP4 tronquée".to_string())
}

/// Une boîte dans un tampon : son type, la boîte entière, son contenu.
pub(crate) struct Bx<'a> {
    pub(crate) kind: [u8; 4],
    pub(crate) whole: &'a [u8],
    pub(crate) body: &'a [u8],
}

pub(crate) fn children(data: &[u8]) -> Result<Vec<Bx<'_>>, String> {
    let mut out = Vec::new();
    let mut at = 0usize;
    while at + 8 <= data.len() {
        let mut size = be32(data, at)? as u64;
        let kind = [data[at + 4], data[at + 5], data[at + 6], data[at + 7]];
        let mut header = 8usize;
        if size == 1 {
            size = be64(data, at + 8)?;
            header = 16;
        } else if size == 0 {
            size = (data.len() - at) as u64;
        }
        // Comparée à ce qui reste : `at + size` déborde pour une taille sur 64 bits proche de 2⁶⁴.
        if size < header as u64 || size > (data.len() - at) as u64 {
            return Err(format!("boîte « {} » de taille invalide", String::from_utf8_lossy(&kind)));
        }
        let end = at + size as usize;
        out.push(Bx { kind, whole: &data[at..end], body: &data[at + header..end] });
        at = end;
    }
    Ok(out)
}

pub(crate) fn mk(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(body.len() + 8);
    out.extend_from_slice(&((body.len() + 8) as u32).to_be_bytes());
    out.extend_from_slice(kind);
    out.extend_from_slice(body);
    out
}

/// L'en-tête d'une boîte de premier niveau, lu dans le fichier.
pub(crate) struct TopBox {
    pub(crate) kind: [u8; 4],
    pub(crate) start: u64,
    pub(crate) size: u64,
}

pub(crate) fn top_box(file: &mut File, at: u64, len: u64) -> Result<Option<TopBox>, String> {
    if at + 8 > len {
        return Ok(None);
    }
    let mut head = [0u8; 16];
    file.seek(SeekFrom::Start(at)).map_err(|e| e.to_string())?;
    file.read_exact(&mut head[..8]).map_err(|e| e.to_string())?;
    let mut size = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as u64;
    let kind = [head[4], head[5], head[6], head[7]];
    let mut header = 8u64;
    if size == 1 {
        if at + 16 > len {
            return Err("boîte MP4 tronquée".into());
        }
        file.read_exact(&mut head[8..16]).map_err(|e| e.to_string())?;
        size = u64::from_be_bytes([head[8], head[9], head[10], head[11], head[12], head[13], head[14], head[15]]);
        header = 16;
    } else if size == 0 {
        size = len - at;
    }
    // Comparée à ce qui reste : `at + size` déborde pour une taille sur 64 bits proche de 2⁶⁴.
    if size < header || size > len - at {
        return Err(format!(
            "le fichier est incomplet (boîte « {} » à l'octet {})",
            String::from_utf8_lossy(&kind),
            at
        ));
    }
    Ok(Some(TopBox { kind, start: at, size }))
}

pub(crate) fn read_box(file: &mut File, b: &TopBox) -> Result<Vec<u8>, String> {
    // Un moov ou un moof pèse quelques Ko ; au-delà de 64 Mo, ce n'est pas un film.
    if b.size > 64 * 1024 * 1024 {
        return Err(format!("boîte « {} » démesurée", String::from_utf8_lossy(&b.kind)));
    }
    let mut data = vec![0u8; b.size as usize];
    file.seek(SeekFrom::Start(b.start)).map_err(|e| e.to_string())?;
    file.read_exact(&mut data).map_err(|e| e.to_string())?;
    Ok(data)
}

#[derive(Default)]
pub(crate) struct Track {
    id: u32,
    timescale: u32,
    /// Les valeurs par défaut de `trex`.
    def_desc: u32,
    def_duration: u32,
    def_size: u32,
    def_flags: u32,
    /// Les montages (`elst`) de l'en-tête : (durée en unités du film, temps du média ou -1).
    edits: Vec<(u64, i64)>,
    pub(crate) sizes: Vec<u32>,
    pub(crate) durations: Vec<u32>,
    pub(crate) offsets: Vec<i32>,
    pub(crate) any_offset: bool,
    /// Les numéros (à partir de 1) des échantillons par lesquels on peut commencer à décoder.
    pub(crate) sync: Vec<u32>,
    /// Les blocs : (position dans le fichier, nombre d'échantillons, numéro de description).
    pub(crate) chunks: Vec<(u64, u32, u32)>,
    first_dts: Option<u64>,
    next_dts: u64,
}

pub(crate) fn full_box_version(body: &[u8]) -> Result<(u8, u32), String> {
    let v = be32(body, 0)?;
    Ok(((v >> 24) as u8, v & 0x00FF_FFFF))
}

pub(crate) fn find<'a, 'b>(list: &'b [Bx<'a>], kind: &[u8; 4]) -> Option<&'b Bx<'a>> {
    list.iter().find(|b| &b.kind == kind)
}

fn parse_trak(trak: &Bx<'_>) -> Result<Track, String> {
    let kids = children(trak.body)?;
    let tkhd = find(&kids, b"tkhd").ok_or("piste sans tkhd")?;
    let (v, _) = full_box_version(tkhd.body)?;
    let id = be32(tkhd.body, if v == 1 { 20 } else { 12 })?;
    let mdia = children(find(&kids, b"mdia").ok_or("piste sans mdia")?.body)?;
    let mdhd = find(&mdia, b"mdhd").ok_or("piste sans mdhd")?;
    let (mv, _) = full_box_version(mdhd.body)?;
    let timescale = be32(mdhd.body, if mv == 1 { 20 } else { 12 })?;
    if timescale == 0 {
        return Err("piste sans échelle de temps".into());
    }
    let mut edits = Vec::new();
    if let Some(edts) = find(&kids, b"edts") {
        if let Some(elst) = find(&children(edts.body)?, b"elst") {
            let (ev, _) = full_box_version(elst.body)?;
            let count = be32(elst.body, 4)? as usize;
            let mut at = 8usize;
            for _ in 0..count.min(4096) {
                if ev == 1 {
                    edits.push((be64(elst.body, at)?, be64(elst.body, at + 8)? as i64));
                    at += 20;
                } else {
                    edits.push((be32(elst.body, at)? as u64, be32(elst.body, at + 4)? as i32 as i64));
                    at += 12;
                }
            }
        }
    }
    Ok(Track { id, timescale, def_desc: 1, edits, ..Track::default() })
}

/// Les échantillons d'un `moof` (placé à `moof_start` dans le fichier), ajoutés à leurs pistes.
fn read_moof(tracks: &mut [Track], moof: &[u8], moof_start: u64, data_end: u64) -> Result<(), String> {
    let top = children(moof)?;
    let moof_box = top.first().ok_or("moof vide")?;
    let mut previous_end: Option<u64> = None;
    for traf in children(moof_box.body)?.iter().filter(|b| &b.kind == b"traf") {
        let kids = children(traf.body)?;
        let tfhd = find(&kids, b"tfhd").ok_or("traf sans tfhd")?;
        let (_, flags) = full_box_version(tfhd.body)?;
        let track_id = be32(tfhd.body, 4)?;
        let track = tracks
            .iter_mut()
            .find(|t| t.id == track_id)
            .ok_or_else(|| format!("fragment d'une piste inconnue ({})", track_id))?;
        let mut at = 8usize;
        let mut base = None;
        if flags & 0x1 != 0 {
            base = Some(be64(tfhd.body, at)?);
            at += 8;
        }
        let mut desc = track.def_desc;
        if flags & 0x2 != 0 {
            desc = be32(tfhd.body, at)?;
            at += 4;
        }
        let mut def_duration = track.def_duration;
        if flags & 0x8 != 0 {
            def_duration = be32(tfhd.body, at)?;
            at += 4;
        }
        let mut def_size = track.def_size;
        if flags & 0x10 != 0 {
            def_size = be32(tfhd.body, at)?;
            at += 4;
        }
        let mut def_flags = track.def_flags;
        if flags & 0x20 != 0 {
            def_flags = be32(tfhd.body, at)?;
        }
        // D'où partent les positions des données : dit par tfhd, sinon le début du moof (ou, pour une
        // piste suivante d'un vieux fichier, la fin des données de la précédente).
        let base = match base {
            Some(b) => b,
            None if flags & 0x20000 != 0 => moof_start,
            None => previous_end.unwrap_or(moof_start),
        };

        if let Some(tfdt) = find(&kids, b"tfdt") {
            let (v, _) = full_box_version(tfdt.body)?;
            let time = if v == 1 { be64(tfdt.body, 4)? } else { be32(tfdt.body, 4)? as u64 };
            if track.first_dts.is_none() {
                track.first_dts = Some(time);
                track.next_dts = time;
            } else if time > track.next_dts {
                // Un trou entre deux fragments (conversion relancée, paquets perdus) : le dernier
                // échantillon dure jusqu'au suivant, l'image et le son restent ensemble.
                let gap = time - track.next_dts;
                if let Some(last) = track.durations.last_mut() {
                    *last = (*last as u64 + gap).min(u32::MAX as u64) as u32;
                }
                track.next_dts = time;
            }
        } else if track.first_dts.is_none() {
            track.first_dts = Some(0);
        }

        let mut cursor = base;
        for trun in kids.iter().filter(|b| &b.kind == b"trun") {
            let (version, tf) = full_box_version(trun.body)?;
            let count = be32(trun.body, 4)?;
            let mut at = 8usize;
            if tf & 0x1 != 0 {
                let rel = be32(trun.body, at)? as i32 as i64;
                cursor = (base as i64 + rel).max(0) as u64;
                at += 4;
            }
            let mut first_flags = None;
            if tf & 0x4 != 0 {
                first_flags = Some(be32(trun.body, at)?);
                at += 4;
            }
            if count == 0 {
                continue;
            }
            let chunk_start = cursor;
            for i in 0..count {
                let mut duration = def_duration;
                if tf & 0x100 != 0 {
                    duration = be32(trun.body, at)?;
                    at += 4;
                }
                let mut size = def_size;
                if tf & 0x200 != 0 {
                    size = be32(trun.body, at)?;
                    at += 4;
                }
                let mut sample_flags = def_flags;
                if tf & 0x400 != 0 {
                    sample_flags = be32(trun.body, at)?;
                    at += 4;
                } else if i == 0 {
                    if let Some(f) = first_flags {
                        sample_flags = f;
                    }
                }
                let mut offset = 0i32;
                if tf & 0x800 != 0 {
                    let raw = be32(trun.body, at)?;
                    // Version 0 : sans signe (les décalages d'un film tiennent toujours dans 31 bits).
                    offset = if version == 0 { raw.min(i32::MAX as u32) as i32 } else { raw as i32 };
                    at += 4;
                }
                track.sizes.push(size);
                track.durations.push(duration);
                track.offsets.push(offset);
                if offset != 0 {
                    track.any_offset = true;
                }
                // Bit « sample_is_non_sync_sample » absent : une image entière.
                if sample_flags & 0x0001_0000 == 0 {
                    track.sync.push(track.sizes.len() as u32);
                }
                track.next_dts += duration as u64;
                cursor += size as u64;
            }
            if cursor > data_end || chunk_start < moof_start {
                return Err("un fragment pointe hors du fichier (téléchargement incomplet ?)".into());
            }
            track.chunks.push((chunk_start, count, desc));
        }
        previous_end = Some(cursor);
    }
    Ok(())
}

fn runs_u32(values: &[u32]) -> Vec<(u32, u32)> {
    let mut out: Vec<(u32, u32)> = Vec::new();
    for &v in values {
        match out.last_mut() {
            Some((n, last)) if *last == v => *n += 1,
            _ => out.push((1, v)),
        }
    }
    out
}

/// Les tables d'échantillons d'une piste (stts, ctts, stss, stsc, stsz, et co64 ou stco). `long` : les
/// positions des blocs sur 64 bits (co64), pour un fichier qui dépasse 4 Go ; sinon sur 32 bits (stco).
pub(crate) fn sample_tables(t: &Track, long: bool) -> Vec<u8> {
    let mut out = Vec::new();

    let stts = runs_u32(&t.durations);
    let mut body = Vec::with_capacity(8 + stts.len() * 8);
    body.extend_from_slice(&[0, 0, 0, 0]);
    body.extend_from_slice(&(stts.len() as u32).to_be_bytes());
    for (n, d) in &stts {
        body.extend_from_slice(&n.to_be_bytes());
        body.extend_from_slice(&d.to_be_bytes());
    }
    out.extend(mk(b"stts", &body));

    if t.any_offset {
        let mut runs: Vec<(u32, i32)> = Vec::new();
        for &o in &t.offsets {
            match runs.last_mut() {
                Some((n, last)) if *last == o => *n += 1,
                _ => runs.push((1, o)),
            }
        }
        let negative = t.offsets.iter().any(|&o| o < 0);
        let mut body = Vec::with_capacity(8 + runs.len() * 8);
        body.extend_from_slice(&[if negative { 1 } else { 0 }, 0, 0, 0]);
        body.extend_from_slice(&(runs.len() as u32).to_be_bytes());
        for (n, o) in &runs {
            body.extend_from_slice(&n.to_be_bytes());
            body.extend_from_slice(&o.to_be_bytes());
        }
        out.extend(mk(b"ctts", &body));
    }

    // Sans stss, tous les échantillons sont des points d'entrée (le son).
    if t.sync.len() != t.sizes.len() {
        let mut body = Vec::with_capacity(8 + t.sync.len() * 4);
        body.extend_from_slice(&[0, 0, 0, 0]);
        body.extend_from_slice(&(t.sync.len() as u32).to_be_bytes());
        for n in &t.sync {
            body.extend_from_slice(&n.to_be_bytes());
        }
        out.extend(mk(b"stss", &body));
    }

    let mut stsc: Vec<(u32, u32, u32)> = Vec::new();
    for (i, &(_, count, desc)) in t.chunks.iter().enumerate() {
        match stsc.last() {
            Some(&(_, c, d)) if c == count && d == desc => {}
            _ => stsc.push((i as u32 + 1, count, desc)),
        }
    }
    let mut body = Vec::with_capacity(8 + stsc.len() * 12);
    body.extend_from_slice(&[0, 0, 0, 0]);
    body.extend_from_slice(&(stsc.len() as u32).to_be_bytes());
    for (first, count, desc) in &stsc {
        body.extend_from_slice(&first.to_be_bytes());
        body.extend_from_slice(&count.to_be_bytes());
        body.extend_from_slice(&desc.to_be_bytes());
    }
    out.extend(mk(b"stsc", &body));

    let mut body = Vec::with_capacity(12 + t.sizes.len() * 4);
    body.extend_from_slice(&[0, 0, 0, 0]);
    body.extend_from_slice(&0u32.to_be_bytes());
    body.extend_from_slice(&(t.sizes.len() as u32).to_be_bytes());
    for s in &t.sizes {
        body.extend_from_slice(&s.to_be_bytes());
    }
    out.extend(mk(b"stsz", &body));

    let mut body = Vec::with_capacity(8 + t.chunks.len() * 8);
    body.extend_from_slice(&[0, 0, 0, 0]);
    body.extend_from_slice(&(t.chunks.len() as u32).to_be_bytes());
    for (offset, _, _) in &t.chunks {
        if long {
            body.extend_from_slice(&offset.to_be_bytes());
        } else {
            body.extend_from_slice(&(*offset as u32).to_be_bytes());
        }
    }
    out.extend(mk(if long { b"co64" } else { b"stco" }, &body));
    out
}

/// Écrit une durée dans un en-tête (mvhd, tkhd, mdhd), à la place qu'elle y a selon la version.
fn patch_duration(header: &mut [u8], at_v0: usize, at_v1: usize, duration: u64) -> Result<(), String> {
    // `header` est la boîte entière : 8 octets d'en-tête, puis version et drapeaux.
    let version = *header.get(8).ok_or("en-tête de piste tronqué")?;
    if version == 1 {
        let at = 8 + at_v1;
        header.get_mut(at..at + 8).ok_or("en-tête de piste tronqué")?.copy_from_slice(&duration.to_be_bytes());
    } else {
        if duration > u32::MAX as u64 {
            return Err("durée trop longue pour ce fichier".into());
        }
        let at = 8 + at_v0;
        header.get_mut(at..at + 4).ok_or("en-tête de piste tronqué")?.copy_from_slice(&(duration as u32).to_be_bytes());
    }
    Ok(())
}

pub(crate) fn scale(value: u64, to: u32, from: u32) -> u64 {
    ((value as u128 * to as u128 + (from as u128 / 2)) / from as u128) as u64
}

/// La piste refaite : ses en-têtes d'origine (codec, Dolby Vision, langue…), ses durées, ses tables neuves.
/// Rend la boîte `trak` et la durée de la piste en unités du film.
fn rebuild_trak(trak: &Bx<'_>, t: &Track, movie_scale: u32) -> Result<(Vec<u8>, u64), String> {
    let media_duration: u64 = t.durations.iter().map(|&d| d as u64).sum();
    let first = t.first_dts.unwrap_or(0) as i64;

    // Le montage : les silences du début sont gardés ; le temps de départ recule de celui du premier
    // fragment, puisque dans un MP4 ordinaire le premier échantillon se décode au temps zéro.
    let mut edits: Vec<(u64, i64)> = t.edits.iter().filter(|e| e.1 < 0).cloned().collect();
    let mut start = t.edits.iter().find(|e| e.1 >= 0).map(|e| e.1).unwrap_or(0) - first;
    if start < 0 {
        edits.push((scale((-start) as u64, movie_scale, t.timescale), -1));
        start = 0;
    }
    // Ce qui est montré va jusqu'à la fin de la dernière image affichée, qui avec des images B n'est
    // pas la dernière décodée : la somme des durées s'arrêterait deux images trop tôt.
    let mut dts = 0i64;
    let mut end = 0i64;
    for (i, &d) in t.durations.iter().enumerate() {
        end = end.max(dts + t.offsets[i] as i64 + d as i64);
        dts += d as i64;
    }
    let shown = (end - start).max(0) as u64;
    edits.push((scale(shown, movie_scale, t.timescale), start));
    let track_duration: u64 = edits.iter().map(|e| e.0).sum();

    let long = edits.iter().any(|e| e.0 > u32::MAX as u64 || e.1 > i32::MAX as i64);
    let mut elst = vec![if long { 1 } else { 0 }, 0, 0, 0];
    elst.extend_from_slice(&(edits.len() as u32).to_be_bytes());
    for (duration, time) in &edits {
        if long {
            elst.extend_from_slice(&duration.to_be_bytes());
            elst.extend_from_slice(&time.to_be_bytes());
        } else {
            elst.extend_from_slice(&(*duration as u32).to_be_bytes());
            elst.extend_from_slice(&(*time as i32).to_be_bytes());
        }
        elst.extend_from_slice(&[0, 1, 0, 0]);
    }
    let edts = mk(b"edts", &mk(b"elst", &elst));

    let mut body = Vec::new();
    for kid in children(trak.body)? {
        match &kid.kind {
            b"tkhd" => {
                let mut tkhd = kid.whole.to_vec();
                patch_duration(&mut tkhd, 20, 28, track_duration)?;
                body.extend(tkhd);
                body.extend_from_slice(&edts);
            }
            b"edts" => {}
            b"mdia" => {
                let mut mdia = Vec::new();
                for m in children(kid.body)? {
                    match &m.kind {
                        b"mdhd" => {
                            let mut mdhd = m.whole.to_vec();
                            patch_duration(&mut mdhd, 16, 24, media_duration)?;
                            mdia.extend(mdhd);
                        }
                        b"minf" => {
                            let mut minf = Vec::new();
                            for n in children(m.body)? {
                                if &n.kind != b"stbl" {
                                    minf.extend_from_slice(n.whole);
                                    continue;
                                }
                                let mut stbl = Vec::new();
                                for s in children(n.body)? {
                                    // Les tables vides de l'en-tête laissent la place aux neuves.
                                    if !matches!(&s.kind, b"stts" | b"ctts" | b"stsc" | b"stsz" | b"stz2" | b"stco" | b"co64" | b"stss" | b"sbgp" | b"sdtp") {
                                        stbl.extend_from_slice(s.whole);
                                    }
                                }
                                stbl.extend(sample_tables(t, true));
                                minf.extend(mk(b"stbl", &stbl));
                            }
                            mdia.extend(mk(b"minf", &minf));
                        }
                        _ => mdia.extend_from_slice(m.whole),
                    }
                }
                body.extend(mk(b"mdia", &mdia));
            }
            _ => body.extend_from_slice(kid.whole),
        }
    }
    Ok((mk(b"trak", &body), track_duration))
}

/// Le fichier est-il un MP4 fragmenté ? (`moov` avec `mvex`, lu dans les premières boîtes.)
#[allow(dead_code)]
pub fn is_fragmented(path: &Path) -> Result<bool, String> {
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let len = file.metadata().map_err(|e| e.to_string())?.len();
    let mut at = 0u64;
    for _ in 0..16 {
        let Some(b) = top_box(&mut file, at, len)? else { break };
        if &b.kind == b"moov" {
            let moov = read_box(&mut file, &b)?;
            let top = children(&moov)?;
            let kids = children(top.first().ok_or("moov vide")?.body)?;
            return Ok(find(&kids, b"mvex").is_some());
        }
        if &b.kind == b"mdat" || &b.kind == b"moof" {
            break;
        }
        at = b.start + b.size;
    }
    Ok(false)
}

/// Le fichier est-il un MP4 ordinaire entier (`ftyp · mdat · moov`, rien qui dépasse) ? Un téléchargement
/// repris s'en sert : fermée pendant la finition, l'appli retrouve un fichier déjà refait, ou pas encore.
pub fn is_whole_regular(path: &Path) -> bool {
    let walk = || -> Result<bool, String> {
        let mut file = File::open(path).map_err(|e| e.to_string())?;
        let len = file.metadata().map_err(|e| e.to_string())?.len();
        let (mut at, mut data, mut table) = (0u64, false, false);
        while let Some(b) = top_box(&mut file, at, len)? {
            match &b.kind {
                b"moof" => return Ok(false),
                b"mdat" => data = true,
                b"moov" if data => table = true,
                _ => {}
            }
            at = b.start + b.size;
        }
        Ok(at == len && table)
    };
    walk().unwrap_or(false)
}

/// Le temps, en millisecondes, où commence le premier fragment trouvé à partir de l'octet `at` : le
/// `tfdt` de sa première piste, à l'échelle que lui donne l'en-tête du film (au début du fichier).
/// Rien si le fragment ne dit pas son temps. Un téléchargement repris vérifie ainsi que le segment
/// que le serveur lui donne est bien la suite de ceux qu'il a déjà (offline.rs).
pub fn fragment_start_ms(path: &Path, at: u64) -> Result<Option<u64>, String> {
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let len = file.metadata().map_err(|e| e.to_string())?.len();
    let mut scales: Vec<(u32, u32)> = Vec::new();
    let mut pos = 0u64;
    for _ in 0..16 {
        let Some(b) = top_box(&mut file, pos, len)? else { break };
        if &b.kind == b"moov" {
            let data = read_box(&mut file, &b)?;
            let top = children(&data)?;
            for trak in children(top.first().ok_or("moov vide")?.body)?.iter().filter(|k| &k.kind == b"trak") {
                let track = parse_trak(trak)?;
                scales.push((track.id, track.timescale));
            }
            break;
        }
        if &b.kind == b"moof" || &b.kind == b"mdat" {
            break;
        }
        pos = b.start + b.size;
    }
    let mut pos = at;
    for _ in 0..8 {
        let Some(b) = top_box(&mut file, pos, len)? else { break };
        if &b.kind == b"moof" {
            let data = read_box(&mut file, &b)?;
            let top = children(&data)?;
            for traf in children(top.first().ok_or("moof vide")?.body)?.iter().filter(|k| &k.kind == b"traf") {
                let kids = children(traf.body)?;
                let id = be32(find(&kids, b"tfhd").ok_or("traf sans tfhd")?.body, 4)?;
                let Some(tfdt) = find(&kids, b"tfdt") else { continue };
                let (v, _) = full_box_version(tfdt.body)?;
                let time = if v == 1 { be64(tfdt.body, 4)? } else { be32(tfdt.body, 4)? as u64 };
                if let Some(&(_, timescale)) = scales.iter().find(|s| s.0 == id) {
                    return Ok(Some(scale(time, 1000, timescale)));
                }
            }
            return Ok(None);
        }
        pos = b.start + b.size;
    }
    Ok(None)
}

/// Les deux écritures de `defragment` : le `moov` neuf à la fin, puis l'enveloppe `mdat`.
fn write_tables(file: &mut File, len: u64, moov: &[u8], wrap_start: u64, wrap: &[u8; 16]) -> std::io::Result<()> {
    file.seek(SeekFrom::Start(len))?;
    file.write_all(moov)?;
    file.flush()?;
    file.seek(SeekFrom::Start(wrap_start))?;
    file.write_all(wrap)?;
    file.sync_all()
}

/// Refait sur place un MP4 fragmenté en MP4 ordinaire. Une erreur laisse le fichier comme il était
/// (toujours lisible comme MP4 fragmenté) : rien n'est écrit avant que tout soit lu et vérifié.
pub fn defragment(path: &Path) -> Result<Report, String> {
    let mut file = OpenOptions::new().read(true).write(true).open(path).map_err(|e| e.to_string())?;
    let len = file.metadata().map_err(|e| e.to_string())?.len();

    let mut at = 0u64;
    let mut wrap_start: Option<u64> = None;
    let mut moov: Option<Vec<u8>> = None;
    let mut tracks: Vec<Track> = Vec::new();
    let mut movie_scale = 1000u32;
    let mut fragments = 0u32;
    let mut first_data = u64::MAX;

    while let Some(b) = top_box(&mut file, at, len)? {
        match &b.kind {
            b"ftyp" if wrap_start.is_none() && moov.is_none() => {}
            b"moov" => {
                if moov.is_some() {
                    return Err("deux moov dans le fichier".into());
                }
                let data = read_box(&mut file, &b)?;
                {
                    let top = children(&data)?;
                    let kids = children(top.first().ok_or("moov vide")?.body)?;
                    let mvhd = find(&kids, b"mvhd").ok_or("moov sans mvhd")?;
                    let (v, _) = full_box_version(mvhd.body)?;
                    movie_scale = be32(mvhd.body, if v == 1 { 20 } else { 12 })?.max(1);
                    let mvex = find(&kids, b"mvex").ok_or("ce MP4 n'est pas fragmenté")?;
                    for trak in kids.iter().filter(|k| &k.kind == b"trak") {
                        tracks.push(parse_trak(trak)?);
                    }
                    for trex in children(mvex.body)?.iter().filter(|k| &k.kind == b"trex") {
                        let id = be32(trex.body, 4)?;
                        if let Some(t) = tracks.iter_mut().find(|t| t.id == id) {
                            t.def_desc = be32(trex.body, 8)?.max(1);
                            t.def_duration = be32(trex.body, 12)?;
                            t.def_size = be32(trex.body, 16)?;
                            t.def_flags = be32(trex.body, 20)?;
                        }
                    }
                }
                moov = Some(data);
            }
            b"moof" => {
                if moov.is_none() {
                    return Err("un fragment avant l'en-tête du film".into());
                }
                let data = read_box(&mut file, &b)?;
                read_moof(&mut tracks, &data, b.start, len)?;
                fragments += 1;
            }
            b"mdat" => first_data = first_data.min(b.start),
            _ => {}
        }
        if wrap_start.is_none() && &b.kind != b"ftyp" {
            wrap_start = Some(b.start);
        }
        at = b.start + b.size;
    }
    if at != len {
        return Err("le fichier est incomplet (octets en trop à la fin)".into());
    }

    let moov = moov.ok_or("pas d'en-tête de film (moov)")?;
    let wrap_start = wrap_start.ok_or("fichier vide")?;
    if fragments == 0 || tracks.iter().all(|t| t.sizes.is_empty()) {
        return Err("aucun fragment dans le fichier".into());
    }
    if first_data < wrap_start + 16 {
        return Err("pas la place d'envelopper les données".into());
    }

    // Le moov neuf : celui de l'en-tête sans mvex, avec les pistes refaites.
    let top = children(&moov)?;
    let mut body = Vec::new();
    let mut mvhd_at = None;
    let mut movie_duration = 0u64;
    let mut index = 0usize;
    for kid in children(top.first().ok_or("moov vide")?.body)? {
        match &kid.kind {
            b"mvhd" => {
                mvhd_at = Some(body.len());
                body.extend_from_slice(kid.whole);
            }
            b"trak" => {
                let track = tracks.get(index).ok_or("pistes incohérentes")?;
                index += 1;
                // Une piste sans un seul échantillon (sous-titres jamais servis) n'est pas gardée.
                if track.sizes.is_empty() {
                    continue;
                }
                let (trak, duration) = rebuild_trak(&kid, track, movie_scale)?;
                movie_duration = movie_duration.max(duration);
                body.extend(trak);
            }
            b"mvex" => {}
            _ => body.extend_from_slice(kid.whole),
        }
    }
    let mvhd_at = mvhd_at.ok_or("moov sans mvhd")?;
    patch_duration(&mut body[mvhd_at..], 16, 24, movie_duration)?;
    if body.len() + 8 > u32::MAX as usize {
        return Err("en-tête de film trop grand".into());
    }
    let new_moov = mk(b"moov", &body);

    // D'abord le moov à la fin (le fichier reste un MP4 fragmenté valable s'il n'y a que lui), puis
    // les seize octets qui font de tout le reste un seul mdat.
    let mut before = [0u8; 16];
    file.seek(SeekFrom::Start(wrap_start)).map_err(|e| e.to_string())?;
    file.read_exact(&mut before).map_err(|e| e.to_string())?;
    let mut wrap = [0u8; 16];
    wrap[..4].copy_from_slice(&1u32.to_be_bytes());
    wrap[4..8].copy_from_slice(b"mdat");
    wrap[8..].copy_from_slice(&(len - wrap_start).to_be_bytes());
    let written = write_tables(&mut file, len, &new_moov, wrap_start, &wrap);
    if let Err(e) = written {
        // Une écriture manquée (disque plein) : le fichier redevient ce qu'il était, sans bout de
        // moov à la fin ni enveloppe à moitié écrite.
        let _ = file.seek(SeekFrom::Start(wrap_start)).and_then(|_| file.write_all(&before));
        let _ = file.set_len(len);
        let _ = file.sync_all();
        return Err(e.to_string());
    }

    Ok(Report {
        fragments,
        tracks: tracks.iter().filter(|t| !t.sizes.is_empty()).count() as u32,
        samples: tracks.iter().map(|t| t.sizes.len() as u64).sum(),
        duration_ms: scale(movie_duration, 1000, movie_scale),
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    fn full(kind: &[u8; 4], version: u8, flags: u32, rest: &[u8]) -> Vec<u8> {
        let mut body = vec![version, (flags >> 16) as u8, (flags >> 8) as u8, flags as u8];
        body.extend_from_slice(rest);
        mk(kind, &body)
    }

    fn cat(parts: &[&[u8]]) -> Vec<u8> {
        parts.concat()
    }

    fn u32s(values: &[u32]) -> Vec<u8> {
        values.iter().flat_map(|v| v.to_be_bytes()).collect()
    }

    /// Un petit MP4 fragmenté : une piste (échelle 1000), deux fragments de deux échantillons.
    fn sample_file() -> Vec<u8> {
        let (header, fragments) = sample_parts();
        cat(&[&header, &fragments.concat()])
    }

    /// Le même, comme un serveur HLS le donne : l'en-tête, puis chaque segment.
    pub(crate) fn sample_parts() -> (Vec<u8>, Vec<Vec<u8>>) {
        let ftyp = mk(b"ftyp", b"iso5\0\0\0\0iso5");
        let mvhd = full(b"mvhd", 0, 0, &cat(&[&u32s(&[0, 0, 1000, 0]), &[0u8; 80]]));
        let tkhd = full(b"tkhd", 0, 3, &cat(&[&u32s(&[0, 0, 1, 0, 0]), &[0u8; 60]]));
        let mdhd = full(b"mdhd", 0, 0, &u32s(&[0, 0, 1000, 0, 0]));
        let stsd = full(b"stsd", 0, 0, &u32s(&[0]));
        let stbl = mk(b"stbl", &cat(&[&stsd, &full(b"stts", 0, 0, &u32s(&[0])), &full(b"stco", 0, 0, &u32s(&[0]))]));
        let mdia = mk(b"mdia", &cat(&[&mdhd, &mk(b"minf", &stbl)]));
        // Montage : départ au temps 40 du média, durée inconnue (0), comme l'écrit ffmpeg.
        let edts = mk(b"edts", &full(b"elst", 0, 0, &cat(&[&u32s(&[1, 0, 40]), &[0, 1, 0, 0]])));
        let trak = mk(b"trak", &cat(&[&tkhd, &edts, &mdia]));
        let mvex = mk(b"mvex", &full(b"trex", 0, 0, &u32s(&[1, 1, 0, 0, 0])));
        let moov = mk(b"moov", &cat(&[&mvhd, &trak, &mvex]));

        // Le second fragment commence à 110 et non à 90 : un trou de 20.
        (cat(&[&ftyp, &moov]), vec![fragment(10, b"AAAABBBB"), fragment(110, b"CCCCDDDD")])
    }

    /// Un segment : deux échantillons de 40 qui commencent au temps `time`.
    fn fragment(time: u32, payload: &[u8]) -> Vec<u8> {
        let tfhd = full(b"tfhd", 0, 0x020000, &u32s(&[1]));
        let tfdt = full(b"tfdt", 0, 0, &u32s(&[time]));
        // trun : position des données, durée, taille, drapeaux et décalage de chaque échantillon.
        let half = (payload.len() / 2) as u32;
        let moof_len = 8 + 16 + 8 + tfhd.len() + tfdt.len() + 12 + 8 + 32;
        let trun = full(
            b"trun",
            0,
            0x000F01,
            &u32s(&[2, moof_len as u32 + 8, 40, half, 0x0200_0000, 40, 40, half, 0x0101_0000, 0]),
        );
        let moof = mk(b"moof", &cat(&[&full(b"mfhd", 0, 0, &u32s(&[1])), &mk(b"traf", &cat(&[&tfhd, &tfdt, &trun]))]));
        assert_eq!(moof.len(), moof_len);
        cat(&[&moof, &mk(b"mdat", payload)])
    }

    /// Un film de `count` segments de 80 ms qui se suivent sans trou (le premier au temps `first`),
    /// chacun avec `pad` octets de données : l'en-tête de `sample_parts`, puis les segments.
    pub(crate) fn sample_film(count: u32, first: u32, pad: usize) -> (Vec<u8>, Vec<Vec<u8>>) {
        let (header, _) = sample_parts();
        let segments = (0..count)
            .map(|i| {
                let mut payload = vec![b'a' + (i % 26) as u8; pad.max(2) & !1];
                payload[0] = (i >> 8) as u8;
                payload[1] = i as u8;
                fragment(first + i * 80, &payload)
            })
            .collect();
        (header, segments)
    }

    #[test]
    fn sniff_tells_a_playlist_from_a_film() {
        assert_eq!(sniff(b"#EXTM3U\n#EXT-X-VERSION:7"), FileKind::Playlist);
        assert_eq!(sniff(b"\xEF\xBB\xBF\n#EXTM3U"), FileKind::Playlist);
        assert_eq!(sniff(b"\0\0\0\x20ftypiso5"), FileKind::Mp4);
        assert_eq!(sniff(&[0x1A, 0x45, 0xDF, 0xA3, 1, 2, 3, 4]), FileKind::Matroska);
        assert_eq!(sniff(b"<!DOCTYPE html>"), FileKind::Text);
        assert_eq!(sniff(b"{\"error\":1}"), FileKind::Text);
        assert_eq!(sniff(b""), FileKind::Unknown);
    }

    #[test]
    fn a_box_size_near_two_to_the_64_is_refused() {
        // Après une première boîte (at = 8), une taille sur 64 bits (size 1) de 2⁶⁴ − 1 : `at + size`
        // débordait (panique en debug ; tranche à l'envers, donc panique, dans la version de l'iPhone).
        let free = [&8u32.to_be_bytes()[..], b"free"].concat();
        let large = |size: u64| [&free[..], &1u32.to_be_bytes(), b"mdat", &size.to_be_bytes()].concat();
        assert!(children(&large(u64::MAX)).is_err());
        assert!(children(&large(17)).is_err());
        assert_eq!(children(&large(16)).map(|b| b.len()), Ok(2));
        let dir = std::env::temp_dir().join(format!("kaona-fmp4-taille-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("huge.mp4");
        std::fs::write(&path, [large(u64::MAX).as_slice(), &[0u8; 64]].concat()).unwrap();
        let mut file = File::open(&path).unwrap();
        assert!(top_box(&mut file, 8, 88).is_err());
        drop(file);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn defragment_rewrites_in_place() {
        let dir = std::env::temp_dir().join(format!("kaona-fmp4-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("film.mp4");
        let original = sample_file();
        std::fs::write(&path, &original).unwrap();
        assert!(is_fragmented(&path).unwrap());

        let report = defragment(&path).unwrap();
        assert_eq!(report.fragments, 2);
        assert_eq!(report.samples, 4);
        // 4 échantillons de 40, plus le trou de 20 : 180 ; le montage part de 40 - 10 = 30.
        assert_eq!(report.duration_ms, 150);

        let after = std::fs::read(&path).unwrap();
        assert!(!is_fragmented(&path).unwrap());
        let top = children(&after).unwrap();
        let kinds: Vec<String> = top.iter().map(|b| String::from_utf8_lossy(&b.kind).into_owned()).collect();
        assert_eq!(kinds, ["ftyp", "mdat", "moov"]);
        // Les données n'ont pas bougé : seuls les seize octets après ftyp (20 octets) ont changé.
        assert_eq!(&after[..20], &original[..20]);
        assert_eq!(&after[36..original.len()], &original[36..]);

        let moov = children(top[2].body).unwrap();
        assert!(find(&moov, b"mvex").is_none());
        let trak = children(find(&moov, b"trak").unwrap().body).unwrap();
        let elst = children(find(&trak, b"edts").unwrap().body).unwrap();
        assert_eq!(&elst[0].body[4..16], &u32s(&[1, 150, 30])[..]);
        let mdia = children(find(&trak, b"mdia").unwrap().body).unwrap();
        assert_eq!(be32(find(&mdia, b"mdhd").unwrap().body, 16).unwrap(), 180);
        let minf = children(find(&mdia, b"minf").unwrap().body).unwrap();
        let stbl = children(find(&minf, b"stbl").unwrap().body).unwrap();
        // Durées : 40, 60 (40 + le trou), 40, 40.
        assert_eq!(&find(&stbl, b"stts").unwrap().body[4..], &u32s(&[3, 1, 40, 1, 60, 2, 40])[..]);
        assert_eq!(&find(&stbl, b"stss").unwrap().body[4..], &u32s(&[2, 1, 3])[..]);
        assert_eq!(&find(&stbl, b"stsz").unwrap().body[8..], &u32s(&[4, 4, 4, 4, 4])[..]);
        let co64 = find(&stbl, b"co64").unwrap().body;
        let first = be64(co64, 8).unwrap() as usize;
        let second = be64(co64, 16).unwrap() as usize;
        assert_eq!(&after[first..first + 8], b"AAAABBBB");
        assert_eq!(&after[second..second + 8], b"CCCCDDDD");

        // Un fichier coupé net n'est pas touché.
        let cut = dir.join("coupe.mp4");
        std::fs::write(&cut, &original[..original.len() - 5]).unwrap();
        assert!(defragment(&cut).is_err());
        assert_eq!(std::fs::read(&cut).unwrap(), &original[..original.len() - 5]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
