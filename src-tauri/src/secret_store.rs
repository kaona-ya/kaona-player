//! What the app keeps in the system's keychain: the Credential Manager on
//! Windows, the Keychain on the Mac and the iPhone, the Secret Service on Linux
//! (GNOME Keyring, KWallet, KeePassXC), and on Android preferences sealed with a
//! key of the Android Keystore (SecretVault.kt, reached by KaonaPlugin).
//!
//!   the Kaolu Account token   two fixed names (ALLOWED). The page keeps the rest of
//!                        the session (who, until when) in its settings and the
//!                        token here (player/shell-lib.js secureSessionStore:
//!                        the migration and the fallback).
//!   a server's token     one entry per server and slot, whose name is made here
//!                        (server_entry) from parts that are checked. The rules
//!                        are in player/server-secrets.js.
//!
//! One entry per app identifier (Kaolu Player, Kaona Music, a test build with
//! an identifier of its own), as for its data folder: a build under test with
//! its own identifier never reads nor writes the token of the installed app.
//! The page reaches no other name.
//!
//! `secret_available` says whether there is one: on Linux the Secret Service is
//! asked, on Android a test text is sealed and opened again.
//!
//! The iPhone: an entry can be read with the phone locked (`mod iphone`), since the
//! app plays and starts there.
//!
//! The commands are `async`: a keychain may ask the person to unlock it, and the
//! window must not freeze meanwhile.

/// The only fixed entries the page may ask for.
const ALLOWED: &[&str] = &["kaona-session-token", VIDEO_SESSION];
/// Windows' Credential Manager refuses more (2 560 bytes in UTF-16).
const MAX_CHARS: usize = 1200;

fn check_name(name: &str) -> Result<&str, String> {
    if ALLOWED.contains(&name) {
        Ok(name)
    } else {
        Err(format!("secret inconnu : {name}"))
    }
}

/// The entry of a server of `side` (Kaona Music's database or Kaona Video's: the same id may be in both, for two
/// users). `slot`: player/server-secrets.js SLOTS. Every part is checked, so that no id leads to another entry.
fn server_entry(side: &str, id: &str, slot: &str) -> Result<String, String> {
    if !matches!(side, "music" | "video") {
        return Err("base inconnue".into());
    }
    if !matches!(slot, "m" | "a" | "b") {
        return Err("case inconnue".into());
    }
    if id.is_empty() || id.len() > 64 || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-') {
        return Err("identifiant de serveur refusé".into());
    }
    Ok(format!("kaona-server-{side}-{id}-{slot}"))
}

/// The keychain itself, for one app identifier. A trait: the tests have their own, in memory.
trait Vault {
    /// None: no such entry. An error: the keychain did not answer, which is never « no entry ».
    fn read(&self, name: &str) -> Result<Option<String>, String>;
    fn write(&self, name: &str, value: &str) -> Result<(), String>;
    /// An entry that is not there is deleted.
    fn remove(&self, name: &str) -> Result<(), String>;
}

fn get(vault: &impl Vault, name: &str) -> Result<Option<String>, String> {
    Ok(vault.read(name)?.filter(|v| !v.is_empty()))
}

fn set(vault: &impl Vault, name: &str, value: &str) -> Result<(), String> {
    if value.is_empty() {
        return vault.remove(name);
    }
    if value.chars().count() > MAX_CHARS {
        return Err("secret trop long pour le trousseau".into());
    }
    vault.write(name, value)
}

#[cfg(not(target_os = "android"))]
mod imp {
    use keyring::Entry;
    use tauri::{AppHandle, Runtime};

    /// The app's identifier: the same one that names its data folder, so that the keychain's entry and
    /// the database's row always belong to the same profile (a build under test with an identifier of its
    /// own has both of its own; a debug build on the real profile shares both with the installed app).
    pub struct System(pub(super) String);

    pub fn vault<R: Runtime>(app: &AppHandle<R>) -> System {
        System(app.config().identifier.clone())
    }

