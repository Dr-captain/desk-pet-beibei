/**
 * 帧率无关的指数趋近。
 *
 * 常见写法 `x += (target - x) * 0.1` 的问题是：同样的代码在 120Hz 下
 * 收敛速度会翻倍。这里用解析解 alpha = 1 - e^(-rate·dt)，
 * 无论 dt 是 8ms 还是 33ms，同样的物理时间内走过的比例完全一致。
 */

/** 单帧应该插值的比例。rate 越大越"跟手"。 */
export const expAlpha = (rate: number, dt: number): number =>
  1 - Math.exp(-rate * dt);

/** 把 current 朝 target 趋近一帧。 */
export const expApproach = (
  current: number,
  target: number,
  rate: number,
  dt: number,
): number => current + (target - current) * expAlpha(rate, dt);

/** 二维版本的趋近，写起来省事。 */
export interface Vec2 {
  x: number;
  y: number;
}

export const expApproachVec = (
  current: Vec2,
  target: Vec2,
  rate: number,
  dt: number,
): void => {
  const a = expAlpha(rate, dt);
  current.x += (target.x - current.x) * a;
  current.y += (target.y - current.y) * a;
};
