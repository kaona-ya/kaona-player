//! L'Atelier, « Assembler un film » (atelier.js, atelier-merge.js) : mkvmerge (MKVToolNix, GPL-2), livré
//! avec l'app dans lib/ (scripts/setup-tools.mjs), sur les fichiers de l'utilisateur, sur son appareil.
//! Rien n'est ré-encodé ; un fichier d'origine n'est jamais touché : mkvmerge écrit un **nouveau** fichier,
//! refusé s'il existe déjà ou s'il est l'un des fichiers lus, effacé s'il reste incomplet (annulé, erreur).
//!
//! Commandes : `atelier_status` (le mkvmerge de l'appareil), `atelier_identify` (`mkvmerge -J`),
//! `atelier_free_space` (la place libre d'un dossier), `atelier_merge` (lance l'assemblage, rend un
//! numéro ; l'avancement arrive en événements `atelier:progress`, la fin en `atelier:done`),
//! `atelier_cancel` et `atelier_reveal` (afficher le fichier dans son dossier).
//! Les options passent par un fichier JSON (`mkvmerge @fichier.json`) : les chemins avec accents ou
//! espaces y arrivent tels quels, sans passer par la ligne de commande de Windows.

use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use tauri::{AppHandle, Emitter, Manager};

// `super` : la racine dans Kaona Video, le module `video` dans Kaona Player (vendor-video.mjs le prend tel quel).
use super::scan::bundled_tool;

fn hidden(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(target_os = "windows"))]
    let _ = cmd;
}

/// Le mkvmerge livré avec l'app d'abord, puis un MKVToolNix installé.
fn mkvmerge_candidates() -> Vec<String> {
    let mut out = Vec::new();
    #[cfg(target_os = "windows")]
    {
        if let Some(p) = bundled_tool("mkvmerge.exe") {
            out.push(p);
        }
        out.push(r"C:\Program Files\MKVToolNix\mkvmerge.exe".to_string());
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            out.push(format!(r"{}\Programs\MKVToolNix\mkvmerge.exe", local));
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(p) = bundled_tool("mkvmerge") {
            out.push(p);
        }
        out.push("/opt/homebrew/bin/mkvmerge".to_string());
        out.push("/usr/local/bin/mkvmerge".to_string());
        out.push("/usr/bin/mkvmerge".to_string());
    }
    out.push("mkvmerge".to_string());
    out
}

/// (chemin, version) du premier mkvmerge qui répond.
fn find_mkvmerge() -> Option<(String, String)> {
    for bin in mkvmerge_candidates() {
        let mut cmd = Command::new(&bin);
        cmd.arg("--version").stdin(Stdio::null());
        hidden(&mut cmd);
        if let Ok(out) = cmd.output() {
            let text = String::from_utf8_lossy(&out.stdout);
            if out.status.success() && text.starts_with("mkvmerge") {
                // « mkvmerge v99.0 ('Buka') 64-bit »
                let version = text.split_whitespace().nth(1).unwrap_or("").trim_start_matches('v').to_string();
                return Some((bin, version));
            }
        }
    }
    None
}

#[tauri::command]
pub async fn atelier_status() -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        #[cfg(target_os = "windows")]
        let own = bundled_tool("mkvmerge.exe");
        #[cfg(not(target_os = "windows"))]
        let own = bundled_tool("mkvmerge");
        let mkvmerge = match find_mkvmerge() {
            Some((path, version)) => serde_json::json!({ "bundled": own.as_deref() == Some(path.as_str()), "path": path, "version": version }),
            None => serde_json::Value::Null,
        };
        Ok(serde_json::json!({ "mkvmerge": mkvmerge }))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// `mkvmerge -J` : les pistes, la durée et les chapitres d'un fichier, tels quels.
