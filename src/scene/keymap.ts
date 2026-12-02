import type { Pt } from "./layout";
import { BOARD_PADDING, KEYBOARD, KEY_UNITS, SIT, projectBoard } from "./layout";
import type { KeyboardLayout } from "../settings/types";

export type PawSide = "left" | "right";

interface KeySpec {
  code: string;
  label: string;
  /** 键宽，以标准键为 1 */
  units?: number;
}

/**
 * 15 键宽一行的紧凑布局。数值本身不重要，重要的是每行总宽都为 15，
 * 这样一次除法就能得到单元宽度，不用为每个键写死坐标。
 */
const ROWS: KeySpec[][] = [
  [
    { code: "Backquote", label: "`" },
    { code: "Digit1", label: "1" },
    { code: "Digit2", label: "2" },
    { code: "Digit3", label: "3" },
    { code: "Digit4", label: "4" },
    { code: "Digit5", label: "5" },
    { code: "Digit6", label: "6" },
    { code: "Digit7", label: "7" },
    { code: "Digit8", label: "8" },
    { code: "Digit9", label: "9" },
    { code: "Digit0", label: "0" },
    { code: "Minus", label: "-" },
    { code: "Equal", label: "=" },
    { code: "Backspace", label: "⌫", units: 2 },
  ],
  [
    { code: "Tab", label: "⇥", units: 1.5 },
    { code: "KeyQ", label: "Q" },
    { code: "KeyW", label: "W" },
    { code: "KeyE", label: "E" },
    { code: "KeyR", label: "R" },
    { code: "KeyT", label: "T" },
    { code: "KeyY", label: "Y" },
    { code: "KeyU", label: "U" },
    { code: "KeyI", label: "I" },
    { code: "KeyO", label: "O" },
    { code: "KeyP", label: "P" },
    { code: "BracketLeft", label: "[" },
    { code: "BracketRight", label: "]" },
    { code: "Backslash", label: "\\", units: 1.5 },
  ],
  [
    { code: "CapsLock", label: "⇪", units: 1.75 },
    { code: "KeyA", label: "A" },
    { code: "KeyS", label: "S" },
    { code: "KeyD", label: "D" },
    { code: "KeyF", label: "F" },
    { code: "KeyG", label: "G" },
    { code: "KeyH", label: "H" },
    { code: "KeyJ", label: "J" },
    { code: "KeyK", label: "K" },
    { code: "KeyL", label: "L" },
    { code: "Semicolon", label: ";" },
    { code: "Quote", label: "'" },
    { code: "Enter", label: "⏎", units: 2.25 },
  ],
  [
    { code: "ShiftLeft", label: "⇧", units: 2.5 },
    { code: "KeyZ", label: "Z" },
    { code: "KeyX", label: "X" },
    { code: "KeyC", label: "C" },
    { code: "KeyV", label: "V" },
    { code: "KeyB", label: "B" },
    { code: "KeyN", label: "N" },
    { code: "KeyM", label: "M" },
    { code: "Comma", label: "," },
    { code: "Period", label: "." },
    { code: "Slash", label: "/" },
    { code: "ShiftRight", label: "⇧", units: 2.5 },
  ],
  [
    { code: "ControlLeft", label: "⌃", units: 1.25 },
    { code: "AltLeft", label: "⌥", units: 1.25 },
    { code: "MetaLeft", label: "⌘", units: 1.5 },
    { code: "Space", label: "", units: 7 },
    { code: "MetaRight", label: "⌘", units: 1.5 },
    { code: "AltRight", label: "⌥", units: 1.25 },
    { code: "Fn", label: "fn", units: 1.25 },
  ],
];

/** 德语布局只改印字，不改键位几何 —— 几何是共享的。 */
const DE_LABELS: Record<string, string> = {
  Backquote: "^",
  Digit2: "2",
  Digit3: "3",
  Digit6: "6",
  Digit7: "7",
  Digit8: "8",
  Digit9: "9",
  Minus: "ß",
  Equal: "´",
  KeyY: "Z",
  KeyZ: "Y",
  BracketLeft: "Ü",
  BracketRight: "+",
  Semicolon: "Ö",
  Quote: "Ä",
  Comma: ",",
  Period: ".",
  Slash: "-",
  Backslash: "#",
};

