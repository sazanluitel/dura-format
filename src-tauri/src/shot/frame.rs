//! The screen picture the helper hands to the app, and the bitmap put on the clipboard. Kept free of
//! Windows calls so the byte layouts are tested on every platform.

const MAGIC: &[u8; 8] = b"DFSHOT01";
const HEADER: usize = 8 + 6 * 4;
/// 8K is 33 MP; anything larger is not a real screen.
const MAX_PIXELS: u64 = 100_000_000;
const MAX_SIDE: u32 = 32_768;
const MAX_WINDOWS: u32 = 4096;

/// Shared-memory names look like `Local\DuraFormatShot-<pid>-<n>`; anything else on the command line is
/// refused, so the app only ever opens what the helper made.
pub const NAME_PREFIX: &str = "Local\\DuraFormatShot-";

pub fn valid_name(name: &str) -> bool {
    name.len() <= 64
        && name.strip_prefix(NAME_PREFIX).is_some_and(|rest| {
            !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit() || b == b'-')
        })
}

pub struct Capture<'a> {
    pub width: u32,
    pub height: u32,
    pub dpi: u32,
    /// Monitor position on the virtual screen, in physical pixels.
    pub x: i32,
    pub y: i32,
    /// Window frames, front to back, relative to the monitor: x, y, width, height.
    pub windows: Vec<[i32; 4]>,
    /// Top-down BGRA rows.
    pub bgra: &'a [u8],
}

