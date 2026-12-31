//! Updates of the desktop app (tauri-plugin-updater), as in Kaona Music
//! (kaona-app/src-tauri/src/update.rs). The endpoint and the public key are in
//! tauri.conf.json (plugins.updater): kaona-api serves Kaona Video's signed
//! installers under /v1/updates/video/ (scripts/release-desktop.mjs sends
//! them). The frontend (src/app/updates.js) asks `update_check` at start-up
//! and from Réglages, and `update_install` when the user says yes; progress
//! arrives as `update:progress` events. Each step of an install goes in
//! update.log (the app's log folder), the last 200 lines.

use serde::Serialize;
use std::io::Write;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::UpdaterExt;

#[derive(Serialize)]
pub struct UpdateInfo {
    version: String,
    current: String,
    notes: Option<String>,
    date: Option<String>,
}

#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    let found = updater.check().await.map_err(|e| e.to_string())?;
    Ok(found.map(|u| UpdateInfo {
        version: u.version.clone(),
        current: u.current_version.clone(),
        notes: u.body.clone(),
        date: u.date.map(|d| d.to_string()),
    }))
}

#[derive(Clone, Serialize)]
struct Progress {
    received: usize,
    total: Option<u64>,
}

/// Downloads, checks the signature, installs and restarts. On Windows the
/// installer runs in passive mode (a progress bar, no questions).
#[tauri::command]
pub async fn update_install(app: AppHandle) -> Result<(), String> {
    let res = install(&app).await;
    if let Err(e) = &res {
        note(&app, &format!("échec : {e}"));
    }
    res
}

async fn install(app: &AppHandle) -> Result<(), String> {
    note(app, &format!("installation demandée depuis {}", app.package_info().version));
    // Before the installer starts and the app quits: mpv stopped and the
    // screen's HDR given back as when the window closes (lib.rs), then the
    // plugin's own hook; noted on both sides, in case it hangs.
    let cleanup_app = app.clone();
    let updater = app
        .updater_builder()
        .on_before_exit(move || {
            note(&cleanup_app, "nettoyage avant de quitter");
            crate::mpv::shutdown_for_exit(&cleanup_app);
            cleanup_app.cleanup_before_exit();
            note(&cleanup_app, "nettoyage fini, lancement de l'installeur");
        })
        .build()
        .map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        return Err("aucune mise à jour disponible".into());
    };
    note(app, &format!("téléchargement de la {}", update.version));
    let mut received = 0usize;
    let progress_app = app.clone();
    let done_app = app.clone();
    update
        .download_and_install(
            move |chunk, total| {
                received += chunk;
                let _ = progress_app.emit("update:progress", Progress { received, total });
            },
            move || note(&done_app, "téléchargé"),
        )
        .await
        .map_err(|e| e.to_string())?;
    note(app, "installé, redémarrage");
    app.restart();
}

/// One line in update.log, with the time, its addresses cut to host and path;
/// the file keeps its last 200 lines.
fn note(app: &AppHandle, what: &str) {
    let Ok(dir) = app.path().app_log_dir() else { return };
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("update.log");
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut lines: Vec<String> = std::fs::read_to_string(&path)
        .unwrap_or_default()
        .lines()
        .map(str::to_owned)
        .collect();
    lines.push(format!("{secs} {}", crate::prepare60::redact(what)));
    let keep = lines.len().saturating_sub(200);
    if let Ok(mut f) = std::fs::File::create(&path) {
        let _ = f.write_all((lines[keep..].join("\n") + "\n").as_bytes());
    }
}
