//! Linux screenshots. GNOME's own custom keyboard shortcut starts `dura-format --screenshot-now`, so nothing
//! runs in the background. The app captures the screen (X11 directly; Wayland through the desktop's
//! screenshot portal, which may ask the user once) and opens the editor. On Linux a copied picture lives only
//! as long as the program that copied it, so a small `--clip-serve` process keeps it until something else is
//! copied.
#![cfg_attr(not(target_os = "linux"), allow(dead_code))]

use std::path::PathBuf;

pub const NOW_ARG: &str = "--screenshot-now";
pub const CLIP_ARG: &str = "--clip-serve";

/// Monitors larger than this are not real screens; also bounds what `--clip-serve` accepts.
const MAX_SIDE: u32 = 32_768;
const MAX_PIXELS: u64 = 100_000_000;
const MAX_WINDOWS: usize = 512;

/// A capture of one monitor: position on the desktop, window frames relative to it, top-down RGBA.
pub struct Shot {
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
    pub windows: Vec<[i32; 4]>,
    pub rgba: Vec<u8>,
}

/// gsettings prints a string list as `['/a/', '/b/']`, or `@as []` when empty.
fn parse_list(out: &str) -> Vec<String> {
    let t = out.trim().trim_start_matches("@as").trim();
    let Some(inner) = t.strip_prefix('[').and_then(|r| r.strip_suffix(']')) else {
        return Vec::new();
    };
    inner
        .split(',')
        .map(|p| p.trim().trim_matches('\'').to_string())
        .filter(|p| !p.is_empty())
        .collect()
}

fn format_list(items: &[String]) -> String {
    let quoted: Vec<String> = items.iter().map(|i| gvariant_str(i)).collect();
    format!("[{}]", quoted.join(", "))
}

/// A GVariant string literal, as gsettings reads it.
fn gvariant_str(s: &str) -> String {
    format!("'{}'", s.replace('\\', "\\\\").replace('\'', "\\'"))
}

/// Reads a gsettings string value back (`'text'`).
fn parse_string(out: &str) -> String {
    let t = out.trim();
    let inner = t
        .strip_prefix('\'')
        .and_then(|r| r.strip_suffix('\''))
        .unwrap_or(t);
    inner.replace("\\'", "'").replace("\\\\", "\\")
}

/// The program path quoted for a desktop shortcut command (GNOME splits it like a shell would).
fn shell_quote(s: &str) -> String {
    if !s.is_empty()
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"/._-+".contains(&b))
    {
        s.to_string()
    } else {
        format!("'{}'", s.replace('\'', "'\\''"))
    }
}

/// `file:///home/x/a%20b.png` to a path; only local files.
fn path_from_uri(uri: &str) -> Option<PathBuf> {
    let rest = uri.strip_prefix("file://")?;
    if !rest.starts_with('/') {
        return None;
    }
    super::percent_decode(rest).map(PathBuf::from)
}

/// A window frame on the desktop, as a rectangle relative to the monitor and cut to it; None when too
/// little of it is on this monitor to be worth selecting.
fn clip_to(r: [i32; 4], mon: (i32, i32, i32, i32)) -> Option<[i32; 4]> {
    let (mx, my, mw, mh) = mon;
    let left = r[0].max(mx);
    let top = r[1].max(my);
    let right = r[0].saturating_add(r[2]).min(mx + mw);
    let bottom = r[1].saturating_add(r[3]).min(my + mh);
    (right - left >= 8 && bottom - top >= 8)
        .then(|| [left - mx, top - my, right - left, bottom - top])
}

/// Header of what `copy` sends to `--clip-serve`: width and height (u32, little-endian), then RGBA.
fn clip_header(width: u32, height: u32) -> [u8; 8] {
    let mut h = [0; 8];
    h[..4].copy_from_slice(&width.to_le_bytes());
    h[4..].copy_from_slice(&height.to_le_bytes());
    h
}

