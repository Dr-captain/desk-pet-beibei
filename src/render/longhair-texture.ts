import { logVisual } from "./diagnostics";

type CoatArea = "face" | "ruff";

// 毛丝只在第一次显示时绘制。固定毛流和采样位置，转头或呼吸时纹理跟着轮廓移动。
const layers = new Map<CoatArea, HTMLCanvasElement | null>();
const WIDTH = 184;
const HEIGHT = 152;
const TOP = -60;
const DENSITY = 3;

function paintStrands(ctx: CanvasRenderingContext2D, area: CoatArea): void {
  let seed = 7103;
  const sample = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  // 各簇的底部稍暗，较细的银色毛尖盖在上面。每种颜色合并成一条路径。
  for (const ink of ["#59545e1c", "#79747c23", "#fffaed37", "#fffaf448"]) {
    ctx.fillStyle = ink;
    ctx.beginPath();
    for (let cluster = 0; cluster < 310; cluster++) {
      const x = (sample() - 0.5) * WIDTH;
      const y = TOP + sample() * HEIGHT;
      const onFace = area === "face";
      const vx = x / (onFace ? 34 : 92) + (sample() - 0.5) * 0.34;
      const vy = onFace ? (y - 15) / 40 : 1;
      const norm = Math.max(0.2, Math.hypot(vx, vy));
      const dx = vx / norm;
      const dy = vy / norm;
      const length = (onFace ? 5 : 8) + sample() * 12;
      const curl = (sample() - 0.5) * length * 0.40;
      for (let strand = 0; strand < 3; strand++) {
        const offset = strand * 1.35;
        const rootX = x - dy * offset + dx * sample() * 3;
        const rootY = y + dx * offset + dy * sample() * 3;
        const reach = length * (0.6 + sample() * 0.6);
        const midX = rootX + dx * reach * 0.55 - dy * curl;
        const midY = rootY + dy * reach * 0.55 + dx * curl;
        const width = 0.35 + sample() * 0.85;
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
export function drawLonghairTexture(ctx: CanvasRenderingContext2D, area: CoatArea): void {
  if (!layers.has(area)) {
    const start = performance.now();
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH * DENSITY;
    canvas.height = HEIGHT * DENSITY;
    const paint = canvas.getContext("2d");
    if (paint) {
      paint.setTransform(DENSITY, 0, 0, DENSITY, WIDTH * DENSITY / 2, -TOP * DENSITY);
      paintStrands(paint, area);
    }
    layers.set(area, paint ? canvas : null);
    logVisual(paint ? "fur-texture-ready" : "fur-texture-fallback", {
      breed: "silver", area, elapsedMs: Math.round(performance.now() - start),
    }, paint ? "info" : "warn");
  }
  const layer = layers.get(area);
  if (layer) ctx.drawImage(layer, -WIDTH / 2, TOP, WIDTH, HEIGHT);
}
