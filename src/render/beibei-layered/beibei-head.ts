import { clamp, lerp, smoothstep } from "../../core/mathx";
import type { Pose } from "../../pet/types";
import { CAT } from "../../scene/layout";
import type { BeibeiArtwork, BeibeiViewArt } from "./beibei-artwork";
import { gazeOffset } from "./beibei-eyes";
import { FRAME_CELL, FRAME_EYES, FRAME_K, FRAME_LEFT_EYES, FRAME_LEFT_TURNS, FRAME_OX, FRAME_OY, FRAME_TURNS, type FrameEye } from "./beibei-frames";
import { HEAD_VIEWS } from "./beibei-views";
import { triangle, warpTriangle, type Pt } from "./beibei-warp";

// head.webp 等视角图都是 1024x1024（透明底）。下面几个数是正视图里量出来的：
// 耳尖在 y=110，下巴在 y=925，脸宽 70..952（胡须伸到画面两侧，不算脸宽）
const IMAGE_SIZE = 1024;
const EAR_TOP_Y = 110;
const CHIN_Y = 925;
const FACE_CENTER_X = 511.5;
const FACE_CENTER_Y = 560;
const FACE_HALF_W = 441;
const FACE_HALF_H = 380;
const EAR_ROOT_Y = 330;
/** 两只耳朵根部中心x
*/
const EAR_ROOT_X = [230, 795] as const;
/** 耳朵比脸平面靠后多少像素
*/
const EAR_BACK = 80;
/** 脸中心（鼻梁一带）比轮廓靠前多少像素
*/
const DEPTH = 230;
/** 鼻口部额外凸出的深度，以及它所在的图内位置
*/
const MUZZLE_DEPTH = 46;
const MUZZLE_Y = 640;

// 程序化头部在头部局部坐标里的耳尖和下巴
const EAR_TOP_LOCAL = -80;
const CHIN_LOCAL = 55;

/** 舞台单位 / 图内像素：按耳尖到下巴的高度对齐
*/
const SCALE = (CHIN_LOCAL - EAR_TOP_LOCAL) / (CHIN_Y - EAR_TOP_Y);

/**
 * 变形网格每边 24 格。位移场在眼睛、鼻嘴这些对应点密集的地方弯得厉害，格子太粗的话
 * 格子内部的仿射插值跟不上真实场（量过0 格时最大差 23 像素4 格时 5-8 像素），
 * 两张图又对不齐了
 */
const CELLS = 24;
const COLUMNS = Array.from({ length: CELLS + 1 }, (_, i) => (IMAGE_SIZE * i) / CELLS);
const ROWS = COLUMNS;

/** 头整体下移：让下巴和脸侧压在胸上，不然头和躯干之间会露出背景
*/
export const BEIBEI_HEAD_DROP = 12;

// ---------------------------------------------------------------- 视角之间怎么对应

/** 视线拉满时的转头量（弧度），对应最后一个视角的角度
*/
const YAW_FULL = 0.44;
/** 转头量占满的比例低于这个数就只画正视，省掉一层离屏合成
*/
const TURN_MIN = 0.004;
/** 侧视的贴图本身已经是转过去的头：正面的视差只补这么一部分，全加的话等于转了两遍
*/
const PARALLAX_SHARE = 0.35;
/**
 * 抬头（俯仰为负）时，五官相对轮廓的上移量只取这么一点。
 * 帧序列里的头是水平的：抬头只是把五官往上推、下巴那一截被拉长，拉出来的全是平铺的毛——
 * 嘴和下巴会露得很奇怪，转头时远侧的腮帮子也被撑大。低头方向是压缩下巴，没有这个问题，全量保留。
 */
const PITCH_UP_SHARE = 0.3;
/** 从水平过渡到抬头：打折系数在这么大的俯仰范围内从 1 平滑降到 PITCH_UP_SHARE（弧度） */
const PITCH_BLEND = 0.08;
/**
 * 相邻两个视角的交叉溶解宽度（占每段的比例的一半）。侧视是从同一张转面表里裁的，
 * 花纹同源，溶解带可以收窄——收窄后过渡时花纹不会发虚，重影也少。
 */
const BLEND_HALF = 0.18;
/** 画布四角和四边中点原地不动：头以外的区域不会被地标带着跑，网格也不会翻折
*/
const ANCHORS: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [512, 0], [1024, 0], [0, 512], [1024, 512], [0, 1024], [512, 1024], [1024, 1024],
];

/**
 * 相邻两个视角之间的一段：起点视角里的每个地标，以及它到下一个视角里对应地标的位移
 * 两张图各自按这个位移场变形到中间几何，五官就是对齐的
 */
interface Segment {
  from: number;
  to: number;
  /** [起点 x, y, 位移 dx, dy]，最8 个是画布边上的锚点（不动的点）
*/
  control: ReadonlyArray<readonly [number, number, number, number]>;
  /** 位移场，第一次用到时才解出来
*/
  field?: (x: number, y: number) => Pt;
}

/**
 * 位移场用薄板样条：严格经过每个对应点，同时整体最平滑
 * 之前用的逆向距离加权带着软化半径，对应点挨得近、位移又不一样时会互相稀释——量过，
 * 地标处的偏差最大到 48 像素，鼻尖、眼睛根本没对上，这就是重影的主因
 * lambda 是很小的正则项：自动量的地标有像素级噪声（尤其虹膜四角和眼睛中心挨得很近），
 * 不压一下场会在这些点之间鼓出尖峰，格子内部的插值就跟不上
 */
const FIELD_SMOOTHING = 0.001;

const SEGMENTS: readonly Segment[] = HEAD_VIEWS.slice(1).map((next, i) => {
  const base = HEAD_VIEWS[i];
  const control: (readonly [number, number, number, number])[] = Object.entries(base.landmarks).map(([name, [x, y]]) => {
    const target = next.landmarks[name] ?? [x, y];
    return [x, y, target[0] - x, target[1] - y];
  });
  for (const [x, y] of ANCHORS) control.push([x, y, 0, 0]);
  return { from: base.turn, to: next.turn, control };
});

/** 解薄板样条。坐标先归一化到 0..1，方程组的状态才好；解一次的量很小（不到一百个点）
*/
function thinPlate(control: Segment["control"]): (x: number, y: number) => Pt {
  const n = control.length;
  const m = n + 3;
  const basis = (r: number): number => (r === 0 ? 0 : r * r * Math.log(r));
  const px = control.map((c) => c[0] / IMAGE_SIZE);
  const py = control.map((c) => c[1] / IMAGE_SIZE);
  // 每行多两列：位移 dx、dy 的右端项，一起消
  const rows: Float64Array[] = [];
  for (let i = 0; i < m; i++) rows.push(new Float64Array(m + 2));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) rows[i][j] = basis(Math.hypot(px[i] - px[j], py[i] - py[j]));
    rows[i][n] = 1;
    rows[i][n + 1] = px[i];
    rows[i][n + 2] = py[i];
    rows[i][m] = control[i][2] / IMAGE_SIZE;
    rows[i][m + 1] = control[i][3] / IMAGE_SIZE;
    rows[i][i] += FIELD_SMOOTHING;
  }
  for (let j = 0; j < n; j++) {
    rows[n][j] = 1;
    rows[n + 1][j] = px[j];
    rows[n + 2][j] = py[j];
  }
  // 列主元高斯消
  for (let c = 0; c < m; c++) {
    let pivot = c;
    for (let r = c + 1; r < m; r++) if (Math.abs(rows[r][c]) > Math.abs(rows[pivot][c])) pivot = r;
    if (pivot !== c) [rows[c], rows[pivot]] = [rows[pivot], rows[c]];
    const d = rows[c][c];
    if (Math.abs(d) < 1e-12) continue;
    for (let r = c + 1; r < m; r++) {
      const f = rows[r][c] / d;
      if (f === 0) continue;
      for (let k = c; k < m + 2; k++) rows[r][k] -= f * rows[c][k];
    }
  }
  const solve = (column: number): Float64Array => {
    const x = new Float64Array(m);
    for (let r = m - 1; r >= 0; r--) {
      let s = rows[r][column];
      for (let k = r + 1; k < m; k++) s -= rows[r][k] * x[k];
      x[r] = Math.abs(rows[r][r]) < 1e-12 ? 0 : s / rows[r][r];
    }
    return x;
  };
  const wx = solve(m), wy = solve(m + 1);
  return (x, y) => {
    const nx = x / IMAGE_SIZE, ny = y / IMAGE_SIZE;
    let sx = wx[n] + wx[n + 1] * nx + wx[n + 2] * ny;
    let sy = wy[n] + wy[n + 1] * nx + wy[n + 2] * ny;
    for (let i = 0; i < n; i++) {
      const u = basis(Math.hypot(nx - px[i], ny - py[i]));
      sx += wx[i] * u;
      sy += wy[i] * u;
    }
    return { x: sx * IMAGE_SIZE, y: sy * IMAGE_SIZE };
  };
}

/** 起点视角里的一点要挪多少才落到下一个视角的对应位置
*/
function shiftAt(segment: Segment, x: number, y: number): Pt {
  segment.field ??= thinPlate(segment.control);
  return segment.field(x, y);
}

/** 当前转头量落在哪一段、段内走了多少，以及朝哪边转
*/
interface Morph {
  segment: Segment;
  index: number;
  /** 段内 0..1 是起点视角，1 是下一个视角
*/
  u: number;
  dir: 1 | -1;
  /** 整体转头0..1
*/
  turn: number;
  /** 下一个视角的权重：只在段中段0 过渡1
*/
  blend: number;
}

