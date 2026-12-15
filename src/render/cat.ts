import { clamp, lerp } from "../core/mathx";
import { CLOSED_LID_THRESHOLD, type Pose } from "../pet/types";
import { CAT, type Pt } from "../scene/layout";
import { DOMI_HEAD_TILT, headFrame, projectedPath, type Curve, type Point, type Project } from "./head-frame";
import { drawCoatTexture, drawFaceTexture } from "./coat-texture";
import { drawGingerMarkings, drawPointMask, drawWhiteBib } from "./shorthair-markings";
import type { Palette } from "./palette";
import { clipToDeskProps, fillEllipse } from "./path";

export type Side = -1 | 1;

/**
 * 插画材质：轮廓和动作仍走程序化的路径，只是用插画躯干/前腿的纹理来填。
 * 每帧由调用方按当前姿态生成。
 */
export interface CatCoat {
  body(ctx: CanvasRenderingContext2D): CanvasPattern | null;
  /** 把这条前腿的纹理画出来，内外两侧都要贴到轮廓；调用方已经裁剪在腿的轮廓里。 */
  paintLeg(ctx: CanvasRenderingContext2D, leg: Foreleg): void;
  /** 画在身体上的额外标记（比如胸口的心）。 */
  decorate?(ctx: CanvasRenderingContext2D): void;
  /**
   * 贴纹理之前铺在身体和前腿轮廓里的底色（贴图半透明的地方会露出它）。
   * 缺省用调色板的 muzzle；插画材质的贴图自带暖白，和调色板的纯白不一致时要自己给。
   */
  underlay?: string;
}

interface ShorthairFace {
  contour: Curve[];
  earTip: Point;
  earRadius: number;
  eyeSpacing: number;
  eyeWidth: number;
  eyeHeight: number;
  eyeTilt: number;
  pupilWidth: number;
}

const CHARCOAL_FACE: ShorthairFace = {
  contour: [
    [19, -51, 45, -44, 57, -26], [65, -17, 69, -4, 69, 4],
    [72, 10, 74, 17, 73, 21], [71, 20, 69, 19, 68, 19],
    [67, 40, 43, 53, 18, 55], [-13, 60, -44, 53, -59, 40],
    [-69, 32, -72, 26, -73, 18], [-72, 18, -70, 18, -69, 18],
    [-73, 1, -66, -16, -57, -27], [-43, -43, -24, -49, -4, -48],
  ],
  earTip: [49, -75], earRadius: 8, eyeSpacing: 27,
  eyeWidth: 16.3, eyeHeight: 12.6, eyeTilt: 0.055, pupilWidth: 0.58,
};

const POINT_FACE: ShorthairFace = {
  contour: [
    [21, -50, 47, -39, 57, -24], [64, -15, 67, -5, 65, 7],
    [62, 23, 47, 32, 29, 41], [17, 48, 9, 54, -1, 54],
    [-11, 55, -21, 48, -31, 42], [-49, 32, -62, 23, -65, 8],
    [-68, -5, -63, -19, -53, -29], [-42, -41, -22, -49, -4, -48],
  ],
  earTip: [60, -84], earRadius: 4.3, eyeSpacing: 25.5,
  eyeWidth: 15.7, eyeHeight: 11.9, eyeTilt: 0.21, pupilWidth: 0.47,
};

const GINGER_FACE: ShorthairFace = {
  contour: [
    [16, -51, 42, -43, 53, -28], [62, -16, 65, -4, 69, 2],
    [68, 4, 66, 4, 65, 4], [67, 12, 71, 16, 74, 17],
    [72, 20, 68, 22, 65, 22], [65, 30, 63, 34, 61, 36],
    [50, 45, 27, 53, 7, 55], [-15, 57, -39, 50, -55, 41],
    [-62, 37, -66, 32, -68, 26], [-65, 26, -63, 26, -62, 25],
    [-67, 23, -72, 18, -74, 13], [-70, 12, -67, 10, -65, 9],
    [-68, -7, -61, -22, -52, -31], [-39, -44, -19, -49, -4, -48],
  ],
  earTip: [52, -82], earRadius: 5.5, eyeSpacing: 25.8,
  eyeWidth: 15.5, eyeHeight: 14.4, eyeTilt: 0.115, pupilWidth: 0.61,
};

/** 壮实的短毛猫：脸圆但没有夸张的腮毛簇，耳朵略大。 */
const MINE_FACE: ShorthairFace = {
  contour: CHARCOAL_FACE.contour,
  earTip: [52, -80], earRadius: 6.5, eyeSpacing: 26.5,
  eyeWidth: 16.2, eyeHeight: 13.4, eyeTilt: 0.08, pupilWidth: 0.6,
};

function shorthairFace(pal: Palette): ShorthairFace {
  if (pal.point) return POINT_FACE;
  if (pal.stocky) return MINE_FACE;
  return pal.stripe ? GINGER_FACE : CHARCOAL_FACE;
}

const LONGHAIR_HEAD: Curve[] = [
  [17, -51, 42, -43, 53, -31],
  [64, -24, 65, -13, 72, -8],
  [69, -8, 68, -9, 66, -9],
  [69, -2, 76, 4, 82, 7],
  [79, 10, 75, 10, 72, 10],
  [73, 16, 79, 21, 83, 22],
  [80, 26, 74, 28, 69, 29],
  [71, 31, 74, 33, 76, 33],
  [69, 41, 56, 43, 48, 45],
  [49, 47, 51, 48, 53, 48],
  [40, 54, 21, 52, 13, 54],
  [5, 57, -4, 54, -9, 55],
  [-24, 55, -41, 52, -52, 47],
  [-49, 47, -45, 46, -43, 45],
  [-56, 45, -70, 39, -77, 32],
  [-72, 33, -69, 30, -67, 28],
  [-75, 27, -81, 24, -85, 19],
  [-80, 18, -74, 14, -71, 10],
  [-74, 10, -79, 8, -81, 6],
  [-73, 3, -68, -4, -65, -11],
  [-68, -10, -70, -11, -72, -12],
  [-61, -19, -60, -28, -48, -34],
  [-34, -44, -17, -49, -4, -48],
];

function earProject(project: Project, pose: Pose, side: Side): Project {
  const pivot = side * 39;
  const angle = clamp((side === -1 ? pose.earLeft : pose.earRight) * 0.023 * side, -0.28, 0.28);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return (x, y, z) => {
    const dx = x - pivot;
    const dy = y + 31;
    return project(pivot + dx * cos - dy * sin, -31 + dx * sin + dy * cos, z);
  };
}

function drawLonghairEar(ctx: CanvasRenderingContext2D, ear: Project, pal: Palette): void {
  // 照片里耳根埋在长毛里，只露出向外倾的小耳尖和内侧翻出来的白毛。
  const tip = ear(58, -66);
  const base = ear(46, -30);
  const fur = ctx.createLinearGradient(tip.x, tip.y, base.x, base.y);
  fur.addColorStop(0, pal.rimLight);
  fur.addColorStop(0.44, pal.furLight);
  fur.addColorStop(1, pal.furDark);
  ctx.fillStyle = fur;
  ctx.fill(projectedPath(ear, [28, -31], [
    [32, -45, 43, -59, 57, -68], [61, -71, 64, -70, 65, -64],
    [69, -49, 66, -32, 56, -21], [46, -20, 35, -24, 28, -31],
  ], -7));

  const lining = ctx.createLinearGradient(tip.x, tip.y, base.x, base.y);
  lining.addColorStop(0, pal.innerEar);
  lining.addColorStop(0.8, pal.innerEarShade);
  ctx.fillStyle = lining;
  ctx.fill(projectedPath(ear, [36, -34], [
    [41, -46, 52, -58, 60, -64], [64, -55, 63, -43, 59, -35],
    [54, -27, 45, -29, 36, -34],
  ], -6));

  ctx.fillStyle = `${pal.rimLight}b3`;
  ctx.fill(projectedPath(ear, [37, -34], [
    [46, -40, 52, -48, 54, -53], [53, -46, 51, -41, 48, -39],
    [58, -43, 62, -48, 64, -53], [63, -46, 60, -41, 56, -37],
    [63, -38, 67, -41, 69, -45], [66, -37, 58, -32, 51, -29],
  ], -5));
}

function drawEar(ctx: CanvasRenderingContext2D, project: Project, pose: Pose, pal: Palette, side: Side): void {
  const ear = earProject(project, pose, side);
  if (pal.longhair) {
    drawLonghairEar(ctx, (x, y, z) => ear(side * x, side === -1 ? y + 2 : y, z), pal);
    return;
  }
  const profile = shorthairFace(pal);
  const [tipX, tipY] = profile.earTip;
  const round = profile.earRadius;
  const outward: Project = (x, y, z) => ear(side * x, y + (side === 1 ? 3 : 0), z);
  const top = outward(tipX, tipY, -7);
  const base = outward(46, -27, -7);
  const fur = ctx.createLinearGradient(top.x, top.y, base.x, base.y);
  fur.addColorStop(0, pal.point?.dark ?? pal.furLight);
  fur.addColorStop(0.52, pal.point?.light ?? pal.fur);
  fur.addColorStop(1, pal.furDark);
  ctx.fillStyle = fur;
  ctx.fill(projectedPath(outward, [19, -28], [
    [24, -41, tipX - round * 2, tipY + round * 0.7, tipX - round * 0.65, tipY],
    [tipX + round * 0.6, tipY - round, tipX + round * 1.25, tipY, tipX + round * 1.45, tipY + round],
    [tipX + round * 2.3, tipY + 23, 66, -37, 58, -19],
    [46, -16, 32, -20, 19, -28],
  ], -7));

  const lining = ctx.createLinearGradient(top.x, top.y, base.x, base.y);
  lining.addColorStop(0, pal.innerEar);
  lining.addColorStop(0.59, pal.innerEar);
  lining.addColorStop(1, pal.innerEarShade);
  ctx.fillStyle = lining;
  ctx.fill(projectedPath(outward, [32, -35], [
    [37, -46, tipX - 3, tipY + 13, tipX + 1, tipY + 9],
    [tipX + round + 1, tipY + 14, 60, -43, 54, -31],
    [49, -29, 40, -31, 32, -35],
  ], -6));
  // 耳廓边缘的一撮短毛在耳尖摆动时跟随耳朵投影。
  ctx.fillStyle = `${pal.rimLight}79`;
  ctx.fill(projectedPath(outward, [39, -33], [
    [46, -38, 50, -44, 53, -49], [52, -44, 50, -40, 48, -38],
    [53, -40, 55, -42, 58, -45], [55, -37, 49, -33, 44, -31],
  ], -5));
}

