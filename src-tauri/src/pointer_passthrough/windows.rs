use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::json;
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::{input::Point, interaction_log, AppState};

const IDLE_REFRESH: Duration = Duration::from_millis(125);

#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct PointerSample {
    position: Option<(f64, f64)>,
    down: bool,
}

#[derive(Default)]
struct Dispatch {
    latest: PointerSample,
    completed: Option<PointerSample>,
    pending: bool,
}

impl Dispatch {
    fn queue(&mut self, sample: PointerSample, idle_refresh_due: bool) -> bool {
        self.latest = sample;
        if self.pending || (!idle_refresh_due && self.completed == Some(sample)) {
            return false;
        }
        self.pending = true;
        true
    }

    fn finish(&mut self, sample: PointerSample) {
        self.completed = Some(sample);
        self.pending = false;
    }
}

pub(crate) struct Driver {
    app: AppHandle,
    dispatch: Arc<Mutex<Dispatch>>,
    next_idle_refresh: Instant,
    dispatch_failed: bool,
}

impl Driver {
    pub(crate) fn new(app: &AppHandle) -> Self {
        Self {
            app: app.clone(),
            dispatch: Arc::new(Mutex::new(Dispatch::default())),
            next_idle_refresh: Instant::now(),
            dispatch_failed: false,
        }
    }

    pub(crate) fn sample(&mut self, cursor: Point, available: bool, pointer_down: bool) {
        let now = Instant::now();
        let idle_refresh_due = now >= self.next_idle_refresh;
        if self.dispatch_failed && !idle_refresh_due {
            return;
        }

        let sample = PointerSample {
            position: available.then_some((cursor.x, cursor.y)),
            down: pointer_down,
        };
        let Ok(mut dispatch) = self.dispatch.lock() else {
            return;
        };
        if !dispatch.queue(sample, idle_refresh_due) {
            return;
        }
        drop(dispatch);

        // 用最新的采样覆盖队列，不让忙碌的界面线程累积过时的鼠标位置。
        let callback = Arc::clone(&self.dispatch);
        let app = self.app.clone();
        let scheduled = self.app.run_on_main_thread(move || {
            let Ok(dispatch) = callback.lock() else {
                return;
            };
            let sample = dispatch.latest;
            drop(dispatch);

            if let (Some(window), Some(_state)) =
                (app.get_webview_window("pet"), app.try_state::<AppState>())
            {
                let cursor = sample
                    .position
                    .and_then(|position| local_cursor(&window, position));
                super::refresh(&window, cursor, sample.down);
            }

            if let Ok(mut dispatch) = callback.lock() {
                dispatch.finish(sample);
            }
        });

        // 光标未移动时也低频刷新，以便窗口移动或 DPI 变化后重新换算。
        self.next_idle_refresh = now + IDLE_REFRESH;
        if scheduled.is_err() {
            if let Ok(mut dispatch) = self.dispatch.lock() {
                dispatch.pending = false;
            }
        }
        let failed = scheduled.is_err();
        if self.dispatch_failed != failed {
            self.dispatch_failed = failed;
            if self.app.try_state::<AppState>().is_some() {
                interaction_log::log(
                    &self.app,
                    "pointer-pass-through-sampler-dispatch",
                    json!({
                        "source": "windows-input-sampler",
                        "result": if failed { "failed" } else { "restored" },
                        "error": scheduled.err().map(|error| error.to_string()),
                    }),
                );
            }
        }
    }
}

fn local_cursor(window: &WebviewWindow, (x, y): (f64, f64)) -> Option<Point> {
    let origin = window.inner_position().ok()?;
    let scale = window.scale_factor().ok()?;
    if !scale.is_finite() || scale <= 0.0 {
        return None;
    }
    Some(Point {
        x: (x - f64::from(origin.x)) / scale,
        y: (y - f64::from(origin.y)) / scale,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn movement_during_an_outstanding_update_uses_the_latest_sample() {
        let mut dispatch = Dispatch::default();
        let previous = PointerSample {
            position: Some((200.0, -500.0)),
            down: false,
        };
        let latest = PointerSample {
            position: Some((201.0, -505.0)),
            down: true,
        };
        assert!(dispatch.queue(previous, false));
        assert!(!dispatch.queue(latest, true));
        assert_eq!(dispatch.latest, latest);

        dispatch.finish(previous);
        assert!(dispatch.queue(latest, false));
        dispatch.finish(latest);
        assert!(!dispatch.queue(latest, false));
        assert!(dispatch.queue(latest, true));
    }
}
