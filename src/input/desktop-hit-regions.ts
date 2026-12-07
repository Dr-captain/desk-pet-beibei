import { clamp, lerp } from "../core/mathx";
import { characterForBreed } from "../pet/characters";
import type { HitEllipse } from "../pet/hit";
import type { Pose } from "../pet/types";
import { logInteraction } from "../render/diagnostics";
import { keyboardHitSpan } from "../render/keyboard";
import { BASE_SCALE, MOUSE_DEVICE, STAGE, scaleAbout, unscaleAbout, type Rect } from "../scene/layout";
import type { Settings } from "../settings/types";
import type { TauriInternals } from "./bridge";

const BAND_HEIGHT = 12;
/** Rust 侧的上限（src-tauri/src/pointer_passthrough.rs 的 MAX_REGIONS）。超过会被整批拒绝。 */
const MAX_REGIONS = 96;
const ALIGN_X = 4;
const UPDATE_INTERVAL_MS = 100;
const RETRY_INTERVAL_MS = 1000;
const OUTLINE_PADDING = 4;

interface Span {
  left: number;
  right: number;
}

/** Includes the paws and props, while keeping shadows and transient toasts click-through. */
function artworkShapes(pose: Pose, breed: Settings["breed"]): HitEllipse[] {
  const { rig, limbHit, hitShapes } = characterForBreed(breed);
  const shapes = [...hitShapes(pose)];
  if (typeof limbHit === "function") {
    shapes.push(...limbHit(pose));
  } else if (limbHit) {
    for (const side of [-1, 1]) {
      const mount = side < 0 ? rig.mountLeft : rig.mountRight;
      const tip = side < 0 ? pose.left : pose.right;
      const rootX = mount.x + pose.trunk.x * 0.9;
      const rootY = mount.y + pose.trunk.y * limbHit.trunkYFactor + pose.breath;
      const dx = tip.x - rootX;
      const dy = tip.y - rootY;
      const length = Math.hypot(dx, dy);
      const segments = Math.max(1, Math.ceil(length / limbHit.segmentLength));
      for (let i = 0; i <= segments; i += 1) {
        const t = i / segments;
        const radius = lerp(limbHit.rootRadius, limbHit.tipRadius, t);
        // 让前肢中段沿弯曲方向偏移，肩部和前肢末端对齐原位。
        const bend = limbHit.bend !== 0 && length > 0
          ? side * limbHit.bend * 4 * t * (1 - t) / length
          : 0;
        shapes.push({
          x: lerp(rootX, tip.x, t) + dy * bend,
          y: lerp(rootY, tip.y, t) - dx * bend,
          rx: radius,
          ry: radius,
        });
      }
    }
  }
  shapes.push({ x: pose.mouse.x, y: pose.mouse.y, rx: MOUSE_DEVICE.width * 0.53, ry: MOUSE_DEVICE.height * 0.55 });
  return shapes;
}

/** Horizontal bounds of a sheared ellipse within one band. */
function ellipseSpan(shape: HitEllipse, top: number, bottom: number): Span | undefined {
  const rx = shape.rx + OUTLINE_PADDING;
  const ry = shape.ry + OUTLINE_PADDING;
  const tilt = (shape.slope ?? 0) * rx;
  const height = Math.hypot(ry, tilt);
  const from = Math.max(top - shape.y, -height);
  const through = Math.min(bottom - shape.y, height);
  if (from >= through) return;

  // Left and right extrema occur at ±tilt, or at the nearest Y within this band.
  const edge = (offset: number, direction: -1 | 1): number => {
    const slice = clamp(offset, from, through) / height;
    return shape.x + rx / height * (tilt * slice + direction * ry * Math.sqrt(Math.max(0, 1 - slice * slice)));
  };
  return { left: edge(-tilt, -1), right: edge(tilt, 1) };
}

/** Coarse client-coordinate hit regions. Coordinates are CSS pixels on every display. */
export function artworkHitRegions(pose: Pose, settings: Settings, viewport: Rect): Rect[] {
  if (viewport.width <= 0 || viewport.height <= 0) return [];
  const scale = settings.scale * BASE_SCALE;
  const shapes = artworkShapes(pose, settings.breed);
  const deltas = {
    x: viewport.width / STAGE.width,
    y: viewport.height / STAGE.height,
  };
  // 条带越细命中越准，但总数超过 MAX_REGIONS 会被 Rust 整批拒绝、命中区域停在旧形状；超限时逐级加粗重算。
  let bandHeight = BAND_HEIGHT;
  let regions: Rect[] = [];
  do {
    regions = bandRegions(shapes, viewport, scale, deltas, bandHeight);
    bandHeight *= 2;
  } while (regions.length > MAX_REGIONS && bandHeight <= viewport.height);
  return regions.length > MAX_REGIONS ? regions.slice(0, MAX_REGIONS) : regions;
}

