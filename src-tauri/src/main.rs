// Release builds are GUI apps: no console window next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    dura_format_lib::run();
}
