//! Windows pieces shared by the helper and the app: named objects, the settings files and the Run entry.

use std::path::PathBuf;

use windows_sys::Win32::Foundation::{CloseHandle, ERROR_SUCCESS, HANDLE};
use windows_sys::Win32::System::Registry::{
    HKEY_CURRENT_USER, REG_SZ, RRF_RT_REG_SZ, RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW,
};
use windows_sys::Win32::System::Threading::{EVENT_MODIFY_STATE, OpenEventW, OpenMutexW, SetEvent};

use super::shortcut::{DEFAULT, Shortcut};

/// Held by the running helper; its existence means "the shortcut is being listened for".
pub const HELPER_MUTEX: &str = "Local\\DuraFormatShotHelper";
pub const RELOAD_EVENT: &str = "Local\\DuraFormatShotReload";
pub const QUIT_EVENT: &str = "Local\\DuraFormatShotQuit";

const RUN_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const RUN_VALUE: &str = "Dura Format Screenshot";
pub const HELPER_ARG: &str = "--shot-helper";

const SYNCHRONIZE: u32 = 0x0010_0000;

pub fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Closes a handle when dropped, so every early return cleans up.
pub struct Owned(pub HANDLE);

impl Drop for Owned {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: the handle was returned by a Create/Open call and is closed exactly once.
            unsafe { CloseHandle(self.0) };
        }
    }
}

pub fn helper_running() -> bool {
    let name = wide(HELPER_MUTEX);
    // SAFETY: valid NUL-terminated name; the handle is closed by Owned.
    let h = Owned(unsafe { OpenMutexW(SYNCHRONIZE, 0, name.as_ptr()) });
    !h.0.is_null()
}

/// Sets a named event the helper waits on; false if no helper is listening.
pub fn signal(event: &str) -> bool {
    let name = wide(event);
    // SAFETY: valid NUL-terminated name; the handle is closed by Owned.
    let h = Owned(unsafe { OpenEventW(EVENT_MODIFY_STATE, 0, name.as_ptr()) });
    // SAFETY: h is a valid event handle when not null.
    !h.0.is_null() && unsafe { SetEvent(h.0) } != 0
}

/// `%LOCALAPPDATA%\com.duraformat.desktop\screenshot`, the app's own data folder.
pub fn settings_dir() -> Option<PathBuf> {
    let base = std::env::var_os("LOCALAPPDATA")?;
    Some(
        PathBuf::from(base)
            .join("com.duraformat.desktop")
            .join("screenshot"),
    )
}

/// The chosen shortcut; the default when none was saved or the file is unreadable.
pub fn read_shortcut() -> Shortcut {
    settings_dir()
        .and_then(|d| std::fs::read_to_string(d.join("shortcut.txt")).ok())
        .and_then(|s| Shortcut::parse(s.trim()).ok())
        .unwrap_or_else(|| Shortcut::parse(DEFAULT).expect("the default shortcut is valid"))
}

pub fn write_shortcut(s: &Shortcut) -> Result<(), String> {
    let dir = settings_dir().ok_or("LOCALAPPDATA is not set")?;
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("could not create {}: {e}", dir.display()))?;
    std::fs::write(dir.join("shortcut.txt"), s.label())
        .map_err(|e| format!("could not save the shortcut: {e}"))
}

/// What the helper last managed: "ok Alt+A" or "taken Alt+A" (another app holds that shortcut).
pub fn write_status(ok: bool, s: &Shortcut) {
    let Some(dir) = settings_dir() else { return };
    let text = format!("{} {}", if ok { "ok" } else { "taken" }, s.label());
    if let Err(err) =
        std::fs::create_dir_all(&dir).and_then(|_| std::fs::write(dir.join("status.txt"), text))
    {
        eprintln!("could not write the screenshot status: {err}");
    }
}

pub fn read_status() -> Option<(bool, String)> {
    let text = std::fs::read_to_string(settings_dir()?.join("status.txt")).ok()?;
    let (state, label) = text.trim().split_once(' ')?;
    Some((state == "ok", label.to_string()))
}

fn helper_command() -> Result<String, String> {
    let exe = std::env::current_exe().map_err(|e| format!("could not find the app: {e}"))?;
    Ok(format!("\"{}\" {HELPER_ARG}", exe.display()))
}

