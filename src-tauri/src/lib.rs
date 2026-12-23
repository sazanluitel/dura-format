use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

mod default_app;
mod folder;
mod link;
pub mod shot;
mod update;

use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_fs::FsExt;

/// PDFs and images the system handed to the app (Open with, double-click) that the page has not taken yet. The page
/// may still be loading when they arrive, so they wait here instead of being sent straight away.
#[derive(Default)]
struct Pending(Mutex<Vec<PathBuf>>);

/// The PDF and image files named on a command line. Options (`-x`, `--x`) and anything that is not an
/// existing PDF or image file are ignored, so the program's own path and stray arguments do no harm.
fn file_args<I, S>(args: I, cwd: &Path) -> Vec<PathBuf>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .filter_map(|arg| {
            let arg = arg.as_ref();
            if arg.is_empty() || arg.starts_with('-') {
                return None;
            }
            // Some launchers pass file:// URLs. Plain Windows paths are not parsed as URLs: "C:\a.pdf"
            // would read as a URL with scheme "c".
            let path = if arg.starts_with("file://") {
                tauri::Url::parse(arg).ok()?.to_file_path().ok()?
            } else {
                PathBuf::from(arg)
            };
            let path = if path.is_relative() {
                cwd.join(path)
            } else {
                path
            };
            let is_pdf = path
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("pdf"));
            ((is_pdf || folder::is_image(&path)) && path.is_file()).then_some(path)
        })
        .collect()
}

/// Lets the page read the given files, queues them and tells the page to take them.
fn hand_over(app: &AppHandle, files: Vec<PathBuf>) {
    if files.is_empty() {
        return;
    }
    let scope = app.fs_scope();
    for file in &files {
        if let Err(err) = scope.allow_file(file) {
            eprintln!("could not allow {}: {err}", file.display());
        }
    }
    app.state::<Pending>()
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .extend(files);
    reveal_after_open(app);
    // The event only says "look in the queue", so a page that is still loading misses nothing.
    if let Err(err) = app.emit("open-files", ()) {
        eprintln!("could not notify the page about opened files: {err}");
    }
}

/// Set while the hidden main window waits for the page to open a handed-over file, so the window first
/// appears with that file instead of flashing Home.
#[derive(Default)]
struct Reveal(AtomicBool);

/// How long the window may stay hidden if the page never says the file is open (it failed or is slow).
const REVEAL_FALLBACK: std::time::Duration = std::time::Duration::from_secs(4);

/// Shows the main window once the page has opened what was just handed to it (see `main_ready`). A window
/// already on screen is only brought forward.
pub(crate) fn reveal_after_open(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if window.is_visible().unwrap_or(false) {
        let _ = window.unminimize();
        let _ = window.set_focus();
        return;
    }
    if app.state::<Reveal>().0.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(REVEAL_FALLBACK);
        // On the main thread, like main_ready and the editor's close, so the window is never seen as neither
        // shown nor waiting to be (which would end the app).
        let main = app.clone();
        let shown = app.run_on_main_thread(move || {
            if main.state::<Reveal>().0.swap(false, Ordering::SeqCst) {
                show_main_window(&main);
            }
        });
        if let Err(err) = shown {
            eprintln!("could not show the window: {err}");
        }
    });
}

/// The main window is on screen, or about to be (a handed-over file is opening in it).
pub(crate) fn main_wanted(app: &AppHandle) -> bool {
    // The screenshot editor's own process has no main window and no Reveal.
    app.try_state::<Reveal>()
        .is_some_and(|r| r.0.load(Ordering::SeqCst))
        || app
            .get_webview_window("main")
            .is_some_and(|w| w.is_visible().unwrap_or(false))
}