fn read_clip(bytes: &[u8]) -> Result<(u32, u32, &[u8]), String> {
    if bytes.len() < 8 {
        return Err("no picture".into());
    }
    let width = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
    let height = u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]);
    if width == 0
        || height == 0
        || width > MAX_SIDE
        || height > MAX_SIDE
        || u64::from(width) * u64::from(height) > MAX_PIXELS
        || bytes.len() - 8 != width as usize * height as usize * 4
    {
        return Err("the picture size does not match its pixels".into());
    }
    Ok((width, height, &bytes[8..]))
}

/// Which way to capture: Wayland only allows the portal; under X11 the screen is read directly.
#[cfg(target_os = "linux")]
fn is_wayland() -> bool {
    std::env::var_os("WAYLAND_DISPLAY").is_some()
        || std::env::var("XDG_SESSION_TYPE").is_ok_and(|t| t.eq_ignore_ascii_case("wayland"))
}

/// Captures the monitor under the mouse (X11) or the screen (Wayland).
#[cfg(target_os = "linux")]
pub fn capture() -> Result<Shot, String> {
    if is_wayland() {
        portal::capture()
    } else {
        x11::capture()
    }
}

#[cfg(target_os = "linux")]
mod x11 {
    use super::{MAX_WINDOWS, Shot, clip_to};
    use x11rb::connection::Connection;
    use x11rb::protocol::randr::ConnectionExt as _;
    use x11rb::protocol::xproto::{
        Atom, AtomEnum, ConnectionExt as _, ImageFormat, ImageOrder, Window,
    };

    fn err<E: std::fmt::Display>(e: E) -> String {
        format!("could not read the screen: {e}")
    }

    pub fn capture() -> Result<Shot, String> {
        let (conn, n) = x11rb::connect(None).map_err(err)?;
        let setup = conn.setup();
        let screen = setup.roots.get(n).ok_or("no X screen")?;
        let root = screen.root;
        let p = conn
            .query_pointer(root)
            .map_err(err)?
            .reply()
            .map_err(err)?;
        let (px, py) = (i32::from(p.root_x), i32::from(p.root_y));
        let full = (
            0,
            0,
            i32::from(screen.width_in_pixels),
            i32::from(screen.height_in_pixels),
        );
        let mon = conn
            .randr_get_monitors(root, true)
            .ok()
            .and_then(|c| c.reply().ok())
            .and_then(|r| {
                let ms: Vec<_> = r
                    .monitors
                    .iter()
                    .map(|m| {
                        (
                            (
                                i32::from(m.x),
                                i32::from(m.y),
                                i32::from(m.width),
                                i32::from(m.height),
                            ),
                            m.primary,
                        )
                    })
                    .collect();
                ms.iter()
                    .find(|((x, y, w, h), _)| px >= *x && py >= *y && px < x + w && py < y + h)
                    .or_else(|| ms.iter().find(|(_, primary)| *primary))
                    .map(|(m, _)| *m)
            })
            .unwrap_or(full);
        let (mx, my, mw, mh) = mon;
        if mw <= 0 || mh <= 0 {
            return Err("the screen has no size".into());
        }
        let img = conn
            .get_image(
                ImageFormat::Z_PIXMAP,
                root,
                mx as i16,
                my as i16,
                mw as u16,
                mh as u16,
                !0,
            )
            .map_err(err)?
            .reply()
            .map_err(err)?;
        let format = setup
            .pixmap_formats
            .iter()
            .find(|f| f.depth == img.depth)
            .ok_or("unknown screen colour format")?;
        if format.bits_per_pixel != 32 || setup.image_byte_order != ImageOrder::LSB_FIRST {
            return Err("this screen's colour format is not supported".into());
        }
        // 32-bit pixels: rows need no padding.
        let len = mw as usize * mh as usize * 4;
        if img.data.len() < len {
            return Err("the screen picture is cut short".into());
        }
        let mut rgba = Vec::with_capacity(len);
        for px in img.data[..len].as_chunks::<4>().0 {
            rgba.extend_from_slice(&[px[2], px[1], px[0], 255]);
        }
        let windows = window_frames(&conn, root, mon);
        Ok(Shot {
            width: mw as u32,
            height: mh as u32,
            x: mx,
            y: my,
            windows,
            rgba,
        })
    }

