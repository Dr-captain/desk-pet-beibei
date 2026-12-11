import { logVisual } from "../../render/diagnostics";
import type { CharacterMotionFactory, CharacterMotionResult } from "./character-motion";
import { createFurMotion } from "./fur";

const MOVING: CharacterMotionResult = { active: true };
/** 最后一次被摸之后，头顶的小心还要飘一会儿：这段时间继续画满帧，别让心停在半空。 */
const PET_LINGER = 1.9;

/**
 * beibei：在猫的通用动作上加抚摸反应。
 * 被摸时尾巴摇得更快更欢（和汉堡一样复用 fur 的 wag）；眯眼、蹭头、冒心在头部的绘制里。
 */
export const createBeibeiMotion: CharacterMotionFactory = (nextMotionId, time) => {
  const fur = createFurMotion(nextMotionId, time);
  let lastPetAt = Number.NEGATIVE_INFINITY;
  let petting: { id: number; startedAt: number } | undefined;

  const finishPetting = (at: number, result: string): void => {
    if (!petting) return;
    logVisual("petting-ended", {
      motionId: petting.id,
      source: "petting",
      result,
      elapsedMs: Math.round((at - petting.startedAt) * 1000),
    });
    petting = undefined;
  };

  return {
    updateBehavior(pose, { breed, reducedMotion }): void {
      const { time: now } = pose;
      if (now < lastPetAt) lastPetAt = Number.NEGATIVE_INFINITY;
      if (pose.privacy || pose.paused || pose.sleeping) {
        finishPetting(now, pose.privacy ? "privacy" : pose.paused ? "paused" : "sleeping");
      } else if (pose.petting > 0.08 && !petting) {
        petting = { id: nextMotionId(), startedAt: now };
        logVisual("petting-started", { breed, motionId: petting.id, source: "petting", reducedMotion });
      } else if (pose.petting === 0) {
        finishPetting(now, "settled");
      }
    },
    update(pose, options): CharacterMotionResult {
      if (pose.time < lastPetAt) lastPetAt = Number.NEGATIVE_INFINITY;
      if (pose.petting > 0.02) lastPetAt = pose.time;
      const joy = !pose.sleeping && !pose.privacy && !pose.paused ? pose.petting : 0;
      const result = fur.update(pose, options, joy * 0.55);
      return pose.time - lastPetAt < PET_LINGER ? MOVING : result;
    },
    leave(time): void {
      fur.leave(time);
      finishPetting(time, "character-changed");
    },
  };
};
