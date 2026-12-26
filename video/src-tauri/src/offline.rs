//! Offline video downloads for Kaona Video Player (offline 4K / Dolby Vision playback).
//! Downloads the film from Jellyfin into `<app_data_dir>/offline/`:
//! - a Direct Play address (`stream.mkv?static=true`, `stream.mp4?static=true`) is copied as it is, so
//!   Dolby Vision RPUs, HDR10 layers, audio tracks and embedded subtitles remain intact offline;
//! - an HLS address (`master.m3u8`, what Jellyfin serves an iPhone for an MKV) is followed: its header
//!   and every segment are fetched in order into one file, which is then made a regular MP4 (fmp4.rs).
//!   Saving the address itself only kept the playlist, a few hundred bytes that played nothing;
//! - le « fichier d'origine » (iPhone, `remux`) : le MKV du serveur, demandé comme un fichier direct
//!   (`stream.mkv?static=true` : à la vitesse du réseau, sans conversion sur le serveur), puis refait
//!   sur l'appareil en MP4 ordinaire avec une piste vidéo et la piste audio choisie (mkv2mp4.rs). Son
//!   en-tête est lu dès les premiers Mo reçus : un film que l'appareil ne saurait pas refaire est
//!   arrêté là (`NOT_CONVERTIBLE`, la page propose alors le serveur).
//! Subtitles and the poster are saved beside the film (« sidecars »), named after it.
//!
//! Un téléchargement interrompu se reprend. À côté de `<film>.part`, `<film>.part.json` (`Resume`)
//! dit ce qui est entier dans le fichier : l'en-tête et tant de segments (HLS), ou tant d'octets
//! (fichier direct). L'appli fermée, l'iPhone qui reprend la main (`suspend`), une coupure de réseau :
//! le téléchargement suivant du même film repart de là, si c'est bien la même conversion du même
//! fichier (`hls_key`, puis le temps du premier segment redonné par le serveur) ; sinon il repart de
//! zéro et le dit (`OfflineFileResult::restart`). Un film fini dont la page n'a pas pu prendre note
//! (elle dormait, l'appli a été fermée) laisse `<film>.done.json` : `offline_pending` le lui rend.

#[path = "fmp4.rs"]
mod fmp4;
#[path = "mkv2mp4.rs"]
mod mkv2mp4;
// The same guard as Kaona Music's downloads and relays (a copy of its net_guard.rs).
#[path = "net_guard.rs"]
mod net_guard;

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use tauri_plugin_http::reqwest;

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct OfflineFileResult {
    pub item_id: String,
    pub path: String,
    pub size: u64,
    /// « hls » (segments réunis) ou « direct » (le fichier du serveur, tel quel).
    pub kind: String,
    /// Un MP4 ordinaire au bout du compte (faux : resté fragmenté, `note` dit pourquoi).
    pub regular: bool,
    pub duration_ms: u64,
    pub segments: u32,
    pub note: String,
    pub sidecars: Vec<SidecarResult>,
    /// Repris d'un téléchargement interrompu : les segments (HLS) et les octets qui étaient déjà là.
    pub resumed_segments: u32,
    pub resumed_bytes: u64,
    /// Une reprise refusée (autre conversion, fichier changé) : pourquoi le film est reparti de zéro.
    pub restart: String,
    /// Où le temps est passé : en tout, à attendre le début des réponses du serveur, à les recevoir
    /// (ces deux-là s'additionnent entre demandes simultanées), et pour les fichiers joints.
    pub elapsed_ms: u64,
    pub wait_ms: u64,
    pub transfer_ms: u64,
    pub sidecars_ms: u64,
    /// Les octets reçus cette fois-ci (sans ceux d'avant une reprise).
    pub fetched_bytes: u64,
    /// Le fichier d'origine refait en MP4 sur l'appareil : son poids, ce qui en a été gardé (vidéo ;
    /// son), et le temps de la conversion.
    pub original_bytes: u64,
    pub remux: String,
    pub remux_ms: u64,
}

/// Le fichier d'origine à refaire en MP4 sur l'appareil : les pistes à garder, leur rang (à partir de 1)
/// parmi les pistes vidéo, et parmi les pistes audio, dans l'ordre du fichier (celui de Jellyfin).
#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Remux {
    pub video: u32,
    pub audio: u32,
}

impl Remux {
    fn choice(self) -> mkv2mp4::Choice {
        mkv2mp4::Choice { video: self.video.max(1), audio: self.audio.max(1) }
    }
}

/// Un fichier à garder à côté du film : sous-titres (`sub3.vtt`), affiche (`poster.jpg`).
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Sidecar {
    pub name: String,
    pub url: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SidecarResult {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub error: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DownloadStatus {
    pub item_id: String,
    pub loaded_bytes: u64,
    /// Le poids annoncé par le serveur (fichier direct), sinon 0.
    pub total_bytes: u64,
    /// Le temps de film déjà reçu et sa durée (HLS), en millisecondes.
    pub done_ms: u64,
    pub total_ms: u64,
    /// « start », « film », « finish », « convert » (le fichier d'origine refait en MP4 sur l'appareil).
    pub stage: String,
    /// L'avancement en millièmes (le fichier d'origine : 0 à 950 pour le recevoir, puis la conversion).
    pub permille: u32,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OfflineFileInfo {
    /// Le chemin demandé (celui de la base), et celui du fichier aujourd'hui (voir `resolve`).
    pub path: String,
    pub current: String,
    pub exists: bool,
    pub size: u64,
    /// « mp4 », « matroska », « playlist », « text », « unknown » (fmp4::FileKind).
    pub kind: String,
}

/// Ce qu'un téléchargement interrompu garde à côté de son `.part` (`<film>.part.json`) pour reprendre.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
struct Resume {
    v: u32,
    item_id: String,
    title: String,
    /// Le nom du film fini (`<id>.mp4`) : le `.part` porte ce nom-là.
    file: String,
    /// « hls » ou « direct ».
    kind: String,
    /// Ce qui est téléchargé (`hls_key`, `direct_key`) : une reprise exige le même.
    key: String,
    /// Les octets du `.part` qui sont entiers : l'en-tête et `segments` segments, ou le début du fichier.
    offset: u64,
    segments: u32,
    segment_count: u32,
    done_ms: u64,
    total_ms: u64,
    /// Fichier direct : son poids, et de quoi demander au serveur s'il est resté le même (ETag, date).
    total_bytes: u64,
    validator: String,
    /// HLS : le temps du premier segment, d'où se déduit celui de tous les autres.
    first_ms: Option<u64>,
    /// Pourquoi il s'est arrêté : « system » (l'appareil a repris la main), « error », ou rien
    /// (l'appli a été fermée en plein téléchargement).
    stopped: String,
    saved_at: u64,
    /// Ce que la page a confié au téléchargement, rendu tel quel par `offline_pending`.
    context: Option<serde_json::Value>,
}

impl Resume {
    /// Tout est reçu : il ne manque que la finition (le fichier d'origine : sa conversion).
    fn is_whole(&self) -> bool {
        match self.kind.as_str() {
            "hls" => self.segment_count > 0 && self.segments == self.segment_count,
            "direct" | "origine" => self.total_bytes > 0 && self.offset >= self.total_bytes,
            _ => false,
        }
    }

    /// Il y a de quoi reprendre : au moins un segment, ou un début de fichier.
    fn worth_keeping(&self) -> bool {
        match self.kind.as_str() {
            "hls" => self.segments > 0 && self.offset > 0,
            "direct" | "origine" => self.offset > 0,
            _ => false,
        }
    }

    fn permille(&self) -> u32 {
        let (done, total) = if self.kind == "hls" { (self.done_ms, self.total_ms) } else { (self.offset, self.total_bytes) };
        // Le fichier d'origine reçu ne fait que 95 % : il reste à le convertir.
        let span = if self.kind == "origine" { 950 } else { 1000 };
        if total == 0 {
            0
        } else {
            (done.min(total) * span / total) as u32
        }
    }
}

/// Un film fini dont la page n'a pas encore pris note (`<film>.done.json`).
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
struct Done {
    item_id: String,
    title: String,
    file: String,
    result: OfflineFileResult,
    context: Option<serde_json::Value>,
    at: u64,
}

/// Ce que `offline_pending` rend à la page : un film fini sans elle (« done », avec son résultat) ou
/// interrompu (« partial », avec son avancement en millièmes), et ce qu'elle avait confié.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PendingDownload {
    pub item_id: String,
    pub title: String,
    pub state: String,
    pub permille: u32,
    pub loaded_bytes: u64,
    pub stopped: String,
    pub saved_at: u64,
    pub result: Option<OfflineFileResult>,
    pub context: Option<serde_json::Value>,
}

/// Ce que l'hôte veut savoir d'un téléchargement (Kaona Player sur iPhone : la tâche continuée en
/// arrière-plan, sa barre dans le système, le journal). `kind` : « start », « progress », « log »,
/// « stopped » (arrêté, de quoi reprendre gardé), « done », « failed », « cancelled ».
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct HostEvent {
    pub kind: &'static str,
    pub item_id: String,
    pub title: String,
    pub permille: u32,
    /// Une ligne pour le journal, ou rien.
    pub line: String,
}

static OBSERVER: OnceLock<fn(&HostEvent)> = OnceLock::new();

/// L'hôte s'abonne aux téléchargements (une fois, au démarrage). Sans abonné, rien n'est dit.
#[allow(dead_code)]
pub fn set_observer(observer: fn(&HostEvent)) {
    let _ = OBSERVER.set(observer);
}

fn tell(event: HostEvent) {
    if let Some(observer) = OBSERVER.get() {
        observer(&event);
    }
}

#[derive(Default)]
struct Job {
    cancel: AtomicBool,
    /// L'appareil reprend la main (`suspend`) : s'arrêter là, garder de quoi reprendre.
    stop: AtomicBool,
    loaded: AtomicU64,
    total: AtomicU64,
    done_ms: AtomicU64,
    total_ms: AtomicU64,
    stage: AtomicU64,
    segments: AtomicU64,
    /// Les octets reçus cette fois-ci, le temps passé à attendre le début des réponses et à les recevoir.
    fetched: AtomicU64,
    wait_us: AtomicU64,
    transfer_us: AtomicU64,
    /// Le fichier d'origine, refait en MP4 à la fin : recevoir compte pour 95 %, la conversion (en
    /// millièmes, `convert`) pour le reste.
    origine: AtomicBool,
    convert: AtomicU64,
}

const CANCELLED: &str = "Téléchargement annulé";
const SUSPENDED: &str = "Téléchargement interrompu par l’appareil";
/// Entre nous : le serveur ne donne pas la suite de ce qui est gardé, tout reprendre.
const RESTART: &str = "reprise refusée";
/// Le début du message d'un fichier d'origine que l'appareil ne sait pas refaire en MP4 lisible : rien
/// n'est gardé, la page propose de demander le film au serveur (HLS).
const NOT_CONVERTIBLE: &str = "Conversion impossible sur l’appareil";
/// Les octets reçus d'un fichier d'origine où son en-tête est lu (ses pistes), jusqu'à ce qu'il le soit :
/// un film que l'appareil ne pourrait pas refaire est arrêté là, sans le télécharger en entier.
const PROBE_AT: [u64; 4] = if cfg!(test) { [512, 4096, 65536, 1 << 20] } else { [256 << 10, 4 << 20, 32 << 20, 128 << 20] };
/// La place qu'il faut en plus du MP4 pendant la conversion (le MKV y est encore).
const CONVERT_MARGIN: u64 = 64 * 1024 * 1024;

impl Job {
    /// Annulé ou arrêté : pourquoi.
    fn halted(&self) -> Option<&'static str> {
        if self.cancel.load(Ordering::Relaxed) {
            Some(CANCELLED)
        } else if self.stop.load(Ordering::Relaxed) {
            Some(SUSPENDED)
        } else {
            None
        }
    }

    fn permille(&self) -> u32 {
        let origine = self.origine.load(Ordering::Relaxed);
        let stage = self.stage.load(Ordering::Relaxed);
        if stage >= 3 {
            return 950 + (self.convert.load(Ordering::Relaxed).min(1000) * 49 / 1000) as u32;
        }
        let (span, most): (u64, u64) = if origine { (950, 950) } else { (1000, 990) };
        if stage >= 2 {
            return most as u32;
        }
        let total_ms = self.total_ms.load(Ordering::Relaxed);
        let (done, total) = if total_ms > 0 {
            (self.done_ms.load(Ordering::Relaxed), total_ms)
        } else {
            (self.loaded.load(Ordering::Relaxed), self.total.load(Ordering::Relaxed))
        };
        if total == 0 {
            0
        } else {
            (done.min(total) * span / total).min(most) as u32
        }
    }
}

fn is_halt(error: &str) -> bool {
    error == CANCELLED || error == SUSPENDED
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

/// Écrit d'un coup : un fichier voisin, puis son nom. Une appli fermée en pleine écriture ne laisse
/// pas un état à moitié écrit.
fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let bytes = serde_json::to_vec(value).map_err(|e| e.to_string())?;
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}
fn jobs() -> &'static Mutex<HashMap<String, Arc<Job>>> {
    static JOBS: OnceLock<Mutex<HashMap<String, Arc<Job>>>> = OnceLock::new();
    JOBS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn offline_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Impossible d'obtenir app_data_dir : {}", e))?;
    let dir = base.join("offline");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn clean_id(item_id: &str) -> String {
    item_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect()
}

/// Les extensions d'un film gardé hors ligne, et celles des fichiers joints (sous-titres, affiche).
const FILM_EXTENSIONS: [&str; 12] = ["mkv", "mp4", "m4v", "mov", "webm", "ts", "m2ts", "avi", "mpg", "mpeg", "wmv", "ogv"];
const SIDECAR_EXTENSIONS: [&str; 7] = ["vtt", "srt", "ass", "jpg", "jpeg", "png", "webp"];

/// Le nom du film : son identifiant, puis une extension de `FILM_EXTENSIONS`. Le conteneur vient du
/// serveur, qui en donne parfois plusieurs (« mov,mp4,m4a ») : le premier connu, sinon « mkv ».
fn safe_filename(item_id: &str, ext: &str) -> String {
    let ext = ext.to_ascii_lowercase();
    let known = ext.split(',').map(str::trim).find(|e| FILM_EXTENSIONS.contains(e)).unwrap_or("mkv");
    format!("{}.{}", clean_id(item_id), known)
}

/// Le nom d'un fichier joint : celui du film, puis le sien (`<film>.sub3.vtt`).
fn sidecar_filename(item_id: &str, name: &str) -> String {
    let clean: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' { c } else { '_' })
        .collect();
    format!("{}.{}", clean_id(item_id), clean.trim_matches('.'))
}

// --- Listes de lecture HLS ---------------------------------------------------------------------

/// La première variante d'une liste maîtresse (celle de la qualité demandée), ou rien si la liste
/// est déjà celle des segments.
pub(crate) fn master_variant(text: &str) -> Option<String> {
    let mut after_inf = false;
    for line in text.lines().map(str::trim) {
        if line.starts_with("#EXT-X-STREAM-INF") {
            after_inf = true;
        } else if after_inf && !line.is_empty() && !line.starts_with('#') {
            return Some(line.to_string());
        }
    }
    None
}

#[derive(Debug, Default, PartialEq)]
pub(crate) struct MediaPlaylist {
    pub map: Option<String>,
    /// (adresse, durée en millisecondes)
    pub segments: Vec<(String, u64)>,
    pub ended: bool,
}

pub(crate) fn media_playlist(text: &str) -> MediaPlaylist {
    let mut out = MediaPlaylist::default();
    let mut duration = 0u64;
    for line in text.lines().map(str::trim) {
        if let Some(rest) = line.strip_prefix("#EXT-X-MAP:") {
            if let Some(start) = rest.find("URI=\"") {
                let uri = &rest[start + 5..];
                if let Some(end) = uri.find('"') {
                    out.map = Some(uri[..end].to_string());
                }
            }
        } else if let Some(rest) = line.strip_prefix("#EXTINF:") {
            let secs: f64 = rest.split(',').next().unwrap_or("0").trim().parse().unwrap_or(0.0);
            duration = (secs.max(0.0) * 1000.0).round() as u64;
        } else if line.starts_with("#EXT-X-ENDLIST") {
            out.ended = true;
        } else if !line.is_empty() && !line.starts_with('#') {
            out.segments.push((line.to_string(), duration));
            duration = 0;
        }
    }
    out
}

// --- Téléchargement -----------------------------------------------------------------------------

/// Entre deux essais d'un segment : 1,5 s, 6 s, 13,5 s, 24 s.
const RETRY_MS: u64 = if cfg!(test) { 20 } else { 1500 };
/// L'état (`Resume`) est écrit au plus toutes les deux secondes : chaque écriture attend que le disque
/// ait tout reçu. Fermée sans prévenir, l'appli reperd au plus ces deux secondes-là.
const SAVE_EVERY: Duration = Duration::from_secs(2);
/// Les segments demandés d'avance pendant que le précédent arrive, et leur poids au plus (ils
/// attendent en mémoire d'être écrits à leur tour). Jellyfin relance sa conversion quand on lui demande
/// un segment à plus de 24 s de film de celui qu'il écrit (`segmentGapRequiringTranscodingChange`,
/// DynamicHlsController) : trois segments d'avance sur le dernier servi restent en deçà, pour des
/// segments de 3 comme de 6 secondes.
const AHEAD: usize = 3;
const AHEAD_MAX_BYTES: usize = 8 * 1024 * 1024;
/// Un téléchargement interrompu que personne ne reprend est effacé au bout d'une semaine.
const KEEP_PARTIAL_SECS: u64 = 7 * 24 * 3600;

fn http_client() -> Result<reqwest::Client, String> {
    // Un seul client pour tout un film : la connexion au serveur (et sa négociation TLS) sert à
    // tous les segments.
    // net_guard : chaque nom résolu et chaque redirection vérifiés ; l'adresse quittée, qui porte la
    // clé du compte, n'est pas dite à la suivante.
    net_guard::builder()
        .connect_timeout(Duration::from_secs(20))
        // Jellyfin fait attendre un segment tant que ffmpeg ne l'a pas écrit.
        .read_timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| e.to_string())
}