    impl System {
        /// `work` on the entry `name`. `Ok(None)`: no such entry.
        fn with<T: Send + 'static>(&self, what: &'static str, name: &str, work: impl FnOnce(&Entry) -> keyring::Result<T> + Send + 'static) -> Result<Option<T>, String> {
            let (service, name) = (self.0.clone(), name.to_string());
            super::guard::run(move || {
                let entry = Entry::new(&service, &name).map_err(|e| format!("trousseau indisponible : {e}"))?;
                match work(&entry) {
                    Ok(v) => Ok(Some(v)),
                    Err(keyring::Error::NoEntry) => Ok(None),
                    Err(e) => Err(format!("{what} : {e}")),
                }
            })
        }
    }

    impl super::Vault for System {
        fn read(&self, name: &str) -> Result<Option<String>, String> {
            let value = self.with("lecture du trousseau impossible", name, |e| e.get_password())?;
            #[cfg(target_os = "ios")]
            if value.is_some() {
                super::iphone::open_when_locked(&self.0, name);
            }
            Ok(value)
        }
        #[cfg(target_os = "ios")]
        fn write(&self, name: &str, value: &str) -> Result<(), String> {
            super::iphone::write(&self.0, name, value).map_err(|code| format!("écriture dans le trousseau impossible : {code}"))
        }
        #[cfg(not(target_os = "ios"))]
        fn write(&self, name: &str, value: &str) -> Result<(), String> {
            let value = value.to_string();
            self.with("écriture dans le trousseau impossible", name, move |e| e.set_password(&value))?
                .ok_or_else(|| "écriture dans le trousseau impossible".to_string())
        }
        fn remove(&self, name: &str) -> Result<(), String> {
            self.with("effacement dans le trousseau impossible", name, |e| e.delete_credential()).map(|_| ())
        }
    }

    /// Windows, the Mac and the iPhone always have one. On Linux it is asked: an entry nobody writes is looked
    /// for, which opens no question on the screen.
    pub fn available<R: Runtime>(app: &AppHandle<R>) -> bool {
        !cfg!(target_os = "linux") || super::Vault::read(&vault(app), "kaona-keychain-probe").is_ok()
    }
}

/// The iPhone's entries, readable while the phone is locked once it has been unlocked since it was turned on
/// (kSecAttrAccessibleAfterFirstUnlock). `keyring` writes an entry that only an unlocked phone gives, and has no word
/// for another; it finds, reads and deletes these the same way (by service and account).
#[cfg(target_os = "ios")]
mod iphone {
    use core_foundation::base::{CFType, OSStatus, TCFType};
    use core_foundation::data::CFData;
    use core_foundation::dictionary::CFDictionary;
    use core_foundation::string::{CFString, CFStringRef};
    use security_framework_sys::access_control::{kSecAttrAccessibleAfterFirstUnlock, kSecAttrAccessibleWhenUnlocked};
    use security_framework_sys::base::errSecDuplicateItem;
    use security_framework_sys::item::{kSecAttrAccount, kSecAttrService, kSecClass, kSecClassGenericPassword, kSecValueData};
    use security_framework_sys::keychain_item::{SecItemAdd, SecItemUpdate};

    extern "C" {
        static kSecAttrAccessible: CFStringRef;
    }

    type Pairs = Vec<(CFString, CFType)>;

    /// One of the system's constants.
    fn word(s: CFStringRef) -> CFString {
        unsafe { CFString::wrap_under_get_rule(s) }
    }

    /// The entry as `keyring` names it.
    fn entry(service: &str, name: &str) -> Pairs {
        unsafe {
            vec![
                (word(kSecClass), word(kSecClassGenericPassword).into_CFType()),
                (word(kSecAttrService), CFString::from(service).into_CFType()),
                (word(kSecAttrAccount), CFString::from(name).into_CFType()),
            ]
        }
    }

    fn access(when: CFStringRef) -> (CFString, CFType) {
        (word(unsafe { kSecAttrAccessible }), word(when).into_CFType())
    }

    fn update(query: &Pairs, what: &Pairs) -> OSStatus {
        let (query, what) = (CFDictionary::from_CFType_pairs(query), CFDictionary::from_CFType_pairs(what));
        unsafe { SecItemUpdate(query.as_concrete_TypeRef(), what.as_concrete_TypeRef()) }
    }