function bodyPath(x: number, y: number, bottom: number, lean: number, pal: Palette): Path2D {
  const shoulder = pal.point ? 38 : pal.stocky ? 60 : pal.stripe ? 47 : 57;
  const haunch = pal.point ? 62 : pal.stocky ? 90 : pal.stripe ? 76 : 84;
  const path = new Path2D();
  path.moveTo(x - 23, y - 12);
  path.bezierCurveTo(x + 3, y - 20, x + shoulder - 7, y - 11, x + shoulder, y + 12);
  path.bezierCurveTo(x + shoulder + 8, y + 35, x + haunch, bottom - 65, x + haunch, bottom - 37);
  path.bezierCurveTo(x + haunch + 1, bottom - 10, x + haunch - 19, bottom + 2, x + 30, bottom + 2);
  path.bezierCurveTo(x + 7, bottom + 4, x - 20, bottom + 3, x - 34, bottom - 4);
  path.bezierCurveTo(x - shoulder - 14 - lean, bottom - 18, x - shoulder - 11 - lean, bottom - 45, x - shoulder - 3, y + 30);
  path.bezierCurveTo(x - shoulder + 2, y + 7, x - 40, y - 7, x - 23, y - 12);
  path.closePath();
  return path;
}

function longhairBody(x: number, y: number, bottom: number, lean: number): Path2D {
  const body = new Path2D();
  body.moveTo(x - 36, y - 8);
  body.bezierCurveTo(x - 6, y - 28, x + 35, y - 18, x + 59, y + 9);
  body.bezierCurveTo(x + 73, y + 25, x + 77, y + 43, x + 85, y + 54);
  body.quadraticCurveTo(x + 81, y + 54, x + 78, y + 51);
  body.bezierCurveTo(x + 88, bottom - 51, x + 88, bottom - 36, x + 84, bottom - 23);
  body.quadraticCurveTo(x + 82, bottom - 26, x + 81, bottom - 29);
  body.bezierCurveTo(x + 76, bottom - 4, x + 48, bottom + 3, x + 21, bottom + 3);
  body.bezierCurveTo(x - 34, bottom + 6, x - 69 - lean, bottom - 5, x - 66 - lean, bottom - 36);
  body.bezierCurveTo(x - 64 - lean, y + 34, x - 57, y + 8, x - 36, y - 8);
  body.closePath();
  return body;
}

function drawShorthairTail(ctx: CanvasRenderingContext2D, x: number, y: number, pose: Pose, pal: Palette): void {
  const sway = pose.tail * 0.46;
  const tip = pose.tailTip * 0.68;
  ctx.save();
  ctx.translate(x, y);
  const tail = new Path2D();
  tail.moveTo(43, -19);
  if (pal.point) {
    tail.bezierCurveTo(79, -23, 108, -13 + sway, 128, -33 + sway);
    tail.bezierCurveTo(147, -52 + sway, 148, -77 + tip, 129, -89 + tip);
    tail.bezierCurveTo(122, -94 + tip, 125, -98 + tip, 132, -94 + tip);
    tail.bezierCurveTo(159, -82 + tip, 166, -51 + sway, 145, -26 + sway);
    tail.bezierCurveTo(128, -3 + sway, 97, 6, 57, 5);
  } else if (pal.stripe) {
    tail.bezierCurveTo(78, -29, 111, -15 + sway, 128, -39 + sway);
    tail.bezierCurveTo(139, -54 + sway, 126, -65 + tip, 116, -63 + tip);
    tail.bezierCurveTo(104, -61 + tip, 106, -70 + tip, 119, -74 + tip);
    tail.bezierCurveTo(143, -80 + tip, 162, -59 + sway, 151, -33 + sway);
    tail.bezierCurveTo(142, -8 + sway, 105, 10, 57, 5);
  } else {
    tail.bezierCurveTo(76, -29, 110, -21 + sway, 122, -41 + sway);
    tail.bezierCurveTo(132, -58 + tip, 118, -65 + tip, 110, -55 + tip);
    tail.bezierCurveTo(103, -46 + tip, 96, -51 + tip, 101, -62 + tip);
    tail.bezierCurveTo(112, -85 + tip, 144, -78 + tip, 150, -58 + tip);
    tail.bezierCurveTo(163, -17 + sway, 117, 13, 57, 5);
  }
  tail.closePath();
  const coat = ctx.createLinearGradient(82, 0, 137, -78 + tip);
  coat.addColorStop(0, pal.furDark);
  coat.addColorStop(0.42, pal.point?.light ?? pal.fur);
  coat.addColorStop(1, pal.point?.dark ?? pal.furLight);
  ctx.fillStyle = coat;
  ctx.fill(tail);

  if (pal.stripe) {
    // 斑环在尾弯的外侧宽、内侧收尖，沿尾梢的弯曲换向。
    ctx.clip(tail);
    ctx.fillStyle = pal.stripe;
    ctx.beginPath();
    ctx.moveTo(90, 9 + sway);
    ctx.quadraticCurveTo(90, -6 + sway, 84, -22 + sway);
    ctx.bezierCurveTo(93, -17 + sway, 99, -2 + sway, 98, 9 + sway);
    ctx.moveTo(115, 5 + sway);
    ctx.quadraticCurveTo(112, -12 + sway, 103, -23 + sway);
    ctx.bezierCurveTo(113, -18 + sway, 122, -8 + sway, 124, 3 + sway);
    ctx.moveTo(143, -12 + sway);
    ctx.quadraticCurveTo(134, -23 + sway, 121, -29 + sway);
    ctx.quadraticCurveTo(136, -28 + sway, 150, -20 + sway);
    ctx.moveTo(157, -41 + sway);
    ctx.quadraticCurveTo(146, -45 + sway, 131, -43 + sway);
    ctx.quadraticCurveTo(142, -50 + sway, 157, -49 + sway);
    ctx.moveTo(146, -73 + tip);
    ctx.quadraticCurveTo(136, -68 + tip, 129, -59 + tip);
    ctx.quadraticCurveTo(131, -69 + tip, 139, -77 + tip);
    ctx.moveTo(101, -60 + tip);
    ctx.lineTo(120, -58 + tip);
    ctx.quadraticCurveTo(117, -69 + tip, 126, -78 + tip);
    ctx.lineTo(100, -78 + tip);
    ctx.fill();
  }
  ctx.restore();
}

function drawLonghairTail(ctx: CanvasRenderingContext2D, x: number, y: number, pose: Pose, pal: Palette): void {
  const sway = pose.tail * 0.46;
  const tip = pose.tailTip * 0.68;
  const path = new Path2D();
  path.moveTo(x + 44, y - 17);
  path.bezierCurveTo(x + 82, y - 28, x + 106, y - 14 + sway, x + 120, y - 43 + sway);
  path.bezierCurveTo(x + 128, y - 62 + tip, x + 107, y - 60 + tip, x + 95, y - 68 + tip);
  path.quadraticCurveTo(x + 105, y - 69 + tip, x + 110, y - 72 + tip);
  path.quadraticCurveTo(x + 102, y - 74 + tip, x + 95, y - 84 + tip);
  path.bezierCurveTo(x + 112, y - 78 + tip, x + 127, y - 91 + tip, x + 145, y - 76 + tip);
  path.bezierCurveTo(x + 158, y - 67 + tip, x + 163, y - 50 + sway, x + 159, y - 38 + sway);
  path.quadraticCurveTo(x + 157, y - 44 + sway, x + 155, y - 46 + sway);
  path.bezierCurveTo(x + 151, y - 11 + sway, x + 119, y + 10, x + 59, y + 5);
  path.bezierCurveTo(x + 46, y + 3, x + 38, y - 8, x + 44, y - 17);
  path.closePath();

  const fur = ctx.createLinearGradient(x + 116, y - 78 + tip, x + 143, y + 2);
  fur.addColorStop(0, pal.point?.light ?? pal.furLight);
  fur.addColorStop(0.45, pal.point?.dark ?? pal.fur);
  fur.addColorStop(1, pal.furDark);
  ctx.fillStyle = fur;
  ctx.fill(path);

  ctx.save();
  ctx.clip(path);
  const plume = ctx.createLinearGradient(x + 105, y - 76 + tip, x + 149, y - 14 + sway);
  plume.addColorStop(0, `${pal.rimLight}78`);
  plume.addColorStop(0.56, `${pal.furLight}24`);
  plume.addColorStop(1, `${pal.furLight}00`);
  ctx.fillStyle = plume;
  ctx.beginPath();
  ctx.moveTo(x + 97, y - 80 + tip);
  ctx.bezierCurveTo(x + 117, y - 69 + tip, x + 143, y - 83 + tip, x + 151, y - 50 + sway);
  ctx.bezierCurveTo(x + 139, y - 71 + tip, x + 122, y - 65 + tip, x + 108, y - 69 + tip);
  ctx.quadraticCurveTo(x + 143, y - 61 + tip, x + 137, y - 34 + sway);
  ctx.bezierCurveTo(x + 135, y - 64 + tip, x + 109, y - 57 + tip, x + 97, y - 80 + tip);
  ctx.fill();
  ctx.translate(x + 125, y - 46 + (sway + tip) * 0.5);
  ctx.rotate(-0.72);
  ctx.globalAlpha *= 0.55;
  drawCoatTexture(ctx, "ruff");
  ctx.restore();
}

