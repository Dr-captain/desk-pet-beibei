import "./ui/styles.css";
import { tauriInternals } from "./input/bridge";
import { mountSettingsPanel } from "./ui/settings-panel";
import { loadSettings, onRemoteSettings, saveSettings } from "./settings/store";
import type { Settings } from "./settings/types";

const app = document.querySelector<HTMLElement>("#app");
if (!app) throw new Error("缺少挂载点 #app");

let saved = await loadSettings();
let pending: Settings | undefined;
let saving = false;
const showMenuBarControl = tauriInternals() !== null && navigator.userAgent.includes("Macintosh");

const panel = mountSettingsPanel(app, saved, (next) => {
  pending = next;
  if (!saving) void flushSettings();
}, showMenuBarControl);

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
    try {
      saved = await saveSettings(next);
      panel.setSaveError(false);
    } catch (error) {
      console.warn("[desk-pet.interaction] settings-update-failed", error);
      if (!pending) panel.setSaveError(true);
    }
  }
  panel.update(saved);
  saving = false;
}

window.addEventListener("beforeunload", () => {
  stopSync();
});
