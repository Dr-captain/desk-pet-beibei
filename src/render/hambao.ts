import type { Pose } from "../pet/types";
import { DOG, type Pt } from "../scene/layout";
import { drawCoatTexture } from "./coat-texture";
import { drawHambaoHead } from "./hambao-head";
import { clipToDeskProps } from "./path";

/** 绘制身体和键鼠上的前爪时，使用同一条前腿轮廓和同一坐标系。 */
interface Foreleg {
  shoulder: Pt;
  angle: number;
  length: number;
  silhouette: Path2D;
}

function foreleg(pose: Pose, side: -1 | 1): Foreleg {
  const mount = side === -1 ? DOG.mountLeft : DOG.mountRight;
  const paw = side === -1 ? pose.left : pose.right;
  const shoulder = {
    x: mount.x + pose.trunk.x * 0.9,
    y: mount.y + pose.trunk.y * 0.75 + pose.breath,
  };
  const dx = paw.x - shoulder.x;
  const dy = paw.y - shoulder.y;
  const angle = Math.atan2(dy, dx) - Math.PI / 2;
  const length = Math.hypot(dx, dy);
  const elbow = side * 5;
  const leg = new Path2D();
  leg.moveTo(-14, 1);
  leg.bezierCurveTo(-13, -14, 11, -16, 15, -1);
  leg.bezierCurveTo(18, length * 0.18, 13 + elbow, length * 0.35, 10 + elbow, length * 0.47);
  leg.bezierCurveTo(9 + elbow, length * 0.65, 6.5, length - 13, 8.4, length - 7);
  // 犬爪在腕骨处收细，趾端张开；随前腿转动，伸向鼠标时也能看到趾分。
  leg.bezierCurveTo(11, length - 3, 14, length + 2, 12, length + 5);
  leg.quadraticCurveTo(10.6, length + 8, 7.4, length + 7.5);
  leg.quadraticCurveTo(4.8, length + 10.5, 1, length + 9);
  leg.quadraticCurveTo(-3.8, length + 10.8, -7.1, length + 8.1);
  leg.bezierCurveTo(-11, length + 9, -14.2, length + 5, -12.2, length + 0.8);
  leg.quadraticCurveTo(-10.5, length - 3.5, -8.3, length - 7);
  leg.bezierCurveTo(-7.6, length - 15, -9.5 + elbow, length * 0.65, -10 + elbow, length * 0.49);
  leg.bezierCurveTo(-13 + elbow, length * 0.37, -18, length * 0.18, -14, 1);
  leg.closePath();
  return { shoulder, angle, length, silhouette: leg };
}

function paintForeleg(ctx: CanvasRenderingContext2D, leg: Foreleg): void {
  const { length, silhouette } = leg;
  ctx.save();
  ctx.translate(leg.shoulder.x, leg.shoulder.y);
  ctx.rotate(leg.angle);
  const coat = ctx.createLinearGradient(-16, length * 0.35, 22, length * 0.43);
  coat.addColorStop(0, "#dfd3bf");
  coat.addColorStop(0.31, "#f4eddf");
  coat.addColorStop(0.67, "#ebe3d4");
  coat.addColorStop(1, "#c5b8a4");
  ctx.fillStyle = coat;
  ctx.fill(silhouette);
  ctx.clip(silhouette);
  const toes = ctx.createLinearGradient(0, length - 8, 0, length + 12);
  toes.addColorStop(0, "#e0ceb700");
  toes.addColorStop(0.61, "#c8b49c47");
  toes.addColorStop(1, "#958577a6");
  ctx.fillStyle = toes;
  ctx.fillRect(-15, length - 8, 30, 21);

  ctx.save();
  ctx.translate(0, length * 0.48);
  ctx.scale(0.95, (length + 24) / 120);
  ctx.globalAlpha *= 0.54;
  drawCoatTexture(ctx, "short-body");
  ctx.restore();
  ctx.beginPath();
  for (const x of [-6.8, 0.8, 7.2]) {
    ctx.moveTo(x * 0.75, length + 0.6);
    ctx.quadraticCurveTo(x + 1, length + 4, x, length + 8.1);
  }
  ctx.strokeStyle = "#84746385";
  ctx.lineWidth = 0.95;
  ctx.stroke();
  ctx.restore();
}