/** One pass of horizontal bands at the given height. */
function bandRegions(
  shapes: readonly HitEllipse[],
  viewport: Rect,
  scale: number,
  deltas: { x: number; y: number },
  bandHeight: number,
): Rect[] {
  const viewportRight = viewport.x + viewport.width;
  const regions: Rect[] = [];

  for (let y = 0; y < viewport.height; y += bandHeight) {
    const bottom = Math.min(y + bandHeight, viewport.height);
    const topStage = unscaleAbout({ x: 0, y: y / deltas.y }, scale).y;
    const bottomStage = unscaleAbout({ x: 0, y: bottom / deltas.y }, scale).y;
    const spans: Span[] = [];
    for (const shape of shapes) {
      const span = ellipseSpan(shape, topStage, bottomStage);
      if (span) spans.push(span);
    }
    const keyboard = keyboardHitSpan(topStage, bottomStage);
    if (keyboard) spans.push(keyboard);

    // Align horizontally and merge neighboring spans so tiny animation steps don't resend the same outline.
    const aligned = spans
      .map((span): Span => {
        const left = scaleAbout({ x: span.left, y: 0 }, scale).x * deltas.x;
        const right = scaleAbout({ x: span.right, y: 0 }, scale).x * deltas.x;
        return {
          left: Math.max(viewport.x, viewport.x + Math.floor(left / ALIGN_X) * ALIGN_X),
          right: Math.min(viewportRight, viewport.x + Math.ceil(right / ALIGN_X) * ALIGN_X),
        };
      })
      .filter((span) => span.left < span.right)
      .sort((a, b) => a.left - b.left);
    const merged: Span[] = [];
    for (const span of aligned) {
      const previous = merged.at(-1);
      if (previous && previous.right >= span.left) previous.right = Math.max(previous.right, span.right);
      else merged.push(span);
    }
    for (const { left, right } of merged) {
      regions.push({ x: left, y: viewport.y + y, width: right - left, height: bottom - y });
    }
  }

  return regions;
}

export function mountDesktopHitRegions(canvas: HTMLCanvasElement, ipc: TauriInternals) {
  let lastMask = "";
  let lastGeometry = "";
  let nextAt = 0;
  let inFlight = false;
  let failed = false;
  let disposed = false;
  let requestId = 0;

  return {
    sync(pose: Pose, settings: Settings, now: number): void {
      if (disposed || inFlight) return;
      const geometry = `${settings.breed}/${settings.scale}`;
      const changed = geometry !== lastGeometry;
      if (!changed && now < nextAt) return;
      nextAt = now + UPDATE_INTERVAL_MS;
      lastGeometry = geometry;
      const { x, y, width, height } = canvas.getBoundingClientRect();
      const regions = artworkHitRegions(pose, settings, { x, y, width, height });
      const mask = JSON.stringify(regions);
      if (mask === lastMask && !failed) return;

      const started = performance.now();
      const report = changed || failed;
      const fields = {
        source: "desktop-canvas", requestId: ++requestId, breed: settings.breed, scale: settings.scale, regions: regions.length,
      };
      if (changed) logInteraction("artwork-hit-regions-started", fields);
      inFlight = true;
      void ipc.invoke("pet_update_hit_regions", { regions }).then(() => {
        lastMask = mask;
        if (report) {
          logInteraction("artwork-hit-regions-finished", {
            ...fields, result: failed ? "recovered" : "ready", elapsedMs: Math.round(performance.now() - started),
          });
        }
        failed = false;
      }).catch((error: unknown) => {
        if (!failed || changed) {
          logInteraction("artwork-hit-regions-finished", {
            ...fields, result: "failed", issue: String(error), retryMs: RETRY_INTERVAL_MS,
            elapsedMs: Math.round(performance.now() - started),
          }, "warn");
        }
        failed = true;
        nextAt = performance.now() + RETRY_INTERVAL_MS;
      }).finally(() => { inFlight = false; });
    },
    invalidate(): void { nextAt = 0; },
    dispose(): void { disposed = true; },
  };
}
