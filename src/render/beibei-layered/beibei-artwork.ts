import { CHARACTER_ARTWORK_VERSION, logVisual } from "../diagnostics";
import closedUrl from "./art/head-closed.webp";
import headUrl from "./art/head.webp";
import sideUrl from "./art/head-side.webp";
import legLeftUrl from "./art/leg-l.webp";
import legRightUrl from "./art/leg-r.webp";
import tailUrl from "./art/tail.webp";
import torsoUrl from "./art/torso.webp";

export interface BeibeiBodyArt {
  /** 躯干纹理：顶部那条暗带已经在加载时提亮到胸口白（见 prepareTorso）。 */
  torso: CanvasImageSource;
  tail: HTMLImageElement;
  /** 前腿精灵（照身体画风生成的一对腿切出来的）。 */
  legLeft: CanvasImageSource;
  legRight: CanvasImageSource;
  /** 从头部贴图里裁下来的一块灰毛，胸口那颗心用它来填。 */
  fur: CanvasImageSource;
  /**
   * 贴图自己的胸口白，铺在身体和前腿轮廓里当底色（贴图半透明的地方会露出它）。
   * 不能用调色板的 muzzle：那是纯白，比贴图的暖白亮一截，脖子那截会露出一条白带。
   */
  underlay: string;
}

/** 一个视角的头：睁眼，以及可选的闭眼。 */
export interface BeibeiViewArt {
  open: HTMLImageElement;
  closed?: HTMLImageElement;
}

export interface BeibeiArtwork {
  head: HTMLImageElement;
  /** 闭眼版本；加载失败时头就一直睁着眼。 */
  closed?: HTMLImageElement;
  body: BeibeiBodyArt;
  /**
   * 头转向画面右侧的各个视角，角度从小到大，和 beibei-views.ts 里 HEAD_VIEWS[1..] 一一对应。
   * 转头时在相邻两个视角之间变形；一张都没有就只做正面的视差。
   */
  views?: readonly BeibeiViewArt[];
  /**
   * 转头用的帧序列（从“只有头在转”的视频里抽帧得到，角度从小到大）。
   * 有它就优先用帧序列：相邻两帧直接混合，内容不会在两张画之间跳。
   */
  frames?: readonly HTMLImageElement[];
  /**
   * 向左转的帧序列（同样是视频抽帧）。两侧各用自己的真实帧，不做镜像——
   * 镜像会让受光方向反过来，过中线时明暗会跳。
   */
  framesLeft?: readonly HTMLImageElement[];
  /**
   * 闭眼帧序列，和睁眼帧一一对应（同序号 = 同角度）。
   * 眨眼时整帧换成闭眼帧——闭眼帧是提前拼好的“这一帧的睁眼图 + 只换了眼睛那一块”，
   * 眼睛块取自画师那张正脸闭眼图，按每一帧量到的眼睛位置和大小摆上去，
   * 所以除眼睛以外一个像素都不动。
   */
  closedRight?: readonly HTMLImageElement[];
  closedLeft?: readonly HTMLImageElement[];
}

