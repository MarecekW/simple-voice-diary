//! The few words the Rust side shows itself (the menu of the mark in the menu bar or tray), from
//! the same catalogs as the windows: the desktop's wording over the phone's.

use serde_json::Value;

pub struct Words {
    desktop: Value,
    phone: Value,
}

impl Words {
    pub fn load() -> Self {
        let read = |text: &str| serde_json::from_str(text).unwrap_or(Value::Null);
        Self {
            desktop: read(include_str!("../../src/i18n/desktop.json")),
            phone: read(include_str!("../../../mobile/src/lib/i18n/locales/en.json")),
        }
    }

    pub fn get(&self, key: &str) -> String {
        let find = |root: &Value| {
            key.split('.')
                .try_fold(root, |node, part| node.get(part))
                .and_then(Value::as_str)
                .map(str::to_owned)
        };
        // Off the Mac: its wording for a computer that is not one.
        (!cfg!(target_os = "macos"))
            .then(|| find(&self.desktop["pc"]))
            .flatten()
            .or_else(|| find(&self.desktop))
            .or_else(|| find(&self.phone))
            .unwrap_or_else(|| key.to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::Words;

    #[test]
    fn finds_the_desktops_words_then_the_phones() {
        let words = Words::load();
        assert_eq!(words.get("menubar.open"), "Open the diary");
        assert_eq!(words.get("app.name"), "Simple Voice Diary");
        assert_eq!(words.get("no.such.key"), "no.such.key");
    }
}
