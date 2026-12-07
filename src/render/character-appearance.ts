import type { Pose } from "../pet/types";
import { drawCat, drawForepaws } from "./cat";
import { hasCoatTextures } from "./coat-texture";
import { drawHambao, drawHambaoPaws } from "./hambao";
import { PALETTES, type CatBreedId } from "./palette";
import { drawPenguin, drawPenguinFlippers, hasDownTexture } from "./penguin";

export interface CharacterAppearance {
  kind: string;
  shadowY: number;
  forelegRim: boolean;
  matchedEyeSize: boolean;
  hasTextures(): boolean;
  /** Draw the body and optionally return the paint for after the desk props. */
  drawBody(ctx: CanvasRenderingContext2D, pose: Pose): ((boardTop: number) => void) | void;
}

export function catAppearance(breed: CatBreedId): CharacterAppearance {
  const longhair = breed === "silver";
  const palette = PALETTES[breed];
  return {
    kind: "cat",
    shadowY: 347,
    forelegRim: true,
    matchedEyeSize: longhair,
    hasTextures: () => hasCoatTextures(longhair, "cleanCoat" in palette && palette.cleanCoat === true),
    drawBody(ctx, pose) {
      const cat = drawCat(ctx, pose, palette);
      return (boardTop) => drawForepaws(ctx, cat, boardTop, pose);
    },
  };
}

export const penguinAppearance: CharacterAppearance = {
  kind: "penguin",
  shadowY: 332,
  forelegRim: false,
  matchedEyeSize: true,
  hasTextures: hasDownTexture,
  drawBody(ctx, pose) {
    const flippers = drawPenguin(ctx, pose);
    return (boardTop) => drawPenguinFlippers(ctx, flippers, boardTop, pose);
  },
};

export const hambaoAppearance: CharacterAppearance = {
  kind: "dog",
  shadowY: 339,
  forelegRim: true,
  matchedEyeSize: false,
  hasTextures: () => hasCoatTextures(false),
  drawBody(ctx, pose) {
    const paws = drawHambao(ctx, pose);
    return (boardTop) => drawHambaoPaws(ctx, paws, boardTop, pose);
  },
};
