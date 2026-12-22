//! Screenshots: on Windows the helper captures (helper.rs); on Linux the desktop's shortcut starts the app,
//! which captures itself (linux.rs). The app shows the editor window over the screen, puts the result on
//! the clipboard, and keeps the shortcut setting.

pub mod frame;
#[cfg(windows)]
pub mod helper;
#[cfg(any(target_os = "linux", test))]
pub mod linux;
pub mod shortcut;
#[cfg(windows)]
mod win;

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

/// The capture waiting for the editor page, and a screenshot waiting to open in the image viewer.
#[derive(Default)]
pub struct ShotState {
    page: Mutex<Option<Vec<u8>>>,
    open: Mutex<Option<(String, Vec<u8>)>>,
    count: Mutex<u32>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// The shared-memory name after `--screenshot`, if this launch is a screenshot hand-over.
pub fn screenshot_arg<I, S>(args: I) -> Option<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut it = args.into_iter();
    while let Some(a) = it.next() {
        if a.as_ref() == "--screenshot" {
            let name = it.next()?;
            return frame::valid_name(name.as_ref()).then(|| name.as_ref().to_string());
        }
    }
    None
}

/// `--screenshot-now` on the command line: the desktop's shortcut asks for a screenshot (Linux).
pub fn now_arg<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter().any(|a| a.as_ref() == "--screenshot-now")
}

/// Captures the screen and opens the editor over it. Runs off the main thread: the capture may wait for
/// the desktop, and building a window there could deadlock.
#[cfg(target_os = "linux")]
pub fn capture_now(app: &AppHandle) -> Result<(), String> {
    let shot = linux::capture()?;
    let payload = frame::page_payload_rgba(shot.width, shot.height, &shot.windows, &shot.rgba)?;
    *lock(&app.state::<ShotState>().page) = Some(payload);
    open_editor(app, shot.x, shot.y, shot.width, shot.height)
}

/// Copies the capture out of the helper's shared memory, tells the helper it may let go, and opens the
/// editor window over that monitor.
#[cfg(windows)]
pub fn receive(app: &AppHandle, name: &str) -> Result<(), String> {
    use win::{Owned, wide};
    use windows_sys::Win32::System::Memory::{
        FILE_MAP_READ, MEMORY_BASIC_INFORMATION, MapViewOfFile, OpenFileMappingW, UnmapViewOfFile,
        VirtualQuery,
    };

    let wname = wide(name);
    // SAFETY: valid name; the handle is closed by Owned.
    let mapping = Owned(unsafe { OpenFileMappingW(FILE_MAP_READ, 0, wname.as_ptr()) });
    if mapping.0.is_null() {
        return Err("the screen picture is no longer available".into());
    }
    // SAFETY: maps the whole mapping read-only; VirtualQuery gives the mapped size, and the slice is only
    // used before UnmapViewOfFile.
    let (payload, x, y, w, h) = unsafe {
        let view = MapViewOfFile(mapping.0, FILE_MAP_READ, 0, 0, 0);
        if view.Value.is_null() {
            return Err("could not read the screen picture".into());
        }
        let mut mbi: MEMORY_BASIC_INFORMATION = std::mem::zeroed();
        let got = VirtualQuery(
            view.Value,
            &mut mbi,
            std::mem::size_of::<MEMORY_BASIC_INFORMATION>(),
        );
        let result = if got == 0 {
            Err("could not read the screen picture".to_string())
        } else {
            let bytes = std::slice::from_raw_parts(view.Value.cast::<u8>(), mbi.RegionSize);
            frame::decode(bytes).map(|c| (frame::page_payload(&c), c.x, c.y, c.width, c.height))
        };
        UnmapViewOfFile(view);
        result?
    };
    drop(mapping);
    win::signal(&format!("{name}-taken"));
    *lock(&app.state::<ShotState>().page) = Some(payload);
    open_editor(app, x, y, w, h)
}

