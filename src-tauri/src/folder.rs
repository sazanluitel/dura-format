//! The other images in the folder of an image the user opened, for the image viewer's filmstrip.
//! Only folders of files the page may already read (picked in a dialog or handed over by the system)
//! are listed, only image files are listed or read, and nothing is added to the persisted file scope.

use std::cmp::Ordering;
use std::path::{Path, PathBuf};

use tauri::{AppHandle, ipc::Response};
use tauri_plugin_fs::FsExt;

/// Formats the viewer can show or at least name. Keep in step with IMAGE_EXTENSIONS in src/imageview/format.ts.
pub const IMAGE_EXTENSIONS: &[&str] = &[
    "jpg", "jpeg", "jfif", "png", "apng", "gif", "webp", "bmp", "avif", "svg", "ico", "tif",
    "tiff", "heic", "heif",
];

/// A folder of camera photos can be large; the filmstrip has no use for more than this.
const MAX_LISTED: usize = 10_000;
/// Larger files are not read through this command (a 200 MB image is already extreme).
const MAX_BYTES: u64 = 200 * 1024 * 1024;

pub fn is_image(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| IMAGE_EXTENSIONS.iter().any(|x| e.eq_ignore_ascii_case(x)))
}

/// Orders names the way people number files: "img2" before "img10", case ignored.
pub fn natural_cmp(a: &str, b: &str) -> Ordering {
    let (mut x, mut y) = (a.chars().peekable(), b.chars().peekable());
    loop {
        match (x.peek().copied(), y.peek().copied()) {
            (None, None) => return a.cmp(b),
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(c), Some(d)) if c.is_ascii_digit() && d.is_ascii_digit() => {
                let take = |it: &mut std::iter::Peekable<std::str::Chars<'_>>| {
                    let mut s = String::new();
                    while let Some(ch) = it.peek().copied().filter(char::is_ascii_digit) {
                        s.push(ch);
                        it.next();
                    }
                    s
                };
                let (n, m) = (take(&mut x), take(&mut y));
                let (nt, mt) = (n.trim_start_matches('0'), m.trim_start_matches('0'));
                let ord = nt.len().cmp(&mt.len()).then_with(|| nt.cmp(mt));
                if ord != Ordering::Equal {
                    return ord;
                }
            }
            (Some(c), Some(d)) => {
                let ord = c.to_lowercase().cmp(d.to_lowercase());
                if ord != Ordering::Equal {
                    return ord;
                }
                x.next();
                y.next();
            }
        }
    }
}

/// The image file names in `dir`, naturally sorted.
pub fn list_images(dir: &Path) -> std::io::Result<Vec<String>> {
    let mut names: Vec<String> = std::fs::read_dir(dir)?
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| !n.starts_with('.') && is_image(Path::new(n)))
        .take(MAX_LISTED)
        .collect();
    names.sort_by(|a, b| natural_cmp(a, b));
    Ok(names)
}

/// `name` must be a bare file name with an image extension: no folders, no "..".
pub fn sibling(anchor: &Path, name: &str) -> Option<PathBuf> {
    let plain = Path::new(name);
    let bare = plain.file_name().is_some_and(|f| f == plain.as_os_str());
    if !bare || name.contains(['/', '\\']) || !is_image(plain) {
        return None;
    }
    Some(anchor.parent()?.join(plain))
}

fn allowed(app: &AppHandle, path: &Path) -> Result<(), String> {
    if app.fs_scope().is_allowed(path) {
        Ok(())
    } else {
        Err("that file was not opened in Dura Format".into())
    }
}

#[tauri::command]
pub fn folder_images(app: AppHandle, path: String) -> Result<Vec<String>, String> {
    let path = PathBuf::from(path);
    allowed(&app, &path)?;
    let dir = path.parent().ok_or("the file has no folder")?;
    list_images(dir).map_err(|e| format!("could not list the folder: {e}"))
}

#[tauri::command]
pub fn read_folder_image(app: AppHandle, path: String, name: String) -> Result<Response, String> {
    let anchor = PathBuf::from(path);
    allowed(&app, &anchor)?;
    let target = sibling(&anchor, &name).ok_or("not an image in the same folder")?;
    let meta = std::fs::metadata(&target).map_err(|e| format!("could not read {name}: {e}"))?;
    if !meta.is_file() {
        return Err(format!("{name} is not a file"));
    }
    if meta.len() > MAX_BYTES {
        return Err(format!("{name} is too large to open"));
    }
    let bytes = std::fs::read(&target).map_err(|e| format!("could not read {name}: {e}"))?;
    Ok(Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn sorts_numbers_by_value() {
        let mut v = vec!["img10.jpg", "IMG2.jpg", "img1.jpg", "a.png", "img02.jpg"];
        v.sort_by(|a, b| natural_cmp(a, b));
        assert_eq!(
            v,
            ["a.png", "img1.jpg", "IMG2.jpg", "img02.jpg", "img10.jpg"]
        );
    }

    #[test]
    fn sibling_accepts_only_bare_image_names() {
        let anchor = Path::new("/photos/a.jpg");
        assert_eq!(
            sibling(anchor, "b.PNG"),
            Some(PathBuf::from("/photos/b.PNG"))
        );
        assert_eq!(sibling(anchor, "../secret.jpg"), None);
        assert_eq!(sibling(anchor, "sub/b.jpg"), None);
        assert_eq!(sibling(anchor, "..\\b.jpg"), None);
        assert_eq!(sibling(anchor, "notes.txt"), None);
        assert_eq!(sibling(anchor, ".."), None);
        assert_eq!(sibling(anchor, ""), None);
    }

    #[test]
    fn lists_only_image_files() {
        let dir = std::env::temp_dir().join(format!("dura-folder-{}", std::process::id()));
        fs::create_dir_all(dir.join("sub.jpg")).unwrap();
        for n in ["b10.jpg", "b9.PNG", "notes.txt", ".hidden.png", "c.svg"] {
            fs::write(dir.join(n), b"x").unwrap();
        }
        assert_eq!(list_images(&dir).unwrap(), ["b9.PNG", "b10.jpg", "c.svg"]);
        fs::remove_dir_all(&dir).unwrap();
    }
}
