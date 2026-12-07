import { characterForBreed } from "../pet/characters";
import type { Pose } from "../pet/types";
import type { Settings } from "../settings/types";
import { BASE_SCALE, KEYBOARD, MOUSE_CENTER, SIT, STAGE } from "../scene/layout";
import { CHARACTER_ARTWORK_VERSION, logVisual } from "./diagnostics";
import {
  drawBubbles,
  drawCapsBadge,
  drawMouseDevice,
  drawSleepMarks,
  drawSoftShadow,
} from "./fx";
import { KEYBOARD_TOP, KeyboardLayer } from "./keyboard";

/** DPR 封顶。3x 屏上再往上加只会让每帧多算一倍像素，看不出区别。 */
const MAX_DPR = 2.5;

export class Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly keyboard = new KeyboardLayer();
  private dpr = 1;
  private renderedSettings: Settings | undefined;
  private renderedDpr = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      logVisual("context-unavailable", {}, "error");
      throw new Error("当前环境无法创建 Canvas 2D 上下文");
    }
    this.ctx = ctx;
    this.resize();
  }

  get pixelRatio(): number {
    return this.dpr;
  }

  resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const width = Math.round(STAGE.width * dpr);
    const height = Math.round(STAGE.height * dpr);
    if (
      this.dpr === dpr &&
      this.canvas.width === width &&
      this.canvas.height === height &&
      this.canvas.style.width
    ) return;
    this.dpr = dpr;

    this.canvas.width = width;
    this.canvas.height = height;
    this.canvas.style.width = `${STAGE.width}px`;
    this.canvas.style.height = `${STAGE.height}px`;
  }

  draw(pose: Pose, settings: Settings, now: number): void {
    const ctx = this.ctx;
    const dpr = this.dpr;
    const scale = settings.scale * BASE_SCALE;
    const previous = this.renderedSettings;
    const appearanceChanged =
      previous?.breed !== settings.breed ||
      previous.scale !== settings.scale ||
      previous.layout !== settings.layout ||
      previous.showKeyLabels !== settings.showKeyLabels ||
      previous.reducedMotion !== settings.reducedMotion ||
      this.renderedDpr !== dpr;
    const startedAt = appearanceChanged ? performance.now() : 0;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, STAGE.width, STAGE.height);

    ctx.save();
    // 以坐点为支点整体缩放，缩放不会改变任何内部坐标
    ctx.translate(SIT.x, SIT.y);
    ctx.scale(scale, scale);
    ctx.translate(-SIT.x, -SIT.y);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    const { rig, appearance } = characterForBreed(settings.breed);
    const textureCacheHit = appearanceChanged && appearance.hasTextures();
    if (previous?.breed !== settings.breed) appearance.prepare?.();
    drawSoftShadow(ctx, rig.centerX + pose.trunk.x * 0.7, appearance.shadowY, 92, 16, 0.21);
    drawSoftShadow(ctx, KEYBOARD.x + KEYBOARD.width / 2, 415, 146, 12, 0.18);

    const drawForeground = appearance.drawBody(ctx, pose);

    // 键鼠叠在身体上，再画搭在键鼠上的爪子。
    this.keyboard.draw(ctx, settings, dpr, scale, pose.pressed, pose.flashes, now);
    drawMouseDevice(ctx, pose, settings.reducedMotion);
    drawForeground?.(KEYBOARD_TOP);

    drawCapsBadge(ctx, pose);
    drawSleepMarks(ctx, pose, now, rig);
    drawBubbles(ctx, pose, settings, now);

    ctx.restore();

    if (appearanceChanged) {
      logVisual(previous ? "appearance-applied" : "scene-ready", {
        breed: settings.breed,
        previousBreed: previous?.breed ?? "",
        character: appearance.kind,
        artworkVersion: CHARACTER_ARTWORK_VERSION,
        textureCacheHit,
        layout: settings.layout,
        showKeyLabels: settings.showKeyLabels,
        reducedMotion: settings.reducedMotion,
        forelegRim: appearance.forelegRim,
        keyboardFacing: "pet",
        matchedEyeSize: appearance.matchedEyeSize,
        mouseX: MOUSE_CENTER.x,
        scale: settings.scale,
        dpr,
        elapsedMs: Math.round((performance.now() - startedAt) * 10) / 10,
      });
    }
    this.renderedSettings = settings;
    this.renderedDpr = dpr;
  }
}