/// Une adresse ou un message sans le jeton du compte : chaque adresse de téléchargement le porte
/// (`ApiKey=…`), et ces textes vont dans les messages à l'écran et dans le journal de l'iPhone.
pub(crate) fn scrub(text: &str) -> String {
    let lower = text.to_ascii_lowercase();
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    while at < text.len() {
        let rest = &lower[at..];
        let found = ["apikey=", "api_key=", "x-emby-token=", "x-mediabrowser-token="]
            .iter()
            .filter_map(|key| rest.find(key).map(|i| (i, key.len())))
            .min();
        let Some((i, len)) = found else { break };
        let value = at + i + len;
        out.push_str(&text[at..value]);
        out.push('…');
        let end = text[value..]
            .find(|c: char| c == '&' || c == '#' || c == ')' || c == '"' || c == '\'' || c.is_whitespace())
            .map_or(text.len(), |n| value + n);
        at = end;
    }
    out.push_str(&text[at..]);
    out
}

/// L'erreur d'une demande au serveur, sans son adresse : reqwest y ajoute « for url (…) », jeton compris.
fn net_error(error: reqwest::Error) -> String {
    scrub(&error.without_url().to_string())
}

/// Attend `future`, sauf si le téléchargement est annulé ou arrêté entre-temps : le serveur peut faire
/// attendre un segment trois minutes, une annulation n'attend pas (regardée toutes les 300 ms).
async fn until<F: std::future::Future>(job: &Job, future: F) -> Result<F::Output, String> {
    let mut future = std::pin::pin!(future);
    loop {
        if let Some(why) = job.halted() {
            return Err(why.into());
        }
        if let Ok(out) = tokio::time::timeout(Duration::from_millis(300), future.as_mut()).await {
            return Ok(out);
        }
    }
}

async fn send(job: &Job, request: reqwest::RequestBuilder) -> Result<reqwest::Response, String> {
    // Une adresse écrite en chiffres ne passe pas par le résolveur : vérifiée ici.
    let (client, request) = request.build_split();
    let request = request.map_err(|e| format!("Échec du téléchargement hors-ligne : {}", net_error(e)))?;
    if !net_guard::may_fetch(request.url()) {
        return Err("Échec du téléchargement hors-ligne : adresse refusée".into());
    }
    let response = until(job, client.execute(request))
        .await?
        .map_err(|e| format!("Échec du téléchargement hors-ligne : {}", net_error(e)))?;
    if !response.status().is_success() {
        return Err(format!("Serveur Jellyfin HTTP {}", response.status()));
    }
    Ok(response)
}

/// Une demande du film lui-même : le temps passé à attendre le début de la réponse est compté.
async fn send_film(job: &Job, request: reqwest::RequestBuilder) -> Result<reqwest::Response, String> {
    let asked = Instant::now();
    let response = send(job, request).await;
    job.wait_us.fetch_add(asked.elapsed().as_micros() as u64, Ordering::Relaxed);
    response
}

