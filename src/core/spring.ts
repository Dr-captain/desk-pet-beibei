/**
 * 阻尼弹簧积分器。
 *
 * 爪子不用插值，用真弹簧：会过冲、会回弹，观感才不像机械臂。
 *
 * 两个关键点：
 *
 * 1. 固定子步长。显式欧拉在长帧下会发散——一次 100ms 的步长乘以刚度
 *    足以让弹簧炸掉。这里把每一帧切成不超过 1/120s 的子步，帧率再低
 *    也只是多跑几次小步，轨迹稳定。
 *
 * 2. 刚度/阻尼成对切换。轻动作要软（ζ≈0.8，约 1.5% 过冲），
 *    按下键的那一刻要脆（ζ≈0.93，几乎不过冲）。同一个求解器换个参数即可。
 */

export interface SpringBody {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface SpringTuning {
  /** 刚度 k。ωn = sqrt(k) */
  stiffness: number;
  /** 阻尼 c。临界阻尼是 2·ωn。 */
  damping: number;
}

export const SPRING_SOFT: SpringTuning = { stiffness: 330, damping: 29 };
export const SPRING_CRISP: SpringTuning = { stiffness: 3600, damping: 112 };

/** 子步长上限：保证积分稳定，同时让 60Hz / 120Hz 屏幕结果一致。 */
const MAX_SUBSTEP = 1 / 120;

export const createSpring = (x: number, y: number): SpringBody => ({
  x,
  y,
  vx: 0,
  vy: 0,
});

export interface SpringOptions extends SpringTuning {
  /** 直接吸附到目标并清零速度（减少动效 / 暂停时使用）。 */
  snap?: boolean;
}

export function integrateSpring(
  body: SpringBody,
  target: { x: number; y: number },
  dt: number,
  options: SpringOptions,
): void {
  const { stiffness, damping, snap = false } = options;

  if (snap || dt <= 0) {
    body.x = target.x;
    body.y = target.y;
    body.vx = 0;
    body.vy = 0;
    return;
  }

  const steps = Math.max(1, Math.ceil(dt / MAX_SUBSTEP));
  const h = Math.min(dt / steps, MAX_SUBSTEP);

  for (let i = 0; i < steps; i += 1) {
    body.vx += ((target.x - body.x) * stiffness - body.vx * damping) * h;
    body.vy += ((target.y - body.y) * stiffness - body.vy * damping) * h;
    body.x += body.vx * h;
    body.y += body.vy * h;
  }
}
