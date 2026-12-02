import { clamp, lerp } from "../core/mathx";
import { CLOSED_LID_THRESHOLD, type Pose } from "../pet/types";
import { PENGUIN } from "../scene/layout";
import { logVisual } from "./diagnostics";
import { headFrame, projectedPath, type Curve, type Point, type Project } from "./head-frame";
import { clipToDeskProps, fillEllipse } from "./path";

type Side = -1 | 1;

const CAP_OUTLINE: Curve[] = [
  [13, -59, 28, -56, 38, -48],
  [54, -38, 59, -20, 59, -8],
  [60, 2, 61, 9, 64, 15],
  [63, 16, 61, 16, 59, 15],
  [58, 20, 58, 23, 60, 25],
  [58, 25, 56, 25, 55, 24],
  [48, 39, 29, 48, 7, 50],
  [-17, 53, -42, 47, -54, 31],
  [-57, 31, -59, 30, -60, 29],
  [-59, 26, -58, 23, -58, 21],
  [-61, 22, -63, 21, -64, 20],
  [-61, 14, -61, 7, -61, 0],
  [-63, -27, -47, -50, -24, -55],
  [-28, -59, -30, -61, -35, -63],
  [-26, -66, -19, -62, -12, -58],
  [-16, -65, -16, -70, -26, -74],
  [-13, -73, -5, -67, 0, -59],
];

const FACE_PATCH: Curve[] = [
  [-9, -7, -12, -25, -29, -25],
  [-42, -26, -51, -14, -54, 3],
  [-56, 13, -55, 17, -58, 22],
  [-56, 22, -53, 22, -51, 21],
  [-49, 37, -27, 48, -7, 48],
  [16, 50, 44, 44, 51, 24],
  [54, 25, 55, 25, 57, 24],
  [54, 17, 54, 10, 54, 5],
  [52, -14, 43, -27, 28, -26],
  [13, -26, 7, -8, 0, -8],
];

interface Flipper {
  outline: Path2D;
  leadingEdge: Path2D;
  color: CanvasGradient;
  reflectedLight: CanvasGradient;
}

let downTexture: HTMLCanvasElement | null | undefined;

export function hasDownTexture(): boolean {
  return Boolean(downTexture);
}

