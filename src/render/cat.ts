import { clamp, lerp } from "../core/mathx";
import { CLOSED_LID_THRESHOLD, type Pose } from "../pet/types";
import { CAT, type Pt } from "../scene/layout";
import { DOMI_HEAD_TILT, headFrame, projectedPath, type Curve, type Point, type Project } from "./head-frame";
import { drawLonghairTexture } from "./longhair-texture";
import type { Palette } from "./palette";
import { clipToDeskProps, fillEllipse } from "./path";

type Side = -1 | 1;

const HEAD: Curve[] = [
  [22, -50, 43, -40, 53, -24],
  [63, -10, 69, 7, 66, 23],
  [62, 44, 39, 54, 16, 56],
  [-11, 59, -40, 54, -57, 40],
  [-73, 27, -71, 7, -62, -12],
  [-52, -36, -31, -49, -4, -48],
];

const LONGHAIR_HEAD: Curve[] = [
  [17, -51, 42, -43, 53, -31],
  [64, -24, 65, -13, 72, -8],
  [69, -8, 68, -9, 66, -9],
  [69, -2, 76, 4, 82, 7],
  [79, 10, 75, 10, 72, 10],
  [73, 16, 79, 21, 83, 22],
  [80, 26, 74, 28, 69, 29],
  [71, 31, 74, 33, 76, 33],
  [69, 41, 56, 43, 48, 45],
  [49, 47, 51, 48, 53, 48],
  [40, 54, 21, 52, 13, 54],
  [5, 57, -4, 54, -9, 55],
  [-24, 55, -41, 52, -52, 47],
  [-49, 47, -45, 46, -43, 45],
  [-56, 45, -70, 39, -77, 32],
  [-72, 33, -69, 30, -67, 28],
  [-75, 27, -81, 24, -85, 19],
  [-80, 18, -74, 14, -71, 10],
  [-74, 10, -79, 8, -81, 6],
  [-73, 3, -68, -4, -65, -11],
  [-68, -10, -70, -11, -72, -12],
  [-61, -19, -60, -28, -48, -34],
  [-34, -44, -17, -49, -4, -48],
];

const POINT_MASK: Curve[] = [
  [16, -30, 33, -34, 43, -22],
  [57, -6, 51, 17, 34, 32],
  [22, 44, 10, 49, 1, 49],
  [-10, 49, -24, 44, -37, 32],
  [-54, 16, -56, -5, -43, -21],
  [-31, -35, -15, -31, 0, -24],
];

const MUZZLE: Curve[] = [
  [14, 11, 29, 13, 35, 23],
  [42, 33, 33, 42, 21, 43],
  [12, 43, 7, 48, 0, 48],
  [-7, 48, -12, 44, -21, 44],
  [-34, 42, -41, 34, -35, 24],
  [-28, 13, -15, 11, 0, 17],
];

function earProject(project: Project, pose: Pose, side: Side): Project {
  const pivot = side * 39;
  const angle = clamp((side === -1 ? pose.earLeft : pose.earRight) * 0.023 * side, -0.28, 0.28);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return (x, y, z) => {
    const dx = x - pivot;
    const dy = y + 31;
    return project(pivot + dx * cos - dy * sin, -31 + dx * sin + dy * cos, z);
  };
}

function drawLonghairEar(ctx: CanvasRenderingContext2D, ear: Project, pal: Palette): void {
  // 照片里耳根埋在长毛里，只露出向外倾的小耳尖和内侧翻出来的白毛。
  const tip = ear(58, -66);
  const base = ear(46, -30);
  const fur = ctx.createLinearGradient(tip.x, tip.y, base.x, base.y);
  fur.addColorStop(0, pal.rimLight);
  fur.addColorStop(0.44, pal.furLight);
  fur.addColorStop(1, pal.furDark);
  ctx.fillStyle = fur;
  ctx.fill(projectedPath(ear, [28, -31], [
    [32, -45, 43, -59, 57, -68], [61, -71, 64, -70, 65, -64],
    [69, -49, 66, -32, 56, -21], [46, -20, 35, -24, 28, -31],
  ], -7));

  const lining = ctx.createLinearGradient(tip.x, tip.y, base.x, base.y);
  lining.addColorStop(0, pal.innerEar);
  lining.addColorStop(0.8, pal.innerEarShade);
  ctx.fillStyle = lining;
  ctx.fill(projectedPath(ear, [36, -34], [
    [41, -46, 52, -58, 60, -64], [64, -55, 63, -43, 59, -35],
    [54, -27, 45, -29, 36, -34],
  ], -6));

  ctx.fillStyle = `${pal.rimLight}b3`;
  ctx.fill(projectedPath(ear, [37, -34], [
    [46, -40, 52, -48, 54, -53], [53, -46, 51, -41, 48, -39],
    [58, -43, 62, -48, 64, -53], [63, -46, 60, -41, 56, -37],
    [63, -38, 67, -41, 69, -45], [66, -37, 58, -32, 51, -29],
  ], -5));
}

