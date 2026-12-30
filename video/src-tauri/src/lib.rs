//! Kaona Video Player — Rust backend (Tauri 2 + libmpv Dolby Vision & HDR10 + SQLite + Local Scanner).

pub mod lgtv;
pub mod winmove;
pub mod veille;
pub mod mpv;
pub mod screen_sync;
#[cfg(target_os = "macos")]
mod mac_render;
pub mod offline;
pub mod prepare60;
pub mod scan;
// L'Atelier, « Assembler un film » : mkvmerge sur les fichiers de l'utilisateur.
pub mod atelier;
#[cfg(desktop)]
mod update;

use tauri::Manager;
use tauri_plugin_sql::{Migration, MigrationKind};

mod platform {
    #[tauri::command]
    pub fn platform_info() -> serde_json::Value {
        serde_json::json!({
            "os": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
            "mobile": cfg!(any(target_os = "ios", target_os = "android")),
        })
    }

    /// The export of the films seen, for Letterboxd: the « Enregistrer » dialog opens here, the page names
    /// no path. Gives where it was written, `None` when the dialog is closed.
    #[cfg(desktop)]
    #[tauri::command]
    pub async fn save_text_file(app: tauri::AppHandle, suggested_name: String, contents: String) -> Result<Option<String>, String> {
        use tauri_plugin_dialog::DialogExt;
        let picked = tauri::async_runtime::spawn_blocking(move || {
            app.dialog().file().set_title("Enregistrer").set_file_name(&suggested_name).add_filter("CSV", &["csv"]).blocking_save_file()
        })
        .await
        .map_err(|e| e.to_string())?;
        let Some(file) = picked else { return Ok(None) };
        let path = file.into_path().map_err(|e| e.to_string())?;
        std::fs::write(&path, contents).map_err(|e| e.to_string())?;
        Ok(Some(path.to_string_lossy().into_owned()))
    }

    /// On a phone the page's dialog gives the path: a `.csv`, nothing else.
    #[cfg(mobile)]
    #[tauri::command]
    pub fn save_text_file(path: String, contents: String) -> Result<(), String> {
        let target = std::path::Path::new(&path);
        let is_csv = target
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("csv"))
            .unwrap_or(false);
        if !is_csv {
            return Err("seul un fichier .csv peut être enregistré ici".into());
        }
        std::fs::write(target, contents).map_err(|e| e.to_string())
    }
}

/// La passerelle vers Kaolu Player (src/app/passerelle.js, 28 nov.) : savoir si Kaolu Player est
/// installée sur cet ordinateur, et l'ouvrir. Ailleurs (téléphones, Linux), rien : l'écran renvoie
/// vers la fiche de Kaolu Player.
mod passerelle {
    use std::path::PathBuf;

    /// Kaolu Player pour Windows (installeur Tauri, par utilisateur) : LOCALAPPDATA, dossier « Kaolu Player »,
    /// ou celui d’un de ses anciens noms.
    #[cfg(target_os = "windows")]
    fn player_path() -> Option<PathBuf> {
        let base = std::env::var_os("LOCALAPPDATA")?;
        [("Kaolu Player", "kaolu-player.exe"), ("Kao Player", "kao-player.exe"), ("Kaona Player", "kaona-player.exe")]
            .iter()
            .map(|(dir, exe)| PathBuf::from(&base).join(dir).join(exe))
            .find(|exe| exe.is_file())
    }

    /// Kaolu Player pour Mac : /Applications, ou ~/Applications, sous son nom ou un ancien.
    #[cfg(target_os = "macos")]
    fn player_path() -> Option<PathBuf> {
        let mut places = vec![PathBuf::from("/Applications")];
        if let Some(home) = std::env::var_os("HOME") {
            places.push(PathBuf::from(home).join("Applications"));
        }
        ["Kaolu Player.app", "Kao Player.app", "Kaona Player.app"]
            .iter()
            .flat_map(|name| places.iter().map(move |dir| dir.join(name)))
            .find(|p| p.is_dir())
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    fn player_path() -> Option<PathBuf> {
        None
    }

    #[tauri::command]
    pub fn kaona_player_installed() -> bool {
        player_path().is_some()
    }

    #[tauri::command]
    pub fn kaona_player_open() -> bool {
        let Some(path) = player_path() else { return false };
        #[cfg(target_os = "macos")]
        let started = std::process::Command::new("open").arg(&path).spawn();
        #[cfg(not(target_os = "macos"))]
        let started = std::process::Command::new(&path).spawn();
        started.is_ok()
    }
}

/// Phones update through their stores: nothing to find, nothing to install.
#[cfg(mobile)]
mod update {
    #[tauri::command]
    pub fn update_check() -> Result<Option<()>, String> {
        Ok(None)
    }
    #[tauri::command]
    pub fn update_install() -> Result<(), String> {
        Err("pas de mise à jour sur mobile".into())
    }
}

/// On Windows, WebView2 returns `HRESULT(0x800700AA)` ("The requested resource is in use")
/// and panics if a previous/headless instance of `kaona-video.exe` or `Kaona Video Player.exe`
/// is still holding the shared `EBWebView` user-data directory in the background.
/// Clean up any stale instance (PID != current PID) before initializing Tauri/WebView2.
#[cfg(target_os = "windows")]
fn cleanup_stale_instances() {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let my_pid = std::process::id();
    let filter = format!("PID ne {}", my_pid);
    let mut killed_any = false;

    for exe_name in ["kaona-video.exe", "Kaona Video.exe", "Kaona Video Player.exe"] {
        if let Ok(out) = std::process::Command::new("taskkill")
            .args(["/F", "/FI", &filter, "/IM", exe_name])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            let stdout = String::from_utf8_lossy(&out.stdout);
            if stdout.contains("SUCCESS") || stdout.contains("Opération réussie") || stdout.contains("PID") {
                killed_any = true;
            }
        }
    }

