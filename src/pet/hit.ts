import { clamp, lerp } from "../core/mathx";
import { domiBodyTransform, domiLegCurve } from "../render/domi-body";
import { domiHeadProjector } from "../render/domi-head";
import { headFrame } from "../render/head-frame";
import type { CatBreedId } from "../render/palette";
import { CAT, DOG, PENGUIN } from "../scene/layout";
import type { Pt } from "../scene/layout";
import type { Pose } from "./types";

export interface HitEllipse extends Pt {
  rx: number;
  ry: number;
  slope?: number;
}

/** 前肢在桌面点击区域中的近似尺寸。 */
export interface LimbHitGeometry {
  rootRadius: number;
  tipRadius: number;
  trunkYFactor: number;
  segmentLength: number;
  bend: number;
}

// 顺着弯曲方向把尾巴分成几个斜椭圆，在尾梢内侧保留空隙。
// 坐标相对尾根，slope 表示从椭圆左端到右端的纵向倾斜。
type TailOval = [x: number, y: number, rx: number, ry: number, slope: number];
const SHORT_TAILS: Record<Exclude<CatBreedId, "silver">, TailOval[]> = {
  charcoal: [
    [88, -11, 39, 15, -0.13], [123, -24, 24, 14, -0.65],
    [138, -48, 15, 26, -0.24], [120, -66, 22, 10, -0.4],
    [106, -58, 7, 9, -0.6],
  ],
  cream: [
    [84, -8, 32, 12, -0.09], [114, -17, 27, 11, -0.44],
    [139, -35, 12, 16, -1.25], [149, -61, 8, 23, -0.16],
    [138, -85, 13, 6, 0.97],
  ],
  ginger: [
    [84, -9, 35, 13, -0.08], [115, -20, 27, 12, -0.52],
    [139, -37, 14, 18, -0.76], [142, -54, 12, 18, -0.05],
    [127, -67, 20, 8.5, 0.02],
  ],
  // 带虎斑的短毛猫共用同一条尾巴路径。
  mine: [
    [84, -9, 35, 13, -0.08], [115, -20, 27, 12, -0.52],
    [139, -37, 14, 18, -0.76], [142, -54, 12, 18, -0.05],
    [127, -67, 20, 8.5, 0.02],
  ],
};

/** 近似贴合绘制轮廓的椭圆可供抚摸检测和桌面点击区域复用。 */
function projectedHeadOval(pose: Pose, rig: { headX: number; headY: number }, tilt = 0) {
  const headX = rig.headX + pose.headLean.x + pose.turn * 1.35;
  const headY = rig.headY + pose.headLean.y + pose.breath;
  const { project } = headFrame(pose.headYaw, pose.headPitch, tilt);
  return (cx: number, cy: number, rx: number, ry: number, depth = 0): HitEllipse => {
    const left = project(cx - rx, cy, depth);
    const right = project(cx + rx, cy, depth);
    const top = project(cx, cy - ry, depth);
    const bottom = project(cx, cy + ry, depth);
    return {
      x: headX + (left.x + right.x) * 0.5, y: headY + (left.y + right.y) * 0.5,
      rx: (right.x - left.x) * 0.5, ry: (bottom.y - top.y) * 0.5,
      slope: (right.y - left.y) / (right.x - left.x),
    };
  };
}

export function hambaoHitShapes(pose: Pose): HitEllipse[] {
  const headOval = projectedHeadOval(pose, DOG);
  const bodyX = DOG.centerX + pose.trunk.x;
  const shoulder = DOG.shoulderY + pose.trunk.y * 0.80 + pose.breath;
  const seat = DOG.hipY + 10 + pose.trunk.y * 0.25;
  const tailMid = seat - 9 + pose.tail * 0.52;
  const tailTip = seat - 30 + pose.tailTip * 0.78;
  const tailSlope = (tailTip - tailMid) / 41;
  return [
    headOval(0, -4, 53, 59), headOval(0, 34, 27, 24, 42),
    headOval(-61, -32, 21, 24), headOval(61, -30, 21, 24),
    { x: bodyX - 6, y: shoulder + 15, rx: 49, ry: 51 },
    { x: bodyX + 25, y: seat - 32, rx: 49, ry: 37 },
    // 伸向鼠标时左前腿离开腹部，露出这侧的腹线。
    { x: bodyX - 24, y: seat - 44, rx: 26, ry: 34, slope: 0.26 },
    { x: bodyX + 12, y: (shoulder + seat) / 2 - 3, rx: 62, ry: 54, slope: 0.23 },
    { x: bodyX + 80, y: (seat - 12 + tailMid) / 2, rx: 31, ry: 10 },
    { x: bodyX + 123, y: tailMid + 19 * tailSlope, rx: 23, ry: 6, slope: tailSlope },
  ];
}

export function penguinHitShapes(pose: Pose): HitEllipse[] {
  const headOval = projectedHeadOval(pose, PENGUIN);
  const bodyX = PENGUIN.centerX + pose.trunk.x;
  const shoulder = PENGUIN.shoulderY + pose.trunk.y * 0.8 + pose.breath;
  const feet = PENGUIN.feetY + pose.trunk.y * 0.18;
  return [
    headOval(0, -4, 64, 56), headOval(-17, -63, 17, 12),
    { x: bodyX, y: (shoulder + feet) / 2 - 9, rx: 70, ry: (feet - shoulder) / 2 + 11 },
  ];
}

