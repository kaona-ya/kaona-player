//! Kaona's Rust side: the SQLite database (through tauri-plugin-sql, schema in
//! src/db/schema.sql), the folder dialog, and the scanner that reads tags and
//! covers (scan.rs). Everything else is the web frontend.

#[cfg(target_os = "android")]
mod android;
#[cfg(any(test, target_os = "android"))]
mod apk_host;
// Some of the names serve one platform only.
#[allow(dead_code)]
mod brand;
mod db_checksum;
#[cfg(desktop)]
mod discord;
// Windows and macOS: the native audio engine, bit-perfect through WASAPI or
// CoreAudio (engine/).
#[cfg(any(windows, target_os = "macos"))]
mod engine;
// MyDiscover in the content area, a webview of its own (desktop).
mod embed;
mod files;
mod jumplist;
#[cfg(target_os = "linux")]
mod linux;
// Linux: the main window's content as layers (a film under the page, Digging over it).
#[cfg(target_os = "linux")]
mod gtk_layers;
// Test builds only (cargo feature kaona-test): scripts run in the page from a folder.
#[cfg(feature = "kaona-test")]
mod test_hook;
// Linux: files and relay over http://127.0.0.1 (GStreamer cannot read asset:).
#[cfg(target_os = "linux")]
mod local_media;
#[cfg(any(test, target_os = "linux"))]
mod media_rule;
// Linux: the local server's request rules and the cover MPRIS may publish, pure.
#[cfg(any(test, target_os = "linux"))]
mod local_http;
// Windows: the main window's page never leaves the app.
#[cfg(windows)]
mod nav_guard;
// Windows: a live radio relayed as it comes, for the equalizer (proxy.rs holds an answer whole). Windows and the
// iPhone: a radio relayed with its stream titles filtered (live_relay.rs `a?u=`).
#[cfg(any(windows, target_os = "ios"))]
mod live_relay;
// Linux: Kaona's own entry in the desktop's media controls (MPRIS).
#[cfg(target_os = "linux")]
mod mpris;
// Linux: Kaona's own sound output, through PipeWire.
#[cfg(target_os = "linux")]
mod linux_output;
// Linux: the system's notification with its hints, and its failure told (linux_notify.rs).
#[cfg(target_os = "linux")]
mod linux_notify;
// Kaolu Player on the Mac, a test build only: the folder a session over SSH
// works through (essai.rs).
#[cfg(all(target_os = "macos", debug_assertions))]
mod essai;
#[cfg(target_os = "macos")]
mod mac_output;
// The Mac: « À l'écoute » and the media keys while the bit-perfect engine plays.
#[cfg(target_os = "macos")]
mod mac_now_playing;
#[cfg(target_os = "macos")]
mod macos;
mod media_scope;
// The addresses as the app's logs show them.
#[cfg(desktop)]
mod log_text;
mod offline;
mod packaging;
mod secret_store;
mod platform;
// What a live radio plays, from its stream's own title (live-now.js).
mod radio_icy;
// Where the relays and radio_icy may go: never link-local, this computer and the LAN kept.
mod net_guard;
// The iPhone builds it too: the radios' relay (live_relay.rs) uses its HTTP client (22 Nov.).
#[cfg(any(desktop, target_os = "ios"))]
mod proxy;
mod mp3_length;
mod scan;
mod startup;
#[cfg(desktop)]
mod shortcuts;
#[cfg(desktop)]
mod tray;
#[cfg(desktop)]
mod update;
#[cfg(windows)]
mod taskbar;
#[cfg(windows)]
mod app_switch;
// « Musique | Vidéo » is an essay on Windows (app_switch.rs): elsewhere the
// page finds no Kaona Video to go to, and shows no button.
#[cfg(not(windows))]
mod app_switch {
    #[tauri::command]
    pub fn app_switch_available() -> bool {
        false
    }
    #[tauri::command]
    pub fn app_switch_go() -> Result<(), String> {
        Err("Windows only".into())
    }
    #[tauri::command]
    pub fn app_switch_playing() {}
}
mod watch;
#[cfg(desktop)]
mod window_places;
#[cfg(desktop)]
mod open_url;
// The phones get their links from their own systems (MainActivity, iOS).
#[cfg(not(desktop))]
mod open_url {
    #[tauri::command]
    pub fn open_urls_take() -> Vec<String> {
        vec![]
    }
}
// Kaolu Player: what Kaona Video's page asks of its Rust side, as the plugin
// `video` (video.rs).
mod video;
// A call on the PC (Discord, Teams, Phone Link…): the page pauses and resumes (call_watch.rs).
mod call_watch;
mod widget;

