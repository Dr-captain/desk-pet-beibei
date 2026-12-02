use std::io::Cursor;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver, SyncSender, TrySendError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use rodio::buffer::SamplesBuffer;
use rodio::cpal::{self, traits::HostTrait};
use rodio::{Decoder, OutputStream, OutputStreamBuilder, Sink, Source, StreamError};
use serde_json::{json, Value};
use tauri::AppHandle;

use crate::{interaction_log, settings::Settings};

const SAMPLE_NAME: &str = "mechanical-key.wav";
const SAMPLE: &[u8] = include_bytes!("../audio/mechanical-key.wav");
const MAX_CLICK_AGE: Duration = Duration::from_millis(100);
const OUTPUT_RETRY_INTERVAL: Duration = Duration::from_secs(5);
#[cfg(target_os = "windows")]
const OUTPUT_ROUTE_CHECK_INTERVAL: Duration = Duration::from_secs(1);
const REPORT_INTERVAL: Duration = Duration::from_secs(5);
const MAX_VOICES: usize = 8;

#[derive(Clone, Copy, Default, PartialEq)]
struct Policy {
    volume: f32,
    settings_block: Option<&'static str>,
    input_block: Option<&'static str>,
    generation: u64,
    stopped: bool,
}

impl Policy {
    fn apply_settings(&mut self, settings: &Settings) {
        self.volume = settings.volume.clamp(0.0, 1.0) as f32;
        self.settings_block = if !settings.keyboard_sound_enabled {
            Some("disabled")
        } else if settings.privacy_mode {
            Some("privacy-mode")
        } else if settings.paused {
            Some("paused")
        } else if self.volume == 0.0 {
            Some("muted")
        } else {
            None
        };
    }

    fn blocked(self) -> Option<&'static str> {
        self.input_block.or(self.settings_block)
    }
}

enum Command {
    PolicyChanged,
    Click {
        count: usize,
        generation: u64,
        at: Instant,
    },
}

pub(crate) struct KeyboardSound {
    commands: SyncSender<Command>,
    policy: Policy,
    worker_policy: Arc<Mutex<Policy>>,
    overflow: Arc<AtomicUsize>,
}

impl KeyboardSound {
    pub(crate) fn start(app: &AppHandle, settings: &Settings) -> Self {
        let (commands, receiver) = mpsc::sync_channel(16);
        let mut policy = Policy::default();
        policy.apply_settings(settings);
        let sound = Self {
            commands,
            policy,
            worker_policy: Arc::new(Mutex::new(policy)),
            overflow: Arc::new(AtomicUsize::new(0)),
        };
        let worker_policy = Arc::clone(&sound.worker_policy);
        let overflow = Arc::clone(&sound.overflow);
        let handle = app.clone();
        let started = Instant::now();
        log(
            app,
            "keyboard-sound-worker-started",
            json!({ "source": "startup" }),
        );
        if let Err(error) = thread::Builder::new()
            .name("keyboard-sound".into())
            .spawn(move || {
                let result = run(&handle, receiver, worker_policy, overflow);
                log(
                    &handle,
                    "keyboard-sound-worker-finished",
                    json!({
                        "result": if result.is_ok() { "cancelled" } else { "failed" },
                        "error": result.err().map(|error| error.to_string()),
                        "elapsedMs": started.elapsed().as_millis(),
                    }),
                );
            })
        {
            log(
                app,
                "keyboard-sound-worker-finished",
                json!({
                    "source": "startup", "result": "failed", "error": error.to_string(),
                    "elapsedMs": started.elapsed().as_millis(),
                }),
            );
        }
        sound
    }

    pub(crate) fn update_settings(&mut self, settings: &Settings) {
        self.change_policy(|policy| policy.apply_settings(settings));
    }

    pub(crate) fn set_input_blocked(&mut self, reason: Option<&'static str>) {
        self.change_policy(|policy| policy.input_block = reason);
    }

