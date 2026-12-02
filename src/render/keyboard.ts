import { clamp, lerp } from "../core/mathx";
import { KEY_FLASH_MS } from "../pet/types";
import {
  BOARD_SURFACE_LIFT,
  KEY_BEVEL,
  KEY_LIFT,
  KEYBOARD,
  projectBoard,
  type Pt,
  type Rect,
} from "../scene/layout";
import { keyGrid, type KeyCell } from "../scene/keymap";
import type { Settings } from "../settings/types";
import { logVisual } from "./diagnostics";
import { KEYBOARD_COLORS } from "./palette";
import { fillPolygon, polygonPath } from "./path";

const DOWN_DEPTH = 0.45;

const NO_PRESS: ReadonlySet<string> = new Set<string>();
const NO_FLASH: ReadonlyMap<string, number> = new Map<string, number>();
const MODIFIERS = new Set([
  "Tab", "CapsLock", "Backspace", "ShiftLeft", "ShiftRight",
  "ControlLeft", "AltLeft", "MetaLeft", "MetaRight", "AltRight", "Fn",
]);

const CAP_COLORS = {
  standard: [KEYBOARD_COLORS.cap, KEYBOARD_COLORS.capSide, KEYBOARD_COLORS.capFront],
  modifier: [KEYBOARD_COLORS.capModifier, KEYBOARD_COLORS.capSideModifier, KEYBOARD_COLORS.capFrontModifier],
  accent: [KEYBOARD_COLORS.capAccent, KEYBOARD_COLORS.capSideAccent, KEYBOARD_COLORS.capFrontAccent],
  down: [KEYBOARD_COLORS.capDown, KEYBOARD_COLORS.capDownSide, KEYBOARD_COLORS.capDownSide],
} as const;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function quadRect(r: Rect, lift: number): [Pt, Pt, Pt, Pt] {
  return quadBox({ x: r.x, y: r.y, w: r.width, h: r.height }, lift);
}

function quadBox(b: Box, lift: number): [Pt, Pt, Pt, Pt] {
  return [
    projectBoard(b.x, b.y, lift),
    projectBoard(b.x + b.w, b.y, lift),
    projectBoard(b.x + b.w, b.y + b.h, lift),
    projectBoard(b.x, b.y + b.h, lift),
  ];
}

function insetBox(b: Box, by: number): Box {
  return {
    x: b.x + by,
    y: b.y + by,
    w: Math.max(0.5, b.w - by * 2),
    h: Math.max(0.5, b.h - by * 2),
  };
}

/** 向外扩张：外壳顶面比底盘外扩一圈，形成包住键区的边框。 */
function outset(r: Rect, by: number): Rect {
  return {
    x: r.x - by,
    y: r.y - by,
    width: r.width + by * 2,
    height: r.height + by * 2,
  };
}

const SHELL = outset(KEYBOARD, 3);
const UPPER_CORNER = projectBoard(SHELL.x, SHELL.y, BOARD_SURFACE_LIFT);
const LOWER_CORNER = projectBoard(SHELL.x, SHELL.y + SHELL.height, -1);
export const KEYBOARD_TOP = UPPER_CORNER.y;

/** Approximate the projected trapezoid rather than blocking its empty upper corners. */
export function keyboardHitSpan(top: number, bottom: number): { left: number; right: number } | undefined {
  const padding = 2;
  if (top >= LOWER_CORNER.y + padding || bottom <= UPPER_CORNER.y - padding) return;
  const depth = clamp((bottom - UPPER_CORNER.y + padding) / (LOWER_CORNER.y - UPPER_CORNER.y), 0, 1);
  const left = lerp(UPPER_CORNER.x, LOWER_CORNER.x, depth) - padding;
  const center = KEYBOARD.x + KEYBOARD.width / 2;
  return { left, right: 2 * center - left };
}

