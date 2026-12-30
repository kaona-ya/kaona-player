//! Walks music folders, reads tags with lofty and writes each cover once to
//! the app cache. Runs on a blocking thread; progress goes to the webview as
//! `scan:progress` events.

use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::fs::Metadata;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};

use lofty::config::ParseOptions;
use lofty::file::{FileType, TaggedFile};
use lofty::mp4::{Mp4Codec, Mp4File};
use lofty::picture::PictureType;
use lofty::prelude::*;
use lofty::probe::Probe;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use walkdir::WalkDir;

const AUDIO_EXT: &[&str] = &[
    "mp3", "flac", "wav", "m4a", "aac", "ogg", "opus", "aiff", "aif", "alac", "wma", "ape",
];

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ScannedTrack {
    pub path: String,
    pub folder: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub track_no: Option<u32>,
    pub disc_no: Option<u32>,
    pub year: Option<u32>,
    pub genre: Option<String>,
    /// Lyrics embedded in the file (USLT, LYRICS, ©lyr), plain or LRC.
    pub lyrics: Option<String>,
    /// REPLAYGAIN_TRACK_GAIN as written in the tags ("-7.12 dB"), parsed by
    /// the frontend.
    pub replay_gain: Option<String>,
    pub duration_ms: u64,
    pub artwork_path: Option<String>,
    pub file_size: u64,
    pub modified_ms: u64,
    /// What the file holds, for the quality badge: "FLAC", "MP3", "AAC",
    /// "ALAC"… (the container's codec for an MP4), the bit rate in kbit/s,
    /// the sample rate in Hz, the bit depth and the number of channels.
    pub codec: Option<String>,
    pub bit_rate: Option<u32>,
    pub sample_rate: Option<u32>,
    pub bit_depth: Option<u32>,
    pub channels: Option<u32>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub folder: String,
    pub scanned: usize,
    pub total: usize,
}

/// A file the library already knows, with the size and date it had then.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownFile {
    pub path: String,
    pub modified_ms: u64,
    pub file_size: u64,
    /// The codec the library already has for it: a file scanned before the
    /// quality fields existed (none) is read again even if unchanged.
    #[serde(default)]
    pub codec: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub tracks: Vec<ScannedTrack>,
    /// Known files whose size and date did not move: not read again.
    pub unchanged: Vec<String>,
    pub errors: Vec<String>,
    /// Audio files of an iCloud Drive folder that are not on the device yet:
    /// counted, not read (reading one would download it).
    pub not_downloaded: usize,
    /// Folders that could not be listed (one iOS no longer gives, a disk unplugged,
    /// an access refused), given ones and those inside them: the library keeps
    /// their songs (library.js).
    pub unreadable: Vec<String>,
    /// Audio files that are there but could not be read this time: a song the
    /// library already has keeps what it knew of it.
    pub kept: Vec<String>,
}

/// Scans the folders. With `known`, files whose size and date are unchanged
/// are reported in `unchanged` instead of being read again; without it, the
/// scan is complete.
#[tauri::command]
pub async fn scan_folders(
    app: AppHandle,
    folders: Vec<String>,
    known: Option<Vec<KnownFile>>,
) -> Result<ScanResult, String> {
    let covers = covers_dir_path(&app)?;
    std::fs::create_dir_all(&covers).map_err(|e| e.to_string())?;
    // Their songs and covers, readable by the page (media_scope.rs).
    crate::media_scope::allow_dirs(&app, &folders);
    let known: HashMap<String, (u64, u64)> = known
        .unwrap_or_default()
        .into_iter()
        .filter(|k| k.codec.as_deref().map(|c| !c.is_empty()).unwrap_or(false))
        .map(|k| (k.path, (k.modified_ms, k.file_size)))
        .collect();
    tauri::async_runtime::spawn_blocking(move || scan_blocking(&app, folders, covers, &known))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn covers_dir(app: AppHandle) -> Result<String, String> {
    Ok(covers_dir_path(&app)?.to_string_lossy().into_owned())
}

fn covers_dir_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("covers"))
}

/// What a folder holds: its audio files, those iCloud has not brought yet, and
/// the folders in it that would not open.
#[derive(Default)]
struct Listing {
    files: Vec<PathBuf>,
    not_downloaded: usize,
    unreadable: Vec<String>,
}

