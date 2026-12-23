//! Updates from the project's GitHub releases (tauri-plugin-updater). The page asks for a check; a newer
//! release is downloaded in the background and kept in memory, and installed only when the user clicks
//! Update. The manifest (`latest.json`) always names the newest release, so older versions in between are
//! skipped. Every download is checked against the public key in tauri.conf.json before it is installed.

use tauri::AppHandle;
use tauri::async_runtime::Mutex;
use tauri_plugin_updater::{Update, UpdaterExt};

/// The downloaded update waiting for the user. The lock is held for a whole check and download, so a
/// second check (the timer and a manual one at once) waits instead of downloading the same file twice.
#[derive(Default)]
pub struct Ready(Mutex<Option<(Update, Vec<u8>)>>);

fn err(context: &str, e: impl std::fmt::Display) -> String {
    format!("{context}: {e}")
}

/// Looks for a newer release and downloads it. The version that is ready to install, or None when this is
/// the newest.
#[tauri::command]
pub async fn update_prepare(
    app: AppHandle,
    ready: tauri::State<'_, Ready>,
) -> Result<Option<String>, String> {
    // A development build would offer to replace itself with the installed release.
    if cfg!(debug_assertions) {
        return Err("updates are off in development builds".into());
    }
    let mut ready = ready.0.lock().await;
    let update = app
        .updater()
        .map_err(|e| err("could not start the update check", e))?
        .check()
        .await
        .map_err(|e| err("could not check for updates", e))?;
    let Some(update) = update else {
        return Ok(ready.as_ref().map(|(u, _)| u.version.clone()));
    };
    if let Some((have, _)) = ready.as_ref()
        && have.version == update.version
    {
        return Ok(Some(have.version.clone()));
    }
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|e| err("could not download the update", e))?;
    let version = update.version.clone();
    *ready = Some((update, bytes));
    Ok(Some(version))
}

/// Installs the downloaded update and starts the new version. Windows: the installer closes the app,
/// asks for administrator rights only if the app was installed for everyone, and starts it again. Linux:
/// the system asks for the password (pkexec), then the app restarts itself.
#[tauri::command]
pub async fn update_install(app: AppHandle, ready: tauri::State<'_, Ready>) -> Result<(), String> {
    let (update, bytes) = ready
        .0
        .lock()
        .await
        .clone()
        .ok_or("No update has been downloaded yet")?;
    // Waits for the password prompt on Linux; on Windows it only returns if the installer did not start.
    tauri::async_runtime::spawn_blocking(move || update.install(bytes))
        .await
        .map_err(|e| err("the update stopped", e))?
        .map_err(|e| err("could not install the update", e))?;
    app.request_restart();
    Ok(())
}
