import { lerp, smoothstep } from "../../core/mathx";
import { expApproach } from "../../core/smoothing";
import { logVisual } from "../../render/diagnostics";
import type { BreedId } from "../../settings/types";
import type { Pose } from "../types";

const BLINK_CLOSE = 0.09;
const BLINK_HOLD = 0.04;
const BLINK_OPEN = 0.16;
const BLINK_OPEN_AT = BLINK_CLOSE + BLINK_HOLD;
const BLINK_PERIOD = BLINK_OPEN_AT + BLINK_OPEN;
const BLINK_GAPS = [4.1, 5.7, 3.3];

interface BlinkOptions {
  caught: boolean;
  reducedMotion: boolean;
  systemPrivacy: boolean;
  breed: BreedId;
}

type BlinkResult = "completed" | "privacy" | "sleeping" | "paused" | "reduced-motion" | "hover";

export class BlinkMotion {
  private nextBlinkAt = BLINK_GAPS[0];
  private blinkIndex = 1;
  private blink: { id: number; startedAt: number; startClosed: number } | null = null;

  constructor(private readonly nextMotionId: () => number) {}

  get active(): boolean {
    return this.blink !== null;
  }

  update(
    pose: Pick<Pose, "time" | "privacy" | "sleeping" | "paused" | "closed">,
    dt: number,
    { caught, reducedMotion, systemPrivacy, breed }: BlinkOptions,
  ): void {
    const closedAtRest = pose.privacy || pose.sleeping;
    const suppressed = closedAtRest || pose.paused || reducedMotion || caught;
    if (suppressed && this.blink) {
      const reason = pose.privacy ? "privacy"
        : pose.sleeping ? "sleeping"
        : pose.paused ? "paused"
        : reducedMotion ? "reduced-motion"
        : "hover";
      this.finishBlink(pose.time, reason);
    }

    if (systemPrivacy) {
      pose.closed = 1;
      return;
    }

    if (pose.time >= this.nextBlinkAt) {
      this.nextBlinkAt = pose.time + BLINK_GAPS[this.blinkIndex % BLINK_GAPS.length];
      this.blinkIndex += 1;
      if (!suppressed) {
        // 从这次实际绘制开始计时，避免空闲轮询跳过闭眼阶段。
        this.blink = { id: this.nextMotionId(), startedAt: pose.time, startClosed: pose.closed };
        logVisual("blink-started", { motionId: this.blink.id, breed, source: "ambient" });
      }
    }

    const blink = this.blink;
    if (!blink) {
      pose.closed = expApproach(pose.closed, closedAtRest ? 1 : 0, 32, dt);
      return;
    }

    const elapsed = pose.time - blink.startedAt;
    const closing = smoothstep(elapsed / BLINK_CLOSE);
    const opening = smoothstep((elapsed - BLINK_OPEN_AT) / BLINK_OPEN);
    pose.closed = lerp(blink.startClosed, 1, closing) * (1 - opening);
    if (elapsed >= BLINK_PERIOD) this.finishBlink(pose.time, "completed");
  }

  private finishBlink(time: number, result: BlinkResult): void {
    const blink = this.blink;
    if (!blink) return;
    this.blink = null;
    logVisual("blink-ended", {
      motionId: blink.id,
      result,
      elapsedMs: Math.round((time - blink.startedAt) * 1000),
    });
  }
}