// 每簇绒羽由两笔短弧组成。固定取样和缓存让纹理跟随身体，呼吸时不会闪烁。
function drawDownTexture(ctx: CanvasRenderingContext2D): void {
  if (downTexture === undefined) {
    const startedAt = performance.now();
    logVisual("feather-texture-building", { breed: "penguin" });
    const canvas = document.createElement("canvas");
    canvas.width = 420;
    canvas.height = 420;
    const down = canvas.getContext("2d");
    if (down) {
      down.setTransform(3, 0, 0, 3, 210, 210);
      let seed = 1201;
      const next = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 0x100000000;
      };
      for (const ink of ["#4c5e6819", "#fff6df32"]) {
        down.fillStyle = ink;
        down.beginPath();
        for (let i = 0; i < 610; i++) {
          const x = next() * 140 - 70;
          const y = next() * 140 - 70;
          const fall = 2 + next() * 3.7;
          const drift = x * fall / 92 + next() - 0.5;
          const tipX = x + drift;
          const tipY = y + fall;
          down.moveTo(x - 1.1, y);
          down.quadraticCurveTo(x - 0.7, y + fall * 0.63, tipX, tipY);
          down.quadraticCurveTo(x + 1.3, y + fall * 0.65, x + 1.6, y + 1);
          down.quadraticCurveTo(x + 1, y + fall * 0.91, tipX, tipY + 0.55);
          down.quadraticCurveTo(x - 1.2, y + fall * 0.76, x - 1.1, y);
        }
        down.fill();
      }
    }
    downTexture = down ? canvas : null;
    logVisual(down ? "feather-texture-ready" : "feather-texture-fallback", {
      breed: "penguin", elapsedMs: Math.round(performance.now() - startedAt),
    }, down ? "info" : "warn");
  }
  if (downTexture) ctx.drawImage(downTexture, -70, -70, 140, 140);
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
  outline.moveTo(...point(-0.13, side * 10));
  outline.bezierCurveTo(...point(0.12, side * 23 + bend), ...point(0.62, side * 15 + bend), ...point(0.91, side * 7));
  outline.quadraticCurveTo(...point(1.08, side * 2), ...point(1.03, -side * 2));
  outline.bezierCurveTo(...point(0.85, -side * 8), ...point(0.61, -side * 11 + bend), ...point(0.39, -side * 14 + bend));
  outline.bezierCurveTo(...point(0.12, -side * 19), ...point(-0.27, -side * 10), ...point(-0.13, side * 10));
  outline.closePath();

  // 窄羽缘沿肩膀到鳍尖的方向收束，伸向鼠标时和外轮廓一起转动。
  const leadingEdge = new Path2D();
  leadingEdge.moveTo(...point(0.02, side * 5));
  leadingEdge.bezierCurveTo(...point(0.19, side * 21 + bend), ...point(0.61, side * 15 + bend), ...point(0.94, side * 4));
  leadingEdge.bezierCurveTo(...point(0.69, side * 11 + bend), ...point(0.31, side * 10 + bend), ...point(0.02, side * 5));
  leadingEdge.closePath();

  const color = ctx.createLinearGradient(x, y, target.x, target.y);
  color.addColorStop(0, "#7792a1");
  color.addColorStop(0.45, "#536f83");
  color.addColorStop(1, "#2d455b");
  const reflectedLight = ctx.createLinearGradient(x, y, target.x, target.y);
  reflectedLight.addColorStop(0, "#d1dfe000");
  reflectedLight.addColorStop(0.51, "#adc4cd86");
  reflectedLight.addColorStop(1, "#9cb7c52a");
  return { outline, leadingEdge, color, reflectedLight };
}

function paintFlippers(ctx: CanvasRenderingContext2D, flippers: readonly Flipper[]) {
  for (const { outline, leadingEdge, color, reflectedLight } of flippers) {
    ctx.fillStyle = color;
    ctx.fill(outline);
    ctx.fillStyle = reflectedLight;
    ctx.fill(leadingEdge);
  }
}

function bodyPath(x: number, shoulder: number, bottom: number): Path2D {
  const body = new Path2D();
  body.moveTo(x + 3, shoulder - 32);
  body.bezierCurveTo(x + 26, shoulder - 32, x + 46, shoulder - 20, x + 52, shoulder - 2);
  body.bezierCurveTo(x + 57, shoulder + 12, x + 61, shoulder + 21, x + 69, shoulder + 31);
  body.quadraticCurveTo(x + 66, shoulder + 32, x + 63, shoulder + 29);
  body.bezierCurveTo(x + 75, shoulder + 60, x + 71, bottom - 10, x + 44, bottom - 1);
  body.bezierCurveTo(x + 23, bottom + 7, x - 14, bottom + 7, x - 38, bottom);
  body.bezierCurveTo(x - 64, bottom - 7, x - 75, bottom - 30, x - 66, shoulder + 41);
  body.quadraticCurveTo(x - 69, shoulder + 44, x - 71, shoulder + 43);
  body.bezierCurveTo(x - 62, shoulder + 26, x - 61, shoulder + 12, x - 49, shoulder - 5);
  body.bezierCurveTo(x - 39, shoulder - 24, x - 19, shoulder - 32, x + 3, shoulder - 32);
  body.closePath();
  return body;
}

