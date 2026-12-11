import { CHARACTER_ARTWORK_VERSION, logVisual } from "../diagnostics";
import closedUrl from "./art/head-closed.webp";
import headUrl from "./art/head.webp";
import sideUrl from "./art/head-side.webp";
import legLeftUrl from "./art/leg-l.webp";
import legRightUrl from "./art/leg-r.webp";
import tailUrl from "./art/tail.webp";
import torsoUrl from "./art/torso.webp";

export interface BeibeiBodyArt {
  torso: HTMLImageElement;
  tail: HTMLImageElement;
  /** 前腿精灵（照身体画风生成的一对腿切出来的）。 */
  legLeft: CanvasImageSource;
  legRight: CanvasImageSource;
  /** 从头部贴图里裁下来的一块灰毛，胸口那颗心用它来填。 */
  fur: CanvasImageSource;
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
      artwork = {
        head,
        closed,
        body: {
          torso,
          tail,
          legLeft,
          legRight,
          fur: furPatch(head),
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
