import type { Pose } from "../../pet/types";
import { clamp } from "../../core/mathx";
import { CAT } from "../../scene/layout";
import { drawCat, drawForepaws, type CatCoat, type Foreleg } from "../cat";
import { PALETTES } from "../palette";
import type { BeibeiBodyArt } from "./beibei-artwork";
import { BEIBEI_HEAD_DROP } from "./beibei-head";
import { warpTriangle, type Pt } from "./beibei-warp";

/**
 * beibei 的身体：形状和动作全部沿用程序化的 drawCat（静止是"（"，伸爪变成"/"），
 * 只是把填充换成插画躯干/前腿的纹理——用 Canvas 图案按当前姿态做变换，再被程序化的轮廓裁掉。
 * 头和尾巴仍是插画贴图。
 */

// ---------------------------------------------------------------- 躯干纹理的对位

/** 躯干精灵（900x655，顶部加过宽、已水平镜像）里最宽的一行和它的中心 x。 */
const TORSO_WIDEST_Y = 458;
const TORSO_CENTER_X = 450;
/** 肩线、臀线所在的行：两行各自跟随一部分躯干位移和呼吸。 */
const TORSO_SHOULDER_Y = 100;
const TORSO_SEAT_Y = 520;
/** 舞台单位 / 图内像素：最宽处 792px 对应程序化身体的髋宽 180。 */
const TORSO_SCALE = 180 / 792;
/** 最宽的一行落在舞台上的 y。 */
const TORSO_WIDEST_STAGE_Y = 308;
const TORSO_TOP_STAGE_Y = TORSO_WIDEST_STAGE_Y - TORSO_WIDEST_Y * TORSO_SCALE;

/** 躯干精灵 → 舞台的仿射变换。 */
function torsoTransform(pose: Pose): [number, number, number, number, number, number] {
  const shoulderX = pose.trunk.x * 0.65;
  const shoulderY = pose.trunk.y * 0.65 + pose.breath * 0.75;
  const seatX = pose.trunk.x * 0.34;
  const seatY = pose.trunk.y * 0.34 + pose.breath * 0.18;
  const rows = TORSO_SEAT_Y - TORSO_SHOULDER_Y;
  const shear = (seatX - shoulderX) / rows;
  const stretch = (seatY - shoulderY) / rows;
  const shoulderStageY = TORSO_TOP_STAGE_Y + TORSO_SHOULDER_Y * TORSO_SCALE;
  return [
    TORSO_SCALE, 0, shear, TORSO_SCALE + stretch,
    CAT.centerX + shoulderX - TORSO_CENTER_X * TORSO_SCALE - TORSO_SHOULDER_Y * shear,
    shoulderStageY + shoulderY - TORSO_SHOULDER_Y * (TORSO_SCALE + stretch),
  ];
}

/** 胸口正中的灰色小心，画在躯干精灵的坐标里，跟着身体一起动。 */
function drawHeart(ctx: CanvasRenderingContext2D, fur: CanvasImageSource): void {
  const unit = 1 / TORSO_SCALE;
  const cx = TORSO_CENTER_X + 7.5 * unit;
  const cy = 264;
  const w = 11 * unit;
  const h = 8.5 * unit;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx, cy + h);
  ctx.bezierCurveTo(cx - w, cy + h * 0.1, cx - w, cy - h, cx - w * 0.54, cy - h);
  ctx.bezierCurveTo(cx - w * 0.31, cy - h, cx - w * 0.08, cy - h * 0.8, cx, cy - h * 0.5);
  ctx.bezierCurveTo(cx + w * 0.08, cy - h * 0.8, cx + w * 0.31, cy - h, cx + w * 0.54, cy - h);
  ctx.bezierCurveTo(cx + w, cy - h, cx + w, cy + h * 0.1, cx, cy + h);
  ctx.closePath();
  ctx.clip();
  // 用头部灰毛的纹理来填：颜色和质感都和头一致，而不是一块平涂的灰。
  ctx.drawImage(fur, cx - w * 1.15, cy - h * 1.15, w * 2.3, h * 2.3);
  const shade = ctx.createLinearGradient(0, cy - h, 0, cy + h);
  shade.addColorStop(0, "rgba(26, 24, 32, 0)");
  shade.addColorStop(1, "rgba(26, 24, 32, 0.16)");
  ctx.fillStyle = shade;
  ctx.fillRect(cx - w * 1.2, cy - h * 1.2, w * 2.4, h * 2.4);
  ctx.restore();
}

