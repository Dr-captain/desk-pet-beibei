use std::fs;
use std::io::ErrorKind;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use chrono::{Local, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Manager};

use crate::{interaction_log, settings::write_json, AppState};

pub(crate) const SAVE_INTERVAL: Duration = Duration::from_secs(15);

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
pub(crate) struct DailyKeyCount {
    date: NaiveDate,
    count: u64,
}

impl Default for DailyKeyCount {
    fn default() -> Self {
        Self {
            date: Local::now().date_naive(),
            count: 0,
        }
    }
}

impl DailyKeyCount {
    pub(crate) fn record(&mut self, presses: usize) {
        self.add(Local::now().date_naive(), presses as u64);
    }

    pub(crate) fn today(self) -> u64 {
        self.on_date(Local::now().date_naive())
    }

    fn on_date(self, date: NaiveDate) -> u64 {
        if self.date == date {
            self.count
        } else {
            0
        }
    }

    fn add(&mut self, date: NaiveDate, presses: u64) {
        self.count = self.on_date(date).saturating_add(presses);
        self.date = date;
    }
}

pub(crate) struct Storage {
    path: Option<PathBuf>,
    saved: Option<DailyKeyCount>,
    retry: bool,
}

impl Storage {
    pub(crate) fn load(app: &AppHandle) -> (Self, Result<&'static str, String>) {
        let path = app
            .path()
            .app_local_data_dir()
            .map(|dir| dir.join("daily-key-count.json"))
            .map_err(|error| error.to_string());
        let loaded = path
            .as_ref()
            .map_err(String::clone)
            .and_then(|path| match fs::read(path) {
                Ok(raw) => serde_json::from_slice(&raw)
                    .map(Some)
                    .map_err(|error| error.to_string()),
                Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
                Err(error) => Err(error.to_string()),
            });
        let result = match &loaded {
            Ok(Some(_)) => Ok("loaded"),
            Ok(None) => Ok("empty"),
            Err(error) => Err(error.clone()),
        };
        (
            Self {
                path: path.ok(),
                saved: loaded.ok().flatten(),
                retry: false,
            },
            result,
        )
    }

    pub(crate) fn initial_count(&self) -> DailyKeyCount {
        self.saved.unwrap_or_default()
    }
}

pub(crate) fn save_if_due(app: &AppHandle, next_save: &mut Instant) {
    let now = Instant::now();
    if now >= *next_save {
        *next_save = now + SAVE_INTERVAL;
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || flush(&app, "interval"));
    }
}

pub(crate) fn flush(app: &AppHandle, source: &str) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    // 按读到内存快照的顺序保存，应用退出和后台保存不会互相覆盖。
    let storage = if source == "interval" {
        state.daily_key_storage.try_lock().ok()
    } else {
        state.daily_key_storage.lock().ok()
    };
    let Some(mut storage) = storage else { return };
    let Some(path) = storage.path.as_ref() else {
        return;
    };
    let Ok(count) = state.monitor.daily_key_count() else {
        return;
    };
    if count.count == 0 || storage.saved == Some(count) {
        return;
    }

    let started = Instant::now();
    let retry = storage.retry;
    let day_changed = storage.saved.is_some_and(|saved| saved.date != count.date);
    interaction_log::log(
        app,
        "daily-key-count-save-started",
        json!({
            "source": source, "date": count.date, "retry": retry, "dayChanged": day_changed,
        }),
    );
    let result = write_json(path, &count);
    storage.retry = result.is_err();
    if result.is_ok() {
        storage.saved = Some(count);
    }
    interaction_log::log(
        app,
        "daily-key-count-save-finished",
        json!({
            "source": source, "date": count.date, "retry": retry,
            "result": if result.is_ok() { "saved" } else { "failed" },
            "error": result.err(), "elapsedMs": started.elapsed().as_millis(),
        }),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn daily_total_survives_serialization_and_starts_at_zero_on_the_next_date() {
        let day = NaiveDate::from_ymd_opt(2026, 12, 2).unwrap();
        let tomorrow = day.succ_opt().unwrap();
        let mut count = DailyKeyCount {
            date: day,
            count: 1,
        };
        count.add(day, 3);
        let mut count: DailyKeyCount =
            serde_json::from_str(&serde_json::to_string(&count).unwrap()).unwrap();
        assert_eq!(count.on_date(day), 4);
        assert_eq!(count.on_date(tomorrow), 0);
        count.add(tomorrow, 2);
        assert_eq!(count.on_date(tomorrow), 2);
    }
}