    pub(crate) fn play(&self, count: usize) {
        if count == 0 {
            return;
        }
        if self.policy.blocked().is_some() {
            return;
        }
        let command = Command::Click {
            count,
            generation: self.policy.generation,
            at: Instant::now(),
        };
        if matches!(self.commands.try_send(command), Err(TrySendError::Full(_))) {
            self.overflow.fetch_add(count, Ordering::Relaxed);
        }
    }

    fn change_policy(&mut self, change: impl FnOnce(&mut Policy)) {
        let previous = self.policy;
        change(&mut self.policy);
        if previous == self.policy {
            return;
        }
        if previous.blocked().is_some() != self.policy.blocked().is_some() {
            // 暂停音效前已排队的按键不能在恢复后重播。
            self.policy.generation += 1;
        }
        *self.worker_policy.lock().unwrap() = self.policy;
        // 队列满时已有消息能唤醒工作线程，工作线程总是读取最新设置。
        let _ = self.commands.try_send(Command::PolicyChanged);
    }
}

impl Drop for KeyboardSound {
    fn drop(&mut self) {
        self.change_policy(|policy| policy.stopped = true);
    }
}

fn load_sample(app: &AppHandle) -> Result<SamplesBuffer, rodio::decoder::DecoderError> {
    let started = Instant::now();
    log(
        app,
        "keyboard-sound-sample-load-started",
        json!({ "source": "embedded" }),
    );
    let result = Decoder::new_wav(Cursor::new(SAMPLE)).map(|decoder| {
        SamplesBuffer::new(
            decoder.channels(),
            decoder.sample_rate(),
            decoder.collect::<Vec<_>>(),
        )
    });
    log(
        app,
        "keyboard-sound-sample-load-finished",
        json!({
            "source": "embedded", "result": if result.is_ok() { "cached" } else { "failed" },
            "error": result.as_ref().err().map(ToString::to_string),
            "elapsedMs": started.elapsed().as_millis(),
        }),
    );
    result
}

struct ActiveOutput {
    stream: OutputStream,
    errors: Receiver<cpal::StreamError>,
    #[cfg(target_os = "windows")]
    device: cpal::Device,
}

#[derive(Default)]
struct Output {
    active: Option<ActiveOutput>,
    voices: Vec<Sink>,
    next_attempt: Option<Instant>,
    #[cfg(target_os = "windows")]
    next_route_check: Option<Instant>,
    attempts: u64,
}

impl Output {
    fn open(&mut self, app: &AppHandle, source: &str) {
        self.open_device(app, source, None);
    }

    fn open_device(&mut self, app: &AppHandle, source: &str, device: Option<cpal::Device>) {
        let started = Instant::now();
        if self.next_attempt.is_some_and(|next| started < next) {
            return;
        }
        self.attempts += 1;
        log(
            app,
            "keyboard-sound-output-open-started",
            json!({
                "source": source, "operationId": self.attempts,
            }),
        );
        let (errors, stream_errors) = mpsc::sync_channel(1);
        let result = device
            .or_else(|| cpal::default_host().default_output_device())
            .ok_or(StreamError::NoDevice)
            .and_then(|device| {
                #[cfg(target_os = "windows")]
                let selected = device.clone();
                let mut stream = OutputStreamBuilder::from_device(device)?
                    .with_error_callback(move |error| {
                        let _ = errors.try_send(error);
                    })
                    .open_stream_or_fallback()?;
                stream.log_on_drop(false);
                Ok(ActiveOutput {
                    stream,
                    errors: stream_errors,
                    #[cfg(target_os = "windows")]
                    device: selected,
                })
            });
        log(
            app,
            "keyboard-sound-output-open-finished",
            json!({
                "source": source, "operationId": self.attempts,
                "result": if result.is_ok() { "ready" } else { "failed" },
                "error": result.as_ref().err().map(ToString::to_string),
                "elapsedMs": started.elapsed().as_millis(),
            }),
        );
        self.next_attempt = result
            .is_err()
            .then(|| Instant::now() + OUTPUT_RETRY_INTERVAL);
        self.active = result.ok();
        #[cfg(target_os = "windows")]
        {
            self.next_route_check = Some(Instant::now() + OUTPUT_ROUTE_CHECK_INTERVAL);
        }
    }

