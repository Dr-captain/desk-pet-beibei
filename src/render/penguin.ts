import { clamp, lerp } from "../core/mathx";
import { CLOSED_LID_THRESHOLD, type Pose } from "../pet/types";
import { PENGUIN } from "../scene/layout";
import { headFrame, projectedPath, type Curve, type Point, type Project } from "./head-frame";
import { clipToDeskProps, fillEllipse } from "./path";

type Side = -1 | 1;

const CAP_OUTLINE: Curve[] = [
  [31, -60, 51, -45, 57, -21],
  [64, 2, 62, 26, 42, 40],
  [21, 54, -25, 55, -47, 36],
  [-64, 21, -63, -4, -56, -24],
  [-49, -48, -26, -59, 0, -59],
];

const FACE_PATCH: Curve[] = [
  [-8, -11, -11, -28, -25, -29],
  [-41, -31, -53, -14, -53, 10],
  [-54, 29, -45, 41, -28, 45],
  [-18, 48, -9, 48, 0, 47],
  [9, 48, 18, 48, 28, 45],
  [45, 41, 54, 29, 53, 10],
  [53, -14, 41, -31, 25, -29],
  [11, -28, 8, -11, 0, -11],
];

interface Flipper {
  outline: Path2D;
  color: CanvasGradient;
}

function makeFlipper(ctx: CanvasRenderingContext2D, pose: Pose, side: Side): Flipper {
  const target = side === -1 ? pose.left : pose.right;
  const mount = side === -1 ? PENGUIN.mountLeft : PENGUIN.mountRight;
  const x = mount.x + pose.trunk.x * 0.94;
  const y = mount.y + pose.trunk.y * 0.76 + pose.breath;
  const dx = target.x - x;
  const dy = target.y - y;
  const distance = Math.max(1, Math.hypot(dx, dy));
  const nx = dy / distance;
  const ny = -dx / distance;
  const bend = side * lerp(10, 4, clamp((distance - 46) / 100, 0, 1));
  const point = (t: number, across: number): Point => [
    x + dx * t + nx * across,
    y + dy * t + ny * across,
  ];

  const outline = new Path2D();
  outline.moveTo(...point(-0.16, 11));
  outline.bezierCurveTo(...point(0.18, 19 + bend), ...point(0.66, 13 + bend), ...point(0.89, 7));
  outline.bezierCurveTo(...point(0.99, 7), ...point(1.05, 4), ...point(1.05, 0));
  outline.quadraticCurveTo(...point(1.05, -6), ...point(0.92, -6));
  outline.bezierCurveTo(...point(0.74, -9 + bend), ...point(0.29, -18 + bend), ...point(-0.08, -12));
  outline.quadraticCurveTo(...point(-0.24, 0), ...point(-0.16, 11));
  outline.closePath();

  const color = ctx.createLinearGradient(
    Math.min(x, target.x) - 8, Math.min(y, target.y) - 8,
    Math.max(x, target.x) + 9, Math.max(y, target.y) + 9,
  );
  color.addColorStop(0, "#8698a6");
  color.addColorStop(0.44, "#61798d");
  color.addColorStop(1, "#35495f");
  return { outline, color };
}

function paintFlippers(ctx: CanvasRenderingContext2D, flippers: readonly Flipper[]) {
  for (const { outline, color } of flippers) {
    ctx.fillStyle = color;
    ctx.fill(outline);
  }
}

function bodyPath(x: number, shoulder: number, bottom: number): Path2D {
  const body = new Path2D();
  body.moveTo(x + 4, shoulder - 30);
  body.bezierCurveTo(x + 38, shoulder - 30, x + 60, shoulder - 5, x + 66, shoulder + 27);
  body.bezierCurveTo(x + 76, shoulder + 63, x + 57, bottom - 6, x + 37, bottom - 1);
  body.bezierCurveTo(x + 13, bottom + 5, x - 17, bottom + 6, x - 39, bottom - 3);
  body.bezierCurveTo(x - 65, bottom - 12, x - 75, shoulder + 53, x - 64, shoulder + 22);
  body.bezierCurveTo(x - 58, shoulder - 5, x - 35, shoulder - 30, x + 4, shoulder - 30);
  body.closePath();
  return body;
}

