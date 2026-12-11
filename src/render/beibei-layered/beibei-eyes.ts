import { clamp, smoothstep } from "../../core/mathx";
import type { Pose } from "../../pet/types";
import { triangle, type Pt } from "./beibei-warp";

/**
 * 一只眼睛在贴图里的位置：
 * (x, y, w, h) 是跟着视线变形的区域，(cx, cy) 是瞳孔中心；
 * gain 是视线幅度——被透视压窄的远侧眼，眼珠能移动的量也小。
 */
export interface EyeSpec {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  gain?: number;
}

/** 每只眼睛的变形网格每边 8 格。 */
const GRID = 8;
/** 离瞳孔中心这么远就不动了，眼眶保持原位。变形区域要比它大，否则区域的边上会跳一下。 */
const RADIUS = 78;
/**
 * 视线看满时瞳孔移动的像素数。插画的眼珠比程序化的圆眼大一圈，
 * 照程序化的量程（±28px）动起来只有两个屏幕像素、几乎看不出来；放大到能在虹膜里明显移动。
 */
const MAX_X = 40;
const MAX_Y = 26;
const GAZE_MAX_X = 7;
/** 向下看的满量程取小一点：打字时视线最多就是 5，除以 6 只剩八成，瞳孔下不去。 */
const GAZE_MAX_Y = 5;

/** 视线换算成瞳孔在图里要移动的像素。 */
export function gazeOffset(pose: Pose): Pt {
  return {
    x: clamp(pose.gaze.x / GAZE_MAX_X, -1, 1) * MAX_X,
    y: clamp(pose.gaze.y / GAZE_MAX_Y, -1, 1) * MAX_Y,
  };
}

/**
 * 把眼睛按视线偏移做连续变形：瞳孔附近跟着动，越往外动得越少，到眼眶归零。
 * 眼珠因此是无级转动的，也不会像叠图那样出现两个半透明瞳孔。
 */
export function drawGaze(
  ctx: CanvasRenderingContext2D, art: CanvasImageSource, pose: Pose, size: number,
  eyes: readonly EyeSpec[],
): void {
  const base = gazeOffset(pose);
  for (const eye of eyes) {
    const gain = eye.gain ?? 1;
    const ox = base.x * gain, oy = base.y * gain;
    if (Math.abs(ox) < 0.05 && Math.abs(oy) < 0.05) continue;
    const point = (i: number, j: number): Pt => {
      const x = eye.x + (eye.w * i) / GRID;
      const y = eye.y + (eye.h * j) / GRID;
      const falloff = 1 - smoothstep(Math.hypot(x - eye.cx, y - eye.cy) / RADIUS);
      return { x: x + ox * falloff, y: y + oy * falloff };
    };
    for (let j = 0; j < GRID; j++) {
      const y = eye.y + (eye.h * j) / GRID, h = eye.h / GRID;
      for (let i = 0; i < GRID; i++) {
        const x = eye.x + (eye.w * i) / GRID, w = eye.w / GRID;
        const o = point(i, j), right = point(i + 1, j);
        const bottom = point(i, j + 1), br = point(i + 1, j + 1);
        triangle(ctx, art, size, size, x, y, w, h, o, right, bottom);
        triangle(ctx, art, size, size, x + w, y + h, -w, -h, br, bottom, right);
      }
    }
  }
}