// 面部、耳尖和胸毛的动作幅度不同，在原画上取各区域的四个边界点，再投影到桌面。
function paintingOval(project: (x: number, y: number) => Pt) {
  return (x: number, y: number, rx: number, ry: number, tilt = 0): HitEllipse => {
    const left = project(x - rx, y - rx * tilt);
    const right = project(x + rx, y + rx * tilt);
    const top = project(x, y - ry);
    const bottom = project(x, y + ry);
    const ux = (right.x - left.x) / 2, uy = (right.y - left.y) / 2;
    const vx = (bottom.x - top.x) / 2, vy = (bottom.y - top.y) / 2;
    const radiusX = Math.hypot(ux, vx);
    return {
      x: (left.x + right.x + top.x + bottom.x) / 4,
      y: (left.y + right.y + top.y + bottom.y) / 4,
      rx: radiusX, ry: Math.abs(ux * vy - uy * vx) / radiusX,
      slope: (ux * uy + vx * vy) / (radiusX * radiusX),
    };
  };
}

function domiHitShapes(pose: Pose): HitEllipse[] {
  const head = paintingOval(domiHeadProjector(pose));
  const [a, b, c, d, tx, ty] = domiBodyTransform(pose);
  const body = paintingOval((x, y) => ({ x: a * x + c * y + tx, y: b * x + d * y + ty }));
  const sway = pose.tail * 0.002 + pose.tailTip * 0.004;
  const tuft = (x: number, y: number, rootX: number, rx: number, angle: number, slope: number) => {
    const dx = x - rootX;
    const dy = y - 1323;
    return body(rootX + dx * Math.cos(angle) - dy * Math.sin(angle),
      1323 + dx * Math.sin(angle) + dy * Math.cos(angle), rx, 176, slope + angle);
  };
  return [
    head(780, 650, 362, 384), head(780, 403, 391, 175),
    head(542, 285, 121, 99, 0.4), head(1044, 310, 128, 106, -0.37),
    head(466, 477, 113, 109, -0.16), head(1100, 425, 82, 140, 0.08),
    head(478, 777, 220, 349, 0.15), head(1099, 745, 212, 328, 0.07),
    head(814, 939, 317, 295, -0.02),
    body(750, 1125, 502, 302), body(756, 1268, 487, 159),
    // 两侧羽状尾毛垂在臀部旁，随尾根轻摆。
    tuft(244, 1227, 390, 147, sway * 0.7, 0.11),
    tuft(1304, 1234, 1135, 136, -sway, -0.19),
  ];
}

export function domiLimbHitShapes(pose: Pose): HitEllipse[] {
  const shapes: HitEllipse[] = [];
  for (const side of ["left", "right"] as const) {
    const point = domiLegCurve(pose, side);
    // 从活动肩到掌心沿绘制曲线布点，远端按键和鼠标姿势也能点到弯曲的手肘。
    for (let step = 0; step <= 10; step++) {
      const { x, y, radius } = point(step / 10);
      shapes.push({ x, y, rx: radius, ry: radius });
    }
  }
  return shapes;
}

export function catHitShapes(pose: Pose, breed: CatBreedId): HitEllipse[] {
  if (breed === "silver") return domiHitShapes(pose);
  const headOval = projectedHeadOval(pose, CAT);
  const bodyX = CAT.centerX + pose.trunk.x;
  const shoulder = CAT.shoulderY + pose.trunk.y * 0.82 + pose.breath;
  const seat = CAT.hipY + 21 + pose.trunk.y * 0.28;
  const tailX = CAT.centerX + 4 + pose.trunk.x * 0.36;
  const tailY = seat - 3;
  const tip = pose.tailTip * 0.68;
  const sway = pose.tail * 0.46;

  const point = breed === "cream";
  const solid = breed === "charcoal";
  const stocky = breed === "mine";
  const earsX = point ? 54 : 50;
  const earsY = solid ? -51 : -55;
  const earsHeight = solid ? 29 : 31;
  const hipWidth = point ? 55 : solid ? 75 : stocky ? 81 : 67;

  return [
    headOval(0, 4, point ? 65 : 73, 53),
    headOval(-earsX, earsY, 19, earsHeight, -7),
    headOval(earsX, earsY + 3, 19, earsHeight, -7),
    { x: bodyX, y: shoulder + 33, rx: hipWidth - 5, ry: 52 },
    { x: bodyX + 8, y: seat - 48, rx: hipWidth, ry: 51 },
    ...SHORT_TAILS[breed].map(([x, y, rx, ry, slope]) => ({
      x: tailX + x, y: tailY + y + lerp(sway, tip, clamp((-y - 30) / 40, 0, 1)),
      rx, ry, slope,
    })),
  ];
}

export function containsPoint(shapes: readonly HitEllipse[], p: Pt): boolean {
  for (const shape of shapes) {
    const dx = p.x - shape.x;
    const nx = dx / shape.rx;
    const ny = (p.y - shape.y - dx * (shape.slope ?? 0)) / shape.ry;
    if (nx * nx + ny * ny <= 1) return true;
  }
  return false;
}