// ---------------------------------------------------------------- 前腿纹理的对位

interface LegSprite {
  width: number;
  height: number;
  /** 肩所在的行、爪底所在的行。 */
  shoulderY: number;
  toeY: number;
  /** 爪子开始鼓出来的那一行：贴图只铺到这里，爪冠自己画。 */
  ankleY: number;
  /** 逐行的 [行, 左边界, 右边界]：贴图里这条腿在该行的不透明范围（build-beibei-assets.cjs 在铺白之前量的）。 */
  span: ReadonlyArray<readonly [number, number, number]>;
}

const LEGS: Record<"left" | "right", LegSprite> = {
  left: {
    width: 347, height: 826, shoulderY: 56, toeY: 825, ankleY: 664,
    span: [
      [51, 9, 240], [99, 9, 265], [148, 17, 287], [196, 23, 309], [245, 32, 331],
      [293, 44, 334], [341, 54, 331], [390, 65, 328], [438, 77, 327], [486, 89, 322],
      [535, 100, 325], [583, 110, 329], [632, 116, 331], [680, 118, 337], [728, 78, 336],
      [777, 78, 325], [825, 173, 193],
    ],
  },
  right: {
    width: 349, height: 900, shoulderY: 57, toeY: 899, ankleY: 738,
    span: [
      [51, 173, 332], [104, 66, 345], [157, 50, 340], [210, 34, 340], [263, 18, 340],
      [316, 2, 327], [369, 22, 313], [422, 26, 300], [475, 27, 286], [528, 26, 271],
      [581, 24, 257], [634, 18, 245], [687, 15, 238], [740, 9, 236], [793, 7, 268],
      [846, 13, 273], [899, 154, 164],
    ],
  },
};

/** 爪底比爪点再低多少。 */
const PAW_DROP = 8;
/** 沿腿方向切多少段：每段里贴图的左右边界是直线。 */
const LEG_SEGMENTS = 14;
/** 贴图比轮廓每边多铺一点，盖住裁剪边缘的抗锯齿像素。 */
const LEG_OVERSHOOT = 1.2;
/** 爪冠最前面的半宽（趾尖是圆的）。 */
const TOE_HALF = 9.4;

/** 腿的两条边在"离爪心 ahead"处的中点和半宽。 */
function outlineEdges(leg: Foreleg, ahead: number): { center: number; half: number } {
  const len = Math.hypot(leg.paw.x - leg.start.x, leg.paw.y - leg.start.y) || 1;
  const [lo, hi] = leg.edges(1 + ahead / len);
  return { center: (lo + hi) / 2, half: (hi - lo) / 2 };
}

/**
 * 把腿精灵沿程序化腿的轴线铺开，并且逐行对齐腿轮廓的实际宽度：
 * 精灵某一行的左右边界贴到轮廓同一高度的内外两条边上（肩行落在腿根、脚踝落在爪冠起点）。
 * 只按中线对齐的话，贴图比轮廓窄的那一侧会露出一条没有纹理的白边，贴图自己的描边还会留在腿中间。
 * 腿怎么弯由程序化轮廓决定，纹理只是跟着走。爪冠那一段见 paintPaw。
 */
