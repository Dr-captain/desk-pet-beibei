use std::fs::{self, OpenOptions};
use std::io::Write;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::AppState;

pub fn append(app: &AppHandle, state: &AppState, entry: &str) -> Result<(), String> {
    let _guard = state.visual_log.lock().map_err(|err| err.to_string())?;
    let dir = app.path().app_log_dir().map_err(|err| err.to_string())?;
    fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("visual.log"))
        .map_err(|err| err.to_string())?;
    if file.metadata().map_err(|err| err.to_string())?.len() >= 128 * 1024 {
        file.set_len(0).map_err(|err| err.to_string())?;
    }
    writeln!(file, "{entry}").map_err(|err| err.to_string())
}

pub fn log(app: &AppHandle, event: &str, fields: Value) {
    let entry = json!({
        "timeMs": SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis(),
        "process": std::process::id(),
        "feature": "[desk-pet.interaction]",
        "event": event,
        "fields": fields,
    });
    if let Err(error) = append(app, &app.state::<AppState>(), &entry.to_string()) {
        eprintln!("[desk-pet.interaction] {event}: {fields} (log: {error})");
    }
}