fn list_folder(folder: &str) -> Listing {
    if std::fs::read_dir(folder).is_err() {
        return Listing { unreadable: vec![folder.to_string()], ..Listing::default() };
    }
    let entries = WalkDir::new(folder)
        .follow_links(true)
        .into_iter()
        // Hidden folders (.thumbnails, .Trash…), and on a phone's storage
        // its Android/ (other apps' data: unreadable, and huge).
        .filter_entry(|e| {
            let name = e.file_name().to_string_lossy();
            !(e.depth() > 0 && e.file_type().is_dir() && (name.starts_with('.') || (e.depth() == 1 && name == "Android")))
        });
    list_entries(folder, entries)
}

fn list_entries(folder: &str, entries: impl Iterator<Item = walkdir::Result<walkdir::DirEntry>>) -> Listing {
    let mut found = Listing::default();
    for entry in entries {
        match entry {
            Ok(e) if e.file_type().is_file() => {
                let path = e.into_path();
                if is_audio(&path) {
                    found.files.push(path);
                } else if cloud_stub(&path) {
                    found.not_downloaded += 1;
                }
            }
            Ok(_) => {}
            // Gone, or a link that leads nowhere: nothing to keep. Anything else is there and unread.
            Err(e) => {
                let gone = e.io_error().map_or(true, |io| io.kind() == std::io::ErrorKind::NotFound);
                if let (false, Some(path)) = (gone, e.path()) {
                    found.unreadable.push(path.to_string_lossy().into_owned());
                }
            }
        }
    }
    // A disk that left on the way: the end of the list is not known.
    if std::fs::read_dir(folder).is_err() {
        found.unreadable.push(folder.to_string());
    }
    found
}

/// A file that could not be read, told apart from one that is gone.
fn still_there(path: &Path) -> bool {
    !matches!(std::fs::symlink_metadata(path), Err(e) if e.kind() == std::io::ErrorKind::NotFound)
        // A whole disk that left during the scan: its files are not deleted.
        || path.parent().is_some_and(|dir| std::fs::read_dir(dir).is_err())
}

fn scan_blocking(
    app: &AppHandle,
    folders: Vec<String>,
    covers: PathBuf,
    known: &HashMap<String, (u64, u64)>,
) -> ScanResult {
    let mut tracks = Vec::new();
    let mut unchanged = Vec::new();
    let mut errors = Vec::new();
    let mut not_downloaded = 0usize;
    let mut unreadable = Vec::new();
    let mut kept = Vec::new();
    let mut guard = app.path().app_data_dir().ok().and_then(|d| CrashGuard::open(&d));
    for folder in folders {
        let listing = list_folder(&folder);
        unreadable.extend(listing.unreadable);
        not_downloaded += listing.not_downloaded;
        let files = listing.files;
        let total = files.len();
        let _ = app.emit(
            "scan:progress",
            ScanProgress {
                folder: folder.clone(),
                scanned: 0,
                total,
            },
        );
        for (i, path) in files.iter().enumerate() {
            let key = path.to_string_lossy().into_owned();
            match std::fs::metadata(path) {
                Ok(meta) => {
                    let modified_ms = modified_ms(&meta);
                    if known.get(&key) == Some(&(modified_ms, meta.len())) {
                        unchanged.push(key);
                    } else if cloud_only(&meta) {
                        // In iCloud, not on the device: a song the library has stays as
                        // it is (played, iOS fetches it); a new one waits for its file.
                        if known.contains_key(&key) {
                            unchanged.push(key);
                        } else {
                            not_downloaded += 1;
                        }
                    } else if guard.as_ref().is_some_and(|g| g.quarantined(&key, modified_ms, meta.len())) {
                        errors.push(format!("{}: ignoré, sa lecture a fermé Kaolu Player (fichier abîmé ?)", path.display()));
                        // A song the library has keeps what it knew of it.
                        if known.contains_key(&key) {
                            unchanged.push(key);
                        }
                    } else {
                        if let Some(g) = guard.as_mut() {
                            g.reading(&key, modified_ms, meta.len());
                        }
                        let read = read_track(path, &folder, &covers, &meta, modified_ms);
                        if let Some(g) = guard.as_mut() {
                            g.read_done();
                        }
                        match read {
                            Ok(t) => tracks.push(t),
                            Err(e) => {
                                errors.push(format!("{}: {}", path.display(), e));
                                if still_there(path) {
                                    kept.push(key);
                                }
                            }
                        }
                    }
                }
                Err(e) => {
                    errors.push(format!("{}: {}", path.display(), e));
                    if still_there(path) {
                        kept.push(key);
                    }
                }
            }
            if (i + 1) % 25 == 0 || i + 1 == total {
                let _ = app.emit(
                    "scan:progress",
                    ScanProgress {
                        folder: folder.clone(),
                        scanned: i + 1,
                        total,
                    },
                );
            }
        }
    }
    if let Some(g) = guard {
        g.done();
    }
    ScanResult {
        tracks,
        unchanged,
        errors,
        not_downloaded,
        unreadable,
        kept,
    }
}

