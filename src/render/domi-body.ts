import { bell, clamp, lerp, smoothstep } from "../core/mathx";
import type { Pose } from "../pet/types";
import { DOMI, MOUSE_DEVICE } from "../scene/layout";
import { logVisual } from "./diagnostics";
import { clipToDeskProps } from "./path";

// The atlas stores unscaled cutouts from the 1536px portrait. Source origins
// register each piece back to the same seated pose before any motion is applied.
type Cutout = readonly [atlasX: number, atlasY: number, sourceX: number, sourceY: number, w: number, h: number];
const TORSO: Cutout = [0, 0, 200, 830, 1120, 620];
const LEFT_TAIL: Cutout = [0, 624, 64, 1000, 435, 424];
const RIGHT_TAIL: Cutout = [440, 624, 1040, 1000, 440, 424];
const LEFT_LEG: Cutout = [1124, 0, 420, 930, 380, 524];
const RIGHT_LEG: Cutout = [1508, 0, 764, 930, 356, 524];
const SOURCE_SCALE = 0.193;
const ORIGIN_X = 74.9;
const ORIGIN_Y = 56.6;

function drawCutout(ctx: CanvasRenderingContext2D, art: HTMLImageElement, piece: Cutout): void {
  const [ax, ay, x, y, w, h] = piece;
  ctx.drawImage(art, ax, ay, w, h, x, y, w, h);
}

function drawFlank(ctx: CanvasRenderingContext2D, art: HTMLImageElement, tail: Cutout, rootX: number, angle: number): void {
  ctx.save();
  ctx.translate(rootX, 1323);
  ctx.rotate(angle);
  ctx.translate(-rootX, -1323);
  drawCutout(ctx, art, tail);
  ctx.restore();
}

type Side = "left" | "right";
interface PaintedBand {
  scale: number;
  shear: number;
  stretch: number;
  origin: number;
  top: number;
  sy: number;
  margin: number;
  h: number;
  bottom: number;
  far?: { scale: number; shear: number; origin: number };
}
const loggedAtlases = new WeakSet<HTMLImageElement>();

const SHOULDER_Y = 1050;
const TOE_Y = 1397;
const WRIST = 0.87;
const LEG_SPAN = TOE_Y - SHOULDER_Y;

function legSkin(pose: Pose, side: Side) {
  const left = side === "left";
  const mount = left ? DOMI.mountLeft : DOMI.mountRight;
  const rest = left ? DOMI.restLeft : DOMI.restRight;
  const paw = pose[side];
  const body = domiBodyTransform(pose);
  const dx = paw.x - rest.x - pose.trunk.x * 0.5;
  const dy = paw.y - rest.y - pose.trunk.y * 0.4 - pose.breath;
  const reach = smoothstep(Math.hypot(dx, dy) / 58);
  const outward = left ? -1 : 1;

  // A cat plants its toes forwards even when the elbow reaches far to the side.
  // Keep the paw and its last few rows of fur rigid in this contact plane.
  const tilt = -0.32 * Math.tanh(dx / 65);
  const cos = Math.cos(tilt);
  const sin = Math.sin(tilt);
  const rootX = (mount.x - ORIGIN_X) / SOURCE_SCALE;
  const toeX = (rest.x - ORIGIN_X) / SOURCE_SCALE;
  const socketX = clamp(dx * 0.105, -10, 10);
  const socketY = clamp(dy * 0.095, -4, 6);

  function section(t: number) {
    const y = SHOULDER_Y + LEG_SPAN * t;
    const sx = lerp(rootX, toeX, t);
    const u = clamp(t / WRIST, 0, 1);
    const elbow = bell(u) * reach;
    const bodyX = body[0] * sx + body[2] * y + body[4] + socketX;
    const bodyY = body[3] * y + body[5] + socketY;
    const toeDX = (sx - toeX) * SOURCE_SCALE;
    const toeDY = (y - TOE_Y) * SOURCE_SCALE;
    const plantedX = paw.x + cos * toeDX - sin * toeDY;
    const plantedY = paw.y + sin * toeDX + cos * toeDY;

    // The elbow opens outward while the wrist folds back toward the planted
    // paw. Height changes distribute along the whole forearm when it folds.
    const x = lerp(bodyX, plantedX, smoothstep(u)) + outward * elbow * 12;
    const yStage = lerp(bodyY, plantedY, u) - elbow * 3;
    const taper = 1 - 0.29 * reach * bell((t - 0.10) / 0.93);
    return { x, y: yStage, sx, taper };
  }
  return { section, cos, sin, paw, left };
}

