import { MOUSE_DEVICE, STAGE, type Pt } from "../scene/layout";

/** 装饰物压住身体，压在装饰物上的爪或鳍沿原形重绘。 */
export function clipToDeskProps(ctx: CanvasRenderingContext2D, boardTop: number, mouseY: number): void {
  const overlapTop = Math.min(boardTop, mouseY - MOUSE_DEVICE.height / 2 - 3);
  ctx.beginPath();
  ctx.rect(0, overlapTop, STAGE.width, STAGE.height - overlapTop);
  ctx.clip();
}

export const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * 圆角多边形。
 *
 * 投影后的四角矩形会变成梯形，四角再各自做圆角就能当成"键帽"用。
 * 比逐条边算倒角方便，而且半径很小时视觉上等价。
 */
export function polygonPath(points: Pt[], radius = 0): Path2D {
  const path = new Path2D();
  if (points.length < 3) return path;

  if (radius <= 0) {
    const [first, ...rest] = points;
    path.moveTo(first.x, first.y);
    for (const p of rest) path.lineTo(p.x, p.y);
    path.closePath();
    return path;
  }

  const n = points.length;
  const start = mid(points[n - 1], points[0]);
  path.moveTo(start.x, start.y);

  for (let i = 0; i < n; i += 1) {
    const cur = points[i];
    const next = points[(i + 1) % n];
    path.arcTo(cur.x, cur.y, next.x, next.y, radius);
  }
  path.closePath();
  return path;
}

export function fillPolygon(
  ctx: CanvasRenderingContext2D,
  points: Pt[],
  color: string | CanvasGradient,
  radius = 0,
): void {
  ctx.fillStyle = color;
  ctx.fill(polygonPath(points, radius));
}

export function strokePolygon(
  ctx: CanvasRenderingContext2D,
  points: Pt[],
  color: string,
  width = 1,
  radius = 0,
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke(polygonPath(points, radius));
}

/** 椭圆实心块，猫的脸、爪垫、阴影都是它。 */
export function fillEllipse(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  color: string | CanvasGradient,
  rotation = 0,
): void {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

/** 沿折线画一条有粗细的曲线（尾巴、手臂都用这个）。 */
export function strokeCurve(
  ctx: CanvasRenderingContext2D,
  points: Pt[],
  color: string,
  width: number,
): void {
  if (points.length < 2) return;
  const [first, ...rest] = points;
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (const p of rest) ctx.lineTo(p.x, p.y);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.stroke();
}
