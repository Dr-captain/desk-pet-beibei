//! 全局键鼠采样。
//!
//! 桌面宠物的画面完全由真实输入驱动，所以外壳这边只需要一个小而稳的采样线程：
//! 固定间隔读取一次系统状态，把"这一刻按了哪些键"整理成快照，交给前端每帧拉取。
//!
//! 键位与鼠标按钮用状态轮询。滚轮只有瞬时增量，由平台事件读取并写入同一队列。

use serde::Serialize;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(any(target_os = "macos", target_os = "windows"))]
use std::sync::Weak;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// 采样周期。比一帧略短，保证 60fps 时每一帧都能拿到新数据。
const SAMPLE_INTERVAL: Duration = Duration::from_millis(8);

/// 一次按键结束后，前端还需要多久才算"仍在打字"。
const TYPING_HOLD: Duration = Duration::from_millis(420);

/// 最多保留多少条待取事件。前端一次只取走一帧，堆太多说明已经跟不上了。
const MAX_QUEUE: usize = 32;

#[derive(Debug, Clone, Copy, Default, Serialize)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct Pulse {
    pub id: u64,
    pub code: String,
    /// 相对采样线程启动时刻的毫秒数
    pub at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    /// 采样时刻，前端用它把 `pulses[].at` 换算到自己的时间轴
    pub now: u64,
    pub cursor: Point,
    pub keys: Vec<String>,
    pub buttons: Vec<String>,
    pub pulses: Vec<Pulse>,
    pub typing_active: bool,
    pub paused: bool,
    pub privacy: bool,
    pub system_privacy: bool,
    pub caps_lock: bool,
    #[cfg(target_os = "macos")]
    #[serde(skip)]
    pub keyboard_permission_transition: Option<KeyboardPermissionTransition>,
    #[cfg(target_os = "windows")]
    #[serde(skip)]
    pub windows_cursor_transition: Option<CursorTransition>,
}

#[cfg(target_os = "macos")]
#[derive(Debug, Clone, Copy)]
pub struct KeyboardPermissionTransition {
    pub was_granted: Option<bool>,
    pub granted: bool,
}

#[cfg(target_os = "windows")]
#[derive(Debug, Clone, Copy, Default)]
pub struct CursorTransition {
    pub available: bool,
    pub interruptions: u32,
}

impl Default for Snapshot {
    fn default() -> Self {
        Self {
            now: 0,
            cursor: Point::default(),
            keys: Vec::new(),
            buttons: Vec::new(),
            pulses: Vec::new(),
            typing_active: false,
            paused: false,
            privacy: false,
            system_privacy: false,
            caps_lock: false,
            #[cfg(target_os = "macos")]
            keyboard_permission_transition: None,
            #[cfg(target_os = "windows")]
            windows_cursor_transition: None,
        }
    }
}

#[derive(Default)]
struct Inner {
    cursor: Point,
    keys: Vec<&'static str>,
    buttons: Vec<&'static str>,
    pulses: VecDeque<Pulse>,
    typing_until: Option<Instant>,
    caps_lock: bool,
    next_id: u64,
    #[cfg(target_os = "macos")]
    keyboard_permission_transition: Option<KeyboardPermissionTransition>,
    #[cfg(target_os = "windows")]
    cursor_transition: Option<CursorTransition>,
}

impl Inner {
    #[cfg(target_os = "macos")]
    fn update_keyboard_permission(&mut self, was_granted: Option<bool>, granted: bool) -> bool {
        if was_granted != Some(granted) {
            self.keyboard_permission_transition
                .get_or_insert(KeyboardPermissionTransition {
                    was_granted,
                    granted,
                })
                .granted = granted;
            if !granted {
                self.typing_until = None;
                self.pulses
                    .retain(|pulse| !TRACKED_KEYS.contains(&pulse.code.as_str()));
            }
        }
        // 恢复后先建立按住状态的基线，避免把授权期间按住的按键误报成新输入。
        granted && was_granted == Some(true)
    }

    fn push_pulse(&mut self, code: &'static str, at: u64) {
        self.next_id += 1;
        self.pulses.push_back(Pulse {
            id: self.next_id,
            code: code.to_string(),
            at,
        });
        while self.pulses.len() > MAX_QUEUE {
            self.pulses.pop_front();
        }
    }
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
#[derive(Clone)]
pub(crate) struct WheelInput {
    inner: Weak<Mutex<Inner>>,
    stop: Arc<AtomicBool>,
    started: Instant,
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
impl WheelInput {
    /// 正数是向上滚动，负数是向下。这里只保留方向和当前时间。
    pub(crate) fn record_vertical(&self, amount: f64) {
        if !amount.is_finite() || amount == 0.0 || self.stop.load(Ordering::Relaxed) {
            return;
        }
        let Some(inner) = self.inner.upgrade() else {
            return;
        };
        let Ok(mut guard) = inner.lock() else { return };
        let code = if amount > 0.0 { "WheelUp" } else { "WheelDown" };
        let at = self.started.elapsed().as_millis() as u64;
        // 同一批连续同向滚动只需要最后一次，给按键和反向事件留出队列容量。
        if let Some(previous) = guard.pulses.back_mut().filter(|pulse| pulse.code == code) {
            previous.at = at;
        } else {
            guard.push_pulse(code, at);
        }
    }
}

#[cfg(all(test, any(target_os = "macos", target_os = "windows")))]
mod wheel_tests {
    use super::*;

