use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::json;
use tauri::{Manager, WebviewWindow};

use crate::{input::Point, interaction_log};

#[cfg(target_os = "macos")]
pub(crate) mod macos;
#[cfg(target_os = "windows")]
pub(crate) mod windows;

const MAX_REGIONS: usize = 96;
const RETRY_DELAY: Duration = Duration::from_millis(500);
const LOG_INTERVAL: Duration = Duration::from_millis(350);

#[derive(Deserialize)]
pub(crate) struct HitRegion {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl HitRegion {
    fn valid(&self) -> bool {
        [self.x, self.y, self.width, self.height]
            .iter()
            .all(|value| value.is_finite() && value.abs() <= 4096.0)
            && self.width > 0.0
            && self.height > 0.0
    }

    fn contains(&self, cursor: Point) -> bool {
        cursor.x >= self.x
            && cursor.x < self.x + self.width
            && cursor.y >= self.y
            && cursor.y < self.y + self.height
    }
}

#[derive(Default)]
pub(crate) struct Routing {
    regions: Option<Vec<HitRegion>>,
    cursor: Option<Point>,
    pointer_down: bool,
    full: bool,
    applied: Option<bool>,
    retry_at: Option<Instant>,
    last_logged_at: Option<Instant>,
}

impl Routing {
    fn desired(&self) -> Option<bool> {
        if self.full {
            return Some(true);
        }
        // 保持这次按下时的路径，包括在后方应用中开始的拖动。
        if self.pointer_down {
            return None;
        }
        match (&self.regions, self.cursor) {
            (Some(regions), Some(cursor)) => {
                Some(!regions.iter().any(|region| region.contains(cursor)))
            }
            (None, _) => Some(false),
            _ => None,
        }
    }

    fn apply(&mut self, window: &WebviewWindow, source: &str) -> Result<(), String> {
        let Some(ignore) = self.desired() else {
            return Ok(());
        };
        if self.applied == Some(ignore) {
            return Ok(());
        }
        let now = Instant::now();
        if self.retry_at.is_some_and(|next| now < next) {
            return Ok(());
        }
        if let Err(error) = window.set_ignore_cursor_events(ignore) {
            self.retry_at = Some(now + RETRY_DELAY);
            let error = error.to_string();
            interaction_log::log(
                window.app_handle(),
                "pointer-passthrough-native-failed",
                json!({ "source": source, "error": error, "retryMs": RETRY_DELAY.as_millis() }),
            );
            return Err(error);
        }
        let recovered = self.retry_at.take().is_some();
        self.applied = Some(ignore);
        if recovered
            || self
                .last_logged_at
                .map_or(true, |last| now - last >= LOG_INTERVAL)
        {
            self.last_logged_at = Some(now);
            interaction_log::log(
                window.app_handle(),
                "pointer-passthrough-native-changed",
                json!({
                    "source": source, "result": if ignore { "passing-through" } else { "interactive" },
                    "full": self.full, "recovered": recovered,
                }),
            );
        }
        Ok(())
    }
}

pub(crate) fn refresh(window: &WebviewWindow, cursor: Option<Point>, pointer_down: bool) {
    let Some(state) = window.app_handle().try_state::<Mutex<Routing>>() else {
        return;
    };
    if let Ok(mut routing) = state.lock() {
        routing.cursor = cursor;
        routing.pointer_down =
            pointer_down || crate::desktop_menu::pet_menu_is_open(window.app_handle());
        let _ = routing.apply(window, "pointer");
    };
}

pub(crate) fn set_full(window: &WebviewWindow, full: bool, source: &str) -> Result<(), String> {
    let state = window.app_handle().state::<Mutex<Routing>>();
    let mut routing = state.lock().map_err(|error| error.to_string())?;
    let previous = routing.full;
    routing.full = full;
    routing.retry_at = None;
    let started = Instant::now();
    let result = routing.apply(window, source);
    if result.is_err() {
        routing.full = previous;
    }
    interaction_log::log(
        window.app_handle(),
        "pointer-passthrough-mode",
        json!({
            "source": source, "full": full,
            "result": if result.is_ok() { "updated" } else { "failed" },
            "elapsedMs": started.elapsed().as_millis(),
        }),
    );
    result
}

#[tauri::command]
pub(crate) fn pet_update_hit_regions(
    window: WebviewWindow,
    regions: Vec<HitRegion>,
) -> Result<(), String> {
    if window.label() != "pet"
        || regions.len() > MAX_REGIONS
        || !regions.iter().all(HitRegion::valid)
    {
        return Err("Invalid pet hit regions".into());
    }
    let state = window.app_handle().state::<Mutex<Routing>>();
    let mut routing = state.lock().map_err(|error| error.to_string())?;
    if routing.regions.is_none() {
        interaction_log::log(
            window.app_handle(),
            "pointer-passthrough-regions-ready",
            json!({ "source": "pet-renderer", "count": regions.len(), "result": "ready" }),
        );
    }
    routing.regions = Some(regions);
    let _ = routing.apply(&window, "pet-renderer");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transparent_margins_and_gaps_pass_through() {
        let mut routing = Routing {
            regions: Some(vec![
                HitRegion {
                    x: 120.0,
                    y: 300.0,
                    width: 200.0,
                    height: 109.0,
                },
                HitRegion {
                    x: 50.0,
                    y: 360.0,
                    width: 40.0,
                    height: 44.0,
                },
            ]),
            ..Routing::default()
        };
        for (x, y, ignore) in [
            (200.0, 350.0, false),
            (70.0, 385.0, false),
            (100.0, 385.0, true),
            (200.0, 415.0, true),
            (-1.0, 395.0, true),
        ] {
            routing.cursor = Some(Point { x, y });
            assert_eq!(routing.desired(), Some(ignore));
        }
    }

    #[test]
    fn holds_both_routes_until_release_and_full_mode_overrides_hold() {
        let mut routing = Routing {
            pointer_down: true,
            ..Routing::default()
        };
        assert_eq!(routing.desired(), None);
        routing.full = true;
        assert_eq!(routing.desired(), Some(true));
        routing.full = false;
        routing.pointer_down = false;
        assert_eq!(routing.desired(), Some(false));
    }
}