function paintFeet(ctx: CanvasRenderingContext2D, x: number, y: number) {
  const apricot = ctx.createLinearGradient(x - 28, y - 10, x - 23, y + 9);
  apricot.addColorStop(0, "#f7c590");
  apricot.addColorStop(0.55, "#e6a775");
  apricot.addColorStop(1, "#b97555");

  ctx.save();
  ctx.strokeStyle = "#a96f55";
  ctx.lineWidth = 1.15;
  ctx.lineCap = "round";
  for (const side of [-1, 1] as const) {
    const offset = x + side * 36;
    const foot = new Path2D();
    foot.moveTo(offset - 13, y - 10);
    foot.quadraticCurveTo(offset - 17, y - 1, offset - 16, y + 3);
    foot.quadraticCurveTo(offset - 13, y + 9, offset - 6, y + 6);
    foot.quadraticCurveTo(offset - 3, y + 10, offset + 3, y + 7);
    foot.quadraticCurveTo(offset + 8, y + 10, offset + 13, y + 5);
    foot.quadraticCurveTo(offset + 18, y + 3, offset + 11, y - 10);
    foot.closePath();
    ctx.fillStyle = apricot;
    ctx.fill(foot);

    ctx.beginPath();
    ctx.moveTo(offset - 6, y + 1);
    ctx.quadraticCurveTo(offset - 5, y + 3, offset - 6, y + 5);
    ctx.moveTo(offset + 4, y + 2);
    ctx.quadraticCurveTo(offset + 5, y + 4, offset + 4, y + 6);
    ctx.stroke();
  }
  ctx.restore();
}

function paintEyes(ctx: CanvasRenderingContext2D, project: Project, pose: Pose): void {
  const closed = clamp(pose.closed, 0, 1);
  const ink = ctx.createLinearGradient(0, project(0, -10, 25).y, 0, project(0, 14, 25).y);
  ink.addColorStop(0, "#182437");
  ink.addColorStop(0.58, "#253347");
  ink.addColorStop(1, "#45586b");

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineWidth = 2.1;
  ctx.strokeStyle = "#4b4c59";
  const width = 9.3;
  const height = 11.2 * (1 - closed);
  for (const side of [-1, 1] as const) {
    const eye = project(side * 24 + pose.gaze.x * 0.46, 2 + pose.gaze.y * 0.32, 25);
    if (closed >= CLOSED_LID_THRESHOLD) {
      ctx.beginPath();
      ctx.moveTo(eye.x - width * 0.83, eye.y);
      ctx.quadraticCurveTo(eye.x, eye.y + 6, eye.x + width * 0.83, eye.y);
      ctx.stroke();
      continue;
    }

    const tilt = side * 0.12;
    fillEllipse(ctx, eye.x, eye.y, width, height, ink, tilt);
    fillEllipse(ctx, eye.x - 2.7, eye.y - height * 0.37, 2.8, height * 0.24, "#fff7e8", tilt);
    fillEllipse(ctx, eye.x + 3, eye.y + height * 0.39, 1.25, height * 0.12, "#b5d2df", tilt);
  }
  ctx.restore();
}

function paintBill(ctx: CanvasRenderingContext2D, project: Project): void {
  const bill = projectedPath(project, [-10, 19], [
    [-7, 13, 7, 13, 10, 19],
    [12, 23, 6, 31, 1, 33],
    [-4, 34, -12, 24, -10, 19],
  ], 30);
  const top = project(-4, 15, 30);
  const tip = project(3, 32, 30);
  const apricot = ctx.createLinearGradient(top.x, top.y, tip.x, tip.y);
  apricot.addColorStop(0, "#ffdb9e");
  apricot.addColorStop(0.49, "#eeb47b");
  apricot.addColorStop(0.65, "#d99161");
  apricot.addColorStop(1, "#b97153");
  ctx.fillStyle = apricot;
  ctx.fill(bill);
  const shine = project(-3, 18, 30);
  fillEllipse(ctx, shine.x, shine.y, 3.7, 1.35, "#fff0c5", -0.19);
}

