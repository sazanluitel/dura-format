//! Whether Dura Format is the default app for PDFs and images, and how to make it so. Windows does not let an
//! app set itself as the default (only the user can, in Settings > Default apps), so there this opens that
//! page; Linux lets the app set it directly with xdg-mime, which it does only when the user clicks the button.

/// The class the installer registers PDFs under (bundle > fileAssociations > name in tauri.conf.json).
#[cfg(windows)]
const PROG_ID: &str = "DuraFormat.Document";
/// The class installer/hooks.nsh registers images under.
#[cfg(windows)]
const IMAGE_PROG_ID: &str = "DuraFormat.Image";
/// The image types a photo viewer is judged by: if both open in Dura Format, it is the image viewer.
#[cfg(windows)]
const MAIN_IMAGE_TYPES: [&str; 2] = ["jpg", "png"];
#[cfg(windows)]
const APP_NAME: &str = "Dura Format";

/// Runs reg.exe without flashing a console window and returns its output, or None if the key is absent.
#[cfg(windows)]
fn reg_query(key: &str, value: &str) -> Option<String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let out = std::process::Command::new("reg")
        .args(["query", key, "/v", value])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// The value's data from `reg query` output ("    ProgId    REG_SZ    DuraFormat.Document").
#[cfg(any(windows, test))]
fn reg_value(output: &str, value: &str) -> Option<String> {
    // reg.exe separates name, type and data with four spaces; names and data may contain single spaces.
    output.lines().find_map(|line| {
        let mut cols = line.trim_start().splitn(3, "    ");
        let (name, kind, data) = (cols.next()?, cols.next()?, cols.next()?);
        (name == value && kind.starts_with("REG_")).then(|| data.trim().to_string())
    })
}

/// Who opens files ending in `.ext`: "default" (Dura Format), "other" or "unsupported" (not known).
#[cfg(windows)]
fn status_for(ext: &str, prog_id: &str) -> &'static str {
    let explorer =
        format!(r"HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.{ext}");
    // Newer Windows 11 builds keep the choice in UserChoiceLatest\ProgId (a sub-key), older ones in
    // UserChoice; the newer one wins when both exist.
    for key in [r"UserChoiceLatest\ProgId", "UserChoice"] {
        if let Some(out) = reg_query(&format!(r"{explorer}\{key}"), "ProgId") {
            return match reg_value(&out, "ProgId") {
                // Chosen from the list (our class) or through "Open with" (the exe's own entry).
                Some(id)
                    if id.eq_ignore_ascii_case(prog_id)
                        || id.to_ascii_lowercase().ends_with("dura-format.exe") =>
                {
                    "default"
                }
                Some(_) => "other",
                None => "unsupported",
            };
        }
    }
    // No choice recorded: Windows uses its own default (Edge, Photos), so Dura Format is not it.
    "other"
}

#[cfg(target_os = "linux")]
mod linux {
    pub const PDF: &[&str] = &["application/pdf"];
    /// A photo viewer is judged by JPEG and PNG, as on Windows.
    pub const MAIN_IMAGES: &[&str] = &["image/jpeg", "image/png"];
    /// Everything the .deb's desktop entry lists (installer/linux.desktop).
    pub const ALL_IMAGES: &[&str] = &[
        "image/jpeg",
        "image/png",
        "image/apng",
        "image/gif",
        "image/webp",
        "image/bmp",
        "image/avif",
        "image/svg+xml",
        "image/x-icon",
        "image/vnd.microsoft.icon",
    ];

    /// The name of the installed desktop entry, found where the system looks for them.
    pub fn desktop_id() -> Option<String> {
        let mut dirs = vec![
            std::env::var("XDG_DATA_HOME")
                .ok()
                .filter(|d| !d.is_empty())
                .or_else(|| {
                    std::env::var("HOME")
                        .ok()
                        .map(|h| format!("{h}/.local/share"))
                }),
        ];
        let system = std::env::var("XDG_DATA_DIRS")
            .ok()
            .filter(|d| !d.is_empty())
            .unwrap_or_else(|| "/usr/local/share:/usr/share".into());
        dirs.extend(system.split(':').map(|d| Some(d.to_string())));
        ["dura-format.desktop", "Dura Format.desktop"]
            .into_iter()
            .find(|name| {
                dirs.iter().flatten().any(|d| {
                    std::path::Path::new(d)
                        .join("applications")
                        .join(name)
                        .is_file()
                })
            })
            .map(str::to_string)
    }

