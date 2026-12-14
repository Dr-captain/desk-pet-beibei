/// <reference types="vite/client" />

import { logInteraction } from "../render/diagnostics";
import type { BreedId, KeyboardLayout, Settings } from "../settings/types";
import { BREED_LABELS, LAYOUT_LABELS, SCALE_MAX, SCALE_MIN } from "../settings/types";
import customPetPrompt from "./custom-pet-prompt.txt?raw";
import charcoal from "./portraits/charcoal.webp";
import cream from "./portraits/cream.webp";
import ginger from "./portraits/ginger.webp";
import hambao from "./portraits/hambao.webp";
import mine from "./portraits/mine.webp";
import penguin from "./portraits/penguin.webp";
import silver from "./portraits/silver.webp";

const PORTRAITS: Record<BreedId, string> = { charcoal, cream, ginger, silver, penguin, hambao, mine };

export interface SettingsPanel {
  /** 外部改动（比如另一个窗口改了）时刷新控件，不触发回调。 */
  update(settings: Settings): void;
  setSaveError(failed: boolean): void;
  setInputMonitoringStatus(status: InputMonitoringStatus): void;
  setTodayKeyCount(count: number | null): void;
}

type Applier = (settings: Settings) => void;
export type StatusIcon = "menu-bar" | "notification-area";
export type InputMonitoringStatus = "checking" | "granted" | "not-granted" | "unavailable";

const INPUT_MONITORING_HINTS: Record<InputMonitoringStatus, string> = {
  checking: "正在检查权限…",
  granted: "已授权",
  "not-granted": "未授权。若系统中已开启，请移除旧条目并重新添加当前应用。",
  unavailable: "无法检查权限。请在系统设置中确认。",
};

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function section(id: string, title: string, ...rows: HTMLElement[]): HTMLElement {
  const group = el("section", "panel-section");
  const heading = el("h2");
  heading.id = id;
  heading.textContent = title;
  group.setAttribute("aria-labelledby", id);
  const card = el("div", "settings-card");
  card.append(...rows);
  group.append(heading, card);
  return group;
}

