import { CAT, PENGUIN } from "../scene/layout";
import type { Pt } from "../scene/layout";
import type { BreedId } from "../settings/types";
import type { Pose } from "./types";

interface HitEllipse extends Pt {
  rx: number;
  ry: number;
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

  const shapes = [
    { x: headX, y: headY + 5, rx: 66, ry: 53 },
    { x: headX - 49, y: headY - 49, rx: 19, ry: 28 },
    { x: headX + 48, y: headY - 46, rx: 19, ry: 27 },
    { x: CAT.centerX + 9 + pose.trunk.x, y: 268 + pose.trunk.y * 0.66, rx: 62, ry: 67 },
    { x: CAT.centerX + 8 + pose.trunk.x, y: 321 + pose.trunk.y * 0.3, rx: 61, ry: 22 },
    { x: CAT.centerX + 130 + pose.trunk.x, y: 282 + pose.trunk.y * 0.28 + pose.tailTip * 0.68, rx: 28, ry: 24 },
  ];
  if (breed === "silver") {
    shapes.push({ x: headX, y: headY + 25, rx: 81, ry: 20 });
  }
  return shapes;
}

export function isOnPet(pose: Pose, p: Pt, breed: BreedId): boolean {
  for (const shape of hitShapes(pose, breed)) {
    const nx = (p.x - shape.x) / shape.rx;
    const ny = (p.y - shape.y) / shape.ry;
    if (nx * nx + ny * ny <= 1) return true;
  }
  return false;
}
