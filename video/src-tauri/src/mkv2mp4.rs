//! Un MKV refait en MP4 ordinaire, sur l'appareil.
//!
//! Hors ligne, sur l'iPhone, le « fichier d'origine » d'un film (le MKV du serveur, téléchargé tel quel à la
//! vitesse du réseau) devient ici un MP4 que le <video> de la page lit : `ftyp · moov · mdat`, le moov en
//! tête pour que le film s'ouvre tout de suite. Rien n'est décodé ni recalculé : une piste vidéo et la piste
//! audio choisie sont recopiées octet pour octet ; les sous-titres restent à côté du film (.vtt).
//!
//! Deux passes sur le fichier, sans jamais le charger en mémoire : la première relève où est chaque image
//! et chaque trame de son (position, taille, temps, image clé), la seconde écrit le MP4 en recopiant les
//! octets, par fenêtres d'une demi-seconde de film (les deux pistes entrelacées). Les tables du moov sont
//! celles de fmp4.rs.
//!
//! Le Matroska pris en charge : tailles inconnues (Segment, Cluster), Void et CRC-32, SimpleBlock et
//! BlockGroup (une image clé n'a pas de ReferenceBlock), les trois laçages (Xiph, EBML, fixe), la
//! compression par en-tête retiré (ContentCompAlgo 3 : les octets retirés sont remis devant chaque
//! trame). Le reste (zlib, chiffrement, codecs que l'iPhone ne lit pas, Dolby Vision autre que 8.x) est
//! refusé avant d'écrire quoi que ce soit (`Failure::Unsupported`) : le serveur fera la conversion.
//!
//! Le temps : le Matroska donne le temps d'affichage de chaque image (arrondi à la milliseconde), le MP4
//! veut le temps de décodage et l'écart jusqu'à l'affichage. Les temps d'affichage d'une vidéo à cadence
//! fixe sont replacés sur leur grille exacte (24000/1001 images par seconde : échelle 24000, 1001 par
//! image) ; le temps de décodage de la n-ième image (dans l'ordre du fichier) est le n-ième temps
//! d'affichage trié, reculé de ce qu'il faut pour ne jamais passer après son affichage, et le montage
//! (`elst`) fait commencer le film à sa première image. Le son : la durée de chaque trame vient de son
//! codec (1024 échantillons en AAC, 1536 en AC-3…), un trou ou un chevauchement des temps du Matroska
//! est rattrapé sur la trame d'avant, et l'amorce que le décodeur jette (`CodecDelay`) est sautée par le
//! montage. Une piste qui commence après l'autre commence par un vide : l'image et le son restent ensemble.
//!
//! Ce module ne dépend que de fmp4.rs, son voisin (copié avec lui dans Kaolu Player).

use super::fmp4;
use std::fs::{self, File};
use std::io::{BufWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::time::Instant;

// --- Ce que l'appelant choisit, et ce qui peut mal tourner ------------------------------------------

/// Les pistes à garder : la n-ième piste vidéo et la n-ième piste audio du fichier, à partir de 1 (dans
/// l'ordre du fichier, celui où Jellyfin les numérote).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Choice {
    pub video: u32,
    pub audio: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Failure {
    /// Ce film ne devient pas un MP4 que l'iPhone lit (codec, compression…) : au serveur de le convertir.
    Unsupported(String),
    /// Le fichier est abîmé ou coupé.
    Broken(String),
    /// Le disque : lecture ou écriture impossible, place qui manque.
    Io(String),
    /// Arrêté par l'appelant (annulé, l'appareil reprend la main) : son message.
    Halted(String),
}

impl From<std::io::Error> for Failure {
    fn from(e: std::io::Error) -> Self {
        if e.kind() == std::io::ErrorKind::UnexpectedEof {
            Failure::Broken("le fichier est coupé".into())
        } else {
            Failure::Io(e.to_string())
        }
    }
}

fn unsupported<T>(text: impl Into<String>) -> Result<T, Failure> {
    Err(Failure::Unsupported(text.into()))
}

fn broken<T>(text: impl Into<String>) -> Result<T, Failure> {
    Err(Failure::Broken(text.into()))
}

/// Ce qui sera écrit, en mots, pour le journal : « HEVC Main 10 3840×2160 (hvc1) », « E-AC-3 6 can. 48 kHz fre ».
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Summary {
    pub video: String,
    pub audio: String,
}

/// Ce qui a été fait.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Report {
    pub summary: Summary,
    pub video_samples: u64,
    pub audio_samples: u64,
    pub duration_ms: u64,
    /// Le poids du MP4.
    pub size: u64,
    /// Le temps de la première passe (relever) et de la seconde (écrire, vérifier).
    pub index_ms: u64,
    pub write_ms: u64,
    /// Ce qui mérite d'être dit (trous de son rattrapés, cadence variable…).
    pub notes: Vec<String>,
}

/// Où en est la conversion, en millièmes : appelé souvent ; une erreur rendue l'arrête (annulation).
pub type Tick<'a> = &'a mut dyn FnMut(u32) -> Result<(), Failure>;

// --- Lire le Matroska --------------------------------------------------------------------------------

const EBML: u32 = 0x1A45_DFA3;
const DOC_TYPE: u32 = 0x4282;
const DOC_READ_VERSION: u32 = 0x4285;
const MAX_ID_LENGTH: u32 = 0x42F2;
const MAX_SIZE_LENGTH: u32 = 0x42F3;
const SEGMENT: u32 = 0x1853_8067;
const INFO: u32 = 0x1549_A966;
const TIMESTAMP_SCALE: u32 = 0x2A_D7B1;
const TRACKS: u32 = 0x1654_AE6B;
const TRACK_ENTRY: u32 = 0xAE;
const TRACK_NUMBER: u32 = 0xD7;
const TRACK_TYPE: u32 = 0x83;
const DEFAULT_DURATION: u32 = 0x23_E383;
const TRACK_TIMESTAMP_SCALE: u32 = 0x23_314F;
const LANGUAGE: u32 = 0x22_B59C;
const LANGUAGE_BCP47: u32 = 0x22_B59D;
const CODEC_ID: u32 = 0x86;
const CODEC_PRIVATE: u32 = 0x63A2;
const CODEC_DELAY: u32 = 0x56AA;
const VIDEO: u32 = 0xE0;
const FLAG_INTERLACED: u32 = 0x9A;
const PIXEL_WIDTH: u32 = 0xB0;
const PIXEL_HEIGHT: u32 = 0xBA;
const DISPLAY_WIDTH: u32 = 0x54B0;
const DISPLAY_HEIGHT: u32 = 0x54BA;
const DISPLAY_UNIT: u32 = 0x54B2;
const COLOUR: u32 = 0x55B0;
const MATRIX: u32 = 0x55B1;
const RANGE: u32 = 0x55B9;
const TRANSFER: u32 = 0x55BA;
const PRIMARIES: u32 = 0x55BB;
const MAX_CLL: u32 = 0x55BC;
const MAX_FALL: u32 = 0x55BD;
const MASTERING: u32 = 0x55D0;
const AUDIO: u32 = 0xE1;
const SAMPLING_FREQUENCY: u32 = 0xB5;
const OUTPUT_SAMPLING_FREQUENCY: u32 = 0x78B5;
const CHANNELS: u32 = 0x9F;
const BIT_DEPTH: u32 = 0x6264;
const CONTENT_ENCODINGS: u32 = 0x6D80;
const CONTENT_ENCODING: u32 = 0x6240;
const CONTENT_ENCODING_SCOPE: u32 = 0x5032;
const CONTENT_ENCODING_TYPE: u32 = 0x5033;
const CONTENT_COMPRESSION: u32 = 0x5034;
const CONTENT_COMP_ALGO: u32 = 0x4254;
const CONTENT_COMP_SETTINGS: u32 = 0x4255;
const BLOCK_ADDITION_MAPPING: u32 = 0x41E4;
const BLOCK_ADD_ID_TYPE: u32 = 0x41E7;
const BLOCK_ADD_ID_EXTRA_DATA: u32 = 0x41ED;
const CLUSTER: u32 = 0x1F43_B675;
const CLUSTER_TIMESTAMP: u32 = 0xE7;
const SIMPLE_BLOCK: u32 = 0xA3;
const BLOCK_GROUP: u32 = 0xA0;
const BLOCK: u32 = 0xA1;
const REFERENCE_BLOCK: u32 = 0xFB;
const ENCRYPTED_BLOCK: u32 = 0xAF;
const VOID: u32 = 0xEC;
const CRC32: u32 = 0xBF;
/// Les enfants possibles d'un Cluster : un Cluster de taille inconnue finit au premier élément qui n'en est pas un.
const CLUSTER_KIDS: [u32; 9] = [CLUSTER_TIMESTAMP, 0x5854, 0xA7, 0xAB, SIMPLE_BLOCK, BLOCK_GROUP, ENCRYPTED_BLOCK, VOID, CRC32];
/// Les types de BlockAddIDType qui portent la configuration Dolby Vision (dvcC, dvvC).
const DVCC: u64 = 0x6476_6343;
const DVVC: u64 = 0x6476_7643;

/// Ce que la lecture garde du fichier en mémoire : une page, relue ailleurs quand il faut.
const PAGE: usize = 256 * 1024;

struct Src {
    file: File,
    len: u64,
    buf: Vec<u8>,
    at: u64,
    n: usize,
}

impl Src {
    fn open(path: &Path) -> Result<Src, Failure> {
        let file = File::open(path)?;
        let len = file.metadata()?.len();
        Ok(Src { file, len, buf: vec![0; PAGE], at: 0, n: 0 })
    }

    /// Jusqu'à `n` octets à partir de `pos` (moins près de la fin du fichier) ; `n` ≤ PAGE.
    fn peek(&mut self, pos: u64, n: usize) -> Result<&[u8], Failure> {
        let n = n.min(PAGE);
        let have = pos >= self.at && pos + n as u64 <= self.at + self.n as u64;
        let at_end = pos >= self.at && pos <= self.at + self.n as u64 && self.at + self.n as u64 >= self.len;
        if !have && !at_end {
            self.file.seek(SeekFrom::Start(pos))?;
            let mut got = 0;
            while got < PAGE {
                let k = self.file.read(&mut self.buf[got..])?;
                if k == 0 {
                    break;
                }
                got += k;
            }
            self.at = pos;
            self.n = got;
        }
        let from = ((pos - self.at) as usize).min(self.n);
        Ok(&self.buf[from..(from + n).min(self.n)])
    }

    /// Exactement `out.len()` octets à `pos`, lus directement (au-delà d'une page).
    fn read_at(&mut self, pos: u64, out: &mut [u8]) -> Result<(), Failure> {
        if out.len() <= PAGE {
            let got = self.peek(pos, out.len())?;
            if got.len() < out.len() {
                return broken("le fichier est coupé");
            }
            out.copy_from_slice(got);
            return Ok(());
        }
        self.file.seek(SeekFrom::Start(pos))?;
        self.file.read_exact(out)?;
        Ok(())
    }
}

/// La longueur d'un entier EBML d'après son premier octet (1 à 8), 0 s'il n'en est pas un.
fn vint_len(first: u8) -> usize {
    if first == 0 {
        0
    } else {
        first.leading_zeros() as usize + 1
    }
}

/// Un identifiant d'élément (1 à 4 octets, bits de longueur compris) et sa longueur.
fn read_id(b: &[u8]) -> Option<(u32, usize)> {
    let len = vint_len(*b.first()?);
    if len == 0 || len > 4 || b.len() < len {
        return None;
    }
    Some((b[..len].iter().fold(0u32, |v, &x| (v << 8) | x as u32), len))
}

/// Un entier EBML (1 à 8 octets, sans ses bits de longueur), et sa longueur.
fn read_vint(b: &[u8]) -> Option<(u64, usize)> {
    let len = vint_len(*b.first()?);
    if len == 0 || b.len() < len {
        return None;
    }
    let mut v = (b[0] as u64) & (0xFFu64 >> len);
    for &x in &b[1..len] {
        v = (v << 8) | x as u64;
    }
    Some((v, len))
}

/// Une taille d'élément : sa valeur, ou rien si elle est « inconnue » (tous ses bits à 1), et sa longueur.
fn read_size(b: &[u8]) -> Option<(Option<u64>, usize)> {
    let (v, len) = read_vint(b)?;
    let all = (1u64 << (7 * len)) - 1;
    Some((if v == all { None } else { Some(v) }, len))
}

/// L'en-tête d'un élément lu dans le fichier : son identifiant, où commencent ses données et leur taille
/// (rien : inconnue).
#[derive(Clone, Copy, Debug)]
struct El {
    id: u32,
    data: u64,
    size: Option<u64>,
}

impl El {
    fn end(&self) -> Option<u64> {
        self.size.map(|s| self.data + s)
    }
}

/// L'élément qui commence à `pos`, ou rien à la fin du fichier (ou s'il n'en est arrivé qu'un bout : un
/// téléchargement en cours) ; une erreur si ce n'en est pas un.
fn element(src: &mut Src, pos: u64) -> Result<Option<El>, Failure> {
    let head = src.peek(pos, 12)?;
    let Some(&first) = head.first() else { return Ok(None) };
    let a = vint_len(first);
    if a == 0 || a > 4 {
        return broken(format!("élément illisible à l'octet {pos}"));
    }
    if head.len() <= a {
        return Ok(None);
    }
    let b = vint_len(head[a]);
    if b == 0 {
        return broken(format!("taille illisible à l'octet {pos}"));
    }
    if head.len() < a + b {
        return Ok(None);
    }
    let (Some((id, _)), Some((size, _))) = (read_id(head), read_size(&head[a..])) else { return broken(format!("élément illisible à l'octet {pos}")) };
    Ok(Some(El { id, data: pos + (a + b) as u64, size }))
}

/// Les éléments d'un tampon (le contenu d'un élément maître lu en entier : Info, une piste…).
fn kids(data: &[u8]) -> Result<Vec<(u32, &[u8])>, Failure> {
    let mut out = Vec::new();
    let mut at = 0usize;
    while at < data.len() {
        let Some((id, a)) = read_id(&data[at..]) else { return broken("élément illisible dans l'en-tête du film") };
        let Some((size, b)) = read_size(&data[at + a..]) else { return broken("taille illisible dans l'en-tête du film") };
        let start = at + a + b;
        let end = match size {
            Some(s) if start as u64 + s <= data.len() as u64 => start + s as usize,
            Some(_) => return broken("élément qui dépasse son parent dans l'en-tête du film"),
            None => data.len(),
        };
        out.push((id, &data[start..end]));
        at = end;
    }
    Ok(out)
}

fn uint(b: &[u8]) -> u64 {
    b.iter().take(8).fold(0u64, |v, &x| (v << 8) | x as u64)
}

fn float(b: &[u8]) -> f64 {
    match b.len() {
        4 => f32::from_be_bytes([b[0], b[1], b[2], b[3]]) as f64,
        8 => f64::from_be_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]),
        _ => 0.0,
    }
}

fn text(b: &[u8]) -> String {
    String::from_utf8_lossy(b).trim_end_matches('\0').trim().to_string()
}

fn first<'a>(list: &[(u32, &'a [u8])], id: u32) -> Option<&'a [u8]> {
    list.iter().find(|(i, _)| *i == id).map(|(_, b)| *b)
}

/// Les couleurs d'une piste vidéo (Matroska `Colour`), pour les boîtes `colr`, `mdcv` et `clli`.
#[derive(Clone, Debug, Default, PartialEq)]
struct Colour {
    matrix: Option<u64>,
    transfer: Option<u64>,
    primaries: Option<u64>,
    range: Option<u64>,
    max_cll: Option<u64>,
    max_fall: Option<u64>,
    /// R x y, G x y, B x y, point blanc x y, luminance max, min.
    mastering: Option<[f64; 10]>,
}

/// Une piste du fichier (`TrackEntry`), ce qui en sert ici.
#[derive(Clone, Debug, Default)]
struct TrackEntry {
    number: u64,
    kind: u64,
    codec: String,
    private: Vec<u8>,
    /// En nanosecondes ; 0 : non dite.
    default_duration: u64,
    /// Ce que le décodeur jette au début (AAC : 1024 échantillons d'amorce), en nanosecondes : à retirer
    /// du temps de chaque trame pour avoir son temps d'écoute.
    codec_delay: u64,
    language: String,
    track_scale: f64,
    width: u32,
    height: u32,
    display_w: u32,
    display_h: u32,
    display_unit: u64,
    interlaced: u64,
    colour: Colour,
    rate: f64,
    out_rate: f64,
    channels: u32,
    bits: u32,
    /// Les octets retirés du début de chaque trame (compression par en-tête retiré), à remettre.
    strip: Vec<u8>,
    /// Une compression ou un chiffrement qu'on ne sait pas défaire.
    encoding: Option<String>,
    /// La configuration Dolby Vision (`dvcC` ou `dvvC`, 24 octets).
    dovi: Option<Vec<u8>>,
}

fn parse_track(body: &[u8]) -> Result<TrackEntry, Failure> {
    let mut t = TrackEntry { language: "eng".into(), track_scale: 1.0, rate: 8000.0, channels: 1, ..TrackEntry::default() };
    let mut bcp47 = String::new();
    for (id, b) in kids(body)? {
        match id {
            TRACK_NUMBER => t.number = uint(b),
            TRACK_TYPE => t.kind = uint(b),
            CODEC_ID => t.codec = text(b),
            CODEC_PRIVATE => t.private = b.to_vec(),
            DEFAULT_DURATION => t.default_duration = uint(b),
            CODEC_DELAY => t.codec_delay = uint(b),
            TRACK_TIMESTAMP_SCALE => t.track_scale = float(b),
            LANGUAGE => t.language = text(b),
            LANGUAGE_BCP47 => bcp47 = text(b),
            VIDEO => {
                for (id, b) in kids(b)? {
                    match id {
                        PIXEL_WIDTH => t.width = uint(b) as u32,
                        PIXEL_HEIGHT => t.height = uint(b) as u32,
                        DISPLAY_WIDTH => t.display_w = uint(b) as u32,
                        DISPLAY_HEIGHT => t.display_h = uint(b) as u32,
                        DISPLAY_UNIT => t.display_unit = uint(b),
                        FLAG_INTERLACED => t.interlaced = uint(b),
                        COLOUR => t.colour = parse_colour(b)?,
                        _ => {}
                    }
                }
            }
            AUDIO => {
                for (id, b) in kids(b)? {
                    match id {
                        SAMPLING_FREQUENCY => t.rate = float(b),
                        OUTPUT_SAMPLING_FREQUENCY => t.out_rate = float(b),
                        CHANNELS => t.channels = uint(b) as u32,
                        BIT_DEPTH => t.bits = uint(b) as u32,
                        _ => {}
                    }
                }
            }
            CONTENT_ENCODINGS => parse_encodings(b, &mut t)?,
            BLOCK_ADDITION_MAPPING => {
                let list = kids(b)?;
                let kind = first(&list, BLOCK_ADD_ID_TYPE).map(uint).unwrap_or(0);
                if kind == DVCC || kind == DVVC {
                    t.dovi = first(&list, BLOCK_ADD_ID_EXTRA_DATA).map(|d| d.to_vec());
                }
            }
            _ => {}
        }
    }
    if !bcp47.is_empty() {
        t.language = iso639_from_bcp47(&bcp47);
    }
    Ok(t)
}

fn parse_colour(b: &[u8]) -> Result<Colour, Failure> {
    let mut c = Colour::default();
    for (id, b) in kids(b)? {
        match id {
            MATRIX => c.matrix = Some(uint(b)),
            TRANSFER => c.transfer = Some(uint(b)),
            PRIMARIES => c.primaries = Some(uint(b)),
            RANGE => c.range = Some(uint(b)),
            MAX_CLL => c.max_cll = Some(uint(b)),
            MAX_FALL => c.max_fall = Some(uint(b)),
            MASTERING => {
                let mut m = [f64::NAN; 10];
                for (id, b) in kids(b)? {
                    if (0x55D1..=0x55DA).contains(&id) {
                        m[(id - 0x55D1) as usize] = float(b);
                    }
                }
                if m.iter().all(|v| v.is_finite()) {
                    c.mastering = Some(m);
                }
            }
            _ => {}
        }
    }
    Ok(c)
}

