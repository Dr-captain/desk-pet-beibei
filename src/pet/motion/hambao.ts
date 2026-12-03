import { logVisual } from "../../render/diagnostics";
import type { BreedId } from "../../settings/types";
import type { CharacterMotionFactory, CharacterMotionResult } from "./character-motion";
import { createFurMotion } from "./fur";

export const createHambaoMotion: CharacterMotionFactory = (nextMotionId, time) => {
  const fur = createFurMotion(nextMotionId, time);
  let greeting: { id: number; breed: BreedId; startedAt: number } | undefined;

  function finishGreeting(at: number, result: string): void {
    if (!greeting) return;
    logVisual("greeting-ended", {
      breed: greeting.breed,
      motionId: greeting.id,
      result,
      elapsedMs: Math.round((at - greeting.startedAt) * 1000),
    });
    greeting = undefined;
  }

  return {
    updateBehavior(pose, { breed, reducedMotion }): void {
      const { petting, privacy, sleeping, paused, time } = pose;
      if (privacy || paused || sleeping) {
        finishGreeting(time, privacy ? "privacy" : paused ? "paused" : "sleeping");
      } else if (petting > 0.08 && !greeting) {
        greeting = { id: nextMotionId(), breed, startedAt: time };
        logVisual("greeting-started", {
          breed, motionId: greeting.id, source: "petting", reducedMotion,
        });
      } else if (petting === 0) {
        finishGreeting(time, "settled");
      }
    },
    update(pose, options): CharacterMotionResult {
      const wag = !pose.sleeping && !pose.privacy && !pose.paused ? pose.petting : 0;
      return fur.update(pose, options, wag);
    },
    leave(time): void {
      fur.leave(time);
      finishGreeting(time, "character-changed");
    },
  };
};
