import type { Pt } from "../scene/layout";

/**
 * 头部的微型三维坐标系。
 *
 * 猫的脸不是贴图，所有五官都放在"头部局部坐标"里，用 yaw / pitch 旋转后
 * 再做一次轻微透视除法投影到 2D。这样转头时耳朵会往后退、远侧眼睛会变窄，
 * 是纯二维绘制拿不到的立体感，代价只有几次三角函数。
 */
export interface HeadFrame {
  project(x: number, y: number, z?: number): Pt;
}

export type Point = [number, number];
export type Curve = [...Point, ...Point, ...Point];
export type Project = HeadFrame["project"];

/** 头部几何与五官一起投影，转头时保持对齐。 */
export function projectedPath(project: Project, start: Point, segments: Curve[], depth = 0): Path2D {
  const path = new Path2D();
  const origin = project(...start, depth);
  path.moveTo(origin.x, origin.y);
  for (const [ax, ay, bx, by, cx, cy] of segments) {
    const a = project(ax, ay, depth);
    const b = project(bx, by, depth);
    const c = project(cx, cy, depth);
    path.bezierCurveTo(a.x, a.y, b.x, b.y, c.x, c.y);
  }
  path.closePath();
  return path;
}

const PERSPECTIVE = 420;
/** Domi 正面看人时略微歪头，绘制和抚摸判定共用这个角度。 */
export const DOMI_HEAD_TILT = -0.06;

export function headFrame(yaw: number, pitch: number, roll = 0): HeadFrame {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);

  return {
    project(x: number, y: number, z = 0): Pt {
      // 先绕竖轴（yaw），再绕横轴（pitch）
      const x1 = x * cy + z * sy;
      const z1 = -x * sy + z * cy;
      const y1 = y * cp - z1 * sp;
      const z2 = y * sp + z1 * cp;

      // 越靠近观众越大
      const scale = 1 / (1 + z2 / PERSPECTIVE);
      return { x: (x1 * cr - y1 * sr) * scale, y: (x1 * sr + y1 * cr) * scale };
    },
  };
}