/// « .Song.mp3.icloud »: what iCloud Drive leaves in place of an audio file
/// that is not on the device.
fn cloud_stub(p: &Path) -> bool {
    p.file_name()
        .and_then(|n| n.to_str())
        .and_then(|n| n.strip_prefix('.'))
        .and_then(|n| n.strip_suffix(".icloud"))
        .map(|inner| is_audio(Path::new(inner)))
        .unwrap_or(false)
}

/// The iPhone: a file iCloud keeps the name and size of, without its content
/// (no block on the device). Reading it would make iOS download it.
#[cfg(target_os = "ios")]
fn cloud_only(meta: &Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    meta.len() > 0 && meta.blocks() == 0
}

#[cfg(not(target_os = "ios"))]
fn cloud_only(_meta: &Metadata) -> bool {
    false
}

/// One file's tags and cover, as the scan reads them: a file opened from the
/// Files app on the iPhone, played outside the library (src/app/opened-files.js).
#[tauri::command]
pub async fn read_audio_file(app: AppHandle, path: String) -> Result<ScannedTrack, String> {
    let covers = covers_dir_path(&app)?;
    std::fs::create_dir_all(&covers).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let file = PathBuf::from(&path);
        if !is_audio(&file) {
            return Err("pas un fichier audio".to_string());
        }
        let meta = std::fs::metadata(&file).map_err(|e| e.to_string())?;
        let folder = file
            .parent()
            .map(|d| d.to_string_lossy().into_owned())
            .unwrap_or_default();
        read_track(&file, &folder, &covers, &meta, modified_ms(&meta))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// « Ajouter à ma musique » (the iPhone): the opened file copied into the
/// app's own folder (Files › Sur mon iPhone › Kaolu Player), where the scan
/// finds it. Gives the copy's path; a file of that name and size already
/// there is the copy.
#[tauri::command]
pub async fn import_audio_file(app: AppHandle, path: String) -> Result<String, String> {
    if !cfg!(target_os = "ios") {
        return Err("iPhone seulement".into());
    }
    let src = PathBuf::from(&path);
    if !is_audio(&src) {
        return Err("pas un fichier audio".into());
    }
    let dir = app.path().document_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || import_into(&src, &dir))
        .await
        .map_err(|e| e.to_string())?
}

fn import_into(src: &Path, dir: &Path) -> Result<String, String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let size = std::fs::metadata(src).map_err(|e| e.to_string())?.len();
    let stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or("Sans titre");
    let ext = src.extension().and_then(|s| s.to_str()).unwrap_or("mp3");
    let mut dest = dir.join(format!("{}.{}", stem, ext));
    let mut n = 2;
    while let Ok(there) = std::fs::metadata(&dest) {
        if there.len() == size {
            return Ok(dest.to_string_lossy().into_owned());
        }
        dest = dir.join(format!("{} ({}).{}", stem, n, ext));
        n += 1;
    }
    std::fs::copy(src, &dest).map_err(|e| e.to_string())?;
    Ok(dest.to_string_lossy().into_owned())
}