function morphFor(yaw: number, available: number): Morph | undefined {
  if (available < 2) return undefined;
  const turn = clamp(Math.abs(yaw) / YAW_FULL, 0, 1);
  if (turn < TURN_MIN) return undefined;
  let index = SEGMENTS.findIndex((segment) => turn <= segment.to);
  if (index < 0) index = SEGMENTS.length - 1;
  if (index > available - 2) index = available - 2;
  const segment = SEGMENTS[index];
  const u = clamp((turn - segment.from) / (segment.to - segment.from), 0, 1);
  const blend = smoothstep((u - (0.5 - BLEND_HALF)) / (2 * BLEND_HALF));
  return { segment, index, u, dir: yaw < 0 ? -1 : 1, turn, blend };
}

/** 每个网格节点在某一段、某个方向上要挪多少（图内像素）。左转用右转贴图的镜像
*/
const nodeShift = new Map<number, Pt[]>();

function shifts(morph: Morph): Pt[] {
  const key = morph.index * 2 + (morph.dir > 0 ? 1 : 0);
  let cache = nodeShift.get(key);
  if (!cache) {
    cache = [];
    for (const y of ROWS) {
      for (const x of COLUMNS) {
        // 镜像的贴图里，起点视角的 (x, y) 对应的是镜像前的 (1024 - x, y)
        const q = morph.dir > 0 ? shiftAt(morph.segment, x, y) : shiftAt(morph.segment, IMAGE_SIZE - x, y);
        cache.push(morph.dir > 0 ? q : { x: -q.x, y: q.y });
      }
    }
    nodeShift.set(key, cache);
  }
  return cache;
}

// ---------------------------------------------------------------- 各个视角的底
/**
 * 插画自带的竖瞳和高光必须先抹掉，再按视线重画一只：只往上叠新瞳孔的话，
 * 贴图里原来那道竖缝会一直留在中间——看着就是"一个会动、一个不动的两个瞳孔"。
 * 抹的过程见 erasePupil，结果按视角缓存成"只有虹膜"的底版（irisPlate）。
 */
type PupilSpec = (typeof HEAD_VIEWS)[number]["pupils"][number];

const PUPIL_INK = "#1c1916";
/** 抹瞳孔时往外多擦几个像素：贴图里瞳孔的边是软的。 */
const PUPIL_ERASE = 5;
/** 角膜高光相对瞳孔中心的位置和大小（按瞳孔的半宽、半高取）。 */
const SHINE = { dx: -0.62, dy: -0.5, r: 0.3, halo: 1.85 };

/** 瞳孔参数 → 虹膜椭圆：emit-views 里约定 rx = 0.26·虹膜宽、ry = 0.42·虹膜高。 */
function irisOf(pupil: PupilSpec): { x: number; y: number } {
  return { x: pupil[2] / 0.26 / 2, y: pupil[3] / 0.42 / 2 };
}

/** 虹膜像素的判据：太亮是白毛/高光，太暗是描边，几乎没颜色的是眼白。 */
function irisPixel(data: Uint8ClampedArray, i: number): boolean {
  if (data[i + 3] < 200) return false;
  const r = data[i], g = data[i + 1], b = data[i + 2];
  const luma = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
  const sat = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
  // 上眼睑投在虹膜上的影子也算虹膜：门槛卡太高的话，瞳孔上方取样取不到，只能拿下方的高光色糊上去，
  // 那一片会比周围亮一截，往下看时特别明显
  return luma > 0.18 && luma < 0.86 && sat > 0.05;
}

/**
 * 把一只眼睛抹成"只有虹膜"：瞳孔椭圆（外扩几个像素，带走软边）和最亮的那个高光点
 * 都换成附近的虹膜颜色。逐行取被擦区域左右两侧的颜色做线性插值——虹膜的明暗主要是上下
 * 渐变，横向插值不会破坏它；两侧取样往外扫，跳过描边、眼睑阴影和高光本身。
 */
function erasePupil(ctx: CanvasRenderingContext2D, pupil: PupilSpec, size = IMAGE_SIZE): void {
  const [cx, cy, rx, ry] = pupil;
  const iris = irisOf(pupil);
  const left = Math.max(0, Math.floor(cx - iris.x));
  const top = Math.max(0, Math.floor(cy - iris.y));
  const w = Math.min(size - left, Math.ceil(2 * iris.x) + 2);
  const h = Math.min(size - top, Math.ceil(2 * iris.y) + 2);
  if (w <= 0 || h <= 0) return;
  const image = ctx.getImageData(left, top, w, h);
  const data = image.data;
  const at = (x: number, y: number): number => ((y - top) * w + (x - left)) * 4;
  const inPupil = (x: number, y: number, grow: number): boolean => {
    const u = (x - cx) / (rx + grow), v = (y - cy) / (ry + grow);
    return u * u + v * v <= 1;
  };

  // 高光就是瞳孔里最亮的那个点
  let hx = cx, hy = cy, brightest = -1;
  for (let y = Math.max(top, Math.floor(cy - ry)); y <= Math.min(top + h - 1, Math.ceil(cy + ry)); y++) {
    for (let x = Math.max(left, Math.floor(cx - rx)); x <= Math.min(left + w - 1, Math.ceil(cx + rx)); x++) {
      if (!inPupil(x, y, 2)) continue;
      const i = at(x, y);
      const luma = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
      if (luma > brightest) { brightest = luma; hx = x; hy = y; }
    }
  }
  const shine = Math.max(4, Math.min(16, rx * 0.42));

  // 兜底色：整块虹膜的平均色（取样不到两侧时用）
  let avg = [0, 0, 0], avgCount = 0;
  for (let y = top; y < top + h; y += 2) {
    for (let x = left; x < left + w; x += 2) {
      const i = at(x, y);
      if (!irisPixel(data, i)) continue;
      avg[0] += data[i]; avg[1] += data[i + 1]; avg[2] += data[i + 2]; avgCount++;
    }
  }
  if (avgCount) avg = avg.map((sum) => Math.round(sum / avgCount));
  else avg = [200, 196, 120];

  // 回填：逐列取被擦区域上下的虹膜色插值。虹膜最明显的渐变是"上暗下亮"，竖着取样正好顺着它；
  // 横着取会取到虹膜左右两侧发白的边，填出来一片灰白（上一版就是这样）。
  // 每个方向取几个色点求平均、再跨列平滑一遍——单点取样会落在放射状纹理上，一格一个值。
  interface Span { x: number; y0: number; y1: number; a: number[] | null; b: number[] | null }
  const spans: Span[] = [];
  // 沿竖直方向取样；正上方被眼睑挡住时斜着找一下，最后才认输
  const edgeColor = (x: number, from: number, step: number): number[] | null => {
    for (const drift of [0, -8, 8, -16, 16]) {
      const sum = [0, 0, 0];
      let n = 0;
      for (let k = 1; k <= 26 && n < 4; k++) {
        const xx = x + drift;
        const y = from + step * k;
        if (xx < left || xx >= left + w || y < top || y >= top + h) break;
        const i = at(xx, y);
        if (!irisPixel(data, i)) continue;
        sum[0] += data[i]; sum[1] += data[i + 1]; sum[2] += data[i + 2]; n++;
      }
      if (n) return [sum[0] / n, sum[1] / n, sum[2] / n];
    }
    return null;
  };
  for (let x = left; x < left + w; x++) {
    let y0 = -1, y1 = -1;
    for (let y = top; y < top + h; y++) {
      const inShine = Math.hypot(x - hx, y - hy) <= shine;
      if (!inShine && !inPupil(x, y, PUPIL_ERASE)) continue;
      if (y0 < 0) y0 = y;
      y1 = y;
    }
    if (y0 < 0) continue;
    spans.push({ x, y0, y1, a: edgeColor(x, y0, -1), b: edgeColor(x, y1, 1) });
  }
  const smoothSide = (side: "a" | "b"): void => {
    const colors = spans.map((span) => span[side]);
    for (let i = 0; i < spans.length; i++) {
      const sum = [0, 0, 0];
      let n = 0;
      for (let k = Math.max(0, i - 2); k <= Math.min(spans.length - 1, i + 2); k++) {
        const color = colors[k];
        if (!color) continue;
        sum[0] += color[0]; sum[1] += color[1]; sum[2] += color[2]; n++;
      }
      if (n) spans[i][side] = [sum[0] / n, sum[1] / n, sum[2] / n];
    }
  };
  smoothSide("a");
  smoothSide("b");
  // 瞳孔正上方那几列，虹膜只剩窄窄一条、取样全部落空：借用旁边列的值，
  // 不能让它们退回下方的高光色，否则往下看时虹膜顶上会出现一块发白的补丁
  const borrow = (side: "a" | "b"): void => {
    for (let i = 0; i < spans.length; i++) {
      if (spans[i][side]) continue;
      for (let k = 1; k < spans.length; k++) {
        const before = spans[i - k], after = spans[i + k];
        const color = before?.[side] ?? after?.[side];
        if (color) { spans[i][side] = color; break; }
      }
    }
  };
  borrow("a");
  borrow("b");

  for (const span of spans) {
    const a = span.a ?? span.b ?? avg;
    const b = span.b ?? span.a ?? avg;
    const length = Math.max(1, span.y1 - span.y0);
    for (let y = span.y0; y <= span.y1; y++) {
      const t = (y - span.y0) / length;
      const i = at(span.x, y);
      data[i] = a[0] + (b[0] - a[0]) * t;
      data[i + 1] = a[1] + (b[1] - a[1]) * t;
      data[i + 2] = a[2] + (b[2] - a[2]) * t;
      data[i + 3] = 255;
    }
  }
  // 填充区域上再模糊两遍：列与列之间的细缝就看不出来了，边缘也会借到旁边真虹膜的过渡
  for (let pass = 0; pass < 2; pass++) {
    for (const span of spans) {
      for (let y = span.y0; y <= span.y1; y++) {
        const i = at(span.x, y);
        let r = 0, g = 0, b = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < top || yy >= top + h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = span.x + dx;
            if (xx < left || xx >= left + w) continue;
            const j = at(xx, yy);
            r += data[j]; g += data[j + 1]; b += data[j + 2]; n++;
          }
        }
        data[i] = r / n; data[i + 1] = g / n; data[i + 2] = b / n;
      }
    }
  }
  ctx.putImageData(image, left, top);
}

