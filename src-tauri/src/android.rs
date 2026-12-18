//! Android: the app's own Kotlin plugin (gen/android/.../KaonaPlugin.kt) and
//! what goes through it.
//!
//! - The media session and the playback notification: `widget_update`
//!   (widget.rs) hands the track over, the plugin's `update`.
//! - Updates, outside any store: the same kaona-api endpoint as the desktop
//!   updater (tauri.conf.json, plugins.updater), asked with the target
//!   `android`. The manifest's signature for an APK is `sha256:<hex>`, from
//!   the same unsigned JSON as its address: it only proves the download was
//!   not cut or swapped on the way. The manifest and the APK come only from an
//!   official host in HTTPS (apk_host.rs), redirects included; a version that
//!   is not newer is ignored, and the version installed is the one the page
//!   showed. Android keeps the same signer only within one package, so
//!   KaonaPlugin.installApk checks the package, the versionCode and the
//!   certificates before the installer (ApkRules.kt).

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io::Write;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

/// The Kotlin side.
pub struct KaonaAndroid(pub tauri::plugin::PluginHandle<tauri::Wry>);

pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("kaona-android")
        .setup(|app, api| {
            let handle = api.register_android_plugin("fr.lucasmoreau.kaona.player", "KaonaPlugin")?;
            app.manage(KaonaAndroid(handle));
            Ok(())
        })
        .build()
}

#[derive(Clone, Serialize)]
pub struct UpdateInfo {
    version: String,
    current: String,
    notes: Option<String>,
    date: Option<String>,
}

#[derive(Clone)]
struct Found {
    info: UpdateInfo,
    url: String,
    sha256: String,
}

/// The update update_check showed: update_install installs that one, without
/// reading the manifest again.
static SHOWN: Mutex<Option<Found>> = Mutex::new(None);

// Every request of the update chain: an official host in HTTPS, redirects
// included (apk_host.rs).
fn client() -> Result<tauri_plugin_http::reqwest::Client, String> {
    use tauri_plugin_http::reqwest;
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 {
                attempt.error("trop de redirections")
            } else if crate::apk_host::is_official_apk_url(attempt.url().as_str()) {
                attempt.follow()
            } else {
                attempt.error("redirection vers un hôte non officiel")
            }
        }))
        .build()
        .map_err(|e| e.to_string())
}

// The updater endpoint of tauri.conf.json, filled for this phone.
fn endpoint(app: &AppHandle) -> Result<String, String> {
    let template = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|u| u.get("endpoints"))
        .and_then(|e| e.get(0))
        .and_then(|e| e.as_str())
        .ok_or("pas d'adresse de mise à jour")?;
    let arch = match std::env::consts::ARCH {
        "arm" => "armv7",
        "x86" => "i686",
        other => other,
    };
    Ok(template
        .replace("{{target}}", "android")
        .replace("{{arch}}", arch)
        .replace("{{current_version}}", &app.package_info().version.to_string()))
}

async fn find(app: &AppHandle) -> Result<Option<Found>, String> {
    let url = endpoint(app)?;
    if !crate::apk_host::is_official_apk_url(&url) {
        return Err("adresse de mise à jour refusée (hôte non officiel)".into());
    }
    let resp = client()?.get(&url).send().await.map_err(|e| e.to_string())?;
    if resp.status().as_u16() == 204 {
        return Ok(None);
    }
    if !resp.status().is_success() {
        return Err(format!("le serveur répond {}", resp.status().as_u16()));
    }
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    let body: serde_json::Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    let text = |k: &str| body.get(k).and_then(|v| v.as_str()).map(str::to_owned);
    let sha256 = text("signature")
        .and_then(|s| s.strip_prefix("sha256:").map(|h| h.to_ascii_lowercase()))
        .filter(|h| h.len() == 64)
        .ok_or("mise à jour sans empreinte sha256")?;
    let version = text("version").ok_or("version manquante")?;
    let version = crate::apk_host::safe_version(&version).ok_or("version illisible")?.to_string();
    let current = app.package_info().version.to_string();
    if !crate::apk_host::is_newer(&version, &current) {
        return Ok(None);
    }
    Ok(Some(Found {
        info: UpdateInfo {
            version,
            current,
            notes: text("notes"),
            date: text("pub_date"),
        },
        url: text("url").ok_or("adresse du fichier manquante")?,
        sha256,
    }))
}