fn u32_at(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

fn i32_at(b: &[u8], at: usize) -> i32 {
    i32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

pub fn encode(
    width: u32,
    height: u32,
    dpi: u32,
    x: i32,
    y: i32,
    windows: &[[i32; 4]],
    bgra: &[u8],
) -> Vec<u8> {
    let mut out = Vec::with_capacity(HEADER + windows.len() * 16 + bgra.len());
    out.extend_from_slice(MAGIC);
    for v in [width, height, dpi, windows.len() as u32] {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out.extend_from_slice(&x.to_le_bytes());
    out.extend_from_slice(&y.to_le_bytes());
    for r in windows {
        for v in r {
            out.extend_from_slice(&v.to_le_bytes());
        }
    }
    out.extend_from_slice(bgra);
    out
}

/// Reads and checks a capture; the bytes come from another process, so every size is checked first.
pub fn decode(b: &[u8]) -> Result<Capture<'_>, String> {
    if b.len() < HEADER || &b[..8] != MAGIC {
        return Err("not a Dura Format screen capture".into());
    }
    let (width, height, dpi, count) = (u32_at(b, 8), u32_at(b, 12), u32_at(b, 16), u32_at(b, 20));
    let (x, y) = (i32_at(b, 24), i32_at(b, 28));
    if width == 0 || height == 0 || width > MAX_SIDE || height > MAX_SIDE {
        return Err("the capture has no usable size".into());
    }
    if u64::from(width) * u64::from(height) > MAX_PIXELS || count > MAX_WINDOWS {
        return Err("the capture is too large".into());
    }
    let rects_end = HEADER + count as usize * 16;
    let pixels = width as usize * height as usize * 4;
    if b.len() < rects_end + pixels {
        return Err("the capture is cut short".into());
    }
    let windows = (0..count as usize)
        .map(|i| {
            let at = HEADER + i * 16;
            [
                i32_at(b, at),
                i32_at(b, at + 4),
                i32_at(b, at + 8),
                i32_at(b, at + 12),
            ]
        })
        .collect();
    Ok(Capture {
        width,
        height,
        dpi,
        x,
        y,
        windows,
        bgra: &b[rects_end..rects_end + pixels],
    })
}

fn page_header(width: u32, height: u32, dpi: u32, windows: &[[i32; 4]], pixels: usize) -> Vec<u8> {
    let mut out = Vec::with_capacity(16 + windows.len() * 16 + pixels);
    for v in [width, height, dpi, windows.len() as u32] {
        out.extend_from_slice(&v.to_le_bytes());
    }
    for r in windows {
        for v in r {
            out.extend_from_slice(&v.to_le_bytes());
        }
    }
    out
}

/// What the screenshot page reads: width, height, dpi, window count, the windows, then RGBA pixels.
pub fn page_payload(c: &Capture<'_>) -> Vec<u8> {
    let mut out = page_header(c.width, c.height, c.dpi, &c.windows, c.bgra.len());
    for px in c.bgra.as_chunks::<4>().0 {
        // Screen captures carry no alpha; the page needs it opaque.
        out.extend_from_slice(&[px[2], px[1], px[0], 255]);
    }
    out
}

/// The page payload from RGBA pixels already captured in this process (Linux). Alpha is forced opaque.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn page_payload_rgba(
    width: u32,
    height: u32,
    windows: &[[i32; 4]],
    rgba: &[u8],
) -> Result<Vec<u8>, String> {
    if width == 0
        || height == 0
        || width > MAX_SIDE
        || height > MAX_SIDE
        || rgba.len() != width as usize * height as usize * 4
    {
        return Err("the capture has no usable size".into());
    }
    let mut out = page_header(width, height, 96, windows, rgba.len());
    for px in rgba.as_chunks::<4>().0 {
        out.extend_from_slice(&[px[0], px[1], px[2], 255]);
    }
    Ok(out)
}

/// A CF_DIB clipboard bitmap (header + bottom-up BGRA rows) from top-down RGBA pixels.
pub fn dib_from_rgba(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    let row = width as usize * 4;
    if width == 0
        || height == 0
        || width > MAX_SIDE
        || height > MAX_SIDE
        || rgba.len() != row * height as usize
    {
        return Err("the picture size does not match its pixels".into());
    }
    let mut out = Vec::with_capacity(40 + rgba.len());
    out.extend_from_slice(&40u32.to_le_bytes());
    out.extend_from_slice(&(width as i32).to_le_bytes());
    // Positive height: rows bottom-up, the form every app reads.
    out.extend_from_slice(&(height as i32).to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&32u16.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&(rgba.len() as u32).to_le_bytes());
    out.extend_from_slice(&[0u8; 16]);
    for line in rgba.chunks_exact(row).rev() {
        for px in line.as_chunks::<4>().0 {
            out.extend_from_slice(&[px[2], px[1], px[0], px[3]]);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_capture_survives_the_trip_and_reaches_the_page_as_rgba() {
        let bgra = [1, 2, 3, 0, 4, 5, 6, 0];
        let bytes = encode(2, 1, 144, -1920, 0, &[[10, 20, 30, 40]], &bgra);
        let c = decode(&bytes).unwrap();
        assert_eq!((c.width, c.height, c.dpi, c.x, c.y), (2, 1, 144, -1920, 0));
        assert_eq!(c.windows, vec![[10, 20, 30, 40]]);
        let page = page_payload(&c);
        assert_eq!(
            &page[..16],
            &[2, 0, 0, 0, 1, 0, 0, 0, 144, 0, 0, 0, 1, 0, 0, 0]
        );
        assert_eq!(&page[32..], &[3, 2, 1, 255, 6, 5, 4, 255]);
    }

    #[test]
    fn refuses_damaged_or_oversized_captures() {
        let good = encode(2, 2, 96, 0, 0, &[], &[0; 16]);
        assert!(decode(&good[..good.len() - 1]).is_err());
        assert!(decode(b"DFSHOT00").is_err());
        let mut huge = good.clone();
        huge[8..12].copy_from_slice(&40_000u32.to_le_bytes());
        assert!(decode(&huge).is_err());
        let mut many = good.clone();
        many[20..24].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(decode(&many).is_err());
        let mut empty = good;
        empty[8..12].copy_from_slice(&0u32.to_le_bytes());
        assert!(decode(&empty).is_err());
    }

    #[test]
    fn rgba_captures_reach_the_page_opaque_and_sizes_are_checked() {
        let page = page_payload_rgba(2, 1, &[[1, 2, 3, 4]], &[9, 8, 7, 0, 6, 5, 4, 128]).unwrap();
        assert_eq!(&page[..4], &2u32.to_le_bytes());
        assert_eq!(&page[12..16], &1u32.to_le_bytes());
        assert_eq!(&page[32..], &[9, 8, 7, 255, 6, 5, 4, 255]);
        assert!(page_payload_rgba(2, 2, &[], &[0; 8]).is_err());
        assert!(page_payload_rgba(0, 1, &[], &[]).is_err());
    }

    #[test]
    fn clipboard_bitmap_is_bottom_up_bgra() {
        // Two rows: red on top, blue below.
        let dib = dib_from_rgba(1, 2, &[255, 0, 0, 255, 0, 0, 255, 255]).unwrap();
        assert_eq!(dib.len(), 48);
        assert_eq!(i32::from_le_bytes(dib[8..12].try_into().unwrap()), 2);
        assert_eq!(&dib[40..44], &[255, 0, 0, 255]);
        assert_eq!(&dib[44..48], &[0, 0, 255, 255]);
        assert!(dib_from_rgba(2, 2, &[0; 4]).is_err());
    }

    #[test]
    fn only_helper_names_are_accepted() {
        assert!(valid_name("Local\\DuraFormatShot-1234-7"));
        assert!(!valid_name("Local\\DuraFormatShot-"));
        assert!(!valid_name("Global\\DuraFormatShot-1"));
        assert!(!valid_name("Local\\DuraFormatShot-1\\..\\x"));
        assert!(!valid_name(&format!("{NAME_PREFIX}{}", "1".repeat(60))));
    }
}
