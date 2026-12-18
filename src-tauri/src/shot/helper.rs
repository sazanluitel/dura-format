//! The small background helper (`dura-format.exe --shot-helper`): no window and no web view. It listens
//! for the screenshot shortcut, captures the monitor under the mouse the moment it is pressed, and hands
//! the picture to the app through shared memory that only this Windows user can open.

use std::ffi::c_void;
use std::time::{Duration, Instant};

use windows_sys::Win32::Foundation::{
    ERROR_ALREADY_EXISTS, GetLastError, HWND, INVALID_HANDLE_VALUE, LPARAM, POINT, RECT,
    WAIT_OBJECT_0, WAIT_TIMEOUT,
};
use windows_sys::Win32::Graphics::Dwm::{
    DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute,
};
use windows_sys::Win32::Graphics::Gdi::{
    BITMAPINFO, BITMAPINFOHEADER, BitBlt, CAPTUREBLT, CreateCompatibleDC, CreateDIBSection,
    DIB_RGB_COLORS, DeleteDC, DeleteObject, GetDC, GetMonitorInfoW, MONITOR_DEFAULTTONEAREST,
    MONITORINFO, MonitorFromPoint, ReleaseDC, SRCCOPY, SelectObject,
};
use windows_sys::Win32::System::Memory::{
    CreateFileMappingW, FILE_MAP_WRITE, MapViewOfFile, PAGE_READWRITE, UnmapViewOfFile,
};
use windows_sys::Win32::System::Threading::{CreateEventW, CreateMutexW};
use windows_sys::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, GetDpiForMonitor, MDT_EFFECTIVE_DPI,
    SetProcessDpiAwarenessContext,
};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    MOD_NOREPEAT, RegisterHotKey, UnregisterHotKey,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GWL_EXSTYLE, GetCursorPos, GetWindowLongW, GetWindowRect, IsIconic,
    IsWindowVisible, MSG, MsgWaitForMultipleObjects, PM_REMOVE, PeekMessageW, QS_ALLINPUT,
    WM_HOTKEY, WM_QUIT, WS_EX_TRANSPARENT,
};

use super::frame::{self, NAME_PREFIX};
use super::shortcut::Shortcut;
use super::win::{self, Owned, wide};

const HOTKEY_ID: i32 = 1;
/// A capture the app never picked up is dropped after this, so a screen picture never lingers in memory.
const HANDOFF_TIMEOUT: Duration = Duration::from_secs(60);
const MAX_WINDOWS: usize = 512;

/// A capture waiting for the app: the shared memory and the event the app sets once it has copied it.
struct Handoff {
    _mapping: Owned,
    taken: Owned,
    since: Instant,
}

pub fn run() {
    let mutex_name = wide(win::HELPER_MUTEX);
    // SAFETY: valid name; the mutex is held for the life of the process.
    let _mutex = Owned(unsafe { CreateMutexW(std::ptr::null(), 1, mutex_name.as_ptr()) });
    // SAFETY: plain call, no arguments.
    if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
        return;
    }
    // Physical pixels everywhere, so captures are sharp on scaled screens.
    // SAFETY: plain call; failing only means an older Windows, where captures are still correct at 100%.
    unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };

    let (reload_name, quit_name) = (wide(win::RELOAD_EVENT), wide(win::QUIT_EVENT));
    // SAFETY: valid names; auto-reset events, closed by Owned.
    let reload = Owned(unsafe { CreateEventW(std::ptr::null(), 0, 0, reload_name.as_ptr()) });
    let quit = Owned(unsafe { CreateEventW(std::ptr::null(), 0, 0, quit_name.as_ptr()) });
    if reload.0.is_null() || quit.0.is_null() {
        eprintln!("the screenshot helper could not create its events");
        return;
    }

    let mut registered = register(&win::read_shortcut());
    let mut pending: Option<Handoff> = None;
    let mut count = 0u32;
    loop {
        let mut handles = vec![reload.0, quit.0];
        if let Some(p) = &pending {
            handles.push(p.taken.0);
        }
        let wait = pending.as_ref().map_or(u32::MAX, |p| {
            HANDOFF_TIMEOUT
                .saturating_sub(p.since.elapsed())
                .as_millis() as u32
        });
        // SAFETY: handles are valid for the duration of the call.
        let r = unsafe {
            MsgWaitForMultipleObjects(handles.len() as u32, handles.as_ptr(), 0, wait, QS_ALLINPUT)
        };
        if r == WAIT_OBJECT_0 {
            if registered {
                // SAFETY: unregisters this thread's own hotkey.
                unsafe { UnregisterHotKey(std::ptr::null_mut(), HOTKEY_ID) };
            }
            registered = register(&win::read_shortcut());
        } else if r == WAIT_OBJECT_0 + 1 {
            break;
        } else if pending.is_some() && (r == WAIT_OBJECT_0 + 2 || r == WAIT_TIMEOUT) {
            // Picked up by the app, or never: release the picture either way.
            pending = None;
        } else if r == WAIT_OBJECT_0 + handles.len() as u32 {
            let mut msg: MSG = unsafe { std::mem::zeroed() };
            // SAFETY: msg is a valid MSG to fill; this thread's queue only.
            while unsafe { PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_REMOVE) } != 0 {
                if msg.message == WM_QUIT {
                    return;
                }
                if msg.message == WM_HOTKEY && msg.wParam == HOTKEY_ID as usize {
                    count = count.wrapping_add(1);
                    match capture_and_hand_over(count) {
                        Ok(h) => pending = Some(h),
                        Err(err) => eprintln!("screenshot failed: {err}"),
                    }
                }
            }
        } else {
            eprintln!("the screenshot helper stopped waiting unexpectedly ({r})");
            break;
        }
    }
    if registered {
        // SAFETY: unregisters this thread's own hotkey.
        unsafe { UnregisterHotKey(std::ptr::null_mut(), HOTKEY_ID) };
    }
}