#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    let found = find(&app).await?;
    let info = found.as_ref().map(|f| f.info.clone());
    *SHOWN.lock().map_err(|e| e.to_string())? = found;
    Ok(info)
}

#[derive(Clone, Serialize)]
struct Progress {
    received: usize,
    total: Option<u64>,
}

/// Downloads the APK, checks its hash and opens Android's installer, which
/// asks the user (and, the first time, for the right to install apps).
#[tauri::command]
pub async fn update_install(app: AppHandle) -> Result<(), String> {
    let shown = SHOWN.lock().map_err(|e| e.to_string())?.clone();
    let found = match shown {
        Some(f) => f,
        None => find(&app).await?.ok_or("aucune mise à jour disponible")?,
    };
    // Only from an official host, in HTTPS (apk_host.rs, hand-over note 17), redirects included.
    if !crate::apk_host::is_official_apk_url(&found.url) {
        return Err("adresse du fichier refusée (hôte non officiel)".into());
    }
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("updates");
    // Older downloads go: only the one being installed stays.
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let target = dir.join(format!("kaona-player-{}.apk", found.info.version));

    let client = client()?;
    let mut resp = client.get(&found.url).send().await.map_err(|e| e.to_string())?;
    if !crate::apk_host::is_official_apk_url(resp.url().as_str()) {
        return Err("adresse du fichier refusée (hôte non officiel)".into());
    }
    if !resp.status().is_success() {
        return Err(format!("le serveur répond {}", resp.status().as_u16()));
    }
    let total = resp.content_length();
    let mut file = std::fs::File::create(&target).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut received = 0usize;
    while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        hash.update(&chunk);
        received += chunk.len();
        let _ = app.emit("update:progress", Progress { received, total });
    }
    file.flush().map_err(|e| e.to_string())?;
    drop(file);
    let got: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if got != found.sha256 {
        let _ = std::fs::remove_file(&target);
        return Err("fichier altéré (empreinte différente)".into());
    }

    let path = target.to_string_lossy().into_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let plugin = app.try_state::<KaonaAndroid>().ok_or("plugin Android absent".to_string())?;
        plugin
            .0
            .run_mobile_plugin::<serde_json::Value>("installApk", serde_json::json!({ "path": path }))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(())
}

/// The music stored on the phone: Android's permission to read audio files
/// (asked once, its own dialog), and where the phone's storage is, for the
/// scanner (scan.rs). `{ granted, root }`.
#[tauri::command]
pub async fn media_access(app: AppHandle) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let plugin = app.try_state::<KaonaAndroid>().ok_or("plugin Android absent".to_string())?;
        let r = plugin
            .0
            .run_mobile_plugin::<serde_json::Value>("mediaAccess", serde_json::json!({}))
            .map_err(|e| e.to_string())?;
        // The phone's music, readable by the page once Android allows it (media_scope.rs).
        if r.get("granted").and_then(|g| g.as_bool()) == Some(true) {
            if let Some(root) = r.get("root").and_then(|v| v.as_str()) {
                crate::media_scope::allow_dir(&app, std::path::Path::new(root));
            }
        }
        Ok(r)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The page's audio element, played natively (KaonaAudio.kt): load, play,
/// pause, seek, volume, stop. The Kotlin side answers at once; the events come
/// back to the page on their own (window.__kaonaAudio).
#[tauri::command]
pub fn native_audio(app: AppHandle, cmd: String, args: Option<serde_json::Value>) {
    let mut payload = args.unwrap_or_else(|| serde_json::json!({}));
    if let Some(map) = payload.as_object_mut() {
        map.insert("cmd".into(), serde_json::Value::String(cmd));
    }
    // Never wait for the Kotlin side here (see widget_update).
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(plugin) = app.try_state::<KaonaAndroid>() {
            let _ = plugin.0.run_mobile_plugin::<serde_json::Value>("audio", payload);
        }
    });
}
