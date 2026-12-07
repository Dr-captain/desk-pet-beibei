import { clamp } from "../core/mathx";
import { bubbleLifetime, type Bubble, type MouseToast, type Pose } from "../pet/types";
import { BASE_SCALE, KEYBOARD, MOUSE_DEVICE, STAGE, projectBoard, unscaleAbout } from "../scene/layout";
import { labelFor } from "../scene/keymap";
import type { Settings } from "../settings/types";
import { SCENE_COLORS } from "./palette";

/**
 * 软阴影用径向渐变椭圆。
 *
 * 不用 ctx.shadowBlur —— 那是一个真正的高斯模糊，每帧每个形状都要重新
 * 光栅化一遍，是这类场景里最贵的一行代码。渐变椭圆只是几次线性插值。
 */
export function drawSoftShadow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  alpha: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  gradient.addColorStop(0, `rgba(26, 24, 32, ${alpha})`);
  gradient.addColorStop(0.65, `rgba(26, 24, 32, ${alpha * 0.45})`);
  gradient.addColorStop(1, "rgba(26, 24, 32, 0)");
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** 猫爪下面那只鼠标，位置由 pose.mouse 决定。 */
export function drawMouseDevice(
  ctx: CanvasRenderingContext2D,
  pose: Pose,
  reducedMotion = false,
): void {
  const { x, y } = pose.mouse;

  drawSoftShadow(ctx, x + 1, y + 23, 25, 7, 0.23);

  ctx.save();
  ctx.translate(x, y);
  // 桌宠坐在键盘后面，按键和滚轮应朝向远离它的一端。
  ctx.rotate(Math.PI + 0.20);
  ctx.scale(MOUSE_DEVICE.width / 38, MOUSE_DEVICE.height / 48);

  const shell = new Path2D();
  shell.moveTo(-17, -5);
  shell.bezierCurveTo(-17, -19, -10, -24, 0, -24);
  shell.bezierCurveTo(12, -24, 17, -18, 18, -5);
  shell.bezierCurveTo(20, 14, 12, 23, 0, 23);
  shell.bezierCurveTo(-13, 23, -20, 14, -17, -5);
  shell.closePath();
  ctx.save();
  ctx.translate(0, -2.4);
  ctx.fillStyle = "#8b988f";
  ctx.fill(shell);
  ctx.restore();

  const top = ctx.createLinearGradient(11, 24, -12, -22);
  top.addColorStop(0, "#faf4e8");
  top.addColorStop(1, "#d1dacc");
  ctx.fillStyle = top;
  ctx.fill(shell);
  ctx.strokeStyle = "#a6ab9e";
  ctx.lineWidth = 1;
  ctx.stroke(shell);
  ctx.clip(shell);

  if (pose.buttons.has("MouseLeft") || pose.buttons.has("MouseRight")) {
    ctx.fillStyle = "#e9b186";
    if (pose.buttons.has("MouseLeft")) ctx.fillRect(-20, -24, 20, 22);
    if (pose.buttons.has("MouseRight")) ctx.fillRect(0, -24, 20, 22);
  }

  ctx.beginPath();
  ctx.moveTo(0, -23);
  ctx.lineTo(0, -2);
  ctx.moveTo(-18, -3);
  ctx.quadraticCurveTo(0, 1, 18, -3);
  ctx.strokeStyle = "#a8a799";
  ctx.lineWidth = 0.9;
  ctx.stroke();

  ctx.beginPath();
  ctx.roundRect(-2.7, -17, 5.4, 10.5, 2.5);
  ctx.fillStyle = pose.buttons.has("MouseMiddle") ? "#cb805e" : "#677d79";
  ctx.fill();

  const strength = Math.abs(pose.wheel);
  if (strength > 0.02 && !pose.privacy && !pose.paused) {
    ctx.save();
    ctx.clip();
    ctx.globalAlpha *= strength;
    ctx.fillStyle = SCENE_COLORS.mouseAccent;
    ctx.fillRect(-2.7, -17, 5.4, 10.5);

    // 将一格滚轮纹路限制在轮廓内。松开后让纹路沿原方向滚过一格。
    const shift = reducedMotion ? 0 : -Math.sign(pose.wheel) * (1 - strength) * 3;
    ctx.beginPath();
    for (let y = -18.5; y <= -6.5; y += 3) {
      ctx.moveTo(-1.7, y + shift);
      ctx.lineTo(1.7, y + shift);
    }
    ctx.strokeStyle = SCENE_COLORS.mouseTint;
    ctx.lineWidth = 0.9;
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

const BUBBLE_FONT = '600 11px -apple-system, "PingFang SC", sans-serif';
const BUBBLE_HEIGHT = 22;
const bubbleWidths = new Map<string, number>();

function bubbleWidth(ctx: CanvasRenderingContext2D, text: string): number {
  const cached = bubbleWidths.get(text);
  if (cached !== undefined) return cached;
  ctx.font = BUBBLE_FONT;
  const width = ctx.measureText(text).width + 18;
  bubbleWidths.set(text, width);
  return width;
}

function drawBubbleSurface(ctx: CanvasRenderingContext2D, left: number, top: number, width: number): void {
  // 先垫一层暗色再叠亮面，气泡就有厚度了
  ctx.beginPath();
  ctx.roundRect(left, top + 3, width, BUBBLE_HEIGHT, 8);
  ctx.fillStyle = SCENE_COLORS.bubbleShadow;
  ctx.fill();

  ctx.beginPath();
  ctx.roundRect(left, top, width, BUBBLE_HEIGHT, 8);
  ctx.fillStyle = SCENE_COLORS.bubbleFace;
  ctx.fill();
  ctx.strokeStyle = SCENE_COLORS.bubbleEdge;
  ctx.lineWidth = 1;
  ctx.stroke();
}

function drawMouseToastIcon(ctx: CanvasRenderingContext2D, x: number, y: number, code: string): void {
  ctx.beginPath();
  ctx.arc(x, y, 7, 0, Math.PI * 2);
  ctx.fillStyle = SCENE_COLORS.mouseTint;
  ctx.fill();

  ctx.beginPath();
  if (code === "WheelUp" || code === "WheelDown") {
    const tip = code === "WheelUp" ? -3.5 : 3.5;
    ctx.moveTo(x, y - tip);
    ctx.lineTo(x, y + tip);
    ctx.moveTo(x - 2.6, y);
    ctx.lineTo(x, y + tip);
    ctx.lineTo(x + 2.6, y);
  } else {
    ctx.roundRect(x - 3.2, y - 4.7, 6.4, 9.4, 2.5);
    ctx.moveTo(x, y - 2.8);
    ctx.lineTo(x, y - 0.4);
  }
  ctx.strokeStyle = SCENE_COLORS.mouseAccent;
  ctx.lineWidth = 1.2;
  ctx.stroke();
}

function drawMouseToast(
  ctx: CanvasRenderingContext2D,
  pose: Pose,
  toast: MouseToast,
  settings: Settings,
  now: number,
): void {
  const remaining = bubbleLifetime(toast.code) - Math.max(0, now - toast.atMs);
  if (remaining <= 0) return;

  const text = labelFor(toast.code, settings.layout);
  const width = bubbleWidth(ctx, text) + 9;
  const scale = settings.scale * BASE_SCALE;
  // 扫到高缩放时鼠标会靠近舞台左缘。用实际画布边界限制提示的位置。
  const left = unscaleAbout({ x: 6, y: 0 }, scale).x;
  const right = unscaleAbout({ x: STAGE.width - 6, y: 0 }, scale).x;
  const x = clamp(pose.mouse.x - width / 2, left, right - width);
  const y = pose.mouse.y - 58;
  const middle = y + BUBBLE_HEIGHT / 2;

  ctx.save();
  // 连续操作只续期，不能每收到一个事件就重新淡入。
  ctx.globalAlpha = settings.reducedMotion ? 1 : Math.min(1, remaining / 160);
  drawBubbleSurface(ctx, x, y, width);

  // 尖角仍指向鼠标。提示被舞台边缘挤向右边时，尖角随鼠标移动。
  const tipX = clamp(pose.mouse.x, x + 12, x + width - 12);
  const bottom = y + BUBBLE_HEIGHT;
  ctx.beginPath();
  ctx.moveTo(tipX - 4.5, bottom + 2);
  ctx.lineTo(tipX, bottom + 8);
  ctx.lineTo(tipX + 4.5, bottom + 2);
  ctx.fillStyle = SCENE_COLORS.bubbleShadow;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(tipX - 4.5, bottom - 1);
  ctx.lineTo(tipX, bottom + 5);
  ctx.lineTo(tipX + 4.5, bottom - 1);
  ctx.fillStyle = SCENE_COLORS.bubbleFace;
  ctx.fill();
  ctx.strokeStyle = SCENE_COLORS.bubbleEdge;
  ctx.stroke();

  drawMouseToastIcon(ctx, x + 12, middle, toast.code);
  ctx.fillStyle = SCENE_COLORS.bubbleText;
  ctx.font = BUBBLE_FONT;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + 22, middle + 0.5);
  ctx.restore();
}

function bubbleAlpha(bubble: Bubble, now: number): number {
  const age = Math.max(0, (now - bubble.atMs) / 1000);
  const life = bubbleLifetime(bubble.code) / 1000;
  const fadeIn = Math.min(1, age * 10);
  const fadeOut = Math.min(1, (life - age) * 3);
  return Math.max(0, Math.min(fadeIn, fadeOut));
}

export function drawBubbles(
  ctx: CanvasRenderingContext2D,
  pose: Pose,
  settings: Settings,
  now: number,
): void {
  if (!settings.showKeyBubbles) return;

  for (const bubble of pose.bubbles) {
    const alpha = bubbleAlpha(bubble, now);
    if (alpha <= 0.01) continue;

    const text = labelFor(bubble.code, settings.layout);
    const width = bubbleWidth(ctx, text);

    const age = Math.max(0, (now - bubble.atMs) / 1000);
    const x = bubble.x + Math.sin(bubble.id * 2.4) * age * 9;
    const y = bubble.y - age * 65;

    ctx.save();
    ctx.globalAlpha = alpha;

    drawBubbleSurface(ctx, x - width / 2, y, width);

    ctx.fillStyle = SCENE_COLORS.bubbleText;
    ctx.font = BUBBLE_FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x, y + 11.5);

    ctx.restore();
  }

  if (pose.mouseToast && !pose.privacy && !pose.paused) {
    drawMouseToast(ctx, pose, pose.mouseToast, settings, now);
  }
}

