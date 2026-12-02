import { tauriInternals } from "../input/bridge";

const FEATURE = "[desk-pet.visual]";
const SESSION = Date.now().toString(36);
export const CHARACTER_ARTWORK_VERSION = 6;
let storageUnavailable = false;

/** Only appearance metadata belongs here. Never include input events or key labels. */
export function logVisual(
  event: string,
  fields: Record<string, string | number | boolean> = {},
  level: "info" | "warn" | "error" = "info",
): void {
  console[level](FEATURE, event, fields);
  const ipc = tauriInternals();
  if (!ipc || storageUnavailable) return;

  const entry = JSON.stringify({
    time: new Date().toISOString(),
    session: SESSION,
    feature: FEATURE,
    event,
    level,
    ...fields,
  });
  void ipc.invoke("pet_visual_log", { entry }).catch((error: unknown) => {
    if (storageUnavailable) return;
    storageUnavailable = true;
    console.warn(FEATURE, "native-log-unavailable", error);
  });
}
