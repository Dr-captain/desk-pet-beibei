import type { SpringBody } from "../core/spring";
import { CAT, MOUSE_CENTER } from "../scene/layout";

export interface Pt {
  x: number;
  y: number;
}

export interface Pulse {
  /** 单调递增的处理序号，用来去重 */
  id: number;
  code: string;
  atMs: number;
}

export type WheelCode = "WheelUp" | "WheelDown";

export function isWheelCode(code: string): code is WheelCode {
  return code === "WheelUp" || code === "WheelDown";
}

/** 一帧的输入快照。坐标已经换算到舞台逻辑坐标系。 */
export interface InputFrame {
  cursor: Pt;
  keys: string[];
  buttons: string[];
  pulses: Pulse[];
  typingActive: boolean;
  paused: boolean;
  privacy: boolean;
  systemPrivacy: boolean;
  capsLock: boolean;
}

export interface Bubble {
  id: number;
  code: string;
  atMs: number;
  x: number;
  y: number;
}

export type MouseToast = Pick<Bubble, "id" | "code" | "atMs">;

export type Paw = SpringBody;

/** Use the drawn eyelid when the eye is 8% open or less. */
export const CLOSED_LID_THRESHOLD = 0.92;
export const KEY_FLASH_MS = 120;

export interface Pose {
  /** 从启动累计的动画时间（秒），呼吸/眨眼都挂在上面 */
  time: number;
  /** 猫爪跟着走的那只"手"的位置 */
  mouse: Pt;
  /** 0..1，爪子在鼠标上的程度 */
  mouseReach: number;
  /** 0..1，上身压向键盘的程度 */
  keyboardReady: number;
  /** 0..1，被摸的累积值 */
  petting: number;
  sleeping: boolean;
  /** 是否有任何东西在动，决定要不要继续请求下一帧 */
  active: boolean;
  breath: number;
  tail: number;
  tailTip: number;
  earLeft: number;
  earRight: number;
  trunk: Pt;
  headLean: Pt;
  gaze: Pt;
  turn: number;
  headYaw: number;
  headPitch: number;
  /** 0 睁眼 → 1 闭眼 */
  closed: number;
  left: Paw;
  right: Paw;
  pressed: Set<string>;
  buttons: Set<string>;
  /** code → 最近一次按下时间，用于键帽亮起 */
  flashes: Map<string, number>;
  bubbles: Bubble[];
  /** 一个鼠标提示位，点击或反向滚动时替换上一条。 */
  mouseToast?: MouseToast;
  /** 滚轮反馈强度，正数向上，负数向下。 */
  wheel: number;
  privacy: boolean;
  paused: boolean;
  anonymousTyping: boolean;
  capsAlpha: number;
}

export function createPose(rest: { restLeft: Pt; restRight: Pt } = CAT): Pose {
  return {
    time: 0,
    mouse: { ...MOUSE_CENTER },
    mouseReach: 0,
    keyboardReady: 0,
    petting: 0,
    sleeping: false,
    active: false,
    breath: 0,
    tail: 0,
    tailTip: 0,
    earLeft: 0,
    earRight: 0,
    trunk: { x: 0, y: 0 },
    headLean: { x: 0, y: 0 },
    gaze: { x: 0, y: 0 },
    turn: 0,
    headYaw: 0,
    headPitch: 0,
    closed: 0,
    left: { ...rest.restLeft, vx: 0, vy: 0 },
    right: { ...rest.restRight, vx: 0, vy: 0 },
    pressed: new Set(),
    buttons: new Set(),
    flashes: new Map(),
    bubbles: [],
    wheel: 0,
    privacy: false,
    paused: false,
    anonymousTyping: false,
    capsAlpha: 0,
  };
}

/** 气泡停留时长：滚轮刷得多，给短一点，避免堆叠。 */
export function bubbleLifetime(code: string): number {
  return isWheelCode(code) ? 950 : 1150;
}
