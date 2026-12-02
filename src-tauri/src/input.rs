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

use crate::{daily_key_count::DailyKeyCount, settings::Settings};
#[cfg(any(target_os = "macos", target_os = "windows"))]
use crate::keyboard_sound::KeyboardSound;

/// 采样周期。比一帧略短，保证 60fps 时每一帧都能拿到新数据。
const SAMPLE_INTERVAL: Duration = Duration::from_millis(8);

/// 一次按键结束后，前端还需要多久才算"仍在打字"。
const TYPING_HOLD: Duration = Duration::from_millis(420);

/// 最多保留多少条待取事件。前端一次只取走一帧，堆太多说明已经跟不上了。
const MAX_QUEUE: usize = 32;
const MAX_PRIVACY_TRANSITIONS: usize = 16;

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
    #[serde(skip)]
    pub system_privacy_transitions: Vec<SystemPrivacyTransition>,
    #[cfg(target_os = "macos")]
    #[serde(skip)]
    pub keyboard_permission_transition: Option<KeyboardPermissionTransition>,
    #[cfg(target_os = "windows")]
    #[serde(skip)]
    pub windows_cursor_transition: Option<CursorTransition>,
}

#[derive(Debug, Clone, Copy)]
pub struct SystemPrivacyTransition {
    pub episode: u64,
    pub active: bool,
    pub reason: &'static str,
    pub at_ms: u64,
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
            system_privacy_transitions: Vec::new(),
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
    system_privacy: bool,
    privacy_episode: u64,
    privacy_transitions: VecDeque<SystemPrivacyTransition>,
    held_keys_after_privacy: u128,
    held_buttons_after_privacy: u8,
    previous_sample: Sample,
    daily_key_count: DailyKeyCount,
    collect_key_count: bool,
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    keyboard_sound: Option<KeyboardSound>,
    #[cfg(target_os = "macos")]
    keyboard_granted: Option<bool>,
    #[cfg(target_os = "macos")]
    keyboard_permission_transition: Option<KeyboardPermissionTransition>,
    #[cfg(target_os = "windows")]
    cursor_available: Option<bool>,
    #[cfg(target_os = "windows")]
    cursor_transition: Option<CursorTransition>,
}

impl Inner {
    fn publish_sample(&mut self, mut sample: Sample, now_ms: u64) {
        self.cursor = sample.cursor;
        self.filter_protected_input(&mut sample, now_ms);
        #[cfg(target_os = "windows")]
        let detect_edges = self.update_cursor_availability(sample.cursor_available);
        #[cfg(not(target_os = "windows"))]
        let detect_edges = true;
        #[cfg(target_os = "macos")]
        let detect_key_edges = {
            let detect =
                self.update_keyboard_permission(self.keyboard_granted, sample.keyboard_granted);
            self.keyboard_granted = Some(sample.keyboard_granted);
            detect
        };
        #[cfg(not(target_os = "macos"))]
        let detect_key_edges = detect_edges;

        let mut pressed_keys = 0;
        // 恢复采样时先建立按住状态的基线，再检测新按下事件。
        for (index, code) in TRACKED_KEYS.iter().enumerate() {
            let down = sample.key_bits & (1u128 << index) != 0;
            let was = self.previous_sample.key_bits & (1u128 << index) != 0;
            if detect_key_edges && down && !was {
                self.push_pulse(code, now_ms);
                pressed_keys += 1;
            }
        }
        if pressed_keys > 0 {
            self.typing_until = Some(Instant::now() + TYPING_HOLD);
            if self.collect_key_count {
                self.daily_key_count.record(pressed_keys);
            }
        }
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        {
            self.sync_keyboard_sound_input();
            if let Some(sound) = self.keyboard_sound.as_ref().filter(|_| pressed_keys > 0) {
                sound.play(pressed_keys);
            }
        }

        for (index, code) in TRACKED_BUTTONS.iter().enumerate() {
            let down = sample.button_bits & (1u8 << index) != 0;
            let was = self.previous_sample.button_bits & (1u8 << index) != 0;
            if detect_edges && down && !was {
                self.push_pulse(code, now_ms);
            }
        }

        self.keys = TRACKED_KEYS
            .iter()
            .enumerate()
            .filter(|(i, _)| sample.key_bits & (1u128 << i) != 0)
            .map(|(_, code)| *code)
            .collect();
        self.buttons = TRACKED_BUTTONS
            .iter()
            .enumerate()
            .filter(|(i, _)| sample.button_bits & (1u8 << i) != 0)
            .map(|(_, code)| *code)
            .collect();
        self.caps_lock = sample.caps_lock;
        self.previous_sample = sample;
    }