/** 键盘投影后占据的屏幕范围，缓存层只需要这么大。 */
function boardBounds(): Rect {
  const pad = 2;
  const corners = [...quadRect(SHELL, BOARD_SURFACE_LIFT), ...quadRect(SHELL, -1)];

  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const minX = Math.min(...xs) - pad;
  const minY = Math.min(...ys) - pad;
  const maxX = Math.max(...xs) + pad;
  const maxY = Math.max(...ys) + pad;

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function drawCap(
  ctx: CanvasRenderingContext2D,
  cell: KeyCell,
  down: boolean,
  showLegend: boolean,
): void {
  const seam = 0.35;
  const base: Box = {
    x: cell.ground.x + seam,
    y: cell.ground.y,
    w: Math.max(1, cell.ground.w - seam * 2),
    h: cell.ground.h,
  };
  const capHeight = down ? KEY_LIFT * DOWN_DEPTH : KEY_LIFT;

  const bevel = Math.min(KEY_BEVEL, base.w * 0.28, base.h * 0.3);
  const topRect = insetBox(base, bevel);

  const bottom = quadBox(base, BOARD_SURFACE_LIFT);
  const top = quadBox(topRect, BOARD_SURFACE_LIFT + capHeight);

  const variant = cell.code === "Enter" ? "accent" : MODIFIERS.has(cell.code) ? "modifier" : "standard";
  const [face, side, front] = CAP_COLORS[down ? "down" : variant];

  fillPolygon(ctx, [top[0], top[1], bottom[1], bottom[2], bottom[3], bottom[0]], side, 1);
  fillPolygon(ctx, [top[3], top[2], bottom[2], bottom[3]], front);
  fillPolygon(ctx, top, face, bevel * 0.5);
  if (showLegend) drawLegend(ctx, cell, capHeight);
}

function drawLegend(ctx: CanvasRenderingContext2D, cell: KeyCell, capHeight: number): void {
  if (!cell.label) return;
  const anchor = projectBoard(
    cell.ground.x + cell.ground.w / 2,
    cell.ground.y + cell.ground.h / 2,
    BOARD_SURFACE_LIFT + capHeight,
  );

  ctx.save();
  ctx.translate(anchor.x, anchor.y);
  ctx.rotate(Math.PI);
  ctx.fillStyle = KEYBOARD_COLORS.legend;
  ctx.font = '600 6.5px -apple-system, "PingFang SC", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(cell.label, 0, 0.4);
  ctx.restore();
}

/**
 * 画整块键盘。
 *
 * 一次要过 40 多个键、每个键三层填充，是场景里最重的一段。
 * 稳态下整块会被缓存成一张位图，只有真的在敲键盘时才重画。
 */
export function paintBoard(
  ctx: CanvasRenderingContext2D,
  settings: Settings,
  pressed: ReadonlySet<string> = NO_PRESS,
  flashes: ReadonlyMap<string, number> = NO_FLASH,
  now = 0,
): void {
  const cells = keyGrid(settings.layout);

  const base = quadRect(SHELL, -1);
  const top = quadRect(SHELL, BOARD_SURFACE_LIFT);
  fillPolygon(ctx, base, KEYBOARD_COLORS.shellEdge, 6);
  fillPolygon(ctx, [top[0], top[1], base[2], base[3]], KEYBOARD_COLORS.shellSide, 5);
  const shellTop = polygonPath(top, 5);
  ctx.fillStyle = KEYBOARD_COLORS.shell;
  ctx.fill(shellTop);
  ctx.lineWidth = 0.85;
  ctx.strokeStyle = KEYBOARD_COLORS.shellRim;
  ctx.stroke(shellTop);
  fillPolygon(ctx, quadRect(KEYBOARD, BOARD_SURFACE_LIFT), KEYBOARD_COLORS.shellInset, 3.5);

  for (const cell of cells) {
    const flashAt = flashes.get(cell.code);
    const flashing = flashAt !== undefined && now - flashAt < KEY_FLASH_MS;
    drawCap(ctx, cell, pressed.has(cell.code) || flashing, settings.showKeyLabels);
  }
}

interface LayerCache {
  canvas: HTMLCanvasElement;
  x: number;
  y: number;
  w: number;
  h: number;
}

export class KeyboardLayer {
  private cache: LayerCache | null = null;
  private cacheKey = "";

  /**
   * @param dpr   设备像素比（已封顶）
   * @param scale 桌宠整体缩放
   */
  draw(
    ctx: CanvasRenderingContext2D,
    settings: Settings,
    dpr: number,
    scale: number,
    pressed: ReadonlySet<string>,
    flashes: ReadonlyMap<string, number>,
    now: number,
  ): void {
    let active = pressed.size > 0;
    if (!active) {
      for (const [code, at] of flashes) {
        if (now - at < KEY_FLASH_MS && isLetterOrKey(code)) {
          active = true;
          break;
        }
      }
    }

    if (active) {
      paintBoard(ctx, settings, pressed, flashes, now);
      return;
    }

    const key = `${dpr.toFixed(2)}|${scale.toFixed(2)}|${settings.layout}|${settings.showKeyLabels ? 1 : 0}`;
    if (this.cacheKey !== key) this.build(settings, dpr, scale, key);

    const layer = this.cache;
    if (!layer) {
      paintBoard(ctx, settings);
      return;
    }
    ctx.drawImage(layer.canvas, layer.x, layer.y, layer.w, layer.h);
  }

  private build(settings: Settings, dpr: number, scale: number, key: string): void {
    const startedAt = performance.now();
    const bounds = boardBounds();
    const factor = Math.max(1, dpr * scale);
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(bounds.width * factor);
    canvas.height = Math.ceil(bounds.height * factor);

    const g = canvas.getContext("2d");
    if (!g) {
      this.cache = null;
      this.cacheKey = key;
      logVisual("keyboard-cache-fallback", { layout: settings.layout, dpr, scale }, "warn");
      return;
    }

    g.setTransform(factor, 0, 0, factor, -bounds.x * factor, -bounds.y * factor);
    paintBoard(g, settings);

    this.cache = {
      canvas,
      x: bounds.x,
      y: bounds.y,
      w: canvas.width / factor,
      h: canvas.height / factor,
    };
    this.cacheKey = key;
    logVisual("keyboard-cache-ready", {
      layout: settings.layout,
      dpr,
      scale,
      elapsedMs: Math.round((performance.now() - startedAt) * 10) / 10,
    });
  }
}

function isLetterOrKey(code: string): boolean {
  return !code.startsWith("Mouse") && !code.startsWith("Wheel");
}