    #[test]
    fn wheel_pulses_keep_direction_changes_and_other_input() {
        let inner = Arc::new(Mutex::new(Inner::default()));
        let input = WheelInput {
            inner: Arc::downgrade(&inner),
            stop: Arc::new(AtomicBool::new(false)),
            started: Instant::now(),
        };
        input.record_vertical(0.0);
        input.record_vertical(f64::NAN);
        input.record_vertical(1.0);
        input.record_vertical(0.25);
        inner.lock().unwrap().push_pulse("KeyA", 0);
        input.record_vertical(4.0);
        input.record_vertical(-1.0);
        input.stop.store(true, Ordering::Relaxed);
        input.record_vertical(1.0);

        let state = inner.lock().unwrap();
        let events: Vec<_> = state
            .pulses
            .iter()
            .map(|pulse| (pulse.id, pulse.code.as_str()))
            .collect();
        assert_eq!(
            events,
            vec![
                (1, "WheelUp"),
                (2, "KeyA"),
                (3, "WheelUp"),
                (4, "WheelDown")
            ]
        );
    }
}

#[cfg(all(test, target_os = "macos"))]
mod keyboard_permission_tests {
    use super::*;

    #[test]
    fn lost_permission_clears_keys_and_recovery_rebuilds_baseline() {
        let mut inner = Inner::default();
        inner.push_pulse("KeyA", 0);
        inner.push_pulse("MouseLeft", 0);
        inner.typing_until = Some(Instant::now());

        assert!(!inner.update_keyboard_permission(Some(true), false));
        assert!(inner.typing_until.is_none());
        assert_eq!(inner.pulses.len(), 1);
        assert_eq!(inner.pulses[0].code, "MouseLeft");
        assert!(!inner.keyboard_permission_transition.take().unwrap().granted);

        assert!(!inner.update_keyboard_permission(Some(false), true));
        assert!(inner.keyboard_permission_transition.take().unwrap().granted);
        assert!(inner.update_keyboard_permission(Some(true), true));
        assert!(inner.keyboard_permission_transition.is_none());
    }
}

pub struct InputMonitor {
    inner: Arc<Mutex<Inner>>,
    stop: Arc<AtomicBool>,
    started: Instant,
    handle: Option<thread::JoinHandle<()>>,
}

impl InputMonitor {
    pub fn start() -> Self {
        let inner = Arc::new(Mutex::new(Inner::default()));
        let stop = Arc::new(AtomicBool::new(false));
        let started = Instant::now();

        let worker_inner = Arc::clone(&inner);
        let worker_stop = Arc::clone(&stop);

        let handle = thread::Builder::new()
            .name("input-sampler".into())
            .spawn(move || {
                let mut sampler = platform::Sampler::default();
                let mut previous = Sample::default();
                #[cfg(target_os = "macos")]
                let mut keyboard_granted = None;
                #[cfg(target_os = "windows")]
                let mut cursor_available = None;

                while !worker_stop.load(Ordering::Relaxed) {
                    let sample = sampler.poll();
                    let now_ms = started.elapsed().as_millis() as u64;

                    if let Ok(mut guard) = worker_inner.lock() {
                        guard.cursor = sample.cursor;
                        #[cfg(target_os = "windows")]
                        let detect_edges =
                            cursor_available == Some(true) && sample.cursor_available;
                        #[cfg(not(target_os = "windows"))]
                        let detect_edges = true;

                        #[cfg(target_os = "macos")]
                        let detect_key_edges = {
                            let detect = guard.update_keyboard_permission(
                                keyboard_granted,
                                sample.keyboard_granted,
                            );
                            keyboard_granted = Some(sample.keyboard_granted);
                            detect
                        };
                        #[cfg(not(target_os = "macos"))]
                        let detect_key_edges = detect_edges;

                        #[cfg(target_os = "windows")]
                        if cursor_available != Some(sample.cursor_available) {
                            cursor_available = Some(sample.cursor_available);
                            let change =
                                guard.cursor_transition.get_or_insert_with(Default::default);
                            change.available = sample.cursor_available;
                            if !change.available {
                                change.interruptions = change.interruptions.saturating_add(1);
                                guard.pulses.clear();
                                guard.typing_until = None;
                            }
                        }

                        // 只在状态翻转时产生一次按下事件。恢复采样时先建立按住状态的基线。
                        for (index, code) in TRACKED_KEYS.iter().enumerate() {
                            let down = sample.key_bits & (1u128 << index) != 0;
                            let was = previous.key_bits & (1u128 << index) != 0;
                            if detect_key_edges && down && !was {
                                guard.push_pulse(code, now_ms);
                                guard.typing_until = Some(Instant::now() + TYPING_HOLD);
                            }
                        }

                        for (index, code) in TRACKED_BUTTONS.iter().enumerate() {
                            let down = sample.button_bits & (1u8 << index) != 0;
                            let was = previous.button_bits & (1u8 << index) != 0;
                            if detect_edges && down && !was {
                                guard.push_pulse(code, now_ms);
                            }
                        }

                        guard.keys = TRACKED_KEYS
                            .iter()
                            .enumerate()
                            .filter(|(i, _)| sample.key_bits & (1u128 << i) != 0)
                            .map(|(_, code)| *code)
                            .collect();

                        guard.buttons = TRACKED_BUTTONS
                            .iter()
                            .enumerate()
                            .filter(|(i, _)| sample.button_bits & (1u8 << i) != 0)
                            .map(|(_, code)| *code)
                            .collect();

                        guard.caps_lock = sample.caps_lock;
                    }

                    previous = sample;
                    thread::sleep(SAMPLE_INTERVAL);
                }
            })
            .ok();

        Self {
            inner,
            stop,
            started,
            handle,
        }
    }