/// `ContentEncodings` : la compression par en-tête retiré se défait (les octets sont remis devant chaque
/// trame) ; tout le reste (zlib, bzlib, lzo, chiffrement, plusieurs encodages) ne se lit pas ici.
fn parse_encodings(b: &[u8], t: &mut TrackEntry) -> Result<(), Failure> {
    let list: Vec<_> = kids(b)?.into_iter().filter(|(id, _)| *id == CONTENT_ENCODING).collect();
    if list.len() > 1 {
        t.encoding = Some("plusieurs encodages de trames".into());
        return Ok(());
    }
    for (_, b) in list {
        let parts = kids(b)?;
        let kind = first(&parts, CONTENT_ENCODING_TYPE).map(uint).unwrap_or(0);
        let scope = first(&parts, CONTENT_ENCODING_SCOPE).map(uint).unwrap_or(1);
        if kind != 0 {
            t.encoding = Some("trames chiffrées".into());
            continue;
        }
        let compression = kids(first(&parts, CONTENT_COMPRESSION).unwrap_or(&[]))?;
        let algo = first(&compression, CONTENT_COMP_ALGO).map(uint).unwrap_or(0);
        if algo != 3 {
            t.encoding = Some(format!("trames compressées ({})", ["zlib", "bzlib", "lzo1x"].get(algo as usize).unwrap_or(&"inconnu")));
            continue;
        }
        let settings = first(&compression, CONTENT_COMP_SETTINGS).unwrap_or(&[]).to_vec();
        if scope & 2 != 0 {
            // La configuration du codec a, elle aussi, perdu ces octets.
            let mut private = settings.clone();
            private.extend_from_slice(&t.private);
            t.private = private;
        }
        if scope & 1 != 0 {
            t.strip = settings;
        }
    }
    Ok(())
}

/// Le code ISO 639-2 d'une langue dite en BCP 47 (« fr », « fr-CA », « pt-BR ») : les plus courantes.
fn iso639_from_bcp47(tag: &str) -> String {
    let main = tag.split(['-', '_']).next().unwrap_or("").to_ascii_lowercase();
    if main.len() == 3 {
        return main;
    }
    const MAP: [(&str, &str); 40] = [
        ("fr", "fra"), ("en", "eng"), ("de", "deu"), ("es", "spa"), ("it", "ita"), ("pt", "por"), ("ja", "jpn"), ("zh", "zho"),
        ("ko", "kor"), ("ru", "rus"), ("nl", "nld"), ("sv", "swe"), ("no", "nor"), ("nb", "nob"), ("nn", "nno"), ("da", "dan"),
        ("fi", "fin"), ("pl", "pol"), ("cs", "ces"), ("sk", "slk"), ("hu", "hun"), ("ro", "ron"), ("el", "ell"), ("tr", "tur"),
        ("ar", "ara"), ("he", "heb"), ("hi", "hin"), ("th", "tha"), ("vi", "vie"), ("id", "ind"), ("uk", "ukr"), ("bg", "bul"),
        ("hr", "hrv"), ("sr", "srp"), ("sl", "slv"), ("ca", "cat"), ("eu", "eus"), ("gl", "glg"), ("fa", "fas"), ("ms", "msa"),
    ];
    MAP.iter().find(|(a, _)| *a == main).map(|(_, b)| b.to_string()).unwrap_or_else(|| "und".into())
}

/// Le code ISO 639-2/T (celui du MP4) d'un code ISO 639-2/B (celui de bien des Matroska : « fre », « ger »).
fn iso639_t(code: &str) -> String {
    let code = code.to_ascii_lowercase();
    const B_TO_T: [(&str, &str); 20] = [
        ("fre", "fra"), ("ger", "deu"), ("chi", "zho"), ("dut", "nld"), ("cze", "ces"), ("gre", "ell"), ("per", "fas"), ("rum", "ron"),
        ("slo", "slk"), ("arm", "hye"), ("baq", "eus"), ("bur", "mya"), ("geo", "kat"), ("ice", "isl"), ("mac", "mkd"), ("mao", "mri"),
        ("may", "msa"), ("tib", "bod"), ("wel", "cym"), ("alb", "sqi"),
    ];
    let code = B_TO_T.iter().find(|(b, _)| *b == code).map(|(_, t)| t.to_string()).unwrap_or(code);
    if code.len() == 3 && code.bytes().all(|c| c.is_ascii_lowercase()) {
        code
    } else {
        "und".into()
    }
}

// --- Les codecs ------------------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq)]
enum VideoKind {
    Avc,
    Hevc,
}

/// La piste vidéo telle qu'elle sera écrite.
#[derive(Clone, Debug)]
struct VideoOut {
    kind: VideoKind,
    /// Le contenu de `avcC` ou de `hvcC`.
    config: Vec<u8>,
    /// La longueur des tailles de NAL dans les images (1, 2 ou 4).
    nal_len: usize,
    /// `hvcC` sans VPS, SPS ou PPS : ils seront pris dans la première image clé.
    arrays_from_keyframe: bool,
    width: u32,
    height: u32,
    /// Le rapport des pixels (`pasp`), quand ils ne sont pas carrés.
    pasp: Option<(u32, u32)>,
    colour: Colour,
    summary: String,
}

/// La piste audio telle qu'elle sera écrite.
#[derive(Clone, Debug)]
struct AudioOut {
    kind: AudioKind,
    /// L'échelle de temps (`mdhd`) : la fréquence d'échantillonnage.
    rate: u32,
    channels: u16,
    bits: u16,
    /// Les échantillons de chaque trame, quand ils ne changent pas ; 0 : lus dans chaque trame.
    frame: u32,
    summary: String,
}

#[derive(Clone, Debug, PartialEq)]
enum AudioKind {
    /// L'AudioSpecificConfig.
    Aac(Vec<u8>),
    Ac3,
    Eac3,
    Mp3,
    /// Le bloc STREAMINFO (34 octets).
    Flac(Vec<u8>),
    /// L'ALACSpecificConfig (24 octets).
    Alac(Vec<u8>),
}

fn video_out(t: &TrackEntry) -> Result<VideoOut, Failure> {
    if t.width == 0 || t.height == 0 {
        return broken("piste vidéo sans dimensions");
    }
    // Le MP4 dit la taille d'une image sur 16 bits ; l'iPhone n'en décode pas d'aussi grandes.
    if t.width > 0xFFFF || t.height > 0xFFFF {
        return unsupported(format!("image de {}×{}", t.width, t.height));
    }
    if t.interlaced == 1 {
        return unsupported("image entrelacée");
    }
    let p = &t.private;
    let (kind, nal_len, name, mut arrays_from_keyframe) = match t.codec.as_str() {
        "V_MPEG4/ISO/AVC" => {
            if p.len() < 7 || p[0] != 1 || p[5] & 0x1F == 0 {
                return unsupported("H.264 sans configuration avcC");
            }
            let profile = match p[1] {
                66 => "Baseline",
                77 => "Main",
                100 => "High",
                110 => return unsupported("H.264 High 10 (l’iPhone ne le décode pas)"),
                122 | 244 => return unsupported("H.264 4:2:2 ou 4:4:4"),
                other => return unsupported(format!("H.264 profil {other}")),
            };
            (VideoKind::Avc, (p[4] & 3) as usize + 1, format!("H.264 {profile}"), false)
        }
        "V_MPEGH/ISO/HEVC" => {
            if p.len() < 23 || p.starts_with(&[0, 0, 1]) || p.starts_with(&[0, 0, 0, 1]) {
                return unsupported("HEVC sans configuration hvcC");
            }
            let profile = p[1] & 0x1F;
            let compat = u32::from_be_bytes([p[2], p[3], p[4], p[5]]);
            // Main (1) ou Main 10 (2), dit par le profil ou par ses drapeaux de compatibilité.
            let main10 = profile == 2 || (profile != 1 && compat & (1 << (31 - 2)) != 0);
            let main = profile == 1 || (profile != 2 && compat & (1 << (31 - 1)) != 0);
            if !main && !main10 {
                return unsupported(format!("HEVC profil {profile}"));
            }
            if p[16] & 3 != 1 {
                return unsupported("HEVC en 4:2:2 ou 4:4:4");
            }
            let depth = (p[17] & 7) + 8;
            if depth != 8 && depth != 10 {
                return unsupported(format!("HEVC {depth} bits"));
            }
            let arrays = hevc_arrays(p)?;
            let missing = [32u8, 33, 34].iter().any(|k| !arrays.iter().any(|(kind, n)| kind & 0x3F == *k && !n.is_empty()));
            (VideoKind::Hevc, (p[21] & 3) as usize + 1, format!("HEVC {}", if main10 && depth == 10 { "Main 10" } else { "Main" }), missing)
        }
        "V_MS/VFW/FOURCC" => return unsupported("vidéo à la manière d’un AVI (VFW)"),
        other => return unsupported(format!("vidéo {}", other.trim_start_matches("V_"))),
    };
    if nal_len == 3 {
        return broken("taille de NAL sur 3 octets");
    }
    let hdr = match t.colour.transfer {
        Some(16) => " PQ",
        Some(18) => " HLG",
        _ => "",
    };
    let mut summary = format!("{name} {}×{}{hdr} ({})", t.width, t.height, if kind == VideoKind::Avc { "avc1" } else { "hvc1" });
    if let Some(dv) = &t.dovi {
        if kind == VideoKind::Avc {
            return unsupported("Dolby Vision sur H.264");
        }
        let (profile, compat) = dovi_profile(dv).ok_or(Failure::Broken("configuration Dolby Vision illisible".into()))?;
        // Profil 8 sur une image de base HDR10 (1), SDR (2), HLG (4) ou BT.2100 (6) : l'image de base est
        // écrite comme un HEVC ordinaire, comme le fait le serveur pour l'iPhone ; le RPU reste dans les
        // images (un décodeur HEVC l'ignore). Les autres profils n'ont pas d'image de base lisible seule.
        if profile != 8 || ![1, 2, 4, 6].contains(&compat) {
            return unsupported(format!("Dolby Vision profil {profile}"));
        }
        summary.push_str(&format!(", Dolby Vision 8.{compat} lu par son image de base"));
    }
    if kind == VideoKind::Avc {
        arrays_from_keyframe = false;
    } else if arrays_from_keyframe {
        summary.push_str(", paramètres pris dans la première image clé");
    }
    let pasp = pixel_aspect(t);
    if let Some((h, v)) = pasp {
        summary.push_str(&format!(", pixels {h}:{v}"));
    }
    Ok(VideoOut { kind, config: t.private.clone(), nal_len, arrays_from_keyframe, width: t.width, height: t.height, pasp, colour: t.colour.clone(), summary })
}

/// Le profil Dolby Vision et l'image de base compatible, d'après la configuration (`dvcC`, `dvvC`).
fn dovi_profile(record: &[u8]) -> Option<(u8, u8)> {
    if record.len() < 5 {
        return None;
    }
    Some(((record[2] >> 1) & 0x7F, record[4] >> 4))
}

/// Le rapport des pixels, d'après la taille d'affichage : (horizontal, vertical), réduit.
fn pixel_aspect(t: &TrackEntry) -> Option<(u32, u32)> {
    if t.display_w == 0 || t.display_h == 0 || !(t.display_unit == 0 || t.display_unit == 3) {
        return None;
    }
    if t.display_unit == 0 && t.display_w == t.width && t.display_h == t.height {
        return None;
    }
    let h = t.display_w as u64 * t.height as u64;
    let v = t.display_h as u64 * t.width as u64;
    let g = gcd(h, v);
    let (h, v) = (h / g, v / g);
    if h == v {
        return None;
    }
    // Réduit encore si les nombres sont grands (le MP4 les veut sur 32 bits).
    let k = (h.max(v) / u32::MAX as u64) + 1;
    let (h, v) = ((h / k) as u32, (v / k) as u32);
    // Si peu carrés que l'un des deux tombe à zéro (une taille d'affichage abîmée) : carrés.
    if h == 0 || v == 0 {
        return None;
    }
    Some((h, v))
}

fn gcd(a: u64, b: u64) -> u64 {
    if b == 0 {
        a.max(1)
    } else {
        gcd(b, a % b)
    }
}

/// Les tableaux de `hvcC` : (octet de type, et l'unité NAL) pour chaque NAL.
fn hevc_arrays(hvcc: &[u8]) -> Result<Vec<(u8, Vec<u8>)>, Failure> {
    let mut out = Vec::new();
    let count = *hvcc.get(22).unwrap_or(&0) as usize;
    let mut at = 23;
    for _ in 0..count {
        let Some(head) = hvcc.get(at..at + 3) else { return broken("hvcC tronqué") };
        let (kind, n) = (head[0], u16::from_be_bytes([head[1], head[2]]) as usize);
        at += 3;
        for _ in 0..n {
            let Some(len) = hvcc.get(at..at + 2).map(|l| u16::from_be_bytes([l[0], l[1]]) as usize) else { return broken("hvcC tronqué") };
            let Some(nal) = hvcc.get(at + 2..at + 2 + len) else { return broken("hvcC tronqué") };
            out.push((kind, nal.to_vec()));
            at += 2 + len;
        }
    }
    Ok(out)
}

/// `hvcC` pour une entrée `hvc1` : les tableaux de VPS, SPS et PPS marqués complets (comme ffmpeg), et
/// ceux qui manquent pris dans la première image clé (`keyframe`, ses NAL précédés de leur taille).
fn hvcc_for_hvc1(hvcc: &[u8], keyframe: Option<&[u8]>, nal_len: usize) -> Result<Vec<u8>, Failure> {
    let mut arrays: Vec<(u8, Vec<Vec<u8>>)> = Vec::new();
    for (kind, nal) in hevc_arrays(hvcc)? {
        match arrays.iter_mut().find(|(k, _)| k & 0x3F == kind & 0x3F) {
            Some((_, list)) => list.push(nal),
            None => arrays.push((kind, vec![nal])),
        }
    }
    if let Some(frame) = keyframe {
        let mut at = 0usize;
        while at + nal_len <= frame.len() {
            let len = frame[at..at + nal_len].iter().fold(0usize, |v, &x| (v << 8) | x as usize);
            let Some(nal) = frame.get(at + nal_len..at + nal_len + len) else { break };
            let kind = nal.first().map(|b| (b >> 1) & 0x3F).unwrap_or(0);
            if (32..=34).contains(&kind) && !arrays.iter().any(|(k, list)| k & 0x3F == kind && list.iter().any(|n| n == nal)) {
                match arrays.iter_mut().find(|(k, _)| k & 0x3F == kind) {
                    Some((_, list)) => list.push(nal.to_vec()),
                    None => arrays.push((kind, vec![nal.to_vec()])),
                }
            }
            at += nal_len + len;
        }
    }
    for kind in [32u8, 33, 34] {
        if !arrays.iter().any(|(k, list)| k & 0x3F == kind && !list.is_empty()) {
            return unsupported("HEVC sans VPS, SPS ou PPS");
        }
    }
    // Les paramètres d'abord (VPS, SPS, PPS), puis le reste (SEI), dans leur ordre.
    arrays.sort_by_key(|(k, _)| match k & 0x3F {
        32 => 0,
        33 => 1,
        34 => 2,
        _ => 3,
    });
    let mut out = hvcc[..22].to_vec();
    out.push(arrays.len() as u8);
    for (kind, list) in &arrays {
        let complete = if (32..=34).contains(&(kind & 0x3F)) { 0x80 } else { 0 };
        out.push(complete | (kind & 0x3F));
        // Leurs nombres et leurs tailles tiennent sur 16 bits dans hvcC.
        let Ok(count) = u16::try_from(list.len()) else { return broken("hvcC démesuré") };
        out.extend_from_slice(&count.to_be_bytes());
        for nal in list {
            let Ok(len) = u16::try_from(nal.len()) else { return broken("paramètre HEVC de plus de 64 Ko") };
            out.extend_from_slice(&len.to_be_bytes());
            out.extend_from_slice(nal);
        }
    }
    Ok(out)
}

const AAC_RATES: [u32; 13] = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

/// Ce que dit une AudioSpecificConfig : (type d'objet, fréquence du cœur, configuration des canaux,
/// échantillons par trame).
fn aac_config(asc: &[u8]) -> Option<(u32, u32, u32, u32)> {
    let mut bits = Bits::new(asc);
    let object = |bits: &mut Bits| -> Option<u32> {
        let o = bits.take(5)?;
        if o == 31 {
            Some(32 + bits.take(6)?)
        } else {
            Some(o)
        }
    };
    let rate = |bits: &mut Bits| -> Option<u32> {
        let i = bits.take(4)?;
        if i == 15 {
            bits.take(24)
        } else {
            AAC_RATES.get(i as usize).copied()
        }
    };
    let mut aot = object(&mut bits)?;
    let core = rate(&mut bits)?;
    let channels = bits.take(4)?;
    if aot == 5 || aot == 29 {
        // SBR (et PS) signalés explicitement : la fréquence de sortie, puis le vrai type d'objet.
        rate(&mut bits)?;
        aot = object(&mut bits)?;
    }
    // GASpecificConfig : frameLengthFlag, 1024 ou 960 échantillons.
    let frame = if [1, 2, 3, 4, 6, 7, 17, 19, 20, 21, 22, 23].contains(&aot) && bits.take(1)? == 1 { 960 } else { 1024 };
    Some((aot, core, channels, frame))
}

/// L'AudioSpecificConfig d'une piste AAC qui n'en porte pas (anciens noms « A_AAC/MPEG4/LC/SBR »…),
/// faite comme la fait ffmpeg.
fn aac_config_from_name(t: &TrackEntry) -> Option<Vec<u8>> {
    let name = t.codec.as_str();
    let profile = if name.contains("MAIN") {
        1
    } else if name.contains("SSR") {
        3
    } else if name.contains("LC") || name == "A_AAC" {
        2
    } else {
        return None;
    };
    let index = |rate: f64| AAC_RATES.iter().position(|&r| r as f64 <= rate).unwrap_or(AAC_RATES.len() - 1) as u8;
    let sri = index(t.rate);
    let mut asc = vec![(profile << 3) | ((sri & 0x0E) >> 1), ((sri & 1) << 7) | ((t.channels.min(15) as u8) << 3)];
    if name.contains("SBR") {
        let out = index(if t.out_rate > 0.0 { t.out_rate } else { t.rate * 2.0 });
        asc.extend_from_slice(&[0x56, 0xE5, 0x80 | (out << 3)]);
    }
    Some(asc)
}