#[cfg(desktop)]
use tauri::Manager;
use tauri_plugin_sql::{Migration, MigrationKind};

// The phone has no notification area and no global shortcuts: the commands
// exist so the frontend can call them blindly, and do nothing.
#[cfg(mobile)]
mod tray {
    #[tauri::command]
    pub fn tray_set_tooltip(_text: String) {}
    #[tauri::command]
    pub fn tray_set_labels(_labels: std::collections::HashMap<String, String>) {}
    #[tauri::command]
    pub fn set_close_to_tray(_enabled: bool) {}
    #[tauri::command]
    pub fn set_start_hidden(_enabled: bool) {}
    #[tauri::command]
    pub fn set_hide_dock(_enabled: bool) {}
}
// The taskbar preview's buttons are Windows', the Dock menu's play/pause the
// Mac's (macos.rs): elsewhere the command does nothing.
#[cfg(target_os = "macos")]
use macos as taskbar;
#[cfg(not(any(windows, target_os = "macos")))]
mod taskbar {
    #[tauri::command]
    pub fn taskbar_set_playing(_playing: bool) {}
    #[tauri::command]
    pub fn taskbar_set_progress(_done: f64, _playing: bool) {}
}
// The mini-player over full-screen apps (macos.rs): always on top is enough
// elsewhere.
#[cfg(not(target_os = "macos"))]
mod mac_mini {
    #[tauri::command]
    pub fn mac_mini_everywhere() {}
}
#[cfg(target_os = "macos")]
use macos as mac_mini;
// The Mac's sound outputs (CoreAudio, mac_output.rs): elsewhere the page
// lists them itself (setSinkId) or the phone's system does.
#[cfg(not(target_os = "macos"))]
mod mac_output {
    #[tauri::command]
    pub fn mac_audio_outputs() -> Vec<()> {
        vec![]
    }
    #[tauri::command]
    pub fn mac_set_audio_output(_id: String) -> Result<(), String> {
        Err("macOS only".into())
    }
}
// Windows' media controls while the native engine plays (smtc.rs), under
// the same command as Linux's.
#[cfg(windows)]
mod smtc;
#[cfg(windows)]
use smtc as mpris;
// The Mac's « À l'écoute » for the engine (mac_now_playing.rs): WebKit's elsewhere.
#[cfg(not(target_os = "macos"))]
mod mac_now_playing {
    #[tauri::command]
    pub fn now_playing_update(_json: String) {}
}
// Linux's media controls (mpris.rs): nothing elsewhere.
#[cfg(not(any(target_os = "linux", windows)))]
mod mpris {
    #[tauri::command]
    pub fn mpris_update(_json: String) {}
}
// Linux's notification (linux_notify.rs): tauri-plugin-notification elsewhere.
#[cfg(not(target_os = "linux"))]
mod linux_notify {
    #[tauri::command]
    pub fn linux_notify(_title: String, _body: String) -> Result<(), String> {
        Err("Linux only".into())
    }
}
// Linux's sound outputs (PipeWire, linux_output.rs): nothing elsewhere.
#[cfg(not(target_os = "linux"))]
mod linux_output {
    #[tauri::command]
    pub fn linux_audio_outputs() -> Result<Vec<()>, String> {
        Ok(vec![])
    }
    #[tauri::command]
    pub fn linux_set_audio_output(_id: String) -> Result<(), String> {
        Err("Linux only".into())
    }
}
// Kaona's language in the Mac's System Settings (macos.rs): nothing elsewhere.
#[cfg(not(target_os = "macos"))]
mod macos {
    #[tauri::command]
    pub fn mac_app_language() -> Option<String> {
        None
    }
    #[tauri::command]
    pub fn mac_set_app_language(_lang: Option<String>) {}
}
// Updates come from the App Store on an iPhone: nothing to check here.
// Android has its own (android.rs).
#[cfg(target_os = "android")]
use android as update;
#[cfg(target_os = "android")]
use android as audio;
// The iPhone's native audio: AVPlayer in the app (gen/apple/Sources/kaona-app/
// KaonaAudio.swift), reached like the widgets' bridge, one JSON command.
#[cfg(target_os = "ios")]
mod audio {
    extern "C" {
        fn kaona_audio_command(json: *const std::os::raw::c_char);
    }
    #[tauri::command]
    pub fn native_audio(cmd: String, args: Option<serde_json::Value>) {
        let mut payload = args.unwrap_or_else(|| serde_json::json!({}));
        if let Some(map) = payload.as_object_mut() {
            map.insert("cmd".into(), serde_json::Value::String(cmd));
        }
        if let Ok(c) = std::ffi::CString::new(payload.to_string()) {
            // The Swift side copies the string before returning.
            unsafe { kaona_audio_command(c.as_ptr()) }
        }
    }
    // The music stored on the phone: Android only.
    #[tauri::command]
    pub fn media_access() -> serde_json::Value {
        serde_json::json!({ "granted": false })
    }
}
// Windows and macOS: the native engine (engine/), bit-perfect through WASAPI or CoreAudio.
#[cfg(any(windows, target_os = "macos"))]
mod audio {
    #[tauri::command]
    pub fn native_audio(app: tauri::AppHandle, cmd: String, args: Option<serde_json::Value>) {
        crate::engine::command(&app, cmd, args);
    }
    #[tauri::command]
    pub fn media_access() -> serde_json::Value {
        serde_json::json!({ "granted": false })
    }
}
// Elsewhere (the other desktops): nothing to play natively.
#[cfg(not(any(windows, target_os = "macos", target_os = "android", target_os = "ios")))]
mod audio {
    #[tauri::command]
    pub fn native_audio(_cmd: String, _args: Option<serde_json::Value>) {}
    #[tauri::command]
    pub fn media_access() -> serde_json::Value {
        serde_json::json!({ "granted": false })
    }
}
#[cfg(target_os = "ios")]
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
#[cfg(mobile)]
mod discord {
    #[tauri::command]
    pub fn discord_presence(
        _client_id: String,
        _presence: Option<serde_json::Value>,
    ) -> Result<bool, String> {
        Ok(false)
    }
}
#[cfg(mobile)]
mod shortcuts {
    #[tauri::command]
    pub fn set_media_keys(_enabled: bool) -> Result<Vec<String>, String> {
        Ok(Vec::new())
    }
    #[tauri::command]
    pub fn set_global_shortcuts(_bindings: Vec<serde_json::Value>) -> Result<Vec<serde_json::Value>, String> {
        Ok(Vec::new())
    }
}

