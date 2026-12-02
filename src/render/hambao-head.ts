import { clamp } from "../core/mathx";
import { CLOSED_LID_THRESHOLD, type Pose } from "../pet/types";
import { DOG } from "../scene/layout";
import { drawFaceTexture } from "./coat-texture";
import { headFrame, projectedPath, type Curve, type Project } from "./head-frame";
import { fillEllipse } from "./path";

type Side = -1 | 1;

const SKULL: Curve[] = [
  [19, -65, 37, -56, 46, -40],
  [55, -25, 56, -7, 51, 8],
  [48, 18, 42, 23, 38, 33],
  [34, 45, 31, 52, 20, 55],
  [8, 60, -9, 59, -20, 55],
  [-32, 51, -35, 42, -39, 30],
  [-44, 20, -52, 12, -54, -3],
  [-57, -21, -51, -43, -38, -52],
  [-28, -60, -15, -63, -2, -62],
];

function linear(ctx: CanvasRenderingContext2D, project: Project,
  fromX: number, fromY: number, toX: number, toY: number, depth = 0): CanvasGradient {
  const a = project(fromX, fromY, depth);
  const b = project(toX, toY, depth);
  return ctx.createLinearGradient(a.x, a.y, b.x, b.y);
}

// 柔和的阴影塑造眼窝和鼻梁，围绕投影后的部位中心移动。
function wash(ctx: CanvasRenderingContext2D, project: Project, x: number, y: number, depth: number,
  rx: number, ry: number, ink: string, rotation = 0): void {
  const at = project(x, y, depth);
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.rotate(rotation);
  ctx.scale(rx, ry);
  const soft = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  soft.addColorStop(0, ink);
  soft.addColorStop(1, ink.slice(0, 7) + "00");
  ctx.fillStyle = soft;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function drawEar(ctx: CanvasRenderingContext2D, project: Project, pose: Pose, side: Side): void {
  const pivot = 40;
  const drop = clamp((side === -1 ? pose.earLeft : -pose.earRight) * 0.014, -0.13, 0.13);
  const cos = Math.cos(drop);
  const sin = Math.sin(drop);
  const ear: Project = (x, y, z) => {
    const dx = x - pivot;
    const dy = y + 45;
    return project(side * (pivot + dx * cos - dy * sin),
      -45 + dx * sin + dy * cos + (side === 1 ? 2 : 0), z);
  };

  // 前折的耳瓣下露出一道深褐色褶皱。
  const fold = linear(ctx, ear, 43, -47, 68, -13);
  fold.addColorStop(0, "#6c5547");
  fold.addColorStop(1, "#b19679");
  ctx.fillStyle = fold;
  ctx.fill(projectedPath(ear, [36, -49], [
    [43, -56, 63, -51, 74, -36], [71, -23, 67, -14, 60, -10],
    [51, -11, 44, -23, 44, -32], [42, -41, 40, -45, 36, -49],
  ], -3));

  const flap = projectedPath(ear, [36, -50], [
    [46, -57, 67, -51, 77, -43],
    [82, -40, 83, -36, 81, -31],
    [77, -23, 70, -16, 65, -8],
    [62, -5, 58, -9, 56, -14],
    [51, -23, 49, -36, 43, -43],
    [41, -47, 38, -49, 36, -50],
  ], 2);
  const tan = linear(ctx, ear, 49, -53, 65, -7);
  tan.addColorStop(0, "#e0c4a1");
  tan.addColorStop(0.38, "#c7a580");
  tan.addColorStop(0.83, "#b08c6b");
  tan.addColorStop(1, "#c3a482");
  ctx.fillStyle = tan;
  ctx.fill(flap);
  ctx.save();
  ctx.clip(flap);
  drawFaceTexture(ctx, project, false);
  ctx.restore();
}

function drawEye(ctx: CanvasRenderingContext2D, project: Project, pose: Pose, side: Side): void {
  const at = project(side * 24.5, -10, 21);
  const scaleX = 1 - Math.max(0, -side * pose.headYaw) * 0.27;
  const closed = clamp(pose.closed, 0, 1);
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.rotate(-0.12 * side + pose.headYaw * 0.09);
  ctx.scale(scaleX, 1);
  if (closed >= CLOSED_LID_THRESHOLD) {
    ctx.beginPath();
    ctx.moveTo(-9.2, 0);
    ctx.quadraticCurveTo(0, 5.5, 9.1, -0.5);
    ctx.strokeStyle = "#4b4038";
    ctx.lineWidth = 1.85;
    ctx.stroke();
  } else {
    ctx.translate(0, 1.7 * closed);
    ctx.scale(1, 1 - closed);
    const eye = new Path2D();
    eye.moveTo(-10.7, 1.4);
    eye.bezierCurveTo(-9.3, -5.3, -5.4, -9.6, 0.7, -9.4);
    eye.bezierCurveTo(6.9, -9.4, 10.3, -5.2, 10.9, 0.2);
    eye.bezierCurveTo(6.3, 7.5, -3.5, 8.6, -10.7, 1.4);
    ctx.fillStyle = "#796a5b";
    ctx.fill(eye);
    ctx.strokeStyle = "#483d35";
    ctx.lineWidth = 1.35;
    ctx.stroke(eye);
    ctx.clip(eye);
    const px = clamp(pose.gaze.x * 0.47, -3.4, 3.4);
    const py = clamp(pose.gaze.y * 0.36, -2.3, 2.3) - 0.7;
    const iris = ctx.createLinearGradient(0, -8, 0, 8);
    iris.addColorStop(0, "#382d25");
    iris.addColorStop(0.60, "#69503c");
    iris.addColorStop(1, "#ad8355");
    fillEllipse(ctx, px, py, 8.1, 8.4, iris);
    fillEllipse(ctx, px, py - 0.4, 4.65, 5.5, "#251f20");
    fillEllipse(ctx, px - 2.2, py - 3.1, 1.85, 1.55, "#fff6dd");
    fillEllipse(ctx, px + 2.4, py + 2.7, 0.65, 0.65, "#e9d1ae");
  }
  ctx.restore();
}

function drawMuzzle(ctx: CanvasRenderingContext2D, project: Project, pose: Pose): void {
  const happy = pose.sleeping || pose.privacy || pose.paused ? 0 : clamp(pose.petting, 0, 1);
  const open = happy * 12;
  const jaw = linear(ctx, project, -5, 30, 9, 59, 35);
  jaw.addColorStop(0, "#a18f7e");
  jaw.addColorStop(1, "#dfd4c4");
  ctx.fillStyle = jaw;
  ctx.fill(projectedPath(project, [-26, 31], [
    [-24, 49, -14, 56 + open * 0.25, 0, 56 + open * 0.25],
    [16, 56 + open * 0.25, 25, 45, 26, 31],
  ], 35));

  // 抚摸时嘴角略开，露出照片中偏玫瑰色的小舌尖。
  if (open > 0.2) {
    ctx.fillStyle = "#51403d";
    ctx.fill(projectedPath(project, [-23, 37], [
      [-16, 40, 8, 42, 25, 34], [19, 46 + open, -13, 49 + open, -23, 37],
    ], 38));
    const tongue = linear(ctx, project, 1, 41, 2, 49 + open, 39);
    tongue.addColorStop(0, "#986260");
    tongue.addColorStop(1, "#cf8d87");
    ctx.fillStyle = tongue;
    ctx.fill(projectedPath(project, [-9, 42], [
      [-10, 46 + open, -6, 47 + open * 1.3, 0, 47 + open * 1.3],
      [7, 48 + open * 1.25, 11, 45 + open, 11, 41],
    ], 39));
  }

  const muzzle = projectedPath(project, [-13, 3], [
    [-18, 12, -23, 18, -27, 26], [-33, 41, -24, 49, -16, 49],
    [-9, 50, -4, 47, 0, 46], [8, 49, 13, 50, 19, 48],
    [29, 45, 31, 34, 26, 24], [23, 17, 17, 8, 13, 2],
    [7, -4, -7, -5, -13, 3],
  ], 39);
  const muzzleFur = linear(ctx, project, -2, 4, 5, 50, 39);
  muzzleFur.addColorStop(0, "#ede1cf00");
  muzzleFur.addColorStop(0.40, "#e3d5bfcf");
  muzzleFur.addColorStop(0.75, "#dfd2c1");
  muzzleFur.addColorStop(1, "#c3b6a7");
  ctx.fillStyle = muzzleFur;
  ctx.fill(muzzle);
  ctx.save();
  ctx.clip(muzzle);
  wash(ctx, project, 0, 33, 43, 27, 18, "#766a6196");
  drawFaceTexture(ctx, project, false);
  ctx.restore();
  for (const side of [-1, 1] as const) {
    for (const [x, y] of [[15, 35], [20, 33], [20, 40], [24, 36]]) {
      const mark = project(side * x, y, 41);
      fillEllipse(ctx, mark.x, mark.y, 0.82, 0.68, "#7c6d6099");
    }
  }

  const lip = project(0, 46, 41);
  const cleft = project(0, 34, 46);
  ctx.beginPath();
  ctx.moveTo(cleft.x, cleft.y);
  ctx.quadraticCurveTo(lip.x - 0.7, lip.y - 3, lip.x, lip.y);
  for (const side of [-1, 1] as const) {
    const low = project(side * 13, 53, 40);
    const corner = project(side * 25, 41 - happy * 2, 39);
    ctx.moveTo(lip.x, lip.y);
    ctx.quadraticCurveTo(low.x, low.y, corner.x, corner.y);
  }
  ctx.lineWidth = 1.15;
  ctx.strokeStyle = "#665954d0";
  ctx.stroke();

  const nose = projectedPath(project, [-16, 27], [
    [-17, 19, -10, 16, -1, 16],
    [10, 16, 17, 19, 16, 27],
    [16, 32, 10, 36, 4, 38],
    [1, 40, -2, 39, -5, 38],
    [-11, 35, -16, 32, -16, 27]
  ], 48);
  const leather = linear(ctx, project, -6, 15, 4, 39, 48);
  leather.addColorStop(0, "#796765");
  leather.addColorStop(0.36, "#574a49");
  leather.addColorStop(0.73, "#383237");
  leather.addColorStop(1, "#302d2e");
  ctx.fillStyle = leather;
  ctx.fill(nose);
  for (const side of [-1, 1] as const) {
    const half: Project = (x, y, z) => project(side * x, y, z);
    ctx.fillStyle = "#292427";
    ctx.fill(projectedPath(half, [5.5, 30], [
      [6, 26, 10, 25, 13.5, 25],
      [11, 27, 11, 31, 8, 32],
      [6, 33, 5, 32, 5.5, 30]
    ], 48));
  }
}

export function drawHambaoHead(ctx: CanvasRenderingContext2D, pose: Pose): void {
  const frame = headFrame(pose.headYaw, pose.headPitch);
  const headX = DOG.headX + pose.headLean.x + pose.turn * 1.35;
  const headY = DOG.headY + pose.headLean.y + pose.breath;
  const project: Project = (x, y, z) => {
    const p = frame.project(x, y, z);
    return { x: headX + p.x, y: headY + p.y };
  };

  const skull = projectedPath(project, [-2, -62], SKULL);
  const fur = linear(ctx, project, -33, -53, 41, 49);
  fur.addColorStop(0, "#f5ecdd");
  fur.addColorStop(0.40, "#f0e8d9");
  fur.addColorStop(0.72, "#e3d9c8");
  fur.addColorStop(1, "#bcae9c");
  ctx.fillStyle = fur;
  ctx.fill(skull);
  ctx.save();
  ctx.clip(skull);
  for (const side of [-1, 1] as const) {
    wash(ctx, project, side * 25, -8, 17, 19, 21, "#89755ebd", side * -0.21);
    wash(ctx, project, side * 38, -5, 9, 14, 30, "#b6a58a7a", side * 0.16);
    wash(ctx, project, side * 22, -25, 17, 15, 6, "#fcf5dfb8", side * -0.15);
  }
  wash(ctx, project, -2, -8, 15, 12, 46, "#eadbbc9c");
  drawFaceTexture(ctx, project, false);
  ctx.restore();

  drawEar(ctx, project, pose, -1);
  drawEar(ctx, project, pose, 1);
  drawEye(ctx, project, pose, -1);
  drawEye(ctx, project, pose, 1);
  drawMuzzle(ctx, project, pose);
}