/** 猫瞳孔的梭形：两端稍圆、中间最宽；比椭圆更像猫，比直边更柔和。 */
function lensPath(ctx: CanvasRenderingContext2D, rx: number, ry: number): void {
  const steps = 24;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const t = -1 + (2 * i) / steps;
    const x = Math.pow(1 - t * t, 0.32) * rx;
    if (i === 0) ctx.moveTo(x, t * ry);
    else ctx.lineTo(x, t * ry);
  }
  for (let i = steps; i >= 0; i--) {
    const t = -1 + (2 * i) / steps;
    ctx.lineTo(-Math.pow(1 - t * t, 0.32) * rx, t * ry);
  }
  ctx.closePath();
}

/**
 * 按当前视线把瞳孔画进虹膜里。瞳孔占虹膜高八成多，"变形整只眼"的办法拖不动几像素、
 * 还会把眼睛和眼睑一起拉扯；改成每帧直接重画在偏移后的位置。
 * 瞳孔裁剪在虹膜椭圆里：往上看时上下缘被虹膜（眼睑）切掉，和真猫一样。
 * 远侧眼被透视压窄，转动的幅度也按 gain 缩小。
 */
function paintPupils(
  ctx: CanvasRenderingContext2D, pupils: (typeof HEAD_VIEWS)[number]["pupils"],
  eyes: HeadViewEyes, pose: Pose,
): void {
  const offset = gazeOffset(pose);
  pupils.forEach((pupil, index) => {
    const [cx, cy, rx, ry] = pupil;
    const gain = eyes[index]?.gain ?? 1;
    const iris = irisOf(pupil);
    const tx = clamp(offset.x / 40, -1, 1) * gain;
    const ty = clamp(offset.y / 26, -1, 1) * gain;
    const dx = tx * iris.x * 0.55;
    const dy = ty * iris.y * 0.46;
    // 眼珠往下转时瞳孔在投影里会略矮一点，但不能压太多：
    // 压三成时低头那一眼瞳孔会明显小一圈，看着像缩回去了
    const squash = 1 - 0.15 * Math.abs(ty);
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, iris.x * 1.06, iris.y * 1.02, 0, 0, Math.PI * 2);
    ctx.clip();
    ctx.translate(cx + dx, cy + dy);
    ctx.scale(1 - 0.1 * Math.abs(ty), squash);
    // 先铺一圈略大的淡墨当软边，再盖实心：比径向渐变更贴梭形。
    // 横向只占虹膜的一半左右：留出左右移动的空间，不然瞳孔太宽、怎么挪都像没动
    ctx.fillStyle = `${PUPIL_INK}30`;
    lensPath(ctx, rx * 1.1, ry * 1.05);
    ctx.fill();
    ctx.fillStyle = PUPIL_INK;
    lensPath(ctx, rx * 1.0, ry * 0.99);
    ctx.fill();
    ctx.restore();

    const sx = cx + dx + SHINE.dx * rx;
    const sy = cy + dy + SHINE.dy * ry;
    const glow = SHINE.r * rx;
    ctx.save();
    const halo = ctx.createRadialGradient(sx, sy, glow * 0.5, sx, sy, glow * SHINE.halo);
    halo.addColorStop(0, "rgba(253,250,244,0.85)");
    halo.addColorStop(1, "rgba(253,250,244,0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(sx, sy, glow * SHINE.halo, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fdfaf4";
    ctx.beginPath();
    ctx.arc(sx, sy, glow * 0.62, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });
}

/**
 * 一个视角"只有虹膜"的底版：抹掉贴图里的竖瞳和高光，瞳孔留给 paintPupils 每帧重画。
 * 每个视角只做一次，代价是几百行的采样。
 */
const plates = new WeakMap<object, HTMLCanvasElement>();

function irisPlate(view: View): CanvasImageSource {
  if (typeof document === "undefined") return view.base;
  const cached = plates.get(view);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = IMAGE_SIZE;
  canvas.height = IMAGE_SIZE;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return view.base;
  ctx.drawImage(view.base, 0, 0);
  for (const pupil of view.pupils) erasePupil(ctx, pupil, IMAGE_SIZE);
  plates.set(view, canvas);
  return canvas;
}

interface View {
  base: CanvasImageSource;
  closed?: CanvasImageSource;
  eyes: HeadViewEyes;
  /** 要重画的瞳孔参数（这个视角自己的比例）。 */
  pupils: (typeof HEAD_VIEWS)[number]["pupils"];
  /** 闭眼图是局部编辑的原始输出，只有这一块和睁眼图不同：只叠这一块
*/
  closedBand?: { x: number; y: number; w: number; h: number };
}

type HeadViewEyes = (typeof HEAD_VIEWS)[number]["eyes"];

interface Views {
  art: BeibeiArtwork;
  /** 朝画面右侧转的各个视角，HEAD_VIEWS 一一对应（没有的视角undefined）
*/
  right: (View | undefined)[];
  /** 朝画面左侧转：右转贴图的水平镜像，用到时才生成
*/
  left: (View | undefined)[];
}

let views: Views | undefined;

/**
 * 水平镜像一张视角图。注意：原图是"左上方受光"，镜像之后光就跑到了右上方，
 * 和正视、右转的观感正好相反（用户会发现"看向最左时右侧偏亮"）。
 * 所以镜像之后再补一层线性的明暗——左边提亮、右边压暗——把受光方向扳回来。
 */
function mirrorOf(img: CanvasImageSource): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = IMAGE_SIZE;
  canvas.height = IMAGE_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.translate(IMAGE_SIZE, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(img, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // 只在已有像素上着色，边缘不会多出一圈
  ctx.globalCompositeOperation = "source-atop";
  const brighten = ctx.createLinearGradient(0, 0, IMAGE_SIZE * 0.62, 0);
  brighten.addColorStop(0, "rgba(255, 255, 255, 0.28)");
  brighten.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = brighten;
  ctx.fillRect(0, 0, IMAGE_SIZE, IMAGE_SIZE);
  const darken = ctx.createLinearGradient(IMAGE_SIZE * 0.38, 0, IMAGE_SIZE, 0);
  darken.addColorStop(0, "rgba(20, 18, 24, 0)");
  darken.addColorStop(1, "rgba(20, 18, 24, 0.18)");
  ctx.fillStyle = darken;
  ctx.fillRect(0, 0, IMAGE_SIZE, IMAGE_SIZE);
  ctx.globalCompositeOperation = "source-over";
  return canvas;
}

/** index 个视角的贴图（睁眼、可选的闭眼）：0 是正视，其余依次是转过去的各个角度
*/
function viewArt(art: BeibeiArtwork, index: number): BeibeiViewArt | undefined {
  return index === 0 ? { open: art.head, closed: art.closed } : art.views?.[index - 1];
}

function viewsFor(art: BeibeiArtwork): Views {
  if (views && views.art === art) return views;
  const right: (View | undefined)[] = HEAD_VIEWS.map((data, index) => {
    const images = viewArt(art, index);
    if (!images) return undefined;
    return {
      base: images.open,
      closed: images.closed,
      eyes: data.eyes,
      pupils: data.pupils,
      closedBand: index === 0 ? { x: 260, y: 460, w: 510, h: 170 } : undefined,
    };
  });
  // 用得上的视角必须是连续的一段：中间缺了一张，后面的就接不上
  const last = right.findIndex((view) => !view);
  const usable = last < 0 ? right.length : last;
  views = { art, right: right.slice(0, usable), left: right.slice(0, usable).map(() => undefined) };
  layerCache = undefined;
  return views;
}

/** 某个方向上第 index 个视角；左转的镜像贴图第一次用到时才生成
*/
function viewIn(set: Views, dir: 1 | -1, index: number): View | undefined {
  const list = dir > 0 ? set.right : set.left;
  if (list[index]) return list[index];
  const source = set.right[index];
  if (!source) return undefined;
  if (index === 0) {
    list[0] = source;
    return source;
  }
  const mirrored: View = {
    base: mirrorOf(source.base),
    closed: source.closed ? mirrorOf(source.closed) : undefined,
    pupils: source.pupils.map(([cx, cy, rx, ry, lx, ly]) => [IMAGE_SIZE - cx, cy, rx, ry, IMAGE_SIZE - lx, ly]),
    eyes: [
      { ...source.eyes[0], x: IMAGE_SIZE - source.eyes[0].x - source.eyes[0].w, cx: IMAGE_SIZE - source.eyes[0].cx },
      { ...source.eyes[1], x: IMAGE_SIZE - source.eyes[1].x - source.eyes[1].w, cx: IMAGE_SIZE - source.eyes[1].cx },
    ],
  };
  list[index] = mirrored;
  return mirrored;
}

/** 被摸时的享受程度..1）：睡着、隐私、暂停时不反应
*/
function petJoy(pose: Pose): number {
  if (pose.sleeping || pose.privacy || pose.paused) return 0;
  return clamp((pose.petting - 0.08) * 1.6, 0, 1);
}

// ---------------------------------------------------------------- 每个视角的脸

interface FaceLayer {
  view: View;
  ctx: CanvasRenderingContext2D;
  gazeX: number;
  gazeY: number;
  closed: number;
  yaw: number;
}

const faceLayers: FaceLayer[] = [];

/**
 * 一个视角的底图 + 眼睛的连续变+ 闭眼+ 明暗，合成一张离屏画布
 * 只有视线、眼睑或背离程度变了才重画；这三个量先量化一下再比较—
 * 转头时它们连续地小幅变化，每帧重画整1024 的图太浪费（量过：单这一项就比贴图贵一个数量级）
 */
function faceCanvas(view: View, pose: Pose): CanvasImageSource {
  if (typeof document === "undefined") return view.base;
  let layer = faceLayers.find((item) => item.view === view);
  if (!layer) {
    const canvas = document.createElement("canvas");
    canvas.width = IMAGE_SIZE;
    canvas.height = IMAGE_SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) return view.base;
    layer = { view, ctx, gazeX: NaN, gazeY: NaN, closed: NaN, yaw: NaN };
    faceLayers.push(layer);
  }
  const gazeX = Math.round(pose.gaze.x * 8) / 8;
  const gazeY = Math.round(pose.gaze.y * 8) / 8;
  const closed = Math.round(Math.max(clamp(pose.closed, 0, 1), petJoy(pose)) * 50) / 50;
  if (layer.gazeX !== gazeX || layer.gazeY !== gazeY || layer.closed !== closed) {
    const { ctx } = layer;
    // 每次整张重画：背光和眼睛变形都叠在整张脸上，只恢复局部会越叠越暗
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, IMAGE_SIZE, IMAGE_SIZE);
    ctx.drawImage(irisPlate(view), 0, 0);
    paintPupils(ctx, view.pupils, view.eyes, pose);

    // 闭眼图按眼睑的开合叠上来；被摸时也眯起来，是一样的享受表情
    if (view.closed && closed > 0.01) {
      const band = view.closedBand;
      ctx.globalAlpha = closed;
      if (band) ctx.drawImage(view.closed, band.x, band.y, band.w, band.h, band.x, band.y, band.w, band.h);
      else ctx.drawImage(view.closed, 0, 0);
      ctx.globalAlpha = 1;
    }

    // 转向时背离侧的压暗放在整层外面做（见 shadeLayer）：那样才跟着转头连续变化，不会一挡一挡地跳
    ctx.globalCompositeOperation = "source-atop";
    // 球面明暗：边缘压暗、左上方提亮。这一层是固定的，跟着头一起转
    // 所以无论转到哪个视角，受光的方向都不变
    const rim = ctx.createRadialGradient(FACE_CENTER_X, FACE_CENTER_Y, 300, FACE_CENTER_X, FACE_CENTER_Y, 560);
    rim.addColorStop(0, "rgba(26, 24, 32, 0)");
    rim.addColorStop(1, "rgba(26, 24, 32, 0.30)");
    ctx.fillStyle = rim;
    ctx.fillRect(0, 0, IMAGE_SIZE, IMAGE_SIZE);
    const light = ctx.createRadialGradient(FACE_CENTER_X - 150, FACE_CENTER_Y - 200, 20, FACE_CENTER_X - 150, FACE_CENTER_Y - 200, 380);
    light.addColorStop(0, "rgba(255, 255, 255, 0.16)");
    light.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, IMAGE_SIZE, IMAGE_SIZE);
    ctx.globalCompositeOperation = "source-over";

    layer.gazeX = gazeX;
    layer.gazeY = gazeY;
    layer.closed = closed;
  }
  return layer.ctx.canvas;
}

