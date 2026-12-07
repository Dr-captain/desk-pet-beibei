export interface FrameLoopOptions {
  /** 画一帧。now 是 performance.now() 的毫秒时间戳。 */
  render(now: number): void;
  /** 还有没有东西在动 */
  isActive(): boolean;
  /** 现在该不该画（窗口隐藏、失焦时可以直接停） */
  shouldRun(): boolean;
  onError?(error: unknown): void;
}

/** 允许渲染的最小间隔。1ms 的余量用来吸收时间戳抖动，避免 60Hz 下丢帧。 */
const MIN_FRAME_MS = 1000 / 60 - 1;

/** 空闲时的轮询间隔。呼吸这类幅度极小的动作，8fps 也看不出台阶。 */
const IDLE_POLL_MS = 125;

/** rAF 在窗口被遮挡时会被系统压到 1Hz 甚至停掉，用定时器兜底。 */
const WATCHDOG_MS = 65;

/** 渲染连续失败时的退避：250ms 起，每次翻倍，5s 封顶；成功一次即清零。 */
const FAILURE_BACKOFF_MIN_MS = 250;
const FAILURE_BACKOFF_MAX_MS = 5_000;

/** 连续失败时最多每 5s 上报一次，避免每秒 60 条日志刷屏。 */
const ERROR_REPORT_INTERVAL_MS = 5_000;

/**
 * 帧循环。
 *
 * 三件事决定了它省电又跟手：
 * 1. 有最小帧间隔，120Hz 屏上也只按 60fps 出图；
 * 2. 没有动画时彻底停掉 rAF，改成低频轮询，靠输入唤醒；
 * 3. 每次只挂一个 rAF + 一个定时器，谁先到谁执行，另一个立刻取消。
 */
export class FrameLoop {
  private raf = 0;
  private timer = 0;
  private lastRenderAt = 0;
  private running = false;
  private errorCount = 0;
  private failureBackoffMs = 0;
  private lastErrorReportAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly options: FrameLoopOptions) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastRenderAt = 0;
    this.errorCount = 0;
    this.failureBackoffMs = 0;
    this.lastErrorReportAt = Number.NEGATIVE_INFINITY;
    this.schedule();
  }

  stop(): void {
    this.running = false;
    this.clearPending();
  }

  /** 外部状态变了（比如鼠标进来了），叫醒循环。 */
  wake(): void {
    if (!this.running) return;
    if (this.raf || this.timer) return;
    this.schedule();
  }

  private clearPending(): void {
    if (this.raf !== 0) cancelAnimationFrame(this.raf);
    if (this.timer !== 0) window.clearTimeout(this.timer);
    this.raf = 0;
    this.timer = 0;
  }

  private schedule(): void {
    if (!this.running || this.raf !== 0 || this.timer !== 0) return;
    this.raf = requestAnimationFrame(this.tick);
    this.timer = window.setTimeout(() => this.tick(performance.now()), WATCHDOG_MS);
  }

  private tick = (now: number): void => {
    this.clearPending();
    if (!this.running || !this.options.shouldRun()) return;

    // 连续失败时按退避间隔重试，不再每帧都撞一次。
    if (now - this.lastRenderAt >= Math.max(MIN_FRAME_MS, this.failureBackoffMs)) {
      try {
        this.options.render(now);
        this.errorCount = 0;
        this.failureBackoffMs = 0;
      } catch (error) {
        this.errorCount += 1;
        this.failureBackoffMs = this.failureBackoffMs
          ? Math.min(this.failureBackoffMs * 2, FAILURE_BACKOFF_MAX_MS)
          : FAILURE_BACKOFF_MIN_MS;
        if (now - this.lastErrorReportAt >= ERROR_REPORT_INTERVAL_MS) {
          this.lastErrorReportAt = now;
          this.options.onError?.(error);
        }
      }
      this.lastRenderAt = now;
    }

    if (this.options.isActive()) {
      this.schedule();
    } else {
      this.timer = window.setTimeout(() => this.tick(performance.now()), IDLE_POLL_MS);
    }
  };
}
