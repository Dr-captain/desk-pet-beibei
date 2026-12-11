import { catAppearance, hambaoAppearance, penguinAppearance, type CharacterAppearance } from "../render/character-appearance";
import type { CatBreedId } from "../render/palette";
import { CAT, DOG, DOMI, PENGUIN, type Pt } from "../scene/layout";
import type { BreedId } from "../settings/types";
import { catHitShapes, domiLimbHitShapes, hambaoHitShapes, penguinHitShapes, type HitEllipse, type LimbHitGeometry } from "./hit";
import { createBeibeiMotion } from "./motion/beibei";
import { createBasicMotion, type CharacterMotionFactory } from "./motion/character-motion";
import { createCatMotion } from "./motion/fur";
import { createHambaoMotion } from "./motion/hambao";
import type { Pose } from "./types";

export interface CharacterRig {
  centerX: number;
  headX: number;
  headY: number;
  sleepMarkOffsetX?: number;
  mountLeft: Pt;
  mountRight: Pt;
  restLeft: Pt;
  restRight: Pt;
  pawReadyLift: number;
}

export interface CharacterDefinition {
  rig: CharacterRig;
  mouseSideLean: number;
  createMotion: CharacterMotionFactory;
  appearance: CharacterAppearance;
  hitShapes(pose: Pose): readonly HitEllipse[];
  limbHit?: LimbHitGeometry | ((pose: Pose) => HitEllipse[]);
}

const CAT_LIMB_HIT: LimbHitGeometry = {
  rootRadius: 25, tipRadius: 16, trunkYFactor: 0.76, segmentLength: 17, bend: 0,
};

function catCharacter(breed: CatBreedId, limbHit: CharacterDefinition["limbHit"] = CAT_LIMB_HIT): CharacterDefinition {
  return {
    rig: CAT,
    mouseSideLean: 0.29,
    createMotion: createCatMotion,
    appearance: catAppearance(breed),
    hitShapes: (pose) => catHitShapes(pose, breed),
    limbHit,
  };
}

const CHARACTERS: Record<BreedId, CharacterDefinition> = {
  charcoal: catCharacter("charcoal"),
  cream: catCharacter("cream", { ...CAT_LIMB_HIT, rootRadius: 20 }),
  ginger: catCharacter("ginger"),
  silver: {
    ...catCharacter("silver", domiLimbHitShapes),
    rig: DOMI,
  },
  // beibei 有自己的抚摸反应（尾巴摇得更快），其余和别的短毛猫一样。
  mine: { ...catCharacter("mine"), createMotion: createBeibeiMotion },
  penguin: {
    rig: PENGUIN,
    mouseSideLean: 0.4,
    createMotion: createBasicMotion,
    appearance: penguinAppearance,
    hitShapes: penguinHitShapes,
    limbHit: { ...CAT_LIMB_HIT, tipRadius: 12 },
  },
  hambao: {
    rig: DOG,
    mouseSideLean: 0.29,
    createMotion: createHambaoMotion,
    appearance: hambaoAppearance,
    hitShapes: hambaoHitShapes,
    limbHit: { rootRadius: 15, tipRadius: 12, trunkYFactor: 0.75, segmentLength: 14, bend: 5 },
  },
};

export function characterForBreed(breed: BreedId): CharacterDefinition {
  return CHARACTERS[breed];
}