#[tauri::command]
pub async fn atelier_identify(path: String) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !Path::new(&path).is_file() {
            return Err("Fichier introuvable sur le disque".to_string());
        }
        let (bin, _) = find_mkvmerge().ok_or("mkvmerge est introuvable sur cet ordinateur")?;
        let mut cmd = Command::new(bin);
        cmd.args(["--ui-language", "en", "-J", &path]).stdin(Stdio::null());
        hidden(&mut cmd);
        let out = cmd.output().map_err(|e| format!("mkvmerge n’a pas pu démarrer : {e}"))?;
        let json: serde_json::Value =
            serde_json::from_slice(&out.stdout).map_err(|_| "mkvmerge n’a pas su lire ce fichier".to_string())?;
        if json["container"]["recognized"].as_bool() == Some(false) || json["container"]["supported"].as_bool() == Some(false) {
            return Err("Format de fichier que mkvmerge ne sait pas lire".to_string());
        }
        Ok(json)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// La place libre sur le disque d'un dossier, en octets ; rien si l'appareil ne le dit pas.
#[tauri::command]
pub fn atelier_free_space(dir: String) -> Option<u64> {
    free_bytes(Path::new(&dir))
}

#[cfg(target_os = "windows")]
fn free_bytes(dir: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDiskFreeSpaceExW(dir: *const u16, avail: *mut u64, total: *mut u64, free: *mut u64) -> i32;
    }
    let wide: Vec<u16> = dir.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let (mut avail, mut total, mut free) = (0u64, 0u64, 0u64);
    // SAFETY: un chemin terminé par un zéro, et trois entiers que la fonction remplit.
    let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut avail, &mut total, &mut free) };
    (ok != 0).then_some(avail)
}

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

#[cfg(not(any(unix, target_os = "windows")))]
fn free_bytes(_dir: &Path) -> Option<u64> {
    None
}

struct Job {
    child: Mutex<Option<Child>>,
    cancelled: AtomicBool,
}

fn jobs() -> &'static Mutex<HashMap<u64, Arc<Job>>> {
    static JOBS: OnceLock<Mutex<HashMap<u64, Arc<Job>>>> = OnceLock::new();
    JOBS.get_or_init(|| Mutex::new(HashMap::new()))
}
static NEXT_JOB: AtomicU64 = AtomicU64::new(1);

fn same_file(a: &Path, b: &Path) -> bool {
    match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(x), Ok(y)) => x == y,
        _ => a.to_string_lossy().eq_ignore_ascii_case(&b.to_string_lossy()),
    }
}

/// Ce que vérifie `atelier_merge` avant de lancer quoi que ce soit (essayé seul dans les tests).
fn check_output(output: &Path, inputs: &[PathBuf]) -> Result<(), String> {
    let ext = output.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if ext != "mkv" && ext != "mka" && ext != "mks" {
        return Err("Le nouveau fichier doit être un .mkv".into());
    }
    if output.exists() {
        return Err("Un fichier porte déjà ce nom : choisissez-en un autre (rien n’est jamais écrasé)".into());
    }
    if inputs.is_empty() {
        return Err("Aucun fichier à lire".into());
    }
    for input in inputs {
        if !input.is_file() {
            return Err(format!("Fichier introuvable : {}", input.display()));
        }
        if same_file(input, output) {
            return Err("Le nouveau fichier ne peut pas remplacer un fichier d’origine".into());
        }
    }
    match output.parent() {
        Some(dir) if dir.as_os_str().is_empty() || dir.is_dir() => Ok(()),
        _ => Err("Le dossier du nouveau fichier n’existe pas".into()),
    }
}

