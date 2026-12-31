//! Updates of the desktop app (tauri-plugin-updater). The endpoint and the
//! public key are in tauri.conf.json (plugins.updater); kaona-api serves the
//! signed installers (the GitHub repository is private). The frontend asks
//! `update_check` at start-up and from the settings, and `update_install`
//! when the user says yes; progress arrives as `update:progress` events.
//! Each step of an install goes in update.log (the app's log folder), the
//! last 200 lines: the 0.2.37 → 0.2.38 update of 31 October stopped on
//! Windows without a word, and nothing told where.

use serde::Serialize;
use std::future::Future;
use std::io::Write;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_updater::UpdaterExt;
use tokio::sync::watch;
use tokio::time::{timeout_at, Instant};

#[derive(Serialize)]
pub struct UpdateInfo {
    version: String,
    current: String,
    notes: Option<String>,
    date: Option<String>,
}

#[tauri::command]
pub async fn update_check<R: Runtime>(app: AppHandle<R>) -> Result<Option<UpdateInfo>, String> {
    // The Microsoft Store package: the Store updates it, kaona-api is not asked.
    crate::packaging::guard_updater()?;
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

type Outcome = Result<(), String>;

/// The install that runs, and how it ends. One at a time in the whole app: the
/// Music and the Video pages can each ask for it, two installers would write
/// the same files, and the first one ends the app while Windows is still
/// creating the second, which then stays suspended for good.
static RUNNING: Mutex<Option<watch::Receiver<Option<Outcome>>>> = Mutex::new(None);

/// An install stops when the server sends nothing for this long. Not a limit
/// on the whole download: a slow connection has all its time.
const QUIET: Duration = Duration::from_secs(60);
/// updates.js says it in the page's language.
const STALLED: &str = "rien reçu depuis 60 secondes, la connexion semble coupée. Réessaie.";

/// Downloads, checks the signature, installs and restarts. On Windows the
/// installer runs in passive mode (a progress bar, no questions). Asked again
/// while an install runs, it starts nothing and ends with it: the page that
/// asked shows the same progress (`update:progress`), then the same result.
#[tauri::command]
pub async fn update_install<R: Runtime>(app: AppHandle<R>) -> Outcome {
    crate::packaging::guard_updater()?;
    let work = async {
        let res = install(&app).await;
        if let Err(e) = &res {
            note(&app, &format!("échec : {e}"));
        }
        res
    };
    one_at_a_time(work, || note(&app, "déjà en cours : la demande suit la même installation")).await
}

/// Runs `work`, or says `joined` and waits for the end of the one that runs.
async fn one_at_a_time(work: impl Future<Output = Outcome>, joined: impl FnOnce()) -> Outcome {
    let (done, mine) = watch::channel(None);
    let other = {
        let mut running = RUNNING.lock().unwrap_or_else(PoisonError::into_inner);
        // A closed channel is an install dropped before its end.
        let other = running.take().filter(|r| r.has_changed().is_ok());
        *running = Some(other.clone().unwrap_or(mine));
        other
    };
    if let Some(mut other) = other {
        joined();
        let end = other.wait_for(Option::is_some).await.ok().and_then(|r| r.clone());
        return end.unwrap_or_else(|| Err("installation interrompue".into()));
    }
    let res = work.await;
    *RUNNING.lock().unwrap_or_else(PoisonError::into_inner) = None;
    let _ = done.send(Some(res.clone()));
    res
}

/// `work`, stopped once nothing moved `last` for `quiet`.
async fn unless_quiet<T>(quiet: Duration, last: &Mutex<Instant>, work: impl Future<Output = T>) -> Result<T, String> {
    let mut work = std::pin::pin!(work);
    loop {
        let until = *last.lock().unwrap_or_else(PoisonError::into_inner) + quiet;
        if let Ok(done) = timeout_at(until, work.as_mut()).await {
            return Ok(done);
        }
        if last.lock().unwrap_or_else(PoisonError::into_inner).elapsed() >= quiet {
            return Err(STALLED.into());
        }
    }
}

async fn install<R: Runtime>(app: &AppHandle<R>) -> Outcome {
    note(app, &format!("installation demandée depuis {}", app.package_info().version));
    // The plugin's own hook (cleanup_before_exit) runs before the installer
    // starts and the app quits; noted on both sides, in case it hangs.
    let cleanup_app = app.clone();
    let updater = app
        .updater_builder()
        .on_before_exit(move || {
            note(&cleanup_app, "nettoyage avant de quitter");
            cleanup_app.cleanup_before_exit();
            note(&cleanup_app, "nettoyage fini, lancement de l'installeur");
        })
        .build()
        .map_err(|e| e.to_string())?;
    let last = Arc::new(Mutex::new(Instant::now()));
    let Some(update) = unless_quiet(QUIET, &last, updater.check()).await?.map_err(|e| e.to_string())? else {
        return Err("aucune mise à jour disponible".into());
    };
    note(app, &format!("téléchargement de la {}", update.version));
    let mut received = 0usize;
    let progress_app = app.clone();
    let arrived = last.clone();
    *last.lock().unwrap_or_else(PoisonError::into_inner) = Instant::now();
    let download = update.download(
        move |chunk, total| {
            received += chunk;
            *arrived.lock().unwrap_or_else(PoisonError::into_inner) = Instant::now();
            let _ = progress_app.emit("update:progress", Progress { received, total });
        },
        || note(app, "téléchargé"),
    );
    let bytes = unless_quiet(QUIET, &last, download).await?.map_err(|e| e.to_string())?;
    // Outside the limit: the Mac may ask for a password here.
    update.install(bytes).map_err(|e| e.to_string())?;
    note(app, "installé, redémarrage");
    app.restart();
}

/// One line in update.log, with the time, its addresses cut to host and path
/// (log_text.rs); the file keeps its last 200 lines.
fn note<R: Runtime>(app: &AppHandle<R>, what: &str) {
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
    lines.push(format!("{secs} {}", crate::log_text::short(what)));
    let keep = lines.len().saturating_sub(200);
    if let Ok(mut f) = std::fs::File::create(&path) {
        let _ = f.write_all((lines[keep..].join("\n") + "\n").as_bytes());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tauri::async_runtime::{block_on, spawn};
    use tokio::time::{sleep, timeout};

    const LONG: Duration = Duration::from_secs(10);

    #[test]
    fn a_download_that_goes_quiet_stops_and_a_slow_one_finishes() {
        let quiet = Duration::from_millis(600);
        block_on(async {
            let last = Mutex::new(Instant::now());
            let end = timeout(LONG, unless_quiet(quiet, &last, std::future::pending::<()>())).await;
            assert_eq!(end.expect("it never stops"), Err(STALLED.into()));

            let last = Mutex::new(Instant::now());
            let slow = async {
                for _ in 0..10 {
                    sleep(quiet / 5).await;
                    *last.lock().unwrap() = Instant::now();
                }
                "whole"
            };
            assert_eq!(unless_quiet(quiet, &last, slow).await, Ok("whole"));
        });
    }

    #[test]
    fn asked_twice_it_runs_once_and_both_end_together() {
        static RUNS: AtomicUsize = AtomicUsize::new(0);
        async fn work(mut go: watch::Receiver<bool>) -> Outcome {
            RUNS.fetch_add(1, Ordering::SeqCst);
            let _ = go.wait_for(|g| *g).await;
            Err("raté".into())
        }
        block_on(async {
            let (go, wait) = watch::channel(false);
            let first = spawn(one_at_a_time(work(wait.clone()), || ()));
            while RUNS.load(Ordering::SeqCst) == 0 {
                sleep(Duration::from_millis(5)).await;
            }
            let mut second = spawn(one_at_a_time(work(wait.clone()), || ()));
            assert!(timeout(Duration::from_millis(200), &mut second).await.is_err(), "the second one ends before the install");
            let _ = go.send(true);
            for end in [first, second] {
                assert_eq!(timeout(LONG, end).await.expect("it never ends").unwrap(), Err("raté".into()));
            }
            assert_eq!(RUNS.load(Ordering::SeqCst), 1);
            // The place is given back: the next one runs.
            assert!(one_at_a_time(work(wait), || ()).await.is_err());
            assert_eq!(RUNS.load(Ordering::SeqCst), 2);
        });
    }
}
