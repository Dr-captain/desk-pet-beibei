use objc2_app_kit::NSEvent;
use tauri::WebviewWindow;

pub(crate) fn sample(window: &WebviewWindow) {
    super::refresh(
        window,
        crate::macos_cursor::window_cursor(window).ok(),
        NSEvent::pressedMouseButtons() != 0,
    );
}