fn modified_ms(meta: &Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub(crate) fn is_audio(p: &Path) -> bool {
    p.extension()
        .and_then(|e| e.to_str())
        .map(|e| AUDIO_EXT.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn non_empty(s: &str) -> bool {
    !s.trim().is_empty()
}

/// A file that makes the tag reader panic closes the whole app in release
/// (`panic = "abort"`, Cargo.toml), and since it never reaches the library,
/// every scan or watched change would read it, and close the app, again.
///
/// - While a file is read, a panic hook knows it: a panic puts it at once in
///   `scan-quarantaine.txt` (the hook runs before the abort).
/// - A crash without a panic (the stack, the system) is told by a sentinel of
///   this scan (`scan-en-cours-<pid>-<n>.txt`, in the app's data folder),
///   which names the file being read and is blanked as soon as the read
///   returns. A sentinel left by a dead process may also be a quit or a kill
///   in the middle of a healthy file: its file only becomes a suspect
///   (`scan-suspects.txt`), and goes to quarantine the second time.
///
/// A file in quarantine is skipped, with an error line, as long as its date
/// and size do not change.
struct CrashGuard {
    dir: PathBuf,
    sentinel: PathBuf,
    quarantine: std::collections::HashSet<String>,
}

const QUARANTINE: &str = "scan-quarantaine.txt";
const SUSPECTS: &str = "scan-suspects.txt";
const LIST_KEEP: usize = 200;

thread_local! {
    // The file this thread is reading, and where the quarantine is: for the panic hook.
    static READING: std::cell::RefCell<Option<(PathBuf, String)>> = const { std::cell::RefCell::new(None) };
}

fn read_list(file: &Path) -> Vec<String> {
    std::fs::read_to_string(file)
        .unwrap_or_default()
        .lines()
        .filter(|l| !l.is_empty())
        .map(str::to_owned)
        .collect()
}

fn write_list(file: &Path, mut lines: Vec<String>) {
    if lines.len() > LIST_KEEP {
        lines.drain(..lines.len() - LIST_KEEP);
    }
    let _ = std::fs::write(file, lines.join("\n") + "\n");
}

fn panic_hook() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        let previous = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            let _ = READING.try_with(|r| {
                if let Some((dir, entry)) = r.try_borrow_mut().ok().and_then(|mut r| r.take()) {
                    let file = dir.join(QUARANTINE);
                    let mut lines = read_list(&file);
                    if !lines.contains(&entry) {
                        lines.push(entry);
                        write_list(&file, lines);
                    }
                }
            });
            previous(info);
        }));
    });
}

impl CrashGuard {
    fn entry(path: &str, modified_ms: u64, size: u64) -> String {
        format!("{modified_ms}\t{size}\t{}", path.replace(['\n', '\r'], " "))
    }

    fn open(dir: &Path) -> Option<CrashGuard> {
        use std::sync::atomic::{AtomicU64, Ordering};
        static NEXT: AtomicU64 = AtomicU64::new(0);
        std::fs::create_dir_all(dir).ok()?;
        panic_hook();
        let mine = format!("scan-en-cours-{}-", std::process::id());
        let (qfile, sfile) = (dir.join(QUARANTINE), dir.join(SUSPECTS));
        let mut quarantine = read_list(&qfile);
        let mut suspects = read_list(&sfile);
        let (mut q_changed, mut s_changed) = (false, false);
        for e in std::fs::read_dir(dir).ok()?.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if !name.starts_with("scan-en-cours-") || !name.ends_with(".txt") || name.starts_with(&mine) {
                continue;
            }
            let line = std::fs::read_to_string(e.path()).unwrap_or_default().trim().to_owned();
            let _ = std::fs::remove_file(e.path());
            if line.is_empty() || quarantine.contains(&line) {
                continue;
            }
            if let Some(i) = suspects.iter().position(|s| *s == line) {
                eprintln!("[scan] mis de côté (a fermé Kaolu Player deux fois) : {line}");
                suspects.remove(i);
                quarantine.push(line);
                q_changed = true;
            } else {
                suspects.push(line);
            }
            s_changed = true;
        }
        if q_changed {
            write_list(&qfile, quarantine.clone());
        }
        if s_changed {
            write_list(&sfile, suspects);
        }
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        Some(CrashGuard {
            dir: dir.to_path_buf(),
            sentinel: dir.join(format!("{mine}{n}.txt")),
            quarantine: quarantine.into_iter().collect(),
        })
    }

    fn quarantined(&self, path: &str, modified_ms: u64, size: u64) -> bool {
        self.quarantine.contains(&Self::entry(path, modified_ms, size))
    }

    /// Before the read of a file.
    fn reading(&mut self, path: &str, modified_ms: u64, size: u64) {
        let entry = Self::entry(path, modified_ms, size);
        let _ = std::fs::write(&self.sentinel, &entry);
        let dir = self.dir.clone();
        let _ = READING.try_with(|r| *r.borrow_mut() = Some((dir, entry)));
    }

    /// The read returned (a track or an error): nothing to suspect.
    fn read_done(&mut self) {
        let _ = READING.try_with(|r| r.borrow_mut().take());
        let _ = std::fs::write(&self.sentinel, "");
    }

    fn done(self) {
        let _ = READING.try_with(|r| r.borrow_mut().take());
        let _ = std::fs::remove_file(&self.sentinel);
    }
}