function paintFace(ctx: CanvasRenderingContext2D, pose: Pose) {
  const headX = PENGUIN.headX + pose.headLean.x + pose.turn * 1.35;
  const headY = PENGUIN.headY + pose.headLean.y + pose.breath;
  const frame = headFrame(pose.headYaw, pose.headPitch);
  const project: Project = (x, y, z) => {
    const p = frame.project(x, y, z);
    return { x: p.x + headX, y: p.y + headY };
  };

  const cap = projectedPath(project, [0, -59], CAP_OUTLINE);
  const capColor = ctx.createLinearGradient(headX - 45, headY - 55, headX + 43, headY + 45);
  capColor.addColorStop(0, "#657b8b");
  capColor.addColorStop(0.43, "#394f66");
  capColor.addColorStop(1, "#202e43");
  ctx.fillStyle = capColor;
  ctx.fill(cap);

  const crown = project(-26, -38, 9);
  const capLight = ctx.createRadialGradient(crown.x, crown.y, 1, crown.x, crown.y, 44);
  capLight.addColorStop(0, "#f4e3cd33");
  capLight.addColorStop(1, "#f4e3cd00");
  ctx.fillStyle = capLight;
  ctx.fill(cap);

  ctx.save();
  ctx.clip(cap);
  const face = projectedPath(project, [0, -11], FACE_PATCH, 12);
  const cream = ctx.createLinearGradient(headX - 25, headY - 29, headX + 28, headY + 51);
  cream.addColorStop(0, "#fff7e8");
  cream.addColorStop(0.58, "#f4e7d6");
  cream.addColorStop(1, "#c6c3c0");
  ctx.fillStyle = cream;
  ctx.fill(face);

  // 暖色只落在面罩内，转头时不会浮到外侧的深色羽毛上。
  ctx.clip(face);
  for (const side of [-1, 1] as const) {
    const cheek = project(side * 34, 19, 20);
    const warmth = ctx.createRadialGradient(cheek.x, cheek.y, 0, cheek.x, cheek.y, 14);
    warmth.addColorStop(0, "#eaa48869");
    warmth.addColorStop(1, "#eaa48800");
    fillEllipse(ctx, cheek.x, cheek.y, 14, 10, warmth, side * 0.17);
  }
  ctx.restore();

  paintEyes(ctx, project, pose);
  paintBill(ctx, project);
}

export function drawPenguin(ctx: CanvasRenderingContext2D, pose: Pose): readonly Flipper[] {
  const x = PENGUIN.centerX + pose.trunk.x;
  const shoulder = PENGUIN.shoulderY + pose.trunk.y * 0.8 + pose.breath;
  const bottom = PENGUIN.feetY + pose.trunk.y * 0.18;
  const flippers = [makeFlipper(ctx, pose, -1), makeFlipper(ctx, pose, 1)];

  paintFeet(ctx, x, bottom);
  paintFlippers(ctx, flippers);

  const body = bodyPath(x, shoulder, bottom - 4);
  const down = ctx.createLinearGradient(x - 54, shoulder - 14, x + 52, bottom);
  down.addColorStop(0, "#91a5af");
  down.addColorStop(0.48, "#71889a");
  down.addColorStop(1, "#4f657a");
  ctx.fillStyle = down;
  ctx.fill(body);

  const bibHeight = bottom - shoulder;
  const bib = new Path2D();
  bib.moveTo(x - 3, shoulder - 4);
  bib.bezierCurveTo(x + 24, shoulder - 6, x + 40, shoulder + 20, x + 47, shoulder + 43);
  bib.bezierCurveTo(x + 58, shoulder + 73, x + 39, bottom - 12, x + 16, bottom - 10);
  bib.bezierCurveTo(x - 5, bottom - 7, x - 32, bottom - 9, x - 42, bottom - 22);
  bib.bezierCurveTo(x - 61, bottom - 47, x - 37, shoulder - 7, x - 3, shoulder - 4);
  bib.closePath();
  const cream = ctx.createRadialGradient(x - 12, shoulder + bibHeight * 0.42, 5, x - 7, shoulder + bibHeight * 0.47, 64);
  cream.addColorStop(0, "#fff4e3");
  cream.addColorStop(0.65, "#ecdcc9");
  cream.addColorStop(1, "#b6b7ba");
  ctx.fillStyle = cream;
  ctx.fill(bib);

  const neck = ctx.createRadialGradient(x - 4, shoulder - 16, 3, x - 2, shoulder - 14, 51);
  neck.addColorStop(0, "#1d2a427a");
  neck.addColorStop(1, "#1d2a4200");
  ctx.fillStyle = neck;
  ctx.fill(body);

  paintFace(ctx, pose);
  return flippers;
}

export function drawPenguinFlippers(
  ctx: CanvasRenderingContext2D,
  flippers: readonly Flipper[],
  boardTop: number,
  pose: Pose,
): void {
  ctx.save();
  clipToDeskProps(ctx, boardTop, pose.mouse.y);
  paintFlippers(ctx, flippers);
  ctx.restore();
}