function paintLegTexture(ctx: CanvasRenderingContext2D, image: CanvasImageSource, leg: Foreleg): void {
  const sprite = leg.side === -1 ? LEGS.left : LEGS.right;
  const dx = leg.paw.x - leg.start.x, dy = leg.paw.y - leg.start.y;
  const len = Math.hypot(dx, dy) || 1;
  const along = { x: dx / len, y: dy / len };
  // 精灵的 x 轴指向腿的外侧时不用镜像：虎斑留在肩的外侧，和身体的侧面接上。
  const across = { x: along.y, y: -along.x };
  const table = sprite.span;

  // 精灵第 v 行的左右边界
  const spanAt = (v: number): readonly [number, number] => {
    if (v <= table[0][0]) return [table[0][1], table[0][2]];
    for (let i = 1; i < table.length; i++) {
      if (v <= table[i][0]) {
        const [y0, l0, r0] = table[i - 1];
        const [y1, l1, r1] = table[i];
        const k = (v - y0) / (y1 - y0);
        return [l0 + (l1 - l0) * k, r0 + (r1 - r0) * k];
      }
    }
    const last = table[table.length - 1];
    return [last[1], last[2]];
  };
  // 爪冠的起点（沿腿轴，负值表示在爪心上方）：贴图只铺到这里，剩下的交给 paintPaw
  const capStart = (leg.pawFrom - 1) * len;
  // 贴图从肩铺到脚踝，正好铺满腿身（capStart 是相对爪心的，换算回从腿根量要加 len）
  const sy = (len + capStart) / (sprite.ankleY - sprite.shoulderY);
  // 轮廓在"离爪心 ahead"处（沿腿轴，往趾尖为正）的中点和半宽：
  // 腿那一段用两条边缘采样；爪冠从腿的宽度收到趾尖，中点回到爪心上。
  const capRoot = outlineEdges(leg, capStart);
  const outlineAt = (ahead: number): { center: number; half: number } => {
    if (ahead <= capStart) return outlineEdges(leg, ahead);
    const open = clamp((ahead - capStart) / 2, 0, 1);
    const widest = capRoot.half + 0.7;
    const taper = clamp((ahead - 3) / (PAW_DROP - 3), 0, 1);
    return {
      center: capRoot.center * (1 - open),
      half: (capRoot.half + (widest - capRoot.half) * open) * (1 - taper) + TOE_HALF * taper,
    };
  };
  // 精灵里的 (v, x) → 舞台坐标：每一行贴到轮廓同一高度的实际宽度上，
  // 否则贴图比轮廓窄的那一侧会露出白边、贴图自己的描边还会落在腿中间。
  const at = (v: number, x: number): Pt => {
    const [l, r] = spanAt(v);
    const spriteCenter = (l + r) / 2;
    const spriteHalf = Math.max(1, (r - l) / 2);
    const alongLeg = (v - sprite.shoulderY) * sy;
    const { center, half } = outlineAt(alongLeg - len);
    const scale = (half + LEG_OVERSHOOT) / spriteHalf;
    const offset = center + (x - spriteCenter) * scale;
    return {
      x: leg.start.x + along.x * alongLeg + across.x * offset,
      y: leg.start.y + along.y * alongLeg + across.y * offset,
    };
  };

  const v0 = table[0][0];
  const w = sprite.width;
  for (let k = 0; k < LEG_SEGMENTS; k++) {
    const va = v0 + ((sprite.ankleY - v0) * k) / LEG_SEGMENTS;
    const vb = v0 + ((sprite.ankleY - v0) * (k + 1)) / LEG_SEGMENTS;
    const a0 = at(va, 0), aw = at(va, w), b0 = at(vb, 0), bw = at(vb, w);
    warpTriangle(ctx, image, w, sprite.height, { x: 0, y: va }, { x: w, y: va }, { x: 0, y: vb }, a0, aw, b0);
    warpTriangle(ctx, image, w, sprite.height, { x: w, y: vb }, { x: 0, y: vb }, { x: w, y: va }, bw, b0, aw);
  }
  paintPaw(ctx, image, sprite, leg, len, outlineAt);
}

/** 贴图在脚踝处的颜色：爪冠的底色要和它接上，否则脚踝那里会多一道横线。 */
const ankleColors = new WeakMap<CanvasImageSource, string>();

function ankleColor(image: CanvasImageSource, sprite: LegSprite): string {
  const cached = ankleColors.get(image);
  if (cached) return cached;
  let color = "#fdfaf3";
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (ctx) {
      const [, l, r] = sprite.span.reduce(
        (best, row) => (Math.abs(row[0] - sprite.ankleY) < Math.abs(best[0] - sprite.ankleY) ? row : best),
        sprite.span[0],
      );
      ctx.drawImage(image, l, sprite.ankleY - 12, Math.max(1, r - l), 12, 0, 0, 1, 1);
      const [red, green, blue] = ctx.getImageData(0, 0, 1, 1).data;
      color = `rgb(${red}, ${green}, ${blue})`;
    }
  }
  ankleColors.set(image, color);
  return color;
}