// Tags are the file's: a title of megabytes would reach the database and the
// page. Cut on a character boundary (String::truncate panics mid-character,
// and a panic closes the app).
const MAX_TAG_CHARS: usize = 1000;
const MAX_LYRICS_BYTES: usize = 200 * 1024;

fn cap_chars(mut s: String, max: usize) -> String {
    if let Some((i, _)) = s.char_indices().nth(max) {
        s.truncate(i);
    }
    s
}

fn cap_bytes(mut s: String, max: usize) -> String {
    if s.len() > max {
        let mut i = max;
        while !s.is_char_boundary(i) {
            i -= 1;
        }
        s.truncate(i);
    }
    s
}

fn read_track(
    path: &Path,
    folder: &str,
    covers: &Path,
    meta: &Metadata,
    modified_ms: u64,
) -> Result<ScannedTrack, String> {
    let (tagged, codec) = read_tagged(path)?;
    let props = tagged.properties();
    let bit_rate = props.audio_bitrate().filter(|&b| b > 0);
    let sample_rate = props.sample_rate().filter(|&r| r > 0);
    let bit_depth = props.bit_depth().map(u32::from).filter(|&d| d > 0);
    let channels = props.channels().map(u32::from).filter(|&c| c > 0);
    let mut duration_ms = props.duration().as_millis() as u64;
    // An MP3 without a VBR header: lofty guesses from the first frame
    // (mp3_length.rs counts the frames instead, kept when it differs by 5 %).
    if path.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("mp3")).unwrap_or(false) {
        if let Some(ms) = crate::mp3_length::counted_ms(path) {
            if ms.abs_diff(duration_ms) * 20 > duration_ms.max(1) {
                duration_ms = ms;
            }
        }
    }
    let file_stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Sans titre")
        .to_string();

    let tag = tagged.primary_tag().or_else(|| tagged.first_tag());
    let track = match tag {
        Some(tag) => {
            let title = tag
                .title()
                .map(|s| cap_chars(s.to_string(), MAX_TAG_CHARS))
                .filter(|s| non_empty(s))
                .unwrap_or(file_stem);
            let artist = tag
                .artist()
                .map(|s| cap_chars(s.to_string(), MAX_TAG_CHARS))
                .filter(|s| non_empty(s))
                .unwrap_or_else(|| "Artiste inconnu".to_string());
            let album = tag.album().map(|s| cap_chars(s.to_string(), MAX_TAG_CHARS)).filter(|s| non_empty(s));
            let album_artist = tag
                .get_string(&ItemKey::AlbumArtist)
                .map(|s| cap_chars(s.to_string(), MAX_TAG_CHARS))
                .filter(|s| non_empty(s));
            let genre = tag.genre().map(|s| cap_chars(s.to_string(), MAX_TAG_CHARS)).filter(|s| non_empty(s));
            let replay_gain = tag
                .get_string(&ItemKey::ReplayGainTrackGain)
                .map(|s| cap_chars(s.to_string(), 64))
                .filter(|s| non_empty(s));
            let lyrics = tag
                .get_string(&ItemKey::Lyrics)
                .map(|s| cap_bytes(s.to_string(), MAX_LYRICS_BYTES))
                .filter(|s| non_empty(s));
            let cover_key_artist = album_artist.clone().unwrap_or_else(|| artist.clone());
            let artwork_path = tag
                .pictures()
                .iter()
                .find(|p| p.pic_type() == PictureType::CoverFront)
                .or_else(|| tag.pictures().first())
                .and_then(|pic| {
                    let mime = pic.mime_type().map(|m| m.as_str()).unwrap_or("image/jpeg");
                    save_cover(
                        pic.data(),
                        mime,
                        &cover_key_artist,
                        album.as_deref(),
                        path,
                        covers,
                    )
                });
            ScannedTrack {
                path: path.to_string_lossy().into_owned(),
                folder: folder.to_string(),
                title,
                artist,
                album,
                album_artist,
                track_no: tag.track(),
                disc_no: tag.disk(),
                year: tag.year(),
                genre,
                lyrics,
                replay_gain,
                duration_ms,
                artwork_path,
                file_size: meta.len(),
                modified_ms,
                codec: codec.clone(),
                bit_rate,
                sample_rate,
                bit_depth,
                channels,
            }
        }
        None => ScannedTrack {
            path: path.to_string_lossy().into_owned(),
            folder: folder.to_string(),
            title: file_stem,
            artist: "Artiste inconnu".to_string(),
            album: None,
            album_artist: None,
            track_no: None,
            disc_no: None,
            year: None,
            genre: None,
            lyrics: None,
            replay_gain: None,
            duration_ms,
            artwork_path: None,
            file_size: meta.len(),
            modified_ms,
            codec,
            bit_rate,
            sample_rate,
            bit_depth,
            channels,
        },
    };
    Ok(track)
}

