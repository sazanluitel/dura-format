use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_fs::FsExt;

/// PDFs the system handed to the app (Open with, double-click) that the page has not taken yet. The page
/// may still be loading when they arrive, so they wait here instead of being sent straight away.
#[derive(Default)]
struct Pending(Mutex<Vec<PathBuf>>);

/// The PDF files named on a command line. Options (`-x`, `--x`) and anything that is not an existing
/// `.pdf` file are ignored, so the program's own path and stray arguments do no harm.
fn pdf_args<I, S>(args: I, cwd: &Path) -> Vec<PathBuf>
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
            let path = if path.is_relative() { cwd.join(path) } else { path };
            let is_pdf = path
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("pdf"));
            (is_pdf && path.is_file()).then_some(path)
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
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    // The event only says "look in the queue", so a page that is still loading misses nothing.
    if let Err(err) = app.emit("open-files", ()) {
        eprintln!("could not notify the page about opened files: {err}");
    }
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    // Must be the first plugin. A second launch (double-clicking another PDF) hands its files to the
    // running app and exits, so there is only ever one window.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            hand_over(app, pdf_args(args, Path::new(&cwd)));
        }));
    }

    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(Pending::default())
        .invoke_handler(tauri::generate_handler![take_opened_files])
        .setup(|app| {
            // Windows and Linux pass the file on the command line of the first launch.
            #[cfg(any(windows, target_os = "linux"))]
            {
                let cwd = std::env::current_dir().unwrap_or_default();
                hand_over(app.handle(), pdf_args(std::env::args(), &cwd));
            }
            let _ = app;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the Dura Format app");

    app.run(|_app, _event| {
        // macOS sends files as an event instead, both at launch and while running.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = _event {
            let files = urls.into_iter().filter_map(|u| u.to_file_path().ok()).collect();
            hand_over(_app, files);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::pdf_args;
    use std::fs;

    #[test]
    fn keeps_only_existing_pdf_files() {
        let dir = std::env::temp_dir().join(format!("dura-args-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let pdf = dir.join("a b.PDF");
        let txt = dir.join("note.txt");
        fs::write(&pdf, b"%PDF-1.7").unwrap();
        fs::write(&txt, b"x").unwrap();

        let args = [
            "dura-format.exe".to_string(),
            "--flag".to_string(),
            pdf.to_string_lossy().into_owned(),
            txt.to_string_lossy().into_owned(),
            dir.join("missing.pdf").to_string_lossy().into_owned(),
            String::new(),
        ];
        assert_eq!(pdf_args(args, &dir), vec![pdf.clone()]);

        // Relative to the folder the second launch was started from.
        assert_eq!(pdf_args(["a b.PDF"], &dir), vec![pdf.clone()]);

        let url = tauri::Url::from_file_path(&pdf).unwrap().to_string();
        assert_eq!(pdf_args([url], &dir), vec![pdf.clone()]);

        fs::remove_dir_all(&dir).unwrap();
    }
}
