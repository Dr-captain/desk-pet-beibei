import { clamp, lerp, smoothstep } from "../core/mathx";
import type { Pose, Pt } from "../pet/types";
import { logVisual } from "./diagnostics";
import { domiBodyTransform } from "./domi-body";
import { drawDomiEyes } from "./domi-eyes";

const SCALE = 0.193;
const LEFT = 212, TOP = 150, WIDTH = 1144, HEIGHT = 1136;
const COLUMNS = [LEFT, 426, 555, 655, 780, 914, 1024, 1148, LEFT + WIDTH];
const ROWS = [TOP, 280, 390, 544, 694, 830, 974, 1110, TOP + HEIGHT];

// The chin, nose, eyes and ears belong to one continuous surface. The crown and
// muzzle turn around the neck. The lower ruff stays sewn to the moving shoulders.
export function domiHeadProjector(pose: Pose): (x: number, y: number) => Pt {
  const [a, b, c, d, tx, ty] = domiBodyTransform(pose);
  const neckY = 1000;
  const neckX = a * 780 + c * neckY + tx;
  const neckStageY = b * 780 + d * neckY + ty;
  const yaw = clamp(pose.headYaw, -0.48, 0.48);
  const pitch = clamp(pose.headPitch, -0.26, 0.26);
  const cosYaw = Math.cos(yaw), sinYaw = Math.sin(yaw);
  const cosPitch = Math.cos(pitch), sinPitch = Math.sin(pitch);
  const leanX = (pose.headLean.x - pose.trunk.x) * 0.50;
  const leanY = (pose.headLean.y - pose.trunk.y) * 0.50;
  return (x, y) => {
    const bodyX = a * x + c * y + tx, bodyY = b * x + d * y + ty;
    const dx = x - 780, dy = y - neckY;
    const cheek = Math.max(0, 1 - (dx / 570) ** 2);
    const free = 1 - smoothstep((y - 775 - cheek * 120) / 195);
    if (free === 0) return { x: bodyX, y: bodyY };

    const muzzle = (1 - smoothstep(Math.abs(dx) / 280)) * (1 - smoothstep(Math.abs(y - 690) / 160));
    const crown = 0.45 + smoothstep((y - 150) / 392) * 0.55;
    const depth = (cheek * 205 - 36 + 28 * muzzle) * crown;
    let hx = dx * cosYaw + depth * sinYaw;
    let hy = dy * cosPitch + (depth * cosYaw - dx * sinYaw) * sinPitch;

    // Flex ear tips around the cartilage, tapering continuously to zero at the root.
    if (y < 390) {
      const left = x < 780;
      const rootX = left ? 516 : 1064;
      const weight = smoothstep((390 - y) / 200) * (1 - smoothstep(Math.abs(x - rootX) / 245));
      const angle = clamp((left ? -pose.earLeft : pose.earRight) * 0.014, -0.14, 0.14) * weight;
      hx -= (y - 390) * angle;
      hy += (x - rootX) * angle;
    }
    return {
      x: lerp(bodyX, neckX + leanX + SCALE * hx, free),
      y: lerp(bodyY, neckStageY + leanY + SCALE * hy, free),
    };
  };
}

interface FaceLayer {
  art: HTMLImageElement;
  ctx: CanvasRenderingContext2D;
  gazeX: number;
  gazeY: number;
  closed: number;
}
let layer: FaceLayer | undefined;
let unavailable = false;

// Both eyes are painted into the same texture as the nose before projecting it.
// Only the sockets need repainting when the gaze or the lids have changed.
function faceTexture(art: HTMLImageElement, pose: Pose): HTMLCanvasElement | undefined {
  if (unavailable) return undefined;
  if (!layer || layer.art !== art) {
    const canvas = typeof document === "undefined" ? undefined : document.createElement("canvas");
    if (canvas) {
      canvas.width = WIDTH / 2;
      canvas.height = HEIGHT / 2;
    }
    const ctx = canvas?.getContext("2d");
    if (!ctx) {
      unavailable = true;
      logVisual("domi-face-layer-fallback", { breed: "silver" }, "warn");
      return undefined;
    }
    ctx.drawImage(art, 2, 2, WIDTH / 2, HEIGHT / 2, 0, 0, WIDTH / 2, HEIGHT / 2);
    ctx.setTransform(0.5, 0, 0, 0.5, -LEFT / 2, -TOP / 2);
    layer = { art, ctx, gazeX: 0, gazeY: 0, closed: 0 };
    logVisual("domi-face-layer-ready", { breed: "silver", width: ctx.canvas.width, height: ctx.canvas.height });
  }
  if (layer.gazeX !== pose.gaze.x || layer.gazeY !== pose.gaze.y || layer.closed !== pose.closed) {
    layer.ctx.drawImage(art, 166, 175, 250, 104, 540, 496, 500, 208);
    drawDomiEyes(layer.ctx, pose, art);
    layer.gazeX = pose.gaze.x;
    layer.gazeY = pose.gaze.y;
    layer.closed = pose.closed;
  }
  return layer.ctx.canvas;
}

