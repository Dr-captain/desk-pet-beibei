import "./ui/styles.css";
import { mountSettingsPanel } from "./ui/settings-panel";
import { loadSettings, onRemoteSettings, saveSettings } from "./settings/store";
import type { Settings } from "./settings/types";

const app = document.querySelector<HTMLElement>("#app");
if (!app) throw new Error("缺少挂载点 #app");

let settings: Settings = loadSettings();

const panel = mountSettingsPanel(app, settings, (next) => {
  settings = next;
  saveSettings(settings);
});

const stopSync = onRemoteSettings((next) => {
  settings = next;
  panel.update(settings);
});

window.addEventListener("beforeunload", () => {
  stopSync();
});