export function mountSettingsPanel(
  root: HTMLElement,
  initial: Settings,
  onChange: (settings: Settings) => void,
  statusIcon: StatusIcon | undefined,
  version: string,
  openInputMonitoring?: () => Promise<void>,
): SettingsPanel {
  let current = initial;
  const appliers: Applier[] = [];
  const statusIconLocation = statusIcon === "notification-area" ? "通知区域" : "菜单栏";

  const apply = (settings: Settings): void => {
    current = settings;
    for (const update of appliers) update(current);
  };

  const commit = (patch: Partial<Settings>): void => {
    const previous = current;
    apply({ ...current, ...patch });
    if (current.breed !== previous.breed) {
      logInteraction("settings-character-selected", { source: "gallery", previousBreed: previous.breed, breed: current.breed });
    }
    if (current.keyboardSoundEnabled !== previous.keyboardSoundEnabled) {
      logInteraction("keyboard-sound-toggled", {
        source: "settings-toggle", enabled: current.keyboardSoundEnabled, volume: current.volume,
      });
    }
    onChange(current);
  };

  const makeToggle = (
    id: string,
    labelText: string,
    hintText: string | ((settings: Settings) => string),
    read: (settings: Settings) => boolean,
    patch: (value: boolean) => Partial<Settings>,
    disabled?: (settings: Settings) => boolean,
  ): HTMLElement => {
    const row = el("label", "toggle settings-row");
    const text = el("span", "toggle-text");
    const name = el("span", "toggle-name");
    name.id = `${id}-label`;
    name.textContent = labelText;
    const hint = el("span", "toggle-hint");
    hint.id = `${id}-hint`;
    text.append(name, hint);

    const input = el("input");
    input.type = "checkbox";
    input.setAttribute("role", "switch");
    input.setAttribute("aria-labelledby", name.id);
    input.setAttribute("aria-describedby", hint.id);
    input.addEventListener("change", () => {
      if (!input.disabled) commit(patch(input.checked));
    });
    const track = el("span", "toggle-track");
    track.setAttribute("aria-hidden", "true");
    row.append(text, input, track);

    appliers.push((settings) => {
      input.checked = read(settings);
      input.disabled = disabled?.(settings) ?? false;
      row.classList.toggle("is-disabled", input.disabled);
      hint.textContent = typeof hintText === "string" ? hintText : hintText(settings);
    });
    return row;
  };

  const makePercentageSlider = (
    id: string,
    labelText: string,
    key: "scale" | "volume",
    min: number,
    max: number,
    saveOn: "input" | "change",
  ): HTMLElement => {
    const row = el("div", "settings-row size-row");
    const label = el("label");
    label.htmlFor = id;
    label.textContent = labelText;
    const value = el("output", "size-value");
    value.setAttribute("for", id);
    value.setAttribute("aria-hidden", "true");
    const input = el("input", "size-slider");
    input.id = id;
    input.type = "range";
    input.min = String(min);
    input.max = String(max);
    input.step = "0.01";

    const showValue = (): void => {
      const amount = input.valueAsNumber;
      const percentage = amount === 0 ? "静音" : `${Math.round(amount * 100)}%`;
      input.setAttribute("aria-valuetext", percentage);
      value.textContent = percentage;
    };

    input.addEventListener("input", showValue);
    input.addEventListener(saveOn, () => commit({ [key]: input.valueAsNumber }));
    appliers.push((settings) => {
      input.value = String(settings[key]);
      showValue();
    });
    row.append(label, input, value);
    return row;
  };

  const header = el("header", "panel-header");
  const title = el("h1");
  title.textContent = "桌宠设置";
  const subtitle = el("p");
  header.append(title, subtitle);
  appliers.push((settings) => {
    subtitle.textContent = statusIcon && settings.clickThrough
      ? `点击${statusIconLocation}里的桌宠图标可重新打开设置。`
      : "右键桌宠可重新打开设置。";
  });

  const gallery = el("div", "pet-gallery");
  gallery.setAttribute("role", "radiogroup");
  gallery.setAttribute("aria-labelledby", "settings-character");
  for (const breed of Object.keys(BREED_LABELS) as BreedId[]) {
    const option = el("label", "pet-option");
    option.dataset.breed = breed;
    const radio = el("input");
    radio.type = "radio";
    radio.name = "breed";
    radio.value = breed;
    radio.addEventListener("change", () => {
      if (radio.checked) commit({ breed });
    });

    const tile = el("span", "pet-tile");
    const portrait = el("span", "pet-portrait");
    const image = el("img");
    image.alt = "";
    image.width = 56;
    image.height = 56;
    image.draggable = false;
    image.addEventListener("error", () => {
      image.hidden = true;
      logInteraction("settings-portrait-unavailable", { breed }, "warn");
    }, { once: true });
    image.src = PORTRAITS[breed];
    portrait.append(image);
    const name = el("span", "pet-name");
    name.textContent = BREED_LABELS[breed];

    tile.append(portrait, name);
    option.append(radio, tile);
    gallery.append(option);
    appliers.push((settings) => { radio.checked = settings.breed === breed; });
  }

  const scaleRow = makePercentageSlider("pet-size", "桌宠大小", "scale", SCALE_MIN, SCALE_MAX, "input");

  const desktopRows: HTMLElement[] = [];
  if (statusIcon) {
    desktopRows.push(makeToggle(
      "menu-bar-icon",
      `显示${statusIconLocation}图标`,
      (s) => s.clickThrough ? "关闭图标也会关闭点击穿透" : "隐藏后仍可右键桌宠",
      (s) => s.showMenuBarIcon,
      (v) => v ? { showMenuBarIcon: true } : { showMenuBarIcon: false, clickThrough: false },
    ));
  }
  desktopRows.push(makeToggle(
    "click-through",
    "全窗点击穿透",
    (s) => statusIcon && !s.showMenuBarIcon ? `开启${statusIconLocation}图标后可用` : "让点击也能穿过角色、键盘和鼠标图案",
    (s) => s.clickThrough,
    (v) => ({ clickThrough: v }),
    (s) => statusIcon !== undefined && !s.showMenuBarIcon,
  ));
  desktopRows.push(makeToggle(
    "keep-on-top",
    "始终置顶",
    "被全屏窗口或其他置顶窗口盖住时自动回到最上层（也会盖住全屏视频和游戏）；关闭后桌宠可能被其他窗口遮住",
    (s) => s.keepOnTop,
    (v) => ({ keepOnTop: v }),
  ));

  const layoutRow = el("label", "settings-row layout-row");
  const layoutLabel = el("span");
  layoutLabel.textContent = "键盘布局";
  const layoutSelect = el("select");
  for (const layout of Object.keys(LAYOUT_LABELS) as KeyboardLayout[]) {
    const option = el("option");
    option.value = layout;
    option.textContent = LAYOUT_LABELS[layout];
    layoutSelect.append(option);
  }
  layoutSelect.addEventListener("change", () => {
    commit({ layout: layoutSelect.value as KeyboardLayout });
  });
  layoutRow.append(layoutLabel, layoutSelect);
  appliers.push((settings) => { layoutSelect.value = settings.layout; });

  const countRow = el("div", "settings-row");
  const countLabel = el("span");
  countLabel.textContent = "今日敲键次数";
  const countValue = el("span", "size-value");
  countValue.textContent = "—";
  countRow.append(countLabel, countValue);
  const countFormat = new Intl.NumberFormat("zh-CN");

  const keyboard = section(
    "settings-keyboard", "键鼠", layoutRow,
    makeToggle("key-labels", "键帽印字", "在桌宠的键盘上显示键名", (s) => s.showKeyLabels, (v) => ({ showKeyLabels: v })),
    makeToggle("key-bubbles", "输入提示", "显示键名、鼠标按键和滚动方向", (s) => s.showKeyBubbles, (v) => ({ showKeyBubbles: v })),
    ...(statusIcon ? [
      countRow,
      makeToggle(
        "keyboard-sound",
        "机械键盘音效",
        "按下键盘时播放敲击声",
        (s) => s.keyboardSoundEnabled,
        (v) => ({ keyboardSoundEnabled: v }),
      ),
      makePercentageSlider("keyboard-sound-volume", "敲键音量", "volume", 0, 1, "change"),
    ] : []),
  );
  const monitoringStatus = el("span", "toggle-hint");
  monitoringStatus.setAttribute("role", "status");
  monitoringStatus.textContent = INPUT_MONITORING_HINTS.checking;
  const behavior = section(
    "settings-behavior", "动效与隐私",
    ...(openInputMonitoring ? [inputMonitoringRow(monitoringStatus, openInputMonitoring)] : []),
    makeToggle("pause", "暂停跟随", "停止跟随键鼠，只保留呼吸", (s) => s.paused, (v) => ({ paused: v })),
    makeToggle("reduce-motion", "减少动效", "缩短动作过渡，关闭待机小动作", (s) => s.reducedMotion, (v) => ({ reducedMotion: v })),
    makeToggle("privacy", "隐私模式", "共享屏幕时只显示敲键动作", (s) => s.privacyMode, (v) => ({ privacyMode: v })),
  );

  const buildVersion = el("footer", "settings-version");
  buildVersion.textContent = `Desk Pet ${version}`;
  const saveStatus = el("p", "settings-save-status");
  saveStatus.setAttribute("role", "status");
  root.innerHTML = "";
  root.append(
    header,
    section("settings-character", "角色", gallery, scaleRow, customPetPromptRow()),
    section("settings-desktop", "桌面", ...desktopRows),
    keyboard,
    behavior,
    buildVersion,
    saveStatus,
  );
  apply(initial);

  return {
    update: apply,
    setSaveError(failed: boolean): void {
      saveStatus.textContent = failed ? "设置未能保存，请再试一次。" : "";
    },
    setInputMonitoringStatus(status: InputMonitoringStatus): void {
      const hint = INPUT_MONITORING_HINTS[status];
      if (monitoringStatus.textContent !== hint) monitoringStatus.textContent = hint;
    },
    setTodayKeyCount(count: number | null): void {
      const value = count === null ? "—" : countFormat.format(count);
      if (countValue.textContent !== value) countValue.textContent = value;
    },
  };
}

