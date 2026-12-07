import { clamp, lerp } from "../core/mathx";
import { DOMI_HEAD_TILT, headFrame } from "../render/head-frame";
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

export function catHitShapes(pose: Pose, breed: CatBreedId): HitEllipse[] {
  const headOval = projectedHeadOval(pose, CAT, breed === "silver" ? DOMI_HEAD_TILT : 0);
  const bodyX = CAT.centerX + pose.trunk.x;
  const shoulder = CAT.shoulderY + pose.trunk.y * 0.82 + pose.breath;
  const seat = CAT.hipY + 21 + pose.trunk.y * 0.28;
  const tailX = CAT.centerX + 4 + pose.trunk.x * 0.36;
  const tailY = seat - 3;
  const tip = pose.tailTip * 0.68;
  const sway = pose.tail * 0.46;
  if (breed === "silver") {
    return [
      headOval(0, 3, 74, 52), headOval(-1, 17, 85, 28),
      headOval(-54, -48, 18, 23, -7), headOval(54, -50, 18, 23, -7),
      { x: bodyX - 6, y: shoulder + 20, rx: 76, ry: 38 },
      { x: bodyX + 9, y: (shoulder + seat) * 0.5 + 8, rx: 80, ry: (seat - shoulder) * 0.5 - 4 },
      // 尾梢和尾根各自跟随动作，尾巴卷起后中间的空隙留空。
      { x: tailX + 123, y: tailY - 71 + tip, rx: 31, ry: 15 },
      { x: tailX + 144, y: tailY - 48 + (tip + sway) * 0.5, rx: 17, ry: 29 },
      { x: tailX + 111, y: tailY - 15 + sway, rx: 38, ry: 13 },
    ];
  }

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
