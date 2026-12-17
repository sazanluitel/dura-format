//! Whether Dura Format is the default app for PDFs and images, and opening the Windows settings page to make it so.
//! Windows does not let an app set itself as the default: only the user can, in Settings > Default apps.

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

/// "default", "other" (another app opens PDFs) or "unsupported" (not Windows, or not known).
#[tauri::command]
pub fn pdf_default_status() -> &'static str {
    #[cfg(windows)]
    {
        status_for("pdf", PROG_ID)
    }
    #[cfg(not(windows))]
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
    #[cfg(not(windows))]
    {
        "unsupported"
    }
}

/// Opens Settings > Default apps at Dura Format's page (Windows 11), or at the list on older versions.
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
    #[cfg(not(windows))]
    {
        Err("only available on Windows".into())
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