    fn query(mime: &str) -> Option<String> {
        let out = std::process::Command::new("xdg-mime")
            .args(["query", "default", mime])
            .output()
            .ok()?;
        out.status
            .success()
            .then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
    }

    pub fn status(mimes: &[&str]) -> &'static str {
        let Some(ours) = desktop_id() else {
            return "unsupported";
        };
        let mut all = true;
        for mime in mimes {
            match query(mime) {
                Some(app) if app == ours => {}
                Some(_) => all = false,
                None => return "unsupported",
            }
        }
        if all { "default" } else { "other" }
    }

    pub fn make_default() -> Result<(), String> {
        let ours =
            desktop_id().ok_or("Dura Format's menu entry was not found; reinstall the app")?;
        let out = std::process::Command::new("xdg-mime")
            .args(["default", &ours])
            .args(PDF.iter().chain(ALL_IMAGES))
            .output()
            .map_err(|e| format!("could not change the default apps: {e}"))?;
        if out.status.success() {
            Ok(())
        } else {
            Err(format!(
                "could not change the default apps: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ))
        }
    }
}

/// How the default is changed: "settings" (the user chooses in Windows Settings) or "direct" (Linux: the
/// app sets it when the user clicks).
#[tauri::command]
pub fn default_apps_how() -> &'static str {
    if cfg!(target_os = "linux") {
        "direct"
    } else {
        "settings"
    }
}

/// "default", "other" (another app opens PDFs) or "unsupported" (not known on this system).
#[tauri::command]
pub fn pdf_default_status() -> &'static str {
    #[cfg(windows)]
    {
        status_for("pdf", PROG_ID)
    }
    #[cfg(target_os = "linux")]
    {
        linux::status(linux::PDF)
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        "unsupported"
    }
}

/// The same for images: "default" only when JPEG and PNG photos both open in Dura Format.
#[tauri::command]
pub fn image_default_status() -> &'static str {
    #[cfg(windows)]
    {
        let all: Vec<&str> = MAIN_IMAGE_TYPES
            .iter()
            .map(|ext| status_for(ext, IMAGE_PROG_ID))
            .collect();
        if all.iter().all(|s| *s == "default") {
            "default"
        } else if all.contains(&"other") {
            "other"
        } else {
            "unsupported"
        }
    }
    #[cfg(target_os = "linux")]
    {
        linux::status(linux::MAIN_IMAGES)
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        "unsupported"
    }
}

/// Windows: opens Settings > Default apps at Dura Format's page (Windows 11), or the list on older versions.
/// Linux: makes Dura Format the default for PDFs and photos.
#[tauri::command]
pub fn open_default_apps_settings() -> Result<(), String> {
    #[cfg(windows)]
    {
        // The installer registers for the current user or for the whole machine; link to the right one.
        let per_user = reg_query(r"HKCU\Software\RegisteredApplications", APP_NAME).is_some();
        let param = if per_user {
            "registeredAppUser"
        } else {
            "registeredAppMachine"
        };
        let uri = format!(
            "ms-settings:defaultapps?{param}={}",
            APP_NAME.replace(' ', "%20")
        );
        std::process::Command::new("explorer.exe")
            .arg(uri)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("could not open Settings: {e}"))
    }
    #[cfg(target_os = "linux")]
    {
        linux::make_default()
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        Err("not available on this system".into())
    }
}

#[cfg(test)]
mod tests {
    use super::reg_value;

    #[test]
    fn reads_the_value_from_reg_output() {
        let out = "\r\nHKEY_CURRENT_USER\\Software\\...\\UserChoice\r\n    ProgId    REG_SZ    DuraFormat.Document\r\n    Hash    REG_SZ    abc=\r\n";
        assert_eq!(
            reg_value(out, "ProgId").as_deref(),
            Some("DuraFormat.Document")
        );
        assert_eq!(reg_value(out, "Hash").as_deref(), Some("abc="));
        assert_eq!(reg_value(out, "Missing"), None);
        let spaced = "    Dura Format    REG_SZ    Software\\DuraFormat\\Capabilities\r\n";
        assert_eq!(reg_value(spaced, "Dura"), None);
        assert_eq!(
            reg_value(spaced, "Dura Format").as_deref(),
            Some(r"Software\DuraFormat\Capabilities")
        );
    }
}
