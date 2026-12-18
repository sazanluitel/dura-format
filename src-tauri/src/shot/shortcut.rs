//! The screenshot shortcut as the user writes it ("Alt+A"), as Windows registers it (modifiers + key code)
//! and as GNOME stores it ("<Alt>a").

pub const MOD_ALT: u32 = 0x1;
pub const MOD_CONTROL: u32 = 0x2;
pub const MOD_SHIFT: u32 = 0x4;

pub const DEFAULT: &str = "Alt+A";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Shortcut {
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    /// Windows virtual-key code.
    pub vk: u32,
}

const PRINT_SCREEN: u32 = 0x2C;

fn key_code(name: &str) -> Option<u32> {
    let upper = name.to_ascii_uppercase();
    if upper == "PRINTSCREEN" || upper == "PRTSC" {
        return Some(PRINT_SCREEN);
    }
    let mut chars = upper.chars();
    if let (Some(c), None) = (chars.next(), chars.next())
        && (c.is_ascii_uppercase() || c.is_ascii_digit())
    {
        return Some(c as u32);
    }
    let n: u32 = upper.strip_prefix('F')?.parse().ok()?;
    (1..=12).contains(&n).then_some(0x6F + n)
}

fn key_name(vk: u32) -> String {
    match vk {
        PRINT_SCREEN => "PrintScreen".into(),
        0x70..=0x7B => format!("F{}", vk - 0x6F),
        _ => char::from_u32(vk).map(String::from).unwrap_or_default(),
    }
}

impl Shortcut {
    /// Parses "Ctrl+Shift+S", "alt + a", "PrintScreen". Rejects combinations that would take a key away
    /// from every other app: a plain letter, Shift+letter (capitals) and Ctrl+letter (copy, paste, save).
    pub fn parse(text: &str) -> Result<Shortcut, String> {
        let mut s = Shortcut {
            ctrl: false,
            alt: false,
            shift: false,
            vk: 0,
        };
        let parts: Vec<&str> = text.split('+').map(str::trim).collect();
        if parts.iter().any(|p| p.is_empty()) {
            return Err("Write the shortcut like Alt+A".into());
        }
        for (i, part) in parts.iter().enumerate() {
            let last = i == parts.len() - 1;
            match part.to_ascii_lowercase().as_str() {
                "ctrl" | "control" if !last => s.ctrl = true,
                "alt" if !last => s.alt = true,
                "shift" if !last => s.shift = true,
                _ if last => s.vk = key_code(part).ok_or_else(|| {
                    format!(
                        "{part} cannot be used; use a letter, a number, F1 to F12 or PrintScreen"
                    )
                })?,
                _ => return Err(format!("{part} is not Ctrl, Alt or Shift")),
            }
        }
        if s.vk == PRINT_SCREEN {
            return Ok(s);
        }
        if !s.ctrl && !s.alt {
            return Err("Add Ctrl or Alt, so the key still types normally in other apps".into());
        }
        if s.ctrl && !s.alt && !s.shift {
            return Err(
                "Ctrl with one key is used by other apps (copy, paste, save). Add Alt or Shift"
                    .into(),
            );
        }
        Ok(s)
    }

    pub fn modifiers(&self) -> u32 {
        let mut m = 0;
        if self.ctrl {
            m |= MOD_CONTROL;
        }
        if self.alt {
            m |= MOD_ALT;
        }
        if self.shift {
            m |= MOD_SHIFT;
        }
        m
    }

    /// The canonical form shown in Settings and stored: "Ctrl+Alt+Shift+Key".
    pub fn label(&self) -> String {
        let mut out = String::new();
        for (on, name) in [
            (self.ctrl, "Ctrl+"),
            (self.alt, "Alt+"),
            (self.shift, "Shift+"),
        ] {
            if on {
                out.push_str(name);
            }
        }
        out.push_str(&key_name(self.vk));
        out
    }