fn audio_out(t: &TrackEntry) -> Result<AudioOut, Failure> {
    let lang = iso639_t(&t.language);
    let rate = t.rate.round().max(0.0) as u32;
    let channels = t.channels.clamp(1, 64) as u16;
    let mut out = match t.codec.as_str() {
        c if c.starts_with("A_AAC") => {
            let asc = if t.private.len() >= 2 { t.private.clone() } else { aac_config_from_name(t).ok_or(Failure::Unsupported(format!("AAC « {c} »")))? };
            let (aot, core, config, frame) = aac_config(&asc).ok_or(Failure::Broken("configuration AAC illisible".into()))?;
            if ![1, 2, 3, 4, 5, 29].contains(&aot) {
                return unsupported(format!("AAC type d’objet {aot}"));
            }
            let ch = match config {
                1..=6 => config as u16,
                7 => 8,
                _ => channels,
            };
            let name = match aot {
                5 => "HE-AAC",
                29 => "HE-AAC v2",
                _ => "AAC",
            };
            AudioOut { kind: AudioKind::Aac(asc), rate: core, channels: ch, bits: 16, frame, summary: name.into() }
        }
        "A_AC3" | "A_AC3/BSID9" | "A_AC3/BSID10" => AudioOut { kind: AudioKind::Ac3, rate, channels, bits: 16, frame: 1536, summary: "AC-3".into() },
        "A_EAC3" => AudioOut { kind: AudioKind::Eac3, rate, channels, bits: 16, frame: 0, summary: "E-AC-3".into() },
        "A_MPEG/L3" => AudioOut { kind: AudioKind::Mp3, rate, channels, bits: 16, frame: if rate >= 32000 { 1152 } else { 576 }, summary: "MP3".into() },
        "A_FLAC" => {
            // « fLaC », puis les blocs de métadonnées : STREAMINFO d'abord (34 octets).
            let p = &t.private;
            let at = if p.starts_with(b"fLaC") { 4 } else { 0 };
            let Some(info) = p.get(at + 4..at + 4 + 34) else { return broken("FLAC sans STREAMINFO") };
            if p[at] & 0x7F != 0 {
                return broken("FLAC sans STREAMINFO");
            }
            let packed = u64::from_be_bytes([info[10], info[11], info[12], info[13], info[14], info[15], info[16], info[17]]);
            let flac_rate = (packed >> 44) as u32;
            let flac_channels = ((packed >> 41) & 7) as u16 + 1;
            let flac_bits = ((packed >> 36) & 31) as u16 + 1;
            AudioOut { kind: AudioKind::Flac(info.to_vec()), rate: flac_rate, channels: flac_channels, bits: flac_bits, frame: 0, summary: "FLAC".into() }
        }
        "A_ALAC" => {
            let p = &t.private;
            // L'ALACSpecificConfig (24 octets), parfois précédée de l'en-tête de la boîte « alac » (12 octets).
            let config = if p.len() >= 36 && &p[4..8] == b"alac" { &p[12..36] } else if p.len() >= 24 { &p[..24] } else { return broken("ALAC sans configuration") };
            let frame = u32::from_be_bytes([config[0], config[1], config[2], config[3]]);
            let alac_rate = u32::from_be_bytes([config[20], config[21], config[22], config[23]]);
            if frame == 0 || alac_rate == 0 {
                return broken("configuration ALAC illisible");
            }
            AudioOut { kind: AudioKind::Alac(config.to_vec()), rate: alac_rate, channels: config[9].max(1) as u16, bits: config[5] as u16, frame, summary: "ALAC".into() }
        }
        "A_OPUS" => return unsupported("son Opus (l’iPhone ne le lit pas sûrement dans un MP4)"),
        c if c.starts_with("A_DTS") => return unsupported("son DTS"),
        "A_TRUEHD" | "A_MLP" => return unsupported("son TrueHD"),
        c => return unsupported(format!("son {}", c.trim_start_matches("A_"))),
    };
    if out.rate == 0 {
        return broken("piste audio sans fréquence");
    }
    // Sous 1 kHz ou au-delà de 1 MHz : aucun son ne l'est, le calcul des temps du son le suppose.
    if !(1000..1 << 20).contains(&out.rate) {
        return unsupported(format!("son à {} Hz", out.rate));
    }
    out.summary = format!("{} {} can. {} Hz {lang}", out.summary, out.channels, out.rate);
    Ok(out)
}

/// La lecture de bits, du plus fort au plus faible.
struct Bits<'a> {
    data: &'a [u8],
    at: usize,
}

impl<'a> Bits<'a> {
    fn new(data: &'a [u8]) -> Self {
        Bits { data, at: 0 }
    }
    fn take(&mut self, n: usize) -> Option<u32> {
        let mut v = 0u32;
        for _ in 0..n {
            let byte = *self.data.get(self.at / 8)?;
            v = (v << 1) | ((byte >> (7 - self.at % 8)) & 1) as u32;
            self.at += 1;
        }
        Some(v)
    }
    fn skip(&mut self, n: usize) -> Option<()> {
        if self.at + n > self.data.len() * 8 {
            return None;
        }
        self.at += n;
        Some(())
    }
}

const AC3_RATES: [u32; 3] = [48000, 44100, 32000];

/// Ce qu'une trame AC-3 dit d'elle : (fscod, bsid, bsmod, acmod, lfeon, bit_rate_code), pour `dac3`.
fn ac3_header(frame: &[u8]) -> Option<(u32, u32, u32, u32, u32, u32)> {
    if frame.len() < 8 || frame[0] != 0x0B || frame[1] != 0x77 {
        return None;
    }
    let mut b = Bits::new(&frame[4..]);
    let fscod = b.take(2)?;
    let frmsizecod = b.take(6)?;
    let bsid = b.take(5)?;
    let bsmod = b.take(3)?;
    let acmod = b.take(3)?;
    if fscod == 3 || bsid > 10 {
        return None;
    }
    if acmod & 1 != 0 && acmod != 1 {
        b.skip(2)?;
    }
    if acmod & 4 != 0 {
        b.skip(2)?;
    }
    if acmod == 2 {
        b.skip(2)?;
    }
    let lfeon = b.take(1)?;
    Some((fscod, bsid, bsmod, acmod, lfeon, frmsizecod >> 1))
}

/// Une trame E-AC-3 (une suite de trames de synchronisation) : ce qu'il faut à `dec3`, et ses échantillons.
#[derive(Clone, Debug, Default, PartialEq)]
struct Eac3 {
    /// Débit en kbit/s (somme des trames de synchronisation, pour le 0 de chaque flux indépendant).
    data_rate: u32,
    /// Les flux indépendants : (fscod, bsid, bsmod, acmod, lfeon, nombre de flux dépendants, chan_loc).
    substreams: Vec<(u32, u32, u32, u32, u32, u32, u32)>,
    samples: u32,
    rate: u32,
}

fn eac3_frame(frame: &[u8]) -> Option<Eac3> {
    let mut out = Eac3::default();
    let mut at = 0usize;
    let mut bits_rate = 0u64;
    // `dec3` décrit une trame : ses flux indépendants (au plus 8, numérotés sur 3 bits), chacun avec ses
    // flux dépendants (4 bits). Un flux indépendant déjà décrit qui revient est la trame suivante (un bloc
    // du MKV en porte parfois plusieurs) : elle ne compte plus que pour les échantillons et le débit.
    let mut described = false;
    while at + 6 <= frame.len() {
        let f = &frame[at..];
        if f[0] != 0x0B || f[1] != 0x77 {
            return None;
        }
        let mut b = Bits::new(&f[2..]);
        let strmtyp = b.take(2)?;
        let substreamid = b.take(3)?;
        let size = (b.take(11)? as usize + 1) * 2;
        let fscod = b.take(2)?;
        let (rate, blocks) = if fscod == 3 {
            let fscod2 = b.take(2)?;
            (*AC3_RATES.get(fscod2 as usize)? / 2, 6)
        } else {
            (AC3_RATES[fscod as usize], [1, 2, 3, 6][b.take(2)? as usize])
        };
        let acmod = b.take(3)?;
        let lfeon = b.take(1)?;
        let bsid = b.take(5)?;
        if bsid <= 10 {
            // Une trame AC-3 au milieu de l'E-AC-3 : rare (flux mixte), refusé ici.
            return None;
        }
        if size < 6 || at + size > frame.len() {
            return None;
        }
        let bsmod = eac3_bsmod(&f[2..size], strmtyp, acmod, lfeon, blocks).unwrap_or(0);
        if strmtyp != 1 {
            if substreamid == 0 {
                out.samples = out.samples.checked_add(blocks * 256)?;
                out.rate = rate;
            }
            described |= (substreamid as usize) < out.substreams.len();
            if !described && (strmtyp == 0 || out.substreams.is_empty()) {
                out.substreams.push((fscod.min(2), bsid, bsmod, acmod, lfeon, 0, 0));
            }
        } else if let Some(last) = out.substreams.last_mut().filter(|_| !described) {
            // Un flux dépendant : il complète le flux indépendant qui le précède (7.1).
            last.5 += 1;
            if last.5 > 15 {
                return None;
            }
            let map = eac3_chanmap(&f[2..size], acmod).unwrap_or(0);
            last.6 |= if map != 0 { (map >> 5) & 0x1F } else { acmod };
        }
        bits_rate += size as u64 * 8 * rate as u64 / (blocks as u64 * 256);
        at += size;
    }
    if out.substreams.is_empty() || out.samples == 0 {
        return None;
    }
    // Le débit est compté pour une trame de 1536 échantillons.
    out.data_rate = (bits_rate * 1536 / out.samples.max(1) as u64 / 1000) as u32;
    Some(out)
}

/// Le `chanmap` d'une trame E-AC-3 dépendante (16 bits), ou 0 s'il n'est pas dit.
fn eac3_chanmap(f: &[u8], acmod: u32) -> Option<u32> {
    let mut b = Bits::new(f);
    b.skip(2 + 3 + 11 + 2 + 2 + 3 + 1 + 5)?;
    b.skip(5)?;
    if b.take(1)? == 1 {
        b.skip(8)?;
    }
    if acmod == 0 {
        b.skip(5)?;
        if b.take(1)? == 1 {
            b.skip(8)?;
        }
    }
    if b.take(1)? == 1 {
        return b.take(16);
    }
    Some(0)
}

/// Le `bsmod` d'une trame E-AC-3 (le genre de service), au bout de ses métadonnées de mixage ; 0 s'il
/// n'est pas dit. `f` : la trame à partir de `strmtyp`.
fn eac3_bsmod(f: &[u8], strmtyp: u32, acmod: u32, lfeon: u32, blocks: u32) -> Option<u32> {
    let mut b = Bits::new(f);
    let numblkscod_present = {
        // fscod (2), puis fscod2 ou numblkscod (2) : déjà lus par l'appelant, relus ici.
        b.skip(2 + 3 + 11)?;
        let fscod = b.take(2)?;
        b.skip(2)?;
        fscod != 3
    };
    b.skip(3 + 1 + 5)?;
    b.skip(5)?; // dialnorm
    if b.take(1)? == 1 {
        b.skip(8)?;
    }
    if acmod == 0 {
        b.skip(5)?;
        if b.take(1)? == 1 {
            b.skip(8)?;
        }
    }
    if strmtyp == 1 && b.take(1)? == 1 {
        b.skip(16)?;
    }
    if b.take(1)? == 1 {
        // mixmdate
        if acmod > 2 {
            b.skip(2)?;
        }
        if acmod & 1 != 0 && acmod > 2 {
            b.skip(6)?;
        }
        if acmod & 4 != 0 {
            b.skip(6)?;
        }
        if lfeon == 1 && b.take(1)? == 1 {
            b.skip(5)?;
        }
        if strmtyp == 0 {
            if b.take(1)? == 1 {
                b.skip(6)?;
            }
            if acmod == 0 && b.take(1)? == 1 {
                b.skip(6)?;
            }
            if b.take(1)? == 1 {
                b.skip(6)?;
            }
            match b.take(2)? {
                1 => b.skip(5)?,
                2 => b.skip(12)?,
                3 => {
                    let len = b.take(5)? as usize;
                    b.skip((len + 2) * 8)?;
                }
                _ => {}
            }
            if acmod < 2 {
                if b.take(1)? == 1 {
                    b.skip(14)?;
                }
                if acmod == 0 && b.take(1)? == 1 {
                    b.skip(14)?;
                }
            }
            if b.take(1)? == 1 {
                if !numblkscod_present || blocks == 1 {
                    b.skip(5)?;
                } else {
                    for _ in 0..blocks {
                        if b.take(1)? == 1 {
                            b.skip(5)?;
                        }
                    }
                }
            }
        }
    }
    if b.take(1)? == 1 {
        // infomdate : bsmod d'abord.
        return b.take(3);
    }
    Some(0)
}

/// Les échantillons d'une trame MP3 (MPEG-1 couche III : 1152 ; MPEG-2 et 2.5 : 576), sa fréquence et
/// ses canaux, d'après son en-tête.
fn mp3_header(frame: &[u8]) -> Option<(u32, u32, u16)> {
    if frame.len() < 4 || frame[0] != 0xFF || frame[1] & 0xE0 != 0xE0 {
        return None;
    }
    let version = (frame[1] >> 3) & 3;
    let layer = (frame[1] >> 1) & 3;
    if layer != 1 || version == 1 {
        return None;
    }
    let base = [44100, 48000, 32000].get(((frame[2] >> 2) & 3) as usize).copied()?;
    let rate = match version {
        3 => base,
        2 => base / 2,
        _ => base / 4,
    };
    let channels = if frame[3] >> 6 == 3 { 1 } else { 2 };
    Some((if version == 3 { 1152 } else { 576 }, rate, channels))
}

/// Les échantillons d'une trame ALAC qui en a moins que les autres (la dernière d'un film) : son premier
/// élément le dit (`partialFrame`, puis le nombre sur 32 bits). Rien pour une trame entière.
fn alac_partial(frame: &[u8]) -> Option<u32> {
    let mut b = Bits::new(frame);
    // SCE (0), CPE (1) et LFE (3) portent cet en-tête ; les autres éléments, rien à en dire.
    if !matches!(b.take(3)?, 0 | 1 | 3) {
        return None;
    }
    b.skip(4 + 12)?;
    let partial = b.take(1)?;
    b.skip(3)?;
    if partial == 1 {
        b.take(32).filter(|n| *n > 0)
    } else {
        None
    }
}

/// Les échantillons d'une trame FLAC, d'après son en-tête.
fn flac_samples(frame: &[u8]) -> Option<u32> {
    if frame.len() < 6 || frame[0] != 0xFF || frame[1] & 0xFE != 0xF8 {
        return None;
    }
    let code = frame[2] >> 4;
    // Le numéro de trame ou d'échantillon, en « UTF-8 » (1 à 7 octets), puis la taille si elle suit.
    let lead = frame[4];
    let coded = if lead < 0x80 { 1 } else { (lead.leading_ones() as usize).clamp(2, 7) };
    let at = 4 + coded;
    match code {
        1 => Some(192),
        2..=5 => Some(576 << (code - 2)),
        6 => frame.get(at).map(|&b| b as u32 + 1),
        7 => frame.get(at..at + 2).map(|b| u16::from_be_bytes([b[0], b[1]]) as u32 + 1),
        8..=15 => Some(256 << (code - 8)),
        _ => None,
    }
}

// --- La première passe : où est chaque trame -------------------------------------------------------

#[derive(Clone, Copy, Debug)]
struct Frame {
    /// Où commencent ses octets dans le MKV (sans ceux retirés, à remettre devant).
    pos: u64,
    size: u32,
    /// Le temps du bloc, en unités du fichier (TimestampScale) ; pour une trame lacée, celui du bloc.
    ts: i64,
    key: bool,
    /// Son rang dans un bloc lacé (0 : la première, qui porte le temps du bloc).
    lace: u16,
}

/// Une piste gardée, telle que la première passe la relève.
struct Kept {
    number: u64,
    strip: Vec<u8>,
    frames: Vec<Frame>,
    /// Pour un son dont les trames n'ont pas toutes la même durée (E-AC-3, FLAC) : les échantillons de chacune.
    samples: Vec<u32>,
    per_frame: Option<fn(&[u8]) -> Option<u32>>,
}

/// L'en-tête du fichier : l'échelle de temps et les pistes.
struct Head {
    scale: u64,
    tracks: Vec<TrackEntry>,
    /// Où commencent les données du Segment, et où il finit.
    seg_data: u64,
    seg_end: u64,
}

/// L'en-tête EBML et le Segment. Rien si le fichier est encore trop court pour le dire.
fn segment(src: &mut Src) -> Result<Option<El>, Failure> {
    let Some(ebml) = element(src, 0)? else { return Ok(None) };
    if ebml.id != EBML {
        return broken("ce n'est pas un fichier Matroska");
    }
    let size = ebml.size.ok_or(Failure::Broken("en-tête EBML de taille inconnue".into()))?;
    if size > 4096 {
        return broken("en-tête EBML démesuré");
    }
    let mut body = vec![0u8; size as usize];
    if ebml.data + size > src.len {
        return Ok(None);
    }
    src.read_at(ebml.data, &mut body)?;
    let list = kids(&body)?;
    let doc = first(&list, DOC_TYPE).map(text).unwrap_or_else(|| "matroska".into());
    if doc != "matroska" && doc != "webm" {
        return broken(format!("type de document « {doc} »"));
    }
    if first(&list, DOC_READ_VERSION).map(uint).unwrap_or(1) > 4 {
        return unsupported("Matroska d'une version trop récente");
    }
    if first(&list, MAX_ID_LENGTH).map(uint).unwrap_or(4) > 4 || first(&list, MAX_SIZE_LENGTH).map(uint).unwrap_or(8) > 8 {
        return broken("en-tête EBML hors norme");
    }
    let mut pos = ebml.data + size;
    // Quelques Void peuvent précéder le Segment.
    loop {
        let Some(el) = element(src, pos)? else { return Ok(None) };
        match el.id {
            SEGMENT => return Ok(Some(el)),
            VOID | CRC32 => pos = el.end().ok_or(Failure::Broken("Void de taille inconnue".into()))?,
            _ => return broken("pas de Segment après l'en-tête EBML"),
        }
    }
}

/// Un élément maître de l'en-tête (Info, Tracks) lu en entier : rien s'il n'est pas encore tout dans le fichier.
fn whole(src: &mut Src, el: &El) -> Result<Option<Vec<u8>>, Failure> {
    let size = el.size.ok_or(Failure::Broken("en-tête de taille inconnue".into()))?;
    if size > 64 * 1024 * 1024 {
        return broken("en-tête du film démesuré");
    }
    if el.data + size > src.len {
        return Ok(None);
    }
    let mut body = vec![0u8; size as usize];
    src.read_at(el.data, &mut body)?;
    Ok(Some(body))
}

/// L'en-tête du film : de quoi savoir quelles pistes il a. Rien si le fichier est encore trop court
/// (un téléchargement en cours) ; une erreur si des images arrivent avant la liste des pistes.
fn head(src: &mut Src) -> Result<Option<Head>, Failure> {
    let Some(seg) = segment(src)? else { return Ok(None) };
    let seg_end = seg.end().map_or(u64::MAX, |e| e);
    let mut scale = 1_000_000u64;
    let mut pos = seg.data;
    loop {
        if pos >= seg_end {
            return broken("pas de liste des pistes dans le fichier");
        }
        let Some(el) = element(src, pos)? else { return Ok(None) };
        match el.id {
            INFO => {
                let Some(body) = whole(src, &el)? else { return Ok(None) };
                scale = kids(&body)?.iter().find(|(id, _)| *id == TIMESTAMP_SCALE).map(|(_, b)| uint(b)).unwrap_or(1_000_000).max(1);
            }
            TRACKS => {
                let Some(body) = whole(src, &el)? else { return Ok(None) };
                let mut tracks = Vec::new();
                for (id, b) in kids(&body)? {
                    if id == TRACK_ENTRY {
                        tracks.push(parse_track(b)?);
                    }
                }
                return Ok(Some(Head { scale, tracks, seg_data: seg.data, seg_end }));
            }
            CLUSTER => return broken("des images avant la liste des pistes"),
            _ => {}
        }
        pos = match el.end() {
            Some(end) => end,
            None => return broken("élément de taille inconnue avant les pistes"),
        };
    }
}

/// Les pistes choisies, et ce qui sera écrit pour elles ; refusé ici si l'iPhone ne les lirait pas.
fn plan(head: &Head, choice: Choice) -> Result<(usize, usize, VideoOut, AudioOut), Failure> {
    // Une unité de temps de plus d'une seconde : aucun fichier n'en a, le calcul des temps la suppose plus fine.
    if head.scale > 1_000_000_000 {
        return unsupported(format!("unité de temps du fichier démesurée ({} ns)", head.scale));
    }
    let nth = |kind: u64, n: u32| head.tracks.iter().enumerate().filter(|(_, t)| t.kind == kind).nth(n.max(1) as usize - 1).map(|(i, _)| i);
    let v = nth(1, choice.video).ok_or(Failure::Unsupported(format!("pas de piste vidéo n° {}", choice.video)))?;
    let a = nth(2, choice.audio).ok_or(Failure::Unsupported(format!("pas de piste audio n° {}", choice.audio)))?;
    for t in [&head.tracks[v], &head.tracks[a]] {
        if let Some(problem) = &t.encoding {
            return unsupported(problem.clone());
        }
        if (t.track_scale - 1.0).abs() > 1e-9 {
            return unsupported("échelle de temps propre à une piste");
        }
        if t.number == 0 {
            return broken("piste sans numéro");
        }
    }
    let video = video_out(&head.tracks[v])?;
    let audio = audio_out(&head.tracks[a])?;
    Ok((v, a, video, audio))
}

/// Ce que l'appareil peut dire tôt, pendant le téléchargement : le film deviendra-t-il un MP4 que
/// l'iPhone lit ? Rien tant que le début du fichier (l'en-tête et ses pistes) n'est pas arrivé.
pub fn probe(path: &Path, choice: Choice) -> Result<Option<Summary>, Failure> {
    let mut src = Src::open(path)?;
    let Some(head) = head(&mut src)? else { return Ok(None) };
    let (_, _, video, audio) = plan(&head, choice)?;
    Ok(Some(Summary { video: video.summary, audio: audio.summary }))
}