/// Les seules options que la page envoie (atelier-core.js, mergeArgs), chacune suivie d'une valeur ou non ;
/// tout autre argument doit être l'un des fichiers lus. Rien d'autre n'écrit de fichier (`-r`, `-o`, `@`…).
fn check_args(args: &[String], inputs: &[PathBuf]) -> Result<(), String> {
    const WITH_VALUE: &[&str] = &[
        "--video-tracks", "--audio-tracks", "--subtitle-tracks", "--language", "--track-name",
        "--default-track-flag", "--forced-display-flag", "--sync", "--track-order",
    ];
    const FLAGS: &[&str] = &["--no-video", "--no-audio", "--no-subtitles", "--no-chapters", "--no-global-tags", "--no-attachments"];
    let mut i = 0;
    while i < args.len() {
        let a = args[i].as_str();
        if WITH_VALUE.contains(&a) {
            if i + 1 >= args.len() {
                return Err(format!("Option sans valeur : {a}"));
            }
            i += 2;
        } else if FLAGS.contains(&a) {
            i += 1;
        } else if inputs.iter().any(|p| p.as_os_str() == std::ffi::OsStr::new(a)) {
            i += 1;
        } else {
            return Err(format!("Option refusée : {a}"));
        }
    }
    Ok(())
}

#[derive(Clone, serde::Serialize)]
struct Progress {
    job: u64,
    percent: u32,
}

#[derive(Clone, serde::Serialize)]
struct Done {
    job: u64,
    ok: bool,
    cancelled: bool,
    output: String,
    warnings: Vec<String>,
    errors: Vec<String>,
}

/// Lance mkvmerge. `args` : les options et les fichiers lus (atelier-core.js, mergeArgs), sans `-o` ;
/// `inputs` : les fichiers lus, vérifiés ici. Rend le numéro de l'assemblage.
#[tauri::command]
pub fn atelier_merge(app: AppHandle, args: Vec<String>, inputs: Vec<String>, output: String) -> Result<u64, String> {
    let out_path = PathBuf::from(&output);
    let in_paths: Vec<PathBuf> = inputs.iter().map(PathBuf::from).collect();
    check_output(&out_path, &in_paths)?;
    check_args(&args, &in_paths)?;
    let (bin, _) = find_mkvmerge().ok_or("mkvmerge est introuvable sur cet ordinateur")?;

    let id = NEXT_JOB.fetch_add(1, Ordering::Relaxed);
    let mut all = vec![
        "--ui-language".to_string(),
        "en".to_string(),
        "--output-charset".to_string(),
        "UTF-8".to_string(),
        "--gui-mode".to_string(),
        "-o".to_string(),
        output.clone(),
    ];
    all.extend(args);
    let opts = std::env::temp_dir().join(format!("kaona-atelier-{}-{}.json", std::process::id(), id));
    std::fs::write(&opts, serde_json::to_vec(&all).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;

    let mut cmd = Command::new(bin);
    cmd.arg(format!("@{}", opts.display())).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    hidden(&mut cmd);
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            let _ = std::fs::remove_file(&opts);
            return Err(format!("mkvmerge n’a pas pu démarrer : {e}"));
        }
    };
    let stdout = child.stdout.take();
    let job = Arc::new(Job { child: Mutex::new(Some(child)), cancelled: AtomicBool::new(false) });
    jobs().lock().unwrap().insert(id, job.clone());

    std::thread::spawn(move || {
        let (mut warnings, mut errors) = (Vec::new(), Vec::new());
        let mut last = u32::MAX;
        if let Some(stdout) = stdout {
            // Par octets : une ligne qui ne serait pas de l'UTF-8 (un chemin) ne doit pas arrêter la lecture.
            let mut reader = BufReader::new(stdout);
            let mut buf = Vec::new();
            loop {
                buf.clear();
                match reader.read_until(b'\n', &mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
                let line = String::from_utf8_lossy(&buf).trim().to_string();
                if let Some(p) = line.strip_prefix("#GUI#progress ") {
                    if let Ok(percent) = p.trim_end_matches('%').trim().parse::<u32>() {
                        if percent != last {
                            last = percent;
                            let _ = app.emit("atelier:progress", Progress { job: id, percent });
                        }
                    }
                } else if let Some(w) = line.strip_prefix("#GUI#warning ") {
                    warnings.push(w.to_string());
                } else if let Some(e) = line.strip_prefix("#GUI#error ") {
                    errors.push(e.to_string());
                }
            }
        }
        let status = job.child.lock().unwrap().take().and_then(|mut c| c.wait().ok());
        let _ = std::fs::remove_file(&opts);
        let cancelled = job.cancelled.load(Ordering::Relaxed);
        // mkvmerge : 0 fini, 1 fini avec des avertissements, 2 erreur.
        let code = status.and_then(|s| s.code());
        let ok = !cancelled && matches!(code, Some(0) | Some(1)) && out_path.is_file();
        if !ok {
            let _ = std::fs::remove_file(&out_path);
            if !cancelled && errors.is_empty() {
                errors.push(format!("mkvmerge s’est arrêté (code {})", code.map(|c| c.to_string()).unwrap_or_else(|| "?".into())));
            }
        }
        jobs().lock().unwrap().remove(&id);
        if ok {
            // « Lire » le nouveau film, à côté de ceux de la bibliothèque.
            let _ = app.asset_protocol_scope().allow_file(&out_path);
        }
        let _ = app.emit("atelier:done", Done { job: id, ok, cancelled, output: out_path.to_string_lossy().into_owned(), warnings, errors });
    });
    Ok(id)
}