    #[cfg(any(target_os = "macos", target_os = "windows"))]
    fn sync_keyboard_sound_input(&mut self) {
        #[cfg(target_os = "macos")]
        let unavailable =
            (self.keyboard_granted != Some(true)).then_some("input-monitoring-unavailable");
        #[cfg(target_os = "windows")]
        let unavailable =
            (self.cursor_available != Some(true)).then_some("input-desktop-unavailable");
        if let Some(sound) = &mut self.keyboard_sound {
            sound.set_input_blocked(if self.system_privacy {
                Some("system-input-privacy")
            } else {
                unavailable
            });
        }
    }

    #[cfg(target_os = "windows")]
    fn update_cursor_availability(&mut self, available: bool) -> bool {
        let detect_edges = self.cursor_available == Some(true) && available;
        if self.cursor_available != Some(available) {
            self.cursor_available = Some(available);
            let change = self.cursor_transition.get_or_insert_with(Default::default);
            change.available = available;
            if !available {
                change.interruptions = change.interruptions.saturating_add(1);
                self.pulses.clear();
                self.typing_until = None;
            }
        }
        detect_edges
    }

    fn set_system_privacy(&mut self, active: bool, reason: &'static str, now_ms: u64) {
        if self.system_privacy == active {
            return;
        }
        self.system_privacy = active;
        if active {
            #[cfg(any(target_os = "macos", target_os = "windows"))]
            self.sync_keyboard_sound_input();
            self.privacy_episode += 1;
            self.keys.clear();
            self.buttons.clear();
            self.pulses.clear();
            self.typing_until = None;
            self.caps_lock = false;
        }
        self.privacy_transitions.push_back(SystemPrivacyTransition {
            episode: self.privacy_episode,
            active,
            reason,
            at_ms: now_ms,
        });
        if self.privacy_transitions.len() > MAX_PRIVACY_TRANSITIONS {
            self.privacy_transitions.pop_front();
        }
    }

    fn filter_protected_input(&mut self, sample: &mut Sample, now_ms: u64) {
        if sample.system_privacy {
            self.set_system_privacy(true, "secure-event-input", now_ms);
            sample.key_bits = 0;
            sample.button_bits = 0;
            sample.caps_lock = false;
            return;
        }

        if self.system_privacy {
            // 忽略退出安全输入时仍按着的键和按钮，直到各自被松开。
            self.held_keys_after_privacy = sample.key_bits;
            self.held_buttons_after_privacy = sample.button_bits;
            self.set_system_privacy(false, "unprotected-sample", now_ms);
        }
        self.held_keys_after_privacy &= sample.key_bits;
        self.held_buttons_after_privacy &= sample.button_bits;
        sample.key_bits &= !self.held_keys_after_privacy;
        sample.button_bits &= !self.held_buttons_after_privacy;
    }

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
        if guard.system_privacy {
            return;
        }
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

    #[test]
    fn wheel_events_are_ignored_during_protected_input() {
        let inner = Arc::new(Mutex::new(Inner::default()));
        let input = WheelInput {
            inner: Arc::downgrade(&inner),
            stop: Arc::new(AtomicBool::new(false)),
            started: Instant::now(),
        };
        inner
            .lock()
            .unwrap()
            .set_system_privacy(true, "secure-event-input", 0);
        input.record_vertical(1.0);
        assert!(inner.lock().unwrap().pulses.is_empty());

        inner
            .lock()
            .unwrap()
            .set_system_privacy(false, "unprotected-sample", 1);
        input.record_vertical(-1.0);
        assert_eq!(inner.lock().unwrap().pulses[0].code, "WheelDown");
    }
}