    if killed_any {
        std::thread::sleep(std::time::Duration::from_millis(350));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Le veilleur de la télé LG (veille.rs) : sans fenêtre, sans Tauri ; il tourne jusqu'à l'arrêt du PC.
    if std::env::args().any(|a| a == veille::ARG) {
        veille::run();
        return;
    }
    #[cfg(target_os = "windows")]
    cleanup_stale_instances();

    let migrations = vec![
        Migration {
            version: 1,
            description: "initial kaona video schema",
            sql: include_str!("../../src/db/schema.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "offline videos table",
            sql: "create table if not exists offline_videos (item_id text primary key, server_id text not null default '', raw_id text not null default '', title text not null, subtitle text not null default '', poster_url text not null default '', path text not null, container text not null default 'MKV', size integer not null default 0, dv_profile text not null default '', hdr_type text not null default '', resolution text not null default '', duration_sec real not null default 0, added_at integer not null);",
            kind: MigrationKind::Up,
        },
    ];

    let builder = tauri::Builder::default()
        // Les films hors ligne lus par le <video> de la page (iPhone) : par « kaonafilm: » et non par
        // « asset: », dont les réponses s'arrêtent à 1 000 Ko (offline.rs, film_response).
        // Hors du fil principal : une réponse lit jusqu'à 64 Mo du fichier.
        .register_asynchronous_uri_scheme_protocol("kaonafilm", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || responder.respond(offline::film_response(&app, &request)));
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:kaona-video.db", migrations)
                .build(),
        );
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());

    builder
        .manage(mpv::MpvState::default())
        .on_window_event(|window, event| {
            if window.label() == "main" {
                match event {
                    tauri::WindowEvent::CloseRequested { .. } => {
                        // « Préparer en 60 i/s » : le travail en cours s'arrête où il en est (repris ensuite).
                        prepare60::shutdown(window.app_handle());
                        mpv::shutdown_for_exit(window.app_handle());
                        std::process::exit(0);
                    }
                    tauri::WindowEvent::Destroyed => {
                        // « Préparer en 60 i/s » : le travail en cours s'arrête où il en est (repris ensuite).
                        prepare60::shutdown(window.app_handle());
                        mpv::shutdown_for_exit(window.app_handle());
                        std::process::exit(0);
                    }
                    #[cfg(target_os = "macos")]
                    tauri::WindowEvent::Resized(_) => mac_render::redraw(),
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            platform::platform_info,
            platform::save_text_file,
            passerelle::kaona_player_installed,
            passerelle::kaona_player_open,
            mpv::mpv_status,
            mpv::mpv_display_hdr,
            mpv::mpv_play,
            mpv::mpv_command,
            mpv::mpv_set_property,
            mpv::mpv_get_property,
            mpv::mpv_stop,
            mpv::mpv_get_state,
            mpv::smooth_local_status,
            mpv::smooth_local_set,
            mpv::smooth_local_prepare,
            mpv::smooth_local_cancel,
            prepare60::prepare60_probe,
            prepare60::prepare60_add,
            prepare60::prepare60_list,
            prepare60::prepare60_control,
            scan::scan_video_folders,
            scan::inspect_local_video,
            scan::local_media_info,
            scan::local_tools_status,
            atelier::atelier_status,
            atelier::atelier_identify,
            atelier::atelier_free_space,
            atelier::atelier_merge,
            atelier::atelier_cancel,
            atelier::atelier_reveal,
            offline::offline_download_video,
            offline::offline_remove_video,
            offline::offline_download_status,
            offline::offline_cancel_download,
            offline::offline_inspect,
            offline::offline_read_text,
            offline::offline_pending,
            offline::offline_ack_download,
            offline::offline_free_space,
            update::update_check,
            update::update_install,
            lgtv::lgtv_request,
            lgtv::lgtv_discover,
            winmove::move_windows_off_screen,
            veille::lg_watch_configure,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Kaona Video Player");
}
