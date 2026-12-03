import { logVisual } from "../../render/diagnostics";
import type { BreedId } from "../../settings/types";
import type { Pose } from "../types";

export const SLEEP_AFTER_MS = 60_000;

export class SleepBehavior {
  private sleepMotion: { id: number; startedAt: number } | null = null;

  constructor(private readonly nextMotionId: () => number) {}

  update(pose: Pick<Pose, "sleeping" | "paused">, now: number, lastActionAt: number, breed: BreedId): void {
    const idleMs = now - lastActionAt;
    const sleeping = idleMs >= SLEEP_AFTER_MS && !pose.paused;
    if (sleeping === pose.sleeping) return;

    pose.sleeping = sleeping;
    if (sleeping) {
      this.sleepMotion = { id: this.nextMotionId(), startedAt: now };
      logVisual("sleep-started", {
        motionId: this.sleepMotion.id,
        breed,
        idleMs: Math.round(idleMs),
      });
    } else if (this.sleepMotion) {
      logVisual("sleep-ended", {
        motionId: this.sleepMotion.id,
        result: pose.paused ? "paused" : "awakened",
        elapsedMs: Math.round(now - this.sleepMotion.startedAt),
      });
      this.sleepMotion = null;
    }
  }
}