    #[cfg(target_os = "windows")]
    fn refresh_default_route(&mut self, app: &AppHandle) -> usize {
        use cpal::platform::DeviceInner::Wasapi;

        let now = Instant::now();
        let Some(active) = &self.active else { return 0 };
        if self.next_route_check.is_some_and(|next| now < next) {
            return 0;
        }
        self.next_route_check = Some(now + OUTPUT_ROUTE_CHECK_INTERVAL);
        let Some(default) = cpal::default_host().default_output_device() else {
            return 0;
        };
        // WASAPI 的设备相等性比较的是端点 ID，蓝牙设备和内置扬声器可以同名。
        if !matches!((active.device.as_inner(), default.as_inner()), (Wasapi(old), Wasapi(new)) if old != new)
        {
            return 0;
        }
        let cancelled = self.voices.len();
        self.voices.clear();
        self.active = None;
        log(
            app,
            "keyboard-sound-output-route-changed",
            json!({
                "source": "audio-device", "operationId": self.attempts,
                "result": "reopening", "cancelledVoices": cancelled,
            }),
        );
        self.open_device(app, "route-change", Some(default));
        cancelled
    }
}

#[derive(Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PlaybackSummary {
    scheduled: usize,
    completed: usize,
    coalesced: usize,
    stale: usize,
    cancelled: usize,
    no_output: usize,
    voice_limit: usize,
    queue_full: usize,
    max_wait_ms: u128,
}

impl PlaybackSummary {
    fn report(&mut self, app: &AppHandle, overflow: &AtomicUsize) {
        self.queue_full += overflow.swap(0, Ordering::Relaxed);
        if self.scheduled
            + self.completed
            + self.stale
            + self.cancelled
            + self.no_output
            + self.voice_limit
            + self.queue_full
            > 0
        {
            log(
                app,
                "keyboard-sound-playback",
                json!({
                    "source": "input-sampler", "sampleReused": true, "counts": self,
                }),
            );
            *self = Self::default();
        }
    }
}