/// Revient au Cluster suivant après des octets illisibles (un fichier abîmé) : sa position, ou rien.
fn resync(src: &mut Src, from: u64, end: u64) -> Result<Option<u64>, Failure> {
    let mut pos = from;
    let limit = end.min(src.len).min(from + 256 * 1024 * 1024);
    while pos + 4 <= limit {
        let page = src.peek(pos, PAGE)?.to_vec();
        if page.len() < 4 {
            break;
        }
        if let Some(i) = page.windows(4).position(|w| w == [0x1F, 0x43, 0xB6, 0x75]) {
            return Ok(Some(pos + i as u64));
        }
        pos += (page.len() - 3) as u64;
    }
    Ok(None)
}

/// La première passe : chaque trame des deux pistes gardées. `tick` : la position dans le fichier.
fn index(src: &mut Src, head: &Head, kept: &mut [Kept; 2], notes: &mut Vec<String>, tick: &mut dyn FnMut(u64) -> Result<(), Failure>) -> Result<(), Failure> {
    let end = head.seg_end.min(src.len);
    let mut pos = head.seg_data;
    let mut last_tick = 0u64;
    let mut resyncs = 0;
    while pos < end {
        if pos - last_tick >= 32 * 1024 * 1024 {
            tick(pos)?;
            last_tick = pos;
        }
        let el = match element(src, pos) {
            Ok(Some(el)) => el,
            Ok(None) => break,
            Err(Failure::Broken(_)) => match resync(src, pos + 1, end)? {
                Some(next) => {
                    resyncs += 1;
                    pos = next;
                    continue;
                }
                None => break,
            },
            Err(e) => return Err(e),
        };
        if el.id == CLUSTER {
            pos = cluster(src, &el, end, kept)?;
            continue;
        }
        pos = match el.end() {
            Some(e) if e <= end => e,
            Some(_) => break,
            None => return broken("élément de taille inconnue au milieu du film"),
        };
    }
    if resyncs > 0 {
        notes.push(format!("{resyncs} passage(s) illisible(s) sautés"));
    }
    Ok(())
}

/// Un Cluster : ses blocs. Rend où il finit (celui d'un Cluster de taille inconnue : le premier élément
/// qui n'est pas des siens).
fn cluster(src: &mut Src, el: &El, seg_end: u64, kept: &mut [Kept; 2]) -> Result<u64, Failure> {
    let end = el.end().map_or(seg_end, |e| e.min(seg_end));
    let mut pos = el.data;
    let mut time: Option<i64> = None;
    while pos < end {
        let Some(k) = element(src, pos)? else { break };
        if el.size.is_none() && !CLUSTER_KIDS.contains(&k.id) {
            return Ok(pos);
        }
        let Some(kend) = k.end() else { return broken("bloc de taille inconnue") };
        if kend > end {
            // Le dernier bloc d'un fichier coupé.
            break;
        }
        match k.id {
            CLUSTER_TIMESTAMP => {
                // Moins d'octets que dit : le fichier a raccourci depuis qu'il est ouvert.
                let n = (kend - k.data).min(8) as usize;
                let b = src.peek(k.data, n)?;
                if b.len() < n {
                    return broken("le fichier est coupé");
                }
                time = Some(uint(b) as i64);
            }
            SIMPLE_BLOCK => {
                let t = time.ok_or(Failure::Broken("bloc avant le temps de son Cluster".into()))?;
                block(src, k.data, kend - k.data, t, None, kept)?;
            }
            BLOCK_GROUP => {
                let t = time.ok_or(Failure::Broken("bloc avant le temps de son Cluster".into()))?;
                let mut at = k.data;
                let mut found: Option<(u64, u64)> = None;
                let mut referenced = false;
                while at < kend {
                    let Some(g) = element(src, at)? else { break };
                    let Some(gend) = g.end() else { return broken("élément de taille inconnue dans un BlockGroup") };
                    if gend > kend {
                        // Plus grand que son BlockGroup (un Block qui se dit de 3 Go dans 80 octets) : le
                        // groupe est abîmé, son image n'est pas gardée.
                        found = None;
                        break;
                    }
                    match g.id {
                        BLOCK => found = Some((g.data, gend - g.data)),
                        REFERENCE_BLOCK => referenced = true,
                        _ => {}
                    }
                    at = gend;
                }
                if let Some((data, size)) = found {
                    block(src, data, size, t, Some(!referenced), kept)?;
                }
            }
            ENCRYPTED_BLOCK => return unsupported("blocs chiffrés"),
            _ => {}
        }
        pos = kend;
    }
    Ok(end)
}

/// Un bloc (SimpleBlock ou Block) : ses trames, s'il est d'une piste gardée. `key` : dit par son
/// BlockGroup (pas de ReferenceBlock), sinon par le drapeau du SimpleBlock.
fn block(src: &mut Src, at: u64, size: u64, cluster_time: i64, key: Option<bool>, kept: &mut [Kept; 2]) -> Result<(), Failure> {
    let head = src.peek(at, 16)?;
    let Some((track, n)) = read_vint(head) else { return broken("bloc illisible") };
    let Some(which) = kept.iter().position(|k| k.number == track) else { return Ok(()) };
    if head.len() < n + 3 || size < (n + 3) as u64 {
        return broken("bloc tronqué");
    }
    let rel = i16::from_be_bytes([head[n], head[n + 1]]) as i64;
    let flags = head[n + 2];
    let key = key.unwrap_or(flags & 0x80 != 0);
    let Some(ts) = cluster_time.checked_add(rel) else { return broken("temps de bloc démesuré") };
    let lacing = (flags >> 1) & 3;
    let data = at + (n + 3) as u64;
    let rest = size - (n + 3) as u64;
    if lacing == 0 {
        return push(src, &mut kept[which], data, rest, ts, key, 0);
    }
    // Les tailles des trames lacées, juste après les drapeaux : le nombre de trames moins une, puis
    // (Xiph, EBML) les tailles de toutes sauf la dernière.
    let lace_head = src.peek(data, (rest as usize).min(64 * 1024))?.to_vec();
    let Some(&count) = lace_head.first() else { return broken("bloc lacé vide") };
    let count = count as usize + 1;
    let mut sizes = Vec::with_capacity(count);
    let mut p = 1usize;
    match lacing {
        1 => {
            for _ in 0..count - 1 {
                let mut s = 0u64;
                loop {
                    let Some(&b) = lace_head.get(p) else { return broken("laçage Xiph tronqué") };
                    p += 1;
                    s += b as u64;
                    if b != 255 {
                        break;
                    }
                }
                sizes.push(s);
            }
        }
        3 => {
            let Some((first_size, len)) = read_vint(&lace_head[p..]) else { return broken("laçage EBML illisible") };
            p += len;
            sizes.push(first_size);
            let mut last = first_size as i64;
            for _ in 1..count - 1 {
                let Some((raw, len)) = read_vint(&lace_head[p..]) else { return broken("laçage EBML illisible") };
                p += len;
                let delta = raw as i64 - ((1i64 << (7 * len - 1)) - 1);
                last += delta;
                if last < 0 {
                    return broken("laçage EBML : taille négative");
                }
                sizes.push(last as u64);
            }
        }
        _ => {
            let total = rest - 1;
            if total % count as u64 != 0 {
                return broken("laçage fixe : tailles inégales");
            }
            sizes.extend(std::iter::repeat(total / count as u64).take(count - 1));
        }
    }
    // Additionnées sans déborder : 255 tailles EBML de 2⁵⁶ dépassent 64 bits.
    let used = sizes.iter().try_fold(p as u64, |sum, &s| sum.checked_add(s));
    let Some(used) = used.filter(|&used| used <= rest) else { return broken("laçage : trames plus grandes que leur bloc") };
    sizes.push(rest - used);
    let mut pos = data + p as u64;
    for (i, s) in sizes.into_iter().enumerate() {
        push(src, &mut kept[which], pos, s, ts, key && i == 0, i as u16)?;
        pos += s;
    }
    Ok(())
}

/// La plus grande trame acceptée, octets retirés remis devant : 256 Mo, plus que ne tient le tampon d'un
/// décodeur H.264 ou HEVC au plus haut niveau (125 Mo). Une trame est lue d'un coup en mémoire (l'image clé
/// des paramètres HEVC, une trame hors de sa fenêtre, la relecture).
const FRAME_MAX: u64 = 256 * 1024 * 1024;
/// Les trames d'une piste, au plus : 2²² (48 heures à 24 images par seconde, 24 heures d'AAC à 48 kHz).
/// Leurs temps et leurs tables tiennent alors en mémoire, et dans les boîtes du MP4.
const FRAMES_MAX: usize = 1 << 22;

fn push(src: &mut Src, k: &mut Kept, pos: u64, size: u64, ts: i64, key: bool, lace: u16) -> Result<(), Failure> {
    if size == 0 {
        return Ok(());
    }
    if size + k.strip.len() as u64 > FRAME_MAX {
        return broken("trame démesurée");
    }
    if k.frames.len() >= FRAMES_MAX {
        return unsupported("trop de trames pour être refait sur l’appareil");
    }
    if let Some(count) = k.per_frame {
        let mut bytes = k.strip.clone();
        bytes.extend_from_slice(src.peek(pos, (size as usize).min(PAGE))?);
        k.samples.push(count(&bytes).unwrap_or(0));
    }
    k.frames.push(Frame { pos, size: size as u32, ts, key, lace });
    Ok(())
}

// --- Les temps ---------------------------------------------------------------------------------------

/// Les temps d'une piste dans le MP4.
struct Times {
    timescale: u32,
    /// La durée de chaque échantillon (`stts`) et l'écart jusqu'à son affichage (`ctts`).
    durations: Vec<u32>,
    offsets: Vec<i32>,
    /// Où le film commence dans le média (`elst`), et la durée montrée.
    media_time: u64,
    shown: u64,
    /// Le temps d'affichage du premier échantillon montré, en nanosecondes du MKV.
    start_ns: i128,
    /// Le temps de décodage de chaque échantillon, en nanosecondes du MKV (pour entrelacer).
    decode_ns: Vec<i128>,
}

/// Les cadences courantes (images par seconde, en fraction) : une vidéo à l'une d'elles est replacée
/// sur sa grille exacte.
const RATES: [(u64, u64); 14] = [
    (24000, 1001), (24, 1), (25, 1), (30000, 1001), (30, 1), (48000, 1001), (48, 1), (50, 1), (60000, 1001), (60, 1),
    (100, 1), (120000, 1001), (120, 1), (15, 1),
];

/// Le temps d'une trame, en nanosecondes. Au-delà de 2⁶² ns (146 ans) avant ou après le zéro du fichier,
/// il est abîmé : refusé ici, plus rien ne déborde ensuite (écarts, grilles, échantillons du son).
fn time_ns(f: &Frame, scale: u64) -> Result<i128, Failure> {
    let ns = f.ts as i128 * scale as i128;
    if ns.abs() > 1 << 62 {
        return broken("temps d'une trame démesuré");
    }
    Ok(ns)
}

fn video_times(frames: &[Frame], scale: u64, default_duration: u64, notes: &mut Vec<String>) -> Result<Times, Failure> {
    let n = frames.len();
    let pts_ns: Vec<i128> = frames.iter().map(|f| time_ns(f, scale)).collect::<Result<_, _>>()?;
    let min_ns = *pts_ns.iter().min().ok_or(Failure::Broken("pas une image dans le film".into()))?;
    // La durée d'une image : dite par le fichier, sinon l'écart le plus courant entre deux images.
    let frame_ns = if default_duration > 0 {
        default_duration as f64
    } else {
        let mut sorted = pts_ns.clone();
        sorted.sort_unstable();
        sorted.dedup();
        let mut gaps: Vec<i128> = sorted.windows(2).map(|w| w[1] - w[0]).filter(|g| *g > 0).collect();
        gaps.sort_unstable();
        gaps.get(gaps.len() / 2).map_or(1e9 / 24.0, |g| *g as f64)
    };
    let rate = RATES.iter().find(|(num, den)| {
        let exact = 1e9 * *den as f64 / *num as f64;
        (exact - frame_ns).abs() <= exact * 1e-4
    });
    // Sur la grille de la cadence, chaque temps d'affichage arrondi au plus près : à moins d'une unité du
    // fichier (1 ms) de son temps à lui (son arrondi, et celui de la première image d'où la grille part),
    // sinon la vidéo n'est pas à cadence fixe.
    let mut grid: Option<(u32, u32, Vec<u64>)> = None;
    if let Some(&(num, den)) = rate {
        let (timescale, step) = if den == 1001 { (num as u32, 1001u32) } else { ((num * 1000) as u32, 1000u32) };
        let unit = 1e9 * step as f64 / timescale as f64;
        let tolerance = (scale as f64 + 1000.0).min(unit / 4.0);
        let mut ticks = Vec::with_capacity(n);
        let mut fits = true;
        for &p in &pts_ns {
            let rel = (p - min_ns) as f64;
            let k = (rel / unit).round();
            if (rel - k * unit).abs() > tolerance {
                fits = false;
                break;
            }
            ticks.push(k as u64 * step as u64);
        }
        if fits {
            grid = Some((timescale, step, ticks));
        }
    }
    let (timescale, last, pts) = match grid {
        Some((timescale, step, ticks)) => (timescale, step, ticks),
        None => {
            notes.push("vidéo à cadence variable : temps gardés à la milliseconde".into());
            let timescale = 90_000u32;
            let ticks: Vec<u64> = pts_ns.iter().map(|&p| ((p - min_ns) * timescale as i128 / 1_000_000_000) as u64).collect();
            // La dernière image dure autant que l'écart qui la précède (celui du passage où elle est).
            let mut sorted = ticks.clone();
            sorted.sort_unstable();
            let last = match sorted.len() {
                0 | 1 => (frame_ns * timescale as f64 / 1e9).round() as u64,
                n => sorted[n - 1] - sorted[n - 2],
            };
            (timescale, last.clamp(1, u32::MAX as u64) as u32, ticks)
        }
    };
    // Le temps de décodage : les temps d'affichage triés, strictement croissants ; reculés de ce qu'il faut
    // (`shift`) pour qu'aucune image ne soit décodée après son affichage.
    let mut sorted = pts.clone();
    sorted.sort_unstable();
    for i in 1..n {
        if sorted[i] <= sorted[i - 1] {
            sorted[i] = sorted[i - 1] + 1;
        }
    }
    let shift = (0..n).map(|i| sorted[i] as i128 - pts[i] as i128).max().unwrap_or(0).max(0) as u64;
    let mut durations = Vec::with_capacity(n);
    let mut offsets = Vec::with_capacity(n);
    for i in 0..n {
        let d = if i + 1 < n { sorted[i + 1] - sorted[i] } else { last as u64 };
        let o = pts[i] + shift - sorted[i];
        if d > u32::MAX as u64 || o > i32::MAX as u64 {
            return broken("temps des images incohérents");
        }
        durations.push(d as u32);
        offsets.push(o as i32);
    }
    let shown = sorted[n - 1] + last as u64;
    let unit_ns = 1e9 / timescale as f64;
    let decode_ns = sorted.iter().map(|&d| min_ns + ((d as f64 - shift as f64) * unit_ns) as i128).collect();
    Ok(Times { timescale, durations, offsets, media_time: shift, shown, start_ns: min_ns, decode_ns })
}

/// `codec_delay` : l'amorce que le décodeur jette (en ns). Le temps de chaque trame du Matroska est celui de
/// son premier échantillon moins cette amorce ; dans le MP4, le montage commence après elle (comme les AAC
/// d'Apple) : le premier échantillon écouté tombe au temps de la première trame.
fn audio_times(frames: &[Frame], samples: &[u32], constant: u32, rate: u32, scale: u64, codec_delay: u64, notes: &mut Vec<String>) -> Result<Times, Failure> {
    let n = frames.len();
    if n == 0 {
        return broken("pas une trame de son dans le film");
    }
    // Ce que dit la trame elle-même (E-AC-3, FLAC, la dernière trame ALAC), sinon la durée du codec, sinon
    // (un en-tête qui ne s'est pas lu) celle de la trame d'avant.
    let nominal = |i: usize| -> u64 {
        match samples.get(i).copied().filter(|s| *s > 0) {
            Some(s) => s as u64,
            None if constant > 0 => constant as u64,
            None => samples[..i.min(samples.len())].iter().rev().find(|s| **s > 0).copied().unwrap_or(1024) as u64,
        }
    };
    let t0 = time_ns(&frames[0], scale)?;
    let mut durations = Vec::with_capacity(n);
    let mut decode_ns = Vec::with_capacity(n);
    let mut out = 0u64;
    let mut gaps = 0u32;
    for i in 0..n {
        decode_ns.push(t0 + out as i128 * 1_000_000_000 / rate as i128);
        let mut d = nominal(i);
        // Le temps du bloc suivant, s'il en porte un : un trou ou un chevauchement plus grand qu'une
        // demi-trame (et que l'arrondi du fichier) est rattrapé sur cette trame-ci.
        if i + 1 < n && frames[i + 1].lace == 0 {
            let truth = ((time_ns(&frames[i + 1], scale)? - t0) * rate as i128 / 1_000_000_000).max(0) as u64;
            let expected = out + d;
            let tolerance = (d / 2).max(2 * rate as u64 * scale / 1_000_000_000 + 1);
            if truth > expected + tolerance || (truth + tolerance < expected && truth > out) {
                d = truth - out;
                gaps += 1;
            }
        }
        if d > u32::MAX as u64 {
            return broken("temps du son incohérents");
        }
        durations.push(d as u32);
        out += d;
    }
    if gaps > 0 {
        notes.push(format!("{gaps} trou(s) ou chevauchement(s) du son rattrapé(s)"));
    }
    let skip = ((codec_delay as u128 * rate as u128 + 500_000_000) / 1_000_000_000) as u64;
    let skip = skip.min(out.saturating_sub(1));
    Ok(Times { timescale: rate, durations, offsets: vec![0; n], media_time: skip, shown: out - skip, start_ns: t0, decode_ns })
}

// --- Écrire le MP4 -----------------------------------------------------------------------------------

fn full(kind: &[u8; 4], version: u8, flags: u32, rest: &[u8]) -> Vec<u8> {
    let mut body = vec![version, (flags >> 16) as u8, (flags >> 8) as u8, flags as u8];
    body.extend_from_slice(rest);
    fmp4::mk(kind, &body)
}

const MATRIX_UNITY: [u32; 9] = [0x0001_0000, 0, 0, 0, 0x0001_0000, 0, 0, 0, 0x4000_0000];

fn matrix() -> Vec<u8> {
    MATRIX_UNITY.iter().flat_map(|v| v.to_be_bytes()).collect()
}

/// `mvhd`, `tkhd`, `mdhd` : la version 1 quand une durée dépasse 32 bits.
fn mvhd(duration: u64, next_track: u32) -> Vec<u8> {
    let long = duration > u32::MAX as u64;
    let mut b = Vec::new();
    if long {
        b.extend_from_slice(&[0u8; 16]);
        b.extend_from_slice(&1000u32.to_be_bytes());
        b.extend_from_slice(&duration.to_be_bytes());
    } else {
        b.extend_from_slice(&[0u8; 8]);
        b.extend_from_slice(&1000u32.to_be_bytes());
        b.extend_from_slice(&(duration as u32).to_be_bytes());
    }
    b.extend_from_slice(&0x0001_0000u32.to_be_bytes());
    b.extend_from_slice(&0x0100u16.to_be_bytes());
    b.extend_from_slice(&[0u8; 10]);
    b.extend_from_slice(&matrix());
    b.extend_from_slice(&[0u8; 24]);
    b.extend_from_slice(&next_track.to_be_bytes());
    full(b"mvhd", long as u8, 0, &b)
}

fn tkhd(id: u32, duration: u64, audio: bool, width: u32, height: u32) -> Vec<u8> {
    let long = duration > u32::MAX as u64;
    let mut b = Vec::new();
    if long {
        b.extend_from_slice(&[0u8; 16]);
        b.extend_from_slice(&id.to_be_bytes());
        b.extend_from_slice(&[0u8; 4]);
        b.extend_from_slice(&duration.to_be_bytes());
    } else {
        b.extend_from_slice(&[0u8; 8]);
        b.extend_from_slice(&id.to_be_bytes());
        b.extend_from_slice(&[0u8; 4]);
        b.extend_from_slice(&(duration as u32).to_be_bytes());
    }
    b.extend_from_slice(&[0u8; 8]);
    b.extend_from_slice(&0u16.to_be_bytes()); // layer
    b.extend_from_slice(&(audio as u16).to_be_bytes()); // alternate_group
    b.extend_from_slice(&(if audio { 0x0100u16 } else { 0 }).to_be_bytes());
    b.extend_from_slice(&[0u8; 2]);
    b.extend_from_slice(&matrix());
    b.extend_from_slice(&(width << 16).to_be_bytes());
    b.extend_from_slice(&(height << 16).to_be_bytes());
    full(b"tkhd", long as u8, 3, &b)
}