#[cfg(any(windows, target_os = "linux"))]
fn open_editor(app: &AppHandle, x: i32, y: i32, w: u32, h: u32) -> Result<(), String> {
    // Each Windows capture has its own editor process: a new one replaces the editor still on screen.
    #[cfg(windows)]
    win::close_other_editors();
    let n = {
        let state = app.state::<ShotState>();
        let mut c = lock(&state.count);
        *c += 1;
        *c
    };
    let window = tauri::WebviewWindowBuilder::new(
        app,
        format!("shot-{n}"),
        tauri::WebviewUrl::App("screenshot.html".into()),
    )
    .title("Screenshot")
    .decorations(false)
    .resizable(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .shadow(false)
    .visible(false)
    .build()
    .map_err(|e| format!("could not open the screenshot window: {e}"))?;
    // A new capture replaces an editor that is still open. Only now, so the app never sees a moment with no
    // editor and ends.
    for (label, old) in app.webview_windows() {
        if label.starts_with("shot-") && label != window.label() {
            let _ = old.destroy();
        }
    }
    window
        .set_position(tauri::PhysicalPosition::new(x, y))
        .and_then(|_| window.set_size(tauri::PhysicalSize::new(w, h)))
        .map_err(|e| format!("could not place the screenshot window: {e}"))?;
    // Linux desktops keep panels above ordinary windows, even always-on-top ones; full screen covers them.
    // On Wayland, where apps cannot place windows, this also puts it over the whole screen.
    #[cfg(target_os = "linux")]
    window
        .set_fullscreen(true)
        .map_err(|e| format!("could not place the screenshot window: {e}"))?;
    // If the page never shows itself (it failed to load), do not leave a hidden window, and a hidden
    // app, running.
    let app = app.clone();
    let label = window.label().to_string();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(10));
        if let Some(w) = app.get_webview_window(&label)
            && !w.is_visible().unwrap_or(true)
        {
            eprintln!("the screenshot editor did not start; closing it");
            let _ = w.destroy();
        }
    });
    Ok(())
}

static EXITING: AtomicBool = AtomicBool::new(false);

/// A window was destroyed. When it was the last editor and the main window is neither shown nor about to be,
/// the app was running only for screenshots: end it.
pub fn editor_closed(app: &AppHandle, label: &str) {
    if !label.starts_with("shot-") || EXITING.load(Ordering::SeqCst) {
        return;
    }
    let other_editor = app
        .webview_windows()
        .keys()
        .any(|l| l.starts_with("shot-") && l != label);
    if !other_editor && !crate::main_wanted(app) && !EXITING.swap(true, Ordering::SeqCst) {
        app.exit(0);
    }
}

/// The capture for the editor page (see frame::page_payload); taken once.
#[tauri::command]
pub fn shot_take(state: tauri::State<'_, ShotState>) -> Result<tauri::ipc::Response, String> {
    lock(&state.page)
        .take()
        .map(tauri::ipc::Response::new)
        .ok_or_else(|| "There is no screen picture to edit".into())
}

static SHOWN: AtomicBool = AtomicBool::new(false);

/// The editor has been on screen at least once (read by the editor process's deadline, without asking the
/// main thread, which may be the thing that is stuck).
pub fn editor_was_shown() -> bool {
    SHOWN.load(Ordering::SeqCst)
}

/// The page has drawn the picture: show the window, so the screen never flashes empty.
#[tauri::command]
pub fn shot_show(window: WebviewWindow) -> Result<(), String> {
    SHOWN.store(true, Ordering::SeqCst);
    window.show().map_err(|e| e.to_string())?;
    let _ = window.set_focus();
    Ok(())
}

/// Closes the editor; if the app was started only for this screenshot, it ends too (see `editor_closed`).
#[tauri::command]
pub fn shot_close(window: WebviewWindow) {
    if let Err(err) = window.destroy() {
        eprintln!("could not close the screenshot window: {err}");
    }
}

fn header_u32(req: &tauri::ipc::Request<'_>, name: &str) -> Result<u32, String> {
    req.headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .ok_or_else(|| format!("missing {name}"))
}

fn raw_body(req: &tauri::ipc::Request<'_>) -> Result<Vec<u8>, String> {
    match req.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        _ => Err("expected the picture's bytes".into()),
    }
}

/// Puts the finished screenshot (RGBA, size in headers) on the clipboard as a bitmap every app can paste.
#[tauri::command]
pub fn shot_copy(window: WebviewWindow, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let (w, h) = (
        header_u32(&request, "x-width")?,
        header_u32(&request, "x-height")?,
    );
    let rgba = raw_body(&request)?;
    #[cfg(windows)]
    {
        let dib = frame::dib_from_rgba(w, h, &rgba)?;
        let hwnd = window.hwnd().map_err(|e| e.to_string())?.0;
        clipboard_set_dib(hwnd, &dib)
    }
    #[cfg(target_os = "linux")]
    {
        let _ = window;
        linux::copy(w, h, &rgba)
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let _ = (window, w, h, rgba);
        Err("Screenshots are not available on this system yet".into())
    }
}