async fn get_text(job: &Job, client: &reqwest::Client, url: reqwest::Url) -> Result<String, String> {
    let response = send_film(job, client.get(url)).await?;
    let bytes = until(job, response.bytes()).await?.map_err(|e| format!("Erreur de lecture du flux : {}", net_error(e)))?;
    if bytes.len() > 32 * 1024 * 1024 {
        return Err("liste de lecture démesurée".into());
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Ce que doivent être les premiers octets d'une réponse : un MP4 (un segment), un film et pas une
/// page ou une liste, ou n'importe quoi (la suite d'un fichier repris en son milieu).
#[derive(Clone, Copy, PartialEq)]
enum Head {
    Mp4,
    Film,
    Any,
}

type EachChunk<'a> = &'a mut (dyn FnMut(u64, &fs::File) -> Result<(), String> + Send);

/// Copie une réponse dans le fichier, morceau par morceau : un film 4K fait des dizaines de Go, il ne
/// tient pas en mémoire (sur un téléphone, l'appli serait tuée). `each` : appelé après chaque morceau
/// écrit, avec ce qui est écrit de cette réponse.
async fn copy_body(mut response: reqwest::Response, file: &mut fs::File, job: &Job, rule: Head, mut each: Option<EachChunk<'_>>) -> Result<u64, String> {
    let began = Instant::now();
    let mut written = 0u64;
    let mut head: Vec<u8> = Vec::new();
    let mut checked = rule == Head::Any;
    let copied: Result<(), String> = loop {
        let chunk = match until(job, response.chunk()).await {
            Ok(Ok(Some(chunk))) => chunk,
            Ok(Ok(None)) => break Ok(()),
            Ok(Err(e)) => break Err(format!("Erreur de lecture du flux : {}", net_error(e))),
            Err(why) => break Err(why),
        };
        if !checked {
            head.extend_from_slice(&chunk[..chunk.len().min(64 - head.len().min(64))]);
            if head.len() >= 16 {
                checked = true;
                if let Err(e) = check_head(&head, rule == Head::Mp4) {
                    break Err(e);
                }
            }
        }
        if let Err(e) = file.write_all(&chunk) {
            break Err(e.to_string());
        }
        written += chunk.len() as u64;
        job.loaded.fetch_add(chunk.len() as u64, Ordering::Relaxed);
        job.fetched.fetch_add(chunk.len() as u64, Ordering::Relaxed);
        if let Some(each) = each.as_mut() {
            if let Err(e) = each(written, file) {
                break Err(e);
            }
        }
    };
    job.transfer_us.fetch_add(began.elapsed().as_micros() as u64, Ordering::Relaxed);
    copied?;
    if written == 0 {
        return Err(if rule == Head::Mp4 { SEGMENT_EMPTY.into() } else { "le serveur n'a rien envoyé".into() });
    }
    if !checked {
        check_head(&head, rule == Head::Mp4)?;
    }
    Ok(written)
}

/// Ce que dit un segment reçu vide, ou coupé en route.
const SEGMENT_EMPTY: &str = "le serveur a envoyé un segment vide";
const SEGMENT_CUT: &str = "le serveur a envoyé un segment incomplet";
/// Les boîtes qu'un morceau doit porter : l'en-tête (EXT-X-MAP) son `moov`, un segment son `moof` et son `mdat`.
const HEADER_BOXES: &[&[u8; 4]] = &[b"moov"];
const SEGMENT_BOXES: &[&[u8; 4]] = &[b"moof", b"mdat"];

/// Un morceau reçu en entier : des boîtes MP4 qui se suivent jusqu'à son dernier octet, avec celles qu'il
/// doit porter. Jellyfin sert un segment dès que ffmpeg l'a ouvert quand celui-ci a déjà ouvert la suite :
/// le 14 nov., son dossier de conversion plein (/transcodes, 10 Go en mémoire), les écritures de ffmpeg
/// échouaient : 95 segments ouverts et vides, servis à 0 octet. Un segment encore en cours d'écriture
/// arriverait coupé. L'un comme l'autre est redemandé, jamais écrit tel quel dans le film. `read` donne
/// jusqu'à 16 octets à une position du morceau.
fn whole_boxes(len: u64, must: &[&[u8; 4]], read: &mut dyn FnMut(u64, &mut [u8; 16]) -> Result<usize, String>) -> Result<(), String> {
    if len == 0 {
        return Err(SEGMENT_EMPTY.into());
    }
    let mut seen: Vec<[u8; 4]> = Vec::new();
    let mut at = 0u64;
    while at < len {
        let mut head = [0u8; 16];
        let got = read(at, &mut head)?;
        if got < 8 {
            return Err(SEGMENT_CUT.into());
        }
        let small = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as u64;
        let size = match small {
            // Jusqu'au bout du morceau.
            0 => len - at,
            // Taille sur 64 bits, après le type.
            1 => {
                if got < 16 {
                    return Err(SEGMENT_CUT.into());
                }
                u64::from_be_bytes([head[8], head[9], head[10], head[11], head[12], head[13], head[14], head[15]])
            }
            n => n,
        };
        if size < 8 || (small == 1 && size < 16) || size > len - at {
            return Err(SEGMENT_CUT.into());
        }
        seen.push([head[4], head[5], head[6], head[7]]);
        at += size;
    }
    if must.iter().all(|k| seen.iter().any(|s| s == *k)) {
        Ok(())
    } else {
        Err(SEGMENT_CUT.into())
    }
}

/// `whole_boxes` sur des octets en mémoire (un segment demandé d'avance).
fn whole_bytes(bytes: &[u8], must: &[&[u8; 4]]) -> Result<(), String> {
    whole_boxes(bytes.len() as u64, must, &mut |at, head| {
        let from = at as usize;
        let n = (bytes.len() - from).min(16);
        head[..n].copy_from_slice(&bytes[from..from + n]);
        Ok(n)
    })
}

/// `whole_boxes` sur ce qui vient d'être écrit dans le fichier, de `start` à `start + len` ; le fichier
/// est laissé à la fin du morceau.
fn whole_in_file(file: &mut fs::File, start: u64, len: u64, must: &[&[u8; 4]]) -> Result<(), String> {
    let result = whole_boxes(len, must, &mut |at, head| {
        file.seek(SeekFrom::Start(start + at)).map_err(|e| e.to_string())?;
        let want = (len - at).min(16) as usize;
        file.read_exact(&mut head[..want]).map_err(|e| e.to_string())?;
        Ok(want)
    });
    file.seek(SeekFrom::Start(start + len)).map_err(|e| e.to_string())?;
    result
}

fn check_head(head: &[u8], expect_mp4: bool) -> Result<(), String> {
    match fmp4::sniff(head) {
        fmp4::FileKind::Playlist => Err("le serveur a répondu par une liste de lecture et non par un film".into()),
        fmp4::FileKind::Text => Err("le serveur a répondu par une page d'erreur et non par un film".into()),
        fmp4::FileKind::Mp4 => Ok(()),
        _ if expect_mp4 => Err("le serveur a envoyé un segment illisible".into()),
        _ => Ok(()),
    }
}

/// Un morceau du film HLS (en-tête ou segment), ajouté au fichier. Un échec en cours de route remet
/// le fichier où il était et réessaie : une coupure de réseau ne coûte pas tout le film.
async fn append_part(client: &reqwest::Client, url: &reqwest::Url, file: &mut fs::File, job: &Job, must: &[&[u8; 4]]) -> Result<u64, String> {
    let start = file.stream_position().map_err(|e| e.to_string())?;
    let loaded = job.loaded.load(Ordering::Relaxed);
    let mut last = String::new();
    for attempt in 0..5u64 {
        if attempt > 0 {
            file.set_len(start).map_err(|e| e.to_string())?;
            file.seek(SeekFrom::Start(start)).map_err(|e| e.to_string())?;
            job.loaded.store(loaded, Ordering::Relaxed);
            until(job, tokio::time::sleep(Duration::from_millis(RETRY_MS * attempt * attempt))).await?;
        }
        let result = match send_film(job, client.get(url.clone())).await {
            Ok(response) => match copy_body(response, file, job, Head::Mp4, None).await {
                Ok(n) => whole_in_file(file, start, n, must).map(|_| n),
                Err(e) => Err(e),
            },
            Err(e) => Err(e),
        };
        match result {
            Ok(n) => return Ok(n),
            Err(e) if is_halt(&e) => return Err(e),
            Err(e) => last = e,
        }
    }
    // Vide à chaque essai : la conversion du serveur n'écrit plus ce segment, le redemander n'y change
    // rien. Le 14 nov., c'était son dossier de conversion, plein (/transcodes en mémoire, 10 Go).
    if last == SEGMENT_EMPTY {
        return Err(format!("{SEGMENT_EMPTY} à chaque essai (son dossier de conversion est peut-être plein)"));
    }
    Err(last)
}

/// Un segment demandé d'avance, gardé en mémoire jusqu'à son tour. Un seul essai : s'il manque, le
/// téléchargement le redemande à son tour, avec ses essais (`append_part`).
async fn fetch_ahead(client: reqwest::Client, url: reqwest::Url, job: Arc<Job>) -> Result<Vec<u8>, String> {
    let asked = Instant::now();
    let mut response = send(&job, client.get(url)).await?;
    let waited = asked.elapsed();
    if response.content_length().unwrap_or(0) > AHEAD_MAX_BYTES as u64 {
        return Err("segment trop gros pour être demandé d'avance".into());
    }
    let mut bytes: Vec<u8> = Vec::with_capacity(response.content_length().unwrap_or(0) as usize);
    while let Some(chunk) = until(&job, response.chunk()).await?.map_err(net_error)? {
        if bytes.len() + chunk.len() > AHEAD_MAX_BYTES {
            return Err("segment trop gros pour être demandé d'avance".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    if bytes.is_empty() {
        return Err(SEGMENT_EMPTY.into());
    }
    check_head(&bytes[..bytes.len().min(64)], true)?;
    whole_bytes(&bytes, SEGMENT_BOXES)?;
    job.wait_us.fetch_add(waited.as_micros() as u64, Ordering::Relaxed);
    job.transfer_us.fetch_add((asked.elapsed() - waited).as_micros() as u64, Ordering::Relaxed);
    Ok(bytes)
}

fn fnv(text: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in text.bytes() {
        hash ^= byte as u64;
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{hash:016x}")
}

/// Ce qu'une adresse demande, sans ce qui change d'une fois à l'autre pour le même film : l'adresse
/// du serveur (réseau local, réseau privé, adresse publique), le jeton du compte, l'identifiant de lecture.
pub(crate) fn url_key(url: &reqwest::Url) -> String {
    let mut pairs: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(k, _)| !matches!(k.to_ascii_lowercase().as_str(), "playsessionid" | "apikey" | "api_key"))
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    pairs.sort();
    let mut key = url.path().to_string();
    for (k, v) in pairs {
        key.push_str(&format!("&{k}={v}"));
    }
    key
}

/// Une conversion HLS : ce qui est demandé (le film, la qualité, la piste audio…) et la liste de
/// lecture que le serveur en donne (le nombre de segments et la durée de chacun).
fn hls_key(url: &reqwest::Url, list: &MediaPlaylist) -> String {
    let mut text = url_key(url);
    text.push_str(&format!("|{}", list.segments.len()));
    for (_, ms) in &list.segments {
        text.push_str(&format!(",{ms}"));
    }
    fnv(&text)
}

/// Un téléchargement en cours : le fichier, son état sur le disque, ce qu'un précédent a laissé.
struct Run<'a> {
    client: &'a reqwest::Client,
    job: &'a Arc<Job>,
    part: &'a Path,
    state_path: &'a Path,
    /// Ce qu'un téléchargement interrompu de ce film a laissé, tant qu'il n'est ni repris ni refusé.
    prior: Option<Resume>,
    /// Ce qui est écrit à côté du `.part` au fil de celui-ci.
    state: Resume,
    /// Le modèle de `state` : le film, son titre, ce que la page a confié.
    base: Resume,
    saved: Instant,
    resumed_segments: u32,
    resumed_bytes: u64,
    restart: String,
}

impl Run<'_> {
    fn event(&self, kind: &'static str, line: String) -> HostEvent {
        HostEvent { kind, item_id: self.base.item_id.clone(), title: self.base.title.clone(), permille: self.job.permille(), line }
    }

    /// Repart de rien.
    fn fresh(&mut self, kind: &str, key: String) {
        self.state = Resume { kind: kind.into(), key, ..self.base.clone() };
        self.resumed_segments = 0;
        self.resumed_bytes = 0;
        self.job.loaded.store(0, Ordering::Relaxed);
        self.job.done_ms.store(0, Ordering::Relaxed);
        self.job.segments.store(0, Ordering::Relaxed);
    }

    /// Repart de ce qu'un téléchargement interrompu a laissé.
    fn adopt(&mut self, prior: Resume) {
        self.resumed_segments = prior.segments;
        self.resumed_bytes = prior.offset;
        self.job.loaded.store(prior.offset, Ordering::Relaxed);
        self.job.done_ms.store(prior.done_ms, Ordering::Relaxed);
        self.job.segments.store(prior.segments as u64, Ordering::Relaxed);
        self.state = Resume { title: self.base.title.clone(), context: self.base.context.clone(), stopped: String::new(), ..prior };
    }

    fn refuse(&mut self, why: &str) {
        self.restart = why.into();
        tell(self.event("log", format!("reprise refusée ({why}) : « {} » repart de zéro", self.base.title)));
    }

    /// L'état sur le disque, après les données : il ne dit jamais plus que ce que le fichier contient.
    fn save(&mut self, file: &fs::File, force: bool) -> Result<(), String> {
        if !force && self.saved.elapsed() < SAVE_EVERY {
            return Ok(());
        }
        file.sync_data().map_err(|e| e.to_string())?;
        self.state.saved_at = now_secs();
        write_json(self.state_path, &self.state)?;
        self.saved = Instant::now();
        tell(self.event("progress", String::new()));
        Ok(())
    }
}

/// Combien de segments demander d'avance pour cette liste : `AHEAD`, moins quand les segments sont
/// longs. Jellyfin relance sa conversion pour un segment à plus de `24 / durée d'un segment` du
/// dernier écrit ; avec le plus long segment de la liste pour durée, l'avance reste en deçà (3 pour
/// des segments de 3 ou 6 s, 2 pour 10 s, 1 au-delà de 12 s, aucune au-delà de 24 s).
pub(crate) fn ahead_allowed(list: &MediaPlaylist) -> usize {
    let longest_secs = (list.segments.iter().map(|s| s.1).max().unwrap_or(0) + 999) / 1000;
    AHEAD.min((24 / longest_secs.max(1)) as usize)
}

/// Les segments d'une liste HLS, de `start` au dernier, dans l'ordre, dans le fichier. Le premier est
/// demandé seul (c'est lui qui lance ou replace la conversion du serveur) ; les suivants, quand ils
/// sont petits, sont demandés à plusieurs d'avance et écrits à leur tour.
async fn hls_segments(
    run: &mut Run<'_>,
    file: &mut fs::File,
    list_url: &reqwest::Url,
    list: &MediaPlaylist,
    start: usize,
    ahead: &mut VecDeque<tauri::async_runtime::JoinHandle<Result<Vec<u8>, String>>>,
) -> Result<(), String> {
    let (client, job) = (run.client, run.job.clone());
    let count = list.segments.len();
    let at_most = ahead_allowed(list);
    for index in start..count {
        if let Some(why) = job.halted() {
            return Err(why.into());
        }
        let (uri, ms) = &list.segments[index];
        let before = file.stream_position().map_err(|e| e.to_string())?;
        // Ce segment a pu être demandé d'avance (la file commence toujours par lui).
        let mut size = None;
        if let Some(handle) = ahead.pop_front() {
            match handle.await {
                Ok(Ok(bytes)) => {
                    file.write_all(&bytes).map_err(|e| e.to_string())?;
                    job.loaded.fetch_add(bytes.len() as u64, Ordering::Relaxed);
                    job.fetched.fetch_add(bytes.len() as u64, Ordering::Relaxed);
                    size = Some(bytes.len());
                }
                _ => {
                    if let Some(why) = job.halted() {
                        return Err(why.into());
                    }
                }
            }
        }
        let size = match size {
            Some(size) => size,
            None => {
                let url = list_url.join(uri).map_err(|e| e.to_string())?;
                append_part(client, &url, file, &job, SEGMENT_BOXES).await? as usize
            }
        };

        // Le temps du segment, dit par le serveur dans le segment lui-même. Celui du premier est
        // gardé ; à une reprise, le premier segment redonné doit tomber où la liste le place.
        if index == 0 || index == start {
            let at_ms = fmp4::fragment_start_ms(run.part, before).unwrap_or(None);
            if index == 0 {
                run.state.first_ms = at_ms;
            } else if let (Some(first), Some(got)) = (run.state.first_ms, at_ms) {
                let expected = first + list.segments[..index].iter().map(|s| s.1).sum::<u64>();
                if got.abs_diff(expected) > (*ms / 2).max(1500) {
                    run.refuse(&format!(
                        "le serveur ne donne pas la suite : le segment {index} commence à {} s au lieu de {} s",
                        got / 1000,
                        expected / 1000
                    ));
                    return Err(RESTART.into());
                }
            }
        }

        job.done_ms.fetch_add(*ms, Ordering::Relaxed);
        job.segments.store(index as u64 + 1, Ordering::Relaxed);
        run.state.offset = file.stream_position().map_err(|e| e.to_string())?;
        run.state.segments = index as u32 + 1;
        run.state.done_ms = job.done_ms.load(Ordering::Relaxed);
        run.save(file, false)?;

        // Ce segment est servi : le serveur écrit déjà le suivant. Les prochains partent d'avance.
        if size <= AHEAD_MAX_BYTES {
            let mut next = index + 1 + ahead.len();
            while ahead.len() < at_most && next < count {
                let url = list_url.join(&list.segments[next].0).map_err(|e| e.to_string())?;
                ahead.push_back(tauri::async_runtime::spawn(fetch_ahead(client.clone(), url, job.clone())));
                next += 1;
            }
        }
    }
    Ok(())
}

/// Suit une liste HLS : en-tête puis segments, dans l'ordre, dans un seul fichier ; ou, si un
/// téléchargement interrompu de la même conversion a laissé de quoi, les segments qui manquent.
async fn download_hls(run: &mut Run<'_>, url: &reqwest::Url, first: &str, file: &mut fs::File) -> Result<(u64, u32), String> {
    let (client, job) = (run.client, run.job.clone());
    let (list_url, text) = match master_variant(first) {
        Some(variant) => {
            let u = url.join(&variant).map_err(|e| e.to_string())?;
            let t = get_text(&job, client, u.clone()).await?;
            (u, t)
        }
        None => (url.clone(), first.to_string()),
    };
    let list = media_playlist(&text);
    if list.segments.is_empty() {
        return Err("la liste de lecture du serveur est vide".into());
    }
    if !list.ended {
        return Err("la liste de lecture du serveur n'est pas complète (direct ?)".into());
    }
    let map = list.map.clone().ok_or("ce flux n'est pas en MP4 (pas d'en-tête dans la liste de lecture)")?;
    let count = list.segments.len();
    let total_ms: u64 = list.segments.iter().map(|s| s.1).sum();
    let key = hls_key(url, &list);
    let part_len = file.metadata().map(|m| m.len()).unwrap_or(0);

    let mut start = 0usize;
    if let Some(prior) = run.prior.take() {
        if prior.kind != "hls" || prior.key != key || prior.segment_count as usize != count {
            run.refuse("ce n’est plus la même conversion du film");
        } else if !prior.worth_keeping() || prior.segments as usize > count || part_len < prior.offset {
            run.refuse("ce qui était gardé est incomplet");
        } else {
            start = prior.segments as usize;
            run.adopt(prior);
        }
    }
    job.total_ms.store(total_ms, Ordering::Relaxed);
    job.stage.store(1, Ordering::Relaxed);
    if start == 0 {
        run.fresh("hls", key);
        run.state.segment_count = count as u32;
        run.state.total_ms = total_ms;
        file.set_len(0).map_err(|e| e.to_string())?;
        file.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
        let map_url = list_url.join(&map).map_err(|e| e.to_string())?;
        append_part(client, &map_url, file, &job, HEADER_BOXES).await?;
        run.state.offset = file.stream_position().map_err(|e| e.to_string())?;
    } else {
        // Ce qui dépasse le dernier segment entier (l'appli fermée en plein segment) est coupé.
        file.set_len(run.state.offset).map_err(|e| e.to_string())?;
        file.seek(SeekFrom::Start(run.state.offset)).map_err(|e| e.to_string())?;
        tell(run.event("log", format!("« {} » repris au segment {start} sur {count} ({} %)", run.base.title, job.permille() / 10)));
    }

    let mut ahead = VecDeque::new();
    let outcome = hls_segments(run, file, &list_url, &list, start, &mut ahead).await;
    for handle in ahead {
        handle.abort();
    }
    outcome?;
    Ok((total_ms, count as u32))
}

struct Fetched {
    kind: &'static str,
    duration_ms: u64,
    segments: u32,
}

/// `bytes a-b/total` : (a, total).
fn content_range(value: &str) -> Option<(u64, u64)> {
    let rest = value.trim().strip_prefix("bytes ")?;
    let (range, total) = rest.split_once('/')?;
    Some((range.split_once('-')?.0.trim().parse().ok()?, total.trim().parse().ok()?))
}

/// Le film demandé au serveur : une liste HLS suivie, ou un fichier (direct, ou d'origine à refaire en MP4
/// sur l'appareil : `origine`, les pistes à garder ; son en-tête est lu dès qu'il est arrivé).
async fn fetch_film(run: &mut Run<'_>, url: &str, file: &mut fs::File, origine: Option<mkv2mp4::Choice>) -> Result<Fetched, String> {
    use reqwest::header;
    let url = reqwest::Url::parse(url).map_err(|e| format!("adresse invalide : {}", e))?;
    let (client, job) = (run.client, run.job.clone());
    let key = fnv(&url_key(&url));
    let part_len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let kind: &'static str = if origine.is_some() { "origine" } else { "direct" };

    // Un fichier direct interrompu : la suite seulement, si le serveur a toujours le même fichier.
    let mut request = client.get(url.clone());
    let mut asked: Option<Resume> = None;
    if let Some(p) = run.prior.as_ref().filter(|p| p.kind == kind && p.key == key && p.worth_keeping() && part_len >= p.offset) {
        request = request.header(header::RANGE, format!("bytes={}-", p.offset));
        if !p.validator.is_empty() {
            request = request.header(header::IF_RANGE, p.validator.clone());
        }
        asked = Some(p.clone());
    }
    let mut response = send_film(&job, request).await;
    if asked.is_some() && matches!(&response, Err(e) if e.contains("HTTP 416")) {
        // Le fichier du serveur est plus court que ce qui est gardé : ce n'est plus le même.
        asked = None;
        response = send_film(&job, client.get(url.clone())).await;
    }
    let response = response?;
    let text = |name: header::HeaderName| response.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let content_type = text(header::CONTENT_TYPE).to_ascii_lowercase();
    let range = content_range(&text(header::CONTENT_RANGE));
    // De quoi redemander la suite plus tard : un ETag fort, sinon la date du fichier.
    let etag = text(header::ETAG);
    let validator = if etag.starts_with('"') { etag } else { text(header::LAST_MODIFIED) };
    let partial = response.status() == reqwest::StatusCode::PARTIAL_CONTENT;
    let length = response.content_length().unwrap_or(0);
    if content_type.contains("mpegurl") || url.path().to_ascii_lowercase().ends_with(".m3u8") {
        if origine.is_some() {
            return Err("le serveur a répondu par une liste de lecture et non par le fichier d’origine".into());
        }
        let bytes = until(&job, response.bytes()).await?.map_err(|e| format!("Erreur de lecture du flux : {}", net_error(e)))?;
        let first = String::from_utf8_lossy(&bytes).into_owned();
        if fmp4::sniff(first.as_bytes()) != fmp4::FileKind::Playlist {
            return Err("le serveur n'a pas répondu par une liste de lecture".into());
        }
        let mut downloaded = download_hls(run, &url, &first, file).await;
        if matches!(&downloaded, Err(e) if e == RESTART) {
            // Le serveur ne donnait pas la suite de ce qui était gardé : tout le film, d'un seul tenant.
            downloaded = download_hls(run, &url, &first, file).await;
        }
        let (duration_ms, segments) = downloaded?;
        return Ok(Fetched { kind: "hls", duration_ms, segments });
    }
    if content_type.starts_with("text/html") || content_type.starts_with("application/json") {
        return Err("le serveur a répondu par une page d'erreur et non par un film".into());
    }

    let resumed = asked.filter(|p| partial && range.map_or(false, |(from, total)| from == p.offset && (p.total_bytes == 0 || total == p.total_bytes)));
    let had_prior = run.prior.take().is_some();
    let rule = match resumed {
        Some(prior) => {
            let total = range.map_or(prior.total_bytes, |r| r.1);
            run.adopt(prior);
            run.state.total_bytes = total;
            file.set_len(run.state.offset).map_err(|e| e.to_string())?;
            file.seek(SeekFrom::Start(run.state.offset)).map_err(|e| e.to_string())?;
            tell(run.event("log", format!("« {} » repris à {} Mo sur {} Mo", run.base.title, run.state.offset / 1_000_000, total / 1_000_000)));
            Head::Any
        }
        None => {
            if partial {
                return Err("le serveur a répondu par un morceau du film qui n'est pas celui demandé".into());
            }
            if had_prior {
                run.refuse("le fichier du serveur n’est plus le même");
            }
            run.fresh(kind, key);
            run.state.total_bytes = length;
            run.state.validator = validator;
            file.set_len(0).map_err(|e| e.to_string())?;
            file.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
            Head::Film
        }
    };
    job.total.store(run.state.total_bytes, Ordering::Relaxed);
    job.stage.store(1, Ordering::Relaxed);
    let base = run.state.offset;
    // Le fichier d'origine : son en-tête (les pistes) est lu dès qu'il est arrivé, à quelques paliers.
    let mut next_probe = if origine.is_some() { 0 } else { PROBE_AT.len() };
    let mut each = |written: u64, file: &fs::File| {
        run.state.offset = base + written;
        while next_probe < PROBE_AT.len() && run.state.offset >= PROBE_AT[next_probe] {
            next_probe += 1;
            let Some(choice) = origine else { break };
            match mkv2mp4::probe(run.part, choice) {
                Ok(None) => {}
                Ok(Some(summary)) => {
                    next_probe = PROBE_AT.len();
                    tell(run.event("log", format!("fichier d’origine de « {} » : {} ; {} (refait en MP4 sur l’appareil à la fin)", run.base.title, summary.video, summary.audio)));
                }
                // Un film que l'appareil ne saurait pas refaire : arrêté là, la page proposera le serveur.
                Err(mkv2mp4::Failure::Unsupported(why)) | Err(mkv2mp4::Failure::Broken(why)) => return Err(format!("{NOT_CONVERTIBLE} : {why}")),
                // Le disque (le fichier relu pendant qu'il s'écrit) : la conversion dira, à la fin.
                Err(_) => {}
            }
        }
        run.save(file, false)
    };
    copy_body(response, file, &job, rule, Some(&mut each)).await?;
    Ok(Fetched { kind, duration_ms: 0, segments: 0 })
}

async fn fetch_sidecar(client: &reqwest::Client, dir: &Path, item_id: &str, sidecar: &Sidecar, job: &Job) -> SidecarResult {
    let path = dir.join(sidecar_filename(item_id, &sidecar.name));
    let mut out = SidecarResult { name: sidecar.name.clone(), path: path.to_string_lossy().into_owned(), size: 0, error: String::new() };
    let fetched: Result<Vec<u8>, String> = async {
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
        if !SIDECAR_EXTENSIONS.contains(&ext.as_str()) {
            return Err("type de fichier refusé".into());
        }
        let url = reqwest::Url::parse(&sidecar.url).map_err(|e| e.to_string())?;
        let response = send(job, client.get(url)).await?;
        let bytes = until(job, response.bytes()).await?.map_err(net_error)?;
        if bytes.is_empty() || bytes.len() > 32 * 1024 * 1024 {
            return Err("fichier vide ou démesuré".into());
        }
        if matches!(fmp4::sniff(&bytes[..bytes.len().min(64)]), fmp4::FileKind::Text | fmp4::FileKind::Playlist) {
            return Err("le serveur a répondu par une page d'erreur".into());
        }
        Ok(bytes.to_vec())
    }
    .await;
    match fetched.and_then(|bytes| fs::write(&path, &bytes).map(|_| bytes.len() as u64).map_err(|e| e.to_string())) {
        Ok(size) => out.size = size,
        Err(e) => out.error = e,
    }
    out
}

/// Les fichiers joints, pendant que le film arrive (Jellyfin met parfois des dizaines de secondes à
/// extraire des sous-titres d'un MKV : le film n'attend plus derrière eux). Rend aussi le temps pris.
async fn fetch_sidecars(client: reqwest::Client, dir: PathBuf, item_id: String, sidecars: Vec<Sidecar>, job: Arc<Job>) -> (Vec<SidecarResult>, u64) {
    let began = Instant::now();
    let mut saved = Vec::new();
    for sidecar in sidecars.iter().take(64) {
        if job.halted().is_some() {
            break;
        }
        saved.push(fetch_sidecar(&client, &dir, &item_id, sidecar, &job).await);
    }
    (saved, began.elapsed().as_millis() as u64)
}

/// Un fichier joint à ce film ? Ce qui porte son nom, sauf le film lui-même (une seule extension), le
/// téléchargement en cours (`<film>.mp4.part`), sa conversion (`<film>.mp4.conv`) et ce qui l'accompagne
/// (`.part.json`, `.done.json`) : effacer la copie d'un film pendant qu'on le retélécharge ne doit pas
/// emporter ce qui arrive.
fn is_sidecar(name: &str, prefix: &str) -> bool {
    name.starts_with(prefix)
        && name[prefix.len()..].contains('.')
        && ![".part", ".conv", ".json", ".tmp"].iter().any(|end| name.ends_with(end))
}

fn remove_sidecars(dir: &Path, item_id: &str) {
    let prefix = format!("{}.", clean_id(item_id));
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if is_sidecar(&name, &prefix) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

/// La place libre sur le disque d'un dossier, en octets ; rien si l'appareil ne le dit pas.
#[cfg(unix)]
fn free_bytes(dir: &Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;
    let path = std::ffi::CString::new(dir.as_os_str().as_bytes()).ok()?;
    // SAFETY: statvfs remplit la structure qu'on lui donne, à partir d'un chemin terminé par un zéro.
    let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(path.as_ptr(), &mut stat) } != 0 {
        return None;
    }
    Some(stat.f_bavail as u64 * stat.f_frsize as u64)
}

#[cfg(not(unix))]
fn free_bytes(_dir: &Path) -> Option<u64> {
    None
}

/// Le fichier d'origine reçu (`part`, un MKV) refait en MP4 ordinaire (`conv`), hors du fil des
/// téléchargements : la conversion lit et écrit des Go. Son avancement est dit à l'hôte chaque seconde
/// (iPhone : une tâche continuée qui n'avance pas est retirée par le système) ; elle s'arrête net quand
/// le téléchargement est annulé ou que l'appareil reprend la main.
async fn convert(part: &Path, conv: &Path, choice: mkv2mp4::Choice, job: &Arc<Job>, base: &Resume) -> Result<mkv2mp4::Report, mkv2mp4::Failure> {
    let size = fs::metadata(part).map(|m| m.len()).unwrap_or(0);
    if let Some(free) = part.parent().and_then(free_bytes) {
        // Le MKV est encore là pendant que le MP4 s'écrit : il faut la place du second.
        if free < size + CONVERT_MARGIN {
            return Err(mkv2mp4::Failure::Io(format!(
                "place insuffisante pour convertir le film : il faut {} Mo de libre, {} Mo le sont",
                (size + CONVERT_MARGIN) / 1_000_000,
                free / 1_000_000
            )));
        }
    }
    job.convert.store(0, Ordering::Relaxed);
    job.stage.store(3, Ordering::Relaxed);
    let event = |kind: &'static str, permille: u32, line: String| HostEvent { kind, item_id: base.item_id.clone(), title: base.title.clone(), permille, line };
    tell(event("log", job.permille(), format!("conversion de « {} » sur l’appareil ({} Mo)", base.title, size / 1_000_000)));
    let (part, conv, worker) = (part.to_path_buf(), conv.to_path_buf(), job.clone());
    let (item_id, title) = (base.item_id.clone(), base.title.clone());
    tauri::async_runtime::spawn_blocking(move || {
        let mut said = Instant::now();
        mkv2mp4::remux(&part, &conv, choice, &mut |p| {
            worker.convert.store(p as u64, Ordering::Relaxed);
            if let Some(why) = worker.halted() {
                return Err(mkv2mp4::Failure::Halted(why.into()));
            }
            if said.elapsed() >= Duration::from_secs(1) {
                said = Instant::now();
                tell(HostEvent { kind: "progress", item_id: item_id.clone(), title: title.clone(), permille: worker.permille(), line: String::new() });
            }
            Ok(())
        })
    })
    .await
    .map_err(|e| mkv2mp4::Failure::Io(e.to_string()))?
}

/// Le téléchargement d'un film dans `dir`, du début (ou de la reprise) au fichier fini.
#[allow(clippy::too_many_arguments)]
async fn download_into(
    dir: &Path,
    item_id: &str,
    url: &str,
    container: &str,
    sidecars: Vec<Sidecar>,
    base: Resume,
    prior: Option<Resume>,
    remux: Option<Remux>,
    job: &Arc<Job>,
) -> Result<OfflineFileResult, String> {
    let began = Instant::now();
    let filename = base.file.clone();
    let final_path = dir.join(&filename);
    let part_path = dir.join(format!("{filename}.part"));
    let state_path = dir.join(format!("{filename}.part.json"));
    let done_path = dir.join(format!("{filename}.done.json"));
    // Le MP4 que la conversion du fichier d'origine écrit, avant de porter le nom du film.
    let conv_path = dir.join(format!("{filename}.conv"));
    let _ = fs::remove_file(&conv_path);
    let _ = container;
    let origine = remux.map(Remux::choice);
    job.origine.store(origine.is_some(), Ordering::Relaxed);

    let client = http_client()?;
    let mut file = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(&part_path)
        .map_err(|e| e.to_string())?;
    let part_len = file.metadata().map(|m| m.len()).unwrap_or(0);
    remove_sidecars(dir, item_id);
    let side = tauri::async_runtime::spawn(fetch_sidecars(client.clone(), dir.to_path_buf(), item_id.to_string(), sidecars, job.clone()));

    let mut run = Run {
        client: &client,
        job,
        part: &part_path,
        state_path: &state_path,
        prior,
        state: base.clone(),
        base,
        saved: Instant::now(),
        resumed_segments: 0,
        resumed_bytes: 0,
        restart: String::new(),
    };

    // Tout était déjà reçu (l'appli fermée pendant la finition, ou pendant la conversion d'un fichier
    // d'origine) : rien à redemander au serveur, pourvu que ce soit le même chemin (HLS, fichier direct,
    // fichier d'origine) que cette fois.
    let mut already_regular = false;
    let whole = run.prior.as_ref().filter(|p| p.is_whole() && part_len >= p.offset).cloned();
    let route = if origine.is_some() { "origine" } else { "" };
    let fetched = match whole {
        Some(p) if (p.kind == "direct" || p.kind == "origine") && (p.kind == "origine") == origine.is_some() => {
            run.prior = None;
            let _ = file.set_len(p.offset);
            let kind = if origine.is_some() { "origine" } else { "direct" };
            if origine.is_some() {
                tell(run.event("log", format!("« {} » : fichier d’origine déjà reçu ({} Mo), seule la conversion est refaite", run.base.title, p.offset / 1_000_000)));
            }
            run.adopt(p);
            Ok(Fetched { kind, duration_ms: 0, segments: 0 })
        }
        Some(p) if p.kind == "hls" && route.is_empty() && fmp4::is_whole_regular(&part_path) => {
            already_regular = true;
            run.prior = None;
            let fetched = Fetched { kind: "hls", duration_ms: p.total_ms, segments: p.segment_count };
            run.adopt(p);
            Ok(fetched)
        }
        Some(p) if p.kind == "hls" && route.is_empty() && fmp4::is_fragmented(&part_path).unwrap_or(false) => {
            run.prior = None;
            // Un bout de moov écrit par une finition interrompue : coupé.
            let _ = file.set_len(p.offset);
            let fetched = Fetched { kind: "hls", duration_ms: p.total_ms, segments: p.segment_count };
            run.adopt(p);
            Ok(fetched)
        }
        Some(p) => {
            run.prior = None;
            run.refuse(if (p.kind == "origine") != origine.is_some() { "le film est demandé autrement que la première fois" } else { "le fichier gardé est abîmé" });
            fetch_film(&mut run, url, &mut file, origine).await
        }
        None => fetch_film(&mut run, url, &mut file, origine).await,
    };
    let flushed = file.flush().and_then(|_| file.sync_all()).map_err(|e| e.to_string());
    let fetched = match fetched.and_then(|f| flushed.map(|_| f)) {
        Ok(fetched) => fetched,
        Err(e) => {
            // Annulé : rien n'est gardé. Sinon, ce qui est entier reste, avec de quoi reprendre :
            // une coupure de réseau à 95 % ne coûte plus tout le film. `untouched` : le serveur n'a
            // pas répondu, ce qu'un téléchargement interrompu avait laissé reste tel quel. Un fichier
            // d'origine que l'appareil ne saurait pas refaire : rien n'est gardé non plus.
            let untouched = run.prior.as_ref().map(|p| p.permille());
            let keep = e != CANCELLED && !e.starts_with(NOT_CONVERTIBLE) && (untouched.is_some() || run.state.worth_keeping());
            if keep && untouched.is_none() {
                let _ = file.set_len(run.state.offset);
                run.state.stopped = if e == SUSPENDED { "system" } else { "error" }.into();
                let _ = run.save(&file, true);
            }
            drop(file);
            side.abort();
            let _ = side.await;
            if !keep {
                let _ = fs::remove_file(&part_path);
                let _ = fs::remove_file(&state_path);
                remove_sidecars(dir, item_id);
            }
            return Err(if e == SUSPENDED {
                format!("{SUSPENDED} à {} % : relance-le, il reprendra où il s’est arrêté", untouched.unwrap_or_else(|| job.permille()) / 10)
            } else if keep && e != RESTART {
                format!("{e} (ce qui est déjà reçu est gardé : relance le téléchargement, il reprendra)")
            } else {
                e
            });
        }
    };

    // L'état dit « tout est reçu » : fermée pendant la finition, l'appli la refera sans le serveur.
    job.stage.store(2, Ordering::Relaxed);
    run.state.offset = file.metadata().map(|m| m.len()).unwrap_or(run.state.offset);
    if already_regular {
        // Déjà refait en MP4 ordinaire : `offset` reste celui d'avant la finition.
        run.state.offset = run.resumed_bytes;
    } else if fetched.kind == "hls" {
        run.state.segments = run.state.segment_count;
    } else {
        run.state.total_bytes = run.state.offset;
    }
    let _ = run.save(&file, true);
    drop(file);

    // Un MP4 fragmenté (les segments HLS mis bout à bout) devient un MP4 ordinaire : durée et
    // déplacements immédiats. S'il résiste, il reste tel quel, lisible fragment par fragment.
    let mut regular = fetched.kind != "hls" || already_regular;
    let mut note = String::new();
    let mut duration_ms = fetched.duration_ms;
    if fetched.kind == "hls" && !already_regular {
        let path = part_path.clone();
        let made = tauri::async_runtime::spawn_blocking(move || fmp4::defragment(&path))
            .await
            .map_err(|e| e.to_string())
            .and_then(|r| r);
        match made {
            Ok(report) => {
                regular = true;
                duration_ms = report.duration_ms;
            }
            Err(e) => note = e,
        }
    }

    // Le fichier d'origine (un MKV) devient le film : un MP4 ordinaire, écrit à côté puis renommé. Le
    // MKV n'est effacé qu'une fois le MP4 écrit et relu. Un échec ne laisse rien d'abîmé : refusé, rien
    // n'est gardé (la page propose le serveur) ; le disque ou l'appareil qui reprend la main, le MKV
    // reste, la conversion seule sera refaite.
    let (mut film_path, mut original_bytes, mut remux_summary, mut remux_ms) = (part_path.clone(), 0u64, String::new(), 0u64);
    if let (Some(choice), "origine") = (origine, fetched.kind) {
        original_bytes = run.state.offset;
        let converting = Instant::now();
        match convert(&part_path, &conv_path, choice, job, &run.base).await {
            Ok(report) => {
                remux_ms = converting.elapsed().as_millis() as u64;
                duration_ms = report.duration_ms;
                note = report.notes.join(" ; ");
                remux_summary = format!("{} ; {}", report.summary.video, report.summary.audio);
                tell(run.event(
                    "log",
                    format!(
                        "conversion de « {} » finie en {} s (relevé {} s, écriture {} s) : MP4 de {} Mo, {} images, {} trames de son{}",
                        run.base.title,
                        remux_ms / 1000,
                        report.index_ms / 1000,
                        report.write_ms / 1000,
                        report.size / 1_000_000,
                        report.video_samples,
                        report.audio_samples,
                        if note.is_empty() { String::new() } else { format!(" ({note})") }
                    ),
                ));
                film_path = conv_path.clone();
            }
            Err(failure) => {
                let _ = fs::remove_file(&conv_path);
                side.abort();
                let _ = side.await;
                let (forget, message) = match failure {
                    mkv2mp4::Failure::Halted(why) if why == CANCELLED => (true, why),
                    mkv2mp4::Failure::Halted(_) => {
                        run.state.stopped = "system".into();
                        (false, format!("{SUSPENDED} à {} % : relance-le, seule la conversion sera refaite", job.permille() / 10))
                    }
                    mkv2mp4::Failure::Unsupported(why) | mkv2mp4::Failure::Broken(why) => (true, format!("{NOT_CONVERTIBLE} : {why}")),
                    mkv2mp4::Failure::Io(why) => {
                        run.state.stopped = "error".into();
                        (false, format!("{why} (le fichier d’origine reçu est gardé : relance le téléchargement, seule la conversion sera refaite)"))
                    }
                };
                if forget {
                    let _ = fs::remove_file(&part_path);
                    let _ = fs::remove_file(&state_path);
                    remove_sidecars(dir, item_id);
                } else {
                    run.state.saved_at = now_secs();
                    let _ = write_json(&state_path, &run.state);
                }
                tell(run.event("log", format!("conversion de « {} » arrêtée : {message}", run.base.title)));
                return Err(message);
            }
        }
    }

    let (saved, sidecars_ms) = side.await.unwrap_or_default();
    let size = fs::metadata(&film_path).map(|m| m.len()).unwrap_or(0);
    let result = OfflineFileResult {
        item_id: item_id.to_string(),
        path: final_path.to_string_lossy().into_owned(),
        size,
        kind: fetched.kind.into(),
        regular,
        duration_ms,
        segments: fetched.segments,
        note,
        sidecars: saved,
        resumed_segments: run.resumed_segments,
        resumed_bytes: run.resumed_bytes,
        restart: run.restart.clone(),
        elapsed_ms: began.elapsed().as_millis() as u64,
        wait_ms: job.wait_us.load(Ordering::Relaxed) / 1000,
        transfer_ms: job.transfer_us.load(Ordering::Relaxed) / 1000,
        sidecars_ms,
        fetched_bytes: job.fetched.load(Ordering::Relaxed),
        original_bytes,
        remux: remux_summary,
        remux_ms,
    };
    // De quoi rendre le film à la page si elle ne peut pas en prendre note maintenant (elle dort
    // derrière l'écran verrouillé, l'appli est fermée avant son retour) : écrit avant de donner au
    // fichier son nom, effacé quand elle l'a noté (`offline_ack_download`).
    let done = Done {
        item_id: item_id.to_string(),
        title: run.base.title.clone(),
        file: filename,
        result: result.clone(),
        context: run.base.context.clone(),
        at: now_secs(),
    };
    let _ = write_json(&done_path, &done);
    if let Err(e) = fs::rename(&film_path, &final_path) {
        let _ = fs::remove_file(&done_path);
        return Err(e.to_string());
    }
    if film_path != part_path {
        // Le MP4 porte le nom du film : le MKV d'origine n'a plus de raison d'être.
        let _ = fs::remove_file(&part_path);
    }
    let _ = fs::remove_file(&state_path);
    Ok(result)
}

/// Un téléchargement, et ce que l'hôte en apprend (début, arrêt, fin).
#[allow(clippy::too_many_arguments)]
async fn run_download(
    dir: &Path,
    item_id: &str,
    url: &str,
    container: &str,
    sidecars: Vec<Sidecar>,
    title: &str,
    context: Option<serde_json::Value>,
    remux: Option<Remux>,
    job: &Arc<Job>,
) -> Result<OfflineFileResult, String> {
    let filename = safe_filename(item_id, container);
    let part_path = dir.join(format!("{filename}.part"));
    let state_path = dir.join(format!("{filename}.part.json"));
    let _ = fs::remove_file(dir.join(format!("{filename}.done.json")));
    let prior = read_json::<Resume>(&state_path).filter(|p| p.item_id == item_id && part_path.is_file());
    if prior.is_none() {
        let _ = fs::remove_file(&part_path);
        let _ = fs::remove_file(&state_path);
    }
    let title = match (title.is_empty(), &prior) {
        (true, Some(p)) => p.title.clone(),
        _ => title.to_string(),
    };
    let base = Resume { v: 1, item_id: item_id.to_string(), title: title.clone(), file: filename, context, ..Resume::default() };
    let event = |kind: &'static str, permille: u32, line: String| HostEvent { kind, item_id: item_id.to_string(), title: title.clone(), permille, line };
    // L'avancement annoncé au départ (la tâche continuée d'iOS part de là) : celui du téléchargement
    // précédent seulement s'il a pris la même voie, sinon il repart de zéro. Le 14 nov., une copie HLS
    // à 35 % suivie du fichier d'origine a fait annoncer 35 % puis 3 % : iOS, qui ne voyait plus la
    // tâche avancer, l'a arrêtée au bout de 45 s.
    let same_route = |p: &Resume| (p.kind == "origine") == remux.is_some();
    tell(event("start", prior.as_ref().filter(|p| same_route(p)).map_or(0, |p| p.permille()), format!("début « {title} »")));

    let began = Instant::now();
    let outcome = download_into(dir, item_id, url, container, sidecars, base, prior, remux, job).await;
    let permille = job.permille();
    match &outcome {
        Ok(result) if result.kind == "origine" => {
            // Le fichier d'origine : à quelle vitesse il est arrivé, puis la conversion.
            let receive_ms = result.elapsed_ms.saturating_sub(result.remux_ms).max(1);
            tell(event(
                "done",
                1000,
                format!(
                    "fini « {title} » : fichier d’origine de {} Mo reçu en {} s ({:.1} Mo/s{}), converti sur l’appareil en {} s, MP4 de {} Mo",
                    result.original_bytes / 1_000_000,
                    receive_ms / 1000,
                    result.fetched_bytes as f64 / 1000.0 / receive_ms as f64,
                    if result.resumed_bytes > 0 { ", reprise" } else { "" },
                    result.remux_ms / 1000,
                    result.size / 1_000_000
                ),
            ))
        }
        Ok(result) => tell(event(
            "done",
            1000,
            format!("fini « {title} » : {} Mo en {} s{}", result.size / 1_000_000, began.elapsed().as_secs(), if result.resumed_bytes > 0 { " (reprise)" } else { "" }),
        )),
        Err(e) if e == CANCELLED => tell(event("cancelled", permille, format!("annulé « {title} »"))),
        Err(e) if e.starts_with(SUSPENDED) => {
            let (segments, total_ms) = (job.segments.load(Ordering::Relaxed), job.total_ms.load(Ordering::Relaxed));
            let at = if job.stage.load(Ordering::Relaxed) >= 3 {
                "pendant la conversion".to_string()
            } else if total_ms > 0 {
                format!("au segment {segments}")
            } else {
                format!("à {} Mo", job.loaded.load(Ordering::Relaxed) / 1_000_000)
            };
            tell(event("stopped", permille, format!("arrêté {at} ({} %), « {title} » : de quoi reprendre est gardé", permille / 10)));
        }
        Err(e) => tell(event("failed", permille, format!("échec « {title} » à {} % : {e}", permille / 10))),
    }
    outcome
}

/// `remux` : le fichier d'origine (un MKV demandé comme un fichier direct), refait en MP4 sur l'appareil
/// avec ces pistes ; le film qui en sort est `<id>.<container>` comme les autres.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn offline_download_video(
    app: AppHandle,
    item_id: String,
    url: String,
    container: String,
    sidecars: Option<Vec<Sidecar>>,
    title: Option<String>,
    context: Option<serde_json::Value>,
    remux: Option<Remux>,
) -> Result<OfflineFileResult, String> {
    let dir = offline_dir(&app)?;
    let job = Arc::new(Job::default());
    {
        let mut all = jobs().lock().map_err(|e| e.to_string())?;
        if all.contains_key(&item_id) {
            return Err("Ce film est déjà en cours de téléchargement".into());
        }
        all.insert(item_id.clone(), job.clone());
    }
    let done = run_download(&dir, &item_id, &url, &container, sidecars.unwrap_or_default(), title.as_deref().unwrap_or(""), context, remux, &job).await;
    if let Ok(mut all) = jobs().lock() {
        all.remove(&item_id);
    }
    done
}

/// Où en est un téléchargement (rien : il n'y en a pas pour ce film).
#[tauri::command]
pub fn offline_download_status(item_id: String) -> Option<DownloadStatus> {
    let all = jobs().lock().ok()?;
    let job = all.get(&item_id)?;
    Some(DownloadStatus {
        item_id,
        loaded_bytes: job.loaded.load(Ordering::Relaxed),
        total_bytes: job.total.load(Ordering::Relaxed),
        done_ms: job.done_ms.load(Ordering::Relaxed),
        total_ms: job.total_ms.load(Ordering::Relaxed),
        stage: match job.stage.load(Ordering::Relaxed) {
            0 => "start",
            1 => "film",
            2 => "finish",
            _ => "convert",
        }
        .into(),
        permille: job.permille(),
    })
}

/// La place libre là où sont les films hors ligne, en octets ; rien si l'appareil ne le dit pas. Un
/// fichier d'origine et le MP4 qui en est fait sont là ensemble pendant la conversion : la page demande
/// le double du poids du film avant de commencer.
#[tauri::command]
pub fn offline_free_space(app: AppHandle) -> Option<u64> {
    offline_dir(&app).ok().and_then(|dir| free_bytes(&dir))
}

/// Les fichiers d'un dossier dont le nom finit par `suffix`, lus comme du JSON.
fn scan<T: serde::de::DeserializeOwned>(dir: &Path, suffix: &str) -> Vec<(PathBuf, T)> {
    let mut found = Vec::new();
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            if entry.file_name().to_string_lossy().ends_with(suffix) {
                if let Some(value) = read_json::<T>(&entry.path()) {
                    found.push((entry.path(), value));
                }
            }
        }
    }
    found
}