fn register(s: &Shortcut) -> bool {
    // SAFETY: plain call; a failure means another app already holds the shortcut.
    let ok = unsafe {
        RegisterHotKey(
            std::ptr::null_mut(),
            HOTKEY_ID,
            s.modifiers() | MOD_NOREPEAT,
            s.vk,
        )
    } != 0;
    win::write_status(ok, s);
    ok
}

fn capture_and_hand_over(n: u32) -> Result<Handoff, String> {
    let bytes = capture()?;
    let name = format!("{NAME_PREFIX}{}-{n}", std::process::id());
    let wname = wide(&name);
    let len = bytes.len();
    // Default security for a Local\ object: only this user (and the system) can open it.
    // SAFETY: page-file backed mapping of the given size with a valid name.
    let mapping = Owned(unsafe {
        CreateFileMappingW(
            INVALID_HANDLE_VALUE,
            std::ptr::null(),
            PAGE_READWRITE,
            (len as u64 >> 32) as u32,
            len as u32,
            wname.as_ptr(),
        )
    });
    if mapping.0.is_null() {
        return Err("could not share the picture with the app".into());
    }
    // SAFETY: maps the whole mapping, which is exactly len bytes; unmapped right after the copy.
    let view = unsafe { MapViewOfFile(mapping.0, FILE_MAP_WRITE, 0, 0, len) };
    if view.Value.is_null() {
        return Err("could not write the picture for the app".into());
    }
    // SAFETY: view points to at least len writable bytes that do not overlap `bytes`.
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), view.Value.cast::<u8>(), len);
        UnmapViewOfFile(view);
    }
    let taken_name = wide(&format!("{name}-taken"));
    // SAFETY: valid name; auto-reset event closed by Owned.
    let taken = Owned(unsafe { CreateEventW(std::ptr::null(), 0, 0, taken_name.as_ptr()) });
    if taken.0.is_null() {
        return Err("could not wait for the app".into());
    }
    let exe = std::env::current_exe().map_err(|e| format!("could not find the app: {e}"))?;
    // A running app gets the name from this second launch (single instance) and opens the editor.
    std::process::Command::new(exe)
        .args(["--screenshot", &name])
        .spawn()
        .map_err(|e| format!("could not start the app: {e}"))?;
    Ok(Handoff {
        _mapping: mapping,
        taken,
        since: Instant::now(),
    })
}

/// The monitor under the mouse, as BGRA, with the frames of the windows on it for click-to-select.
fn capture() -> Result<Vec<u8>, String> {
    let mut pt = POINT { x: 0, y: 0 };
    // SAFETY: pt is a valid POINT to fill.
    unsafe { GetCursorPos(&mut pt) };
    // SAFETY: plain calls with valid out-parameters.
    let monitor = unsafe { MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST) };
    let mut info: MONITORINFO = unsafe { std::mem::zeroed() };
    info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
    if unsafe { GetMonitorInfoW(monitor, &mut info) } == 0 {
        return Err("could not find the screen".into());
    }
    let (mut dpi_x, mut dpi_y) = (96u32, 96u32);
    // SAFETY: valid monitor and out-parameters; on failure the 96 dpi default stays.
    unsafe { GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y) };
    let r = info.rcMonitor;
    let (w, h) = (r.right - r.left, r.bottom - r.top);
    if w <= 0 || h <= 0 {
        return Err("the screen has no size".into());
    }
    let bgra = grab(r.left, r.top, w, h)?;
    let windows = window_frames(&r);
    Ok(frame::encode(
        w as u32, h as u32, dpi_x, r.left, r.top, &windows, &bgra,
    ))
}