/// The file's tags and properties, and the name of its codec. An MP4 is read
/// as such: its container says AAC or ALAC, which the generic reading does not.
fn read_tagged(path: &Path) -> Result<(TaggedFile, Option<String>), String> {
    let probe = Probe::open(path)
        .map_err(|e| e.to_string())?
        .guess_file_type()
        .map_err(|e| e.to_string())?;
    let file_type = probe.file_type();
    if file_type == Some(FileType::Mp4) {
        let mut reader = probe.into_inner();
        let mp4 = Mp4File::read_from(&mut reader, ParseOptions::new()).map_err(|e| e.to_string())?;
        let codec = match mp4.properties().codec() {
            Mp4Codec::AAC => "AAC",
            Mp4Codec::ALAC => "ALAC",
            Mp4Codec::MP3 => "MP3",
            Mp4Codec::FLAC => "FLAC",
            _ => "M4A",
        };
        return Ok((TaggedFile::from(mp4), Some(codec.to_string())));
    }
    let tagged = probe.read().map_err(|e| e.to_string())?;
    Ok((tagged, codec_name(file_type, path)))
}

/// The codec's name in capitals, from lofty's file type, else from the extension.
fn codec_name(file_type: Option<FileType>, path: &Path) -> Option<String> {
    let name = match file_type {
        Some(FileType::Aac) => "AAC",
        Some(FileType::Aiff) => "AIFF",
        Some(FileType::Ape) => "APE",
        Some(FileType::Flac) => "FLAC",
        Some(FileType::Mpeg) => "MP3",
        Some(FileType::Mp4) => "M4A",
        Some(FileType::Mpc) => "MPC",
        Some(FileType::Opus) => "OPUS",
        Some(FileType::Vorbis) => "OGG",
        Some(FileType::Speex) => "SPEEX",
        Some(FileType::Wav) => "WAV",
        Some(FileType::WavPack) => "WV",
        Some(FileType::Custom(s)) => return Some(s.to_uppercase()),
        _ => {
            return path
                .extension()
                .and_then(|e| e.to_str())
                .filter(|e| !e.is_empty())
                .map(|e| e.to_uppercase())
        }
    };
    Some(name.to_string())
}