/** 帧序列的地址，按文件名排序（第 0 帧是正脸）。 */
const frameModules = import.meta.glob("./art/head-f*.webp", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const FRAME_URLS: readonly string[] = Object.keys(frameModules).sort().map((key) => frameModules[key]);
const leftModules = import.meta.glob("./art/head-l*.webp", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const FRAME_LEFT_URLS: readonly string[] = Object.keys(leftModules).sort().map((key) => leftModules[key]);
const closedRightModules = import.meta.glob("./art/headcr*.webp", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const CLOSED_RIGHT_URLS: readonly string[] = Object.keys(closedRightModules).sort().map((key) => closedRightModules[key]);
const closedLeftModules = import.meta.glob("./art/headcl*.webp", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const CLOSED_LEFT_URLS: readonly string[] = Object.keys(closedLeftModules).sort().map((key) => closedLeftModules[key]);

let artwork: BeibeiArtwork | undefined;
let pending = false;
let attempt = 0;

export function currentBeibeiArtwork(): BeibeiArtwork | undefined {
  return artwork;
}

function loadImage(url: string, part: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const finish = (error?: string) => {
      clearTimeout(timer);
      image.onload = image.onerror = null;
      if (error) reject(new Error(`${part}-${error}`));
      else resolve(image);
    };
    const timer = setTimeout(() => finish("timed-out"), 8000);
    image.onload = () => finish();
    image.onerror = () => finish("load-failed");
    image.src = url;
  });
}

/** 选填的图：缺了只是少一个表情或一个视角。 */
const optional = (url: string, part: string): Promise<HTMLImageElement | undefined> =>
  loadImage(url, part).catch(() => undefined);

/** 头部贴图里一块干净的灰毛（右脸颊下方），裁下来给胸口的心当纹理。 */
const FUR_SOURCE = { x: 780, y: 590, w: 64, h: 64 };

function furPatch(head: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = FUR_SOURCE.w;
  canvas.height = FUR_SOURCE.h;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.drawImage(head, FUR_SOURCE.x, FUR_SOURCE.y, FUR_SOURCE.w, FUR_SOURCE.h, 0, 0, FUR_SOURCE.w, FUR_SOURCE.h);
  }
  return canvas;
}

/**
 * 躯干贴图顶部那条暗带（实测中间那段 221,210,204，胸口是 245,238,230）正好在头后面：
 * 头一转开，露出来的就是这一截，比胸口暗一圈，像围了条灰领子。
 * 加载时把它按“局部均值 → 胸口白”提亮：偏移量取自缩小再放大的均值图，
 * 毛丝的明暗对比原样保留，只把大块的亮度差抹平；这一行以上整条提亮，到 gone 那一行归零。
 */
const NECK_BAND_FULL_Y = 185;
const NECK_BAND_GONE_Y = 215;
/** 胸口白的取样区（贴图坐标）。 */
const CHEST_SAMPLE = { x: 330, y: 215, w: 240, h: 45 };
/** 局部均值每多少像素取一个点。 */
const MEAN_CELL = 25;
const FALLBACK_CHEST = "#f5eee6";

function hexByte(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0");
}

function prepareTorso(image: HTMLImageElement): { torso: CanvasImageSource; underlay: string } {
  const fallback = { torso: image as CanvasImageSource, underlay: FALLBACK_CHEST };
  if (typeof document === "undefined") return fallback;
  const w = image.naturalWidth;
  const h = image.naturalHeight;
  if (!w || !h) return fallback;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return fallback;
  ctx.drawImage(image, 0, 0);
  const frame = ctx.getImageData(0, 0, w, h);
  const px = frame.data;

  // 胸口白：贴图自己的暖白，底色也用它
  let red = 0;
  let green = 0;
  let blue = 0;
  let count = 0;
  for (let y = CHEST_SAMPLE.y; y < CHEST_SAMPLE.y + CHEST_SAMPLE.h; y++) {
    for (let x = CHEST_SAMPLE.x; x < CHEST_SAMPLE.x + CHEST_SAMPLE.w; x++) {
      const i = (y * w + x) * 4;
      if (px[i + 3] > 200) {
        red += px[i];
        green += px[i + 1];
        blue += px[i + 2];
        count++;
      }
    }
  }
  if (!count) return fallback;
  const chest = [red / count, green / count, blue / count];
  const underlay = `#${hexByte(chest[0])}${hexByte(chest[1])}${hexByte(chest[2])}`;

  // 局部均值：先把贴图叠在胸口白上（半透明处露出的是底色，和画出来时一致），缩小再放大
  const base = document.createElement("canvas");
  base.width = w;
  base.height = h;
  const baseCtx = base.getContext("2d");
  if (!baseCtx) return { torso: canvas, underlay };
  baseCtx.fillStyle = underlay;
  baseCtx.fillRect(0, 0, w, h);
  baseCtx.drawImage(image, 0, 0);
  const small = document.createElement("canvas");
  small.width = Math.max(1, Math.ceil(w / MEAN_CELL));
  small.height = Math.max(1, Math.ceil(h / MEAN_CELL));
  const smallCtx = small.getContext("2d");
  if (!smallCtx) return { torso: canvas, underlay };
  smallCtx.imageSmoothingEnabled = true;
  smallCtx.imageSmoothingQuality = "high";
  smallCtx.drawImage(base, 0, 0, small.width, small.height);
  const blurred = document.createElement("canvas");
  blurred.width = w;
  blurred.height = h;
  const blurredCtx = blurred.getContext("2d", { willReadFrequently: true });
  if (!blurredCtx) return { torso: canvas, underlay };
  blurredCtx.imageSmoothingEnabled = true;
  blurredCtx.imageSmoothingQuality = "high";
  blurredCtx.drawImage(small, 0, 0, w, h);
  const mean = blurredCtx.getImageData(0, 0, w, h).data;

  for (let y = 0; y < NECK_BAND_GONE_Y && y < h; y++) {
    const t = Math.max(0, Math.min(1, (y - NECK_BAND_FULL_Y) / (NECK_BAND_GONE_Y - NECK_BAND_FULL_Y)));
    const weight = 1 - t * t * (3 - 2 * t);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (px[i + 3] === 0) continue;
      px[i] = Math.max(0, Math.min(255, px[i] + (chest[0] - mean[i]) * weight));
      px[i + 1] = Math.max(0, Math.min(255, px[i + 1] + (chest[1] - mean[i + 1]) * weight));
      px[i + 2] = Math.max(0, Math.min(255, px[i + 2] + (chest[2] - mean[i + 2]) * weight));
    }
  }
  ctx.putImageData(frame, 0, 0);
  return { torso: canvas, underlay };
}

