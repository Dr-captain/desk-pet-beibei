use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Instant;

use serde_json::json;
use tauri::{Manager, State, WebviewWindow};

#[cfg(target_os = "windows")]
use crate::input::{physical_cursor_position, primary_button_down};
use crate::{interaction_log, AppState};

static NEXT_DRAG: AtomicU64 = AtomicU64::new(1);

pub struct Drag {
    id: u64,
    started: Instant,
    x: f64,
    y: f64,
}

impl Drag {
    fn finish(&self, window: &WebviewWindow, result: &str) {
        interaction_log::log(
            window.app_handle(),
            "drag-ended",
            json!({
                "id": self.id,
                "result": result,
                "elapsedMs": self.started.elapsed().as_millis(),
            }),
        );
    }
}

#[tauri::command]
pub fn pet_start_drag(
    window: WebviewWindow,
    state: State<'_, AppState>,
    x: f64,
    y: f64,
) -> Result<bool, String> {
    if window.label() != "pet" {
        return Err("Only the pet window can be dragged".into());
    }
    let id = NEXT_DRAG.fetch_add(1, Ordering::Relaxed);
    interaction_log::log(window.app_handle(), "drag-requested", json!({ "id": id }));
    let size = window.inner_size().map_err(|err| err.to_string())?;
    let size = size.to_logical::<f64>(window.scale_factor().map_err(|err| err.to_string())?);
    if !(0.0..=size.width).contains(&x) || !(0.0..=size.height).contains(&y) {
        interaction_log::log(
            window.app_handle(),
            "drag-skipped",
            json!({ "id": id, "reason": "outside-window" }),
        );
        return Ok(false);
    }
    let click_through = state
        .settings
        .lock()
        .map_err(|err| err.to_string())?
        .click_through;
    let mut active = state.drag.lock().map_err(|err| err.to_string())?;
    if click_through || !primary_button_down() {
        interaction_log::log(
            window.app_handle(),
            "drag-skipped",
            json!({ "id": id, "reason": if click_through { "click-through" } else { "button-released" } }),
        );
        return Ok(false);
    }
    if let Some(previous) = active.take() {
        previous.finish(&window, "superseded");
    }
    let drag = Drag {
        id,
        x,
        y,
        started: Instant::now(),
    };
    if let Err(error) = apply_position(&window, &drag) {
        drag.finish(&window, &error);
        return Err(error);
    }
    *active = Some(drag);
    interaction_log::log(window.app_handle(), "drag-started", json!({ "id": id }));
    Ok(true)
}

#[tauri::command]
pub fn pet_move_drag(window: WebviewWindow, state: State<'_, AppState>) -> Result<(), String> {
    if window.label() != "pet" {
        return Err("Only the pet window can be dragged".into());
    }
    let mut active = state.drag.lock().map_err(|err| err.to_string())?;
    let drag = active.as_ref().ok_or("No active drag")?;
    // A queued move may arrive after pointer-up. Let the end command settle it.
    if !primary_button_down() {
        return Ok(());
    }
    if let Err(error) = apply_position(&window, drag) {
        drag.finish(&window, &error);
        *active = None;
        return Err(error);
    }
    Ok(())
}

#[tauri::command]
pub fn pet_end_drag(
    window: WebviewWindow,
    state: State<'_, AppState>,
    cancelled: bool,
) -> Result<(), String> {
    if window.label() != "pet" {
        return Err("Only the pet window can be dragged".into());
    }
    let active = state.drag.lock().map_err(|err| err.to_string())?.take();
    if let Some(drag) = active {
        if cancelled {
            drag.finish(&window, "cancelled");
        } else {
            let result = apply_position(&window, &drag);
            drag.finish(
                &window,
                result.as_ref().err().map_or("released", String::as_str),
            );
            result?;
        }
    }
    Ok(())
}

pub fn cancel(window: &WebviewWindow, state: &AppState, reason: &str) {
    if let Ok(mut active) = state.drag.lock() {
        if let Some(drag) = active.take() {
            drag.finish(window, reason);
        }
    }
}

#[cfg(target_os = "macos")]
fn primary_button_down() -> bool {
    objc2_app_kit::NSEvent::pressedMouseButtons() & 1 != 0
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn primary_button_down() -> bool {
    true
}

#[cfg(target_os = "macos")]
fn apply_position(window: &WebviewWindow, drag: &Drag) -> Result<(), String> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSEvent, NSWindow};

    // WebKit synchronously dispatches these commands on the main thread.
    let _main = MainThreadMarker::new().ok_or("Window drag requires the main thread")?;
    let native = window.ns_window().map_err(|err| err.to_string())?;
    // Tauri owns this NSWindow for the lifetime of the command.
    let native = unsafe { native.cast::<NSWindow>().as_ref() }.ok_or("Missing pet window")?;
    // AppKit points use one coordinate system across displays, regardless of backing scale.
    let cursor = NSEvent::mouseLocation();
    let frame = native.frame();
    let mut origin = cursor;
    origin.x -= drag.x;
    origin.y += drag.y - frame.size.height;
    if origin != frame.origin {
        native.setFrameOrigin(origin);
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn apply_position(window: &WebviewWindow, drag: &Drag) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    let cursor = physical_cursor_position().map_err(|err| err.to_string())?;
    #[cfg(not(target_os = "windows"))]
    let cursor = window.cursor_position().map_err(|err| err.to_string())?;
    let scale = window.scale_factor().map_err(|err| err.to_string())?;
    let origin = tauri::PhysicalPosition::new(
        (cursor.x - drag.x * scale).round() as i32,
        (cursor.y - drag.y * scale).round() as i32,
    );
    window.set_position(origin).map_err(|err| err.to_string())
}