#[tauri::command]
pub fn atelier_cancel(job: u64) -> bool {
    let Some(j) = jobs().lock().unwrap().get(&job).cloned() else { return false };
    j.cancelled.store(true, Ordering::Relaxed);
    if let Some(child) = j.child.lock().unwrap().as_mut() {
        let _ = child.kill();
    }
    true
}

/// Le fichier dans son dossier (l'Explorateur, le Finder).
#[tauri::command]
pub fn atelier_reveal(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err("Fichier introuvable".into());
    }
    #[cfg(target_os = "windows")]
    let r = {
        use std::os::windows::process::CommandExt;
        // L'argument /select, tel quel : explorer.exe ne suit pas les guillemets ajoutés par Rust.
        Command::new("explorer.exe").raw_arg(format!("/select,\"{}\"", path)).spawn()
    };
    #[cfg(target_os = "macos")]
    let r = Command::new("open").arg("-R").arg(&path).spawn();
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let r = Command::new("xdg-open").arg(p.parent().unwrap_or(p)).spawn();
    r.map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_is_never_an_input_nor_an_existing_file() {
        let dir = std::env::temp_dir().join(format!("kaona-atelier-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let a = dir.join("Film.mkv");
        std::fs::write(&a, b"x").unwrap();
        let inputs = vec![a.clone()];
        assert!(check_output(&a, &inputs).unwrap_err().contains("déjà"));
        assert!(check_output(&dir.join("Film.mp4"), &inputs).unwrap_err().contains(".mkv"));
        assert!(check_output(&dir.join("absent").join("x.mkv"), &inputs).is_err());
        assert!(check_output(&dir.join("Nouveau.mkv"), &[dir.join("manque.mkv")]).unwrap_err().contains("introuvable"));
        assert!(check_output(&dir.join("Nouveau.mkv"), &inputs).is_ok());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_the_page_options_and_the_files_read() {
        let inputs = vec![PathBuf::from(r"E:\Films\Film.mkv"), PathBuf::from(r"F:\VO Atmos.mka")];
        let ok: Vec<String> = ["--video-tracks", "0", "--no-audio", "--track-name", "0:", r"E:\Films\Film.mkv", "--sync", "1:-120", r"F:\VO Atmos.mka", "--track-order", "0:0,1:1"]
            .iter().map(|s| s.to_string()).collect();
        assert!(check_args(&ok, &inputs).is_ok());
        for bad in [vec!["-r", r"C:\x.txt"], vec!["--redirect-output", "x"], vec![r"C:\Windows\autre.mkv"], vec!["--sync"], vec!["@opts.json"]] {
            let bad: Vec<String> = bad.iter().map(|s| s.to_string()).collect();
            assert!(check_args(&bad, &inputs).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn free_space_of_the_temp_folder() {
        assert!(free_bytes(&std::env::temp_dir()).unwrap_or(0) > 0);
    }
}
