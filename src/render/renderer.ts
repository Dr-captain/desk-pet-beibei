import type { Pose } from "../pet/types";
import type { Settings } from "../settings/types";
import { BASE_SCALE, KEYBOARD, MOUSE_CENTER, rigForBreed, SIT, STAGE } from "../scene/layout";
import { drawCat, drawForepaws } from "./cat";
import { drawHambao, drawHambaoPaws } from "./hambao";
import { hasCoatTextures } from "./coat-texture";
import { CHARACTER_ARTWORK_VERSION, logVisual } from "./diagnostics";
import {
  drawBubbles,
  drawCapsBadge,
  drawMouseDevice,
  drawSleepMarks,
  drawSoftShadow,
} from "./fx";
import { KEYBOARD_TOP, KeyboardLayer } from "./keyboard";
import { PALETTES } from "./palette";
import { drawPenguin, drawPenguinFlippers, hasDownTexture } from "./penguin";

/** DPR 封顶。3x 屏上再往上加只会让每帧多算一倍像素，看不出区别。 */
const MAX_DPR = 2.5;

function drawCharacter(ctx: CanvasRenderingContext2D, pose: Pose, breed: Settings["breed"]) {
  if (breed === "hambao") return { kind: "dog" as const, paws: drawHambao(ctx, pose) };
  if (breed === "penguin") return { kind: "penguin" as const, flippers: drawPenguin(ctx, pose) };
  return { kind: "cat" as const, coat: drawCat(ctx, pose, PALETTES[breed]) };
}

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

    const penguin = settings.breed === "penguin";
    const rig = rigForBreed(settings.breed);
    const textureCacheHit = appearanceChanged &&
      (penguin ? hasDownTexture() : hasCoatTextures(settings.breed === "silver"));
    const shadowY = settings.breed === "hambao" ? 339 : penguin ? 332 : 347;
    drawSoftShadow(ctx, rig.centerX + pose.trunk.x * 0.7, shadowY, 92, 16, 0.21);
    drawSoftShadow(ctx, KEYBOARD.x + KEYBOARD.width / 2, 415, 146, 12, 0.18);

    const pet = drawCharacter(ctx, pose, settings.breed);

    // 键鼠叠在身体上，再画搭在键鼠上的爪子。
    this.keyboard.draw(ctx, settings, dpr, scale, pose.pressed, pose.flashes, now);
    drawMouseDevice(ctx, pose, settings.reducedMotion);
    if (pet.kind === "penguin") {
      drawPenguinFlippers(ctx, pet.flippers, KEYBOARD_TOP, pose);
    } else if (pet.kind === "dog") {
      drawHambaoPaws(ctx, pet.paws, KEYBOARD_TOP, pose);
    } else {
      drawForepaws(ctx, pet.coat, KEYBOARD_TOP, pose);
    }

    drawCapsBadge(ctx, pose);
    drawSleepMarks(ctx, pose, now, rig);
    drawBubbles(ctx, pose, settings, now);

    ctx.restore();

    if (appearanceChanged) {
      logVisual(previous ? "appearance-applied" : "scene-ready", {
        breed: settings.breed,
        previousBreed: previous?.breed ?? "",
        character: pet.kind,
        artworkVersion: CHARACTER_ARTWORK_VERSION,
        textureCacheHit,
        layout: settings.layout,
        showKeyLabels: settings.showKeyLabels,
        reducedMotion: settings.reducedMotion,
        forelegRim: !penguin,
        keyboardFacing: "pet",
        matchedEyeSize: penguin || settings.breed === "silver",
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