fn grab(x: i32, y: i32, w: i32, h: i32) -> Result<Vec<u8>, String> {
    // SAFETY: every GDI object made here is released before returning; `bits` is valid for w*h*4 bytes
    // while the DIB section exists.
    unsafe {
        let screen = GetDC(std::ptr::null_mut());
        if screen.is_null() {
            return Err("could not read the screen".into());
        }
        let mem = CreateCompatibleDC(screen);
        let mut bmi: BITMAPINFO = std::mem::zeroed();
        bmi.bmiHeader = BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            biHeight: -h,
            biPlanes: 1,
            biBitCount: 32,
            ..std::mem::zeroed()
        };
        let mut bits: *mut c_void = std::ptr::null_mut();
        let bmp = CreateDIBSection(
            screen,
            &bmi,
            DIB_RGB_COLORS,
            &mut bits,
            std::ptr::null_mut(),
            0,
        );
        let result = if mem.is_null() || bmp.is_null() || bits.is_null() {
            Err("could not make room for the picture".to_string())
        } else {
            let old = SelectObject(mem, bmp);
            let ok = BitBlt(mem, 0, 0, w, h, screen, x, y, SRCCOPY | CAPTUREBLT) != 0;
            SelectObject(mem, old);
            if ok {
                Ok(std::slice::from_raw_parts(bits.cast::<u8>(), (w * h * 4) as usize).to_vec())
            } else {
                Err("could not copy the screen".to_string())
            }
        };
        if !bmp.is_null() {
            DeleteObject(bmp);
        }
        if !mem.is_null() {
            DeleteDC(mem);
        }
        ReleaseDC(std::ptr::null_mut(), screen);
        result
    }
}

struct Found {
    monitor: RECT,
    rects: Vec<[i32; 4]>,
}

unsafe extern "system" fn each_window(hwnd: HWND, lparam: LPARAM) -> i32 {
    // SAFETY: lparam is the &mut Found passed to EnumWindows, alive for the whole enumeration; hwnd is a
    // window Windows is enumerating, and every out-parameter is a valid local.
    unsafe {
        let found = &mut *(lparam as *mut Found);
        if found.rects.len() >= MAX_WINDOWS {
            return 0;
        }
        if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
            return 1;
        }
        // Click-through overlays (game bars, screen tints) would hide the real windows under them.
        if GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TRANSPARENT != 0 {
            return 1;
        }
        let mut cloaked = 0u32;
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED as u32,
            (&mut cloaked as *mut u32).cast(),
            4,
        );
        if cloaked != 0 {
            return 1;
        }
        let mut r = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        // The visible frame, without the invisible resize border Windows adds around it.
        if DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS as u32,
            (&mut r as *mut RECT).cast(),
            16,
        ) != 0
            && GetWindowRect(hwnd, &mut r) == 0
        {
            return 1;
        }
        let m = found.monitor;
        let (left, top) = (r.left.max(m.left), r.top.max(m.top));
        let (right, bottom) = (r.right.min(m.right), r.bottom.min(m.bottom));
        if right - left >= 8 && bottom - top >= 8 {
            found
                .rects
                .push([left - m.left, top - m.top, right - left, bottom - top]);
        }
        1
    }
}

fn window_frames(monitor: &RECT) -> Vec<[i32; 4]> {
    let mut found = Found {
        monitor: *monitor,
        rects: Vec::new(),
    };
    // SAFETY: the callback only uses `found` during this call.
    unsafe { EnumWindows(Some(each_window), &mut found as *mut Found as LPARAM) };
    found.rects
}

#[cfg(test)]
mod tests {
    use super::{capture, grab};
    use crate::shot::frame;

    #[test]
    fn captures_the_screen_under_the_mouse_with_its_windows() {
        assert_eq!(grab(0, 0, 32, 16).unwrap().len(), 32 * 16 * 4);
        let bytes = capture().unwrap();
        let c = frame::decode(&bytes).unwrap();
        assert!(c.width > 0 && c.height > 0 && c.dpi >= 96);
        for [x, y, w, h] in c.windows {
            assert!(x >= 0 && y >= 0 && w >= 8 && h >= 8);
            assert!(x + w <= c.width as i32 && y + h <= c.height as i32);
        }
    }
}