/**
 * 正视角图里的像素 舞台坐标 *
 * 转头时先把点下一个视角里的对应位u 这么多（几何变形：鼻尖、眼睛、耳朵都跟着转）
 * 再把挪完的位置当成一个鼓面做视差：鼻梁和脸颊最靠前，轮廓边缘和耳朵靠后
 */
function projector(pose: Pose, headX: number, headY: number, morph?: Morph): (x: number, y: number) => Pt {
  const yaw = clamp(pose.headYaw, -YAW_FULL, YAW_FULL);
  const pitch = clamp(pose.headPitch, -0.26, 0.26);
  const parallaxYaw = yaw * (1 - (1 - PARALLAX_SHARE) * (morph?.turn ?? 0));
  const cosYaw = Math.cos(parallaxYaw), sinYaw = Math.sin(parallaxYaw);
  const cosPitch = Math.cos(pitch), sinPitch = Math.sin(pitch);
  // 抬头时五官相对轮廓的上移量要打折（见 PITCH_UP_SHARE）：低头保持原样。
  // 系数从水平处的 1 平滑降到 PITCH_UP_SHARE（smoothstep 在 0 处导数为 0，过 0 时速度连续）
  const pitchLift = pitch < 0 ? sinPitch * lerp(1, PITCH_UP_SHARE, smoothstep(-pitch / PITCH_BLEND)) : sinPitch;
  // 被摸时头轻轻蹭手：绕脸心小幅左右摇，上下再挪一点点
  const joy = petJoy(pose);
  const roll = Math.sin(pose.time * 2.3) * 0.045 * joy;
  const cosRoll = Math.cos(roll), sinRoll = Math.sin(roll);
  const rub = Math.sin(pose.time * 4.6) * 3 * joy;
  const cache = morph ? shifts(morph) : undefined;
  const u = morph?.u ?? 0;
  const step = IMAGE_SIZE / CELLS;

  return (x, y) => {
    let mx = x, my = y;
    if (morph && cache) {
      // 网格节点直接查表；胡须末端这类不在网格上的点现场算
      const i = Math.round(x / step), j = Math.round(y / step);
      let shift: Pt;
      if (COLUMNS[i] === x && ROWS[j] === y) shift = cache[j * (CELLS + 1) + i];
      else {
        const q = shiftAt(morph.segment, morph.dir > 0 ? x : IMAGE_SIZE - x, y);
        shift = morph.dir > 0 ? q : { x: -q.x, y: q.y };
      }
      mx = x + shift.x * u;
      my = y + shift.y * u;
    }
    const dx = mx - FACE_CENTER_X;
    const dy = my - FACE_CENTER_Y;
    const w = dx / FACE_HALF_W;
    const h = dy / FACE_HALF_H;
    const bulge = Math.sqrt(Math.max(0, 1 - Math.min(1, w * w + h * h)));
    const ear = smoothstep((EAR_ROOT_Y - my) / 180);
    const muzzle = (1 - smoothstep(Math.abs(dx) / 250)) * (1 - smoothstep(Math.abs(my - MUZZLE_Y) / 170));
    const depth = DEPTH * bulge + MUZZLE_DEPTH * muzzle - EAR_BACK * ear;
    let px = dx * cosYaw + depth * sinYaw;
    let py = dy * cosPitch + (depth * cosYaw - dx * sinYaw) * pitchLift;

    // 耳尖绕软骨弯：越靠耳尖权重越大，到耳根归零
    if (my < EAR_ROOT_Y) {
      const left = mx < FACE_CENTER_X;
      const rootX = left ? EAR_ROOT_X[0] : EAR_ROOT_X[1];
      const weight = smoothstep((EAR_ROOT_Y - my) / 200) * (1 - smoothstep(Math.abs(mx - rootX) / 260));
      const angle = clamp((left ? -pose.earLeft : pose.earRight) * 0.014, -0.14, 0.14) * weight;
      px -= (my - EAR_ROOT_Y) * angle;
      py += (mx - rootX) * angle;
    }

    return {
      x: headX + (px * cosRoll - py * sinRoll) * SCALE,
      y: headY + EAR_TOP_LOCAL + (px * sinRoll + py * cosRoll + rub + FACE_CENTER_Y - EAR_TOP_Y) * SCALE,
    };
  };
}

// ---------------------------------------------------------------- 胡须

/** 正视图胡须的末端（图内像素）和朝外的方向；从这些点往外延长，让胡须更长
*/
const WHISKERS: ReadonlyArray<readonly [x: number, y: number, dx: number, dy: number]> = [
  [22, 572, -0.99, -0.14], [18, 626, -1, -0.03], [38, 684, -0.99, 0.10], [72, 738, -0.97, 0.24],
  [1002, 574, 0.99, -0.14], [1006, 630, 1, -0.03], [986, 688, 0.99, 0.10], [952, 742, 0.97, 0.24],
];
const WHISKER_LENGTH = 110;

/**
 * 从原图胡须的末端往外接一段细白线，末端略微上翘
 * 这些线接的是正视图的胡须；转过去的视角有自己的长胡须，接不上，所以随转头淡出
 */