function paintTail(ctx: CanvasRenderingContext2D, x: number, seat: number, pose: Pose): void {
  const sway = pose.tail * 0.52;
  const tip = pose.tailTip * 0.78;
  ctx.save();
  ctx.translate(x, seat);
  const tail = new Path2D();
  tail.moveTo(42, -24);
  tail.bezierCurveTo(67, -23, 82, -15 + sway, 101, -15 + sway);
  tail.bezierCurveTo(118, -15 + sway, 133, -24 + tip, 142, -31 + tip);
  tail.quadraticCurveTo(146, -35 + tip, 146, -30 + tip);
  tail.bezierCurveTo(141, -16 + tip, 119, -3 + sway, 103, -2 + sway);
  tail.bezierCurveTo(82, 1 + sway, 59, 0, 42, -8);
  tail.closePath();
  const coat = ctx.createLinearGradient(57, -27, 87, 7);
  coat.addColorStop(0, "#d1b38b");
  coat.addColorStop(0.55, "#dfc8a7");
  coat.addColorStop(1, "#b79d80");
  ctx.fillStyle = coat;
  ctx.fill(tail);
  ctx.clip(tail);
  ctx.translate(103, -13 + sway);
  ctx.rotate(1.18);
  ctx.globalAlpha *= 0.58;
  drawCoatTexture(ctx, "short-body");
  ctx.restore();
}

function paintBody(ctx: CanvasRenderingContext2D, x: number, shoulder: number, seat: number): void {
  ctx.save();
  ctx.translate(x, shoulder);
  const h = seat - shoulder;
  const torso = new Path2D();
  torso.moveTo(-30, -34);
  torso.bezierCurveTo(-7, -43, 28, -34, 37, -16);
  torso.bezierCurveTo(46, -1, 46, 10, 59, 28);
  torso.bezierCurveTo(71, 44, 78, h - 42, 73, h - 24);
  torso.bezierCurveTo(72, h - 9, 63, h - 1, 51, h - 1);
  torso.bezierCurveTo(45, h - 1, 43, h + 3, 32, h + 2);
  torso.bezierCurveTo(19, h + 2, 12, h - 1, 10, h - 8);
  torso.bezierCurveTo(0, h - 12, -17, h - 8, -32, h - 15);
  torso.bezierCurveTo(-49, h - 19, -53, h - 41, -47, h - 56);
  torso.bezierCurveTo(-49, 44, -55, 27, -54, 14);
  torso.bezierCurveTo(-54, -10, -43, -28, -30, -34);
  torso.closePath();
  const coat = ctx.createLinearGradient(-39, 37, 64, 8);
  coat.addColorStop(0, "#eee6d8");
  coat.addColorStop(0.34, "#faf2e3");
  coat.addColorStop(0.67, "#e3cfb0");
  coat.addColorStop(1, "#cbb08b");
  ctx.fillStyle = coat;
  ctx.fill(torso);
  ctx.clip(torso);

  // 坐下时近侧后腿折在浅麦色背毛前面，膝头与落地的小脚共用一个轮廓。
  const haunch = new Path2D();
  haunch.moveTo(73, h - 66);
  haunch.bezierCurveTo(54, h - 78, 31, h - 71, 21, h - 52);
  haunch.bezierCurveTo(11, h - 34, 27, h - 23, 25, h - 15);
  haunch.bezierCurveTo(24, h - 9, 13, h - 12, 9, h - 7);
  haunch.quadraticCurveTo(5, h + 3, 24, h + 5);
  haunch.lineTo(78, h + 4);
  haunch.closePath();
  const thigh = ctx.createLinearGradient(19, h - 57, 71, h + 4);
  thigh.addColorStop(0, "#ebdfc9");
  thigh.addColorStop(0.36, "#e9ddc6");
  thigh.addColorStop(1, "#c2ad90");
  ctx.fillStyle = thigh;
  ctx.fill(haunch);
  ctx.beginPath();
  ctx.moveTo(54, h - 12);
  ctx.bezierCurveTo(47, h - 11, 38, h - 13, 32, h - 10);
  ctx.quadraticCurveTo(44, h - 12, 54, h - 12);
  ctx.fillStyle = "#9b81674d";
  ctx.fill();

  ctx.translate(8, 31);
  ctx.scale(1, 1.35);
  ctx.globalAlpha *= 0.87;
  drawCoatTexture(ctx, "short-body");
  ctx.restore();
}