    /// 取走当前快照。取走后事件队列清空，避免同一批事件被重复计一次。
    pub fn drain(&self) -> Snapshot {
        let now = self.started.elapsed().as_millis() as u64;
        let Ok(mut guard) = self.inner.lock() else {
            return Snapshot::default();
        };

        let pulses: Vec<Pulse> = guard.pulses.drain(..).collect();
        let typing_active = guard
            .typing_until
            .map(|until| Instant::now() < until)
            .unwrap_or(false);

        Snapshot {
            now,
            cursor: guard.cursor,
            keys: guard.keys.iter().map(|s| s.to_string()).collect(),
            buttons: guard.buttons.iter().map(|s| s.to_string()).collect(),
            pulses,
            typing_active,
            paused: false,
            // 密码框识别需要辅助功能权限，这里留成显式钩子而不是猜
            privacy: false,
            system_privacy: false,
            caps_lock: guard.caps_lock,
            #[cfg(target_os = "macos")]
            keyboard_permission_transition: guard.keyboard_permission_transition.take(),
            #[cfg(target_os = "windows")]
            windows_cursor_transition: guard.cursor_transition.take(),
        }
    }

    pub fn is_running(&self) -> bool {
        self.handle
            .as_ref()
            .is_some_and(|handle| !handle.is_finished())
    }

