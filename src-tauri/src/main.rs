// 桌宠外壳：一个无边框、不抢焦点的透明窗口 + 一个设置窗口。
//
// 画面全部在前端用 Canvas 画，这里只做三件事：
// 1. 把窗口摆成"贴在桌面上的一层"；
// 2. 采样全局键鼠，供前端每帧拉取；
// 3. 读写设置。

mod drag;
mod desktop_menu;
mod input;
mod interaction_log;
mod settings;

use std::sync::Mutex;

use input::{InputMonitor, Snapshot};
use settings::Settings;
use tauri::{Manager, State, WebviewWindow};

struct AppState {
    settings: Mutex<Settings>,
    monitor: InputMonitor,
    visual_log: Mutex<()>,
    drag: Mutex<Option<drag::Drag>>,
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
    if payload.click_through {
        drag::cancel(&window, &state, "click-through");
    }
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
fn pet_open_settings(app: tauri::AppHandle) -> Result<(), String> {
    desktop_menu::open_settings(&app, "webview")
}

#[tauri::command]
fn pet_stop(state: State<'_, AppState>, window: WebviewWindow) {
    drag::cancel(&window, &state, "window-unloaded");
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
    interaction_log::append(window.app_handle(), &state, &entry)
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let loaded = Settings::load();
            app.manage(AppState {
                settings: Mutex::new(loaded.clone()),
                monitor: InputMonitor::start(),
                visual_log: Mutex::new(()),
                drag: Mutex::new(None),
            });

            // 桌宠窗口始终保持透明置顶且不可聚焦，
            // 这样点它不会把当前正在用的应用切走。
            if let Some(window) = app.get_webview_window("pet") {
                let _ = window.set_always_on_top(true);
                let _ = window.set_ignore_cursor_events(loaded.click_through);
            }
            desktop_menu::setup(app.handle());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            pet_poll,
            pet_settings,
            pet_update_settings,
            pet_open_settings,
            desktop_menu::pet_open_context_menu,
            drag::pet_start_drag,
            drag::pet_move_drag,
            drag::pet_end_drag,
            pet_stop,
            pet_visual_log
        ])
        .run(tauri::generate_context!())
        .expect("桌宠启动失败");
}