function drawWhiskerExtensions(
  ctx: CanvasRenderingContext2D, project: (x: number, y: number) => Pt, alpha: number,
): void {
  if (alpha < 0.02) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.82)";
  ctx.lineWidth = 0.45;
  ctx.lineCap = "round";
  for (const [x, y, dx, dy] of WHISKERS) {
    const start = project(x, y);
    const mid = project(x + dx * WHISKER_LENGTH * 0.5, y + dy * WHISKER_LENGTH * 0.5 - 9);
    const end = project(x + dx * WHISKER_LENGTH, y + dy * WHISKER_LENGTH - 14);
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.quadraticCurveTo(mid.x, mid.y, end.x, end.y);
    ctx.stroke();
  }
  ctx.restore();
}

// ---------------------------------------------------------------- 视角的变形与混合

/** 离屏画布覆盖的区域（舞台单位，相对头部锚点）：转头、耳朵抖动和胡须都要装得下
*/
const LAYER_BOX = { x: -96, y: -112, w: 192, h: 196 };
/** 离屏画布每舞台单位的像素数：比高 DPI 屏上实际显示的还细，缩回去不会糊
*/
const LAYER_SCALE = 3.2;

interface WarpLayer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

/** 四张离屏画布：前一个视角的变形结果、后一个视角的变形结果、最终结果（留作缓存）、转向明暗 */
let warpLayers: WarpLayer[] | undefined;

function layerSet(): WarpLayer[] | undefined {
  if (warpLayers) return warpLayers;
  if (typeof document === "undefined") return undefined;
  const made: WarpLayer[] = [];
  for (let i = 0; i < 4; i++) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(LAYER_BOX.w * LAYER_SCALE);
    canvas.height = Math.ceil(LAYER_BOX.h * LAYER_SCALE);
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;
    made.push({ canvas, ctx });
  }
  warpLayers = made;
  return made;
}

/**
 * 按网格贴一张图。source 给出每个网格节点在这张图里的位置
 * 不给就是节点自己（图还没为转头做过变形），这时静止状态下整张图是一个仿射变换，直接画：更清晰，也省掉几十次裁剪
 */
function drawSingleView(
  ctx: CanvasRenderingContext2D, image: CanvasImageSource, grid: Pt[][],
  source?: (row: number, col: number) => Pt,
): void {
  if (!source) {
    const tl = grid[0][0], tr = grid[0][CELLS], bl = grid[CELLS][0];
    const a = (tr.x - tl.x) / IMAGE_SIZE, b = (tr.y - tl.y) / IMAGE_SIZE;
    const c = (bl.x - tl.x) / IMAGE_SIZE, d = (bl.y - tl.y) / IMAGE_SIZE;
    const flat = grid.every((row, i) => row.every((pt, j) => {
      const x = COLUMNS[j], y = ROWS[i];
      return Math.abs(pt.x - tl.x - a * x - c * y) < 0.22
        && Math.abs(pt.y - tl.y - b * x - d * y) < 0.22;
    }));
    if (flat) {
      ctx.transform(a, b, c, d, tl.x, tl.y);
      ctx.drawImage(image, 0, 0);
      return;
    }
  }
  for (let row = 1; row <= CELLS; row++) {
    for (let col = 1; col <= CELLS; col++) {
      const o = grid[row - 1][col - 1], right = grid[row - 1][col];
      const bottom = grid[row][col - 1], br = grid[row][col];
      if (!source) {
        const y = ROWS[row - 1], h = ROWS[row] - y;
        const x = COLUMNS[col - 1], w = COLUMNS[col] - x;
        triangle(ctx, image, IMAGE_SIZE, IMAGE_SIZE, x, y, w, h, o, right, bottom);
        triangle(ctx, image, IMAGE_SIZE, IMAGE_SIZE, x + w, y + h, -w, -h, br, bottom, right);
        continue;
      }
      warpTriangle(ctx, image, IMAGE_SIZE, IMAGE_SIZE, source(row - 1, col - 1), source(row - 1, col), source(row, col - 1), o, right, bottom);
      warpTriangle(ctx, image, IMAGE_SIZE, IMAGE_SIZE, source(row, col), source(row, col - 1), source(row - 1, col), br, bottom, right);
    }
  }
}

/** 上一次算好的转头结果。停住的时候头只随呼吸上下平移，整层可以直接拿来用
*/
let layerCache: { key: string; canvas: HTMLCanvasElement } | undefined;

/**
 * 算出（或取出缓存的）转头结果：一张以头部锚点为基准的离屏画布 *
 * 视角变形：前一个视角和后一个视角各自变形到"中间几何"（地标位置的插值），再按权重混合
 * 两个视角在鼻尖、眼睛、耳尖上是对齐的，所以中间帧是一个真正转了一半的头：
 * 远侧的眼变窄、鼻尖往转的方向走，而不是一张平移的纸片 *
 * 两张图各画在自己的不透明离屏画布里（三角形之间要垫边，带着透明度叠会出接缝），
 * 再按预乘的方式相加：(1-w)·前一+ w·后一个，只被一张图盖住的地方透明度也对 *
 * 结果会缓存：画布是相对头部锚点画的，呼吸和身体的起伏只是把它整体平移，不用重算；
 * 转头的角度、俯仰、耳朵、视线、眼睑这些会改变画面本身的因素变了才重画
 * 网格加密24 格之后，混合一帧要贴两千多个三角形，靠这个缓存把开销留在了真正转动的那几帧 *
 * grid 是相对头部锚点的坐标
 */
function morphLayer(
  morph: Morph, from: CanvasImageSource, toView: View | undefined,
  grid: Pt[][], shift: Pt[], pose: Pose,
): HTMLCanvasElement | undefined {
  const layers = layerSet();
  if (!layers) return undefined;
  const joy = petJoy(pose);
  const usesTo = Boolean(toView) && morph.blend > 0.002;
  const key = [
    morph.index, morph.dir, pose.headYaw.toFixed(4), pose.headPitch.toFixed(3),
    pose.earLeft.toFixed(1), pose.earRight.toFixed(1), pose.gaze.x.toFixed(1), pose.gaze.y.toFixed(1),
    Math.max(clamp(pose.closed, 0, 1), joy).toFixed(2), joy > 0 ? pose.time.toFixed(2) : 0, usesTo,
  ].join("|");
  if (layerCache?.key === key) return layerCache.canvas;

  const [under, over, blended] = layers;
  for (const layer of layers) {
    layer.ctx.setTransform(1, 0, 0, 1, 0, 0);
    layer.ctx.globalAlpha = 1;
    layer.ctx.globalCompositeOperation = "source-over";
    layer.ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
  }
  const k = LAYER_SCALE;
  const toLayer = (ctx: CanvasRenderingContext2D): void => {
    ctx.setTransform(k, 0, 0, k, -LAYER_BOX.x * k, -LAYER_BOX.y * k);
  };
  const corner = (row: number, col: number): Pt => {
    const s = shift[row * (CELLS + 1) + col];
    return { x: COLUMNS[col] + s.x, y: ROWS[row] + s.y };
  };
  if (!usesTo || !toView) {
    // 段的前半截：只用前一个视角，按几何变形
    toLayer(blended.ctx);
    drawSingleView(blended.ctx, from, grid);
  } else if (morph.blend >= 0.998) {
    // 段的后半截：只用后一个视角，往回变形一点点
    toLayer(blended.ctx);
    drawSingleView(blended.ctx, faceCanvas(toView, pose), grid, corner);
  } else {
    toLayer(under.ctx);
    toLayer(over.ctx);
    drawSingleView(under.ctx, from, grid);
    drawSingleView(over.ctx, faceCanvas(toView, pose), grid, corner);
    const mix = blended.ctx;
    mix.globalAlpha = 1 - morph.blend;
    mix.drawImage(under.canvas, 0, 0);
    mix.globalAlpha = morph.blend;
    mix.globalCompositeOperation = "lighter";
    mix.drawImage(over.canvas, 0, 0);
    mix.globalCompositeOperation = "source-over";
    mix.globalAlpha = 1;
  }
  layerCache = { key, canvas: blended.canvas };
  return blended.canvas;
}

/**
 * 转向时的明暗：背离侧往中间压一层暗，让脸有体积。
 * 放在整层外面、每帧重做——它只依赖转头角度；塞进脸部缓存里就得按角度分挡重画，
 * 明暗会一挡一挡地跳（观感就是"转头不够圆滑"）。
 */
