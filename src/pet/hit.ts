import { DOMI_HEAD_TILT, headFrame } from "../render/head-frame";
import { CAT, PENGUIN } from "../scene/layout";
import type { Pt } from "../scene/layout";
import type { BreedId } from "../settings/types";
import type { Pose } from "./types";

interface HitEllipse extends Pt {
  rx: number;
  ry: number;
  slope?: number;
}

/**
 * 用于抚摸判定的近似轮廓。
 *
 * 光标落在角色轮廓附近就算摸到，
 * 用几个椭圆比逐路径命中测试便宜得多，也不会因为路径细分变化而失效。
 */
function hitShapes(pose: Pose, breed: BreedId): HitEllipse[] {
  const penguin = breed === "penguin";
  const rig = penguin ? PENGUIN : CAT;
  const headX = rig.headX + pose.headLean.x + pose.turn * 1.35;
  const headY = rig.headY + pose.headLean.y + pose.breath;

  if (penguin) return [
    { x: headX, y: headY + 5, rx: 58, ry: 55 },
    { x: PENGUIN.centerX + pose.trunk.x, y: 264 + pose.trunk.y * 0.55, rx: 66, ry: 65 },
  ];

  if (breed === "silver") {
    const { project } = headFrame(pose.headYaw, pose.headPitch, DOMI_HEAD_TILT);
    const headOval = (cx: number, cy: number, rx: number, ry: number, depth = 0): HitEllipse => {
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
    const bodyX = CAT.centerX + pose.trunk.x;
    const shoulder = CAT.shoulderY + pose.trunk.y * 0.82 + pose.breath;
    const seat = CAT.hipY + 21 + pose.trunk.y * 0.28;
    const tailX = CAT.centerX + 4 + pose.trunk.x * 0.36;
    const tailY = seat - 3;
    const tip = pose.tailTip * 0.68;
    const sway = pose.tail * 0.46;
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

  return [
    { x: headX, y: headY + 5, rx: 66, ry: 53 },
    { x: headX - 49, y: headY - 49, rx: 19, ry: 28 },
    { x: headX + 48, y: headY - 46, rx: 19, ry: 27 },
    { x: CAT.centerX + 9 + pose.trunk.x, y: 268 + pose.trunk.y * 0.66, rx: 62, ry: 67 },
    { x: CAT.centerX + 8 + pose.trunk.x, y: 321 + pose.trunk.y * 0.3, rx: 61, ry: 22 },
    { x: CAT.centerX + 130 + pose.trunk.x, y: 282 + pose.trunk.y * 0.28 + pose.tailTip * 0.68, rx: 28, ry: 24 },
  ];
}

export function isOnPet(pose: Pose, p: Pt, breed: BreedId): boolean {
  for (const shape of hitShapes(pose, breed)) {
    const dx = p.x - shape.x;
    const nx = dx / shape.rx;
    const ny = (p.y - shape.y - dx * (shape.slope ?? 0)) / shape.ry;
    if (nx * nx + ny * ny <= 1) return true;
  }
  return false;
}
