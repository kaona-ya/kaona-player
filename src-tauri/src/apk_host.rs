//! Android updates outside any store (android.rs): the APK is downloaded and
//! handed to Android's installer only from an official host, in HTTPS
//! (hand-over note 17 of kaona-studio, 3 Dec. 2026). Before, any http(s) address of
//! the manifest was taken.
//!
//! The official hosts come from the build's configuration (`KAONA_APK_HOSTS`, comma separated). Left empty, no
//! address is accepted and no APK is downloaded.
//!
//! The host is compared exactly on the parsed address: HTTPS only, no user
//! name or password, the default port. A redirect is checked the same way
//! (android.rs). Pure, so that it is tested on the desktop (`cargo test`).

/// The hosts an APK may come from, as the build was configured.
pub fn official_hosts() -> Vec<&'static str> {
    split_hosts(option_env!("KAONA_APK_HOSTS").unwrap_or(""))
}

fn split_hosts(raw: &'static str) -> Vec<&'static str> {
    raw.split(',').map(str::trim).filter(|h| !h.is_empty()).collect()
}

/// Whether an already parsed address is an official one.
pub fn is_official(url: &tauri::Url) -> bool {
    is_official_with(url, &official_hosts())
}

fn is_official_with(url: &tauri::Url, hosts: &[&str]) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.host_str().is_some_and(|h| hosts.contains(&h))
}

/// Whether the APK's address, as the manifest gives it, may be downloaded.
pub fn is_official_apk_url(raw: &str) -> bool {
    tauri::Url::parse(raw.trim()).is_ok_and(|u| is_official(&u))
}

/// A version from the manifest, usable in a file name: `[0-9A-Za-z.+-]`, 32
/// characters at most.
pub fn safe_version(v: &str) -> Option<&str> {
    let ok = !v.is_empty() && v.len() <= 32 && v.bytes().all(|b| b.is_ascii_alphanumeric() || b"._+-".contains(&b));
    (ok && !v.starts_with('.')).then_some(v)
}

/// Whether `remote` is newer than `current`, by their numeric parts
/// (`0.3.10` > `0.3.9`); a pre-release (`-beta`) is older than its release.
pub fn is_newer(remote: &str, current: &str) -> bool {
    fn parts(v: &str) -> (Vec<u64>, bool) {
        let v = v.trim().trim_start_matches('v');
        let v = v.split('+').next().unwrap_or("");
        let (core, pre) = match v.split_once('-') {
            Some((c, _)) => (c, true),
            None => (v, false),
        };
        (core.split('.').map(|p| p.parse::<u64>().unwrap_or(0)).collect(), pre)
    }
    let (a, a_pre) = parts(remote);
    let (b, b_pre) = parts(current);
    for i in 0..a.len().max(b.len()) {
        let (x, y) = (a.get(i).copied().unwrap_or(0), b.get(i).copied().unwrap_or(0));
        if x != y {
            return x > y;
        }
    }
    b_pre && !a_pre
}

#[cfg(test)]
mod tests {
    use super::{is_newer, is_official_with, safe_version, split_hosts};

    // Test hosts: the real ones come from the build's KAONA_APK_HOSTS.
    const HOSTS: &[&str] = &["api.example.com", "www.example.com", "files.example.com"];

    fn ok(raw: &str) -> bool {
        tauri::Url::parse(raw.trim()).is_ok_and(|u| is_official_with(&u, HOSTS))
    }

    #[test]
    fn versions_compared_by_their_numbers() {
        assert!(is_newer("0.3.1", "0.3.0"));
        assert!(is_newer("0.3.10", "0.3.9"));
        assert!(is_newer("1.0.0", "0.99.99"));
        assert!(is_newer("0.3.0", "0.3.0-beta.1"));
        assert!(!is_newer("0.3.0", "0.3.0"), "the same version");
        assert!(!is_newer("0.2.58", "0.3.0"), "an older one");
        assert!(!is_newer("0.3.0-beta.1", "0.3.0"));
        assert!(!is_newer("abc", "0.3.0"));
    }

    #[test]
    fn version_safe_in_a_file_name() {
        assert_eq!(safe_version("0.3.1"), Some("0.3.1"));
        assert_eq!(safe_version("0.3.1-beta.2+7"), Some("0.3.1-beta.2+7"));
        assert_eq!(safe_version("../../x"), None);
        assert_eq!(safe_version("0.3/1"), None);
        assert_eq!(safe_version(".."), None);
        assert_eq!(safe_version(""), None);
        assert_eq!(safe_version(&"9".repeat(33)), None);
    }

    #[test]
    fn official_hosts_in_https() {
        assert!(ok("https://api.example.com/v1/updates/files/Kaona.Player_0.3.0_android-aarch64.apk"));
        assert!(ok("https://www.example.com/files/a.apk"));
        assert!(ok("https://files.example.com/files/a.apk"));
        assert!(ok("https://API.example.com/a.apk"), "a host is not case-sensitive");
        assert!(ok("https://api.example.com:443/a.apk"), "the default port, written");
    }

    #[test]
    fn anything_else_refused() {
        assert!(!ok("http://api.example.com/a.apk"), "plain http");
        assert!(!ok("https://evil.example/a.apk"));
        assert!(!ok("https://example.com/a.apk"));
        assert!(!ok("https://api.example.com.evil.example/a.apk"));
        assert!(!ok("https://evil-api.example.com/a.apk"));
        assert!(!ok("https://x.api.example.com/a.apk"), "no sub-domain");
        assert!(!ok("https://api.example.com@evil.example/a.apk"), "user info trick");
        assert!(!ok("https://user:pw@api.example.com/a.apk"));
        assert!(!ok("https://api.example.com:8443/a.apk"), "another port");
        assert!(!ok("file:///sdcard/a.apk"));
        assert!(!ok("content://downloads/a.apk"));
        assert!(!ok("//api.example.com/a.apk"));
        assert!(!ok(""));
    }

    #[test]
    fn nothing_without_configuration() {
        let u = tauri::Url::parse("https://api.example.com/a.apk").unwrap();
        assert!(!is_official_with(&u, &[]));
        assert!(split_hosts("").is_empty());
        assert_eq!(split_hosts(" api.example.com , ,www.example.com "), ["api.example.com", "www.example.com"]);
    }
}
