import "./ui/styles.css";
import { createTransport, tauriInternals } from "./input/bridge";
import { mountDesktopControls } from "./input/desktop-controls";
import { mountDesktopHitRegions } from "./input/desktop-hit-regions";
import { PoseEngine } from "./pet/pose";
import { CHARACTER_ARTWORK_VERSION, logVisual } from "./render/diagnostics";
import { FrameLoop } from "./render/frame-loop";
import { Renderer } from "./render/renderer";
import { STAGE } from "./scene/layout";
import { loadSettings, onRemoteSettings } from "./settings/store";
import type { Settings } from "./settings/types";

const ipc = tauriInternals();
if (ipc) document.documentElement.classList.add("in-desktop");

const app = document.querySelector<HTMLElement>("#app");
if (!app) throw new Error("缺少挂载点 #app");

app.innerHTML = '<div class="pet-stage"><canvas class="pet-canvas"></canvas></div>';

const stage = app.querySelector<HTMLElement>(".pet-stage");
const canvas = app.querySelector<HTMLCanvasElement>(".pet-canvas");
if (!stage || !canvas) throw new Error("舞台初始化失败");

stage.style.width = `${STAGE.width}px`;
stage.style.height = `${STAGE.height}px`;

let settings: Settings = await loadSettings();
const systemMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

function settingsForMotion(): Settings {
  return systemMotion.matches && !settings.reducedMotion
    ? { ...settings, reducedMotion: true }
    : settings;
}

let renderSettings = settingsForMotion();

logVisual("scene-initializing", {
  source: ipc ? "desktop" : "browser",
  breed: settings.breed,
  artworkVersion: CHARACTER_ARTWORK_VERSION,
});
const renderer = new Renderer(canvas);
const engine = new PoseEngine(renderSettings);
const transport = createTransport(canvas, settings);
const desktopControls = ipc && mountDesktopControls(canvas, ipc);
const desktopHitRegions = ipc && mountDesktopHitRegions(canvas, ipc);
desktopControls?.setEnabled(!settings.clickThrough);

let previousFrameAt = performance.now();
let disposed = false;
let renderFailedAt: number | undefined;

function renderFrame(now: number): void {
  const dt = (now - previousFrameAt) / 1000;
  previousFrameAt = now;

  engine.receive(transport.poll(now), now);
  const pose = engine.update(dt, now);
  renderer.draw(pose, renderSettings, now);
  desktopHitRegions?.sync(pose, renderSettings, now);

  if (renderFailedAt !== undefined) {
    logVisual("render-recovered", {
      breed: renderSettings.breed,
      artworkVersion: CHARACTER_ARTWORK_VERSION,
      elapsedMs: Math.round(performance.now() - renderFailedAt),
    });
    renderFailedAt = undefined;
  }
}

function reportRenderFailure(error: unknown): void {
  renderFailedAt = performance.now();
  logVisual("render-failed", {
    breed: renderSettings.breed,
    artworkVersion: CHARACTER_ARTWORK_VERSION,
    issue: error instanceof Error ? error.message : String(error),
  }, "error");
}

const loop = new FrameLoop({
  render: renderFrame,
  isActive: () => engine.pose.active,
  shouldRun: () => !disposed && !document.hidden,
  onError: reportRenderFailure,
});

function applyMotionSettings(): void {
  renderSettings = settingsForMotion();
  engine.setSettings(renderSettings);
  loop.wake();
}

const stopSync = onRemoteSettings((next) => {
  settings = next;
  desktopControls?.setEnabled(!next.clickThrough);
  transport.pushSettings(next);
  applyMotionSettings();
});

systemMotion.addEventListener("change", applyMotionSettings);

window.addEventListener("resize", () => {
  renderer.resize();
  desktopHitRegions?.invalidate();
  loop.wake();
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) loop.wake();
});

if (!desktopControls) {
  stage.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    transport.openSettings();
  });
}

window.addEventListener("beforeunload", () => {
  disposed = true;
  loop.stop();
  systemMotion.removeEventListener("change", applyMotionSettings);
  desktopControls?.dispose();
  desktopHitRegions?.dispose();
  transport.dispose();
  stopSync();
});

// 调试入口：控制台里可以直接改设置、看姿态
(window as unknown as Record<string, unknown>).__deskPet = {
  engine,
  renderer,
  getSettings: (): Settings => settings,
};

// 先同步画一帧：窗口出现时画面就已经在了，不用等第一次 rAF
try {
  renderFrame(performance.now());
} catch (error) {
  reportRenderFailure(error);
  throw error;
}
loop.start();