/// One file per album (artist + album), named by hash, so a 12-track album
/// stores its cover once. Tracks without an album hash on their path.
fn save_cover(
    data: &[u8],
    mime: &str,
    artist: &str,
    album: Option<&str>,
    path: &Path,
    covers: &Path,
) -> Option<String> {
    if data.is_empty() {
        return None;
    }
    let mut h = DefaultHasher::new();
    match album {
        Some(album) => {
            artist.to_lowercase().hash(&mut h);
            album.to_lowercase().hash(&mut h);
        }
        None => path.hash(&mut h),
    }
    let ext = match mime {
        "image/png" => "png",
        "image/webp" => "webp",
        "image/gif" => "gif",
        _ => "jpg",
    };
    let file = covers.join(format!("{:016x}.{}", h.finish(), ext));
    if !file.exists() {
        std::fs::write(&file, data).ok()?;
    }
    Some(file.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    // A PCM WAV: `seconds` of silence at `rate` Hz, `bits` per sample, `channels`.
    fn wav_bytes(rate: u32, bits: u16, channels: u16, seconds: u32) -> Vec<u8> {
        let block = channels * bits / 8;
        let data_len = rate * seconds * u32::from(block);
        let mut v = Vec::with_capacity(44 + data_len as usize);
        v.extend_from_slice(b"RIFF");
        v.extend_from_slice(&(36 + data_len).to_le_bytes());
        v.extend_from_slice(b"WAVE");
        v.extend_from_slice(b"fmt ");
        v.extend_from_slice(&16u32.to_le_bytes());
        v.extend_from_slice(&1u16.to_le_bytes()); // PCM
        v.extend_from_slice(&channels.to_le_bytes());
        v.extend_from_slice(&rate.to_le_bytes());
        v.extend_from_slice(&(rate * u32::from(block)).to_le_bytes());
        v.extend_from_slice(&block.to_le_bytes());
        v.extend_from_slice(&bits.to_le_bytes());
        v.extend_from_slice(b"data");
        v.extend_from_slice(&data_len.to_le_bytes());
        v.resize(44 + data_len as usize, 0);
        v
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("kaona-scan-{}-{}", name, std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn wav_quality_fields() {
        let dir = temp_dir("wav");
        let path = dir.join("silence.wav");
        std::fs::write(&path, wav_bytes(44100, 16, 2, 1)).unwrap();
        let meta = std::fs::metadata(&path).unwrap();
        let t = read_track(&path, "folder", &dir, &meta, 1234).unwrap();
        assert_eq!(t.codec.as_deref(), Some("WAV"));
        assert_eq!(t.sample_rate, Some(44100));
        assert_eq!(t.bit_depth, Some(16));
        assert_eq!(t.channels, Some(2));
        assert_eq!(t.bit_rate, Some(1411));
        assert!(t.duration_ms >= 990 && t.duration_ms <= 1010, "duration {}", t.duration_ms);
        assert_eq!(t.title, "silence");
        assert_eq!(t.modified_ms, 1234);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_folder_that_will_not_open_is_said_unreadable() {
        let dir = temp_dir("listing");
        std::fs::create_dir_all(dir.join("Album")).unwrap();
        std::fs::create_dir_all(dir.join(".cache")).unwrap();
        std::fs::write(dir.join("Album").join("a.flac"), b"x").unwrap();
        std::fs::write(dir.join("Album").join("notes.txt"), b"x").unwrap();
        std::fs::write(dir.join(".cache").join("b.flac"), b"x").unwrap();
        let there = list_folder(&dir.to_string_lossy());
        assert_eq!(there.files, vec![dir.join("Album").join("a.flac")]);
        assert!(there.unreadable.is_empty());
        // A file of a folder that is still there: deleted. The folder gone with it (a disk that left): kept.
        let gone = dir.join("Album").join("gone.flac");
        assert!(!still_there(&gone));
        assert!(still_there(&dir.join("Album").join("a.flac")));
        assert!(still_there(&dir.join("Absent").join("c.flac")));
        let missing = dir.join("Absent").to_string_lossy().into_owned();
        let none = list_folder(&missing);
        assert!(none.files.is_empty());
        assert_eq!(none.unreadable, vec![missing]);
        // The disk leaves while its list is read: what was read is there, and the folder is said unread.
        let entries: Vec<_> = WalkDir::new(&dir).into_iter().collect();
        std::fs::remove_dir_all(&dir).unwrap();
        let cut = list_entries(&dir.to_string_lossy(), entries.into_iter());
        assert!(cut.unreadable.contains(&dir.to_string_lossy().into_owned()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn icloud_stubs_and_imports() {
        assert!(cloud_stub(Path::new("/x/.One More Time.mp3.icloud")));
        assert!(cloud_stub(Path::new(".a.FLAC.icloud")));
        assert!(!cloud_stub(Path::new("/x/.cover.jpg.icloud")));
        assert!(!cloud_stub(Path::new("/x/a.mp3")));
        assert!(!cloud_stub(Path::new("/x/.hidden.mp3")));

        let dir = temp_dir("import");
        let src = dir.join("in").join("song.wav");
        std::fs::create_dir_all(src.parent().unwrap()).unwrap();
        std::fs::write(&src, wav_bytes(8000, 8, 1, 1)).unwrap();
        let music = dir.join("music");
        let first = import_into(&src, &music).unwrap();
        assert_eq!(PathBuf::from(&first), music.join("song.wav"));
        // The same file again is the copy already there; another of that name gets a number.
        assert_eq!(import_into(&src, &music).unwrap(), first);
        std::fs::write(&src, wav_bytes(8000, 8, 1, 2)).unwrap();
        assert_eq!(PathBuf::from(import_into(&src, &music).unwrap()), music.join("song (2).wav"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn tags_cut_on_a_character_boundary() {
        assert_eq!(cap_chars("éé€".repeat(500), 1000).chars().count(), 1000);
        assert_eq!(cap_chars("court".into(), 1000), "court");
        let s = cap_bytes("é".repeat(10), 5);
        assert_eq!(s, "éé", "4 bytes, not half of the third é");
        assert_eq!(cap_bytes("abc".into(), 10), "abc");
    }

    fn fresh_guard_dir(name: &str) -> PathBuf {
        let dir = temp_dir(name);
        for f in [QUARANTINE, SUSPECTS] {
            let _ = std::fs::remove_file(dir.join(f));
        }
        dir
    }

    #[test]
    fn a_file_that_closed_the_app_twice_is_set_aside() {
        let dir = fresh_guard_dir("guard");
        let bad = CrashGuard::entry("/m/bad.flac", 5, 9);
        // An earlier process died while reading this file: a suspect only (a quit, a kill?).
        std::fs::write(dir.join("scan-en-cours-1-0.txt"), &bad).unwrap();
        let g = CrashGuard::open(&dir).unwrap();
        assert!(!g.quarantined("/m/bad.flac", 5, 9), "one death may be a kill in a healthy file");
        assert!(!dir.join("scan-en-cours-1-0.txt").exists());
        g.done();
        // It happens again on the same file: set aside.
        std::fs::write(dir.join("scan-en-cours-2-0.txt"), &bad).unwrap();
        let g = CrashGuard::open(&dir).unwrap();
        assert!(g.quarantined("/m/bad.flac", 5, 9));
        assert!(!g.quarantined("/m/bad.flac", 6, 9), "changed since: read again");
        g.done();
        assert!(CrashGuard::open(&dir).unwrap().quarantined("/m/bad.flac", 5, 9), "kept across scans");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_read_to_the_end_is_never_suspected() {
        let dir = fresh_guard_dir("guard-ok");
        let mut g = CrashGuard::open(&dir).unwrap();
        g.reading("/m/good.flac", 1, 2);
        let mine = g.sentinel.clone();
        // A scan of this same process running beside it is not taken for a crash.
        let other = CrashGuard::open(&dir).unwrap();
        assert!(mine.exists() && !other.quarantined("/m/good.flac", 1, 2));
        other.done();
        g.read_done();
        // The app is killed now, between two files: its sentinel names nothing.
        let left = dir.join("scan-en-cours-3-0.txt");
        std::fs::copy(&mine, &left).unwrap();
        g.done();
        assert!(!mine.exists());
        let _ = CrashGuard::open(&dir).unwrap();
        assert!(read_list(&dir.join(SUSPECTS)).is_empty(), "nothing suspected");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_panic_while_reading_sets_the_file_aside_at_once() {
        let dir = fresh_guard_dir("guard-panic");
        let mut g = CrashGuard::open(&dir).unwrap();
        g.reading("/m/panics.flac", 7, 8);
        let r = std::panic::catch_unwind(|| panic!("lofty"));
        assert!(r.is_err());
        g.done();
        assert!(CrashGuard::open(&dir).unwrap().quarantined("/m/panics.flac", 7, 8));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn codec_names() {
        let p = Path::new("x.flac");
        assert_eq!(codec_name(Some(FileType::Flac), p).as_deref(), Some("FLAC"));
        assert_eq!(codec_name(Some(FileType::Mpeg), p).as_deref(), Some("MP3"));
        assert_eq!(codec_name(Some(FileType::Vorbis), p).as_deref(), Some("OGG"));
        assert_eq!(codec_name(None, Path::new("a/b.Wma")).as_deref(), Some("WMA"));
        assert_eq!(codec_name(None, Path::new("noext")), None);
    }
}