function paintBreast(ctx: CanvasRenderingContext2D, x: number, shoulder: number, bottom: number): void {
  ctx.save();
  ctx.translate(x, shoulder);
  ctx.scale(1, (bottom - shoulder) / 98);
  // 浅色胸羽从喉部一直垂到腹底，两侧羽缘逐渐并入蓝灰色的背羽。
  ctx.beginPath();
  ctx.moveTo(-28, -20);
  ctx.bezierCurveTo(-26, -3, -35, 12, -44, 22);
  ctx.quadraticCurveTo(-41, 23, -38, 20);
  ctx.bezierCurveTo(-39, 34, -51, 45, -53, 58);
  ctx.bezierCurveTo(-59, 78, -39, 93, -18, 95);
  ctx.bezierCurveTo(2, 100, 28, 97, 43, 88);
  ctx.bezierCurveTo(56, 80, 60, 68, 55, 53);
  ctx.quadraticCurveTo(53, 40, 45, 31);
  ctx.quadraticCurveTo(49, 33, 50, 32);
  ctx.bezierCurveTo(37, 19, 32, 2, 25, -18);
  ctx.closePath();
  const down = ctx.createRadialGradient(-14, 29, 3, -5, 38, 73);
  down.addColorStop(0, "#fff9e9");
  down.addColorStop(0.58, "#f2e9d8");
  down.addColorStop(0.85, "#d6d5c9");
  down.addColorStop(1, "#abbac0");
  ctx.fillStyle = down;
  ctx.fill();

  // 短弧留出羽片的浅色绒尖，随呼吸和躯干一起伸缩。
  ctx.beginPath();
  ctx.moveTo(-29, 26);
  ctx.quadraticCurveTo(-25, 36, -16, 39);
  ctx.quadraticCurveTo(-25, 38, -29, 26);
  ctx.moveTo(-9, 51);
  ctx.quadraticCurveTo(-4, 58, 3, 59);
  ctx.quadraticCurveTo(0, 61, -2, 61);
  ctx.quadraticCurveTo(-8, 58, -9, 51);
  ctx.moveTo(16, 33);
  ctx.quadraticCurveTo(25, 31, 29, 23);
  ctx.quadraticCurveTo(27, 33, 16, 36);
  ctx.moveTo(30, 59);
  ctx.quadraticCurveTo(42, 55, 45, 45);
  ctx.quadraticCurveTo(43, 56, 34, 61);
  ctx.fillStyle = "#99a8a94f";
  ctx.fill();
  ctx.restore();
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
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineWidth = 2.1;
  ctx.strokeStyle = "#35434b";
  const width = 9.8;
  const height = 10.8;
  for (const side of [-1, 1] as const) {
    const eye = project(side * 24, 2, 25);
    if (closed >= CLOSED_LID_THRESHOLD) {
      ctx.beginPath();
      ctx.moveTo(eye.x - width * 0.83, eye.y);
      ctx.quadraticCurveTo(eye.x, eye.y + 6, eye.x + width * 0.83, eye.y);
      ctx.stroke();
      continue;
    }

    ctx.save();
    ctx.translate(eye.x, eye.y);
    ctx.rotate(-side * 0.07);
    ctx.scale(1, 1 - closed);
    const iris = ctx.createLinearGradient(0, -height, 0, height);
    iris.addColorStop(0, "#253544");
    iris.addColorStop(0.55, "#4d4a46");
    iris.addColorStop(1, "#a17e55");
    fillEllipse(ctx, 0, 0.9, width + 0.85, height + 1.05, "#67737a45");
    fillEllipse(ctx, 0, 0, width, height, iris);
    ctx.clip();
    const px = clamp(pose.gaze.x * 0.48, -3.6, 3.6);
    const py = clamp(pose.gaze.y * 0.36, -2.2, 2.2);
    fillEllipse(ctx, px, py - 0.5, 7.3, 8.3, "#1d2b39");
    fillEllipse(ctx, px - 2.45, py - 3.9, 2.8, 2.4, "#fff8e9");
    fillEllipse(ctx, px + 2.8, py + 2.6, 1.12, 0.97, "#c9d7db");
    ctx.restore();
  }
  ctx.restore();
}