function shadeLayer(layer: HTMLCanvasElement, pose: Pose): HTMLCanvasElement {
  const yaw = clamp(pose.headYaw, -YAW_FULL, YAW_FULL);
  const shade = Math.abs(yaw) / YAW_FULL;
  const set = layerSet();
  if (shade < 0.02 || !set) return layer;
  const target = set[3];
  const { ctx } = target;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.clearRect(0, 0, target.canvas.width, target.canvas.height);
  ctx.drawImage(layer, 0, 0);
  ctx.globalCompositeOperation = "source-atop";
  const w = target.canvas.width;
  const far = yaw > 0 ? w : 0;
  const gradient = ctx.createLinearGradient(far, 0, w * 0.5, 0);
  gradient.addColorStop(0, `rgba(26, 24, 32, ${0.26 * shade})`);
  gradient.addColorStop(1, "rgba(26, 24, 32, 0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, target.canvas.height);
  ctx.globalCompositeOperation = "source-over";
  return target.canvas;
}

// ---------------------------------------------------------------- 抚摸时冒的小
interface Heart {
  born: number;
  side: number;
  seed: number;
}

const HEART_LIFE = 1.7;
const HEART_EVERY = 0.72;
let hearts: Heart[] = [];
let lastHeartAt = Number.NEGATIVE_INFINITY;
let heartCount = 0;

/** 被摸的时候头顶冒小心：往上飘、左右轻摆、淡出
*/
function drawHearts(ctx: CanvasRenderingContext2D, pose: Pose, headX: number, headY: number): void {
  const time = pose.time;
  // 换角色或重建引擎pose.time 会从头计，上一颗心的时刻要跟着作废
  if (time < lastHeartAt) lastHeartAt = Number.NEGATIVE_INFINITY;
  if (petJoy(pose) > 0.25 && time - lastHeartAt >= HEART_EVERY) {
    lastHeartAt = time;
    heartCount++;
    hearts.push({ born: time, side: heartCount % 2 ? 1 : -1, seed: heartCount % 5 });
  }
  hearts = hearts.filter((heart) => time - heart.born < HEART_LIFE);
  if (!hearts.length) return;
  ctx.save();
  for (const heart of hearts) {
    const age = time - heart.born;
    const life = age / HEART_LIFE;
    const x = headX + heart.side * (56 + heart.seed * 3) + Math.sin(age * 3.1 + heart.seed) * 7;
    const y = headY - 96 - age * 34;
    const size = 6.5 + life * 2.5;
    ctx.globalAlpha = Math.sin(life * Math.PI) * 0.95;
    ctx.beginPath();
    ctx.moveTo(x, y + size * 0.95);
    ctx.bezierCurveTo(x - size * 1.5, y - size * 0.1, x - size * 0.75, y - size * 1.15, x, y - size * 0.4);
    ctx.bezierCurveTo(x + size * 0.75, y - size * 1.15, x + size * 1.5, y - size * 0.1, x, y + size * 0.95);
    ctx.closePath();
    ctx.fillStyle = "#e28280";
    ctx.fill();
  }
  ctx.restore();
}

// ---------------------------------------------------------------- 帧序列（转头）
/**
 * 转头用的帧序列：从一段“只有头在转”的视频里抽了 24 帧，抠掉绿底并归一化。
 * 相邻两帧只差 1.5° 左右，直接混合就够顺，不需要地标变形——内容也不会在两张画之间跳。
 */
interface FrameLayer {
  ctx: CanvasRenderingContext2D;
  gazeX: number;
  gazeY: number;
  closed: number;
}
const frameLayers = new Map<number, FrameLayer>();

function frameEyes(index: number, left: boolean): { pupils: (typeof HEAD_VIEWS)[number]["pupils"]; eyes: HeadViewEyes } {
  // 量不准的眼睛是 null：这一帧的这只眼不重画，保留视频里的原样
  const pair = (left ? FRAME_LEFT_EYES : FRAME_EYES)[index].filter((e): e is FrameEye => e !== null);
  const wide = pair.length ? Math.max(...pair.map((e) => e.w)) : 1;
  const pupils = pair.map((e) => [e.cx, e.cy, e.w * 0.26, e.h * 0.42, e.lx, e.ly] as const);
  const eyes = pair.map((e) => ({
    x: Math.round(e.cx) - 80, y: Math.round(e.cy) - 80, w: 160, h: 160,
    cx: e.cx, cy: e.cy, gain: +(e.w / wide).toFixed(3),
  }));
  return {
    pupils: pupils as unknown as (typeof HEAD_VIEWS)[number]["pupils"],
    eyes: eyes as unknown as HeadViewEyes,
  };
}

/**
 * 头部帧最下面那截是下巴以下的脖子毛，比胸口的毛偏暗偏黄（实测 217,210,203 对 228,222,217），
 * 头一转开就成了一圈难看的灰。把它按原比例提亮到和胸口一致：同一张图用 lighter 叠回去，
 * 纹理不变；越往下越亮，从 NECK_START_Y 到 NECK_FULL_Y 平滑过渡。
 */
const NECK_START_Y = 490;
const NECK_FULL_Y = 530;
const NECK_LIFT = 0.07;
let neckScratch: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | undefined;

function liftNeck(ctx: CanvasRenderingContext2D, image: CanvasImageSource): void {
  if (typeof document === "undefined" || NECK_LIFT <= 0) return;
  if (!neckScratch) {
    const canvas = document.createElement("canvas");
    canvas.width = FRAME_CELL;
    canvas.height = FRAME_CELL;
    const sctx = canvas.getContext("2d");
    if (!sctx) return;
    neckScratch = { canvas, ctx: sctx };
  }
  const { canvas, ctx: sctx } = neckScratch;
  sctx.globalCompositeOperation = "source-over";
  sctx.globalAlpha = 1;
  sctx.clearRect(0, 0, FRAME_CELL, FRAME_CELL);
  sctx.drawImage(image, 0, 0, FRAME_CELL, FRAME_CELL);
  const mask = sctx.createLinearGradient(0, NECK_START_Y, 0, NECK_FULL_Y);
  mask.addColorStop(0, "rgba(0,0,0,0)");
  mask.addColorStop(1, "rgba(0,0,0,1)");
  sctx.globalCompositeOperation = "destination-in";
  sctx.fillStyle = mask;
  sctx.fillRect(0, 0, FRAME_CELL, FRAME_CELL);
  sctx.globalCompositeOperation = "source-over";
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = NECK_LIFT;
  ctx.drawImage(canvas, 0, 0);
  ctx.restore();
}

/** 一帧的底图 + 重画的瞳孔（+ 正脸那一帧的闭眼），按视线/眼睑缓存 */
function frameLayer(index: number, pose: Pose, art: BeibeiArtwork, left: boolean): CanvasImageSource | undefined {
  const image = (left ? art.framesLeft : art.frames)?.[index];
  if (!image || !image.complete || image.naturalWidth === 0) return undefined;
  if (typeof document === "undefined") return image;
  const key = (left ? 1000 : 0) + index;
  let layer = frameLayers.get(key);
  if (!layer) {
    const canvas = document.createElement("canvas");
    canvas.width = FRAME_CELL;
    canvas.height = FRAME_CELL;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return image;
    layer = { ctx, gazeX: NaN, gazeY: NaN, closed: NaN };
    frameLayers.set(key, layer);
  }
  const gazeX = Math.round(pose.gaze.x * 8) / 8;
  const gazeY = Math.round(pose.gaze.y * 8) / 8;
  // 被摸时眯眼和眨眼是同一个量
  const closed = Math.round(Math.max(clamp(pose.closed, 0, 1), petJoy(pose)) * 50) / 50;
  if (layer.gazeX !== gazeX || layer.gazeY !== gazeY || layer.closed !== closed) {
    const { ctx } = layer;
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, FRAME_CELL, FRAME_CELL);
    // 闭眼：换成同序号的闭眼帧。闭眼帧是“这一帧的睁眼图 + 只换了眼睛那一块”提前拼好的
    // （眼睛块取自画师那张正脸闭眼图，按这一帧量到的眼睛位置和大小摆上去），
    // 所以除眼睛以外一个像素都不动，不会像整帧换图那样头型、耳朵、毛色一起跳。
    const closedImage = (left ? art.closedLeft : art.closedRight)?.[index];
    if (closed >= 0.35 && closedImage && closedImage.complete && closedImage.naturalWidth > 0) {
      ctx.drawImage(closedImage, 0, 0, FRAME_CELL, FRAME_CELL);
      liftNeck(ctx, closedImage);
    } else {
      ctx.drawImage(image, 0, 0, FRAME_CELL, FRAME_CELL);
      liftNeck(ctx, image);
      const { pupils, eyes } = frameEyes(index, left);
      for (const pupil of pupils) erasePupil(ctx, pupil, FRAME_CELL);
      paintPupils(ctx, pupils, eyes, pose);
      // 闭眼帧素材没加载上时，退回用正脸那张闭眼图贴眼睛（只在接近正脸的几帧上对得上）
      if (closed > 0.01 && index <= 3) paintLids(ctx, pupils, closed, art);
    }
    layer.gazeX = gazeX;
    layer.gazeY = gazeY;
    layer.closed = closed;
  }
  return layer.ctx.canvas;
}

/** 取一小块像素的平均色（调试用，保留备查） */
export function sampleColor(ctx: CanvasRenderingContext2D, x: number, y: number): string {
  const px = Math.max(0, Math.min(FRAME_CELL - 3, Math.round(x) - 1));
  const py = Math.max(0, Math.min(FRAME_CELL - 3, Math.round(y) - 1));
  const data = ctx.getImageData(px, py, 3, 3).data;
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < data.length; i += 4) { r += data[i]; g += data[i + 1]; b += data[i + 2]; }
  const n = data.length / 4;
  return `rgb(${Math.round(r / n)}, ${Math.round(g / n)}, ${Math.round(b / n)})`;
}

/**
 * 眼睑：用画师原来那张闭眼图（head-closed.webp）逐只眼贴上去。
 * 闭眼图和睁眼图是同一张画、同一套坐标，所以“这一帧的这只眼在闭眼图里的位置”可以直接换算出来；
 * 按每帧量到的眼睛位置和大小对齐，就不会再像早先那样整块带子错位。
 * 试过并放弃：整块纯色盖满（像被挖掉眼睛）、上下纯色合拢（白眼球）、把上方的毛拉伸下来（矩形边）、
 * 沿径向把周围的毛推进去（伞骨条纹）。程序画不出盖住眼睛的毛发纹理，只有画师的图是对的。
 */
