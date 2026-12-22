// Release builds are GUI apps: no console window next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // The screenshot helper is this same program started with --shot-helper: it stops here, before any
    // window or web view exists, so it stays small.
    #[cfg(windows)]
    if dura_format_lib::shot::is_helper_launch() {
        dura_format_lib::shot::helper::run();
        return;
    }
    // A capture from the helper: the editor runs as its own process, never inside the running app.
    #[cfg(windows)]
    if let Some(name) = dura_format_lib::shot::screenshot_arg(std::env::args()) {
        dura_format_lib::run_screenshot_editor(name);
        return;
    }
    // Keeps a copied screenshot on the Linux clipboard after the app closes; no window, no web view.
    #[cfg(target_os = "linux")]
    if std::env::args().nth(1).as_deref() == Some(dura_format_lib::shot::linux::CLIP_ARG) {
        std::process::exit(dura_format_lib::shot::linux::serve_clipboard());
    }
    dura_format_lib::run();
}