/// Efface ce qu'un téléchargement interrompu de ce film a laissé. Vrai s'il y avait quelque chose.
fn discard_partial(dir: &Path, item_id: &str) -> bool {
    let mut found = false;
    for (state_path, state) in scan::<Resume>(dir, ".part.json") {
        if state.item_id == item_id {
            found = true;
            let _ = fs::remove_file(state_path.with_extension(""));
            let _ = fs::remove_file(&state_path);
            remove_sidecars(dir, item_id);
        }
    }
    found
}

/// Arrête un téléchargement : il rend « Téléchargement annulé » et efface ce qu'il avait écrit. Pour un
/// film dont le téléchargement est interrompu (rien en cours), efface ce qui était gardé pour reprendre.
#[tauri::command]
pub fn offline_cancel_download(app: AppHandle, item_id: String) -> bool {
    match jobs().lock().ok().and_then(|all| all.get(&item_id).cloned()) {
        Some(job) => {
            job.cancel.store(true, Ordering::Relaxed);
            true
        }
        None => offline_dir(&app).map(|dir| discard_partial(&dir, &item_id)).unwrap_or(false),
    }
}

/// L'appareil reprend la main (iPhone : la tâche d'arrière-plan expire, ou est annulée depuis le
/// système) : les téléchargements s'arrêtent au dernier segment entier et gardent de quoi reprendre.
/// `item_id` : un seul film, ou tous. Rend le nombre de téléchargements prévenus.
#[allow(dead_code)]
pub fn suspend(item_id: Option<&str>) -> u32 {
    let Ok(all) = jobs().lock() else { return 0 };
    let mut count = 0;
    for (id, job) in all.iter() {
        if item_id.map_or(true, |wanted| wanted == id) {
            job.stop.store(true, Ordering::Relaxed);
            count += 1;
        }
    }
    count
}

