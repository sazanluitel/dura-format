//! Opens web and mail links from PDFs in the system's default browser or mail app.

use tauri::Url;

/// Only web and mail links: other schemes (file:, javascript:, custom app protocols) could start
/// programs or open local files, which a link inside a PDF must never do.
pub fn openable(link: &str) -> Option<Url> {
    if link.len() > 4096 {
        return None;
    }
    let url = Url::parse(link).ok()?;
    matches!(url.scheme(), "http" | "https" | "mailto").then_some(url)
}

#[tauri::command]
pub fn open_link(url: String) -> Result<(), String> {
    let url = openable(&url).ok_or("only web and mail links can be opened")?;
    // The parsed URL is re-serialised, so spaces and quotes are percent-encoded and it stays one argument.
    #[cfg(windows)]
    let mut cmd = std::process::Command::new("explorer.exe");
    #[cfg(target_os = "macos")]
    let mut cmd = std::process::Command::new("open");
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = std::process::Command::new("xdg-open");
    cmd.arg(url.as_str())
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("could not open the link: {e}"))
}

#[cfg(test)]
mod tests {
    use super::openable;

    #[test]
    fn opens_web_and_mail_links() {
        assert!(openable("https://example.com/a?b=c&d=e").is_some());
        assert!(openable("http://example.com").is_some());
        assert!(openable("mailto:someone@example.com").is_some());
    }

    #[test]
    fn refuses_everything_else() {
        for bad in [
            "file:///C:/Windows/System32/calc.exe",
            "javascript:alert(1)",
            "ms-settings:defaultapps",
            "C:\\Windows\\notepad.exe",
            "example.com",
            "",
        ] {
            assert!(openable(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn encodes_spaces_and_quotes() {
        let url = openable("https://example.com/a b\"c").unwrap();
        assert!(!url.as_str().contains(' ') && !url.as_str().contains('"'));
    }
}