function paintBill(ctx: CanvasRenderingContext2D, project: Project): void {
  const bill = projectedPath(project, [-12, 18], [
    [-9, 12, -5, 10, 0, 10], [5, 10, 10, 14, 12, 18],
    [12, 22, 6, 27, 1, 31], [-3, 33, -11, 25, -12, 18],
  ], 30);
  const top = project(-4, 11, 30);
  const tip = project(3, 31, 30);
  const apricot = ctx.createLinearGradient(top.x, top.y, tip.x, tip.y);
  apricot.addColorStop(0, "#ffe0a0");
  apricot.addColorStop(0.52, "#edb15e");
  apricot.addColorStop(1, "#b56d45");
  ctx.fillStyle = apricot;
  ctx.fill(bill);
  ctx.fillStyle = "#aa643eae";
  ctx.fill(projectedPath(project, [-12, 18], [
    [-5, 20, -2, 23, 1, 26], [5, 23, 9, 20, 12, 18],
    [9, 24, 5, 28, 1, 31], [-3, 32, -10, 23, -12, 18],
  ], 30));
  const shine = project(-3, 14, 30);
  fillEllipse(ctx, shine.x, shine.y, 3.2, 1.1, "#ffedc1", -0.24);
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
  capColor.addColorStop(0, "#718997");
  capColor.addColorStop(0.40, "#405c70");
  capColor.addColorStop(0.77, "#2a4054");
  capColor.addColorStop(1, "#223449");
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
  // 弧形覆羽沿着头顶的弧度铺向两侧，深浅两层都跟随转头。
  for (const side of [-1, 1] as const) {
    const mirror: Project = (x, y, z) => project(x * side, y, z);
    ctx.fillStyle = "#c8d9dc32";
    ctx.fill(projectedPath(mirror, [7, -53], [
      [20, -52, 32, -45, 38, -37], [26, -46, 16, -49, 7, -53],
    ], 3));
    ctx.fillStyle = "#a5bdc62e";
    ctx.fill(projectedPath(mirror, [32, -42], [
      [45, -37, 53, -24, 54, -13], [50, -24, 43, -33, 32, -42],
    ], 3));
  }
  const face = projectedPath(project, [0, -8], FACE_PATCH, 12);
  const cream = ctx.createLinearGradient(headX - 25, headY - 29, headX + 28, headY + 51);
  cream.addColorStop(0, "#fff9eb");
  cream.addColorStop(0.58, "#f7eddc");
  cream.addColorStop(1, "#d5d4cb");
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

  ctx.save();
  ctx.clip(cap);
  const center = project(0, -9);
  const east = project(50, -9);
  const south = project(0, 41);
  ctx.transform((east.x - center.x) / 50, (east.y - center.y) / 50,
    (south.x - center.x) / 50, (south.y - center.y) / 50, center.x, center.y);
  drawDownTexture(ctx);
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
  down.addColorStop(0, "#99afb7");
  down.addColorStop(0.48, "#7a94a3");
  down.addColorStop(1, "#4f697d");
  ctx.fillStyle = down;
  ctx.fill(body);

  ctx.save();
  ctx.clip(body);
  paintBreast(ctx, x, shoulder, bottom);
  ctx.translate(x, (bottom + shoulder - 28) / 2);
  drawDownTexture(ctx);
  ctx.restore();

  const neck = ctx.createRadialGradient(x - 4, shoulder - 16, 3, x - 2, shoulder - 14, 51);
  neck.addColorStop(0, "#495f7364");
  neck.addColorStop(0.55, "#7287972a");
  neck.addColorStop(1, "#8398a000");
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
  clipToDeskProps(ctx, boardTop - 2, pose.mouse.y);
  paintFlippers(ctx, flippers);
  ctx.restore();
}