// Each right triangle has horizontal and vertical edges in the original painting.
// Extend the clip slightly over its neighbours to cover subpixel antialiasing.
function triangle(
  ctx: CanvasRenderingContext2D, art: HTMLCanvasElement, x: number, y: number,
  w: number, h: number, o: Pt, right: Pt, bottom: Pt,
): void {
  const a = (right.x - o.x) / w, b = (right.y - o.y) / w;
  const c = (bottom.x - o.x) / h, d = (bottom.y - o.y) / h;
  ctx.save();
  ctx.transform(a, b, c, d, o.x - x * a - y * c, o.y - x * b - y * d);
  const padX = w * 0.045, padY = h * 0.045;
  ctx.beginPath();
  ctx.moveTo(x - padX, y - padY);
  ctx.lineTo(x + w + 3 * padX, y - padY);
  ctx.lineTo(x - padX, y + h + 3 * padY);
  ctx.closePath();
  ctx.clip();
  const sx = Math.max(LEFT, Math.min(x, x + w) - Math.abs(padX) * 3 - 2);
  const sy = Math.max(TOP, Math.min(y, y + h) - Math.abs(padY) * 3 - 2);
  const sw = Math.min(LEFT + WIDTH, Math.max(x, x + w) + Math.abs(padX) * 3 + 2) - sx;
  const sh = Math.min(TOP + HEIGHT, Math.max(y, y + h) + Math.abs(padY) * 3 + 2) - sy;
  ctx.drawImage(art, (sx - LEFT) / 2, (sy - TOP) / 2, sw / 2, sh / 2, sx, sy, sw, sh);
  ctx.restore();
}

export function drawDomiHead(ctx: CanvasRenderingContext2D, pose: Pose, art: HTMLImageElement): void {
  const face = faceTexture(art, pose);
  if (!face) {
    ctx.save();
    ctx.transform(...domiBodyTransform(pose));
    ctx.drawImage(art, 2, 2, WIDTH / 2, HEIGHT / 2, LEFT, TOP, WIDTH, HEIGHT);
    drawDomiEyes(ctx, pose, art);
    ctx.restore();
    return;
  }
  const project = domiHeadProjector(pose);
  const grid = ROWS.map(y => COLUMNS.map(x => project(x, y)));
  // At rest and for subpixel motion the entire portrait fits one transform.
  // This also keeps the reference fur and translucent flyaways intact while breathing.
  const tl = grid[0][0], tr = grid[0][COLUMNS.length - 1], bl = grid[ROWS.length - 1][0];
  const a = (tr.x - tl.x) / WIDTH, b = (tr.y - tl.y) / WIDTH;
  const c = (bl.x - tl.x) / HEIGHT, d = (bl.y - tl.y) / HEIGHT;
  const flat = grid.every((row, i) => row.every((pt, j) => {
    const x = COLUMNS[j] - LEFT, y = ROWS[i] - TOP;
    return Math.abs(pt.x - tl.x - a * x - c * y) < 0.22
      && Math.abs(pt.y - tl.y - b * x - d * y) < 0.22;
  }));
  if (flat) {
    ctx.save();
    ctx.transform(a, b, c, d, tl.x, tl.y);
    ctx.drawImage(face, 0, 0, WIDTH, HEIGHT);
    ctx.restore();
    return;
  }
  for (let row = 1; row < ROWS.length; row++) {
    const y = ROWS[row - 1], h = ROWS[row] - y;
    for (let col = 1; col < COLUMNS.length; col++) {
      const x = COLUMNS[col - 1], w = COLUMNS[col] - x;
      const tl = grid[row - 1][col - 1], tr = grid[row - 1][col];
      const bl = grid[row][col - 1], br = grid[row][col];
      triangle(ctx, face, x, y, w, h, tl, tr, bl);
      triangle(ctx, face, x + w, y + h, -w, -h, br, bl, tr);
    }
  }
}