function drawEar(ctx: CanvasRenderingContext2D, project: Project, pose: Pose, pal: Palette, side: Side): void {
  const ear = earProject(project, pose, side);
  if (pal.longhair) {
    drawLonghairEar(ctx, (x, y, z) => ear(side * x, side === -1 ? y + 2 : y, z), pal);
    return;
  }
  const x = side * 37;
  const base = x - side * 6;
  const tip = x + side * 14;
  const tipY = side === -1 ? -87 : -80;

  const outer = projectedPath(ear, [base - 20, -13], [
    [x - 28, -38, tip - 13, tipY + 12, tip - 5, tipY + 2],
    [tip, tipY - 4, tip + 5, tipY, tip + 8, tipY + 6],
    [tip + 16, tipY + 24, x + 17, -38, base + 19, -13],
  ], -7);
  const inner = projectedPath(ear, [x - 15, -37], [
    [x - 13, -48, tip - 7, tipY + 21, tip - 2, tipY + 13],
    [tip + 1, tipY + 9, tip + 4, tipY + 13, tip + 5, tipY + 19],
    [tip + 9, tipY + 30, x + 14, -48, x + 14, -37],
    [x + 2, -40, x - 4, -39, x - 15, -37],
  ], -6);

  const top = ear(tip - 8, tipY);
  const root = ear(x + 12, -27);
  const outerFur = ctx.createLinearGradient(top.x, top.y, root.x, root.y);
  outerFur.addColorStop(0, pal.point?.dark ?? pal.furLight);
  outerFur.addColorStop(0.68, pal.point?.light ?? pal.fur);
  outerFur.addColorStop(1, pal.fur);
  ctx.fillStyle = outerFur;
  ctx.fill(outer);

  const lining = ctx.createLinearGradient(top.x, top.y, root.x, root.y);
  lining.addColorStop(0.2, pal.innerEar);
  lining.addColorStop(0.92, pal.innerEarShade);
  ctx.fillStyle = lining;
  ctx.fill(inner);
}

function bodyPath(x: number, y: number, bottom: number, lean: number): Path2D {
  const path = new Path2D();
  path.moveTo(x - 23, y - 12);
  path.bezierCurveTo(x + 5, y - 21, x + 35, y - 14, x + 48, y + 9);
  path.bezierCurveTo(x + 60, y + 30, x + 76, bottom - 59, x + 77, bottom - 31);
  path.bezierCurveTo(x + 78, bottom - 9, x + 62, bottom, x + 34, bottom + 2);
  path.bezierCurveTo(x + 16, bottom + 4, x - 19, bottom + 3, x - 36, bottom - 4);
  path.bezierCurveTo(x - 63, bottom - 14, x - 62 - lean, bottom - 42, x - 52, y + 27);
  path.bezierCurveTo(x - 43, y + 5, x - 39, y - 7, x - 23, y - 12);
  path.closePath();
  return path;
}

function longhairBody(x: number, y: number, bottom: number, lean: number): Path2D {
  const body = new Path2D();
  body.moveTo(x - 36, y - 8);
  body.bezierCurveTo(x - 6, y - 28, x + 35, y - 18, x + 59, y + 9);
  body.bezierCurveTo(x + 73, y + 25, x + 77, y + 43, x + 85, y + 54);
  body.quadraticCurveTo(x + 81, y + 54, x + 78, y + 51);
  body.bezierCurveTo(x + 88, bottom - 51, x + 88, bottom - 36, x + 84, bottom - 23);
  body.quadraticCurveTo(x + 82, bottom - 26, x + 81, bottom - 29);
  body.bezierCurveTo(x + 76, bottom - 4, x + 48, bottom + 3, x + 21, bottom + 3);
  body.bezierCurveTo(x - 34, bottom + 6, x - 69 - lean, bottom - 5, x - 66 - lean, bottom - 36);
  body.bezierCurveTo(x - 64 - lean, y + 34, x - 57, y + 8, x - 36, y - 8);
  body.closePath();
  return body;
}

function drawTail(ctx: CanvasRenderingContext2D, x: number, y: number, pose: Pose, pal: Palette): void {
  const sway = pose.tail * 0.46;
  const tip = pose.tailTip * 0.68;
  const path = new Path2D();
  path.moveTo(x + 44, y - 17);
  if (pal.longhair) {
    path.bezierCurveTo(x + 82, y - 28, x + 106, y - 14 + sway, x + 120, y - 43 + sway);
    path.bezierCurveTo(x + 128, y - 62 + tip, x + 107, y - 60 + tip, x + 95, y - 68 + tip);
    path.quadraticCurveTo(x + 105, y - 69 + tip, x + 110, y - 72 + tip);
    path.quadraticCurveTo(x + 102, y - 74 + tip, x + 95, y - 84 + tip);
    path.bezierCurveTo(x + 112, y - 78 + tip, x + 127, y - 91 + tip, x + 145, y - 76 + tip);
    path.bezierCurveTo(x + 158, y - 67 + tip, x + 163, y - 50 + sway, x + 159, y - 38 + sway);
    path.quadraticCurveTo(x + 157, y - 44 + sway, x + 155, y - 46 + sway);
    path.bezierCurveTo(x + 151, y - 11 + sway, x + 119, y + 10, x + 59, y + 5);
  } else {
    path.bezierCurveTo(x + 77, y - 26, x + 98, y - 8 + sway, x + 122, y - 27 + sway);
    path.bezierCurveTo(x + 144, y - 44 + sway, x + 127, y - 66 + tip, x + 110, y - 52 + tip);
    path.bezierCurveTo(x + 98, y - 42 + tip, x + 89, y - 55 + tip, x + 101, y - 68 + tip);
    path.bezierCurveTo(x + 123, y - 91 + tip, x + 156, y - 70 + tip, x + 154, y - 46 + sway);
    path.bezierCurveTo(x + 153, y - 11 + sway, x + 110, y + 15, x + 59, y + 5);
  }
  path.bezierCurveTo(x + 46, y + 3, x + 38, y - 8, x + 44, y - 17);
  path.closePath();

  const fur = ctx.createLinearGradient(x + 116, y - 78 + tip, x + 143, y + 2);
  fur.addColorStop(0, pal.point?.light ?? pal.furLight);
  fur.addColorStop(0.45, pal.point?.dark ?? pal.fur);
  fur.addColorStop(1, pal.furDark);
  ctx.fillStyle = fur;
  ctx.fill(path);

  if (pal.longhair) {
    ctx.save();
    ctx.clip(path);
    const plume = ctx.createLinearGradient(x + 105, y - 76 + tip, x + 149, y - 14 + sway);
    plume.addColorStop(0, `${pal.rimLight}78`);
    plume.addColorStop(0.56, `${pal.furLight}24`);
    plume.addColorStop(1, `${pal.furLight}00`);
    ctx.fillStyle = plume;
    ctx.beginPath();
    ctx.moveTo(x + 97, y - 80 + tip);
    ctx.bezierCurveTo(x + 117, y - 69 + tip, x + 143, y - 83 + tip, x + 151, y - 50 + sway);
    ctx.bezierCurveTo(x + 139, y - 71 + tip, x + 122, y - 65 + tip, x + 108, y - 69 + tip);
    ctx.quadraticCurveTo(x + 143, y - 61 + tip, x + 137, y - 34 + sway);
    ctx.bezierCurveTo(x + 135, y - 64 + tip, x + 109, y - 57 + tip, x + 97, y - 80 + tip);
    ctx.fill();
    ctx.translate(x + 125, y - 46 + (sway + tip) * 0.5);
    ctx.rotate(-0.72);
    ctx.globalAlpha *= 0.55;
    drawLonghairTexture(ctx, "ruff");
    ctx.restore();
  }

  if (pal.stripe) {
    ctx.save();
    ctx.clip(path);
    ctx.strokeStyle = pal.stripe;
    ctx.globalAlpha *= 0.72;
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(x + 99, y - 25 + sway);
    ctx.quadraticCurveTo(x + 108, y - 8 + sway, x + 116, y + 10 + sway);
    ctx.moveTo(x + 129, y - 51 + sway);
    ctx.quadraticCurveTo(x + 141, y - 37 + sway, x + 156, y - 27 + sway);
    ctx.moveTo(x + 109, y - 58 + tip);
    ctx.quadraticCurveTo(x + 122, y - 65 + tip, x + 114, y - 82 + tip);
    ctx.stroke();
    ctx.restore();
  }
}