    /// The entry made, or its value and its access replaced in one call: refused, it stays as it was. The error: iOS's code.
    pub fn write(service: &str, name: &str, value: &str) -> Result<(), OSStatus> {
        let query = entry(service, name);
        let what = vec![
            (word(unsafe { kSecValueData }), CFData::from_buffer(value.as_bytes()).into_CFType()),
            access(unsafe { kSecAttrAccessibleAfterFirstUnlock }),
        ];
        let whole = CFDictionary::from_CFType_pairs(&[query.clone(), what.clone()].concat());
        let code = match unsafe { SecItemAdd(whole.as_concrete_TypeRef(), std::ptr::null_mut()) } {
            errSecDuplicateItem => update(&query, &what),
            code => code,
        };
        if code == 0 { Ok(()) } else { Err(code) }
    }

    /// An entry `keyring` wrote takes the same access: only its access changes, never its value. Refused, it stays as
    /// it is until the next read; already so, nothing is found and nothing is written.
    pub fn open_when_locked(service: &str, name: &str) {
        let mut query = entry(service, name);
        query.push(access(unsafe { kSecAttrAccessibleWhenUnlocked }));
        update(&query, &vec![access(unsafe { kSecAttrAccessibleAfterFirstUnlock })]);
    }
}

/// How a call to the keychain runs. On Linux the service may put a question on the screen (unlock, create a
/// keyring) and wait for its answer without an end: one call at a time, WAIT at most, and after a failure
/// the next ones fail at once for REST, so that one refusal is not followed by the same question for each server.
#[cfg(target_os = "linux")]
mod guard {
    use std::sync::{mpsc, Mutex};
    use std::time::{Duration, Instant};

    const WAIT: Duration = Duration::from_secs(60);
    const REST: Duration = Duration::from_secs(300);
    static CALLS: Mutex<Option<Instant>> = Mutex::new(None);

    pub fn run<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
        run_in(&CALLS, WAIT, REST, work)
    }

    /// `failed`: when a call last failed. Held during the call: the others wait their turn.
    pub fn run_in<T: Send + 'static>(failed: &Mutex<Option<Instant>>, wait: Duration, rest: Duration, work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
        let mut failed = failed.lock().unwrap_or_else(|e| e.into_inner());
        if failed.is_some_and(|at| at.elapsed() < rest) {
            return Err("trousseau indisponible : il vient de refuser".into());
        }
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || tx.send(work()));
        let answer = rx.recv_timeout(wait).unwrap_or_else(|_| Err("le trousseau ne répond pas".into()));
        *failed = answer.is_err().then(Instant::now);
        answer
    }
}

#[cfg(not(any(target_os = "linux", target_os = "android")))]
mod guard {
    pub fn run<T>(work: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
        work()
    }
}

#[cfg(target_os = "android")]
mod imp {
    use crate::android::KaonaAndroid;
    use serde_json::{json, Value};
    use tauri::{AppHandle, Manager, Runtime};

    /// The app's own Kotlin plugin. One app identifier, one set of preferences and one key: Android keeps them apart.
    pub struct System<R: Runtime>(AppHandle<R>);

    pub fn vault<R: Runtime>(app: &AppHandle<R>) -> System<R> {
        System(app.clone())
    }

    impl<R: Runtime> System<R> {
        /// Waits for the Kotlin side: the commands above are `async`, never on the main thread.
        fn call(&self, command: &str, args: Value) -> Result<Value, String> {
            let plugin = self.0.try_state::<KaonaAndroid>().ok_or("coffre d'Android absent")?;
            plugin.0.run_mobile_plugin::<Value>(command, args).map_err(|e| e.to_string())
        }
    }

    impl<R: Runtime> super::Vault for System<R> {
        fn read(&self, name: &str) -> Result<Option<String>, String> {
            super::found(&self.call("secretGet", json!({ "name": name }))?)
        }
        fn write(&self, name: &str, value: &str) -> Result<(), String> {
            self.call("secretSet", json!({ "name": name, "value": value })).map(|_| ())
        }
        fn remove(&self, name: &str) -> Result<(), String> {
            self.call("secretDelete", json!({ "name": name })).map(|_| ())
        }
    }

    pub fn available<R: Runtime>(app: &AppHandle<R>) -> bool {
        vault(app).call("secretAvailable", json!({})).is_ok_and(|r| r["available"] == true)
    }
}

