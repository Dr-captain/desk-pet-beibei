import type { BreedId, KeyboardLayout, Settings } from "../settings/types";
import { BREED_LABELS, LAYOUT_LABELS } from "../settings/types";

export interface SettingsPanel {
  /** 外部改动（比如另一个窗口改了）时刷新控件，不触发回调。 */
  update(settings: Settings): void;
  setSaveError(failed: boolean): void;
}

type Applier = (settings: Settings) => void;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function heading(text: string): HTMLHeadingElement {
  const node = el("h2");
  node.textContent = text;
  return node;
}

export function mountSettingsPanel(
  root: HTMLElement,
  initial: Settings,
  onChange: (settings: Settings) => void,
  showMenuBarControl = false,
): SettingsPanel {
  let current = initial;
  const appliers: Applier[] = [];

  const commit = (patch: Partial<Settings>): void => {
    current = { ...current, ...patch };
    for (const apply of appliers) apply(current);
    onChange(current);
  };

  root.innerHTML = "";

  const header = el("header", "panel-header");
  const title = el("h1");
  title.textContent = "Desk Pet";
  const subtitle = el("p");
  const saveStatus = el("p");
  saveStatus.className = "settings-save-status";
  saveStatus.setAttribute("role", "status");
  appliers.push((settings) => {
    subtitle.textContent = showMenuBarControl && settings.clickThrough
      ? "从菜单栏的桌宠图标打开设置"
      : "右键桌宠可以打开设置";
  });
  header.append(title, subtitle, saveStatus);

  // ------------------------------------------------------------ 外观

  const appearance = el("section", "panel-section");
  appearance.append(heading("外观"));

  const breedRow = el("label", "field");
  const breedLabel = el("span", "field-label");
  breedLabel.textContent = "角色";
  const breedSelect = el("select");
  for (const id of Object.keys(BREED_LABELS) as BreedId[]) {
    const option = el("option");
    option.value = id;
    option.textContent = BREED_LABELS[id];
    breedSelect.append(option);
  }
  breedSelect.addEventListener("change", () => {
    commit({ breed: breedSelect.value as BreedId });
  });
  breedRow.append(breedLabel, breedSelect);

  const layoutRow = el("label", "field");
  const layoutLabel = el("span", "field-label");
  layoutLabel.textContent = "键盘布局";
  const layoutSelect = el("select");
  for (const id of Object.keys(LAYOUT_LABELS) as KeyboardLayout[]) {
    const option = el("option");
    option.value = id;
    option.textContent = LAYOUT_LABELS[id];
    layoutSelect.append(option);
  }
  layoutSelect.addEventListener("change", () => {
    commit({ layout: layoutSelect.value as KeyboardLayout });
  });
  layoutRow.append(layoutLabel, layoutSelect);

  const scaleRow = el("label", "field");
  const scaleLabel = el("span", "field-label");
  scaleLabel.textContent = "整体大小";
  const scaleValue = el("span", "field-value");
  const scaleInput = el("input");
  scaleInput.type = "range";
  scaleInput.min = "0.6";
  scaleInput.max = "1.4";
  scaleInput.step = "0.02";
  scaleInput.addEventListener("input", () => {
    commit({ scale: Number(scaleInput.value) });
  });
  scaleRow.append(scaleLabel, scaleValue, scaleInput);

  const appearanceHint = el("p", "hint");
  appearanceHint.textContent = "画面全部是矢量绘制，放大不会变糊。";

  appearance.append(breedRow, layoutRow, scaleRow, appearanceHint);

  // ------------------------------------------------------------ 动效

  const motion = el("section", "panel-section");
  motion.append(heading("动效"));

  const makeToggle = (
    labelText: string,
    hintText: string | ((settings: Settings) => string),
    read: (settings: Settings) => boolean,
    patch: (value: boolean) => Partial<Settings>,
    disabled?: (settings: Settings) => boolean,
  ): HTMLElement => {
    const row = el("label", "toggle");
    const input = el("input");
    input.type = "checkbox";
    input.addEventListener("change", () => {
      if (input.disabled) return;
      commit(patch(input.checked));
    });

    const track = el("span", "toggle-track");
    const text = el("span", "toggle-text");
    const name = el("span", "toggle-name");
    name.textContent = labelText;
    const hint = el("span", "toggle-hint");
    text.append(name, hint);

    row.append(input, track, text);
    appliers.push((settings) => {
      input.checked = read(settings);
      input.disabled = disabled?.(settings) ?? false;
      hint.textContent = typeof hintText === "string" ? hintText : hintText(settings);
    });
    return row;
  };

  motion.append(
    makeToggle(
      "键帽印字",
      "在键盘上显示每个键的名字",
      (s) => s.showKeyLabels,
      (v) => ({ showKeyLabels: v }),
    ),
    makeToggle(
      "按键气泡",
      "按下时在键位上方浮出键名",
      (s) => s.showKeyBubbles,
      (v) => ({ showKeyBubbles: v }),
    ),
    makeToggle(
      "隐私模式",
      "共享屏幕时隐藏具体键位，只显示轻拍动作",
      (s) => s.privacyMode,
      (v) => ({ privacyMode: v }),
    ),
    makeToggle(
      "暂停跟随",
      "停止响应键鼠，只保留呼吸",
      (s) => s.paused,
      (v) => ({ paused: v }),
    ),
    makeToggle(
      "减少动效",
      "过渡改为瞬时到位，关闭待机小动作",
      (s) => s.reducedMotion,
      (v) => ({ reducedMotion: v }),
    ),
  );

  const clickThrough = makeToggle(
    "点击穿透",
    (s) => showMenuBarControl && !s.showMenuBarIcon
      ? "开启菜单栏图标后可用"
      : "让鼠标事件通过桌宠窗口",
    (s) => s.clickThrough,
    (v) => ({ clickThrough: v }),
    (s) => showMenuBarControl && !s.showMenuBarIcon,
  );
  root.append(header, appearance);
  if (showMenuBarControl) {
    const desktop = el("section", "panel-section");
    desktop.append(
      heading("桌面"),
      makeToggle(
        "显示菜单栏图标",
        (s) => s.clickThrough
          ? "关闭图标也会关闭点击穿透"
          : "隐藏图标后，可右键桌宠打开设置",
        (s) => s.showMenuBarIcon,
        (v) => v ? { showMenuBarIcon: true } : { showMenuBarIcon: false, clickThrough: false },
      ),
      clickThrough,
    );
    root.append(desktop);
  } else {
    motion.append(clickThrough);
  }
  root.append(motion);

  const applyAll = (settings: Settings): void => {
    for (const apply of appliers) apply(settings);
    breedSelect.value = settings.breed;
    layoutSelect.value = settings.layout;
    scaleInput.value = settings.scale.toFixed(2);
    scaleValue.textContent = `${Math.round(settings.scale * 100)}%`;
  };

  applyAll(initial);

  return {
    update(settings: Settings): void {
      current = settings;
      applyAll(current);
    },
    setSaveError(failed: boolean): void {
      saveStatus.textContent = failed ? "设置未能保存，请再试一次。" : "";
    },
  };
}
