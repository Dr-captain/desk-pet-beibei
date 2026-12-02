import { isWheelCode, type InputFrame, type Pulse } from "../pet/types";
import { BASE_SCALE, STAGE, unscaleAbout } from "../scene/layout";
import type { Settings } from "../settings/types";

export interface Transport {
  /** 同步取一帧输入。真正的异步请求由实现自己在内部发，这里不阻塞渲染。 */
  poll(now: number): InputFrame;
  pushSettings(settings: Settings): void;
  openSettings(): void;
  dispose(): void;
}

export function emptyFrame(): InputFrame {
  return {
    cursor: { x: STAGE.width / 2, y: STAGE.height / 2 },
    keys: [],
    buttons: [],
    pulses: [],
    typingActive: false,
    paused: false,
    privacy: false,
    systemPrivacy: false,
    capsLock: false,
  };
}

// ------------------------------------------------------------ 桌面外壳

interface RawSnapshot {
  now: number;
  cursor: { x: number; y: number };
  keys: string[];
  buttons: string[];
  pulses: Array<{ id: number; code: string; at: number }>;
  typingActive: boolean;
  paused: boolean;
  privacy: boolean;
  systemPrivacy: boolean;
  capsLock: boolean;
}

export interface TauriInternals {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}

export function tauriInternals(): TauriInternals | null {
  if (typeof window === "undefined") return null;
  const host = window as unknown as { __TAURI_INTERNALS__?: TauriInternals };
  return host.__TAURI_INTERNALS__ ?? null;
}

/**
 * 桌面版走这条：Rust 侧持有全局键鼠监听，前端每帧拉一次快照。
 *
 * 只允许一个请求在飞，返回上一帧的结果——16ms 的滞后看不出来，
 * 但队列不会因为某次 IPC 变慢而堆积。
 */
class TauriTransport implements Transport {
  private latest: InputFrame = emptyFrame();
  private inFlight = false;
  private clockOffset: number | null = null;
  private scale = BASE_SCALE;
  private readonly ipc: TauriInternals;

  constructor(ipc: TauriInternals) {
    this.ipc = ipc;
  }

  poll(now: number): InputFrame {
    if (!this.inFlight) {
      this.inFlight = true;
      this.ipc
        .invoke<RawSnapshot>("pet_poll")
        .then((raw) => {
          this.latest = this.decode(raw, now);
        })
        .catch(() => {
          /* 外壳还没起来，下一帧再试 */
        })
        .finally(() => {
          this.inFlight = false;
        });
    }
    return this.latest;
  }

  private decode(raw: RawSnapshot, now: number): InputFrame {
    if (this.clockOffset === null) this.clockOffset = now - raw.now;
    const offset = this.clockOffset ?? 0;

    const cursor = unscaleAbout(
      { x: raw.cursor.x, y: raw.cursor.y },
      this.scale,
    );

    return {
      cursor,
      keys: raw.keys,
      buttons: raw.buttons,
      pulses: raw.pulses.map((p) => ({ id: p.id, code: p.code, atMs: p.at + offset })),
      typingActive: raw.typingActive,
      paused: raw.paused,
      privacy: raw.privacy,
      systemPrivacy: raw.systemPrivacy,
      capsLock: raw.capsLock,
    };
  }

  pushSettings(settings: Settings): void {
    this.scale = settings.scale * BASE_SCALE;
  }

  openSettings(): void {
    void this.ipc.invoke("pet_open_settings").catch(() => undefined);
  }

  dispose(): void {
    void this.ipc.invoke("pet_stop").catch(() => undefined);
  }
}

// ------------------------------------------------------------ 浏览器预览

/**
 * 直接在浏览器里跑用这条：监听真实 DOM 事件，行为和桌面版一致，
 * 方便在没有外壳的情况下调动画。
 */
class BrowserTransport implements Transport {
  private cursor = { x: STAGE.width / 2, y: STAGE.height / 2 };
  private keys = new Set<string>();
  private buttons = new Set<string>();
  private queue: Pulse[] = [];
  private nextId = 1;
  private typingUntil = 0;
  private capsLock = false;
  private scale = BASE_SCALE;
  private readonly cleanups: Array<() => void> = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.listen();
  }

  private listen(): void {
    const on = <K extends keyof WindowEventMap>(
      target: Window,
      type: K,
      handler: (event: WindowEventMap[K]) => void,
    ): void => {
      target.addEventListener(type, handler as EventListener);
      this.cleanups.push(() => target.removeEventListener(type, handler as EventListener));
    };

    const toScene = (clientX: number, clientY: number) => {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return null;
      const x = ((clientX - rect.left) / rect.width) * STAGE.width;
      const y = ((clientY - rect.top) / rect.height) * STAGE.height;
      return unscaleAbout({ x, y }, this.scale);
    };

    on(window, "mousemove", (e) => {
      const p = toScene(e.clientX, e.clientY);
      if (p) this.cursor = p;
    });

    on(window, "mousedown", (e) => {
      const code = ["MouseLeft", "MouseMiddle", "MouseRight"][e.button];
      if (!code) return;
      this.buttons.add(code);
      this.pulse(code);
    });

    on(window, "mouseup", (e) => {
      const code = ["MouseLeft", "MouseMiddle", "MouseRight"][e.button];
      if (code) this.buttons.delete(code);
    });

    on(window, "wheel", (e) => {
      if (!Number.isFinite(e.deltaY) || e.deltaY === 0) return;
      this.pulse(e.deltaY < 0 ? "WheelUp" : "WheelDown");
    });

    on(window, "keydown", (e) => {
      const code = e.code || e.key;
      this.capsLock = e.getModifierState("CapsLock");
      this.keys.add(code);
      if (!e.repeat) this.pulse(code);
      this.typingUntil = performance.now() + 420;
      // 空格会滚页面，预览时挡掉
      if (code === "Space") e.preventDefault();
    });

    on(window, "keyup", (e) => {
      this.capsLock = e.getModifierState("CapsLock");
      this.keys.delete(e.code || e.key);
    });

    on(window, "blur", () => {
      this.keys.clear();
      this.buttons.clear();
    });
  }

  private pulse(code: string): void {
    const atMs = performance.now();
    const last = this.queue.at(-1);
    if (isWheelCode(code) && last?.code === code) {
      last.atMs = atMs;
      return;
    }
    this.queue.push({ id: this.nextId, code, atMs });
    this.nextId += 1;
    if (this.queue.length > 32) this.queue = this.queue.slice(-32);
  }

  poll(now: number): InputFrame {
    const pulses = this.queue;
    this.queue = [];
    return {
      cursor: this.cursor,
      keys: [...this.keys],
      buttons: [...this.buttons],
      pulses,
      typingActive: now < this.typingUntil,
      paused: false,
      privacy: false,
      systemPrivacy: false,
      capsLock: this.capsLock,
    };
  }

  pushSettings(settings: Settings): void {
    this.scale = settings.scale * BASE_SCALE;
  }

  openSettings(): void {
    window.open(
      "/settings.html",
      "desk-pet-settings",
      "width=420,height=640,menubar=no,toolbar=no",
    );
  }

  dispose(): void {
    for (const off of this.cleanups) off();
    this.cleanups.length = 0;
  }
}

export function createTransport(canvas: HTMLCanvasElement, settings: Settings): Transport {
  const ipc = tauriInternals();
  const transport: Transport = ipc ? new TauriTransport(ipc) : new BrowserTransport(canvas);
  transport.pushSettings(settings);
  return transport;
}