fn mdhd(timescale: u32, duration: u64, language: &str) -> Vec<u8> {
    let long = duration > u32::MAX as u64;
    let mut b = Vec::new();
    if long {
        b.extend_from_slice(&[0u8; 16]);
        b.extend_from_slice(&timescale.to_be_bytes());
        b.extend_from_slice(&duration.to_be_bytes());
    } else {
        b.extend_from_slice(&[0u8; 8]);
        b.extend_from_slice(&timescale.to_be_bytes());
        b.extend_from_slice(&(duration as u32).to_be_bytes());
    }
    let code = iso639_t(language);
    let packed = code.bytes().fold(0u16, |v, c| (v << 5) | ((c - 0x60) as u16 & 0x1F));
    b.extend_from_slice(&packed.to_be_bytes());
    b.extend_from_slice(&[0u8; 2]);
    full(b"mdhd", long as u8, 0, &b)
}

fn hdlr(audio: bool) -> Vec<u8> {
    let mut b = vec![0u8; 4];
    b.extend_from_slice(if audio { b"soun" } else { b"vide" });
    b.extend_from_slice(&[0u8; 12]);
    b.extend_from_slice(if audio { b"SoundHandler\0" } else { b"VideoHandler\0" });
    full(b"hdlr", 0, 0, &b)
}

fn dinf() -> Vec<u8> {
    let url = full(b"url ", 0, 1, &[]);
    let mut dref = 1u32.to_be_bytes().to_vec();
    dref.extend_from_slice(&url);
    fmp4::mk(b"dinf", &full(b"dref", 0, 0, &dref))
}

/// Le montage : un vide d'abord si la piste commence après le début du film, puis le média à partir de
/// `media_time`, pendant `shown` (unités de la piste).
fn edts(empty_ms: u64, shown_ms: u64, media_time: u64) -> Vec<u8> {
    let mut entries: Vec<(u64, i64)> = Vec::new();
    if empty_ms > 0 {
        entries.push((empty_ms, -1));
    }
    entries.push((shown_ms, media_time as i64));
    let long = entries.iter().any(|e| e.0 > u32::MAX as u64 || e.1 > i32::MAX as i64);
    let mut b = (entries.len() as u32).to_be_bytes().to_vec();
    for (d, t) in &entries {
        if long {
            b.extend_from_slice(&d.to_be_bytes());
            b.extend_from_slice(&t.to_be_bytes());
        } else {
            b.extend_from_slice(&(*d as u32).to_be_bytes());
            b.extend_from_slice(&(*t as i32).to_be_bytes());
        }
        b.extend_from_slice(&[0, 1, 0, 0]);
    }
    fmp4::mk(b"edts", &full(b"elst", long as u8, 0, &b))
}

fn visual_entry(v: &VideoOut, config: &[u8]) -> Vec<u8> {
    let mut b = vec![0u8; 6];
    b.extend_from_slice(&1u16.to_be_bytes());
    b.extend_from_slice(&[0u8; 16]);
    b.extend_from_slice(&(v.width.min(65535) as u16).to_be_bytes());
    b.extend_from_slice(&(v.height.min(65535) as u16).to_be_bytes());
    b.extend_from_slice(&0x0048_0000u32.to_be_bytes());
    b.extend_from_slice(&0x0048_0000u32.to_be_bytes());
    b.extend_from_slice(&[0u8; 4]);
    b.extend_from_slice(&1u16.to_be_bytes());
    b.extend_from_slice(&[0u8; 32]);
    b.extend_from_slice(&0x0018u16.to_be_bytes());
    b.extend_from_slice(&0xFFFFu16.to_be_bytes());
    b.extend(fmp4::mk(if v.kind == VideoKind::Avc { b"avcC" } else { b"hvcC" }, config));
    if let Some((h, vv)) = v.pasp {
        let mut p = h.to_be_bytes().to_vec();
        p.extend_from_slice(&vv.to_be_bytes());
        b.extend(fmp4::mk(b"pasp", &p));
    }
    let c = &v.colour;
    let said = |x: Option<u64>| x.filter(|v| *v != 2 && *v <= 255);
    if said(c.primaries).is_some() || said(c.transfer).is_some() || said(c.matrix).is_some() {
        let mut p = b"nclx".to_vec();
        for value in [c.primaries, c.transfer, c.matrix] {
            p.extend_from_slice(&(said(value).unwrap_or(2) as u16).to_be_bytes());
        }
        p.push(if c.range == Some(2) { 0x80 } else { 0 });
        b.extend(fmp4::mk(b"colr", &p));
    }
    if let Some(m) = c.mastering {
        // G, B, R puis le point blanc (unités de 0,00002), luminances en 0,0001 cd/m².
        let mut p = Vec::new();
        for (x, y) in [(m[2], m[3]), (m[4], m[5]), (m[0], m[1]), (m[6], m[7])] {
            p.extend_from_slice(&((x * 50000.0).round().clamp(0.0, 65535.0) as u16).to_be_bytes());
            p.extend_from_slice(&((y * 50000.0).round().clamp(0.0, 65535.0) as u16).to_be_bytes());
        }
        p.extend_from_slice(&((m[8] * 10000.0).round().clamp(0.0, u32::MAX as f64) as u32).to_be_bytes());
        p.extend_from_slice(&((m[9] * 10000.0).round().clamp(0.0, u32::MAX as f64) as u32).to_be_bytes());
        b.extend(fmp4::mk(b"mdcv", &p));
    }
    if c.max_cll.is_some() || c.max_fall.is_some() {
        let mut p = (c.max_cll.unwrap_or(0).min(65535) as u16).to_be_bytes().to_vec();
        p.extend_from_slice(&(c.max_fall.unwrap_or(0).min(65535) as u16).to_be_bytes());
        b.extend(fmp4::mk(b"clli", &p));
    }
    fmp4::mk(if v.kind == VideoKind::Avc { b"avc1" } else { b"hvc1" }, &b)
}

fn audio_entry_head(channels: u16, bits: u16, rate: u32) -> Vec<u8> {
    let mut b = vec![0u8; 6];
    b.extend_from_slice(&1u16.to_be_bytes());
    b.extend_from_slice(&[0u8; 8]);
    b.extend_from_slice(&channels.to_be_bytes());
    b.extend_from_slice(&bits.to_be_bytes());
    b.extend_from_slice(&[0u8; 4]);
    // 16.16 : au-delà de 65535 Hz (FLAC 96 kHz), 0, comme ffmpeg ; l'échelle de temps dit la fréquence.
    b.extend_from_slice(&(if rate <= 65535 { rate << 16 } else { 0 }).to_be_bytes());
    b
}

/// `esds` : le descripteur d'un flux MPEG-4 (AAC : son AudioSpecificConfig ; MP3 : sans).
fn esds(object: u8, buffer: u32, max_rate: u32, avg_rate: u32, config: &[u8]) -> Vec<u8> {
    let descriptor = |tag: u8, body: &[u8]| -> Vec<u8> {
        let len = body.len() as u32;
        let mut d = vec![tag, 0x80 | ((len >> 21) & 0x7F) as u8, 0x80 | ((len >> 14) & 0x7F) as u8, 0x80 | ((len >> 7) & 0x7F) as u8, (len & 0x7F) as u8];
        d.extend_from_slice(body);
        d
    };
    let mut dec = vec![object, 0x15];
    dec.extend_from_slice(&buffer.min(0xFF_FFFF).to_be_bytes()[1..]);
    dec.extend_from_slice(&max_rate.to_be_bytes());
    dec.extend_from_slice(&avg_rate.to_be_bytes());
    if !config.is_empty() {
        dec.extend(descriptor(0x05, config));
    }
    let mut es = vec![0, 2, 0];
    es.extend(descriptor(0x04, &dec));
    es.extend(descriptor(0x06, &[0x02]));
    full(b"esds", 0, 0, &descriptor(0x03, &es))
}

/// L'entrée de la piste audio (`stsd`). `first` : la première trame (AC-3, E-AC-3 et MP3 se décrivent par elle).
fn audio_entry(a: &AudioOut, first: &[u8], buffer: u32, max_rate: u32, avg_rate: u32) -> Result<Vec<u8>, Failure> {
    let mut b = audio_entry_head(a.channels, a.bits, a.rate);
    let kind: &[u8; 4] = match &a.kind {
        AudioKind::Aac(asc) => {
            b.extend(esds(0x40, buffer, max_rate, avg_rate, asc));
            b"mp4a"
        }
        AudioKind::Mp3 => {
            // « .mp3 » : AVFoundation ignore une piste « mp4a » au son MP3 (essayé sur le Mac, macOS 26).
            b.extend(esds(if a.rate >= 32000 { 0x6B } else { 0x69 }, buffer, max_rate, avg_rate, &[]));
            b".mp3"
        }
        AudioKind::Ac3 => {
            let (fscod, bsid, bsmod, acmod, lfeon, code) = ac3_header(first).ok_or(Failure::Broken("première trame AC-3 illisible".into()))?;
            let v = (fscod << 22) | (bsid << 17) | (bsmod << 14) | (acmod << 11) | (lfeon << 10) | (code << 5);
            b.extend(fmp4::mk(b"dac3", &v.to_be_bytes()[1..]));
            b"ac-3"
        }
        AudioKind::Eac3 => {
            let e = eac3_frame(first).ok_or(Failure::Broken("première trame E-AC-3 illisible".into()))?;
            let mut bits: Vec<(u32, usize)> = vec![(e.data_rate.min(8191), 13), (e.substreams.len() as u32 - 1, 3)];
            for &(fscod, bsid, bsmod, acmod, lfeon, deps, chan_loc) in &e.substreams {
                bits.extend_from_slice(&[(fscod, 2), (bsid, 5), (0, 1), (0, 1), (bsmod, 3), (acmod, 3), (lfeon, 1), (0, 3), (deps, 4)]);
                bits.push(if deps > 0 { (chan_loc, 9) } else { (0, 1) });
            }
            b.extend(fmp4::mk(b"dec3", &pack_bits(&bits)));
            b"ec-3"
        }
        AudioKind::Flac(info) => {
            let mut p = vec![0x80, 0, 0, 34];
            p.extend_from_slice(info);
            b.extend(full(b"dfLa", 0, 0, &p));
            b"fLaC"
        }
        AudioKind::Alac(config) => {
            b.extend(full(b"alac", 0, 0, config));
            b"alac"
        }
    };
    Ok(fmp4::mk(kind, &b))
}

fn pack_bits(fields: &[(u32, usize)]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut acc = 0u64;
    let mut n = 0usize;
    for &(value, width) in fields {
        acc = (acc << width) | (value as u64 & ((1u64 << width) - 1));
        n += width;
        while n >= 8 {
            out.push((acc >> (n - 8)) as u8);
            n -= 8;
        }
    }
    if n > 0 {
        out.push((acc << (8 - n)) as u8);
    }
    out
}

/// Une demi-seconde de film par bloc : les deux pistes entrelacées, une lecture à peu près suivie.
const WINDOW_NS: i128 = 500_000_000;
/// Ce qui est lu d'un coup dans le MKV pour une fenêtre (au-delà, trame par trame).
const SPAN_MAX: u64 = 32 * 1024 * 1024;

/// Un bloc du mdat : sa piste, son premier échantillon, combien.
#[derive(Clone, Copy)]
struct Chunk {
    track: usize,
    first: usize,
    count: usize,
}

/// Les blocs, dans l'ordre du mdat : par fenêtre d'une demi-seconde de décodage, la vidéo puis le son.
fn chunks(times: [&Times; 2], zero_ns: i128) -> Vec<Chunk> {
    let window = |t: &Times, i: usize| ((t.decode_ns[i] - zero_ns).max(0) / WINDOW_NS) as u64;
    let mut out = Vec::new();
    let mut next = [0usize; 2];
    let lens = [times[0].decode_ns.len(), times[1].decode_ns.len()];
    while next[0] < lens[0] || next[1] < lens[1] {
        // La fenêtre la plus tôt parmi ce qui reste.
        let w = (0..2).filter(|&k| next[k] < lens[k]).map(|k| window(times[k], next[k])).min().unwrap_or(0);
        for k in 0..2 {
            let first = next[k];
            while next[k] < lens[k] && window(times[k], next[k]) <= w {
                next[k] += 1;
            }
            if next[k] > first {
                out.push(Chunk { track: k, first, count: next[k] - first });
            }
        }
    }
    out
}

/// Le moov, avec les positions des blocs (`positions`, dans l'ordre de `order`) ou des zéros.
#[allow(clippy::too_many_arguments)]
fn moov(video: &VideoOut, video_config: &[u8], audio_entry: &[u8], langs: [&str; 2], times: [&Times; 2], sizes: [&[u32]; 2], keys: &[u32], order: &[Chunk], positions: &[u64], zero_ns: i128, long: bool) -> Vec<u8> {
    let mut traks = Vec::new();
    let mut movie = 0u64;
    for k in 0..2 {
        let t = times[k];
        let mut track = fmp4::Track::default();
        track.sizes = sizes[k].to_vec();
        track.durations = t.durations.clone();
        track.offsets = t.offsets.clone();
        track.any_offset = t.offsets.iter().any(|&o| o != 0);
        track.sync = if k == 0 { keys.to_vec() } else { (1..=sizes[k].len() as u32).collect() };
        track.chunks = order
            .iter()
            .zip(positions.iter().chain(std::iter::repeat(&0)))
            .filter(|(c, _)| c.track == k)
            .map(|(c, &p)| (p, c.count as u32, 1))
            .collect();
        let empty_ms = ((t.start_ns - zero_ns).max(0) / 1_000_000) as u64;
        let shown_ms = fmp4::scale(t.shown, 1000, t.timescale);
        movie = movie.max(empty_ms + shown_ms);
        let media: u64 = t.durations.iter().map(|&d| d as u64).sum();
        let audio_track = k == 1;
        let (w, h) = match (audio_track, video.pasp) {
            (true, _) => (0, 0),
            // La largeur affichée, en 16.16 dans tkhd : au plus 65535.
            (false, Some((hs, vs))) => (((video.width as u64 * hs as u64 + vs as u64 / 2) / vs as u64).min(0xFFFF) as u32, video.height),
            (false, None) => (video.width, video.height),
        };
        let mut description = 1u32.to_be_bytes().to_vec();
        if audio_track {
            description.extend_from_slice(audio_entry);
        } else {
            description.extend(visual_entry(video, video_config));
        }
        let mut stbl = full(b"stsd", 0, 0, &description);
        stbl.extend(fmp4::sample_tables(&track, long));
        let mut minf = if audio_track { full(b"smhd", 0, 0, &[0u8; 4]) } else { full(b"vmhd", 0, 1, &[0u8; 8]) };
        minf.extend(dinf());
        minf.extend(fmp4::mk(b"stbl", &stbl));
        let mut mdia = mdhd(t.timescale, media, langs[k]);
        mdia.extend(hdlr(audio_track));
        mdia.extend(fmp4::mk(b"minf", &minf));
        let mut trak = tkhd(k as u32 + 1, empty_ms + shown_ms, audio_track, w, h);
        trak.extend(edts(empty_ms, shown_ms, t.media_time));
        trak.extend(fmp4::mk(b"mdia", &mdia));
        traks.extend(fmp4::mk(b"trak", &trak));
    }
    let mut body = mvhd(movie, 3);
    body.extend(traks);
    fmp4::mk(b"moov", &body)
}

fn ftyp(video: &VideoOut) -> Vec<u8> {
    let mut b = b"isom".to_vec();
    b.extend_from_slice(&0x200u32.to_be_bytes());
    b.extend_from_slice(b"isomiso2");
    if video.kind == VideoKind::Avc {
        b.extend_from_slice(b"avc1");
    }
    b.extend_from_slice(b"mp41");
    fmp4::mk(b"ftyp", &b)
}

/// Les octets d'une trame : ceux retirés à l'écriture du MKV, puis les siens.
fn frame_bytes(src: &mut Src, strip: &[u8], f: &Frame) -> Result<Vec<u8>, Failure> {
    let mut out = Vec::with_capacity(strip.len() + f.size as usize);
    out.extend_from_slice(strip);
    let at = out.len();
    out.resize(at + f.size as usize, 0);
    src.read_at(f.pos, &mut out[at..])?;
    Ok(out)
}

/// Refait le MKV `src_path` en MP4 ordinaire à `dst_path` (écrasé). Une erreur ne laisse rien à `dst_path`.
pub fn remux(src_path: &Path, dst_path: &Path, choice: Choice, tick: Tick<'_>) -> Result<Report, Failure> {
    let made = remux_into(src_path, dst_path, choice, tick);
    if made.is_err() {
        let _ = fs::remove_file(dst_path);
    }
    made
}

