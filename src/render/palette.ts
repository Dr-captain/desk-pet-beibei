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
  /** 壮实体型：放宽肩臀与前腿，接近标准短毛猫的骨架。 */
  stocky?: boolean;
  /** 白色一直延伸到前腿根部，而不只是爪子。 */
  whiteLegs?: boolean;
  /** 白色延伸到鼻梁、脸颊下半和整片胸口。 */
  whiteBib?: boolean;
  /** 白毛面积大：毛丝纹理改用很淡的深色墨水，否则白毛上像沾了灰。 */
  cleanCoat?: boolean;
  /** 宽鼻头带鼻线和鼻孔，嘴是嘴角向下的倒 V，而不是上翘的微笑。 */
  realisticMuzzle?: boolean;
  /** 鼻线、鼻孔和人中的颜色。 */
  noseShade?: string;
}

export const PALETTES = {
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
  mine: {
    furLight: "#c6c8cc",
    fur: "#93959b",
    furDark: "#595b61",
    rimLight: "#ecebe8",
    belly: "#fbfaf6",
    muzzle: "#ffffff",
    innerEar: "#eecbc6",
    innerEarShade: "#a8838a",
    irisShade: "#6c7a3a",
    iris: "#a9b966",
    irisLight: "#e0eaa6",
    lid: "#35363c",
    pupil: "#1e1f24",
    nose: "#e28280",
    whisker: "#ffffff",
    stripe: "#26272d",
    stocky: true,
    whiteLegs: true,
    whiteBib: true,
    cleanCoat: true,
    realisticMuzzle: true,
    noseShade: "#a85a5c",
  },
} satisfies Record<string, Palette>;

export type CatBreedId = keyof typeof PALETTES;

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