fn run(
    app: &AppHandle,
    commands: Receiver<Command>,
    policy: Arc<Mutex<Policy>>,
    overflow: Arc<AtomicUsize>,
) -> Result<(), rodio::decoder::DecoderError> {
    let sample = load_sample(app)?;
    let mut output = Output::default();
    let mut previous = None;
    let mut summary = PlaybackSummary::default();
    let mut report_at = Instant::now();
    let launch_policy = *policy.lock().unwrap();
    if !launch_policy.stopped && launch_policy.settings_block.is_none() {
        output.open(app, "startup");
    }
    loop {
        let command = commands.recv_timeout(Duration::from_millis(100));
        let current = *policy.lock().unwrap();
        let voice_count = output.voices.len();
        output.voices.retain(|voice| !voice.empty());
        summary.completed += voice_count - output.voices.len();
        if current.stopped {
            summary.cancelled += command
                .into_iter()
                .chain(commands.try_iter())
                .map(|command| match command {
                    Command::Click { count, .. } => count,
                    Command::PolicyChanged => 0,
                })
                .sum::<usize>();
            break;
        }
        if previous != Some(current) {
            let sound_enabled = previous.unwrap_or(launch_policy).settings_block.is_some()
                && current.settings_block.is_none();
            let mut cancelled = 0;
            if previous.is_some_and(|policy: Policy| policy.generation != current.generation) {
                cancelled = output.voices.len();
                output.voices.clear();
                summary.cancelled += cancelled;
            }
            for voice in &output.voices {
                voice.set_volume(current.volume);
            }
            log(
                app,
                "keyboard-sound-policy-changed",
                json!({
                    "source": "settings-and-input", "generation": current.generation,
                    "result": current.blocked().unwrap_or("enabled"),
                    "settingsBlock": current.settings_block,
                    "volume": current.volume, "cancelledVoices": cancelled,
                }),
            );
            previous = Some(current);
            if sound_enabled && output.active.is_none() {
                output.open(app, "settings");
            }
        }
        if let Some(error) = output
            .active
            .as_ref()
            .and_then(|active| active.errors.try_recv().ok())
        {
            summary.cancelled += output.voices.len();
            output.voices.clear();
            output.active = None;
            output.next_attempt = Some(Instant::now() + OUTPUT_RETRY_INTERVAL);
            log(
                app,
                "keyboard-sound-output-lost",
                json!({
                    "source": "audio-device", "operationId": output.attempts,
                    "result": "failed", "error": error.to_string(),
                }),
            );
        }
        #[cfg(target_os = "windows")]
        if current.blocked().is_none() {
            summary.cancelled += output.refresh_default_route(app);
        }
        if let Ok(Command::Click {
            count,
            generation,
            at,
        }) = command
        {
            if output.active.is_none()
                && current.blocked().is_none()
                && generation == current.generation
                && at.elapsed() <= MAX_CLICK_AGE
            {
                let source = if output.attempts == 0 {
                    "first-key"
                } else {
                    "retry"
                };
                output.open(app, source);
            }
            // 开启输出设备期间可能收到了隐私或暂停设置。持锁直到音效加入播放队列。
            let latest = policy.lock().unwrap();
            let age = at.elapsed();
            if latest.stopped || latest.blocked().is_some() || generation != latest.generation {
                summary.cancelled += count;
            } else if age > MAX_CLICK_AGE {
                summary.stale += count;
            } else if let Some(active) = &output.active {
                if output.voices.len() < MAX_VOICES {
                    // 同一个采样周期内的和弦共用一个瞬态，避免相同波形同步叠加削波。
                    let voice = Sink::connect_new(active.stream.mixer());
                    voice.set_volume(latest.volume);
                    voice.append(sample.clone());
                    output.voices.push(voice);
                    summary.scheduled += 1;
                    summary.coalesced += count - 1;
                    summary.max_wait_ms = summary.max_wait_ms.max(age.as_millis());
                } else {
                    summary.voice_limit += count;
                }
            } else {
                summary.no_output += count;
            }
        }
        if Instant::now() >= report_at {
            summary.report(app, &overflow);
            report_at = Instant::now() + REPORT_INTERVAL;
        }
    }
    summary.cancelled += output.voices.len();
    output.voices.clear();
    drop(output);
    summary.report(app, &overflow);
    Ok(())
}

fn log(app: &AppHandle, event: &str, mut fields: Value) {
    fields["sample"] = json!(SAMPLE_NAME);
    interaction_log::log(app, event, fields);
}

#[cfg(test)]
mod tests {
    use super::{Policy, Settings};

    #[test]
    fn toggling_keyboard_sound_preserves_volume_and_privacy_block() {
        let mut settings = Settings {
            keyboard_sound_enabled: false,
            volume: 0.25,
            ..Settings::default()
        };
        let mut policy = Policy::default();
        policy.apply_settings(&settings);
        assert_eq!(policy.blocked(), Some("disabled"));
        assert_eq!(policy.volume, 0.25);

        settings.keyboard_sound_enabled = true;
        settings.privacy_mode = true;
        policy.apply_settings(&settings);
        assert_eq!(policy.blocked(), Some("privacy-mode"));

        settings.privacy_mode = false;
        policy.apply_settings(&settings);
        assert_eq!(policy.blocked(), None);
        assert_eq!(policy.volume, 0.25);
    }
}
