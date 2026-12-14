export const BREED_LABELS = {
  charcoal: "炭灰猫",
  cream: "奶油重点色",
  ginger: "橘色虎斑",
  silver: "domi",
  penguin: "小企鹅",
  hambao: "汉堡",
  mine: "beibei",
} as const;

export type BreedId = keyof typeof BREED_LABELS;

export type KeyboardLayout = "ansi" | "de";

export interface Settings {
  breed: BreedId;
  /** 整体缩放，1 表示按设计尺寸显示 */
  scale: number;
  layout: KeyboardLayout;
  /** 在键帽上印字 */
  showKeyLabels: boolean;
  /** 按键时浮出键名气泡 */
  showKeyBubbles: boolean;
  /** 共享屏幕时隐藏具体键位 */
  privacyMode: boolean;
  /** 暂停键鼠跟随，只保留呼吸 */
  paused: boolean;
  /** 尊重系统的减少动效偏好 */
  reducedMotion: boolean;
  /** 暂停时是否让画面停住 */
  handoverAnimation: boolean;
  /** macOS 菜单栏或 Windows 通知区域的桌宠图标 */
  showMenuBarIcon: boolean;
  /** 窗口点击穿透 */
  clickThrough: boolean;
  /** 始终置顶：被全屏窗口或其他置顶窗口盖住时自动回到最上层 */
  keepOnTop: boolean;
  /** 跟随按键播放敲击声 */
  keyboardSoundEnabled: boolean;
  /** 音效音量 0..1 */
  volume: number;
}

export const DEFAULT_SETTINGS: Settings = {
  breed: "charcoal",
  scale: 1,
  layout: "ansi",
  showKeyLabels: false,
  showKeyBubbles: true,
  privacyMode: false,
  paused: false,
  reducedMotion: false,
  handoverAnimation: true,
  showMenuBarIcon: true,
  clickThrough: false,
  keepOnTop: true,
  keyboardSoundEnabled: true,
  volume: 0.6,
};

export const LAYOUT_LABELS: Record<KeyboardLayout, string> = {
  ansi: "标准 ANSI",
  de: "德语 QWERTZ",
};

export const SCALE_MIN = 0.6;
export const SCALE_MAX = 1.6;

/** 把任意来源的设置收敛到合法范围，避免坏值把画面撑爆。 */
export function normalizeSettings(raw: unknown): Settings {
  const base = { ...DEFAULT_SETTINGS };
  if (!raw || typeof raw !== "object") return base;
  const src = raw as Partial<Record<string, unknown>>;

  if (typeof src.breed === "string" && Object.prototype.hasOwnProperty.call(BREED_LABELS, src.breed)) {
    base.breed = src.breed as BreedId;
  }
  if (src.layout === "ansi" || src.layout === "de") base.layout = src.layout;

  if (typeof src.scale === "number" && Number.isFinite(src.scale)) {
    base.scale = Math.min(SCALE_MAX, Math.max(SCALE_MIN, src.scale));
  }
  if (typeof src.volume === "number" && Number.isFinite(src.volume)) {
    base.volume = Math.min(1, Math.max(0, src.volume));
  }

  const flags = [
    "showKeyLabels",
    "showKeyBubbles",
    "privacyMode",
    "paused",
    "reducedMotion",
    "handoverAnimation",
    "showMenuBarIcon",
    "clickThrough",
    "keepOnTop",
    "keyboardSoundEnabled",
  ] as const;

  for (const key of flags) {
    const value = src[key];
    if (typeof value === "boolean") base[key] = value;
  }
  if (!base.showMenuBarIcon) base.clickThrough = false;
  return base;
}