function paintBreast(ctx: CanvasRenderingContext2D, x: number, shoulder: number): void {
  ctx.save();
  ctx.translate(x, shoulder);
  const breast = new Path2D();
  breast.moveTo(-31, -32);
  breast.bezierCurveTo(-48, -22, -53, -3, -52, 14);
  breast.bezierCurveTo(-51, 32, -41, 44, -29, 48);
  breast.bezierCurveTo(-17, 52, -10, 60, -1, 57);
  breast.bezierCurveTo(22, 50, 39, 30, 39, 12);
  breast.bezierCurveTo(38, -14, 19, -33, -2, -35);
  breast.closePath();
  const cream = ctx.createLinearGradient(-18, -27, 2, 59);
  cream.addColorStop(0, "#c5b299");
  cream.addColorStop(0.31, "#e8dcc8");
  cream.addColorStop(0.58, "#f3ecdd");
  cream.addColorStop(0.80, "#f0e8d9f2");
  cream.addColorStop(1, "#e9dfcf00");
  ctx.fillStyle = cream;
  ctx.fill(breast);

  // 下巴投下的暖灰阴影和两条很浅的颈褶，都是短毛犬的颈胸转折。
  ctx.clip(breast);
  const chinShadow = ctx.createRadialGradient(-11, -26, 6, -8, -20, 54);
  chinShadow.addColorStop(0, "#74645472");
  chinShadow.addColorStop(0.55, "#a5917831");
  chinShadow.addColorStop(1, "#ae997c00");
  ctx.fillStyle = chinShadow;
  ctx.fillRect(-55, -37, 97, 85);
  ctx.fillStyle = "#b09c7e38";
  ctx.beginPath();
  ctx.moveTo(-49, -8);
  ctx.bezierCurveTo(-47, 0, -39, 9, -27, 13);
  ctx.bezierCurveTo(-40, 11, -46, 4, -49, -8);
  ctx.moveTo(28, -11);
  ctx.quadraticCurveTo(31, 2, 19, 15);
  ctx.quadraticCurveTo(35, 4, 28, -11);
  ctx.fill();
  ctx.globalAlpha *= 0.69;
  drawCoatTexture(ctx, "short-body");
  ctx.restore();
}

export function drawHambao(ctx: CanvasRenderingContext2D, pose: Pose): Foreleg[] {
  const x = DOG.centerX + pose.trunk.x;
  const shoulder = DOG.shoulderY + pose.trunk.y * 0.80 + pose.breath;
  const seat = DOG.hipY + 10 + pose.trunk.y * 0.25;
  paintTail(ctx, x, seat, pose);
  paintBody(ctx, x, shoulder, seat);
  const legs = [foreleg(pose, -1), foreleg(pose, 1)];
  for (const leg of legs) paintForeleg(ctx, leg);
  paintBreast(ctx, x, shoulder);
  drawHambaoHead(ctx, pose);
  return legs;
}

export function drawHambaoPaws(ctx: CanvasRenderingContext2D, legs: Foreleg[], boardTop: number, pose: Pose): void {
  ctx.save();
  clipToDeskProps(ctx, boardTop - 2, pose.mouse.y);
  for (const leg of legs) paintForeleg(ctx, leg);
  ctx.restore();
}