/// Ce qui attend la page dans `dir` : les films finis sans elle et les téléchargements interrompus,
/// sauf ceux de `running` (en cours en ce moment).
fn pending_in(dir: &Path, running: &[String]) -> Vec<PendingDownload> {
    let mut out = Vec::new();
    for (done_path, done) in scan::<Done>(dir, ".done.json") {
        if running.contains(&done.item_id) {
            continue;
        }
        let film = dir.join(&done.file);
        if done.file.is_empty() || !film.is_file() {
            let _ = fs::remove_file(&done_path);
            continue;
        }
        // Le dossier de l'appli a pu changer de nom depuis (iOS) : les chemins d'aujourd'hui.
        let mut result = done.result;
        result.path = film.to_string_lossy().into_owned();
        for sidecar in &mut result.sidecars {
            if let Some(name) = Path::new(&sidecar.path).file_name() {
                sidecar.path = dir.join(name).to_string_lossy().into_owned();
            }
        }
        out.push(PendingDownload {
            item_id: done.item_id,
            title: done.title,
            state: "done".into(),
            permille: 1000,
            loaded_bytes: result.size,
            stopped: String::new(),
            saved_at: done.at,
            result: Some(result),
            context: done.context,
        });
    }
    for (state_path, state) in scan::<Resume>(dir, ".part.json") {
        if running.contains(&state.item_id) || out.iter().any(|p| p.item_id == state.item_id) {
            continue;
        }
        if !state_path.with_extension("").is_file() || !state.worth_keeping() {
            continue;
        }
        out.push(PendingDownload {
            permille: state.permille(),
            loaded_bytes: state.offset,
            item_id: state.item_id,
            title: state.title,
            state: "partial".into(),
            stopped: state.stopped,
            saved_at: state.saved_at,
            result: None,
            context: state.context,
        });
    }
    out
}

/// Les films finis dont la page n'a pas pris note, et les téléchargements interrompus qui peuvent
/// reprendre : à demander au démarrage.
#[tauri::command]
pub fn offline_pending(app: AppHandle) -> Result<Vec<PendingDownload>, String> {
    let dir = offline_dir(&app)?;
    let running: Vec<String> = jobs().lock().map(|all| all.keys().cloned().collect()).unwrap_or_default();
    Ok(pending_in(&dir, &running))
}

/// La page a pris note d'un film fini (sa ligne est en base) : `offline_pending` ne le rend plus.
#[tauri::command]
pub fn offline_ack_download(app: AppHandle, item_id: String) -> bool {
    offline_dir(&app).map(|dir| ack_in(&dir, &item_id)).unwrap_or(false)
}

fn ack_in(dir: &Path, item_id: &str) -> bool {
    let mut found = false;
    for (done_path, done) in scan::<Done>(dir, ".done.json") {
        if done.item_id == item_id {
            found = fs::remove_file(done_path).is_ok() || found;
        }
    }
    found
}

/// Le ménage du dossier, quand rien ne se télécharge : les `.part` dont on ne peut rien reprendre
/// (pas d'état, ou trop vieux), les états sans fichier, les écritures inachevées, les conversions
/// interrompues (`.conv`, refaites au prochain téléchargement), et le fichier d'origine d'un film dont le
/// MP4 est déjà là (l'appli fermée entre les deux).
fn purge(dir: &Path, now: u64) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let path = entry.path();
        if name.ends_with(".conv") {
            let _ = fs::remove_file(&path);
        } else if name.ends_with(".part") {
            let state_path = dir.join(format!("{name}.json"));
            let state = read_json::<Resume>(&state_path);
            let film = path.with_extension("");
            let converted = state.as_ref().map_or(false, |s| s.kind == "origine" && s.is_whole()) && film.is_file();
            let kept = !converted && state.as_ref().map_or(false, |s| s.worth_keeping() && now.saturating_sub(s.saved_at) < KEEP_PARTIAL_SECS);
            if !kept {
                let _ = fs::remove_file(&path);
                let _ = fs::remove_file(&state_path);
                // Les sous-titres et l'affiche d'un film converti sont les siens : ils restent.
                if let Some(state) = state.filter(|_| !converted) {
                    remove_sidecars(dir, &state.item_id);
                }
            }
        } else if name.ends_with(".part.json") {
            if !path.with_extension("").is_file() {
                let _ = fs::remove_file(&path);
            }
        } else if name.ends_with(".json.tmp") {
            let _ = fs::remove_file(&path);
        }
    }
}

/// Un chemin du dossier hors-ligne, et de lui seul.
fn inside(dir: &Path, path: &str) -> Option<PathBuf> {
    let target = PathBuf::from(path);
    if !target.starts_with(dir) || target.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return None;
    }
    Some(target)
}

/// Le fichier hors-ligne qu'un chemin enregistré désigne aujourd'hui. Sur iOS le dossier de l'appli
/// change de nom d'une installation à l'autre (`…/Application/<UUID>/…`) : un chemin gardé en base
/// qui finit par `<dossier hors-ligne>/<fichier>` vaut le fichier de ce nom dans le dossier actuel.
fn resolve(dir: &Path, path: &str) -> Option<PathBuf> {
    if let Some(target) = inside(dir, path) {
        return Some(target);
    }
    let old = Path::new(path);
    let name = old.file_name()?;
    if old.parent()?.file_name()? != dir.file_name()? {
        return None;
    }
    // Sous Windows, un nom comme « D:film.mp4 » remplace le dossier au lieu de s'y ajouter.
    let target = dir.join(name);
    (target.parent() == Some(dir)).then_some(target)
}

// --- Le protocole « kaonafilm » ------------------------------------------------------------------

/// Ce qu'une réponse porte au plus. Le <video> de WebKit demande chaque image et chaque table du film
/// par une plage exacte (mesuré : jamais « jusqu'à la fin »), de quelques Mo au plus.
const FILM_MAX_RANGE: u64 = 64 * 1024 * 1024;

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    let hex = |b: u8| (b as char).to_digit(16).map(|d| d as u8);
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(high), Some(low)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push(high * 16 + low);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// `bytes=a-b`, `bytes=a-`, `bytes=-n` : (début, fin incluse), ou rien si la plage ne se lit pas.
pub(crate) fn parse_range(value: &str, len: u64) -> Option<(u64, u64)> {
    let spec = value.trim().strip_prefix("bytes=")?;
    let spec = spec.split(',').next()?.trim();
    let (a, b) = spec.split_once('-')?;
    if len == 0 {
        return None;
    }
    if a.is_empty() {
        let n: u64 = b.trim().parse().ok()?;
        return Some((len.saturating_sub(n), len - 1));
    }
    let start: u64 = a.trim().parse().ok()?;
    let end: u64 = if b.trim().is_empty() { len - 1 } else { b.trim().parse().ok()? };
    if start > end {
        return None;
    }
    Some((start, end.min(len - 1)))
}

/// Qui demande un film au protocole `kaonafilm`. La balise <video> ou <img> d'une page n'envoie pas
/// d'origine : servie, sans droit de lire les octets. Une page de l'appli (`tauri://localhost` sur
/// iPhone, Mac et Linux, `http(s)://tauri.localhost` sous Windows et Android ; en développement, le
/// serveur de la machine) : servie, avec ce droit. Toute autre origine : refusée (Err).
pub(crate) fn film_origin(origin: Option<&str>, dev: bool) -> Result<Option<&str>, ()> {
    let Some(origin) = origin else { return Ok(None) };
    let own = matches!(origin, "tauri://localhost" | "http://tauri.localhost" | "https://tauri.localhost");
    // « tauri dev » : la page vient du serveur de développement (ports 1420 à 1439 de Kaona), sur la
    // machine ou, pour un téléphone, à l'adresse de l'ordinateur.
    let dev_server = dev
        && origin.strip_prefix("http://").map_or(false, |rest| {
            let (host, port) = rest.rsplit_once(':').unwrap_or((rest, "80"));
            let port: u16 = port.parse().unwrap_or(0);
            !host.is_empty() && !host.contains('/') && (1420..=1439).contains(&port)
        });
    if own || dev_server {
        Ok(Some(origin))
    } else {
        Err(())
    }
}

/// La réponse du protocole `kaonafilm` : un fichier du dossier hors-ligne, par plages d'octets.
///
/// Le protocole `asset` de Tauri plafonne chaque réponse à 1 000 Ko. Le <video> de l'iPhone, qui demande
/// une image ou une table d'un seul tenant, reçoit alors une image 4K tronquée (image abîmée jusqu'à
/// l'image clé suivante) ou une table tronquée (le film ne s'ouvre pas : « format non pris en charge »,
/// dès que le film dépasse 1 h 30 environ). Mesuré dans un WKWebView (13 nov. 2026).
///
/// Seules les pages de l'appli lisent ces fichiers : une page d'ailleurs affichée dans un cadre de la
/// vue web (un lecteur intégré) est refusée, et n'a jamais le droit d'en lire les octets (CORS).
pub fn film_response(app: &AppHandle, request: &tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    use tauri::http::{header, Response, StatusCode};
    let asked_from = request.headers().get(header::ORIGIN).and_then(|v| v.to_str().ok());
    let Ok(origin) = film_origin(asked_from, cfg!(debug_assertions)) else {
        return Response::builder().status(StatusCode::FORBIDDEN).body(Vec::new()).unwrap_or_default();
    };
    // Une réponse pour cette origine et pour elle seule.
    let answer = |status: StatusCode| {
        let builder = Response::builder().status(status);
        match origin {
            Some(o) => builder.header(header::ACCESS_CONTROL_ALLOW_ORIGIN, o).header(header::VARY, "Origin"),
            None => builder,
        }
    };
    let empty = |status: StatusCode| answer(status).body(Vec::new()).unwrap_or_default();
    let Ok(dir) = offline_dir(app) else { return empty(StatusCode::INTERNAL_SERVER_ERROR) };
    let raw = request.uri().path();
    let path = percent_decode(raw.strip_prefix('/').unwrap_or(raw));
    let Some(target) = resolve(&dir, &path) else { return empty(StatusCode::FORBIDDEN) };
    let Ok(mut file) = fs::File::open(&target) else { return empty(StatusCode::NOT_FOUND) };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let asked = request.headers().get(header::RANGE).and_then(|v| v.to_str().ok());
    let range = asked.and_then(|v| parse_range(v, len));
    if len == 0 || (asked.is_some() && range.map_or(true, |r| r.0 >= len)) {
        return answer(StatusCode::RANGE_NOT_SATISFIABLE)
            .header(header::CONTENT_RANGE, format!("bytes */{}", len))
            .body(Vec::new())
            .unwrap_or_default();
    }
    let (start, end) = range.unwrap_or((0, len - 1));
    let end = end.min(start + FILM_MAX_RANGE - 1);
    let mut body = vec![0u8; (end - start + 1) as usize];
    if file.seek(SeekFrom::Start(start)).is_err() || file.read_exact(&mut body).is_err() {
        return empty(StatusCode::INTERNAL_SERVER_ERROR);
    }
    let mime = match target.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "vtt" => "text/vtt",
        "jpg" | "jpeg" => "image/jpeg",
        "mkv" => "video/x-matroska",
        "mov" => "video/quicktime",
        _ => "video/mp4",
    };
    let whole = asked.is_none() && start == 0 && end == len - 1;
    let mut response = answer(if whole { StatusCode::OK } else { StatusCode::PARTIAL_CONTENT })
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, body.len())
        .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "content-range");
    if !whole {
        response = response.header(header::CONTENT_RANGE, format!("bytes {}-{}/{}", start, end, len));
    }
    response.body(body).unwrap_or_default()
}

/// Ce que sont les fichiers hors-ligne : là ou non, leur poids, film ou liste de lecture gardée par
/// erreur (les téléchargements d'avant ce correctif, pour un MKV sur iPhone).
#[tauri::command]
pub fn offline_inspect(app: AppHandle, paths: Vec<String>) -> Result<Vec<OfflineFileInfo>, String> {
    let dir = offline_dir(&app)?;
    // Les restes d'un téléchargement dont on ne peut rien reprendre : des Go pour rien. Ce qui peut
    // reprendre reste (`offline_pending` le dit à la page), une semaine au plus.
    if jobs().lock().map(|all| all.is_empty()).unwrap_or(false) {
        purge(&dir, now_secs());
    }
    Ok(paths
        .into_iter()
        .map(|path| {
            let mut info = OfflineFileInfo { path: path.clone(), current: path.clone(), exists: false, size: 0, kind: "unknown".into() };
            if let Some(target) = resolve(&dir, &path) {
                if let Ok(mut file) = fs::File::open(&target) {
                    info.current = target.to_string_lossy().into_owned();
                    info.exists = true;
                    info.size = file.metadata().map(|m| m.len()).unwrap_or(0);
                    let mut head = [0u8; 64];
                    let n = file.read(&mut head).unwrap_or(0);
                    info.kind = fmp4::sniff(&head[..n]).as_str().into();
                }
            }
            info
        })
        .collect())
}