function customPetPromptRow(): HTMLDetailsElement {
  const source = "character-settings";
  const details = el("details", "settings-custom-pet");
  const summary = el("summary", "settings-row custom-pet-summary");
  summary.textContent = "自定义";
  details.addEventListener("toggle", () => {
    logInteraction("settings-custom-pet-toggled", {
      source, result: details.open ? "opened" : "closed",
    });
  });

  const content = el("div", "custom-pet-content");
  const actions = el("div", "custom-pet-actions");
  const copy = el("button", "settings-action");
  copy.type = "button";
  copy.textContent = "复制提示词";
  const status = el("span", "toggle-hint");
  status.setAttribute("role", "status");
  const prompt = el("textarea", "custom-pet-prompt");
  prompt.setAttribute("aria-label", "自定义角色提示词");
  prompt.readOnly = true;
  prompt.spellcheck = false;
  prompt.value = customPetPrompt.trimEnd();
  actions.append(copy, status);
  content.append(actions, prompt);
  details.append(summary, content);

  let nextRequestId = 0;
  let copying = false;
  copy.addEventListener("click", async () => {
    if (copying) {
      logInteraction("settings-custom-pet-copy-skipped", { source, requestId: nextRequestId, reason: "in-progress" });
      return;
    }
    copying = true;
    copy.setAttribute("aria-disabled", "true");
    status.textContent = "";
    const requestId = ++nextRequestId;
    const started = performance.now();
    logInteraction("settings-custom-pet-copy-started", { source, requestId });
    let method = "clipboard";
    let result = "cancelled";

    try {
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(prompt.value);
          result = "copied";
          status.textContent = "已复制";
          return;
        } catch {
          logInteraction("settings-custom-pet-copy-fallback", { source, requestId, reason: "clipboard-rejected" });
        }
      } else {
        logInteraction("settings-custom-pet-copy-fallback", { source, requestId, reason: "clipboard-unavailable" });
      }

      if (!details.open) return;
      method = "selection";
      prompt.focus({ preventScroll: true });
      prompt.select();
      try {
        if (document.execCommand?.("copy")) {
          result = "copied";
          status.textContent = "已复制";
          prompt.setSelectionRange(0, 0);
          copy.focus({ preventScroll: true });
          return;
        }
      } catch {
        // 保留选区，交给用户的系统复制快捷键。
      }
      result = "manual-copy";
      status.textContent = "已选中提示词，请使用复制快捷键。";
    } finally {
      copying = false;
      copy.removeAttribute("aria-disabled");
      logInteraction("settings-custom-pet-copy-finished", {
        source, requestId, method, result, elapsedMs: Math.round(performance.now() - started),
      });
    }
  });

  return details;
}

function inputMonitoringRow(status: HTMLElement, openSettings: () => Promise<void>): HTMLElement {
  const row = el("div", "settings-row permission-row");
  const text = el("div", "toggle-text");
  const title = el("span", "toggle-name");
  title.textContent = "输入监控";
  const description = el("span", "toggle-hint");
  description.id = "input-monitoring-description";
  description.textContent = "让桌宠响应全局键鼠动作。";
  const failure = el("span", "toggle-hint permission-error");
  failure.setAttribute("role", "status");
  text.append(title, description, status, failure);

  const button = el("button", "settings-action");
  button.type = "button";
  button.textContent = "打开系统设置";
  button.setAttribute("aria-describedby", description.id);
  button.addEventListener("click", async () => {
    if (button.disabled) return;
    button.disabled = true;
    failure.textContent = "";
    try {
      await openSettings();
    } catch {
      failure.textContent = "未能打开。请在系统设置中搜索「输入监控」。";
    } finally {
      button.disabled = false;
    }
  });
  row.append(text, button);
  return row;
}
