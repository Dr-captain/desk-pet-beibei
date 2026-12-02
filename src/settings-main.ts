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

const desktop = tauriInternals() !== null;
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

const panel = mountSettingsPanel(app, saved, (next) => {
  pending = next;
  if (!saving) void flushSettings();
}, statusIcon, version);
logInteraction("settings-panel-ready", {
  source,
  version,
  breed: saved.breed,
  statusIcon: statusIcon ?? "unavailable",
  elapsedMs: Math.round(performance.now() - startedAt),
});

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
    const requestId = ++nextRequestId;
    const started = performance.now();
    if (breedChanged) {
      logInteraction("settings-character-save-started", {
        requestId, source, previousBreed: saved.breed, breed: next.breed,
      });
    }
    try {
      saved = await saveSettings(next);
      if (breedChanged) {
        logInteraction("settings-character-save-finished", {
          requestId, source, breed: saved.breed, result: "saved",
          elapsedMs: Math.round(performance.now() - started),
        });
      }
      panel.setSaveError(false);
    } catch (error) {
      logInteraction(breedChanged ? "settings-character-save-finished" : "settings-update-failed", {
        requestId, source, breed: next.breed, result: "failed", retryQueued: pending !== undefined,
        elapsedMs: Math.round(performance.now() - started),
        error: error instanceof Error ? error.message : String(error),
      }, "warn");
      if (!pending) panel.setSaveError(true);
    }
  }
  panel.update(saved);
  saving = false;
}

window.addEventListener("beforeunload", () => {
  stopSync();
});