#[cfg(test)]
mod system_privacy_tests {
    use super::*;

    #[test]
    fn daily_count_uses_new_keyboard_presses_only() {
        let mut inner = Inner {
            collect_key_count: true,
            ..Inner::default()
        };
        let idle = Sample {
            #[cfg(target_os = "macos")]
            keyboard_granted: true,
            #[cfg(target_os = "windows")]
            cursor_available: true,
            ..Sample::default()
        };
        inner.publish_sample(idle, 0);
        let typing = Sample {
            key_bits: 3,
            button_bits: 1,
            ..idle
        };
        inner.publish_sample(typing, 1);
        inner.publish_sample(typing, 2);
        assert_eq!(inner.daily_key_count.today(), 2);

        inner.publish_sample(
            Sample {
                system_privacy: true,
                ..typing
            },
            3,
        );
        inner.publish_sample(typing, 4);
        assert_eq!(inner.daily_key_count.today(), 2);

        inner.publish_sample(idle, 5);
        inner.collect_key_count = false;
        inner.publish_sample(typing, 6);
        assert_eq!(inner.daily_key_count.today(), 2);
        inner.collect_key_count = true;
        inner.publish_sample(typing, 7);
        inner.publish_sample(idle, 8);
        inner.publish_sample(typing, 9);
        assert_eq!(inner.daily_key_count.today(), 4);
    }

