//! Le veilleur de la télé LG (Windows) : `kaona-video.exe --veille-lg`, lancé avec Windows (clé « Run »
//! de l'utilisateur), sans fenêtre. Toutes les 4 s, il demande à la LG ce qu'elle affiche ; quand elle passe
//! sur l'entrée de la box (télécommande de la LG, réveil de la box, « Lire sur la TV »…), il range sur
//! l'écran principal les fenêtres restées sur l'écran de la télé (winmove.rs). Kaona Video n'a pas besoin
//! d'être ouvert.
//!
//! Sa configuration (adresse de la télé, clé d'appairage, entrée de la box) est écrite par l'appli dans
//! `lg-veille.json`, à côté de sa base (dossier de configuration de l'appli). Sans clé, il attend : il ne
//! demande jamais d'appairage à l'écran de la télé.
//!
//! Un seul veilleur à la fois : un fichier verrou ouvert sans partage.

use serde_json::json;
use std::path::PathBuf;
use std::time::Duration;

pub const ARG: &str = "--veille-lg";
pub const CONFIG_FILE: &str = "lg-veille.json";
const RUN_VALUE: &str = "Kaona Video (veille de la TV)";

/// Le dossier de configuration de Kaona Video (le même que celui de l'appli Tauri).
pub fn config_dir() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join("fr.lucasmoreau.kaona.video"))
}

#[cfg(windows)]
pub fn run() {
    use std::os::windows::fs::OpenOptionsExt;
    let Some(dir) = config_dir() else { return };
    let _ = std::fs::create_dir_all(&dir);
    // Le verrou : un second veilleur ne peut pas l'ouvrir et s'arrête aussitôt.
    let _lock = match std::fs::OpenOptions::new().write(true).create(true).truncate(true).share_mode(0).open(dir.join("lg-veille.lock")) {
        Ok(f) => f,
        Err(_) => return,
    };
    let mut backoff: u64 = 15;
    loop {
        let cfg = std::fs::read_to_string(dir.join(CONFIG_FILE)).ok().and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok());
        let Some(cfg) = cfg else {
            std::thread::sleep(Duration::from_secs(15));
            continue;
        };
        if cfg["enabled"] == json!(false) {
            return; // éteint dans les Réglages
        }
        let ip = cfg["ip"].as_str().unwrap_or("").to_string();
        let key = cfg["key"].as_str().unwrap_or("").to_string();
        let input = cfg["input"].as_str().unwrap_or("").to_lowercase().replace('_', "");
        if ip.is_empty() || key.is_empty() || input.is_empty() {
            std::thread::sleep(Duration::from_secs(15));
            continue;
        }
        // Une seule connexion, gardée ouverte : la télé annonce elle-même chaque changement d'entrée.
        // Tant qu'elle montre autre chose que le PC (la box, ou une appli de la télé : son accueil,
        // Netflix…), toute fenêtre sur son écran (y compris une qui vient de s'ouvrir, 7 nov.) part
        // sur l'écran principal, vérifié toutes les 2 s sur le PC seulement. Une autre entrée HDMI
        // (celle du PC) : on ne touche à rien.
        let not_pc = std::cell::Cell::new(false);
        let started = std::time::Instant::now();
        let result = crate::lgtv::imp::watch_foreground(
            &ip,
            &key,
            |app| {
                let now = app == format!("com.webos.app.{input}") || (!app.is_empty() && !app.starts_with("com.webos.app.hdmi"));
                not_pc.set(now);
                if now {
                    let _ = crate::winmove::imp::move_off("LG TV");
                }
            },
            || {
                if not_pc.get() {
                    let _ = crate::winmove::imp::move_off("LG TV");
                }
            },
        );
        // Télé éteinte, refus ou coupure : on attend avant de se reconnecter (de plus en plus si ça
        // échoue vite), pour ne jamais se faire bloquer par la télé.
        let lived = started.elapsed();
        backoff = if result.is_ok() || lived > Duration::from_secs(120) { 15 } else { (backoff * 2).clamp(15, 300) };
        std::thread::sleep(Duration::from_secs(backoff));
    }
}

#[cfg(not(windows))]
pub fn run() {}

/// L'appli règle le veilleur : sa configuration, son lancement avec Windows, et le lance tout de suite.
#[cfg(windows)]
pub fn configure(ip: &str, key: &str, input: &str, enabled: bool) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const DETACHED_PROCESS: u32 = 0x0000_0008;
    let dir = config_dir().ok_or("dossier de configuration introuvable")?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let body = json!({ "enabled": enabled, "ip": ip, "key": key, "input": input });
    std::fs::write(dir.join(CONFIG_FILE), body.to_string()).map_err(|e| e.to_string())?;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let run_key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
    if enabled {
        let cmd = format!("\"{}\" {}", exe.display(), ARG);
        std::process::Command::new("reg")
            .args(["add", run_key, "/v", RUN_VALUE, "/t", "REG_SZ", "/d", &cmd, "/f"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| e.to_string())?;
        // Lancé maintenant (un second s'arrête tout seul grâce au verrou).
        let _ = std::process::Command::new(&exe).arg(ARG).creation_flags(DETACHED_PROCESS | CREATE_NO_WINDOW).spawn();
    } else {
        let _ = std::process::Command::new("reg")
            .args(["delete", run_key, "/v", RUN_VALUE, "/f"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn configure(_ip: &str, _key: &str, _input: &str, _enabled: bool) -> Result<(), String> {
    Ok(())
}

#[tauri::command]
pub fn lg_watch_configure(ip: String, key: String, input: String, enabled: bool) -> Result<(), String> {
    configure(&ip, &key, &input, enabled)
}
