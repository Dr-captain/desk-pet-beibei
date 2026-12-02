use std::sync::Mutex;

use objc2::MainThreadMarker;
use objc2_app_kit::NSWindow;
use objc2_foundation::{NSPoint, NSRect};
use serde_json::json;
use tauri::{Manager, WebviewWindow};

use crate::{input::Point, interaction_log};

#[derive(Default)]
pub struct CursorTracker {
    last: Point,
    status: Option<&'static str>,
}

pub fn sample(window: &WebviewWindow, tracker: &Mutex<CursorTracker>, elapsed_ms: u64) -> Point {
    let sample = window_cursor(window);
    let status = match &sample {
        Ok(_) => "available",
        Err(reason) => reason,
    };
    let (position, previous) = {
        let mut tracker = tracker.lock().unwrap_or_else(|error| error.into_inner());
        if let Ok(position) = sample {
            tracker.last = position;
        }
        (tracker.last, tracker.status.replace(status))
    };
    if previous != Some(status) {
        interaction_log::log(
            window.app_handle(),
            "macos-cursor-mapping-changed",
            json!({
                "source": "appkit-window",
                "window": window.label(),
                "previous": previous,
                "result": status,
                "elapsedMs": elapsed_ms,
            }),
        );
    }
    position
}

pub(crate) fn window_cursor(window: &WebviewWindow) -> Result<Point, &'static str> {
    // Synchronous WebKit commands run on the main thread.
    let _main = MainThreadMarker::new().ok_or("main-thread-unavailable")?;
    let handle = window.ns_window().map_err(|_| "window-unavailable")?;
    // Tauri owns this NSWindow for the duration of the command.
    let native = unsafe { handle.cast::<NSWindow>().as_ref() }.ok_or("window-unavailable")?;
    to_content_point(
        native.mouseLocationOutsideOfEventStream(),
        native.contentLayoutRect(),
    )
    .ok_or("invalid-window-geometry")
}

fn to_content_point(cursor: NSPoint, content: NSRect) -> Option<Point> {
    // AppKit returns logical points with Y increasing up. CSS uses the content's top left.
    let x = cursor.x - content.origin.x;
    let y = content.origin.y + content.size.height - cursor.y;
    (content.size.width > 0.0 && content.size.height > 0.0 && x.is_finite() && y.is_finite())
        .then_some(Point { x, y })
}

#[cfg(test)]
mod tests {
    use super::*;
    use objc2_foundation::NSSize;

    #[test]
    fn cursor_keeps_its_direction_and_distance_outside_the_window() {
        let content = NSRect::new(NSPoint::new(10.0, 20.0), NSSize::new(476.0, 448.0));
        let cases = [
            (NSPoint::new(10.0, 468.0), (0.0, 0.0)),
            (NSPoint::new(246.0, 244.0), (236.0, 224.0)),
            // The cursor can be on a different screen, including above or left of the window.
            (NSPoint::new(-2500.0, 1050.0), (-2510.0, -582.0)),
            (NSPoint::new(2300.0, -1200.0), (2290.0, 1668.0)),
        ];
        for (cursor, expected) in cases {
            let position = to_content_point(cursor, content).unwrap();
            assert_eq!((position.x, position.y), expected);
        }
    }

    #[test]
    fn transient_invalid_geometry_produces_no_position() {
        let content = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(476.0, 0.0));
        assert!(to_content_point(NSPoint::new(0.0, 0.0), content).is_none());
    }

    #[test]
    fn retina_main_display_uses_logical_window_coordinates() {
        let content = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(476.0, 448.0));
        // The measured window and cursor origins in the shared desktop's logical points.
        let (window_x, window_top) = (641.0, 481.0);
        let (cursor_x, cursor_y) = (867.0, 657.0);
        let appkit_position = NSPoint::new(cursor_x - window_x, window_top + 448.0 - cursor_y);
        let point = to_content_point(appkit_position, content).unwrap();
        assert_eq!((point.x, point.y), (226.0, 176.0));
    }
}