const WINDOWS_LABELS: Record<string, string> = {
  Backspace: "Bksp",
  Tab: "Tab",
  CapsLock: "Caps",
  Enter: "Enter",
  ShiftLeft: "Shift",
  ShiftRight: "Shift",
  ControlLeft: "Ctrl",
  ControlRight: "Ctrl",
  AltLeft: "Alt",
  AltRight: "Alt",
  MetaLeft: "Win",
  MetaRight: "Win",
};
const WINDOWS = typeof navigator !== "undefined" && navigator.userAgent.includes("Windows");

export interface KeyCell {
  code: string;
  label: string;
  /** 地平面坐标（未投影） */
  ground: { x: number; y: number; w: number; h: number };
  /** 投影后的中心点（舞台上使用的像素坐标） */
  center: Pt;
  side: PawSide;
}

const GAP = 2;

function buildCells(layout: KeyboardLayout): KeyCell[] {
  const unit = (KEYBOARD.width - BOARD_PADDING * 2) / KEY_UNITS;
  const rowHeight = (KEYBOARD.height - BOARD_PADDING * 2) / ROWS.length;
  const cells: KeyCell[] = [];

  ROWS.forEach((row, rowIndex) => {
    let cursor = BOARD_PADDING;
    const y = KEYBOARD.y + KEYBOARD.height - BOARD_PADDING - (rowIndex + 1) * rowHeight + GAP;

    for (const spec of row) {
      const units = spec.units ?? 1;
      const w = units * unit - GAP;
      const h = rowHeight - GAP;
      const code = WINDOWS && spec.code === "Fn" ? "ControlRight" : spec.code;
      const defaultLabel = (WINDOWS ? WINDOWS_LABELS[code] : undefined) ?? spec.label;
      const label = layout === "de" ? DE_LABELS[code] ?? defaultLabel : defaultLabel;
      // 在地平面转过半圈，让印字、亮键和爪子共用角色朝向的键位。
      const x = KEYBOARD.x + KEYBOARD.width - cursor - w;
      const cx = x + w / 2;
      const cy = y + h / 2;

      cells.push({
        code,
        label,
        ground: { x, y, w, h },
        center: projectBoard(cx, cy),
        side: cx < SIT.x ? "left" : "right",
      });

      cursor += units * unit;
    }
  });

  return cells.reverse();
}

const cache = new Map<KeyboardLayout, KeyCell[]>();

export function keyGrid(layout: KeyboardLayout): KeyCell[] {
  const hit = cache.get(layout);
  if (hit) return hit;
  const built = buildCells(layout);
  cache.set(layout, built);
  return built;
}

const lookupCache = new Map<KeyboardLayout, Map<string, KeyCell>>();

function lookup(layout: KeyboardLayout): Map<string, KeyCell> {
  const hit = lookupCache.get(layout);
  if (hit) return hit;
  const map = new Map<string, KeyCell>();
  for (const cell of keyGrid(layout)) map.set(cell.code, cell);
  lookupCache.set(layout, map);
  return map;
}

/** 某个键在哪只爪子够得到的位置上。找不到返回 null（比如功能键）。 */
export function pawTargetFor(
  code: string,
  layout: KeyboardLayout,
): { x: number; y: number; side: PawSide } | null {
  const cell = lookup(layout).get(code);
  if (!cell) return null;
  return { x: cell.center.x, y: cell.center.y - 4, side: cell.side };
}

/** 键帽印字 / 气泡文案。 */
export function labelFor(code: string, layout: KeyboardLayout): string {
  const cell = lookup(layout).get(code);
  if (cell) return cell.label || "空格";

  if (code.startsWith("Mouse")) {
    const names: Record<string, string> = {
      MouseLeft: "左键",
      MouseRight: "右键",
      MouseMiddle: "中键",
      MouseBack: "后退",
      MouseForward: "前进",
    };
    return names[code] ?? "鼠标";
  }
  if (code === "WheelUp") return "向上滚动";
  if (code === "WheelDown") return "向下滚动";
  if (code.startsWith("Wheel")) return "滚轮";
  if (code.startsWith("Numpad")) return code.slice(6);
  return code;
}

/** 是否算作"上了键盘"的按键（鼠标事件不该驱动爪子去敲键盘）。 */
export function isKeyboardCode(code: string): boolean {
  return !code.startsWith("Mouse") && !code.startsWith("Wheel");
}
