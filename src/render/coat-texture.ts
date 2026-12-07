import { logVisual } from "./diagnostics";
import type { Project } from "./head-frame";

type Texture = "face" | "ruff" | "short-face" | "short-body" | "short-face-clean" | "short-body-clean";

/** 白毛面积大的猫用的短毛纹理：毛丝位置相同，只是深色墨水淡很多。 */
const isClean = (texture: Texture): boolean =>
  texture === "short-face-clean" || texture === "short-body-clean";
const isFace = (texture: Texture): boolean =>
  texture === "face" || texture === "short-face" || texture === "short-face-clean";

// 毛丝只在第一次显示时绘制。固定毛流和采样位置，转头或呼吸时纹理跟着轮廓移动。
const layers = new Map<Texture, HTMLCanvasElement | null>();
const WIDTH = 184;
const HEIGHT = 152;
const TOP = -60;
const DENSITY = 3;

function paintStrands(ctx: CanvasRenderingContext2D, texture: Texture): void {
  let seed = 7103;
  const sample = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  const onFace = isFace(texture);
  const short = texture !== "face" && texture !== "ruff";
  const inks = isClean(texture)
    // 白毛上深色毛丝太显眼，像沾了灰，所以减到原来的一半以下。
    ? ["#4033340a", "#f4ddc51c", "#fff6e522"]
    : short
      ? ["#4033341a", "#f4ddc51c", "#fff6e522"]
      : ["#59545e1c", "#79747c23", "#fffaed37", "#fffaf448"];
  // 同色毛丝一次填充，短毛更细密且贴着皮肤走向。
  for (const ink of inks) {
    ctx.fillStyle = ink;
    ctx.beginPath();
    const clusters = short ? 740 : 310;
    for (let cluster = 0; cluster < clusters; cluster++) {
      const x = (sample() - 0.5) * WIDTH;
      const y = TOP + sample() * HEIGHT;
      const vx = x / (onFace ? 34 : 92) + (sample() - 0.5) * 0.34;
      const vy = onFace ? (y - 15) / 40 : 1;
      const norm = Math.max(0.2, Math.hypot(vx, vy));
      const dx = vx / norm;
      const dy = vy / norm;
      const length = short ? 2 + sample() * 4.2 : (onFace ? 5 : 8) + sample() * 12;
      const curl = (sample() - 0.5) * length * 0.40;
      for (let strand = 0; strand < 3; strand++) {
        const offset = strand * (short ? 0.72 : 1.35);
        const rootX = x - dy * offset + dx * sample() * 3;
        const rootY = y + dx * offset + dy * sample() * 3;
        const reach = length * (0.6 + sample() * 0.6);
        const midX = rootX + dx * reach * 0.55 - dy * curl;
        const midY = rootY + dy * reach * 0.55 + dx * curl;
        const width = short ? 0.26 + sample() * 0.80 : 0.35 + sample() * 0.85;
        ctx.moveTo(rootX, rootY);
        ctx.quadraticCurveTo(midX, midY, rootX + dx * reach, rootY + dy * reach);
        ctx.quadraticCurveTo(midX - dy * width, midY + dx * width, rootX, rootY);
        ctx.closePath();
      }
    }
    ctx.fill();
  }
}

/** 调用方提供部位的局部坐标系和剪裁轮廓。 */
export function drawCoatTexture(ctx: CanvasRenderingContext2D, texture: Texture): void {
  if (!layers.has(texture)) {
    const start = performance.now();
    const detail: Record<string, string> = texture === "face" || texture === "ruff"
      ? { texture, area: texture, breed: "silver" }
      : { texture, area: isFace(texture) ? "face" : "body", coat: isClean(texture) ? "shorthair-clean" : "shorthair" };
    logVisual("fur-texture-building", detail);
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH * DENSITY;
    canvas.height = HEIGHT * DENSITY;
    const paint = canvas.getContext("2d");
    if (paint) {
      paint.setTransform(DENSITY, 0, 0, DENSITY, WIDTH * DENSITY / 2, -TOP * DENSITY);
      paintStrands(paint, texture);
    }
    layers.set(texture, paint ? canvas : null);
    logVisual(paint ? "fur-texture-ready" : "fur-texture-fallback", {
      ...detail, elapsedMs: Math.round(performance.now() - start),
    }, paint ? "info" : "warn");
  }
  const layer = layers.get(texture);
  if (layer) ctx.drawImage(layer, -WIDTH / 2, TOP, WIDTH, HEIGHT);
}

/** 只在角色外观发生变化时查询，用于诊断切换角色时是否重用了毛纹。 */
export function hasCoatTextures(longhair: boolean, clean = false): boolean {
  if (longhair) return Boolean(layers.get("face") && layers.get("ruff"));
  return clean
    ? Boolean(layers.get("short-face-clean") && layers.get("short-body-clean"))
    : Boolean(layers.get("short-face") && layers.get("short-body"));
}

export function drawFaceTexture(
  ctx: CanvasRenderingContext2D, project: Project, longhair: boolean, clean = false,
): void {
  const origin = project(0, 0, 6);
  const right = project(50, 0, 6);
  const down = project(0, 50, 6);
  ctx.save();
  ctx.transform((right.x - origin.x) / 50, (right.y - origin.y) / 50,
    (down.x - origin.x) / 50, (down.y - origin.y) / 50, origin.x, origin.y);
  drawCoatTexture(ctx, longhair ? "face" : clean ? "short-face-clean" : "short-face");
  ctx.restore();
}