/// A second launch without a file (the app menu, a desktop icon): show the window the app already has. It may
/// be hidden, when the app was running only for a screenshot.
fn bring_forward(app: &AppHandle) {
    if app.state::<Reveal>().0.load(Ordering::SeqCst) {
        return;
    }
    match app.get_webview_window("main") {
        Some(window) if window.is_visible().unwrap_or(false) => {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
        Some(_) => show_main_window(app),
        None => {}
    }
}

/// The page has opened the handed-over files (or found none): show the window if it was waiting for that.
#[tauri::command]
fn main_ready(app: AppHandle, reveal: State<'_, Reveal>) {
    if reveal.0.swap(false, Ordering::SeqCst) {
        show_main_window(&app);
    }
}

/// The hidden window is waiting for the files the page is opening: the app was started to show them.
#[tauri::command]
fn main_waiting(reveal: State<'_, Reveal>) -> bool {
    reveal.0.load(Ordering::SeqCst)
}

/// The user closed the file the app was started for: close the app, like a photo viewer. With a screenshot
/// editor still open the window only hides, and the app ends with that editor (see `shot::editor_closed`).
#[tauri::command]
fn close_main(app: AppHandle) {
    let Some(main) = app.get_webview_window("main") else {
        return;
    };
    let editor_open = app.webview_windows().keys().any(|l| l.starts_with("shot-"));
    let closed = if editor_open {
        main.hide()
    } else {
        main.close()
    };
    if let Err(err) = closed {
        eprintln!("could not close the window: {err}");
    }
}

/// Preferred window size, in logical pixels, before it is fitted to the screen.
const PREFERRED: (f64, f64) = (1280.0, 820.0);

/// A window size that fits a work area (the screen minus the taskbar): the preferred size, but never more
/// than 90% of the width or 88% of the height, so the app opens as a normal window, never full screen.
fn fit_size(work_w: f64, work_h: f64) -> (f64, f64) {
    (
        PREFERRED.0.min(work_w * 0.90).floor(),
        PREFERRED.1.min(work_h * 0.88).floor(),
    )
}

/// Sizes the main window for the screen it opens on, centres it in the work area and shows it. The window
/// starts hidden (tauri.conf.json), so it never flashes at the wrong size.
pub(crate) fn show_main_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if let Ok(Some(monitor)) = window
        .current_monitor()
        .or_else(|_| window.primary_monitor())
    {
        let scale = monitor.scale_factor();
        let work = monitor.work_area();
        let (w, h) = fit_size(
            f64::from(work.size.width) / scale,
            f64::from(work.size.height) / scale,
        );
        let _ = window.set_size(tauri::LogicalSize::new(w, h));
        let x = f64::from(work.position.x) + (f64::from(work.size.width) - w * scale) / 2.0;
        let y = f64::from(work.position.y) + (f64::from(work.size.height) - h * scale) / 2.0;
        let _ = window.set_position(tauri::PhysicalPosition::new(
            x.round() as i32,
            y.round() as i32,
        ));
    }
    let _ = window.show();
    let _ = window.set_focus();
}