export interface Foreleg {
  side: Side;
  silhouette: Path2D;
  start: Pt;
  paw: Pt;
  angle: number;
  /**
   * 轮廓在参数 t（0 肩 → 1 爪）处离腿轴多远：[低偏移, 高偏移]，
   * 沿垂直于腿轴的方向量（和 silhouette 用同一套坐标）。只覆盖到爪冠开始为止。
   * 插画贴图按每一行的实际宽度铺，内外两侧都贴到轮廓。
   */
  edges(t: number): readonly [number, number];
  /** 爪冠从腿的哪个参数开始（两条边的贝塞尔到此为止）。 */
  pawFrom: number;
  rim: { from: Point; curve: Curve; strength: number };
}

/** 腿的上下两条边缘在 (沿腿 t, 横向偏移) 里各是一条三次贝塞尔；采样成表后按 t 查偏移。 */
const EDGE_SAMPLES = 32;

function edgeOffsets(points: ReadonlyArray<readonly [number, number]>): (t: number) => number {
  const ts: number[] = [];
  const offs: number[] = [];
  for (let i = 0; i <= EDGE_SAMPLES; i++) {
    const u = i / EDGE_SAMPLES;
    const a = (1 - u) ** 3, b = 3 * (1 - u) ** 2 * u, c = 3 * (1 - u) * u * u, d = u ** 3;
    ts.push(a * points[0][0] + b * points[1][0] + c * points[2][0] + d * points[3][0]);
    offs.push(a * points[0][1] + b * points[1][1] + c * points[2][1] + d * points[3][1]);
  }
  return (t: number) => {
    const x = clamp(t, ts[0], ts[EDGE_SAMPLES]);
    for (let i = 1; i <= EDGE_SAMPLES; i++) {
      if (x <= ts[i]) return offs[i - 1] + (offs[i] - offs[i - 1]) * ((x - ts[i - 1]) / (ts[i] - ts[i - 1] || 1));
    }
    return offs[EDGE_SAMPLES];
  };
}

function foreleg(pose: Pose, side: Side, pal: Palette): Foreleg {
  const paw = side === -1 ? pose.left : pose.right;
  const mount = side === -1 ? CAT.mountLeft : CAT.mountRight;
  // 短毛猫从胸廓内侧出爪，肩端不会在转头或远伸时翻到颈侧。
  const inset = pal.point ? 10 : pal.longhair ? 0 : 3;
  const drop = pal.point ? 17 : pal.longhair ? 0 : 7;
  const start = {
    x: mount.x - side * inset + pose.trunk.x * 0.9,
    y: mount.y + drop + pose.trunk.y * 0.75 + pose.breath,
  };

  const dx = paw.x - start.x;
  const dy = paw.y - start.y;
  const angle = Math.atan2(dy, dx);
  const nx = Math.sin(angle);
  const ny = -Math.cos(angle);
  const bend = side * lerp(18, 7, clamp((Math.hypot(dx, dy) - 50) / 100, 0, 1));
  const coordinates = (t: number, offset: number): Point => [
    start.x + dx * t + nx * offset,
    start.y + dy * t + ny * offset,
  ];

  const shoulderWidth = pal.point ? 17 : pal.stocky ? 23 : pal.stripe ? 21 : 25;
  const palm = pal.point ? 11.4 : pal.stocky ? 14.8 : pal.stripe ? 14.2 : 15.5;
  const upperRoot = pal.longhair ? -0.11 : -0.035;
  const upperStart = coordinates(upperRoot, shoulderWidth * 0.65);
  const upperCurve: Curve = [
    ...coordinates(0.25, shoulderWidth + bend),
    ...coordinates(0.74, palm + bend),
    ...coordinates(0.93, palm),
  ];
  const lowerStart = coordinates(0.94, -palm);
  const lowerCurve: Curve = [
    ...coordinates(0.7, -palm + bend),
    ...coordinates(0.25, -shoulderWidth + bend),
    ...coordinates(upperRoot, -shoulderWidth * 0.65),
  ];
  const path = new Path2D();
  path.moveTo(...upperStart);
  path.bezierCurveTo(...upperCurve);
  // 趾尖跟随爪端旋转，伸向远端按键时仍保持圆厚的形状。
  const toe = (across: number, ahead: number): Point => [
    paw.x + nx * across - ny * ahead,
    paw.y + ny * across + nx * ahead,
  ];
  if (pal.longhair) {
    path.bezierCurveTo(...toe(16, 3), ...toe(11, 9), ...toe(5, 8.5));
    path.bezierCurveTo(...toe(1, 11), ...toe(-3, 11), ...toe(-6, 8.5));
    path.bezierCurveTo(...toe(-13, 9), ...toe(-16, 4), ...lowerStart);
  } else {
    path.bezierCurveTo(...toe(palm + 0.6, 3), ...toe(palm * 0.62, 8), ...toe(3.8, 7.8));
    path.bezierCurveTo(...toe(1.6, 10), ...toe(-2.4, 10), ...toe(-4.7, 8.3));
    path.bezierCurveTo(...toe(-palm * 0.68, 9), ...toe(-palm - 0.8, 3), ...lowerStart);
  }
  path.bezierCurveTo(...lowerCurve);
  path.quadraticCurveTo(...coordinates(pal.longhair ? -0.27 : -0.12, 0), ...upperStart);
  path.closePath();

  // 光线从左上方来，两边互换时亮度先降到零。
  const facingLight = -0.32 * nx - 0.95 * ny;
  const illuminated = facingLight >= 0;
  // 和上面画轮廓用的是同两条贝塞尔，只是在 (t, 偏移) 里再采样一遍给贴图用。
  const upperEdge = edgeOffsets([
    [upperRoot, shoulderWidth * 0.65], [0.25, shoulderWidth + bend], [0.74, palm + bend], [0.93, palm],
  ]);
  const lowerEdge = edgeOffsets([
    [upperRoot, -shoulderWidth * 0.65], [0.25, -shoulderWidth + bend], [0.7, -palm + bend], [0.94, -palm],
  ]);
  return {
    side,
    silhouette: path,
    start,
    paw,
    angle,
    edges: (t) => [lowerEdge(t), upperEdge(t)],
    pawFrom: 0.93,
    rim: {
      from: illuminated ? upperStart : lowerStart,
      curve: illuminated ? upperCurve : lowerCurve,
      strength: clamp(Math.abs(facingLight) / 0.6, 0, 1),
    },
  };
}

function drawForelegRim(ctx: CanvasRenderingContext2D, leg: Foreleg, color: string): void {
  const { silhouette, start, paw, rim } = leg;
  if (rim.strength < 0.02) return;

  const light = ctx.createLinearGradient(start.x, start.y, paw.x, paw.y);
  light.addColorStop(0.29, `${color}00`);
  light.addColorStop(0.66, `${color}7a`);
  light.addColorStop(0.84, `${color}54`);
  light.addColorStop(1, `${color}00`);

  ctx.save();
  // 宽窄两层沿同一条曲线绘制，高光在轮廓内向毛色过渡。
  ctx.clip(silhouette);
  ctx.beginPath();
  ctx.moveTo(...rim.from);
  ctx.bezierCurveTo(...rim.curve);
  ctx.strokeStyle = light;
  ctx.globalAlpha *= rim.strength * 0.36;
  ctx.lineWidth = 8;
  ctx.stroke();
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
}