    fn atom(conn: &impl Connection, name: &[u8]) -> Option<Atom> {
        Some(conn.intern_atom(false, name).ok()?.reply().ok()?.atom)
    }

    fn values(conn: &impl Connection, w: Window, prop: Atom, kind: AtomEnum, len: u32) -> Vec<u32> {
        conn.get_property(false, w, prop, kind, 0, len)
            .ok()
            .and_then(|c| c.reply().ok())
            .and_then(|r| r.value32().map(Iterator::collect))
            .unwrap_or_default()
    }

    /// Frames of the windows on screen, front to back, for hover-to-select. Best effort: an empty list only
    /// means the user drags instead.
    fn window_frames(
        conn: &impl Connection,
        root: Window,
        mon: (i32, i32, i32, i32),
    ) -> Vec<[i32; 4]> {
        let (Some(stacking), Some(state), Some(hidden), Some(frame), Some(gtk)) = (
            atom(conn, b"_NET_CLIENT_LIST_STACKING"),
            atom(conn, b"_NET_WM_STATE"),
            atom(conn, b"_NET_WM_STATE_HIDDEN"),
            atom(conn, b"_NET_FRAME_EXTENTS"),
            atom(conn, b"_GTK_FRAME_EXTENTS"),
        ) else {
            return Vec::new();
        };
        let mut out = Vec::new();
        // The stacking list runs bottom to top.
        for w in values(conn, root, stacking, AtomEnum::WINDOW, 4096)
            .into_iter()
            .rev()
        {
            if values(conn, w, state, AtomEnum::ATOM, 64).contains(&hidden) {
                continue;
            }
            let geometry = conn.get_geometry(w).ok().and_then(|c| c.reply().ok());
            let origin = conn
                .translate_coordinates(w, root, 0, 0)
                .ok()
                .and_then(|c| c.reply().ok());
            let (Some(g), Some(t)) = (geometry, origin) else {
                continue;
            };
            let (mut x, mut y) = (i32::from(t.dst_x), i32::from(t.dst_y));
            let (mut w_, mut h_) = (i32::from(g.width), i32::from(g.height));
            // Server-drawn title bars lie outside the window; GTK's own shadows lie inside it.
            if let [l, r, top, b] = values(conn, w, frame, AtomEnum::CARDINAL, 4)[..] {
                x -= l as i32;
                y -= top as i32;
                w_ += (l + r) as i32;
                h_ += (top + b) as i32;
            } else if let [l, r, top, b] = values(conn, w, gtk, AtomEnum::CARDINAL, 4)[..] {
                x += l as i32;
                y += top as i32;
                w_ -= (l + r) as i32;
                h_ -= (top + b) as i32;
            }
            if let Some(rect) = clip_to([x, y, w_, h_], mon) {
                out.push(rect);
                if out.len() >= MAX_WINDOWS {
                    break;
                }
            }
        }
        out
    }
}

#[cfg(target_os = "linux")]
mod portal {
    use super::{MAX_PIXELS, Shot, path_from_uri};
    use std::collections::HashMap;
    use std::path::Path;
    use zbus::blocking::{Connection, Proxy};
    use zbus::zvariant::{OwnedObjectPath, OwnedValue, Value};

    const DESKTOP: &str = "org.freedesktop.portal.Desktop";

    fn bus_err(e: zbus::Error) -> String {
        format!("could not ask the desktop for a screenshot: {e}")
    }