interface Foreleg {
  silhouette: Path2D;
  start: Pt;
  paw: Pt;
  angle: number;
  rim: { from: Point; curve: Curve; strength: number };
}

function foreleg(pose: Pose, side: Side, longhair: boolean): Foreleg {
  const paw = side === -1 ? pose.left : pose.right;
  const mount = side === -1 ? CAT.mountLeft : CAT.mountRight;
  const start = {
    x: mount.x + pose.trunk.x * 0.9,
    y: mount.y + pose.trunk.y * 0.75 + pose.breath,
  };

  const dx = paw.x - start.x;
  const dy = paw.y - start.y;
  const angle = Math.atan2(dy, dx);
  const nx = Math.sin(angle);
  const ny = -Math.cos(angle);
  const bend = side * lerp(18, 7, clamp((Math.hypot(dx, dy) - 50) / 100, 0, 1));
  const coordinates = (t: number, offset: number): Point => [
    start.x + dx * t + nx * offset,
    start.y + dy * t + ny * offset,
  ];

  const shoulderWidth = longhair ? 25 : 22;
  const palm = longhair ? 15.5 : 14;
  const upperStart = coordinates(-0.11, shoulderWidth * 0.65);
  const upperCurve: Curve = [
    ...coordinates(0.25, shoulderWidth + bend),
    ...coordinates(0.74, palm + bend),
    ...coordinates(0.93, palm),
  ];
  const lowerStart = coordinates(0.94, -palm);
  const lowerCurve: Curve = [
    ...coordinates(0.7, -palm + bend),
    ...coordinates(0.25, -shoulderWidth + bend),
    ...coordinates(-0.11, -shoulderWidth * 0.65),
  ];
  const path = new Path2D();
  path.moveTo(...upperStart);
  path.bezierCurveTo(...upperCurve);
  if (longhair) {
    // 趾尖跟随爪端旋转，伸向远端按键时仍保持圆厚的形状。
    const toe = (across: number, ahead: number): Point => [
      paw.x + nx * across - ny * ahead,
      paw.y + ny * across + nx * ahead,
    ];
    path.bezierCurveTo(...toe(16, 3), ...toe(11, 9), ...toe(5, 8.5));
    path.bezierCurveTo(...toe(1, 11), ...toe(-3, 11), ...toe(-6, 8.5));
    path.bezierCurveTo(...toe(-13, 9), ...toe(-16, 4), ...lowerStart);
  } else {
    path.bezierCurveTo(
      paw.x + nx * palm + Math.cos(angle) * 12,
      paw.y + ny * palm + Math.sin(angle) * 12,
      paw.x - nx * palm + Math.cos(angle) * 12,
      paw.y - ny * palm + Math.sin(angle) * 12,
      ...lowerStart,
    );
  }
  path.bezierCurveTo(...lowerCurve);
  path.quadraticCurveTo(...coordinates(-0.27, 0), ...upperStart);
  path.closePath();

  // 光线从左上方来，两边互换时亮度先降到零。
  const facingLight = -0.32 * nx - 0.95 * ny;
  const illuminated = facingLight >= 0;
  return {
    silhouette: path,
    start,
    paw,
    angle,
    rim: {
      from: illuminated ? upperStart : lowerStart,
      curve: illuminated ? upperCurve : lowerCurve,
      strength: clamp(Math.abs(facingLight) / 0.6, 0, 1),
    },
  };
}

function drawForelegRim(ctx: CanvasRenderingContext2D, leg: Foreleg, color: string): void {
  const { silhouette, start, paw, rim } = leg;
  if (rim.strength < 0.02) return;

  const light = ctx.createLinearGradient(start.x, start.y, paw.x, paw.y);
  light.addColorStop(0.29, `${color}00`);
  light.addColorStop(0.66, `${color}7a`);
  light.addColorStop(0.84, `${color}54`);
  light.addColorStop(1, `${color}00`);

  ctx.save();
  // 宽窄两层沿同一条曲线绘制，高光在轮廓内向毛色过渡。
  ctx.clip(silhouette);
  ctx.beginPath();
  ctx.moveTo(...rim.from);
  ctx.bezierCurveTo(...rim.curve);
  ctx.strokeStyle = light;
  ctx.globalAlpha *= rim.strength * 0.36;
  ctx.lineWidth = 8;
  ctx.stroke();
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
}