export function domiLegCurve(pose: Pose, side: Side): (t: number) => { x: number; y: number; radius: number } {
  const skin = legSkin(pose, side);
  return t => {
    const u = clamp(t, 0, 1);
    const row = skin.section(u);
    const halfWidth = skin.left ? lerp(26, 19, smoothstep((u - 0.29) / 0.71))
      : lerp(26, 17.5, smoothstep((u - 0.20) / 0.8));
    return { x: row.x, y: row.y, radius: halfWidth * row.taper };
  };
}

function paintedLeg(pose: Pose, side: Side) {
  const skin = legSkin(pose, side);
  const image = skin.left ? LEFT_LEG : RIGHT_LEG;
  const [ax, ay, sourceX, sourceY, width, height] = image;
  const { cos, sin, paw } = skin;

  function slice(y: number) {
    const row = skin.section((y - SHOULDER_Y) / LEG_SPAN);
    const dx = row.x - paw.x;
    const dy = row.y - paw.y;
    return { x: cos * dx + sin * dy, y: -sin * dx + cos * dy, sx: row.sx, width: row.taper };
  }

  // Skin the watercolor in narrow, contiguous cross-sections. All sections
  // share a plane, so their common edge still meets when the elbow bends.
  const strips: PaintedBand[] = [];
  const wristY = SHOULDER_Y + WRIST * LEG_SPAN;
  const first = slice(sourceY), last = slice(sourceY + height);
  const flat = [SHOULDER_Y, SHOULDER_Y + LEG_SPAN * 0.46, wristY].every(y => {
    const row = slice(y), t = (y - sourceY) / height;
    return Math.abs(row.x - lerp(first.x, last.x, t)) < 0.12
      && Math.abs(row.y - lerp(first.y, last.y, t)) < 0.12 && row.width > 0.998;
  });
  let previous = first;
  for (let y = sourceY; y < sourceY + height;) {
    const nextY = flat || y >= wristY ? sourceY + height : Math.min(wristY, y + 17);
    const next = slice(nextY);
    const h = nextY - y;
    const topScale = SOURCE_SCALE * previous.width, bottomScale = SOURCE_SCALE * next.width;
    const topLeft = previous.x + (sourceX - previous.sx) * topScale;
    const bottomLeft = next.x + (sourceX - next.sx) * bottomScale;
    const stretch = (next.y - previous.y) / h;
    const shear = (bottomLeft - topLeft) / h;
    const margin = Math.min(y - sourceY, 1.6);
    const band: PaintedBand = {
      scale: topScale, shear, stretch, origin: topLeft, top: previous.y,
      sy: ay + y - sourceY - margin, margin, h: h + margin,
      bottom: Math.max(
        paw.y + previous.y * cos + previous.x * sin,
        paw.y + next.y * cos + next.x * sin,
      ) + 32 * Math.abs(sin) + 1,
    };
    // Two affine triangles share the diagonal of a tapering band. This keeps
    // both fur edges continuous at the elbow even at Retina scale.
    const dw = (bottomScale - topScale) * width;
    if (Math.abs(dw) > 0.035) {
      band.far = { scale: bottomScale, shear: shear + dw / h, origin: topLeft - dw };
    }
    strips.push(band);
    previous = next;
    y = nextY;
  }

  return (ctx: CanvasRenderingContext2D, art: HTMLImageElement, floor = -Infinity) => {
    ctx.save();
    ctx.transform(cos, sin, -sin, cos, paw.x, paw.y);
    for (const band of strips) {
      if (band.bottom < floor) continue;
      const drawPart = (scale: number, shear: number, origin: number, half?: "near" | "far") => {
        ctx.save();
        ctx.transform(scale, 0, shear, band.stretch, origin, band.top);
        if (half) {
          const h = band.h - band.margin;
          const overlap = Math.min(2.6, 0.55 / Math.max(0.1, band.stretch));
          const shift = half === "near" ? overlap : -overlap;
          const start = half === "near" ? -1 : width + 1;
          ctx.beginPath();
          ctx.moveTo(start, -band.margin - 1);
          ctx.lineTo(width * (1 + (band.margin + 1 + shift) / h), -band.margin - 1);
          ctx.lineTo(width * (shift - 1) / h, h + 1);
          ctx.lineTo(start, h + 1);
          ctx.closePath();
          ctx.clip();
        }
        ctx.drawImage(art, ax, band.sy, width, band.h, 0, -band.margin, width, band.h);
        ctx.restore();
      };
      drawPart(band.scale, band.shear, band.origin, band.far && "near");
      if (band.far) drawPart(band.far.scale, band.far.shear, band.far.origin, "far");
    }
    ctx.restore();
  };
}

