// Auto-Hz du PC : pendant une lecture sur un écran qui n'est pas l'écran principal (la télé), l'écran
// principal prend la fréquence de cet écran, puis retrouve la sienne à la fin.
//
// Windows rythme les fenêtres sur l'écran principal. Avec un bureau à 144 Hz et une télé à 120 Hz, le
// lecteur posé sur la télé recevait 144 images par seconde pour un écran qui en affiche 120 (mesuré le
// 11 nov. : 1 111 images en retard en 70 s ; plus aucune une fois l'écran principal à 120 Hz).
//
// Le changement n'est pas enregistré dans Windows : `restore_now` rappelle le réglage enregistré, et il
// revient de lui-même à la fermeture de session si l'appli s'arrête mal.

#[cfg(windows)]
mod imp {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Mutex;
    use std::time::Duration;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Gdi::{
        ChangeDisplaySettingsExW, EnumDisplayDevicesW, EnumDisplaySettingsW, GetMonitorInfoW, MonitorFromWindow,
        CDS_TYPE, DEVMODEW, DEVMODE_FIELD_FLAGS, DISPLAY_DEVICEW, DISPLAY_DEVICE_PRIMARY_DEVICE,
        DISP_CHANGE_SUCCESSFUL, DM_DISPLAYFREQUENCY, DM_PELSHEIGHT, DM_PELSWIDTH, ENUM_CURRENT_SETTINGS,
        ENUM_DISPLAY_SETTINGS_MODE, MONITORINFO, MONITORINFOEXW, MONITOR_DEFAULTTONEAREST,
    };

    /// L'écran principal dont la fréquence a été changée, tant que la lecture dure.
    struct Aligned {
        device: Vec<u16>,
        original_hz: u32,
        hz: u32,
    }

    static ALIGNED: Mutex<Option<Aligned>> = Mutex::new(None);
    /// Chaque lecture et chaque arrêt avancent ce compteur : un retour différé qui n'est plus le dernier
    /// événement ne fait rien (un épisode qui s'enchaîne ne fait pas clignoter l'écran deux fois).
    static GENERATION: AtomicU64 = AtomicU64::new(0);

    fn blank() -> DEVMODEW {
        DEVMODEW { dmSize: std::mem::size_of::<DEVMODEW>() as u16, ..Default::default() }
    }

    fn current(device: &[u16]) -> Option<DEVMODEW> {
        let mut dm = blank();
        unsafe { EnumDisplaySettingsW(PCWSTR(device.as_ptr()), ENUM_CURRENT_SETTINGS, &mut dm) }
            .as_bool()
            .then_some(dm)
    }

    /// L'écran propose-t-il cette fréquence, à sa définition du moment ?
    fn supports(device: &[u16], like: &DEVMODEW, hz: u32) -> bool {
        let mut i = 0u32;
        loop {
            let mut dm = blank();
            if !unsafe { EnumDisplaySettingsW(PCWSTR(device.as_ptr()), ENUM_DISPLAY_SETTINGS_MODE(i), &mut dm) }.as_bool() {
                return false;
            }
            if dm.dmPelsWidth == like.dmPelsWidth && dm.dmPelsHeight == like.dmPelsHeight && dm.dmDisplayFrequency == hz {
                return true;
            }
            i += 1;
        }
    }

    fn primary_device() -> Option<Vec<u16>> {
        let mut i = 0u32;
        loop {
            let mut dd = DISPLAY_DEVICEW { cb: std::mem::size_of::<DISPLAY_DEVICEW>() as u32, ..Default::default() };
            if !unsafe { EnumDisplayDevicesW(PCWSTR::null(), i, &mut dd, 0) }.as_bool() {
                return None;
            }
            if dd.StateFlags.0 & DISPLAY_DEVICE_PRIMARY_DEVICE.0 != 0 {
                return Some(dd.DeviceName.to_vec());
            }
            i += 1;
        }
    }

    /// L'écran qui porte la fenêtre (son nom « \\.\DISPLAY3 »), et s'il est l'écran principal.
    fn window_device(hwnd: isize) -> Option<(Vec<u16>, bool)> {
        unsafe {
            let monitor = MonitorFromWindow(HWND(hwnd as *mut core::ffi::c_void), MONITOR_DEFAULTTONEAREST);
            let mut info = MONITORINFOEXW::default();
            info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
            if !GetMonitorInfoW(monitor, &mut info as *mut MONITORINFOEXW as *mut MONITORINFO).as_bool() {
                return None;
            }
            // MONITORINFOF_PRIMARY = 1
            Some((info.szDevice.to_vec(), info.monitorInfo.dwFlags & 1 != 0))
        }
    }