/// Whether the helper starts with Windows (the user turned the shortcut on).
pub fn run_entry() -> Option<String> {
    let (key, value) = (wide(RUN_KEY), wide(RUN_VALUE));
    let mut buf = vec![0u16; 1024];
    let mut size = (buf.len() * 2) as u32;
    // SAFETY: buffers are valid for the sizes given; RRF_RT_REG_SZ guarantees a NUL-terminated string.
    let rc = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            key.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_SZ,
            std::ptr::null_mut(),
            buf.as_mut_ptr().cast(),
            &mut size,
        )
    };
    if rc != ERROR_SUCCESS {
        return None;
    }
    let len = (size as usize / 2).saturating_sub(1);
    Some(String::from_utf16_lossy(&buf[..len]))
}

pub fn set_run_entry(on: bool) -> Result<(), String> {
    let (key, value) = (wide(RUN_KEY), wide(RUN_VALUE));
    if !on {
        // SAFETY: valid NUL-terminated strings.
        let rc = unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), value.as_ptr()) };
        // Already absent counts as done.
        return if rc == ERROR_SUCCESS || rc == 2 {
            Ok(())
        } else {
            Err(format!("could not remove the start-up entry ({rc})"))
        };
    }
    let data = wide(&helper_command()?);
    // SAFETY: data is a NUL-terminated UTF-16 string of the given byte length.
    let rc = unsafe {
        RegSetKeyValueW(
            HKEY_CURRENT_USER,
            key.as_ptr(),
            value.as_ptr(),
            REG_SZ,
            data.as_ptr().cast(),
            (data.len() * 2) as u32,
        )
    };
    if rc == ERROR_SUCCESS {
        Ok(())
    } else {
        Err(format!("could not add the start-up entry ({rc})"))
    }
}

/// The Run entry points at this copy of the app (it may have been installed somewhere else since).
pub fn run_entry_current() -> bool {
    match (run_entry(), helper_command()) {
        (Some(entry), Ok(cmd)) => entry.eq_ignore_ascii_case(&cmd),
        _ => false,
    }
}

/// The full path of a process's program file, or None if it cannot be read.
fn process_exe(pid: u32) -> Option<PathBuf> {
    use windows_sys::Win32::System::Threading::{
        OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
        QueryFullProcessImageNameW,
    };
    // SAFETY: plain call; the handle is closed by Owned.
    let h = Owned(unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) });
    if h.0.is_null() {
        return None;
    }
    let mut buf = vec![0u16; 32_768];
    let mut len = buf.len() as u32;
    // SAFETY: buf holds len UTF-16 units; len is updated to the length written.
    if unsafe { QueryFullProcessImageNameW(h.0, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut len) }
        == 0
    {
        return None;
    }
    Some(PathBuf::from(String::from_utf16_lossy(
        &buf[..len as usize],
    )))
}

struct Editors {
    exe: PathBuf,
    own: u32,
    found: Vec<windows_sys::Win32::Foundation::HWND>,
}

unsafe extern "system" fn each_editor(
    hwnd: windows_sys::Win32::Foundation::HWND,
    lparam: windows_sys::Win32::Foundation::LPARAM,
) -> i32 {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowTextW, GetWindowThreadProcessId};
    // SAFETY: lparam is the &mut Editors passed to EnumWindows, alive for the whole enumeration; the
    // buffers are locals of the given sizes.
    unsafe {
        let e = &mut *(lparam as *mut Editors);
        let mut title = [0u16; 16];
        let n = GetWindowTextW(hwnd, title.as_mut_ptr(), title.len() as i32);
        if String::from_utf16_lossy(&title[..n.max(0) as usize]) != "Screenshot" {
            return 1;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid != e.own && process_exe(pid).is_some_and(|p| p.eq(&e.exe)) {
            e.found.push(hwnd);
        }
        1
    }
}

/// Asks the screenshot editors of other copies of this program to close (a newer capture replaces them).
/// Only windows titled "Screenshot" of this same program file are touched.
pub fn close_other_editors() {
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, PostMessageW, WM_CLOSE};
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let mut editors = Editors {
        exe,
        own: std::process::id(),
        found: Vec::new(),
    };
    // SAFETY: the callback only uses `editors` during this call.
    unsafe { EnumWindows(Some(each_editor), &mut editors as *mut Editors as isize) };
    for hwnd in editors.found {
        // SAFETY: posting a message to a window handle is safe even if it has closed since.
        unsafe { PostMessageW(hwnd, WM_CLOSE, 0, 0) };
    }
}

pub fn start_helper() -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const DETACHED_PROCESS: u32 = 0x0000_0008;
    let exe = std::env::current_exe().map_err(|e| format!("could not find the app: {e}"))?;
    std::process::Command::new(exe)
        .arg(HELPER_ARG)
        .creation_flags(DETACHED_PROCESS)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("could not start the screenshot helper: {e}"))
}
