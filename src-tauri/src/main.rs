// 桌宠外壳：一个无边框、不抢焦点的透明窗口 + 一个设置窗口。
//
// 画面全部在前端用 Canvas 画，这里只做三件事：
// 1. 把窗口摆成"贴在桌面上的一层"；
// 2. 采样全局键鼠，供前端每帧拉取；
// 3. 读写设置。

mod input;
mod settings;

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::sync::Mutex;

use input::{InputMonitor, Snapshot};
use settings::Settings;
use tauri::{Manager, State, WebviewWindow};

struct AppState {
    settings: Mutex<Settings>,
    monitor: InputMonitor,
    visual_log: Mutex<()>,
}

/// 前端每帧拉一次。返回的坐标已经换算成窗口内的 CSS 像素。
#[tauri::command]
fn pet_poll(state: State<'_, AppState>, window: WebviewWindow) -> Snapshot {
    let mut snapshot = state.monitor.drain();

    if let (Ok(origin), Ok(scale)) = (window.outer_position(), window.scale_factor()) {
        if scale > 0.0 {
            snapshot.cursor.x = (snapshot.cursor.x - origin.x as f64) / scale;
            snapshot.cursor.y = (snapshot.cursor.y - origin.y as f64) / scale;
        }
    }

    snapshot
}

#[tauri::command]
fn pet_update_settings(
    state: State<'_, AppState>,
    window: WebviewWindow,
    payload: Settings,
) -> Result<(), String> {
    payload.save();

    if let Ok(mut guard) = state.settings.lock() {
        *guard = payload.clone();
    }

    // 点击穿透要落到窗口层，前端只能提需求
    let _ = window.set_ignore_cursor_events(payload.click_through);

    Ok(())
}

#[tauri::command]
fn pet_settings(state: State<'_, AppState>) -> Settings {
    state
        .settings
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or_default()
}

#[tauri::command]
fn pet_open_settings(app: tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("settings") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[tauri::command]
fn pet_stop(state: State<'_, AppState>) {
    state.monitor.stop();
}

/// Keep a small local log available in release builds, even without WebView devtools.
#[tauri::command]
fn pet_visual_log(
    state: State<'_, AppState>,
    window: WebviewWindow,
    entry: String,
) -> Result<(), String> {
    if window.label() != "pet" || entry.len() > 2048 || entry.contains(['\n', '\r']) {
        return Err("Invalid visual log entry".into());
    }
    let _guard = state.visual_log.lock().map_err(|e| e.to_string())?;
    let dir = window.path().app_log_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("visual.log"))
        .map_err(|e| e.to_string())?;
    if file.metadata().map_err(|e| e.to_string())?.len() >= 128 * 1024 {
        file.set_len(0).map_err(|e| e.to_string())?;
    }
    writeln!(file, "{entry}").map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let loaded = Settings::load();
            app.manage(AppState {
                settings: Mutex::new(loaded.clone()),
                monitor: InputMonitor::start(),
                visual_log: Mutex::new(()),
            });

            // 设置窗口先藏起来，等用户右键再叫出来
            if let Some(window) = app.get_webview_window("settings") {
                let _ = window.hide();
            }

            // 桌宠窗口始终保持透明置顶且不可聚焦，
            // 这样点它不会把当前正在用的应用切走。
            if let Some(window) = app.get_webview_window("pet") {
                let _ = window.set_always_on_top(true);
                let _ = window.set_ignore_cursor_events(loaded.click_through);
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            pet_poll,
            pet_settings,
            pet_update_settings,
            pet_open_settings,
            pet_stop,
            pet_visual_log
        ])
        .run(tauri::generate_context!())
        .expect("桌宠启动失败");
}
