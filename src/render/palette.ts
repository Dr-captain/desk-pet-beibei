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

export const PALETTES: Record<Exclude<BreedId, "penguin" | "hambao">, Palette> = {
  charcoal: {
    furLight: "#70798a",
    fur: "#434958",
    furDark: "#2c2d39",
    rimLight: "#ced1d7",
    belly: "#a7a8ad",
    muzzle: "#90909a",
    innerEar: "#b18c95",
    innerEarShade: "#665763",
    irisShade: "#98603d",
    iris: "#dca356",
    irisLight: "#ffe0a0",
    lid: "#292733",
    pupil: "#251f26",
    nose: "#b8858f",
    whisker: "#e1d9d7",
  },
  cream: {
    furLight: "#fff2dd",
    fur: "#e7d2b7",
    furDark: "#b99c89",
    rimLight: "#fff8e9",
    belly: "#f9ead4",
    muzzle: "#b49181",
    innerEar: "#c79e94",
    innerEarShade: "#735759",
    irisShade: "#49718e",
    iris: "#88c8da",
    irisLight: "#d3eef0",
    lid: "#4c3d45",
    pupil: "#282632",
    nose: "#966f70",
    whisker: "#fff0d8",
    point: { light: "#987668", dark: "#59474a" },
  },
  ginger: {
    furLight: "#ffcb8d",
    fur: "#e79d5e",
    furDark: "#ba754b",
    rimLight: "#ffe9c6",
    belly: "#f8e8cb",
    muzzle: "#fff2da",
    innerEar: "#dfa095",
    innerEarShade: "#a66c69",
    irisShade: "#67784f",
    iris: "#afbf80",
    irisLight: "#dfebb8",
    lid: "#77503b",
    pupil: "#322c2a",
    nose: "#bd7970",
    whisker: "#7c5948",
    stripe: "#a65b38",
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
  mouseAccent: "#385d56",
  mouseTint: "#dce8dc",
  caps: "#e6b677",
  capsInk: "#54372b",
} as const;
