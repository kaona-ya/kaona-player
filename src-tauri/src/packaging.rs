//! Distribution channel of the app: a direct installer (NSIS, `.dmg`, `.deb`, `.AppImage`, the Android
//! `.apk`) or the MSIX package of the Microsoft Store (a-lire/store-msix-kaona-player.md).
//!
//! In an MSIX package the Store installs the updates: the built-in updater (update.rs) refuses before
//! it asks kaona-api anything, and « Démarrer avec Windows » (startup.rs) is off, since the Run key
//! would point under `WindowsApps`, a path that changes with each version.
//! The same architecture as Kaona Frame's (kaona-darkroom 864d9a6).

/// Channel of an install by a direct installer.
pub const CHANNEL_DIRECT: &str = "direct";
/// Channel of an MSIX package (the Microsoft Store, or a `.msix` installed by hand).
pub const CHANNEL_MSIX: &str = "msix";

/// True when the process runs with an MSIX package identity.
///
/// `GetCurrentPackageFullName` gives `APPMODEL_ERROR_NO_PACKAGE` (15700) outside a package, and
/// `ERROR_INSUFFICIENT_BUFFER` (122) when the process has an identity (a buffer of size 0 only asks
/// for the length of the name).
pub fn is_msix_packaged() -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::sync::OnceLock;
        static PACKAGED: OnceLock<bool> = OnceLock::new();
        *PACKAGED.get_or_init(|| {
            #[link(name = "kernel32")]
            extern "system" {
                fn GetCurrentPackageFullName(package_full_name_length: *mut u32, package_full_name: *mut u16) -> i32;
            }
            let mut len: u32 = 0;
            // SAFETY: a null buffer with a length of 0 is the documented way to ask for the length only.
            let rc = unsafe { GetCurrentPackageFullName(&mut len, std::ptr::null_mut()) };
            packaged_from(rc)
        })
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

/// What `GetCurrentPackageFullName` (buffer of size 0) answers inside a package.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn packaged_from(rc: i32) -> bool {
    const ERROR_SUCCESS: i32 = 0;
    const ERROR_INSUFFICIENT_BUFFER: i32 = 122;
    rc == ERROR_INSUFFICIENT_BUFFER || rc == ERROR_SUCCESS
}

/// The current distribution channel (`"msix"` or `"direct"`), for `platform_info`.
pub fn distribution_channel() -> &'static str {
    channel(is_msix_packaged())
}

fn channel(packaged: bool) -> &'static str {
    if packaged {
        CHANNEL_MSIX
    } else {
        CHANNEL_DIRECT
    }
}

/// The error of update_check and update_install in an MSIX package.
#[cfg(any(desktop, test))]
pub const MSIX_UPDATE_REFUSED: &str =
    "Updated by the Microsoft Store: the built-in updater is off in the MSIX package.";

/// The error of autostart_set and of the television's watcher in an MSIX package.
pub const MSIX_STARTUP_REFUSED: &str =
    "Launch at startup is not available in the Microsoft Store version: use Windows Settings > Apps > Startup.";

/// Err when the updater must not run (MSIX), before any request.
#[cfg(desktop)]
pub fn guard_updater() -> Result<(), String> {
    guard_updater_for(is_msix_packaged())
}

#[cfg(any(desktop, test))]
fn guard_updater_for(packaged: bool) -> Result<(), String> {
    if packaged {
        Err(MSIX_UPDATE_REFUSED.into())
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_process_is_not_packaged() {
        // `cargo test` never runs inside an MSIX package.
        assert!(!is_msix_packaged());
        assert_eq!(distribution_channel(), CHANNEL_DIRECT);
        assert!(guard_updater_for(is_msix_packaged()).is_ok());
    }

    #[test]
    fn package_answers() {
        assert!(packaged_from(122));
        assert!(packaged_from(0));
        assert!(!packaged_from(15700));
    }

    #[test]
    fn msix_refuses_updates() {
        assert_eq!(channel(true), CHANNEL_MSIX);
        assert_eq!(channel(false), CHANNEL_DIRECT);
        assert_eq!(guard_updater_for(true), Err(MSIX_UPDATE_REFUSED.to_string()));
        assert_eq!(guard_updater_for(false), Ok(()));
    }
}