function drawEye(ctx: CanvasRenderingContext2D, project: Project, pose: Pose, pal: Palette, side: Side): void {
  const center = project(side * 25.5, -1 + side * 0.5, 25);
  const farSide = Math.max(0, -side * pose.headYaw);
  // 长毛猫转头时两眼随脸移动，保持相同的眼形大小。
  const rx = pal.longhair ? 15.4 : 15.8 - 9 * farSide;
  const ry = pal.longhair ? 13.8 : 16.4 - 4.2 * farSide;
  const closed = clamp(pose.closed, 0, 1);

  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.rotate((pal.longhair ? DOMI_HEAD_TILT - side * 0.11 : side * 0.12) + pose.headYaw * 0.1);
  if (closed >= CLOSED_LID_THRESHOLD) {
    ctx.beginPath();
    ctx.moveTo(-rx * 0.79, 0);
    ctx.quadraticCurveTo(0, ry * 0.55, rx * 0.79, -1);
    ctx.strokeStyle = pal.lid;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.translate(0, closed * 2.5);
  ctx.scale(1, 1 - closed);
  ctx.beginPath();
  ctx.moveTo(-rx, 0);
  if (pal.longhair) {
    ctx.bezierCurveTo(-rx * 0.96, -ry * 0.7, -rx * 0.48, -ry * 0.94, 0, -ry * 0.94);
    ctx.bezierCurveTo(rx * 0.65, -ry * 0.94, rx * 0.97, -ry * 0.52, rx, -0.8);
    ctx.bezierCurveTo(rx * 0.91, ry * 1.13, -rx * 0.81, ry * 1.29, -rx, 0);
  } else {
    ctx.bezierCurveTo(-rx * 0.95, -ry * 1.14, rx * 0.8, -ry * 1.25, rx, -1);
    ctx.bezierCurveTo(rx * 0.96, ry * 0.94, -rx * 0.84, ry * 1.1, -rx, 0);
  }
  ctx.closePath();
  const iris = ctx.createLinearGradient(0, -ry, 0, ry);
  iris.addColorStop(0, pal.irisShade);
  iris.addColorStop(0.53, pal.iris);
  iris.addColorStop(1, pal.irisLight);
  ctx.fillStyle = iris;
  ctx.fill();
  ctx.strokeStyle = pal.lid;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.clip();

  const px = clamp(pose.gaze.x * 0.95 + 0.8, -rx * 0.48, rx * 0.48);
  const py = clamp(pose.gaze.y * 0.78 - 1.1, -ry * 0.36, ry * 0.36);
  if (pal.longhair) {
    const pupil = ctx.createLinearGradient(px, py - ry, px, py + ry);
    pupil.addColorStop(0.35, pal.pupil);
    pupil.addColorStop(1, pal.lid);
    fillEllipse(ctx, px, py + 0.6, rx * 0.64, ry * 0.82, pupil);
    fillEllipse(ctx, px - 3.2, py - 4.6, 2.45, 2.1, "#fffaf1");
    fillEllipse(ctx, px + 3.5, py + 3.4, 0.95, 0.8, "#e2ddd195");
  } else {
    fillEllipse(ctx, px, py, rx * 0.51, ry * 0.63, pal.pupil);
    fillEllipse(ctx, px - 3.1, py - 4.4, 2.8, 2.45, "#fff8ec");
    fillEllipse(ctx, px + 3.5, py + 3.5, 1.15, 1, "#fff8ec9f");
  }
  ctx.restore();
}

function drawTabbyMarkings(ctx: CanvasRenderingContext2D, project: Project, stripe: string): void {
  ctx.save();
  ctx.globalAlpha *= 0.78;
  ctx.fillStyle = stripe;
  ctx.fill(projectedPath(project, [-8, -49], [
    [-4, -40, -3, -28, 1, -22],
    [6, -28, 5, -41, 9, -49],
  ], 7));
  for (const side of [-1, 1] as const) {
    ctx.fill(projectedPath(project, [side * 17, -48], [
      [side * 22, -47, side * 26, -45, side * 29, -43],
      [side * 25, -38, side * 22, -28, side * 14, -26],
      [side * 16, -31, side * 18, -41, side * 17, -48],
    ], 7));
    ctx.fill(projectedPath(project, [side * 64, 0], [
      [side * 60, 5, side * 53, 10, side * 43, 11],
      [side * 49, 14, side * 59, 14, side * 67, 11],
    ], 9));
    ctx.fill(projectedPath(project, [side * 66, 19], [
      [side * 59, 24, side * 52, 26, side * 44, 26],
      [side * 51, 31, side * 59, 31, side * 65, 28],
    ], 9));
  }
  ctx.restore();
}

function blendFur(
  ctx: CanvasRenderingContext2D, center: Pt, rx: number, ry: number, color: string, alpha: number,
): void {
  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.scale(rx, ry);
  ctx.globalAlpha *= alpha;
  const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  shade.addColorStop(0, color);
  shade.addColorStop(0.52, `${color}a0`);
  shade.addColorStop(1, `${color}00`);
  fillEllipse(ctx, 0, 0, 1, 1, shade);
  ctx.restore();
}

function drawLonghairMarkings(ctx: CanvasRenderingContext2D, project: Project, pal: Palette): void {
  // 额心和鼻梁是同一片烟灰色，两侧的银毛从眼梢向外分开。
  blendFur(ctx, project(-1, -27, 14), 29, 37, pal.furDark, 0.70);
  blendFur(ctx, project(0, 5, 24), 17, 31, pal.furDark, 0.91);
  blendFur(ctx, project(0, 38, 14), 46, 23, pal.muzzle, 0.95);
  const crown = project(0, -49, 14);
  const bridge = project(0, 15, 24);
  const tipping = ctx.createLinearGradient(crown.x, crown.y, bridge.x, bridge.y);
  tipping.addColorStop(0, `${pal.furDark}00`);
  tipping.addColorStop(0.29, `${pal.furDark}5a`);
  tipping.addColorStop(0.72, `${pal.furDark}24`);
  tipping.addColorStop(1, `${pal.furDark}00`);

  for (const side of [-1, 1] as const) {
    const flank: Project = (x, y, z) => project(side * x, y, z);
    blendFur(ctx, flank(61, 16, 7), 46, 33, pal.belly, 0.90);
    blendFur(ctx, flank(27, -22, 17), 19, 22, pal.rimLight, 0.65);
    blendFur(ctx, flank(25, 2, 20), 24, 19, pal.furDark, 0.48);

    ctx.fillStyle = tipping;
    ctx.fill(projectedPath(flank, [4, -50], [
      [11, -44, 12, -32, 6, -22], [8, -34, 4, -40, 4, -50],
    ], 14));
    ctx.fill(projectedPath(flank, [25, -46], [
      [24, -36, 12, -22, 8, -14], [10, -27, 21, -38, 25, -46],
    ], 15));

    // 一簇毛里有长短两支，顺着脸颊往外扫。
    const root = flank(28, 16, 15);
    const edge = flank(81, 17, 5);
    const silver = ctx.createLinearGradient(root.x, root.y, edge.x, edge.y);
    silver.addColorStop(0, `${pal.rimLight}00`);
    silver.addColorStop(0.52, `${pal.rimLight}66`);
    silver.addColorStop(1, `${pal.rimLight}20`);
    ctx.fillStyle = silver;
    ctx.fill(projectedPath(flank, [28, 7], [
      [44, 8, 55, 0, 67, -7], [60, 1, 55, 5, 49, 8],
      [57, 7, 65, 4, 73, 0], [63, 10, 43, 16, 28, 15],
    ], 10));
    ctx.fill(projectedPath(flank, [27, 24], [
      [46, 22, 60, 20, 76, 14], [70, 20, 62, 23, 56, 25],
      [61, 25, 70, 24, 77, 22], [66, 31, 45, 31, 27, 30],
    ], 11));
    ctx.fill(projectedPath(flank, [22, 36], [
      [36, 36, 47, 36, 59, 34], [50, 40, 34, 42, 22, 39],
    ], 10));
  }

  // 毛纹是一层低对比度的底色，鼻子与眼睛仍按各自的深度单独投影。
  const center = project(0, 0, 6);
  const right = project(50, 0, 6);
  const down = project(0, 50, 6);
  ctx.save();
  ctx.transform((right.x - center.x) / 50, (right.y - center.y) / 50,
    (down.x - center.x) / 50, (down.y - center.y) / 50, center.x, center.y);
  drawLonghairTexture(ctx, "face");
  ctx.restore();
}

function drawFace(ctx: CanvasRenderingContext2D, project: Project, pose: Pose, pal: Palette): void {
  ctx.save();
  if (pal.longhair) {
    for (const side of [-1, 1] as const) {
      blendFur(ctx, project(side * 12, 24, 24), 23, 15, pal.muzzle, 0.95);
    }
  } else {
    const muzzle = projectedPath(project, [0, 17], MUZZLE, 19);
    const top = project(-11, 20, 19);
    const bottom = project(14, 48, 19);
    const cheek = ctx.createLinearGradient(top.x, top.y, bottom.x, bottom.y);
    cheek.addColorStop(0, pal.stripe ? pal.muzzle : `${pal.muzzle}a6`);
    cheek.addColorStop(1, pal.stripe ? pal.belly : `${pal.muzzle}12`);
    ctx.fillStyle = cheek;
    ctx.fill(muzzle);
  }

  drawEye(ctx, project, pose, pal, -1);
  drawEye(ctx, project, pose, pal, 1);

  ctx.strokeStyle = pal.whisker;
  ctx.lineWidth = pal.longhair ? 0.95 : 1.1;
  ctx.globalAlpha *= 0.68;
  for (const side of [-1, 1] as const) {
    if (pal.longhair) {
      // 胡须从口鼻两侧向外舒展，上挑的一根最长。
      for (const [i, [endX, endY]] of [[93, 8], [89, 25], [78, 43]].entries()) {
        const root = project(side * (19 + i), 22 + i * 3.1, 26);
        const arc = project(side * (56 - i * 4), 3 + i * 10, 17);
        const tip = project(side * endX, endY + side * 1.4, 7);
        ctx.beginPath();
        ctx.moveTo(root.x, root.y);
        ctx.quadraticCurveTo(arc.x, arc.y, tip.x, tip.y);
        ctx.stroke();
      }
      for (const [x, y] of [[15, 21], [20, 24], [14, 26]]) {
        const spot = project(side * x, y, 26);
        fillEllipse(ctx, spot.x, spot.y, 0.85, 0.72, `${pal.furDark}aa`);
      }
      continue;
    }
    for (let i = 0; i < 3; i += 1) {
      const from = project(side * (27 + i), 22 + i * 4.4, 24);
      const middle = project(side * 44, 19 + i * 7.4, 18);
      const to = project(side * (69 - i * 4), 17 + i * 11, 10);
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.quadraticCurveTo(middle.x, middle.y, to.x, to.y);
      ctx.stroke();
    }
    const spot = project(side * 20, 25, 25);
    fillEllipse(ctx, spot.x, spot.y, 1.15, 1.15, pal.whisker);
  }
  ctx.restore();

  const nose = projectedPath(project, [-6.4, 16.5], [
    [-5.8, 13.5, 5.1, 13.1, 6.4, 16.4],
    [6.8, 18.7, 2, 22, 0, 22.1],
    [-2, 22, -6.8, 18.8, -6.4, 16.5],
  ], 30);
  const noseBridge = project(-2, 15.5, 30);
  const noseTip = project(0, 22, 30);
  const nosePaint = ctx.createLinearGradient(noseBridge.x, noseBridge.y, noseTip.x, noseTip.y);
  nosePaint.addColorStop(0, pal.nose);
  nosePaint.addColorStop(0.65, pal.nose);
  nosePaint.addColorStop(1, pal.lid);
  ctx.fillStyle = nosePaint;
  ctx.fill(nose);

  ctx.beginPath();
  const philtrum = project(0, pal.longhair ? 26.5 : 27, 28);
  ctx.moveTo(noseTip.x, noseTip.y);
  ctx.lineTo(philtrum.x, philtrum.y);
  for (const side of [-1, 1] as const) {
    const corner = project(side * (pal.longhair ? 6.8 : 8.5), pal.longhair ? 28 : 26.8, 27);
    const lip = project(side * 4.1, pal.longhair ? 30 : 32, 28);
    ctx.moveTo(philtrum.x, philtrum.y);
    ctx.quadraticCurveTo(lip.x, lip.y, corner.x, corner.y);
  }
  ctx.strokeStyle = pal.longhair ? `${pal.lid}bf` : pal.lid;
  ctx.lineWidth = pal.longhair ? 1.15 : 1.45;
  ctx.stroke();
}

function drawCatHead(ctx: CanvasRenderingContext2D, pose: Pose, pal: Palette, headX: number, headY: number): void {
  const frame = headFrame(pose.headYaw, pose.headPitch, pal.longhair ? DOMI_HEAD_TILT : 0);
  const project: Project = (px, py, z) => {
    const p = frame.project(px, py, z);
    return { x: headX + p.x, y: headY + p.y };
  };
  drawEar(ctx, project, pose, pal, -1);
  drawEar(ctx, project, pose, pal, 1);

  const head = projectedPath(project, [-4, -48], pal.longhair ? LONGHAIR_HEAD : HEAD);
  const top = project(-31, -29, 4);
  const middle = project(1, 7, 5);
  let fur: CanvasGradient;
  if (pal.longhair) {
    const chin = project(11, 54, 6);
    fur = ctx.createLinearGradient(top.x, top.y, chin.x, chin.y);
    fur.addColorStop(0, pal.furLight);
    fur.addColorStop(0.40, pal.fur);
    fur.addColorStop(0.85, pal.furLight);
    fur.addColorStop(1, pal.belly);
  } else {
    fur = ctx.createRadialGradient(top.x, top.y, 5, middle.x, middle.y, 86);
    fur.addColorStop(0, pal.furLight);
    fur.addColorStop(0.63, pal.fur);
    fur.addColorStop(1, pal.furDark);
  }
  ctx.fillStyle = fur;
  ctx.fill(head);

  ctx.save();
  ctx.clip(head);
  if (pal.point) {
    const mask = projectedPath(project, [0, -24], POINT_MASK, 15);
    const forehead = project(-19, -36, 15);
    const chin = project(12, 42, 15);
    const point = ctx.createLinearGradient(forehead.x, forehead.y, chin.x, chin.y);
    point.addColorStop(0, `${pal.point.light}44`);
    point.addColorStop(0.33, pal.point.light);
    point.addColorStop(1, pal.point.dark);
    ctx.fillStyle = point;
    ctx.fill(mask);
  }
  if (pal.stripe) drawTabbyMarkings(ctx, project, pal.stripe);
  if (pal.longhair) drawLonghairMarkings(ctx, project, pal);
  ctx.restore();

  drawFace(ctx, project, pose, pal);
}

function longhairRuffPath(x: number, y: number): Path2D {
  const ruff = new Path2D();
  ruff.moveTo(x - 36, y - 27);
  ruff.bezierCurveTo(x - 12, y - 35, x + 20, y - 34, x + 38, y - 25);
  ruff.bezierCurveTo(x + 53, y - 17, x + 57, y - 1, x + 74, y + 10);
  ruff.quadraticCurveTo(x + 68, y + 12, x + 61, y + 9);
  ruff.bezierCurveTo(x + 65, y + 19, x + 67, y + 23, x + 73, y + 29);
  ruff.quadraticCurveTo(x + 62, y + 28, x + 57, y + 23);
  ruff.bezierCurveTo(x + 59, y + 38, x + 54, y + 44, x + 55, y + 52);
  ruff.quadraticCurveTo(x + 48, y + 49, x + 45, y + 41);
  ruff.bezierCurveTo(x + 43, y + 59, x + 32, y + 65, x + 27, y + 68);
  ruff.quadraticCurveTo(x + 29, y + 61, x + 29, y + 56);
  ruff.bezierCurveTo(x + 19, y + 75, x + 7, y + 78, x - 2, y + 80);
  ruff.quadraticCurveTo(x, y + 76, x + 1, y + 71);
  ruff.bezierCurveTo(x - 14, y + 78, x - 31, y + 66, x - 36, y + 50);
  ruff.quadraticCurveTo(x - 37, y + 57, x - 35, y + 61);
  ruff.bezierCurveTo(x - 47, y + 56, x - 53, y + 44, x - 53, y + 33);
  ruff.quadraticCurveTo(x - 58, y + 39, x - 66, y + 41);
  ruff.quadraticCurveTo(x - 61, y + 32, x - 62, y + 18);
  ruff.quadraticCurveTo(x - 68, y + 22, x - 75, y + 21);
  ruff.bezierCurveTo(x - 60, y + 5, x - 64, y - 15, x - 36, y - 27);
  ruff.closePath();
  return ruff;
}

function drawLonghairChest(
  ctx: CanvasRenderingContext2D, ruff: Path2D, x: number, y: number, pal: Palette,
): void {
  ctx.save();
  ctx.clip(ruff);
  ctx.translate(x, y);
  const bib = ctx.createRadialGradient(-13, 16, 9, -5, 7, 86);
  bib.addColorStop(0, pal.belly);
  bib.addColorStop(0.5, pal.muzzle);
  bib.addColorStop(0.83, pal.furLight);
  bib.addColorStop(1, pal.fur);
  ctx.fillStyle = bib;
  ctx.fillRect(-76, -36, 152, 119);

  const folds = ctx.createLinearGradient(0, 1, 0, 72);
  folds.addColorStop(0, `${pal.fur}00`);
  folds.addColorStop(0.6, `${pal.fur}42`);
  folds.addColorStop(1, `${pal.fur}12`);
  ctx.fillStyle = folds;
  ctx.beginPath();
  ctx.moveTo(-48, 2);
  ctx.bezierCurveTo(-56, 22, -47, 36, -47, 46);
  ctx.quadraticCurveTo(-46, 35, -48, 28);
  ctx.quadraticCurveTo(-44, 39, -34, 45);
  ctx.quadraticCurveTo(-50, 25, -48, 2);
  ctx.moveTo(-23, 19);
  ctx.bezierCurveTo(-25, 42, -15, 58, -6, 64);
  ctx.bezierCurveTo(-12, 50, -21, 36, -23, 19);
  ctx.moveTo(32, 6);
  ctx.bezierCurveTo(40, 27, 28, 52, 17, 59);
  ctx.bezierCurveTo(24, 46, 29, 37, 28, 26);
  ctx.quadraticCurveTo(27, 35, 19, 40);
  ctx.quadraticCurveTo(32, 21, 32, 6);
  ctx.moveTo(48, 6);
  ctx.quadraticCurveTo(50, 20, 60, 29);
  ctx.quadraticCurveTo(49, 26, 48, 6);
  ctx.fill();
  drawLonghairTexture(ctx, "ruff");
  ctx.restore();
}

function drawLonghairLeg(ctx: CanvasRenderingContext2D, leg: Foreleg, pal: Palette): void {
  const { start, paw, angle, silhouette } = leg;
  const smoke = ctx.createLinearGradient(start.x, start.y, paw.x, paw.y);
  smoke.addColorStop(0, `${pal.fur}00`);
  smoke.addColorStop(0.34, `${pal.furDark}44`);
  smoke.addColorStop(0.78, pal.furDark);
  smoke.addColorStop(1, pal.furDark);
  ctx.fillStyle = smoke;
  ctx.fill(silhouette);
  drawForelegRim(ctx, leg, pal.rimLight);

  ctx.save();
  ctx.clip(silhouette);
  ctx.translate(paw.x, paw.y);
  ctx.rotate(angle - Math.PI / 2);
  ctx.save();
  ctx.translate(0, -42);
  ctx.globalAlpha *= 0.70;
  drawLonghairTexture(ctx, "ruff");
  ctx.restore();
  const sheen = ctx.createLinearGradient(-8, -39, 4, 9);
  sheen.addColorStop(0, `${pal.furLight}00`);
  sheen.addColorStop(0.64, `${pal.furLight}3d`);
  sheen.addColorStop(1, `${pal.furLight}0c`);
  ctx.fillStyle = sheen;
  ctx.beginPath();
  ctx.moveTo(-13, -40);
  ctx.bezierCurveTo(-13, -25, -5, -16, -8, 2);
  ctx.quadraticCurveTo(-4, -3, -4, -10);
  ctx.quadraticCurveTo(-2, -3, -1, 4);
  ctx.bezierCurveTo(2, -14, -9, -27, -13, -40);
  ctx.fill();
  ctx.strokeStyle = `${pal.lid}7a`;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(-5.8, 8.2);
  ctx.quadraticCurveTo(-4.8, 6, -5.4, 3.8);
  ctx.moveTo(5.2, 8.3);
  ctx.quadraticCurveTo(6.3, 6.2, 5.9, 4.3);
  ctx.stroke();
  ctx.restore();
}

interface CatPaint {
  fur: CanvasGradient;
  legs: [Foreleg, Foreleg];
  palette: Palette;
}

export function drawCat(ctx: CanvasRenderingContext2D, pose: Pose, pal: Palette): CatPaint {
  const x = CAT.centerX + pose.trunk.x;
  const shoulder = CAT.shoulderY + pose.trunk.y * 0.82 + pose.breath;
  const bottom = CAT.hipY + 21 + pose.trunk.y * 0.28;
  const headX = CAT.headX + pose.headLean.x + pose.turn * 1.35;
  const headY = CAT.headY + pose.headLean.y + pose.breath;

  const longhair = pal.longhair === true;
  const body = (longhair ? longhairBody : bodyPath)(x, shoulder, bottom, pose.mouseReach * 8);
  const ruff = longhair ? longhairRuffPath(x - 6, shoulder) : undefined;
  const legs: [Foreleg, Foreleg] = [foreleg(pose, -1, longhair), foreleg(pose, 1, longhair)];
  drawTail(ctx, CAT.centerX + 4 + pose.trunk.x * 0.36, bottom - 3, pose, pal);

  // 躯干和前腿共用一层底色，肩部相交的边缘不会露出来。
  const silhouette = new Path2D();
  silhouette.addPath(body);
  if (ruff) silhouette.addPath(ruff);
  for (const leg of legs) silhouette.addPath(leg.silhouette);
  const fur = ctx.createLinearGradient(x - 90, shoulder - 47, x + 76, bottom + 36);
  fur.addColorStop(0, pal.furLight);
  fur.addColorStop(0.45, pal.fur);
  fur.addColorStop(1, pal.furDark);
  ctx.fillStyle = fur;
  ctx.fill(silhouette);

  const chest = ctx.createRadialGradient(x - 25, shoulder + 47, 7, x - 14, shoulder + 51, 72);
  chest.addColorStop(0, `${pal.belly}5c`);
  chest.addColorStop(0.56, `${pal.belly}2d`);
  chest.addColorStop(1, `${pal.belly}00`);
  ctx.fillStyle = chest;
  ctx.fill(body);

  if (pal.stripe) {
    ctx.save();
    ctx.clip(body);

    const bib = new Path2D();
    bib.moveTo(x - 35, shoulder - 4);
    bib.bezierCurveTo(x - 38, shoulder + 21, x - 30, shoulder + 45, x - 12, shoulder + 56);
    bib.bezierCurveTo(x - 1, shoulder + 63, x + 9, shoulder + 63, x + 13, shoulder + 70);
    bib.bezierCurveTo(x + 37, shoulder + 54, x + 38, shoulder + 18, x + 29, shoulder - 4);
    bib.closePath();
    const bibFur = ctx.createLinearGradient(x - 18, shoulder + 9, x + 14, shoulder + 67);
    bibFur.addColorStop(0, pal.muzzle);
    bibFur.addColorStop(1, `${pal.belly}cf`);
    ctx.fillStyle = bibFur;
    ctx.fill(bib);

    ctx.strokeStyle = pal.stripe;
    ctx.globalAlpha *= 0.64;
    ctx.lineWidth = 5.5;
    for (let i = 0; i < 3; i += 1) {
      const y = shoulder + 41 + i * 15;
      ctx.beginPath();
      ctx.moveTo(x + 83, y - 8);
      ctx.quadraticCurveTo(x + 64, y + 2, x + 48 - i * 2, y + 6);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (ruff) {
    ctx.save();
    ctx.clip(body);
    ctx.translate(x, shoulder + 48);
    ctx.globalAlpha *= 0.60;
    drawLonghairTexture(ctx, "ruff");
    ctx.restore();
    for (const leg of legs) {
      ctx.fillStyle = fur;
      ctx.fill(leg.silhouette);
      drawLonghairLeg(ctx, leg, pal);
    }
    drawLonghairChest(ctx, ruff, x - 6, shoulder, pal);
  }

  // 让下巴阴影跨过肩和前腿，避免在躯干路径的边缘被切断。
  const chinShadow = ctx.createRadialGradient(headX + 5, headY + 39, 7, headX + 5, headY + 42, 65);
  chinShadow.addColorStop(0, `${pal.lid}${pal.longhair ? "3d" : "52"}`);
  chinShadow.addColorStop(0.42, `${pal.lid}${pal.longhair ? "22" : "35"}`);
  chinShadow.addColorStop(0.76, `${pal.lid}14`);
  chinShadow.addColorStop(1, `${pal.lid}00`);
  ctx.fillStyle = chinShadow;
  ctx.fill(silhouette);
  drawCatHead(ctx, pose, pal, headX, headY);

  return { fur, legs, palette: pal };
}

export function drawForepaws(
  ctx: CanvasRenderingContext2D,
  cat: CatPaint,
  boardTop: number,
  pose: Pose,
): void {
  // 只在键鼠可能遮住爪子的区域重绘前腿，沿用同一条路径和渐变。
  ctx.save();
  // 键盘离屏图的顶边有抗锯齿像素，深灰色爪尖需要覆盖到边缘上方。
  clipToDeskProps(ctx, cat.palette.longhair ? boardTop - 2 : boardTop, pose.mouse.y);
  ctx.fillStyle = cat.fur;
  for (const leg of cat.legs) ctx.fill(leg.silhouette);
  if (cat.palette.longhair) {
    for (const leg of cat.legs) drawLonghairLeg(ctx, leg, cat.palette);
    ctx.restore();
    return;
  }
  ctx.restore();

  const { point, stripe, muzzle, furLight, rimLight, whisker } = cat.palette;
  for (const leg of cat.legs) {
    const { paw, angle, start, silhouette } = leg;
    ctx.save();
    if (point) {
      const color = ctx.createRadialGradient(paw.x, paw.y, 7, paw.x, paw.y, 43);
      color.addColorStop(0, point.dark);
      color.addColorStop(0.46, point.light);
      color.addColorStop(1, `${point.light}00`);
      ctx.fillStyle = color;
      ctx.fill(silhouette);
    } else {
      const reflectedLight = ctx.createLinearGradient(start.x, start.y, paw.x, paw.y);
      reflectedLight.addColorStop(stripe ? 0.77 : 0.35, `${stripe ? muzzle : furLight}00`);
      reflectedLight.addColorStop(1, stripe ? muzzle : `${furLight}4f`);
      ctx.fillStyle = reflectedLight;
      ctx.fill(silhouette);
    }
    drawForelegRim(ctx, leg, rimLight);
    ctx.translate(paw.x, paw.y);
    ctx.rotate(angle - Math.PI / 2);
    ctx.strokeStyle = whisker;
    ctx.lineWidth = 1.05;
    ctx.globalAlpha = clamp((paw.y - start.y) / 90, 0.12, 0.36);
    ctx.beginPath();
    for (const offset of [-4.3, 3.9]) {
      ctx.moveTo(offset, 6);
      ctx.quadraticCurveTo(offset + 0.5, 3.6, offset, 2);
    }
    ctx.stroke();
    ctx.restore();
  }
}