/**
 * 爪冠。贴图里的爪子在爪冠里会被横向压扁（爪冠比贴图的爪子窄），趾缝跟着被扯成歪线；
 * 所以这一段改成按轮廓画：底色、腕口的一小片阴影、三道趾缝，再加一圈很轻的边。
 * 坐标都在腿的局部系里：ahead 沿腿轴（0 是腿根，len 是爪心），lateral 是横向偏出腿轴多少。
 */
function paintPaw(
  ctx: CanvasRenderingContext2D, image: CanvasImageSource, sprite: LegSprite,
  leg: Foreleg, len: number,
  outlineAt: (ahead: number) => { center: number; half: number },
): void {
  const dx = leg.paw.x - leg.start.x, dy = leg.paw.y - leg.start.y;
  const along = { x: dx / len, y: dy / len };
  const across = { x: along.y, y: -along.x };
  // ahead 都以爪心为原点（负值在爪心上方），换算成从腿根量的距离要加 len
  const capStart = (leg.pawFrom - 1) * len;
  const toeAhead = PAW_DROP;
  const point = (ahead: number, lateral: number): Pt => {
    const offset = outlineAt(ahead).center + lateral;
    const reach = len + ahead;
    return {
      x: leg.start.x + along.x * reach + across.x * offset,
      y: leg.start.y + along.y * reach + across.y * offset,
    };
  };
  // 底色从脚踝上方几个单位开始淡入：直接对齐到脚踝的话，贴图和纯色之间会留下一条横缝
  const fadeStart = capStart - 7;
  const top = point(fadeStart, 0), bottom = point(toeAhead, 0);
  const ankle = ankleColor(image, sprite);
  const base = ctx.createLinearGradient(top.x, top.y, bottom.x, bottom.y);
  base.addColorStop(0, `${ankle.replace("rgb(", "rgba(").replace(")", ", 0)")}`);
  base.addColorStop(0.28, ankle);
  base.addColorStop(0.68, "#fffefa");
  base.addColorStop(1, "#ffffff");
  const bounds = [
    point(fadeStart, -28), point(fadeStart, 28),
    point(toeAhead + 3, 28), point(toeAhead + 3, -28),
  ];
  const minX = Math.min(...bounds.map((pt) => pt.x)), maxX = Math.max(...bounds.map((pt) => pt.x));
  const minY = Math.min(...bounds.map((pt) => pt.y)), maxY = Math.max(...bounds.map((pt) => pt.y));
  ctx.fillStyle = base;
  ctx.fillRect(minX, minY, maxX - minX, maxY - minY);

  // 腕口：一抹往下压的阴影，爪子才从腿里"分"出来
  const wrist = point(capStart + 1.6, 0);
  const wristHalf = outlineAt(capStart + 1.6).half;
  ctx.save();
  ctx.translate(wrist.x, wrist.y);
  ctx.rotate(Math.atan2(across.y, across.x));
  const wristShade = ctx.createRadialGradient(0, 0, 1, 0, 0, wristHalf + 1.5);
  wristShade.addColorStop(0, "rgba(148, 133, 119, 0.13)");
  wristShade.addColorStop(1, "rgba(148, 133, 119, 0)");
  ctx.fillStyle = wristShade;
  ctx.beginPath();
  ctx.ellipse(0, 0, wristHalf + 1.5, 2.6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 掌底：往趾尖压一点点暖影，爪子才有厚度，不然是一块白
  const sole = point(toeAhead - 1, 0);
  const soleShade = ctx.createRadialGradient(sole.x, sole.y, 1, sole.x, sole.y, 16);
  soleShade.addColorStop(0, "rgba(150, 137, 124, 0.16)");
  soleShade.addColorStop(1, "rgba(150, 137, 124, 0)");
  ctx.fillStyle = soleShade;
  ctx.fillRect(minX, minY, maxX - minX, maxY - minY);

  // 三道趾缝：上淡下深，越靠趾尖越清楚。缝的一侧补一道很淡的高光，
  // 相邻两个趾头才各自鼓起、看得出是分瓣的，而不是一条条平涂的线
  ctx.lineCap = "round";
  for (const k of [-1, 0, 1]) {
    const p0 = point(capStart + 2.6, k * 3);
    const p1 = point(-1.5, k * 3.9);
    const p2 = point(toeAhead + 2.4, k * 5);
    const seam = ctx.createLinearGradient(p0.x, p0.y, p2.x, p2.y);
    seam.addColorStop(0, "rgba(146, 132, 118, 0)");
    seam.addColorStop(0.4, "rgba(146, 132, 118, 0.26)");
    seam.addColorStop(1, "rgba(146, 132, 118, 0.52)");
    ctx.strokeStyle = seam;
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.quadraticCurveTo(p1.x, p1.y, p2.x, p2.y);
    ctx.stroke();
    const lift0 = point(capStart + 3.4, k * 3 + 0.9);
    const lift1 = point(-1.2, k * 3.9 + 0.9);
    const lift2 = point(toeAhead + 2.4, k * 5 + 0.9);
    const shine = ctx.createLinearGradient(lift0.x, lift0.y, lift2.x, lift2.y);
    shine.addColorStop(0, "rgba(255, 255, 255, 0)");
    shine.addColorStop(0.45, "rgba(255, 255, 255, 0.5)");
    shine.addColorStop(1, "rgba(255, 255, 255, 0.85)");
    ctx.strokeStyle = shine;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(lift0.x, lift0.y);
    ctx.quadraticCurveTo(lift1.x, lift1.y, lift2.x, lift2.y);
    ctx.stroke();
  }
}

// ---------------------------------------------------------------- 组合

/** 尾巴精灵（已镜像）里根部所在的点。 */
const TAIL_BASE = { x: 160, y: 800 };
const TAIL_SCALE = 0.107;

/** 按当前姿态生成插画填充：躯干纹理跟躯干变换，腿纹理沿各自的轴线铺。 */
function createCoat(art: BeibeiBodyArt, pose: Pose): CatCoat {
  return {
    underlay: art.underlay,
    body(ctx) {
      const pattern = ctx.createPattern(art.torso, "no-repeat");
      if (pattern) pattern.setTransform(new DOMMatrix(torsoTransform(pose)));
      return pattern;
    },
    paintLeg(ctx, leg) {
      paintLegTexture(ctx, leg.side === -1 ? art.legLeft : art.legRight, leg);
    },
    decorate(ctx) {
      // 伸手拿鼠标时头和手臂往左倾得比躯干多，心跟着头的倾幅走一部分，不然会显得偏右。
      const follow = (pose.headLean.x - pose.trunk.x * 0.65) * 0.7;
      ctx.save();
      ctx.translate(follow, follow * 0.3);
      ctx.transform(...torsoTransform(pose));
      drawHeart(ctx, art.fur);
      ctx.restore();
    },
  };
}

export interface BeibeiBodyPaint {
  /** 键鼠之上重绘前爪的函数。 */
  forepaws: (boardTop: number) => void;
  /** 躯干和前腿的轮廓：头的接触阴影裁在这里面。 */
  silhouette: Path2D;
}

/** 画尾巴和身体（程序化轮廓 + 插画纹理），返回键鼠之上重绘前爪的函数和身体轮廓。 */
export function drawBeibeiBody(
  ctx: CanvasRenderingContext2D, pose: Pose, art: BeibeiBodyArt,
): BeibeiBodyPaint {
  const sway = pose.tail * 0.002 + pose.tailTip * 0.004;
  ctx.save();
  ctx.translate(CAT.centerX + 62 + pose.trunk.x * 0.36, 342 + pose.trunk.y * 0.28);
  ctx.rotate(-sway);
  ctx.scale(TAIL_SCALE, TAIL_SCALE);
  ctx.drawImage(art.tail, -TAIL_BASE.x, -TAIL_BASE.y);
  ctx.restore();

  const coat = createCoat(art, pose);
  const cat = drawCat(ctx, pose, PALETTES.mine, {
    head: false, tail: false, coat, headDrop: BEIBEI_HEAD_DROP, chinShadow: false,
  });
  return {
    forepaws: (boardTop) => drawForepaws(ctx, cat, boardTop, pose),
    silhouette: cat.silhouette,
  };
}
