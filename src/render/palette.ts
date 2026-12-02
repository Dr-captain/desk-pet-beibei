import type { BreedId } from "../settings/types";

/** Cat coats share the same pose engine. */
export interface Palette {
  furLight: string;
  fur: string;
  furDark: string;
  rimLight: string;
  belly: string;
  muzzle: string;
  innerEar: string;
  innerEarShade: string;
  irisShade: string;
  iris: string;
  irisLight: string;
  lid: string;
  pupil: string;
  nose: string;
  whisker: string;
  point?: { light: string; dark: string };
  stripe?: string;
  longhair?: boolean;
}

export const PALETTES: Record<Exclude<BreedId, "penguin">, Palette> = {
  charcoal: {
    furLight: "#667186",
    fur: "#404855",
    furDark: "#252b38",
    rimLight: "#c2c9d8",
    belly: "#8493a8",
    muzzle: "#8790a3",
    innerEar: "#ad8290",
    innerEarShade: "#575063",
    irisShade: "#a86a3b",
    iris: "#e9b468",
    irisLight: "#f9dda0",
    lid: "#252736",
    pupil: "#201f2b",
    nose: "#cf939c",
    whisker: "#e2d5d5",
  },
  cream: {
    furLight: "#fff2db",
    fur: "#e9d5b9",
    furDark: "#c0a18c",
    rimLight: "#fff8e7",
    belly: "#fff6e4",
    muzzle: "#b18c7f",
    innerEar: "#c39487",
    innerEarShade: "#735358",
    irisShade: "#4f81a5",
    iris: "#80bddd",
    irisLight: "#c6e4ee",
    lid: "#4c3740",
    pupil: "#302a39",
    nose: "#d39591",
    whisker: "#e5c8b9",
    point: { light: "#937165", dark: "#624b48" },
  },
  ginger: {
    furLight: "#ffce91",
    fur: "#e6a060",
    furDark: "#bd794d",
    rimLight: "#ffe7bf",
    belly: "#fff0d0",
    muzzle: "#fff1d6",
    innerEar: "#e8a197",
    innerEarShade: "#a96160",
    irisShade: "#697f55",
    iris: "#a4bb7b",
    irisLight: "#d8e1a8",
    lid: "#8b573a",
    pupil: "#392c2a",
    nose: "#bd756d",
    whisker: "#754c37",
    stripe: "#a85e3d",
  },
  silver: {
    furLight: "#d9d8d5",
    fur: "#aaa9ad",
    furDark: "#68666a",
    rimLight: "#f2f0ea",
    belly: "#f2ece2",
    muzzle: "#f8f0e2",
    innerEar: "#d8bfb7",
    innerEarShade: "#987e81",
    irisShade: "#736c43",
    iris: "#b9ad6b",
    irisLight: "#ead38b",
    lid: "#454147",
    pupil: "#25252b",
    nose: "#916e70",
    whisker: "#fffaee",
    longhair: true,
  },
};

export const KEYBOARD_COLORS = {
  shell: "#687b80",
  shellInset: "#435457",
  shellSide: "#354448",
  shellEdge: "#242f35",
  shellRim: "#8d9c9d",
  cap: "#f2e9da",
  capModifier: "#c9d9d0",
  capAccent: "#e5a287",
  capDown: "#efb580",
  capSide: "#a59782",
  capSideModifier: "#8fa59b",
  capSideAccent: "#a9604d",
  capDownSide: "#a9704e",
  capFront: "#c4b6a2",
  capFrontModifier: "#a7bcaf",
  capFrontAccent: "#c67d67",
  legend: "#3f403e",
} as const;

export const SCENE_COLORS = {
  bubbleFace: "#fff7e9",
  bubbleEdge: "#ccb9a8",
  bubbleShadow: "#675c58",
  bubbleText: "#34383b",
  caps: "#e6b677",
  capsInk: "#54372b",
} as const;