    #[test]
    fn protection_clears_queue_and_masks_held_input_until_release() {
        let mut inner = Inner {
            keys: vec!["KeyA"],
            buttons: vec!["MouseLeft"],
            typing_until: Some(Instant::now()),
            caps_lock: true,
            ..Inner::default()
        };
        inner.push_pulse("KeyA", 1);
        inner.push_pulse("MouseLeft", 1);
        let mut protected = Sample {
            system_privacy: true,
            key_bits: 1,
            button_bits: 1,
            caps_lock: true,
            ..Sample::default()
        };
        inner.filter_protected_input(&mut protected, 2);
        assert!(inner.system_privacy);
        assert!(inner.keys.is_empty());
        assert!(inner.buttons.is_empty());
        assert!(inner.pulses.is_empty());
        assert!(inner.typing_until.is_none());
        assert!(!inner.caps_lock);
        assert_eq!((protected.key_bits, protected.button_bits), (0, 0));
        assert!(!protected.caps_lock);
        inner.filter_protected_input(&mut protected, 3);
        assert_eq!(inner.privacy_transitions.len(), 1);

        let mut resumed = Sample {
            key_bits: 1,
            button_bits: 1,
            ..Sample::default()
        };
        inner.filter_protected_input(&mut resumed, 4);
        assert!(!inner.system_privacy);
        assert_eq!((resumed.key_bits, resumed.button_bits), (0, 0));
        let mut new_press = Sample {
            key_bits: 0b11,
            button_bits: 0b11,
            ..Sample::default()
        };
        inner.filter_protected_input(&mut new_press, 5);
        assert_eq!((new_press.key_bits, new_press.button_bits), (0b10, 0b10));
        inner.filter_protected_input(&mut Sample::default(), 6);
        let mut pressed_again = Sample {
            key_bits: 1,
            button_bits: 1,
            ..Sample::default()
        };
        inner.filter_protected_input(&mut pressed_again, 7);
        assert_eq!((pressed_again.key_bits, pressed_again.button_bits), (1, 1));
        let transitions: Vec<_> = inner
            .privacy_transitions
            .iter()
            .map(|change| (change.episode, change.active, change.reason, change.at_ms))
            .collect();
        assert_eq!(
            transitions,
            [
                (1, true, "secure-event-input", 2),
                (1, false, "unprotected-sample", 4)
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
    pub fn start(app: &tauri::AppHandle, daily_key_count: DailyKeyCount, settings: &Settings) -> Self {
        let inner = Arc::new(Mutex::new(Inner {
            daily_key_count,
            collect_key_count: !settings.paused && !settings.privacy_mode,
            ..Inner::default()
        }));
        let stop = Arc::new(AtomicBool::new(false));
        let started = Instant::now();

        let worker_inner = Arc::clone(&inner);
        let worker_stop = Arc::clone(&stop);
        #[cfg(target_os = "windows")]
        let mut pointer_driver = crate::pointer_passthrough::windows::Driver::new(app);
        let app = app.clone();

        let handle = thread::Builder::new()
            .name("input-sampler".into())
            .spawn(move || {
                #[cfg(target_os = "macos")]
                platform::run(app, worker_inner, worker_stop, started);
                #[cfg(not(target_os = "macos"))]
                {
                    use crate::daily_key_count;

                    let mut sampler = platform::Sampler::default();
                    let mut next_save = started + daily_key_count::SAVE_INTERVAL;

                    while !worker_stop.load(Ordering::Relaxed) {
                        let sample = sampler.poll();
                        let now_ms = started.elapsed().as_millis() as u64;

                        if let Ok(mut guard) = worker_inner.lock() {
                            if !worker_stop.load(Ordering::Relaxed) {
                                guard.publish_sample(sample, now_ms);
                            }
                        }
                        #[cfg(target_os = "windows")]
                        pointer_driver.sample(
                            sample.cursor,
                            sample.cursor_available,
                            sample.button_bits != 0,
                        );
                        daily_key_count::save_if_due(&app, &mut next_save);
                        thread::sleep(SAMPLE_INTERVAL);
                    }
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
            return Snapshot {
                system_privacy: true,
                ..Snapshot::default()
            };
        };
        // 安全输入可能在后台采样后、前端取事件前开启。
        #[cfg(target_os = "macos")]
        if platform::system_privacy_active() {
            guard.set_system_privacy(true, "secure-event-input", now);
        }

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
            privacy: false,
            system_privacy: guard.system_privacy,
            caps_lock: guard.caps_lock,
            system_privacy_transitions: guard.privacy_transitions.drain(..).collect(),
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
    pub(crate) fn start_keyboard_sound(&self, app: &tauri::AppHandle, settings: &Settings) {
        let sound = KeyboardSound::start(app, settings);
        if let Ok(mut inner) = self.inner.lock() {
            inner.keyboard_sound = Some(sound);
            inner.sync_keyboard_sound_input();
        }
    }

    pub(crate) fn update_settings(&self, settings: &Settings) {
        if let Ok(mut inner) = self.inner.lock() {
            inner.collect_key_count = !settings.paused && !settings.privacy_mode;
            #[cfg(any(target_os = "macos", target_os = "windows"))]
            if let Some(sound) = &mut inner.keyboard_sound {
                sound.update_settings(settings);
            }
        }
    }

    pub(crate) fn daily_key_count(&self) -> Result<DailyKeyCount, String> {
        self.inner
            .lock()
            .map(|inner| inner.daily_key_count)
            .map_err(|error| error.to_string())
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
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        if let Ok(mut inner) = self.inner.lock() {
            inner.keyboard_sound = None;
        }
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
    system_privacy: bool,
    #[cfg(target_os = "macos")]
    keyboard_granted: bool,
    #[cfg(target_os = "windows")]
    cursor_available: bool,
}

// ------------------------------------------------------------------ macOS

#[cfg(target_os = "macos")]
mod platform {
    use super::{Inner, Sample, SAMPLE_INTERVAL};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::thread;
    use std::time::{Duration, Instant};
    use tauri::Manager;
    use crate::daily_key_count;

    const PERMISSION_CHECK_INTERVAL: Duration = Duration::from_secs(1);
    const SAMPLE_TIMEOUT: Duration = Duration::from_millis(48);

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceKeyState(state: i32, key: u16) -> bool;
        fn CGEventSourceButtonState(state: i32, button: u32) -> bool;
        fn CGEventSourceFlagsState(state: i32) -> u64;
    }

    #[link(name = "Carbon", kind = "framework")]
    extern "C" {
        // HIToolbox 的 public CarbonEventsCore.h 使用 unsigned char 表示 Boolean。
        fn IsSecureEventInputEnabled() -> u8;
    }

    pub(super) fn system_privacy_active() -> bool {
        // CarbonEventsCore.h 将此 API 标记为非线程安全。调用必须留在 AppKit 主线程。
        if objc2::MainThreadMarker::new().is_none() {
            return true;
        }
        unsafe { IsSecureEventInputEnabled() != 0 }
    }

    /// kCGEventSourceStateCombinedSessionState
    const COMBINED_SESSION: i32 = 0;
    /// kCGEventFlagMaskAlphaShift
    const ALPHA_SHIFT: u64 = 0x0001_0000;

    pub(super) fn run(
        app: tauri::AppHandle,
        inner: Arc<Mutex<Inner>>,
        stopped: Arc<AtomicBool>,
        started: Instant,
    ) {
        let pending = Arc::new(AtomicBool::new(false));
        let mut scheduled_at = started;
        let mut next_permission_check = started;
        let mut next_save = started + daily_key_count::SAVE_INTERVAL;
        let mut keyboard_granted = false;
        let window = app.get_webview_window("pet");
        while !stopped.load(Ordering::Relaxed) {
            let now = Instant::now();
            if now >= next_permission_check {
                keyboard_granted = crate::input_permission::is_granted();
                next_permission_check = now + PERMISSION_CHECK_INTERVAL;
            }
            if !pending.swap(true, Ordering::AcqRel) {
                scheduled_at = now;
                let sample_inner = Arc::clone(&inner);
                let sample_pending = Arc::clone(&pending);
                let sample_stopped = Arc::clone(&stopped);
                let sample_window = window.clone();
                // 采样与发布在同一个主线程回调中，取快照时不会覆盖更新的安全状态。
                let scheduled = app.run_on_main_thread(move || {
                    if let Ok(mut state) = sample_inner.lock() {
                        if !sample_stopped.load(Ordering::Relaxed) {
                            let sample = poll(keyboard_granted);
                            state.publish_sample(sample, started.elapsed().as_millis() as u64);
                        }
                        sample_pending.store(false, Ordering::Release);
                    } else {
                        sample_pending.store(false, Ordering::Release);
                    }
                    if !sample_stopped.load(Ordering::Relaxed) {
                        if let Some(window) = sample_window.as_ref() {
                            crate::pointer_passthrough::macos::sample(window);
                        }
                    }
                });
                if scheduled.is_err() {
                    pending.store(false, Ordering::Release);
                    if let Ok(mut state) = inner.lock() {
                        state.set_system_privacy(
                            true,
                            "sample-dispatch-failed",
                            started.elapsed().as_millis() as u64,
                        );
                    }
                }
            } else if scheduled_at.elapsed() >= SAMPLE_TIMEOUT {
                if let Ok(mut state) = inner.lock() {
                    if pending.load(Ordering::Acquire) {
                        state.set_system_privacy(
                            true,
                            "sample-timeout",
                            started.elapsed().as_millis() as u64,
                        );
                    }
                }
            }
            daily_key_count::save_if_due(&app, &mut next_save);
            thread::sleep(SAMPLE_INTERVAL);
        }
    }

    fn poll(keyboard_granted: bool) -> Sample {
        let protected = || Sample {
            keyboard_granted,
            system_privacy: true,
            ..Sample::default()
        };
        if system_privacy_active() {
            return protected();
        }
        let mut sample = Sample {
            keyboard_granted,
            ..Sample::default()
        };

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

        if system_privacy_active() {
            return protected();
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
