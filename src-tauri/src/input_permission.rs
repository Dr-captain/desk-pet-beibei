#[cfg(target_os = "macos")]
use std::sync::atomic::{AtomicU64, Ordering};
#[cfg(target_os = "macos")]
use std::time::Instant;

#[cfg(target_os = "macos")]
use serde_json::json;
#[cfg(target_os = "macos")]
use tauri::Manager;
use tauri::WebviewWindow;

#[cfg(target_os = "macos")]
static NEXT_REQUEST_ID: AtomicU64 = AtomicU64::new(1);

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightListenEventAccess() -> bool;
}

#[cfg(target_os = "macos")]
pub(crate) fn is_granted() -> bool {
    // Preflight 的结果属于当前运行的进程，查询本身不会弹出授权。
    unsafe { CGPreflightListenEventAccess() }
}

#[cfg(target_os = "macos")]
pub(crate) fn status(granted: bool) -> &'static str {
    if granted {
        "granted"
    } else {
        "not-granted"
    }
}

#[tauri::command]
pub fn pet_input_permission(window: WebviewWindow) -> &'static str {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window;
        "unsupported"
    }
    #[cfg(target_os = "macos")]
    {
        let started = Instant::now();
        let result = status(is_granted());
        crate::interaction_log::log(
            window.app_handle(),
            "input-monitoring-status-checked",
            json!({
                "source": window.label(),
                "result": result,
                "elapsedMs": started.elapsed().as_millis(),
            }),
        );
        result
    }
}

#[tauri::command]
pub async fn pet_open_input_monitoring_settings(window: WebviewWindow) -> Result<(), String> {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window;
        Err("Input Monitoring settings are only available on macOS".into())
    }
    #[cfg(target_os = "macos")]
    {
        if window.label() != "settings" {
            return Err("Open Input Monitoring from the Desk Pet settings window".into());
        }

        let app = window.app_handle().clone();
        let request_id = NEXT_REQUEST_ID.fetch_add(1, Ordering::Relaxed);
        let started = Instant::now();
        crate::interaction_log::log(
            &app,
            "input-monitoring-settings-requested",
            json!({ "source": "settings", "requestId": request_id }),
        );

        let (sender, mut receiver) = tauri::async_runtime::channel(1);
        let result = match app.run_on_main_thread(move || {
            let _ = sender.try_send(open_system_settings());
        }) {
            Ok(()) => receiver
                .recv()
                .await
                .unwrap_or(Err("Opening System Settings was interrupted".into())),
            Err(error) => Err(error.to_string()),
        };
        crate::interaction_log::log(
            &app,
            "input-monitoring-settings-finished",
            json!({
                "source": "settings",
                "requestId": request_id,
                "result": if result.is_ok() { "opened" } else { "failed" },
                "destination": result.as_ref().ok(),
                "error": result.as_ref().err(),
                "elapsedMs": started.elapsed().as_millis(),
            }),
        );
        result.map(|_| ())
    }
}

#[cfg(target_os = "macos")]
fn open_system_settings() -> Result<&'static str, String> {
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSProcessInfo, NSString, NSURL};

    const LEGACY_PRIVACY: &str = "x-apple.systempreferences:com.apple.preference.security";
    const MODERN_PRIVACY: &str =
        "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension";

    let privacy = if NSProcessInfo::processInfo()
        .operatingSystemVersion()
        .majorVersion
        >= 13
    {
        MODERN_PRIVACY
    } else {
        LEGACY_PRIVACY
    };
    let input_monitoring = format!("{privacy}?Privacy_ListenEvent");
    let workspace = NSWorkspace::sharedWorkspace();
    // 系统设置的锚点随 macOS 版本变化。系统拒绝打开时，退回隐私页或首页。
    for (address, destination) in [
        (input_monitoring.as_str(), "input-monitoring"),
        (privacy, "privacy-security"),
        ("x-apple.systempreferences:", "system-settings"),
    ] {
        let url = NSURL::URLWithString(&NSString::from_str(address));
        if url.is_some_and(|url| workspace.openURL(&url)) {
            return Ok(destination);
        }
    }

    Err("Could not open System Settings".into())
}
