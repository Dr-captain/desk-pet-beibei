import { projectedPath, type Project } from "./head-frame";
import type { Palette } from "./palette";

/** 一团底色从毛根向外渐淡；几团交叠后，眼侧和鼻口仍各有自己的轮廓。 */
function maskWash(
  ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number,
  tilt: number, color: string, edge: string,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.scale(rx, ry);
  const wash = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  wash.addColorStop(0, color);
  wash.addColorStop(0.46, color);
  wash.addColorStop(0.76, edge);
  wash.addColorStop(1, `${color}00`);
  ctx.fillStyle = wash;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

export function drawPointMask(ctx: CanvasRenderingContext2D, project: Project, pal: Palette): void {
  if (!pal.point) return;
  const { light, dark } = pal.point;
  const center = project(0, 4, 17);
  const right = project(48, 4, 17);
  const down = project(0, 42, 17);
  ctx.save();
  ctx.transform((right.x - center.x) / 48, (right.y - center.y) / 48,
    (down.x - center.x) / 38, (down.y - center.y) / 38, center.x, center.y);

  maskWash(ctx, 0, 1, 65, 47, 0, light, `${light}b8`);
  for (const side of [-1, 1] as const) {
    maskWash(ctx, side * 24, -4, 32, 23, -side * 0.33, dark, `${dark}aa`);
  }
  maskWash(ctx, 0, 12, 32, 33, 0, dark, `${dark}ba`);
  ctx.restore();
}

export function drawGingerMarkings(ctx: CanvasRenderingContext2D, project: Project, pal: Palette): void {
  if (!pal.stripe) return;
  ctx.save();
  const crown = project(0, -49, 9);
  const brow = project(0, -14, 9);
  const auburn = ctx.createLinearGradient(crown.x, crown.y, brow.x, brow.y);
  auburn.addColorStop(0, `${pal.stripe}55`);
  auburn.addColorStop(0.40, `${pal.stripe}a8`);
  auburn.addColorStop(1, `${pal.stripe}6e`);
  ctx.fillStyle = auburn;
  // 左右两束从额顶分叉向下，中央留一线底毛，形成虎斑的 M 纹。
  ctx.fill(projectedPath(project, [-23, -48], [
    [-20, -42, -26, -28, -35, -22], [-28, -23, -22, -28, -19, -36],
    [-17, -30, -10, -25, -4, -22], [-7, -30, -16, -35, -16, -48],
    [-18, -48, -21, -48, -23, -48],
  ], 9));
  ctx.fill(projectedPath(project, [12, -48], [
    [14, -39, 7, -28, 0, -20], [7, -22, 13, -28, 17, -35],
    [20, -29, 27, -23, 35, -22], [27, -28, 19, -37, 20, -47],
    [18, -48, 15, -48, 12, -48],
  ], 9));
  ctx.fill(projectedPath(project, [-5, -50], [
    [-2, -49, 1, -50, 3, -50], [5, -44, 1, -39, -1, -35],
    [0, -41, -4, -46, -5, -50],
  ], 8));

  for (const side of [-1, 1] as const) {
    const flank: Project = (x, y, z) => project(side * x, y + (side === -1 ? 2 : 0), z);
    const outer = flank(69, -2, 10);
    const inner = flank(34, 21, 10);
    const stripe = ctx.createLinearGradient(outer.x, outer.y, inner.x, inner.y);
    stripe.addColorStop(0, `${pal.stripe}66`);
    stripe.addColorStop(0.47, `${pal.stripe}af`);
    stripe.addColorStop(1, `${pal.stripe}64`);
    ctx.fillStyle = stripe;
    ctx.fill(projectedPath(flank, [61, -12], [
      [57, -6, 51, -1, 46, 1], [43, 3, 40, 4, 37, 4],
      [42, 7, 48, 6, 53, 3], [58, 0, 62, -6, 61, -12],
    ], 10));
    ctx.fill(projectedPath(flank, [65, 8], [
      [61, 10, 58, 16, 49, 18], [45, 20, 39, 21, 35, 20],
      [39, 24, 46, 25, 53, 22], [59, 20, 64, 13, 65, 8],
    ], 10));
  }
  ctx.restore();
}