    pub fn capture() -> Result<Shot, String> {
        let conn = Connection::session().map_err(bus_err)?;
        let sender = conn
            .unique_name()
            .ok_or("not connected to the desktop")?
            .as_str()
            .trim_start_matches(':')
            .replace('.', "_");
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or_default();
        let token = format!("dura_{}_{stamp}", std::process::id());
        // Listen on the request's path before asking, so a quick answer is not missed.
        let path = format!("/org/freedesktop/portal/desktop/request/{sender}/{token}");
        let request = Proxy::new(
            &conn,
            DESKTOP,
            path.as_str(),
            "org.freedesktop.portal.Request",
        )
        .map_err(bus_err)?;
        let mut answers = request.receive_signal("Response").map_err(bus_err)?;
        let portal = Proxy::new(
            &conn,
            DESKTOP,
            "/org/freedesktop/portal/desktop",
            "org.freedesktop.portal.Screenshot",
        )
        .map_err(bus_err)?;
        let mut options: HashMap<&str, Value<'_>> = HashMap::new();
        options.insert("handle_token", Value::from(token.as_str()));
        options.insert("interactive", Value::from(false));
        let _: OwnedObjectPath = portal.call("Screenshot", &("", options)).map_err(bus_err)?;
        let answer = answers.next().ok_or("the desktop did not answer")?;
        let (code, results): (u32, HashMap<String, OwnedValue>) =
            answer.body().deserialize().map_err(bus_err)?;
        match code {
            0 => {}
            1 => return Err("the screenshot was cancelled".into()),
            _ => return Err("the desktop did not allow the screenshot".into()),
        }
        let uri = results
            .get("uri")
            .and_then(|v| <&str>::try_from(&**v).ok().map(str::to_string))
            .ok_or("the desktop sent no picture")?;
        let file = path_from_uri(&uri).ok_or("the picture is not a local file")?;
        let read = read_png(&file);
        // The desktop saved the capture as a file for us; it must not stay on disk.
        if let Err(e) = std::fs::remove_file(&file) {
            eprintln!("could not remove {}: {e}", file.display());
        }
        let (width, height, rgba) = read?;
        Ok(Shot {
            width,
            height,
            x: 0,
            y: 0,
            windows: Vec::new(),
            rgba,
        })
    }

    fn read_png(path: &Path) -> Result<(u32, u32, Vec<u8>), String> {
        let err = |e: &dyn std::fmt::Display| format!("could not read the screen picture: {e}");
        let file = std::fs::File::open(path).map_err(|e| err(&e))?;
        let mut decoder = png::Decoder::new(std::io::BufReader::new(file));
        decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
        let mut reader = decoder.read_info().map_err(|e| err(&e))?;
        let (w, h) = (reader.info().width, reader.info().height);
        if w == 0 || h == 0 || u64::from(w) * u64::from(h) > MAX_PIXELS {
            return Err("the screen picture has no usable size".into());
        }
        let size = reader
            .output_buffer_size()
            .ok_or("the screen picture is too large")?;
        let mut buf = vec![0; size];
        let info = reader.next_frame(&mut buf).map_err(|e| err(&e))?;
        let data = &buf[..info.buffer_size()];
        let rgba: Vec<u8> = match info.color_type {
            png::ColorType::Rgba => data.to_vec(),
            png::ColorType::Rgb => data
                .as_chunks::<3>()
                .0
                .iter()
                .flat_map(|p| [p[0], p[1], p[2], 255])
                .collect(),
            png::ColorType::Grayscale => data.iter().flat_map(|&v| [v, v, v, 255]).collect(),
            png::ColorType::GrayscaleAlpha => data
                .as_chunks::<2>()
                .0
                .iter()
                .flat_map(|p| [p[0], p[0], p[0], p[1]])
                .collect(),
            png::ColorType::Indexed => return Err("unexpected screen picture format".into()),
        };
        if rgba.len() != w as usize * h as usize * 4 {
            return Err("the screen picture is cut short".into());
        }
        Ok((w, h, rgba))
    }
}

/// The shortcut lives in GNOME's own custom keyboard shortcuts (Settings > Keyboard), which work on X11
/// and Wayland alike.
#[cfg(target_os = "linux")]
pub mod gnome {
    use super::{NOW_ARG, format_list, gvariant_str, parse_list, parse_string, shell_quote};
    use crate::shot::shortcut::Shortcut;

    const SCHEMA: &str = "org.gnome.settings-daemon.plugins.media-keys";
    const KEY_PATH: &str =
        "/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/dura-format-screenshot/";

    fn ours() -> String {
        format!("{SCHEMA}.custom-keybinding:{KEY_PATH}")
    }

