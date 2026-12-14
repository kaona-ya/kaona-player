// « Lire sur la TV » : la télé LG passe sur l'entrée de la box ; les fenêtres du PC affichées sur
// cet écran deviennent invisibles (Windows garde l'écran branché). On les ramène sur l'écran principal
// (l'écran du bureau), à la même place relative, maximisées si elles l'étaient.

#[cfg(windows)]
pub(crate) mod imp {
    use windows::core::BOOL;
    use windows::Win32::Devices::Display::{
        DisplayConfigGetDeviceInfo, GetDisplayConfigBufferSizes, QueryDisplayConfig,
        DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME, DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME,
        DISPLAYCONFIG_DEVICE_INFO_HEADER, DISPLAYCONFIG_MODE_INFO, DISPLAYCONFIG_PATH_INFO,
        DISPLAYCONFIG_SOURCE_DEVICE_NAME, DISPLAYCONFIG_TARGET_DEVICE_NAME, QDC_ONLY_ACTIVE_PATHS,
    };
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, MonitorFromWindow, HDC, HMONITOR, MONITORINFO,
        MONITORINFOEXW, MONITOR_DEFAULTTONULL,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindow, GetWindowLongPtrW, GetWindowPlacement, GetWindowTextLengthW,
        IsWindowVisible, IsZoomed, SetWindowPos, ShowWindow, GWL_EXSTYLE, GW_OWNER, MONITORINFOF_PRIMARY,
        SWP_NOACTIVATE, SWP_NOZORDER, SW_RESTORE, SW_SHOWMAXIMIZED, WINDOWPLACEMENT,
        WS_EX_TOOLWINDOW,
    };

    fn wide_to_string(w: &[u16]) -> String {
        let end = w.iter().position(|&c| c == 0).unwrap_or(w.len());
        String::from_utf16_lossy(&w[..end])
    }

    /// Le nom GDI (« \\.\DISPLAY2 ») de l'écran dont le nom contient `hint` (« LG TV »).
    fn gdi_name_of(hint: &str) -> Option<String> {
        unsafe {
            let (mut np, mut nm) = (0u32, 0u32);
            if GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut np, &mut nm).is_err() {
                return None;
            }
            let mut paths = vec![DISPLAYCONFIG_PATH_INFO::default(); np as usize];
            let mut modes = vec![DISPLAYCONFIG_MODE_INFO::default(); nm as usize];
            if QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &mut np, paths.as_mut_ptr(), &mut nm, modes.as_mut_ptr(), None).is_err() {
                return None;
            }
            let hint = hint.to_lowercase();
            for p in paths.iter().take(np as usize) {
                let mut target = DISPLAYCONFIG_TARGET_DEVICE_NAME::default();
                target.header = DISPLAYCONFIG_DEVICE_INFO_HEADER {
                    r#type: DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME,
                    size: std::mem::size_of::<DISPLAYCONFIG_TARGET_DEVICE_NAME>() as u32,
                    adapterId: p.targetInfo.adapterId,
                    id: p.targetInfo.id,
                };
                if DisplayConfigGetDeviceInfo(&mut target.header) != 0 {
                    continue;
                }
                let name = wide_to_string(&target.monitorFriendlyDeviceName).to_lowercase();
                if !name.contains(&hint) {
                    continue;
                }
                let mut source = DISPLAYCONFIG_SOURCE_DEVICE_NAME::default();
                source.header = DISPLAYCONFIG_DEVICE_INFO_HEADER {
                    r#type: DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME,
                    size: std::mem::size_of::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>() as u32,
                    adapterId: p.sourceInfo.adapterId,
                    id: p.sourceInfo.id,
                };
                if DisplayConfigGetDeviceInfo(&mut source.header) == 0 {
                    return Some(wide_to_string(&source.viewGdiDeviceName));
                }
            }
            None
        }
    }

    struct Monitors {
        gdi: String,
        tv: Option<(HMONITOR, RECT)>,
        primary: Option<RECT>,
    }

    unsafe extern "system" fn monitor_cb(hmon: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> BOOL {
        let m = &mut *(data.0 as *mut Monitors);
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        if GetMonitorInfoW(hmon, &mut info as *mut MONITORINFOEXW as *mut MONITORINFO).as_bool() {
            if info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY != 0 {
                m.primary = Some(info.monitorInfo.rcWork);
            }
            if wide_to_string(&info.szDevice).eq_ignore_ascii_case(&m.gdi) {
                m.tv = Some((hmon, info.monitorInfo.rcWork));
            }
        }
        BOOL(1)
    }

    struct Windows {
        tv: HMONITOR,
        list: Vec<HWND>,
    }

    unsafe extern "system" fn window_cb(hwnd: HWND, data: LPARAM) -> BOOL {
        let w = &mut *(data.0 as *mut Windows);
        // Les vraies fenêtres : visibles, sans propriétaire, avec un titre, pas des palettes d'outils.
        let owned = GetWindow(hwnd, GW_OWNER).map(|o| !o.is_invalid()).unwrap_or(false);
        let tool = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0 != 0;
        if IsWindowVisible(hwnd).as_bool() && !owned && !tool && GetWindowTextLengthW(hwnd) > 0 {
            if MonitorFromWindow(hwnd, MONITOR_DEFAULTTONULL) == w.tv {
                w.list.push(hwnd);
            }
        }
        BOOL(1)
    }

    pub fn move_off(hint: &str) -> Result<u32, String> {
        let gdi = gdi_name_of(hint).ok_or_else(|| format!("aucun écran « {hint} » branché"))?;
        let mut mons = Monitors { gdi, tv: None, primary: None };
        unsafe {
            let _ = EnumDisplayMonitors(None, None, Some(monitor_cb), LPARAM(&mut mons as *mut Monitors as isize));
        }
        let (tv, from) = mons.tv.ok_or("écran de la télé introuvable")?;
        let to = mons.primary.ok_or("écran principal introuvable")?;
        if from == to {
            return Ok(0); // la télé est l'écran principal : rien à faire
        }
        let mut wins = Windows { tv, list: Vec::new() };
        unsafe {
            let _ = EnumWindows(Some(window_cb), LPARAM(&mut wins as *mut Windows as isize));
        }
        let (fw, fh) = ((from.right - from.left).max(1), (from.bottom - from.top).max(1));
        let (tw, th) = (to.right - to.left, to.bottom - to.top);
        let mut moved = 0;
        for hwnd in wins.list {
            unsafe {
                let mut wp = WINDOWPLACEMENT { length: std::mem::size_of::<WINDOWPLACEMENT>() as u32, ..Default::default() };
                if GetWindowPlacement(hwnd, &mut wp).is_err() {
                    continue;
                }
                let was_max = wp.showCmd == SW_SHOWMAXIMIZED.0 as u32 || IsZoomed(hwnd).as_bool();
                let r = wp.rcNormalPosition;
                let (left, top, w, h) = if was_max || (r.right - r.left) * 10 >= fw * 9 {
                    // Agrandie (ou presque aussi grande que la télé) : une fenêtre normale au centre de
                    // l'écran principal, 70 % de sa taille (pas agrandie : Lucas, 6 nov.).
                    let (w, h) = (tw * 7 / 10, th * 7 / 10);
                    (to.left + (tw - w) / 2, to.top + (th - h) / 2, w, h)
                } else {
                    // Même place relative, taille gardée (réduite si l'écran principal est plus petit).
                    let w = (r.right - r.left).min(tw);
                    let h = (r.bottom - r.top).min(th);
                    let rx = (r.left - from.left) as i64 * tw as i64 / fw as i64;
                    let ry = (r.top - from.top) as i64 * th as i64 / fh as i64;
                    (to.left + (rx as i32).clamp(0, (tw - w).max(0)), to.top + (ry as i32).clamp(0, (th - h).max(0)), w, h)
                };
                // Une fenêtre agrandie ne change pas d'écran par sa « place normale » : on la rend normale.
                if was_max {
                    let _ = ShowWindow(hwnd, SW_RESTORE);
                }
                let ok = SetWindowPos(hwnd, None, left, top, w, h, SWP_NOZORDER | SWP_NOACTIVATE).is_ok();
                if ok && MonitorFromWindow(hwnd, MONITOR_DEFAULTTONULL) != tv {
                    moved += 1;
                }
            }
        }
        Ok(moved)
    }
}

/// Ramène sur l'écran principal les fenêtres de l'écran dont le nom contient `hint` (« LG TV »).
/// Rend le nombre de fenêtres déplacées.
#[tauri::command]
pub async fn move_windows_off_screen(hint: String) -> Result<u32, String> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || imp::move_off(&hint))
            .await
            .map_err(|e| e.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = hint;
        Ok(0)
    }
}
