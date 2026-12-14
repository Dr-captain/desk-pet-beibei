use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

/// 和前端 `src/settings/types.ts` 里的 Settings 一一对应。
/// 字段名用 camelCase 直通，避免两边各写一遍转换。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub breed: String,
    pub scale: f64,
    pub layout: String,
    pub show_key_labels: bool,
    pub show_key_bubbles: bool,
    pub privacy_mode: bool,
    pub paused: bool,
    pub reduced_motion: bool,
    pub handover_animation: bool,
    pub show_menu_bar_icon: bool,
    pub click_through: bool,
    pub keep_on_top: bool,
    pub keyboard_sound_enabled: bool,
    pub volume: f64,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            breed: "charcoal".into(),
            scale: 1.0,
            layout: "ansi".into(),
            show_key_labels: false,
            show_key_bubbles: true,
            privacy_mode: false,
            paused: false,
            reduced_motion: false,
            handover_animation: true,
            show_menu_bar_icon: true,
            click_through: false,
            keep_on_top: true,
            keyboard_sound_enabled: true,
            volume: 0.6,
        }
    }
}

fn config_path() -> Option<PathBuf> {
    let base = dirs_config_root()?;
    Some(base.join("dev.deskpet.app").join("settings.json"))
}

/// 配置目录。只用标准库，不为一行路径再引一个依赖。
fn dirs_config_root() -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var_os("HOME")?;
        Some(
            PathBuf::from(home)
                .join("Library")
                .join("Application Support"),
        )
    }
    #[cfg(target_os = "windows")]
    {
        let appdata = std::env::var_os("APPDATA")?;
        Some(PathBuf::from(appdata))
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let home = std::env::var_os("HOME")?;
        Some(PathBuf::from(home).join(".config"))
    }
}

impl Settings {
    pub fn normalize_desktop_controls(&mut self) {
        // 隐藏图标时保留桌宠上的右键设置入口。
        if !self.show_menu_bar_icon {
            self.click_through = false;
        }
    }

    /// 逐字段解析：单个字段类型不对只丢那个字段。
    /// 整份 `from_str` 只要有一个坏字段就整体失败，再 `unwrap_or_default()` 会把品种、布局、音量全部重置。
    fn parse_lenient(raw: &str) -> Self {
        let value: serde_json::Value = serde_json::from_str(raw).unwrap_or(serde_json::Value::Null);
        let defaults = Self::default();
        Self {
            breed: field(&value, "breed", defaults.breed),
            scale: field(&value, "scale", defaults.scale),
            layout: field(&value, "layout", defaults.layout),
            show_key_labels: field(&value, "showKeyLabels", defaults.show_key_labels),
            show_key_bubbles: field(&value, "showKeyBubbles", defaults.show_key_bubbles),
            privacy_mode: field(&value, "privacyMode", defaults.privacy_mode),
            paused: field(&value, "paused", defaults.paused),
            reduced_motion: field(&value, "reducedMotion", defaults.reduced_motion),
            handover_animation: field(&value, "handoverAnimation", defaults.handover_animation),
            show_menu_bar_icon: field(&value, "showMenuBarIcon", defaults.show_menu_bar_icon),
            click_through: field(&value, "clickThrough", defaults.click_through),
            keep_on_top: field(&value, "keepOnTop", defaults.keep_on_top),
            keyboard_sound_enabled: field(
                &value,
                "keyboardSoundEnabled",
                defaults.keyboard_sound_enabled,
            ),
            volume: field(&value, "volume", defaults.volume),
        }
    }

    pub fn load() -> Self {
        let Some(path) = config_path() else {
            return Self::default();
        };
        let Ok(raw) = fs::read_to_string(&path) else {
            return Self::default();
        };
        let mut settings = Self::parse_lenient(&raw);
        settings.normalize_desktop_controls();
        settings
    }

    pub fn save(&self) -> Result<(), String> {
        let path = config_path().ok_or("Settings directory is unavailable")?;
        write_json(&path, self)
    }
}

/// 取一个字段；缺失或类型不对时用 fallback，不影响其他字段。
fn field<T: serde::de::DeserializeOwned>(value: &serde_json::Value, key: &str, fallback: T) -> T {
    value
        .get(key)
        .and_then(|raw| serde_json::from_value::<T>(raw.clone()).ok())
        .unwrap_or(fallback)
}

pub(crate) fn write_json(path: &Path, value: &impl Serialize) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let raw = serde_json::to_string_pretty(value).map_err(|error| error.to_string())?;
    let temporary = path.with_extension(format!("{}.tmp", std::process::id()));
    let result = fs::write(&temporary, raw).and_then(|_| fs::rename(&temporary, path));
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result.map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::Settings;

    #[test]
    fn legacy_settings_keep_the_menu_bar_icon_visible() {
        let settings: Settings = serde_json::from_str(r#"{"clickThrough":true}"#).unwrap();
        assert!(settings.show_menu_bar_icon);
        assert!(settings.click_through);
    }

    #[test]
    fn hidden_icon_retains_pet_menu_and_round_trips() {
        let mut settings: Settings =
            serde_json::from_str(r#"{"showMenuBarIcon":false,"clickThrough":true}"#).unwrap();
        settings.normalize_desktop_controls();
        assert!(!settings.click_through);
        let saved = serde_json::to_string(&settings).unwrap();
        let restored: Settings = serde_json::from_str(&saved).unwrap();
        assert_eq!(restored, settings);
        assert!(!restored.show_menu_bar_icon);
    }

    #[test]
    fn legacy_keyboard_sound_enabled_and_off_setting_round_trips_with_volume() {
        let mut settings: Settings = serde_json::from_str(r#"{"volume":0.25}"#).unwrap();
        assert!(settings.keyboard_sound_enabled);
        settings.keyboard_sound_enabled = false;

        let saved = serde_json::to_value(&settings).unwrap();
        assert_eq!(saved["keyboardSoundEnabled"], false);
        let restored: Settings = serde_json::from_value(saved).unwrap();
        assert_eq!(restored, settings);
        assert_eq!(restored.volume, 0.25);
    }

    #[test]
    fn one_bad_field_keeps_the_rest_of_the_settings() {
        let settings = Settings::parse_lenient(r#"{"breed":"ginger","scale":"big","volume":0.25}"#);
        assert_eq!(settings.breed, "ginger");
        assert_eq!(settings.scale, 1.0);
        assert_eq!(settings.volume, 0.25);
    }

    #[test]
    fn broken_json_falls_back_to_defaults() {
        assert_eq!(Settings::parse_lenient("not json"), Settings::default());
    }
}
