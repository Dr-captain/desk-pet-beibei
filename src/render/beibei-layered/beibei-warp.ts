export interface Pt {
  x: number;
  y: number;
}

/**
 * 把图上一块矩形贴到由三个点确定的三角形里。
 * 裁剪范围比三角形略大，盖住相邻三角形之间的抗锯齿缝——不垫边的话接缝会露成细线。
 */
export function triangle(
  ctx: CanvasRenderingContext2D, art: CanvasImageSource, width: number, height: number,
  x: number, y: number, w: number, h: number, o: Pt, right: Pt, bottom: Pt,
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
  const sx = Math.max(0, Math.min(x, x + w) - Math.abs(padX) * 3 - 2);
  const sy = Math.max(0, Math.min(y, y + h) - Math.abs(padY) * 3 - 2);
  const sw = Math.min(width, Math.max(x, x + w) + Math.abs(padX) * 3 + 2) - sx;
  const sh = Math.min(height, Math.max(y, y + h) + Math.abs(padY) * 3 + 2) - sy;
  ctx.drawImage(art, sx, sy, sw, sh, sx, sy, sw, sh);
  ctx.restore();
}

/** 垫边的像素数（源图坐标）：盖住相邻三角形之间的抗锯齿缝。 */
const SEAM_PAD = 2;

/**
 * 把图上任意一个三角形贴到目标三角形（三个顶点一一对应，三角形内是仿射）。
 * 用于视角变形：两张图的对应格子形状不同，不能用轴对齐的矩形来取源。
 * 只该画在不透明的地方——带透明度时相邻三角形的垫边会叠出接缝。
 */
export function warpTriangle(
  ctx: CanvasRenderingContext2D, art: CanvasImageSource, width: number, height: number,
  s0: Pt, s1: Pt, s2: Pt, d0: Pt, d1: Pt, d2: Pt,
): void {
  const dx1 = s1.x - s0.x, dy1 = s1.y - s0.y;
  const dx2 = s2.x - s0.x, dy2 = s2.y - s0.y;
  const det = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(det) < 1e-6) return;
  const ex1 = d1.x - d0.x, ey1 = d1.y - d0.y;
  const ex2 = d2.x - d0.x, ey2 = d2.y - d0.y;
  const a = (ex1 * dy2 - ex2 * dy1) / det;
  const c = (dx1 * ex2 - dx2 * ex1) / det;
  const b = (ey1 * dy2 - ey2 * dy1) / det;
  const d = (dx1 * ey2 - dx2 * ey1) / det;
  ctx.save();
  ctx.transform(a, b, c, d, d0.x - a * s0.x - c * s0.y, d0.y - b * s0.x - d * s0.y);
  // 裁剪在源图坐标里写（当前变换就是 源→目标）：绕形心按内切圆半径往外扩，三条边各让出一点。
  const cx = (s0.x + s1.x + s2.x) / 3, cy = (s0.y + s1.y + s2.y) / 3;
  const area = Math.abs(det) / 2;
  const perimeter = Math.hypot(dx1, dy1) + Math.hypot(dx2 - dx1, dy2 - dy1) + Math.hypot(dx2, dy2);
  const k = 1 + (perimeter / (4 * area)) * SEAM_PAD;
  ctx.beginPath();
  ctx.moveTo(cx + (s0.x - cx) * k, cy + (s0.y - cy) * k);
  ctx.lineTo(cx + (s1.x - cx) * k, cy + (s1.y - cy) * k);
  ctx.lineTo(cx + (s2.x - cx) * k, cy + (s2.y - cy) * k);
  ctx.closePath();
  ctx.clip();
  ctx.drawImage(art, 0, 0, width, height);
  ctx.restore();
}
