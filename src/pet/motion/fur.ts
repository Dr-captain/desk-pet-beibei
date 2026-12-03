import { bell } from "../../core/mathx";
import { expApproach } from "../../core/smoothing";
import { logVisual } from "../../render/diagnostics";
import type { BreedId } from "../../settings/types";
import type { CharacterMotionFactory, CharacterMotionOptions, CharacterMotionResult, CharacterPose } from "./character-motion";

const SETTLED: CharacterMotionResult = {};
const MOVING: CharacterMotionResult = { active: true };
const EAR_FLICK_DELAY = 2.7;
const EAR_FLICK_GAPS = [6.2, 8.6, 7.4];
const EAR_FLICK_DURATION = 0.24;

type EarSide = "left" | "right";
type EarFlickResult = "completed" | "reduced-motion" | "paused" | "sleeping" | "character-changed";

export function createFurMotion(nextMotionId: () => number, time: number) {
  let tailPhase = 0;
  let leftEar = 0;
  let rightEar = 0;
  let nextFlickAt = time + EAR_FLICK_DELAY;
  let flickIndex = 0;
  let flick: { id: number; breed: BreedId; side: EarSide; startedAt: number } | undefined;

  function finishFlick(result: EarFlickResult, at: number): void {
    if (!flick) return;
    logVisual("ear-flick-ended", {
      flickId: flick.id,
      breed: flick.breed,
      side: flick.side,
      result,
      elapsedMs: Math.round((at - flick.startedAt) * 1000),
    });
    flick = undefined;
  }

  function updateEars(pose: CharacterPose, { breed, dt, reducedMotion, trackingGazeX }: CharacterMotionOptions): void {
    const petBias = pose.sleeping ? 5 : 3 * pose.petting;
    const lean = pose.sleeping ? 0 : trackingGazeX * 0.65;
    leftEar = reducedMotion ? 0 : expApproach(leftEar, lean - petBias, 12, dt);
    rightEar = reducedMotion ? 0 : expApproach(rightEar, lean + petBias, 12, dt);
    pose.earLeft = leftEar;
    pose.earRight = rightEar;

    if (reducedMotion || pose.paused || pose.sleeping) {
      finishFlick(reducedMotion ? "reduced-motion" : pose.paused ? "paused" : "sleeping", pose.time);
      nextFlickAt = pose.time + EAR_FLICK_DELAY;
      return;
    }
    if (!flick && pose.time >= nextFlickAt) {
      const index = flickIndex++;
      const side = index % 2 === 0 ? "left" : "right";
      flick = { id: nextMotionId(), breed, side, startedAt: pose.time };
      nextFlickAt = pose.time + EAR_FLICK_GAPS[index % EAR_FLICK_GAPS.length];
      logVisual("ear-flick-started", { flickId: flick.id, breed, side, source: "ambient" });
    }
    if (!flick) return;
    const progress = (pose.time - flick.startedAt) / EAR_FLICK_DURATION;
    if (progress >= 1) {
      finishFlick("completed", pose.time);
      return;
    }
    const rotation = -8.6 * bell(progress / 0.60) + 2.1 * bell((progress - 0.56) / 0.44);
    pose[flick.side === "left" ? "earLeft" : "earRight"] += rotation;
  }

  return {
    update(pose: CharacterPose, options: CharacterMotionOptions, wag: number): CharacterMotionResult {
      updateEars(pose, options);
      if (options.reducedMotion) {
        pose.tail = 0;
        pose.tailTip = 0;
        return SETTLED;
      }
      const { dt } = options;
      tailPhase += dt * ((pose.sleeping ? 0.72 : pose.active ? 2.35 : 1.45) + wag * 6);
      const amplitude = (pose.sleeping ? 2 : pose.active ? 7 : 5) + wag * 18;
      pose.tail = expApproach(pose.tail, amplitude * Math.sin(tailPhase), 5, dt);
      pose.tailTip = expApproach(pose.tailTip, pose.tail * 1.85, 3, dt);
      return flick ? MOVING : SETTLED;
    },
    leave(time: number): void {
      finishFlick("character-changed", time);
    },
  };
}

export const createCatMotion: CharacterMotionFactory = (nextMotionId, time) => {
  const fur = createFurMotion(nextMotionId, time);
  return {
    update: (pose, options) => fur.update(pose, options, 0),
    leave: fur.leave,
  };
};
