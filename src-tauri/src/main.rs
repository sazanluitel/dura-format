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
    dura_format_lib::run();
}