/** Caps Lock status sits by the keyboard instead of covering the cat. */
export function drawCapsBadge(ctx: CanvasRenderingContext2D, pose: Pose): void {
  if (pose.capsAlpha <= 0.01) return;

  const anchor = projectBoard(KEYBOARD.x + 18, KEYBOARD.y);
  const x = anchor.x - 6;
  const y = anchor.y - 37;

  ctx.save();
  ctx.globalAlpha = pose.capsAlpha;
  ctx.beginPath();
  ctx.roundRect(x - 13, y - 12, 26, 24, 8);
  ctx.fillStyle = SCENE_COLORS.caps;
  ctx.fill();
  ctx.fillStyle = SCENE_COLORS.capsInk;
  ctx.font = '700 14px -apple-system, sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("⇪", x, y + 1);

  ctx.restore();
}

/** 睡着时冒出来的 z。 */
export function drawSleepMarks(
  ctx: CanvasRenderingContext2D,
  pose: Pose,
  now: number,
  head: { headX: number; headY: number; sleepMarkOffsetX?: number },
): void {
  if (!pose.sleeping) return;

  const t = now / 1000;
  const baseX = head.headX + pose.headLean.x + (head.sleepMarkOffsetX ?? 74);
  const baseY = head.headY - 22;

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#7c7888";

  for (let i = 0; i < 3; i += 1) {
    const phase = (t * 0.45 + i / 3) % 1;
    const alpha = Math.sin(phase * Math.PI);
    if (alpha <= 0.02) continue;

    ctx.globalAlpha = alpha * 0.75;
    ctx.font = `600 ${9 + phase * 8}px -apple-system, sans-serif`;
    ctx.fillText("z", baseX + phase * 16, baseY - phase * 32);
  }

  ctx.restore();
}