fn remux_into(src_path: &Path, dst_path: &Path, choice: Choice, tick: Tick<'_>) -> Result<Report, Failure> {
    let began = Instant::now();
    let mut src = Src::open(src_path)?;
    let len = src.len;
    let head = head(&mut src)?.ok_or(Failure::Broken("le fichier est coupé avant la liste des pistes".into()))?;
    let (vi, ai, video, audio) = plan(&head, choice)?;
    let (vt, at) = (&head.tracks[vi], &head.tracks[ai]);
    let mut notes = Vec::new();
    let per_frame: Option<fn(&[u8]) -> Option<u32>> = match audio.kind {
        AudioKind::Eac3 => Some(|f| eac3_frame(f).map(|e| e.samples)),
        AudioKind::Flac(_) => Some(flac_samples),
        AudioKind::Alac(_) => Some(alac_partial),
        _ => None,
    };
    let mut kept = [
        Kept { number: vt.number, strip: vt.strip.clone(), frames: Vec::new(), samples: Vec::new(), per_frame: None },
        Kept { number: at.number, strip: at.strip.clone(), frames: Vec::new(), samples: Vec::new(), per_frame },
    ];
    if !vt.strip.is_empty() || !at.strip.is_empty() {
        notes.push("en-têtes retirés des trames remis".into());
    }

    // Première passe : 0 à 30 %.
    index(&mut src, &head, &mut kept, &mut notes, &mut |pos| tick((pos.min(len) * 300 / len.max(1)) as u32))?;
    let [kv, ka] = &kept;
    if kv.frames.is_empty() {
        return broken("pas une image dans le film");
    }
    if ka.frames.is_empty() {
        return broken("pas une trame de son dans la piste choisie");
    }
    if kv.frames.iter().any(|f| f.lace > 0) {
        // Jamais vu pour du H.264 ou du HEVC : les temps de ces images ne seraient que devinés.
        return unsupported("images vidéo lacées");
    }
    tick(300)?;
    let index_ms = began.elapsed().as_millis() as u64;
    let write_began = Instant::now();

    // La configuration du codec vidéo ; celle du son d'après sa première trame.
    let first_key = kv.frames.iter().find(|f| f.key).copied().ok_or(Failure::Broken("pas d'image clé dans le film".into()))?;
    let video_config = match video.kind {
        VideoKind::Avc => video.config.clone(),
        VideoKind::Hevc => {
            let keyframe = if video.arrays_from_keyframe { Some(frame_bytes(&mut src, &kv.strip, &first_key)?) } else { None };
            hvcc_for_hvc1(&video.config, keyframe.as_deref(), video.nal_len)?
        }
    };
    let first_audio = frame_bytes(&mut src, &ka.strip, &ka.frames[0])?;
    let mut audio = audio;
    let mut constant = audio.frame;
    match audio.kind {
        AudioKind::Mp3 => {
            let (samples, rate, channels) = mp3_header(&first_audio).ok_or(Failure::Broken("première trame MP3 illisible".into()))?;
            constant = samples;
            audio.rate = rate;
            audio.channels = channels;
        }
        AudioKind::Eac3 => {
            let e = eac3_frame(&first_audio).ok_or(Failure::Broken("première trame E-AC-3 illisible".into()))?;
            audio.rate = e.rate;
        }
        AudioKind::Ac3 => {
            // bsid 9 et 10 : la moitié et le quart de la fréquence dite par fscod.
            let (fscod, bsid, ..) = ac3_header(&first_audio).ok_or(Failure::Broken("première trame AC-3 illisible".into()))?;
            audio.rate = AC3_RATES[fscod as usize] >> bsid.saturating_sub(8);
        }
        _ => {}
    }

    // Les temps, et les tables.
    let vtimes = video_times(&kv.frames, head.scale, vt.default_duration, &mut notes)?;
    let atimes = audio_times(&ka.frames, &ka.samples, constant, audio.rate, head.scale, at.codec_delay, &mut notes)?;
    let zero_ns = vtimes.start_ns.min(atimes.start_ns);
    let strip = [kv.strip.len() as u32, ka.strip.len() as u32];
    let vsizes: Vec<u32> = kv.frames.iter().map(|f| f.size + strip[0]).collect();
    let asizes: Vec<u32> = ka.frames.iter().map(|f| f.size + strip[1]).collect();
    let keys: Vec<u32> = kv.frames.iter().enumerate().filter(|(_, f)| f.key).map(|(i, _)| i as u32 + 1).collect();
    let audio_bytes: u64 = asizes.iter().map(|&s| s as u64).sum();
    let audio_secs = atimes.shown as f64 / audio.rate as f64;
    let avg_rate = if audio_secs > 0.0 { (audio_bytes as f64 * 8.0 / audio_secs) as u32 } else { 0 };
    let max_rate = {
        // Le débit de la seconde la plus chargée. Les temps de décodage du son vont croissant : chaque
        // seconde est d'un seul tenant, rien n'est compté pour une seconde vide (un trou d'un jour dans le
        // son ne fait pas une table de 86 400 cases).
        let (mut best, mut second, mut bits) = (0u64, 0i128, 0u64);
        for (i, &s) in asizes.iter().enumerate() {
            let this = (atimes.decode_ns[i] - atimes.start_ns).max(0) / 1_000_000_000;
            if this != second {
                best = best.max(bits);
                (second, bits) = (this, 0);
            }
            bits += s as u64 * 8;
        }
        best.max(bits).min(u32::MAX as u64) as u32
    };
    let buffer = asizes.iter().copied().max().unwrap_or(0);
    let entry = audio_entry(&audio, &first_audio, buffer, max_rate, avg_rate)?;
    let order = chunks([&vtimes, &atimes], zero_ns);
    let langs = [iso639_t(&vt.language), iso639_t(&at.language)];
    let langs = [langs[0].as_str(), langs[1].as_str()];
    let file_type = ftyp(&video);
    let data_len: u64 = vsizes.iter().map(|&s| s as u64).sum::<u64>() + audio_bytes;
    let movie_ms = [&vtimes, &atimes].iter().map(|t| ((t.start_ns - zero_ns).max(0) / 1_000_000) as u64 + fmp4::scale(t.shown, 1000, t.timescale)).max().unwrap_or(0);

    // La taille du moov ne dépend que du nombre de blocs et de la largeur de leurs positions.
    let short = moov(&video, &video_config, &entry, langs, [&vtimes, &atimes], [&vsizes, &asizes], &keys, &order, &[], zero_ns, false).len() as u64;
    let long = file_type.len() as u64 + short + 8 + data_len > u32::MAX as u64;
    let moov_len = if long { moov(&video, &video_config, &entry, langs, [&vtimes, &atimes], [&vsizes, &asizes], &keys, &order, &[], zero_ns, true).len() as u64 } else { short };
    let mdat_head = if long { 16u64 } else { 8 };
    let data_start = file_type.len() as u64 + moov_len + mdat_head;
    let sizes = [&vsizes[..], &asizes[..]];
    let mut positions = Vec::with_capacity(order.len());
    let mut at_byte = data_start;
    for c in &order {
        positions.push(at_byte);
        at_byte += sizes[c.track][c.first..c.first + c.count].iter().map(|&s| s as u64).sum::<u64>();
    }
    let movie_box = moov(&video, &video_config, &entry, langs, [&vtimes, &atimes], [&vsizes, &asizes], &keys, &order, &positions, zero_ns, long);
    if movie_box.len() as u64 != moov_len {
        return broken("taille du moov changeante");
    }

    // Seconde passe : 30 à 100 %. Le MP4 s'écrit d'un trait, les trames de chaque fenêtre lues d'un coup.
    let out = File::create(dst_path)?;
    let mut w = BufWriter::with_capacity(8 * 1024 * 1024, out);
    w.write_all(&file_type)?;
    w.write_all(&movie_box)?;
    if long {
        w.write_all(&1u32.to_be_bytes())?;
        w.write_all(b"mdat")?;
        w.write_all(&(data_len + 16).to_be_bytes())?;
    } else {
        w.write_all(&((data_len + 8) as u32).to_be_bytes())?;
        w.write_all(b"mdat")?;
    }
    let frames = [&kv.frames[..], &ka.frames[..]];
    let strips = [&kv.strip[..], &ka.strip[..]];
    let mut written = 0u64;
    let mut last_tick = 0u64;
    let mut span: Vec<u8> = Vec::new();
    let mut c = 0usize;
    while c < order.len() {
        // Les blocs d'une même fenêtre : ceux qui se suivent jusqu'à ce qu'une piste revienne.
        let mut group_end = c + 1;
        while group_end < order.len() && order[group_end].track != order[c].track && group_end - c < 2 {
            group_end += 1;
        }
        let group = &order[c..group_end];
        let (lo, hi) = group.iter().fold((u64::MAX, 0u64), |(lo, hi), ch| {
            frames[ch.track][ch.first..ch.first + ch.count].iter().fold((lo, hi), |(lo, hi), f| (lo.min(f.pos), hi.max(f.pos + f.size as u64)))
        });
        let together = hi > lo && hi - lo <= SPAN_MAX;
        if together {
            span.resize((hi - lo) as usize, 0);
            src.read_at(lo, &mut span)?;
        }
        for ch in group {
            for f in &frames[ch.track][ch.first..ch.first + ch.count] {
                w.write_all(strips[ch.track])?;
                if together {
                    let from = (f.pos - lo) as usize;
                    w.write_all(&span[from..from + f.size as usize])?;
                } else {
                    let bytes = frame_bytes(&mut src, &[], f)?;
                    w.write_all(&bytes)?;
                }
                written += f.size as u64 + strips[ch.track].len() as u64;
            }
        }
        if written - last_tick >= 16 * 1024 * 1024 {
            tick(300 + (written * 700 / data_len.max(1)) as u32)?;
            last_tick = written;
        }
        c = group_end;
    }
    let file = w.into_inner().map_err(|e| Failure::Io(e.error().to_string()))?;
    file.sync_all()?;
    drop(file);
    if written != data_len {
        return broken("données écrites incomplètes");
    }

    // Relu : les boîtes, les tables, et quelques trames comparées octet pour octet au MKV.
    check(dst_path, &mut src, &frames, &strips, [vsizes.len(), asizes.len()])?;
    tick(1000)?;
    Ok(Report {
        summary: Summary { video: video.summary, audio: audio.summary },
        video_samples: vsizes.len() as u64,
        audio_samples: asizes.len() as u64,
        duration_ms: movie_ms,
        size: fs::metadata(dst_path)?.len(),
        index_ms,
        write_ms: write_began.elapsed().as_millis() as u64,
        notes,
    })
}

