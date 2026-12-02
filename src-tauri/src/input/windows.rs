use std::{io, ptr};

use windows_sys::Win32::Foundation::POINT;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, GetKeyState, GetKeyboardLayout, MapVirtualKeyExW, HKL, MAPVK_VSC_TO_VK_EX,
    VK_CAPITAL, VK_LBUTTON, VK_MBUTTON, VK_RBUTTON,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetPhysicalCursorPos, GetSystemMetrics, GetWindowThreadProcessId,
    SM_SWAPBUTTON,
};

use super::{Point, Sample, TRACKED_KEYS};

pub(super) struct Sampler {
    cursor: Point,
    layout: HKL,
    virtual_keys: [u32; TRACKED_KEYS.len()],
    caps_lock: Option<bool>,
    caps_down: Option<bool>,
}

impl Default for Sampler {
    fn default() -> Self {
        Self {
            cursor: Point::default(),
            layout: ptr::null_mut(),
            virtual_keys: [0; TRACKED_KEYS.len()],
            caps_lock: None,
            caps_down: None,
        }
    }
}

impl Sampler {
    pub(super) fn poll(&mut self) -> Sample {
        let Ok(cursor) = physical_cursor_position() else {
            // 安全桌面等情况会暂时阻断采样。保留上次坐标，清除按住状态并等待下次采样。
            self.caps_down = None;
            return Sample {
                cursor: self.cursor,
                caps_lock: self.caps_lock.unwrap_or(false),
                ..Sample::default()
            };
        };

        self.cursor = cursor;
        self.update_key_mapping();
        let mut sample = Sample {
            cursor,
            cursor_available: true,
            ..Sample::default()
        };
        for (index, &key) in self.virtual_keys.iter().enumerate() {
            if key != 0 && key_down(key) {
                sample.key_bits |= 1u128 << index;
            }
        }

        let (primary, secondary) = mouse_buttons();
        for (index, key) in [primary, secondary, VK_MBUTTON].into_iter().enumerate() {
            if key_down(u32::from(key)) {
                sample.button_bits |= 1u8 << index;
            }
        }

        // GetKeyState 只用作初始值，它不会跟踪发给其他窗口的消息。
        // 后台按物理按下沿切换。恢复采样后的第一帧只重建边沿基线。
        let caps_lock = self
            .caps_lock
            .get_or_insert_with(|| unsafe { GetKeyState(i32::from(VK_CAPITAL)) } & 1 != 0);
        let caps_down = key_down(u32::from(VK_CAPITAL));
        if self.caps_down == Some(false) && caps_down {
            *caps_lock = !*caps_lock;
        }
        self.caps_down = Some(caps_down);
        sample.caps_lock = *caps_lock;
        sample
    }

    fn update_key_mapping(&mut self) {
        let mut layout = foreground_keyboard_layout();
        if layout.is_null() && self.layout.is_null() {
            layout = unsafe { GetKeyboardLayout(0) };
        }
        if !layout.is_null() && layout != self.layout {
            // 只有系统布局变化才重新映射。前端仍接收 KeyboardEvent.code 的物理位置。
            self.layout = layout;
            self.virtual_keys = SCAN_CODES
                .map(|scan| unsafe { MapVirtualKeyExW(scan, MAPVK_VSC_TO_VK_EX, layout) });
        }
    }
}

fn foreground_keyboard_layout() -> HKL {
    let window = unsafe { GetForegroundWindow() };
    if window.is_null() {
        return ptr::null_mut();
    }
    let thread = unsafe { GetWindowThreadProcessId(window, ptr::null_mut()) };
    if thread == 0 {
        return ptr::null_mut();
    }
    unsafe { GetKeyboardLayout(thread) }
}

// 边沿由采样线程比较。GetAsyncKeyState 的最低位是共享状态，不能可靠判断按下。
fn key_down(key: u32) -> bool {
    (unsafe { GetAsyncKeyState(key as i32) }) < 0
}

pub(crate) fn physical_cursor_position() -> io::Result<Point> {
    let mut point = POINT::default();
    if unsafe { GetPhysicalCursorPos(&mut point) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(Point {
        x: f64::from(point.x),
        y: f64::from(point.y),
    })
}

fn mouse_buttons() -> (u16, u16) {
    // GetAsyncKeyState 返回物理按钮。与 Webview 的主、次按钮约定对齐。
    if unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0 {
        (VK_RBUTTON, VK_LBUTTON)
    } else {
        (VK_LBUTTON, VK_RBUTTON)
    }
}

pub(crate) fn primary_button_down() -> bool {
    key_down(u32::from(mouse_buttons().0))
}

// Set 1 扫描码，顺序与 TRACKED_KEYS 一致。0xe0 前缀区分右侧修饰键和方向键。
const SCAN_CODES: [u32; TRACKED_KEYS.len()] = [
    0x001e, // KeyA
    0x0030, // KeyB
    0x002e, // KeyC
    0x0020, // KeyD
    0x0012, // KeyE
    0x0021, // KeyF
    0x0022, // KeyG
    0x0023, // KeyH
    0x0017, // KeyI
    0x0024, // KeyJ
    0x0025, // KeyK
    0x0026, // KeyL
    0x0032, // KeyM
    0x0031, // KeyN
    0x0018, // KeyO
    0x0019, // KeyP
    0x0010, // KeyQ
    0x0013, // KeyR
    0x001f, // KeyS
    0x0014, // KeyT
    0x0016, // KeyU
    0x002f, // KeyV
    0x0011, // KeyW
    0x002d, // KeyX
    0x0015, // KeyY
    0x002c, // KeyZ
    0x000b, // Digit0
    0x0002, // Digit1
    0x0003, // Digit2
    0x0004, // Digit3
    0x0005, // Digit4
    0x0006, // Digit5
    0x0007, // Digit6
    0x0008, // Digit7
    0x0009, // Digit8
    0x000a, // Digit9
    0x0039, // Space
    0x001c, // Enter
    0x000f, // Tab
    0x000e, // Backspace
    0x0001, // Escape
    0x000c, // Minus
    0x000d, // Equal
    0x001a, // BracketLeft
    0x001b, // BracketRight
    0x002b, // Backslash
    0x0027, // Semicolon
    0x0028, // Quote
    0x0033, // Comma
    0x0034, // Period
    0x0035, // Slash
    0x0029, // Backquote
    0x002a, // ShiftLeft
    0x0036, // ShiftRight
    0x001d, // ControlLeft
    0xe01d, // ControlRight
    0x0038, // AltLeft
    0xe038, // AltRight
    0xe05b, // MetaLeft
    0xe05c, // MetaRight
    0x003a, // CapsLock
    0xe04b, // ArrowLeft
    0xe04d, // ArrowRight
    0xe048, // ArrowUp
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scan_codes_follow_physical_key_positions() {
        let scan = |name| {
            let index = TRACKED_KEYS.iter().position(|key| *key == name).unwrap();
            SCAN_CODES[index]
        };
        assert_eq!(scan("KeyY"), 0x15);
        assert_eq!(scan("KeyZ"), 0x2c);
        assert_eq!(scan("ControlRight"), 0xe01d);
        assert_eq!(scan("ArrowLeft"), 0xe04b);
    }
}
