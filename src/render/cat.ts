import { clamp, lerp } from "../core/mathx";
import { CLOSED_LID_THRESHOLD, type Pose } from "../pet/types";
import { CAT, type Pt } from "../scene/layout";
import { headFrame, projectedPath, type Curve, type Point, type Project } from "./head-frame";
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
  [24, -52, 48, -42, 58, -23],
  [63, -8, 68, 0, 73, 5],
  [72, 8, 67, 7, 67, 7],
  [68, 11, 73, 16, 78, 20],
  [77, 23, 71, 24, 68, 24],
  [68, 27, 71, 31, 72, 32],
  [69, 36, 63, 36, 57, 38],
  [49, 48, 28, 55, 7, 57],
  [-18, 60, -45, 53, -59, 41],
  [-63, 39, -68, 39, -73, 35],
  [-70, 33, -67, 29, -67, 26],
  [-72, 26, -78, 24, -79, 21],
  [-74, 18, -69, 12, -68, 8],
  [-71, 8, -74, 8, -75, 5],
  [-69, -6, -67, -15, -59, -25],
  [-46, -44, -25, -49, -4, -48],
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

function drawEar(ctx: CanvasRenderingContext2D, project: Project, pose: Pose, pal: Palette, side: Side): void {
  const animated = earProject(project, pose, side);
  const x = side * 37;
  // 长毛盖住耳根，耳尖比其他猫更向两边伸展。
  const ear: Project = pal.longhair
    ? (px, py, z) => animated(px + side * 6, -29 + (py + 29) * 0.73, z)
    : animated;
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

  if (pal.longhair) {
    const tuft = projectedPath(ear, [x - 12, -40], [
      [x - 3, -46, tip - 5, tipY + 27, tip - 7, tipY + 18],
      [tip + 1, tipY + 29, tip + 1, -46, x + 5, -40],
      [x + 8, -45, x + 8, -49, x + 7, -51],
      [x + 13, -47, x + 14, -41, x + 12, -36],
    ], -5);
    ctx.fillStyle = `${pal.belly}bf`;
    ctx.fill(tuft);
  }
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

function drawTail(ctx: CanvasRenderingContext2D, x: number, y: number, pose: Pose, pal: Palette): void {
  const sway = pose.tail * 0.46;
  const tip = pose.tailTip * 0.68;
  const path = new Path2D();
  path.moveTo(x + 44, y - 17);
  if (pal.longhair) {
    path.bezierCurveTo(x + 77, y - 30, x + 99, y - 15 + sway, x + 113, y - 31 + sway);
    path.bezierCurveTo(x + 127, y - 46 + sway, x + 120, y - 58 + tip, x + 107, y - 51 + tip);
    path.bezierCurveTo(x + 91, y - 44 + tip, x + 85, y - 53 + tip, x + 95, y - 65 + tip);
    path.bezierCurveTo(x + 104, y - 76 + tip, x + 117, y - 82 + tip, x + 130, y - 80 + tip);
    path.bezierCurveTo(x + 151, y - 77 + tip, x + 159, y - 59 + tip, x + 154, y - 40 + sway);
    path.bezierCurveTo(x + 149, y - 15 + sway, x + 124, y + 6, x + 59, y + 5);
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
  fur.addColorStop(0, pal.point?.light ?? (pal.longhair ? pal.fur : pal.furLight));
  fur.addColorStop(0.45, pal.point?.dark ?? pal.fur);
  fur.addColorStop(1, pal.furDark);
  ctx.fillStyle = fur;
  ctx.fill(path);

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

function foreleg(pose: Pose, side: Side): Foreleg {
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

  const shoulderWidth = 22;
  const palm = 14;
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
  path.bezierCurveTo(
    paw.x + nx * palm + Math.cos(angle) * 12,
    paw.y + ny * palm + Math.sin(angle) * 12,
    paw.x - nx * palm + Math.cos(angle) * 12,
    paw.y - ny * palm + Math.sin(angle) * 12,
    ...lowerStart,
  );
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
  const rx = pal.longhair ? 15.1 : 15.8 - 9 * farSide;
  const ry = pal.longhair ? 12.1 : 16.4 - 4.2 * farSide;
  const closed = clamp(pose.closed, 0, 1);

  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.rotate(side * (pal.longhair ? -0.17 : 0.12) + pose.headYaw * 0.1);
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
    ctx.bezierCurveTo(-rx * 0.63, -ry * 1.24, rx * 0.64, -ry * 1.17, rx, -1);
    ctx.bezierCurveTo(rx * 0.63, ry * 1.1, -rx * 0.62, ry * 1.07, -rx, 0);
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
  ctx.lineWidth = pal.longhair ? 1.55 : 1.8;
  ctx.stroke();
  ctx.clip();

  const px = clamp(pose.gaze.x * 0.95 + 0.8, -rx * 0.48, rx * 0.48);
  const py = clamp(pose.gaze.y * 0.78 - 1.1, -ry * 0.36, ry * 0.36);
  if (pal.longhair) {
    fillEllipse(ctx, px, py, rx * 0.58, ry * 0.86, pal.pupil);
    fillEllipse(ctx, px - 2.8, py - 3.6, 1.9, 1.6, "#fff8ec");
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
  // 叠加柔光，面部毛色沿鼻梁和脸颊扩散到周围的银灰原色。
  blendFur(ctx, project(-2, -28, 12), 28, 25, pal.furDark, 0.34);
  blendFur(ctx, project(0, 4, 19), 17, 30, pal.furDark, 0.67);
  for (const side of [-1, 1] as const) {
    blendFur(ctx, project(side * 52, 25, 9), 39, 33, pal.belly, 0.93);
    blendFur(ctx, project(side * 33, -14, 15), 24, 10, pal.furLight, 0.52);

    ctx.fillStyle = `${pal.rimLight}45`;
    ctx.fill(projectedPath(project, [side * 36, 17], [
      [side * 42, 10, side * 51, 9, side * 63, 9],
      [side * 51, 12, side * 42, 16, side * 36, 17],
    ], 9));
    ctx.fill(projectedPath(project, [side * 39, 30], [
      [side * 47, 26, side * 54, 25, side * 70, 26],
      [side * 58, 28, side * 46, 31, side * 39, 30],
    ], 9));
  }
}

function drawFace(ctx: CanvasRenderingContext2D, project: Project, pose: Pose, pal: Palette): void {
  ctx.save();
  const muzzle = projectedPath(project, [0, 17], MUZZLE, 19);
  const top = project(-11, 20, 19);
  const bottom = project(14, 48, 19);
  const cheek = ctx.createLinearGradient(top.x, top.y, bottom.x, bottom.y);
  cheek.addColorStop(0, pal.stripe ? pal.muzzle : `${pal.muzzle}${pal.longhair ? "bc" : "a6"}`);
  cheek.addColorStop(1, pal.stripe ? pal.belly : `${pal.muzzle}12`);
  ctx.fillStyle = cheek;
  ctx.fill(muzzle);

  drawEye(ctx, project, pose, pal, -1);
  drawEye(ctx, project, pose, pal, 1);

  ctx.strokeStyle = pal.whisker;
  ctx.lineWidth = 1.1;
  ctx.globalAlpha *= 0.68;
  const whiskerSpan = pal.longhair ? 84 : 69;
  for (const side of [-1, 1] as const) {
    for (let i = 0; i < 3; i += 1) {
      const from = project(side * (27 + i), 22 + i * 4.4, 24);
      const middle = project(side * 44, 19 + i * 7.4, 18);
      const to = project(side * (whiskerSpan - i * 4), 17 + i * 11, 10);
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.quadraticCurveTo(middle.x, middle.y, to.x, to.y);
      ctx.stroke();
    }
    const spot = project(side * 20, 25, 25);
    fillEllipse(ctx, spot.x, spot.y, 1.15, 1.15, pal.whisker);
  }
  ctx.restore();

  const noseProject: Project = pal.longhair ? (x, y, z) => project(x * 0.84, y, z) : project;
  const nose = projectedPath(noseProject, [-6.4, 16.5], [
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
  const frame = headFrame(pose.headYaw, pose.headPitch);
  const project: Project = (px, py, z) => {
    const p = frame.project(px, py, z);
    return { x: headX + p.x, y: headY + p.y };
  };
  drawEar(ctx, project, pose, pal, -1);
  drawEar(ctx, project, pose, pal, 1);

  const head = projectedPath(project, [-4, -48], pal.longhair ? LONGHAIR_HEAD : HEAD);
  const top = project(-31, -29, 4);
  const middle = project(1, 7, 5);
  const fur = ctx.createRadialGradient(top.x, top.y, 5, middle.x, middle.y, 86);
  fur.addColorStop(0, pal.furLight);
  fur.addColorStop(0.63, pal.fur);
  fur.addColorStop(1, pal.furDark);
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
  ruff.moveTo(x - 33, y - 18);
  ruff.bezierCurveTo(x - 17, y - 26, x + 15, y - 26, x + 32, y - 18);
  ruff.bezierCurveTo(x + 49, y - 10, x + 52, y + 5, x + 63, y + 14);
  ruff.quadraticCurveTo(x + 61, y + 18, x + 55, y + 17);
  ruff.bezierCurveTo(x + 57, y + 27, x + 60, y + 32, x + 62, y + 36);
  ruff.quadraticCurveTo(x + 60, y + 38, x + 52, y + 35);
  ruff.bezierCurveTo(x + 32, y + 72, x - 31, y + 73, x - 52, y + 36);
  ruff.quadraticCurveTo(x - 58, y + 38, x - 62, y + 36);
  ruff.bezierCurveTo(x - 58, y + 28, x - 57, y + 26, x - 55, y + 18);
  ruff.quadraticCurveTo(x - 63, y + 20, x - 67, y + 16);
  ruff.bezierCurveTo(x - 53, y + 6, x - 52, y - 9, x - 33, y - 18);
  ruff.closePath();
  return ruff;
}

function drawLonghairChest(
  ctx: CanvasRenderingContext2D, silhouette: Path2D, x: number, y: number, pal: Palette,
): void {
  ctx.save();
  ctx.clip(silhouette);
  blendFur(ctx, { x: x - 7, y: y + 14 }, 75, 72, pal.belly, 0.89);
  blendFur(ctx, { x: x - 18, y: y + 25 }, 38, 43, pal.belly, 0.32);
  blendFur(ctx, { x: x + 28, y: y + 29 }, 34, 39, pal.belly, 0.23);

  // 几缕浅色绒毛从下巴自然垂落，末端融进胸口。
  const strands = ctx.createLinearGradient(x, y + 10, x, y + 66);
  strands.addColorStop(0, `${pal.rimLight}00`);
  strands.addColorStop(0.52, `${pal.rimLight}75`);
  strands.addColorStop(1, `${pal.rimLight}00`);
  ctx.fillStyle = strands;
  for (const [offset, bend, length] of [[-24, 8, 50], [-9, -2, 63], [12, -7, 60], [28, -8, 45]]) {
    ctx.beginPath();
    ctx.moveTo(x + offset - 6, y + 11);
    ctx.bezierCurveTo(x + offset - 8, y + 28, x + offset + bend - 7, y + length - 9, x + offset + bend, y + length);
    ctx.bezierCurveTo(x + offset + bend - 2, y + length - 13, x + offset + 3, y + 24, x + offset + 4, y + 12);
    ctx.fill();
  }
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

  const body = bodyPath(x, shoulder, bottom, pose.mouseReach * 8);
  const legs: [Foreleg, Foreleg] = [foreleg(pose, -1), foreleg(pose, 1)];
  drawTail(ctx, CAT.centerX + 4 + pose.trunk.x * 0.36, bottom - 3, pose, pal);

  // 躯干和前腿共用一层底色，肩部相交的边缘不会露出来。
  const silhouette = new Path2D();
  silhouette.addPath(body);
  if (pal.longhair) silhouette.addPath(longhairRuffPath(x - 6, shoulder));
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

  if (pal.longhair) drawLonghairChest(ctx, silhouette, x - 6, shoulder, pal);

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
  clipToDeskProps(ctx, boardTop, pose.mouse.y);
  ctx.fillStyle = cat.fur;
  for (const leg of cat.legs) ctx.fill(leg.silhouette);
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