    /// The GNOME accelerator for a custom keyboard shortcut: "<Control><Alt>a", "Print", "<Alt>F12".
    pub fn gnome_accel(&self) -> String {
        let mut out = String::new();
        for (on, name) in [
            (self.ctrl, "<Control>"),
            (self.alt, "<Alt>"),
            (self.shift, "<Shift>"),
        ] {
            if on {
                out.push_str(name);
            }
        }
        out.push_str(&match self.vk {
            PRINT_SCREEN => "Print".to_string(),
            0x41..=0x5A => key_name(self.vk).to_ascii_lowercase(),
            _ => key_name(self.vk),
        });
        out
    }

    /// Reads back what `gnome_accel` wrote; None for anything else (a binding the user changed in GNOME
    /// Settings to keys this app cannot show).
    pub fn from_gnome_accel(accel: &str) -> Option<Shortcut> {
        let mut rest = accel.trim();
        let mut label = String::new();
        while let Some(after) = rest.strip_prefix('<') {
            let (name, tail) = after.split_once('>')?;
            label.push_str(match name.to_ascii_lowercase().as_str() {
                "control" | "ctrl" | "primary" => "Ctrl+",
                "alt" => "Alt+",
                "shift" => "Shift+",
                _ => return None,
            });
            rest = tail;
        }
        label.push_str(if rest == "Print" { "PrintScreen" } else { rest });
        Shortcut::parse(&label).ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_common_shortcuts_in_any_case_and_spacing() {
        let s = Shortcut::parse("alt + a").unwrap();
        assert_eq!((s.alt, s.ctrl, s.shift, s.vk), (true, false, false, 0x41));
        assert_eq!(s.label(), "Alt+A");
        assert_eq!(s.modifiers(), MOD_ALT);
        assert_eq!(
            Shortcut::parse("Shift+Ctrl+s").unwrap().label(),
            "Ctrl+Shift+S"
        );
        assert_eq!(Shortcut::parse("Ctrl+Alt+F12").unwrap().vk, 0x7B);
        assert_eq!(Shortcut::parse("Alt+7").unwrap().label(), "Alt+7");
        assert_eq!(Shortcut::parse("PrintScreen").unwrap().modifiers(), 0);
        assert_eq!(Shortcut::parse(DEFAULT).unwrap().label(), DEFAULT);
    }

    #[test]
    fn converts_to_and_from_gnome_accelerators() {
        for (label, accel) in [
            ("Alt+A", "<Alt>a"),
            ("Ctrl+Alt+Shift+S", "<Control><Alt><Shift>s"),
            ("Alt+F12", "<Alt>F12"),
            ("Ctrl+Alt+7", "<Control><Alt>7"),
            ("PrintScreen", "Print"),
        ] {
            let s = Shortcut::parse(label).unwrap();
            assert_eq!(s.gnome_accel(), accel);
            assert_eq!(Shortcut::from_gnome_accel(accel), Some(s));
        }
        assert_eq!(
            Shortcut::from_gnome_accel("<Primary><Alt>a").map(|s| s.label()),
            Some("Ctrl+Alt+A".into())
        );
        assert_eq!(Shortcut::from_gnome_accel("<Super>a"), None);
        assert_eq!(Shortcut::from_gnome_accel("<Alt"), None);
        assert_eq!(Shortcut::from_gnome_accel("a"), None);
    }

    #[test]
    fn refuses_shortcuts_that_would_break_typing_or_other_apps() {
        assert!(Shortcut::parse("A").is_err());
        assert!(Shortcut::parse("Shift+A").is_err());
        assert!(Shortcut::parse("Ctrl+C").is_err());
        assert!(Shortcut::parse("Alt+").is_err());
        assert!(Shortcut::parse("Alt+Tab").is_err());
        assert!(Shortcut::parse("Alt+F13").is_err());
        assert!(Shortcut::parse("Win+A").is_err());
        assert!(Shortcut::parse("A+Alt").is_err());
        assert!(Shortcut::parse("").is_err());
    }
}
