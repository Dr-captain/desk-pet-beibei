import { DEFAULT_SETTINGS, normalizeSettings, type Settings } from "./types";
import { tauriInternals } from "../input/bridge";

const STORAGE_KEY = "desk-pet/settings/v1";
const CHANNEL_NAME = "desk-pet/settings";

const channel =
  typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL_NAME);

export async function loadSettings(): Promise<Settings> {
  const ipc = tauriInternals();
  if (ipc) {
    try {
      return normalizeSettings(await ipc.invoke("pet_settings"));
    } catch (error) {
      console.warn("[desk-pet.interaction] settings-load-fallback", error);
    }
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return normalizeSettings(JSON.parse(raw) as unknown);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(settings: Settings): Promise<Settings> {
  const ipc = tauriInternals();
  if (ipc) settings = normalizeSettings(await ipc.invoke("pet_update_settings", { payload: settings }));
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* 隐私模式下写不进去就算了，本次会话仍然生效 */
  }
  channel?.postMessage({ type: "settings", value: settings });
  return settings;
}

/**
 * 两个窗口共享同一份设置。
 *
 * BroadcastChannel 负责同进程内的窗口，storage 事件兜底覆盖
 * 那种不派发 BroadcastChannel 消息的宿主环境。
 */
export function onRemoteSettings(handler: (settings: Settings) => void): () => void {
  const onChannel = (event: MessageEvent<unknown>): void => {
    const data = event.data;
    if (!data || typeof data !== "object") return;
    const payload = data as { type?: unknown; value?: unknown };
    if (payload.type !== "settings") return;
    handler(normalizeSettings(payload.value));
  };

  const onStorage = (event: StorageEvent): void => {
    if (event.key !== STORAGE_KEY || !event.newValue) return;
    try {
      handler(normalizeSettings(JSON.parse(event.newValue) as unknown));
    } catch {
      /* 解析失败就忽略，不要因为一条脏数据把界面打崩 */
    }
  };

  channel?.addEventListener("message", onChannel);
  window.addEventListener("storage", onStorage);

  return () => {
    channel?.removeEventListener("message", onChannel);
    window.removeEventListener("storage", onStorage);
  };
}
