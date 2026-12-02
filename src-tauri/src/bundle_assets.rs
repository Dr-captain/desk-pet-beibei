use std::collections::hash_map::DefaultHasher;
use std::hash::Hasher;

use tauri::{Context, WebviewUrl, Wry};

const SETTINGS_ENTRY: &str = "settings.html";

pub fn version_settings_entry(context: &mut Context<Wry>) -> Option<String> {
    // A build using the Vite dev server has no embedded settings page.
    let (url, build) = settings_url(&context.assets().get(&SETTINGS_ENTRY.into())?);
    let window = context
        .config_mut()
        .app
        .windows
        .iter_mut()
        .find(|window| window.label == "settings")?;
    window.url = url;
    Some(build)
}

fn settings_url(html: &[u8]) -> (WebviewUrl, String) {
    // Vite includes content-hashed script and stylesheet URLs in the entry page.
    let mut hasher = DefaultHasher::new();
    hasher.write(html);
    let build = format!("{:016x}", hasher.finish());
    let url = WebviewUrl::App(format!("{SETTINGS_ENTRY}?build={build}").into());
    (url, build)
}

#[cfg(test)]
mod tests {
    use super::settings_url;
    use tauri::{Url, WebviewUrl};

    #[test]
    fn settings_url_changes_when_bundled_settings_change() {
        let old_page = br#"<script src="/assets/settings-old.js"></script>"#;
        let new_page = br#"<script src="/assets/settings-new.js"></script>"#;
        let (WebviewUrl::App(old), old_build) = settings_url(old_page) else {
            panic!("settings must use a local app URL");
        };
        let (WebviewUrl::App(new), new_build) = settings_url(new_page) else {
            panic!("settings must use a local app URL");
        };
        assert_ne!(old, new);
        assert_ne!(old_build, new_build);
        assert_eq!(new_build, settings_url(new_page).1);

        for origin in ["tauri://localhost/", "http://tauri.localhost/"] {
            let url = Url::parse(origin)
                .unwrap()
                .join(new.to_str().unwrap())
                .unwrap();
            assert_eq!(url.path(), "/settings.html");
            assert_eq!(
                url.query_pairs().collect::<Vec<_>>(),
                [("build".into(), new_build.as_str().into())]
            );
        }
    }
}