#[cfg(windows)]
fn clipboard_set_dib(hwnd: *mut std::ffi::c_void, dib: &[u8]) -> Result<(), String> {
    use windows_sys::Win32::Foundation::GlobalFree;
    use windows_sys::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
    };
    use windows_sys::Win32::System::Memory::{
        GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalUnlock,
    };
    use windows_sys::Win32::System::Ole::CF_DIB;

    // Another app may hold the clipboard for a moment; try a few times.
    let mut opened = false;
    for _ in 0..10 {
        // SAFETY: hwnd is this window's handle; the clipboard is closed below.
        if unsafe { OpenClipboard(hwnd) } != 0 {
            opened = true;
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(30));
    }
    if !opened {
        return Err("The clipboard is busy. Try again.".into());
    }
    // SAFETY: the clipboard is open; the global memory is filled while locked, and after a successful
    // SetClipboardData it belongs to the system, otherwise it is freed here.
    let result = unsafe {
        EmptyClipboard();
        let mem = GlobalAlloc(GMEM_MOVEABLE, dib.len());
        if mem.is_null() {
            Err("Not enough memory to copy the screenshot".to_string())
        } else {
            let dst = GlobalLock(mem);
            if dst.is_null() {
                GlobalFree(mem);
                Err("Could not copy the screenshot".to_string())
            } else {
                std::ptr::copy_nonoverlapping(dib.as_ptr(), dst.cast::<u8>(), dib.len());
                GlobalUnlock(mem);
                if SetClipboardData(u32::from(CF_DIB), mem).is_null() {
                    GlobalFree(mem);
                    Err("Could not copy the screenshot".to_string())
                } else {
                    Ok(())
                }
            }
        }
    };
    // SAFETY: closes the clipboard opened above.
    unsafe { CloseClipboard() };
    result
}

/// Opens the finished screenshot (PNG) in the image viewer of the main window.
#[tauri::command]
pub fn shot_open(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let name = request
        .headers()
        .get("x-name")
        .and_then(|v| v.to_str().ok())
        .and_then(percent_decode)
        .filter(|n| !n.is_empty() && n.len() < 200 && !n.contains(['/', '\\']))
        .unwrap_or_else(|| "Screenshot.png".into());
    let png = raw_body(&request)?;
    // The editor is its own process on Windows: the picture goes to the main app through a file it deletes.
    #[cfg(windows)]
    {
        let _ = app;
        open_in_main_app(&name, &png)
    }
    #[cfg(not(windows))]
    {
        *lock(&app.state::<ShotState>().open) = Some((name, png));
        crate::reveal_after_open(&app);
        app.emit("open-files", ()).map_err(|e| e.to_string())
    }
}

pub const OPEN_ARG: &str = "--open-screenshot";
/// Larger than any screen's PNG; a bigger file is not one the editor wrote.
#[cfg(windows)]
const MAX_OPEN_BYTES: u64 = 512 * 1024 * 1024;

/// Writes the picture where only this user can read it and starts the app with it; a running app gets it
/// through the single-instance hand-over.
#[cfg(windows)]
fn open_in_main_app(name: &str, png: &[u8]) -> Result<(), String> {
    let dir = win::settings_dir().ok_or("LOCALAPPDATA is not set")?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("could not open the screenshot: {e}"))?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    let file = dir.join(format!("open-{}-{stamp}.png", std::process::id()));
    std::fs::write(&file, png).map_err(|e| format!("could not open the screenshot: {e}"))?;
    let exe = std::env::current_exe().map_err(|e| format!("could not find the app: {e}"))?;
    if let Err(e) = std::process::Command::new(exe)
        .arg(OPEN_ARG)
        .arg(&file)
        .arg(name)
        .spawn()
    {
        let _ = std::fs::remove_file(&file);
        return Err(format!("could not start the app: {e}"));
    }
    Ok(())
}

/// A shown name for a screenshot: plain, short, no folders.
fn valid_shot_name(name: &str) -> bool {
    !name.is_empty() && name.len() < 200 && !name.contains(['/', '\\']) && !name.contains('\0')
}