/// Le texte d'un fichier joint (sous-titres), lu dans le dossier hors-ligne.
#[tauri::command]
pub fn offline_read_text(app: AppHandle, path: String) -> Result<String, String> {
    let dir = offline_dir(&app)?;
    let target = resolve(&dir, &path).ok_or("fichier hors du dossier hors-ligne")?;
    let size = fs::metadata(&target).map_err(|e| e.to_string())?.len();
    if size > 32 * 1024 * 1024 {
        return Err("fichier trop gros".into());
    }
    let bytes = fs::read(&target).map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[tauri::command]
pub fn offline_remove_video(app: AppHandle, path: String) -> Result<(), String> {
    let dir = offline_dir(&app)?;
    let Some(target) = resolve(&dir, &path) else { return Ok(()) };
    if target.exists() {
        fs::remove_file(&target).map_err(|e| e.to_string())?;
    }
    // La note d'un film fini sans la page (`<film>.done.json`) n'a plus de film.
    if let Some(name) = target.file_name().and_then(|n| n.to_str()) {
        let _ = fs::remove_file(dir.join(format!("{name}.done.json")));
    }
    // Ses sous-titres et son affiche partent avec lui.
    if let Some(stem) = target.file_stem().and_then(|s| s.to_str()) {
        remove_sidecars(&dir, stem);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn playlists_are_read_as_jellyfin_writes_them() {
        let master = "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-STREAM-INF:BANDWIDTH=20000000,CODECS=\"hvc1.2.4.L150.b0,ec-3\"\nmain.m3u8?DeviceId=x&PlaySessionId=y\n";
        assert_eq!(master_variant(master).as_deref(), Some("main.m3u8?DeviceId=x&PlaySessionId=y"));

        let media = "#EXTM3U\r\n#EXT-X-PLAYLIST-TYPE:VOD\r\n#EXT-X-MAP:URI=\"hls1/main/-1.mp4?a=1\"\r\n#EXTINF:6.006,nodesc\r\nhls1/main/0.mp4?a=1\r\n#EXTINF:2.5,\r\nhls1/main/1.mp4?a=1\r\n#EXT-X-ENDLIST\r\n";
        assert_eq!(master_variant(media), None);
        let list = media_playlist(media);
        assert_eq!(list.map.as_deref(), Some("hls1/main/-1.mp4?a=1"));
        assert_eq!(list.segments, vec![("hls1/main/0.mp4?a=1".to_string(), 6006), ("hls1/main/1.mp4?a=1".to_string(), 2500)]);
        assert!(list.ended);
        assert!(!media_playlist("#EXTM3U\n#EXTINF:6,\na.mp4\n").ended);
    }

    #[test]
    fn names_stay_in_the_folder() {
        assert_eq!(safe_filename("jf:srv:abc", "MP4"), "jf_srv_abc.mp4");
        assert_eq!(sidecar_filename("jf:srv:abc", "sub3.vtt"), "jf_srv_abc.sub3.vtt");
        assert_eq!(sidecar_filename("jf:srv:abc", "../../x"), "jf_srv_abc._.._x");
        // Le conteneur donné par le serveur n'est une extension que s'il est connu.
        for (given, ext) in [("mkv", "mkv"), ("MOV", "mov"), ("ts", "ts"), ("webm", "webm"), ("mov,mp4,m4a,3gp", "mov"), ("exe", "mkv"), ("", "mkv"), ("m.p4", "mkv"), ("../../lnk", "mkv")] {
            assert_eq!(safe_filename("a", given), format!("a.{ext}"), "{given}");
        }
        let dir = Path::new("/data/offline");
        assert!(inside(dir, "/data/offline/a.mp4").is_some());
        assert!(inside(dir, "/data/offline/../secret").is_none());
        assert!(inside(dir, "/data/other/a.mp4").is_none());
        // Le dossier de l'appli a changé de nom (iOS) : même fichier, dans le dossier d'aujourd'hui.
        assert_eq!(resolve(dir, "/old/UUID/offline/a.mp4"), Some(PathBuf::from("/data/offline/a.mp4")));
        assert_eq!(resolve(dir, "/old/UUID/music/a.mp4"), None);
        assert_eq!(resolve(dir, "/etc/passwd"), None);
        // Un nom qui porte un lecteur (Windows) ne sort pas du dossier.
        if cfg!(windows) {
            assert_eq!(resolve(Path::new(r"C:\data\offline"), r"C:\old\offline\D:film.mp4"), None);
            assert_eq!(resolve(Path::new(r"C:\data\offline"), r"C:\old\offline\film.mp4"), Some(PathBuf::from(r"C:\data\offline\film.mp4")));
        }
        // Les fichiers joints d'un film : ni le film, ni son téléchargement en cours.
        assert!(is_sidecar("jf_srv_abc.sub3.vtt", "jf_srv_abc."));
        assert!(is_sidecar("jf_srv_abc.poster.jpg", "jf_srv_abc."));
        assert!(!is_sidecar("jf_srv_abc.mp4", "jf_srv_abc."));
        assert!(!is_sidecar("jf_srv_abc.mp4.part", "jf_srv_abc."));
        assert!(!is_sidecar("jf_srv_abc.mp4.part.json", "jf_srv_abc."));
        assert!(!is_sidecar("jf_srv_abc.mp4.done.json", "jf_srv_abc."));
        assert!(!is_sidecar("jf_srv_abcd.sub3.vtt", "jf_srv_abc."));
    }

    /// Ce que le faux Jellyfin sert.
    #[derive(Clone)]
    struct FakeFilm {
        segments: u32,
        /// Les octets de données de chaque segment.
        pad: usize,
        /// Ce que le serveur fait attendre chaque segment.
        latency_ms: u64,
        /// Le deuxième segment répond d'abord par une erreur (le téléchargement doit réessayer).
        flaky: bool,
        /// Le troisième segment arrive d'abord vide, puis coupé, puis entier (Jellyfin qui sert un
        /// segment que ffmpeg n'a pas fini d'écrire).
        hollow: bool,
    }

    struct Fake {
        base: String,
        /// Les demandes, dans l'ordre : « chemin?requête », et la plage demandée entre crochets.
        seen: Arc<Mutex<Vec<String>>>,
        /// Les segments demandés (« ask ») et servis (« done »), dans l'ordre.
        order: Arc<Mutex<Vec<(&'static str, i64)>>>,
        /// Le segment à partir duquel le serveur répond par une erreur (u64::MAX : aucun).
        broken_from: Arc<AtomicU64>,
        /// Le segment à partir duquel le serveur répond par un segment vide, à chaque fois (u64::MAX : aucun).
        dry_from: Arc<AtomicU64>,
        /// Le fichier direct (`/Videos/direct/stream.mp4`).
        direct: Arc<Vec<u8>>,
        /// Le fichier d'origine (`/Videos/origine/stream.mkv`), et le même au son DTS (`/Videos/dts/stream.mkv`).
        origine: Arc<Vec<u8>>,
        dts: Arc<Vec<u8>>,
    }

    /// Le MKV d'essai de mkv2mp4.rs, allongé de 300 000 octets de Void (le temps d'arrêter son
    /// téléchargement en route) ; avec `dts`, sa piste audio se dit DTS (l'appareil ne la lit pas).
    fn sample_original(dts: bool) -> Vec<u8> {
        let (mut mkv, ..) = mkv2mp4::tests::sample_mkv();
        if dts {
            let from = mkv2mp4::tests::el(0x86, b"A_AC3");
            let at = mkv.windows(from.len()).position(|w| w == from).unwrap();
            mkv.splice(at..at + from.len(), mkv2mp4::tests::el(0x86, b"A_DTS"));
        }
        mkv.extend(mkv2mp4::tests::el(0xEC, &vec![0u8; 300_000]));
        mkv
    }

    /// Un faux Jellyfin sur une adresse locale : liste maîtresse, liste des segments, en-tête, segments
    /// (`sample_film`), un fichier direct servi par plages, une page d'erreur. Avec
    /// « PlaySessionId=autre », les segments sont ceux d'une autre conversion : leurs temps ne sont pas
    /// les mêmes.
    fn serve(film: FakeFilm) -> Fake {
        use std::io::{BufRead, BufReader};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let mut direct = fmp4::tests::sample_parts().0;
        direct.extend((0..300_000u32).map(|i| (i % 251) as u8));
        let fake = Fake {
            base: format!("http://{}", listener.local_addr().unwrap()),
            seen: Default::default(),
            order: Default::default(),
            broken_from: Arc::new(AtomicU64::new(u64::MAX)),
            dry_from: Arc::new(AtomicU64::new(u64::MAX)),
            direct: Arc::new(direct),
            origine: Arc::new(sample_original(false)),
            dts: Arc::new(sample_original(true)),
        };
        let shared = (fake.seen.clone(), fake.order.clone(), fake.broken_from.clone(), fake.dry_from.clone(), fake.direct.clone(), fake.origine.clone(), fake.dts.clone());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let film = film.clone();
                let (seen, order, broken_from, dry_from, direct, origine, dts) = shared.clone();
                std::thread::spawn(move || {
                    let mut first = String::new();
                    let mut range = String::new();
                    {
                        let mut reader = BufReader::new(&mut stream);
                        let _ = reader.read_line(&mut first);
                        let mut line = String::new();
                        while reader.read_line(&mut line).map(|n| n > 2).unwrap_or(false) {
                            if let Some(value) = line.to_ascii_lowercase().strip_prefix("range:") {
                                range = value.trim().to_string();
                            }
                            line.clear();
                        }
                    }
                    let target = first.split_whitespace().nth(1).unwrap_or("").to_string();
                    let (path, query) = target.split_once('?').unwrap_or((&target, ""));
                    let times = {
                        let mut all = seen.lock().unwrap();
                        all.push(if range.is_empty() { target.clone() } else { format!("{target} [{range}]") });
                        all.iter().filter(|p| p.split('?').next() == Some(path)).count()
                    };
                    let session = query.split('&').find_map(|p| p.strip_prefix("PlaySessionId=")).unwrap_or("dl");
                    let (header, segments) = fmp4::tests::sample_film(film.segments, if session == "autre" { 50_000 } else { 10 }, film.pad);
                    let number = path.strip_prefix("/Videos/film/hls1/main/").and_then(|n| n.strip_suffix(".mp4")).and_then(|n| n.parse::<i64>().ok());
                    let ok = |kind: &'static str, body: Vec<u8>| ("200 OK", kind, body, String::new());
                    let error = || ("500 Internal Server Error", "text/plain", b"Error processing request.".to_vec(), String::new());
                    let (status, kind, body, extra) = match (path, number) {
                        ("/Videos/film/master.m3u8", _) => ok(
                            "application/x-mpegURL",
                            format!("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nmain.m3u8?PlaySessionId={session}\n").into_bytes(),
                        ),
                        ("/Videos/film/main.m3u8", _) => {
                            let mut list = format!("#EXTM3U\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-MAP:URI=\"hls1/main/-1.mp4?PlaySessionId={session}\"\n");
                            for i in 0..film.segments {
                                list.push_str(&format!("#EXTINF:0.08,\nhls1/main/{i}.mp4?PlaySessionId={session}\n"));
                            }
                            list.push_str("#EXT-X-ENDLIST\n");
                            ok("application/x-mpegURL", list.into_bytes())
                        }
                        (_, Some(-1)) => ok("video/mp4", header),
                        (_, Some(n)) => {
                            order.lock().unwrap().push(("ask", n));
                            std::thread::sleep(Duration::from_millis(film.latency_ms));
                            if n as u64 >= broken_from.load(Ordering::Relaxed) || (film.flaky && n == 1 && times == 1) || n as usize >= segments.len() {
                                error()
                            } else if n as u64 >= dry_from.load(Ordering::Relaxed) || (film.hollow && n == 2 && times == 1) {
                                ok("video/mp4", Vec::new())
                            } else if film.hollow && n == 2 && times == 2 {
                                let whole = &segments[n as usize];
                                ok("video/mp4", whole[..whole.len() / 2].to_vec())
                            } else {
                                order.lock().unwrap().push(("done", n));
                                ok("video/mp4", segments[n as usize].clone())
                            }
                        }
                        // Un fichier servi par plages, comme le flux « static » de Jellyfin (PhysicalFile).
                        ("/Videos/direct/stream.mp4" | "/Videos/origine/stream.mkv" | "/Videos/dts/stream.mkv", _) => {
                            let (file, kind) = match path {
                                "/Videos/direct/stream.mp4" => (&direct, "video/mp4"),
                                "/Videos/origine/stream.mkv" => (&origine, "video/x-matroska"),
                                _ => (&dts, "video/x-matroska"),
                            };
                            let from: usize = range.strip_prefix("bytes=").and_then(|r| r.split('-').next()).and_then(|n| n.parse().ok()).unwrap_or(0);
                            if range.is_empty() {
                                ("200 OK", kind, file.to_vec(), "ETag: \"v1\"\r\nAccept-Ranges: bytes\r\n".to_string())
                            } else if from >= file.len() {
                                ("416 Range Not Satisfiable", "text/plain", b"hors du fichier".to_vec(), String::new())
                            } else {
                                let extra = format!("ETag: \"v1\"\r\nContent-Range: bytes {from}-{}/{}\r\n", file.len() - 1, file.len());
                                ("206 Partial Content", kind, file[from..].to_vec(), extra)
                            }
                        }
                        ("/Videos/page/stream.mp4", _) => ok("video/mp4", b"<!DOCTYPE html><html><body>Connexion</body></html>".to_vec()),
                        _ => ("404 Not Found", "text/plain", b"rien".to_vec(), String::new()),
                    };
                    let head = format!("HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\n{extra}Connection: close\r\n\r\n", body.len());
                    if stream.write_all(head.as_bytes()).is_err() {
                        return;
                    }
                    // Un fichier direct arrive par petits bouts : le temps de l'arrêter en route.
                    let piece = if path.starts_with("/Videos/direct/") || path.ends_with("/stream.mkv") { 4096 } else { body.len().max(1) };
                    for chunk in body.chunks(piece) {
                        if stream.write_all(chunk).is_err() {
                            return;
                        }
                        if piece == 4096 {
                            std::thread::sleep(Duration::from_millis(1));
                        }
                    }
                });
            }
        });
        fake
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("kaona-offline-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// Le téléchargement du film « film » dans `dir`, comme la commande le fait.
    fn download(dir: &Path, url: &str, job: &Arc<Job>) -> Result<OfflineFileResult, String> {
        download_as(dir, url, None, job)
    }

    /// Pareil, le fichier d'origine refait en MP4 avec ces pistes (`remux`).
    fn download_as(dir: &Path, url: &str, remux: Option<Remux>, job: &Arc<Job>) -> Result<OfflineFileResult, String> {
        let context = Some(serde_json::json!({ "quality": "original" }));
        tauri::async_runtime::block_on(run_download(dir, "film", url, "mp4", Vec::new(), "Le film", context, remux, job))
    }

    /// Arrête le téléchargement (l'iPhone reprend la main) ou l'annule, dès que `ready` le dit.
    fn halt_when(job: &Arc<Job>, cancel: bool, ready: impl Fn(&Job) -> bool + Send + 'static) {
        let job = job.clone();
        std::thread::spawn(move || {
            for _ in 0..30_000 {
                if ready(&job) {
                    (if cancel { &job.cancel } else { &job.stop }).store(true, Ordering::Relaxed);
                    return;
                }
                std::thread::sleep(Duration::from_millis(1));
            }
        });
    }

    /// Les numéros des segments demandés au faux serveur, dans l'ordre.
    fn asked_segments(fake: &Fake) -> Vec<i64> {
        let seen = fake.seen.lock().unwrap();
        seen.iter().filter_map(|p| p.split("/hls1/main/").nth(1)?.split(".mp4").next()?.parse().ok()).collect()
    }

    #[test]
    fn an_hls_film_becomes_one_regular_mp4() {
        let fake = serve(FakeFilm { segments: 2, pad: 8, latency_ms: 0, flaky: true, hollow: false });
        let dir = temp_dir("film");
        let job = Arc::new(Job::default());
        let result = download(&dir, &format!("{}/Videos/film/master.m3u8?ApiKey=x", fake.base), &job).unwrap();
        assert_eq!((result.kind.as_str(), result.segments, result.regular, result.note.as_str()), ("hls", 2, true, ""));
        assert_eq!(job.done_ms.load(Ordering::Relaxed), 160);
        // 4 échantillons de 40, lus à partir du temps 40 du média quand le premier est à 10 (le montage).
        assert_eq!(result.duration_ms, 130);
        // Le segment refusé une fois a été redemandé, et n'est qu'une fois dans le fichier.
        assert_eq!(asked_segments(&fake).iter().filter(|n| **n == 1).count(), 2);
        let (header, segments) = fmp4::tests::sample_film(2, 10, 8);
        let whole = [header, segments.concat()].concat();
        let film = fs::read(dir.join("film.mp4")).unwrap();
        // Refait en MP4 ordinaire : seuls les seize octets après ftyp (20 octets) ont changé, un moov suit.
        assert!(fmp4::is_whole_regular(&dir.join("film.mp4")));
        assert_eq!(&film[..20], &whole[..20]);
        assert_eq!(&film[36..whole.len()], &whole[36..]);
        assert_eq!(result.size as usize, film.len());
        assert_eq!(job.loaded.load(Ordering::Relaxed) as usize, whole.len());
        assert_eq!(result.fetched_bytes as usize, whole.len());
        assert!(!dir.join("film.mp4.part").exists() && !dir.join("film.mp4.part.json").exists());

        // Une page d'erreur servie à la place d'un film n'est pas gardée pour un film.
        let refused = download(&dir, &format!("{}/Videos/page/stream.mp4?static=true", fake.base), &Arc::new(Job::default()));
        assert!(refused.unwrap_err().contains("page d'erreur"));
        assert!(!dir.join("film.mp4.part").exists() && !dir.join("film.mp4.part.json").exists());
        // Un téléchargement annulé s'arrête.
        let job = Arc::new(Job::default());
        job.cancel.store(true, Ordering::Relaxed);
        assert_eq!(download(&dir, &format!("{}/Videos/film/master.m3u8", fake.base), &job).unwrap_err(), CANCELLED);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_segment_is_written_only_whole() {
        let (header, segments) = fmp4::tests::sample_film(2, 10, 8);
        assert_eq!(whole_bytes(&segments[0], SEGMENT_BOXES), Ok(()));
        assert_eq!(whole_bytes(&header, HEADER_BOXES), Ok(()));
        // L'en-tête n'est pas un segment, ni un segment un en-tête.
        assert_eq!(whole_bytes(&header, SEGMENT_BOXES).unwrap_err(), SEGMENT_CUT);
        assert_eq!(whole_bytes(&segments[0], HEADER_BOXES).unwrap_err(), SEGMENT_CUT);
        // Vide, coupé d'un octet, coupé dans un en-tête de boîte.
        assert_eq!(whole_bytes(&[], SEGMENT_BOXES).unwrap_err(), SEGMENT_EMPTY);
        let seg = &segments[0];
        assert_eq!(whole_bytes(&seg[..seg.len() - 1], SEGMENT_BOXES).unwrap_err(), SEGMENT_CUT);
        assert_eq!(whole_bytes(&seg[..5], SEGMENT_BOXES).unwrap_err(), SEGMENT_CUT);
        // Une boîte à taille sur 64 bits, et une boîte qui va jusqu'au bout (taille 0).
        let mut large = vec![0, 0, 0, 1];
        large.extend_from_slice(b"mdat");
        large.extend_from_slice(&24u64.to_be_bytes());
        large.extend_from_slice(b"12345678");
        assert_eq!(whole_bytes(&large, &[b"mdat"]), Ok(()));
        let mut to_end = vec![0, 0, 0, 0];
        to_end.extend_from_slice(b"mdat");
        to_end.extend_from_slice(b"donnees");
        assert_eq!(whole_bytes(&to_end, &[b"mdat"]), Ok(()));
        // Une taille plus grande que ce qui est arrivé.
        let mut over = 64u32.to_be_bytes().to_vec();
        over.extend_from_slice(b"mdat1234");
        assert_eq!(whole_bytes(&over, &[b"mdat"]).unwrap_err(), SEGMENT_CUT);
    }

    #[test]
    fn an_empty_or_cut_segment_is_asked_again() {
        let fake = serve(FakeFilm { segments: 4, pad: 600, latency_ms: 0, flaky: false, hollow: true });
        let dir = temp_dir("creux");
        let job = Arc::new(Job::default());
        let result = download(&dir, &format!("{}/Videos/film/master.m3u8?ApiKey=x", fake.base), &job).unwrap();
        assert_eq!((result.kind.as_str(), result.segments, result.regular, result.note.as_str()), ("hls", 4, true, ""));
        // Vide, puis coupé, puis entier : trois demandes, et le film n'en garde que l'entier.
        assert_eq!(asked_segments(&fake).iter().filter(|n| **n == 2).count(), 3);
        let (header, segments) = fmp4::tests::sample_film(4, 10, 600);
        let whole = [header, segments.concat()].concat();
        assert_eq!(job.loaded.load(Ordering::Relaxed) as usize, whole.len());
        assert!(fmp4::is_whole_regular(&dir.join("film.mp4")));
        fs::remove_file(dir.join("film.mp4")).unwrap();

        // Vide à chaque essai : le message dit ce qui arrive au serveur, sans conseil de réglage.
        fake.dry_from.store(3, Ordering::Relaxed);
        let failed = download(&dir, &format!("{}/Videos/film/master.m3u8?ApiKey=x", fake.base), &Arc::new(Job::default())).unwrap_err();
        assert!(failed.contains("segment vide à chaque essai (son dossier de conversion est peut-être plein)"), "{failed}");
        assert!(!failed.contains("limitation"), "{failed}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_stopped_download_resumes_at_its_segment() {
        let fake = serve(FakeFilm { segments: 12, pad: 4000, latency_ms: 50, flaky: false, hollow: false });
        let dir = temp_dir("reprise");
        let (header, segments) = fmp4::tests::sample_film(12, 10, 4000);
        let whole = [header.clone(), segments.concat()].concat();

        // L'iPhone reprend la main après trois segments : arrêt net, au dernier segment entier.
        let job = Arc::new(Job::default());
        halt_when(&job, false, |j| j.segments.load(Ordering::Relaxed) >= 3);
        let stopped = download(&dir, &format!("{}/Videos/film/master.m3u8?ApiKey=un&PlaySessionId=a&AudioStreamIndex=1", fake.base), &job).unwrap_err();
        assert!(stopped.starts_with(SUSPENDED) && stopped.contains("reprendra"), "{stopped}");
        let state: Resume = read_json(&dir.join("film.mp4.part.json")).unwrap();
        let kept = state.segments as usize;
        assert!((3..12).contains(&kept), "{kept}");
        assert_eq!(state.offset as usize, header.len() + segments[..kept].iter().map(Vec::len).sum::<usize>());
        assert_eq!(fs::metadata(dir.join("film.mp4.part")).unwrap().len(), state.offset);
        assert_eq!((state.stopped.as_str(), state.kind.as_str(), state.segment_count), ("system", "hls", 12));
        assert_eq!(state.first_ms, Some(10));
        assert!(!dir.join("film.mp4").exists());
        // La page l'apprend au démarrage suivant ; le ménage du dossier n'y touche pas.
        purge(&dir, now_secs());
        let pending = pending_in(&dir, &[]);
        assert_eq!(pending.len(), 1);
        assert_eq!((pending[0].state.as_str(), pending[0].item_id.as_str(), pending[0].title.as_str()), ("partial", "film", "Le film"));
        assert_eq!(pending[0].permille, (kept * 1000 / 12) as u32);
        assert_eq!(pending[0].context, Some(serde_json::json!({ "quality": "original" })));
        assert!(pending_in(&dir, &["film".to_string()]).is_empty());

        // L'appli fermée en plein segment : des octets en trop après le dernier segment entier.
        fs::OpenOptions::new().append(true).open(dir.join("film.mp4.part")).unwrap().write_all(b"un bout de segment").unwrap();
        fake.seen.lock().unwrap().clear();

        // La reprise : autre identifiant de lecture, autre jeton, mêmes choix. Ni l'en-tête ni les
        // segments déjà là ne sont redemandés.
        let job = Arc::new(Job::default());
        let result = download(&dir, &format!("{}/Videos/film/master.m3u8?AudioStreamIndex=1&PlaySessionId=b&ApiKey=deux", fake.base), &job).unwrap();
        assert_eq!((result.resumed_segments as usize, result.resumed_bytes, result.restart.as_str()), (kept, state.offset, ""));
        assert_eq!((result.segments, result.regular, result.kind.as_str()), (12, true, "hls"));
        let asked = asked_segments(&fake);
        assert_eq!(asked.iter().min(), Some(&(kept as i64)), "{asked:?}");
        assert_eq!(asked.len(), 12 - kept, "{asked:?}");
        // Le film : les octets d'un téléchargement d'un seul tenant, refait en MP4 ordinaire.
        let film = fs::read(dir.join("film.mp4")).unwrap();
        assert!(fmp4::is_whole_regular(&dir.join("film.mp4")));
        assert_eq!(&film[36..whole.len()], &whole[36..]);
        assert_eq!(result.fetched_bytes as usize, whole.len() - state.offset as usize);
        assert!(!dir.join("film.mp4.part").exists() && !dir.join("film.mp4.part.json").exists());

        // Fini sans que la page le sache (elle dormait) : elle le retrouve, en prend note, c'est tout.
        let pending = pending_in(&dir, &[]);
        assert_eq!(pending.len(), 1);
        assert_eq!((pending[0].state.as_str(), pending[0].permille), ("done", 1000));
        assert_eq!(pending[0].result.as_ref().map(|r| (r.size as usize, r.segments)), Some((film.len(), 12)));
        assert_eq!(pending[0].context, Some(serde_json::json!({ "quality": "original" })));
        assert!(ack_in(&dir, "film"));
        assert!(pending_in(&dir, &[]).is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_resume_never_mixes_two_conversions() {
        let fake = serve(FakeFilm { segments: 10, pad: 1000, latency_ms: 40, flaky: false, hollow: false });
        let dir = temp_dir("melange");
        let address = |query: &str| format!("{}/Videos/film/master.m3u8?ApiKey=x&{query}", fake.base);
        let stop_after_three = |query: &str| {
            let job = Arc::new(Job::default());
            halt_when(&job, false, |j| j.segments.load(Ordering::Relaxed) >= 3);
            assert!(download(&dir, &address(query), &job).unwrap_err().starts_with(SUSPENDED));
            assert!(dir.join("film.mp4.part.json").exists());
        };
        let whole = |first: u32| {
            let (header, segments) = fmp4::tests::sample_film(10, first, 1000);
            [header, segments.concat()].concat()
        };

        // Une autre piste audio : ce n'est plus la même conversion, le film repart de zéro.
        stop_after_three("PlaySessionId=a&AudioStreamIndex=1");
        fake.seen.lock().unwrap().clear();
        let result = download(&dir, &address("PlaySessionId=b&AudioStreamIndex=2"), &Arc::new(Job::default())).unwrap();
        assert_eq!(result.resumed_segments, 0);
        assert!(result.restart.contains("même conversion"), "{}", result.restart);
        assert!(asked_segments(&fake).contains(&-1) && asked_segments(&fake).contains(&0));
        let film = fs::read(dir.join("film.mp4")).unwrap();
        assert_eq!(&film[36..whole(10).len()], &whole(10)[36..]);
        fs::remove_file(dir.join("film.mp4")).unwrap();

        // Les mêmes choix, mais le serveur redonne des segments qui ne sont pas la suite (leurs temps
        // sont ceux d'une autre conversion) : rien n'est mélangé, tout vient de la seconde.
        stop_after_three("PlaySessionId=a&AudioStreamIndex=1");
        let result = download(&dir, &address("PlaySessionId=autre&AudioStreamIndex=1"), &Arc::new(Job::default())).unwrap();
        assert_eq!((result.resumed_segments, result.resumed_bytes), (0, 0));
        assert!(result.restart.contains("ne donne pas la suite"), "{}", result.restart);
        let film = fs::read(dir.join("film.mp4")).unwrap();
        assert!(fmp4::is_whole_regular(&dir.join("film.mp4")));
        assert_eq!(&film[36..whole(50_000).len()], &whole(50_000)[36..]);
        let _ = fs::remove_dir_all(&dir);
    }

    /// Les petits segments sont demandés à plusieurs d'avance et écrits dans l'ordre ; jamais plus
    /// de `AHEAD` segments au-delà du dernier servi (plus loin, Jellyfin relancerait sa conversion).
    #[test]
    fn small_segments_are_asked_ahead_and_written_in_order() {
        let fake = serve(FakeFilm { segments: 16, pad: 2000, latency_ms: 100, flaky: false, hollow: false });
        let dir = temp_dir("avance");
        let began = Instant::now();
        let result = download(&dir, &format!("{}/Videos/film/master.m3u8?ApiKey=x", fake.base), &Arc::new(Job::default())).unwrap();
        let elapsed = began.elapsed();
        let (header, segments) = fmp4::tests::sample_film(16, 10, 2000);
        let whole = [header, segments.concat()].concat();
        let film = fs::read(dir.join("film.mp4")).unwrap();
        assert_eq!(&film[36..whole.len()], &whole[36..]);

        let order = fake.order.lock().unwrap().clone();
        let (mut served, mut furthest) = (-1i64, 0i64);
        for (what, n) in &order {
            if *what == "done" {
                served = served.max(*n);
            } else {
                furthest = furthest.max(n - served);
                assert!(n - served <= AHEAD as i64, "segment {n} demandé alors que le dernier servi est {served} : {order:?}");
            }
        }
        assert_eq!(order.iter().filter(|(what, _)| *what == "ask").count(), 16, "{order:?}");
        assert!(furthest >= 2, "aucun segment demandé d'avance : {order:?}");
        // Seize segments que le serveur fait attendre 100 ms chacun : 1,6 s l'un après l'autre.
        eprintln!(
            "16 segments à 100 ms : {} ms en tout, attente du serveur {} ms, réception {} ms",
            elapsed.as_millis(),
            result.wait_ms,
            result.transfer_ms
        );
        assert!(elapsed < Duration::from_millis(1200), "{} ms", elapsed.as_millis());
        assert!(result.wait_ms >= 1500, "{}", result.wait_ms);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_direct_film_resumes_where_it_stopped() {
        let fake = serve(FakeFilm { segments: 0, pad: 0, latency_ms: 0, flaky: false, hollow: false });
        let dir = temp_dir("direct");
        let job = Arc::new(Job::default());
        halt_when(&job, false, |j| j.loaded.load(Ordering::Relaxed) >= 100_000);
        let stopped = download(&dir, &format!("{}/Videos/direct/stream.mp4?static=true&ApiKey=un", fake.base), &job).unwrap_err();
        assert!(stopped.starts_with(SUSPENDED), "{stopped}");
        let state: Resume = read_json(&dir.join("film.mp4.part.json")).unwrap();
        let kept = state.offset as usize;
        assert!((100_000..fake.direct.len()).contains(&kept), "{kept}");
        assert_eq!((state.kind.as_str(), state.total_bytes as usize, state.validator.as_str()), ("direct", fake.direct.len(), "\"v1\""));
        assert_eq!(fs::read(dir.join("film.mp4.part")).unwrap(), &fake.direct[..kept]);

        // La suite seulement, demandée par une plage ; le fichier est celui du serveur, octet pour octet.
        fake.seen.lock().unwrap().clear();
        let result = download(&dir, &format!("{}/Videos/direct/stream.mp4?ApiKey=deux&static=true", fake.base), &Arc::new(Job::default())).unwrap();
        let asked = fake.seen.lock().unwrap().clone();
        assert_eq!(asked.len(), 1);
        assert!(asked[0].ends_with(&format!("[bytes={kept}-]")), "{asked:?}");
        assert_eq!((result.kind.as_str(), result.resumed_bytes as usize, result.fetched_bytes as usize), ("direct", kept, fake.direct.len() - kept));
        assert_eq!(fs::read(dir.join("film.mp4")).unwrap(), *fake.direct);
        let _ = fs::remove_dir_all(&dir);
    }

    /// Les boîtes de premier niveau d'un fichier MP4.
    fn top_kinds(path: &Path) -> Vec<String> {
        let data = fs::read(path).unwrap();
        fmp4::children(&data).unwrap().iter().map(|b| String::from_utf8_lossy(&b.kind).into_owned()).collect()
    }

    const ORIGINE: Option<Remux> = Some(Remux { video: 1, audio: 1 });

    #[test]
    fn an_original_file_becomes_a_regular_mp4_on_the_device() {
        let fake = serve(FakeFilm { segments: 0, pad: 0, latency_ms: 0, flaky: false, hollow: false });
        let dir = temp_dir("origine");
        let job = Arc::new(Job::default());
        let result = download_as(&dir, &format!("{}/Videos/origine/stream.mkv?static=true&ApiKey=x", fake.base), ORIGINE, &job).unwrap();
        assert_eq!((result.kind.as_str(), result.regular, result.original_bytes as usize), ("origine", true, fake.origine.len()));
        assert!(result.remux.starts_with("H.264 High 720×576") && result.remux.contains("AC-3 6 can. 48000 Hz fra"), "{}", result.remux);
        assert_eq!(result.duration_ms, 480);
        // Le film : un MP4 ordinaire, le moov en tête ; ni le MKV, ni la conversion, ni l'état ne restent.
        assert_eq!(top_kinds(&dir.join("film.mp4")), ["ftyp", "moov", "mdat"]);
        assert_eq!(result.size, fs::metadata(dir.join("film.mp4")).unwrap().len());
        assert!(!dir.join("film.mp4.part").exists() && !dir.join("film.mp4.conv").exists() && !dir.join("film.mp4.part.json").exists());
        assert_eq!((job.stage.load(Ordering::Relaxed), job.convert.load(Ordering::Relaxed)), (3, 1000));
        // Le film fini se retrouve sans la page, comme les autres.
        let pending = pending_in(&dir, &[]);
        assert_eq!(pending.len(), 1);
        assert_eq!(pending[0].result.as_ref().map(|r| r.kind.as_str()), Some("origine"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_original_file_stopped_while_downloading_resumes_with_a_range() {
        let fake = serve(FakeFilm { segments: 0, pad: 0, latency_ms: 0, flaky: false, hollow: false });
        let dir = temp_dir("origine-reprise");
        let address = format!("{}/Videos/origine/stream.mkv?static=true&ApiKey=un", fake.base);
        let job = Arc::new(Job::default());
        halt_when(&job, false, |j| j.loaded.load(Ordering::Relaxed) >= 100_000);
        let stopped = download_as(&dir, &address, ORIGINE, &job).unwrap_err();
        assert!(stopped.starts_with(SUSPENDED), "{stopped}");
        let state: Resume = read_json(&dir.join("film.mp4.part.json")).unwrap();
        assert_eq!((state.kind.as_str(), state.total_bytes as usize), ("origine", fake.origine.len()));
        assert!(state.permille() < 950, "{}", state.permille());
        // La suite seulement, par une plage ; puis la conversion.
        fake.seen.lock().unwrap().clear();
        let result = download_as(&dir, &address.replace("ApiKey=un", "ApiKey=deux"), ORIGINE, &Arc::new(Job::default())).unwrap();
        let asked = fake.seen.lock().unwrap().clone();
        assert_eq!(asked.len(), 1);
        assert!(asked[0].ends_with(&format!("[bytes={}-]", state.offset)), "{asked:?}");
        assert_eq!((result.kind.as_str(), result.resumed_bytes, result.original_bytes as usize), ("origine", state.offset, fake.origine.len()));
        assert_eq!(top_kinds(&dir.join("film.mp4")), ["ftyp", "moov", "mdat"]);
        fs::remove_file(dir.join("film.mp4")).unwrap();
        assert!(ack_in(&dir, "film"));

        // Un fichier d'origine interrompu, puis le même film demandé au serveur (HLS) : rien n'est mélangé.
        let job = Arc::new(Job::default());
        halt_when(&job, false, |j| j.loaded.load(Ordering::Relaxed) >= 100_000);
        assert!(download_as(&dir, &address, ORIGINE, &job).unwrap_err().starts_with(SUSPENDED));
        let fake_hls = serve(FakeFilm { segments: 3, pad: 100, latency_ms: 0, flaky: false, hollow: false });
        let result = download(&dir, &format!("{}/Videos/film/master.m3u8?ApiKey=x", fake_hls.base), &Arc::new(Job::default())).unwrap();
        assert_eq!((result.kind.as_str(), result.resumed_bytes), ("hls", 0));
        let _ = fs::remove_dir_all(&dir);
    }

    /// Fermée ou arrêtée pendant la conversion : le fichier d'origine est entier, seule la conversion est
    /// refaite, sans rien redemander au serveur.
    #[test]
    fn an_original_file_whole_on_the_device_is_only_converted_again() {
        let dir = temp_dir("origine-conversion");
        let mkv = sample_original(false);
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let nobody = format!("http://127.0.0.1:{port}/Videos/origine/stream.mkv?static=true&ApiKey=x");
        let state = Resume {
            v: 1,
            item_id: "film".into(),
            title: "Le film".into(),
            file: "film.mp4".into(),
            kind: "origine".into(),
            key: "x".into(),
            offset: mkv.len() as u64,
            total_bytes: mkv.len() as u64,
            ..Resume::default()
        };
        fs::write(dir.join("film.mp4.part"), &mkv).unwrap();
        write_json(&dir.join("film.mp4.part.json"), &state).unwrap();
        // Une conversion interrompue a laissé un bout de MP4.
        fs::write(dir.join("film.mp4.conv"), b"\0\0\0\x20ftypisom un bout").unwrap();
        // L'appareil reprend la main dès le début de la conversion : le MKV reste, avec son état.
        let job = Arc::new(Job::default());
        job.stop.store(true, Ordering::Relaxed);
        let stopped = download_as(&dir, &nobody, ORIGINE, &job).unwrap_err();
        assert!(stopped.starts_with(SUSPENDED) && stopped.contains("conversion"), "{stopped}");
        assert!(dir.join("film.mp4.part").exists() && !dir.join("film.mp4.conv").exists());
        let kept: Resume = read_json(&dir.join("film.mp4.part.json")).unwrap();
        assert_eq!((kept.stopped.as_str(), kept.is_whole(), kept.permille()), ("system", true, 950));
        let pending = pending_in(&dir, &[]);
        assert_eq!((pending.len(), pending[0].state.as_str(), pending[0].permille), (1, "partial", 950));
        // Relancé : la conversion seule (le serveur ne répond pas, il n'est pas demandé).
        let result = download_as(&dir, &nobody, ORIGINE, &Arc::new(Job::default())).unwrap();
        assert_eq!((result.kind.as_str(), result.fetched_bytes, result.resumed_bytes as usize), ("origine", 0, mkv.len()));
        assert_eq!(top_kinds(&dir.join("film.mp4")), ["ftyp", "moov", "mdat"]);
        assert!(!dir.join("film.mp4.part").exists() && !dir.join("film.mp4.part.json").exists());

        // L'appli fermée entre le MP4 nommé et le MKV effacé : le ménage efface le MKV, pas le film ni ses sous-titres.
        fs::write(dir.join("film.mp4.part"), &mkv).unwrap();
        write_json(&dir.join("film.mp4.part.json"), &state).unwrap();
        fs::write(dir.join("film.sub3.vtt"), b"WEBVTT").unwrap();
        purge(&dir, now_secs());
        assert!(!dir.join("film.mp4.part").exists() && !dir.join("film.mp4.part.json").exists());
        assert!(dir.join("film.mp4").exists() && dir.join("film.sub3.vtt").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_original_file_the_device_cannot_convert_is_refused_early() {
        let fake = serve(FakeFilm { segments: 0, pad: 0, latency_ms: 0, flaky: false, hollow: false });
        let dir = temp_dir("origine-refus");
        let job = Arc::new(Job::default());
        let refused = download_as(&dir, &format!("{}/Videos/dts/stream.mkv?static=true&ApiKey=x", fake.base), ORIGINE, &job).unwrap_err();
        assert!(refused.starts_with(NOT_CONVERTIBLE) && refused.contains("DTS"), "{refused}");
        // Arrêté dès son en-tête, pas à la fin ; rien n'est gardé.
        assert!((job.loaded.load(Ordering::Relaxed) as usize) < fake.dts.len() / 4, "{}", job.loaded.load(Ordering::Relaxed));
        assert!(!dir.join("film.mp4.part").exists() && !dir.join("film.mp4.part.json").exists() && !dir.join("film.mp4").exists());
        assert!(pending_in(&dir, &[]).is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_outage_keeps_what_is_whole_and_a_cancel_erases() {
        let fake = serve(FakeFilm { segments: 8, pad: 1000, latency_ms: 20, flaky: false, hollow: false });
        let dir = temp_dir("coupure");
        let address = format!("{}/Videos/film/master.m3u8?ApiKey=x", fake.base);

        // Le serveur ne répond plus à partir du segment 4 : cinq essais, puis l'erreur. Les quatre
        // premiers segments restent, avec de quoi reprendre.
        fake.broken_from.store(4, Ordering::Relaxed);
        let failed = download(&dir, &address, &Arc::new(Job::default())).unwrap_err();
        assert!(failed.contains("HTTP 500") && failed.contains("gardé"), "{failed}");
        let state: Resume = read_json(&dir.join("film.mp4.part.json")).unwrap();
        assert_eq!((state.segments, state.stopped.as_str()), (4, "error"));
        assert_eq!(fs::metadata(dir.join("film.mp4.part")).unwrap().len(), state.offset);
        // Le serveur ne répond pas du tout : ce qui est gardé n'est pas touché.
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let unreachable = download(&dir, &format!("http://127.0.0.1:{port}/Videos/film/master.m3u8?ApiKey=x"), &Arc::new(Job::default())).unwrap_err();
        assert!(unreachable.contains("gardé"), "{unreachable}");
        assert_eq!(read_json::<Resume>(&dir.join("film.mp4.part.json")).map(|s| s.segments), Some(4));
        // Il revient : la suite seulement.
        fake.broken_from.store(u64::MAX, Ordering::Relaxed);
        let result = download(&dir, &address, &Arc::new(Job::default())).unwrap();
        assert_eq!((result.resumed_segments, result.segments, result.regular), (4, 8, true));
        fs::remove_file(dir.join("film.mp4")).unwrap();
        assert!(ack_in(&dir, "film"));

        // Annulé en route : rien ne reste.
        let job = Arc::new(Job::default());
        halt_when(&job, true, |j| j.segments.load(Ordering::Relaxed) >= 2);
        assert_eq!(download(&dir, &address, &job).unwrap_err(), CANCELLED);
        assert!(!dir.join("film.mp4.part").exists() && !dir.join("film.mp4.part.json").exists());
        assert!(pending_in(&dir, &[]).is_empty());

        // Interrompu, puis abandonné depuis la page (« Annuler » sans téléchargement en cours).
        let job = Arc::new(Job::default());
        halt_when(&job, false, |j| j.segments.load(Ordering::Relaxed) >= 2);
        assert!(download(&dir, &address, &job).unwrap_err().starts_with(SUSPENDED));
        assert!(discard_partial(&dir, "film"));
        assert!(!dir.join("film.mp4.part").exists() && !dir.join("film.mp4.part.json").exists());
        assert!(!discard_partial(&dir, "film"));
        let _ = fs::remove_dir_all(&dir);
    }

    /// Tout était reçu, l'appli a été fermée pendant la finition : le film se finit sans le serveur.
    #[test]
    fn a_film_closed_during_its_finish_is_finished_without_the_server() {
        let dir = temp_dir("finition");
        let (header, segments) = fmp4::tests::sample_film(4, 10, 500);
        let whole = [header, segments.concat()].concat();
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let nobody = format!("http://127.0.0.1:{port}/Videos/film/master.m3u8?ApiKey=x");
        for finished in [false, true] {
            let part = dir.join("film.mp4.part");
            fs::write(&part, &whole).unwrap();
            let state = Resume {
                v: 1,
                item_id: "film".into(),
                title: "Le film".into(),
                file: "film.mp4".into(),
                kind: "hls".into(),
                key: "x".into(),
                offset: whole.len() as u64,
                segments: 4,
                segment_count: 4,
                done_ms: 320,
                total_ms: 320,
                ..Resume::default()
            };
            write_json(&dir.join("film.mp4.part.json"), &state).unwrap();
            if finished {
                // La finition était faite, il ne manquait que le nom du fichier.
                fmp4::defragment(&part).unwrap();
            } else {
                // La finition commençait : un bout de moov à la fin.
                fs::OpenOptions::new().append(true).open(&part).unwrap().write_all(b"\0\0\x10\0moovun bout").unwrap();
            }
            let result = download(&dir, &nobody, &Arc::new(Job::default())).unwrap();
            assert_eq!((result.segments, result.regular, result.note.as_str(), result.resumed_segments), (4, true, "", 4));
            let film = fs::read(dir.join("film.mp4")).unwrap();
            assert!(fmp4::is_whole_regular(&dir.join("film.mp4")));
            assert_eq!(&film[36..whole.len()], &whole[36..]);
            assert!(!part.exists() && !dir.join("film.mp4.part.json").exists());
            fs::remove_file(dir.join("film.mp4")).unwrap();
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn what_cannot_resume_is_cleaned() {
        let dir = temp_dir("menage");
        let now = now_secs();
        // Un .part sans état (une version d'avant), un état sans fichier, une écriture inachevée.
        fs::write(dir.join("vieux.mp4.part"), b"x").unwrap();
        fs::write(dir.join("seul.mp4.part.json"), b"{}").unwrap();
        fs::write(dir.join("autre.mp4.part.json.tmp"), b"{").unwrap();
        // Un téléchargement interrompu qui peut reprendre, ses sous-titres, et un film fini.
        fs::write(dir.join("film.mp4.part"), b"0123456789").unwrap();
        let state = Resume { item_id: "film".into(), kind: "hls".into(), offset: 10, segments: 2, segment_count: 9, saved_at: now, ..Resume::default() };
        write_json(&dir.join("film.mp4.part.json"), &state).unwrap();
        fs::write(dir.join("film.sub3.vtt"), b"WEBVTT").unwrap();
        fs::write(dir.join("fini.mp4"), b"un film").unwrap();
        purge(&dir, now);
        let there = |name: &str| dir.join(name).exists();
        assert!(!there("vieux.mp4.part") && !there("seul.mp4.part.json") && !there("autre.mp4.part.json.tmp"));
        assert!(there("film.mp4.part") && there("film.mp4.part.json") && there("film.sub3.vtt") && there("fini.mp4"));
        // Une semaine plus tard, personne ne l'a repris.
        purge(&dir, now + KEEP_PARTIAL_SECS + 1);
        assert!(!there("film.mp4.part") && !there("film.mp4.part.json") && !there("film.sub3.vtt") && there("fini.mp4"));

        // Ce qui identifie une conversion : ni le serveur, ni le jeton, ni l'identifiant de lecture.
        let key = |address: &str| url_key(&reqwest::Url::parse(address).unwrap());
        let home = key("http://nas:8096/Videos/a/master.m3u8?ApiKey=SECRET&AudioStreamIndex=1&PlaySessionId=x&MediaSourceId=a");
        assert_eq!(home, key("https://film.example/Videos/a/master.m3u8?PlaySessionId=y&api_key=AUTRE&MediaSourceId=a&AudioStreamIndex=1"));
        assert_ne!(home, key("http://nas:8096/Videos/a/master.m3u8?ApiKey=SECRET&AudioStreamIndex=2&PlaySessionId=x&MediaSourceId=a"));
        assert_ne!(home, key("http://nas:8096/Videos/b/master.m3u8?ApiKey=SECRET&AudioStreamIndex=1&PlaySessionId=x&MediaSourceId=a"));
        assert!(!home.contains("SECRET"));
        // L'avance selon la durée des segments : jamais au-delà de ce que Jellyfin sert sans relancer.
        let list = |ms: u64| MediaPlaylist { map: None, segments: vec![("a".into(), 2000), ("b".into(), ms)], ended: true };
        assert_eq!([3_000, 6_006, 10_000, 12_000, 12_001, 24_000, 30_000].map(|ms| ahead_allowed(&list(ms))), [3, 3, 2, 2, 1, 1, 0]);
        assert_eq!(content_range("bytes 100-199/200"), Some((100, 200)));
        assert_eq!(content_range("bytes */200"), None);
        let _ = fs::remove_dir_all(&dir);
    }

    /// Le jeton du compte est dans chaque adresse : il ne doit sortir ni dans un message d'erreur
    /// (reqwest ajoute « for url (…) » aux siens) ni dans une ligne de journal.
    #[test]
    fn no_error_carries_the_token() {
        assert_eq!(scrub("GET http://nas/Videos/a/stream.mp4?static=true&ApiKey=SECRET123&x=1 refusé"), "GET http://nas/Videos/a/stream.mp4?static=true&ApiKey=…&x=1 refusé");
        assert_eq!(scrub("for url (https://nas/x?api_key=SECRET123)"), "for url (https://nas/x?api_key=…)");
        assert_eq!(scrub("rien à cacher"), "rien à cacher");
        // Un port où personne n'écoute : l'erreur de reqwest porte l'adresse, la nôtre non.
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let address = format!("http://127.0.0.1:{port}/Videos/film/master.m3u8?ApiKey=SECRET123&PlaySessionId=dl");
        let raw = tauri::async_runtime::block_on(async {
            let client = http_client().unwrap();
            client.get(&address).send().await.err().map(|e| e.to_string()).unwrap_or_default()
        });
        assert!(raw.contains("SECRET123"), "reqwest ne donne plus l'adresse dans ses erreurs : {raw}");
        // Le téléchargement entier, comme la commande le fait : son message d'erreur.
        let dir = temp_dir("jeton");
        let ours = download(&dir, &address, &Arc::new(Job::default())).unwrap_err();
        assert!(!ours.contains("SECRET123") && !ours.contains("master.m3u8"), "{ours}");
        assert!(ours.starts_with("Échec du téléchargement hors-ligne"), "{ours}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn refused_addresses_and_files_are_not_fetched() {
        let dir = temp_dir("garde");
        let error = download(&dir, "http://169.254.169.254/Videos/a/stream.mp4?static=true", &Arc::new(Job::default())).unwrap_err();
        assert!(error.contains("adresse refusée"), "{error}");
        // Un fichier joint : ni une adresse refusée, ni un nom qui n'est pas un sous-titre ou une image.
        let client = http_client().unwrap();
        for (name, url, why) in [("sub1.vtt", "http://169.254.169.254/a.vtt", "adresse refusée"), ("x.exe", "http://127.0.0.1:9/a", "type de fichier refusé")] {
            let sidecar = Sidecar { name: name.into(), url: url.into() };
            let out = tauri::async_runtime::block_on(fetch_sidecar(&client, &dir, "film", &sidecar, &Job::default()));
            assert!(out.error.contains(why), "{name}: {}", out.error);
            assert!(!Path::new(&out.path).exists());
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn ranges_and_addresses() {
        assert_eq!(parse_range("bytes=0-1", 100), Some((0, 1)));
        assert_eq!(parse_range("bytes=10-", 100), Some((10, 99)));
        assert_eq!(parse_range("bytes=-10", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=50-500", 100), Some((50, 99)));
        assert_eq!(parse_range("bytes=9-3", 100), None);
        assert_eq!(parse_range("octets=1-2", 100), None);
        assert_eq!(percent_decode("%2Fvar%2Fmobile%2FFilm%20%C3%A9t%C3%A9.mp4"), "/var/mobile/Film été.mp4");
        assert_eq!(percent_decode("100%"), "100%");
    }

    #[test]
    fn films_are_served_to_the_app_only() {
        // La balise <video> : pas d'origine, servie sans en-tête CORS.
        assert_eq!(film_origin(None, false), Ok(None));
        for own in ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"] {
            assert_eq!(film_origin(Some(own), false), Ok(Some(own)));
        }
        // Une page d'ailleurs dans un cadre de la vue web.
        assert_eq!(film_origin(Some("https://www.youtube-nocookie.com"), false), Err(()));
        assert_eq!(film_origin(Some("https://www.youtube-nocookie.com"), true), Err(()));
        assert_eq!(film_origin(Some("null"), true), Err(()));
        // Le serveur de développement : en développement seulement.
        assert_eq!(film_origin(Some("http://localhost:1422"), true), Ok(Some("http://localhost:1422")));
        assert_eq!(film_origin(Some("http://192.168.5.10:1420"), true), Ok(Some("http://192.168.5.10:1420")));
        assert_eq!(film_origin(Some("http://localhost:1422"), false), Err(()));
        assert_eq!(film_origin(Some("http://localhost:8096"), true), Err(()));
    }
}