    fn gsettings(args: &[&str]) -> Result<String, String> {
        let out = std::process::Command::new("gsettings")
            .args(args)
            .output()
            .map_err(|e| format!("could not reach the desktop settings: {e}"))?;
        if out.status.success() {
            Ok(String::from_utf8_lossy(&out.stdout).into_owned())
        } else {
            Err(format!(
                "the desktop settings refused the change: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ))
        }
    }

    fn list() -> Result<Vec<String>, String> {
        gsettings(&["get", SCHEMA, "custom-keybindings"]).map(|o| parse_list(&o))
    }

    /// GNOME (and desktops built on it, such as Zorin and Ubuntu) has custom shortcuts; others do not.
    pub fn available() -> bool {
        list().is_ok()
    }

    pub fn enabled() -> bool {
        list().is_ok_and(|l| l.iter().any(|p| p == KEY_PATH))
    }

    pub fn current() -> Option<Shortcut> {
        let accel = parse_string(&gsettings(&["get", &ours(), "binding"]).ok()?);
        Shortcut::from_gnome_accel(&accel)
    }

    fn command() -> Result<String, String> {
        let exe = std::env::current_exe()
            .map_err(|e| format!("could not find the app's program file: {e}"))?;
        Ok(format!("{} {NOW_ARG}", shell_quote(&exe.to_string_lossy())))
    }

    /// The shortcut still starts this copy of the app (it may have been moved or updated).
    pub fn command_current() -> bool {
        let Ok(want) = command() else { return true };
        gsettings(&["get", &ours(), "command"]).is_ok_and(|o| parse_string(&o) == want)
    }

    pub fn set(on: bool, shortcut: &Shortcut) -> Result<(), String> {
        let mut paths = list()?;
        paths.retain(|p| p != KEY_PATH);
        let key = ours();
        if on {
            gsettings(&["set", &key, "name", &gvariant_str("Dura Format screenshot")])?;
            gsettings(&["set", &key, "command", &gvariant_str(&command()?)])?;
            gsettings(&[
                "set",
                &key,
                "binding",
                &gvariant_str(&shortcut.gnome_accel()),
            ])?;
            paths.push(KEY_PATH.to_string());
        } else {
            for field in ["name", "command", "binding"] {
                gsettings(&["reset", &key, field])?;
            }
        }
        gsettings(&["set", SCHEMA, "custom-keybindings", &format_list(&paths)]).map(|_| ())
    }
}

/// Puts the finished screenshot on the clipboard through a `--clip-serve` process that keeps it there
/// after the editor (and perhaps the app) has closed.
#[cfg(target_os = "linux")]
pub fn copy(width: u32, height: u32, rgba: &[u8]) -> Result<(), String> {
    use std::io::{BufRead, Write};
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};

    let exe = std::env::current_exe().map_err(|e| format!("could not copy: {e}"))?;
    let mut child = Command::new(exe)
        .arg(CLIP_ARG)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        // Its own process group, so closing a terminal the app was started from does not end it.
        .process_group(0)
        .spawn()
        .map_err(|e| format!("could not copy: {e}"))?;
    let (stdin, stdout) = (child.stdin.take(), child.stdout.take());
    // It lives until something else is copied, which may be after this app has moved on: reap it from a
    // thread so it does not stay behind as a zombie while the app keeps running.
    std::thread::spawn(move || {
        if let Err(e) = child.wait() {
            eprintln!("could not wait for the clipboard process: {e}");
        }
    });
    let mut stdin = stdin.ok_or("could not copy")?;
    stdin
        .write_all(&clip_header(width, height))
        .and_then(|_| stdin.write_all(rgba))
        .map_err(|e| format!("could not copy: {e}"))?;
    drop(stdin);
    let mut line = String::new();
    std::io::BufReader::new(stdout.ok_or("could not copy")?)
        .read_line(&mut line)
        .map_err(|e| format!("could not copy: {e}"))?;
    match line.trim() {
        "ok" => Ok(()),
        "" => Err("could not copy: the clipboard process stopped".into()),
        other => Err(format!("could not copy: {other}")),
    }
}

/// `dura-format --clip-serve`: reads one picture, owns the clipboard until something else is copied, exits.
#[cfg(target_os = "linux")]
pub fn serve_clipboard() -> i32 {
    use arboard::SetExtLinux;
    use std::io::{Read, Write};

    let mut input = Vec::new();
    let reply = |text: &str| {
        let mut out = std::io::stdout();
        let _ = writeln!(out, "{text}");
        let _ = out.flush();
    };
    if let Err(e) = std::io::stdin().read_to_end(&mut input) {
        reply(&format!("no picture: {e}"));
        return 1;
    }
    let (width, height, rgba) = match read_clip(&input) {
        Ok(v) => v,
        Err(e) => {
            reply(&e);
            return 1;
        }
    };
    let mut clipboard = match arboard::Clipboard::new() {
        Ok(c) => c,
        Err(e) => {
            reply(&format!("the clipboard is not available: {e}"));
            return 1;
        }
    };
    // Answer before blocking: `wait` returns only once another program owns the clipboard.
    reply("ok");
    let image = arboard::ImageData {
        width: width as usize,
        height: height as usize,
        bytes: std::borrow::Cow::Borrowed(rgba),
    };
    match clipboard.set().wait().image(image) {
        Ok(()) => 0,
        Err(e) => {
            eprintln!("could not keep the picture on the clipboard: {e}");
            1
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_and_writes_gsettings_values() {
        assert_eq!(parse_list("@as []\n"), Vec::<String>::new());
        assert_eq!(
            parse_list("['/a/custom0/', '/b/dura/']\n"),
            vec!["/a/custom0/".to_string(), "/b/dura/".to_string()]
        );
        assert_eq!(format_list(&["/a/".into(), "/b/".into()]), "['/a/', '/b/']");
        assert_eq!(format_list(&[]), "[]");
        assert_eq!(gvariant_str("it's"), r"'it\'s'");
        assert_eq!(parse_string("'it\\'s'\n"), "it's");
        assert_eq!(parse_string(&gvariant_str(r"a\b")), r"a\b");
    }

    #[test]
    fn quotes_program_paths_for_the_shortcut_command() {
        assert_eq!(shell_quote("/usr/bin/dura-format"), "/usr/bin/dura-format");
        assert_eq!(
            shell_quote("/home/me/Apps/Dura Format.AppImage"),
            "'/home/me/Apps/Dura Format.AppImage'"
        );
        assert_eq!(shell_quote("/tmp/it's"), r"'/tmp/it'\''s'");
    }

    #[test]
    fn only_local_file_uris_become_paths() {
        assert_eq!(
            path_from_uri("file:///home/me/Pictures/Screenshot%20from%202026.png"),
            Some(PathBuf::from("/home/me/Pictures/Screenshot from 2026.png"))
        );
        assert_eq!(path_from_uri("https://example.com/a.png"), None);
        assert_eq!(path_from_uri("file://server/share/a.png"), None);
    }

    #[test]
    fn window_frames_are_cut_to_the_monitor() {
        let mon = (1920, 0, 1920, 1080);
        assert_eq!(clip_to([1800, -20, 400, 300], mon), Some([0, 0, 280, 280]));
        assert_eq!(clip_to([0, 0, 1915, 500], mon), None);
        assert_eq!(clip_to([2000, 100, 5, 5], mon), None);
    }

    #[test]
    fn the_clipboard_process_checks_what_it_is_sent() {
        let mut msg = clip_header(2, 1).to_vec();
        msg.extend_from_slice(&[1, 2, 3, 4, 5, 6, 7, 8]);
        let (w, h, px) = read_clip(&msg).unwrap();
        assert_eq!((w, h, px.len()), (2, 1, 8));
        assert!(read_clip(&msg[..msg.len() - 1]).is_err());
        assert!(read_clip(&clip_header(0, 1)).is_err());
        assert!(read_clip(&clip_header(40_000, 1)).is_err());
        assert!(read_clip(&[1, 2]).is_err());
    }
}
