import { tauriInternals } from "../input/bridge";

const SESSION = Date.now().toString(36);
export const CHARACTER_ARTWORK_VERSION = 10;
let storageUnavailable = false;

/** Only appearance metadata belongs here. Never include input events or key labels. */
export function logVisual(
  event: string,
  fields: Record<string, string | number | boolean> = {},
  level: "info" | "warn" | "error" = "info",
): void {
  writeLog("[desk-pet.visual]", event, fields, level);
}

export function logInteraction(
  event: string,
  fields: Record<string, string | number | boolean> = {},
  level: "info" | "warn" | "error" = "info",
): void {
  writeLog("[desk-pet.interaction]", event, fields, level);
}

function writeLog(
  feature: string,
  event: string,
  fields: Record<string, string | number | boolean>,
  level: "info" | "warn" | "error",
): void {
  console[level](feature, event, fields);
  const ipc = tauriInternals();
  if (!ipc || storageUnavailable) return;

  const entry = JSON.stringify({
    time: new Date().toISOString(),
    session: SESSION,
    feature,
    event,
    level,
    ...fields,
  });
  void ipc.invoke("pet_visual_log", { entry }).catch((error: unknown) => {
    if (storageUnavailable) return;
    storageUnavailable = true;
    console.warn(feature, "native-log-unavailable", error);
  });
}
