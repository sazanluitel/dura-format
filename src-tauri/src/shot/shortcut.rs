//! The screenshot shortcut as the user writes it ("Alt+A") and as Windows registers it (modifiers + key code).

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
