import { clamp } from "../core/mathx";
import type { Pose } from "../pet/types";

// Atlas coordinates are at half the reference resolution. Each pose has adjacent
// left/right tiles. The first 25 poses move the iris; the last 15 paint the lids.
const TILE = 96;
const ATLAS_Y = 576;
const GAZE_STEPS = 5;
const LID_STEPS = 15;
const SOCKETS = [{ x: 548, y: 501 }, { x: 836, y: 508 }] as const;

function drawPair(
  ctx: CanvasRenderingContext2D, art: HTMLImageElement, frame: number, alpha: number,
): void {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  for (let side = 0; side < SOCKETS.length; side++) {
    const tile = frame * 2 + side;
    const { x, y } = SOCKETS[side];
    ctx.drawImage(art, (tile % 8) * TILE, ATLAS_Y + Math.floor(tile / 8) * TILE,
      TILE, TILE, x, y, TILE * 2, TILE * 2);
  }
  ctx.restore();
}

/** Paint over the reference in its original 1536-square coordinate system. */
export function drawDomiEyes(ctx: CanvasRenderingContext2D, pose: Pose, art: HTMLImageElement): void {
  const blink = clamp(pose.closed, 0, 1) * LID_STEPS;
  if (blink < LID_STEPS && (Math.abs(pose.gaze.x) + Math.abs(pose.gaze.y) > 0.02)) {
    const x = 2 + 2 * clamp(pose.gaze.x / 7, -1, 1);
    const y = 2 + 2 * clamp(pose.gaze.y / 6, -1, 1);
    const col = Math.min(Math.floor(x), GAZE_STEPS - 2);
    const row = Math.min(Math.floor(y), GAZE_STEPS - 2);
    const fx = x - col;
    const fy = y - row;
    const corner = row * GAZE_STEPS + col;
    // 三角插值只取最近三幅。按累计权重混合，视线经过网格边界时仍连续。
    const diagonal = Math.min(fx, fy);
    if (diagonal < 1) {
      drawPair(ctx, art, corner, 1);
      drawPair(ctx, art, corner + (fx > fy ? 1 : GAZE_STEPS), Math.abs(fx - fy) / (1 - diagonal));
    }
    drawPair(ctx, art, corner + GAZE_STEPS + 1, diagonal);
  }

  const lower = Math.floor(blink);
  const firstLid = GAZE_STEPS * GAZE_STEPS;
  if (lower > 0) drawPair(ctx, art, firstLid + lower - 1, 1);
  if (lower < LID_STEPS) drawPair(ctx, art, firstLid + lower, blink - lower);
}