/// Called by the page at start-up and on every "open-files" event.
#[tauri::command]
fn take_opened_files(pending: State<'_, Pending>) -> Vec<String> {
    let mut queue = pending
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    std::mem::take(&mut *queue)
        .into_iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

/// The app's configuration and web assets; made in one place, since each expansion embeds all the assets.
fn context() -> tauri::Context {
    tauri::generate_context!()
}

/// How long the screenshot editor process may take to show its window before it gives up and ends.
#[cfg(windows)]
const EDITOR_DEADLINE: std::time::Duration = std::time::Duration::from_secs(15);

/// `dura-format.exe --screenshot <name>` (from the helper): the screenshot editor alone, in its own process.
/// Creating a WebView2 window inside the running app could hang its main thread for good, freezing the app
/// and every file sent to it; in its own process a stuck editor affects nothing else, and ends itself.
#[cfg(windows)]
pub fn run_screenshot_editor(name: String) {
    let mut ctx = context();
    // No main window here: only the editor.
    ctx.config_mut().app.windows.clear();
    std::thread::spawn(|| {
        std::thread::sleep(EDITOR_DEADLINE);
        if !shot::editor_was_shown() {
            eprintln!("the screenshot editor did not appear; ending it");
            std::process::exit(1);
        }
    });
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(shot::ShotState::default())
        .invoke_handler(tauri::generate_handler![
            shot::shot_take,
            shot::shot_show,
            shot::shot_close,
            shot::shot_copy,
            shot::shot_open
        ])
        .setup(move |app| {
            // Off the main thread: building a window there while it is setting up can deadlock.
            let app = app.handle().clone();
            std::thread::spawn(move || {
                if let Err(err) = shot::receive(&app, &name) {
                    eprintln!("screenshot: {err}");
                    app.exit(0);
                }
            });
            Ok(())
        })
        .build(ctx)
        .expect("error while starting the screenshot editor");
    app.run(|_app, _event| {});
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    // Must be the first plugin. A second launch (double-clicking another PDF) hands its files to the
    // running app and exits, so there is only ever one window.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            // The Windows screenshot editor (its own process) sends "Open in Dura Format" here.
            #[cfg(windows)]
            if let Some((file, name)) = shot::open_screenshot_arg(&args) {
                shot::receive_opened(app, &file, name);
                return;
            }
            #[cfg(target_os = "linux")]
            if shot::now_arg(&args) {
                let app = app.clone();
                std::thread::spawn(move || {
                    if let Err(err) = shot::capture_now(&app) {
                        eprintln!("screenshot: {err}");
                    }
                });
                return;
            }
            let files = file_args(args, Path::new(&cwd));
            if files.is_empty() {
                bring_forward(app);
            } else {
                hand_over(app, files);
            }
        }));
    }

    let app = builder
        // However an editor closes (its buttons, Alt+F4, the window manager), the app ends if nothing else is
        // open; otherwise a hidden app would keep running and take every later launch.
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                shot::editor_closed(window.app_handle(), window.label());
            }
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        // After fs: restores the files allowed in earlier sessions (only ever ones the user opened).
        .plugin(tauri_plugin_persisted_scope::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Pending::default())
        .manage(update::Ready::default())
        .manage(Reveal::default())
        .manage(shot::ShotState::default())
        .invoke_handler(tauri::generate_handler![
            take_opened_files,
            main_ready,
            main_waiting,
            close_main,
            default_app::pdf_default_status,
            default_app::image_default_status,
            default_app::open_default_apps_settings,
            default_app::default_apps_how,
            link::open_link,
            folder::folder_images,
            folder::read_folder_image,
            shot::shot_take,
            shot::shot_show,
            shot::shot_close,
            shot::shot_copy,
            shot::shot_open,
            shot::take_screenshot_open,
            shot::shot_settings,
            shot::shot_configure,
            update::update_prepare,
            update::update_install
        ])
        .setup(|app| {
            shot::ensure_helper();
            // Started by the screenshot editor's "Open in Dura Format": the window waits for the picture.
            #[cfg(windows)]
            if let Some((file, name)) = shot::open_screenshot_arg(std::env::args()) {
                shot::receive_opened(app.handle(), &file, name);
                return Ok(());
            }
            // Started by the desktop's screenshot shortcut (Linux): capture, then open only the editor.
            #[cfg(target_os = "linux")]
            if shot::now_arg(std::env::args()) {
                let app = app.handle().clone();
                std::thread::spawn(move || {
                    if let Err(err) = shot::capture_now(&app) {
                        eprintln!("screenshot: {err}");
                        app.exit(0);
                    }
                });
                return Ok(());
            }
            // Windows and Linux pass the file on the command line of the first launch. With a file, the
            // window waits for the page to open it, so Home never flashes first.
            #[cfg(any(windows, target_os = "linux"))]
            {
                let cwd = std::env::current_dir().unwrap_or_default();
                let files = file_args(std::env::args(), &cwd);
                if files.is_empty() {
                    show_main_window(app.handle());
                } else {
                    hand_over(app.handle(), files);
                }
            }
            #[cfg(not(any(windows, target_os = "linux")))]
            show_main_window(app.handle());
            let _ = app;
            Ok(())
        })
        .build(context())
        .expect("error while building the Dura Format app");

    app.run(|_app, _event| {
        // macOS sends files as an event instead, both at launch and while running.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = _event {
            let files = urls
                .into_iter()
                .filter_map(|u| u.to_file_path().ok())
                .collect();
            hand_over(_app, files);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{file_args, fit_size};

    #[test]
    fn window_fits_the_screen_and_is_never_full_screen() {
        // Full HD at 100%: the preferred size.
        assert_eq!(fit_size(1920.0, 1032.0), (1280.0, 820.0));
        // A small laptop (1366x768 at 125%): fitted inside, with room around it.
        let (w, h) = fit_size(1093.0, 576.0);
        assert!(w < 1093.0 && h < 576.0);
        assert_eq!((w, h), (983.0, 506.0));
    }

    use std::fs;

    #[test]
    fn keeps_only_existing_pdf_and_image_files() {
        let dir = std::env::temp_dir().join(format!("dura-args-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let pdf = dir.join("a b.PDF");
        let txt = dir.join("note.txt");
        let jpg = dir.join("photo.JPG");
        fs::write(&pdf, b"%PDF-1.7").unwrap();
        fs::write(&txt, b"x").unwrap();
        fs::write(&jpg, b"x").unwrap();

        let args = [
            "dura-format.exe".to_string(),
            "--flag".to_string(),
            pdf.to_string_lossy().into_owned(),
            txt.to_string_lossy().into_owned(),
            jpg.to_string_lossy().into_owned(),
            dir.join("missing.pdf").to_string_lossy().into_owned(),
            String::new(),
        ];
        assert_eq!(file_args(args, &dir), vec![pdf.clone(), jpg.clone()]);

        // Relative to the folder the second launch was started from.
        assert_eq!(file_args(["a b.PDF"], &dir), vec![pdf.clone()]);

        let url = tauri::Url::from_file_path(&pdf).unwrap().to_string();
        assert_eq!(file_args([url], &dir), vec![pdf.clone()]);

        fs::remove_dir_all(&dir).unwrap();
    }
}