function paintLids(
  ctx: CanvasRenderingContext2D, pupils: (typeof HEAD_VIEWS)[number]["pupils"], closed: number,
  art: BeibeiArtwork,
): void {
  const source = art.closed;
  if (!source || !source.complete || source.naturalWidth === 0) return;
  // 分级替换而不是半透明混合：眨眼只有 0.1–0.2 秒，混合会在半闭那一帧出现重影
  if (closed < 0.35) return;
  for (const pupil of pupils) {
    const iris = irisOf(pupil);
    const cx = pupil[0], cy = pupil[1];
    // 整块盖住眼窝：范围要盖过眼眶线和周围一圈毛，边缘落在毛上才看不出接缝
    const rx = iris.x * 1.9, ry = iris.y * 1.9;
    const ax = cx * FRAME_K + FRAME_OX, ay = cy * FRAME_K + FRAME_OY;   // 同一只眼在闭眼图里的位置
    const sw = 2 * rx * FRAME_K, sh = 2 * ry * FRAME_K;
    const w = Math.ceil(2 * rx), h = Math.ceil(2 * ry);
    const left = Math.round(cx - rx), top = Math.round(cy - ry);
    if (left < 0 || top < 0 || left + w > FRAME_CELL || top + h > FRAME_CELL) continue;
    // 先把闭眼块画到临时画布上，再按“这一帧眼周的毛色 / 闭眼块边缘的毛色”逐通道校色，
    // 否则视频帧偏深、闭眼图偏浅，贴上去会显出一块浅色
    const patch = document.createElement("canvas");
    patch.width = w;
    patch.height = h;
    const pctx = patch.getContext("2d", { willReadFrequently: true });
    if (!pctx) continue;
    pctx.drawImage(source, ax - sw / 2, ay - sh / 2, sw, sh, 0, 0, w, h);
    const data = pctx.getImageData(0, 0, w, h).data;
    const ring = (x: number, y: number, width: number, height: number, read: (px: number, py: number) => number[] | null) => {
      const out: number[][] = [];
      const step = Math.max(2, Math.floor(Math.min(width, height) / 8));
      for (let px = 0; px < width; px += step) {
        for (const py of [1, height - 2]) { const c = read(x + px, y + py); if (c) out.push(c); }
      }
      for (let py = 0; py < height; py += step) {
        for (const px of [1, width - 2]) { const c = read(x + px, y + py); if (c) out.push(c); }
      }
      return out;
    };
    const fromPatch = ring(0, 0, w, h, (px, py) => {
      const i = (py * w + px) * 4;
      return data[i + 3] > 200 ? [data[i], data[i + 1], data[i + 2]] : null;
    });
    const frame = ctx.getImageData(left, top, w, h).data;
    const fromFrame = ring(0, 0, w, h, (px, py) => {
      const i = (py * w + px) * 4;
      return frame[i + 3] > 200 ? [frame[i], frame[i + 1], frame[i + 2]] : null;
    });
    const median = (list: number[][], channel: number) => {
      if (!list.length) return 0;
      const values = list.map((c) => c[channel]).sort((a, b) => a - b);
      return values[Math.floor(values.length / 2)];
    };
    const gain = [0, 1, 2].map((channel) => {
      const target = median(fromFrame, channel), base = median(fromPatch, channel);
      return base > 8 ? clamp(target / base, 0.7, 1.4) : 1;
    });
    for (let i = 0; i < data.length; i += 4) {
      data[i] = Math.min(255, data[i] * gain[0]);
      data[i + 1] = Math.min(255, data[i + 1] * gain[1]);
      data[i + 2] = Math.min(255, data[i + 2] * gain[2]);
    }
    pctx.putImageData(new ImageData(data, w, h), 0, 0);
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(patch, left, top);
    ctx.restore();
  }
}

/** 帧的网格：格子像素 → 头部贴图坐标 → 舞台 */
const FRAME_GRID = 12;

/**
 * 两帧的真正交叉溶解：前一帧按 (1-t) 淡出、后一帧按 t 淡入，透明度也跟着一起溶。
 * 不能直接“后一帧按 t 叠在前一帧上”——那样前一帧多出来的轮廓永远不淡出，
 * 每换一对帧轮廓就整块跳一下（这就是转头到两端时看到的抖动）。
 * 用 lighter（预乘相加）才能得到 A·(1-t) + B·t。
 */
let blendScratch: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | undefined;

function blendFrames(a: CanvasImageSource, b: CanvasImageSource, t: number): CanvasImageSource {
  if (typeof document === "undefined") return t < 0.5 ? a : b;
  if (!blendScratch) {
    const canvas = document.createElement("canvas");
    canvas.width = FRAME_CELL;
    canvas.height = FRAME_CELL;
    const ctx = canvas.getContext("2d");
    if (!ctx) return t < 0.5 ? a : b;
    blendScratch = { canvas, ctx };
  }
  const { ctx } = blendScratch;
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, FRAME_CELL, FRAME_CELL);
  ctx.globalAlpha = 1 - t;
  ctx.drawImage(a, 0, 0);
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = t;
  ctx.drawImage(b, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  return blendScratch.canvas;
}

/**
 * 头略胖：左右收窄一点、下巴压短一点，腮帮子再单独收一点。
 * 只动格子坐标到贴图坐标的换算，帧本身的像素不变（瞳孔、闭眼贴块都还在原位）。
 * 下巴那截压扁后长度变短，上半部分整体下移同样的量，下巴仍然落在身体接缝上。
 * 腮帮子只在眼睛线以下、离中线较远的外侧多收一档，中间口鼻不动，免得脸被挤扁。
 */
const HEAD_SQUEEZE_X = 0.93;
const CHEEK_EXTRA = 0.07;
const CHEEK_START_Y = 360;
const CHEEK_FULL_Y = 480;
const CHEEK_OUTER = 140;
const CHIN_SPLIT_Y = 380;
const CHIN_SQUEEZE = 0.9;
const HEAD_ANCHOR_Y = 590;
const CHIN_SHIFT = (HEAD_ANCHOR_Y - CHIN_SPLIT_Y) * (1 - CHIN_SQUEEZE);

function drawFrameImage(
  ctx: CanvasRenderingContext2D, image: CanvasImageSource, project: (x: number, y: number) => Pt,
  sourceSize: number = FRAME_CELL, grid: number = FRAME_GRID,
): void {
  const step = sourceSize / grid;
  // 图不一定是整格（影子用的是缩小的轮廓图）：先把源图坐标换算回格子坐标，收窄/压短的逻辑不变
  const toCell = FRAME_CELL / sourceSize;
  const at = (cx: number, cy: number): Pt => {
    const x = cx * toCell;
    const y = cy * toCell;
    const dx = x - FRAME_CELL / 2;
    const t = clamp((y - CHEEK_START_Y) / (CHEEK_FULL_Y - CHEEK_START_Y), 0, 1);
    const cheek = t * t * (3 - 2 * t);
    const outer = Math.min(1, Math.abs(dx) / CHEEK_OUTER);
    const sx = FRAME_CELL / 2 + dx * (HEAD_SQUEEZE_X - CHEEK_EXTRA * cheek * outer);
    const sy = y <= CHIN_SPLIT_Y
      ? y + CHIN_SHIFT
      : CHIN_SPLIT_Y + CHIN_SHIFT + (y - CHIN_SPLIT_Y) * CHIN_SQUEEZE;
    return project(sx * FRAME_K + FRAME_OX, sy * FRAME_K + FRAME_OY);
  };
  for (let row = 0; row < grid; row++) {
    for (let col = 0; col < grid; col++) {
      const x0 = col * step, x1 = x0 + step, y0 = row * step, y1 = y0 + step;
      const o = at(x0, y0), right = at(x1, y0), bottom = at(x0, y1), br = at(x1, y1);
      warpTriangle(ctx, image, sourceSize, sourceSize, { x: x0, y: y0 }, { x: x1, y: y0 }, { x: x0, y: y1 }, o, right, bottom);
      warpTriangle(ctx, image, sourceSize, sourceSize, { x: x1, y: y1 }, { x: x0, y: y1 }, { x: x1, y: y0 }, br, bottom, right);
    }
  }
}

/** 当前姿态落在哪两帧之间：头和影子都要用同一套选帧。 */
interface FramePick {
  index: number;
  /** 在这两帧之间的位置，0 = 前一帧，1 = 后一帧 */
  t: number;
  useLeft: boolean;
  /** 左侧序列没加载好时，头是镜像右侧画的 */
  mirrored: boolean;
}

function pickFrame(pose: Pose, art: BeibeiArtwork): FramePick | undefined {
  const yaw = clamp(pose.headYaw, -YAW_FULL, YAW_FULL);
  const u = Math.abs(yaw) / YAW_FULL;
  // 两侧各用各的真实帧序列，不再镜像：镜像会让受光方向反过来，过中线时明暗会跳。
  // 左侧序列还没加载好时退回镜像右侧（旧的兜底）
  const left = yaw < 0;
  const useLeft = left && Boolean(art.framesLeft && art.framesLeft.length >= 2);
  const turns = useLeft ? FRAME_LEFT_TURNS : FRAME_TURNS;
  const count = turns.length;
  if (count < 2) return undefined;
  // 按转角插值，而不是按帧序号等分：帧是按角度就近取的，相邻两帧的角度差并不均匀，
  // 按序号等分会让转头“停一下再跳”
  let i = 0;
  while (i < count - 2 && turns[i + 1] < u) i++;
  const span = turns[i + 1] - turns[i];
  const t = span > 1e-6 ? clamp((u - turns[i]) / span, 0, 1) : 0;
  return { index: i, t, useLeft, mirrored: left && !useLeft };
}