/// Le MP4 écrit, relu : `ftyp · moov · mdat` et rien d'autre, le bon nombre d'échantillons dans chaque
/// table, et des trames prises au début, au milieu et à la fin, les mêmes octets que dans le MKV.
fn check(path: &Path, src: &mut Src, frames: &[&[Frame]; 2], strips: &[&[u8]; 2], counts: [usize; 2]) -> Result<(), Failure> {
    let bad = |what: &str| Failure::Broken(format!("MP4 écrit incorrect : {what}"));
    let mut file = File::open(path)?;
    let len = file.metadata()?.len();
    let mut at = 0u64;
    let mut kinds = Vec::new();
    let mut movie = None;
    let mut mdat = (0u64, 0u64);
    while let Some(b) = fmp4::top_box(&mut file, at, len).map_err(|e| bad(&e))? {
        kinds.push(b.kind);
        if &b.kind == b"moov" {
            movie = Some(fmp4::read_box(&mut file, &b).map_err(|e| bad(&e))?);
        } else if &b.kind == b"mdat" {
            mdat = (b.start, b.start + b.size);
        }
        at = b.start + b.size;
    }
    if at != len || kinds != [*b"ftyp", *b"moov", *b"mdat"] {
        return Err(bad("boîtes de premier niveau"));
    }
    let movie = movie.ok_or_else(|| bad("pas de moov"))?;
    let top = fmp4::children(&movie).map_err(|e| bad(&e))?;
    let moov_box = top.first().ok_or_else(|| bad("moov vide"))?;
    let traks: Vec<_> = fmp4::children(moov_box.body).map_err(|e| bad(&e))?.into_iter().filter(|b| &b.kind == b"trak").collect();
    if traks.len() != 2 {
        return Err(bad("pistes"));
    }
    for (k, trak) in traks.iter().enumerate() {
        let path = [b"mdia", b"minf", b"stbl"];
        let mut list = fmp4::children(trak.body).map_err(|e| bad(&e))?;
        let mut stbl_body: &[u8] = &[];
        for (depth, name) in path.iter().enumerate() {
            let found = fmp4::find(&list, name).ok_or_else(|| bad("tables introuvables"))?;
            stbl_body = found.body;
            if depth + 1 < path.len() {
                list = fmp4::children(found.body).map_err(|e| bad(&e))?;
            }
        }
        let stbl = fmp4::children(stbl_body).map_err(|e| bad(&e))?;
        let table = |name: &[u8; 4]| fmp4::find(&stbl, name).map(|b| b.body);
        let be = |b: &[u8], at: usize| fmp4::be32(b, at).map_err(|e| bad(&e));
        let stsz = table(b"stsz").ok_or_else(|| bad("stsz"))?;
        let count = be(stsz, 8)? as usize;
        if count != counts[k] {
            return Err(bad("nombre d'échantillons"));
        }
        let stts = table(b"stts").ok_or_else(|| bad("stts"))?;
        let mut total = 0usize;
        for i in 0..be(stts, 4)? as usize {
            total += be(stts, 8 + i * 8)? as usize;
        }
        if total != count {
            return Err(bad("stts"));
        }
        if let Some(ctts) = table(b"ctts") {
            let mut total = 0usize;
            for i in 0..be(ctts, 4)? as usize {
                total += be(ctts, 8 + i * 8)? as usize;
            }
            if total != count {
                return Err(bad("ctts"));
            }
        }
        let (offsets, wide) = match (table(b"stco"), table(b"co64")) {
            (Some(b), None) => (b, false),
            (None, Some(b)) => (b, true),
            _ => return Err(bad("positions des blocs")),
        };
        let chunk_count = be(offsets, 4)? as usize;
        let chunk_at = |i: usize| -> Result<u64, Failure> {
            if wide {
                fmp4::be64(offsets, 8 + i * 8).map_err(|e| bad(&e))
            } else {
                Ok(be(offsets, 8 + i * 4)? as u64)
            }
        };
        // stsc : les échantillons de chaque bloc ; d'où la position de chaque échantillon.
        let stsc = table(b"stsc").ok_or_else(|| bad("stsc"))?;
        let runs: Vec<(usize, usize)> = (0..be(stsc, 4)? as usize).map(|i| Ok((be(stsc, 8 + i * 12)? as usize, be(stsc, 12 + i * 12)? as usize))).collect::<Result<_, Failure>>()?;
        let wanted: Vec<usize> = {
            let mut w: Vec<usize> = (0..16).map(|i| i * (count - 1) / 15).collect();
            w.dedup();
            w
        };
        let mut sample = 0usize;
        let mut next_wanted = 0usize;
        for chunk in 0..chunk_count {
            let per = runs.iter().rev().find(|(first, _)| *first <= chunk + 1).map(|r| r.1).ok_or_else(|| bad("stsc"))?;
            let mut pos = chunk_at(chunk)?;
            for s in sample..sample + per {
                let size = be(stsz, 12 + s * 4)? as u64;
                if pos < mdat.0 || pos + size > mdat.1 {
                    return Err(bad("échantillon hors du mdat"));
                }
                if next_wanted < wanted.len() && wanted[next_wanted] == s {
                    next_wanted += 1;
                    let mut ours = vec![0u8; size as usize];
                    file.seek(SeekFrom::Start(pos))?;
                    file.read_exact(&mut ours)?;
                    let theirs = frame_bytes(src, strips[k], &frames[k][s])?;
                    if ours != theirs {
                        return Err(bad("une trame ne correspond pas au MKV"));
                    }
                }
                pos += size;
            }
            sample += per;
        }
        if sample != count || next_wanted != wanted.len() {
            return Err(bad("blocs et échantillons"));
        }
    }
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Un élément EBML : identifiant, taille (sur 8 octets, ou inconnue), contenu.
    pub(crate) fn el(id: u32, body: &[u8]) -> Vec<u8> {
        let mut out = id_bytes(id);
        out.push(0x01);
        out.extend_from_slice(&(body.len() as u64).to_be_bytes()[1..]);
        out.extend_from_slice(body);
        out
    }

    fn id_bytes(id: u32) -> Vec<u8> {
        let bytes = id.to_be_bytes();
        let skip = bytes.iter().position(|&b| b != 0).unwrap_or(3);
        bytes[skip..].to_vec()
    }

    /// Un élément de taille inconnue (sa fin est le premier élément qui n'est pas des siens).
    fn el_unknown(id: u32, body: &[u8]) -> Vec<u8> {
        let mut out = id_bytes(id);
        out.push(0x01);
        out.extend_from_slice(&[0xFF; 7]);
        out.extend_from_slice(body);
        out
    }

    fn u(id: u32, v: u64) -> Vec<u8> {
        el(id, &v.to_be_bytes())
    }

    fn s(id: u32, v: &str) -> Vec<u8> {
        el(id, v.as_bytes())
    }

    fn f(id: u32, v: f64) -> Vec<u8> {
        el(id, &v.to_be_bytes())
    }

    /// Un SimpleBlock : piste, temps relatif au Cluster, drapeaux, puis le reste (tailles lacées et données).
    fn simple(track: u8, rel: i16, flags: u8, rest: &[u8]) -> Vec<u8> {
        let mut body = vec![0x80 | track];
        body.extend_from_slice(&rel.to_be_bytes());
        body.push(flags);
        body.extend_from_slice(rest);
        el(SIMPLE_BLOCK, &body)
    }

    /// Une trame AC-3 à 48 kHz, 5.1 (acmod 7, lfeon 1), de `size` octets, sans son mot de synchronisation
    /// si `stripped`.
    fn ac3_frame(size: usize, tag: u8, stripped: bool) -> Vec<u8> {
        // fscod 0, frmsizecod 0x1C (bit_rate_code 14), bsid 8, bsmod 0, acmod 7, cmixlev 1, surmixlev 1, lfeon 1.
        let mut frame = vec![0x0B, 0x77, 0x12, 0x34, 0x1C, 0x40, 0xEB];
        frame.resize(size, tag);
        if stripped {
            frame.drain(..2);
        }
        frame
    }

    /// Une image H.264 (NAL de 4 octets de longueur) dont le contenu dit son numéro.
    fn picture(n: u8, len: usize) -> Vec<u8> {
        let mut nal = vec![0x65, n];
        nal.resize(len - 4, n);
        let mut out = ((len - 4) as u32).to_be_bytes().to_vec();
        out.extend(nal);
        out
    }

    /// Un petit MKV : H.264 à 25 images par seconde avec images B (ordre de décodage I P B B P B B…), un
    /// son AC-3 à en-tête retiré, lacé des trois façons, dans un Segment et des Clusters de taille inconnue,
    /// avec Void et CRC-32, une image dans un BlockGroup.
    pub(crate) fn sample_mkv() -> (Vec<u8>, Vec<Vec<u8>>, Vec<Vec<u8>>) {
        let avcc = [1u8, 100, 0, 40, 0xFF, 0xE1, 0, 4, 0x67, 100, 0, 40, 1, 0, 4, 0x68, 0xEE, 0x3C, 0x80];
        let video_track = [
            u(TRACK_NUMBER, 1),
            u(TRACK_TYPE, 1),
            s(CODEC_ID, "V_MPEG4/ISO/AVC"),
            el(CODEC_PRIVATE, &avcc),
            u(DEFAULT_DURATION, 40_000_000),
            el(VIDEO, &[u(PIXEL_WIDTH, 720), u(PIXEL_HEIGHT, 576), u(DISPLAY_WIDTH, 1024), u(DISPLAY_HEIGHT, 576)].concat()),
        ]
        .concat();
        let stripping = el(CONTENT_ENCODING, &el(CONTENT_COMPRESSION, &[u(CONTENT_COMP_ALGO, 3), el(CONTENT_COMP_SETTINGS, &[0x0B, 0x77])].concat()));
        let audio_track = [
            u(TRACK_NUMBER, 2),
            u(TRACK_TYPE, 2),
            s(CODEC_ID, "A_AC3"),
            s(LANGUAGE, "fre"),
            el(AUDIO, &[f(SAMPLING_FREQUENCY, 48000.0), u(CHANNELS, 6)].concat()),
            el(CONTENT_ENCODINGS, &stripping),
        ]
        .concat();
        // Une piste de sous-titres entre les deux : elle n'est pas gardée.
        let subtitle_track = [u(TRACK_NUMBER, 3), u(TRACK_TYPE, 17), s(CODEC_ID, "S_TEXT/UTF8")].concat();
        let tracks = el(TRACKS, &[el(TRACK_ENTRY, &video_track), el(TRACK_ENTRY, &subtitle_track), el(TRACK_ENTRY, &audio_track)].concat());
        let info = el(INFO, &[u(TIMESTAMP_SCALE, 1_000_000), f(0x4489, 480.0)].concat());

        // Les images, dans l'ordre du fichier, avec leur temps d'affichage (ms) : I0 P120 B40 B80 P240 B160 B200 …
        let shown = [0i16, 120, 40, 80, 240, 160, 200, 360, 280, 320, 440, 400];
        let pictures: Vec<Vec<u8>> = shown.iter().enumerate().map(|(i, _)| picture(i as u8, 40 + i * 3)).collect();
        // Le son : 1536 échantillons à 48 kHz, 32 ms par trame ; 15 trames de 64 octets.
        let sound: Vec<Vec<u8>> = (0..15).map(|i| ac3_frame(64, 0xA0 + i as u8, false)).collect();
        let stripped: Vec<Vec<u8>> = sound.iter().map(|t| t[2..].to_vec()).collect();

        let mut first = u(CLUSTER_TIMESTAMP, 0);
        first.extend(el(CRC32, &[1, 2, 3, 4]));
        first.extend(simple(1, shown[0], 0x80, &pictures[0]));
        // Trois trames lacées Xiph (temps 0).
        let mut xiph = vec![2u8, stripped[0].len() as u8, stripped[1].len() as u8];
        xiph.extend(stripped[0..3].concat());
        first.extend(simple(2, 0, 0x02, &xiph));
        first.extend(simple(1, shown[1], 0x00, &pictures[1]));
        first.extend(el(VOID, &[0; 5]));
        first.extend(simple(1, shown[2], 0x00, &pictures[2]));
        // Trois trames lacées EBML (temps 96) : 62, puis +0, +0.
        let mut ebml = vec![2u8, 0x40, 62, 0xBF];
        ebml.extend(stripped[3..6].concat());
        first.extend(simple(2, 96, 0x06, &ebml));
        first.extend(simple(1, shown[3], 0x00, &pictures[3]));
        let mut second = u(CLUSTER_TIMESTAMP, 200);
        // Une image dans un BlockGroup avec ReferenceBlock (pas une image clé), puis une image clé dans un BlockGroup.
        let mut b4 = vec![0x81];
        b4.extend_from_slice(&(shown[4] - 200).to_be_bytes());
        b4.push(0);
        b4.extend_from_slice(&pictures[4]);
        second.extend(el(BLOCK_GROUP, &[el(BLOCK, &b4), u(REFERENCE_BLOCK, 1)].concat()));
        // Trois trames lacées « fixe » (temps 192).
        let mut fixed = vec![2u8];
        fixed.extend(stripped[6..9].concat());
        second.extend(simple(2, 192 - 200, 0x04, &fixed));
        for i in 5..7 {
            second.extend(simple(1, shown[i] - 200, 0x00, &pictures[i]));
        }
        for (k, t) in stripped[9..15].iter().enumerate() {
            second.extend(simple(2, (288 + 32 * k as i16) - 200, 0x80, t));
        }
        let mut b7 = vec![0x81];
        b7.extend_from_slice(&(shown[7] - 200).to_be_bytes());
        b7.push(0);
        b7.extend_from_slice(&pictures[7]);
        second.extend(el(BLOCK_GROUP, &el(BLOCK, &b7)));
        for i in 8..12 {
            second.extend(simple(1, shown[i] - 200, 0x00, &pictures[i]));
        }
        let segment = [info, tracks, el_unknown(CLUSTER, &first), el_unknown(CLUSTER, &second)].concat();
        let header = el(EBML, &[s(DOC_TYPE, "matroska"), u(DOC_READ_VERSION, 2)].concat());
        let file = [header, el_unknown(SEGMENT, &segment)].concat();
        (file, pictures, sound)
    }

    fn temp(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("kaona-mkv2mp4-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        dir.join(name)
    }

    fn boxes(data: &[u8], path: &[&[u8; 4]]) -> Vec<u8> {
        let mut body = data;
        for name in path {
            let list = fmp4::children(body).unwrap();
            body = fmp4::find(&list, name).unwrap_or_else(|| panic!("{}", String::from_utf8_lossy(*name))).body;
        }
        body.to_vec()
    }

    #[test]
    fn a_small_mkv_becomes_a_regular_mp4() {
        let (mkv, pictures, sound) = sample_mkv();
        let src = temp("petit.mkv");
        let dst = temp("petit.mp4");
        fs::write(&src, &mkv).unwrap();
        let choice = Choice { video: 1, audio: 1 };
        assert_eq!(probe(&src, choice).unwrap().map(|s| s.audio), Some("AC-3 6 can. 48000 Hz fra".into()));
        let mut ticks = Vec::new();
        let report = remux(&src, &dst, choice, &mut |p| {
            ticks.push(p);
            Ok(())
        })
        .unwrap();
        assert_eq!((report.video_samples, report.audio_samples), (12, 15));
        assert_eq!(ticks.last(), Some(&1000));
        assert!(report.notes.iter().any(|n| n.contains("en-têtes retirés")), "{:?}", report.notes);
        let mp4 = fs::read(&dst).unwrap();
        let top = fmp4::children(&mp4).unwrap();
        let kinds: Vec<_> = top.iter().map(|b| b.kind).collect();
        assert_eq!(kinds, [*b"ftyp", *b"moov", *b"mdat"]);
        let moov = top[1].whole;
        let traks: Vec<Vec<u8>> = fmp4::children(top[1].body).unwrap().iter().filter(|b| &b.kind == b"trak").map(|b| b.body.to_vec()).collect();
        assert_eq!(traks.len(), 2);
        let _ = moov;

        // La vidéo : 25 images/s, échelle 25000, 1000 par image. L'ordre de décodage est celui du fichier ;
        // le n-ième temps de décodage est le n-ième temps d'affichage trié, reculé d'une image (une image B,
        // B40, s'affiche une image avant le rang où elle est décodée).
        let stbl = boxes(&traks[0], &[b"mdia", b"minf", b"stbl"]);
        let tables = fmp4::children(&stbl).unwrap();
        let get = |name: &[u8; 4]| fmp4::find(&tables, name).unwrap().body.to_vec();
        let words = |b: &[u8], from: usize| -> Vec<u32> { b[from..].chunks(4).map(|c| u32::from_be_bytes([c[0], c[1], c[2], c[3]])).collect() };
        assert_eq!(words(&get(b"stts"), 4), [1, 12, 1000]);
        // ctts : affichage + 1000 − décodage, pour I0 P120 B40 B80 P240 B160 B200 I360 P280 B320 P440 B400.
        let ctts = words(&get(b"ctts"), 4);
        let mut offsets = Vec::new();
        for pair in ctts[1..].chunks(2) {
            offsets.extend(std::iter::repeat(pair[1]).take(pair[0] as usize));
        }
        let shown = [0u32, 120, 40, 80, 240, 160, 200, 360, 280, 320, 440, 400];
        let expect: Vec<u32> = (0..12).map(|i| shown[i] * 25 + 1000 - i as u32 * 1000).collect();
        assert_eq!(offsets, expect);
        // Les images clés : la 1re et la 8e (le BlockGroup sans ReferenceBlock) ; pas la 5e (avec).
        assert_eq!(words(&get(b"stss"), 4), [2, 1, 8]);
        // Le montage commence à la première image affichée (le média à 1000 : une image).
        let elst = boxes(&traks[0], &[b"edts", b"elst"]);
        assert_eq!(words(&elst, 4), [1, 480, 1000, 0x0001_0000]);
        // Les pixels 1024/720 : 64:45, et la largeur affichée.
        let stsd = get(b"stsd");
        assert_eq!(&stsd[12..16], b"avc1");
        assert!(stsd.windows(16).any(|w| w == [0, 0, 0, 16, b'p', b'a', b's', b'p', 0, 0, 0, 64, 0, 0, 0, 45]));
        let tkhd = boxes(&traks[0], &[b"tkhd"]);
        assert_eq!(u32::from_be_bytes([tkhd[76], tkhd[77], tkhd[78], tkhd[79]]) >> 16, 1024);

        // Le son : 15 trames de 1536 échantillons (mdhd 48000), le mot de synchronisation remis.
        let stbl = boxes(&traks[1], &[b"mdia", b"minf", b"stbl"]);
        let tables = fmp4::children(&stbl).unwrap();
        let get = |name: &[u8; 4]| fmp4::find(&tables, name).unwrap().body.to_vec();
        assert_eq!(words(&get(b"stts"), 4), [1, 15, 1536]);
        assert!(fmp4::find(&tables, b"stss").is_none() && fmp4::find(&tables, b"ctts").is_none());
        let stsd = get(b"stsd");
        assert_eq!(&stsd[12..16], b"ac-3");
        // dac3 : fscod 0, bsid 8, bsmod 0, acmod 7, lfeon 1, bit_rate_code 14.
        assert!(stsd.windows(7).any(|w| w == [b'd', b'a', b'c', b'3', 0x10, 0x3D, 0xC0]), "{stsd:?}");
        let mdhd = boxes(&traks[1], &[b"mdia", b"mdhd"]);
        assert_eq!(u32::from_be_bytes([mdhd[12], mdhd[13], mdhd[14], mdhd[15]]), 48000);
        // La langue : « fre » du MKV devient « fra ».
        let lang = u16::from_be_bytes([mdhd[20], mdhd[21]]);
        assert_eq!([(lang >> 10) as u8 + 0x60, ((lang >> 5) & 31) as u8 + 0x60, (lang & 31) as u8 + 0x60], *b"fra");

        // Les octets : chaque image et chaque trame, où les tables les placent.
        for (k, expected) in [(0usize, &pictures), (1, &sound)] {
            let stbl = boxes(&traks[k], &[b"mdia", b"minf", b"stbl"]);
            let tables = fmp4::children(&stbl).unwrap();
            let get = |name: &[u8; 4]| fmp4::find(&tables, name).unwrap().body.to_vec();
            let sizes = words(&get(b"stsz"), 12);
            let chunks = words(&get(b"stco"), 8);
            let stsc = words(&get(b"stsc"), 8);
            let mut sample = 0usize;
            for (c, &offset) in chunks.iter().enumerate() {
                let per = stsc.chunks(3).rev().find(|r| r[0] as usize <= c + 1).unwrap()[1] as usize;
                let mut at = offset as usize;
                for s in sample..sample + per {
                    assert_eq!(&mp4[at..at + sizes[s] as usize], &expected[s][..], "piste {k}, échantillon {s}");
                    at += sizes[s] as usize;
                }
                sample += per;
            }
            assert_eq!(sample, expected.len());
        }
        let _ = fs::remove_file(&src);
        let _ = fs::remove_file(&dst);
    }

    #[test]
    fn what_the_iphone_cannot_read_is_refused_before_writing() {
        let (mkv, ..) = sample_mkv();
        let src = temp("refus.mkv");
        let dst = temp("refus.mp4");
        let choice = Choice { video: 1, audio: 1 };
        let swap = |from: &[u8], to: &[u8]| {
            let at = mkv.windows(from.len()).position(|w| w == from).unwrap();
            let mut out = mkv.clone();
            out.splice(at..at + from.len(), to.iter().copied());
            out
        };
        // Le même fichier, son AC-3 nommé DTS (même longueur de nom en 5 lettres : A_DTS).
        let dts = swap(&s(CODEC_ID, "A_AC3"), &s(CODEC_ID, "A_DTS"));
        fs::write(&src, &dts).unwrap();
        assert_eq!(probe(&src, choice), Err(Failure::Unsupported("son DTS".into())));
        assert!(matches!(remux(&src, &dst, choice, &mut |_| Ok(())), Err(Failure::Unsupported(_))));
        assert!(!dst.exists());
        // Compressé en zlib : l'algorithme 0 à la place du 3.
        let zlib = swap(&u(CONTENT_COMP_ALGO, 3), &u(CONTENT_COMP_ALGO, 0));
        fs::write(&src, &zlib).unwrap();
        assert_eq!(probe(&src, choice), Err(Failure::Unsupported("trames compressées (zlib)".into())));
        // H.264 High 10.
        let hi10 = swap(&[1u8, 100, 0, 40, 0xFF], &[1u8, 110, 0, 40, 0xFF]);
        fs::write(&src, &hi10).unwrap();
        assert!(matches!(probe(&src, choice), Err(Failure::Unsupported(t)) if t.contains("High 10")));
        // Une piste audio qui n'existe pas.
        fs::write(&src, &mkv).unwrap();
        assert!(matches!(probe(&src, Choice { video: 1, audio: 2 }), Err(Failure::Unsupported(_))));
        // Le début du fichier seulement (un téléchargement en cours) : rien à dire encore, où que la coupure
        // tombe (au milieu d'un identifiant, d'une taille, de la liste des pistes) ; sans en-tête, pas un MKV.
        fs::write(&src, &mkv[..60]).unwrap();
        assert_eq!(probe(&src, choice), Ok(None));
        let mut said = false;
        for cut in 1..mkv.len() {
            fs::write(&src, &mkv[..cut]).unwrap();
            match probe(&src, choice) {
                Ok(None) => assert!(!said, "coupé à {cut} : de nouveau rien après avoir su"),
                Ok(Some(_)) => said = true,
                Err(e) => panic!("coupé à {cut} octets : {e:?}"),
            }
        }
        assert!(said);
        fs::write(&src, b"<!DOCTYPE html>").unwrap();
        assert!(matches!(probe(&src, choice), Err(Failure::Broken(_))));
        // Arrêté en route : rien ne reste.
        fs::write(&src, &mkv).unwrap();
        let stopped = remux(&src, &dst, choice, &mut |p| if p >= 300 { Err(Failure::Halted("arrêté".into())) } else { Ok(()) });
        assert_eq!(stopped.unwrap_err(), Failure::Halted("arrêté".into()));
        assert!(!dst.exists());
        let _ = fs::remove_file(&src);
    }

    #[test]
    fn hevc_parameters_come_from_the_first_keyframe_when_missing() {
        // hvcC sans tableaux (numOfArrays = 0), Main 10 4:2:0, NAL de 4 octets.
        let mut hvcc = vec![1u8, 0x02, 0x20, 0, 0, 0, 0x90, 0, 0, 0, 0, 0, 120, 0xF0, 0, 0xFC, 0xFD, 0xFA, 0xFA, 0, 0, 0x0F, 0];
        assert_eq!(hvcc.len(), 23);
        let nal = |kind: u8, tag: u8| {
            let mut n = vec![kind << 1, 1, tag, tag];
            let mut out = (n.len() as u32).to_be_bytes().to_vec();
            out.append(&mut n);
            out
        };
        let frame = [nal(32, 1), nal(33, 2), nal(34, 3), nal(39, 4), nal(19, 5)].concat();
        let made = hvcc_for_hvc1(&hvcc, Some(&frame), 4).unwrap();
        assert_eq!(made[22], 3);
        let arrays = hevc_arrays(&made).unwrap();
        assert_eq!(arrays.iter().map(|(k, n)| (*k, n[2])).collect::<Vec<_>>(), [(0x80 | 32, 1), (0x80 | 33, 2), (0x80 | 34, 3)]);
        // Sans image clé ni tableaux : refusé.
        assert!(matches!(hvcc_for_hvc1(&hvcc, None, 4), Err(Failure::Unsupported(_))));
        // Des tableaux déjà là (un SEI après) : marqués complets, gardés, l'image n'ajoute rien de pareil.
        hvcc[22] = 2;
        hvcc.extend_from_slice(&[33, 0, 1, 0, 4, 66, 1, 9, 9, 39, 0, 1, 0, 2, 78, 1]);
        let made = hvcc_for_hvc1(&hvcc, Some(&frame), 4).unwrap();
        let arrays = hevc_arrays(&made).unwrap();
        let kinds: Vec<u8> = arrays.iter().map(|(k, _)| *k).collect();
        assert_eq!(kinds, [0x80 | 32, 0x80 | 33, 0x80 | 33, 0x80 | 34, 39]);
    }

    #[test]
    fn audio_headers_are_read() {
        // E-AC-3 : un flux indépendant à 48 kHz, 6 blocs, 5.1 (acmod 7, lfeon 1), bsid 16, trame de 1536 octets.
        let mut syncframe = vec![0x0B, 0x77];
        let bits = pack_bits(&[(0, 2), (0, 3), (767, 11), (0, 2), (3, 2), (7, 3), (1, 1), (16, 5), (31, 5), (0, 1), (0, 1), (0, 1)]);
        syncframe.extend(bits);
        syncframe.resize(1536, 0);
        let e = eac3_frame(&syncframe).unwrap();
        assert_eq!((e.samples, e.rate, e.substreams.clone()), (1536, 48000, vec![(0, 16, 0, 7, 1, 0, 0)]));
        assert_eq!(e.data_rate, 384);
        // Deux trames de 3 blocs à la suite : 1536 échantillons en tout.
        let mut half = vec![0x0B, 0x77];
        half.extend(pack_bits(&[(0, 2), (0, 3), (383, 11), (0, 2), (2, 2), (7, 3), (1, 1), (16, 5), (31, 5), (0, 1), (0, 1), (0, 1)]));
        half.resize(768, 0);
        // Un seul flux décrit pour dec3 (le même flux indépendant qui revient est la trame suivante).
        assert_eq!(eac3_frame(&[half.clone(), half].concat()).map(|e| (e.samples, e.substreams.len())), Some((1536, 1)));
        // Six trames d'un bloc : de même ; neuf, autrefois, faisaient neuf flux dans 3 bits.
        let mut one = vec![0x0B, 0x77];
        one.extend(pack_bits(&[(0, 2), (0, 3), (63, 11), (0, 2), (0, 2), (7, 3), (1, 1), (16, 5), (31, 5), (0, 1), (0, 1), (0, 1)]));
        one.resize(128, 0);
        assert_eq!(eac3_frame(&one.repeat(6)).map(|e| (e.samples, e.substreams.len())), Some((1536, 1)));
        assert_eq!(eac3_frame(&one.repeat(9)).map(|e| (e.samples, e.substreams.len())), Some((2304, 1)));
        // MP3 : MPEG-1 couche III à 44,1 kHz, stéréo ; MPEG-2 à 22,05 kHz, mono.
        assert_eq!(mp3_header(&[0xFF, 0xFB, 0x90, 0x00]), Some((1152, 44100, 2)));
        assert_eq!(mp3_header(&[0xFF, 0xF3, 0x90, 0xC0]), Some((576, 22050, 1)));
        // FLAC : taille 4096 (code 12), 4608 (code 7 : 16 bits après le numéro).
        assert_eq!(flac_samples(&[0xFF, 0xF8, 0xC9, 0x18, 0x00, 0x00]), Some(4096));
        assert_eq!(flac_samples(&[0xFF, 0xF8, 0x79, 0x18, 0x05, 0x11, 0xFF, 0x00]), Some(4608));
        // ALAC : une paire de canaux (CPE), trame partielle de 1000 échantillons ; une trame entière.
        let partial = pack_bits(&[(1, 3), (0, 4), (0, 12), (1, 1), (0, 2), (0, 1), (1000, 32), (0, 8)]);
        assert_eq!(alac_partial(&partial), Some(1000));
        assert_eq!(alac_partial(&pack_bits(&[(1, 3), (0, 4), (0, 12), (0, 1), (0, 2), (0, 1), (0, 16)])), None);
        // AAC : LC 48 kHz stéréo ; HE-AAC signalé (type 5) ; 960 échantillons.
        assert_eq!(aac_config(&[0x11, 0x90]), Some((2, 48000, 2, 1024)));
        assert_eq!(aac_config(&[0x2B, 0x11, 0x88]), Some((2, 24000, 2, 1024)));
        assert_eq!(aac_config(&[0x11, 0x94]), Some((2, 48000, 2, 960)));
        let t = TrackEntry { codec: "A_AAC/MPEG4/LC/SBR".into(), rate: 24000.0, out_rate: 48000.0, channels: 2, ..TrackEntry::default() };
        assert_eq!(aac_config_from_name(&t), Some(vec![0x13, 0x10, 0x56, 0xE5, 0x98]));
        // Les langues.
        assert_eq!((iso639_t("fre"), iso639_t("ENG"), iso639_t(""), iso639_from_bcp47("fr-CA"), iso639_from_bcp47("pt-BR")), ("fra".into(), "eng".into(), "und".into(), "fra".into(), "por".into()));
    }

    #[test]
    fn variable_rate_video_keeps_its_milliseconds_and_gaps_in_sound_are_absorbed() {
        let frame = |ts: i64, lace: u16| Frame { pos: 0, size: 1, ts, key: true, lace };
        // Une cadence qui n'est sur aucune grille connue : 0, 33, 70, 101 ms.
        let mut notes = Vec::new();
        let t = video_times(&[frame(0, 0), frame(33, 0), frame(70, 0), frame(101, 0)], 1_000_000, 0, &mut notes).unwrap();
        assert_eq!(t.timescale, 90_000);
        assert_eq!(&t.durations[..3], &[2970, 3330, 2790]);
        assert!(notes[0].contains("cadence variable"));
        // 23,976 images/s, temps arrondis à la milliseconde : replacés sur la grille de 1001/24000.
        let ts: Vec<i64> = (0..10).map(|i| ((i as f64) * 1001.0 / 24.0).round() as i64).collect();
        let frames: Vec<Frame> = ts.iter().map(|&t| frame(t, 0)).collect();
        let t = video_times(&frames, 1_000_000, 41_708_333, &mut Vec::new()).unwrap();
        assert_eq!((t.timescale, t.durations.clone()), (24000, vec![1001; 10]));
        // Le son : 1024 échantillons à 48 kHz (21,33 ms) ; un trou de 100 ms après la 3e trame.
        let ts = [0i64, 21, 43, 64 + 100, 185];
        let frames: Vec<Frame> = ts.iter().map(|&t| frame(t, 0)).collect();
        let mut notes = Vec::new();
        let t = audio_times(&frames, &[], 1024, 48000, 1_000_000, 0, &mut notes).unwrap();
        assert_eq!(t.durations[..2], [1024, 1024]);
        assert_eq!(t.durations[2], 164 * 48 - 2048);
        assert_eq!(t.durations[3], 1024);
        assert!(notes[0].contains("trou"));
        assert_eq!((t.media_time, t.shown), (0, 164 * 48 + 2048));
        // L'amorce de l'AAC (CodecDelay, 1024 échantillons) : le montage commence après elle.
        let t = audio_times(&frames, &[], 1024, 48000, 1_000_000, 21_333_333, &mut Vec::new()).unwrap();
        assert_eq!((t.media_time, t.shown), (1024, 164 * 48 + 1024));
    }

    /// Un MKV d'essai pour un autre couple de codecs : (CodecID, CodecPrivate, images) pour la vidéo à
    /// 24000/1001, (CodecID, CodecPrivate, fréquence, trames de même taille, durée d'une trame en ms)
    /// pour le son. Un Cluster de taille connue ; le son lacé EBML, Xiph et fixe, puis en SimpleBlock ; la
    /// dernière image dans un BlockGroup avec ReferenceBlock.
    fn codec_mkv(video: (&str, &[u8], &[Vec<u8>]), audio: (&str, &[u8], f64, &[Vec<u8>], f64)) -> Vec<u8> {
        let (vcodec, vprivate, pictures) = video;
        let (acodec, aprivate, rate, sound, frame_ms) = audio;
        let video_track = [
            u(TRACK_NUMBER, 1),
            u(TRACK_TYPE, 1),
            s(CODEC_ID, vcodec),
            el(CODEC_PRIVATE, vprivate),
            u(DEFAULT_DURATION, 41_708_333),
            el(VIDEO, &[u(PIXEL_WIDTH, 1920), u(PIXEL_HEIGHT, 1080)].concat()),
        ]
        .concat();
        let audio_track = [
            u(TRACK_NUMBER, 2),
            u(TRACK_TYPE, 2),
            s(CODEC_ID, acodec),
            el(CODEC_PRIVATE, aprivate),
            u(CODEC_DELAY, 0),
            el(AUDIO, &[f(SAMPLING_FREQUENCY, rate), u(CHANNELS, 2)].concat()),
        ]
        .concat();
        let tracks = el(TRACKS, &[el(TRACK_ENTRY, &video_track), el(TRACK_ENTRY, &audio_track)].concat());
        let mut cluster = u(CLUSTER_TIMESTAMP, 0);
        for (i, p) in pictures.iter().enumerate() {
            let ts = (i as f64 * 1001.0 / 24.0).round() as i16;
            if i + 1 == pictures.len() {
                let mut b = vec![0x81];
                b.extend_from_slice(&ts.to_be_bytes());
                b.push(0);
                b.extend_from_slice(p);
                cluster.extend(el(BLOCK_GROUP, &[el(BLOCK, &b), u(REFERENCE_BLOCK, 1)].concat()));
            } else {
                cluster.extend(simple(1, ts, if i == 0 { 0x80 } else { 0 }, p));
            }
        }
        let at = |k: usize| (k as f64 * frame_ms).round() as i16;
        let len = sound[0].len();
        assert!(len < 255 && sound.iter().all(|t| t.len() == len) && sound.len() > 9);
        let mut ebml = vec![2u8, 0x40 | (len >> 8) as u8, len as u8, 0xBF];
        ebml.extend(sound[0..3].concat());
        cluster.extend(simple(2, at(0), 0x86, &ebml));
        let mut xiph = vec![2u8, len as u8, len as u8];
        xiph.extend(sound[3..6].concat());
        cluster.extend(simple(2, at(3), 0x82, &xiph));
        let mut fixed = vec![2u8];
        fixed.extend(sound[6..9].concat());
        cluster.extend(simple(2, at(6), 0x84, &fixed));
        for (k, t) in sound.iter().enumerate().skip(9) {
            cluster.extend(simple(2, at(k), 0x80, t));
        }
        let segment = [el(INFO, &u(TIMESTAMP_SCALE, 1_000_000)), tracks, el(CLUSTER, &cluster)].concat();
        [el(EBML, &s(DOC_TYPE, "webm")), el(SEGMENT, &segment)].concat()
    }

    /// Les MKV d'essai, un par codec : `sample_mkv` (H.264, AC-3 à en-tête retiré, tailles inconnues), puis
    /// HEVC (paramètres dans l'image clé) et E-AC-3, et H.264 avec AAC, FLAC, ALAC, MP3.
    fn samples() -> Vec<(&'static str, Vec<u8>)> {
        let avcc = [1u8, 100, 0, 40, 0xFF, 0xE1, 0, 4, 0x67, 100, 0, 40, 1, 0, 4, 0x68, 0xEE, 0x3C, 0x80];
        let h264: Vec<Vec<u8>> = (0..8).map(|i| picture(i as u8, 40 + i * 2)).collect();
        let hvcc = [1u8, 0x02, 0x20, 0, 0, 0, 0x90, 0, 0, 0, 0, 0, 120, 0xF0, 0, 0xFC, 0xFD, 0xFA, 0xFA, 0, 0, 0x0F, 0];
        let nal = |kind: u8, tag: u8, len: usize| {
            let mut n = vec![kind << 1, 1];
            n.resize(len, tag);
            let mut out = (len as u32).to_be_bytes().to_vec();
            out.extend(n);
            out
        };
        let hevc: Vec<Vec<u8>> = (0..8).map(|i| if i == 0 { [nal(32, 1, 6), nal(33, 2, 8), nal(34, 3, 5), nal(19, 4, 30)].concat() } else { nal(1, i as u8, 20 + i) }).collect();
        let frames = |n: usize, len: usize, head: &[u8]| -> Vec<Vec<u8>> {
            (0..n)
                .map(|k| {
                    let mut t = head.to_vec();
                    t.resize(len, 0x30 + k as u8);
                    t
                })
                .collect()
        };
        let mut eac3_head = vec![0x0B, 0x77];
        eac3_head.extend(pack_bits(&[(0, 2), (0, 3), (31, 11), (0, 2), (3, 2), (7, 3), (1, 1), (16, 5), (31, 5), (0, 1), (0, 1), (0, 1)]));
        let mut streaminfo = vec![0x10, 0, 0x10, 0, 0, 0, 0, 0, 0, 0];
        streaminfo.extend(((44100u64 << 44) | (1 << 41) | (15 << 36) | 4096 * 12).to_be_bytes());
        streaminfo.extend([0u8; 16]);
        let flac_private = [b"fLaC".to_vec(), vec![0x80, 0, 0, 34], streaminfo].concat();
        let alac_private = [0u8, 0, 0x10, 0, 0, 16, 40, 10, 14, 2, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xAC, 0x44];
        let mut alac = frames(12, 40, &[0x20]);
        alac[11] = pack_bits(&[(1, 3), (0, 4), (0, 12), (1, 1), (0, 2), (0, 1), (1000, 32), (0, 8)]);
        alac[11].resize(40, 0);
        vec![
            ("H.264 + AC-3", sample_mkv().0),
            ("HEVC + E-AC-3", codec_mkv(("V_MPEGH/ISO/HEVC", &hvcc, &hevc), ("A_EAC3", &[], 48000.0, &frames(12, 64, &eac3_head), 32.0))),
            ("H.264 + AAC", codec_mkv(("V_MPEG4/ISO/AVC", &avcc, &h264), ("A_AAC", &[0x11, 0x90], 48000.0, &frames(12, 40, &[0x21]), 1024.0 / 48.0))),
            ("H.264 + FLAC", codec_mkv(("V_MPEG4/ISO/AVC", &avcc, &h264), ("A_FLAC", &flac_private, 44100.0, &frames(12, 48, &[0xFF, 0xF8, 0xC9, 0x18, 0, 0]), 4096.0 / 44.1))),
            ("H.264 + ALAC", codec_mkv(("V_MPEG4/ISO/AVC", &avcc, &h264), ("A_ALAC", &alac_private, 44100.0, &alac, 4096.0 / 44.1))),
            ("H.264 + MP3", codec_mkv(("V_MPEG4/ISO/AVC", &avcc, &h264), ("A_MPEG/L3", &[], 44100.0, &frames(12, 48, &[0xFF, 0xFB, 0x90, 0]), 1152.0 / 44.1))),
        ]
    }

    /// Une façon d'abîmer un MKV, sans hasard.
    #[derive(Clone, Debug)]
    enum Damage {
        /// Coupé après ce nombre d'octets.
        Cut(usize),
        /// Cet octet changé.
        Byte(usize, u8),
        /// Huit octets remplacés à partir de là : là où commence une taille EBML sur 8 octets, la plus grande
        /// qui soit, ou une taille juste sous 4 Go.
        Wide(usize, [u8; 8]),
        /// Un élément remplacé par le même à une valeur extrême (même longueur).
        Swap(Vec<u8>, Vec<u8>),
        /// Un Cluster piégé, ajouté à la fin.
        Tail(Vec<u8>),
    }

    impl Damage {
        fn apply(&self, mkv: &[u8]) -> Option<Vec<u8>> {
            let mut out = mkv.to_vec();
            match self {
                Damage::Cut(n) => out.truncate(*n),
                Damage::Byte(at, v) => out[*at] = *v,
                Damage::Wide(at, w) => {
                    let end = (at + 8).min(out.len());
                    out[*at..end].copy_from_slice(&w[..end - at]);
                }
                Damage::Swap(from, to) => {
                    let at = mkv.windows(from.len()).position(|w| w == &from[..])?;
                    out.splice(at..at + from.len(), to.iter().copied());
                }
                Damage::Tail(more) => out.extend_from_slice(more),
            }
            Some(out)
        }
    }

    /// Les valeurs extrêmes des éléments que les essais écrivent : échelle de temps, temps des Clusters,
    /// durée d'une image, tailles d'image et d'affichage, numéros de piste, son.
    fn extremes() -> Vec<Damage> {
        let mut out = Vec::new();
        let big = [0, 1, 1000, 1_000_000_000, u32::MAX as u64, u32::MAX as u64 + 1, 1 << 40, 1 << 62, i64::MAX as u64, 1 << 63, u64::MAX];
        let said = [
            (TIMESTAMP_SCALE, 1_000_000),
            (CLUSTER_TIMESTAMP, 0),
            (CLUSTER_TIMESTAMP, 200),
            (DEFAULT_DURATION, 40_000_000),
            (DEFAULT_DURATION, 41_708_333),
            (PIXEL_WIDTH, 720),
            (PIXEL_HEIGHT, 576),
            (PIXEL_WIDTH, 1920),
            (DISPLAY_WIDTH, 1024),
            (DISPLAY_HEIGHT, 576),
            (TRACK_NUMBER, 1),
            (TRACK_NUMBER, 2),
            (CHANNELS, 6),
            (CHANNELS, 2),
            (CODEC_DELAY, 0),
        ];
        for (id, normal) in said {
            for v in big {
                out.push(Damage::Swap(u(id, normal), u(id, v)));
            }
        }
        for rate in [48000.0, 44100.0] {
            for v in [0.0, -1.0, f64::NAN, f64::INFINITY, 1.0, 999.0, 2e6, 1e12] {
                out.push(Damage::Swap(f(SAMPLING_FREQUENCY, rate), f(SAMPLING_FREQUENCY, v)));
            }
        }
        // Des pixels si peu carrés que leur rapport, réduit à 32 bits, tomberait à zéro.
        let video = |w: u64, h: u64, dw: u64, dh: u64| el(VIDEO, &[u(PIXEL_WIDTH, w), u(PIXEL_HEIGHT, h), u(DISPLAY_WIDTH, dw), u(DISPLAY_HEIGHT, dh)].concat());
        for (w, h, dw, dh) in [(1, 1080, u32::MAX as u64, 1), (1920, 1, 1, u32::MAX as u64), (65536, 65536, 0, 0)] {
            out.push(Damage::Swap(video(720, 576, 1024, 576), video(w, h, dw, dh)));
        }
        out
    }

    /// Des Clusters piégés, à la fin de `sample_mkv` (piste 2 : l'AC-3 à en-tête retiré) : un laçage EBML de
    /// 256 trames aux tailles les plus grandes, des laçages de 256 trames d'un octet, un BlockGroup dont le
    /// Block se dit de 3 Go, des trames de son à un jour d'écart, un bloc de taille inconnue.
    fn traps() -> Vec<Damage> {
        let cluster = |time: u64, blocks: &[Vec<u8>]| el(CLUSTER, &[u(CLUSTER_TIMESTAMP, time), blocks.concat()].concat());
        let mut out = Vec::new();
        let max = [0x01u8, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF];
        let mut ebml = vec![255u8];
        for _ in 0..255 {
            ebml.extend_from_slice(&max);
        }
        ebml.resize(ebml.len() + 64, 0);
        out.push(Damage::Tail(cluster(500, &[simple(2, 0, 0x86, &ebml)])));
        let mut xiph = vec![255u8];
        xiph.extend([1u8; 255]);
        xiph.extend([0x33u8; 256]);
        out.push(Damage::Tail(cluster(500, &[simple(2, 0, 0x82, &xiph)])));
        let mut fixed = vec![255u8];
        fixed.extend([0x33u8; 256]);
        out.push(Damage::Tail(cluster(500, &[simple(2, 0, 0x84, &fixed)])));
        let mut block = vec![0xA1, 0x01, 0, 0, 0, 0xC0, 0, 0, 0, 0x82, 0, 0, 0];
        block.extend([0x33u8; 64]);
        out.push(Damage::Tail(cluster(500, &[el(BLOCK_GROUP, &block)])));
        let days: Vec<u8> = (1..=64u64).flat_map(|d| cluster(d * 86_000_000, &[simple(2, 0, 0x80, &[0x33; 62])])).collect();
        out.push(Damage::Tail(days));
        let mut unknown = vec![0xA3, 0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x82, 0, 0, 0x80];
        unknown.extend([0x33u8; 64]);
        out.push(Damage::Tail(el_unknown(CLUSTER, &[u(CLUSTER_TIMESTAMP, 500), unknown].concat())));
        out
    }

    /// Dit, si la conversion panique, sur quel fichier abîmé.
    struct Says<'a>(&'a str, &'a Damage);

    impl Drop for Says<'_> {
        fn drop(&mut self) {
            if std::thread::panicking() {
                let what = match self.1 {
                    Damage::Swap(from, to) => format!("Swap({from:02X?} → {to:02X?})"),
                    Damage::Tail(more) => format!("Tail({} octets, début {:02X?})", more.len(), &more[..more.len().min(48)]),
                    other => format!("{other:?}"),
                };
                eprintln!("panique : {} abîmé par {what}", self.0);
            }
        }
    }

    /// Les MKV d'essai abîmés de toutes les façons qu'on sait écrire sans hasard : coupés, un octet changé
    /// (0, 1, 0x80, 0xFF : un entier EBML illisible, sur 8 octets, nul, une taille inconnue, un laçage de
    /// 256 trames), une taille de 8 octets mise au plus grand ou juste sous 4 Go, le nombre de trames de
    /// chaque bloc lacé à 256, des valeurs extrêmes (temps, échelle, tailles d'image, fréquence), des
    /// Clusters piégés. La conversion entière (en-tête, relevé, temps, écriture, relecture) peut refuser,
    /// jamais paniquer : sur l'iPhone, une panique arrête l'appli net (`panic = "abort"`), musique
    /// comprise. Le test tourne en debug, où un entier qui déborde panique aussi : c'est ce qu'il attrape
    /// (`catch_unwind` n'y prouverait rien, l'iPhone ne rattrape pas). Une dizaine de milliers de fichiers,
    /// répartis entre plusieurs fils : quelques secondes.
    #[test]
    fn a_damaged_mkv_is_refused_never_a_panic() {
        let began = Instant::now();
        let samples = samples();
        let choice = Choice { video: 1, audio: 1 };
        // Intacts, ils deviennent tous des MP4 : les dommages passent par tout le chemin.
        for (k, (name, mkv)) in samples.iter().enumerate() {
            let src = temp(&format!("intact-{k}.mkv"));
            let dst = temp(&format!("intact-{k}.mp4"));
            fs::write(&src, mkv).unwrap();
            let made = remux(&src, &dst, choice, &mut |_| Ok(()));
            assert!(made.is_ok(), "{name} : {made:?}");
            let _ = fs::remove_file(&src);
            let _ = fs::remove_file(&dst);
        }
        // Une taille EBML sur 8 octets : la plus grande qui soit, et une juste sous 4 Go.
        const WIDES: [[u8; 8]; 2] = [[0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFE], [0x01, 0, 0, 0, 0xFF, 0xFF, 0xFF, 0xF0]];
        const VALUES: [u8; 4] = [0x00, 0x01, 0x80, 0xFF];
        let mut work: Vec<(usize, Damage)> = Vec::new();
        for (k, (_, mkv)) in samples.iter().enumerate() {
            // Le premier (le plus varié) : coupé à chaque octet ; son en-tête (jusqu'au premier Cluster),
            // chaque octet aux quatre valeurs et aux deux tailles ; ses Clusters, un octet sur quatre, une
            // valeur et une taille tour à tour. Les autres, bâtis pareil : ce qui leur est propre (la piste
            // audio, le début des Clusters, le premier bloc de son et ses trames) octet par octet, deux
            // valeurs, une taille là où il en commence une (0x01, comme les écrit `el`) ; le reste, un
            // octet sur douze.
            let head = mkv.windows(4).position(|w| w == [0x1F, 0x43, 0xB6, 0x75]).unwrap_or(mkv.len());
            let (dense, sparse) = if k == 0 {
                (vec![0..head], 4)
            } else {
                let audio = mkv.windows(11).position(|w| w[0] == CODEC_ID as u8 && w[1] == 0x01 && w[9..] == *b"A_").unwrap_or(head);
                let sound = mkv.windows(10).position(|w| w[0] == SIMPLE_BLOCK as u8 && w[1] == 0x01 && w[9] == 0x82).unwrap_or(mkv.len());
                (vec![audio..head + 48, sound..sound + 40], 12)
            };
            for at in 0..mkv.len() {
                let near = dense.iter().any(|r| r.contains(&at));
                let turn = at / sparse;
                if k == 0 || at % sparse == 0 {
                    work.push((k, Damage::Cut(at)));
                }
                let (values, wides): (&[u8], &[[u8; 8]]) = match (k == 0, near) {
                    (true, true) => (&VALUES, &WIDES),
                    (false, true) => (&VALUES[at % 2 * 2..][..2], if mkv[at] == 0x01 { &WIDES } else { &[] }),
                    _ if at % sparse == 0 => (&VALUES[turn % 4..][..1], if mkv[at] == 0x01 { &WIDES } else { &WIDES[turn % 2..][..1] }),
                    _ => (&[], &[]),
                };
                for &v in values.iter().filter(|&&v| v != mkv[at]) {
                    work.push((k, Damage::Byte(at, v)));
                }
                for &wide in wides {
                    work.push((k, Damage::Wide(at, wide)));
                }
            }
            // Le nombre de trames de chaque bloc lacé (l'octet après les drapeaux d'un SimpleBlock) : 256, puis 1.
            for j in 0..mkv.len().saturating_sub(13) {
                if mkv[j] == 0xA3 && mkv[j + 1] == 0x01 && mkv[j + 12] & 0x06 != 0 {
                    work.push((k, Damage::Byte(j + 13, 0xFF)));
                    work.push((k, Damage::Byte(j + 13, 0x00)));
                }
            }
            work.extend(extremes().into_iter().map(|d| (k, d)));
        }
        work.extend(traps().into_iter().map(|d| (0, d)));
        use std::sync::atomic::{AtomicUsize, Ordering};
        let threads = std::thread::available_parallelism().map_or(4, |n| n.get()).clamp(1, 16);
        let (tried, made) = (AtomicUsize::new(0), AtomicUsize::new(0));
        std::thread::scope(|scope| {
            for t in 0..threads {
                let (work, samples, tried, made) = (&work, &samples, &tried, &made);
                scope.spawn(move || {
                    let src = temp(&format!("abime-{t}.mkv"));
                    let dst = temp(&format!("abime-{t}.mp4"));
                    for (_, (k, damage)) in work.iter().enumerate().filter(|(i, _)| i % threads == t) {
                        // Une valeur extrême pour un élément que cet échantillon n'a pas : rien à essayer.
                        let Some(bytes) = damage.apply(&samples[*k].1) else { continue };
                        let _says = Says(samples[*k].0, damage);
                        fs::write(&src, &bytes).unwrap();
                        let _ = probe(&src, choice);
                        if remux(&src, &dst, choice, &mut |_| Ok(())).is_ok() {
                            made.fetch_add(1, Ordering::Relaxed);
                        }
                        tried.fetch_add(1, Ordering::Relaxed);
                    }
                    let _ = fs::remove_file(&src);
                    let _ = fs::remove_file(&dst);
                });
            }
        });
        let (tried, made) = (tried.into_inner(), made.into_inner());
        // Assez de fichiers, et assez qui vont jusqu'au bout (écrits, relus) : le test passe par tout.
        assert!(tried > 5000 && made > 1000, "{tried} essayés, {made} refaits");
        eprintln!(
            "{tried} MKV abîmés en {} ms sur {threads} fils : {made} refaits en MP4, les autres refusés",
            began.elapsed().as_millis()
        );
    }
}