/// What KaonaPlugin.secretGet answers. Anything else than « not found » or a text is an error, never « no entry ».
#[cfg(any(target_os = "android", test))]
fn found(answer: &serde_json::Value) -> Result<Option<String>, String> {
    match (answer["found"].as_bool(), answer["value"].as_str()) {
        (Some(false), _) => Ok(None),
        (Some(true), Some(value)) => Ok(Some(value.to_string())),
        _ => Err("coffre d'Android : réponse illisible".into()),
    }
}

/// Kaona Video's Kaolu Account token inside Kaolu Player: an entry of its own, next to
/// Music's. Video's frame reaches it through the plugin `video` (its commands say « plugin:video|… », frame-boot.js)
/// with the session_secret_* commands below, which take no name: they can reach this entry only.
pub const VIDEO_SESSION: &str = "kaona-video-session-token";

#[tauri::command(async)]
pub fn session_secret_available(app: tauri::AppHandle) -> bool {
    imp::available(&app)
}

#[tauri::command(async)]
pub fn session_secret_get(app: tauri::AppHandle) -> Result<Option<String>, String> {
    get(&imp::vault(&app), VIDEO_SESSION)
}

#[tauri::command(async)]
pub fn session_secret_set(app: tauri::AppHandle, value: String) -> Result<(), String> {
    set(&imp::vault(&app), VIDEO_SESSION, &value)
}

#[tauri::command(async)]
pub fn session_secret_delete(app: tauri::AppHandle) -> Result<(), String> {
    imp::vault(&app).remove(VIDEO_SESSION)
}

/// Whether secrets can be kept in the system's keychain.
#[tauri::command(async)]
pub fn secret_available(app: tauri::AppHandle) -> bool {
    imp::available(&app)
}

/// The secret, or null when there is none. An error when the keychain could not be read: the page then
/// keeps what it has and signs nobody out.
#[tauri::command(async)]
pub fn secret_get(app: tauri::AppHandle, name: String) -> Result<Option<String>, String> {
    get(&imp::vault(&app), check_name(&name)?)
}

#[tauri::command(async)]
pub fn secret_set(app: tauri::AppHandle, name: String, value: String) -> Result<(), String> {
    set(&imp::vault(&app), check_name(&name)?, &value)
}

#[tauri::command(async)]
pub fn secret_delete(app: tauri::AppHandle, name: String) -> Result<(), String> {
    imp::vault(&app).remove(check_name(&name)?)
}

/// A server's secret, for Kaona Music's page and the shell (which carries servers from one side to the other).
#[tauri::command(async)]
pub fn server_secret_get(app: tauri::AppHandle, side: String, id: String, slot: String) -> Result<Option<String>, String> {
    get(&imp::vault(&app), &server_entry(&side, &id, &slot)?)
}

#[tauri::command(async)]
pub fn server_secret_set(app: tauri::AppHandle, side: String, id: String, slot: String, value: String) -> Result<(), String> {
    set(&imp::vault(&app), &server_entry(&side, &id, &slot)?, &value)
}

#[tauri::command(async)]
pub fn server_secret_delete(app: tauri::AppHandle, side: String, id: String, slot: String) -> Result<(), String> {
    imp::vault(&app).remove(&server_entry(&side, &id, &slot)?)
}

/// The same for Kaona Video's frame (the plugin `video`): its own servers only.
#[tauri::command(async)]
pub fn video_server_secret_get(app: tauri::AppHandle, id: String, slot: String) -> Result<Option<String>, String> {
    get(&imp::vault(&app), &server_entry("video", &id, &slot)?)
}

#[tauri::command(async)]
pub fn video_server_secret_set(app: tauri::AppHandle, id: String, slot: String, value: String) -> Result<(), String> {
    set(&imp::vault(&app), &server_entry("video", &id, &slot)?, &value)
}

#[tauri::command(async)]
pub fn video_server_secret_delete(app: tauri::AppHandle, id: String, slot: String) -> Result<(), String> {
    imp::vault(&app).remove(&server_entry("video", &id, &slot)?)
}