    #[cfg(any(target_os = "macos", target_os = "windows"))]
    pub(crate) fn wheel_input(&self) -> WheelInput {
        WheelInput {
            inner: Arc::downgrade(&self.inner),
            stop: Arc::clone(&self.stop),
            started: self.started,
        }
    }

    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

impl Drop for InputMonitor {
    fn drop(&mut self) {
        self.stop();
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

/// 前端用到的键位集合。只追踪这些，采样一次的成本固定且很小。
static TRACKED_KEYS: [&str; 64] = [
    "KeyA", "KeyB", "KeyC", "KeyD", "KeyE", "KeyF", "KeyG", "KeyH", "KeyI", "KeyJ", "KeyK",
    "KeyL", "KeyM", "KeyN", "KeyO", "KeyP", "KeyQ", "KeyR", "KeyS", "KeyT", "KeyU", "KeyV",
    "KeyW", "KeyX", "KeyY", "KeyZ", "Digit0", "Digit1", "Digit2", "Digit3", "Digit4", "Digit5",
    "Digit6", "Digit7", "Digit8", "Digit9", "Space", "Enter", "Tab", "Backspace", "Escape",
    "Minus", "Equal", "BracketLeft", "BracketRight", "Backslash", "Semicolon", "Quote", "Comma",
    "Period", "Slash", "Backquote", "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight",
    "AltLeft", "AltRight", "MetaLeft", "MetaRight", "CapsLock", "ArrowLeft", "ArrowRight",
    "ArrowUp",
];

static TRACKED_BUTTONS: [&str; 3] = ["MouseLeft", "MouseRight", "MouseMiddle"];

#[derive(Default, Clone, Copy)]
struct Sample {
    cursor: Point,
    key_bits: u128,
    button_bits: u8,
    caps_lock: bool,
    #[cfg(target_os = "macos")]
    keyboard_granted: bool,
    #[cfg(target_os = "windows")]
    cursor_available: bool,
}

// ------------------------------------------------------------------ macOS

#[cfg(target_os = "macos")]
mod platform {
    use super::{Point, Sample};
    use std::ffi::c_void;
    use std::time::{Duration, Instant};

    const PERMISSION_CHECK_INTERVAL: Duration = Duration::from_secs(1);

    type CGEventRef = *mut c_void;
    type CGEventSourceRef = *mut c_void;

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct CGPoint {
        x: f64,
        y: f64,
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventCreate(source: CGEventSourceRef) -> CGEventRef;
        fn CGEventGetLocation(event: CGEventRef) -> CGPoint;
        fn CGEventSourceKeyState(state: i32, key: u16) -> bool;
        fn CGEventSourceButtonState(state: i32, button: u32) -> bool;
        fn CGEventSourceFlagsState(state: i32) -> u64;
        fn CFRelease(cf: *const c_void);
    }

    /// kCGEventSourceStateCombinedSessionState
    const COMBINED_SESSION: i32 = 0;
    /// kCGEventFlagMaskAlphaShift
    const ALPHA_SHIFT: u64 = 0x0001_0000;

    #[derive(Default)]
    pub struct Sampler {
        keyboard_granted: bool,
        next_permission_check: Option<Instant>,
    }

    impl Sampler {
        pub fn poll(&mut self) -> Sample {
            let now = Instant::now();
            if self.next_permission_check.map_or(true, |next| now >= next) {
                self.next_permission_check = Some(now + PERMISSION_CHECK_INTERVAL);
                self.keyboard_granted = crate::input_permission::is_granted();
            }
            poll(self.keyboard_granted)
        }
    }

    fn poll(keyboard_granted: bool) -> Sample {
        let mut sample = Sample {
            keyboard_granted,
            ..Sample::default()
        };

        // 光标用全局坐标返回，由命令层换算到窗口内
        unsafe {
            let event = CGEventCreate(std::ptr::null_mut());
            if !event.is_null() {
                let location = CGEventGetLocation(event);
                sample.cursor = Point {
                    x: location.x,
                    y: location.y,
                };
                CFRelease(event as *const c_void);
            }
        }

        if keyboard_granted {
            for (index, keycode) in KEYCODES.iter().enumerate() {
                let down = unsafe { CGEventSourceKeyState(COMBINED_SESSION, *keycode) };
                if down {
                    sample.key_bits |= 1u128 << index;
                }
            }
            sample.caps_lock =
                unsafe { CGEventSourceFlagsState(COMBINED_SESSION) } & ALPHA_SHIFT != 0;
        }

        for (index, button) in [0u32, 1, 2].iter().enumerate() {
            let down = unsafe { CGEventSourceButtonState(COMBINED_SESSION, *button) };
            if down {
                sample.button_bits |= 1u8 << index;
            }
        }

        sample
    }

    /// 和 `TRACKED_KEYS` 顺序严格一致的 macOS 虚拟键码。
    static KEYCODES: [u16; 64] = [
        0,   // A
        11,  // B
        8,   // C
        2,   // D
        14,  // E
        3,   // F
        5,   // G
        4,   // H
        34,  // I
        38,  // J
        40,  // K
        37,  // L
        46,  // M
        45,  // N
        31,  // O
        35,  // P
        12,  // Q
        15,  // R
        1,   // S
        17,  // T
        32,  // U
        9,   // V
        13,  // W
        7,   // X
        16,  // Y
        6,   // Z
        29,  // 0
        18,  // 1
        19,  // 2
        20,  // 3
        21,  // 4
        23,  // 5
        22,  // 6
        26,  // 7
        28,  // 8
        25,  // 9
        49,  // Space
        36,  // Return
        48,  // Tab
        51,  // Delete
        53,  // Escape
        27,  // -
        24,  // =
        33,  // [
        30,  // ]
        42,  // backslash
        41,  // ;
        39,  // '
        43,  // ,
        47,  // .
        44,  // /
        50,  // `
        56,  // left shift
        60,  // right shift
        59,  // left control
        62,  // right control
        58,  // left option
        61,  // right option
        55,  // left command
        54,  // right command
        57,  // caps lock
        123, // left arrow
        124, // right arrow
        126, // up arrow
    ];
}

// ------------------------------------------------------------------ Windows

#[cfg(target_os = "windows")]
#[path = "input/windows.rs"]
mod platform;

#[cfg(target_os = "windows")]
pub(crate) use platform::{physical_cursor_position, primary_button_down};

// ------------------------------------------------------------------ 其他平台

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
mod platform {
    use super::Sample;

    #[derive(Default)]
    pub struct Sampler;

    impl Sampler {
        pub fn poll(&mut self) -> Sample {
            Sample::default()
        }
    }
}
