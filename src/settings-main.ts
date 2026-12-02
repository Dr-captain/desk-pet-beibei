import "./ui/styles.css";
import { version } from "../package.json";
import { tauriInternals } from "./input/bridge";
import { logInteraction } from "./render/diagnostics";
import { mountSettingsPanel } from "./ui/settings-panel";
import type { StatusIcon } from "./ui/settings-panel";
import { loadSettings, onRemoteSettings, saveSettings } from "./settings/store";
import type { Settings } from "./settings/types";

const app = document.querySelector<HTMLElement>("#app");
if (!app) throw new Error("缺少挂载点 #app");

const ipc = tauriInternals();
const desktop = ipc !== null;
const source = desktop ? "desktop" : "browser";
const startedAt = performance.now();
logInteraction("settings-panel-opening", { source, version });
let saved = await loadSettings();
let pending: Settings | undefined;
let saving = false;
let nextRequestId = 0;
let statusIcon: StatusIcon | undefined;
if (desktop && navigator.userAgent.includes("Macintosh")) statusIcon = "menu-bar";
if (desktop && navigator.userAgent.includes("Windows")) statusIcon = "notification-area";

let nextPermissionRequestId = 0;
let checkingPermission = false;
const openInputMonitoring = ipc && statusIcon === "menu-bar" ? async () => {
  const requestId = ++nextPermissionRequestId;
  const started = performance.now();
  logInteraction("input-permission-open-started", { source: "settings-button", requestId });
  try {
    await ipc.invoke("pet_open_input_monitoring_settings");
    logInteraction("input-permission-open-finished", {
      source: "settings-button", requestId, result: "opened",
      elapsedMs: Math.round(performance.now() - started),
    });
  } catch (error) {
    logInteraction("input-permission-open-finished", {
      source: "settings-button", requestId, result: "failed",
      elapsedMs: Math.round(performance.now() - started),
      error: error instanceof Error ? error.message : String(error),
    }, "warn");
    throw error;
  }
} : undefined;

const panel = mountSettingsPanel(app, saved, (next) => {
  pending = next;
  if (!saving) void flushSettings();
}, statusIcon, version, openInputMonitoring);
logInteraction("settings-panel-ready", {
  source,
  version,
  breed: saved.breed,
  statusIcon: statusIcon ?? "unavailable",
  elapsedMs: Math.round(performance.now() - startedAt),
});

async function refreshInputMonitoring(source: "panel-open" | "window-focus"): Promise<void> {
  if (!ipc || !openInputMonitoring) return;
  if (checkingPermission) {
    logInteraction("input-permission-check-skipped", { source, reason: "in-progress" });
    return;
  }
  checkingPermission = true;
  const requestId = ++nextPermissionRequestId;
  const started = performance.now();
  logInteraction("input-permission-check-started", { source, requestId });
  try {
    const status = await ipc.invoke<"granted" | "not-granted" | "unsupported">("pet_input_permission");
    panel.setInputMonitoringStatus(status === "unsupported" ? "unavailable" : status);
    logInteraction("input-permission-check-finished", {
      source, requestId, result: status, elapsedMs: Math.round(performance.now() - started),
    });
  } catch (error) {
    panel.setInputMonitoringStatus("unavailable");
    logInteraction("input-permission-check-finished", {
      source, requestId, result: "failed", elapsedMs: Math.round(performance.now() - started),
      error: error instanceof Error ? error.message : String(error),
    }, "warn");
  } finally {
    checkingPermission = false;
  }
}

if (openInputMonitoring) {
  void refreshInputMonitoring("panel-open");
  window.addEventListener("focus", () => void refreshInputMonitoring("window-focus"));
}

const stopKeyCount = ipc && statusIcon ? watchTodayKeyCount(ipc) : undefined;

function watchTodayKeyCount(host: NonNullable<typeof ipc>): () => void {
  let inFlight = false;
  let available: boolean | undefined;
  let nextRequestId = 0;
  let disposed = false;
  const refresh = async (): Promise<void> => {
    if (disposed || document.hidden || inFlight) return;
    inFlight = true;
    const requestId = ++nextRequestId;
    const started = performance.now();
    if (requestId === 1) logInteraction("daily-key-count-read-started", { source: "settings", requestId });
    try {
      const count = await host.invoke<number>("pet_today_key_count");
      if (disposed) return;
      panel.setTodayKeyCount(count);
      if (available !== true) {
        logInteraction("daily-key-count-read-finished", {
          source: "settings", requestId, result: available === false ? "recovered" : "ready",
          elapsedMs: Math.round(performance.now() - started),
        });
      }
      available = true;
    } catch (error) {
      if (disposed) return;
      panel.setTodayKeyCount(null);
      if (available !== false) {
        logInteraction("daily-key-count-read-finished", {
          source: "settings", requestId, result: "failed",
          elapsedMs: Math.round(performance.now() - started),
          error: error instanceof Error ? error.message : String(error),
        }, "warn");
      }
      available = false;
    } finally {
      inFlight = false;
    }
  };

  void refresh();
  const timer = window.setInterval(refresh, 2_000);
  document.addEventListener("visibilitychange", refresh);
  return () => {
    disposed = true;
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", refresh);
  };
}

const stopSync = onRemoteSettings((next) => {
  saved = next;
  if (!saving) panel.update(saved);
});

async function flushSettings(): Promise<void> {
  saving = true;
  panel.setSaveError(false);
  while (pending) {
    const next = pending;
    pending = undefined;
    const breedChanged = next.breed !== saved.breed;
    const soundChanged = next.keyboardSoundEnabled !== saved.keyboardSoundEnabled
      || next.volume !== saved.volume;
    const requestId = ++nextRequestId;
    const started = performance.now();
    if (breedChanged) {
      logInteraction("settings-character-save-started", {
        requestId, source, previousBreed: saved.breed, breed: next.breed,
      });
    }
    if (soundChanged) {
      logInteraction("keyboard-sound-settings-save-started", {
        requestId, source,
        previousEnabled: saved.keyboardSoundEnabled, enabled: next.keyboardSoundEnabled,
        previousVolume: saved.volume, volume: next.volume,
      });
    }
    try {
      saved = await saveSettings(next);
      const elapsedMs = Math.round(performance.now() - started);
      if (breedChanged) {
        logInteraction("settings-character-save-finished", {
          requestId, source, breed: saved.breed, result: "saved", elapsedMs,
        });
      }
      if (soundChanged) {
        logInteraction("keyboard-sound-settings-save-finished", {
          requestId, source, enabled: saved.keyboardSoundEnabled, volume: saved.volume, result: "saved", elapsedMs,
        });
      }
      panel.setSaveError(false);
    } catch (error) {
      const failure = {
        requestId, source, result: "failed", retryQueued: pending !== undefined,
        elapsedMs: Math.round(performance.now() - started),
        error: error instanceof Error ? error.message : String(error),
      };
      if (breedChanged || !soundChanged) {
        logInteraction(breedChanged ? "settings-character-save-finished" : "settings-update-failed", {
          ...failure, breed: next.breed,
        }, "warn");
      }
      if (soundChanged) {
        logInteraction("keyboard-sound-settings-save-finished", {
          ...failure, enabled: next.keyboardSoundEnabled, volume: next.volume,
        }, "warn");
      }
      if (!pending) panel.setSaveError(true);
    }
  }
  panel.update(saved);
  saving = false;
}

window.addEventListener("beforeunload", () => {
  stopKeyCount?.();
  stopSync();
});
