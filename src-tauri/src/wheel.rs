use std::time::Instant;

use serde_json::json;
use tauri::{AppHandle, Manager};

use crate::{input::WheelInput, interaction_log::log};

#[cfg(target_os = "macos")]
#[path = "wheel/macos.rs"]
mod platform;
#[cfg(target_os = "windows")]
#[path = "wheel/windows.rs"]
mod platform;

struct WheelListenerInstalled;

pub fn setup(app: &AppHandle, input: WheelInput) {
    let started = Instant::now();
    let platform = std::env::consts::OS;
    log(
        app,
        "wheel-listener-starting",
        json!({ "platform": platform }),
    );
    let result = platform::install(app, input);
    if result.is_ok() {
        app.manage(WheelListenerInstalled);
    }
    log(
        app,
        "wheel-listener-started",
        json!({
            "platform": platform,
            "result": if result.is_ok() { "listening" } else { "failed" },
            "error": result.err(),
            "elapsedMs": started.elapsed().as_millis(),
        }),
    );
}

pub fn shutdown(app: &AppHandle) {
    if app.try_state::<WheelListenerInstalled>().is_none() {
        return;
    }
    let started = Instant::now();
    let result = platform::uninstall();
    log(
        app,
        "wheel-listener-stopped",
        json!({
            "platform": std::env::consts::OS,
            "source": "exit",
            "result": if result.is_ok() { "stopped" } else { "failed" },
            "error": result.err(),
            "elapsedMs": started.elapsed().as_millis(),
        }),
    );
}