// Migration 1, as on disk (its line endings: db_checksum.rs).
const SCHEMA: &str = include_str!("../../src/db/schema.sql");

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Kaolu Player's watcher of the LG television (video.rs, Kaona Video's
    // veille.rs), started with Windows: no window, no Tauri.
    #[cfg(windows)]
    if video::watcher_asked() {
        video::run_watcher();
        return;
    }
    // An installed copy under a former name (« Kaolu Player.app »): renamed, started again.
    #[cfg(target_os = "macos")]
    if macos::take_new_name() {
        return;
    }
    #[cfg(target_os = "linux")]
    linux::set_app_name();
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    // Linux: the main window is built in setup, its web process without
    // WebKit's media controls (mpris.rs).
    #[cfg(target_os = "linux")]
    let main_window = mpris::take_main_window(&mut context);
    let migrations = vec![
        Migration {
            version: 1,
            description: "initial schema",
            sql: SCHEMA,
            kind: MigrationKind::Up,
        },
        // A playlist item remembers its track, so a playlist reads and plays
        // before its server's albums are loaded.
        Migration {
            version: 2,
            description: "playlist items keep a snapshot of their track",
            sql: "alter table local_playlist_items add column snapshot text;",
            kind: MigrationKind::Up,
        },
        // Lyrics read from the files' tags.
        Migration {
            version: 3,
            description: "local tracks keep their embedded lyrics",
            sql: "alter table local_tracks add column lyrics text;",
            kind: MigrationKind::Up,
        },
        // Loudness normalization: the ReplayGain track gain, in dB.
        Migration {
            version: 4,
            description: "local tracks keep their ReplayGain track gain",
            sql: "alter table local_tracks add column replay_gain real;",
            kind: MigrationKind::Up,
        },
        // Offline listening: the downloaded files of server tracks, with a
        // snapshot of the track so it lists and plays without the network.
        Migration {
            version: 5,
            description: "offline tracks",
            sql: "create table if not exists offline_tracks (track_id text primary key, path text not null, size integer not null default 0, cover_path text, snapshot text, added_at integer not null);",
            kind: MigrationKind::Up,
        },
        // What each local file holds (the quality badge): codec, bit rate in
        // kbit/s, sample rate in Hz, bit depth, channels. Filled by the next
        // scan (scan.rs reads again a file whose codec is unknown).
        Migration {
            version: 6,
            description: "local tracks keep their codec, bit rate, sample rate, bit depth and channels",
            sql: "alter table local_tracks add column codec text; alter table local_tracks add column bit_rate integer; alter table local_tracks add column sample_rate integer; alter table local_tracks add column bit_depth integer; alter table local_tracks add column channels integer;",
            kind: MigrationKind::Up,
        },
    ];

    let builder = tauri::Builder::default();
    // One Kaona at a time (desktop): launched again, the one already open
    // comes to the front. Copies hidden in the tray kept the program file in
    // use, so updates could not replace it (Lucas stayed on 0.2.1). First of
    // the plugins, as the plugin asks. Not in a debug build: the dev version
    // runs beside the installed one.
    #[cfg(all(desktop, not(debug_assertions)))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
        // An entry of the taskbar's menu (jumplist.rs): its action, the window stays as it is.
        match jumplist::action_of(&argv) {
            Some(action) => {
                use tauri::Emitter;
                let _ = app.emit("tray:action", action);
            }
            None => {
                // Songs opened with Kaona (« Ouvrir avec », open_url.rs) play there.
                open_url::second_launch(app, &argv);
                tray::show_main(app);
            }
        }
    }));
    let builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init());
    #[cfg(windows)]
    let builder = builder.plugin(nav_guard::plugin());
    #[cfg(desktop)]
    let builder = builder
        .plugin(shortcuts::plugin())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(window_places::plugin())
        .plugin(tauri_plugin_deep_link::init())
        // The system's notifications (host-tauri.js notify).
        .plugin(tauri_plugin_notification::init())
        .manage(tray::CloseToTray::default())
        .manage(discord::DiscordState::default())
        // The equalizer's relay for streams without CORS (proxy.rs).
        .register_asynchronous_uri_scheme_protocol(proxy::SCHEME, |_ctx, request, responder| {
            tauri::async_runtime::spawn(async move { responder.respond(proxy::handle(request).await) });
        })
        .setup(move |app| {
            #[cfg(target_os = "linux")]
            if let Some(config) = &main_window {
                mpris::build_main_window(app.handle(), config)?;
                if let Some(window) = app.get_webview_window("main") {
                    linux::console_to_stdout(&window);
                }
                // Kaolu Player: the window's layers now, before the page asks anything; a film's
                // first play only adds its GL area under the page (video/linux_render.rs).
                if linux::is_player() {
                    linux::numbers_for_mpv();
                    video::prepare_films(app.handle());
                    // kaona:// and the audio files, as on Windows: the installed Kaolu Player takes them (linux.rs).
                    if let Ok(dir) = app.path().app_config_dir() {
                        linux::take_kaona_types(dir);
                    }
                }
            }
            #[cfg(feature = "kaona-test")]
            test_hook::start(app.handle());
            // The logs of an earlier version, their addresses cut (log_text.rs).
            #[cfg(desktop)]
            if let Ok(dir) = app.path().app_log_dir() {
                log_text::shorten_files(&dir);
            }
            // The native audio engine's state; its thread starts on the first command.
            #[cfg(any(windows, target_os = "macos"))]
            app.manage(engine::Engine::new());
            #[cfg(target_os = "macos")]
            engine::heal(app.handle().clone());
            #[cfg(target_os = "macos")]
            macos::setup(app.handle())?;
            #[cfg(target_os = "macos")]
            mac_output::watch(app.handle());
            #[cfg(all(target_os = "macos", debug_assertions))]
            essai::start(app.handle());
            #[cfg(target_os = "linux")]
            linux_output::setup(app.handle());
            // Linux: the offline files, whatever their extension (local_media.rs).
            #[cfg(target_os = "linux")]
            if let Ok(dir) = offline::offline_dir(app.handle()) {
                local_media::allow_offline(dir);
            }
            // Linux: `/f/` serves only what the page may read (media_rule.rs).
            #[cfg(target_os = "linux")]
            local_media::use_scope(app.asset_protocol_scope());
            tray::setup(app.handle())?;
            // « Musique | Vidéo »: before the links, one of which may ask for it.
            #[cfg(windows)]
            app_switch::setup(app.handle());
            open_url::setup(app.handle());
            #[cfg(windows)]
            taskbar::setup(app.handle());
            // A calling app takes the microphone: `call:state` to the page (call-pause.js).
            call_watch::setup(app.handle());
            // What the session starts under the app's former name (startup.rs), before the watcher looks for its own.
            startup::take_new_name(app.handle());
            // Kaolu Player takes the LG television's watcher over from Kaona Video (video.rs).
            video::take_over_watcher(app.handle());
            // Kaolu Player on the Mac: the kaona:// links are its own (video.rs).
            #[cfg(target_os = "macos")]
            video::take_links(app.handle());
            // Started with the session (Windows or macOS): in the tray, or
            // the Mac's menu bar, until asked for.
            // Or « Démarrer réduit » (Réglages › Bureau, 8 Dec.): every start, decided here, before the page.
            if startup::launched_at_startup() || tray::start_hidden(app.handle()) {
                tray::hide_main(app.handle());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(target_os = "macos")]
            if let tauri::WindowEvent::Resized(_) = event {
                macos::hide_traffic_lights(window);
                // Kaolu Player: mpv's view under the page, drawn again at the new size (video.rs).
                if window.label() == "main" {
                    video::redraw();
                }
            }
            // Kaolu Player: maybe another screen, of another refresh rate (video.rs, mac_film.rs).
            #[cfg(target_os = "macos")]
            if window.label() == "main" {
                match event {
                    tauri::WindowEvent::Moved(_) => video::moved(),
                    tauri::WindowEvent::ScaleFactorChanged { .. } => video::redraw(),
                    _ => {}
                }
            }
            // Closing the main window hides it in the tray when the setting
            // says so; the tray's "Quitter" really quits.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" && tray::close_to_tray(window.app_handle()) {
                    // Kaolu Player: a film does not go on playing in a hidden window.
                    video::pause_film(window.app_handle());
                    tray::hide_main(window.app_handle());
                    api.prevent_close();
                } else if window.label() == "main" {
                    // Kaolu Player: mpv draws in this window and has to go before it.
                    video::shutdown(window.app_handle());
                    // The mini-player shows this window's songs: it goes with it.
                    if let Some(mini) = window.app_handle().get_webview_window("mini") {
                        let _ = mini.close();
                    }
                }
            }
        });
    // Android: media session, notification, back button, updates (android.rs).
    #[cfg(target_os = "android")]
    let builder = builder.plugin(android::plugin());
    builder
        // Before the database is opened (preload): migration 1's checksum
        // from a build with the other line endings taken over.
        .plugin(db_checksum::plugin(SCHEMA))
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:kaona.db", migrations)
                // Kaolu Player: Kaona Video's database, a file of its own.
                .add_migrations("sqlite:kaona-video.db", video::migrations())
                .build(),
        )
        // What the asset protocol may read (media_scope.rs): once the databases are open.
        .plugin(media_scope::plugin())
        // Kaolu Player: Kaona Video's commands, as `plugin:video|…`.
        .plugin(video::plugin())
        .manage(watch::WatchState::default())
        .invoke_handler(tauri::generate_handler![
            scan::scan_folders,
            secret_store::secret_available,
            secret_store::secret_get,
            secret_store::secret_set,
            secret_store::secret_delete,
            secret_store::server_secret_get,
            secret_store::server_secret_set,
            secret_store::server_secret_delete,
            scan::covers_dir,
            scan::read_audio_file,
            scan::import_audio_file,
            watch::watch_folders,
            files::save_text_file,
            platform::platform_info,
            offline::offline_download,
            offline::offline_remove,
            offline::offline_usage,
            radio_icy::radio_icy,
            tray::tray_set_tooltip,
            tray::tray_set_labels,
            tray::set_close_to_tray,
            tray::set_start_hidden,
            tray::set_hide_dock,
            taskbar::taskbar_set_playing,
            taskbar::taskbar_set_progress,
            mac_output::mac_audio_outputs,
            mac_output::mac_set_audio_output,
            linux_output::linux_audio_outputs,
            linux_output::linux_set_audio_output,
            linux_notify::linux_notify,
            macos::mac_app_language,
            macos::mac_set_app_language,
            open_url::open_urls_take,
            app_switch::app_switch_available,
            app_switch::app_switch_go,
            app_switch::app_switch_playing,
            startup::autostart_get,
            startup::autostart_set,
            shortcuts::set_media_keys,
            shortcuts::set_global_shortcuts,
            widget::widget_update,
            mpris::mpris_update,
            mac_now_playing::now_playing_update,
            mac_mini::mac_mini_everywhere,
            audio::native_audio,
            audio::media_access,
            update::update_check,
            update::update_install,
            discord::discord_presence,
            jumplist::jumplist_set,
            embed::embed_show,
            embed::embed_select,
            embed::embed_bounds,
            embed::embed_hide
        ])
        .build(context)
        .expect("error while building Kaolu Player")
        .run(|_app, _event| {
            // The Dock icon clicked while the window is hidden.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                tray::show_main(_app);
            }
            // Kaolu Player: mpv is taken down and the screen has its frequency back (video.rs).
            if let tauri::RunEvent::Exit = _event {
                video::shutdown(_app);
            }
            // Linux: PipeWire's monitor of the sound outputs (linux_output.rs).
            #[cfg(target_os = "linux")]
            if let tauri::RunEvent::Exit = _event {
                linux_output::stop();
            }
        });
}
