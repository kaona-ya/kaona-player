//! Discord Rich Presence (desktop only): "Écoute Artiste — Titre"
//! on the user's Discord profile, through the local IPC pipe of the Discord
//! app. It needs the id of a Discord application the user created (its name
//! is what Discord shows); without it, or without Discord running, nothing
//! happens and nothing fails.

use std::sync::Mutex;

use discord_rich_presence::activity::{
    Activity, ActivityType, Assets, Button, StatusDisplayType, Timestamps,
};
use discord_rich_presence::{DiscordIpc, DiscordIpcClient};
use serde::Deserialize;
use tauri::{AppHandle, Manager, Runtime};

#[derive(Default)]
pub struct DiscordState(Mutex<Option<DiscordIpcClient>>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Presence {
    title: String,
    artist: Option<String>,
    album: Option<String>,
    /// An https cover (local covers cannot be shown by Discord).
    cover: Option<String>,
    /// A page about the track (e.g. its SoundCloud page), shown as a button.
    url: Option<String>,
    /// The button's label, in the interface's language.
    button: Option<String>,
    /// Unix milliseconds: when the track started and when it will end.
    start_ms: Option<i64>,
    end_ms: Option<i64>,
}

fn clamp(s: &str, max: usize) -> String {
    let s = s.trim();
    // Discord wants 2 to 128 characters.
    let mut out: String = s.chars().take(max).collect();
    while out.chars().count() < 2 {
        out.push(' ');
    }
    out
}

fn connected(slot: &mut Option<DiscordIpcClient>, client_id: &str) -> bool {
    if let Some(c) = slot.as_ref() {
        if c.client_id == client_id {
            return true;
        }
        if let Some(mut old) = slot.take() {
            let _ = old.close();
        }
    }
    let mut client = DiscordIpcClient::new(client_id);
    if client.connect().is_ok() {
        *slot = Some(client);
        true
    } else {
        false
    }
}

fn apply(state: &DiscordState, client_id: &str, presence: Option<Presence>) -> bool {
    let mut slot = state.0.lock().unwrap_or_else(|e| e.into_inner());
    if client_id.trim().is_empty() {
        if let Some(mut c) = slot.take() {
            let _ = c.clear_activity();
            let _ = c.close();
        }
        return false;
    }
    if !connected(&mut slot, client_id.trim()) {
        return false;
    }
    let Some(client) = slot.as_mut() else {
        return false;
    };
    let result = match presence {
        None => client.clear_activity(),
        Some(p) => {
            let title = clamp(&p.title, 128);
            let artist = p.artist.as_deref().map(|a| clamp(a, 128));
            let album = p.album.as_deref().map(|a| clamp(a, 128));
            // The activity's name in place of the Discord application's:
            // « Écoute Artiste — Titre » in the member list and on the card,
            // then the title, the artist and the album under it.
            let name = clamp(
                &match artist.as_deref() {
                    Some(a) => format!("{} — {}", a.trim(), title.trim()),
                    None => title.clone(),
                },
                128,
            );
            let mut activity = Activity::new()
                .activity_type(ActivityType::Listening)
                .name(name.as_str())
                .status_display_type(StatusDisplayType::Name)
                .details(title.as_str());
            if let Some(a) = artist.as_deref() {
                activity = activity.state(a);
            }
            let mut assets = Assets::new();
            if let Some(cover) = p.cover.as_deref().filter(|c| c.starts_with("https://")) {
                assets = assets.large_image(cover);
            }
            if let Some(a) = album.as_deref() {
                assets = assets.large_text(a);
            }
            activity = activity.assets(assets);
            if let (Some(s), Some(e)) = (p.start_ms, p.end_ms) {
                activity = activity.timestamps(Timestamps::new().start(s).end(e));
            }
            let url = p.url.filter(|u| u.starts_with("https://"));
            let button = p
                .button
                .as_deref()
                .map(|b| clamp(b, 32))
                .unwrap_or_else(|| "Écouter".to_string());
            if let Some(u) = url.as_deref() {
                activity = activity.buttons(vec![Button::new(button.as_str(), u)]);
            }
            client.set_activity(activity)
        }
    };
    if result.is_err() {
        // Discord closed meanwhile: forget the client, try again next time.
        if let Some(mut c) = slot.take() {
            let _ = c.close();
        }
        return false;
    }
    true
}

/// Sets (or clears, with `presence: null`) the activity; returns whether
/// Discord took it. Runs off the main thread: the pipe may be slow.
#[tauri::command]
pub async fn discord_presence<R: Runtime>(
    app: AppHandle<R>,
    client_id: String,
    presence: Option<Presence>,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<DiscordState>();
        apply(&state, &client_id, presence)
    })
    .await
    .map_err(|e| e.to_string())
}
