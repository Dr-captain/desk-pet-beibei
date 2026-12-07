/**
 * 舞台布局与投影。
 *
 * 舞台是一块固定尺寸的逻辑画布（不随窗口拉伸），所有几何都按这块坐标写死，
 * 缩放通过 ctx.scale 完成——这样矢量在任何 DPI 下都清晰，且不需要重排布局。
 */

export interface Pt {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 逻辑画布尺寸。 */
export const STAGE = { width: 476, height: 448 } as const;

/** 缩放的支点：猫坐下来的地方。 */
export const SIT: Pt = { x: 238, y: 412 };

/** 默认缩放，让整块舞台在桌面上占据不大的面积。 */
export const BASE_SCALE = 0.76;

/** 键盘在"地平面"坐标系里的范围（后续所有键位都相对它计算）。 */
export const KEYBOARD: Rect = { x: 106, y: 328, width: 264, height: 82 };

/** 一行按 15 个标准键宽排布。 */
export const KEY_UNITS = 15;

/** 键帽抬起的像素高度与边缘倒角宽度。抬升必须小于行高，否则键帽会叠到上一行。 */
export const KEY_LIFT = 4.8;
export const KEY_BEVEL = 1.4;

/** 键盘外壳顶面相对地平面的抬升。 */
export const BOARD_SURFACE_LIFT = 6;

/** 键盘内边距。 */
export const BOARD_PADDING = 6;

/** 鼠标摆件放在键盘左侧，给移动时的偏移留出空间。 */
export const MOUSE_DEVICE: Rect = { x: 57, y: 348, width: 38, height: 48 };

/** 摆件中心，爪子和鼠标都对齐到这里。 */
export const MOUSE_CENTER: Pt = {
  x: MOUSE_DEVICE.x + MOUSE_DEVICE.width / 2,
  y: MOUSE_DEVICE.y + MOUSE_DEVICE.height / 2,
};

/** 按键目标缺省时的舞台参考点。 */
export const KEYBOARD_FOCUS_ORIGIN: Pt = { x: 226, y: 334 };

/** 猫的骨架锚点，身体各部件都以这些基准点为基础做偏移。 */
export const CAT = {
  centerX: 226,
  headX: 218,
  headY: 176,
  shoulderY: 226,
  hipY: 322,
  bodyHalfWidth: 62,
  restLeft: { x: 197, y: 332 },
  restRight: { x: 270, y: 334 },
  pawReadyLift: 34,
  /** 前爪挂在肩上的挂点 */
  mountLeft: { x: 190, y: 234 },
  mountRight: { x: 268, y: 231 },
} as const;

/** 插画里 Domi 坐得更低，两只前爪靠近胸口中线。 */
export const DOMI = {
  ...CAT,
  centerX: 225,
  headX: 225,
  headY: 190,
  sleepMarkOffsetX: 110,
  mountLeft: { x: 181.436, y: 259.25 },
  mountRight: { x: 265.584, y: 259.25 },
  restLeft: { x: 204.21, y: 326.221 },
  restRight: { x: 242.424, y: 326.221 },
} as const;

/** 幼年企鹅站得更紧凑，鳍在休息时朝身体两侧收拢。 */
export const PENGUIN = {
  centerX: CAT.centerX,
  headX: 223,
  headY: 173,
  shoulderY: 229,
  feetY: 327,
  restLeft: { x: 151, y: 271 },
  restRight: { x: 302, y: 271 },
  pawReadyLift: 14,
  mountLeft: { x: 178, y: 230 },
  mountRight: { x: 274, y: 230 },
} as const;

/** 汉堡坐得高，前腿从收窄的肩线向下伸到键盘。 */
export const DOG = {
  centerX: 228,
  headX: 219,
  headY: 168,
  shoulderY: 222,
  hipY: 325,
  mountLeft: { x: 194, y: 230 },
  mountRight: { x: 262, y: 232 },
  restLeft: { x: 192, y: 333 },
  restRight: { x: 265, y: 333 },
  pawReadyLift: 28,
} as const;

const BOARD_FOCAL = 520;
const BOARD_TOP_Y = 336;
const BOARD_SLOPE = 0.9;
const BOARD_BASE_Y = KEYBOARD.y + KEYBOARD.height;
const BOARD_CX = KEYBOARD.x + KEYBOARD.width / 2;

/**
 * 一点透视：越靠下（离观众越近）缩放越大。
 *
 * 只是给键盘一个"斜俯视"的错觉，不做真正的三维管线——所以在两位数量级的
 * 路径数下几乎没有额外开销。
 */
export function projectBoard(x: number, y: number, lift = 0): Pt {
  const s = BOARD_FOCAL / (BOARD_FOCAL + BOARD_BASE_Y - y);
  return {
    x: BOARD_CX + (x - BOARD_CX) * s,
    y: BOARD_TOP_Y + (y - KEYBOARD.y) * BOARD_SLOPE * s - lift * s,
  };
}

/** 屏幕坐标 → 地平面坐标，用于把光标位置映射回键盘上。 */
export function unprojectBoard(p: Pt): Pt {
  const y = KEYBOARD.y + (p.y - BOARD_TOP_Y) / BOARD_SLOPE;
  const s = BOARD_FOCAL / (BOARD_FOCAL + BOARD_BASE_Y - y);
  return { x: BOARD_CX + (p.x - BOARD_CX) / s, y };
}

/** 舞台坐标 → 实际绘制坐标（以坐点为支点缩放）。 */
export function scaleAbout(p: Pt, scale: number): Pt {
  return {
    x: SIT.x + (p.x - SIT.x) * scale,
    y: SIT.y + (p.y - SIT.y) * scale,
  };
}

/** 实际绘制坐标 → 舞台坐标，指针命中判定要先过这一步。 */
export function unscaleAbout(p: Pt, scale: number): Pt {
  return {
    x: SIT.x + (p.x - SIT.x) / scale,
    y: SIT.y + (p.y - SIT.y) / scale,
  };
}
