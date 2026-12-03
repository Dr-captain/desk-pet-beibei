import type { Pt } from "../../scene/layout";
import type { BreedId } from "../../settings/types";
import type { Pose } from "../types";

/** 共用状态只读。动物动作可调整附肢和头身姿态，输入反馈和眼睛仍由引擎控制。 */
export type CharacterPose = Readonly<Pick<Pose, "time" | "petting" | "paused" | "privacy" | "sleeping" | "active" | "mouseReach">>
  & Pick<Pose, "breath" | "tail" | "tailTip" | "earLeft" | "earRight" | "trunk" | "headLean" | "headYaw" | "headPitch" | "turn" | "gaze">;

export interface CharacterMotionOptions {
  breed: BreedId;
  dt: number;
  reducedMotion: boolean;
  trackingGazeX: number;
  /** 共用输入规则处理后的动作信号。点击只在收到该事件的一帧内有效。 */
  keyboardActive: boolean;
  hovered: boolean;
  clicked: boolean;
}

export interface CharacterMotionResult {
  /** 过渡期间要求帧循环继续快速绘制。 */
  active?: boolean;
  /** 可选的前肢目标。键鼠输入、暂停和安全输入由引擎优先处理。 */
  restLeft?: Pt;
  restRight?: Pt;
}

export interface CharacterMotion {
  updateBehavior?(pose: Readonly<CharacterPose>, options: Pick<CharacterMotionOptions, "breed" | "reducedMotion">): void;
  update(pose: CharacterPose, options: CharacterMotionOptions): CharacterMotionResult;
  leave?(time: number): void;
}

export type CharacterMotionFactory = (nextMotionId: () => number, time: number) => CharacterMotion;

/** 只用共用的眨眼、呼吸和键鼠姿态，无需额外的物种动作。 */
export const createBasicMotion: CharacterMotionFactory = () => {
  const settled: CharacterMotionResult = {};
  return { update: () => settled };
};