function drawEye(ctx: CanvasRenderingContext2D, project: Project, pose: Pose, pal: Palette, side: Side): void {
  const profile = pal.longhair ? undefined : shorthairFace(pal);
  const center = project(side * (profile?.eyeSpacing ?? 25.5), -1 + side * 0.5, 25);
  const farSide = Math.max(0, -side * pose.headYaw);
  // 短毛猫转头时远侧眼角缩短，Domi 的两只圆眼保持原本的尺寸。
  const rx = profile ? profile.eyeWidth - 6.8 * farSide : 15.4;
  const ry = profile ? profile.eyeHeight - 2.5 * farSide : 13.8;
  const closed = clamp(pose.closed, 0, 1);

  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.rotate((profile ? -side * profile.eyeTilt : DOMI_HEAD_TILT - side * 0.11) + pose.headYaw * 0.1);
  if (closed >= CLOSED_LID_THRESHOLD) {
    ctx.beginPath();
    ctx.moveTo(-rx * 0.79, 0);
    ctx.quadraticCurveTo(0, ry * 0.55, rx * 0.79, -1);
    ctx.strokeStyle = pal.point ? pal.pupil : pal.lid;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.translate(0, closed * 2.5);
  ctx.scale(1, 1 - closed);
  ctx.beginPath();
  if (!profile) {
    ctx.moveTo(-rx, 0);
    ctx.bezierCurveTo(-rx * 0.96, -ry * 0.7, -rx * 0.48, -ry * 0.94, 0, -ry * 0.94);
    ctx.bezierCurveTo(rx * 0.65, -ry * 0.94, rx * 0.97, -ry * 0.52, rx, -0.8);
    ctx.bezierCurveTo(rx * 0.91, ry * 1.13, -rx * 0.81, ry * 1.29, -rx, 0);
  } else {
    const outward = side * rx;
    ctx.moveTo(-outward, ry * 0.19);
    ctx.bezierCurveTo(-outward * 0.70, -ry * 1.06, outward * 0.54, -ry * 1.30, outward, -ry * 0.17);
    ctx.bezierCurveTo(outward * 0.81, ry * 1.05, -outward * 0.52, ry * 1.16, -outward, ry * 0.19);
  }
  ctx.closePath();
  const iris = ctx.createLinearGradient(0, -ry, 0, ry);
  iris.addColorStop(0, pal.irisShade);
  iris.addColorStop(0.53, pal.iris);
  iris.addColorStop(1, pal.irisLight);
  ctx.fillStyle = iris;
  ctx.fill();
  ctx.strokeStyle = pal.lid;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.clip();

  const px = clamp(pose.gaze.x * 0.95 + 0.8, -rx * 0.48, rx * 0.48);
  const py = clamp(pose.gaze.y * 0.78 - 1.1, -ry * 0.36, ry * 0.36);
  if (!profile) {
    const pupil = ctx.createLinearGradient(px, py - ry, px, py + ry);
    pupil.addColorStop(0.35, pal.pupil);
    pupil.addColorStop(1, pal.lid);
    fillEllipse(ctx, px, py + 0.6, rx * 0.64, ry * 0.82, pupil);
    fillEllipse(ctx, px - 3.2, py - 4.6, 2.45, 2.1, "#fffaf1");
    fillEllipse(ctx, px + 3.5, py + 3.4, 0.95, 0.8, "#e2ddd195");
  } else {
    const pupil = ctx.createLinearGradient(0, -ry, 0, ry);
    pupil.addColorStop(0.4, pal.pupil);
    pupil.addColorStop(1, pal.lid);
    fillEllipse(ctx, px, py + 0.7, rx * profile.pupilWidth, ry * 0.85, pupil);
    const shade = ctx.createLinearGradient(0, -ry, 0, ry * 0.18);
    shade.addColorStop(0, `${pal.lid}87`);
    shade.addColorStop(1, `${pal.lid}00`);
    ctx.fillStyle = shade;
    ctx.fillRect(-rx, -ry, rx * 2, ry * 1.18);
    fillEllipse(ctx, px - 2.6, py - 3.1, 2.25, 1.95, "#fff8ec");
    fillEllipse(ctx, px + 3.2, py + 3.3, 0.95, 0.78, `${pal.irisLight}cb`);
  }
  ctx.restore();
}

function blendFur(
  ctx: CanvasRenderingContext2D, center: Pt, rx: number, ry: number, color: string, alpha: number,
): void {
  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.scale(rx, ry);
  ctx.globalAlpha *= alpha;
  const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  shade.addColorStop(0, color);
  shade.addColorStop(0.52, `${color}a0`);
  shade.addColorStop(1, `${color}00`);
  fillEllipse(ctx, 0, 0, 1, 1, shade);
  ctx.restore();
}

function drawLonghairMarkings(ctx: CanvasRenderingContext2D, project: Project, pal: Palette): void {
  // 额心和鼻梁是同一片烟灰色，两侧的银毛从眼梢向外分开。
  blendFur(ctx, project(-1, -27, 14), 29, 37, pal.furDark, 0.70);
  blendFur(ctx, project(0, 5, 24), 17, 31, pal.furDark, 0.91);
  blendFur(ctx, project(0, 38, 14), 46, 23, pal.muzzle, 0.95);
  const crown = project(0, -49, 14);
  const bridge = project(0, 15, 24);
  const tipping = ctx.createLinearGradient(crown.x, crown.y, bridge.x, bridge.y);
  tipping.addColorStop(0, `${pal.furDark}00`);
  tipping.addColorStop(0.29, `${pal.furDark}5a`);
  tipping.addColorStop(0.72, `${pal.furDark}24`);
  tipping.addColorStop(1, `${pal.furDark}00`);

  for (const side of [-1, 1] as const) {
    const flank: Project = (x, y, z) => project(side * x, y, z);
    blendFur(ctx, flank(61, 16, 7), 46, 33, pal.belly, 0.90);
    blendFur(ctx, flank(27, -22, 17), 19, 22, pal.rimLight, 0.65);
    blendFur(ctx, flank(25, 2, 20), 24, 19, pal.furDark, 0.48);

    ctx.fillStyle = tipping;
    ctx.fill(projectedPath(flank, [4, -50], [
      [11, -44, 12, -32, 6, -22], [8, -34, 4, -40, 4, -50],
    ], 14));
    ctx.fill(projectedPath(flank, [25, -46], [
      [24, -36, 12, -22, 8, -14], [10, -27, 21, -38, 25, -46],
    ], 15));

    // 一簇毛里有长短两支，顺着脸颊往外扫。
    const root = flank(28, 16, 15);
    const edge = flank(81, 17, 5);
    const silver = ctx.createLinearGradient(root.x, root.y, edge.x, edge.y);
    silver.addColorStop(0, `${pal.rimLight}00`);
    silver.addColorStop(0.52, `${pal.rimLight}66`);
    silver.addColorStop(1, `${pal.rimLight}20`);
    ctx.fillStyle = silver;
    ctx.fill(projectedPath(flank, [28, 7], [
      [44, 8, 55, 0, 67, -7], [60, 1, 55, 5, 49, 8],
      [57, 7, 65, 4, 73, 0], [63, 10, 43, 16, 28, 15],
    ], 10));
    ctx.fill(projectedPath(flank, [27, 24], [
      [46, 22, 60, 20, 76, 14], [70, 20, 62, 23, 56, 25],
      [61, 25, 70, 24, 77, 22], [66, 31, 45, 31, 27, 30],
    ], 11));
    ctx.fill(projectedPath(flank, [22, 36], [
      [36, 36, 47, 36, 59, 34], [50, 40, 34, 42, 22, 39],
    ], 10));
  }

}

function drawFace(ctx: CanvasRenderingContext2D, project: Project, pose: Pose, pal: Palette): void {
  ctx.save();
  if (pal.longhair) {
    for (const side of [-1, 1] as const) {
      blendFur(ctx, project(side * 12, 24, 24), 23, 15, pal.muzzle, 0.95);
    }
  } else {
    // 胡须垫各自从鼻翼鼓起，亮色沿着下颌向外消散。
    blendFur(ctx, project(0, 33, 20), 35, 19, pal.muzzle, pal.point ? 0.43 : 0.76);
    for (const side of [-1, 1] as const) {
      blendFur(ctx, project(side * 13, 23, 24), 21, 14, pal.muzzle, pal.stripe ? 0.98 : 0.75);
    }
  }

  drawEye(ctx, project, pose, pal, -1);
  drawEye(ctx, project, pose, pal, 1);

  ctx.strokeStyle = pal.whisker;
  ctx.lineWidth = pal.longhair ? 0.95 : 1.1;
  ctx.globalAlpha *= 0.68;
  for (const side of [-1, 1] as const) {
    if (pal.longhair) {
      // 胡须从口鼻两侧向外舒展，上挑的一根最长。
      for (const [i, [endX, endY]] of [[93, 8], [89, 25], [78, 43]].entries()) {
        const root = project(side * (19 + i), 22 + i * 3.1, 26);
        const arc = project(side * (56 - i * 4), 3 + i * 10, 17);
        const tip = project(side * endX, endY + side * 1.4, 7);
        ctx.beginPath();
        ctx.moveTo(root.x, root.y);
        ctx.quadraticCurveTo(arc.x, arc.y, tip.x, tip.y);
        ctx.stroke();
      }
      for (const [x, y] of [[15, 21], [20, 24], [14, 26]]) {
        const spot = project(side * x, y, 26);
        fillEllipse(ctx, spot.x, spot.y, 0.85, 0.72, `${pal.furDark}aa`);
      }
      continue;
    }
    for (let i = 0; i < 3; i += 1) {
      const from = project(side * (18 + i * 2), 21 + i * 3.4, 25);
      const middle = project(side * (43 + i), 11 + i * 8.5, 18);
      const to = project(side * (73 - i * 3), 11 + i * 12 + side * 1.25, 9);
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.quadraticCurveTo(middle.x, middle.y, to.x, to.y);
      ctx.stroke();
    }
    for (const [x, y] of [[15, 21], [20, 23], [15, 26]]) {
      const dot = project(side * x, y, 25);
      fillEllipse(ctx, dot.x, dot.y, 0.92, 0.79, pal.lid);
    }
  }
  ctx.restore();

  // 宽鼻头的猫按真实比例放大鼻子，并画出鼻线和鼻孔。
  const realistic = pal.realisticMuzzle === true;
  const nose = realistic
    ? projectedPath(project, [-9.0, 18.6], [
      [-8.4, 13.0, 8.4, 13.0, 9.0, 18.6],
      [9.6, 22.4, 2.6, 26.2, 0, 27.4],
      [-2.6, 26.2, -9.6, 22.4, -9.0, 18.6],
    ], 30)
    : projectedPath(project, [-6.4, 16.5], [
      [-5.8, 13.5, 5.1, 13.1, 6.4, 16.4],
      [6.8, 18.7, 2, 22, 0, 22.1],
      [-2, 22, -6.8, 18.8, -6.4, 16.5],
    ], 30);
  const noseBridge = project(realistic ? -2.6 : -2, realistic ? 15.4 : 15.5, 30);
  const noseTip = project(0, realistic ? 27.4 : 22, 30);
  const nosePaint = ctx.createLinearGradient(noseBridge.x, noseBridge.y, noseTip.x, noseTip.y);
  nosePaint.addColorStop(0, pal.nose);
  nosePaint.addColorStop(0.65, pal.nose);
  nosePaint.addColorStop(1, realistic ? pal.noseShade ?? pal.nose : pal.lid);
  ctx.fillStyle = nosePaint;
  ctx.fill(nose);

  if (realistic) {
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = pal.noseShade ?? pal.lid;
    ctx.lineWidth = 1;
    ctx.stroke(nose);
    // 鼻孔从鼻翼边缘向下向内切进来，把鼻头下半部分成两翼和中间一条细茎。
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = `${pal.lid}cc`;
    for (const side of [-1, 1] as const) {
      const outer = project(side * 7.4, 21.0, 30);
      const bend = project(side * 6.2, 22.6, 30);
      const inner = project(side * 4.2, 23.6, 30);
      ctx.beginPath();
      ctx.moveTo(outer.x, outer.y);
      ctx.quadraticCurveTo(bend.x, bend.y, inner.x, inner.y);
      ctx.stroke();
    }
    ctx.restore();

    // 人中很短。嘴是 ω 形：每一侧从人中斜下、在底部圆润地转弯、再扬起到嘴角；
    // 照片里嘴角那一笔被白毛盖住，所以看上去只是个倒 V。
    const apex = project(0, 30.2, 28);
    ctx.beginPath();
    ctx.moveTo(noseTip.x, noseTip.y);
    ctx.lineTo(apex.x, apex.y);
    ctx.strokeStyle = `${pal.lid}c0`;
    ctx.lineWidth = 1.15;
    ctx.stroke();

    // 两道唇线之间的暗缝只填到六成高，往下留白。
    const gapRight = project(2.1, 34.8, 28);
    const gapLeft = project(-2.1, 34.8, 28);
    const gapRightBend = project(0.8, 32.4, 28);
    const gapLeftBend = project(-0.8, 32.4, 28);
    const gapBottom = project(0, 35.2, 28);
    const gapShade = ctx.createLinearGradient(0, apex.y, 0, gapBottom.y);
    gapShade.addColorStop(0, `${pal.lid}d8`);
    gapShade.addColorStop(1, `${pal.lid}60`);
    ctx.beginPath();
    ctx.moveTo(apex.x, apex.y);
    ctx.quadraticCurveTo(gapRightBend.x, gapRightBend.y, gapRight.x, gapRight.y);
    ctx.quadraticCurveTo(gapBottom.x, gapBottom.y, gapLeft.x, gapLeft.y);
    ctx.quadraticCurveTo(gapLeftBend.x, gapLeftBend.y, apex.x, apex.y);
    ctx.closePath();
    ctx.fillStyle = gapShade;
    ctx.fill();

    // 唇线：中间最深，往两侧嘴角渐渐隐入白毛。
    const cornerRight = project(13.4, 33.2, 26);
    const cornerLeft = project(-13.4, 33.2, 26);
    const dropRight = project(1.2, 37.0, 28);
    const dropLeft = project(-1.2, 37.0, 28);
    const sweepRight = project(10.0, 42.5, 27);
    const sweepLeft = project(-10.0, 42.5, 27);
    const lipShade = ctx.createLinearGradient(cornerLeft.x, 0, cornerRight.x, 0);
    lipShade.addColorStop(0, `${pal.lid}1c`);
    lipShade.addColorStop(0.22, `${pal.lid}50`);
    lipShade.addColorStop(0.5, `${pal.lid}d8`);
    lipShade.addColorStop(0.78, `${pal.lid}50`);
    lipShade.addColorStop(1, `${pal.lid}1c`);
    ctx.beginPath();
    ctx.moveTo(apex.x, apex.y);
    ctx.bezierCurveTo(dropRight.x, dropRight.y, sweepRight.x, sweepRight.y, cornerRight.x, cornerRight.y);
    ctx.moveTo(apex.x, apex.y);
    ctx.bezierCurveTo(dropLeft.x, dropLeft.y, sweepLeft.x, sweepLeft.y, cornerLeft.x, cornerLeft.y);
    ctx.strokeStyle = lipShade;
    ctx.lineWidth = 1.1;
    ctx.stroke();
    return;
  }

  ctx.beginPath();
  const philtrum = project(0, pal.longhair ? 26.5 : 27, 28);
  ctx.moveTo(noseTip.x, noseTip.y);
  ctx.lineTo(philtrum.x, philtrum.y);
  for (const side of [-1, 1] as const) {
    const corner = project(side * (pal.longhair ? 6.8 : 8.5), pal.longhair ? 28 : 26.8, 27);
    const lip = project(side * 4.1, pal.longhair ? 30 : 32, 28);
    ctx.moveTo(philtrum.x, philtrum.y);
    ctx.quadraticCurveTo(lip.x, lip.y, corner.x, corner.y);
  }
  ctx.strokeStyle = pal.longhair ? `${pal.lid}bf` : pal.lid;
  ctx.lineWidth = pal.longhair ? 1.15 : 1.45;
  ctx.stroke();
}

function drawCatHead(ctx: CanvasRenderingContext2D, pose: Pose, pal: Palette, headX: number, headY: number): void {
  const frame = headFrame(pose.headYaw, pose.headPitch, pal.longhair ? DOMI_HEAD_TILT : 0);
  const project: Project = (px, py, z) => {
    const p = frame.project(px, py, z);
    return { x: headX + p.x, y: headY + p.y };
  };
  drawEar(ctx, project, pose, pal, -1);
  drawEar(ctx, project, pose, pal, 1);

  const head = projectedPath(project, [-4, -48], pal.longhair ? LONGHAIR_HEAD : shorthairFace(pal).contour);
  const top = project(-31, -29, 4);
  const middle = project(1, 7, 5);
  let fur: CanvasGradient;
  if (pal.longhair) {
    const chin = project(11, 54, 6);
    fur = ctx.createLinearGradient(top.x, top.y, chin.x, chin.y);
    fur.addColorStop(0, pal.furLight);
    fur.addColorStop(0.40, pal.fur);
    fur.addColorStop(0.85, pal.furLight);
    fur.addColorStop(1, pal.belly);
  } else {
    fur = ctx.createRadialGradient(top.x, top.y, 5, middle.x, middle.y, 86);
    fur.addColorStop(0, pal.furLight);
    fur.addColorStop(0.63, pal.fur);
    fur.addColorStop(1, pal.furDark);
  }
  ctx.fillStyle = fur;
  ctx.fill(head);

  ctx.save();
  ctx.clip(head);
  if (pal.longhair) {
    drawLonghairMarkings(ctx, project, pal);
  } else {
    if (pal.point) {
      drawPointMask(ctx, project, pal);
    } else if (pal.stripe) {
      drawGingerMarkings(ctx, project, pal, pal.whiteBib === true);
      if (pal.whiteBib) drawWhiteBib(ctx, project, pal);
    } else {
      // 蓝灰短毛的前额拱起，两颊留暗，铜色眼睛在浓毛里仍有层次。
      blendFur(ctx, project(-17, -30, 8), 44, 23, pal.furLight, 0.46);
      blendFur(ctx, project(0, 11, 19), 12, 23, pal.furLight, 0.42);
      for (const side of [-1, 1] as const) {
        blendFur(ctx, project(side * 30, 2, 17), 26, 18, pal.furDark, 0.50);
        blendFur(ctx, project(side * 52, 26, 11), 23, 14, pal.furLight, 0.31);
      }
    }
  }
  drawFaceTexture(ctx, project, pal.longhair === true, pal.cleanCoat === true);
  ctx.restore();

  drawFace(ctx, project, pose, pal);
}

function longhairRuffPath(x: number, y: number): Path2D {
  const ruff = new Path2D();
  ruff.moveTo(x - 36, y - 27);
  ruff.bezierCurveTo(x - 12, y - 35, x + 20, y - 34, x + 38, y - 25);
  ruff.bezierCurveTo(x + 53, y - 17, x + 57, y - 1, x + 74, y + 10);
  ruff.quadraticCurveTo(x + 68, y + 12, x + 61, y + 9);
  ruff.bezierCurveTo(x + 65, y + 19, x + 67, y + 23, x + 73, y + 29);
  ruff.quadraticCurveTo(x + 62, y + 28, x + 57, y + 23);
  ruff.bezierCurveTo(x + 59, y + 38, x + 54, y + 44, x + 55, y + 52);
  ruff.quadraticCurveTo(x + 48, y + 49, x + 45, y + 41);
  ruff.bezierCurveTo(x + 43, y + 59, x + 32, y + 65, x + 27, y + 68);
  ruff.quadraticCurveTo(x + 29, y + 61, x + 29, y + 56);
  ruff.bezierCurveTo(x + 19, y + 75, x + 7, y + 78, x - 2, y + 80);
  ruff.quadraticCurveTo(x, y + 76, x + 1, y + 71);
  ruff.bezierCurveTo(x - 14, y + 78, x - 31, y + 66, x - 36, y + 50);
  ruff.quadraticCurveTo(x - 37, y + 57, x - 35, y + 61);
  ruff.bezierCurveTo(x - 47, y + 56, x - 53, y + 44, x - 53, y + 33);
  ruff.quadraticCurveTo(x - 58, y + 39, x - 66, y + 41);
  ruff.quadraticCurveTo(x - 61, y + 32, x - 62, y + 18);
  ruff.quadraticCurveTo(x - 68, y + 22, x - 75, y + 21);
  ruff.bezierCurveTo(x - 60, y + 5, x - 64, y - 15, x - 36, y - 27);
  ruff.closePath();
  return ruff;
}

function drawLonghairChest(
  ctx: CanvasRenderingContext2D, ruff: Path2D, x: number, y: number, pal: Palette,
): void {
  ctx.save();
  ctx.clip(ruff);
  ctx.translate(x, y);
  const bib = ctx.createRadialGradient(-13, 16, 9, -5, 7, 86);
  bib.addColorStop(0, pal.belly);
  bib.addColorStop(0.5, pal.muzzle);
  bib.addColorStop(0.83, pal.furLight);
  bib.addColorStop(1, pal.fur);
  ctx.fillStyle = bib;
  ctx.fillRect(-76, -36, 152, 119);

  const folds = ctx.createLinearGradient(0, 1, 0, 72);
  folds.addColorStop(0, `${pal.fur}00`);
  folds.addColorStop(0.6, `${pal.fur}42`);
  folds.addColorStop(1, `${pal.fur}12`);
  ctx.fillStyle = folds;
  ctx.beginPath();
  ctx.moveTo(-48, 2);
  ctx.bezierCurveTo(-56, 22, -47, 36, -47, 46);
  ctx.quadraticCurveTo(-46, 35, -48, 28);
  ctx.quadraticCurveTo(-44, 39, -34, 45);
  ctx.quadraticCurveTo(-50, 25, -48, 2);
  ctx.moveTo(-23, 19);
  ctx.bezierCurveTo(-25, 42, -15, 58, -6, 64);
  ctx.bezierCurveTo(-12, 50, -21, 36, -23, 19);
  ctx.moveTo(32, 6);
  ctx.bezierCurveTo(40, 27, 28, 52, 17, 59);
  ctx.bezierCurveTo(24, 46, 29, 37, 28, 26);
  ctx.quadraticCurveTo(27, 35, 19, 40);
  ctx.quadraticCurveTo(32, 21, 32, 6);
  ctx.moveTo(48, 6);
  ctx.quadraticCurveTo(50, 20, 60, 29);
  ctx.quadraticCurveTo(49, 26, 48, 6);
  ctx.fill();
  drawCoatTexture(ctx, "ruff");
  ctx.restore();
}

function drawLonghairLeg(ctx: CanvasRenderingContext2D, leg: Foreleg, pal: Palette): void {
  const { start, paw, angle, silhouette } = leg;
  const smoke = ctx.createLinearGradient(start.x, start.y, paw.x, paw.y);
  smoke.addColorStop(0, `${pal.fur}00`);
  smoke.addColorStop(0.34, `${pal.furDark}44`);
  smoke.addColorStop(0.78, pal.furDark);
  smoke.addColorStop(1, pal.furDark);
  ctx.fillStyle = smoke;
  ctx.fill(silhouette);
  drawForelegRim(ctx, leg, pal.rimLight);

  ctx.save();
  ctx.clip(silhouette);
  ctx.translate(paw.x, paw.y);
  ctx.rotate(angle - Math.PI / 2);
  ctx.save();
  ctx.translate(0, -42);
  ctx.globalAlpha *= 0.70;
  drawCoatTexture(ctx, "ruff");
  ctx.restore();
  const sheen = ctx.createLinearGradient(-8, -39, 4, 9);
  sheen.addColorStop(0, `${pal.furLight}00`);
  sheen.addColorStop(0.64, `${pal.furLight}3d`);
  sheen.addColorStop(1, `${pal.furLight}0c`);
  ctx.fillStyle = sheen;
  ctx.beginPath();
  ctx.moveTo(-13, -40);
  ctx.bezierCurveTo(-13, -25, -5, -16, -8, 2);
  ctx.quadraticCurveTo(-4, -3, -4, -10);
  ctx.quadraticCurveTo(-2, -3, -1, 4);
  ctx.bezierCurveTo(2, -14, -9, -27, -13, -40);
  ctx.fill();
  ctx.strokeStyle = `${pal.lid}7a`;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(-5.8, 8.2);
  ctx.quadraticCurveTo(-4.8, 6, -5.4, 3.8);
  ctx.moveTo(5.2, 8.3);
  ctx.quadraticCurveTo(6.3, 6.2, 5.9, 4.3);
  ctx.stroke();
  ctx.restore();
}

interface CatPaint {
  fur: CanvasGradient;
  legs: [Foreleg, Foreleg];
  palette: Palette;
  coat?: CatCoat;
  /** 躯干和前腿的轮廓：头是另外贴上去的，投在身体上的阴影要裁在这里面，不然会落到桌面背景上。 */
  silhouette: Path2D;
}

function drawShorthairBodyCoat(
  ctx: CanvasRenderingContext2D, body: Path2D, x: number, shoulder: number, pal: Palette,
): void {
  ctx.save();
  ctx.clip(body);
  ctx.translate(x, shoulder);
  // 近处的胯骨接到沉在坐点上的后腿，亮面集中在弯曲的上缘。
  const haunchX = pal.point ? 56 : pal.stocky ? 71 : pal.stripe ? 66 : 71;
  const haunch = ctx.createRadialGradient(haunchX - 4, 62, 3, haunchX, 74, 41);
  haunch.addColorStop(0, `${pal.furLight}70`);
  haunch.addColorStop(0.58, `${pal.furLight}21`);
  haunch.addColorStop(1, `${pal.furLight}00`);
  ctx.fillStyle = haunch;
  ctx.fillRect(15, 29, 84, 95);

  if (pal.stripe) {
    const pigment = ctx.createLinearGradient(15, 94, 73, 38);
    pigment.addColorStop(0, `${pal.stripe}66`);
    pigment.addColorStop(1, pal.stripe);
    ctx.fillStyle = pigment;
    ctx.beginPath();
    ctx.moveTo(59, 13);
    ctx.bezierCurveTo(45, 23, 36, 36, 32, 49);
    ctx.bezierCurveTo(44, 36, 46, 28, 63, 23);
    ctx.moveTo(70, 33);
    ctx.bezierCurveTo(52, 37, 48, 51, 40, 60);
    ctx.bezierCurveTo(53, 56, 56, 43, 77, 42);
    ctx.moveTo(83, 50);
    ctx.bezierCurveTo(69, 50, 64, 56, 58, 65);
    ctx.quadraticCurveTo(55, 71, 48, 76);
    ctx.bezierCurveTo(60, 73, 64, 61, 71, 59);
    ctx.quadraticCurveTo(76, 57, 85, 59);
    ctx.moveTo(85, 69);
    ctx.bezierCurveTo(71, 67, 66, 79, 55, 84);
    ctx.bezierCurveTo(67, 84, 72, 75, 84, 77);
    ctx.moveTo(-62, 27);
    ctx.quadraticCurveTo(-44, 31, -37, 47);
    ctx.quadraticCurveTo(-47, 37, -64, 36);
    ctx.moveTo(-65, 47);
    ctx.quadraticCurveTo(-48, 45, -40, 60);
    ctx.quadraticCurveTo(-52, 54, -66, 54);
    ctx.fill();

    if (pal.whiteBib) {
      // 白色从胸口往两侧铺开：左边整片白，右边渐渐过渡到灰色的背部，
      // 这样右前腿的外缘接的是渐变而不是一堵灰墙。
      const white = ctx.createLinearGradient(85, 20, -25, 55);
      white.addColorStop(0, `${pal.muzzle}00`);
      white.addColorStop(0.3, `${pal.muzzle}66`);
      white.addColorStop(0.58, `${pal.muzzle}d8`);
      white.addColorStop(1, pal.muzzle);
      ctx.fillStyle = white;
      // 从身体上沿开始铺，胸口顶上不留一条灰边（裁剪会限制在身体轮廓内）。
      ctx.fillRect(-90, -24, 190, 152);
    }

    if (pal.whiteBib) {
      // 白毛猫的胸口是一整片白，只在正中画一颗灰色的小心。
      const heart = ctx.createLinearGradient(0, 16, 0, 36);
      heart.addColorStop(0, pal.furLight);
      heart.addColorStop(1, pal.fur);
      ctx.fillStyle = heart;
      ctx.beginPath();
      ctx.moveTo(4, 36);
      ctx.bezierCurveTo(-9, 27, -9, 16, -3, 16);
      ctx.bezierCurveTo(0, 16, 3, 18, 4, 21);
      ctx.bezierCurveTo(5, 18, 8, 16, 11, 16);
      ctx.bezierCurveTo(17, 16, 17, 27, 4, 36);
      ctx.closePath();
      ctx.fill();
    } else {
      const bib = ctx.createLinearGradient(-20, 0, 15, 68);
      bib.addColorStop(0, pal.muzzle);
      bib.addColorStop(0.6, pal.belly);
      bib.addColorStop(1, pal.furLight);
      ctx.fillStyle = bib;
      ctx.beginPath();
      ctx.moveTo(-39, -8);
      ctx.bezierCurveTo(-43, 10, -36, 21, -34, 37);
      ctx.quadraticCurveTo(-30, 34, -29, 31);
      ctx.bezierCurveTo(-28, 49, -17, 56, -7, 62);
      ctx.quadraticCurveTo(-9, 58, -8, 54);
      ctx.quadraticCurveTo(-2, 62, 4, 65);
      ctx.bezierCurveTo(5, 50, 25, 47, 29, 25);
      ctx.quadraticCurveTo(30, 28, 31, 32);
      ctx.bezierCurveTo(38, 13, 31, -1, 26, -8);
      ctx.closePath();
      ctx.fill();
    }
  } else if (pal.point) {
    blendFur(ctx, { x: -8, y: 34 }, 39, 63, pal.belly, 0.68);
  } else {
    // 胸口一小撮银灰色颈毛，几处参差的毛尖留在深色胸前。
    const locket = ctx.createLinearGradient(-13, 4, 6, 40);
    locket.addColorStop(0, pal.furLight);
    locket.addColorStop(0.5, pal.belly);
    locket.addColorStop(1, pal.furLight);
    ctx.fillStyle = locket;
    ctx.beginPath();
    ctx.moveTo(-25, 4);
    ctx.bezierCurveTo(-19, 8, -12, 12, -6, 11);
    ctx.quadraticCurveTo(-3, 12, 1, 9);
    ctx.quadraticCurveTo(0, 13, 1, 15);
    ctx.quadraticCurveTo(8, 14, 13, 9);
    ctx.bezierCurveTo(10, 23, 0, 26, -3, 36);
    ctx.quadraticCurveTo(-5, 34, -5, 30);
    ctx.quadraticCurveTo(-9, 34, -9, 37);
    ctx.bezierCurveTo(-12, 27, -19, 27, -22, 18);
    ctx.quadraticCurveTo(-19, 19, -17, 18);
    ctx.quadraticCurveTo(-22, 14, -25, 4);
    ctx.fill();
  }

  ctx.translate(0, 48);
  drawCoatTexture(ctx, pal.cleanCoat ? "short-body-clean" : "short-body");
  ctx.restore();
}

function drawShorthairLeg(ctx: CanvasRenderingContext2D, leg: Foreleg, pal: Palette): void {
  const { start, paw, angle, silhouette } = leg;
  const forearm = ctx.createLinearGradient(start.x, start.y, paw.x, paw.y);
  forearm.addColorStop(0.05, `${pal.fur}00`);
  forearm.addColorStop(0.43, pal.fur);
  if (pal.point) forearm.addColorStop(0.62, pal.furDark);
  forearm.addColorStop(0.82, pal.point?.light ?? pal.fur);
  forearm.addColorStop(1, pal.point?.dark ?? pal.furDark);
  ctx.fillStyle = forearm;
  ctx.fill(silhouette);
  drawForelegRim(ctx, leg, pal.rimLight);

  ctx.save();
  ctx.clip(silhouette);
  ctx.translate(paw.x, paw.y);
  ctx.rotate(angle - Math.PI / 2);
  if (pal.stripe) {
    ctx.save();
    ctx.scale(leg.side, 1);
    const upperBand = (): void => {
      ctx.moveTo(35, -57);
      ctx.bezierCurveTo(19, -55, 10, -60, -8, -53);
      ctx.bezierCurveTo(7, -54, 17, -48, 35, -50);
    };
    const lowerBand = (): void => {
      ctx.moveTo(33, -40);
      ctx.bezierCurveTo(17, -44, 6, -45, -11, -35);
      ctx.bezierCurveTo(7, -39, 17, -33, 33, -34);
    };
    const topBand = (): void => {
      ctx.moveTo(34, -74);
      ctx.bezierCurveTo(18, -72, 9, -77, -9, -70);
      ctx.bezierCurveTo(6, -71, 16, -65, 34, -67);
    };
    if (!pal.whiteLegs) {
      ctx.fillStyle = `${pal.stripe}e0`;
      ctx.beginPath();
      upperBand();
      lowerBand();
      ctx.fill();
    }
    // 袜子是爪子的明暗。白腿的猫要画在白色覆盖层之上，否则会被盖成一块平板白。
    const paintSock = (): void => {
      const sock = ctx.createLinearGradient(-10, -21, 8, 11);
      sock.addColorStop(0, pal.belly);
      sock.addColorStop(0.68, pal.muzzle);
      sock.addColorStop(1, pal.furLight);
      ctx.fillStyle = sock;
      ctx.beginPath();
      ctx.moveTo(-32, -17);
      ctx.bezierCurveTo(-19, -15, -12, -25, -3, -22);
      ctx.quadraticCurveTo(2, -20, 3, -23);
      ctx.bezierCurveTo(12, -25, 16, -31, 31, -28);
      ctx.lineTo(31, 15);
      ctx.lineTo(-32, 15);
      ctx.closePath();
      ctx.fill();
    };
    if (!pal.whiteLegs) paintSock();

    if (pal.whiteLegs) {
      // 肘部以下是白的，肩根保留底毛，和身体侧面的虎斑接上。
      const leg = ctx.createLinearGradient(0, -58, 0, -22);
      leg.addColorStop(0, `${pal.muzzle}00`);
      leg.addColorStop(0.5, `${pal.muzzle}f0`);
      leg.addColorStop(1, pal.muzzle);
      ctx.fillStyle = leg;
      ctx.fillRect(-46, -58, 92, 78);
      paintSock();
      // 虎斑三道：肩根一道最深，往下两道渐渐化进白毛。
      ctx.fillStyle = `${pal.stripe}c8`;
      ctx.beginPath();
      topBand();
      ctx.fill();
      ctx.fillStyle = `${pal.stripe}a8`;
      ctx.beginPath();
      upperBand();
      ctx.fill();
      ctx.fillStyle = `${pal.stripe}70`;
      ctx.beginPath();
      lowerBand();
      ctx.fill();
    }
    ctx.restore();
  } else {
    const pawLight = ctx.createRadialGradient(-3.8, -2, 0, -1, -4, 19);
    const light = pal.point?.light ?? pal.furLight;
    pawLight.addColorStop(0, `${light}55`);
    pawLight.addColorStop(1, `${light}00`);
    ctx.fillStyle = pawLight;
    ctx.fillRect(-24, -24, 48, 40);
  }
  ctx.save();
  ctx.translate(0, -35);
  ctx.globalAlpha *= 0.64;
  drawCoatTexture(ctx, pal.cleanCoat ? "short-body-clean" : "short-body");
  ctx.restore();
  ctx.strokeStyle = pal.stripe ? `${pal.furDark}81` : `${pal.lid}91`;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(-4.6, 8);
  ctx.quadraticCurveTo(-3.8, 6, -4.6, 3.7);
  ctx.moveTo(4, 7.8);
  ctx.quadraticCurveTo(5.2, 5.7, 4.7, 3.8);
  ctx.stroke();
  ctx.restore();
}

/** 接触阴影由宽到窄三圈：[线宽, 透明度]，单位是舞台坐标。 */
const LEG_CONTACT_SHADOW: readonly (readonly [number, number])[] = [[7, 0.08], [4.5, 0.12], [2.4, 0.18]];

/**
 * 前腿跨过胸口时的接触阴影：白腿压在白胸口上会糊成一片，看不出谁在前。
 * 沿腿的轮廓在躯干范围内描几圈由宽到窄的暗边，内侧那半随后会被腿本身盖住。
 * 不用 shadowBlur（每帧高斯模糊太贵），这里只是几次描边。
 */
function strokeLegContactShadow(
  ctx: CanvasRenderingContext2D, legs: readonly Foreleg[], body: Path2D, pal: Palette,
  skipPaw = false,
): void {
  if (!pal.whiteBib) return;
  ctx.save();
  ctx.clip(body);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  for (const [width, alpha] of LEG_CONTACT_SHADOW) {
    ctx.lineWidth = width;
    for (const leg of legs) {
      // 插画材质的爪冠比程序化腿宽：阴影描到爪冠会顺着它勒出一圈灰边，
      // 所以只描腿身，爪冠那一段先裁掉（后面整只爪子都会盖上来）
      if (skipPaw) {
        const dx = leg.paw.x - leg.start.x, dy = leg.paw.y - leg.start.y;
        const len = Math.hypot(dx, dy) || 1;
        const along = { x: dx / len, y: dy / len };
        const across = { x: along.y, y: -along.x };
        const cut = (leg.pawFrom - 1) * len;
        const at = (ahead: number, lateral: number): [number, number] => [
          leg.start.x + along.x * ahead + across.x * lateral,
          leg.start.y + along.y * ahead + across.y * lateral,
        ];
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(...at(cut, 900));
        ctx.lineTo(...at(cut, -900));
        ctx.lineTo(...at(cut - 2000, -900));
        ctx.lineTo(...at(cut - 2000, 900));
        ctx.closePath();
        ctx.clip();
      }
      // 肩根处完全透明：阴影只在手臂离开肩部、压到胸口之后才出现，
      // 否则会在脖子、头和躯干的交界处留下一道弧线，看着像拼上去的。
      const fade = ctx.createLinearGradient(leg.start.x, leg.start.y, leg.paw.x, leg.paw.y);
      fade.addColorStop(0, "rgba(26, 24, 32, 0)");
      fade.addColorStop(0.38, "rgba(26, 24, 32, 0)");
      fade.addColorStop(0.72, `rgba(26, 24, 32, ${alpha})`);
      fade.addColorStop(1, `rgba(26, 24, 32, ${alpha})`);
      ctx.strokeStyle = fade;
      ctx.stroke(leg.silhouette);
      if (skipPaw) ctx.restore();
    }
  }
  ctx.restore();
}

/**
 * 白毛猫的前腿先铺一层底毛：腿根的渐变是半透明的，不铺的话胸口会从腿根透出来。
 * 底毛是一团从腿内侧散开的白：左腿从肩部就开始白（接白胸），右肩往下才白（肩部留给灰背）。
 * 主绘制和 drawForepaws 的重绘都要调用，否则重绘带上移到腿根时会出现一道灰缝。
 */
function fillWhiteLegBase(
  ctx: CanvasRenderingContext2D, legs: readonly Foreleg[], pal: Palette,
): void {
  if (!pal.whiteBib) return;
  for (const leg of legs) {
    const cx = leg.start.x - leg.side * 8;
    const cy = leg.start.y + (leg.side === 1 ? 18 : 8);
    const reach = leg.side === 1 ? 30 : 34;
    const base = ctx.createRadialGradient(cx, cy, 2, cx, cy, reach);
    base.addColorStop(0, pal.muzzle);
    base.addColorStop(0.55, `${pal.muzzle}e6`);
    base.addColorStop(1, `${pal.muzzle}00`);
    ctx.fillStyle = base;
    ctx.fill(leg.silhouette);
  }
}

/** 插画材质前腿的白底：从腿根开始渐入，免得腿根在肩膀上勒出一条硬边。主绘制和 drawForepaws 的重绘共用。 */
function fillCoatedLegBase(
  ctx: CanvasRenderingContext2D, legs: readonly Foreleg[], color: string,
): void {
  for (const leg of legs) {
    const base = ctx.createLinearGradient(leg.start.x, leg.start.y, leg.paw.x, leg.paw.y);
    base.addColorStop(0, `${color}00`);
    base.addColorStop(0.26, color);
    base.addColorStop(1, color);
    ctx.fillStyle = base;
    ctx.fill(leg.silhouette);
  }
}

/** 插画材质的前腿：裁在腿的轮廓里画纹理，再描受光的那条边。主绘制和 drawForepaws 的重绘共用。 */
function paintCoatedLeg(
  ctx: CanvasRenderingContext2D, coat: CatCoat, leg: Foreleg, pal: Palette,
): void {
  ctx.save();
  ctx.clip(leg.silhouette);
  coat.paintLeg(ctx, leg);
  ctx.restore();
  drawForelegRim(ctx, leg, pal.rimLight);
}

/** options.head / options.tail 传 false 时不画程序化的头 / 尾巴；coat 给了就用插画纹理填身体和前腿。 */
export function drawCat(
  ctx: CanvasRenderingContext2D, pose: Pose, pal: Palette,
  options: { head?: boolean; tail?: boolean; coat?: CatCoat; headDrop?: number; chinShadow?: boolean } = {},
): CatPaint {
  const x = CAT.centerX + pose.trunk.x;
  const shoulder = CAT.shoulderY + pose.trunk.y * 0.82 + pose.breath;
  const bottom = CAT.hipY + 21 + pose.trunk.y * 0.28;
  const headX = CAT.headX + pose.headLean.x + pose.turn * 1.35;
  const headY = CAT.headY + pose.headLean.y + pose.breath;

  const longhair = pal.longhair === true;
  const lean = pose.mouseReach * 8;
  const body = longhair ? longhairBody(x, shoulder, bottom, lean) : bodyPath(x, shoulder, bottom, lean, pal);
  const ruff = longhair ? longhairRuffPath(x - 6, shoulder) : undefined;
  const legs: [Foreleg, Foreleg] = [foreleg(pose, -1, pal), foreleg(pose, 1, pal)];
  const drawTail = longhair ? drawLonghairTail : drawShorthairTail;
  if (options.tail !== false) drawTail(ctx, CAT.centerX + 4 + pose.trunk.x * 0.36, bottom - 3, pose, pal);

  // 躯干和前腿共用一层底色，肩部相交的边缘不会露出来。
  const silhouette = new Path2D();
  silhouette.addPath(body);
  if (ruff) silhouette.addPath(ruff);
  for (const leg of legs) silhouette.addPath(leg.silhouette);
  const fur = ctx.createLinearGradient(x - 90, shoulder - 47, x + 76, bottom + 36);
  fur.addColorStop(0, pal.furLight);
  fur.addColorStop(0.45, pal.fur);
  fur.addColorStop(1, pal.furDark);
  ctx.fillStyle = fur;
  ctx.fill(silhouette);

  const chest = ctx.createRadialGradient(x - 25, shoulder + 47, 7, x - 14, shoulder + 51, 72);
  chest.addColorStop(0, `${pal.belly}5c`);
  chest.addColorStop(0.56, `${pal.belly}2d`);
  chest.addColorStop(1, `${pal.belly}00`);
  ctx.fillStyle = chest;
  ctx.fill(body);

  if (ruff) {
    ctx.save();
    ctx.clip(body);
    ctx.translate(x, shoulder + 48);
    ctx.globalAlpha *= 0.60;
    drawCoatTexture(ctx, "ruff");
    ctx.restore();
    for (const leg of legs) {
      ctx.fillStyle = fur;
      ctx.fill(leg.silhouette);
      drawLonghairLeg(ctx, leg, pal);
    }
    drawLonghairChest(ctx, ruff, x - 6, shoulder, pal);
  } else if (options.coat) {
    // 插画材质：轮廓和动作仍是程序化的，只是用插画躯干/前腿的纹理来填。
    const coat = options.coat;
    // 躯干也先铺一层底色：贴图顶边（肩根）是羽化的，不铺的话上面那层灰色底毛会从半透明处透出来，
    // 头一转开就成了一圈灰。底色要和贴图自己的白一致（贴图是暖白，调色板的 muzzle 是纯白，
    // 用纯白会在脖子那截露出一条比胸口亮一截的白带），所以由 coat 给出。
    const underlay = coat.underlay ?? pal.muzzle;
    ctx.fillStyle = underlay;
    ctx.fill(body);
    const bodyPattern = coat.body(ctx);
    if (bodyPattern) {
      ctx.fillStyle = bodyPattern;
      ctx.fill(body);
    }
    coat.decorate?.(ctx);
    // 只描腿身的接触阴影：全描的话会顺着更宽的爪冠勒出一圈灰边
    strokeLegContactShadow(ctx, legs, body, pal, true);
    // 先铺一层底色：贴图的肩根是羽化的，不铺的话肩部和轮廓的抗锯齿边会露出深色底色。
    fillCoatedLegBase(ctx, legs, underlay);
    for (const leg of legs) paintCoatedLeg(ctx, coat, leg, pal);
  } else {
    drawShorthairBodyCoat(ctx, body, x, shoulder, pal);
    strokeLegContactShadow(ctx, legs, body, pal);
    fillWhiteLegBase(ctx, legs, pal);
    for (const leg of legs) drawShorthairLeg(ctx, leg, pal);
  }

  // 让下巴阴影跨过肩和前腿，避免在躯干路径的边缘被切断。
  // 插画材质的头是按帧贴的、下巴会随转头偏到一边，这圈以头中心为圆心的阴影会从腮帮子下面露出来，所以可以关掉。
  if (options.chinShadow !== false) {
    const shadowY = headY + (options.headDrop ?? 0);
    const chinShadow = ctx.createRadialGradient(headX + 5, shadowY + 39, 7, headX + 5, shadowY + 42, 65);
    chinShadow.addColorStop(0, `${pal.lid}${pal.longhair ? "3d" : "52"}`);
    chinShadow.addColorStop(0.42, `${pal.lid}${pal.longhair ? "22" : "35"}`);
    chinShadow.addColorStop(0.76, `${pal.lid}14`);
    chinShadow.addColorStop(1, `${pal.lid}00`);
    ctx.fillStyle = chinShadow;
    ctx.fill(silhouette);
  }
  if (options.head !== false) drawCatHead(ctx, pose, pal, headX, headY);

  return { fur, legs, palette: pal, coat: options.coat, silhouette };
}

export function drawForepaws(
  ctx: CanvasRenderingContext2D,
  cat: CatPaint,
  boardTop: number,
  pose: Pose,
): void {
  // 只在键鼠可能遮住爪子的区域重绘前腿，沿用同一条路径和渐变。
  ctx.save();
  // 包含键盘离屏图顶边的抗锯齿像素，并在同一裁剪区域重画掌纹。
  clipToDeskProps(ctx, boardTop - 2, pose.mouse.y);
  ctx.fillStyle = cat.fur;
  for (const leg of cat.legs) ctx.fill(leg.silhouette);
  if (cat.coat) {
    fillCoatedLegBase(ctx, cat.legs, cat.coat.underlay ?? cat.palette.muzzle);
    for (const leg of cat.legs) paintCoatedLeg(ctx, cat.coat, leg, cat.palette);
    ctx.restore();
    return;
  }
  // 重绘带里也要铺同一层底毛，否则鼠标抬高时腿根会多出一道灰缝。
  fillWhiteLegBase(ctx, cat.legs, cat.palette);
  const paintLeg = cat.palette.longhair ? drawLonghairLeg : drawShorthairLeg;
  for (const leg of cat.legs) paintLeg(ctx, leg, cat.palette);
  ctx.restore();
}
