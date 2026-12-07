import bodyUrl from "./art/domi-body.webp";
import headUrl from "./art/domi-head.webp";
import { CHARACTER_ARTWORK_VERSION, logVisual } from "./diagnostics";

interface DomiArtwork {
  head: HTMLImageElement;
  body: HTMLImageElement;
}

let artwork: DomiArtwork | undefined;
let pending = false;
let attempt = 0;

export function currentDomiArtwork(): DomiArtwork | undefined {
  return artwork;
}

function loadAtlas(url: string, part: "head" | "body"): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const finish = (error?: string) => {
      clearTimeout(timer);
      image.onload = image.onerror = null;
      if (error) reject(new Error(`${part}-${error}`));
      else resolve(image);
    };
    const timer = setTimeout(() => finish("timed-out"), 8000);
    image.onload = () => finish();
    image.onerror = () => finish("load-failed");
    image.src = url;
  });
}

/** 在选中角色时加载，两层都就绪后再一起替换。重新选中可重试。 */
export function prepareDomiArtwork(): void {
  const fields = { breed: "silver", artworkVersion: CHARACTER_ARTWORK_VERSION };
  if (artwork || pending) {
    logVisual("domi-artwork-reused", { ...fields, attempt, state: artwork ? "ready" : "loading" });
    return;
  }
  pending = true;
  attempt++;
  const startedAt = performance.now();
  logVisual("domi-artwork-loading", { ...fields, attempt, retry: attempt > 1 });
  void Promise.all([loadAtlas(headUrl, "head"), loadAtlas(bodyUrl, "body")])
    .then(([head, body]) => {
      artwork = { head, body };
      logVisual("domi-artwork-ready", { ...fields, attempt, elapsedMs: Math.round(performance.now() - startedAt) });
    })
    .catch((error: unknown) => {
      logVisual("domi-artwork-fallback", {
        ...fields, attempt, reason: String(error), elapsedMs: Math.round(performance.now() - startedAt),
      }, "warn");
    })
    .finally(() => { pending = false; });
}