    fn set_frequency(device: &[u16], mode: &DEVMODEW, hz: u32) -> bool {
        let mut wanted = *mode;
        wanted.dmDisplayFrequency = hz;
        wanted.dmFields = DEVMODE_FIELD_FLAGS(DM_DISPLAYFREQUENCY.0 | DM_PELSWIDTH.0 | DM_PELSHEIGHT.0);
        // CDS_TYPE(0) : changement « dynamique », pas écrit dans le registre.
        let result = unsafe { ChangeDisplaySettingsExW(PCWSTR(device.as_ptr()), Some(&wanted), None, CDS_TYPE(0), None) };
        result == DISP_CHANGE_SUCCESSFUL
    }

    /// Au début d'une lecture. Rend la fréquence posée sur l'écran principal, ou 0 si rien n'a changé.
    pub fn align(hwnd: isize) -> u32 {
        GENERATION.fetch_add(1, Ordering::SeqCst);
        let Ok(mut aligned) = ALIGNED.lock() else {
            return 0;
        };
        if let Some(a) = aligned.as_ref() {
            return a.hz;
        }
        let Some((device, is_primary)) = window_device(hwnd) else {
            return 0;
        };
        if is_primary {
            return 0;
        }
        let (Some(screen), Some(primary)) = (current(&device), primary_device()) else {
            return 0;
        };
        let Some(desk) = current(&primary) else {
            return 0;
        };
        let hz = screen.dmDisplayFrequency;
        if hz < 23 || desk.dmDisplayFrequency == hz {
            return 0;
        }
        // Windows note 119 pour 119,88 Hz et 59 pour 59,94 : la valeur voisine convient si la même manque.
        let Some(target) = [hz, hz + 1, hz - 1]
            .into_iter()
            .find(|&f| f != desk.dmDisplayFrequency && supports(&primary, &desk, f))
        else {
            return 0;
        };
        if !set_frequency(&primary, &desk, target) {
            return 0;
        }
        *aligned = Some(Aligned { device: primary, original_hz: desk.dmDisplayFrequency, hz: target });
        target
    }

    /// La fréquence posée sur l'écran principal pour la lecture en cours, ou 0.
    pub fn aligned_hz() -> u32 {
        ALIGNED.lock().ok().and_then(|a| a.as_ref().map(|a| a.hz)).unwrap_or(0)
    }

    /// L'écran principal retrouve tout de suite sa fréquence (sortie de l'appli).
    pub fn restore_now() {
        GENERATION.fetch_add(1, Ordering::SeqCst);
        let Ok(mut aligned) = ALIGNED.lock() else {
            return;
        };
        let Some(a) = aligned.take() else {
            return;
        };
        // Le réglage enregistré dans Windows revient : le nôtre n'y a jamais été écrit.
        let reset = unsafe { ChangeDisplaySettingsExW(PCWSTR(a.device.as_ptr()), None, None, CDS_TYPE(0), None) };
        let back = current(&a.device).map(|d| d.dmDisplayFrequency).unwrap_or(0);
        if reset != DISP_CHANGE_SUCCESSFUL || back != a.original_hz {
            if let Some(mode) = current(&a.device) {
                let _ = set_frequency(&a.device, &mode, a.original_hz);
            }
        }
    }

    /// À l'arrêt d'une lecture : le retour attend quatre secondes, au cas où un épisode s'enchaîne.
    pub fn restore_later() {
        if aligned_hz() == 0 {
            return;
        }
        let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(4));
            if GENERATION.load(Ordering::SeqCst) == generation {
                restore_now();
            }
        });
    }
}

#[cfg(windows)]
pub use imp::{align, aligned_hz, restore_later, restore_now};

#[cfg(not(windows))]
pub fn align(_hwnd: isize) -> u32 {
    0
}
#[cfg(not(windows))]
pub fn aligned_hz() -> u32 {
    0
}
#[cfg(not(windows))]
pub fn restore_now() {}
#[cfg(not(windows))]
pub fn restore_later() {}