/** 选中 beibei 时加载。贴图就绪之前照常画程序化的猫，就绪后整体换成插画。 */
export function prepareBeibeiArtwork(): void {
  const fields = { breed: "mine", artworkVersion: CHARACTER_ARTWORK_VERSION };
  if (artwork || pending) {
    logVisual("beibei-artwork-reused", { ...fields, attempt, state: artwork ? "ready" : "loading" });
    return;
  }
  pending = true;
  attempt++;
  const startedAt = performance.now();
  logVisual("beibei-artwork-loading", { ...fields, attempt, retry: attempt > 1 });
  // 身体任何一块缺了都退回程序化版本；闭眼和转过去的视角是选填的。
  void Promise.all([
    loadImage(headUrl, "head"),
    optional(closedUrl, "closed"),
    loadImage(torsoUrl, "torso"),
    loadImage(tailUrl, "tail"),
    loadImage(legLeftUrl, "leg-left"),
    loadImage(legRightUrl, "leg-right"),
    optional(sideUrl, "view-side"),
    Promise.all(FRAME_URLS.map((url, i) => optional(url, `frame-${i}`))),
    Promise.all(FRAME_LEFT_URLS.map((url, i) => optional(url, `frame-left-${i}`))),
    Promise.all(CLOSED_RIGHT_URLS.map((url, i) => optional(url, `closed-right-${i}`))),
    Promise.all(CLOSED_LEFT_URLS.map((url, i) => optional(url, `closed-left-${i}`))),
  ])
    .then(([head, closed, torso, tail, legLeft, legRight, side, frames, framesLeft, closedRight, closedLeft]) => {
      // 视角要连得上才用：中间缺一张，后面的就接不上，只保留开头连续的那几个。
      // 侧视是从和正视同一张转面表里裁的（花纹同源）；闭眼版还没重做，所以侧视先不带闭眼帧。
      const chain: (HTMLImageElement | undefined)[] = [side];
      const views: BeibeiViewArt[] = [];
      for (const open of chain) {
        if (!open) break;
        views.push({ open });
      }
      // 帧序列也要连续：中间缺一张就只用开头那一段
      const usable: HTMLImageElement[] = [];
      for (const frame of frames) {
        if (!frame) break;
        usable.push(frame);
      }
      const usableLeft: HTMLImageElement[] = [];
      for (const frame of framesLeft) {
        if (!frame) break;
        usableLeft.push(frame);
      }
      const prepared = prepareTorso(torso);
      artwork = {
        head,
        closed,
        body: {
          torso: prepared.torso,
          tail,
          legLeft,
          legRight,
          fur: furPatch(head),
          underlay: prepared.underlay,
        },
        views,
        frames: usable.length >= 2 ? usable : undefined,
        framesLeft: usableLeft.length >= 2 ? usableLeft : undefined,
        closedRight: closedRight.every((image) => image) ? (closedRight as HTMLImageElement[]) : undefined,
        closedLeft: closedLeft.every((image) => image) ? (closedLeft as HTMLImageElement[]) : undefined,
      };
      logVisual("beibei-artwork-ready", {
        ...fields, attempt, closed: Boolean(closed), views: views.length, frames: usable.length,
        closedFrames: closedRight.length + closedLeft.length,
        elapsedMs: Math.round(performance.now() - startedAt),
      });
    })
    .catch((error: unknown) => {
      logVisual("beibei-artwork-fallback", {
        ...fields, attempt, reason: String(error), elapsedMs: Math.round(performance.now() - startedAt),
      }, "warn");
    })
    .finally(() => { pending = false; });
}
