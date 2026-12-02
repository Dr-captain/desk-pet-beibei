/**
 * 通用标量工具。动画里所有"到极限自然减速"的地方都走 softLimit，
 * 而不是 clamp —— 硬夹会在边界产生速度突变，看起来是撞墙。
 */

export const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** 双曲正切软限幅：输入无限大时输出收敛到 ±limit，且导数连续。 */
export const softLimit = (v: number, limit: number): number =>
  limit * Math.tanh(v / limit);

/** Hermite 缓动，用于"从 A 平滑搬到 B"这类一次性位移。 */
export const smoothstep = (t: number): number => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

/** 0→1→0 的钟形，用于抬腕、抽耳这类一次性脉冲。 */
export const bell = (t: number): number => {
  const x = clamp(t, 0, 1);
  const s = Math.sin(Math.PI * x);
  return s * s;
};

export const distance = (ax: number, ay: number, bx: number, by: number): number =>
  Math.hypot(ax - bx, ay - by);