function drawFrameHead(
  ctx: CanvasRenderingContext2D, pose: Pose, art: BeibeiArtwork, headX: number, headY: number,
): boolean {
  const pick = pickFrame(pose, art);
  if (!pick) return false;
  const { index: i, t, useLeft, mirrored } = pick;
  const a = frameLayer(i, pose, art, useLeft);
  const b = t > 0.004 ? frameLayer(i + 1, pose, art, useLeft) : undefined;
  if (!a && !b) return false;
  // 帧里已经带着转头的几何：投影只保留俯仰和蹭手，不再叠加左右视差
  const project = projector({ ...pose, headYaw: 0 }, headX, headY);
  ctx.save();
  if (mirrored) {
    ctx.translate(2 * headX, 0);
    ctx.scale(-1, 1);
  }
  const source = a && b ? blendFrames(a, b, t) : (a ?? b);
  if (source) drawFrameImage(ctx, source, project);
  ctx.restore();
  return true;
}

// ---------------------------------------------------------------- 头投在胸口上的接触阴影

/**
 * 头是按帧贴上去的，底边是一条硬边；胸口又是一片没有明暗的白，
 * 两者之间没有任何过渡，头就像浮在身体上面。
 * 这里按头的真实轮廓投一圈柔和的影子：把头的轮廓填成暗色、跟着头一起变形、整体模糊并往下偏一点，
 * 再裁在身体轮廓里（不然会落到桌面背景上）。头随后画上去，把影子盖住大半，只在头的下缘露出一圈。
 */
const SHADOW_DROP = 5;
const SHADOW_ALPHA = 0.4;
const SHADOW_BLUR = 5;
/** 离屏画布每舞台单位多少像素：影子本来就是糊的，1 就够。 */
const SHADOW_RES = 1;
/** 影子离屏画布的范围（相对头部锚点）：头宽约 ±95、上下 -115..70，留出模糊的余量。 */
const SHADOW_BOX = { x: -120, y: -130, w: 240, h: 236 };
const SHADOW_GRID = 6;
const SHADOW_COLOR = "#4f4640";
/** 轮廓图用 1/4 分辨率：影子的边缘是模糊的，不需要整格的细节。 */
const SILHOUETTE_SIZE = Math.round(FRAME_CELL / 4);

const silhouetteCache = new Map<number, HTMLCanvasElement>();

/** 一帧的轮廓：整张图按 alpha 填成纯色。 */
function headSilhouette(index: number, art: BeibeiArtwork, left: boolean): HTMLCanvasElement | undefined {
  if (typeof document === "undefined") return undefined;
  const image = (left ? art.framesLeft : art.frames)?.[index];
  if (!image || !image.complete || image.naturalWidth === 0) return undefined;
  const key = (left ? 1000 : 0) + index;
  const cached = silhouetteCache.get(key);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = SILHOUETTE_SIZE;
  canvas.height = SILHOUETTE_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;
  ctx.drawImage(image, 0, 0, SILHOUETTE_SIZE, SILHOUETTE_SIZE);
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = SHADOW_COLOR;
  ctx.fillRect(0, 0, SILHOUETTE_SIZE, SILHOUETTE_SIZE);
  silhouetteCache.set(key, canvas);
  return canvas;
}

let shadowScratch: {
  solid: HTMLCanvasElement; solidCtx: CanvasRenderingContext2D;
  soft: HTMLCanvasElement; softCtx: CanvasRenderingContext2D;
} | undefined;

/** 在身体画完之后、头画上去之前调用；clip 是躯干和前腿的轮廓。 */
export function drawBeibeiHeadShadow(
  ctx: CanvasRenderingContext2D, pose: Pose, art: BeibeiArtwork, clip: Path2D,
): void {
  if (typeof document === "undefined") return;
  const pick = pickFrame(pose, art);
  if (!pick) return;
  // 溶解时取离得近的那一帧：相邻两帧的轮廓差很小，影子又是糊的，看不出切换
  const silhouette = headSilhouette(pick.t < 0.5 ? pick.index : pick.index + 1, art, pick.useLeft);
  if (!silhouette) return;
  const headX = CAT.headX + pose.headLean.x + pose.turn * 1.35;
  const headY = CAT.headY + pose.headLean.y + pose.breath + BEIBEI_HEAD_DROP;
  const project = projector({ ...pose, headYaw: 0 }, headX, headY);
  const w = Math.round(SHADOW_BOX.w * SHADOW_RES);
  const h = Math.round(SHADOW_BOX.h * SHADOW_RES);
  if (!shadowScratch || shadowScratch.solid.width !== w || shadowScratch.solid.height !== h) {
    const solid = document.createElement("canvas");
    solid.width = w;
    solid.height = h;
    const soft = document.createElement("canvas");
    soft.width = w;
    soft.height = h;
    const solidCtx = solid.getContext("2d");
    const softCtx = soft.getContext("2d");
    if (!solidCtx || !softCtx) return;
    shadowScratch = { solid, solidCtx, soft, softCtx };
  }
  const { solid, solidCtx, soft, softCtx } = shadowScratch;
  const originX = headX + SHADOW_BOX.x;
  const originY = headY + SHADOW_BOX.y;
  const toBox = (x: number, y: number): Pt => {
    const p = project(x, y);
    return { x: (p.x - originX) * SHADOW_RES, y: (p.y - originY) * SHADOW_RES };
  };
  solidCtx.setTransform(1, 0, 0, 1, 0, 0);
  solidCtx.globalCompositeOperation = "source-over";
  solidCtx.globalAlpha = 1;
  solidCtx.clearRect(0, 0, w, h);
  if (pick.mirrored) {
    // 镜像右侧的兜底：和画头时一样绕 headX 翻
    solidCtx.translate(2 * (headX - originX) * SHADOW_RES, 0);
    solidCtx.scale(-1, 1);
  }
  drawFrameImage(solidCtx, silhouette, toBox, SILHOUETTE_SIZE, SHADOW_GRID);
  // 模糊在离屏里做（单位就是离屏像素 = 舞台单位），不依赖画布变换
  softCtx.setTransform(1, 0, 0, 1, 0, 0);
  softCtx.globalCompositeOperation = "source-over";
  softCtx.globalAlpha = 1;
  softCtx.clearRect(0, 0, w, h);
  softCtx.filter = `blur(${SHADOW_BLUR * SHADOW_RES}px)`;
  softCtx.drawImage(solid, 0, 0);
  softCtx.filter = "none";
  ctx.save();
  ctx.clip(clip);
  ctx.globalAlpha *= SHADOW_ALPHA;
  ctx.drawImage(soft, originX, originY + SHADOW_DROP, SHADOW_BOX.w, SHADOW_BOX.h);
  ctx.restore();
}

/**
 * 把头部插画贴到程序化头部原来的位置上
 * 不转头是正视；转头时落在相邻两个视角之间：几何按地标对应连续地变
 * 贴图只在每段中间很窄的范围里从前一个视角换到后一个视角
 */
export function drawBeibeiHead(ctx: CanvasRenderingContext2D, pose: Pose, art: BeibeiArtwork): void {
  const headX = CAT.headX + pose.headLean.x + pose.turn * 1.35;
  const headY = CAT.headY + pose.headLean.y + pose.breath + BEIBEI_HEAD_DROP;
  if (art.frames && art.frames.length >= 2 && drawFrameHead(ctx, pose, art, headX, headY)) {
    drawHearts(ctx, pose, headX, headY);
    return;
  }
  const set = viewsFor(art);
  const morph = morphFor(pose.headYaw, set.right.length);
  const project = projector(pose, headX, headY, morph);
  const grid = ROWS.map((y) => COLUMNS.map((x) => project(x, y)));
  const front = set.right[0];
  if (!front) return;

  const from = morph ? viewIn(set, morph.dir, morph.index) : undefined;
  // 转头的结果画在一张以头部锚点为基准的离屏画布上，再整体贴到头的位置上
  const layer = morph && from
    ? morphLayer(
      morph, faceCanvas(from, pose), viewIn(set, morph.dir, morph.index + 1),
      grid.map((row) => row.map((pt) => ({ x: pt.x - headX, y: pt.y - headY }))), shifts(morph), pose,
    )
    : undefined;
  ctx.save();
  if (layer) {
    const shaded = shadeLayer(layer, pose);
    ctx.drawImage(shaded, headX + LAYER_BOX.x, headY + LAYER_BOX.y, LAYER_BOX.w, LAYER_BOX.h);
  } else {
    drawSingleView(ctx, faceCanvas(front, pose), grid);
  }
  ctx.restore();
  // 胡须延长线接的是正视图的胡须：正视图的权重降0 它就该消失，不然会在脸旁留下断开的短线
  drawWhiskerExtensions(ctx, project, morph && morph.index > 0 ? 0 : 1 - (morph?.blend ?? 0));
  drawHearts(ctx, pose, headX, headY);
}