// In memory only: no test opens the keychain of the computer it runs on.
#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};
    use std::collections::HashMap;

    #[derive(Default)]
    struct Memory {
        entries: RefCell<HashMap<String, String>>,
        silent: Cell<bool>,
    }
    impl Memory {
        fn asked(&self) -> Result<(), String> {
            if self.silent.get() { Err("verrouillé".into()) } else { Ok(()) }
        }
    }
    impl Vault for Memory {
        fn read(&self, name: &str) -> Result<Option<String>, String> {
            self.asked()?;
            Ok(self.entries.borrow().get(name).cloned())
        }
        fn write(&self, name: &str, value: &str) -> Result<(), String> {
            self.asked()?;
            self.entries.borrow_mut().insert(name.into(), value.into());
            Ok(())
        }
        fn remove(&self, name: &str) -> Result<(), String> {
            self.asked()?;
            self.entries.borrow_mut().remove(name);
            Ok(())
        }
    }

    #[test]
    fn the_page_reaches_the_two_session_names_only() {
        assert!(check_name("kaona-session-token").is_ok());
        assert!(check_name(VIDEO_SESSION).is_ok());
        for name in ["", "kaona-session-token ", "KAONA-SESSION-TOKEN", "kaona-server-music-s1-m", "autre"] {
            assert!(check_name(name).is_err(), "{name}");
        }
    }

    #[test]
    fn a_server_entry_is_made_of_checked_parts() {
        assert_eq!(server_entry("music", "s1a2b3", "m").unwrap(), "kaona-server-music-s1a2b3-m");
        assert_eq!(server_entry("video", "jf_x-9", "b").unwrap(), "kaona-server-video-jf_x-9-b");
        assert!(server_entry("music", &"x".repeat(64), "a").is_ok());
        let long = "x".repeat(65);
        for (side, id, slot) in [
            ("", "s1", "m"), ("Music", "s1", "m"), ("music-s1", "s1", "m"),
            ("music", "", "m"), ("music", &long, "m"), ("music", "s1/../s2", "m"), ("music", "s 1", "m"),
            ("music", "é", "m"), ("music", "s1\0", "m"), ("music", "s1\n", "m"),
            ("music", "s1", ""), ("music", "s1", "c"), ("music", "s1", "a-b"),
        ] {
            assert!(server_entry(side, id, slot).is_err(), "{side:?} {id:?} {slot:?}");
        }
    }

    /// Two different servers, sides or slots never share an entry, nor one of the sessions'.
    #[test]
    fn no_two_servers_share_an_entry() {
        let mut seen = std::collections::HashSet::new();
        for side in ["music", "video"] {
            for id in ["s1", "s1-a", "s1-m", "a", "music-s1", "-", "s1-a-m"] {
                for slot in ["m", "a", "b"] {
                    let name = server_entry(side, id, slot).unwrap();
                    assert!(check_name(&name).is_err());
                    assert!(seen.insert(name), "{side} {id} {slot}");
                }
            }
        }
    }

    #[test]
    fn a_secret_is_kept_replaced_and_deleted() {
        let v = Memory::default();
        assert_eq!(get(&v, "n"), Ok(None));
        set(&v, "n", "faux-un").unwrap();
        set(&v, "n", "faux-deux").unwrap();
        assert_eq!(get(&v, "n"), Ok(Some("faux-deux".into())));
        set(&v, "n", "").unwrap();
        assert!(v.entries.borrow().is_empty(), "an empty secret is no entry");
        v.remove("n").unwrap();
    }

    #[test]
    fn too_long_is_refused_and_what_was_there_stays() {
        let v = Memory::default();
        set(&v, "n", &"é".repeat(MAX_CHARS)).unwrap();
        assert!(set(&v, "n", &"x".repeat(MAX_CHARS + 1)).is_err());
        assert_eq!(get(&v, "n").unwrap().unwrap().chars().count(), MAX_CHARS);
    }

    #[test]
    fn a_silent_keychain_is_an_error_never_no_secret() {
        let v = Memory::default();
        set(&v, "n", "faux").unwrap();
        v.silent.set(true);
        assert!(get(&v, "n").is_err());
        assert!(set(&v, "n", "autre").is_err());
        assert!(set(&v, "n", "").is_err());
        v.silent.set(false);
        assert_eq!(get(&v, "n"), Ok(Some("faux".into())));
    }

    #[test]
    fn androids_answer_is_an_entry_none_or_an_error() {
        use serde_json::json;
        assert_eq!(found(&json!({ "found": true, "value": "faux" })), Ok(Some("faux".into())));
        assert_eq!(found(&json!({ "found": false, "value": "" })), Ok(None));
        for bad in [json!(null), json!({}), json!({ "found": true }), json!({ "value": "faux" })] {
            assert!(found(&bad).is_err(), "{bad}");
        }
    }

    /// player/server-secrets.js takes a token out of its row with the statements below, sent in one call. Here as
    /// tauri-plugin-sql runs them (one sqlx query, its values bound): the row changes only if it still holds that
    /// token, and the file no longer does.
    #[test]
    fn a_token_taken_out_of_its_row_leaves_the_file() {
        use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
        const SQL: &str = "pragma secure_delete = on;\nupdate servers set token = $1, salt = '' where id = $2 and token = $3";
        let path = std::env::temp_dir().join(format!("kaona-secret-test-{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let count = |what: &str| {
            let bytes = std::fs::read(&path).unwrap();
            bytes.windows(what.len()).filter(|w| *w == what.as_bytes()).count()
        };
        tauri::async_runtime::block_on(async {
            let pool = SqlitePoolOptions::new().connect_with(SqliteConnectOptions::new().filename(&path).create_if_missing(true)).await.unwrap();
            sqlx::raw_sql(include_str!("../../src/db/schema.sql")).execute(&pool).await.unwrap();
            sqlx::query("insert into servers (id, name, url, username, token, salt, added_at) values ('s1', 'M', 'u', 'ana', 'faux-jeton-111', 'faux-sel-222', 1)")
                .execute(&pool).await.unwrap();
            assert_eq!((count("faux-jeton-111"), count("faux-sel-222")), (1, 1));
            let seal = |old: &'static str| sqlx::query(SQL).bind("keychain:m").bind("s1").bind(old).execute(&pool);
            seal("autre").await.unwrap();
            assert_eq!(count("faux-jeton-111"), 1, "another token than the one that was read: untouched");
            seal("faux-jeton-111").await.unwrap();
            let row: (String, String) = sqlx::query_as("select token, salt from servers").fetch_one(&pool).await.unwrap();
            assert_eq!(row, ("keychain:m".into(), String::new()));
            sqlx::query("vacuum").execute(&pool).await.unwrap();
            pool.close().await;
        });
        assert_eq!((count("faux-jeton-111"), count("faux-sel-222")), (0, 0));
        std::fs::remove_file(&path).unwrap();
    }

    /// The real Secret Service of the session, under a service name of its own. By hand, in a throw-away session:
    /// `dbus-run-session` with a keyring unlocked, then `cargo test -- --ignored secret_service`.
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "opens the session's keyring"]
    fn the_secret_service_keeps_and_deletes() {
        let v = imp::System("com.example.kaona-test".into());
        assert_eq!(get(&v, "n"), Ok(None));
        set(&v, "n", "faux-un").unwrap();
        set(&v, "n", "faux-deux").unwrap();
        assert_eq!(get(&v, "n"), Ok(Some("faux-deux".into())));
        assert_eq!(get(&imp::System("com.example.autre".into()), "n"), Ok(None));
        v.remove("n").unwrap();
        v.remove("n").unwrap();
        assert_eq!(get(&v, "n"), Ok(None));
    }

    /// No D-Bus session at all (a server, a bare window manager): an error at once, so « no keychain here ».
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "wants a session without D-Bus"]
    fn without_a_secret_service_there_is_no_keychain() {
        let t0 = std::time::Instant::now();
        assert!(get(&imp::System("com.example.kaona-test".into()), "n").is_err());
        assert!(t0.elapsed() < std::time::Duration::from_secs(30));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_keychain_that_waits_is_left_and_not_asked_again_at_once() {
        use std::sync::Mutex;
        use std::time::{Duration, Instant};
        let failed = Mutex::new(None);
        let (short, rest) = (Duration::from_millis(50), Duration::from_millis(400));
        let t0 = Instant::now();
        assert!(guard::run_in(&failed, short, rest, || { std::thread::sleep(Duration::from_secs(5)); Ok(1) }).is_err());
        assert!(guard::run_in(&failed, short, rest, || -> Result<i32, String> { panic!("asked again") }).unwrap_err().contains("vient de refuser"));
        assert!(t0.elapsed() < Duration::from_secs(2));
        std::thread::sleep(rest);
        assert_eq!(guard::run_in(&failed, Duration::from_secs(5), rest, || Ok(2)), Ok(2));
        assert_eq!(guard::run_in(&failed, Duration::from_secs(5), rest, || Ok(3)), Ok(3));
    }
}