/** Map the original painting to stage coordinates for both rendering and hit testing. */
export function domiBodyTransform(pose: Pose): [number, number, number, number, number, number] {
  const leftDX = pose.left.x - DOMI.restLeft.x - pose.trunk.x * 0.5;
  const rightDX = pose.right.x - DOMI.restRight.x - pose.trunk.x * 0.5;
  const reachY = Math.max(pose.left.y - DOMI.restLeft.y, pose.right.y - DOMI.restRight.y) - pose.trunk.y * 0.4 - pose.breath;
  const shoulderX = pose.trunk.x * 0.65 + clamp((leftDX + rightDX) * 0.085, -11, 11);
  const shoulderY = pose.trunk.y * 0.65 + pose.breath * 0.75 + clamp(reachY * 0.09, -2, 6);
  const seatX = pose.trunk.x * 0.34;
  const seatY = pose.trunk.y * 0.34 + pose.breath * 0.18;
  const shoulderLine = (DOMI.mountLeft.y - ORIGIN_Y) / SOURCE_SCALE;
  const torsoHeight = (DOMI.restLeft.y - DOMI.mountLeft.y) / SOURCE_SCALE;
  const shear = (seatX - shoulderX) / torsoHeight;
  const stretch = (seatY - shoulderY) / torsoHeight;
  return [
    SOURCE_SCALE, 0, shear, SOURCE_SCALE + stretch,
    ORIGIN_X + shoulderX - shoulderLine * shear, ORIGIN_Y + shoulderY - shoulderLine * stretch,
  ];
}

export function drawDomiBody(
  ctx: CanvasRenderingContext2D, pose: Pose, art: HTMLImageElement,
): (boardTop: number) => void {
  if (!loggedAtlases.has(art)) {
    loggedAtlases.add(art);
    logVisual("domi-forelimbs-ready", { mode: "curved-watercolor", source: "body-atlas" });
  }
  ctx.save();
  ctx.transform(...domiBodyTransform(pose));
  const sway = pose.tail * 0.002 + pose.tailTip * 0.004;
  drawFlank(ctx, art, LEFT_TAIL, 390, sway * 0.7);
  drawFlank(ctx, art, RIGHT_TAIL, 1135, -sway);
  drawCutout(ctx, art, TORSO);
  ctx.restore();

  const left = paintedLeg(pose, "left");
  const right = paintedLeg(pose, "right");
  left(ctx, art);
  right(ctx, art);
  return (boardTop) => {
    ctx.save();
    clipToDeskProps(ctx, boardTop - 2, pose.mouse.y);
    const floor = Math.min(boardTop - 2, pose.mouse.y - MOUSE_DEVICE.height / 2 - 3);
    left(ctx, art, floor);
    right(ctx, art, floor);
    ctx.restore();
  };
}