/// The screenshot file and its name after `--open-screenshot`. Only a file the editor wrote is accepted: in
/// the app's own screenshot folder, named `open-<pid>-<stamp>.png`. The app deletes it once read, so any
/// other path is refused rather than read and deleted.
pub fn open_screenshot_arg<I, S>(args: I) -> Option<(std::path::PathBuf, String)>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut it = args.into_iter();
    while let Some(a) = it.next() {
        if a.as_ref() == OPEN_ARG {
            let file = std::path::PathBuf::from(it.next()?.as_ref());
            let name = it.next()?.as_ref().to_string();
            #[cfg(windows)]
            let dir = win::settings_dir()?;
            #[cfg(not(windows))]
            let dir = std::env::temp_dir();
            return (is_open_file(&file, &dir) && valid_shot_name(&name)).then_some((file, name));
        }
    }
    None
}

fn is_open_file(file: &std::path::Path, dir: &std::path::Path) -> bool {
    let named_right = file
        .file_name()
        .and_then(|n| n.to_str())
        .and_then(|n| n.strip_prefix("open-"))
        .and_then(|n| n.strip_suffix(".png"))
        .is_some_and(|n| {
            let mut parts = n.split('-');
            let ok = |p: Option<&str>| {
                p.is_some_and(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
            };
            ok(parts.next()) && ok(parts.next()) && parts.next().is_none()
        });
    named_right && file.parent() == Some(dir)
}

/// Takes the screenshot the editor process wrote (and deletes it), then opens it in the main window.
#[cfg(windows)]
pub fn receive_opened(app: &AppHandle, file: &std::path::Path, name: String) {
    let read = std::fs::metadata(file)
        .map_err(|e| e.to_string())
        .and_then(|m| {
            if m.len() > MAX_OPEN_BYTES {
                Err("the screenshot file is too large".into())
            } else {
                std::fs::read(file).map_err(|e| e.to_string())
            }
        });
    if let Err(e) = std::fs::remove_file(file) {
        eprintln!("could not remove {}: {e}", file.display());
    }
    match read {
        Ok(png) => *lock(&app.state::<ShotState>().open) = Some((name, png)),
        Err(e) => eprintln!("could not open the screenshot: {e}"),
    }
    // Either way the window comes forward; with nothing to open, the page shows it as it is.
    crate::reveal_after_open(app);
    if let Err(e) = app.emit("open-files", ()) {
        eprintln!("could not notify the page about the screenshot: {e}");
    }
}

fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = std::str::from_utf8(b.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// For the main page: a screenshot to open, as a name-length (u16), the UTF-8 name, then the PNG.
#[tauri::command]
pub fn take_screenshot_open(state: tauri::State<'_, ShotState>) -> tauri::ipc::Response {
    let Some((name, png)) = lock(&state.open).take() else {
        return tauri::ipc::Response::new(Vec::new());
    };
    let mut out = Vec::with_capacity(2 + name.len() + png.len());
    out.extend_from_slice(&(name.len() as u16).to_le_bytes());
    out.extend_from_slice(name.as_bytes());
    out.extend_from_slice(&png);
    tauri::ipc::Response::new(out)
}

#[derive(Serialize)]
pub struct ShotSettings {
    supported: bool,
    /// "windows" (a helper listens for the shortcut) or "linux" (the desktop does).
    platform: &'static str,
    enabled: bool,
    running: bool,
    shortcut: String,
    /// None until the helper has tried this shortcut.
    registered: Option<bool>,
    /// Linux desktops whose shortcut settings the app cannot write (KDE, Sway, ...): the command for the user
    /// to add there themselves.
    manual: Option<String>,
}

#[tauri::command]
pub fn shot_settings() -> ShotSettings {
    #[cfg(windows)]
    {
        let shortcut = win::read_shortcut().label();
        let running = win::helper_running();
        let registered = win::read_status()
            .filter(|(_, label)| running && *label == shortcut)
            .map(|(ok, _)| ok);
        ShotSettings {
            supported: true,
            platform: "windows",
            enabled: win::run_entry().is_some(),
            running,
            shortcut,
            registered,
            manual: None,
        }
    }
    #[cfg(target_os = "linux")]
    match linux::keys::desktop() {
        Some(desktop) => {
            let enabled = desktop.enabled();
            ShotSettings {
                supported: true,
                platform: "linux",
                enabled,
                running: true,
                shortcut: desktop
                    .current()
                    .map(|s| s.label())
                    .unwrap_or_else(|| shortcut::DEFAULT.into()),
                registered: enabled.then_some(true),
                manual: None,
            }
        }
        // The capture works on every desktop; only adding the shortcut is left to the user.
        None => ShotSettings {
            supported: true,
            platform: "linux",
            enabled: false,
            running: true,
            shortcut: shortcut::DEFAULT.into(),
            registered: None,
            manual: linux::keys::command().ok(),
        },
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    ShotSettings {
        supported: false,
        platform: "other",
        enabled: false,
        running: false,
        shortcut: shortcut::DEFAULT.into(),
        registered: None,
        manual: None,
    }
}

/// Turns the shortcut on or off and changes it. On: the helper starts now and with Windows.
#[tauri::command]
pub fn shot_configure(enabled: bool, shortcut: String) -> Result<ShotSettings, String> {
    let parsed = shortcut::Shortcut::parse(&shortcut)?;
    #[cfg(windows)]
    {
        win::write_shortcut(&parsed)?;
        win::set_run_entry(enabled)?;
        if enabled {
            if !win::signal(win::RELOAD_EVENT) {
                win::start_helper()?;
            }
        } else {
            win::signal(win::QUIT_EVENT);
        }
        Ok(shot_settings())
    }
    #[cfg(target_os = "linux")]
    {
        linux::keys::desktop()
            .ok_or("Add the shortcut in your desktop's keyboard settings")?
            .set(enabled, &parsed)?;
        Ok(shot_settings())
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let _ = (enabled, parsed);
        Err("Screenshots are not available on this system yet".into())
    }
}

/// At start-up: if the shortcut is on but the helper is not running (the app was just updated), start it,
/// and keep the start-up entry pointing at this copy of the app.
pub fn ensure_helper() {
    #[cfg(windows)]
    if win::run_entry().is_some() {
        if !win::run_entry_current()
            && let Err(err) = win::set_run_entry(true)
        {
            eprintln!("{err}");
        }
        if !win::helper_running()
            && let Err(err) = win::start_helper()
        {
            eprintln!("{err}");
        }
    }
    // The shortcut's command names the program file; keep it pointing at this copy after a move or update.
    #[cfg(target_os = "linux")]
    if let Some(desktop) = linux::keys::desktop()
        && desktop.enabled()
        && !desktop.command_current()
        && let Some(s) = desktop.current()
        && let Err(err) = desktop.set(true, &s)
    {
        eprintln!("{err}");
    }
}

/// `dura-format.exe --shot-helper` runs the helper instead of the app.
pub fn is_helper_launch() -> bool {
    std::env::args().nth(1).as_deref() == Some("--shot-helper")
}

#[cfg(test)]
mod tests {
    use super::{percent_decode, screenshot_arg};

    #[test]
    fn finds_the_screenshot_name_on_the_command_line() {
        let ok = ["app.exe", "--screenshot", "Local\\DuraFormatShot-12-3"];
        assert_eq!(
            screenshot_arg(ok).as_deref(),
            Some("Local\\DuraFormatShot-12-3")
        );
        assert_eq!(screenshot_arg(["app.exe", "--screenshot"]), None);
        assert_eq!(
            screenshot_arg(["app.exe", "--screenshot", "Global\\x"]),
            None
        );
        assert_eq!(screenshot_arg(["app.exe", "photo.png"]), None);
    }

    #[test]
    fn only_screenshots_the_editor_wrote_are_opened_and_deleted() {
        use super::{is_open_file, valid_shot_name};
        let dir = std::env::temp_dir().join("dura-shots");
        assert!(is_open_file(&dir.join("open-123-1734567890.png"), &dir));
        // Elsewhere, or not named as the editor names them: refused, so never read nor deleted.
        assert!(!is_open_file(
            &std::env::temp_dir().join("open-123-1.png"),
            &dir
        ));
        assert!(!is_open_file(&dir.join("report.pdf"), &dir));
        assert!(!is_open_file(&dir.join("open-123.png"), &dir));
        assert!(!is_open_file(&dir.join("open-1-2-3.png"), &dir));
        assert!(!is_open_file(&dir.join("open-a-1.png"), &dir));
        assert!(!is_open_file(&dir.join("sub").join("open-1-2.png"), &dir));
        assert!(valid_shot_name("Screenshot 2026-12-22 101500.png"));
        assert!(!valid_shot_name(""));
        assert!(!valid_shot_name("..\\evil.png"));
    }

    #[test]
    fn decodes_names_sent_from_the_page() {
        assert_eq!(
            percent_decode("Screenshot%202026.png").as_deref(),
            Some("Screenshot 2026.png")
        );
        assert_eq!(percent_decode("%E0%A4%AB.png").as_deref(), Some("फ.png"));
        assert_eq!(percent_decode("bad%2"), None);
    }
}
