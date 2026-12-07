import { logInteraction } from "../render/diagnostics";
import type { TauriInternals } from "./bridge";

const DRAG_THRESHOLD = 4;
/** IPC 挂起时的兜底：超过这个时间就按失败处理，否则拖拽和右键菜单会被永久卡住。 */
const IPC_TIMEOUT_MS = 5_000;
type ClientPoint = Pick<MouseEvent, "clientX" | "clientY">;

interface Drag {
  pointerId: number;
  x: number;
  y: number;
  requestedAt?: number;
  accepted: boolean;
  pending: boolean;
  moved: boolean;
  frame?: number;
  end?: { cancelled: boolean; reason: string };
}

/** 给 IPC 加超时：原生侧不回应时也要让状态机继续走完，不能一直卡在 pending。 */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(`ipc timeout after ${ms}ms`)), ms);
    promise.then(
      (value) => { window.clearTimeout(timer); resolve(value); },
      (error) => { window.clearTimeout(timer); reject(error); },
    );
  });
}

function hitsArtwork(canvas: HTMLCanvasElement, point: ClientPoint): boolean {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return false;
  const x = Math.floor((point.clientX - rect.left) * canvas.width / rect.width);
  const y = Math.floor((point.clientY - rect.top) * canvas.height / rect.height);
  if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return false;
  const pixel = canvas.getContext("2d")?.getImageData(x, y, 1, 1);
  // 包括角色、键盘和鼠标的实色部分；淡阴影与透明背景不会触发拖动。
  return (pixel?.data[3] ?? 0) >= 128;
}

export function mountDesktopControls(canvas: HTMLCanvasElement, ipc: TauriInternals) {
  const listeners = new AbortController();
  const { signal } = listeners;
  let enabled = true;
  let menuPending = false;
  let drag: Drag | undefined;

  async function start(session: Drag): Promise<void> {
    const requestedAt = performance.now();
    session.requestedAt = requestedAt;
    session.pending = true;
    logInteraction("drag-gesture-requested", { source: "desktop-pet" });
    try {
      session.accepted = await withTimeout(
        ipc.invoke<boolean>("pet_start_drag", { x: session.x, y: session.y }),
        IPC_TIMEOUT_MS,
      );
      logInteraction("drag-request-completed", { accepted: session.accepted, elapsedMs: elapsed(requestedAt) });
      if (!session.accepted) end(session, true, "rejected");
    } catch (error) {
      logInteraction("drag-request-failed", { issue: String(error), elapsedMs: elapsed(requestedAt) }, "warn");
      end(session, true, "start-failed");
    } finally {
      session.pending = false;
      advance(session);
    }
  }

  async function move(session: Drag): Promise<void> {
    session.moved = false;
    session.pending = true;
    try {
      await withTimeout(ipc.invoke("pet_move_drag"), IPC_TIMEOUT_MS);
    } catch (error) {
      logInteraction("drag-move-failed", { issue: String(error) }, "warn");
      end(session, true, "move-failed");
    } finally {
      session.pending = false;
      advance(session);
    }
  }

  async function finish(session: Drag, { cancelled, reason }: NonNullable<Drag["end"]>): Promise<void> {
    try {
      if (session.accepted) await withTimeout(ipc.invoke("pet_end_drag", { cancelled }), IPC_TIMEOUT_MS);
      if (session.requestedAt !== undefined) {
        logInteraction("drag-gesture-ended", { cancelled, reason, elapsedMs: elapsed(session.requestedAt) });
      }
    } catch (error) {
      logInteraction("drag-end-failed", { cancelled, reason, issue: String(error) }, "warn");
    } finally {
      drag = undefined;
    }
  }

  function advance(session: Drag): void {
    if (session.pending) return;
    if (session.end) {
      session.pending = true;
      void finish(session, session.end);
    } else if (session.accepted && session.moved && session.frame === undefined) {
      session.frame = requestAnimationFrame(() => {
        session.frame = undefined;
        void move(session);
      });
    }
  }

  function end(session: Drag, cancelled: boolean, reason: string): void {
    if (session.end) return;
    session.end = { cancelled, reason };
    if (session.frame !== undefined) {
      cancelAnimationFrame(session.frame);
      session.frame = undefined;
    }
    if (canvas.hasPointerCapture(session.pointerId)) canvas.releasePointerCapture(session.pointerId);
    canvas.classList.remove("is-dragging");
    advance(session);
  }

  function elapsed(startedAt: number): number {
    return Math.round(performance.now() - startedAt);
  }

  canvas.addEventListener("pointerdown", (event) => {
    if (!event.isTrusted || !enabled || drag || menuPending || !event.isPrimary ||
      event.button !== 0 || event.ctrlKey || !hitsArtwork(canvas, event)) return;
    canvas.setPointerCapture(event.pointerId);
    drag = {
      pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      accepted: false, pending: false, moved: false,
    };
  }, { signal });

  canvas.addEventListener("pointermove", (event) => {
    const session = drag;
    if (!event.isTrusted || !session || session.end || session.pointerId !== event.pointerId) return;
    if (!(event.buttons & 1)) {
      end(session, true, "button-released");
      return;
    }
    if (session.requestedAt === undefined) {
      if (Math.hypot(event.clientX - session.x, event.clientY - session.y) < DRAG_THRESHOLD) return;
      canvas.classList.add("is-dragging");
      session.moved = true;
      void start(session);
      return;
    }
    session.moved = true;
    advance(session);
  }, { signal });

  function endPointer(event: PointerEvent, cancelled: boolean): void {
    if (event.isTrusted && drag?.pointerId === event.pointerId) end(drag, cancelled, event.type);
  }

  canvas.addEventListener("pointerup", (event) => {
    if (event.button === 0) endPointer(event, false);
  }, { signal });
  canvas.addEventListener("pointercancel", (event) => endPointer(event, true), { signal });
  canvas.addEventListener("lostpointercapture", (event) => endPointer(event, true), { signal });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && drag) end(drag, true, "window-hidden");
  }, { signal });

  function openMenu(point: ClientPoint, source: string): void {
    if (!enabled || menuPending || drag || !hitsArtwork(canvas, point)) return;
    menuPending = true;
    const startedAt = performance.now();
    logInteraction("context-menu-requested", { source });
    void withTimeout(ipc.invoke("pet_open_context_menu", { x: point.clientX, y: point.clientY }), IPC_TIMEOUT_MS).catch((error: unknown) => {
      logInteraction("context-menu-request-failed", { source, issue: String(error), elapsedMs: elapsed(startedAt) }, "warn");
    }).finally(() => {
      menuPending = false;
    });
  }

  canvas.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    if (event.isTrusted) openMenu(event, "desktop-pet");
  }, { signal });
  window.addEventListener("desk-pet-native-contextmenu", (event) => {
    // 后台窗口未收到 WebKit 右键事件时，由 macOS 原生事件提供坐标。
    const point = (event as CustomEvent<Partial<ClientPoint> | null>).detail;
    if (point && typeof point.clientX === "number" && typeof point.clientY === "number" &&
      Number.isFinite(point.clientX) && Number.isFinite(point.clientY)) {
      openMenu({ clientX: point.clientX, clientY: point.clientY }, "background-desktop-pet");
    }
  }, { signal });

  return {
    setEnabled(next: boolean): void {
      enabled = next;
      if (!enabled && drag) end(drag, true, "click-through-enabled");
    },
    dispose(): void {
      if (drag) end(drag, true, "window-unloading");
      listeners.abort();
    },
  };
}
